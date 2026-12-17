//! Native Android bridges that the WebView needs but Tauri plugins don't provide, plus the
//! Kotlin → Rust entry point for the Snap Key capture flow.
//!
//! Kotlin side (`io.twodb.inkeep.*`):
//! - `NativeBridge`    — accessibility status, open settings, start capture (Rust → Kotlin)
//! - `SessionVault`    — Keystore seal/open (Rust → Kotlin, see `keystore.rs`)
//! - `RustBridge`      — `markReady()` (Rust → Kotlin) and `nativeCapturePin` (Kotlin → Rust)
//! - `CaptureActivity` — headless screenshot + MediaStore lookup, hands the file path to Rust
//!
//! The capture flow must work on a cold start, when the WebView does not exist yet, so the upload
//! runs on the Tauri runtime (tokio) through the stored `AppHandle` — never through the webview.

use std::sync::OnceLock;
use serde::Serialize;
#[cfg(target_os = "android")]
use jni::objects::{JObject, JString};
#[cfg(target_os = "android")]
use jni::sys::jint;
#[cfg(target_os = "android")]
use jni::JNIEnv;

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

#[cfg(target_os = "android")]
mod platform {
    use super::{jint, JObject, JNIEnv, JString};
    use crate::jni_env::load_class;
    use crate::jni_env::with_env;
    use jni::objects::JValue;
    use jni::sys::{jboolean, JNI_TRUE};

    const NATIVE: &str = "io/twodb/inkeep/NativeBridge";
    const RUST: &str = "io/twodb/inkeep/RustBridge";

    type JniResult<T> = Result<T, String>;
    fn jni_err(e: jni::errors::Error) -> String {
        e.to_string()
    }

    /// Attaches the current thread for the duration of `f`. The guard borrows the `JavaVM`, so
    /// both stay alive inside this scope and nothing escapes.

    fn ctx<'local>(env: &mut JNIEnv<'local>) -> JniResult<JObject<'local>> {
        let class = load_class(env, NATIVE).map_err(jni_err)?;
        env.call_static_method(&class, "context", "()Landroid/content/Context;", &[]).map_err(jni_err)?.l().map_err(jni_err)
    }

    pub fn mark_ready() -> JniResult<()> {
        with_env(|env| {
            let class = load_class(env, RUST).map_err(jni_err)?;
            env.call_static_method(&class, "markReady", "()V", &[]).map_err(jni_err)?;
            Ok(())
        })
    }

    pub fn complete(id: jint, ok: bool, message: &str) -> JniResult<()> {
        with_env(|env| {
            let class = load_class(env, RUST).map_err(jni_err)?;
            let msg = env.new_string(message).map_err(jni_err)?;
            env.call_static_method(&class, "complete", "(IZLjava/lang/String;)V", &[JValue::Int(id), JValue::Bool(if ok { JNI_TRUE as jboolean } else { 0 }), JValue::Object(&msg)]).map_err(jni_err)?;
            Ok(())
        })
    }

    pub fn accessibility_enabled() -> JniResult<bool> {
        with_env(|env| {
            let class = load_class(env, NATIVE).map_err(jni_err)?;
            Ok(env.call_static_method(&class, "accessibilityEnabled", "()Z", &[]).map_err(jni_err)?.z().map_err(jni_err)?)
        })
    }

    pub fn open_accessibility_settings() -> JniResult<()> {
        with_env(|env| {
            let ctx = ctx(env)?;
            let class = load_class(env, NATIVE).map_err(jni_err)?;
            env.call_static_method(&class, "openAccessibilitySettings", "(Landroid/content/Context;)V", &[JValue::Object(&ctx)]).map_err(jni_err)?;
            Ok(())
        })
    }

    pub fn start_capture() -> JniResult<()> {
        with_env(|env| {
            let ctx = ctx(env)?;
            let class = load_class(env, NATIVE).map_err(jni_err)?;
            env.call_static_method(&class, "startCapture", "(Landroid/content/Context;)V", &[JValue::Object(&ctx)]).map_err(jni_err)?;
            Ok(())
        })
    }

    /// Reads a Java String argument (`null` → `None`).
    pub fn opt_string(env: &mut JNIEnv, s: &JString) -> Option<String> {
        if s.is_null() {
            return None;
        }
        env.get_string(s).ok().map(|v| v.to_string_lossy().into_owned())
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
    // Runs on the main thread: cache the app ClassLoader before any worker thread needs a Kotlin
    // class (see jni_env.rs), then tell Kotlin the core is ready.
    #[cfg(target_os = "android")]
    {
        let _ = crate::jni_env::with_env(crate::jni_env::cache_class_loader);
        let _ = platform::mark_ready();
    }
}

/// `Java_io_twodb_inkeep_RustBridge_nativeCapturePin(id, path, boardId)` — runs the upload on the
/// Tauri runtime and reports back through `RustBridge.complete(id, ok, message)`.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_io_twodb_inkeep_RustBridge_nativeCapturePin(mut env: JNIEnv, _class: JObject, id: jint, path: JString, board_id: JString) {
    use super::capture;
    let path = platform::opt_string(&mut env, &path).unwrap_or_default();
    let board = platform::opt_string(&mut env, &board_id);
    let Some(app) = APP.get() else {
        let _ = platform::complete(id, false, "Inkeep is not ready yet");
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let (ok, message) = match capture::pin_screenshot(app, path, board).await {
            Ok(out) => (true, format!("Pinned to {}", if out.board_name.is_empty() { "Inkeep" } else { &out.board_name })),
            Err(capture::CaptureError::NotSignedIn) => (false, "Sign in to Inkeep first".to_string()),
            Err(capture::CaptureError::Api(crate::api::ApiError::Unauthorized)) => (false, "Sign in to Inkeep first".to_string()),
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
    let event = platform::opt_string(&mut env, &event).unwrap_or_default();
    let payload = platform::opt_string(&mut env, &payload).unwrap_or_default();
    let _ = app.emit(&event, payload);
}

