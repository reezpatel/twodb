//! The small Android bridge shared by native apps. It is not callable from the web view.
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::sync::Arc;
use tauri::{
    AppHandle, Manager, Runtime,
    plugin::{Builder, PluginHandle, TauriPlugin},
};
use twodb_client::Secrets;
use twodb_contract::{Error, Result};

pub struct Phone<R: Runtime> {
    kotlin: PluginHandle<R>,
}
impl<R: Runtime> Phone<R> {
    fn ask<T: DeserializeOwned>(&self, what: &str, params: Value) -> Result<T> {
        self.kotlin.run_mobile_plugin(what, params).map_err(|e| Error { detail: Some(e.to_string()), ..Error::internal("the phone") })
    }
    pub fn active_workspace(&self, id: &str) -> Result<()> {
        self.ask::<Value>("activeWorkspace", json!({ "id": id })).map(drop)
    }
    pub fn forget_workspace(&self, id: &str) -> Result<()> {
        self.ask::<Value>("forgetWorkspace", json!({ "id": id })).map(drop)
    }
    pub fn name(&self) -> String {
        self.ask::<Value>("name", json!({})).ok().and_then(|v| v["name"].as_str().map(Into::into)).unwrap_or_else(|| "Android".into())
    }
    pub fn badge(&self, count: u32) -> Result<()> {
        self.ask::<Value>("badge", json!({ "count": count })).map(drop)
    }
    /// Android shares saved files with another app instead of revealing a private app folder.
    fn show_file(&self, path: &std::path::Path) -> Result<()> {
        self.ask::<Value>("showFile", json!({ "path": path, "name": path.file_name().unwrap_or_default().to_string_lossy() })).map(drop)
    }
    fn open_address(&self, address: &str) -> Result<()> {
        self.ask::<Value>("openPage", json!({ "address": address })).map(drop)
    }
    pub fn open_page(handle: &AppHandle, address: &str) -> Result<()> {
        let phone = handle.state::<Arc<Phone<tauri::Wry>>>();
        phone.open_address(address)
    }

    pub fn print_page(&self) -> Result<()> {
        self.ask::<Value>("printPage", json!({})).map(drop)
    }
    pub fn show_saved(handle: &AppHandle, path: &std::path::Path) -> Result<()> {
        let phone = handle.state::<Arc<Phone<tauri::Wry>>>();
        phone.show_file(path)
    }
    pub fn print_saved(handle: &AppHandle) -> Result<()> {
        handle.state::<Arc<Phone<tauri::Wry>>>().print_page()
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
            // The application id is also the Kotlin package; MainActivity supplies its class name in the manifest metadata.
            let package = app.config().identifier.clone();
            let kotlin = api.register_android_plugin(&package, "Phone")?;
            app.manage(Arc::new(Phone { kotlin }));
            Ok(())
        })
        .build()
}

pub struct Keystore<R: Runtime>(Arc<Phone<R>>);
impl<R: Runtime> Keystore<R> {
    pub fn new(app: &AppHandle<R>) -> Self {
        Self(app.state::<Arc<Phone<R>>>().inner().clone())
    }
}
impl<R: Runtime> Secrets for Keystore<R> {
    fn get(&self, name: &str) -> Result<Option<String>> {
        let value: Value = self.0.ask("getSecret", json!({ "name": name }))?;
        Ok(value["value"].as_str().map(Into::into))
    }
    fn set(&self, name: &str, value: &str) -> Result<()> {
        self.0.ask::<Value>("setSecret", json!({ "name": name, "value": value })).map(drop)
    }
    fn delete(&self, name: &str) -> Result<()> {
        self.0.ask::<Value>("deleteSecret", json!({ "name": name })).map(drop)
    }
}
