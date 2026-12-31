//! Membrain's Android host: authenticated hub RPC and SSE streams, with no local agent runtime or Membrain tables.
//!
//! `twodb-app` owns sign-in and its kernel-only workspace database. Every Membrain method and
//! stream is sent directly to the hub plugin with the workspace API key kept by `twodb-client`.
mod window;

use serde_json::Value;
use std::sync::Arc;
use twodb_app::{Kind, Pending, Plugin, client::Workspace, window::Window};
use twodb_contract::{Result, SpaceId};

/// `Kind::areas` is empty on purpose: Membrain stays hub-only and relies on `membrain.watch` streams.
pub const KIND: Kind = Kind {
    plugin: "membrain",
    name: "Membrain",
    link: "twodb-membrain://signed-in",
    links: &[],
    areas: &[],
    settings: |settings| settings,
    open: |workspace| Arc::new(Remote(workspace)),
};

#[derive(Clone)]
pub struct Remote(Workspace);

impl Plugin for Remote {
    fn workspace(&self) -> &Workspace {
        &self.0
    }

    fn call<'a>(&'a self, method: &'a str, params: Value, spaces: &'a [SpaceId]) -> Pending<'a, Result<Value>> {
        Box::pin(async move { self.0.call_json_in(method, params, spaces).await })
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    Window {
        kind: KIND,
        menu: &[],
        commands: Some(window::commands),
        #[cfg(target_os = "android")]
        android: None,
    }
    .run(tauri::generate_context!())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn server_only_kind_has_no_synced_tables() {
        assert!(KIND.areas.is_empty());
        assert_eq!(KIND.plugin, "membrain");
        assert_eq!(KIND.link, "twodb-membrain://signed-in");
    }

    #[test]
    fn membrain_api_contract_types_are_linked() {
        let start = membrain_api::Start { zone: "UTC".into() };
        let json = serde_json::to_value(&start).unwrap();
        assert_eq!(json["zone"], "UTC");
    }
}
