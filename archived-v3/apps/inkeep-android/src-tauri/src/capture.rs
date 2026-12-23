//! Snap Key capture: the Kotlin `CaptureActivity` takes the screenshot (accessibility global action,
//! MediaProjection fallback), resolves the new file, and hands its path here. Rust reads the bytes,
//! resolves the destination board and uploads the pin — all off the UI thread, outside the WebView.
//!
//! Resolution order for the board (mirrors the server's `share.save`): explicit `boardId` → the
//! workspace's configured default board → the first board → lazily create "Shared".

use std::path::Path;
use tauri::Emitter;

use serde_json::Value;

use crate::api::{ApiError, Client};
use crate::session;

#[derive(Debug, thiserror::Error)]
pub enum CaptureError {
    #[error("not signed in")]
    NotSignedIn,
    #[error("screenshot file not found or unreadable: {0}")]
    Io(String),
    #[error("api: {0}")]
    Api(#[from] ApiError),
    #[error("session: {0}")]
    Session(#[from] session::SessionError),
}

impl CaptureError {
    /// Human, phone-readable reason used on the overlay pill and in the outbox.
    pub fn reason(&self) -> String {
        match self {
            CaptureError::NotSignedIn => "Sign in to send".to_string(),
            CaptureError::Io(_) => "Could not read the screenshot".to_string(),
            CaptureError::Api(ApiError::Unauthorized) => "Sign in again to send".to_string(),
            CaptureError::Api(ApiError::Network(_)) => "Offline — kept on device".to_string(),
            CaptureError::Api(ApiError::Status { status: 429, .. }) => "Server busy — kept on device".to_string(),
            CaptureError::Api(ApiError::Status { status, .. }) if *status >= 500 => "Server error — kept on device".to_string(),
            CaptureError::Api(ApiError::PresignRejected { .. }) => "Upload link rejected — kept on device".to_string(),
            CaptureError::Api(e) => format!("Could not send: {e}"),
            CaptureError::Session(_) => "Sign in again to send".to_string(),
        }
    }
}

/// Result of a capture. `Sent` reached the server; `Queued` is stored in the outbox and will be
/// sent automatically (the overlay says so instead of failing).
#[derive(Debug, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CaptureOutcome {
    Sent {
        pin_id: String,
        board_id: String,
        board_name: String,
    },
    Queued {
        item_id: String,
        reason: String,
        pending: usize,
    },
}

impl CaptureOutcome {
    /// One-line summary for the overlay pill / toast.
    pub fn summary(&self) -> String {
        match self {
            CaptureOutcome::Sent { board_name, .. } => format!("Pinned to {}", if board_name.is_empty() { "Inkeep" } else { board_name }),
            CaptureOutcome::Queued { pending, reason, .. } => {
                if *pending > 1 { format!("{reason} · {pending} waiting") } else { format!("{reason} · will send later") }
            }
        }
    }

    pub fn is_sent(&self) -> bool {
        matches!(self, CaptureOutcome::Sent { .. })
    }
}

/// Snap Key capture: a screenshot temp file → pin on the default (or given) board.
pub async fn pin_screenshot(app: tauri::AppHandle, path: &str, content_type: &str, title: &str, board_id: Option<String>) -> Result<CaptureOutcome, CaptureError> {
    pin_media(&app, path, content_type, title, board_id).await
}

/// Any media file (screenshot, shared image, shared video) → pin on the default (or given) board,
/// parked in the outbox if it cannot be sent now. The file is removed once its bytes are read.
pub async fn pin_media(app: &tauri::AppHandle, path: &str, content_type: &str, title: &str, board_id: Option<String>) -> Result<CaptureOutcome, CaptureError> {
    pin_media_many(app, &[(path.to_string(), content_type.to_string())], title, board_id).await
}

/// One or more media files → ONE pin on the default (or given) board (Gallery multi-share), parked
/// in the outbox if it cannot be sent now. Files are streamed from disk, never read whole into
/// memory, and removed only once the pin exists (or moved into the outbox when it does not).
pub async fn pin_media_many(app: &tauri::AppHandle, files: &[(String, String)], title: &str, board_id: Option<String>) -> Result<CaptureOutcome, CaptureError> {
    // `title` doubles as the file name for a single-file share (the sender's display name); a batch
    // passes a per-file name through `pin_media_named`.
    pin_media_named(app, &files.iter().map(|(p, c)| (p.clone(), c.clone(), Some(title.to_string()))).collect::<Vec<_>>(), title, board_id).await
}

/// Like [`pin_media_many`] with a per-file name (kept on each asset so cards show it under the icon).
/// Each entry is (path, content type, sender's display name).
pub async fn pin_media_named(app: &tauri::AppHandle, files: &[(String, String, Option<String>)], title: &str, board_id: Option<String>) -> Result<CaptureOutcome, CaptureError> {
    if files.is_empty() {
        return Err(CaptureError::Io("nothing to save".to_string()));
    }
    // Resolve sizes up front (the reservation must declare the exact byte count). A missing file is
    // a hard error: nothing has been sent yet, so there is nothing to park either.
    let mut media = Vec::with_capacity(files.len());
    for (path, content_type, name) in files {
        let meta = tokio::fs::metadata(Path::new(path)).await.map_err(|e| CaptureError::Io(format!("{}: {e}", Path::new(path).file_name().and_then(|n| n.to_str()).unwrap_or(path))))?;
        if meta.len() == 0 {
            return Err(CaptureError::Io(format!("{} is empty", Path::new(path).file_name().and_then(|n| n.to_str()).unwrap_or(path))));
        }
        media.push(crate::api::MediaUpload::from_file(path, meta.len(), content_type.clone()).named(name.as_deref()));
    }

    // Everything below can fail for reasons that resolve on their own (offline, server hiccup,
    // not signed in yet). In those cases the files go to the outbox instead of being lost.
    let attempt = async {
        let sess = session::load(&app).map_err(|e| match e {
            session::SessionError::Missing => CaptureError::NotSignedIn,
            other => CaptureError::Session(other),
        })?;
        let client = Client::new(&sess);
        let (board_id, board_name) = match &board_id {
            Some(id) => (id.clone(), String::new()),
            None => default_board(&client).await?,
        };
        let pin = client.upload_media_pin_many(&board_id, &media, Some(title), None).await?;
        let pin_id = pin.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
        let board_name = if board_name.is_empty() { board_name_of(&client, &board_id).await } else { board_name };
        Ok::<_, CaptureError>(CaptureOutcome::Sent { pin_id, board_id, board_name })
    }
    .await;

    match attempt {
        Ok(out) => {
            for m in &media {
                let _ = tokio::fs::remove_file(&m.path).await;
            }
            Ok(out)
        }
        Err(err) => {
            let reason = err.reason();
            // A single shared file: the pin title is the sender's display name, so that is the asset name.
            let first_name = media[0].file_name.clone().or_else(|| (media.len() == 1 && !title.is_empty()).then(|| title.to_string()));
            let extra: Vec<(std::path::PathBuf, String, Option<String>)> = media[1..].iter().map(|m| (m.path.clone(), m.content_type.clone(), m.file_name.clone())).collect();
            let (first_path, first_ct) = (media[0].path.clone(), media[0].content_type.clone());
            match crate::outbox::enqueue_media_from_files(&app, &first_path, &first_ct, &extra, title.to_string(), board_id.clone(), None, &reason, first_name) {
                Ok(_) => {
                    let pending = crate::outbox::status(&app).pending;
                    let _ = app.emit("inkeep://outbox", crate::outbox::status(&app));
                    eprintln!("[capture] queued ({reason}); {pending} pending");
                    Ok(CaptureOutcome::Queued { item_id: String::new(), reason, pending })
                }
                Err(e) => Err(CaptureError::Io(format!("could not keep the files: {e}"))),
            }
        }
    }
}

pub(crate) async fn default_board(client: &Client) -> Result<(String, String), CaptureError> {
    let settings = client.settings().await?;
    let configured = settings.get("defaultBoardId").and_then(Value::as_str).map(str::to_string);
    let boards = client.boards().await?;
    let list = boards.as_array().cloned().unwrap_or_default();
    if let Some(id) = configured {
        if let Some(b) = list.iter().find(|b| b.get("id").and_then(Value::as_str) == Some(id.as_str())) {
            let name = b.get("name").and_then(Value::as_str).unwrap_or("").to_string();
            return Ok((id, name));
        }
    }
    if let Some(first) = list.first() {
        let id = first.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
        let name = first.get("name").and_then(Value::as_str).unwrap_or("").to_string();
        return Ok((id, name));
    }
    // No boards at all: create the same fallback board the server uses for share.save.
    #[derive(serde::Serialize)]
    struct Create<'a> {
        name: &'a str,
        description: &'a str,
    }
    let created: Value = client.call(reqwest::Method::POST, "boards", Some(&Create { name: "Shared", description: "Links and screenshots shared to Inkeep." })).await?;
    let id = created.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
    let name = created.get("name").and_then(Value::as_str).unwrap_or("Shared").to_string();
    Ok((id, name))
}

async fn board_name_of(client: &Client, id: &str) -> String {
    let Ok(boards) = client.boards().await else { return String::new() };
    let Some(list) = boards.as_array() else { return String::new() };
    list.iter()
        .find(|b| b.get("id").and_then(Value::as_str) == Some(id))
        .and_then(|b| b.get("name").and_then(Value::as_str))
        .unwrap_or("")
        .to_string()
}
