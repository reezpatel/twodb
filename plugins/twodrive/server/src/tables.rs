use crate::Contract;
use twodb_sdk::prelude::*;
use twodrive_api::{Drive, Node, PublicLink, Upload};

pub struct Operation;

#[table(visible = "server", index = "kind,state", index = "owner_id,kind")]
pub struct DriveRow {
    pub id: Id<Drive>,
    pub name_key: String,
    /// personal | shared | mount
    pub kind: String,
    pub owner_id: UserId,
    pub name: String,
    /// active | disabling | indexing | unavailable | removed
    pub state: String,
    pub created_by: UserId,
    pub created_at: i64,
    pub updated_at: i64,
}

#[table(
    visible = "server",
    index = "drive_id,parent_id",
    index = "drive_id,updated_at",
    index = "drive_id,trashed_with",
    index = "created_by,state"
)]
pub struct NodeRow {
    pub id: Id<Node>,
    pub drive_id: Id<Drive>,
    /// Null only for the one drive root.
    pub parent_id: Option<Id<Node>>,
    /// root | folder | file
    pub kind: String,
    pub name: String,
    pub name_key: String,
    /// Root nodes are not in a sibling namespace. Other nodes are always name-scoped.
    pub name_scoped: bool,
    pub file_id: Option<FileId>,
    pub pending_file_id: Option<FileId>,
    pub size: i64,
    pub mime: String,
    pub created_by: UserId,
    pub created_at: i64,
    pub updated_by: UserId,
    pub updated_at: i64,
    pub trashed_with: Option<Id<Node>>,
    pub trashed_at: Option<i64>,
    pub trash_parent: Option<Id<Node>>,
    /// pending | ready | failed
    pub state: String,
    /// Reserved for the mount backend. Never returned by an ordinary DTO.
    pub mount_path: Option<String>,
    pub mount_fingerprint: Option<String>,
}

#[table(visible = "server")]
pub struct ShareRow {
    #[id]
    #[index]
    pub node_id: Id<Node>,
    #[id]
    pub user_id: UserId,
    /// view | edit
    pub role: String,
    pub created_by: UserId,
    pub created_at: i64,
}

#[table(visible = "server")]
pub struct PublicLinkRow {
    pub id: Id<PublicLink>,
    /// SHA-256(token); raw bearer tokens are never persisted.
    pub token_hash: Vec<u8>,
    #[index]
    pub node_id: Id<Node>,
    #[index]
    pub created_by: UserId,
    pub drive_id: Id<Drive>,
    pub created_at: i64,
    pub expires_at: Option<i64>,
    pub revoked_at: Option<i64>,
}

#[table(visible = "server")]
pub struct StarRow {
    #[id]
    pub user_id: UserId,
    #[id]
    #[index]
    pub node_id: Id<Node>,
    pub created_at: i64,
}

#[table(visible = "server")]
pub struct RecentRow {
    #[id]
    pub user_id: UserId,
    #[id]
    #[index]
    pub node_id: Id<Node>,
    pub opened_at: i64,
}

#[table(visible = "server", index = "user_id,created_at")]
pub struct OperationRow {
    pub id: Id<Operation>,
    pub user_id: UserId,
    pub method: String,
    pub operation_key: String,
    pub request_hash: String,
    /// Serialized public reply, never a public-link bearer token.
    pub reply: String,
    pub created_at: i64,
}

#[table(visible = "server", index = "user_id,created_at")]
pub struct UploadRow {
    pub id: Id<Upload>,
    #[index]
    pub user_id: UserId,
    pub node_id: Id<Node>,
    /// create | replace
    pub operation: String,
    pub expected_size: i64,
    pub expected_mime: String,
    /// created | ready | cancelled | failed | expired
    pub state: String,
    pub created_at: i64,
    pub expires_at: i64,
    pub updated_at: i64,
    pub error: Option<String>,
    /// Secret-independent operation key, scoped by (user,idempotency key).
    pub operation_key: String,
    pub request_hash: String,
}

pub fn register(r: &mut Registrar<crate::TwoDrive>) {
    r.table::<DriveRow>();
    r.table::<NodeRow>();
    r.table::<ShareRow>();
    r.table::<PublicLinkRow>();
    r.table::<StarRow>();
    r.table::<RecentRow>();
    r.table::<UploadRow>();
    r.table::<OperationRow>();
    // These are invariants, not merely preflight checks. A write through another plugin path or
    // a future concurrent request cannot create a second personal drive or a duplicate live name.
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_personal_name ON twodrive__drive(kind, owner_id, name_key) WHERE kind = 'personal' AND state <> 'removed'");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_personal_one ON twodrive__drive(owner_id, kind) WHERE kind = 'personal' AND state <> 'removed'");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_shared_name ON twodrive__drive(name_key) WHERE kind = 'shared' AND state <> 'removed'");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_root_once ON twodrive__node(drive_id) WHERE parent_id IS NULL");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_sibling_name ON twodrive__node(drive_id, parent_id, name_key) WHERE parent_id IS NOT NULL AND name_scoped = 1");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_public_token ON twodrive__public_link(token_hash)");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_operation_once ON twodrive__operation(user_id, method, operation_key)");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_upload_once ON twodrive__upload(user_id, operation_key)");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_batch_upload_once ON twodrive__batch_upload(batch_id, relative_path)");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_batch_folder_path ON twodrive__batch_folder(batch_id, parent_id, name_key)");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_archive_once ON twodrive__archive(user_id, operation_key)");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_archive_ordinal ON twodrive__archive_entry(archive_id, ordinal)");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_archive_path ON twodrive__archive_entry(archive_id, path)");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_operation_once_v2 ON twodrive__node_operation(user_id, operation_key)");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_public_archive_ordinal ON twodrive__public_archive_entry(archive_id, ordinal)");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_public_archive_path ON twodrive__public_archive_entry(archive_id, path)");
    r.schema("CREATE UNIQUE INDEX IF NOT EXISTS twodrive_mount_path ON twodrive__node(drive_id, mount_path) WHERE mount_path IS NOT NULL AND state <> 'missing'");
}
