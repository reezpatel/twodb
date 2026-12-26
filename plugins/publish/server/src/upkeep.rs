use crate::{Cx, DAY, Publish, Result, tables::*, util};
use publish_api::{CleanUp, RunMaintenance};
use twodb_sdk::{kernel::SpaceDeleting, prelude::*};

pub fn register(r: &mut Registrar<Publish>) {
    r.job(clean);
    r.method(run_maintenance);
    r.every("maintain", Duration::from_secs(300), maintain);
    r.on(space_deleting);
    r.worker("traffic", traffic);
}
async fn run_maintenance(cx: Cx, _: RunMaintenance) -> Result<()> {
    util::flush_traffic(&cx).await?;
    maintain(cx).await
}
async fn clean(cx: Cx, _: CleanUp) -> Result<()> {
    maintain(cx).await
}
async fn traffic(cx: Cx) -> Result<()> {
    loop {
        util::flush_traffic(&cx).await?;
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}
async fn maintain(cx: Cx) -> Result<()> {
    let at = crate::now_at(&cx);
    // Expiry changes public behavior immediately in the handler; this job clears pointers and releases
    // claims only after the grace period. Compare-and-swap prevents an old job clearing an extension.
    let expired = cx
        .db()
        .unfiltered("expiring website previews")
        .all(ChannelRow::query().filter(ChannelRow::PREVIEW_GRACE_UNTIL.lt(at)).filter(ChannelRow::KIND.eq("preview")))
        .await?;
    for c in expired {
        let id = c.id;
        let site = c.site_id;
        let revision = c.revision;
        let host = c.hostname.clone();
        let removed = cx
            .db()
            .unfiltered("removing expired previews")
            .tx(move |tx| {
                if tx.get::<ChannelRow>(&id)?.is_none_or(|c| c.revision != revision || c.preview_grace_until.is_none_or(|g| g > at)) {
                    return Ok::<bool, Error>(false);
                }
                tx.delete::<ChannelRow>(&id)?;
                tx.edit::<SiteRow>(&site, |s| s.route_revision += 1)?;
                Ok::<bool, Error>(true)
            })
            .await?;
        if removed {
            let _ = cx.server_kv().release(&host).await;
        }
    }
    cx.db()
        .unfiltered("abandoning old website uploads")
        .tx(move |tx| {
            for u in tx.all(
                UploadSessionRow::query().filter(UploadSessionRow::STATE.eq("collecting")).filter(UploadSessionRow::EXPIRES_AT.lt(at)),
            )? {
                tx.edit::<UploadSessionRow>(&u.id, |u| {
                    u.state = "abandoned".into();
                    u.updated_at = at;
                })?;
            }

            Ok::<(), Error>(())
        })
        .await?;
    delete_sites(&cx).await?;
    crate::domains::renew_due(&cx).await?;
    reconcile_claims(&cx).await?;
    // Releases: keep every channel target, the newest 20 per site, and all releases newer than 30 days.
    let sites = cx.db().unfiltered("website release retention").all(SiteRow::query().all_spaces()).await?;
    for s in sites {
        let mut releases =
            cx.db().unfiltered("website release retention").all(ReleaseRow::query().filter(ReleaseRow::SITE_ID.eq(s.id))).await?;
        releases.sort_by_key(|r| -r.number);
        for r in releases.into_iter().skip(20) {
            if r.status == "preparing" || r.ready_at.is_some_and(|t| t > at - 30 * DAY) || r.created_at > at - DAY && r.status == "failed" {
                continue;
            }
            if cx.db().unfiltered("website channel targets").count(ChannelRow::query().filter(ChannelRow::RELEASE_ID.eq(r.id))).await? > 0 {
                continue;
            }
            cx.db()
                .unfiltered("old website releases")
                .tx(move |tx| {
                    for f in tx.all(ReleaseFileRow::query().filter(ReleaseFileRow::RELEASE_ID.eq(r.id)))? {
                        tx.delete::<ReleaseFileRow>(&(r.id, f.path))?;
                    }
                    tx.delete::<ReleaseRow>(&r.id)
                })
                .await?;
        }
    }
    garbage_collect(&cx).await
}
async fn delete_sites(cx: &Cx) -> Result<()> {
    let rows =
        cx.db().unfiltered("deleting website resources").all(SiteRow::query().filter(SiteRow::STATUS.eq("deleting")).all_spaces()).await?;
    for s in rows {
        // Release claims only after public state is deleting/offline.
        for d in cx.db().unfiltered("deleting website domains").all(DomainRow::query().filter(DomainRow::SITE_ID.eq(s.id))).await? {
            let _ = cx.server_kv().release(&d.hostname).await;
        }
        for c in cx.db().unfiltered("deleting website channels").all(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(s.id))).await? {
            let _ = cx.server_kv().release(&c.hostname).await;
        }
        let _ = cx.server_kv().release(&s.hostname).await;
        let id = s.id;
        cx.db()
            .unfiltered("deleting website rows")
            .tx(move |tx| {
                for r in tx.all(ReleaseRow::query().filter(ReleaseRow::SITE_ID.eq(id)))? {
                    for f in tx.all(ReleaseFileRow::query().filter(ReleaseFileRow::RELEASE_ID.eq(r.id)))? {
                        tx.delete::<ReleaseFileRow>(&(r.id, f.path))?;
                    }
                    tx.delete::<ReleaseRow>(&r.id)?;
                }
                for c in tx.all(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(id)))? {
                    tx.delete::<ChannelRow>(&c.id)?;
                }
                for d in tx.all(DomainRow::query().filter(DomainRow::SITE_ID.eq(id)))? {
                    tx.delete::<DomainRow>(&d.id)?;
                }
                for u in tx.all(UploadSessionRow::query().filter(UploadSessionRow::SITE_ID.eq(id)))? {
                    for f in tx.all(UploadFileRow::query().filter(UploadFileRow::SESSION_ID.eq(u.id)))? {
                        tx.delete::<UploadFileRow>(&(u.id, f.path))?;
                    }
                    for chunk in tx.all(UploadChunkRow::query().filter(UploadChunkRow::SESSION_ID.eq(u.id)))? {
                        tx.delete::<UploadChunkRow>(&(u.id, chunk.chunk_index))?;
                    }
                    tx.delete::<UploadSessionRow>(&u.id)?;
                }
                for a in tx.all(AuditRow::query().filter(AuditRow::SITE_ID.eq(id)))? {
                    tx.delete::<AuditRow>(&(id, a.operation_id))?;
                }
                for a in tx.all(AccessLogAggRow::query().filter(AccessLogAggRow::SITE_ID.eq(id)))? {
                    tx.delete::<AccessLogAggRow>(&(id, a.hour, a.route_kind))?;
                }
                tx.delete::<SiteRow>(&id)
            })
            .await?;
    }
    Ok(())
}
async fn garbage_collect(cx: &Cx) -> Result<()> {
    let at = crate::now_at(cx);
    // Pending objects can be quarantined after a wrong upload. Their grace lets another legitimate
    // session finish the same content before collection.
    let pending = cx
        .db()
        .unfiltered("expired pending website objects")
        .all(BlobRow::query().filter(BlobRow::STATE.eq("pending")).filter(BlobRow::CREATED_AT.lt(at - DAY)))
        .await?;
    for b in pending {
        let id = b.id;
        cx.db()
            .unfiltered("marking expired pending website objects")
            .tx(move |tx| {
                if util::object_used(tx, id)? {
                    return Ok(());
                }
                tx.edit::<BlobRow>(&id, |b| {
                    b.state = "deleting".into();
                    b.delete_after = Some(at);
                })?;
                Ok::<(), Error>(())
            })
            .await?;
    }
    let candidates = cx
        .db()
        .unfiltered("finding unreferenced website objects")
        .all(BlobRow::query().filter(BlobRow::STATE.eq("ready")).filter(BlobRow::CREATED_AT.lt(at - DAY)))
        .await?;
    for b in candidates {
        let id = b.id;
        cx.db()
            .unfiltered("marking root-free website objects")
            .tx(move |tx| {
                if util::object_used(tx, id)? {
                    return Ok(());
                }
                tx.edit::<BlobRow>(&id, |b| {
                    b.state = "deleting".into();
                    b.delete_after = Some(at + DAY);
                })?;
                Ok::<(), Error>(())
            })
            .await?;
    }
    let purge = cx
        .db()
        .unfiltered("purging old unreferenced website objects")
        .all(BlobRow::query().filter(BlobRow::STATE.eq("deleting")).filter(BlobRow::DELETE_AFTER.lt(at)))
        .await?;
    for b in purge {
        let id = b.id;
        let checked = cx
            .db()
            .unfiltered("last website object root check")
            .tx(move |tx| {
                if util::object_used(tx, id)? {
                    return Ok(false);
                }
                tx.edit::<BlobRow>(&id, |b| {
                    b.state = "purging".into();
                })?;
                Ok::<bool, Error>(true)
            })
            .await?;
        if !checked {
            continue;
        }
        match cx.bucket().delete(&crate::util::object_key(&b.sha256)).await {
            Ok(()) => {
                cx.db().unfiltered("removing purged website object row").delete::<BlobRow>(id).await?;
            }
            Err(e) => {
                let message = e.message.to_string();
                tracing::warn!(blob = %id, error = %message, "website object deletion will retry");
                cx.db()
                    .unfiltered("retrying website object deletion")
                    .edit::<BlobRow>(id, move |b| {
                        b.state = "deleting".into();
                        b.last_error = Some(message);
                    })
                    .await?;
            }
        }
    }
    Ok(())
}
async fn reconcile_claims(cx: &Cx) -> Result<()> {
    let at = crate::now_at(cx);
    let expired = cx
        .db()
        .unfiltered("expired custom website reservations")
        .all(
            DomainRow::query()
                .filter(DomainRow::STATUS.eq("pending"))
                .filter(DomainRow::OWNERSHIP_VERIFIED.eq(false))
                .filter(DomainRow::PENDING_EXPIRES_AT.lt(at)),
        )
        .await?;
    for d in expired {
        let id = d.id;
        let hostname = d.hostname.clone();
        let deleted = cx
            .db()
            .unfiltered("deleting expired custom website reservation")
            .tx(move |tx| {
                let Some(current) = tx.get::<DomainRow>(&id)? else { return Ok::<bool, Error>(false) };
                if current.ownership_verified || current.pending_expires_at.is_none_or(|e| e > at) {
                    return Ok(false);
                }
                tx.delete::<DomainRow>(&id)?;
                Ok::<bool, Error>(true)
            })
            .await?;
        if deleted {
            let _ = cx.domains().forget(&hostname).await;
            let _ = cx.server_kv().release(&hostname).await;
        }
    }
    Ok(())
}

async fn space_deleting(cx: Cx, e: SpaceDeleting) -> Result<()> {
    let rows = cx.db().unfiltered("a space with websites is deleted").all(SiteRow::query().in_spaces(&[e.space])).await?;
    for s in rows {
        if cx
            .db()
            .unfiltered("checking all website spaces")
            .tx(move |tx| tx.spaces_of::<SiteRow>(&s.id))
            .await?
            .iter()
            .any(|space| *space != e.space)
        {
            continue;
        }
        cx.db()
            .unfiltered("taking websites offline before space deletion")
            .edit::<SiteRow>(s.id, |s| {
                s.status = "deleting".into();
                s.route_revision += 1;
            })
            .await?;
    }
    maintain(cx).await
}
