//! What an app brings: its tables, and its client crate, such as `cord-client`.
use async_trait::async_trait;
use serde_json::Value as Json;
use std::{path::PathBuf, time::Duration};
use twodb_client::{Settings, Workspace};
use twodb_contract::{Result, SpaceId};

/// A file on the phone for a call.
#[derive(Debug, Clone, uniffi::Record)]
pub struct FileFor {
    /// What it is for. The app says what stands here, such as the id of an attachment.
    pub of: String,
    /// Where the app has it. It is copied, encrypted, and can be deleted afterwards.
    pub path: String,
}
/// A call from Kotlin.
pub struct Asked {
    pub method: String,
    pub params: Json,
    pub spaces: Vec<SpaceId>,
    pub files: Vec<(String, PathBuf)>,
}

/// An app, before any workspace is open.
pub trait AppParts: Send + Sync + 'static {
    /// Adds its tables and searches.
    fn settings(&self, s: Settings) -> Settings;
    /// Called once for each workspace, inside the Tokio runtime.
    fn open(&self, w: Workspace) -> Box<dyn OpenedApp>;
}
/// The app in one workspace.
#[async_trait]
pub trait OpenedApp: Send + Sync + 'static {
    /// Answers a method on the device, or passes it on to the server.
    async fn call(&self, asked: Asked) -> Result<Json>;
    /// As the app shows them, in JSON. Each has at least `id`, `message` and `time`.
    fn refused(&self) -> Result<Json>;
    fn dismiss_refused(&self, id: i64) -> Result<()>;
    /// Work in the background with a time limit. False if there is more to do.
    async fn sync_for(&self, limit: Duration) -> Result<bool>;
}
