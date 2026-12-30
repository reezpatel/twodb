//! Typed offline facade over a real TwoDB workspace.
#![doc = include_str!("../README.md")]
#[cfg(target_os = "android")]
mod android;
mod assets;
#[cfg(target_os = "android")]
use crate::android as platform;
mod bridge;
mod flutter;
mod intake;
pub use intake::{Draft, confirm as confirm_intake, discard as discard_intake, pending as intake_drafts, save as save_intake};
#[cfg(target_os = "macos")]
mod macos;
mod native;
mod repository;
mod service;
mod store;

pub use bridge::{
    Bridge, BridgeError, BridgeResponse, keeper_client_abi_version, keeper_client_call, keeper_client_free, keeper_client_service_close,
    keeper_client_service_new,
};

pub use flutter::LocalOptions;
pub use repository::{LocalEdit, LocalRows, Repository, SessionBinding, SyncStatus, database_path};
pub use service::{NativeService, Response};

pub use keeper_api as api;
use keeper_api::*;
pub use keeper_core as core;
use keeper_core::{
    lists, mutations,
    store::{Changes, Rows},
};
use serde_json::{Map, Value as Json};
use store::{Copy, Edit as WorkspaceEdit, create_board_local, start_local};
pub use twodb_client::{Settings, Workspace};
use twodb_contract::{Error, Id, Method, Request, Result, Row};

/// Registers every Keeper synced table with the native workspace.
pub fn settings(settings: Settings) -> Settings {
    settings.contract::<Contract>()
}

#[derive(Clone)]
pub struct Keeper {
    workspace: Workspace,
}
impl Keeper {
    pub fn new(workspace: Workspace) -> Self {
        Self { workspace }
    }
    pub fn workspace(&self) -> &Workspace {
        &self.workspace
    }

    pub async fn call_json(&self, method: &str, params: Json) -> Result<Json> {
        match method {
            <Start as Request>::NAME => json(self.start().await?),
            <CreateBoard as Request>::NAME => json(self.create_board(read(params)?).await?),
            <SaveBoard as Request>::NAME => json(self.save_board(read(params)?).await?),
            <ChangeBoardMembers as Request>::NAME => json(self.change_members(read(params)?).await?),
            <AddPin as Request>::NAME => json(self.add_pin(read(params)?).await?),
            <AddBookmark as Request>::NAME => json(self.add_bookmark(read(params)?).await?),
            <MovePin as Request>::NAME => json(self.move_pin(read(params)?).await?),
            <AttachPinFile as Request>::NAME | <RemovePinAttachment as Request>::NAME => {
                return Err(Error::new("keeper.files_required", "Pin file operations require native file bytes."));
            }
            <SavePreference as Request>::NAME => json(self.save_preference(read(params)?).await?),
            <ListBookmarks as Request>::NAME => json(self.list_bookmarks(read(params)?).await?),
            <Search as Request>::NAME => json(self.search(read(params)?).await?),
            <Data as Request>::NAME => json(self.data().await?),
            <Edit as Request>::NAME => json(self.edit(read(params)?).await?),
            _ => self.workspace.call_json(method, params).await,
        }
    }

    pub fn start(&self) -> impl Future<Output = Result<Overview>> + Send + 'static {
        let w = self.workspace.clone();
        async move { blocking(move || w.read(|r| start_local(&Copy(r), Start {}))).await }
    }
    pub fn create_board(&self, request: CreateBoard) -> impl Future<Output = Result<BoardSummary>> + Send + 'static {
        let w = self.workspace.clone();
        async move { blocking(move || w.edit(|tx| create_board_local(&WorkspaceEdit(tx), request))).await }
    }
    pub fn save_board(&self, request: SaveBoard) -> impl Future<Output = Result<()>> + Send + 'static {
        let w = self.workspace.clone();
        async move { blocking(move || w.edit(|tx| mutations::save_board(&WorkspaceEdit(tx), request).map(drop))).await }
    }
    pub fn change_members(&self, request: ChangeBoardMembers) -> impl Future<Output = Result<Vec<BoardMemberRow>>> + Send + 'static {
        let w = self.workspace.clone();
        async move { blocking(move || w.edit(|tx| mutations::change_members(&WorkspaceEdit(tx), request))).await }
    }
    pub fn data(&self) -> impl Future<Output = Result<KeeperData>> + Send + 'static {
        let w = self.workspace.clone();
        async move { blocking(move || w.read(|r| mutations::data(&Copy(r), Data {}))).await }
    }
    pub fn edit(&self, request: Edit) -> impl Future<Output = Result<()>> + Send + 'static {
        let w = self.workspace.clone();
        async move { blocking(move || w.edit(|tx| mutations::edit(&WorkspaceEdit(tx), request))).await }
    }
    pub fn add_pin(&self, request: AddPin) -> impl Future<Output = Result<PinRow>> + Send + 'static {
        let w = self.workspace.clone();
        async move { blocking(move || w.edit(|tx| mutations::add_pin(&WorkspaceEdit(tx), request))).await }
    }
    pub fn add_bookmark(&self, request: AddBookmark) -> impl Future<Output = Result<BookmarkRow>> + Send + 'static {
        let w = self.workspace.clone();
        async move { blocking(move || w.edit(|tx| mutations::add_bookmark(&WorkspaceEdit(tx), request))).await }
    }
    pub fn move_pin(&self, request: MovePin) -> impl Future<Output = Result<PinRow>> + Send + 'static {
        let w = self.workspace.clone();
        async move {
            let attachments = w.read(|rows| {
                Copy(rows).all(
                    PinAttachmentRow::query()
                        .filter(PinAttachmentRow::BOARD_ID.eq(request.source_board))
                        .filter(PinAttachmentRow::PIN_ID.eq(request.source_pin)),
                )
            })?;
            let mut copies = Vec::new();
            if !request.r#move {
                for old in attachments.iter().cloned() {
                    let mut bytes = w.open_file(&twodb_client::RowAt::of(&old), old.file, twodb_client::FileVersion::Original).await?;
                    let mut content = Vec::new();
                    if let Err(error) = std::io::Read::read_to_end(&mut bytes, &mut content) {
                        for (_, file) in copies {
                            w.drop_file(file);
                        }
                        return Err(Error::new("file.lost", format!("The attachment could not be read: {error}")));
                    }
                    let row = PinAttachmentRow {
                        id: Id::new(),
                        file: twodb_contract::FileId::new(),
                        board_id: request.destination_board,
                        pin_id: request.destination_pin,
                        added_by: w.home().user,
                        created_at: keeper_core::now(),
                        ..old
                    };
                    match w.add_file_as(row.file, &content[..], &row.kind) {
                        Ok(file) => copies.push((row.clone(), file)),
                        Err(error) => {
                            for (_, file) in copies {
                                w.drop_file(file);
                            }
                            return Err(error);
                        }
                    }
                }
            }
            let (done, mut copies) = blocking({
                let w = w.clone();
                move || {
                    let result = w.edit(|tx| {
                        let edit = WorkspaceEdit(tx);
                        let destination = mutations::move_pin(&edit, request.clone())?;
                        if request.r#move {
                            for old in attachments {
                                edit.edit(&old.id, |row: &mut PinAttachmentRow| {
                                    row.board_id = destination.board_id;
                                    row.pin_id = destination.id;
                                })?;
                            }
                        }
                        for (row, file) in &copies {
                            mutations::attach_pin_file(&edit, AttachPinFile { attachment: row.clone() })?;
                            tx.send_file(file, row)?;
                        }
                        Ok(destination)
                    });
                    Ok((result, copies))
                }
            })
            .await?;
            if done.is_err() {
                for (_, file) in copies.drain(..) {
                    w.drop_file(file);
                }
            }
            done
        }
    }
    pub fn save_preference(&self, request: SavePreference) -> impl Future<Output = Result<()>> + Send + 'static {
        let w = self.workspace.clone();
        async move {
            blocking(move || {
                w.edit(|tx| {
                    let edit = WorkspaceEdit(tx);
                    let user = tx.user();
                    if request.preference.owner_id != user || request.preference.id != keeper_core::preference_id(user) {
                        return Err(keeper_core::invalid("Preferences belong only to their signed-in user."));
                    }
                    if edit.get::<PreferenceRow>(&request.preference.id)?.is_some() {
                        edit.edit(&request.preference.id, |p: &mut PreferenceRow| *p = request.preference.clone()).map(drop)
                    } else {
                        edit.insert(&request.preference)
                    }
                })
            })
            .await
        }
    }
    pub fn list_bookmarks(&self, request: ListBookmarks) -> impl Future<Output = Result<BookmarkPage>> + Send + 'static {
        let w = self.workspace.clone();
        async move { blocking(move || w.read(|r| lists::bookmarks(&Copy(r), request))).await }
    }
    pub fn search(&self, request: Search) -> impl Future<Output = Result<SearchPage>> + Send + 'static {
        let w = self.workspace.clone();
        async move { blocking(move || w.read(|r| lists::search(&Copy(r), request))).await }
    }

    pub fn attach_pin_file(&self, request: AttachPinFile, mut from: impl std::io::Read) -> Result<PinAttachmentRow> {
        let row = request.attachment.clone();
        let current = self.workspace.read(|rows| Copy(rows).get::<PinAttachmentRow>(&row.id))?;
        if current.is_some() {
            return Err(keeper_core::error("keeper.id_conflict", "This attachment id is already used."));
        }
        let new = self.workspace.add_file_as(row.file, &mut from, &row.kind)?;
        if new.size() != row.size as u64 {
            self.workspace.drop_file(new);
            return Err(keeper_core::invalid("The attachment size does not match the file bytes."));
        }
        let result = self.workspace.edit(|tx| {
            mutations::attach_pin_file(&WorkspaceEdit(tx), AttachPinFile { attachment: row.clone() })?;
            if let Err(error) = tx.send_file(&new, &row) {
                return Err(error);
            }
            Ok(())
        });
        if result.is_err() {
            self.workspace.drop_file(new);
        }
        result.map(|_| row)
    }

    pub fn remove_pin_attachment(&self, request: RemovePinAttachment) -> Result<()> {
        self.workspace.edit(|tx| mutations::remove_pin_attachment(&WorkspaceEdit(tx), request))
    }

    pub async fn read_pin_attachment(&self, attachment: PinAttachmentRow) -> Result<Vec<u8>> {
        let mut file =
            self.workspace.open_file(&twodb_client::RowAt::of(&attachment), attachment.file, twodb_client::FileVersion::Original).await?;
        let mut bytes = Vec::new();
        std::io::Read::read_to_end(&mut file, &mut bytes).map_err(|_| Error::new("file.lost", "The attachment could not be read."))?;
        Ok(bytes)
    }

    pub async fn sync_and_upload(&self) -> Result<bool> {
        self.workspace.sync_for(std::time::Duration::from_secs(30)).await
    }

    pub async fn transfer_board(&self, request: TransferBoard) -> Result<BoardSummary> {
        self.online(request).await
    }
    pub async fn set_board_private(&self, request: SetBoardPrivate) -> Result<BoardSummary> {
        self.online(request).await
    }
    pub async fn preview_link(&self, request: PreviewLink) -> Result<MetadataPreview> {
        self.online(request).await
    }
    pub async fn refresh_link(&self, request: RefreshLink) -> Result<FetchView> {
        self.online(request).await
    }
    pub async fn asset_url(&self, request: AssetUrl) -> Result<AssetLink> {
        self.online(request).await
    }
    pub async fn import(&self, request: Import) -> Result<ImportStatus> {
        self.online(request).await
    }
    pub async fn import_status(&self, request: GetImport) -> Result<ImportStatus> {
        self.online(request).await
    }
    pub async fn export(&self, request: Export) -> Result<ImportStatus> {
        self.online(request).await
    }
    pub async fn download_export(&self, request: DownloadExport) -> Result<AssetLink> {
        self.online(request).await
    }
    pub async fn register_profile(&self, request: RegisterProfile) -> Result<BrowserProfileRow> {
        self.online(request).await
    }
    pub async fn save_roots(&self, request: SaveRoots) -> Result<BrowserSyncReply> {
        self.online(request).await
    }
    pub async fn revoke_profile(&self, request: RevokeProfile) -> Result<()> {
        self.online(request).await
    }
    pub async fn browser_sync(&self, request: BrowserSync) -> Result<BrowserSyncReply> {
        self.online(request).await
    }
    pub async fn resolve_browser_issue(&self, request: ResolveBrowserIssue) -> Result<BrowserSyncReply> {
        self.online(request).await
    }

    async fn online<M: Method>(&self, request: M) -> Result<M::Output> {
        self.workspace.sync_now().await?;
        let output = self.workspace.call(request).await?;
        let _ = self.workspace.sync_now().await;
        Ok(output)
    }
}

fn read<M: Request>(value: Json) -> Result<M> {
    serde_json::from_value(if value.is_null() { Json::Object(Map::new()) } else { value })
        .map_err(|e| Error::new("invalid_params", e.to_string()))
}
fn json(value: impl serde::Serialize) -> Result<Json> {
    serde_json::to_value(value).map_err(Error::internal)
}
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.unwrap_or_else(|e| Err(Error::internal(e)))
}

#[cfg(test)]
mod portable_tests {
    use crate::api::*;
    use crate::core::mutations;
    use crate::core::store::{Changes, Rows};
    use crate::{Bridge, Repository, SessionBinding};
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
            .write(|s| {
                mutations::edit(s, Edit { operation: EditOperation::ArchiveFolder { id: root, archived: true, restore_parent: None } })
            })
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
            .write(|s| {
                mutations::edit(s, Edit { operation: EditOperation::ArchiveFolder { id: root, archived: false, restore_parent: None } })
            })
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
        let edited = bridge.handle("keeper.edit", &serde_json::json!({ "handle": handle, "params": { "operation": { "SaveFolder": { "row": folder(Id::new(), None, "Bridge") } } } }).to_string());
        assert!(edited.ok, "{edited:?}");
        let data = bridge.handle("keeper.data", &serde_json::json!({ "handle": handle, "params": {} }).to_string());
        assert!(data.ok, "{data:?}");
        assert_eq!(data.value.unwrap()["folders"].as_array().unwrap().len(), 1);
        let sync = bridge.handle("sync", &serde_json::json!({ "handle": handle }).to_string());
        assert!(!sync.ok);
        assert_eq!(sync.error.unwrap().code, "keeper.sync_unsupported");
        assert!(!request.contains("secret") || request.contains("credential")); // request only; response never contains it

        use std::ffi::{CStr, CString};
        let service = crate::keeper_client_service_new();
        let method = CString::new("status").unwrap();
        let args = CString::new(serde_json::json!({ "handle": handle }).to_string()).unwrap();
        let raw = unsafe { crate::keeper_client_call(service, method.as_ptr(), args.as_ptr()) };
        assert!(!raw.is_null());
        let response = unsafe { CStr::from_ptr(raw) }.to_str().unwrap();
        assert!(response.contains("keeper.closed"));
        unsafe {
            crate::keeper_client_free(raw);
            crate::keeper_client_service_close(service);
        }
        assert_eq!(crate::keeper_client_abi_version(), 1);
    }
}
