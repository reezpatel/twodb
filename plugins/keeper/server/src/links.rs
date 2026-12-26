//! Canonical web metadata and inert, authenticated favicon / Open Graph assets.
use crate::{
    Cx, Keeper, Tx, error, invalid, not_found, now,
    tables::{CanonicalLinkRow, LinkAssetRow},
};
use keeper_api::*;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, io::Cursor, time::Duration};
use twodb_http::reqwest::{
    Url,
    header::{ACCEPT, CONTENT_TYPE, LOCATION, USER_AGENT},
};
use twodb_sdk::prelude::*;

const HTML_LIMIT: usize = 2 << 20;
const ICON_LIMIT: usize = 1 << 20;
const IMAGE_LIMIT: usize = 10 << 20;
const AGENT: &str = "TwoDB-Keeper/1.0 (+private bookmark metadata fetch)";

pub fn register(r: &mut Registrar<Keeper>) {
    r.method(preview);
    r.method(refresh);
    r.method(asset_url);
    r.job(resolve_job);
}

fn normalized_id(n: &keeper_core::url::Normalized) -> Id<CanonicalLinkRow> {
    Id::derived("keeper.link", &format!("{}\u{1f}{}", n.version, n.url))
}
fn asset_id(link: Id<CanonicalLinkRow>, kind: &str) -> Id<LinkAssetRow> {
    Id::derived("keeper.asset", &format!("{link}/{kind}"))
}

#[derive(Clone)]
struct Target {
    target: LinkTarget,
    url: String,
}
async fn visible_target(cx: &Cx, target: &LinkTarget) -> Result<Target> {
    let target = target.clone();
    let url = match &target {
        LinkTarget::Bookmark { id } => cx.db().get::<BookmarkRow>(*id).await?.ok_or_else(not_found)?.url,
        LinkTarget::Pin { board, id } => {
            let pin = cx.db().get::<PinRow>((*board, *id)).await?.ok_or_else(not_found)?;
            if pin.kind != "link" {
                return Err(invalid("A note pin has no link metadata."));
            }
            pin.url
        }
    };
    Ok(Target { target, url })
}
async fn canonical_for(cx: &Cx, url: &str, create: bool) -> Result<CanonicalLinkRow> {
    let n = keeper_core::url::normalize(url)?;
    let id = normalized_id(&n);
    let original = url.to_string();
    let normalized_url = n.url.clone();
    let found = cx.db().unfiltered("Keeper canonical cache after checking the visible target").get::<CanonicalLinkRow>(id).await?;
    if let Some(link) = found {
        return Ok(link);
    }
    if !create {
        return Err(error("keeper.asset_unavailable", "This link has not been fetched yet."));
    }
    let row = CanonicalLinkRow {
        id,
        normalization_version: n.version,
        normalized_url,
        original_url: original,
        final_url: String::new(),
        title: String::new(),
        description: String::new(),
        site_name: String::new(),
        state: "pending".into(),
        attempts: 0,
        fetched_at: None,
        next_attempt_at: None,
        last_error: String::new(),
        http_status: None,
        health_state: "unchecked".into(),
        health_at: None,
        last_referenced_at: now(),
    };
    cx.db()
        .unfiltered("create a private canonical Keeper link")
        .tx(move |tx| {
            if let Some(old) = tx.get::<CanonicalLinkRow>(&id)? {
                Ok(old)
            } else {
                tx.insert(&row)?;
                Ok(row)
            }
        })
        .await
}

async fn refresh(cx: Cx, r: RefreshLink) -> Result<FetchView> {
    let target = visible_target(&cx, &r.target).await?;
    canonical_for(&cx, &target.url, true).await?;
    let target_for_job = target.target.clone();
    cx.db().unfiltered("mark only the authorized target for a requested refresh").tx(move |tx| mark_pending(tx, &target_for_job)).await?;
    cx.enqueue(ResolveLink { target: target.target.clone(), requested_at: now() }.key(job_key(&target.target))).await?;
    fetch_view(&cx, target.target).await
}
fn mark_pending(tx: &Tx, target: &LinkTarget) -> Result<()> {
    match target {
        LinkTarget::Bookmark { id } => tx.edit(id, |b: &mut BookmarkRow| b.fetch_state = "pending".into()).map(drop),
        LinkTarget::Pin { board, id } => tx.edit(&(*board, *id), |p: &mut PinRow| p.fetch_state = "pending".into()).map(drop),
    }
}
async fn fetch_view(cx: &Cx, target: LinkTarget) -> Result<FetchView> {
    let (state, fetched_at, health_state, final_url) = match target {
        LinkTarget::Bookmark { id } => {
            let b = cx.db().get::<BookmarkRow>(id).await?.ok_or_else(not_found)?;
            (b.fetch_state, b.fetched_at, b.health_state, b.final_url)
        }
        LinkTarget::Pin { board, id } => {
            let p = cx.db().get::<PinRow>((board, id)).await?.ok_or_else(not_found)?;
            (p.fetch_state, p.fetched_at, p.health_state, p.final_url)
        }
    };
    Ok(FetchView { target, state, fetched_at, health_state, final_url })
}

async fn preview(cx: Cx, r: PreviewLink) -> Result<MetadataPreview> {
    let normalized = keeper_core::url::normalize(&r.url)?;
    let link = canonical_for(&cx, &r.url, true).await?;
    let link = if link.state == "ready" && link.fetched_at.is_some_and(|t| now() - t < 30 * 24 * 60 * 60_000) {
        link
    } else {
        match fetch_canonical(&cx, link.clone()).await {
            Ok((fetched, assets)) => {
                store_fetched(&cx, &link, &fetched, &assets).await?;
                fetched
            }
            Err(_) => CanonicalLinkRow { state: "failed".into(), ..link },
        }
    };
    let title = link.title.clone();
    Ok(MetadataPreview {
        state: link.state,
        suggested_title: title.clone(),
        title,
        description: link.description,
        site_name: link.site_name,
        final_url: if link.final_url.is_empty() { normalized.url } else { link.final_url },
    })
}

async fn asset_url(cx: Cx, r: AssetUrl) -> Result<AssetLink> {
    keeper_core::one_of(&r.kind, &["favicon", "og_image"], "The asset kind")?;
    let target = visible_target(&cx, &r.target).await?;
    let has = match &r.target {
        LinkTarget::Bookmark { id } => {
            let b = cx.db().get::<BookmarkRow>(*id).await?.ok_or_else(not_found)?;
            if r.kind == "favicon" { b.has_favicon } else { b.has_image }
        }
        LinkTarget::Pin { board, id } => {
            let p = cx.db().get::<PinRow>((*board, *id)).await?.ok_or_else(not_found)?;
            if r.kind == "favicon" { p.has_favicon } else { p.has_image }
        }
    };
    if !has {
        return Err(error("keeper.asset_unavailable", "This asset is not ready or was not supplied by the page."));
    }
    let link = canonical_for(&cx, &target.url, false).await?;
    let id = asset_id(link.id, &r.kind);
    let asset = cx
        .db()
        .unfiltered("asset only after the caller-visible target was checked")
        .get::<LinkAssetRow>(id)
        .await?
        .ok_or_else(|| error("keeper.asset_unavailable", "This asset is not available."))?;
    let file = asset.file.ok_or_else(|| error("keeper.asset_unavailable", "This asset is not available."))?;
    // The row belongs to the private canonical cache, so the checked target above is the
    // authorization boundary; the storage row itself intentionally remains server-only.
    if !asset.stored {
        return Err(error("keeper.asset_unavailable", "This asset is still being stored."));
    }
    let url = cx
        .files()
        .unfiltered("download an asset after its visible target was authorized")
        .download_link(&asset, file, "keeper-image")
        .await?;
    Ok(AssetLink { url, expires_at: now() + 5 * 60_000, content_hash: asset.content_hash })
}

async fn resolve_job(cx: Cx, job: ResolveLink) -> Result<()> {
    // A job carries the original user's scope but bypasses visibility only to inspect that exact
    // target. It never resolves an arbitrary URL supplied by a job payload.
    let target = cx
        .db()
        .unfiltered("resolve the exact bookmark or pin saved with this job")
        .tx({
            let target = job.target.clone();
            move |tx| match target {
                LinkTarget::Bookmark { id } => Ok::<Option<Target>, Error>(
                    tx.get::<BookmarkRow>(&id)?.map(|b| Target { target: LinkTarget::Bookmark { id }, url: b.url }),
                ),
                LinkTarget::Pin { board, id } => Ok::<Option<Target>, Error>(
                    tx.get::<PinRow>(&(board, id))?.map(|p| Target { target: LinkTarget::Pin { board, id }, url: p.url }),
                ),
            }
        })
        .await?;
    let Some(target) = target else { return Ok(()) };
    let link = canonical_for(&cx, &target.url, true).await?;
    if link.state == "ready" && link.fetched_at.is_some_and(|t| now() - t < 30 * 24 * 60 * 60_000) {
        project_all(&cx, &link, &[]).await?;
        return Ok(());
    }
    match fetch_canonical(&cx, link.clone()).await {
        Ok((fetched, assets)) => {
            store_fetched(&cx, &link, &fetched, &assets).await?;
            project_all(&cx, &fetched, &assets).await?;
            if fetched.health_state == "dead" {
                cx.emit(LinkDead { target: target.target, checked_at: now() }).await?;
            }
        }
        Err(e) => {
            let code = if e.code == "address.private" || e.code == "address.invalid" { "unsupported" } else { "failed" };
            let failed = CanonicalLinkRow {
                state: code.into(),
                attempts: link.attempts.saturating_add(1),
                last_error: safe_error(&e),
                next_attempt_at: Some(now() + retry_delay(link.attempts)),
                ..link
            };
            cx.db()
                .unfiltered("record a safe canonical fetch failure")
                .tx({
                    let failed = failed.clone();
                    move |tx| tx.edit(&failed.id, |old: &mut CanonicalLinkRow| *old = failed.clone()).map(drop)
                })
                .await?;
            project_all(&cx, &failed, &[]).await?;
            if code == "failed" && link.attempts < 8 {
                let retry = ResolveLink { target: target.target.clone(), requested_at: now() }
                    .key(job_key(&target.target))
                    .after(Duration::from_millis(retry_delay(link.attempts) as u64));
                cx.enqueue(retry).await?;
            }
        }
    }
    Ok(())
}
fn safe_error(e: &Error) -> String {
    format!("{}: {}", e.code, e.message).chars().take(500).collect()
}
fn retry_delay(attempts: u32) -> i64 {
    (60_000i64.saturating_mul(1i64 << attempts.min(10))).min(24 * 60 * 60_000)
}
fn job_key(target: &LinkTarget) -> String {
    match target {
        LinkTarget::Bookmark { id } => format!("bookmark:{id}"),
        LinkTarget::Pin { board, id } => format!("pin:{board}:{id}"),
    }
}

#[derive(Clone, Default)]
struct Fetched {
    final_url: String,
    title: String,
    description: String,
    site_name: String,
    health_state: String,
    status: u32,
    icon_url: Option<String>,
    image_url: Option<String>,
}
#[derive(Clone)]
struct StoredAsset {
    row: LinkAssetRow,
    bytes: Vec<u8>,
    kind: String,
}

async fn fetch_canonical(cx: &Cx, link: CanonicalLinkRow) -> Result<(CanonicalLinkRow, Vec<StoredAsset>)> {
    let started = now();
    let (page, response_url, status) = match fetch_html(cx, &link.normalized_url).await {
        Ok(ok) => ok,
        Err(e) if e.code == "keeper.http_status" => {
            let status = e.data.as_ref().and_then(|v| v["status"].as_u64()).unwrap_or(0) as u32;
            let failed = CanonicalLinkRow {
                state: if (400..500).contains(&status) && status != 429 { "unsupported".into() } else { "failed".into() },
                attempts: link.attempts + 1,
                fetched_at: link.fetched_at,
                health_state: "dead".into(),
                health_at: Some(now()),
                http_status: Some(status),
                last_error: safe_error(&e),
                ..link
            };
            return Ok((failed, vec![]));
        }
        Err(e) => return Err(e),
    };
    let mut fetched = parse_metadata(&page, &response_url)?;
    fetched.final_url = response_url.as_str().into();
    fetched.status = status;
    fetched.health_state = if response_url.as_str() != link.normalized_url { "redirected".into() } else { "ok".into() };
    let mut assets = Vec::new();
    if let Some(url) = fetched.icon_url.clone().or_else(|| response_url.join("/favicon.ico").ok().map(|u| u.into())) {
        if let Ok(bytes) = fetch_image(cx, &url, ICON_LIMIT).await
            && let Some((bytes, kind)) = normalize_image(bytes, 64).await
        {
            let row = new_asset(link.id, "favicon", &url, &bytes);
            assets.push(StoredAsset { row, bytes, kind });
        }
    }
    if let Some(url) = fetched.image_url.clone()
        && let Ok(bytes) = fetch_image(cx, &url, IMAGE_LIMIT).await
        && let Some(kind) = image_kind(&bytes)
    {
        let row = new_asset(link.id, "og_image", &url, &bytes);
        assets.push(StoredAsset { row, bytes, kind: kind.into() });
    }
    let done = CanonicalLinkRow {
        original_url: link.original_url.clone(),
        final_url: fetched.final_url.clone(),
        title: fetched.title.clone(),
        description: fetched.description.clone(),
        site_name: fetched.site_name.clone(),
        state: "ready".into(),
        attempts: link.attempts + 1,
        fetched_at: Some(now()),
        next_attempt_at: None,
        last_error: String::new(),
        http_status: Some(status),
        health_state: fetched.health_state.clone(),
        health_at: Some(now()),
        last_referenced_at: started,
        ..link
    };
    Ok((done, assets))
}
fn new_asset(link: Id<CanonicalLinkRow>, kind: &str, source: &str, bytes: &[u8]) -> LinkAssetRow {
    LinkAssetRow {
        id: asset_id(link, kind),
        link_id: link,
        kind: kind.into(),
        file: Some(FileId::new()),
        source_url: source.chars().take(2048).collect(),
        content_hash: format!("{:x}", Sha256::digest(bytes)),
        stored: false,
        fetched_at: now(),
    }
}

async fn store_fetched(cx: &Cx, before: &CanonicalLinkRow, fetched: &CanonicalLinkRow, assets: &[StoredAsset]) -> Result<()> {
    let row = fetched.clone();
    cx.db()
        .unfiltered("store canonical Keeper metadata")
        .tx(move |tx| tx.edit(&row.id, |old: &mut CanonicalLinkRow| *old = row.clone()).map(drop))
        .await?;
    for asset in assets {
        let pending = asset.row.clone();
        // pending.file already names the new immutable file. `save` reserves and stores it;
        // `stored=false` keeps it out of projections and download authorization meanwhile.
        cx.db()
            .unfiltered("reserve a pending canonical Keeper asset")
            .tx({
                let row = pending.clone();
                move |tx| match tx.get::<LinkAssetRow>(&row.id)? {
                    Some(_) => tx.edit(&row.id, |old: &mut LinkAssetRow| *old = row.clone()).map(drop),
                    None => tx.insert(&row),
                }
            })
            .await?;
        let new_file = pending.file.ok_or_else(|| Error::internal("a normalized asset has no file id"))?;
        match cx.files().unfiltered("store fetched Keeper asset").save(&pending, new_file, &asset.kind, asset.bytes.clone()).await {
            Err(e) if e.code == "file.already_uploaded" => {}
            result => result?,
        }
        cx.db()
            .unfiltered("publish a successfully stored canonical asset")
            .tx({
                let id = pending.id;
                move |tx| tx.edit(&id, |row: &mut LinkAssetRow| row.stored = true).map(drop)
            })
            .await?;
    }
    let _ = before;
    Ok(())
}

async fn project_all(cx: &Cx, link: &CanonicalLinkRow, assets: &[StoredAsset]) -> Result<()> {
    let link = link.clone();
    let asset_rows = cx
        .db()
        .unfiltered("project only whether canonical assets exist")
        .all(LinkAssetRow::query().filter(LinkAssetRow::LINK_ID.eq(link.id)))
        .await?;
    let has_favicon = asset_rows.iter().any(|a| a.kind == "favicon" && a.file.is_some() && a.stored && !a.content_hash.is_empty());
    let has_image = asset_rows.iter().any(|a| a.kind == "og_image" && a.file.is_some() && a.stored && !a.content_hash.is_empty());
    let _ = assets;
    cx.db()
        .unfiltered("copy canonical display metadata to each row with that exact URL")
        .tx(move |tx| {
            for mut b in tx.all(BookmarkRow::query())? {
                if keeper_core::url::normalize(&b.url).ok().map(|n| normalized_id(&n)) != Some(link.id) {
                    continue;
                }
                let state = if link.state == "failed" && b.fetched_at.is_some() { "stale" } else { &link.state };
                tx.edit(&b.id, |b: &mut BookmarkRow| {
                    b.resolved_title = link.title.clone();
                    b.resolved_description = link.description.clone();
                    b.site_name = link.site_name.clone();
                    b.fetch_state = state.into();
                    b.fetched_at = link.fetched_at;
                    b.has_favicon = has_favicon;
                    b.has_image = has_image;
                    b.health_state = link.health_state.clone();
                    b.health_at = link.health_at;
                    b.final_url = link.final_url.clone();
                })?;
                b.fetch_state = state.into();
            }
            for p in tx.all(PinRow::query())? {
                if p.kind != "link" || keeper_core::url::normalize(&p.url).ok().map(|n| normalized_id(&n)) != Some(link.id) {
                    continue;
                }
                let state = if link.state == "failed" && p.fetched_at.is_some() { "stale" } else { &link.state };
                tx.edit(&(p.board_id, p.id), |p: &mut PinRow| {
                    p.resolved_title = link.title.clone();
                    p.resolved_description = link.description.clone();
                    p.site_name = link.site_name.clone();
                    p.fetch_state = state.into();
                    p.fetched_at = link.fetched_at;
                    p.has_favicon = has_favicon;
                    p.has_image = has_image;
                    p.health_state = link.health_state.clone();
                    p.health_at = link.health_at;
                    p.final_url = link.final_url.clone();
                })?;
            }
            Ok(())
        })
        .await
}

async fn fetch_html(cx: &Cx, raw: &str) -> Result<(String, Url, u32)> {
    let mut url = cx.http().check(raw).map_err(fetch_error)?;
    for redirects in 0..=5 {
        let response = cx
            .http()
            .get(url.as_str())
            .map_err(fetch_error)?
            .header(USER_AGENT, AGENT)
            .header(ACCEPT, "text/html,application/xhtml+xml;q=0.9")
            .timeout(Duration::from_secs(30))
            .send()
            .await
            .map_err(fetch_error)?;
        if response.status().is_redirection() {
            if redirects == 5 {
                return Err(error("keeper.fetch_failed", "The page redirects too many times."));
            }
            let next = response
                .headers()
                .get(LOCATION)
                .and_then(|l| l.to_str().ok())
                .and_then(|l| url.join(l).ok())
                .ok_or_else(|| error("keeper.fetch_failed", "The redirect location is invalid."))?;
            // Downgrade from HTTPS to HTTP is not followed.
            if url.scheme() == "https" && next.scheme() == "http" {
                return Err(error("keeper.fetch_failed", "An insecure redirect was refused."));
            }
            url = cx.http().check(next.as_str()).map_err(fetch_error)?;
            continue;
        }
        let status = response.status();
        if !status.is_success() {
            let mut e = error("keeper.http_status", "The page returned an HTTP error.");
            e.data = Some(serde_json::json!({ "status": status.as_u16() }));
            return Err(e);
        }
        if response.headers().get(CONTENT_TYPE).and_then(|v| v.to_str().ok()).is_some_and(|v| {
            let mime = v.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
            !mime.is_empty() && mime != "text/html" && mime != "application/xhtml+xml" && !mime.ends_with("+html") && mime != "text/plain"
        }) {
            return Err(error("keeper.fetch_failed", "The URL does not serve an HTML page."));
        }
        let bytes = bounded_response(response, HTML_LIMIT).await?;
        let text = String::from_utf8_lossy(&bytes).into_owned();
        return Ok((text, url, status.as_u16() as u32));
    }
    unreachable!()
}
fn fetch_error<E: std::fmt::Display>(e: E) -> Error {
    error("keeper.fetch_failed", format!("The page could not be fetched safely: {e}"))
}
async fn bounded_response(mut response: twodb_http::reqwest::Response, limit: usize) -> Result<Vec<u8>> {
    if response.content_length().is_some_and(|n| n > limit as u64) {
        return Err(error("keeper.limit", "The remote response is too large."));
    }
    let mut bytes = Vec::new();
    while let Some(piece) = response.chunk().await.map_err(fetch_error)? {
        if bytes.len() + piece.len() > limit {
            return Err(error("keeper.limit", "The remote response is too large."));
        }
        bytes.extend_from_slice(&piece);
    }
    Ok(bytes)
}
async fn fetch_image(cx: &Cx, raw: &str, limit: usize) -> Result<Vec<u8>> {
    let mut url = cx.http().check(raw).map_err(fetch_error)?;
    for redirects in 0..=5 {
        let response = cx
            .http()
            .get(url.as_str())
            .map_err(fetch_error)?
            .header(USER_AGENT, AGENT)
            .header(ACCEPT, "image/avif,image/webp,image/png,image/jpeg,image/gif,image/x-icon;q=0.8")
            .timeout(Duration::from_secs(30))
            .send()
            .await
            .map_err(fetch_error)?;
        if response.status().is_redirection() {
            if redirects == 5 {
                return Err(error("keeper.fetch_failed", "The image redirects too many times."));
            }
            let next = response
                .headers()
                .get(LOCATION)
                .and_then(|l| l.to_str().ok())
                .and_then(|l| url.join(l).ok())
                .ok_or_else(|| error("keeper.fetch_failed", "The image redirect is invalid."))?;
            if url.scheme() == "https" && next.scheme() == "http" {
                return Err(error("keeper.fetch_failed", "An insecure image redirect was refused."));
            }
            url = cx.http().check(next.as_str()).map_err(fetch_error)?;
            continue;
        }
        if !response.status().is_success() {
            return Err(error("keeper.fetch_failed", "The image is unavailable."));
        }
        let bytes = bounded_response(response, limit).await?;
        if image_kind(&bytes).is_none() {
            return Err(error("keeper.fetch_failed", "The remote asset is not an inert supported image."));
        }
        return Ok(bytes);
    }
    unreachable!()
}
async fn normalize_image(bytes: Vec<u8>, side: u32) -> Option<(Vec<u8>, String)> {
    tokio::task::spawn_blocking(move || normalize_image_blocking(&bytes, side)).await.ok().flatten()
}
fn normalize_image_blocking(bytes: &[u8], side: u32) -> Option<(Vec<u8>, String)> {
    use image::{DynamicImage, ImageDecoder, ImageReader, Limits};
    if image_kind(bytes).is_none() {
        return None;
    }
    let mut reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(128 << 20);
    reader.limits(limits);
    let decoder = reader.into_decoder().ok()?;
    if decoder.total_bytes() > 128 << 20 {
        return None;
    }
    let image = DynamicImage::from_decoder(decoder).ok()?;
    if image.width() == 0 || image.height() == 0 || image.width() > 4096 || image.height() > 4096 {
        return None;
    }
    let image = image.thumbnail(side, side).to_rgba8();
    let transparent = image.pixels().any(|p| p[3] < 255);
    let mut out = Cursor::new(Vec::new());
    if transparent {
        DynamicImage::ImageRgba8(image).write_to(&mut out, image::ImageFormat::Png).ok()?;
        Some((out.into_inner(), "image/png".into()))
    } else {
        DynamicImage::ImageRgba8(image).to_rgb8().write_to(&mut out, image::ImageFormat::Jpeg).ok()?;
        Some((out.into_inner(), "image/jpeg".into()))
    }
}

pub fn image_kind(bytes: &[u8]) -> Option<&'static str> {
    Some(match bytes {
        [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, ..] => "image/png",
        [0xff, 0xd8, 0xff, ..] => "image/jpeg",
        [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => "image/gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        [0, 0, 1, 0, ..] => "image/x-icon",
        [_, _, _, _, b'f', b't', b'y', b'p', b'a', b'v', b'i', b'f', ..] => "image/avif",
        _ => return None,
    })
}

fn parse_metadata(html: &str, base: &Url) -> Result<Fetched> {
    let mut result = Fetched::default();
    result.title = tag_text(html, "title").map(|t| plain(&t, 1024)).unwrap_or_default();
    let metas = start_tags(html, "meta");
    for attrs in metas.iter().map(|t| attributes(t)) {
        let key = attrs.get("property").or_else(|| attrs.get("name")).map(|s| s.to_ascii_lowercase()).unwrap_or_default();
        let content = attrs.get("content").map(|s| plain(s, 8192)).unwrap_or_default();
        match &*key {
            "description" if result.description.is_empty() => result.description = content,
            "og:description" => result.description = content,
            "og:title" if !content.is_empty() => result.title = plain(&content, 1024),
            "og:site_name" => result.site_name = plain(&content, 256),
            "og:image:secure_url" => result.image_url = base.join(&content).ok().map(Into::into),
            "og:image" if result.image_url.is_none() => result.image_url = base.join(&content).ok().map(Into::into),
            _ => {}
        }
    }
    if result.site_name.is_empty() {
        result.site_name = base.host_str().unwrap_or_default().into();
    }
    for tag in start_tags(html, "link") {
        let attrs = attributes(&tag);
        let rel = attrs.get("rel").map(|s| s.to_ascii_lowercase()).unwrap_or_default();
        if rel.split_whitespace().any(|r| matches!(r, "icon" | "shortcut" | "apple-touch-icon"))
            && let Some(href) = attrs.get("href")
        {
            result.icon_url = base.join(href).ok().map(Into::into);
            break;
        }
    }
    Ok(result)
}
fn plain(text: &str, max: usize) -> String {
    let decoded = keeper_core::imports::decode_entities(text);
    let cleaned: String = decoded.split_whitespace().collect::<Vec<_>>().join(" ").chars().filter(|c| !c.is_control()).take(max).collect();
    cleaned
}
fn start_tags(html: &str, wanted: &str) -> Vec<String> {
    let lower = html.to_ascii_lowercase();
    let needle = format!("<{wanted}");
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(found) = lower[at..].find(&needle) {
        let start = at + found;
        let after = start + needle.len();
        if lower.as_bytes().get(after).is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-') {
            at = after;
            continue;
        }
        let Some(end) = lower[after..].find('>').map(|e| after + e) else { break };
        out.push(html[start..=end].to_string());
        at = end + 1;
    }
    out
}
fn tag_text(html: &str, tag: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let open = lower.find(&format!("<{tag}"))?;
    let start = lower[open..].find('>')? + open + 1;
    let end = lower[start..].find(&format!("</{tag}"))? + start;
    Some(html[start..end].to_string())
}
fn attributes(tag: &str) -> BTreeMap<String, String> {
    let inner = tag.trim_start_matches('<').trim_end_matches('>').trim_end_matches('/');
    let mut out = BTreeMap::new();
    let mut at = inner.find(char::is_whitespace).unwrap_or(inner.len());
    while at < inner.len() {
        while inner[at..].chars().next().is_some_and(char::is_whitespace) {
            at += inner[at..].chars().next().unwrap().len_utf8();
        }
        if at >= inner.len() {
            break;
        }
        let start = at;
        while at < inner.len() && !inner.as_bytes()[at].is_ascii_whitespace() && inner.as_bytes()[at] != b'=' {
            at += 1;
        }
        let key = inner[start..at].to_ascii_lowercase();
        while at < inner.len() && inner.as_bytes()[at].is_ascii_whitespace() {
            at += 1;
        }
        let mut value = String::new();
        if at < inner.len() && inner.as_bytes()[at] == b'=' {
            at += 1;
            while at < inner.len() && inner.as_bytes()[at].is_ascii_whitespace() {
                at += 1;
            }
            if at < inner.len() && [b'"', b'\''].contains(&inner.as_bytes()[at]) {
                let quote = inner.as_bytes()[at];
                at += 1;
                let start = at;
                while at < inner.len() && inner.as_bytes()[at] != quote {
                    at += 1;
                }
                value = inner[start..at.min(inner.len())].into();
                at = (at + 1).min(inner.len());
            } else {
                let start = at;
                while at < inner.len() && !inner.as_bytes()[at].is_ascii_whitespace() {
                    at += 1;
                }
                value = inner[start..at].into();
            }
        }
        if !key.is_empty() {
            out.insert(key, keeper_core::imports::decode_entities(&value));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn metadata_is_plain_and_relative_assets_are_resolved() {
        let base = Url::parse("https://example.com/docs/page").unwrap();
        let html = r#"<html><head><title>A &amp; B</title><meta name="description" content="Words"><meta property="og:title" content="Better"><meta property="og:image" content="/image.png"><link rel="shortcut icon" href="../favicon.ico"></head></html>"#;
        let data = parse_metadata(html, &base).unwrap();
        assert_eq!(data.title, "Better");
        assert_eq!(data.description, "Words");
        assert_eq!(data.image_url.as_deref(), Some("https://example.com/image.png"));
        assert_eq!(data.icon_url.as_deref(), Some("https://example.com/favicon.ico"));
    }
    #[test]
    fn active_content_is_not_an_image() {
        assert_eq!(image_kind(b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>"), None);
        assert_eq!(image_kind(b"\x89PNG\r\n\x1a\nrest"), Some("image/png"));
        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::new_rgba8(2, 2).write_to(&mut png, image::ImageFormat::Png).unwrap();
        let (normalized, kind) = normalize_image_blocking(&png.into_inner(), 64).unwrap();
        assert_eq!(kind, "image/png");
        assert!(normalize_image_blocking(&normalized, 64).is_some());
        assert!(normalize_image_blocking(b"<svg onload=alert(1)>", 64).is_none());
    }
}
