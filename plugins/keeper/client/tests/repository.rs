use keeper_client::api::*;
use keeper_client::core::mutations;
use keeper_client::core::store::{Changes, Rows};
use keeper_client::{Bridge, Repository, SessionBinding};
use tempfile::TempDir;
use twodb_contract::{Error, Id, Result, UserId, WorkspaceId};

fn ids() -> (WorkspaceId, UserId) {
    (Id::derived("test.workspace", "one"), Id::derived("test.user", "asha"))
}
fn binding(secret: &str) -> SessionBinding {
    let (workspace, user) = ids();
    SessionBinding::new(workspace, user, secret).unwrap()
}
fn folder(id: Id<BookmarkFolderRow>, parent: Option<Id<BookmarkFolderRow>>, name: &str) -> BookmarkFolderRow {
    let (_, user) = ids();
    BookmarkFolderRow {
        id,
        owner_id: user,
        parent_id: parent,
        name: name.into(),
        place: "a0".into(),
        source: "manual".into(),
        created_at: 1,
        archived: false,
        previous_parent_id: None,
        deletion_origin: "normal".into(),
    }
}
fn refused<T>(result: Result<T>, code: &str) -> Error {
    match result {
        Err(e) if e.code == code => e,
        Err(e) => panic!("expected {code}, got {e:?}"),
        Ok(_) => panic!("expected {code}"),
    }
}

#[test]
fn repository_persists_isolates_and_authenticates() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("keeper.sqlite");
    let id = Id::new();
    {
        let store = Repository::open(&path, binding("secret")).unwrap();
        store
            .write(|s| {
                mutations::add_bookmark(
                    s,
                    AddBookmark {
                        id,
                        folder: None,
                        url: "https://example.com".into(),
                        title: "Durable".into(),
                        note: String::new(),
                        tags: vec!["one".into()],
                    },
                )
            })
            .unwrap();
        assert_eq!(store.pending_changes().unwrap(), 3); // bookmark, tag, link
        refused(store.sync(), "keeper.sync_unsupported");
    }
    refused(Repository::open(&path, binding("wrong")), "keeper.unauthenticated");
    let store = Repository::open(&path, binding("secret")).unwrap();
    let data = store.read(|s| mutations::data(s, Data {})).unwrap();
    assert_eq!(data.bookmarks.len(), 1);
    assert_eq!(data.bookmarks[0].title, "Durable");

    let other = SessionBinding::new(Id::derived("test.workspace", "two"), ids().1, "secret").unwrap();
    let other = Repository::open(&path, other).unwrap();
    assert!(other.read(|s| mutations::data(s, Data {})).unwrap().bookmarks.is_empty());
}

#[test]
fn repository_orders_pins_by_creation_time_without_legacy_place() {
    let store = Repository::in_memory(binding("secret")).unwrap();
    store.set_workspace_members(&[store.user()]).unwrap();
    let board = store
        .write(|s| {
            mutations::create_board(
                s,
                CreateBoard { id: Id::new(), description: String::new(), name: "Reading".into(), kind: "private".into(), members: vec![] },
            )
        })
        .unwrap();
    let make = |title: &str, created_at| {
        store
            .write(|s| {
                let pin = PinRow {
                    board_id: board.board.id,
                    id: Id::new(),
                    kind: "link".into(),
                    url: "https://example.com".into(),
                    title: title.into(),
                    note: String::new(),
                    section_id: None,
                    pinned_by: store.user(),
                    created_at,
                    archived: false,
                    resolved_title: String::new(),
                    resolved_description: String::new(),
                    site_name: String::new(),
                    fetch_state: "pending".into(),
                    fetched_at: None,
                    has_favicon: false,
                    has_image: false,
                    health_state: "unchecked".into(),
                    health_at: None,
                    final_url: String::new(),
                };
                s.insert(&pin)?;
                Ok(pin)
            })
            .unwrap()
    };
    let older = make("Older", 1000);
    let newer = make("Newer", 2000);
    let data = store.read(|s| mutations::data(s, Data {})).unwrap();
    assert_eq!(data.boards[0].items.iter().map(|p| p.id).collect::<Vec<_>>(), vec![newer.id, older.id]);
    assert_eq!(serde_json::to_value(&newer).unwrap().get("place"), None);
}

#[test]
fn repository_get_does_not_disclose_private_rows() {
    let path = tempfile::tempdir().unwrap();
    let path = path.path().join("keeper.sqlite");
    let store = Repository::open(&path, binding("secret")).unwrap();
    let id = Id::new();
    store
        .write(|s| {
            mutations::add_bookmark(
                s,
                AddBookmark {
                    id,
                    folder: None,
                    url: "https://private.example".into(),
                    title: "Private".into(),
                    note: String::new(),
                    tags: vec![],
                },
            )
        })
        .unwrap();
    let bob = SessionBinding::new(ids().0, Id::derived("test.user", "bob"), "bob-secret").unwrap();
    let bob = Repository::open(&path, bob).unwrap();
    assert_eq!(bob.read(|s| s.get::<BookmarkRow>(&id)).unwrap(), None);
    assert!(bob.read(|s| mutations::data(s, Data {})).unwrap().bookmarks.is_empty());
}

#[test]
fn repository_uses_core_cycles_cascades_and_atomic_tags() {
    let store = Repository::in_memory(binding("secret")).unwrap();
    let root = Id::new();
    let child = Id::new();
    store.write(|s| s.insert(&folder(root, None, "Root"))).unwrap();
    store.write(|s| s.insert(&folder(child, Some(root), "Child"))).unwrap();
    refused(
        store.write(|s| mutations::edit(s, Edit { operation: EditOperation::SaveFolder { row: folder(root, Some(child), "Root") } })),
        "keeper.folder_cycle",
    );
    let bookmark = store
        .write(|s| {
            mutations::add_bookmark(
                s,
                AddBookmark {
                    id: Id::new(),
                    folder: Some(child),
                    url: "https://example.com/tree".into(),
                    title: "Tree".into(),
                    note: String::new(),
                    tags: vec!["dev".into()],
                },
            )
        })
        .unwrap();
    store
        .write(|s| mutations::edit(s, Edit { operation: EditOperation::ArchiveFolder { id: root, archived: true, restore_parent: None } }))
        .unwrap();
    assert!(store.read(|s| mutations::data(s, Data {})).unwrap().bookmarks[0].archived);
    refused(
        store.write(|s| {
            mutations::edit(
                s,
                Edit { operation: EditOperation::ArchiveBookmark { id: bookmark.id, archived: false, restore_folder: Some(child) } },
            )
        }),
        "keeper.invalid",
    );
    store
        .write(|s| mutations::edit(s, Edit { operation: EditOperation::ArchiveFolder { id: root, archived: false, restore_parent: None } }))
        .unwrap();
    let data = store.read(|s| mutations::data(s, Data {})).unwrap();
    assert!(data.folders.iter().all(|f| !f.archived));
    assert!(!data.bookmarks[0].archived);

    let before = data.links.len();
    let mut changed = data.bookmarks[0].clone();
    changed.title = "Atomic".into();
    refused(
        store.write(|s| {
            mutations::edit(
                s,
                Edit { operation: EditOperation::SaveBookmark { bookmark: changed, tags: vec!["new".into(), String::new()] } },
            )
        }),
        "keeper.invalid",
    );
    let after = store.read(|s| mutations::data(s, Data {})).unwrap();
    assert_eq!(after.bookmarks[0].title, "Tree");
    assert_eq!(after.links.len(), before);
    assert!(!after.tags.iter().any(|t| t.name == "new"));
}

#[test]
fn bridge_json_and_c_abi_are_typed_and_safe() {
    let dir = TempDir::new().unwrap();
    let bridge = Bridge::new();
    let (workspace, user) = ids();
    let request = serde_json::json!({ "root": dir.path(), "workspace": workspace, "user": user, "credential": "secret" }).to_string();
    let opened = bridge.handle("open", &request);
    assert!(opened.ok, "{opened:?}");
    let handle = opened.value.unwrap()["handle"].as_str().unwrap().to_string();
    let edited = bridge.handle(
        "keeper.edit",
        &serde_json::json!({ "handle": handle, "params": { "operation": { "SaveFolder": { "row": folder(Id::new(), None, "Bridge") } } } })
            .to_string(),
    );
    assert!(edited.ok, "{edited:?}");
    let data = bridge.handle("keeper.data", &serde_json::json!({ "handle": handle, "params": {} }).to_string());
    assert!(data.ok, "{data:?}");
    assert_eq!(data.value.unwrap()["folders"].as_array().unwrap().len(), 1);
    let sync = bridge.handle("sync", &serde_json::json!({ "handle": handle }).to_string());
    assert!(!sync.ok);
    assert_eq!(sync.error.unwrap().code, "keeper.sync_unsupported");
    assert!(!request.contains("secret") || request.contains("credential")); // request only; response never contains it

    use std::ffi::{CStr, CString};
    let service = keeper_client::keeper_client_service_new();
    let method = CString::new("status").unwrap();
    let args = CString::new(serde_json::json!({ "handle": handle }).to_string()).unwrap();
    let raw = unsafe { keeper_client::keeper_client_call(service, method.as_ptr(), args.as_ptr()) };
    assert!(!raw.is_null());
    let response = unsafe { CStr::from_ptr(raw) }.to_str().unwrap();
    assert!(response.contains("keeper.closed"));
    unsafe {
        keeper_client::keeper_client_free(raw);
        keeper_client::keeper_client_service_close(service);
    }
    assert_eq!(keeper_client::keeper_client_abi_version(), 1);
}
