//! Kotlin bridges the WebView needs. Every Rust → Kotlin call hops to Android's UI thread through
//! `jni_env` (app classes only resolve there; see that module).
//!
//! Kotlin side (`io.twodb.membrain.*`):
//! - `NativeBridge.call(method, argsJson): String` — the generic request/response bridge;
//! - `MembrainNative`  — `markReady()` (Rust → Kotlin) and `emit(event, payload)` (Kotlin → Rust).

use std::sync::OnceLock;

#[cfg(target_os = "android")]
use jni::objects::{JObject, JString};
#[cfg(target_os = "android")]
use jni::JNIEnv;

static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

#[cfg(target_os = "android")]
mod platform {
    use crate::jni_env::{jni_err, load_class, with_env};
    use jni::objects::JValue;

    const NATIVE: &str = "io/twodb/membrain/NativeBridge";
    const BRIDGE: &str = "io/twodb/membrain/MembrainNative";

    pub fn mark_ready() -> Result<(), String> {
        with_env(|env, activity| {
            let class = load_class(env, activity, BRIDGE).map_err(jni_err)?;
            env.call_static_method(&class, "markReady", "()V", &[]).map_err(jni_err)?;
            Ok(())
        })
    }

    pub fn call(method: &str, args: &str) -> Result<String, String> {
        let (method, args) = (method.to_string(), args.to_string());
        with_env(move |env, activity| {
            let class = load_class(env, activity, NATIVE).map_err(jni_err)?;
            let m = env.new_string(&method).map_err(jni_err)?;
            let a = env.new_string(&args).map_err(jni_err)?;
            let out = env
                .call_static_method(&class, "call", "(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;", &[JValue::Object(&m), JValue::Object(&a)])
                .map_err(jni_err)?
                .l()
                .map_err(jni_err)?;
            let out = jni::objects::JString::from(out);
            let s: String = env.get_string(&out).map_err(jni_err)?.into();
            Ok(s)
        })
    }
}

/// JSON in, JSON out. Errors are strings (Tauri rejects the promise with them).
#[tauri::command]
pub fn native_call(method: String, args: Option<String>) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        platform::call(&method, args.as_deref().unwrap_or("{}"))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (method, args);
        Err("native features are only available on Android".to_string())
    }
}

/// Called from Tauri's `setup` hook: keep the handle for Kotlin → Rust events and tell Kotlin the core is up.
pub fn on_ready(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
    #[cfg(target_os = "android")]
    if let Err(e) = platform::mark_ready() {
        eprintln!("[native] mark_ready failed: {e}");
    }
}

#[cfg(target_os = "android")]
fn opt_string(env: &mut JNIEnv, s: &JString) -> Option<String> {
    if s.is_null() {
        return None;
    }
    env.get_string(s).ok().map(|v| v.to_string_lossy().into_owned())
}

/// `MembrainNative.nativeEmit(event, payload)` — forward a Kotlin-side event to the WebView.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_io_twodb_membrain_MembrainNative_nativeEmit(mut env: JNIEnv, _class: JObject, event: JString, payload: JString) {
    use tauri::Emitter;
    let Some(app) = APP.get() else { return };
    let event = opt_string(&mut env, &event).unwrap_or_default();
    let payload = opt_string(&mut env, &payload).unwrap_or_default();
    if event == "membrain://deep-link" {
        record_deep_link(app, payload);
        return;
    }
    let _ = app.emit(&event, payload);
}

/// Last `membrain://` URL the native side handed over, consumed by the WebView once it is listening.
/// (The deep-link plugin is not used: it would inject intent-filters into every activity.)
static PENDING_DEEP_LINK: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

#[cfg(target_os = "android")]
fn record_deep_link(app: &tauri::AppHandle, url: String) {
    use tauri::Emitter;
    *PENDING_DEEP_LINK.lock().unwrap_or_else(|p| p.into_inner()) = Some(url.clone());
    let _ = app.emit("membrain://deep-link", url);
}

/// Returns and clears the pending deep link if it starts with `prefix`.
#[tauri::command]
pub fn take_deep_link(prefix: Option<String>) -> Option<String> {
    let mut slot = PENDING_DEEP_LINK.lock().unwrap_or_else(|p| p.into_inner());
    match slot.as_deref() {
        Some(url) if prefix.as_deref().is_none_or(|p| url.starts_with(p)) => slot.take(),
        _ => None,
    }
}
