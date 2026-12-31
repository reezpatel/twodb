//! Typed offline facade over a real TwoDB workspace.
#![doc = include_str!("../README.md")]
mod share;
mod store;

pub use share::{MAX_FILE_SIZE, MAX_FILES, SavedShare, SharedFile, SharedPin};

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
