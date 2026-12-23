//! Running Kotlin from Rust on Android.
//!
//! Two Android-specific facts shape this module:
//! 1. `JNIEnv::find_class` resolves through the *current thread's* class loader. On threads created
//!    by the Rust runtime that loader only sees `directory "."` — no APK dex — so
//!    `FindClass("io/twodb/membrain/RustBridge")` fails, and the Java `Thread` object of such a thread
//!    has no context class loader either (`getContextClassLoader()` is null — observed on ColorOS 17
//!    with Tauri 2.13). The reliable path is wry's own: `wry::prelude::dispatch` runs a closure on
//!    tao's Android event loop (the UI thread) with a `JNIEnv` and the live `Activity`, where
//!    `wry::prelude::find_class(env, activity, name)` resolves app classes via
//!    `activity.getAppClass` (`Class.forName` with the app's loader).
//! 2. The UI thread is also where Tauri's WebView IPC and synchronous commands run, and where
//!    wry's pipe is drained. Blocking on a dispatch *from* that thread would deadlock, so
//!    [`call_main_thread`] runs inline there instead (the UI thread's loader is the app's
//!    `PathClassLoader`, so plain `FindClass` works).
//!
//! Closures handed to wry must be `Send + 'static`; results travel back over a channel.

/// True when the calling thread is Android's main (UI) thread.
#[cfg(target_os = "android")]
pub fn is_main_thread() -> bool {
    thread_local! {
        static ON_MAIN_PIPE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    }
    if ON_MAIN_PIPE.with(|c| c.get()) {
        return true;
    }
    let Some(vm) = java_vm() else { return false };
    let Ok(mut env) = vm.attach_current_thread() else { return false };
    let env = &mut *env;
    (|| -> jni::errors::Result<bool> {
        let looper = env.find_class("android/os/Looper")?;
        let mine = env.call_static_method(&looper, "myLooper", "()Landroid/os/Looper;", &[])?.l()?;
        if mine.is_null() {
            return Ok(false); // no looper on this thread → not the UI thread
        }
        let main = env.call_static_method(&looper, "getMainLooper", "()Landroid/os/Looper;", &[])?.l()?;
        Ok(env.is_same_object(&mine, &main)?)
    })()
    .unwrap_or(false)
}

/// Runs `f` with a `JNIEnv` and the current `Activity` on Android's UI thread — the only place
/// where app (`io.twodb.membrain.*`) classes resolve reliably from Rust. `activity` is a null object
/// if no activity exists right now (headless moments during relaunch). Fire-and-forget.
#[cfg(target_os = "android")]
pub fn on_main_thread(f: impl FnOnce(&mut jni::JNIEnv, &jni::objects::JObject) + Send + 'static) {
    wry::prelude::dispatch(move |env, activity, _webview| f(env, activity));
}

/// Blocking variant of [`on_main_thread`]: runs `f` on the UI thread and waits for its result.
/// If the caller already is the UI thread, `f` runs inline (with a null `activity`, see
/// [`load_class`]) — wry's pipe cannot be drained while we would be waiting on it.
#[cfg(target_os = "android")]
pub fn call_main_thread<T: Send + 'static, E: Send + 'static + From<String>>(f: impl FnOnce(&mut jni::JNIEnv, &jni::objects::JObject) -> Result<T, E> + Send + 'static) -> Result<T, E> {
    if is_main_thread() {
        let vm = java_vm().ok_or_else(|| E::from("JavaVM unavailable".to_string()))?;
        let mut env = vm.attach_current_thread().map_err(|e| E::from(e.to_string()))?;
        return f(&mut env, &jni::objects::JObject::null());
    }
    let (tx, rx) = std::sync::mpsc::channel();
    on_main_thread(move |env, activity| {
        ON_MAIN_PIPE_MARKER.with(|c| c.set(true));
        let _ = tx.send(f(env, activity));
    });
    rx.recv().unwrap_or_else(|_| Err(E::from("Android main thread dropped the JNI call".to_string())))
}

#[cfg(target_os = "android")]
thread_local! {
    static ON_MAIN_PIPE_MARKER: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Blocking helper with `jni::errors::Error` flattened to `String` — what callers use.
#[cfg(target_os = "android")]
pub fn with_env<T: Send + 'static>(f: impl FnOnce(&mut jni::JNIEnv, &jni::objects::JObject) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    call_main_thread(f)
}

/// Loads an app class (`"io/twodb/membrain/RustBridge"`) with the app's class loader. With a live
/// `activity` (wry dispatch path) it goes through `activity.getAppClass`; with a null one (inline
/// UI-thread path) plain `FindClass` is correct because the UI thread's loader is the app's.
/// Must be called from inside [`on_main_thread`]/[`call_main_thread`].
#[cfg(target_os = "android")]
pub fn load_class<'a>(env: &mut jni::JNIEnv<'a>, activity: &jni::objects::JObject, jni_name: &str) -> Result<jni::objects::JClass<'a>, jni::errors::Error> {
    if activity.is_null() {
        return env.find_class(jni_name);
    }
    wry::prelude::find_class(env, activity, jni_name.replace('/', "."))
}

#[cfg(target_os = "android")]
pub fn jni_err(e: jni::errors::Error) -> String {
    e.to_string()
}

/// The process `JavaVM` from `ndk-context`. `JavaVM` is not `Clone` and a raw pointer is not
/// `Send`/`Sync`, so the pointer is wrapped and a fresh `JavaVM` is built per call.
#[cfg(target_os = "android")]
pub fn java_vm() -> Option<jni::JavaVM> {
    struct VmPtr(*mut jni::sys::JavaVM);
    unsafe impl Send for VmPtr {}
    unsafe impl Sync for VmPtr {}
    static PTR: std::sync::OnceLock<VmPtr> = std::sync::OnceLock::new();
    let ptr = PTR.get_or_init(|| VmPtr(ndk_context::android_context().vm().cast::<jni::sys::JavaVM>())).0;
    if ptr.is_null() {
        return None;
    }
    // SAFETY: the pointer comes from the running JVM via ndk-context and stays valid for the
    // process lifetime; `from_raw` only wraps it.
    unsafe { jni::JavaVM::from_raw(ptr).ok() }
}

