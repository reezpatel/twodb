use crate::Id;

/// Only used to tell ids apart.
#[derive(Debug)]
pub enum User {}
#[derive(Debug)]
pub enum Workspace {}
#[derive(Debug)]
pub enum Space {}
#[derive(Debug)]
pub enum ApiKey {}
#[derive(Debug)]
pub enum Trace {}

pub type UserId = Id<User>;
pub type WorkspaceId = Id<Workspace>;
pub type SpaceId = Id<Space>;
pub type ApiKeyId = Id<ApiKey>;
pub type TraceId = Id<Trace>;

/// Where a call happens and for whom. It follows every call from plugin to plugin.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Scope {
    pub workspace: WorkspaceId,
    /// None for work the server started by itself.
    pub user: Option<UserId>,
    /// The spaces the user selected.
    pub spaces: Vec<SpaceId>,
    /// Finds everything in the log that belongs to one request.
    pub trace: TraceId,
}

/// Who made a call. The kernel fills it in, so it can be trusted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Principal {
    User(UserId),
    ApiKey { key: ApiKeyId, user: UserId },
    /// An AI that acts for a user.
    Agent { plugin: &'static str, user: UserId },
    Plugin(&'static str),
    /// The server itself.
    System,
    /// A narrowly authorized anonymous browser request. There is deliberately no user identity.
    Public,
}
