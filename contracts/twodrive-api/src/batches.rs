//! Durable browser-upload batch and same-batch folder creation requests.
//!
//! Add `mod batches; pub use batches::*;` to `lib.rs` and list these requests in
//! `contract!`. `Batch` is deliberately a separate marker from `Upload`.

use crate::{Contract, Drive, Node, NodeInfo, OperationState, Page};
use twodb_contract::prelude::*;

#[method("twodrive.batch.create", public, spaces = "none")]
pub struct CreateBatch {
    pub drive_id: Id<Drive>,
    pub destination_parent_id: Option<Id<Node>>,
    pub expected_files: u64,
    pub expected_folders: u64,
    pub expected_bytes: u64,
}

#[method("twodrive.batch.list", public, spaces = "none")]
pub struct ListBatches {
    pub cursor: Option<String>,
    pub limit: Option<u32>,
}

#[method("twodrive.batch.get", public, spaces = "none")]
pub struct GetBatch {
    pub batch_id: Id<Batch>,
}

#[method("twodrive.folder.ensure", public, spaces = "none")]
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
