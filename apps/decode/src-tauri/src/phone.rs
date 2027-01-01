//! What only Kotlin can do on Android, see `Phone.kt`: the keystore, the name of the phone, and what other apps give with "Share".
use crate::state::lock;
use decode_client::Secrets;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::{path::PathBuf, sync::{Arc, Mutex, OnceLock}};
use tauri::{AppHandle, Emitter, Manager, Runtime, ipc::Channel, plugin::{Builder, PluginHandle, TauriPlugin}};
use twodb_contract::{Error, Result};

static NAME: OnceLock<String> = OnceLock::new();
pub fn name() -> String {
    NAME.get().cloned().unwrap_or_else(|| "Phone".into())
}

pub struct Phone<R: Runtime> {
    kotlin: PluginHandle<R>,
    given: Mutex<Vec<GivenFile>>,
}
#[derive(Deserialize, Serialize, Clone)]
pub struct GivenFile {
    name: String,
    kind: String,
    /// `large`: too large to send it. `unreadable`: the other app does not give it, or it is no file of another app.
    #[serde(default)]
    problem: Option<String>,
    #[serde(skip_serializing)]
    path: PathBuf,
}
#[derive(Deserialize, Serialize, Default)]
#[serde(default)]
pub struct Given {
    text: String,
    files: Vec<GivenFile>,
}
impl<R: Runtime> Phone<R> {
    /// Waits for the thread of the screen, so it must not be called there.
    fn ask<T: DeserializeOwned>(&self, what: &str, params: Value) -> Result<T> {
        self.kotlin.run_mobile_plugin(what, params).map_err(|e| Error { detail: Some(e.to_string()), ..Error::internal("the phone") })
    }
    /// What another app gave last, once. `None`: nothing.
    pub fn take(&self) -> Result<Option<Given>> {
        let g: Given = self.ask("takeGiven", json!({}))?;
        if g.text.is_empty() && g.files.is_empty() {
            return Ok(None);
        }
        *lock(&self.given) = g.files.clone();
        Ok(Some(g))
    }
    /// The content of one of its files, once.
    pub fn file(&self, n: usize) -> Result<Vec<u8>> {
        let path = lock(&self.given).get(n).map(|f| f.path.clone()).ok_or_else(|| Error::new("not_found", "This file is not there any more."))?;
        let all = std::fs::read(&path).map_err(Error::internal)?;
        let _ = std::fs::remove_file(path);
        Ok(all)
    }
    /// Non-secret account metadata published by TwoDB Hub (`io.twodb.hub`), if installed and signed in.
    pub fn hub_accounts(&self) -> Result<Value> {
        let out: Value = self.ask("hubAccounts", json!({}))?;
        Ok(out.get("accounts").cloned().unwrap_or_else(|| json!([])))
    }
    /// Launches TwoDB Hub's one-tap pairing approval activity for [code].
    pub fn approve_with_hub(&self, server: &str, code: &str, app_name: &str, workspace: Option<&str>) -> Result<()> {
        self.ask::<Value>(
            "approveWithHub",
            json!({ "server": server, "code": code, "appName": app_name, "workspace": workspace }),
        )
        .map(drop)
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("phone")
        .setup(|app, api| {
            let kotlin = api.register_android_plugin("io.twodb.decode", "Phone")?;
            let phone = Phone { kotlin, given: Mutex::default() };
            if let Ok(v) = phone.ask::<Value>("name", json!({})) {
                let _ = NAME.set(v["name"].as_str().unwrap_or("Phone").into());
            }
            let handle = app.clone();
            let tell = Channel::<Value>::new(move |_| {
                let _ = handle.emit("given", ());
                Ok(())
            });
            phone.kotlin.run_mobile_plugin::<()>("whenGiven", json!({ "tell": tell }))?;
            app.manage(Arc::new(phone));
            Ok(())
        })
        .build()
}

/// Encrypted with a key that never leaves the keystore of the phone.
pub struct Keystore<R: Runtime>(Arc<Phone<R>>);
impl<R: Runtime> Keystore<R> {
    pub fn new(app: &AppHandle<R>) -> Self {
        Keystore(app.state::<Arc<Phone<R>>>().inner().clone())
    }
}
impl<R: Runtime> Secrets for Keystore<R> {
    fn get(&self, name: &str) -> Result<Option<String>> {
        let v: Value = self.0.ask("getSecret", json!({ "name": name }))?;
        Ok(v["value"].as_str().map(Into::into))
    }
    fn set(&self, name: &str, value: &str) -> Result<()> {
        self.0.ask::<Value>("setSecret", json!({ "name": name, "value": value })).map(drop)
    }
    fn delete(&self, name: &str) -> Result<()> {
        self.0.ask::<Value>("deleteSecret", json!({ "name": name })).map(drop)
    }
}
