//! Long-running node operations. Field names match `webapp/twodrive-ui/src/api/twodrive.ts`.
//!
//! Add `mod operations; pub use operations::*;` to `lib.rs` and list every request
//! below in the `contract!` methods list. The server supplies the `Returns` impls.

use crate::{Contract, Drive, Node, Page};
use twodb_contract::prelude::*;

#[method("twodrive.nodes.move", public, spaces = "none")]
pub struct MoveNodes {
    pub ids: Vec<Id<Node>>,
    pub destination_drive_id: Id<Drive>,
    pub destination_parent_id: Option<Id<Node>>,
    pub operation_key: String,
}

#[method("twodrive.nodes.copy", public, spaces = "none")]
pub struct CopyNodes {
    pub ids: Vec<Id<Node>>,
    pub destination_drive_id: Id<Drive>,
    pub destination_parent_id: Option<Id<Node>>,
    pub operation_key: String,
}

#[method("twodrive.operation.get", public, spaces = "none")]
pub struct GetOperation {
    pub operation_id: Id<NodeOperation>,
}

#[method("twodrive.operation.list", public, spaces = "none")]
pub struct ListOperations {
    pub cursor: Option<String>,
    pub limit: Option<u32>,
}

#[method("twodrive.operation.cancel", public, spaces = "none")]
pub struct CancelOperation {
    pub operation_id: Id<NodeOperation>,
}

/// The background-operation id marker. It is not an idempotency `OperationRow` id.
pub struct NodeOperation;

#[data]
#[serde(rename_all = "snake_case")]
pub enum OperationKind {
    Copy,
    Move,
    MountScan,
    Other,
}

#[data]
#[serde(rename_all = "snake_case")]
pub enum OperationState {
    Queued,
    Running,
    Complete,
    Failed,
    Cancelled,
}

#[data]
pub struct OperationInfo {
    pub id: Id<NodeOperation>,
    pub kind: OperationKind,
    pub state: OperationState,
    pub done: u64,
    pub total: u64,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub error: Option<String>,
}

pub type OperationPage = Page<OperationInfo>;

#[job("twodrive.operations.run", retry = 2, minutes = 2)]
pub struct RunNodeOperation {
    pub operation_id: Id<NodeOperation>,
}

impl Returns for MoveNodes {
    type Output = OperationInfo;
    type Error = Error;
}
impl Returns for CopyNodes {
    type Output = OperationInfo;
    type Error = Error;
}
impl Returns for GetOperation {
    type Output = OperationInfo;
    type Error = Error;
}
impl Returns for ListOperations {
    type Output = OperationPage;
    type Error = Error;
}
impl Returns for CancelOperation {
    type Output = OperationInfo;
    type Error = Error;
}
