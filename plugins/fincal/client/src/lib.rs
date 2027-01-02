#![doc = include_str!("../README.md")]
mod methods;
#[cfg_attr(test, doc(hidden))]
pub mod store;
mod typed;
pub use fincal_api as api;
use fincal_api::*;
pub use fincal_core as core;
pub use twodb_client::{Settings, Workspace};
use twodb_contract::Result;

/// Registers every synced Fincal table with the native encrypted workspace.
pub fn settings(settings: Settings) -> Settings {
    settings.contract::<Contract>().share_table(fincal_core::migration::SUGGESTION_TABLE, fincal_core::migration::OWNER_SUGGESTIONS)
}
#[derive(Clone)]
pub struct Fincal {
    workspace: Workspace,
}
impl Fincal {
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
        // Fincal has no spaces. The native framework supplies an empty list; a non-empty list must never change query results.
        let _ = spaces;
        self.call_json(method, params).await
    }
    pub async fn call_json(&self, method: &str, params: serde_json::Value) -> Result<serde_json::Value> {
        methods::call_json(self, method, params).await
    }
}
