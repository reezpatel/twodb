//! The connection of the worker to a TwoDB server: shared settings, memory, models.
use crate::{Contract, WorkerError};
use twodb_contract::prelude::*;

#[method("worker.hub.state", public)]
pub struct ReadHub;
impl Returns for ReadHub {
    type Output = HubState;
    type Error = WorkerError;
}
#[data]
#[derive(Default)]
pub struct HubState {
    /// `None` if it is not signed in.
    pub home: Option<HubHome>,
    /// A sign-in that waits for the user.
    pub code: Option<HubCode>,
    /// Why the last sign-in did not work, or why the worker is not signed in any more.
    pub problem: Option<String>,
}
#[data]
pub struct HubHome {
    pub server: String,
    pub workspace: WorkspaceId,
    pub workspace_name: String,
    pub user: UserId,
    pub user_name: String,
    /// Its id in the list of workers.
    pub worker: String,
    pub spaces: Vec<HubSpace>,
    /// Everything was up to date at this time.
    pub synced: Option<i64>,
    pub problem: Option<String>,
    /// What of the shared settings does not work here, e.g. an MCP server without its secrets.
    #[serde(default)]
    pub problems: Vec<String>,
}
#[data]
pub struct HubSpace {
    pub id: SpaceId,
    pub name: String,
}
#[data]
pub struct HubCode {
    /// To be typed into an app or website of TwoDB that is signed in.
    pub code: String,
    pub expires: i64,
}
/// Starts to sign in. The code is allowed in the settings of TwoDB, and then `worker.hub.state` has a home.
#[method("worker.hub.sign_in", public)]
pub struct SignInHub {
    /// Such as `app.twodb.io`.
    pub server: String,
}
impl Returns for SignInHub {
    type Output = HubCode;
    type Error = WorkerError;
}
/// Shared settings and memory go from this machine. Sessions stay.
#[method("worker.hub.sign_out", public)]
pub struct SignOutHub;
impl Returns for SignOutHub {
    type Output = ();
    type Error = WorkerError;
}
