//! Snap Key capture: the Kotlin `CaptureActivity` takes the screenshot (accessibility global action,
//! MediaProjection fallback), resolves the new file, and hands its path here. Rust reads the bytes,
//! resolves the destination board and uploads the pin — all off the UI thread, outside the WebView.
//!
//! Resolution order for the board (mirrors the server's `share.save`): explicit `boardId` → the
//! workspace's configured default board → the first board → lazily create "Shared".

use std::path::Path;

use base64::Engine;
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

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureOutcome {
    pub pin_id: String,
    pub board_id: String,
    pub board_name: String,
}

pub async fn pin_screenshot(app: tauri::AppHandle, path: String, board_id: Option<String>) -> Result<CaptureOutcome, CaptureError> {
    let sess = session::load(&app).map_err(|e| match e {
        session::SessionError::Missing => CaptureError::NotSignedIn,
        other => CaptureError::Session(other),
    })?;
    let client = Client::new(&sess);

    // Read + encode before touching the network so an unreadable file fails fast (the UI can retry).
    let bytes = tokio::fs::read(Path::new(&path)).await.map_err(|e| CaptureError::Io(e.to_string()))?;
    let media_base64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    // Best-effort cleanup of the temp file the Kotlin side wrote.
    let _ = tokio::fs::remove_file(Path::new(&path)).await;

    let (board_id, board_name) = match board_id {
        Some(id) => (id, String::new()),
        None => default_board(&client).await?,
    };
    let title = format!("Screenshot {}", chrono_like_now());
    let pin = client.create_media_pin(&board_id, &media_base64, "image/png", Some(&title), None).await?;
    let pin_id = pin.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
    let board_name = if board_name.is_empty() { board_name_of(&client, &board_id).await } else { board_name };
    Ok(CaptureOutcome { pin_id, board_id, board_name })
}

async fn default_board(client: &Client) -> Result<(String, String), CaptureError> {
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

/// `YYYY-MM-DD HH:MM` in local time without pulling in chrono: std has no local formatting, so we use
/// the UTC civil-from-days algorithm; the title only needs to be human-readable.
fn chrono_like_now() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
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

