use crate::{Cx, DAY, Publish, Result, tables::*, util, views};
use publish_api::*;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Publish>) {
    r.method(list);
    r.method(add);
    r.method(verify);
    r.method(retry);
    r.method(routing);
    r.method(remove);
}
async fn list(cx: Cx, r: ListDomains) -> Result<Vec<DomainInfo>> {
    let site = util::site_in_scope(&cx, r.site).await?;
    Ok(cx
        .db()
        .all(DomainRow::query().filter(DomainRow::SITE_ID.eq(r.site)))
        .await?
        .into_iter()
        .map(|d| views::domain_info(d, site.hostname.clone()))
        .collect())
}
async fn add(cx: Cx, r: AddDomain) -> Result<DomainInfo> {
    util::valid_operation(&r.operation_id)?;
    let site = util::site_in_scope(&cx, r.site).await?;
    util::ensure_active(&site)?;
    let hostname = publish_core::normalize_host(&r.hostname).map_err(|e| crate::fail("publish.invalid_config", e.to_string()))?;
    let base = util::base_domain()
        .ok_or_else(|| crate::fail("publish.not_configured", "Set TWODB_SITES_DOMAIN before adding a custom domain."))?;
    if hostname == site.hostname || hostname == base || hostname.ends_with(&format!(".{base}")) {
        return Err(crate::fail("publish.host_taken", "Use the built-in address separately."));
    }
    let at = crate::now_at(&cx);
    let id = Id::new();
    let token = util::random_token();
    let request_hash = util::hash(&serde_json::json!({"site":site.id,"hostname":hostname,"owner":cx.user()?}))?;
    if let Some(old) = cx.db().get::<AuditRow>((site.id, r.operation_id.clone())).await? {
        if old.request_hash != request_hash {
            return Err(crate::fail("publish.operation_conflict", "This operation id belongs to another hostname."));
        }
        let id = serde_json::from_value(old.result.0["domain"].clone()).map_err(Error::internal)?;
        let row = cx.db().get::<DomainRow>(id).await?.ok_or_else(crate::not_found)?;
        return Ok(views::domain_info(row, site.hostname));
    }
    if cx.db().count(DomainRow::query().filter(DomainRow::SITE_ID.eq(site.id))).await?
        >= crate::sites::current_limits(&cx).await.channels as u64
    {
        return Err(crate::fail("publish.limit_exceeded", "This site has reached its domain limit."));
    }
    cx.server_kv().claim(&hostname).await.map_err(|_| crate::fail("publish.host_taken", "Another site already claims this hostname."))?;
    let row = DomainRow {
        id,
        site_id: r.site,
        hostname: hostname.clone(),
        status: "pending".into(),
        certificate_state: "pending".into(),
        certificate_expires_at: None,
        ownership_verified: false,
        route_verified: false,
        redirect_to: None,
        last_checked_at: None,
        next_attempt_at: None,
        attempts: 0,
        txt_name: format!("_twodb-publish.{hostname}"),
        txt_value: format!("twodb-publish={token}"),
        last_error: None,
        created_at: at,
        pending_expires_at: Some(at + DAY),
    };
    let operation = r.operation_id;
    let value = request_hash;
    if let Err(e) = cx
        .db()
        .tx(move |tx| {
            tx.insert(&row)?;
            tx.insert(&AuditRow {
                site_id: site.id,
                operation_id: operation,
                request_hash: value,
                result: Json(serde_json::json!({"domain":id})),
                created_at: at,
            })
        })
        .await
    {
        let _ = cx.server_kv().release(&hostname).await;
        return Err(e);
    }
    let row = cx.db().get::<DomainRow>(id).await?.ok_or_else(crate::not_found)?;
    Ok(views::domain_info(row, site.hostname))
}
async fn verify(cx: Cx, r: VerifyDomain) -> Result<DomainInfo> {
    let site = util::site_in_scope(&cx, r.site).await?;
    util::ensure_active(&site)?;
    let domain = cx.db().get::<DomainRow>(r.domain).await?.ok_or_else(crate::not_found)?;
    if domain.site_id != r.site {
        return Err(crate::not_found());
    }
    if domain.status == "active" && domain.certificate_state == "active" {
        return Ok(views::domain_info(domain, site.hostname));
    }
    let at = crate::now_at(&cx);
    let info = views::domain_info(domain.clone(), site.hostname.clone());
    cx.db()
        .edit::<DomainRow>(r.domain, move |d| {
            d.status = "verifying".into();
            d.certificate_state = if d.ownership_verified && d.route_verified { "issuing".into() } else { "pending".into() };
            d.last_checked_at = Some(at);
            d.attempts = d.attempts.saturating_add(1);
            d.last_error = None;
        })
        .await?;
    let result = cx.domains().verify_and_issue(&info).await;
    let (ownership, route, certificate, problem) = match result {
        Ok(result) => result,
        Err(e) => {
            let message = e.message.to_string();
            let row = cx
                .db()
                .edit::<DomainRow>(r.domain, move |d| {
                    d.status = "failed".into();
                    d.last_error = Some(message);
                    d.last_checked_at = Some(at);
                })
                .await?;
            return Ok(views::domain_info(row, site.hostname));
        }
    };
    let acme_enabled = cx.domains().enabled();
    let row = cx
        .db()
        .edit::<DomainRow>(r.domain, move |d| {
            d.ownership_verified = ownership;
            d.route_verified = route;
            d.last_checked_at = Some(at);
            if let Some(c) = certificate {
                d.certificate_state = "active".into();
                d.certificate_expires_at = Some(c.expires_at);
                d.status = "active".into();
                d.pending_expires_at = None;
                d.next_attempt_at = None;
                d.last_error = None;
            } else {
                let issuing = ownership && route && acme_enabled;
                d.status = if ownership && route { "verified".into() } else { "pending".into() };
                d.certificate_state = if issuing { "failed".into() } else { "pending".into() };
                d.next_attempt_at = issuing.then_some(at + crate::HOUR);
                d.last_error = problem;
            }
        })
        .await?;
    cx.emit(DomainChanged { site: r.site, domain: r.domain, status: row.status.clone() }).await?;
    Ok(views::domain_info(row, site.hostname))
}
async fn retry(cx: Cx, r: RetryDomain) -> Result<DomainInfo> {
    util::valid_operation(&r.operation_id)?;
    let site = util::site_in_scope(&cx, r.site).await?;
    let old = cx.db().get::<DomainRow>(r.domain).await?.ok_or_else(crate::not_found)?;
    if old.site_id != r.site {
        return Err(crate::not_found());
    }
    let at = crate::now_at(&cx);
    let row = if old.pending_expires_at.is_some_and(|e| e <= at) && !old.ownership_verified {
        let token = format!("twodb-publish={}", util::random_token());
        cx.db()
            .edit::<DomainRow>(r.domain, move |d| {
                d.txt_value = token;
                d.pending_expires_at = Some(at + DAY);
                d.status = "pending".into();
                d.last_error = None;
                d.attempts = 0;
            })
            .await?
    } else {
        cx.db()
            .edit::<DomainRow>(r.domain, |d| {
                d.status = "pending".into();
                d.last_error = None;
                d.next_attempt_at = None;
            })
            .await?
    };
    Ok(views::domain_info(row, site.hostname))
}
async fn routing(cx: Cx, r: SetDomainRouting) -> Result<DomainInfo> {
    let site = util::site_in_scope(&cx, r.site).await?;
    let old = cx.db().get::<DomainRow>(r.domain).await?.ok_or_else(crate::not_found)?;
    if old.site_id != r.site {
        return Err(crate::not_found());
    }
    if let Some(target) = r.redirect_to {
        let target = cx.db().get::<DomainRow>(target).await?.ok_or_else(crate::not_found)?;
        if target.site_id != r.site || target.id == r.domain || target.status != "active" || target.redirect_to.is_some() {
            return Err(crate::fail("publish.invalid_config", "Choose an active primary hostname of this same site, not a redirect."));
        }
    }
    if old.status != "active" {
        return Err(crate::fail("publish.domain_not_ready", "Verify and issue the certificate before changing routing."));
    }
    let id = r.domain;
    let redirect = r.redirect_to;
    let site_id = r.site;
    let row = cx
        .db()
        .tx(move |tx| {
            let d = tx.edit::<DomainRow>(&id, |d| d.redirect_to = redirect)?;
            tx.edit::<SiteRow>(&site_id, |s| s.route_revision += 1)?;
            Ok::<_, Error>(d)
        })
        .await?;
    Ok(views::domain_info(row, site.hostname))
}
async fn remove(cx: Cx, r: RemoveDomain) -> Result<()> {
    util::site_in_scope(&cx, r.site).await?;
    let domain = cx.db().get::<DomainRow>(r.domain).await?.ok_or_else(crate::not_found)?;
    if domain.site_id != r.site {
        return Err(crate::not_found());
    }
    cx.db()
        .tx(move |tx| {
            tx.delete::<DomainRow>(&r.domain)?;
            tx.edit::<SiteRow>(&r.site, |s| s.route_revision += 1)?;
            Ok::<(), Error>(())
        })
        .await?;
    let _ = cx.domains().forget(&domain.hostname).await;
    cx.server_kv().release(&domain.hostname).await.map(drop)
}

/// Renew active certificates before expiry. An old valid certificate is retained on failure.
pub async fn renew_due(cx: &Cx) -> Result<()> {
    let at = crate::now_at(cx);
    let domains = cx
        .db()
        .unfiltered("certificate renewal")
        .all(DomainRow::query().filter(DomainRow::STATUS.eq("active")).filter(DomainRow::CERTIFICATE_EXPIRES_AT.lt(at + 30 * DAY)))
        .await?;
    for d in domains {
        if d.next_attempt_at.is_some_and(|next| next > at) {
            continue;
        }
        match cx.domains().renew(&d.hostname).await {
            Ok(cert) => {
                cx.db()
                    .unfiltered("persist renewed website certificate")
                    .edit::<DomainRow>(d.id, move |row| {
                        row.certificate_state = "active".into();
                        row.certificate_expires_at = Some(cert.expires_at);
                        row.next_attempt_at = None;
                        row.last_error = None;
                    })
                    .await?;
            }
            Err(e) => {
                let message = e.message.to_string();
                cx.db()
                    .unfiltered("report website certificate renewal failure")
                    .edit::<DomainRow>(d.id, move |row| {
                        if row.certificate_expires_at.is_none_or(|expiry| expiry <= at) {
                            row.certificate_state = "failed".into();
                        }
                        row.last_error = Some(format!("Certificate renewal will retry: {message}"));
                        row.next_attempt_at = Some(at + crate::HOUR);
                        row.last_checked_at = Some(at);
                    })
                    .await?;
            }
        }
    }
    Ok(())
}
