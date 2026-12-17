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
mod session;

use base64::Engine;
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
    let mut verifier = [0u8; 32];
    getrandom::getrandom(&mut verifier).map_err(|e| e.to_string())?;
    let challenge = b64url(&Sha256::digest(verifier));
    Ok(PkcePair { verifier: b64url(&verifier), challenge })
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
    session::save(&app, &session).map_err(|e| e.to_string())
}

#[tauri::command]
async fn session_clear(app: tauri::AppHandle) -> Result<(), String> {
    session::clear(&app).map_err(|e| e.to_string())
}

#[tauri::command]
async fn capture_pin(app: tauri::AppHandle, path: String, board_id: Option<String>) -> Result<capture::CaptureOutcome, String> {
    capture::pin_screenshot(app, path, board_id).await.map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_log::Builder::new().level(log::LevelFilter::Info).build())
        .setup(|app| {
            native::on_ready(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![diag, pkce_pair, session_get, session_save, session_clear, capture_pin, native::native_status, native::open_accessibility_settings_cmd, native::start_capture_cmd])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

