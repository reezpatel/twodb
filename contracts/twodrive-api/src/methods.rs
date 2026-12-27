use crate::*;
use twodb_contract::prelude::*;

macro_rules! gives { ($($t:ty => $o:ty),* $(,)?) => { $(impl Returns for $t { type Output = $o; type Error = Error; })* } }

/// The drives the user can open and what they may do there. Creates their own drive "My Files" if there is none yet.
#[method("twodrive.start", public, spaces = "none")]
pub struct Start {}

/// The drives the user can open, with their size and `root_id`, the folder at the top.
#[method("twodrive.drives.list", public, spaces = "none", tool = "read")]
pub struct ListDrives {
    /// Without one, all.
    pub kind: Option<DriveKind>,
}

/// Creates a shared drive that all members of the workspace can change. The user manages it.
#[method("twodrive.drives.create", public, spaces = "none")]
pub struct CreateSharedDrive {
    pub name: String,
    /// Made by the caller, new for each request. The same request with the same key is done only once.
    pub operation_key: String,
}

/// Renames a shared drive. Only for the one who manages it.
#[method("twodrive.drives.rename", public, spaces = "none")]
pub struct RenameDrive {
    pub drive_id: Id<Drive>,
    pub name: String,
    /// Made by the caller, new for each request. The same request with the same key is done only once.
    pub operation_key: String,
}

/// Deletes a shared drive with everything in it. Cannot be undone. Only for the one who manages it.
#[method("twodrive.drives.delete", public, interactive_only, spaces = "none")]
pub struct DeleteDrive {
    pub drive_id: Id<Drive>,
    /// Must be `true`.
    pub delete_contents: bool,
    /// `DELETE ` and the name of the drive.
    pub confirmation: String,
    /// Made by the caller, new for each request. The same request with the same key is done only once.
    pub operation_key: String,
}
/// Gives a shared drive to another member, who then manages it.
#[method("twodrive.drives.recover", public, only = "workspace_owner", interactive_only, spaces = "none")]
pub struct RecoverDrive {
    pub drive_id: Id<Drive>,
    pub new_manager: UserId,
    pub operation_key: String,
}
/// Gives a shared drive to another member, who then manages it.
#[method("twodrive.admin.drives.recover", public, only = "super_admin", interactive_only, spaces = "none")]
pub struct AdminRecoverDrive {
    pub drive_id: Id<Drive>,
    pub new_manager: UserId,
    pub operation_key: String,
}

/// The files and folders in one folder, or at the top of a drive.
#[method("twodrive.nodes.list", public, spaces = "none", tool = "read")]
pub struct ListNodes {
    /// A folder. Give either this or `drive_id`, not both.
    pub parent_id: Option<Id<Node>>,
    /// From `twodrive.drives.list`: what is at the top of it.
    pub drive_id: Option<Id<Drive>>,
    /// By name if left out.
    pub sort: Option<NodeSort>,
    pub descending: bool,
    /// `next` of the page before.
    pub cursor: Option<String>,
    /// 50 if left out, at most 200.
    pub limit: Option<u32>,
}

/// One file or folder with the folders above it, and how often it is shared.
#[method("twodrive.nodes.get", public, spaces = "none", tool = "read")]
pub struct GetNode {
    pub node_id: Id<Node>,
}

/// Finds files and folders by a part of their name, in all drives the user can open. Does not look inside of files.
#[method("twodrive.nodes.search", public, spaces = "none", tool = "read")]
pub struct SearchNodes {
    pub query: String,
    /// Only in this drive. Not for mounted ones.
    pub drive_id: Option<Id<Drive>>,
    /// When present, only this live folder's current subtree is searched.
    pub subtree_id: Option<Id<Node>>,
    pub kind: Option<NodeKind>,
    /// `next` of the page before.
    pub cursor: Option<String>,
    /// 50 if left out, at most 200.
    pub limit: Option<u32>,
}

/// Files and folders that other members have shared with the user from their own drives.
#[method("twodrive.shared_with_me", public, spaces = "none", tool = "read")]
pub struct SharedWithMe {
    /// `next` of the page before.
    pub cursor: Option<String>,
    /// 50 if left out, at most 200.
    pub limit: Option<u32>,
}
/// Files and folders the user has opened, the last one first.
#[method("twodrive.nodes.recent", public, spaces = "none", tool = "read")]
pub struct ListRecent {
    /// `next` of the page before.
    pub cursor: Option<String>,
    /// 50 if left out, at most 200.
    pub limit: Option<u32>,
}

/// Files and folders with a star of the user, the newest star first.
#[method("twodrive.nodes.starred", public, spaces = "none", tool = "read")]
pub struct ListStarred {
    /// `next` of the page before.
    pub cursor: Option<String>,
    /// 50 if left out, at most 200.
    pub limit: Option<u32>,
}

/// Gives a file or folder a star, or takes it away. Only the user sees it.
#[method("twodrive.nodes.star", public, spaces = "none")]
pub struct SetStar {
    pub node_id: Id<Node>,
    pub starred: bool,
}

/// For apps: notes that the user has opened something, for the list of recent ones.
#[method("twodrive.nodes.open", public, spaces = "none", tool = false)]
pub struct RecordOpen {
    pub node_id: Id<Node>,
}

/// Creates a folder. The name must be free there.
#[method("twodrive.folder.create", public, spaces = "none")]
pub struct CreateFolder {
    /// A folder, or `root_id` of a drive.
    pub parent_id: Id<Node>,
    pub name: String,
    /// Made by the caller, new for each request. The same request with the same key is done only once.
    pub operation_key: String,
}

/// Renames a file or folder. The name must be free in its folder.
#[method("twodrive.node.rename", public, spaces = "none")]
pub struct RenameNode {
    pub node_id: Id<Node>,
    pub name: String,
    /// Made by the caller, new for each request. The same request with the same key is done only once.
    pub operation_key: String,
}

/// Puts files and folders into the trash, with everything in them. `twodrive.nodes.restore` brings them back. Not for mounted
/// drives, which have no trash.
#[method("twodrive.nodes.trash", public, spaces = "none")]
pub struct TrashNodes {
    /// 1 to 100.
    pub node_ids: Vec<Id<Node>>,
    /// Made by the caller, new for each request. The same request with the same key is done only once.
    pub operation_key: String,
}

/// Brings files and folders back from the trash. The ids come from `twodrive.trash.list`.
#[method("twodrive.nodes.restore", public, spaces = "none")]
pub struct RestoreNodes {
    /// 1 to 100.
    pub node_ids: Vec<Id<Node>>,
    /// A folder in the same drive. Without one, where they were, or the top of the drive if that is gone.
    pub destination_id: Option<Id<Node>>,
    /// New names, by id, if the old ones are taken now.
    pub names: Option<std::collections::BTreeMap<Id<Node>, String>>,
    /// Made by the caller, new for each request. The same request with the same key is done only once.
    pub operation_key: String,
}

/// What is in the trash and can be changed by the user, the newest first.
#[method("twodrive.trash.list", public, spaces = "none", tool = "read")]
pub struct ListTrash {
    /// Without one, all drives.
    pub drive_id: Option<Id<Drive>>,
    /// `next` of the page before.
    pub cursor: Option<String>,
    /// 50 if left out, at most 200.
    pub limit: Option<u32>,
}

/// Deletes files and folders in the trash for good, with everything in them, and gives how many. Cannot be undone.
#[method("twodrive.nodes.delete", public, spaces = "none", interactive_only)]
pub struct DeleteNodes {
    /// 1 to 100.
    pub node_ids: Vec<Id<Node>>,
    /// For mounted drives, which have no trash: deletes the files themselves.
    pub mounted_permanent: bool,
    /// Made by the caller, new for each request. The same request with the same key is done only once.
    pub operation_key: String,
}

/// Deletes everything in the trash of a drive for good, and gives how many. Cannot be undone.
#[method("twodrive.trash.empty", public, spaces = "none", interactive_only)]
pub struct EmptyTrash {
    pub drive_id: Id<Drive>,
    /// Made by the caller, new for each request. The same request with the same key is done only once.
    pub operation_key: String,
}

/// For apps: starts sending a new file or new content for one, and gives a link for it. The old content stays until
/// `twodrive.upload.finish`.
#[method("twodrive.upload.start", public, spaces = "none", tool = false)]
pub struct StartUpload {
    pub parent_id: Id<Node>,
    pub name: String,
    /// In bytes. Exactly this many have to be sent.
    pub size: u64,
    pub mime: String,
    pub replace_node_id: Option<Id<Node>>,
    /// Required and must equal `replace_node_id` when replacing content.
    pub confirm_replace: Option<Id<Node>>,
    pub batch_id: Option<Id<Batch>>,
    /// Made by the caller, new for each request. The same request with the same key is done only once.
    pub operation_key: String,
}

/// For apps: makes a file visible after it was sent to the link of `twodrive.upload.start`.
#[method("twodrive.upload.finish", public, spaces = "none", tool = false)]
pub struct FinishUpload {
    pub upload_id: Id<Upload>,
    pub operation_key: String,
}

/// For apps: gives up sending a file.
#[method("twodrive.upload.abort", public, spaces = "none", tool = false)]
pub struct AbortUpload {
    pub upload_id: Id<Upload>,
}

/// Gives a link to download a file. It works for 5 minutes, only for the user.
#[method("twodrive.file.download", public, spaces = "none", tool = "read")]
pub struct DownloadFile {
    pub node_id: Id<Node>,
}

/// Gives a link to look at a picture, video, sound, PDF or text in the browser. It works for 5 minutes, only for the user.
#[method("twodrive.file.preview", public, spaces = "none", tool = "read")]
pub struct PreviewFile {
    pub node_id: Id<Node>,
    /// A smaller version of a picture.
    pub image: Option<ImagePreview>,
}

#[data]
#[serde(rename_all = "snake_case")]
pub enum ImagePreview {
    Small,
    Large,
}

/// With whom a file or folder is shared, also through a folder above it. Only for those who can change it.
#[method("twodrive.shares.list", public, spaces = "none", tool = "read")]
pub struct ListShares {
    pub node_id: Id<Node>,
}

/// Which members can open a file or folder, and what they may do, also through the drive or a folder above it. Only for those
/// who can change it.
#[method("twodrive.shares.effective", public, spaces = "none", tool = "read")]
pub struct ListEffectiveAccess {
    pub node_id: Id<Node>,
}

/// Shares a file or folder with a member, or changes what they may do. For a folder, it counts for everything in it. Not for
/// whole drives or mounted ones.
#[method("twodrive.shares.set", public, spaces = "none")]
pub struct SetShare {
    pub node_id: Id<Node>,
    pub user_id: UserId,
    pub role: ShareRole,
}

/// Stops sharing a file or folder with a member. What they get through a folder above it stays.
#[method("twodrive.shares.remove", public, spaces = "none")]
pub struct RemoveShare {
    pub node_id: Id<Node>,
    pub user_id: UserId,
}

/// The public links to a file or folder, also those that have ended. The links themselves cannot be shown again.
#[method("twodrive.public_links.list", public, spaces = "none", tool = "read")]
pub struct ListPublicLinks {
    pub node_id: Id<Node>,
}

/// Creates a link with which everybody can open a file or folder. It is shown only once.
#[method("twodrive.public_links.create", public, spaces = "none", interactive_only)]
pub struct CreatePublicLink {
    pub node_id: Id<Node>,
    /// In milliseconds since 1970, at most 90 days from now. Without one, it does not end.
    pub expires_at: Option<i64>,
}

/// Ends a public link at once. It cannot be switched on again.
#[method("twodrive.public_links.revoke", public, spaces = "none")]
pub struct RevokePublicLink {
    pub link_id: Id<PublicLink>,
}

/// How many files and bytes each drive of the workspace has. For own drives, only the name of the member is shown.
#[method("twodrive.usage", public, spaces = "none", tool = "read")]
pub struct Usage {}

/// The files and folders at the top of a mounted drive. For those in a folder, use `twodrive.nodes.list`.
#[method("twodrive.mount.nodes", public, spaces = "none", tool = "read")]
pub struct ListMountNodes {
    pub drive_id: Id<Drive>,
    /// Leave it out.
    pub parent_id: Option<Id<Node>>,
    /// `next` of the page before.
    pub cursor: Option<String>,
    /// 50 if left out, at most 200.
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
