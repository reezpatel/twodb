use crate::{Cx, DAY, Error, HOUR, Result, fail, tables::*};
use publish_api::*;
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};
use twodb_sdk::prelude::*;

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}
pub fn hash(value: &impl serde::Serialize) -> Result<String> {
    let bytes = serde_json::to_vec(value).map_err(Error::internal)?;
    Ok(hex::encode(Sha256::digest(bytes)))
}
pub fn bytes_hash(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}
pub fn decode_hash(hash: &str) -> Result<Vec<u8>> {
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return Err(fail("publish.invalid_manifest", "A SHA-256 hash must contain 64 lowercase hexadecimal digits."));
    }
    hex::decode(hash).map_err(|_| fail("publish.invalid_manifest", "A SHA-256 hash must be lowercase hexadecimal."))
}
/// Content is immutable. The codec is part of the row identity, never part of its object key.
pub fn object_key(hash: &str) -> String {
    debug_assert!(decode_hash(hash).is_ok());
    format!("objects/{}/{}", &hash[..2], hash)
}
pub fn base_domain() -> Option<String> {
    std::env::var("TWODB_SITES_DOMAIN").ok().and_then(|v| publish_core::normalize_host(&v).ok()).filter(|v| v.contains('.'))
}
pub fn hostname(slug: &str, channel: Option<&str>) -> Result<String> {
    let base = base_domain().ok_or_else(|| {
        fail("publish.not_configured", "The administrator must set a valid TWODB_SITES_DOMAIN before sites can be created.")
    })?;
    let host = match channel {
        Some(c) => format!("{c}--{slug}.{base}"),
        None => format!("{slug}.{base}"),
    };
    publish_core::normalize_host(&host).map_err(|e| fail("publish.invalid_config", format!("The site address is invalid: {}", e.message)))
}
pub fn public_url(host: &str) -> String {
    let scheme = if std::env::var("TWODB_SITES_HTTP").is_ok() { "http" } else { "https" };
    format!("{scheme}://{host}")
}
pub fn random_token() -> String {
    let mut bytes = [0u8; 24];
    rand::fill(&mut bytes);
    hex::encode(bytes)
}
pub fn valid_operation(s: &str) -> Result<()> {
    if s.len() < 8 || s.len() > 128 || !s.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b)) {
        Err(fail("publish.operation_conflict", "Use an operation id of 8 to 128 letters, digits, '-' or '_'."))
    } else {
        Ok(())
    }
}
pub fn validate_expiry(at: i64, now: i64) -> Result<()> {
    if at < now + HOUR || at > now + 30 * DAY {
        Err(fail("publish.invalid_config", "A preview expires between one hour and 30 days from now."))
    } else {
        Ok(())
    }
}
pub async fn site_in_scope(cx: &Cx, site: Id<Site>) -> Result<SiteRow> {
    let found = cx.db().get::<SiteRow>(site).await?.ok_or_else(crate::not_found)?;
    if cx.scope().spaces.len() != 1 {
        return Err(fail("publish.space_required", "Select exactly the site's space."));
    }
    let spaces = cx.db().tx(move |tx| tx.spaces_of::<SiteRow>(&site)).await?;
    if spaces != cx.scope().spaces {
        return Err(crate::not_found());
    }
    Ok(found)
}
pub fn ensure_active(site: &SiteRow) -> Result<()> {
    if site.status != "active" || site.suspended {
        Err(fail("publish.site_unavailable", "This site is disabled or being deleted."))
    } else {
        Ok(())
    }
}
pub fn mime(path: &str, supplied: Option<&str>) -> String {
    if let Some(kind) = supplied
        .map(str::trim)
        .filter(|k| k.len() < 200 && k.contains('/') && !k.contains(['\r', '\n']) && k.bytes().all(|b| b.is_ascii_graphic() || b == b' '))
    {
        return kind.to_ascii_lowercase();
    }
    let ext = path.rsplit('.').next().unwrap_or_default().to_ascii_lowercase();
    let kind = match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "txt" => "text/plain; charset=utf-8",
        "xml" => "application/xml",
        "pdf" => "application/pdf",
        "wasm" => "application/wasm",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp3" => "audio/mpeg",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        _ => "application/octet-stream",
    };
    kind.into()
}

/// Get or create the one workspace blob for content+codec. A pending object is never reused as ready.
pub fn blob_for(tx: &crate::Tx<'_>, hash: &str, codec: &str, size: i64, original: Option<Id<BlobRow>>, at: i64) -> Result<BlobRow> {
    let found = tx.first(BlobRow::query().filter(BlobRow::SHA256.eq(hash.to_string())).filter(BlobRow::CODEC.eq(codec.to_string())))?;
    match found {
        Some(b) => {
            if b.size != size || b.sha256.len() != 64 {
                return Err(fail("publish.integrity_error", "The same content hash has inconsistent stored metadata."));
            }
            if b.state == "deleting" {
                tx.edit::<BlobRow>(&b.id, |b| {
                    b.state = "ready".into();
                    b.delete_after = None;
                })
            } else {
                Ok(b)
            }
        }
        None => {
            let b = BlobRow {
                id: Id::new(),
                sha256: hash.into(),
                variant: codec.into(),
                size,
                state: if original.is_some() { "ready".into() } else { "pending".into() },
                kind: if original.is_some() { "variant".into() } else { "original".into() },
                codec: codec.into(),
                derived_from: original,
                recipe: original.map(|_| "v1".into()),
                created_at: at,
                verified_at: original.map(|_| at),
                delete_after: None,
                last_error: None,
            };
            tx.insert(&b)?;
            Ok(b)
        }
    }
}
/// References are roots. Finalized sessions release their upload pins only after release rows exist.
pub fn object_used(tx: &crate::Tx<'_>, id: Id<BlobRow>) -> Result<bool> {
    Ok(tx.count(ReleaseFileRow::query().filter(ReleaseFileRow::IDENTITY_BLOB_ID.eq(id)))? > 0
        || tx.count(ReleaseFileRow::query().filter(ReleaseFileRow::GZIP_BLOB_ID.eq(Some(id))))? > 0
        || tx.count(ReleaseFileRow::query().filter(ReleaseFileRow::BROTLI_BLOB_ID.eq(Some(id))))? > 0
        || tx.count(UploadFileRow::query().filter(UploadFileRow::BLOB_ID.eq(Some(id))))? > 0)
}
/// Atomically reserve a root or retain a marked object. This is the GC race boundary.
pub fn retain_object(tx: &crate::Tx<'_>, id: Id<BlobRow>, at: i64) -> Result<()> {
    let found = tx.get::<BlobRow>(&id)?.ok_or_else(|| fail("publish.integrity_error", "An uploaded object is missing."))?;
    if found.state == "deleting" {
        tx.edit::<BlobRow>(&id, |b| {
            b.state = "ready".into();
            b.delete_after = None;
        })?;
    }
    if found.state != "ready" {
        return Err(fail("publish.upload_incomplete", "The stored object has not been verified."));
    }
    let _ = at;
    Ok(())
}
pub fn flush_traffic(cx: &Cx) -> futures_util::future::BoxFuture<'static, Result<()>> {
    let rows = cx.traffic().take();
    if rows.is_empty() {
        return Box::pin(async { Ok(()) });
    }
    let pending = rows.clone();
    let cx = cx.clone();
    Box::pin(async move {
        let result = cx
            .db()
            .unfiltered("flushing aggregate website traffic")
            .tx(move |tx| {
                for ((site, hour, route), row) in &pending {
                    let site = site.parse::<Id<Site>>().map_err(Error::internal)?;
                    let hour = hour.to_string();
                    let key = (site, hour.clone(), route.clone());
                    let old = tx.get::<AccessLogAggRow>(&key)?;
                    tx.insert(&AccessLogAggRow {
                        site_id: site,
                        hour,
                        route_kind: route.clone(),
                        requests: old.as_ref().map_or(0, |r| r.requests) + row.requests as i64,
                        status_2xx: old.as_ref().map_or(0, |r| r.status_2xx) + row.status_2xx as i64,
                        status_3xx: old.as_ref().map_or(0, |r| r.status_3xx) + row.status_3xx as i64,
                        status_4xx: old.as_ref().map_or(0, |r| r.status_4xx) + row.status_4xx as i64,
                        status_5xx: old.as_ref().map_or(0, |r| r.status_5xx) + row.status_5xx as i64,
                        response_bytes: old.as_ref().map_or(0, |r| r.response_bytes) + row.response_bytes as i64,
                        cache_hits: old.as_ref().map_or(0, |r| r.cache_hits) + row.cache_hits as i64,
                    })?;
                }
                Ok::<(), Error>(())
            })
            .await;
        if result.is_err() {
            cx.traffic().restore(rows);
        }
        result
    })
}
