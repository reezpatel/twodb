//! Android share target ("Share to Inkeep"): saves what another app shared — a link, plain text,
//! an image or a video — straight to the default board in the background, without opening the app.
//!
//! Links are URL pins (the server fetches the preview, exactly like the extension's quick save);
//! media goes through the direct-upload flow (`api::upload_media_pin`); plain text becomes a
//! text-note pin. Whatever cannot reach the server right now is parked in the outbox like a
//! capture, so a share from a subway never disappears.

use serde_json::Value;
use crate::api::Client;
use crate::capture::{self, CaptureError, CaptureOutcome};
use crate::outbox::{self, OutboxItem};
use crate::session;

/// What was shared, after the Kotlin side copied any stream into app-private storage.
#[derive(Debug, Clone)]
pub enum Shared {
    /// A link (first http(s) URL in the shared text) with the rest of the text as its note.
    Link { url: String, note: Option<String> },
    /// Plain text (no URL): saved as a text-note pin. `stamp` is the local-time label from Kotlin.
    Text { text: String, stamp: String },
    /// A file on disk (image/*, video/* or any other type); `title` is the sender's display name.
    Media { path: String, content_type: String, title: String },
    /// Several files (Gallery multi-share, a Files multi-select) → ONE pin with a carousel. Capped by
    /// the server at `MAX_ASSETS_PER_PIN`; larger shares are split into consecutive pins. Each entry
    /// is (path, content type, sender's display name).
    MediaBatch { files: Vec<(String, String, Option<String>)>, title: String },
}

/// The server refuses more assets than this on one pin (`pins.create`).
pub const MAX_ASSETS_PER_PIN: usize = 10;

/// `stamp` is the local-time label Kotlin formats ("" → UTC fallback for the note title).
pub fn classify_with_stamp(text: &str, stamp: &str) -> Shared {
    let trimmed = text.trim();
    match first_url(trimmed) {
        Some(url) => {
            let rest = trimmed.replace(&url, "").trim().to_string();
            Shared::Link { url, note: (!rest.is_empty()).then_some(rest) }
        }
        None => Shared::Text { text: trimmed.to_string(), stamp: if stamp.is_empty() { now_label() } else { stamp.to_string() } },
    }
}

fn first_url(text: &str) -> Option<String> {
    let start = text.find("http://").or_else(|| text.find("https://"))?;
    let candidate = &text[start..];
    let end = candidate.find(|c: char| c.is_whitespace() || c == '<' || c == '>' || c == '"' || c == '\'').unwrap_or(candidate.len());
    let url = &candidate[..end];
    if url.len() > 8 { Some(url.trim_end_matches(|c: char| c == '.' || c == ',' || c == ')' || c == ']').to_string()) } else { None }
}

/// Saves one shared item. Returns the human summary for the toast.
pub async fn save(app: tauri::AppHandle, shared: Shared) -> Result<CaptureOutcome, CaptureError> {
    match shared {
        Shared::Link { url, note } => save_link(&app, &url, note.as_deref()).await,
        Shared::Text { text, stamp } => save_text(&app, &text, &stamp).await,
        Shared::Media { path, content_type, title } => capture::pin_media(&app, &path, &content_type, &title, None).await,
        Shared::MediaBatch { files, title } => save_media_many(&app, files, &title).await,
    }
}

/// One pin per chunk of [`MAX_ASSETS_PER_PIN`] files. Reports the first chunk's outcome (the toast
/// is one line; every chunk of the same share fails or queues for the same reasons).
pub async fn save_media_many(app: &tauri::AppHandle, files: Vec<(String, String, Option<String>)>, title: &str) -> Result<CaptureOutcome, CaptureError> {
    let mut first: Option<Result<CaptureOutcome, CaptureError>> = None;
    for chunk in files.chunks(MAX_ASSETS_PER_PIN) {
        let outcome = capture::pin_media_named(app, chunk, title, None).await;
        if first.is_none() {
            first = Some(outcome);
        }
    }
    first.unwrap_or_else(|| Err(CaptureError::Io("nothing to save".to_string())))
}

async fn client(app: &tauri::AppHandle) -> Result<Client, CaptureError> {
    let sess = session::load(app).map_err(|e| match e {
        session::SessionError::Missing => CaptureError::NotSignedIn,
        other => CaptureError::Session(other),
    })?;
    Ok(Client::new(&sess))
}

/// `POST /share` — the server resolves the default board and fetches the preview.
async fn save_link(app: &tauri::AppHandle, url: &str, note: Option<&str>) -> Result<CaptureOutcome, CaptureError> {
    let client = client(app).await?;
    #[derive(serde::Serialize)]
    struct Body<'a> {
        url: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        note: Option<&'a str>,
    }
    let attempt = client.call(reqwest::Method::POST, "share", Some(&Body { url, note })).await;
    match attempt {
        Ok(pin) => {
            let (board_id, board_name) = board_of(app, &pin).await;
            let pin_id = pin.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
            Ok(CaptureOutcome::Sent { pin_id, board_id, board_name })
        }
        Err(e) => {
            let err = CaptureError::Api(e);
            let reason = err.reason();
            match outbox::enqueue_text(app, url, note.unwrap_or(""), true, &reason, None) {
                Ok(_) => Ok(CaptureOutcome::Queued { item_id: String::new(), reason, pending: outbox::status(app).pending }),
                Err(e) => Err(CaptureError::Io(format!("could not keep the link: {e}"))),
            }
        }
    }
}

/// A text-note pin (`pins.create { note }`, no url/media).
async fn save_text(app: &tauri::AppHandle, text: &str, stamp: &str) -> Result<CaptureOutcome, CaptureError> {
    let client = client(app).await?;
    let (board_id, board_name) = capture::default_board(&client).await?;
    #[derive(serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Body<'a> {
        board_id: &'a str,
        note: &'a str,
        title: &'a str,
    }
    let title = format!("Note {stamp}");
    match client.call::<_, Value>(reqwest::Method::POST, "pins", Some(&Body { board_id: &board_id, note: text, title: &title })).await {
        Ok(pin) => {
            let pin_id = pin.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
            Ok(CaptureOutcome::Sent { pin_id, board_id, board_name })
        }
        Err(e) => {
            let err = CaptureError::Api(e);
            let reason = err.reason();
            match outbox::enqueue_text(app, "", text, false, &reason, Some(&stamp)) {
                Ok(_) => Ok(CaptureOutcome::Queued { item_id: String::new(), reason, pending: outbox::status(app).pending }),
                Err(e) => Err(CaptureError::Io(format!("could not keep the note: {e}"))),
            }
        }
    }
}

async fn board_of(app: &tauri::AppHandle, pin: &Value) -> (String, String) {
    let board_id = pin.get("boardId").and_then(Value::as_str).unwrap_or_default().to_string();
    let name = match client(app).await {
        Ok(c) => c.boards().await.ok().and_then(|b| board_name(&b, &board_id)).unwrap_or_default(),
        Err(_) => String::new(),
    };
    (board_id, name)
}

fn board_name(boards: &Value, id: &str) -> Option<String> {
    boards.as_array()?.iter().find(|b| b.get("id").and_then(Value::as_str) == Some(id)).and_then(|b| b.get("name").and_then(Value::as_str)).map(str::to_string)
}

/// Fallback local-time label when Kotlin did not supply one (UTC; only used for the title text).
fn now_label() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    format!("{:04}-{:02}-{:02} {:02}:{:02}", 1970 + days / 365, 1 + (days % 365) / 30, 1 + days % 30, rem / 3600, (rem % 3600) / 60)
}

/// Re-sends a parked share (text or link) from the outbox. Media items go through `capture::pin_media`.
pub async fn flush_item(app: &tauri::AppHandle, item: &OutboxItem) -> Result<(), String> {
    let text = item.note.clone().unwrap_or_default();
    let shared = if item.is_link { Shared::Link { url: text, note: None } } else { Shared::Text { text, stamp: String::new() } };
    save(app.clone(), shared).await.map(|_| ()).map_err(|e| e.to_string())
}

