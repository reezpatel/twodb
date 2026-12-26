use crate::{Cx, Publish, Result, tables::*, util, views};
use publish_api::*;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Publish>) {
    r.method(get);
    r.method(validate);
    r.method(save);
    r.method(apply);
}
fn parse(value: &serde_json::Value) -> Result<publish_core::SiteConfig> {
    serde_json::from_value(value.clone()).map_err(|e| crate::fail("publish.invalid_config", e.to_string()))
}
fn validate_value(value: &serde_json::Value, files: &[publish_core::FileEntry]) -> ConfigValidation {
    match parse(value) {
        Ok(config) => match config.validate_for(files) {
            Ok(()) => ConfigValidation { valid: true, errors: vec![], warnings: vec![] },
            Err(e) => ConfigValidation { valid: false, errors: vec![e.to_string()], warnings: vec![] },
        },
        Err(e) => ConfigValidation { valid: false, errors: vec![e.message.to_string()], warnings: vec![] },
    }
}
async fn get(cx: Cx, r: GetConfig) -> Result<ConfigDetails> {
    let site = util::site_in_scope(&cx, r.site).await?;
    let live = cx.db().first(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(r.site)).filter(ChannelRow::KIND.eq("live"))).await?;
    let (live_release, live_config) = match live.and_then(|c| c.release_id) {
        Some(id) => {
            let r = cx.db().get::<ReleaseRow>(id).await?;
            (r.as_ref().map(|r| r.id), r.map(|r| r.config.0))
        }
        None => (None, None),
    };
    Ok(ConfigDetails { draft: site.draft_config.0, live: live_config, config_revision: site.config_revision, live_release })
}
async fn validate(cx: Cx, r: ValidateConfig) -> Result<ConfigValidation> {
    util::site_in_scope(&cx, r.site).await?;
    let files = if let Some(id) = r.release {
        let release = cx.db().get::<ReleaseRow>(id).await?.ok_or_else(crate::not_found)?;
        if release.site_id != r.site {
            return Err(crate::not_found());
        }
        manifest(&cx, id).await?
    } else {
        vec![]
    };
    Ok(validate_value(&r.config, &files))
}
async fn save(cx: Cx, r: SaveConfig) -> Result<ConfigDetails> {
    let site = util::site_in_scope(&cx, r.site).await?;
    util::ensure_active(&site)?;
    if site.config_revision != r.expected_revision {
        return Err(crate::fail("publish.channel_changed", "The draft changed. Refresh and try again."));
    }
    let check = validate_value(&r.config, &[]);
    if !check.valid {
        return Err(crate::fail("publish.invalid_config", check.errors.join("\n")));
    }
    let at = crate::now_at(&cx);
    let value = r.config;
    let id = r.site;
    cx.db()
        .edit::<SiteRow>(id, move |s| {
            s.draft_config = Json(value);
            s.config_revision += 1;
            s.updated_at = at;
        })
        .await?;
    get(cx, GetConfig { site: id }).await
}
async fn manifest(cx: &Cx, release: Id<Release>) -> Result<Vec<publish_core::FileEntry>> {
    let rows = cx.db().all(ReleaseFileRow::query().filter(ReleaseFileRow::RELEASE_ID.eq(release))).await?;
    Ok(rows.into_iter().map(|f| publish_core::FileEntry::new(f.path, f.original_sha256, f.original_size as u64, f.media_type)).collect())
}
async fn apply(cx: Cx, r: ApplyConfig) -> Result<ReleaseInfo> {
    util::valid_operation(&r.operation_id)?;
    let site = util::site_in_scope(&cx, r.site).await?;
    util::ensure_active(&site)?;
    let request_hash = util::hash(
        &serde_json::json!({"site":r.site,"config":r.config,"source":r.source_release,"live_revision":r.expected_channel_revision}),
    )?;
    if let Some(old) = cx.db().get::<AuditRow>((r.site, format!("config/{}", r.operation_id))).await? {
        if old.request_hash != request_hash {
            return Err(crate::fail("publish.operation_conflict", "This operation id belongs to another configuration change."));
        }
        let id: Id<Release> = serde_json::from_value(old.result.0["release"].clone()).map_err(Error::internal)?;
        let row = cx.db().get::<ReleaseRow>(id).await?.ok_or_else(crate::not_found)?;
        return views::release_info_full(&cx, row).await;
    }
    if site.config_revision != r.expected_config_revision {
        return Err(crate::fail("publish.channel_changed", "The draft changed. Refresh and try again."));
    }
    let old = cx.db().get::<ReleaseRow>(r.source_release).await?.ok_or_else(crate::not_found)?;
    if old.site_id != r.site || old.status != "ready" {
        return Err(crate::fail("publish.release_not_ready", "The config source must be a ready release of this site."));
    }
    let files = manifest(&cx, r.source_release).await?;
    let check = validate_value(&r.config, &files);
    if !check.valid {
        return Err(crate::fail("publish.invalid_config", check.errors.join("\n")));
    }
    let live = cx
        .db()
        .first(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(r.site)).filter(ChannelRow::KIND.eq("live")))
        .await?
        .ok_or_else(crate::not_found)?;
    if live.release_id != Some(r.source_release) || live.revision != r.expected_channel_revision {
        return Err(crate::fail("publish.channel_changed", "Live moved. Refresh and apply the config to its current release."));
    }
    let id = Id::new();
    let at = crate::now_at(&cx);
    let user = cx.user()?;
    let api_key_name = match cx.caller() {
        Principal::ApiKey { key, .. } => Some(key.to_string()),
        _ => None,
    };
    let release = cx
        .db()
        .tx(move |tx| {
            let current = tx.get::<SiteRow>(&r.site)?.ok_or_else(crate::not_found)?;
            if current.config_revision != r.expected_config_revision {
                return Err(crate::fail("publish.channel_changed", "The draft changed. Refresh and try again."));
            }
            let current_live = tx
                .first(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(r.site)).filter(ChannelRow::KIND.eq("live")))?
                .ok_or_else(crate::not_found)?;
            if current_live.release_id != Some(r.source_release) || current_live.revision != r.expected_channel_revision {
                return Err(crate::fail("publish.channel_changed", "Live moved. Refresh and apply the config to its current release."));
            }
            let s = tx.get::<SiteRow>(&r.site)?.ok_or_else(crate::not_found)?;
            let row = ReleaseRow {
                id,
                site_id: r.site,
                number: s.next_release_number,
                status: "preparing".into(),
                source: "config".into(),
                source_release_id: Some(r.source_release),
                message: "Configuration update".into(),
                config: Json(r.config),
                manifest_hash: old.manifest_hash.clone(),
                file_count: old.file_count,
                original_bytes: old.original_bytes,
                gzip_bytes: 0,
                brotli_bytes: 0,
                created_by: user,
                created_at: at,
                ready_at: None,
                failed_at: None,
                last_error: None,
                operation_key: r.operation_id.clone(),
                api_key_name,
                promotion: Json(Some(Promotion {
                    channel: live.id,
                    expected_revision: live.revision,
                    operation_id: format!("config-{id}"),
                    applied_at: None,
                    error: None,
                })),
                prepare_generation: 0,
                prepared_files: 0,
            };
            tx.insert(&row)?;
            for f in tx.all(ReleaseFileRow::query().filter(ReleaseFileRow::RELEASE_ID.eq(r.source_release)))? {
                tx.insert(&ReleaseFileRow {
                    release_id: id,
                    path: f.path,
                    original_sha256: f.original_sha256,
                    original_size: f.original_size,
                    media_type: f.media_type,
                    identity_blob_id: f.identity_blob_id,
                    gzip_blob_id: None,
                    brotli_blob_id: None,
                    compression_done: false,
                })?;
            }
            tx.edit::<SiteRow>(&r.site, |site| {
                site.next_release_number += 1;
                site.draft_config = row.config.clone();
                site.config_revision += 1;
                site.updated_at = at;
            })?;
            tx.insert(&AuditRow {
                site_id: r.site,
                operation_id: format!("config/{}", r.operation_id),
                request_hash,
                result: Json(serde_json::json!({"release":id})),
                created_at: at,
            })?;
            tx.enqueue(PrepareRelease { release: id }.key(format!("prepare/{id}")))?;
            Ok::<_, Error>(row)
        })
        .await?;
    views::release_info_full(&cx, release).await
}
