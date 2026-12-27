//! Long-running node operations. Field names match `webapp/twodrive-ui/src/api/twodrive.ts`.
//!
//! Add `mod operations; pub use operations::*;` to `lib.rs` and list every request
//! below in the `contract!` methods list. The server supplies the `Returns` impls.

use crate::{Contract, Drive, Node, Page};
use twodb_contract::prelude::*;

/// Moves files and folders into another folder or drive. Usually done at once; with a mounted drive it goes on in the
/// background, see `twodrive.operation.get`.
#[method("twodrive.nodes.move", public, spaces = "none")]
pub struct MoveNodes {
    /// 1 to 100.
    pub ids: Vec<Id<Node>>,
    pub destination_drive_id: Id<Drive>,
    /// A folder in that drive. Without one, the top of it.
    pub destination_parent_id: Option<Id<Node>>,
    /// Made by the caller, new for each request. The same request with the same key is done only once.
    pub operation_key: String,
}

/// Copies files and folders with everything in them into a folder. It goes on in the background: ask `twodrive.operation.get`
/// how far it is.
#[method("twodrive.nodes.copy", public, spaces = "none")]
pub struct CopyNodes {
    /// 1 to 100.
    pub ids: Vec<Id<Node>>,
    pub destination_drive_id: Id<Drive>,
    /// A folder in that drive. Without one, the top of it.
    pub destination_parent_id: Option<Id<Node>>,
    /// Made by the caller, new for each request. The same request with the same key is done only once.
    pub operation_key: String,
}

/// How far a move or copy of the user is, and whether it failed.
#[method("twodrive.operation.get", public, spaces = "none", tool = "read")]
pub struct GetOperation {
    pub operation_id: Id<NodeOperation>,
}

/// Moves and copies of the user, the newest first.
#[method("twodrive.operation.list", public, spaces = "none", tool = "read")]
pub struct ListOperations {
    /// `next` of the page before.
    pub cursor: Option<String>,
    /// 50 if left out, at most 200.
    pub limit: Option<u32>,
}

/// Stops a move or copy that is not done yet. What was copied completely stays.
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
