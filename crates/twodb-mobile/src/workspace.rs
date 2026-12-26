//! One workspace. Everything of the app goes through `call`, as JSON.
use crate::{
    Asked, FileFor, HomeInfo, LiveStream, OpenedApp, PhoneFile, Result, StateWatch, TableWatch,
    error::wrong,
    runtime::{blocking, finish, run},
};
use serde_json::Value as Json;
use std::{sync::Arc, time::Duration};
use twodb_client::{FileVersion, RowAt, Workspace};
use twodb_contract::{Error, SpaceId};

#[derive(uniffi::Object)]
pub struct PhoneWorkspace {
    home: HomeInfo,
    w: Workspace,
    app: Arc<dyn OpenedApp>,
}
fn json(text: &str) -> Result<Json> {
    serde_json::from_str(text).map_err(wrong)
}
fn text(v: &impl serde::Serialize) -> Result<String> {
    Ok(serde_json::to_string(v).map_err(Error::internal)?)
}
fn space_ids(spaces: Vec<String>) -> Result<Vec<SpaceId>> {
    spaces.iter().map(|s| s.parse().map_err(wrong)).collect()
}
impl PhoneWorkspace {
    pub(crate) fn new(home: HomeInfo, w: Workspace, app: Box<dyn OpenedApp>) -> Self {
        PhoneWorkspace { home, w, app: app.into() }
    }
    pub(crate) fn is_gone(&self) -> bool {
        self.w.uploads().is_err_and(|e| e.code == "workspace.closed")
    }
}

#[uniffi::export]
impl PhoneWorkspace {
    pub fn home(&self) -> HomeInfo {
        self.home.clone()
    }
    /// The name of the workspace. Empty until the first sync.
    pub async fn name(&self) -> Result<String> {
        let w = self.w.clone();
        blocking(move || Ok(w.read(|r| r.workspace())?.map(|w| w.0).unwrap_or_default())).await
    }

    // ---- calls ----

    /// `params` and the answer are JSON. In the selected spaces.
    pub async fn call(&self, method: String, params: String) -> Result<String> {
        self.call_with(method, params, self.w.selected_spaces(), vec![]).await
    }
    pub async fn call_in(&self, method: String, params: String, spaces: Vec<String>) -> Result<String> {
        self.call_with(method, params, space_ids(spaces)?, vec![]).await
    }
    /// For methods that take new files. Works without a network; the files are copied.
    pub async fn call_with_files(&self, method: String, params: String, files: Vec<FileFor>) -> Result<String> {
        self.call_with(method, params, self.w.selected_spaces(), files).await
    }
    /// Follows a method that gives one piece after the other, such as `cord.live`.
    pub async fn stream(&self, method: String, params: String) -> Result<Arc<LiveStream>> {
        let (w, params) = (self.w.clone(), json(&params)?);
        run(async move { Ok(Arc::new(LiveStream::new(w.stream_json(&method, params).await?))) }).await
    }

    // ---- tables ----

    /// Says when one of these tables has changed, here or by a sync. Full names, such as `cord__message`.
    pub fn watch(&self, tables: Vec<String>) -> Result<Arc<TableWatch>> {
        let tables: Vec<&str> = tables.iter().map(|t| &**t).collect();
        Ok(Arc::new(TableWatch::new(self.w.watch(&tables)?)))
    }

    // ---- spaces ----

    /// As JSON: `[["id", "name"]]`.
    pub async fn spaces(&self) -> Result<String> {
        let w = self.w.clone();
        blocking(move || text(&w.read(|r| r.spaces())?)).await
    }
    pub fn selected_spaces(&self) -> Vec<String> {
        self.w.selected_spaces().iter().map(|s| s.to_string()).collect()
    }
    /// None means all. It is remembered.
    pub async fn select_spaces(&self, spaces: Vec<String>) -> Result<()> {
        let (w, spaces) = (self.w.clone(), space_ids(spaces)?);
        blocking(move || Ok(w.select_spaces(&spaces)?)).await
    }

    // ---- sync ----

    /// As JSON, see `twodb_client::State`.
    pub fn state(&self) -> Result<String> {
        text(&self.w.state())
    }
    pub fn watch_state(&self) -> Arc<StateWatch> {
        Arc::new(StateWatch::new(self.w.watch_state()))
    }
    /// Waits until it is done.
    pub async fn sync_now(&self) -> Result<()> {
        let w = self.w.clone();
        run(async move { Ok(w.sync_now().await?) }).await
    }
    /// For work in the background. False if there is more to do. What was done is kept.
    pub async fn sync_for(&self, millis: u64) -> Result<bool> {
        let app = self.app.clone();
        run(async move { Ok(app.sync_for(Duration::from_millis(millis)).await?) }).await
    }
    /// What the server did not accept, as JSON, in the way of the app.
    pub async fn refused(&self) -> Result<String> {
        let app = self.app.clone();
        blocking(move || text(&app.refused()?)).await
    }
    /// The user has seen this one and all before it.
    pub async fn dismiss_refused(&self, id: i64) -> Result<()> {
        let app = self.app.clone();
        blocking(move || Ok(app.dismiss_refused(id)?)).await
    }

    // ---- files ----

    /// Of a row: `table` as in [`watch`](Self::watch), and `key` with its id. `version` is `original`, `small` or `large`. It is fetched first if it is not on the phone.
    pub async fn open_file(&self, table: String, key: Vec<String>, file: String, version: String) -> Result<Arc<PhoneFile>> {
        let version = match &*version {
            "original" => FileVersion::Original,
            "small" => FileVersion::Small,
            "large" => FileVersion::Large,
            _ => return Err(wrong("There is no such version.")),
        };
        let (w, file) = (self.w.clone(), file.parse().map_err(wrong)?);
        run(async move { Ok(Arc::new(PhoneFile::new(w.open_file(&RowAt { table, key }, file, version).await?))) }).await
    }
    /// Files that the server does not have yet, as JSON, see `twodb_client::Upload`.
    pub async fn uploads(&self) -> Result<String> {
        let w = self.w.clone();
        blocking(move || text(&w.uploads()?)).await
    }
    pub async fn retry_upload(&self, file: String) -> Result<()> {
        let (w, file) = (self.w.clone(), file.parse().map_err(wrong)?);
        blocking(move || Ok(w.retry_upload(file)?)).await
    }
}
impl PhoneWorkspace {
    async fn call_with(&self, method: String, params: String, spaces: Vec<SpaceId>, files: Vec<FileFor>) -> Result<String> {
        let (app, params) = (self.app.clone(), json(&params)?);
        let files = files.into_iter().map(|f| (f.of, f.path.into())).collect();
        // The user may leave the screen at once after sending.
        finish(async move { text(&app.call(Asked { method, params, spaces, files }).await?) }).await
    }
}
