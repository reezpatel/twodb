#![doc = include_str!("../README.md")]
mod agents;
mod editor;
mod files;
mod hub;
mod runs;
mod sessions;

pub use agents::*;
pub use editor::*;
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
        Seen, Rename, SetTag, Archive, DeleteSession, ReadNotes, WriteNotes, ListPokes, AddPoke, ChangePoke, Inspect, ReadQuota,
        ListCheckpoints, AddCheckpoint, PreviewCheckpoint, RestoreCheckpoint,
        ListFolders, AddFolder, BrowseFolders, ReadFile, UploadFile, Changes, FileChange, Commit, Push, PullRequests, LinkPullRequest,
        ListRuns, StartJob, OpenTerminal, WatchRun, WriteRun, ResizeTerminal, StopRun, RemoveRun, PrepareEditor, OpenEditor,
        ReadHub, SignInHub, SignOutHub
    ],
);

/// The first message of a connection, unless the header `Authorization` had the key. Until then nothing else is answered.
#[method("worker.sign_in", public)]
pub struct SignIn {
    /// On the same machine, that of the worker (`twodb-worker key`). From elsewhere, the one from the last [`SignedIn`]: alone it only
    /// counts while the worker cannot reach the hub, or for a few minutes after the last ticket.
    pub key: Option<String>,
    /// From elsewhere: from `decode.ticket.create`, with which the hub tells the worker who this is. An open connection has to send
    /// another one every few minutes, as the device may have been removed meanwhile.
    pub ticket: Option<String>,
    /// With a ticket: gives a key for the next time.
    #[serde(default)]
    pub keep: bool,
    /// The name of the device, to show who wrote or answered something.
    pub device: Option<String>,
}
impl Returns for SignIn {
    type Output = SignedIn;
    type Error = Error;
}
#[data]
pub struct SignedIn {
    pub worker: WorkerInfo,
    /// Only for this device and this worker, if it was asked for and the old one does not count any more. It lasts 30 days after the
    /// last ticket.
    pub key: Option<String>,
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
