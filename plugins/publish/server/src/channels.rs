use crate::{Cx, Error, Publish, Result, tables::*, util, views};
use publish_api::*;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Publish>) {
    r.method(list);
    r.method(create);
    r.method(update);
    r.method(promote);
    r.method(delete_channel);
    r.job(prepare);
}
async fn channel(cx: &Cx, site: Id<Site>, id: Id<Channel>) -> Result<ChannelRow> {
    util::site_in_scope(cx, site).await?;
    let row = cx.db().get::<ChannelRow>(id).await?.ok_or_else(crate::not_found)?;
    if row.site_id != site {
        return Err(crate::not_found());
    }
    Ok(row)
}
async fn info(cx: &Cx, row: ChannelRow) -> Result<ChannelInfo> {
    let release = match row.release_id {
        Some(id) => cx.db().get::<ReleaseRow>(id).await?,
        None => None,
    };
    Ok(views::channel_info(row, release))
}
async fn list(cx: Cx, r: ListChannels) -> Result<Vec<ChannelInfo>> {
    util::site_in_scope(&cx, r.site).await?;
    let rows = cx.db().all(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(r.site))).await?;
    let mut out = vec![];
    for c in rows {
        out.push(info(&cx, c).await?);
    }
    Ok(out)
}
async fn create(cx: Cx, r: CreateChannel) -> Result<ChannelInfo> {
    util::valid_operation(&r.operation_id)?;
    util::validate_expiry(r.expires_at, crate::now_at(&cx))?;
    let site = util::site_in_scope(&cx, r.site).await?;
    util::ensure_active(&site)?;
    let name =
        publish_core::validate_channel(&r.name).map(str::to_owned).map_err(|e| crate::fail("publish.invalid_config", e.to_string()))?;
    if name == "live" {
        return Err(crate::fail("publish.invalid_config", "The live channel already exists."));
    }
    let request_hash = util::hash(&serde_json::json!({"site":r.site,"name":name,"expires_at":r.expires_at,"owner":cx.user()?}))?;
    if let Some(c) = cx
        .db()
        .first(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(r.site)).filter(ChannelRow::OPERATION_ID.eq(r.operation_id.clone())))
        .await?
    {
        if c.request_hash != request_hash {
            return Err(crate::fail("publish.operation_conflict", "This preview operation id belongs to another request."));
        }
        return info(&cx, c).await;
    }
    if cx.db().first(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(r.site)).filter(ChannelRow::NAME.eq(name.clone()))).await?.is_some()
    {
        return Err(crate::fail("publish.operation_conflict", "This preview name is already in use."));
    }
    if cx.db().count(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(r.site))).await?
        >= crate::sites::current_limits(&cx).await.channels as u64
    {
        return Err(crate::fail("publish.limit_exceeded", "This site has reached its channel limit."));
    }
    let hostname = util::hostname(&site.slug, Some(&name))?;
    cx.server_kv().claim(&hostname).await.map_err(|_| crate::fail("publish.host_taken", "That preview address is already in use."))?;
    let at = crate::now_at(&cx);
    let id = Id::new();
    let row = ChannelRow {
        id,
        site_id: r.site,
        name,
        kind: "preview".into(),
        hostname: hostname.clone(),
        release_id: None,
        revision: 0,
        expires_at: Some(r.expires_at),
        preview_grace_until: Some(r.expires_at + crate::DAY),
        operation_id: r.operation_id,
        request_hash,
        created_by: cx.user()?,
        created_at: at,
        updated_at: at,
    };
    if let Err(e) = cx.db().insert(&row).await {
        let _ = cx.server_kv().release(&hostname).await;
        return Err(e);
    }
    info(&cx, row).await
}
async fn update(cx: Cx, r: UpdateChannel) -> Result<ChannelInfo> {
    util::validate_expiry(r.expires_at, crate::now_at(&cx))?;
    let old = channel(&cx, r.site, r.channel).await?;
    if old.kind != "preview" || old.revision != r.expected_revision {
        return Err(crate::fail("publish.channel_changed", "This channel changed. Refresh and try again."));
    }
    let at = crate::now_at(&cx);
    let expiry = r.expires_at;
    let site = r.site;
    let id = r.channel;
    let row = cx
        .db()
        .tx(move |tx| {
            let c = tx.edit::<ChannelRow>(&id, |c| {
                c.expires_at = Some(expiry);
                c.preview_grace_until = Some(expiry + crate::DAY);
                c.revision += 1;
                c.updated_at = at;
            })?;
            tx.edit::<SiteRow>(&site, |s| s.route_revision += 1)?;
            Ok::<_, Error>(c)
        })
        .await?;
    info(&cx, row).await
}

pub fn promote_tx(
    tx: &crate::Tx<'_>,
    site: Id<Site>,
    channel: Id<Channel>,
    release: Id<Release>,
    expected_revision: i64,
    operation_id: String,
    rollback: bool,
) -> Result<ChannelRow> {
    let request_hash = util::hash(
        &serde_json::json!({"site":site,"channel":channel,"release":release,"expected_revision":expected_revision,"rollback":rollback}),
    )?;
    if let Some(old) = tx.get::<AuditRow>(&(site, operation_id.clone()))? {
        if old.request_hash != request_hash {
            return Err(crate::fail("publish.operation_conflict", "This promotion operation id has another request."));
        }
        return tx.get::<ChannelRow>(&channel)?.ok_or_else(crate::not_found);
    }
    let s = tx.get::<SiteRow>(&site)?.ok_or_else(crate::not_found)?;
    util::ensure_active(&s)?;
    let c = tx.get::<ChannelRow>(&channel)?.ok_or_else(crate::not_found)?;
    if c.site_id != site || c.revision != expected_revision {
        return Err(crate::fail("publish.channel_changed", "This channel changed. Refresh and try again."));
    }
    if c.expires_at.is_some_and(|at| at <= tx.now()) {
        return Err(crate::fail("publish.site_unavailable", "Extend this expired preview before promoting it."));
    }
    let rel = tx.get::<ReleaseRow>(&release)?.ok_or_else(crate::not_found)?;
    if rel.site_id != site || rel.status != "ready" {
        return Err(crate::fail("publish.release_not_ready", "Only a ready release of this site can be promoted."));
    }
    let at = tx.now();
    let result = tx.edit::<ChannelRow>(&channel, |c| {
        c.release_id = Some(release);
        c.revision += 1;
        c.updated_at = at;
    })?;
    let site_row = tx.edit::<SiteRow>(&site, |s| {
        s.route_revision += 1;
        s.updated_at = at;
    })?;
    tx.insert(&AuditRow {
        site_id: site,
        operation_id,
        request_hash,
        result: Json(serde_json::json!({"channel":channel,"release":release,"revision":result.revision})),
        created_at: at,
    })?;
    tx.emit(ReleasePromoted { site, channel, release, route_revision: site_row.route_revision })?;
    Ok(result)
}
async fn promote(cx: Cx, r: PromoteChannel) -> Result<ChannelInfo> {
    util::valid_operation(&r.operation_id)?;
    util::site_in_scope(&cx, r.site).await?;
    let row = cx.db().tx(move |tx| promote_tx(tx, r.site, r.channel, r.release, r.expected_revision, r.operation_id, r.rollback)).await?;
    info(&cx, row).await
}
async fn delete_channel(cx: Cx, r: DeleteChannel) -> Result<()> {
    let old = channel(&cx, r.site, r.channel).await?;
    if old.kind != "preview" || old.revision != r.expected_revision {
        return Err(crate::fail("publish.channel_changed", "This channel changed. Refresh and try again."));
    }
    let id = r.channel;
    let site = r.site;
    cx.db()
        .tx(move |tx| {
            tx.delete::<ChannelRow>(&id)?;
            tx.edit::<SiteRow>(&site, |s| s.route_revision += 1)?;
            Ok::<(), Error>(())
        })
        .await?;
    cx.server_kv().release(&old.hostname).await.map(drop)
}

async fn prepare(cx: Cx, job: PrepareRelease) -> Result<()> {
    let Some(release) = cx.db().unfiltered("preparing immutable website releases").get::<ReleaseRow>(job.release).await? else {
        return Ok(());
    };
    if release.status != "preparing" {
        return Ok(());
    }
    let result = prepare_files(&cx, &release).await;
    match result {
        Ok((gzip, brotli)) => {
            let at = crate::now_at(&cx);
            let id = release.id;
            cx.db()
                .unfiltered("finishing immutable website releases")
                .tx(move |tx| {
                    let current = tx.get::<ReleaseRow>(&id)?.ok_or_else(crate::not_found)?;
                    if current.status != "preparing" {
                        return Ok(());
                    }
                    let files = tx.all(ReleaseFileRow::query().filter(ReleaseFileRow::RELEASE_ID.eq(id)))?;
                    if files.is_empty() || files.iter().any(|f| !f.compression_done) {
                        return Err(crate::fail("publish.integrity_error", "The release manifest is incomplete."));
                    }
                    let ready = tx.edit::<ReleaseRow>(&id, |r| {
                        r.status = "ready".into();
                        r.ready_at = Some(at);
                        r.gzip_bytes = gzip;
                        r.brotli_bytes = brotli;
                    })?;
                    tx.emit(ReleaseReady { site: ready.site_id, release: id })?;
                    if let Some(p) = ready.promotion.0.clone() {
                        match promote_tx(tx, ready.site_id, p.channel, id, p.expected_revision, p.operation_id.clone(), false) {
                            Ok(_) => {
                                tx.edit::<ReleaseRow>(&id, |r| {
                                    if let Some(p) = r.promotion.0.as_mut() {
                                        p.applied_at = Some(at);
                                        p.error = None;
                                    }
                                })?;
                            }
                            Err(e) if e.code == "publish.channel_changed" => {
                                tx.edit::<ReleaseRow>(&id, |r| {
                                    if let Some(p) = r.promotion.0.as_mut() {
                                        p.error = Some(e.message.to_string());
                                    }
                                })?;
                            }
                            Err(e) => return Err(e),
                        }
                    }
                    Ok(())
                })
                .await
        }
        Err(e) => {
            let at = crate::now_at(&cx);
            let message = e.message.to_string();
            cx.db()
                .unfiltered("recording website preparation failure")
                .edit::<ReleaseRow>(release.id, move |r| {
                    r.status = "failed".into();
                    r.failed_at = Some(at);
                    r.last_error = Some(message);
                })
                .await
                .map(drop)
        }
    }
}
async fn prepare_files(cx: &Cx, release: &ReleaseRow) -> Result<(i64, i64)> {
    let files = cx
        .db()
        .unfiltered("website release preparation")
        .all(ReleaseFileRow::query().filter(ReleaseFileRow::RELEASE_ID.eq(release.id)))
        .await?;
    let mut ordered = files.clone();
    ordered.sort_by(|a, b| a.path.cmp(&b.path));
    for f in ordered {
        if f.compression_done {
            continue;
        }
        let identity =
            cx.db().unfiltered("website release objects").get::<BlobRow>(f.identity_blob_id).await?.ok_or_else(crate::not_found)?;
        if identity.state != "ready" {
            return Err(crate::fail("publish.integrity_error", "An identity object is not ready."));
        }
        let bytes = cx.bucket().get(&util::object_key(&identity.sha256)).await?;
        if util::bytes_hash(&bytes) != identity.sha256 {
            return Err(crate::fail("publish.hash_mismatch", "Stored identity bytes failed SHA-256 verification."));
        }
        let (mut gzip, mut brotli) = (None, None);
        if compressible(&f.media_type) && bytes.len() >= 512 && bytes.len() <= 64 << 20 {
            use std::io::Write;
            let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
            enc.write_all(&bytes).map_err(Error::internal)?;
            let gz = enc.finish().map_err(Error::internal)?;
            if gz.len() + 64 < bytes.len() {
                gzip = Some((util::bytes_hash(&gz), gz));
            }
            let mut br = Vec::new();
            {
                let mut writer = brotli::CompressorWriter::new(&mut br, 4096, 5, 22);
                writer.write_all(&bytes).map_err(Error::internal)?;
            }
            if br.len() + 64 < bytes.len() {
                brotli = Some((util::bytes_hash(&br), br));
            }
        }
        // Immutable create-only puts are retried safely; the hash is checked before either write.
        for (_, bytes) in [&gzip, &brotli].into_iter().flatten() {
            let hash = util::bytes_hash(bytes);
            if cx.bucket().size(&util::object_key(&hash)).await?.is_none() {
                cx.bucket().put(&util::object_key(&hash), bytes.clone()).await?;
            }
        }
        let at = crate::now_at(cx);
        let id = release.id;
        let path = f.path.clone();
        cx.db()
            .unfiltered("attaching prepared website encodings")
            .tx(move |tx| {
                let current = tx.get::<ReleaseRow>(&id)?.ok_or_else(crate::not_found)?;
                if current.status != "preparing" {
                    return Err(crate::fail("publish.operation_conflict", "Release preparation is no longer current."));
                }
                let identity = tx.get::<BlobRow>(&f.identity_blob_id)?.ok_or_else(crate::not_found)?;
                util::retain_object(tx, identity.id, at)?;
                let variant = |data: &Option<(String, Vec<u8>)>, codec: &str| -> Result<Option<Id<BlobRow>>> {
                    let Some((hash, bytes)) = data else { return Ok(None) };
                    let blob = util::blob_for(tx, hash, codec, bytes.len() as i64, Some(f.identity_blob_id), at)?;
                    Ok(Some(blob.id))
                };
                let gzip_id = variant(&gzip, "gzip")?;
                let br_id = variant(&brotli, "br")?;
                let gz_size = gzip_id.as_ref().and_then(|id| tx.get::<BlobRow>(id).ok().flatten()).map_or(0, |b| b.size);
                let br_size = br_id.as_ref().and_then(|id| tx.get::<BlobRow>(id).ok().flatten()).map_or(0, |b| b.size);
                let done = tx.edit::<ReleaseFileRow>(&(id, path.clone()), |file| {
                    file.gzip_blob_id = gzip_id;
                    file.brotli_blob_id = br_id;
                    file.compression_done = true;
                })?;
                tx.edit::<ReleaseRow>(&id, |r| {
                    r.prepared_files += 1;
                    r.gzip_bytes += gz_size;
                    r.brotli_bytes += br_size;
                })?;
                let _ = done;
                Ok(())
            })
            .await?;
    }
    let release_id = release.id;
    let totals = cx
        .db()
        .unfiltered("completed website variant totals")
        .tx(move |tx| {
            let files = tx.all(ReleaseFileRow::query().filter(ReleaseFileRow::RELEASE_ID.eq(release_id)))?;
            let mut gzip = 0;
            let mut brotli = 0;
            for f in files {
                if let Some(id) = f.gzip_blob_id {
                    gzip += tx.get::<BlobRow>(&id)?.map_or(0, |b| b.size);
                }
                if let Some(id) = f.brotli_blob_id {
                    brotli += tx.get::<BlobRow>(&id)?.map_or(0, |b| b.size);
                }
            }
            Ok::<(i64, i64), Error>((gzip, brotli))
        })
        .await?;
    Ok(totals)
}

fn compressible(kind: &str) -> bool {
    kind.starts_with("text/")
        || ["application/json", "application/xml", "image/svg+xml", "application/wasm", "text/javascript"]
            .iter()
            .any(|k| kind.starts_with(k))
}
