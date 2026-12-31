use keeper_client::{Keeper, api::AttachPinFile, settings};
#[cfg(target_os = "android")]
mod native;
use serde_json::Value;
use std::sync::Arc;
use twodb_app::{Kind, Pending, Plugin, client::Workspace, window::Window};
use twodb_contract::{Error, Result, SpaceId};

const ALL: &[&str] = &[
    "keeper__board",
    "keeper__board_member",
    "keeper__board_section",
    "keeper__board_tag",
    "keeper__pin",
    "keeper__pin_tag",
    "keeper__pin_attachment",
    "keeper__bookmark_folder",
    "keeper__bookmark",
    "keeper__bookmark_tag",
    "keeper__bookmark_tag_link",
    "keeper__browser_profile",
    "keeper__browser_root",
    "keeper__browser_node",
    "keeper__browser_issue",
    "keeper__preference",
];

pub const KIND: Kind = Kind {
    plugin: "keeper",
    name: "Keeper",
    link: "keeper://signed-in",
    links: &["keeper:"],
    areas: &[
        ("boards", ALL),
        ("board", ALL),
        ("bookmarks", ALL),
        ("folders", ALL),
        ("deleted", ALL),
        ("profiles", ALL),
        ("preferences", ALL),
        ("transfers", ALL),
    ],
    settings,
    open: |workspace| Arc::new(Here(Keeper::new(workspace))),
};

struct Here(Keeper);
impl Plugin for Here {
    fn workspace(&self) -> &Workspace {
        self.0.workspace()
    }

    fn call<'a>(&'a self, method: &'a str, params: Value, _spaces: &'a [SpaceId]) -> Pending<'a, Result<Value>> {
        Box::pin(async move { self.0.call_json(method, params).await })
    }

    fn call_file<'a>(&'a self, method: &'a str, params: Value, bytes: Vec<u8>) -> Pending<'a, Result<Value>> {
        Box::pin(async move {
            if method != "keeper.pin.attachment.add" {
                return Err(Error::new("method.not_here", "This Keeper method does not accept a file."));
            }
            let request: AttachPinFile = serde_json::from_value(params).map_err(|e| Error::new("invalid_params", e.to_string()))?;
            let client = self.0.clone();
            let row = tokio::task::spawn_blocking(move || client.attach_pin_file(request, &bytes[..]))
                .await
                .map_err(Error::internal)??;
            serde_json::to_value(row).map_err(Error::internal)
        })
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    Window { kind: KIND, menu: &[], commands: None, #[cfg(target_os = "android")] android: Some(native::init) }.run(tauri::generate_context!())
}
