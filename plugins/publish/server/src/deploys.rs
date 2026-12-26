use crate::{Cx, DAY, Error, Publish, Result, tables::*, util, views};
use publish_api::*;
use sha2::Digest;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Publish>) {
    r.method(start);
    r.method(put_chunk);
    r.method(close_manifest);
    r.method(list);
    r.method(get);
    r.method(finish);
    r.method(abort);
    r.method(finalize);
    r.method(releases);
    r.method(release);
    r.method(files);
    r.method(delete_release);
    r.method(retry);
}

async fn load_upload(cx: &Cx, site: Id<Site>, upload: Id<Upload>) -> Result<UploadSessionRow> {
    util::site_in_scope(cx, site).await?;
    let row = cx.db().get::<UploadSessionRow>(upload).await?.ok_or_else(crate::not_found)?;
    if row.site_id != site {
        return Err(crate::not_found());
    }
    Ok(row)
}
async fn info(cx: &Cx, row: UploadSessionRow) -> Result<UploadInfo> {
    let id = row.id;
    let files = cx.db().all(UploadFileRow::query().filter(UploadFileRow::SESSION_ID.eq(id))).await?;
    let mut seen = std::collections::BTreeSet::new();
    let mut missing = vec![];
    for f in files.iter().filter(|f| f.state != "ready") {
        if seen.contains(&f.original_sha256) {
            continue;
        }
        seen.insert(f.original_sha256.clone());
        let link = cx.bucket().upload_link(&util::object_key(&f.original_sha256), f.original_size as u64).await?;
        missing.push(UploadInstruction {
            path: f.path.clone(),
            sha256: f.original_sha256.clone(),
            size: f.original_size as u64,
            link,
            attempt: f.attempt.clone(),
        });
    }
    Ok(views::upload_info(row, files, missing))
}
fn validate_files(files: &[FileSpec], limits: &Limits) -> Result<(String, u64)> {
    if files.is_empty() || files.len() > limits.files_per_release as usize {
        return Err(crate::fail("publish.invalid_manifest", "A release needs between 1 and 20,000 files."));
    }
    let mut paths = std::collections::BTreeSet::new();
    let mut total = 0u64;
    for f in files {
        let path = publish_core::normalize_path(&f.path).map_err(|e| crate::fail("publish.invalid_manifest", e.to_string()))?;
        if path != f.path || !paths.insert(path) {
            return Err(crate::fail("publish.invalid_manifest", "Paths must be canonical and unique after normalization."));
        }
        util::decode_hash(&f.sha256)?;
        total = total.checked_add(f.size).ok_or_else(|| crate::fail("publish.limit_exceeded", "The release is too large."))?;
        if f.size > limits.file_bytes {
            return Err(crate::fail("publish.limit_exceeded", "A file exceeds the configured deployment limit."));
        }
    }
    if total > limits.release_bytes {
        return Err(crate::fail("publish.limit_exceeded", "The release exceeds the configured deployment limit."));
    }
    Ok((manifest_hash(files)?, total))
}

async fn start(cx: Cx, r: StartDeploy) -> Result<UploadInfo> {
    util::valid_operation(&r.operation_id)?;
    let site = util::site_in_scope(&cx, r.site).await?;
    util::ensure_active(&site)?;
    if !["folder", "zip", "api"].contains(&r.kind.as_str()) {
        return Err(crate::fail("publish.invalid_manifest", "Unknown deployment source."));
    }
    let limits = crate::sites::current_limits(&cx).await;
    let (small_hash, total) = if r.files.is_empty() { (String::new(), 0) } else { validate_files(&r.files, &limits)? };
    let chunked = r.chunk_count.unwrap_or(0) > 0;
    if chunked
        && (!r.files.is_empty()
            || r.chunk_count.unwrap_or(0) == 0
            || r.chunk_count.unwrap_or(0) > 40
            || r.manifest_hash.as_deref().is_none_or(|h| util::decode_hash(h).is_err()))
    {
        return Err(crate::fail("publish.invalid_manifest", "A chunked manifest needs only its hash and at most 40 chunks."));
    }
    if !chunked && r.files.len() > 500 {
        return Err(crate::fail("publish.invalid_manifest", "Use manifest chunks for more than 500 files."));
    }
    let manifest_hash = if chunked { r.manifest_hash.clone().unwrap() } else { small_hash.clone() };
    let options = serde_json::json!({"site":r.site,"kind":r.kind,"manifest_hash":manifest_hash,"message":r.message,"channel":r.channel,"promote":r.promote,"chunks":r.chunk_count,"files":r.files});
    let request_hash = util::hash(&options)?;
    let user = cx.user()?;
    if let Some(old) = cx
        .db()
        .first(
            UploadSessionRow::query()
                .filter(UploadSessionRow::SITE_ID.eq(r.site))
                .filter(UploadSessionRow::CREATED_BY.eq(user))
                .filter(UploadSessionRow::OPERATION_ID.eq(r.operation_id.clone())),
        )
        .await?
    {
        if old.request_hash != request_hash {
            return Err(crate::fail("publish.operation_conflict", "This operation id was used for another deployment."));
        }
        return info(&cx, old).await;
    }
    if let Some(channel) = r.channel {
        let c = cx.db().get::<ChannelRow>(channel).await?.ok_or_else(crate::not_found)?;
        if c.site_id != r.site || !["live", "preview"].contains(&c.kind.as_str()) {
            return Err(crate::fail("publish.invalid_config", "Automatic deployment targets live or one of this site's previews."));
        }
    }
    let active = cx
        .db()
        .count(UploadSessionRow::query().filter(UploadSessionRow::SITE_ID.eq(r.site)).filter(UploadSessionRow::STATE.eq("collecting")))
        .await?;
    if active >= limits.active_uploads as u64 {
        return Err(crate::fail("publish.limit_exceeded", "Finish or discard an active deployment first."));
    }
    let at = crate::now_at(&cx);
    let id = Id::new();
    let row = UploadSessionRow {
        id,
        site_id: r.site,
        kind: r.kind.clone(),
        state: "collecting".into(),
        operation_id: r.operation_id,
        request_hash,
        manifest_hash: manifest_hash.clone(),
        chunk_count: r.chunk_count.unwrap_or(0),
        manifest_complete: !chunked,
        file_count: r.files.len() as i64,
        original_bytes: total as i64,
        uploaded_files: 0,
        uploaded_bytes: 0,
        message: r.message,
        channel: r.channel,
        promote: r.promote,
        created_by: user,
        created_at: at,
        updated_at: at,
        expires_at: at + DAY,
        finalize_key: None,
        release_id: None,
        last_error: None,
    };
    let files = r.files.clone();
    let site_id = r.site;
    let row = cx
        .db()
        .tx(move |tx| {
            tx.insert(&row)?;
            let mut blobs = Vec::new();
            for f in &files {
                let blob = util::blob_for(tx, &f.sha256, "identity", f.size as i64, None, at)?;
                let ready = blob.state == "ready";
                tx.insert(&UploadFileRow {
                    session_id: id,
                    path: f.path.clone(),
                    original_sha256: f.sha256.clone(),
                    original_size: f.size as i64,
                    media_type: util::mime(&f.path, f.content_type.as_deref()),
                    state: if ready { "ready" } else { "pending" }.into(),
                    blob_id: Some(blob.id),
                    attempt: util::random_token(),
                })?;
                blobs.push((ready, f.size));
            }
            let uploaded_files = blobs.iter().filter(|b| b.0).count() as i64;
            let uploaded_bytes = blobs.iter().filter(|b| b.0).map(|b| b.1 as i64).sum();
            let _ = site_id;
            tx.edit::<UploadSessionRow>(&id, |u| {
                u.uploaded_files = uploaded_files;
                u.uploaded_bytes = uploaded_bytes;
            })
        })
        .await?;
    info(&cx, row).await
}

async fn put_chunk(cx: Cx, r: PutManifestChunk) -> Result<()> {
    let upload = load_upload(&cx, r.site, r.upload).await?;
    if upload.state != "collecting" || upload.manifest_complete || r.files.len() > 500 || r.index >= upload.chunk_count {
        return Err(crate::fail("publish.invalid_manifest", "This manifest chunk is not accepted."));
    }
    validate_files(&r.files, &crate::sites::current_limits(&cx).await)?;
    if manifest_hash(&r.files)? != r.hash {
        return Err(crate::fail("publish.invalid_manifest", "The manifest chunk hash does not match."));
    }
    let files = r.files;
    let hash = r.hash;
    let index = r.index.to_string();
    let upload = r.upload;
    cx.db()
        .tx(move |tx| {
            let key = (upload, index.clone());
            if let Some(old) = tx.get::<UploadChunkRow>(&key)? {
                if old.hash == hash {
                    return Ok(());
                }
                return Err(crate::fail("publish.operation_conflict", "This chunk index already contains another manifest."));
            }
            tx.insert(&UploadChunkRow { session_id: upload, chunk_index: index, hash, files: Json(files) })
        })
        .await
}
async fn close_manifest(cx: Cx, r: CloseManifest) -> Result<UploadInfo> {
    let upload = load_upload(&cx, r.site, r.upload).await?;
    if upload.manifest_complete {
        return info(&cx, upload).await;
    }
    let id = r.upload;
    let chunks = cx.db().all(UploadChunkRow::query().filter(UploadChunkRow::SESSION_ID.eq(id))).await?;
    if chunks.len() != upload.chunk_count as usize {
        return Err(crate::fail("publish.upload_incomplete", "Some manifest chunks are missing."));
    }
    let mut chunks = chunks;
    chunks.sort_by_key(|c| c.chunk_index.parse::<u32>().unwrap_or(u32::MAX));
    let files = chunks.iter().flat_map(|c| c.files.0.clone()).collect::<Vec<_>>();
    let limits = crate::sites::current_limits(&cx).await;
    let (_hash, total) = validate_files(&files, &limits)?;
    let chunk_hashes = cx.db().all(UploadChunkRow::query().filter(UploadChunkRow::SESSION_ID.eq(id))).await?;
    let mut combined = Vec::new();
    for c in &chunk_hashes {
        combined.extend_from_slice(&util::decode_hash(&c.hash)?);
    }
    let combined_hash = hex::encode(sha2::Sha256::digest(&combined));
    if combined_hash != upload.manifest_hash {
        return Err(crate::fail("publish.invalid_manifest", "The complete manifest hash does not match."));
    }
    let at = crate::now_at(&cx);
    let row = cx
        .db()
        .tx(move |tx| {
            let mut uploaded_files = 0;
            let mut uploaded_bytes = 0;
            for f in &files {
                let blob = util::blob_for(tx, &f.sha256, "identity", f.size as i64, None, at)?;
                if blob.state == "ready" {
                    uploaded_files += 1;
                    uploaded_bytes += f.size as i64;
                }
                tx.insert(&UploadFileRow {
                    session_id: id,
                    path: f.path.clone(),
                    original_sha256: f.sha256.clone(),
                    original_size: f.size as i64,
                    media_type: util::mime(&f.path, f.content_type.as_deref()),
                    state: if blob.state == "ready" { "ready" } else { "pending" }.into(),
                    blob_id: Some(blob.id),
                    attempt: util::random_token(),
                })?;
            }
            for c in &chunks {
                tx.delete::<UploadChunkRow>(&(id, c.chunk_index.clone()))?;
            }
            tx.edit::<UploadSessionRow>(&id, |u| {
                u.manifest_complete = true;
                u.file_count = files.len() as i64;
                u.original_bytes = total as i64;
                u.uploaded_files = uploaded_files;
                u.uploaded_bytes = uploaded_bytes;
                u.updated_at = at;
            })
        })
        .await?;
    info(&cx, row).await
}
async fn list(cx: Cx, r: ListDeploys) -> Result<Vec<UploadInfo>> {
    util::site_in_scope(&cx, r.site).await?;
    let rows = cx.db().all(UploadSessionRow::query().filter(UploadSessionRow::SITE_ID.eq(r.site))).await?;
    let mut all = vec![];
    for row in rows {
        all.push(info(&cx, row).await?);
    }
    Ok(all)
}
async fn get(cx: Cx, r: GetDeploy) -> Result<UploadInfo> {
    let row = load_upload(&cx, r.site, r.upload).await?;
    info(&cx, row).await
}
async fn finish(cx: Cx, r: FinishUpload) -> Result<UploadInfo> {
    let session = load_upload(&cx, r.site, r.upload).await?;
    if session.state != "collecting" || !session.manifest_complete {
        return Err(crate::fail("publish.upload_expired", "This upload cannot accept files."));
    }
    let f = cx.db().get::<UploadFileRow>((r.upload, r.path.clone())).await?.ok_or_else(crate::not_found)?;
    if f.attempt != r.attempt {
        return Err(crate::fail("publish.operation_conflict", "This upload attempt is stale."));
    }
    if f.state == "ready" {
        return info(&cx, session).await;
    }
    let key = util::object_key(&f.original_sha256);
    let Some((hash, size)) = cx.bucket().hash(&key).await? else {
        return Err(crate::fail("publish.upload_incomplete", "The object has not arrived."));
    };
    if size != f.original_size as u64 || hash != f.original_sha256 {
        return Err(crate::fail(
            "publish.hash_mismatch",
            "The uploaded object has the wrong size or SHA-256. Delete its pending upload session and retry with a fresh one.",
        ));
    }
    let at = crate::now_at(&cx);
    let upload = r.upload;
    let blob = f.blob_id;
    let row = cx
        .db()
        .tx(move |tx| {
            let Some(blob) = blob else { return Err(crate::fail("publish.integrity_error", "The upload has no object.")) };
            let b = tx.get::<BlobRow>(&blob)?.ok_or_else(crate::not_found)?;
            if b.sha256 != f.original_sha256 || b.codec != "identity" || b.size != f.original_size {
                return Err(crate::fail("publish.integrity_error", "The upload and stored object metadata differ."));
            }
            if b.state != "ready" {
                tx.edit::<BlobRow>(&blob, |b| {
                    b.state = "ready".into();
                    b.verified_at = Some(at);
                    b.delete_after = None;
                })?;
            }
            // One content-addressed object may serve several paths, sessions and sites.
            let mut sessions = std::collections::BTreeSet::new();
            for file in tx.all(UploadFileRow::query().filter(UploadFileRow::BLOB_ID.eq(Some(blob))))? {
                sessions.insert(file.session_id);
                tx.edit::<UploadFileRow>(&(file.session_id, file.path), |f| f.state = "ready".into())?;
            }
            // Recount only affected sessions; unrelated upload timestamps remain untouched.
            for id in sessions {
                let files = tx.all(UploadFileRow::query().filter(UploadFileRow::SESSION_ID.eq(id)))?;
                tx.edit::<UploadSessionRow>(&id, |u| {
                    u.uploaded_files = files.iter().filter(|f| f.state == "ready").count() as i64;
                    u.uploaded_bytes = files.iter().filter(|f| f.state == "ready").map(|f| f.original_size).sum();
                    if id == upload {
                        u.updated_at = at;
                    }
                })?;
            }
            tx.get::<UploadSessionRow>(&upload)?.ok_or_else(crate::not_found)
        })
        .await?;
    info(&cx, row).await
}
async fn abort(cx: Cx, r: AbortDeploy) -> Result<()> {
    let row = load_upload(&cx, r.site, r.upload).await?;
    if row.state == "finalized" {
        return Ok(());
    }
    let at = crate::now_at(&cx);
    cx.db()
        .edit::<UploadSessionRow>(r.upload, move |u| {
            u.state = "abandoned".into();
            u.updated_at = at;
        })
        .await
        .map(drop)
}

async fn finalize(cx: Cx, r: FinalizeDeploy) -> Result<ReleaseInfo> {
    util::valid_operation(&r.finalize_key)?;
    let session = load_upload(&cx, r.site, r.upload).await?;
    let site = util::site_in_scope(&cx, r.site).await?;
    util::ensure_active(&site)?;
    if session.state == "finalized" {
        if session.finalize_key.as_deref() != Some(&r.finalize_key) {
            return Err(crate::fail("publish.operation_conflict", "This session was finalized with another key."));
        }
        let release = cx.db().get::<ReleaseRow>(session.release_id.ok_or_else(crate::not_found)?).await?.ok_or_else(crate::not_found)?;
        return views::release_info_full(&cx, release).await;
    }
    if session.state != "collecting" || !session.manifest_complete {
        return Err(crate::fail("publish.upload_incomplete", "The upload is not ready to finalize."));
    }
    let upload_files = cx.db().all(UploadFileRow::query().filter(UploadFileRow::SESSION_ID.eq(r.upload))).await?;
    if upload_files.is_empty() || upload_files.iter().any(|f| f.state != "ready" || f.blob_id.is_none()) {
        return Err(crate::fail("publish.upload_incomplete", "Every object must arrive and finish verification before finalizing."));
    }
    let user = cx.user()?;
    let api_key_name = match cx.caller() {
        Principal::ApiKey { key, .. } => Some(key.to_string()),
        _ => None,
    };
    let at = crate::now_at(&cx);
    let release_id = Id::new();
    let release = cx
        .db()
        .tx(move |tx| {
            let current = tx.get::<UploadSessionRow>(&r.upload)?.ok_or_else(crate::not_found)?;
            if current.state != "collecting" || !current.manifest_complete {
                return Err(crate::fail("publish.upload_incomplete", "This upload was already finalized or abandoned."));
            }
            let site = tx.get::<SiteRow>(&r.site)?.ok_or_else(crate::not_found)?;
            util::ensure_active(&site)?;
            let config: publish_core::SiteConfig = serde_json::from_value(site.draft_config.0.clone()).map_err(Error::internal)?;
            let entries = upload_files
                .iter()
                .map(|f| {
                    publish_core::FileEntry::new(f.path.clone(), f.original_sha256.clone(), f.original_size as u64, f.media_type.clone())
                })
                .collect::<Vec<_>>();
            config.validate_for(&entries).map_err(|e| crate::fail("publish.invalid_config", e.to_string()))?;
            let number = site.next_release_number;
            let promotion = if session.promote {
                let channel = session.channel.or_else(|| {
                    tx.first(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(r.site)).filter(ChannelRow::KIND.eq("live")))
                        .ok()
                        .flatten()
                        .map(|c| c.id)
                });
                match channel {
                    Some(channel) => {
                        let c = tx.get::<ChannelRow>(&channel)?.ok_or_else(crate::not_found)?;
                        Some(Promotion {
                            channel,
                            expected_revision: c.revision,
                            operation_id: r.finalize_key.clone(),
                            applied_at: None,
                            error: None,
                        })
                    }
                    None => None,
                }
            } else {
                None
            };
            let row = ReleaseRow {
                id: release_id,
                site_id: r.site,
                number,
                status: "preparing".into(),
                source: session.kind.clone(),
                source_release_id: None,
                message: session.message.clone(),
                config: site.draft_config.clone(),
                manifest_hash: session.manifest_hash.clone(),
                file_count: session.file_count,
                original_bytes: session.original_bytes,
                gzip_bytes: 0,
                brotli_bytes: 0,
                created_by: user,
                created_at: at,
                ready_at: None,
                failed_at: None,
                last_error: None,
                operation_key: r.finalize_key.clone(),
                api_key_name,
                promotion: Json(promotion),
                prepare_generation: 0,
                prepared_files: 0,
            };
            for f in &upload_files {
                util::retain_object(tx, f.blob_id.unwrap(), at)?;
            }
            tx.insert(&row)?;
            for f in &upload_files {
                tx.insert(&ReleaseFileRow {
                    release_id,
                    path: f.path.clone(),
                    original_sha256: f.original_sha256.clone(),
                    original_size: f.original_size,
                    media_type: f.media_type.clone(),
                    identity_blob_id: f.blob_id.unwrap(),
                    gzip_blob_id: None,
                    brotli_blob_id: None,
                    compression_done: false,
                })?;
            }
            tx.edit::<SiteRow>(&r.site, |s| s.next_release_number += 1)?;
            for f in &upload_files {
                tx.delete::<UploadFileRow>(&(r.upload, f.path.clone()))?;
            }
            tx.edit::<UploadSessionRow>(&r.upload, |u| {
                u.state = "finalized".into();
                u.finalize_key = Some(r.finalize_key.clone());
                u.release_id = Some(release_id);
                u.updated_at = at;
            })?;
            tx.enqueue(PrepareRelease { release: release_id }.key(format!("prepare/{release_id}")))?;
            Ok::<_, Error>(row)
        })
        .await?;
    views::release_info_full(&cx, release).await
}

async fn releases(cx: Cx, r: ListReleases) -> Result<Vec<ReleaseInfo>> {
    util::site_in_scope(&cx, r.site).await?;
    let mut rows = cx.db().all(ReleaseRow::query().filter(ReleaseRow::SITE_ID.eq(r.site))).await?;
    rows.sort_by_key(|r| -r.number);
    if let Some(after) = r.after {
        rows.retain(|row| row.number.to_string() < after);
    }
    rows.truncate(r.count.clamp(1, 200) as usize);
    let mut result = vec![];
    for row in rows {
        result.push(views::release_info_full(&cx, row).await?);
    }
    Ok(result)
}
async fn release(cx: Cx, r: GetRelease) -> Result<ReleaseDetails> {
    util::site_in_scope(&cx, r.site).await?;
    let row = cx.db().get::<ReleaseRow>(r.release).await?.ok_or_else(crate::not_found)?;
    if row.site_id != r.site {
        return Err(crate::not_found());
    }
    let files = file_infos(&cx, r.release, 500).await?;
    Ok(ReleaseDetails { release: views::release_info_full(&cx, row).await?, files })
}
async fn file_infos(cx: &Cx, release: Id<Release>, count: usize) -> Result<Vec<ReleaseFileInfo>> {
    let mut rows = cx.db().all(ReleaseFileRow::query().filter(ReleaseFileRow::RELEASE_ID.eq(release))).await?;
    rows.sort_by(|a, b| a.path.cmp(&b.path));
    let mut result = vec![];
    for f in rows.into_iter().take(count) {
        let gzip = match f.gzip_blob_id {
            Some(id) => cx.db().get::<BlobRow>(id).await?.map(|b| b.size as u64),
            None => None,
        };
        let brotli = match f.brotli_blob_id {
            Some(id) => cx.db().get::<BlobRow>(id).await?.map(|b| b.size as u64),
            None => None,
        };
        result.push(ReleaseFileInfo {
            path: f.path,
            sha256: f.original_sha256,
            size: f.original_size as u64,
            content_type: f.media_type,
            gzip_size: gzip,
            brotli_size: brotli,
        });
    }
    Ok(result)
}
async fn files(cx: Cx, r: ReleaseFiles) -> Result<Vec<ReleaseFileInfo>> {
    util::site_in_scope(&cx, r.site).await?;
    let row = cx.db().get::<ReleaseRow>(r.release).await?.ok_or_else(crate::not_found)?;
    if row.site_id != r.site {
        return Err(crate::not_found());
    }
    let mut rows = cx.db().all(ReleaseFileRow::query().filter(ReleaseFileRow::RELEASE_ID.eq(r.release))).await?;
    rows.sort_by(|a, b| a.path.cmp(&b.path));
    if let Some(after) = r.after {
        rows.retain(|f| f.path > after);
    }
    let rows = rows.into_iter().take(r.count.clamp(1, 500) as usize).collect::<Vec<_>>();
    let mut result = Vec::new();
    for f in rows {
        let gzip = match f.gzip_blob_id {
            Some(id) => cx.db().get::<BlobRow>(id).await?.map(|b| b.size as u64),
            None => None,
        };
        let brotli = match f.brotli_blob_id {
            Some(id) => cx.db().get::<BlobRow>(id).await?.map(|b| b.size as u64),
            None => None,
        };
        result.push(ReleaseFileInfo {
            path: f.path,
            sha256: f.original_sha256,
            size: f.original_size as u64,
            content_type: f.media_type,
            gzip_size: gzip,
            brotli_size: brotli,
        });
    }
    Ok(result)
}
async fn delete_release(cx: Cx, r: DeleteRelease) -> Result<()> {
    util::site_in_scope(&cx, r.site).await?;
    let row = cx.db().get::<ReleaseRow>(r.release).await?.ok_or_else(crate::not_found)?;
    if row.site_id != r.site {
        return Err(crate::not_found());
    }
    if row.created_at != r.expected_created_at || row.manifest_hash != r.expected_manifest_hash {
        return Err(crate::fail(
            "publish.operation_conflict",
            "This release changed or its manifest does not match. Reload before deleting.",
        ));
    }
    if row.status == "preparing" {
        return Err(crate::fail("publish.release_in_use", "Preparation must finish or fail before this release can be deleted."));
    }
    if cx.db().count(ChannelRow::query().filter(ChannelRow::RELEASE_ID.eq(r.release))).await? > 0 {
        return Err(crate::fail("publish.release_in_use", "A channel still points to this release."));
    }
    cx.db()
        .tx(move |tx| {
            for f in tx.all(ReleaseFileRow::query().filter(ReleaseFileRow::RELEASE_ID.eq(r.release)))? {
                tx.delete::<ReleaseFileRow>(&(r.release, f.path))?;
            }
            tx.delete::<ReleaseRow>(&r.release)
        })
        .await
}
async fn retry(cx: Cx, r: RetryRelease) -> Result<ReleaseInfo> {
    util::site_in_scope(&cx, r.site).await?;
    let old = cx.db().get::<ReleaseRow>(r.release).await?.ok_or_else(crate::not_found)?;
    if old.site_id != r.site || old.status != "failed" {
        return Err(crate::fail("publish.release_not_ready", "Only a failed release can be prepared again."));
    }
    let row = cx
        .db()
        .tx(move |tx| {
            let row = tx.edit::<ReleaseRow>(&r.release, |v| {
                v.status = "preparing".into();
                v.last_error = None;
                v.failed_at = None;
                v.prepare_generation += 1;
            })?;
            tx.enqueue(PrepareRelease { release: r.release }.key(format!("prepare/{}", r.release)))?;
            Ok::<_, Error>(row)
        })
        .await?;
    views::release_info_full(&cx, row).await
}
