use serde_json::Value;
use std::sync::Arc;
use twodb_app::{Kind, Pending, Plugin, client::Workspace, window::Window};
use twodb_contract::{Result, SpaceId};
use unpack_client::{Unpack, settings};
const ALL: &[&str] = &[
    "unpack__location",
    "unpack__item",
    "unpack__item_photo",
    "unpack__label_claim",
    "unpack__label_batch",
    "unpack__label_history",
    "unpack__activity",
];
pub const KIND: Kind = Kind {
    plugin: "unpack",
    name: "Unpack",
    link: "unpack://signed-in",
    links: &["unpack:"],
    areas: &[("items", ALL), ("locations", ALL), ("photos", ALL), ("labels", ALL), ("activity", ALL)],
    settings,
    open: |workspace| Arc::new(Here(Unpack::new(workspace))),
};
struct Here(Unpack);
impl Plugin for Here {
    fn workspace(&self) -> &Workspace {
        self.0.workspace()
    }
    fn call<'a>(&'a self, method: &'a str, params: Value, spaces: &'a [SpaceId]) -> Pending<'a, Result<Value>> {
        Box::pin(async move { self.0.call_json_in(method, params, spaces).await })
    }
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    Window { kind: KIND, menu: &[] }.run(tauri::generate_context!())
}
