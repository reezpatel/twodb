//! Terminals and background jobs. Both are programs that go on without the app and without the worker.
use crate::{Contract, WorkerError};
use twodb_contract::prelude::*;

#[method("worker.run.list", public)]
pub struct ListRuns {
    /// Only those of this session.
    pub session: Option<String>,
}
impl Returns for ListRuns {
    type Output = Vec<RunInfo>;
    type Error = WorkerError;
}
#[data]
pub struct RunInfo {
    pub id: String,
    pub terminal: bool,
    pub session: Option<String>,
    pub folder: String,
    pub title: String,
    pub command: String,
    pub started: i64,
    pub state: RunState,
}
#[data]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum RunState {
    Running,
    /// `code` is `None` if a signal ended it.
    Ended { at: i64, code: Option<i32> },
    /// The machine was started again, or its holder was lost.
    Lost,
}
#[method("worker.run.start_job", public)]
pub struct StartJob {
    pub session: Option<String>,
    pub folder: String,
    pub command: String,
    pub title: Option<String>,
}
impl Returns for StartJob {
    type Output = RunInfo;
    type Error = WorkerError;
}
#[method("worker.run.open_terminal", public)]
pub struct OpenTerminal {
    pub session: Option<String>,
    pub folder: String,
    pub columns: u16,
    pub rows: u16,
}
impl Returns for OpenTerminal {
    type Output = RunInfo;
    type Error = WorkerError;
}
/// The output after this place, then what comes. Ends after `Over`.
#[method("worker.run.watch", public, stream)]
pub struct WatchRun {
    pub run: String,
    /// How many bytes of its output the app has.
    #[serde(default)]
    pub after: u64,
}
impl Streams for WatchRun {
    type Item = RunPiece;
    type Error = WorkerError;
}
#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RunPiece {
    /// Base64, as it may not be text. `at`: how many bytes came before. If this is more than what the app has, the rest is not kept any more.
    Output { at: u64, data: String },
    /// Another app changed the size.
    Size { columns: u16, rows: u16 },
    Over { state: RunState },
}
/// Text for its input.
#[method("worker.run.write", public)]
pub struct WriteRun {
    pub run: String,
    pub text: String,
    /// Closes its input. Not for terminals.
    #[serde(default)]
    pub end: bool,
}
impl Returns for WriteRun {
    type Output = ();
    type Error = WorkerError;
}
#[method("worker.run.resize", public)]
pub struct ResizeTerminal {
    pub run: String,
    pub columns: u16,
    pub rows: u16,
}
impl Returns for ResizeTerminal {
    type Output = ();
    type Error = WorkerError;
}
/// First kindly, then with force after a few seconds.
#[method("worker.run.stop", public)]
pub struct StopRun {
    pub run: String,
}
impl Returns for StopRun {
    type Output = ();
    type Error = WorkerError;
}
/// With its output. Stops it first.
#[method("worker.run.remove", public)]
pub struct RemoveRun {
    pub run: String,
}
impl Returns for RemoveRun {
    type Output = ();
    type Error = WorkerError;
}
