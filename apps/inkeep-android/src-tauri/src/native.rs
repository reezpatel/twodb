//! Native Android bridges that the WebView needs but Tauri plugins don't provide, plus the
//! Kotlin → Rust entry point for the Snap Key capture flow.
//!
//! Kotlin side (`io.twodb.inkeep.*`):
//! - `NativeBridge`   — accessibility status, open settings, start capture (Rust → Kotlin)
//! - `SessionVault`   — Keystore seal/open (Rust → Kotlin, see `keystore.rs`)
//! - `RustBridge`     — `markReady()` (Rust → Kotlin) and `nativeCapturePin` (Kotlin → Rust)
//! - `CaptureActivity`— headless screenshot + MediaStore lookup, hands the file path to Rust
//!
//! The capture flow must work on a cold start, when the WebView does not exist yet, so the upload
//! runs on the Tauri runtime (tokio) through the stored `AppHandle` — never through the webview.

use std::sync::OnceLock;
use serde::Serialize;
use tauri::Manager;

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

#[cfg(target_os = "android")]
mod platform {
    use jni::objects::{JObject, JString, JValue};
    use jni::sys::{jboolean, jint, JNI_TRUE};
    use jni::{attach_current_thread, JNIEnv};

    const NATIVE: &str = "io/twodb/inkeep/NativeBridge";
    const RUST: &str = "io/twodb/inkeep/RustBridge";

    pub fn env() -> Result<JNIEnv<'static>, String> {
        attach_current_thread().map_err(|e| e.to_string())
    }

    fn ctx(env: &mut JNIEnv) -> Result<JObject<'_>, String> {
        let class = env.find_class(NATIVE).map_err(|e| e.to_string())?;
        env.call_static_method(&class, "context", "()Landroid/content/Context;", &[]).map_err(|e| e.to_string())?.l().map_err(|e| e.to_string())
    }

    pub fn mark_ready() -> Result<(), String> {
        let mut env = env()?;
        let class = env.find_class(RUST).map_err(|e| e.to_string())?;
        env.call_static_method(&class, "markReady", "()V", &[]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn complete(id: jint, ok: bool, message: &str) -> Result<(), String> {
        let mut env = env()?;
        let class = env.find_class(RUST).map_err(|e| e.to_string())?;
        let msg = env.new_string(message).map_err(|e| e.to_string())?;
        env.call_static_method(&class, "complete", "(IZLjava/lang/String;)V", &[JValue::Int(id), JValue::Bool(if ok { JNI_TRUE as jboolean } else { 0 }), JObject::from(msg).into()]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn accessibility_enabled() -> Result<bool, String> {
        let mut env = env()?;
        let class = env.find_class(NATIVE).map_err(|e| e.to_string())?;
        Ok(env.call_static_method(&class, "accessibilityEnabled", "()Z", &[]).map_err(|e| e.to_string())?.z().map_err(|e| e.to_string())?)
    }

    pub fn open_accessibility_settings() -> Result<(), String> {
        let mut env = env()?;
        let ctx = ctx(&mut env)?;
        let class = env.find_class(NATIVE).map_err(|e| e.to_string())?;
        env.call_static_method(&class, "openAccessibilitySettings", "(Landroid/content/Context;)V", &[JObject::from(ctx).into()]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn start_capture() -> Result<(), String> {
        let mut env = env()?;
        let ctx = ctx(&mut env)?;
        let class = env.find_class(NATIVE).map_err(|e| e.to_string())?;
        env.call_static_method(&class, "startCapture", "(Landroid/content/Context;)V", &[JObject::from(ctx).into()]).map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Reads a Java String argument (`null` → `None`).
    pub fn opt_string(env: &mut JNIEnv, s: JString) -> Option<String> {
        if s.is_null() {
            return None;
        }
        env.get_string(&s).ok().map(|v| v.to_string_lossy().into_owned())
    }

}

#[cfg(target_os = "android")]
pub use platform::*;

#[cfg(not(target_os = "android"))]
pub fn accessibility_enabled() -> Result<bool, String> {
    Ok(false)
}
#[cfg(not(target_os = "android"))]
pub fn open_accessibility_settings() -> Result<(), String> {
    Err("not available on this platform")
}
#[cfg(not(target_os = "android"))]
pub fn start_capture() -> Result<(), String> {
    Err("not available on this platform")
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeStatus {
    pub accessibility_enabled: bool,
    pub android: bool,
}

#[tauri::command]
pub fn native_status() -> NativeStatus {
    NativeStatus { accessibility_enabled: cfg!(target_os = "android") && accessibility_enabled().unwrap_or(false), android: cfg!(target_os = "android") }
}

#[tauri::command]
pub fn open_accessibility_settings_cmd() -> Result<(), String> {
    open_accessibility_settings()
}

#[tauri::command]
pub fn start_capture_cmd() -> Result<(), String> {
    start_capture()
}

/// Called from Tauri's `setup` hook: keep the handle for the Kotlin → Rust capture path and tell
/// Kotlin the core is ready.
pub fn on_ready(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
    #[cfg(target_os = "android")]
    let _ = platform::mark_ready();
}

/// `Java_io_twodb_inkeep_RustBridge_nativeCapturePin(id, path, boardId)` — runs the upload on the
/// Tauri runtime and reports back through `RustBridge.complete(id, ok, message)`.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_io_twodb_inkeep_RustBridge_nativeCapturePin(mut env: JNIEnv, _class: JObject, id: jint, path: JString, board_id: JString) {
    use super::capture;
    let path = platform::opt_string(&mut env, path).unwrap_or_default();
    let board = platform::opt_string(&mut env, board_id);
    let Some(app) = APP.get() else {
        let _ = platform::complete(id, false, "Inkeep is not signed in");
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let (ok, message) = match capture::pin_screenshot(app, path, board).await {
            Ok(out) => (true, format!("Pinned to {}", if out.board_name.is_empty() { "Inkeep" } else { &out.board_name })),
            Err(capture::CaptureError::NotSignedIn) => (false, "Sign in to Inkeep first"),
            Err(capture::CaptureError::Api(crate::api::ApiError::Unauthorized)) => (false, "Sign in to Inkeep first"),
            Err(e) => (false, format!("Could not pin screenshot: {e}")),
        };
        let _ = platform::complete(id, ok, &message);
    });
}

/// `Java_io_twodb_inkeep_RustBridge_emit(event, payloadJson)` — forward a Kotlin-side event to the WebView.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_io_twodb_inkeep_RustBridge_emit(mut env: JNIEnv, _class: JObject, event: JString, payload: JString) {
    use tauri::Emitter;
    let Some(app) = APP.get() else { return };
    let event = platform::opt_string(&mut env, event).unwrap_or_default();
    let payload = platform::opt_string(&mut env, payload).unwrap_or_default();
    let _ = app.emit(&event, payload);
}
