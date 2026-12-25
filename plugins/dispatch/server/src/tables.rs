//! All of it stays on the server.
use decode_api::WorkerRow;
use dispatch_api::{Contract, Job, JobInfo, JobState};
use twodb_sdk::prelude::*;

#[table(visible = "server")]
pub struct JobRow {
    pub id: Id<Job>,
    #[index]
    pub worker_id: Id<WorkerRow>,
    /// Of the worker, so that they see it too.
    pub owner_id: UserId,
    pub user_id: UserId,
    pub plugin: Option<String>,
    pub command: String,
    pub title: String,
    pub folder: String,
    /// Only the names. The values are in the encrypted store until it is over.
    pub env: Json<Vec<String>>,
    pub state: Json<JobState>,
    #[index]
    pub over: bool,
    /// The worker may have heard of it. From then on only the worker knows whether it runs.
    pub given: bool,
    pub stopping: bool,
    pub created: i64,
    /// Until then it may begin.
    pub until: i64,
    pub started: Option<i64>,
    pub ended: Option<i64>,
    pub size: i64,
    /// Of the input.
    pub inputs: i64,
    pub input_closed: bool,
}
impl JobRow {
    pub fn info(self) -> JobInfo {
        JobInfo {
            id: self.id, worker: self.worker_id, user: self.user_id, plugin: self.plugin, command: self.command, title: self.title, folder: self.folder, env: self.env.0, state: self.state.0,
            created: self.created, started: self.started, ended: self.ended, size: self.size, stopping: self.stopping,
        }
    }
    pub fn may_see(&self, user: UserId) -> bool {
        self.user_id == user || self.owner_id == user
    }
}
#[table(visible = "server")]
pub struct OutputRow {
    pub id: Id<OutputRow>,
    #[index]
    pub job_id: Id<Job>,
    pub at: i64,
    /// `at` and the length.
    pub end: i64,
    pub data: Vec<u8>,
}
#[table(visible = "server")]
pub struct InputRow {
    pub id: Id<InputRow>,
    #[index]
    pub job_id: Id<Job>,
    pub n: i64,
    pub text: String,
    pub end: bool,
}
