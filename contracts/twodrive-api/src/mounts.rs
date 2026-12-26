//! Mount administration and browser DTOs. Raw host paths never appear in these types.
use crate::{Contract, DriveInfo, OperationInfo};
use twodb_contract::prelude::*;

#[data]
#[serde(rename_all = "snake_case")]
pub enum MountMode {
    Ro,
    Rw,
}

#[data]
pub struct MountInfo {
    pub id: Id<Mount>,
    pub drive: DriveInfo,
    pub mode: MountMode,
    pub scan_seconds: u32,
    /// Configured root label, visible only to the mount administrator.
    pub root: Option<String>,
    pub descendant: Option<String>,
    pub last_scan_at: Option<i64>,
    pub can_admin: bool,
    pub error: Option<String>,
}
pub struct Mount;

#[method("twodrive.mounts.list", public, spaces = "none")]
pub struct ListMounts {}
#[method("twodrive.mounts.create", public, only = "super_admin", interactive_only, spaces = "none")]
pub struct CreateMount {
    pub name: String,
    /// A configured root label, not an arbitrary host path.
    pub root: String,
    /// Optional relative folder beneath that approved root. No absolute path or `..`.
    pub descendant: Option<String>,
    pub mode: MountMode,
    pub scan_seconds: u32,
}
#[method("twodrive.mounts.update", public, only = "super_admin", interactive_only, spaces = "none")]
pub struct UpdateMount {
    pub mount_id: Id<Mount>,
    pub name: String,
    pub mode: MountMode,
    pub scan_seconds: u32,
}
#[method("twodrive.mounts.rescan", public, only = "super_admin", interactive_only, spaces = "none")]
pub struct RescanMount {
    pub mount_id: Id<Mount>,
}
#[method("twodrive.mounts.remove", public, only = "super_admin", interactive_only, spaces = "none")]
pub struct RemoveMount {
    pub mount_id: Id<Mount>,
    pub confirmation: String,
}

#[job("twodrive.mounts.scan", retry = 2, minutes = 10)]
pub struct ScanMount {
    pub mount_id: Id<Mount>,
    pub generation: u64,
}

impl Returns for ListMounts {
    type Output = Vec<MountInfo>;
    type Error = Error;
}
impl Returns for CreateMount {
    type Output = MountInfo;
    type Error = Error;
}
impl Returns for UpdateMount {
    type Output = MountInfo;
    type Error = Error;
}
impl Returns for RescanMount {
    type Output = OperationInfo;
    type Error = Error;
}
impl Returns for RemoveMount {
    type Output = ();
    type Error = Error;
}
