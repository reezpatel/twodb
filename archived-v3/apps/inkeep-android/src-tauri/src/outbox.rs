//! Durable outbox for pins that could not reach the server (offline, network failure, 5xx/429,
//! or not signed in yet). Items live under `<appDataDir>/outbox/<id>/` as `meta.json` + `image.png`
//! — outside the cache dir, so Android never purges them — until a flush succeeds.
//!
//! Flush triggers: core start, after a capture was queued, after sign-in, when the OS reports
//! connectivity back (`inkeep://network` event from Kotlin), when the WebView asks, and a periodic
//! backoff timer while the process is alive. Uploads run on the Tauri runtime, never through the
//! WebView, so a multi-megabyte screenshot never crosses IPC.
//!
//! Payloads are **not secret** (a screenshot the user chose to pin to their own workspace) but they
//! are private, so the directory is app-private storage and items are deleted as soon as they land.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{Emitter, Manager};

use serde::{Deserialize, Serialize};
use crate::api::{ApiError, Client, MediaUpload};
use crate::session;

/// Per-item backoff: `attempts` → delay before the next try (capped at the last entry).
const BACKOFF: &[Duration] = &[
    Duration::from_secs(15),
    Duration::from_secs(60),
    Duration::from_secs(5 * 60),
    Duration::from_secs(15 * 60),
    Duration::from_secs(60 * 60),
];
/// Floor between flush passes so a flapping network does not hammer the gateway.
const MIN_FLUSH_INTERVAL: Duration = Duration::from_secs(10);

#[derive(Debug, thiserror::Error)]
pub enum OutboxError {
    #[error("io: {0}")]
    Io(String),
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutboxItem {
    pub id: String,
    pub created_at: u64,
    /// Media file type; `None` for text/link items.
    pub content_type: Option<String>,
    pub title: String,
    /// Text payload: a URL (`is_link`) or a plain-text note.
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub is_link: bool,
    pub board_id: Option<String>,
    pub board_name: Option<String>,
    pub attempts: u32,
    pub last_error: Option<String>,
    /// Unix ms after which the next attempt is allowed (backoff).
    pub next_attempt_at: u64,
    /// The remaining assets of a multi-asset pin, after the first one (`asset-2.<ext>`, …). The
    /// first asset is always `image.<ext>` with `content_type`, so single-asset items written by
    /// older builds need no migration. Flush sends all of them as ONE pin.
    #[serde(default)]
    pub extra_assets: Vec<OutboxAsset>,
    /// The sender's name for the first asset (what its tile shows). Null for screenshots and text.
    #[serde(default)]
    pub first_file_name: Option<String>,
}

/// An additional asset of a multi-asset outbox item (position ≥ 2).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutboxAsset {
    /// File name inside the item directory, e.g. `asset-2.mp4`.
    pub file: String,
    pub content_type: String,
    /// The sender's name for the file (what its tile shows). Null for screenshots.
    #[serde(default)]
    pub file_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OutboxStatus {
    pub pending: usize,
    pub items: Vec<OutboxItem>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn root(app: &tauri::AppHandle) -> Result<PathBuf, OutboxError> {
    let dir = app.path().app_data_dir().map_err(|e| OutboxError::Io(e.to_string()))?.join("outbox");
    std::fs::create_dir_all(&dir).map_err(|e| OutboxError::Io(e.to_string()))?;
    Ok(dir)
}

fn item_dir(root: &Path, id: &str) -> PathBuf {
    root.join(id)
}

fn read_meta(dir: &Path) -> Option<OutboxItem> {
    let text = std::fs::read_to_string(dir.join("meta.json")).ok()?;
    match serde_json::from_str::<OutboxItem>(&text) {
        Ok(item) => Some(item),
        Err(e) => {
            eprintln!("[outbox] corrupt meta in {}: {e}; skipping", dir.display());
            None
        }
    }
}

/// Every stored item, oldest first.
pub fn list(app: &tauri::AppHandle) -> Result<Vec<(PathBuf, OutboxItem)>, OutboxError> {
    let root = root(app)?;
    let mut items = Vec::new();
    let entries = match std::fs::read_dir(&root) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(items),
        Err(e) => return Err(OutboxError::Io(e.to_string())),
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        if let Some(item) = read_meta(&dir) {
            items.push((dir, item));
        }
    }
    items.sort_by_key(|(_, i)| i.created_at);
    Ok(items)
}

pub fn status(app: &tauri::AppHandle) -> OutboxStatus {
    match list(app) {
        Ok(items) => OutboxStatus { pending: items.len(), items: items.into_iter().map(|(_, i)| i).collect() },
        Err(e) => {
            eprintln!("[outbox] status: {e}");
            OutboxStatus::default()
        }
    }
}

/// File extension for a stored asset. The first asset of an item is always `image.<ext>` (older
/// items rely on that name), so an unknown type still gets `png`; extra assets use `bin`.
fn ext_of(content_type: &str) -> &'static str {
    match content_type.split(';').next().unwrap_or("").trim() {
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        "video/quicktime" => "mov",
        "video/3gpp" => "3gp",
        "application/pdf" => "pdf",
        _ => "png",
    }
}

fn ext_of_extra(content_type: &str) -> &'static str {
    match content_type.split(';').next().unwrap_or("").trim() {
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        "video/quicktime" => "mov",
        "video/3gpp" => "3gp",
        "application/pdf" => "pdf",
        "application/zip" => "zip",
        _ => "bin",
    }
}

/// Moves a file into `target` (rename when on the same filesystem, copy + delete otherwise), so a
/// multi-gigabyte share is never held in memory to be parked.
fn move_into(source: &Path, target: &Path) -> std::io::Result<()> {
    match std::fs::rename(source, target) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::CrossesDevices || e.raw_os_error() == Some(18) => {
            std::fs::copy(source, target)?;
            std::fs::remove_file(source)
        }
        Err(e) => Err(e),
    }
}

/// Parks media files as a new outbox item by MOVING them in (`image.<ext>` first; `asset-2.<ext>` …
/// for a multi-asset pin, so a Gallery multi-share parked offline still lands as ONE pin when it is
/// flushed). `meta.json` is written last so a half-written item (crash mid-write) is ignored on the
/// next pass. Files that could not be moved are left where they are for the caller to clean up.
#[allow(clippy::too_many_arguments)]
pub fn enqueue_media_from_files(
    app: &tauri::AppHandle,
    first: &Path,
    first_content_type: &str,
    extra: &[(std::path::PathBuf, String, Option<String>)],
    title: String,
    board_id: Option<String>,
    board_name: Option<String>,
    reason: &str,
    first_file_name: Option<String>,
) -> Result<OutboxItem, OutboxError> {
    let root = root(app)?;
    let id = format!("{}-{:04x}", now_ms(), rand_suffix());
    let dir = item_dir(&root, &id);
    std::fs::create_dir_all(&dir).map_err(|e| OutboxError::Io(e.to_string()))?;
    let target = dir.join(format!("image.{}", ext_of(first_content_type)));
    if let Err(e) = move_into(first, &target) {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(OutboxError::Io(e.to_string()));
    }
    let mut extra_assets = Vec::with_capacity(extra.len());
    for (i, (path, content_type, file_name)) in extra.iter().enumerate() {
        let file = format!("asset-{}.{}", i + 2, ext_of_extra(content_type));
        if let Err(e) = move_into(path, &dir.join(&file)) {
            let _ = std::fs::remove_dir_all(&dir);
            return Err(OutboxError::Io(e.to_string()));
        }
        extra_assets.push(OutboxAsset { file, content_type: content_type.clone(), file_name: file_name.clone() });
    }
    let item = OutboxItem {
        id: id.clone(),
        created_at: now_ms(),
        content_type: Some(first_content_type.to_string()),
        title,
        note: None,
        is_link: false,
        board_id,
        board_name,
        attempts: 0,
        last_error: Some(reason.to_string()),
        next_attempt_at: 0,
        extra_assets,
        first_file_name: first_file_name.filter(|n| !n.is_empty()),
    };
    if let Err(e) = write_meta(&dir, &item) {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(e);
    }
    eprintln!("[outbox] queued {id} ({} assets): {reason}", extra.len() + 1);
    Ok(item)
}

fn write_meta(dir: &Path, item: &OutboxItem) -> Result<(), OutboxError> {
    let tmp = dir.join("meta.json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(item)?) .map_err(|e| OutboxError::Io(e.to_string()))?;
    std::fs::rename(&tmp, dir.join("meta.json")).map_err(|e| OutboxError::Io(e.to_string()))?;
    Ok(())
}

/// Parks a shared link or note that could not be saved. No bytes to store, so no image file.
pub fn enqueue_text(app: &tauri::AppHandle, text: &str, note: &str, is_link: bool, reason: &str, stamp: Option<&str>) -> Result<OutboxItem, OutboxError> {
    let root = root(app)?;
    let id = format!("{}-{:04x}", now_ms(), rand_suffix());
    let dir = item_dir(&root, &id);
    std::fs::create_dir_all(&dir).map_err(|e| OutboxError::Io(e.to_string()))?;
    // Kotlin supplies a local-time label; fall back to UTC (title text only, the server keeps its own createdAt).
    let stamp = stamp.map(str::to_string).unwrap_or_else(chrono_like_now);
    let title = if is_link { format!("Link {stamp}") } else { format!("Note {stamp}") };
    let payload = if is_link { text.to_string() } else { note.to_string() };
    let item = OutboxItem {
        id: id.clone(),
        created_at: now_ms(),
        content_type: None,
        title,
        note: Some(payload),
        is_link,
        board_id: None,
        board_name: None,
        attempts: 0,
        last_error: Some(reason.to_string()),
        next_attempt_at: 0,
        extra_assets: Vec::new(),
        first_file_name: None,
    };
    write_meta(&dir, &item)?;
    eprintln!("[outbox] queued {} {id}: {reason}", if is_link { "link" } else { "note" });
    Ok(item)
}

fn chrono_like_now() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}", rem / 3600, (rem % 3600) / 60)
}

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn rand_suffix() -> u16 {
    let mut b = [0u8; 2];
    let _ = getrandom::getrandom(&mut b);
    u16::from_le_bytes(b)
}

fn remove_item(dir: &Path) {
    let _ = std::fs::remove_dir_all(dir);
}

/// One pass over the outbox. Items whose backoff has not elapsed are skipped. Returns how many
/// were sent; `force` ignores backoff (user pressed "retry now").
pub async fn flush_pass(app: &tauri::AppHandle, force: bool) -> Result<(usize, usize), OutboxError> {
    let items = list(app)?;
    if items.is_empty() {
        return Ok((0, 0));
    }
    let sess = match session::load(app) {
        Ok(s) => s,
        Err(session::SessionError::Missing) => return Ok((0, items.len())),
        Err(e) => return Err(OutboxError::Io(e.to_string())),
    };
    let client = Client::new(&sess);
    let now = now_ms();
    let mut sent = 0usize;
    let mut remaining = 0usize;
    for (dir, mut item) in items {
        if !force && item.next_attempt_at > now {
            remaining += 1;
            continue;
        }
        if item.content_type.is_none() {
            // Link / note from the share target.
            match crate::share::flush_item(app, &item).await {
                Ok(()) => {
                    remove_item(&dir);
                    sent += 1;
                }
                Err(reason) => {
                    item.attempts += 1;
                    item.last_error = Some(reason);
                    item.next_attempt_at = now_ms() + BACKOFF[(item.attempts as usize).min(BACKOFF.len() - 1)].as_millis() as u64;
                    let _ = write_meta(&dir, &item);
                    remaining += 1;
                }
            }
            continue;
        }
        match upload(&client, &dir, &mut item).await {
            Ok(()) => {
                remove_item(&dir);
                sent += 1;
            }
            Err(Stop::Unauthorized) => {
                // Nothing more we can do until the user signs in again; keep the item.
                remaining += 1;
                break;
            }
            Err(Stop::Retry(reason)) => {
                item.attempts += 1;
                item.last_error = Some(reason);
                item.next_attempt_at = now_ms() + BACKOFF[(item.attempts as usize).min(BACKOFF.len() - 1)].as_millis() as u64;
                let _ = write_meta(&dir, &item);
                remaining += 1;
            }
            Err(Stop::Fatal(reason)) => {
                // Malformed item (e.g. missing image) — keep it for the UI to show, but never retry.
                item.attempts += 1;
                item.last_error = Some(reason);
                item.next_attempt_at = u64::MAX;
                let _ = write_meta(&dir, &item);
                remaining += 1;
            }
        }
    }
    if sent > 0 {
        eprintln!("[outbox] flushed {sent}, {remaining} pending");
        let _ = app.emit("inkeep://outbox", status(app));
    }
    Ok((sent, remaining))
}

enum Stop {
    Unauthorized,
    Retry(String),
    Fatal(String),
}

async fn upload(client: &Client, dir: &Path, item: &mut OutboxItem) -> Result<(), Stop> {
    let Some(content_type) = item.content_type.clone() else { return Err(Stop::Fatal("no content".into())) };
    let path = dir.join(format!("image.{}", ext_of(&content_type)));
    let first_size = asset_size(dir, &path).await?;
    let mut media = vec![MediaUpload::from_file(path, first_size, content_type).named(item.first_file_name.as_deref())];
    // A multi-asset item carries its other files next to the first one; a missing one is fatal for
    // the whole pin (the server would reject a partial list anyway, and the user can see it).
    for asset in &item.extra_assets {
        let p = dir.join(&asset.file);
        let size = asset_size(dir, &p).await?;
        media.push(MediaUpload::from_file(p, size, asset.content_type.clone()).named(asset.file_name.as_deref()));
    }

    // Resolve the board lazily so a queued item still lands correctly if it was captured with no
    // session (default board looked up at send time, like the live path).
    let board_id = match &item.board_id {
        Some(id) if !id.is_empty() => id.clone(),
        _ => match crate::capture::default_board(client).await {
            Ok((id, name)) => {
                item.board_id = Some(id.clone());
                item.board_name = Some(name);
                id
            }
            Err(crate::capture::CaptureError::NotSignedIn) => return Err(Stop::Unauthorized),
            Err(crate::capture::CaptureError::Api(e)) => return Err(stop_of(e)),
            Err(e) => return Err(Stop::Retry(e.to_string())),
        },
    };
    match client.upload_media_pin_many(&board_id, &media, Some(&item.title), None).await {
        Ok(_) => Ok(()),
        Err(e) => Err(stop_of(e)),
    }
}

/// Size of a parked asset (declared on the reservation; the PUT streams the file from disk).
async fn asset_size(dir: &Path, path: &Path) -> Result<u64, Stop> {
    match tokio::fs::metadata(path).await {
        Ok(m) if m.len() > 0 => Ok(m.len()),
        Ok(_) => Err(Stop::Fatal(format!("{} is empty", path.strip_prefix(dir).unwrap_or(path).display()))),
        Err(e) => Err(Stop::Fatal(format!("{} missing: {e}", path.strip_prefix(dir).unwrap_or(path).display()))),
    }
}

fn stop_of(e: ApiError) -> Stop {
    match &e {
        ApiError::Unauthorized => Stop::Unauthorized,
        // The presigned URL is minted per attempt, so whatever object storage objected to is gone next time.
        ApiError::PresignRejected { .. } => Stop::Retry(e.to_string()),
        ApiError::Json(_) | ApiError::Status { status: 400..=428, .. } | ApiError::Status { status: 431..=499, .. } => Stop::Fatal(e.to_string()),
        _ => Stop::Retry(e.to_string()),
    }
}

/// Spawns a flush on the Tauri runtime (never blocks the caller). Rate-limited unless `force`.
pub fn spawn_flush(app: &tauri::AppHandle, force: bool) {
    use tauri::Emitter;
    static LAST: std::sync::Mutex<Option<u64>> = std::sync::Mutex::new(None);
    if !force {
        let now = now_ms();
        let mut last = LAST.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(t) = *last {
            if now.saturating_sub(t) < MIN_FLUSH_INTERVAL.as_millis() as u64 {
                return;
            }
        }
        *last = Some(now);
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        match flush_pass(&app, force).await {
            Ok(_) => {}
            Err(e) => eprintln!("[outbox] flush: {e}"),
        }
        let _ = app.emit("inkeep://outbox", status(&app));
    });
}

/// Periodic safety net while the process is alive (the OS may not deliver connectivity callbacks
/// to a backgrounded process, and the app may be opened with items already due).
pub fn start_periodic(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            spawn_flush(&app, false);
        }
    });
}

/// Delete without sending (user chose to discard).
pub fn discard(app: &tauri::AppHandle, id: &str) -> Result<(), OutboxError> {
    let root = root(app)?;
    let dir = item_dir(&root, id);
    if !dir.exists() {
        return Ok(());
    }
    remove_item(&dir);
    Ok(())
}

