//! Native Android bridges that the WebView needs but Tauri plugins don't provide: whether our
//! accessibility service is enabled, opening the system accessibility settings, and starting the
//! capture flow (the same code path the Snap Key shortcut uses). All go through the Kotlin
//! `io.twodb.inkeep.NativeBridge` object, registered at app start.

use serde::Serialize;

#[cfg(target_os = "android")]
mod platform {
    use jni::objects::{JObject, JValue};
    use jni::{attach_current_thread, JNIEnv};

    const CLASS: &str = "io/twodb/inkeep/NativeBridge";

    fn env() -> Result<JNIEnv<'static>, String> {
        attach_current_thread().map_err(|e| e.to_string())
    }

    fn call_static(env: &mut JNIEnv, name: &str, sig: &str, args: &[JValue]) -> Result<JObject<'_>, String> {
        let class = env.find_class(CLASS).map_err(|e| e.to_string())?;
        env.call_static_method(&class, name, sig, args).map_err(|e| e.to_string())?.l().map_err(|e| e.to_string())
    }

    fn ctx(env: &mut JNIEnv) -> Result<JObject<'_>, String> {
        call_static(env, "context", "()Landroid/content/Context;", &[])
    }

    pub fn accessibility_enabled() -> Result<bool, String> {
        let mut env = env()?;
        let class = env.find_class(CLASS).map_err(|e| e.to_string())?;
        Ok(env.call_static_method(&class, "accessibilityEnabled", "()Z", &[]).map_err(|e| e.to_string())?.z().map_err(|e| e.to_string())?)
    }

    pub fn open_accessibility_settings() -> Result<(), String> {
        let mut env = env()?;
        let ctx = ctx(&mut env)?;
        call_static(&mut env, "openAccessibilitySettings", "(Landroid/content/Context;)V", &[JObject::from(ctx).into()]).map(|_| ())
    }

    pub fn start_capture() -> Result<(), String> {
        let mut env = env()?;
        let ctx = ctx(&mut env)?;
        call_static(&mut env, "startCapture", "(Landroid/content/Context;)V", &[JObject::from(ctx).into()]).map(|_| ())
    }

    pub fn finish_activity() -> Result<(), String> {
        let mut env = env()?;
        call_static(&mut env, "finishActivity", "()V", &[]).map(|_| ())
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
#[cfg(not(target_os = "android"))]
pub fn finish_activity() -> Result<(), String> {
    Ok(())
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

