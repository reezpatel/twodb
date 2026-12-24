//! Events of the kernel. Every plugin may react to them; they have no user.
use crate::{SpaceId, UserId, contract, event};

contract!("kernel", events = [SpaceCreated, SpaceRenamed, SpaceDeleting, SpaceDeleted, MemberAdded, MemberRemoved]);

#[event("kernel.space.created")]
pub struct SpaceCreated {
    pub space: SpaceId,
}
#[event("kernel.space.renamed")]
pub struct SpaceRenamed {
    pub space: SpaceId,
}
/// The space is hidden already, but its rows are still there until every plugin has handled this.
/// Clean up what the kernel does not know, such as tokens. Rows and files are deleted without it.
#[event("kernel.space.deleting")]
pub struct SpaceDeleting {
    pub space: SpaceId,
}
/// The rows are gone as well.
#[event("kernel.space.deleted")]
pub struct SpaceDeleted {
    pub space: SpaceId,
}
/// Somebody became a member: with an invite, added by the owner, or by creating the workspace.
#[event("kernel.member.added")]
pub struct MemberAdded {
    pub user: UserId,
}
/// Somebody left or was removed. Their rows stay.
#[event("kernel.member.removed")]
pub struct MemberRemoved {
    pub user: UserId,
}

/// Stands for the whole server where a workspace is expected.
#[doc(hidden)]
pub fn server_place() -> crate::WorkspaceId {
    crate::Id::derived("twodb.server", "")
}
