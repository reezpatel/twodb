//! Android Keystore-backed secret storage.
//!
//! The session (which contains the workspace API key) is encrypted with an AES/GCM key that lives in
//! the platform Keystore (`AndroidKeyStore`, hardware-backed where available). The key never leaves
//! the Keystore: Rust only ever sees ciphertext. Ciphertext is persisted through `tauri-plugin-store`
//! (a plain JSON file), which is fine because it is useless without the Keystore key.
//!
//! The Keystore calls themselves live in Kotlin (`io.twodb.inkeep.SessionVault`, generated Android
//! project) so the proper `KeyGenParameterSpec`/`Cipher` API is used idiomatically; Rust goes through
//! a single static JNI entry point:
//!   `SessionVault.transform(context, mode: Int, alias: String, input: ByteArray): ByteArray`
//!   mode 1 = encrypt (returns IV(12) || ciphertext), mode 2 = decrypt.
//!
//! Non-Android targets fall back to plaintext so `cargo check` and desktop dev still work.

use base64::Engine;
use serde::{Deserialize, Serialize};

#[derive(Debug, thiserror::Error)]
pub enum KeystoreError {
    #[error("keystore is unavailable on this platform")]
    Unavailable,
    #[error("keystore: {0}")]
    Jni(String),
    #[error("base64: {0}")]
    Base64(#[from] base64::DecodeError),
}

/// Wire shape persisted in the plugin-store: base64(IV || ciphertext) plus a format tag so a future
/// change can migrate instead of failing.
#[derive(Debug, Serialize, Deserialize)]
pub struct Sealed {
    pub v: u8,
    pub data: String,
}

#[cfg(target_os = "android")]
mod platform {
    use super::KeystoreError;
    use jni::objects::{JObject, JString, JValue};
    use jni::{attach_current_thread, JNIEnv};

    const CLASS: &str = "io/twodb/inkeep/SessionVault";
    const MODE_ENCRYPT: i32 = 1;
    const MODE_DECRYPT: i32 = 2;

    fn transform(mode: i32, alias: &str, input: &[u8]) -> Result<Vec<u8>, KeystoreError> {
        let jni_err = |e: jni::errors::Error| KeystoreError::Jni(e.to_string());
        let mut env: JNIEnv = attach_current_thread().map_err(jni_err)?;
        let class = env.find_class(CLASS).map_err(jni_err)?;
        let ctx = context(&mut env)?;
        let alias = env.new_string(alias).map_err(jni_err)?;
        let array = env.byte_array_from_slice(input).map_err(jni_err)?;
        let out = env
            .call_static_method(&class, "transform", "(Landroid/content/Context;ILjava/lang/String;[B)[B", &[JObject::from(ctx).into(), JValue::Int(mode), JObject::from(alias).into(), JObject::from(array).into()])
            .map_err(jni_err)?
            .l()
            .map_err(jni_err)?;
        let len = env.get_array_length(&out).map_err(jni_err)? as usize;
        let mut buf = vec![0i8; len];
        env.get_byte_array_region(JObject::from(out), 0, &mut buf).map_err(jni_err)?;
        Ok(buf.into_iter().map(|b| b as u8).collect())
    }

    /// `SessionVault.context()` caches the Application context the Kotlin side registered at startup.
    fn context(env: &mut JNIEnv) -> Result<JObject<'_>, KeystoreError> {
        let jni_err = |e: jni::errors::Error| KeystoreError::Jni(e.to_string());
        let class = env.find_class(CLASS).map_err(jni_err)?;
        env.call_static_method(&class, "context", "()Landroid/content/Context;", &[]).map_err(jni_err)?.l().map_err(jni_err)
    }

    pub fn encrypt(alias: &str, plaintext: &[u8]) -> Result<Vec<u8>, KeystoreError> {
        transform(MODE_ENCRYPT, alias, plaintext)
    }
    pub fn decrypt(alias: &str, ciphertext: &[u8]) -> Result<Vec<u8>, KeystoreError> {
        transform(MODE_DECRYPT, alias, ciphertext)
    }
}

#[cfg(target_os = "android")]
pub use platform::{decrypt, encrypt};

#[cfg(not(target_os = "android"))]
pub fn encrypt(_alias: &str, plaintext: &[u8]) -> Result<Vec<u8>, KeystoreError> {
    Ok(plaintext.to_vec())
}
#[cfg(not(target_os = "android"))]
pub fn decrypt(_alias: &str, ciphertext: &[u8]) -> Result<Vec<u8>, KeystoreError> {
    Ok(ciphertext.to_vec())
}

pub const SESSION_ALIAS: &str = "io.twodb.inkeep.session";

pub fn seal(plaintext: &[u8]) -> Result<Sealed, KeystoreError> {
    let packed = encrypt(SESSION_ALIAS, plaintext)?;
    Ok(Sealed { v: 1, data: base64::engine::general_purpose::STANDARD.encode(packed) })
}

pub fn open(sealed: &Sealed) -> Result<Vec<u8>, KeystoreError> {
    if sealed.v != 1 {
        return Err(KeystoreError::Jni(format!("unknown sealed format {}", sealed.v)));
    }
    let packed = base64::engine::general_purpose::STANDARD.decode(&sealed.data)?;
    decrypt(SESSION_ALIAS, &packed)
}

