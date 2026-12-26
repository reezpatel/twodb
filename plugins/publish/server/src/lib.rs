#![doc = include_str!("../README.md")]
mod channels;
mod config;
mod deploys;
mod domains;
mod serving;
mod sites;
pub mod tables;
mod upkeep;
mod util;
mod views;

use publish_api::Site;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Publish, "../plugin.toml");
type Cx = twodb_sdk::prelude::Cx<Publish>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Publish>;

const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;

impl Plugin for Publish {
    fn register(r: &mut Registrar<Self>) {
        r.table::<tables::SiteRow>();
        r.table::<tables::ReleaseRow>();
        r.table::<tables::ReleaseFileRow>();
        r.table::<tables::ChannelRow>();
        r.table::<tables::UploadSessionRow>();
        r.table::<tables::UploadFileRow>();
        r.table::<tables::UploadChunkRow>();
        r.table::<tables::BlobRow>();
        r.table::<tables::DomainRow>();
        r.table::<tables::AuditRow>();
        r.table::<tables::AccessLogAggRow>();
        r.table::<tables::UsageRow>();
        sites::register(r);
        deploys::register(r);
        channels::register(r);
        config::register(r);
        domains::register(r);
        serving::register(r);
        upkeep::register(r);
    }
}

pub fn now_at(cx: &Cx) -> i64 {
    cx.now()
}
pub fn now() -> i64 {
    util::now()
}
pub fn fail(code: &'static str, message: impl Into<String>) -> Error {
    Error::new(code, message.into())
}
pub fn not_found() -> Error {
    fail("publish.not_found", "There is no such Publish entry in this space.")
}

/// Merge persisted aggregates with this kernel's pending hot-path counters.
async fn usage_rows(cx: &Cx, site: Option<Id<Site>>, since: i64) -> Result<Vec<tables::AccessLogAggRow>> {
    let site_for_query = site;
    let mut grouped = std::collections::BTreeMap::<(Id<Site>, String, String), tables::AccessLogAggRow>::new();
    let rows = cx
        .db()
        .unfiltered("aggregate public website usage")
        .tx(move |tx| {
            let mut q = tables::AccessLogAggRow::query().filter(tables::AccessLogAggRow::HOUR.ge(since.to_string()));
            if let Some(site) = site_for_query {
                q = q.filter(tables::AccessLogAggRow::SITE_ID.eq(site));
            }
            tx.all(q)
        })
        .await?;
    for row in rows {
        grouped.insert((row.site_id, row.hour.clone(), row.route_kind.clone()), row);
    }
    for ((site_id, hour, route_kind), row) in cx.traffic().snapshot() {
        let Ok(site_id) = site_id.parse::<Id<Site>>() else { continue };
        let hour = hour.to_string();
        if hour.parse::<i64>().unwrap_or_default() < since || site.is_some_and(|s| s != site_id) {
            continue;
        }
        let current = grouped.entry((site_id, hour.clone(), route_kind.clone())).or_insert_with(|| tables::AccessLogAggRow {
            site_id,
            hour,
            route_kind,
            requests: 0,
            status_2xx: 0,
            status_3xx: 0,
            status_4xx: 0,
            status_5xx: 0,
            response_bytes: 0,
            cache_hits: 0,
        });
        current.requests += row.requests as i64;
        current.status_2xx += row.status_2xx as i64;
        current.status_3xx += row.status_3xx as i64;
        current.status_4xx += row.status_4xx as i64;
        current.status_5xx += row.status_5xx as i64;
        current.response_bytes += row.response_bytes as i64;
        current.cache_hits += row.cache_hits as i64;
    }
    Ok(grouped.into_values().collect())
}

/// Actual retained identity/variant bytes, not the logical sum of duplicate manifests.
async fn storage_stats(cx: &Cx, site: Option<Id<Site>>) -> Result<(u64, u64, u64, u64, u64)> {
    cx.db()
        .unfiltered("retained website storage")
        .tx(move |tx| {
            let releases = tx.all(tables::ReleaseRow::query().all_spaces())?;
            let releases = releases.into_iter().filter(|r| site.is_none_or(|s| s == r.site_id)).collect::<Vec<_>>();
            let ids = releases.iter().map(|r| r.id).collect::<std::collections::BTreeSet<_>>();
            let files = tx
                .all(tables::ReleaseFileRow::query().all_spaces())?
                .into_iter()
                .filter(|f| ids.contains(&f.release_id))
                .collect::<Vec<_>>();
            let mut roots = std::collections::BTreeSet::new();
            for f in &files {
                roots.insert(f.identity_blob_id);
                roots.extend(f.gzip_blob_id);
                roots.extend(f.brotli_blob_id);
            }
            let blobs = tx.all(tables::BlobRow::query().filter(tables::BlobRow::STATE.eq("ready")))?;
            let total = |codec: &str| blobs.iter().filter(|b| roots.contains(&b.id) && b.codec == codec).map(|b| b.size as u64).sum();
            let reserved = releases.iter().filter(|r| r.status == "preparing").map(|r| r.original_bytes as u64).sum();
            Ok((total("identity"), total("gzip"), total("br"), reserved, releases.len() as u64))
        })
        .await
}
