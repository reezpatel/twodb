//! Online operations shared by web apps, native clients, extensions and other plugins.
use crate::{Contract, tables::*};
use twodb_contract::prelude::*;

/// The user's boards with members, sections and number of pins, the 20 newest bookmarks, connected browsers and settings.
/// Boards hold pins that a group can share; bookmarks are only the user's own.
#[method("keeper.start", public, spaces = "none", tool = "read")]
pub struct Start {}
impl Returns for Start {
    type Output = Overview;
    type Error = Error;
}
#[data]
pub struct Overview {
    pub boards: Vec<BoardSummary>,
    pub recent_bookmarks: Vec<BookmarkRow>,
    pub profiles: Vec<BrowserProfileRow>,
    pub preference: Option<PreferenceRow>,
    pub open_browser_issues: u32,
}
#[data]
pub struct BoardSummary {
    pub board: BoardRow,
    pub members: Vec<BoardMemberRow>,
    pub sections: Vec<BoardSectionRow>,
    pub pins: u32,
}

/// Creates a board for pins. With other members it is shared, else private.
#[method("keeper.board.create", public, spaces = "none")]
pub struct CreateBoard {
    /// The caller chooses it, so sending it again is safe.
    pub id: Id<BoardRow>,
    pub name: String,
    #[serde(default)]
    pub description: String,
    /// One emoji, or empty for the default board icon.
    #[serde(default)]
    pub icon: String,
    /// private, shared
    pub kind: String,
    /// Others who may see and change it. Empty for a private one.
    pub members: Vec<UserId>,
}
impl Returns for CreateBoard {
    type Output = BoardSummary;
    type Error = Error;
}

/// Replaces the name, description, icon, color and place of a board, or archives it. Archiving also archives its pins, and an
/// archived board cannot be changed here any more. Send all values.
#[method("keeper.board.save", public, spaces = "none")]
pub struct SaveBoard {
    pub id: Id<BoardRow>,
    pub values: BoardValues,
}
impl Returns for SaveBoard {
    type Output = ();
    type Error = Error;
}
#[data]
pub struct BoardValues {
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub icon: String,
    pub color: String,
    pub place: String,
    pub archived: bool,
}

/// Adds people to a board or removes them. The owner cannot be removed.
#[method("keeper.board.members", public, spaces = "none")]
pub struct ChangeBoardMembers {
    pub board: Id<BoardRow>,
    pub add: Vec<UserId>,
    pub remove: Vec<UserId>,
}
impl Returns for ChangeBoardMembers {
    type Output = Vec<BoardMemberRow>;
    type Error = Error;
}

/// Makes another member the owner of a board.
#[method("keeper.board.transfer", public, interactive_only, spaces = "none")]
pub struct TransferBoard {
    pub board: Id<BoardRow>,
    pub expected_owner: UserId,
    pub to: UserId,
    pub remove_old_owner: bool,
}
impl Returns for TransferBoard {
    type Output = BoardSummary;
    type Error = Error;
}

/// Makes a shared board private: all others are removed from it.
#[method("keeper.board.set_private", public, interactive_only, spaces = "none")]
pub struct SetBoardPrivate {
    pub board: Id<BoardRow>,
    pub confirm_members: Vec<UserId>,
}
impl Returns for SetBoardPrivate {
    type Output = BoardSummary;
    type Error = Error;
}

/// Copies a pin to a board, with its tags. With `move`, the old one is archived.
#[method("keeper.pin.to_board", public, spaces = "none")]
pub struct MovePin {
    pub source_board: Id<BoardRow>,
    pub source_pin: Id<PinRow>,
    pub destination_board: Id<BoardRow>,
    /// A new id for the copy, which the caller chooses.
    pub destination_pin: Id<PinRow>,
    pub section: Option<Id<BoardSectionRow>>,
    /// False: only copies it.
    pub r#move: bool,
}
impl Returns for MovePin {
    type Output = PinRow;
    type Error = Error;
}

/// Pins a link to a board. Title and pictures of the page are fetched in the background.
#[method("keeper.pin.add", public, spaces = "none")]
pub struct AddPin {
    pub board: Id<BoardRow>,
    /// The caller chooses it, so sending it again is safe.
    pub id: Id<PinRow>,
    pub url: String,
    /// Empty: the title of the page is shown.
    pub title: String,
    pub note: String,
    pub section: Option<Id<BoardSectionRow>>,
    /// Names. Those that do not exist yet are created.
    pub tags: Vec<String>,
}
impl Returns for AddPin {
    type Output = PinRow;
    type Error = Error;
}

/// Saves a link as a bookmark of the user. Title and pictures of the page are fetched in the background.
#[method("keeper.bookmark.add", public, spaces = "none")]
pub struct AddBookmark {
    /// The caller chooses it, so sending it again is safe.
    pub id: Id<BookmarkRow>,
    /// Empty: in no folder. The ids come from `keeper.data`.
    pub folder: Option<Id<BookmarkFolderRow>>,
    pub url: String,
    /// Empty: the title of the page is shown.
    pub title: String,
    pub note: String,
    /// Names. Those that do not exist yet are created.
    pub tags: Vec<String>,
}
impl Returns for AddBookmark {
    type Output = BookmarkRow;
    type Error = Error;
}

/// Saves the user's settings: default board, default folder and whether links are checked for being dead. Send the whole row:
/// `preference` of `keeper.start`.
#[method("keeper.preference.save", public, spaces = "none")]
pub struct SavePreference {
    pub preference: PreferenceRow,
}
impl Returns for SavePreference {
    type Output = ();
    type Error = Error;
}

/// Lists the user's bookmarks, of all folders or of one.
#[method("keeper.bookmarks", public, spaces = "none", tool = "read")]
pub struct ListBookmarks {
    /// Empty: all of them.
    pub folder: Option<Id<BookmarkFolderRow>>,
    /// Also those in folders below it.
    pub recursive: bool,
    /// Only those with all of these tags.
    pub tags: Vec<Id<BookmarkTagRow>>,
    /// True: only archived ones.
    pub archived: bool,
    /// created (the newest first), title, place, url
    pub sort: String,
    /// `next` of the last page.
    pub after: Option<String>,
    /// At most 100. 0: 50.
    pub count: u32,
}
impl Returns for ListBookmarks {
    type Output = BookmarkPage;
    type Error = Error;
}
#[data]
pub struct BookmarkPage {
    pub bookmarks: Vec<BookmarkRow>,
    pub next: Option<String>,
}

/// Finds bookmarks and pins by their title, address, note and tags. The best matches come first. Archived ones are left out.
#[method("keeper.search", public, spaces = "none", tool = "read")]
pub struct Search {
    pub text: String,
    /// bookmarks, pins, all
    pub scope: String,
    /// Only pins of this board.
    pub board: Option<Id<BoardRow>>,
    /// `next` of the last page.
    pub after: Option<String>,
    /// At most 100. 0: 50.
    pub count: u32,
}
impl Returns for Search {
    type Output = SearchPage;
    type Error = Error;
}
#[data]
pub struct SearchPage {
    pub results: Vec<SearchResult>,
    pub next: Option<String>,
}
#[data]
pub enum SearchResult {
    Bookmark(BookmarkRow),
    Pin(PinInfo),
}
#[data]
pub struct PinInfo {
    pub pin: PinRow,
    pub board_name: String,
    pub tags: Vec<Id<BoardTagRow>>,
}

/// Fetches the title and description of a page on the internet. Saves no bookmark. `state` is `failed` if the page could not be
/// read.
#[method("keeper.link.preview", public, spaces = "none")]
pub struct PreviewLink {
    pub url: String,
}
impl Returns for PreviewLink {
    type Output = MetadataPreview;
    type Error = Error;
}
#[data]
pub struct MetadataPreview {
    pub state: String,
    pub title: String,
    pub description: String,
    pub site_name: String,
    pub final_url: String,
    pub suggested_title: String,
}

/// Fetches the title and pictures of a saved link again, in the background. If they are younger than 30 days, they stay as they
/// are.
#[method("keeper.link.refresh", public, spaces = "none")]
pub struct RefreshLink {
    pub target: LinkTarget,
}
impl Returns for RefreshLink {
    type Output = FetchView;
    type Error = Error;
}
#[data]
pub enum LinkTarget {
    Bookmark { id: Id<BookmarkRow> },
    Pin { board: Id<BoardRow>, id: Id<PinRow> },
}
#[data]
pub struct FetchView {
    pub target: LinkTarget,
    pub state: String,
    pub fetched_at: Option<i64>,
    pub health_state: String,
    pub final_url: String,
}

/// Gives a link to the icon or picture of the page of a bookmark or pin. It works for 5 minutes.
#[method("keeper.asset.url", public, spaces = "none", tool = "read")]
pub struct AssetUrl {
    pub target: LinkTarget,
    /// favicon, og_image
    pub kind: String,
}
impl Returns for AssetUrl {
    type Output = AssetLink;
    type Error = Error;
}
#[data]
pub struct AssetLink {
    pub url: String,
    pub expires_at: i64,
    pub content_hash: String,
}

/// Imports bookmarks from a file. Ask for the result with `keeper.import.status`.
#[method("keeper.import", public, interactive_only, spaces = "none")]
pub struct Import {
    pub id: Id<ImportRow>,
    pub format: String,
    pub name: String,
    pub content: String,
    pub folder: Option<Id<BookmarkFolderRow>>,
    pub duplicates: String,
}
impl Returns for Import {
    type Output = ImportStatus;
    type Error = Error;
}
/// Server-assigned id namespace shared by import and export operations.
pub type ImportRow = Import;
/// How far an import or export of bookmarks is, and what could not be imported.
#[method("keeper.import.status", public, spaces = "none", tool = "read")]
pub struct GetImport {
    pub id: Id<ImportRow>,
}
impl Returns for GetImport {
    type Output = ImportStatus;
    type Error = Error;
}
#[data]
pub struct ImportStatus {
    pub id: Id<ImportRow>,
    pub state: String,
    pub total: u32,
    pub completed: u32,
    pub failed: u32,
    pub summary: ImportSummary,
}
#[data]
#[derive(Default)]
pub struct ImportSummary {
    pub created: u32,
    pub skipped: u32,
    pub failed: u32,
    pub errors: Vec<ImportError>,
}
#[data]
pub struct ImportError {
    pub row: u32,
    pub code: String,
    pub message: String,
}

/// Starts to write the user's bookmarks into a file. When `keeper.import.status` with the same id says `ready`, get it with
/// `keeper.export.download`.
#[method("keeper.export", public, spaces = "none")]
pub struct Export {
    /// The caller chooses it, so sending it again is safe.
    pub id: Id<ImportRow>,
    /// html, json
    pub format: String,
    /// Only this folder. Empty: all bookmarks.
    pub folder: Option<Id<BookmarkFolderRow>>,
    pub include_archived: bool,
}
impl Returns for Export {
    type Output = ImportStatus;
    type Error = Error;
}
/// Gives a link to download the file of `keeper.export`. It works for 5 minutes.
#[method("keeper.export.download", public, spaces = "none", tool = "read")]
pub struct DownloadExport {
    pub id: Id<ImportRow>,
}
impl Returns for DownloadExport {
    type Output = AssetLink;
    type Error = Error;
}

/// For the browser extension: tells the server about this browser.
#[method("keeper.profile.register", public, spaces = "none", tool = false)]
pub struct RegisterProfile {
    pub installation_id: String,
    pub name: String,
    pub credential_id: String,
}
impl Returns for RegisterProfile {
    type Output = BrowserProfileRow;
    type Error = Error;
}

/// For the browser extension: which folders of the browser are kept the same in Keeper.
#[method("keeper.profile.roots", public, spaces = "none", tool = false)]
pub struct SaveRoots {
    pub profile: Id<BrowserProfileRow>,
    pub roots: Vec<RootChoice>,
}
impl Returns for SaveRoots {
    type Output = BrowserSyncReply;
    type Error = Error;
}
#[data]
pub struct RootChoice {
    pub chrome_id: String,
    pub path: String,
    pub enabled: bool,
}

/// Stops keeping the bookmarks of a browser the same here. The bookmarks stay. The ids come from `keeper.start`.
#[method("keeper.profile.revoke", public, spaces = "none")]
pub struct RevokeProfile {
    pub profile: Id<BrowserProfileRow>,
}
impl Returns for RevokeProfile {
    type Output = ();
    type Error = Error;
}

/// For the browser extension: exchanges changes of bookmarks with the server.
#[method("keeper.browser.sync", public, spaces = "none", tool = false)]
pub struct BrowserSync {
    pub profile: Id<BrowserProfileRow>,
    pub batch_id: String,
    pub after_revision: i64,
    pub generation: Option<String>,
    #[serde(default)]
    pub activation: bool,
    #[serde(default)]
    pub request_hash: Option<String>,
    pub changes: Vec<BrowserLocalChange>,
    pub count: u32,
}
impl Returns for BrowserSync {
    type Output = BrowserSyncReply;
    type Error = Error;
}
#[data]
pub struct BrowserLocalChange {
    pub operation_id: String,
    pub operation: String,
    pub node: Option<BrowserNodeValue>,
    pub chrome_id: Option<String>,
    pub parent_chrome_id: Option<String>,
    pub position: Option<i64>,
    pub base_hash: Option<String>,
    #[serde(default)]
    pub descendants: Vec<String>,
    /// Present on the root removal; the complete subtree is validated before deletion.
    #[serde(default)]
    pub removal_manifest: Option<BrowserRemovalManifest>,
    /// One bounded part of a selected-root full snapshot.
    #[serde(default)]
    pub chunk: Option<BrowserSnapshotChunk>,
}
#[data]
pub struct BrowserRemovalManifest {
    pub root_chrome_id: String,
    pub descendants: Vec<BrowserNodeValue>,
    pub complete: bool,
    pub snapshot_hash: String,
}
#[data]
pub struct BrowserSnapshotChunk {
    pub root_chrome_id: String,
    pub index: u32,
    pub count: u32,
    pub total: u32,
    pub nodes: Vec<BrowserNodeValue>,
    pub r#final: bool,
    pub request_hash: String,
}
#[data]
pub struct BrowserNodeValue {
    pub chrome_id: String,
    pub kind: String,
    pub parent_chrome_id: Option<String>,
    pub title: String,
    pub url: Option<String>,
    pub position: i64,
    pub added_at: Option<i64>,
    pub present: bool,
}
#[data]
#[derive(Default)]
pub struct BrowserRemoteChange {
    pub revision: i64,
    pub operation_id: String,
    pub operation: String,
    pub chrome_id: Option<String>,
    pub parent_chrome_id: Option<String>,
    pub position: Option<i64>,
    pub node: Option<BrowserNodeValue>,
    pub keeper_row_id: Option<String>,
}
#[data]
pub struct BrowserSyncReply {
    pub profile: Id<BrowserProfileRow>,
    pub generation: String,
    pub accepted: Vec<BrowserOperationResult>,
    pub changes: Vec<BrowserRemoteChange>,
    pub next_revision: Option<i64>,
    pub head_revision: i64,
    pub reconcile_required: bool,
    pub issues: Vec<BrowserIssueRow>,
}
impl Default for BrowserSyncReply {
    fn default() -> Self {
        Self {
            profile: Id::from_bytes([0; 16]),
            generation: String::new(),
            accepted: vec![],
            changes: vec![],
            next_revision: None,
            head_revision: 0,
            reconcile_required: false,
            issues: vec![],
        }
    }
}

#[data]
pub struct BrowserOperationResult {
    pub operation_id: String,
    pub state: String,
    pub chrome_id: Option<String>,
    pub keeper_row_id: Option<String>,
    pub server_hash: Option<String>,
    pub code: Option<String>,
}

/// Decides about a problem between the bookmarks here and in a browser. The open ones are in `issues` of `keeper.data`.
#[method("keeper.browser.issue.resolve", public, spaces = "none")]
pub struct ResolveBrowserIssue {
    pub id: Id<BrowserIssueRow>,
    /// keep_keeper: the browser gets what is here. keep_chrome, keep_both, retry: the browser sends its bookmarks again.
    /// dismiss: leaves it as it is.
    pub choice: String,
}
impl Returns for ResolveBrowserIssue {
    type Output = BrowserSyncReply;
    type Error = Error;
}

#[event("keeper.pin_added")]
pub struct PinAdded {
    pub board: Id<BoardRow>,
    pub pin: Id<PinRow>,
}
#[event("keeper.bookmark_added")]
pub struct BookmarkAdded {
    pub owner: UserId,
    pub bookmark: Id<BookmarkRow>,
}
#[event("keeper.link_dead")]
pub struct LinkDead {
    pub target: LinkTarget,
    pub checked_at: i64,
}

#[job("keeper.resolve", retry = 4, minutes = 2)]
pub struct ResolveLink {
    pub target: LinkTarget,
    pub requested_at: i64,
}
#[job("keeper.import", retry = 2, minutes = 30)]
pub struct RunImport {
    pub import: Id<ImportRow>,
}
#[job("keeper.export", retry = 2, minutes = 30)]
pub struct RunExport {
    pub import: Id<ImportRow>,
}
#[job("keeper.membership_repair", retry = 3, minutes = 10)]
pub struct RepairMembership {
    pub board: Option<Id<BoardRow>>,
}

/// Everything the user has in Keeper: boards with all pins and tags, folders, bookmarks, tags and browsers. Can be very long;
/// `keeper.bookmarks` and `keeper.search` give less. This is the place to find ids of folders, sections and tags.
#[method("keeper.data", public, spaces = "none", tool = "read")]
pub struct Data {}
impl Returns for Data {
    type Output = KeeperData;
    type Error = Error;
}
#[data]
pub struct KeeperData {
    pub boards: Vec<BoardDetails>,
    pub folders: Vec<BookmarkFolderRow>,
    pub bookmarks: Vec<BookmarkRow>,
    pub tags: Vec<BookmarkTagRow>,
    pub links: Vec<BookmarkTagLinkRow>,
    pub profiles: Vec<BrowserProfileRow>,
    pub roots: Vec<BrowserRootRow>,
    pub nodes: Vec<BrowserNodeRow>,
    pub issues: Vec<BrowserIssueRow>,
    pub preference: Option<PreferenceRow>,
}
#[data]
pub struct BoardDetails {
    pub summary: BoardSummary,
    pub items: Vec<PinRow>,
    pub tags: Vec<BoardTagRow>,
    pub pin_tags: Vec<PinTagRow>,
    #[serde(default)]
    pub attachments: Vec<PinAttachmentRow>,
}
/// One change to a section, pin, folder or bookmark: saves, moves, archives it or brings it back. For saving, send the whole
/// row as `keeper.data` gives it, with the names of all its tags. Only sections, pins and folders can be created here; a
/// bookmark is created with `keeper.bookmark.add`.
#[method("keeper.edit", public, spaces = "none")]
pub struct Edit {
    pub operation: EditOperation,
}
impl Returns for Edit {
    type Output = ();
    type Error = Error;
}
#[data]
pub enum EditOperation {
    SaveSection { row: BoardSectionRow },
    SavePin { pin: PinRow, tags: Vec<String> },
    ArchivePin { board: Id<BoardRow>, pin: Id<PinRow>, archived: bool },
    SaveFolder { row: BookmarkFolderRow },
    ArchiveFolder { id: Id<BookmarkFolderRow>, archived: bool, restore_parent: Option<Id<BookmarkFolderRow>> },
    SaveBookmark { bookmark: BookmarkRow, tags: Vec<String> },
    OrderBookmark { id: Id<BookmarkRow>, folder: Option<Id<BookmarkFolderRow>>, place: String },
    ArchiveBookmark { id: Id<BookmarkRow>, archived: bool, restore_folder: Option<Id<BookmarkFolderRow>> },
}

#[job("keeper.pin.attachments.copy", minutes = 1)]
pub struct CopyPinAttachments {
    pub from: PinAttachmentRow,
    pub to: PinAttachmentRow,
}

/// Adds a file to a pin. Save the row, then use `kernel.file.upload_link` and `kernel.file.finish` for `keeper__pin_attachment`.
#[method("keeper.pin.attachment.add", public, spaces = "none")]
pub struct AttachPinFile {
    pub attachment: PinAttachmentRow,
}
impl Returns for AttachPinFile {
    type Output = PinAttachmentRow;
    type Error = Error;
}

/// Removes one attachment row. Its stored file becomes unreferenced and is cleaned by the shared file lifecycle.
#[method("keeper.pin.attachment.remove", public, spaces = "none")]
pub struct RemovePinAttachment {
    pub board: Id<BoardRow>,
    pub pin: Id<PinRow>,
    pub attachment: Id<PinAttachmentRow>,
}
impl Returns for RemovePinAttachment {
    type Output = ();
    type Error = Error;
}
