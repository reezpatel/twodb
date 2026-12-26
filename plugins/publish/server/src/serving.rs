use crate::{Cx, Publish, Result, tables::*, util};
use futures_util::StreamExt;
use http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use publish_api::Site;
use publish_core::{FileEntry, Resolved, SiteConfig, resolve_request_with_query};
use twodb_sdk::{Body, HttpReply, HttpRequest, prelude::*};

pub fn register(r: &mut Registrar<Publish>) {
    r.website(serve);
}
fn plain(status: StatusCode, text: &'static str) -> HttpReply {
    let mut reply = HttpReply::new(status, "text/plain; charset=utf-8", text);
    reply.headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    reply.headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    reply
}

async fn serve(cx: Cx, request: HttpRequest) -> HttpReply {
    let method = request.method.clone();
    if method != Method::GET && method != Method::HEAD {
        let mut r = plain(StatusCode::METHOD_NOT_ALLOWED, "Only GET and HEAD are available.");
        r.headers.insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
        return r;
    }
    let host = request.headers.get(header::HOST).and_then(|h| h.to_str().ok()).and_then(|h| publish_core::normalize_host(h).ok());
    let Some(host) = host else { return plain(StatusCode::BAD_REQUEST, "The Host header is invalid.") };
    let path = request.path.clone();
    let query = request.query.clone();
    let headers = request.headers.clone();
    match answer(cx, &host, method, path, query, headers).await {
        Ok(r) => r,
        Err(e) => {
            tracing::warn!(%host, code = %e.code, "public website failed");
            plain(StatusCode::BAD_GATEWAY, "This website is temporarily unavailable.")
        }
    }
}
async fn answer(cx: Cx, host: &str, method: Method, path: String, query: String, request_headers: HeaderMap) -> Result<HttpReply> {
    if let Some(proof) = cx.domains().challenge(host, &path).await {
        return Ok(HttpReply::new(StatusCode::OK, "text/plain", proof));
    }
    let (site, channel) = cx
        .db()
        .unfiltered("anonymous public host resolution")
        .tx({
            let host = host.to_string();
            move |tx| {
                if let Some(site) = tx.first(SiteRow::query().filter(SiteRow::HOSTNAME.eq(host.clone())).all_spaces())? {
                    let channel =
                        tx.first(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(site.id)).filter(ChannelRow::KIND.eq("live")))?;
                    return Ok::<_, Error>(Some((site, channel)));
                }
                if let Some(channel) = tx.first(ChannelRow::query().filter(ChannelRow::HOSTNAME.eq(host.clone())))? {
                    let site = tx.get::<SiteRow>(&channel.site_id)?;
                    return Ok(site.map(|s| (s, Some(channel))));
                }
                if let Some(domain) =
                    tx.first(DomainRow::query().filter(DomainRow::HOSTNAME.eq(host.clone())).filter(DomainRow::STATUS.eq("active")))?
                {
                    let site = tx.get::<SiteRow>(&domain.site_id)?;
                    let channel =
                        tx.first(ChannelRow::query().filter(ChannelRow::SITE_ID.eq(domain.site_id)).filter(ChannelRow::KIND.eq("live")))?;
                    return Ok(site.map(|s| (s, channel)));
                }
                Ok(None)
            }
        })
        .await?
        .ok_or_else(|| crate::fail("address.not_found", "No site has this hostname."))?;
    if site.status != "active" || site.suspended {
        return Ok(plain(StatusCode::SERVICE_UNAVAILABLE, "This website is offline."));
    }
    if let Some(domain) = cx
        .db()
        .unfiltered("custom website certificate check")
        .first(DomainRow::query().filter(DomainRow::HOSTNAME.eq(host.to_string())))
        .await?
        && (domain.certificate_state != "active" || domain.certificate_expires_at.is_none_or(|at| at <= crate::now_at(&cx)))
    {
        return Ok(plain(StatusCode::SERVICE_UNAVAILABLE, "The secure certificate is being renewed."));
    }
    let Some(channel) = channel else { return Ok(plain(StatusCode::NOT_FOUND, "Nothing has been published here yet.")) };
    if channel.expires_at.is_some_and(|e| e <= crate::now_at(&cx)) {
        return Ok(plain(StatusCode::NOT_FOUND, "This preview has expired."));
    }
    if host != site.hostname
        && let Some(domain) =
            cx.db().unfiltered("custom website redirect").first(DomainRow::query().filter(DomainRow::HOSTNAME.eq(host.to_string()))).await?
        && let Some(target) = domain.redirect_to
        && let Some(target) = cx.db().unfiltered("custom redirect target").get::<DomainRow>(target).await?
    {
        let location =
            format!("{}{}{}", util::public_url(&target.hostname), path, if query.is_empty() { "".into() } else { format!("?{query}") });
        let mut reply = plain(StatusCode::PERMANENT_REDIRECT, "");
        reply.headers.insert(header::LOCATION, HeaderValue::from_str(&location).map_err(Error::internal)?);
        record(&cx, site.id, channel.kind.clone(), 308, 0);
        return Ok(reply);
    }
    let Some(release_id) = channel.release_id else { return Ok(plain(StatusCode::NOT_FOUND, "Nothing has been published here yet.")) };
    let release =
        cx.db().unfiltered("anonymous immutable release resolution").get::<ReleaseRow>(release_id).await?.ok_or_else(crate::not_found)?;
    if release.status != "ready" {
        return Ok(plain(StatusCode::NOT_FOUND, "This release is not ready."));
    }
    let rows = cx
        .db()
        .unfiltered("anonymous immutable release files")
        .all(ReleaseFileRow::query().filter(ReleaseFileRow::RELEASE_ID.eq(release.id)))
        .await?;
    let entries = rows
        .iter()
        .map(|f| FileEntry::new(f.path.clone(), f.original_sha256.clone(), f.original_size as u64, f.media_type.clone()))
        .collect::<Vec<_>>();
    let config: SiteConfig = serde_json::from_value(release.config.0.clone()).map_err(Error::internal)?;
    let resolved = resolve_request_with_query(&path, &entries, &config, Some(&query))
        .map_err(|e| crate::fail("publish.invalid_config", e.to_string()))?;
    match resolved {
        Resolved::Redirect { location, status, headers } => {
            record(&cx, site.id, channel.kind.clone(), status, 0);
            let mut reply = plain(StatusCode::from_u16(status).unwrap_or(StatusCode::FOUND), "");
            reply.headers.insert(header::LOCATION, HeaderValue::from_str(&location).map_err(Error::internal)?);
            add_headers(&mut reply.headers, &headers)?;
            Ok(reply)
        }
        Resolved::NotFound { headers } => {
            let mut r = plain(StatusCode::NOT_FOUND, "Page not found.");
            add_headers(&mut r.headers, &headers)?;
            record(&cx, site.id, channel.kind.clone(), 404, 0);
            Ok(r)
        }
        Resolved::File { file, status, headers } => {
            let Some(row) = rows.iter().find(|f| f.path == file.path) else { return Ok(plain(StatusCode::NOT_FOUND, "Page not found.")) };
            let response = file_response(&cx, method, request_headers, row, &file, status, headers).await?;
            record(
                &cx,
                site.id,
                channel.kind.clone(),
                response.status.as_u16(),
                response.headers.get(header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).unwrap_or(0),
            );
            Ok(response)
        }
    }
}
fn add_headers(to: &mut HeaderMap, values: &std::collections::BTreeMap<String, String>) -> Result<()> {
    for (name, value) in values {
        let name = http::header::HeaderName::from_bytes(name.as_bytes()).map_err(Error::internal)?;
        to.insert(name, HeaderValue::from_str(value).map_err(Error::internal)?);
    }
    Ok(())
}
async fn file_response(
    cx: &Cx,
    method: Method,
    request: HeaderMap,
    row: &ReleaseFileRow,
    file: &FileEntry,
    status: u16,
    custom: std::collections::BTreeMap<String, String>,
) -> Result<HttpReply> {
    let accepts = request.get(header::ACCEPT_ENCODING).and_then(|h| h.to_str().ok()).unwrap_or_default();
    let identity = cx.db().unfiltered("public identity object").get::<BlobRow>(row.identity_blob_id).await?;
    // Range offsets are encoded representation offsets, just like a static object server. Both
    // identity and the selected compressed object use the same strict single-range parser below.
    let choose = |encoding: &str, id: Option<Id<BlobRow>>| {
        if accepts.split(',').any(|v| {
            let mut p = v.trim().split(';');
            p.next().is_some_and(|n| n.trim() == encoding)
                && p.next().and_then(|v| v.trim().strip_prefix("q=")).and_then(|v| v.parse::<f32>().ok()).unwrap_or(1.0) > 0.0
        }) {
            id
        } else {
            None
        }
    };
    let blob_id = choose("br", row.brotli_blob_id).or_else(|| choose("gzip", row.gzip_blob_id));
    let encoding = if blob_id == row.brotli_blob_id && blob_id.is_some() {
        "br"
    } else if blob_id.is_some() {
        "gzip"
    } else {
        ""
    };
    let stored = match blob_id {
        Some(id) => cx.db().unfiltered("public encoded object").get::<BlobRow>(id).await?,
        None => identity,
    };
    let Some(stored) = stored else { return Ok(plain(StatusCode::BAD_GATEWAY, "The stored website object is unavailable.")) };
    let size = stored.size as u64;
    let hash = stored.sha256;
    let etag = format!("\"{}-{}\"", &hash[..32], if encoding.is_empty() { "identity" } else { encoding });
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_str(&file.content_type).map_err(Error::internal)?);
    headers.insert(header::ETAG, HeaderValue::from_str(&etag).map_err(Error::internal)?);
    headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    headers.insert(header::REFERRER_POLICY, HeaderValue::from_static("strict-origin-when-cross-origin"));
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(if file.content_type.starts_with("text/html") || status == 404 {
            "public, max-age=0, must-revalidate"
        } else {
            "public, max-age=3600"
        }),
    );
    headers.insert(header::VARY, HeaderValue::from_static("Accept-Encoding"));
    if !encoding.is_empty() {
        headers.insert(header::CONTENT_ENCODING, HeaderValue::from_str(encoding).map_err(Error::internal)?);
    }
    add_headers(&mut headers, &custom)?;
    if request
        .get(header::IF_NONE_MATCH)
        .and_then(|h| h.to_str().ok())
        .is_some_and(|v| v.split(',').any(|t| t.trim() == etag || t.trim() == format!("W/{etag}")))
    {
        headers.insert(header::CONTENT_LENGTH, HeaderValue::from_static("0"));
        return Ok(HttpReply { status: StatusCode::NOT_MODIFIED, headers, body: futures_util::stream::empty().boxed() });
    }
    let range = match parse_range(request.get(header::RANGE).and_then(|h| h.to_str().ok()), size) {
        RangeResult::None => None,
        RangeResult::Some(r) => Some(r),
        RangeResult::Invalid => {
            headers.insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes */{size}")).unwrap());
            headers.insert(header::CONTENT_LENGTH, HeaderValue::from_static("0"));
            return Ok(HttpReply { status: StatusCode::RANGE_NOT_SATISFIABLE, headers, body: futures_util::stream::empty().boxed() });
        }
    };
    if let Some((from, to)) = range {
        let to = to.unwrap_or(size.saturating_sub(1));
        let length = to.saturating_sub(from) + 1;
        headers.insert(header::CONTENT_LENGTH, HeaderValue::from_str(&length.to_string()).unwrap());
        headers.insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes {from}-{to}/{size}")).unwrap());
    } else {
        headers.insert(header::CONTENT_LENGTH, HeaderValue::from_str(&size.to_string()).unwrap());
    }
    headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    let response_status = if range.is_some() { StatusCode::PARTIAL_CONTENT } else { StatusCode::from_u16(status).unwrap() };
    let body = if method == Method::HEAD {
        futures_util::stream::empty().boxed() as Body
    } else {
        cx.bucket().stream(&util::object_key(&hash), range).await?
    };
    Ok(HttpReply { status: response_status, headers, body })
}
enum RangeResult {
    None,
    Some((u64, Option<u64>)),
    Invalid,
}
fn parse_range(value: Option<&str>, size: u64) -> RangeResult {
    let Some(value) = value else { return RangeResult::None };
    let Some(value) = value.strip_prefix("bytes=") else { return RangeResult::Invalid };
    if value.contains(',') || size == 0 {
        return RangeResult::Invalid;
    }
    let Some((from, to)) = value.split_once('-') else { return RangeResult::Invalid };
    if from.is_empty() {
        let Ok(n) = to.parse::<u64>() else { return RangeResult::Invalid };
        if n == 0 {
            return RangeResult::Invalid;
        }
        return RangeResult::Some((size.saturating_sub(n.min(size)), Some(size - 1)));
    }
    let Ok(from) = from.parse::<u64>() else { return RangeResult::Invalid };
    if from >= size {
        return RangeResult::Invalid;
    }
    let to = if to.is_empty() {
        None
    } else {
        match to.parse::<u64>() {
            Ok(n) if n >= from => Some(n.min(size - 1)),
            _ => return RangeResult::Invalid,
        }
    };
    RangeResult::Some((from, to))
}

/// Aggregate counters only: no IP, request path, query, user agent or visitor identity is stored.
fn record(cx: &Cx, site: Id<Site>, route: String, status: u16, bytes: u64) {
    // Only aggregates enter the bounded process buffer. No IP, URL, query, UA or visitor ID is kept.
    let hour = crate::now_at(cx) / 3_600_000 * 3_600_000;
    cx.traffic().add((site.to_string(), hour, route), status, bytes, status == StatusCode::NOT_MODIFIED);
}
