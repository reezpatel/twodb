//! Engage for Android — Tauri core.
//!
//! The text-message path (receiver → on-device queue → uploader) is entirely Kotlin and never needs
//! this core: Android starts the process for an incoming SMS and WorkManager does the upload. The
//! core only serves the WebView:
//! - `native_call`: one JSON-in/JSON-out bridge to `io.twodb.engage.NativeBridge.call` (session,
//!   permissions, queue status, retry …), so adding a native feature never needs a new Rust command;
//! - PKCE helpers for sign-in (CSPRNG-backed);
//! - events from Kotlin (`engage-sms-changed`) and the `engage://auth` deep link.

#[cfg(target_os = "android")]
mod jni_env;
mod native;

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
    eprintln!("[webview] {message}");
}

#[tauri::command]
async fn pkce_pair() -> Result<PkcePair, String> {
    let mut entropy = [0u8; 32];
    getrandom::getrandom(&mut entropy).map_err(|e| e.to_string())?;
    // RFC 7636: the challenge is S256(ASCII(verifier)) — the *string* sent at exchange time, which is
    // exactly what the Console verifies.
    let verifier = b64url(&entropy);
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    Ok(PkcePair { verifier, challenge })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_log::Builder::new().level(log::LevelFilter::Info).build())
        .setup(|app| {
            native::on_ready(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![diag, pkce_pair, native::native_call, native::take_deep_link])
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
        let zero_verifier = b64url(&[0u8; 32]);
        assert_eq!(zero_verifier, "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
        assert_eq!(b64url(&Sha256::digest(zero_verifier.as_bytes())), "DwBzhbb51LfusnSGBa_hqYSgo7-j8BTQnip4TOnlzRo");
    }
}
