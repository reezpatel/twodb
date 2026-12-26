//! Raw pointers at JNI exports; safe jni wrappers are created only inside a call.
use crate::service::NativeService;
use jni::{
    Env, EnvUnowned, Outcome,
    objects::JString,
    sys::{JNI_VERSION_1_6, JavaVM as RawJavaVM, jint, jobject},
};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{
    Arc, Mutex, OnceLock, PoisonError,
    atomic::{AtomicU64, Ordering},
};
use twodb_contract::Error;

static NEXT: AtomicU64 = AtomicU64::new(1);
static PANICS: OnceLock<()> = OnceLock::new();
static SERVICES: OnceLock<Mutex<std::collections::HashMap<u64, Arc<NativeService>>>> = OnceLock::new();
fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}
fn services() -> &'static Mutex<std::collections::HashMap<u64, Arc<NativeService>>> {
    SERVICES.get_or_init(|| Mutex::new(std::collections::HashMap::new()))
}
#[unsafe(no_mangle)]
pub extern "system" fn JNI_OnLoad(_vm: *mut RawJavaVM, _reserved: *mut std::ffi::c_void) -> jint {
    JNI_VERSION_1_6
}

#[cfg(target_os = "android")]
fn log_panic(message: &str) {
    unsafe { android_log_sys::__android_log_write(6, c"KeeperRust".as_ptr(), message.as_ptr().cast()) };
}
#[cfg(not(target_os = "android"))]
fn log_panic(_: &str) {}

fn string(env: &Env, object: jobject) -> Result<String, Error> {
    if object.is_null() {
        return Err(Error::new("bridge.invalid", "A JNI string is null"));
    }
    unsafe { JString::from_raw(env, object) }.try_to_string(env).map_err(Error::internal)
}
fn lookup(id: &str) -> Result<Arc<NativeService>, Error> {
    let id: u64 = id.parse().map_err(|_| Error::new("bridge.invalid", "Invalid native service id"))?;
    lock(services()).get(&id).cloned().ok_or_else(|| Error::new("bridge.closed", "The native client is closed."))
}
fn call(raw: *mut jni::sys::JNIEnv, work: impl FnOnce(&mut Env) -> Result<crate::Response, Error>) -> jobject {
    PANICS.get_or_init(|| {
        std::panic::set_hook(Box::new(|info| {
            // Panic locations and standard messages only: no arguments or secret-bearing responses.
            let message = format!("Keeper native panic: {info}\0");
            log_panic(&message);
        }));
    });
    let result = catch_unwind(AssertUnwindSafe(|| {
        let mut unowned = unsafe { EnvUnowned::from_raw(raw) };
        let outcome = unowned
            .with_env_no_catch(|env| {
                Ok::<_, jni::errors::Error>({
                    let result = work(env);
                    respond_result(env, result).into_raw()
                } as jobject)
            })
            .into_outcome();
        match outcome {
            Outcome::Ok(v) if !v.is_null() => v,
            Outcome::Err(e) => fallback(raw, &format!("JNI call failed: {e}")),
            _ => fallback(raw, "The native call did not return a response"),
        }
    }));
    match result {
        Ok(v) if !v.is_null() => v,
        Ok(_) => fallback(raw, "The native call did not return a response"),
        Err(_) => fallback(raw, "The native call panicked"),
    }
}

fn fallback(raw: *mut jni::sys::JNIEnv, _message: &str) -> jobject {
    const TEXT: &str = r#"{"ok":false,"error":{"code":"bridge.native","message":"The native bridge failed safely. Check the Android log for the cause.","retriable":true,"offline":false}}"#;
    let mut unowned = unsafe { EnvUnowned::from_raw(raw) };
    match unowned
        .with_env_no_catch(|env| {
            if env.exception_check() {
                env.exception_describe();
                env.exception_clear();
            }
            Ok::<_, jni::errors::Error>(env.new_string(TEXT)?.into_raw())
        })
        .into_outcome()
    {
        Outcome::Ok(v) => v,
        _ => std::ptr::null_mut(),
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_io_twodb_keeper_NativeRust_newService<'local>(raw: *mut jni::sys::JNIEnv, _class: jobject) -> jobject {
    call(raw, |env| {
        let _ = env;
        let service = NativeService::default();
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        lock(services()).insert(id, Arc::new(service));
        Ok(crate::Response::empty_value(id))
    })
}
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_io_twodb_keeper_NativeRust_call<'local>(
    raw: *mut jni::sys::JNIEnv,
    _class: jobject,
    service: jobject,
    method: jobject,
    args: jobject,
) -> jobject {
    call(raw, |env| {
        let id = string(env, service)?;
        let method = string(env, method)?;
        let args = string(env, args)?;
        Ok(lookup(&id)?.handle(&method, &args, None))
    })
}
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_io_twodb_keeper_NativeRust_openAndroid<'local>(
    raw: *mut jni::sys::JNIEnv,
    _class: jobject,
    service: jobject,
    args: jobject,
) -> jobject {
    call(raw, |env| {
        let id = string(env, service)?;
        let args = string(env, args)?;
        let vm = env.get_java_vm().map_err(Error::internal)?;
        let class = env.find_class(jni::jni_str!("io/twodb/keeper/NativeSecrets")).map_err(Error::internal)?;
        let class = env.new_global_ref(class).map_err(Error::internal)?;
        Ok(lookup(&id)?.open_android(vm, class, &args))
    })
}
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_io_twodb_keeper_NativeRust_closeService<'local>(
    raw: *mut jni::sys::JNIEnv,
    _class: jobject,
    service: jobject,
) -> jobject {
    call(raw, |env| {
        let id = string(env, service)?;
        if let Some(service) = lock(services()).remove(&id.parse().unwrap_or(0)) {
            service.close();
        }
        Ok(crate::Response::empty())
    })
}
fn service_open(service: &str, args: &str) -> crate::Response {
    match lookup(service) {
        Ok(service) => service.handle("open", args, None),
        Err(error) => crate::Response::from(Err(error)),
    }
}
fn take_text(value: *const std::ffi::c_char) -> Result<String, Error> {
    if value.is_null() {
        return Err(Error::new("bridge.invalid", "A native string is null"));
    }
    let text = unsafe { std::ffi::CStr::from_ptr(value) }.to_str().map_err(Error::internal)?;
    Ok(text.to_owned())
}
fn into_text(response: crate::Response) -> *mut std::ffi::c_char {
    let text = serde_json::to_string(&response).unwrap_or_else(|_| r#"{"ok":false,"error":{"code":"bridge.invalid","message":"The native reply could not be encoded.","retriable":false,"offline":false}}"#.into());
    std::ffi::CString::new(text).unwrap_or_default().into_raw()
}

/// macOS C ABI. Callers own returned strings and release them with keeper_free_string.
#[unsafe(no_mangle)]
pub extern "C" fn keeper_new_service() -> *mut std::ffi::c_char {
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    lock(services()).insert(id, std::sync::Arc::new(NativeService::default()));
    into_text(crate::Response::empty_value(id))
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn keeper_call(
    service: *const std::ffi::c_char,
    method: *const std::ffi::c_char,
    args: *const std::ffi::c_char,
) -> *mut std::ffi::c_char {
    let response = (|| {
        let (id, method, args) = (take_text(service)?, take_text(method)?, take_text(args)?);
        Ok::<_, Error>(lookup(&id)?.handle(&method, &args, None))
    })();
    into_text(match response {
        Ok(value) => value,
        Err(error) => crate::Response::from(Err(error)),
    })
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn keeper_open_macos(service: *const std::ffi::c_char, args: *const std::ffi::c_char) -> *mut std::ffi::c_char {
    let response = (|| Ok::<_, Error>(service_open(&take_text(service)?, &take_text(args)?)))();
    into_text(match response {
        Ok(value) => value,
        Err(error) => crate::Response::from(Err(error)),
    })
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn keeper_close_service(service: *const std::ffi::c_char) -> *mut std::ffi::c_char {
    let response = (|| {
        let id = take_text(service)?.parse::<u64>().map_err(Error::internal)?;
        if let Some(service) = lock(services()).remove(&id) {
            service.close();
        }
        Ok::<_, Error>(crate::Response::empty())
    })();
    into_text(match response {
        Ok(value) => value,
        Err(error) => crate::Response::from(Err(error)),
    })
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn keeper_free_string(pointer: *mut std::ffi::c_char) {
    if !pointer.is_null() {
        drop(unsafe { std::ffi::CString::from_raw(pointer) });
    }
}

fn respond_result<'a>(env: &mut Env<'a>, result: Result<crate::Response, Error>) -> JString<'a> {
    let response = match result {
        Ok(response) => response,
        Err(error) => crate::Response::from(Err(error)),
    };
    let text = serde_json::to_string(&response).unwrap_or_else(|_| r#"{"ok":false,"error":{"code":"bridge.invalid","message":"The native reply could not be encoded.","retriable":false,"offline":false}}"#.into());
    env.new_string(text).unwrap_or_default()
}
