//! Native Android bridges that the WebView needs but Tauri plugins don't provide, plus the
//! Kotlin → Rust entry point for the Snap Key capture flow.
//!
//! Kotlin side (`io.twodb.inkeep.*`):
//! - `NativeBridge`    — accessibility status, open settings, start capture (Rust → Kotlin)
//! - `SessionVault`    — Keystore seal/open (Rust → Kotlin, see `keystore.rs`)
//! - `RustBridge`      — `markReady()` (Rust → Kotlin) and `nativeCapturePin` (Kotlin → Rust)
//!
//! Every Rust → Kotlin call hops to Android's UI thread through `jni_env` (see that module for
//! why: app classes only resolve there, and sync Tauri commands already run on it).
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
    use crate::jni_env::with_env;
    use super::{jint, JObject, JNIEnv, JString};
    use crate::jni_env::jni_err;
    use crate::jni_env::load_class;
    use jni::objects::JValue;
    use jni::sys::{jboolean, JNI_TRUE};

    const NATIVE: &str = "io/twodb/inkeep/NativeBridge";
    const RUST: &str = "io/twodb/inkeep/RustBridge";

    type JniResult<T> = Result<T, String>;

    // Every call below hops to Android's main thread via `with_env` (see jni_env.rs): that is the
    // only thread where app classes resolve from Rust, and where Kotlin statics expect to run.

    fn ctx<'local>(env: &mut JNIEnv<'local>, activity: &JObject) -> JniResult<JObject<'local>> {
        let _ = activity;
        let class = load_class(env, activity, NATIVE).map_err(jni_err)?;
        env.call_static_method(&class, "context", "()Landroid/content/Context;", &[]).map_err(jni_err)?.l().map_err(jni_err)
    }

    pub fn mark_ready() -> JniResult<()> {
        with_env(|env, activity| {
            let class = load_class(env, activity, RUST).map_err(jni_err)?;
            env.call_static_method(&class, "markReady", "()V", &[]).map_err(jni_err)?;
            Ok(())
        })
    }

    /// Reports a capture outcome to Kotlin: `status` is `"sent"`, `"queued"` or `"error"`.
    pub fn complete(id: jint, status: &str, message: &str) -> JniResult<()> {
        let message = message.to_string();
        let status = status.to_string();
        with_env(move |env, activity| {
            let class = load_class(env, activity, RUST).map_err(jni_err)?;
            let msg = env.new_string(&message).map_err(jni_err)?;
            let ok = status != "error";
            let queued = status == "queued";
            env.call_static_method(&class, "complete", "(IZZLjava/lang/String;)V", &[JValue::Int(id), JValue::Bool(if ok { JNI_TRUE as jboolean } else { 0 }), JValue::Bool(if queued { JNI_TRUE as jboolean } else { 0 }), JValue::Object(&msg)]).map_err(jni_err)?;
            Ok(())
        })
    }

    pub fn accessibility_enabled() -> JniResult<bool> {
        with_env(|env, activity| {
            let class = load_class(env, activity, NATIVE).map_err(jni_err)?;
            Ok(env.call_static_method(&class, "accessibilityEnabled", "()Z", &[]).map_err(jni_err)?.z().map_err(jni_err)?)
        })
    }

    pub fn open_accessibility_settings() -> JniResult<()> {
        with_env(|env, activity| {
            let ctx = ctx(env, activity)?;
            let class = load_class(env, activity, NATIVE).map_err(jni_err)?;
            env.call_static_method(&class, "openAccessibilitySettings", "(Landroid/content/Context;)V", &[JValue::Object(&ctx)]).map_err(jni_err)?;
            Ok(())
        })
    }

    pub fn start_capture() -> JniResult<()> {
        with_env(|env, activity| {
            let ctx = ctx(env, activity)?;
            let class = load_class(env, activity, NATIVE).map_err(jni_err)?;
            env.call_static_method(&class, "startCapture", "(Landroid/content/Context;)V", &[JValue::Object(&ctx)]).map_err(jni_err)?;
            Ok(())
        })
    }

    /// Opens a URL in a browser Custom Tab pinned to a real browser package (see Kotlin
    /// `NativeBridge.openInBrowser`). Returns `false` when nothing could open it.
    pub fn open_in_browser(url: &str) -> JniResult<bool> {
        let url = url.to_string();
        with_env(move |env, activity| {
            let class = load_class(env, activity, NATIVE).map_err(jni_err)?;
            let url = env.new_string(&url).map_err(jni_err)?;
            Ok(env.call_static_method(&class, "openInBrowser", "(Ljava/lang/String;)Z", &[JValue::Object(&url)]).map_err(jni_err)?.z().map_err(jni_err)?)
        })
    }

    /// Reads a Java String argument (`null` → `None`). Only valid on the thread that received `s`
    /// (i.e. inside a JNI entry point).
    pub fn opt_string(env: &mut JNIEnv, s: &JString) -> Option<String> {
        if s.is_null() {
            return None;
        }
        env.get_string(s).ok().map(|v| v.to_string_lossy().into_owned())
    }
}

#[cfg(target_os = "android")]
pub use platform::*;

/// Local-time "YYYY-MM-DD HH:MM" for a default title; the Kotlin side normally passes one.
#[cfg(target_os = "android")]
fn chrono_like_now() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}", rem / 3600, (rem % 3600) / 60)
}

#[cfg(target_os = "android")]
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
#[cfg(not(target_os = "android"))]
pub fn open_in_browser(_url: &str) -> Result<bool, String> {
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

/// Sign-in browser: a Custom Tab bound to a real browser, never the Console PWA/WebAPK.
#[tauri::command]
pub fn open_in_browser_cmd(url: String) -> Result<bool, String> {
    open_in_browser(&url)
}

/// Called from Tauri's `setup` hook: keep the handle for the Kotlin → Rust capture path and tell
/// Kotlin the core is ready.
pub fn on_ready(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
    // Tell Kotlin the core is ready (hops to the Android main thread, see jni_env.rs). Kotlin
    // then flushes anything an activity parked before Rust was up (deep links, share payloads).
    #[cfg(target_os = "android")]
    {
        if let Err(e) = platform::mark_ready() {
            eprintln!("[native] mark_ready failed: {e}");
        }
    }
}

/// `Java_io_twodb_inkeep_RustBridge_nativeCapturePin(id, path, contentType, title, boardId)` —
/// runs the upload on the Tauri runtime and reports back through
/// `RustBridge.complete(id, ok, queued, message)`.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_io_twodb_inkeep_RustBridge_nativeCapturePin(mut env: JNIEnv, _class: JObject, id: jint, path: JString, content_type: JString, title: JString, board_id: JString) {
    use super::capture;
    let path = platform::opt_string(&mut env, &path).unwrap_or_default();
    let content_type = platform::opt_string(&mut env, &content_type).unwrap_or_else(|| "image/png".to_string());
    let title = platform::opt_string(&mut env, &title).unwrap_or_else(|| format!("Screenshot {}", chrono_like_now()));
    let board = platform::opt_string(&mut env, &board_id);
    let Some(app) = APP.get() else {
        let _ = platform::complete(id, "error", "Inkeep is not ready yet");
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // `queued` means the frame is safely on device and will be sent later — the overlay shows
        // "kept on device" rather than a failure.
        let (status, message) = match capture::pin_screenshot(app, &path, &content_type, &title, board).await {
            Ok(out) => {
                let m = out.summary();
                eprintln!("[capture] {} {}", if out.is_sent() { "sent" } else { "queued" }, m);
                (if out.is_sent() { "sent" } else { "queued" }, m)
            }
            Err(e) => {
                let m = format!("Could not pin screenshot: {e}");
                eprintln!("[capture] error {m}");
                ("error", m)
            }
        };
        let _ = platform::complete(id, status, &message);
    });
}

/// `Java_io_twodb_inkeep_RustBridge_nativeSaveShared(id, kind, text, path, contentType, title, boardId)`
/// — the share target's hand-off. `kind` is `"text"` (classify: link or note), `"image"` or
/// `"video"`. Reports through `RustBridge.complete(id, ok, queued, message)` like the capture path.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_io_twodb_inkeep_RustBridge_nativeSaveShared(mut env: JNIEnv, _class: JObject, id: jint, kind: JString, text: JString, path: JString, content_type: JString, title: JString, board_id: JString) {
    use super::share::{self, Shared};
    let kind = platform::opt_string(&mut env, &kind).unwrap_or_default();
    let text = platform::opt_string(&mut env, &text).unwrap_or_default();
    let path = platform::opt_string(&mut env, &path).unwrap_or_default();
    let content_type = platform::opt_string(&mut env, &content_type).unwrap_or_else(|| "image/png".to_string());
    let title = platform::opt_string(&mut env, &title).unwrap_or_default();
    let _board = platform::opt_string(&mut env, &board_id);

    let shared = match kind.as_str() {
        "image" | "video" => Shared::Media { path, content_type, title: if title.is_empty() { if kind == "video" { "Video".to_string() } else { "Image".to_string() } } else { title } },
        _ => share::classify_with_stamp(&text, &title),
    };
    let Some(app) = APP.get() else {
        let _ = platform::complete(id, "error", "Inkeep is not ready yet");
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let (status, message) = match share::save(app, shared).await {
            Ok(out) => {
                let m = out.summary();
                eprintln!("[share] {} {}", if out.is_sent() { "sent" } else { "queued" }, m);
                (if out.is_sent() { "sent" } else { "queued" }, m)
            }
            Err(e) => {
                let m = e.reason();
                eprintln!("[share] error {m}");
                ("error", m)
            }
        };
        let _ = platform::complete(id, status, &message);
    });
}

/// `Java_io_twodb_inkeep_RustBridge_nativeSaveSharedMedia(id, pathsJson, contentTypesJson, fileNamesJson, title)`
/// — Files/Gallery multi-share: several files → ONE pin (`share::Shared::MediaBatch`). The arrays are
/// parallel (`paths[i]` has `contentTypes[i]` and `fileNames[i]`, names may be null); reports like the
/// other share paths.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_io_twodb_inkeep_RustBridge_nativeSaveSharedMedia(mut env: JNIEnv, _class: JObject, id: jint, paths: JString, content_types: JString, file_names: JString, title: JString) {
    use super::share::{self, Shared};
    let paths = platform::opt_string(&mut env, &paths).unwrap_or_default();
    let content_types = platform::opt_string(&mut env, &content_types).unwrap_or_default();
    let file_names = platform::opt_string(&mut env, &file_names).unwrap_or_default();
    let title = platform::opt_string(&mut env, &title).unwrap_or_default();

    let names: Vec<Option<String>> = serde_json::from_str::<Vec<Option<String>>>(&file_names).unwrap_or_default();
    let files: Vec<(String, String, Option<String>)> = match (serde_json::from_str::<Vec<String>>(&paths), serde_json::from_str::<Vec<String>>(&content_types)) {
        (Ok(p), Ok(c)) if !p.is_empty() && p.len() == c.len() => p.into_iter().zip(c).zip(names.into_iter().chain(std::iter::repeat(None))).map(|((p, c), n)| (p, c, n)).collect(),
        (p, c) => {
            let m = format!("could not read the shared files ({:?}/{:?})", p.as_ref().map(Vec::len), c.as_ref().map(Vec::len));
            eprintln!("[share] {m}");
            let _ = platform::complete(id, "error", &m);
            return;
        }
    };
    let shared = Shared::MediaBatch { files, title };
    let Some(app) = APP.get() else {
        let _ = platform::complete(id, "error", "Inkeep is not ready yet");
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let (status, message) = match share::save(app, shared).await {
            Ok(out) => {
                let m = out.summary();
                eprintln!("[share] {} {}", if out.is_sent() { "sent" } else { "queued" }, m);
                (if out.is_sent() { "sent" } else { "queued" }, m)
            }
            Err(e) => {
                let m = e.reason();
                eprintln!("[share] error {m}");
                ("error", m)
            }
        };
        let _ = platform::complete(id, status, &message);
    });
}

/// `Java_io_twodb_inkeep_RustBridge_emit(event, payloadJson)` — forward a Kotlin-side event to the WebView.
#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_io_twodb_inkeep_RustBridge_emit(mut env: JNIEnv, _class: JObject, event: JString, payload: JString) {
    use tauri::Emitter;
    let Some(app) = APP.get() else {
        eprintln!("[native] emit before APP was set");
        return;
    };
    let event = platform::opt_string(&mut env, &event).unwrap_or_default();
    let payload = platform::opt_string(&mut env, &payload).unwrap_or_default();
    if event == "inkeep://deep-link" {
        record_deep_link(app, payload);
        return;
    }
    let _ = app.emit(&event, payload);
}

/// Last `inkeep://` URL the native side handed over, consumed by the WebView once it is listening.
/// The deep-link plugin cannot be used here: its Kotlin side drops any URL whose scheme is not in
/// `plugins.deep-link.mobile` (which we leave empty on purpose — its build script would otherwise
/// inject intent-filters into every activity), and the WebView may not exist yet when the intent
/// arrives on a cold start.
static PENDING_DEEP_LINK: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// Records a deep link for the WebView: emitted immediately (warm path, a listener is attached) and
/// kept so the next `take_deep_link` call — boot, or the moment sign-in starts listening — gets it.
pub fn record_deep_link(app: &tauri::AppHandle, url: String) {
    use tauri::Emitter;
    match PENDING_DEEP_LINK.lock() {
        Ok(mut slot) => *slot = Some(url.clone()),
        Err(poisoned) => *poisoned.into_inner() = Some(url.clone()),
    }
    let _ = app.emit("inkeep://deep-link", url);
}

/// Returns and clears the pending deep link if it starts with `prefix` (e.g. `inkeep://auth`);
/// anything else is left in place for the consumer that wants it (e.g. the capture flow at boot).
#[tauri::command]
pub fn take_deep_link(prefix: Option<String>) -> Option<String> {
    match PENDING_DEEP_LINK.lock() {
        Ok(mut slot) => match slot.as_deref() {
            Some(url) if prefix.as_deref().is_none_or(|p| url.starts_with(p)) => slot.take(),
            _ => None,
        },
        Err(poisoned) => {
            let mut slot = poisoned.into_inner();
            match slot.as_deref() {
                Some(url) if prefix.as_deref().is_none_or(|p| url.starts_with(p)) => slot.take(),
                _ => None,
            }
        }
    }
}

