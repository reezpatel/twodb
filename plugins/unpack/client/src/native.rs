//! Raw pointers at JNI exports; safe jni wrappers are created only inside a call.
use jni::{Env, EnvUnowned, Outcome, objects::JString, sys::{JNI_VERSION_1_6, JavaVM as RawJavaVM, jint, jobject}};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Arc, Mutex, OnceLock, PoisonError, atomic::{AtomicU64, Ordering}};
use twodb_contract::Error;
use crate::service::NativeService;

static NEXT: AtomicU64 = AtomicU64::new(1);
static SERVICES: OnceLock<Mutex<std::collections::HashMap<u64, Arc<NativeService>>>> = OnceLock::new();
fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> { m.lock().unwrap_or_else(PoisonError::into_inner) }
fn services() -> &'static Mutex<std::collections::HashMap<u64, Arc<NativeService>>> { SERVICES.get_or_init(|| Mutex::new(std::collections::HashMap::new())) }
#[unsafe(no_mangle)] pub extern "system" fn JNI_OnLoad(_vm: *mut RawJavaVM, _reserved: *mut std::ffi::c_void) -> jint { JNI_VERSION_1_6 }

fn string(env: &Env, object: jobject) -> Result<String, Error> {
    if object.is_null() { return Err(Error::new("bridge.invalid", "A JNI string is null")); }
    unsafe { JString::from_raw(env, object) }.try_to_string(env).map_err(Error::internal)
}
fn lookup(id: &str) -> Result<Arc<NativeService>, Error> {
    let id: u64 = id.parse().map_err(|_| Error::new("bridge.invalid", "Invalid native service id"))?;
    lock(services()).get(&id).cloned().ok_or_else(|| Error::new("bridge.closed", "The native client is closed."))
}
fn call(raw: *mut jni::sys::JNIEnv, work: impl FnOnce(&mut Env) -> Result<crate::Response, Error>) -> jobject {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let mut unowned = unsafe { EnvUnowned::from_raw(raw) };
        let outcome = unowned.with_env_no_catch(|env| Ok::<_, jni::errors::Error>({ let result = work(env); respond_result(env, result).into_raw() } as jobject)).into_outcome();
        match outcome { Outcome::Ok(v) => v, _ => std::ptr::null_mut() }
    }));
    result.unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_io_twodb_unpack_NativeRust_newService<'local>(raw: *mut jni::sys::JNIEnv, _class: jobject) -> jobject {
    call(raw, |env| { let _ = env; let service = NativeService::default(); let id = NEXT.fetch_add(1, Ordering::Relaxed); lock(services()).insert(id, Arc::new(service)); Ok(crate::Response::empty_value(id)) })
}
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_io_twodb_unpack_NativeRust_call<'local>(raw: *mut jni::sys::JNIEnv, _class: jobject, service: jobject, method: jobject, args: jobject) -> jobject {
    call(raw, |env| { let id = string(env, service)?; let method = string(env, method)?; let args = string(env, args)?; Ok(lookup(&id)?.handle(&method, &args, None)) })
}
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_io_twodb_unpack_NativeRust_openAndroid<'local>(raw: *mut jni::sys::JNIEnv, _class: jobject, service: jobject, args: jobject) -> jobject {
    call(raw, |env| { let id = string(env, service)?; let args = string(env, args)?; let vm = env.get_java_vm().map_err(Error::internal)?; Ok(lookup(&id)?.open_android(vm, &args)) })
}
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_io_twodb_unpack_NativeRust_closeService<'local>(raw: *mut jni::sys::JNIEnv, _class: jobject, service: jobject) -> jobject {
    call(raw, |env| { let id = string(env, service)?; if let Some(service) = lock(services()).remove(&id.parse().unwrap_or(0)) { service.close(); } Ok(crate::Response::empty()) })
}
fn respond_result<'a>(env: &mut Env<'a>, result: Result<crate::Response, Error>) -> JString<'a> {
    let response = match result { Ok(response) => response, Err(error) => crate::Response::from(Err(error)) };
    let text = serde_json::to_string(&response).unwrap_or_else(|_| r#"{"ok":false,"error":{"code":"bridge.invalid","message":"The native reply could not be encoded.","retriable":false,"offline":false}}"#.into());
    env.new_string(text).unwrap_or_default()
}
