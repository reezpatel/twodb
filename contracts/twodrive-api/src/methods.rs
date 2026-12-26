use crate::*;
use twodb_contract::prelude::*;

macro_rules! gives { ($($t:ty => $o:ty),* $(,)?) => { $(impl Returns for $t { type Output = $o; type Error = Error; })* } }

/// Lazily creates the caller's private My Files drive and returns only drives they may access.
#[method("twodrive.start", public, spaces = "none")]
pub struct Start {}

#[method("twodrive.drives.list", public, spaces = "none")]
pub struct ListDrives {
    pub kind: Option<DriveKind>,
}

#[method("twodrive.drives.create", public, spaces = "none")]
pub struct CreateSharedDrive {
    pub name: String,
    pub operation_key: String,
}

#[method("twodrive.drives.rename", public, spaces = "none")]
pub struct RenameDrive {
    pub drive_id: Id<Drive>,
    pub name: String,
    pub operation_key: String,
}

#[method("twodrive.drives.delete", public, interactive_only, spaces = "none")]
pub struct DeleteDrive {
    pub drive_id: Id<Drive>,
    pub delete_contents: bool,
    pub confirmation: String,
    pub operation_key: String,
}
#[method("twodrive.drives.recover", public, only = "workspace_owner", interactive_only, spaces = "none")]
pub struct RecoverDrive {
    pub drive_id: Id<Drive>,
    pub new_manager: UserId,
    pub operation_key: String,
}
#[method("twodrive.admin.drives.recover", public, only = "super_admin", interactive_only, spaces = "none")]
pub struct AdminRecoverDrive {
    pub drive_id: Id<Drive>,
    pub new_manager: UserId,
    pub operation_key: String,
}

#[method("twodrive.nodes.list", public, spaces = "none")]
pub struct ListNodes {
    /// Exactly one of `parent_id` or `drive_id` is required; a drive lists its root's children.
    pub parent_id: Option<Id<Node>>,
    pub drive_id: Option<Id<Drive>>,
    pub sort: Option<NodeSort>,
    pub descending: bool,
    pub cursor: Option<String>,
    pub limit: Option<u32>,
}

#[method("twodrive.nodes.get", public, spaces = "none")]
pub struct GetNode {
    pub node_id: Id<Node>,
}

#[method("twodrive.nodes.search", public, spaces = "none")]
pub struct SearchNodes {
    pub query: String,
    pub drive_id: Option<Id<Drive>>,
    /// When present, only this live folder's current subtree is searched.
    pub subtree_id: Option<Id<Node>>,
    pub kind: Option<NodeKind>,
    pub cursor: Option<String>,
    pub limit: Option<u32>,
}

#[method("twodrive.shared_with_me", public, spaces = "none")]
pub struct SharedWithMe {
    pub cursor: Option<String>,
    pub limit: Option<u32>,
}
#[method("twodrive.nodes.recent", public, spaces = "none")]
pub struct ListRecent {
    pub cursor: Option<String>,
    pub limit: Option<u32>,
}

#[method("twodrive.nodes.starred", public, spaces = "none")]
pub struct ListStarred {
    pub cursor: Option<String>,
    pub limit: Option<u32>,
}

#[method("twodrive.nodes.star", public, spaces = "none")]
pub struct SetStar {
    pub node_id: Id<Node>,
    pub starred: bool,
}

#[method("twodrive.nodes.open", public, spaces = "none")]
pub struct RecordOpen {
    pub node_id: Id<Node>,
}

#[method("twodrive.folder.create", public, spaces = "none")]
pub struct CreateFolder {
    pub parent_id: Id<Node>,
    pub name: String,
    pub operation_key: String,
}

#[method("twodrive.node.rename", public, spaces = "none")]
pub struct RenameNode {
    pub node_id: Id<Node>,
    pub name: String,
    pub operation_key: String,
}

#[method("twodrive.nodes.trash", public, spaces = "none")]
pub struct TrashNodes {
    pub node_ids: Vec<Id<Node>>,
    pub operation_key: String,
}

#[method("twodrive.nodes.restore", public, spaces = "none")]
pub struct RestoreNodes {
    pub node_ids: Vec<Id<Node>>,
    /// Optional live same-drive destination. Every selected trash root must belong to that drive.
    pub destination_id: Option<Id<Node>>,
    pub names: Option<std::collections::BTreeMap<Id<Node>, String>>,
    pub operation_key: String,
}

#[method("twodrive.trash.list", public, spaces = "none")]
pub struct ListTrash {
    pub drive_id: Option<Id<Drive>>,
    pub cursor: Option<String>,
    pub limit: Option<u32>,
}

/// Permanently deletes selected trash roots and their complete trash subtrees.
#[method("twodrive.nodes.delete", public, spaces = "none", interactive_only)]
pub struct DeleteNodes {
    pub node_ids: Vec<Id<Node>>,
    pub mounted_permanent: bool,
    pub operation_key: String,
}

#[method("twodrive.trash.empty", public, spaces = "none", interactive_only)]
pub struct EmptyTrash {
    pub drive_id: Id<Drive>,
    pub operation_key: String,
}

/// Creates a new pending file. Replacement is explicit and leaves current content live until finish.
#[method("twodrive.upload.start", public, spaces = "none")]
pub struct StartUpload {
    pub parent_id: Id<Node>,
    pub name: String,
    pub size: u64,
    pub mime: String,
    pub replace_node_id: Option<Id<Node>>,
    /// Required and must equal `replace_node_id` when replacing content.
    pub confirm_replace: Option<Id<Node>>,
    pub batch_id: Option<Id<Batch>>,
    pub operation_key: String,
}

#[method("twodrive.upload.finish", public, spaces = "none")]
pub struct FinishUpload {
    pub upload_id: Id<Upload>,
    pub operation_key: String,
}

#[method("twodrive.upload.abort", public, spaces = "none")]
pub struct AbortUpload {
    pub upload_id: Id<Upload>,
}

#[method("twodrive.file.download", public, spaces = "none")]
pub struct DownloadFile {
    pub node_id: Id<Node>,
}

#[method("twodrive.file.preview", public, spaces = "none")]
pub struct PreviewFile {
    pub node_id: Id<Node>,
    pub image: Option<ImagePreview>,
}

#[data]
#[serde(rename_all = "snake_case")]
pub enum ImagePreview {
    Small,
    Large,
}

#[method("twodrive.shares.list", public, spaces = "none")]
pub struct ListShares {
    pub node_id: Id<Node>,
}

#[method("twodrive.shares.effective", public, spaces = "none")]
pub struct ListEffectiveAccess {
    pub node_id: Id<Node>,
}

/// Upserts a grant. Ancestor grants immediately affect the current subtree.
#[method("twodrive.shares.set", public, spaces = "none")]
pub struct SetShare {
    pub node_id: Id<Node>,
    pub user_id: UserId,
    pub role: ShareRole,
}

#[method("twodrive.shares.remove", public, spaces = "none")]
pub struct RemoveShare {
    pub node_id: Id<Node>,
    pub user_id: UserId,
}

#[method("twodrive.public_links.list", public, spaces = "none")]
pub struct ListPublicLinks {
    pub node_id: Id<Node>,
}

#[method("twodrive.public_links.create", public, spaces = "none", interactive_only)]
pub struct CreatePublicLink {
    pub node_id: Id<Node>,
    pub expires_at: Option<i64>,
}

#[method("twodrive.public_links.revoke", public, spaces = "none")]
pub struct RevokePublicLink {
    pub link_id: Id<PublicLink>,
}

/// Workspace-visible aggregate counts. Personal names and private node metadata are never included.
#[method("twodrive.usage", public, spaces = "none")]
pub struct Usage {}

/// Temporary explicit boundary until the framework's generic mount backend is available.
#[method("twodrive.mount.nodes", public, spaces = "none")]
pub struct ListMountNodes {
    pub drive_id: Id<Drive>,
    pub parent_id: Option<Id<Node>>,
    pub cursor: Option<String>,
    pub limit: Option<u32>,
}

gives!(
    Start => StartInfo,
    ListDrives => Vec<DriveInfo>, CreateSharedDrive => DriveInfo, RenameDrive => DriveInfo, DeleteDrive => (), RecoverDrive => DriveInfo, AdminRecoverDrive => DriveInfo, SharedWithMe => Page<NodeInfo>,
    ListNodes => Page<NodeInfo>, GetNode => NodeDetail, SearchNodes => Page<NodeInfo>,
    ListRecent => Page<NodeInfo>, ListStarred => Page<NodeInfo>, SetStar => (), RecordOpen => (),
    CreateFolder => NodeInfo, RenameNode => NodeInfo,
    TrashNodes => (), RestoreNodes => (), ListTrash => Page<NodeInfo>, DeleteNodes => u64, EmptyTrash => u64,
    StartUpload => TransferLink, FinishUpload => NodeInfo, AbortUpload => UploadState,
    DownloadFile => FileLink, PreviewFile => FileLink,
    ListShares => SharesInfo, ListEffectiveAccess => EffectiveAccessInfo,
    SetShare => ShareInfo, RemoveShare => (),
    ListPublicLinks => Vec<PublicLinkInfo>, CreatePublicLink => CreatedPublicLink, RevokePublicLink => (),
    Usage => UsagePage, ListMountNodes => Page<NodeInfo>
);
