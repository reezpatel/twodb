//! Shared JNI attachment + class loading.
//!
//! Two Android-specific facts make this module necessary:
//! 1. `JavaVM` is not `Clone` and a raw pointer is not `Send`/`Sync`, so the process-lifetime VM
//!    pointer (published by `ndk-context`) is wrapped and a fresh `JavaVM` is built per call.
//! 2. `JNIEnv::find_class` resolves through the *current thread's* class loader. On threads created
//!    by the Rust runtime that loader only sees `directory "."` — no APK dex — so
//!    `FindClass("io/twodb/inkeep/RustBridge")` throws `ClassNotFoundException`. We therefore cache
//!    the app's `ClassLoader` (from `Thread.currentThread().contextClassLoader` on the main thread
//!    during `setup`) and load every Kotlin class with `ClassLoader.loadClass`, which works from any
//!    thread. Until the loader is cached, we fall back to `find_class`, which is correct on the
//!    thread Tauri's setup runs on.

#[cfg(target_os = "android")]
struct VmPtr(*mut jni::sys::JavaVM);
#[cfg(target_os = "android")]
unsafe impl Send for VmPtr {}
#[cfg(target_os = "android")]
unsafe impl Sync for VmPtr {}

#[cfg(target_os = "android")]
static CLASS_LOADER: std::sync::OnceLock<jni::objects::GlobalRef> = std::sync::OnceLock::new();

/// Returns a `JavaVM` handle for the running process.
#[cfg(target_os = "android")]
pub fn java_vm() -> Option<jni::JavaVM> {
    use std::sync::OnceLock;
    static PTR: OnceLock<VmPtr> = OnceLock::new();
    let ptr = PTR.get_or_init(|| VmPtr(ndk_context::android_context().vm().cast::<jni::sys::JavaVM>())).0;
    if ptr.is_null() {
        return None;
    }
    // SAFETY: the pointer comes from the running JVM via ndk-context and stays valid for the
    // process lifetime; `from_raw` only wraps it.
    unsafe { jni::JavaVM::from_raw(ptr).ok() }
}

/// Attaches the current thread for the duration of `f`. Errors are flattened to `String` because
/// every caller only logs/forwards them.
#[cfg(target_os = "android")]
pub fn with_env<T>(f: impl for<'local> FnOnce(&mut jni::JNIEnv<'local>) -> Result<T, String>) -> Result<T, String> {
    let vm = java_vm().ok_or("JavaVM unavailable")?;
    let mut guard = vm.attach_current_thread().map_err(|e| e.to_string())?;
    f(&mut *guard)
}

/// Caches the application `ClassLoader` so Kotlin classes can be loaded from any thread. Call once
/// from the main thread during Tauri `setup` (before any worker thread needs a Kotlin class).
#[cfg(target_os = "android")]
pub fn cache_class_loader(env: &mut jni::JNIEnv) -> Result<(), String> {
    if CLASS_LOADER.get().is_some() {
        return Ok(());
    }
    let mut run = || -> Result<(), jni::errors::Error> {
        let thread_class = env.find_class("java/lang/Thread")?;
        let current = env.call_static_method(&thread_class, "currentThread", "()Ljava/lang/Thread;", &[])?.l()?;
        let loader = env.call_method(&current, "getContextClassLoader", "()Ljava/lang/ClassLoader;", &[])?.l()?;
        let global = env.new_global_ref(&loader)?;
        let _ = CLASS_LOADER.set(global);
        Ok(())
    };
    run().map_err(|e| e.to_string())
}

/// Loads a class by JNI name (`"io/twodb/inkeep/RustBridge"`) through the cached app `ClassLoader`
/// when available, else via `find_class` (correct on the main thread). The returned `JClass` is a
/// local reference for the current frame.
#[cfg(target_os = "android")]
pub fn load_class<'local>(env: &mut jni::JNIEnv<'local>, jni_name: &str) -> Result<jni::objects::JClass<'local>, jni::errors::Error> {
    use jni::objects::JObject;
    let Some(loader) = CLASS_LOADER.get() else {
        return env.find_class(jni_name);
    };
    let loader: JObject = env.new_local_ref(loader.as_obj())?;
    let dotted = jni_name.replace('/', ".");
    let name = env.new_string(dotted)?;
    let class = env.call_method(&loader, "loadClass", "(Ljava/lang/String;)Ljava/lang/Class;", &[jni::objects::JValue::Object(&name)])?.l()?;
    Ok(jni::objects::JClass::from(class))
}

