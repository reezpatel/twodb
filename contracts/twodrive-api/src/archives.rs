//! Owner-private, server-created ZIP downloads.
use crate::{Contract, FileLink, Node};

use twodb_contract::prelude::*;

#[method("twodrive.archive.create", public, spaces = "none")]
pub struct CreateArchive {
    pub ids: Vec<Id<Node>>,
    pub name: String,
    pub operation_key: String,
}

#[method("twodrive.archive.get", public, spaces = "none")]
pub struct GetArchive {
    pub archive_id: Id<Archive>,
}

#[method("twodrive.archive.cancel", public, spaces = "none")]
pub struct CancelArchive {
    pub archive_id: Id<Archive>,
}

#[method("twodrive.archive.download", public, spaces = "none")]
pub struct DownloadArchive {
    pub archive_id: Id<Archive>,
}

pub struct Archive;

#[data]
#[serde(rename_all = "snake_case")]
pub enum ArchiveState {
    Queued,
    Running,
    Ready,
    Failed,
    Cancelled,
    Expired,
}

#[data]
pub struct ArchiveInfo {
    pub id: Id<Archive>,
    pub name: String,
    pub state: ArchiveState,
    pub files_done: u64,
    pub files_total: u64,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub created_at: i64,
    pub error: Option<String>,
}

#[job("twodrive.archive.run", retry = 2, minutes = 10)]
pub struct RunArchive {
    pub archive_id: Id<Archive>,
}

impl Returns for CreateArchive {
    type Output = ArchiveInfo;
    type Error = Error;
}
impl Returns for GetArchive {
    type Output = ArchiveInfo;
    type Error = Error;
}
impl Returns for CancelArchive {
    type Output = ArchiveInfo;
    type Error = Error;
}
impl Returns for DownloadArchive {
    type Output = FileLink;
    type Error = Error;
}
