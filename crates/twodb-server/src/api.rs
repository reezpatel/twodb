//! The methods of the server itself.
use twodb_contract::{ApiKeyId, prelude::*};
use twodb_identity::{DeviceId, InviteId};

macro_rules! methods {
    ($($(#[$doc:meta])* fn $name:tt $ty:ident { $($(#[$fdoc:meta])* $f:ident: $t:ty),* } -> $out:ty;)*) => {
        contract!("kernel", methods = [$($ty),*]);
        $(
            $(#[$doc])*
            #[method($name, public, spaces = "none")]
            pub struct $ty { $($(#[$fdoc])* pub $f: $t),* }
            impl Returns for $ty {
                type Output = $out;
                type Error = Error;
            }
        )*
    };
}

methods! {
    // With a key. Everything happens in its workspace.

    /// Who I am, and where.
    fn "kernel.me" Me {} -> MeInfo;
    fn "kernel.members" Members {} -> Vec<Member>;
    /// The owner adds somebody who has an account.
    fn "kernel.member.add" AddMember {
        /// The email address or the id.
        who: String
    } -> UserId;
    /// The owner removes somebody, or a member leaves.
    fn "kernel.member.remove" RemoveMember { user: UserId } -> ();
    fn "kernel.plugins" Plugins {} -> Vec<PluginInfo>;
    fn "kernel.spaces" Spaces {} -> Vec<Space>;
    /// For the owner, like all changes to spaces.
    fn "kernel.space.create" CreateSpace { name: String } -> SpaceId;
    fn "kernel.space.rename" RenameSpace { space: SpaceId, name: String } -> ();
    /// What deleting it would delete, to show it first.
    fn "kernel.space.delete_preview" PreviewDeleteSpace { space: SpaceId } -> Vec<LostRows>;
    fn "kernel.space.delete" DeleteSpace { space: SpaceId } -> ();
    fn "kernel.workspace.rename" RenameWorkspace { name: String } -> ();
    /// Makes another member the owner.
    fn "kernel.workspace.hand_over" HandOver { user: UserId } -> ();
    fn "kernel.invite.create" CreateInvite {
        /// 7 if left out, at most 30.
        days: Option<u32>
    } -> NewInvite;
    fn "kernel.invites" Invites {} -> Vec<Invite>;
    fn "kernel.invite.withdraw" WithdrawInvite { invite: InviteId } -> ();
    /// For a script.
    fn "kernel.api_key.create" CreateApiKey {
        name: String,
        /// Without it, the key does not end by itself.
        days: Option<u32>
    } -> NewApiKey;
    fn "kernel.api_keys" ApiKeys {} -> Vec<ApiKey>;
    fn "kernel.api_key.revoke" RevokeApiKey { key: ApiKeyId } -> ();
    /// Where to send a file of a synced table. First save the row with the new file id.
    fn "kernel.file.upload_link" FileUploadLink {
        /// The full name, e.g. `example__item`.
        table: String,
        /// The id of the row; several texts if it has several columns.
        key: Vec<String>,
        file: FileId,
        /// In bytes, exactly.
        size: u64,
        /// E.g. `image/png`.
        kind: String
    } -> UploadLink;
    /// After sending it. `file.not_uploaded` if it has not arrived.
    fn "kernel.file.finish" FileFinish { table: String, key: Vec<String>, file: FileId } -> ();
    /// Works for 5 minutes.
    fn "kernel.file.download_link" FileDownloadLink {
        table: String,
        key: Vec<String>,
        file: FileId,
        /// What it is called when saved.
        name: String,
        /// For a smaller version of an image.
        image: Option<ImageVersion>
    } -> String;
    /// The name of the device that shows this code. Ask the user before allowing it.
    fn "kernel.pairing.preview" PreviewPairing { code: String } -> String;
    fn "kernel.pairing.approve" ApprovePairing { code: String } -> ();
    /// What a website gives the browser to get an address for notifications, as `applicationServerKey`.
    fn "kernel.push.key" PushKey {} -> String;
    /// Notifications of this plugin come to this browser, also when the website is closed. Again each time it is opened, because addresses
    /// change.
    fn "kernel.push.add" AddPush {
        plugin: String,
        /// `endpoint` of the browser's `PushSubscription`.
        address: String,
        /// Its key `p256dh`.
        public: String,
        /// Its key `auth`.
        secret: String
    } -> ();
    fn "kernel.push.remove" RemovePush { plugin: String, address: String } -> ();
    /// Ends the key that is used for this call.
    fn "kernel.sign_out" SignOut {} -> ();

    // With a session.

    fn "kernel.account" Account {} -> AccountInfo;
    fn "kernel.account.rename" RenameAccount { name: String } -> ();
    /// Eight new ones. Earlier ones stop working.
    fn "kernel.account.new_recovery_codes" NewRecoveryCodes {} -> Vec<String>;
    fn "kernel.account.remove_login" RemoveLogin { provider: String, subject: String } -> ();
    /// Ends all keys of a device.
    fn "kernel.account.revoke_device" RevokeDevice { device: DeviceId } -> ();
    fn "kernel.account.set_default_workspace" SetDefaultWorkspace { workspace: WorkspaceId } -> ();
    fn "kernel.account.create_workspace" CreateWorkspace { name: String } -> WorkspaceId;
    /// With all its data. For the owner, and for super admins.
    fn "kernel.account.delete_workspace" DeleteWorkspace { workspace: WorkspaceId } -> ();
    fn "kernel.account.end_session" EndSession {} -> ();

    // With a session of a super admin.

    fn "kernel.admin.users" Users {} -> Vec<User>;
    fn "kernel.admin.set_super_admin" SetSuperAdmin { user: UserId, on: bool } -> ();
    fn "kernel.admin.set_user_disabled" SetUserDisabled { user: UserId, on: bool } -> ();
    fn "kernel.admin.workspaces" Workspaces {} -> Vec<WorkspaceSummary>;
    /// Only while the owner is disabled.
    fn "kernel.admin.replace_owner" ReplaceOwner { workspace: WorkspaceId, user: UserId } -> ();
    /// For all files of the workspace together. Null for the limit of the server.
    fn "kernel.admin.set_file_limit" SetFileLimit { workspace: WorkspaceId, bytes: Option<u64> } -> ();
    fn "kernel.admin.set_plugin" SetPlugin { plugin: String, enabled: bool } -> ();
    /// Jobs that were given up.
    fn "kernel.admin.failed_jobs" FailedJobs { workspace: WorkspaceId } -> Vec<FailedJob>;
    fn "kernel.admin.retry_job" RetryJob { workspace: WorkspaceId, job: i64 } -> ();
    fn "kernel.admin.drop_job" DropJob { workspace: WorkspaceId, job: i64 } -> ();
    /// What was done, the newest first.
    fn "kernel.admin.log" Log {} -> Vec<LogEntry>;
}

// All times are in milliseconds since 1970.

#[data]
pub struct MeInfo {
    pub user: UserId,
    pub name: String,
    pub super_admin: bool,
    pub workspace: WorkspaceId,
    pub workspace_name: String,
    pub is_owner: bool,
}
#[data]
pub struct Member {
    pub user: UserId,
    pub name: String,
    pub joined: i64,
    pub is_owner: bool,
    pub disabled: bool,
}
#[data]
pub struct PluginInfo {
    pub id: String,
    pub version: String,
    pub enabled: bool,
}
#[data]
pub struct Space {
    pub id: SpaceId,
    pub name: String,
}
#[data]
pub struct LostRows {
    pub plugin: String,
    pub table: String,
    pub rows: u64,
}
#[data]
pub struct NewInvite {
    pub id: InviteId,
    pub code: String,
    /// Opens the sign-in page with the code.
    pub link: String,
    pub expires: i64,
}
#[data]
pub struct Invite {
    pub id: InviteId,
    pub by: UserId,
    pub expires: i64,
}
#[data]
pub struct NewApiKey {
    pub id: ApiKeyId,
    /// Shown only once.
    pub key: String,
}
#[data]
pub struct ApiKey {
    pub id: ApiKeyId,
    pub name: String,
    pub created: i64,
    pub expires: Option<i64>,
    /// Correct to 5 minutes.
    pub used: Option<i64>,
}
#[data]
pub struct User {
    pub id: UserId,
    pub name: String,
    pub email: Option<String>,
    pub created: i64,
    pub super_admin: bool,
    pub disabled: bool,
}
#[data]
pub struct AccountInfo {
    pub user: User,
    pub logins: Vec<Login>,
    pub devices: Vec<Device>,
    pub workspaces: Vec<Home>,
    pub recovery_codes: u32,
}
#[data]
pub struct Login {
    /// `passkey`, or the address of the provider.
    pub provider: String,
    pub subject: String,
    pub email: Option<String>,
    pub created: i64,
}
#[data]
pub struct Device {
    pub id: DeviceId,
    pub name: String,
    pub used: Option<i64>,
    pub workspaces: Vec<WorkspaceId>,
}
#[data]
pub struct Home {
    pub id: WorkspaceId,
    pub name: String,
    pub is_owner: bool,
    pub is_default: bool,
}
#[data]
pub struct WorkspaceSummary {
    pub id: WorkspaceId,
    pub name: String,
    pub owner: UserId,
    pub members: u32,
}
#[data]
pub struct FailedJob {
    pub id: i64,
    pub plugin: String,
    pub name: String,
    pub tries: u32,
    pub error: String,
    pub ended: i64,
}
#[data]
pub struct LogEntry {
    pub at: i64,
    /// Nobody for admin commands.
    pub by: Option<UserId>,
    pub what: String,
    pub about: String,
}
#[data]
#[serde(rename_all = "snake_case")]
pub enum ImageVersion {
    /// 320 pixels, for lists.
    Small,
    /// 1600 pixels, for a full screen.
    Large,
}
