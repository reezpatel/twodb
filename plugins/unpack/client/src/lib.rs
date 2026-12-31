#![doc = include_str!("../README.md")]

mod methods;
mod store;

pub use twodb_client::{Settings, Workspace};
use twodb_contract::Result;
pub use unpack_api as api;
use unpack_api::*;
pub use unpack_core as core;

/// Registers every synced Unpack table with the native encrypted workspace.
pub fn settings(settings: Settings) -> Settings {
    let mut settings = settings
        .contract::<Contract>()
        .migration("unpack", unpack_core::migration::LEGACY_QUANTITY);
    for sql in unpack_core::migration::migrations(false) {
        settings = settings.migration("unpack", sql);
    }
    settings
}

#[derive(Clone)]
pub struct Unpack {
    workspace: Workspace,
}
impl Unpack {
    pub fn new(workspace: Workspace) -> Self {
        Self { workspace }
    }
    pub fn workspace(&self) -> &Workspace {
        &self.workspace
    }
    pub async fn call_json_in(
        &self,
        method: &str,
        params: serde_json::Value,
        spaces: &[twodb_contract::SpaceId],
    ) -> Result<serde_json::Value> {
        // One workspace inventory: space selection never changes Unpack's results.
        let _ = spaces;
        self.call_json(method, params).await
    }
    pub async fn call_json(&self, method: &str, params: serde_json::Value) -> Result<serde_json::Value> {
        methods::call_json(self, method, params).await
    }
}
