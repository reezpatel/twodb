//! Public types shared by TwoDrive methods. No row type here is a server table.
use crate::Contract;
use twodb_contract::prelude::*;

/// Id markers; the corresponding rows stay in the server plugin.
pub struct Drive;
pub struct Node;
pub struct Upload;
pub struct PublicLink;

#[data]
#[serde(rename_all = "snake_case")]
pub enum DriveKind {
    Personal,
    Shared,
    Mount,
}

#[data]
#[serde(rename_all = "snake_case")]
pub enum DriveState {
    Active,
    Indexing,
    Unavailable,
    Disabling,
    Removed,
}

#[data]
#[serde(rename_all = "snake_case")]
pub enum NodeKind {
    Root,
    Folder,
    File,
}

#[data]
#[serde(rename_all = "snake_case")]
pub enum AccessRole {
    View,
    Edit,
    Manage,
}

#[data]
#[serde(rename_all = "snake_case")]
pub enum ShareRole {
    View,
    Edit,
}

#[data]
#[serde(rename_all = "snake_case")]
pub enum UploadState {
    Created,
    Ready,
    Cancelled,
    Failed,
    Expired,
}

#[data]
#[serde(rename_all = "snake_case")]
pub enum NodeState {
    Pending,
    Ready,
    Failed,
}

#[data]
pub struct DriveInfo {
    pub id: Id<Drive>,
    pub kind: DriveKind,
    pub name: String,
    pub role: AccessRole,
    pub state: DriveState,
    pub root_id: Id<Node>,
    pub bytes: u64,
    pub files: u64,
    pub read_only: bool,
}

#[data]
pub struct NodeInfo {
    pub id: Id<Node>,
    pub drive_id: Id<Drive>,
    /// The drive root has no parent. Its name is the empty string; use the drive name for display.
    pub parent_id: Option<Id<Node>>,
    pub kind: NodeKind,
    pub name: String,
    pub size: u64,
    pub mime: String,
    pub role: AccessRole,
    pub state: NodeState,
    pub created_at: i64,
    pub updated_at: i64,
    pub trashed_at: Option<i64>,
    pub original_path: Option<String>,
    pub drive_name: Option<String>,
    pub shared: bool,
    pub starred: bool,
    /// Only the uploader receives pending nodes. Others see only ready nodes.
    pub pending: bool,
}

#[data]
pub struct Breadcrumb {
    pub id: Id<Node>,
    pub name: String,
}

#[data]
pub struct NodeDetail {
    pub node: NodeInfo,
    pub path: Vec<Breadcrumb>,
    pub share_count: u64,
    pub public_link_count: u64,
}

#[data]
pub struct Page<T> {
    pub items: Vec<T>,
    pub next: Option<String>,
}

#[data]
pub struct StartInfo {
    pub my_files: DriveInfo,
    pub drives: Vec<DriveInfo>,
    pub mounts_available: bool,
    pub max_page_size: u32,
    pub max_file_bytes: Option<u64>,
    pub upload_concurrency: u32,
    pub can_admin_mounts: bool,
    pub can_recover_drives: bool,
    pub mount_roots: Vec<String>,
}

#[data]
pub struct TransferLink {
    pub upload_id: Id<Upload>,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub expires_at: i64,
}

#[data]
pub struct FileLink {
    pub node_id: Id<Node>,
    pub url: String,
    pub name: String,
    pub size: u64,
    pub mime: String,
    pub expires_at: i64,
}

#[data]
pub struct ShareInfo {
    pub node_id: Id<Node>,
    pub inherited: bool,
    pub source_node_id: Option<Id<Node>>,
    pub user_id: UserId,
    /// The name is returned only to callers who may manage this share.
    pub user_name: String,
    pub role: ShareRole,
    pub created_at: i64,
}

#[data]
pub struct EffectiveShare {
    pub node_id: Id<Node>,
    pub user_id: UserId,
    pub role: AccessRole,
    /// `drive` means personal ownership/shared membership, `self` a grant on this node,
    /// and `ancestor` an inherited grant. This deliberately omits ancestor names.
    pub source: String,
}

#[data]
pub struct EffectiveAccessInfo {
    pub node_id: Id<Node>,
    pub entries: Vec<EffectiveShare>,
}

#[data]
pub struct PublicLinkInfo {
    pub id: Id<PublicLink>,
    pub created_by: UserId,
    pub creator_name: String,
    pub node_id: Id<Node>,
    pub created_at: i64,
    pub expires_at: Option<i64>,
    pub revoked_at: Option<i64>,
}

#[data]
pub struct CreatedPublicLink {
    pub link: PublicLinkInfo,
    /// Raw bearer token. It is never stored and cannot be recovered.
    pub token: String,
    pub url: String,
}

#[data]
pub struct MemberUsage {
    pub user_id: UserId,
    pub display_name: String,
    pub personal_bytes: u64,
    pub personal_files: u64,
}

#[data]
pub struct DriveUsage {
    pub drive_id: Id<Drive>,
    pub kind: DriveKind,
    /// Shared/mount names are workspace-visible. Personal drive names are omitted.
    pub name: Option<String>,
    pub bytes: u64,
    pub files: u64,
}

#[data]
pub struct StorageUsage {
    pub members: Vec<MemberUsage>,
    pub drives: Vec<DriveUsage>,
}

#[data]
#[serde(rename_all = "snake_case")]
pub enum NodeSort {
    Name,
    Size,
    Kind,
    Updated,
}

/// Server-private public archive marker. No public-link token is stored in its job payload.
pub struct PublicArchive;
#[job("twodrive.public.archive", retry = 0, minutes = 30)]
pub struct RunPublicArchive {
    pub archive_id: Id<PublicArchive>,
}

#[data]
pub struct SharesInfo {
    pub items: Vec<ShareInfo>,
    pub can_manage: bool,
}
#[data]
pub struct UsageRow {
    pub id: String,
    pub kind: DriveKind,
    pub name: String,
    pub bytes: u64,
    pub files: u64,
    pub active_bytes: u64,
    pub trash_bytes: u64,
    pub pending_bytes: u64,
    pub manager_name: Option<String>,
    pub state: Option<DriveState>,
}
#[data]
pub struct UsagePage {
    pub items: Vec<UsageRow>,
    pub next: Option<String>,
    pub total_bytes: u64,
    pub total_files: u64,
}
