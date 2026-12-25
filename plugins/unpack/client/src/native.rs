//! No second bridge implementation: all JNI calls enter `NativeService`.

#![allow(improper_ctypes_definitions)] // jni::Env is the safe lifetime wrapper around JNIEnv* at these exports.

use jni::{
    Env,
    objects::{JClass, JString},
    sys::{JNI_VERSION_1_6, JavaVM as RawJavaVM, jint},
};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use twodb_contract::Error;

use crate::service::NativeService;

static NEXT: AtomicU64 = AtomicU64::new(1);
static SERVICES: OnceLock<Mutex<std::collections::HashMap<u64, Arc<NativeService>>>> = OnceLock::new();

fn services() -> &'static Mutex<std::collections::HashMap<u64, Arc<NativeService>>> {
    SERVICES.get_or_init(|| Mutex::new(std::collections::HashMap::new()))
}
fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

#[unsafe(no_mangle)]
pub extern "system" fn JNI_OnLoad(_vm: *mut RawJavaVM, _reserved: *mut std::ffi::c_void) -> jint {
    JNI_VERSION_1_6
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_io_twodb_unpack_NativeRust_newService<'local>(mut env: Env<'local>, _class: JClass<'local>) -> JString<'local> {
    respond(&mut env, Ok(NativeService::default()))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_io_twodb_unpack_NativeRust_call<'local>(
    mut env: Env<'local>,
    _class: JClass<'local>,
    service: JString<'local>,
    method: JString<'local>,
    args: JString<'local>,
) -> JString<'local> {
    let result = (|| {
        let id = parse_id(&env, &service)?;
        let method = method.try_to_string(&env).map_err(Error::internal)?;
        let args = args.try_to_string(&env).map_err(Error::internal)?;
        let service = lookup_service(id)?;
        Ok(service.handle(&method, &args, None))
    })();
    respond_result(&mut env, result)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_io_twodb_unpack_NativeRust_openAndroid<'local>(
    mut env: Env<'local>,
    _class: JClass<'local>,
    service: JString<'local>,
    args: JString<'local>,
) -> JString<'local> {
    let result = (|| {
        let id = parse_id(&env, &service)?;
        let args = args.try_to_string(&env).map_err(Error::internal)?;
        let vm = env.get_java_vm().map_err(Error::internal)?;
        Ok(lookup_service(id)?.open_android(vm, &args))
    })();
    respond_result(&mut env, result)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_io_twodb_unpack_NativeRust_closeService<'local>(
    mut env: Env<'local>,
    _class: JClass<'local>,
    service: JString<'local>,
) -> JString<'local> {
    let result = (|| {
        let id = parse_id(&env, &service)?;
        if let Some(service) = lock(services()).remove(&id) {
            service.close();
        }
        Ok(crate::Response::empty())
    })();
    respond_result(&mut env, result)
}

fn lookup_service(id: u64) -> Result<Arc<NativeService>, Error> {
    lock(services()).get(&id).cloned().ok_or_else(|| Error::new("bridge.closed", "The native client is closed."))
}

fn parse_id(env: &Env, service: &JString) -> Result<u64, Error> {
    let id = service.try_to_string(env).map_err(Error::internal)?;
    id.parse().map_err(|_| Error::new("bridge.invalid", "Invalid native service id"))
}

fn respond<'local>(env: &mut Env<'local>, service: Result<NativeService, Error>) -> JString<'local> {
    let result = service.map(|service| {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        lock(services()).insert(id, Arc::new(service));
        crate::Response::empty_value(id)
    });
    respond_result(env, result)
}

/// A panic cannot cross JNI and abort the app. It is returned as a typed bridge error instead.
fn respond_result<'local>(env: &mut Env<'local>, result: Result<crate::Response, Error>) -> JString<'local> {
    let result = catch_unwind(AssertUnwindSafe(|| result))
        .unwrap_or_else(|_| Err(Error::new("bridge.panic", "The native client stopped unexpectedly.")));
    let response = match result {
        Ok(response) => response,
        Err(error) => crate::Response::from(Err(error)),
    };
    let text = serde_json::to_string(&response).unwrap_or_else(|_| {
        r#"{"ok":false,"error":{"code":"bridge.invalid","message":"The native reply could not be encoded.","retriable":false,"offline":false}}"#.into()
    });
    env.new_string(text).unwrap_or_default()
}
