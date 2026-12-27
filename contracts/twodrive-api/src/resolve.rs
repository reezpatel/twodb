//! Optional framework-facing file resolution. This is intentionally not registered as a
//! browser method: the caller receives only opaque identifiers after a TwoDrive ACL check.

use crate::{Contract, Drive, Node};
use twodb_contract::prelude::*;

/// For other parts of the server: finds the stored file behind a file of a drive, if the user can open it.
#[method("twodrive.resolve_drive_file", public, spaces = "none", tool = false)]
pub struct ResolveDriveFile {
    pub node_id: Id<Node>,
}

#[data]
pub struct DriveFile {
    pub node_id: Id<Node>,
    pub drive_id: Id<Drive>,
    pub file_id: FileId,
    pub name: String,
    pub size: u64,
    pub mime: String,
}

impl Returns for ResolveDriveFile {
    type Output = DriveFile;
    type Error = Error;
}
