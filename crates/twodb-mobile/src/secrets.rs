use std::sync::Arc;
use twodb_client::Secrets;
use twodb_contract::Error;

#[derive(Debug, Clone, thiserror::Error, uniffi::Error)]
pub enum SecretError {
    /// Not now, e.g. because the phone is locked. Nothing is deleted because of it.
    #[error("{why}")]
    NotNow { why: String },
}
/// An exception that Kotlin did not declare.
impl From<uniffi::UnexpectedUniFFICallbackError> for SecretError {
    fn from(e: uniffi::UnexpectedUniFFICallbackError) -> Self {
        SecretError::NotNow { why: e.reason }
    }
}

/// The safe place of the system for keys. Kotlin brings it, with the Keystore of Android.
#[uniffi::export(callback_interface)]
pub trait SecretStore: Send + Sync {
    /// None means that there is no such value. Everything else, such as a locked phone, must be an error: without its key, a
    /// database is downloaded again.
    fn get(&self, name: String) -> Result<Option<String>, SecretError>;
    fn set(&self, name: String, value: String) -> Result<(), SecretError>;
    /// No error if there is none.
    fn delete(&self, name: String) -> Result<(), SecretError>;
}

/// The [`SecretStore`] of an app, for the function that opens it. An object, as UniFFI writes no code for an interface that another
/// crate takes.
#[derive(uniffi::Object)]
pub struct PhoneKeys(pub(crate) Arc<dyn SecretStore>);
#[uniffi::export]
impl PhoneKeys {
    #[uniffi::constructor]
    pub fn new(store: Box<dyn SecretStore>) -> Arc<PhoneKeys> {
        Arc::new(PhoneKeys(store.into()))
    }
}
impl PhoneKeys {
    /// Each is called once on a thread of Java, see `look_up_classes`. What it says does not matter: later calls will say it too.
    pub(crate) fn look_up(&self) {
        const NAME: &str = "twodb.look-up";
        let _ = self.0.set(NAME.into(), String::new());
        let _ = self.0.get(NAME.into());
        let _ = self.0.delete(NAME.into());
    }
}

pub(crate) struct FromPhone(pub Arc<dyn SecretStore>);
fn not_now(e: SecretError) -> Error {
    let SecretError::NotNow { why } = e;
    Error { detail: Some(why), ..Error::new("secrets.locked", "The keys of this device cannot be read now.") }
}
impl Secrets for FromPhone {
    fn get(&self, name: &str) -> twodb_contract::Result<Option<String>> {
        self.0.get(name.into()).map_err(not_now)
    }
    fn set(&self, name: &str, value: &str) -> twodb_contract::Result<()> {
        self.0.set(name.into(), value.into()).map_err(not_now)
    }
    fn delete(&self, name: &str) -> twodb_contract::Result<()> {
        self.0.delete(name.into()).map_err(not_now)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Reading fails, but writing would work: the worst case, as a new key would then take the place of the old one.
    struct CannotRead;
    impl SecretStore for CannotRead {
        fn get(&self, _: String) -> Result<Option<String>, SecretError> { Err(SecretError::NotNow { why: "locked".into() }) }
        fn set(&self, _: String, _: String) -> Result<(), SecretError> { Ok(()) }
        fn delete(&self, _: String) -> Result<(), SecretError> { Ok(()) }
    }
    #[test]
    fn what_cannot_be_read_now_is_not_missing() {
        let e = FromPhone(Arc::new(CannotRead)).get("key").unwrap_err();
        assert_eq!((&*e.code, e.detail.as_deref()), ("secrets.locked", Some("locked")));
    }
}
