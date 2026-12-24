use crate::lock;
use std::{collections::HashMap, sync::Mutex};
use twodb_contract::Result;

/// The keychain of the system. The app brings it: Keychain on the Mac, Keystore on Android.
///
/// Values are short texts. An error means "not now", e.g. because the keychain is locked; then nothing is
/// deleted. `Ok(None)` means that there is no such value: without its key, a database is started again.
pub trait Secrets: Send + Sync + 'static {
    fn get(&self, name: &str) -> Result<Option<String>>;
    fn set(&self, name: &str, value: &str) -> Result<()>;
    /// No error if there is none.
    fn delete(&self, name: &str) -> Result<()>;
}

/// For tests. Everything is gone when the program ends.
#[derive(Default)]
pub struct MemorySecrets(Mutex<HashMap<String, String>>);

impl MemorySecrets {
    pub fn names(&self) -> Vec<String> {
        lock(&self.0).keys().cloned().collect()
    }
}
impl Secrets for MemorySecrets {
    fn get(&self, name: &str) -> Result<Option<String>> {
        Ok(lock(&self.0).get(name).cloned())
    }
    fn set(&self, name: &str, value: &str) -> Result<()> {
        lock(&self.0).insert(name.into(), value.into());
        Ok(())
    }
    fn delete(&self, name: &str) -> Result<()> {
        lock(&self.0).remove(name);
        Ok(())
    }
}
