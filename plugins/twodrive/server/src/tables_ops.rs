//! Server-private state for core operations. This module is self-contained so the parent
//! can add `mod tables_ops; tables_ops::register(r);` without editing `tables.rs`.

use crate::TwoDrive;
use twodb_sdk::prelude::*;
use twodrive_api::Contract;
use twodrive_api::{Archive, Batch, Node, NodeOperation};

#[table(visible = "server", index = "user_id,created_at,id", index = "kind,state")]
pub struct NodeOperationRow {
    pub id: Id<NodeOperation>,
    pub user_id: UserId,
    /// copy | move | mount_scan | other
    pub kind: String,
    /// queued | running | complete | failed | cancelled
    pub state: String,
    pub done: i64,
    pub total: i64,
    pub bytes_done: i64,
    pub bytes_total: i64,
    pub error: Option<String>,
    pub operation_key: String,
    pub request_hash: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// One selected root. Children are discovered under ACL again as copy work proceeds.
#[table(visible = "server", index = "operation_id,state", index = "operation_id,source_id")]
pub struct NodeOperationRootRow {
    #[id]
    pub operation_id: Id<NodeOperation>,
    #[id]
    pub source_id: Id<Node>,
    /// The root's requested destination folder.
    pub destination_id: Id<Node>,
    /// pending | done | skipped
    pub state: String,
    /// Number of pending direct children still to discover.
    pub remaining: i64,
    /// Number of files already copied in this selected root's subtree.
    pub copied_files: i64,
}

/// Durable source→copy mapping for every selected root and discovered descendant.
#[table(visible = "server", index = "operation_id,source_id", index = "operation_id,destination_id")]
pub struct CopyMapRow {
    #[id]
    pub operation_id: Id<NodeOperation>,
    #[id]
    pub source_id: Id<Node>,
    pub destination_id: Id<Node>,
}

/// The queue of selected roots not yet discovered. Children are persisted in `CopyMapRow`.
#[table(visible = "server", index = "operation_id,state")]
pub struct CopyDiscoveryRow {
    #[id]
    pub operation_id: Id<NodeOperation>,
    #[id]
    pub source_id: Id<Node>,
    /// pending | done
    pub state: String,
}

/// A single pending copy unit. `destination_id` already has its fresh id and name.
#[table(visible = "server", index = "operation_id,state", index = "state,operation_id")]
pub struct CopyWorkRow {
    pub id: Id<CopyWork>,
    #[index]
    pub operation_id: Id<NodeOperation>,
    pub source_id: Id<Node>,
    pub destination_id: Id<Node>,
    /// pending | done
    pub state: String,
    pub bytes: i64,
}

pub struct CopyWork;

#[table(visible = "server", index = "user_id,created_at,id")]
pub struct BatchRow {
    pub id: Id<Batch>,
    pub user_id: UserId,
    pub drive_id: Id<twodrive_api::Drive>,
    pub destination_parent_id: Id<Node>,
    pub expected_files: i64,
    pub expected_folders: i64,
    pub expected_bytes: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Every file or folder belongs to exactly one durable batch. Entries are created on the
/// first server request, which means interrupted requests remain visible instead of being
/// invented from browser memory. Replacements are not batch entries.
#[table(visible = "server", index = "batch_id,relative_path", index = "batch_id,state", index = "batch_id,created_at")]
pub struct BatchEntryRow {
    #[id]
    pub batch_id: Id<Batch>,
    #[id]
    pub relative_path: String,
    #[index]
    pub node_id: Id<Node>,
    /// folder | file
    pub kind: String,
    /// pending | uploading | finishing | ready | failed | cancelled
    pub state: String,
    pub bytes_done: i64,
    pub bytes_total: i64,
    pub error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// The only folder reuse permitted by `folder.ensure`. A path in another batch, or an
/// ordinary folder with the same name, can never be silently adopted.
#[table(visible = "server", index = "batch_id,parent_id,name_key")]
pub struct BatchFolderRow {
    #[id]
    pub batch_id: Id<Batch>,
    #[id]
    pub node_id: Id<Node>,
    pub parent_id: Id<Node>,
    pub name_key: String,
    pub created_at: i64,
}

/// An upload link is associated with a batch without changing the parent's `UploadRow`.
/// Parent integration: join this row in upload finish/abort to update batch state.
#[table(visible = "server", index = "batch_id,relative_path")]
pub struct BatchUploadRow {
    pub id: Id<twodrive_api::Upload>,
    pub batch_id: Id<Batch>,
    pub relative_path: String,
}

#[table(visible = "server", index = "user_id,created_at,id", index = "state,updated_at")]
pub struct ArchiveRow {
    pub id: Id<Archive>,
    pub user_id: UserId,
    pub name: String,
    /// queued | running | ready | failed | cancelled | expired
    pub state: String,
    pub files_done: i64,
    pub files_total: i64,
    pub bytes_done: i64,
    pub bytes_total: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub error: Option<String>,
    pub operation_key: String,
    pub request_hash: String,
    /// Private storage reservation owned by this row. No other TwoDrive node refers to it.
    pub file_id: Option<FileId>,
    pub output_size: i64,
    pub expires_at: Option<i64>,
}

/// The bounded immutable archive manifest. Paths are normalized, duplicate-free ZIP paths.
#[table(visible = "server", index = "archive_id,ordinal")]
pub struct ArchiveEntryRow {
    pub id: Id<ArchiveEntry>,
    #[index]
    pub archive_id: Id<Archive>,
    pub ordinal: i64,
    pub source_id: Id<Node>,
    pub path: String,
    pub size: i64,
    /// pending | done | skipped
    pub state: String,
}

pub fn register(r: &mut Registrar<TwoDrive>) {
    r.table::<NodeOperationRow>();
    r.table::<NodeOperationRootRow>();
    r.table::<CopyMapRow>();
    r.table::<CopyDiscoveryRow>();
    r.table::<CopyWorkRow>();
    r.table::<BatchRow>();
    r.table::<BatchEntryRow>();
    r.table::<BatchFolderRow>();
    r.table::<BatchUploadRow>();
    r.table::<ArchiveRow>();
    r.table::<ArchiveEntryRow>();
}

pub struct ArchiveEntry;
