#![doc = include_str!("../README.md")]
mod agents;
mod files;
mod hub;
mod runs;
mod sessions;

pub use agents::*;
pub use files::*;
pub use hub::*;
pub use runs::*;
pub use sessions::*;

use twodb_contract::prelude::*;

contract!(
    "worker",
    methods = [
        SignIn, Info, ListAgents, CheckAgent, Commands, Find,
        ListSessions, WatchSessions, CreateSession, OpenSession, Prompt, SendNow, ChangeQueue, Cancel, AnswerQuestion, WakeUp, SetOption,
        Seen, Rename, Archive, DeleteSession, ReadNotes, WriteNotes, ListPokes, AddPoke, ChangePoke, Inspect,
        ListCheckpoints, AddCheckpoint, PreviewCheckpoint, RestoreCheckpoint,
        ListFolders, AddFolder, BrowseFolders, ReadFile, UploadFile, Changes, FileChange, Commit, Push, PullRequests, LinkPullRequest,
        ListRuns, StartJob, OpenTerminal, WatchRun, WriteRun, ResizeTerminal, StopRun, RemoveRun,
        ReadHub, SignInHub, SignOutHub
    ],
);

/// The first message of a connection, unless the header `Authorization` had the key. Until then nothing else is answered.
#[method("worker.sign_in", public)]
pub struct SignIn {
    pub key: String,
    /// The name of the device, to show who wrote or answered something.
    pub device: Option<String>,
}
impl Returns for SignIn {
    type Output = WorkerInfo;
    type Error = Error;
}
/// About this worker.
#[method("worker.info", public)]
pub struct Info;
impl Returns for Info {
    type Output = WorkerInfo;
    type Error = Error;
}
#[data]
pub struct WorkerInfo {
    /// Stays the same as long as its data exists.
    pub id: String,
    pub name: String,
    pub version: String,
    /// `linux` or `macos`.
    pub system: String,
    /// `false`: nothing on it can start a program. Terminals, jobs, commits and other agents are not there.
    pub commands: bool,
    pub home: String,
}
