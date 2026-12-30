//! Rows available to offline clients. Server-maintained projections are checked separately.
use crate::Contract;
use twodb_contract::prelude::*;

#[table(sync, visible = "members(BoardMemberRow, board_id)", index = "owner_id, place")]
pub struct BoardRow {
    pub id: Id<BoardRow>,
    #[index]
    pub owner_id: UserId,
    /// private, shared. Membership, not this field, grants access.
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub icon: String,
    pub color: String,
    pub place: String,
    pub archived: bool,
    pub created_by: UserId,
    pub created_at: i64,
}

#[table(sync, visible = "members(BoardMemberRow, board_id)", owner = "user_id")]
pub struct BoardMemberRow {
    #[id]
    pub board_id: Id<BoardRow>,
    #[id]
    #[index]
    pub user_id: UserId,
    pub added_by: UserId,
    pub added_at: i64,
}

#[table(sync, visible = "parent(BoardRow, board_id)", index = "board_id, place")]
pub struct BoardSectionRow {
    #[id]
    pub board_id: Id<BoardRow>,
    #[id]
    pub id: Id<BoardSectionRow>,
    pub name: String,
    pub place: String,
    pub archived: bool,
}

#[table(sync, visible = "parent(BoardRow, board_id)", index = "board_id, name")]
pub struct BoardTagRow {
    #[id]
    pub board_id: Id<BoardRow>,
    #[id]
    pub id: Id<BoardTagRow>,
    pub name: String,
    pub color: String,
}

#[table(sync, visible = "parent(BoardRow, board_id)", index = "board_id, section_id, created_at", index = "board_id, archived, created_at")]
pub struct PinRow {
    #[id]
    pub board_id: Id<BoardRow>,
    #[id]
    pub id: Id<PinRow>,
    /// link, note.
    pub kind: String,
    pub url: String,
    pub title: String,
    pub note: String,
    pub section_id: Option<Id<BoardSectionRow>>,
    /// Retired sync wire field. Never a public pin property or an ordering rule.
    #[storage]
    pub place: String,
    /// Set by the server; clients cannot pin as another user.
    pub pinned_by: UserId,
    pub created_at: i64,
    pub archived: bool,
    pub resolved_title: String,
    pub resolved_description: String,
    pub site_name: String,
    pub fetch_state: String,
    pub fetched_at: Option<i64>,
    pub has_favicon: bool,
    pub has_image: bool,
    pub health_state: String,
    pub health_at: Option<i64>,
    pub final_url: String,
}

#[table(sync, visible = "parent(BoardRow, board_id)")]
pub struct PinTagRow {
    #[id]
    pub board_id: Id<BoardRow>,
    #[id]
    pub pin_id: Id<PinRow>,
    #[id]
    pub tag_id: Id<BoardTagRow>,
}

/// A user-supplied file on a pin. Bookmarks deliberately have no attachment rows.
#[table(sync, visible = "members(BoardMemberRow, board_id)", index = "board_id, pin_id, place")]
pub struct PinAttachmentRow {
    pub id: Id<PinAttachmentRow>,
    pub board_id: Id<BoardRow>,
    pub pin_id: Id<PinRow>,
    pub file: FileId,
    pub name: String,
    /// MIME type, for example application/pdf or image/png.
    pub kind: String,
    pub size: i64,
    pub added_by: UserId,
    pub created_at: i64,
    pub place: String,
}

#[table(sync, visible = "owner", owner = "owner_id", index = "owner_id, parent_id, place")]
pub struct BookmarkFolderRow {
    pub id: Id<BookmarkFolderRow>,
    pub owner_id: UserId,
    #[index]
    pub parent_id: Option<Id<BookmarkFolderRow>>,
    pub name: String,
    pub place: String,
    /// manual, chrome, import.
    pub source: String,
    pub created_at: i64,
    pub archived: bool,
    pub previous_parent_id: Option<Id<BookmarkFolderRow>>,
    /// normal, chrome.
    pub deletion_origin: String,
}

#[table(sync, visible = "owner", owner = "owner_id", index = "owner_id, folder_id, place", index = "owner_id, archived, created_at")]
pub struct BookmarkRow {
    pub id: Id<BookmarkRow>,
    pub owner_id: UserId,
    pub folder_id: Option<Id<BookmarkFolderRow>>,
    pub url: String,
    pub title: String,
    pub note: String,
    pub place: String,
    /// manual, chrome, import.
    pub source: String,
    pub created_at: i64,
    pub added_at: i64,
    pub archived: bool,
    pub previous_folder_id: Option<Id<BookmarkFolderRow>>,
    /// normal, chrome.
    pub deletion_origin: String,
    pub resolved_title: String,
    pub resolved_description: String,
    pub site_name: String,
    pub fetch_state: String,
    pub fetched_at: Option<i64>,
    pub has_favicon: bool,
    pub has_image: bool,
    pub health_state: String,
    pub health_at: Option<i64>,
    pub final_url: String,
}

#[table(sync, visible = "owner", owner = "owner_id", index = "owner_id, name")]
pub struct BookmarkTagRow {
    pub id: Id<BookmarkTagRow>,
    pub owner_id: UserId,
    pub name: String,
    pub color: String,
}

#[table(sync, visible = "owner", owner = "owner_id")]
pub struct BookmarkTagLinkRow {
    #[id]
    pub bookmark_id: Id<BookmarkRow>,
    #[id]
    pub tag_id: Id<BookmarkTagRow>,
    pub owner_id: UserId,
}

#[table(sync, visible = "owner", owner = "owner_id", index = "owner_id, paired_at")]
pub struct BrowserProfileRow {
    pub id: Id<BrowserProfileRow>,
    pub owner_id: UserId,
    pub name: String,
    pub installation_id: String,
    /// Public key id, never a credential or token.
    pub credential_id: String,
    pub paired_at: i64,
    pub last_seen_at: Option<i64>,
    pub revoked_at: Option<i64>,
}

#[table(sync, visible = "owner", owner = "owner_id")]
pub struct BrowserRootRow {
    #[id]
    pub profile_id: Id<BrowserProfileRow>,
    #[id]
    pub root_chrome_id: String,
    pub owner_id: UserId,
    pub folder_id: Id<BookmarkFolderRow>,
    pub root_path: String,
    pub enabled: bool,
}

#[table(
    sync,
    visible = "owner",
    owner = "owner_id",
    index = "owner_id, profile_id, parent_chrome_id",
    index = "owner_id, profile_id, row_id"
)]
pub struct BrowserNodeRow {
    #[id]
    pub profile_id: Id<BrowserProfileRow>,
    #[id]
    pub chrome_id: String,
    pub owner_id: UserId,
    /// folder, bookmark.
    pub kind: String,
    pub row_id: String,
    pub parent_chrome_id: Option<String>,
    pub content_hash: String,
    pub position: i64,
    pub present: bool,
    pub tombstoned_at: Option<i64>,
}

#[table(sync, visible = "owner", owner = "owner_id", index = "owner_id, profile_id, state")]
pub struct BrowserIssueRow {
    pub id: Id<BrowserIssueRow>,
    pub owner_id: UserId,
    pub profile_id: Id<BrowserProfileRow>,
    /// conflict, mapping_missing, apply_failed, permission, needs_reconcile.
    pub kind: String,
    pub chrome_id: Option<String>,
    pub row_id: Option<String>,
    pub operation_id: Option<String>,
    pub code: String,
    pub details: String,
    /// open, resolved, dismissed.
    pub state: String,
    pub created_at: i64,
    pub resolved_at: Option<i64>,
}

#[table(sync, visible = "owner", owner = "owner_id")]
pub struct PreferenceRow {
    pub id: Id<PreferenceRow>,
    pub owner_id: UserId,
    pub default_board_id: Option<Id<BoardRow>>,
    pub default_folder_id: Option<Id<BookmarkFolderRow>>,
    pub health_checks: bool,
}
