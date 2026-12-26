use crate::{Cx, DAY, Publish, Result, tables::*, util, views};
use publish_api::*;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Publish>) {
    r.method(overview);
    r.method(create);
    r.method(get);
    r.method(rename);
    r.method(move_site);
    r.method(set_enabled);
    r.method(delete_site);
    r.method(retry_cleanup);
    r.method(usage);
    r.method(settings);
    r.method(update_settings);
    r.method(suspend);
}

async fn overview(cx: Cx, _: OverviewCall) -> Result<Overview> {
    let rows = cx.db().all(SiteRow::query()).await?;
    let mut sites = Vec::new();
    for row in rows {
        sites.push(views::site_info(&cx, row).await?);
    }
    let limits = current_limits(&cx).await;
    let since = crate::now_at(&cx) - 30 * DAY;
    let traffic = crate::usage_rows(&cx, None, since).await?;
    Ok(Overview {
        storage_bytes: sites.iter().map(|s| s.storage_bytes).sum(),
        requests_30d: traffic.iter().map(|r| r.requests as u64).sum(),
        response_bytes_30d: traffic.iter().map(|r| r.response_bytes as u64).sum(),
        base_domain: util::base_domain(),
        can_manage_domains: cx.members().await?.first().map(|m| m.user) == cx.user().ok(),
        limits,
        sites,
    })
}

async fn create(cx: Cx, r: CreateSite) -> Result<SiteDetails> {
    util::valid_operation(&r.operation_id)?;
    if !cx.scope().spaces.contains(&r.space) {
        return Err(crate::fail("publish.space_mismatch", "Select the destination space."));
    }
    let one = cx.in_spaces(&[r.space])?;
    let name = r.name.trim().to_string();
    if name.is_empty() || name.len() > 80 {
        return Err(crate::fail("publish.invalid_config", "Use a site name of 1 to 80 characters."));
    }
    let slug = match r.slug {
        Some(s) => publish_core::validate_slug(&s).map_err(|e| crate::fail("publish.invalid_config", e.to_string()))?.to_string(),
        None => derive_slug(&name),
    };
    let hostname = util::hostname(&slug, None)?;
    // Check the idempotency receipt before counting sites or attempting another host claim.
    let request_hash = util::hash(&serde_json::json!({"space":r.space,"name":name,"slug":slug,"owner":cx.user()?}))?;
    if let Some(existing) =
        cx.db().first(SiteRow::query().filter(SiteRow::CREATE_OPERATION.eq(r.operation_id.clone())).all_spaces()).await?
    {
        if existing.create_request_hash != request_hash {
            return Err(crate::fail("publish.operation_conflict", "This site operation id was used for another request."));
        }
        return views::details(&one, existing).await;
    }
    if cx.db().first(SiteRow::query().filter(SiteRow::SLUG.eq(slug.clone())).all_spaces()).await?.is_some() {
        return Err(crate::fail("publish.host_taken", "That site address is already in use."));
    }
    let count = cx.db().count(SiteRow::query().all_spaces()).await?;
    if count >= current_limits(&cx).await.sites as u64 {
        return Err(crate::fail("publish.limit_exceeded", "The workspace site limit has been reached."));
    }
    cx.server_kv().claim(&hostname).await.map_err(|_| crate::fail("publish.host_taken", "That site address is already in use."))?;
    let (site, channel) = (Id::new(), Id::derived("publish/live", &slug));
    let at = crate::now_at(&cx);
    let row = SiteRow {
        id: site,
        name,
        slug: slug.clone(),
        hostname: hostname.clone(),
        status: "active".into(),
        suspended: false,
        draft_config: Json(serde_json::json!({})),
        route_revision: 0,
        config_revision: 0,
        next_release_number: 1,
        create_operation: r.operation_id.clone(),
        create_request_hash: request_hash,
        created_by: cx.user()?,
        created_at: at,
        updated_at: at,
        deleting_error: None,
    };
    let live = ChannelRow {
        id: channel,
        site_id: site,
        name: "live".into(),
        kind: "live".into(),
        hostname,
        release_id: None,
        revision: 0,
        expires_at: None,
        preview_grace_until: None,
        operation_id: format!("live/{site}"),
        request_hash: "built-in live channel".into(),
        created_by: cx.user()?,
        created_at: at,
        updated_at: at,
    };
    let inserted = one
        .db()
        .tx(move |tx| {
            if tx.get::<SiteRow>(&site)?.is_some() {
                return Ok(());
            }
            tx.insert(&row)?;
            tx.insert(&live)?;
            Ok(())
        })
        .await;
    if let Err(e) = inserted {
        let _ = cx.server_kv().release(&format!("{slug}.{}", util::base_domain().unwrap_or_default())).await;
        return Err(e);
    }
    let found = one.db().get::<SiteRow>(site).await?.ok_or_else(crate::not_found)?;
    views::details(&one, found).await
}
fn derive_slug(name: &str) -> String {
    let mut slug = name.to_ascii_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect::<String>();
    while slug.contains("--") {
        slug = slug.replace("--", "-");
    }
    let slug = slug.trim_matches('-').chars().take(40).collect::<String>();
    if publish_core::validate_slug(&slug).is_ok() { slug } else { format!("site-{}", &util::random_token()[..8]) }
}

async fn retry_cleanup(cx: Cx, r: RetryCleanup) -> Result<SiteDetails> {
    let row = util::site_in_scope(&cx, r.site).await?;
    if row.status != "deleting" {
        return views::details(&cx, row).await;
    }
    cx.enqueue(CleanUp {}.key(format!("site-delete/{}", r.site))).await?;
    views::details(&cx, row).await
}

async fn get(cx: Cx, r: GetSite) -> Result<SiteDetails> {
    let row = util::site_in_scope(&cx, r.site).await?;
    views::details(&cx, row).await
}
async fn rename(cx: Cx, r: RenameSite) -> Result<SiteInfo> {
    let old = util::site_in_scope(&cx, r.site).await?;
    util::ensure_active(&old)?;
    if old.route_revision != r.expected_revision {
        return Err(crate::fail("publish.channel_changed", "The site changed. Refresh and try again."));
    }
    if r.name.trim().is_empty() || r.name.len() > 80 {
        return Err(crate::fail("publish.invalid_config", "Use a site name of 1 to 80 characters."));
    }
    let id = r.site;
    let name = r.name.trim().to_string();
    let at = crate::now_at(&cx);
    let row = cx
        .db()
        .edit::<SiteRow>(id, move |s| {
            s.name = name;
            s.updated_at = at;
        })
        .await?;
    views::site_info(&cx, row).await
}
async fn move_site(cx: Cx, r: MoveSite) -> Result<SiteInfo> {
    if !cx.scope().spaces.contains(&r.source_space) || !cx.scope().spaces.contains(&r.target_space) {
        return Err(crate::fail("publish.space_mismatch", "Select both the source and destination spaces."));
    }
    let one = cx.in_spaces(&[r.source_space])?;
    let old = util::site_in_scope(&one, r.site).await?;
    if old.route_revision != r.expected_revision {
        return Err(crate::fail("publish.channel_changed", "The site changed. Refresh and try again."));
    }
    let at = crate::now_at(&cx);
    let target = r.target_space;
    let id = r.site;
    let row = one
        .db()
        .tx(move |tx| {
            tx.set_spaces::<SiteRow>(&id, &[target])?;
            tx.edit::<SiteRow>(&id, |s| {
                s.updated_at = at;
                s.route_revision += 1;
            })
        })
        .await?;
    let scoped = cx.in_spaces(&[target])?;
    views::site_info(&scoped, row).await
}
async fn set_enabled(cx: Cx, r: SetSiteEnabled) -> Result<SiteInfo> {
    let old = util::site_in_scope(&cx, r.site).await?;
    if old.route_revision != r.expected_revision || old.status == "deleting" {
        return Err(crate::fail("publish.channel_changed", "The site changed. Refresh and try again."));
    }
    if r.enabled && old.suspended {
        return Err(crate::fail("publish.forbidden", "An administrator suspended this site."));
    }
    let at = crate::now_at(&cx);
    let enabled = r.enabled;
    let id = r.site;
    let row = cx
        .db()
        .edit::<SiteRow>(id, move |s| {
            s.status = if enabled { "active" } else { "disabled" }.into();
            s.updated_at = at;
            s.route_revision += 1;
        })
        .await?;
    views::site_info(&cx, row).await
}
async fn delete_site(cx: Cx, r: DeleteSite) -> Result<()> {
    let old = util::site_in_scope(&cx, r.site).await?;
    if old.name != r.name || old.route_revision != r.expected_revision {
        return Err(crate::fail("publish.channel_changed", "The typed name or site revision does not match."));
    }
    let at = crate::now_at(&cx);
    let id = r.site;
    cx.db()
        .edit::<SiteRow>(id, move |s| {
            s.status = "deleting".into();
            s.updated_at = at;
            s.route_revision += 1;
        })
        .await?;
    cx.enqueue(CleanUp {}.key(format!("site-delete/{id}"))).await
}

async fn usage(cx: Cx, r: GetUsage) -> Result<Usage> {
    if let Some(site) = r.site {
        util::site_in_scope(&cx, site).await?;
    }
    let now = crate::now_at(&cx);
    let days = r.days.clamp(1, 90) as i64;
    let rows = crate::usage_rows(&cx, r.site, now - days * DAY).await?;
    let month = time::OffsetDateTime::from_unix_timestamp(now / 1000).unwrap_or(time::OffsetDateTime::UNIX_EPOCH);
    let month_start =
        time::OffsetDateTime::new_utc(month.date().replace_day(1).unwrap_or(month.date()), time::Time::MIDNIGHT).unix_timestamp() * 1000;
    let month_rows = crate::usage_rows(&cx, r.site, month_start).await?;
    let stats = crate::storage_stats(&cx, r.site).await?;
    let mut channels = std::collections::BTreeMap::<String, (u64, u64)>::new();
    for row in &rows {
        let v = channels.entry(row.route_kind.clone()).or_default();
        v.0 += row.requests as u64;
        v.1 += row.response_bytes as u64;
    }
    Ok(Usage {
        site: r.site,
        storage_bytes: stats.0 + stats.1 + stats.2,
        unique_object_bytes: stats.0 + stats.1 + stats.2,
        original_bytes: stats.0,
        gzip_bytes: stats.1,
        brotli_bytes: stats.2,
        reserved_bytes: stats.3,
        release_count: stats.4,
        month_response_bytes: month_rows.iter().map(|r| r.response_bytes as u64).sum(),
        month_request_count: month_rows.iter().map(|r| r.requests as u64).sum(),
        request_count: rows.iter().map(|r| r.requests as u64).sum(),
        response_bytes: rows.iter().map(|r| r.response_bytes as u64).sum(),
        deploy_upload_bytes: 0,
        approximate: !cx.traffic().snapshot().is_empty(),
        points: rows
            .iter()
            .map(|a| UsagePoint {
                bucket: a.hour.parse().unwrap_or_default(),
                requests: a.requests as u64,
                response_bytes: a.response_bytes as u64,
                status_2xx: a.status_2xx as u64,
                status_3xx: a.status_3xx as u64,
                status_4xx: a.status_4xx as u64,
                status_5xx: a.status_5xx as u64,
                cache_hits: a.cache_hits as u64,
            })
            .collect(),
        channels: channels.into_iter().map(|(name, (requests, response_bytes))| ChannelUsage { name, requests, response_bytes }).collect(),
    })
}

pub async fn current_limits(cx: &Cx) -> Limits {
    cx.kv().get::<Limits>("limits").await.ok().flatten().unwrap_or_default()
}
async fn settings(cx: Cx, _: GetSettings) -> Result<PublishSettings> {
    Ok(PublishSettings { base_domain: util::base_domain(), limits: current_limits(&cx).await })
}
async fn update_settings(cx: Cx, r: UpdateSettings) -> Result<PublishSettings> {
    if r.limits.sites == 0 || r.limits.files_per_release == 0 || r.limits.file_bytes == 0 || r.limits.release_bytes == 0 {
        return Err(crate::fail("publish.invalid_config", "Limits must be positive."));
    }
    cx.kv().set("limits", &r.limits).await?;
    if r.base_domain.is_some_and(|domain| Some(domain) != util::base_domain()) {
        return Err(crate::fail(
            "publish.invalid_config",
            "TWODB_SITES_DOMAIN is installation configuration; restart with the new domain instead of changing it here.",
        ));
    }
    Ok(PublishSettings { base_domain: util::base_domain(), limits: r.limits })
}
async fn suspend(cx: Cx, r: SuspendSite) -> Result<SiteInfo> {
    let at = crate::now_at(&cx);
    let id = r.site;
    let suspended = r.suspended;
    let row = cx
        .db()
        .unfiltered("administrator website takedown")
        .edit::<SiteRow>(id, move |s| {
            s.suspended = suspended;
            s.updated_at = at;
            s.route_revision += 1;
        })
        .await?;
    views::site_info(&cx, row).await
}
