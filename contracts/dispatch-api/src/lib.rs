#![doc = include_str!("../README.md")]
// Closed to an AI (`tool = false`): the plugin whose agents may run commands offers them itself, with its own rules.
use decode_api::WorkerRow;
use std::collections::BTreeMap;
use twodb_contract::prelude::*;

contract!("dispatch", methods = [ListMachines, Run, StartJob, ListJobs, GetJob, WatchJob, WriteJob, StopJob, Work, Report, TellLoad], events = [JobEnded], tables = []);

/// What the key of a worker may call here. Never anything that starts a job: agents can reach that key.
pub const WORKER_CALLS: [&str; 3] = ["dispatch.worker.work", "dispatch.worker.report", "dispatch.worker.load"];

/// Only a name for the ids.
#[data]
pub struct Job {}

#[data]
#[derive(Default)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum JobState {
    /// The worker has not started it yet.
    #[default]
    Waiting,
    Running,
    /// No `code`: a signal ended it.
    Ended { code: Option<i32> },
    /// Stopped by somebody, perhaps before it began.
    Stopped,
    /// The worker did not come in time. It was never started.
    Expired,
    /// The worker could not start it.
    Refused { why: String },
    /// Nobody knows how it ended: the machine was started again, or the worker was removed.
    Lost,
}
impl JobState {
    pub fn is_over(&self) -> bool {
        !matches!(self, JobState::Waiting | JobState::Running)
    }
}
#[data]
pub struct JobInfo {
    pub id: Id<Job>,
    pub worker: Id<WorkerRow>,
    pub user: UserId,
    /// Which plugin asked for it, if it was one.
    pub plugin: Option<String>,
    pub command: String,
    pub title: String,
    /// Empty: the home folder.
    pub folder: String,
    /// Names of the variables it got.
    pub env: Vec<String>,
    pub state: JobState,
    pub created: i64,
    pub started: Option<i64>,
    pub ended: Option<i64>,
    /// How many bytes it has written.
    pub size: i64,
    /// Somebody wants it to stop.
    pub stopping: bool,
}
#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum JobPiece {
    /// First, and after each change.
    Job { job: JobInfo },
    /// Bytes in base64. `at` is how many came before; what is missing in between is not kept any more.
    Output { at: i64, data: String },
    /// Nothing is new. It keeps the connection open.
    Still,
}

#[data]
pub struct Load {
    pub cpus: u32,
    /// Of the last minute, as `uptime` says it.
    pub busy: f64,
    pub memory: i64,
    pub memory_used: i64,
    /// Where the home folder is.
    pub disk: i64,
    pub disk_used: i64,
}
#[data]
pub struct Machine {
    pub id: Id<WorkerRow>,
    pub name: String,
    pub user: UserId,
    pub system: String,
    pub version: String,
    /// `false`: it runs no jobs.
    pub commands: bool,
    /// Its worker is connected at this moment.
    pub online: bool,
    pub load: Option<Load>,
    pub seen_at: i64,
}
/// All machines of the workspace that have a worker, whether they are online, and how busy they are.
#[method("dispatch.workers.list", public, spaces = "none", tool = false)]
pub struct ListMachines {}
impl Returns for ListMachines { type Output = Vec<Machine>; type Error = Error; }

#[data]
pub struct NewJob {
    /// Made by the caller. Sent twice, it is started once.
    pub id: Id<Job>,
    pub worker: Id<WorkerRow>,
    /// For `bash -lc`.
    pub command: String,
    pub title: Option<String>,
    /// Without one, the home folder of the worker.
    pub folder: Option<String>,
    /// Also for secrets. They are neither shown nor logged.
    pub env: BTreeMap<String, String>,
    /// How many seconds it waits for a worker that is offline. A day, if not given.
    pub wait: Option<u32>,
}
/// Runs a command on a machine and gives back at once. Ask with `dispatch.job.get` how it goes.
#[method("dispatch.job.start", public, spaces = "none", tool = false)]
pub struct StartJob { pub job: NewJob }
impl Returns for StartJob { type Output = JobInfo; type Error = Error; }
/// Starts a job and gives what [`WatchJob`] gives. If the caller goes away, the job is stopped.
#[method("dispatch.run", public, stream, spaces = "none", tool = false)]
pub struct Run { pub job: NewJob }
impl Streams for Run { type Item = JobPiece; type Error = Error; }

/// Newest first, at most 100.
#[method("dispatch.job.list", public, spaces = "none", tool = false)]
pub struct ListJobs {
    pub worker: Option<Id<WorkerRow>>,
    /// Those older than this one.
    pub before: Option<Id<Job>>,
}
impl Returns for ListJobs { type Output = Vec<JobInfo>; type Error = Error; }
/// One job with its state, without its output. Only for who started it and the owner of the machine.
#[method("dispatch.job.get", public, spaces = "none", tool = false)]
pub struct GetJob { pub id: Id<Job> }
impl Returns for GetJob { type Output = JobInfo; type Error = Error; }
/// All output from a place on, and what comes, until it is over.
#[method("dispatch.job.watch", public, stream, spaces = "none", tool = false)]
pub struct WatchJob { pub id: Id<Job>, pub after: i64 }
impl Streams for WatchJob { type Item = JobPiece; type Error = Error; }
/// For its standard input. `end` closes it.
#[method("dispatch.job.input", public, spaces = "none", tool = false)]
pub struct WriteJob { pub id: Id<Job>, pub text: String, pub end: bool }
impl Returns for WriteJob { type Output = (); type Error = Error; }
/// Stops a job, or keeps it from starting. If it is over, nothing happens.
#[method("dispatch.job.stop", public, spaces = "none", tool = false)]
pub struct StopJob { pub id: Id<Job> }
impl Returns for StopJob { type Output = JobInfo; type Error = Error; }

/// A job is over, however it ended. Everything else about it is only for those who may see it.
#[event("dispatch.job_ended")]
pub struct JobEnded { pub id: Id<Job>, /** Which plugin asked for it, if it was one */ pub plugin: Option<String> }

// ---- for workers ----

/// Kept open by the worker. First comes everything that is not over, also what it has already.
#[method("dispatch.worker.work", public, stream, spaces = "none", tool = false)]
pub struct Work {}
impl Streams for Work { type Item = Order; type Error = Error; }
#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Order {
    Job {
        id: Id<Job>,
        command: String,
        title: String,
        folder: String,
        env: BTreeMap<String, String>,
        /// So much of its output is here.
        have: i64,
        /// Too late to start it. The worker only tells what became of it.
        late: bool,
    },
    /// `n` counts from 1 for each job.
    Input { id: Id<Job>, n: i64, text: String, end: bool },
    Stop { id: Id<Job> },
    Still,
}
/// Can be sent again after a lost connection.
#[method("dispatch.worker.report", public, spaces = "none", tool = false)]
pub struct Report {
    pub id: Id<Job>,
    /// How many bytes came before `data`, which is base64.
    pub at: i64,
    pub data: String,
    pub state: Option<JobState>,
}
/// How much of the output is here now.
impl Returns for Report { type Output = i64; type Error = Error; }
/// The worker tells how busy its machine is.
#[method("dispatch.worker.load", public, spaces = "none", tool = false)]
pub struct TellLoad { pub load: Load }
impl Returns for TellLoad { type Output = (); type Error = Error; }
