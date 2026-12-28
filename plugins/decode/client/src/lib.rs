#![doc = include_str!("../README.md")]
mod own;
#[cfg(not(target_os = "android"))]
pub mod service;
mod shared;
mod workers;

pub use own::{Own, OwnState};
pub use twodb_client::{Client, Secrets, Settings, Workspace};
pub use worker_client::{Connection, EditorAddress, Sender};

use std::{collections::BTreeSet, sync::Arc};
use twodb_contract::{Error, Result};

/// Adds the tables of Decode.
pub fn settings(s: Settings) -> Settings {
    s.contract::<decode_api::Contract>()
}

/// Decode in one workspace on this device. Clones are the same one.
#[derive(Clone)]
pub struct Decode {
    w: Workspace,
    keys: Arc<workers::Keys>,
}
impl Decode {
    /// The workspace must come from a client that was opened with [`settings`], and `secrets` are the same as there.
    pub fn new(w: Workspace, secrets: Arc<dyn Secrets>) -> Decode {
        let keys = Arc::new(workers::Keys::new(secrets, w.home().id));
        Decode { w, keys }
    }
    pub fn workspace(&self) -> &Workspace {
        &self.w
    }
    /// Says which part has changed, here or on another device: `shared`, `memory`, or `workspace` for its name, members and spaces.
    pub fn changes(&self) -> Result<Changes> {
        let all: Vec<_> = SHARED.iter().chain(MEMORY).chain(WORKSPACE).copied().collect();
        Ok(Changes(self.w.watch(&all)?))
    }
    /// The keys for workers are deleted. Call it before signing out of the workspace.
    pub fn forget_keys(&self) -> Result<()> {
        self.keys.forget()
    }
}

const SHARED: &[&str] = &[
    "decode__instruction", "decode__prompt", "decode__skill", "decode__skill_file", "decode__mcp_server", "decode__subagent", "decode__agent", "decode__worker", "decode__folder", "decode__preference",
];
const MEMORY: &[&str] = &["decode__memory", "decode__session_memory"];
const WORKSPACE: &[&str] = &["kernel__workspace", "kernel__member", "kernel__space"];

pub struct Changes(twodb_client::Watch);
impl Changes {
    /// `None` once the workspace is no longer on this device.
    pub async fn next(&mut self) -> Option<Vec<&'static str>> {
        let tables: BTreeSet<String> = self.0.next().await?;
        let areas = [("shared", SHARED), ("memory", MEMORY), ("workspace", WORKSPACE)];
        Some(areas.iter().filter(|a| a.1.iter().any(|t| tables.contains(*t))).map(|a| a.0).collect())
    }
}

/// The copy is on the disk, so reading it may take a moment.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.unwrap_or_else(|e| Err(Error::internal(e)))
}
