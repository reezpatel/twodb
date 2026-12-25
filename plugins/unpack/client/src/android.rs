//! `Secrets` backed by Android Keystore through the Kotlin host.
//!
//! Rust never receives the database or device keys: `twodb-client` keeps them in this trait.

use jni::{
    Env, JavaVM, jni_sig, jni_str,
    objects::{JObject, JString, JValue},
};
use std::sync::{Mutex, PoisonError};
use twodb_client::Secrets;
use twodb_contract::{Error, Result};

pub(crate) struct AndroidSecrets {
    vm: JavaVM,
    // Also protects against accidentally clearing a pending Java exception between calls.
    lock: Mutex<()>,
}

impl AndroidSecrets {
    pub(crate) fn new(vm: JavaVM) -> Self {
        Self { vm, lock: Mutex::new(()) }
    }

    fn run<T>(&self, call: impl FnOnce(&mut Env) -> Result<T>) -> Result<T> {
        let _held = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        self.vm.attach_current_thread(|env| Ok::<_, jni::errors::Error>(call(env))).map_err(Self::failure)?
    }

    fn failure(why: impl std::fmt::Display) -> Error {
        Error { detail: Some(why.to_string()), ..Error::new("secrets.unavailable", "Android Keystore is not available right now.") }
    }
}

impl Secrets for AndroidSecrets {
    fn get(&self, name: &str) -> Result<Option<String>> {
        self.run(|env| {
            let name = env.new_string(name).map_err(Self::failure)?;
            let result = env
                .call_static_method(
                    jni_str!("io/twodb/unpack/NativeSecrets"),
                    jni_str!("get"),
                    jni_sig!("(Ljava/lang/String;)Ljava/lang/String;"),
                    &[JValue::Object(name.as_ref())],
                )
                .map_err(Self::failure)?;
            let object = result.l().map_err(Self::failure)?;
            if object.is_null() {
                return Ok(None);
            }
            let text = JString::cast_local(env, object).map_err(Self::failure)?;
            let value = text.try_to_string(env).map_err(Self::failure)?;
            // Do not include secret values in errors or logs.
            Ok(Some(value))
        })
    }

    fn set(&self, name: &str, value: &str) -> Result<()> {
        self.run(|env| {
            let name = env.new_string(name).map_err(Self::failure)?;
            let value = env.new_string(value).map_err(Self::failure)?;
            env.call_static_method(
                jni_str!("io/twodb/unpack/NativeSecrets"),
                jni_str!("set"),
                jni_sig!("(Ljava/lang/String;Ljava/lang/String;)V"),
                &[JValue::Object(name.as_ref()), JValue::Object(value.as_ref())],
            )
            .map_err(Self::failure)?;
            Ok(())
        })
    }

    fn delete(&self, name: &str) -> Result<()> {
        self.run(|env| {
            let name = env.new_string(name).map_err(Self::failure)?;
            env.call_static_method(
                jni_str!("io/twodb/unpack/NativeSecrets"),
                jni_str!("delete"),
                jni_sig!("(Ljava/lang/String;)V"),
                &[JValue::Object(name.as_ref())],
            )
            .map_err(Self::failure)?;
            Ok(())
        })
    }
}

// JObject can be used as a JString argument without a separate local frame.
#[allow(dead_code)]
fn _object(_: &JObject) {}
