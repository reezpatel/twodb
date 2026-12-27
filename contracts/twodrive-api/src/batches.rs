//! Durable browser-upload batch and same-batch folder creation requests.
//!
//! Add `mod batches; pub use batches::*;` to `lib.rs` and list these requests in
//! `contract!`. `Batch` is deliberately a separate marker from `Upload`.

use crate::{Contract, Drive, Node, NodeInfo, OperationState, Page};
use twodb_contract::prelude::*;

/// For apps: begins to send many files at once, so that their progress can be shown together.
#[method("twodrive.batch.create", public, spaces = "none", tool = false)]
pub struct CreateBatch {
    pub drive_id: Id<Drive>,
    pub destination_parent_id: Option<Id<Node>>,
    pub expected_files: u64,
    pub expected_folders: u64,
    pub expected_bytes: u64,
}

/// The uploads of many files by the user, the newest first, with their progress.
#[method("twodrive.batch.list", public, spaces = "none", tool = "read")]
pub struct ListBatches {
    /// `next` of the page before.
    pub cursor: Option<String>,
    /// 50 if left out, at most 200.
    pub limit: Option<u32>,
}

/// How far an upload of many files by the user is, file by file.
#[method("twodrive.batch.get", public, spaces = "none", tool = "read")]
pub struct GetBatch {
    pub batch_id: Id<Batch>,
}

/// For apps: gives a folder with this name for an upload of many files, and creates it if needed.
#[method("twodrive.folder.ensure", public, spaces = "none", tool = false)]
pub struct EnsureFolder {
    pub drive_id: Id<Drive>,
    pub parent_id: Option<Id<Node>>,
    pub name: String,
    pub batch_id: Id<Batch>,
    pub operation_key: String,
}

pub struct Batch;

#[data]
#[serde(rename_all = "snake_case")]
pub enum BatchEntryState {
    Pending,
    Uploading,
    Finishing,
    Ready,
    Failed,
    Cancelled,
}

#[data]
pub struct BatchEntry {
    pub relative_path: String,
    pub state: BatchEntryState,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub error: Option<String>,
}

#[data]
pub struct BatchInfo {
    pub id: Id<Batch>,
    pub state: OperationState,
    pub ready: u64,
    pub failed: u64,
    pub pending: u64,
    pub cancelled: u64,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub entries: Vec<BatchEntry>,
}

pub type BatchPage = Page<BatchInfo>;

impl Returns for CreateBatch {
    type Output = BatchInfo;
    type Error = Error;
}
impl Returns for ListBatches {
    type Output = BatchPage;
    type Error = Error;
}
impl Returns for GetBatch {
    type Output = BatchInfo;
    type Error = Error;
}
impl Returns for EnsureFolder {
    type Output = NodeInfo;
    type Error = Error;
}
