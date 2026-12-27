//! Owner-private, server-created ZIP downloads.
use crate::{Contract, FileLink, Node};

use twodb_contract::prelude::*;

/// Starts to pack files and folders into a ZIP file. Ask `twodrive.archive.get` until it is ready, then get it with
/// `twodrive.archive.download`.
#[method("twodrive.archive.create", public, spaces = "none")]
pub struct CreateArchive {
    /// 1 to 100, with at most 10,000 files in all.
    pub ids: Vec<Id<Node>>,
    /// Of the ZIP file.
    pub name: String,
    /// Made by the caller, new for each request. The same request with the same key is done only once.
    pub operation_key: String,
}

/// How far a ZIP file of the user is. It is kept for a day.
#[method("twodrive.archive.get", public, spaces = "none")]
pub struct GetArchive {
    pub archive_id: Id<Archive>,
}

/// Stops packing a ZIP file. Does nothing if it is ready.
#[method("twodrive.archive.cancel", public, spaces = "none")]
pub struct CancelArchive {
    pub archive_id: Id<Archive>,
}

/// Gives a link to download a ZIP file that is ready. It works for 5 minutes.
#[method("twodrive.archive.download", public, spaces = "none", tool = "read")]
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
