//! Inkeep for Android — Tauri core.
//!
//! Responsibilities that must live outside the WebView:
//! - session storage sealed with the Android Keystore (`session.rs`, `keystore.rs`);
//! - screenshot upload for the Snap Key capture flow (`capture.rs`) so multi-MB images never cross IPC;
//! - PKCE helpers for sign-in (CSPRNG-backed) so the WebView never needs `crypto.subtle` on a
//!   non-secure origin.
//!
//! Everything else (boards, pins, bookmarks, sync) is done in the WebView through `tauri-plugin-http`
//! against the plugin gateway, exactly like the Chrome extension.

mod api;
mod capture;
#[cfg(target_os = "android")]
mod jni_env;
mod keystore;
mod native;
mod outbox;
mod session;
mod share;

use base64::Engine;
use tauri::Listener;
use serde::Serialize;
use sha2::{Digest, Sha256};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PkcePair {
    verifier: String,
    challenge: String,
}

fn b64url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

/// Diagnostics: the WebView reports its boot state so setup problems are visible in logcat.
#[tauri::command]
fn diag(message: String) {
    // Tauri forwards stderr to logcat as RustStdoutStderr — reliable on every device.
    eprintln!("[webview] {message}");
}

#[tauri::command]
async fn pkce_pair() -> Result<PkcePair, String> {
    let mut entropy = [0u8; 32];
    getrandom::getrandom(&mut entropy).map_err(|e| e.to_string())?;
    // RFC 7636: the challenge is S256(ASCII(verifier)) — the *string* the client sends at exchange
    // time, not the raw entropy it was derived from (the Console verifies exactly that).
    let verifier = b64url(&entropy);
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    Ok(PkcePair { verifier, challenge })
}

#[tauri::command]
async fn session_get(app: tauri::AppHandle) -> Result<Option<session::Session>, String> {
    match session::load(&app) {
        Ok(s) => Ok(Some(s)),
        Err(session::SessionError::Missing) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
async fn session_save(app: tauri::AppHandle, session: session::Session) -> Result<(), String> {
    session::save(&app, &session).map_err(|e| e.to_string())?;
    // A fresh session may unlock items that were captured signed-out.
    outbox::spawn_flush(&app, true);
    Ok(())
}

#[tauri::command]
async fn session_clear(app: tauri::AppHandle) -> Result<(), String> {
    session::clear(&app).map_err(|e| e.to_string())
}

#[tauri::command]
async fn capture_pin(app: tauri::AppHandle, path: String, content_type: Option<String>, title: Option<String>, board_id: Option<String>) -> Result<capture::CaptureOutcome, String> {
    let content_type = content_type.unwrap_or_else(|| "image/png".to_string());
    let title = title.unwrap_or_else(|| "Screenshot".to_string());
    capture::pin_screenshot(app, &path, &content_type, &title, board_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn outbox_status(app: tauri::AppHandle) -> outbox::OutboxStatus {
    outbox::status(&app)
}

/// Retry everything now (ignores backoff). Returns the status after the pass.
#[tauri::command]
async fn outbox_flush(app: tauri::AppHandle) -> Result<outbox::OutboxStatus, String> {
    outbox::flush_pass(&app, true).await.map_err(|e| e.to_string())?;
    Ok(outbox::status(&app))
}

#[tauri::command]
fn outbox_discard(app: tauri::AppHandle, id: String) -> Result<outbox::OutboxStatus, String> {
    outbox::discard(&app, &id).map_err(|e| e.to_string())?;
    Ok(outbox::status(&app))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_log::Builder::new().level(log::LevelFilter::Info).build())
        .setup(|app| {
            native::on_ready(app.handle());
            // Connectivity restored (Kotlin ConnectivityManager callback) → drain the outbox.
            let handle = app.handle().clone();
            app.listen("inkeep://network", move |e| {
                if e.payload() == "online" {
                    outbox::spawn_flush(&handle, false);
                }
            });
            outbox::spawn_flush(app.handle(), false);
            outbox::start_periodic(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![diag, pkce_pair, session_get, session_save, session_clear, capture_pin, native::native_status, native::open_accessibility_settings_cmd, native::start_capture_cmd, native::take_deep_link, native::open_in_browser_cmd, outbox_status, outbox_flush, outbox_discard])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}


#[cfg(test)]
mod tests {
    use super::*;

    /// Mirrors `ExtensionAuthService.exchange` on the Console: the stored challenge must equal
    /// `sha256(verifier_string)` (RFC 7636 S256 over the ASCII verifier, not the raw entropy).
    #[test]
    fn pkce_challenge_is_s256_of_verifier_string() {
        let verifier = b64url(&[7u8; 32]);
        let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
        assert_eq!(verifier.len(), 43);
        assert_eq!(challenge.len(), 43);
        assert!(verifier.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'));
        // Known-answer: the verifier string "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" (0u8).
        let zero_verifier = b64url(&[0u8; 32]);
        assert_eq!(zero_verifier, "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
        // Oracle: Python `base64url(sha256(verifier_string))` for the all-zero verifier.
        assert_eq!(b64url(&Sha256::digest(zero_verifier.as_bytes())), "DwBzhbb51LfusnSGBa_hqYSgo7-j8BTQnip4TOnlzRo");
    }
}
