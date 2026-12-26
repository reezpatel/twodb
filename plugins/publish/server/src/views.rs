use crate::{Cx, tables::*, util};
use publish_api::*;
use twodb_sdk::prelude::*;

pub async fn site_info(cx: &Cx, row: SiteRow) -> Result<SiteInfo> {
    let id = row.id;
    let (space, live, count, bytes) = cx
        .db()
        .tx(move |tx| {
            let space = tx.spaces_of::<SiteRow>(&id)?.first().copied().ok_or_else(crate::not_found)?;
            let live = tx.first(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(id)).filter(ChannelRow::KIND.eq("live")))?;
            let live_release = live.as_ref().and_then(|c| c.release_id);
            let live_number = match live_release {
                Some(id) => tx.get::<ReleaseRow>(&id)?.map(|r| r.number),
                None => None,
            };
            let count = tx.count(ReleaseRow::query().filter(ReleaseRow::SITE_ID.eq(id)))?;
            let bytes = tx.all(ReleaseRow::query().filter(ReleaseRow::SITE_ID.eq(id)))?.iter().map(|r| r.original_bytes as u64).sum();
            Ok::<_, Error>((space, (live_release, live_number), count, bytes))
        })
        .await?;
    Ok(SiteInfo {
        id: row.id,
        name: row.name,
        slug: row.slug.clone(),
        space,
        default_url: util::public_url(&row.hostname),
        status: row.status,
        suspended: row.suspended,
        draft_config: row.draft_config.0.clone(),
        live_release: live.0,
        live_number: live.1,
        release_count: count,
        storage_bytes: bytes,
        next_release_number: row.next_release_number,
        deleting_error: row.deleting_error.clone(),
        route_revision: row.route_revision,
        config_revision: row.config_revision,
        created_by: row.created_by,
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

pub async fn release_info_full(cx: &Cx, row: ReleaseRow) -> Result<ReleaseInfo> {
    let site = row.site_id;
    let by = row.created_by;
    let api = row.api_key_name.clone();
    let (channels, created_by_name) = cx
        .db()
        .tx(move |tx| {
            let channels = tx.all(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(site)))?;
            let name = tx
                .members()
                .ok()
                .and_then(|all| all.into_iter().find(|m| m.user == by).map(|m| m.name))
                .unwrap_or_else(|| "Workspace member".into());
            Ok::<_, Error>((channels, name))
        })
        .await?;
    let mut result = release_info(row, &channels);
    result.created_by_name = created_by_name;
    result.api_key_name = api;
    Ok(result)
}

pub fn release_info(row: ReleaseRow, channels: &[ChannelRow]) -> ReleaseInfo {
    ReleaseInfo {
        id: row.id,
        site: row.site_id,
        number: row.number,
        status: row.status,
        source: row.source,
        source_release: row.source_release_id,
        message: row.message,
        config: row.config.0.clone(),
        config_hash: util::hash(&row.config.0).unwrap_or_default(),
        manifest_hash: row.manifest_hash,
        file_count: row.file_count as u64,
        original_bytes: row.original_bytes as u64,
        gzip_bytes: row.gzip_bytes as u64,
        brotli_bytes: row.brotli_bytes as u64,
        failed_at: row.failed_at,
        prepare_attempts: row.prepare_generation.max(0) as u32,
        created_by: row.created_by,
        created_at: row.created_at,
        ready_at: row.ready_at,
        error: row.last_error,
        channels: channels.iter().filter(|c| c.release_id == Some(row.id)).map(|c| c.name.clone()).collect(),
        protected: channels.iter().any(|c| c.release_id == Some(row.id)),
        promotion_applied: row.promotion.0.as_ref().is_some_and(|p| p.applied_at.is_some()),
        promotion_error: row.promotion.0.as_ref().and_then(|p| p.error.clone()),
        prepared_files: row.prepared_files.max(0) as u64,
        created_by_name: "Workspace member".into(),
        api_key_name: None,
    }
}

pub fn channel_info(row: ChannelRow, release: Option<ReleaseRow>) -> ChannelInfo {
    ChannelInfo {
        id: row.id,
        site: row.site_id,
        name: row.name,
        kind: row.kind,
        url: util::public_url(&row.hostname),
        hostname: row.hostname,
        release: row.release_id,
        release_number: release.map(|r| r.number),
        revision: row.revision,
        expires_at: row.expires_at,
        grace_until: row.preview_grace_until,
        created_by: row.created_by,
        created_at: row.created_at,
        updated_at: row.updated_at,
    }
}

pub fn upload_info(row: UploadSessionRow, files: Vec<UploadFileRow>, missing: Vec<UploadInstruction>) -> UploadInfo {
    UploadInfo {
        id: row.id,
        site: row.site_id,
        kind: row.kind,
        state: row.state,
        operation_id: row.operation_id,
        manifest_complete: row.manifest_complete,
        manifest_hash: row.manifest_hash,
        files: files
            .into_iter()
            .map(|f| UploadFileInfo {
                path: f.path,
                sha256: f.original_sha256,
                size: f.original_size as u64,
                content_type: f.media_type,
                state: f.state,
                attempt: f.attempt,
            })
            .collect(),
        file_count: row.file_count as u64,
        original_bytes: row.original_bytes as u64,
        uploaded_files: row.uploaded_files as u64,
        uploaded_bytes: row.uploaded_bytes as u64,
        missing,
        release: row.release_id,
        error: row.last_error,
        message: row.message,
        channel: row.channel,
        promote: row.promote,
        created_at: row.created_at,
        updated_at: row.updated_at,
        expires_at: row.expires_at,
    }
}

pub fn domain_info(row: DomainRow, target: String) -> DomainInfo {
    DomainInfo {
        id: row.id,
        site: row.site_id,
        hostname: row.hostname,
        status: row.status,
        certificate_state: row.certificate_state,
        certificate_expires_at: row.certificate_expires_at,
        created_by: UserId::derived("publish", "unknown"),
        txt_name: row.txt_name,
        txt_value: row.txt_value,
        cname_target: target,
        ownership_verified: row.ownership_verified,
        route_verified: row.route_verified,
        redirect_to: row.redirect_to,
        pending_expires_at: row.pending_expires_at,
        last_checked_at: row.last_checked_at,
        next_attempt_at: row.next_attempt_at,
        attempts: row.attempts,
        last_error: row.last_error,
        created_at: row.created_at,
    }
}

pub async fn details(cx: &Cx, row: SiteRow) -> Result<SiteDetails> {
    let site = site_info(cx, row.clone()).await?;
    let id = row.id;
    let (channels, releases, domains, uploads, files) = cx
        .db()
        .tx(move |tx| {
            Ok::<_, Error>((
                tx.all(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(id)))?,
                tx.all(ReleaseRow::query().filter(ReleaseRow::SITE_ID.eq(id)))?,
                tx.all(DomainRow::query().filter(DomainRow::SITE_ID.eq(id)))?,
                tx.all(UploadSessionRow::query().filter(UploadSessionRow::SITE_ID.eq(id)))?,
                tx.all(UploadFileRow::query().all_spaces())?,
            ))
        })
        .await?;
    let mut release_infos = Vec::new();
    for r in releases {
        release_infos.push(release_info_full(cx, r).await?);
    }
    release_infos.sort_by_key(|r| -r.number);
    let mut channel_infos = Vec::new();
    for c in channels.clone() {
        let r = match c.release_id {
            Some(id) => cx.db().get::<ReleaseRow>(id).await?,
            None => None,
        };
        channel_infos.push(channel_info(c, r));
    }
    let mut upload_infos = Vec::new();
    let mut uploads = uploads;
    uploads.sort_by_key(|u| -u.created_at);
    for u in uploads.into_iter().take(20) {
        let id = u.id;
        let files = files.iter().filter(|f| f.session_id == id).cloned().collect::<Vec<_>>();
        let mut missing = vec![];
        if u.state == "collecting" {
            let mut seen = std::collections::BTreeSet::new();
            for f in files.iter().filter(|f| f.state != "ready") {
                if !seen.insert(f.original_sha256.clone()) {
                    continue;
                }
                let link = cx.bucket().upload_link(&util::object_key(&f.original_sha256), f.original_size as u64).await?;
                missing.push(UploadInstruction {
                    path: f.path.clone(),
                    sha256: f.original_sha256.clone(),
                    size: f.original_size as u64,
                    link,
                    attempt: f.attempt.clone(),
                });
            }
        }
        upload_infos.push(upload_info(u, files, missing));
    }
    Ok(SiteDetails {
        site,
        channels: channel_infos,
        domains: domains
            .into_iter()
            .map(|d| {
                let mut info = domain_info(d, row.hostname.clone());
                info.created_by = row.created_by;
                info
            })
            .collect(),
        recent_releases: release_infos,
        uploads: upload_infos,
    })
}
