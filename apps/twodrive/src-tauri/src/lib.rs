//! TwoDrive's Android host: authenticated remote RPC, with no local TwoDrive plugin or tables.
//!
//! `twodb-app` owns sign-in and its kernel-only workspace database. TwoDrive never
//! synchronizes tables or files into that database. Every TwoDrive method is sent
//! directly to its server plugin with the workspace API key kept by `twodb-client`.
mod window;

use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::sync::Arc;
use twodb_app::{App, Kind, Pending, Plugin, client::Workspace, window::Window};
use twodb_contract::{Result, SpaceId};
use twodrive_api::{
    AdminRecoverDrive, CreateMount, DownloadArchive, FileLink, NativeDownloadFile, NativePreviewFile, NativeStartUpload, RemoveMount,
    RescanMount, StartUpload, UpdateMount,
};

/// `Kind::areas` is empty on purpose: no TwoDrive table watches exist locally.
pub const KIND: Kind = Kind {
    plugin: "twodrive",
    name: "TwoDrive",
    link: "twodb-twodrive://signed-in",
    links: &[],
    areas: &[],
    settings: |settings| settings,
    open: |workspace| Arc::new(Remote(workspace)),
};

#[derive(Clone)]
pub struct Remote(Workspace);

impl Remote {
    pub fn new(workspace: Workspace) -> Self {
        Self(workspace)
    }
    pub async fn save_download(&self, app: &App, home: twodb_app::client::HomeId, method: &str, params: Value) -> Result<String> {
        let result = self.save(app, home, json!({ "method": method, "params": params })).await?;
        result.as_str().map(str::to_owned).ok_or_else(|| twodb_contract::Error::internal("the native save did not return a filename"))
    }

    async fn save(&self, app: &App, home: twodb_app::client::HomeId, input: Value) -> Result<Value> {
        let method = input.get("method").and_then(Value::as_str).unwrap_or_default();
        let params = input.get("params").cloned().unwrap_or(Value::Null);
        let link: FileLink = match method {
            "twodrive.file.download" => self.0.call(serde_json::from_value::<NativeDownloadFile>(params).map_err(invalid)?).await?,
            "twodrive.archive.download" => self.0.call(serde_json::from_value::<DownloadArchive>(params).map_err(invalid)?).await?,
            _ => return Err(twodb_contract::Error::new("method.not_here", "This native save method is not available.")),
        };
        let saved = if link.url.starts_with("twodrive-native:") {
            let response = window::mounted(&self.0, &link.url).await?;
            let reader = window::ResponseReader::new(response);
            app.save_open_file(reader, &link.name).await?
        } else {
            app.save_linked_file_named(home, &link.url, Some(&link.name)).await?
        };
        Ok(json!(saved))
    }
    /// Super-admin methods need the recent sign-in session. Calling their typed
    /// request through `Workspace::call` supplies it without registering the
    /// whole TwoDrive contract (which would opt into table synchronization).
    async fn admin<M>(&self, params: Value) -> Result<Value>
    where
        M: twodb_contract::Method + DeserializeOwned,
        M::Output: serde::Serialize,
    {
        let request: M = serde_json::from_value(params).map_err(invalid)?;
        serde_json::to_value(self.0.call(request).await?).map_err(twodb_contract::Error::internal)
    }

    async fn download(&self, method: &str, params: Value) -> Result<Value> {
        let value = match method {
            "twodrive.file.download" => {
                serde_json::to_value(self.0.call(serde_json::from_value::<NativeDownloadFile>(params).map_err(invalid)?).await?)
            }
            "twodrive.file.preview" => {
                serde_json::to_value(self.0.call(serde_json::from_value::<NativePreviewFile>(params).map_err(invalid)?).await?)
            }
            _ => return Err(twodb_contract::Error::new("method.not_here", "This native transfer method is not available.")),
        };
        value.map_err(twodb_contract::Error::internal)
    }
}

fn invalid(error: serde_json::Error) -> twodb_contract::Error {
    twodb_contract::Error::new("invalid_params", error.to_string())
}

impl Plugin for Remote {
    fn workspace(&self) -> &Workspace {
        &self.0
    }

    fn call<'a>(&'a self, method: &'a str, params: Value, _spaces: &'a [SpaceId]) -> Pending<'a, Result<Value>> {
        Box::pin(async move {
            match method {
                "twodrive.admin.drives.recover" => self.admin::<AdminRecoverDrive>(params).await,
                "twodrive.mounts.create" => self.admin::<CreateMount>(params).await,
                "twodrive.mounts.update" => self.admin::<UpdateMount>(params).await,
                "twodrive.mounts.rescan" => self.admin::<RescanMount>(params).await,
                "twodrive.mounts.remove" => self.admin::<RemoveMount>(params).await,
                "twodrive.upload.start" => {
                    let upload: StartUpload = serde_json::from_value(params).map_err(invalid)?;
                    serde_json::to_value(self.0.call(NativeStartUpload { upload }).await?).map_err(twodb_contract::Error::internal)
                }
                "twodrive.file.download" => self.download(method, params).await,
                "twodrive.file.preview" => self.download(method, params).await,
                _ => self.0.call_json_in(method, params, &[]).await,
            }
        })
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    Window { kind: KIND, menu: &[], commands: Some(window::commands), #[cfg(target_os = "android")] android: None }.run(tauri::generate_context!())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn server_only_kind_has_no_table_areas() {
        assert!(KIND.areas.is_empty());
        assert_eq!(KIND.plugin, "twodrive");
        assert_eq!(KIND.link, "twodb-twodrive://signed-in");
    }

    #[test]
    fn download_input_rejects_missing_node_id() {
        let error = serde_json::from_value::<NativeDownloadFile>(serde_json::json!({})).unwrap_err();
        assert!(error.to_string().contains("node_id"));
    }
}
