//! Engage behind the bridge of `twodb-mobile`.
// The written code names this library as others would.
extern crate self as twodb_engage;

use async_trait::async_trait;
use engage_client::{Engage, FileToSend};
use serde_json::Value as Json;
use std::{sync::Arc, time::Duration};
use twodb_client::{Settings, Workspace};
use twodb_contract::{Error, Result};
use twodb_mobile::{AppParts, Asked, OpenedApp, Phone, PhoneError, PhoneKeys, PhoneSettings};

struct Parts;
impl AppParts for Parts {
    fn settings(&self, s: Settings) -> Settings {
        engage_client::settings(s)
    }
    fn open(&self, w: Workspace) -> Box<dyn OpenedApp> {
        Box::new(Opened(Engage::new(w)))
    }
}
struct Opened(Engage);
#[async_trait]
impl OpenedApp for Opened {
    async fn call(&self, a: Asked) -> Result<Json> {
        if a.files.is_empty() {
            return self.0.call_json_in(&a.method, a.params, &a.spaces).await;
        }
        let files = a.files.into_iter().map(|(of, path)| FileToSend { of, path }).collect();
        self.0.call_json_with_files(&a.method, a.params, files).await
    }
    fn refused(&self) -> Result<Json> {
        serde_json::to_value(self.0.refused()?).map_err(Error::internal)
    }
    fn dismiss_refused(&self, id: i64) -> Result<()> {
        self.0.dismiss_refused(id)
    }
    async fn sync_for(&self, limit: Duration) -> Result<bool> {
        self.0.sync_for(limit).await
    }
}

/// Opens Engage on this phone. Only once for the process.
#[uniffi::export]
pub async fn open_engage(settings: PhoneSettings, keys: Arc<PhoneKeys>) -> Result<Arc<Phone>, PhoneError> {
    Phone::start(Parts, settings, keys).await
}

/// Written by UniFFI for an older edition of Rust.
#[allow(unsafe_op_in_unsafe_fn)]
mod bridge {
    include!(concat!(env!("OUT_DIR"), "/uniffi_bindgen_kotlin_jni.uniffi.rs"));
}
