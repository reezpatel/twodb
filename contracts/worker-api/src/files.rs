use crate::{Contract, WorkerError};
use twodb_contract::prelude::*;

/// Folders in which sessions can be started, the last used first.
#[method("worker.folder.list", public)]
pub struct ListFolders;
impl Returns for ListFolders {
    type Output = Vec<FolderInfo>;
    type Error = Error;
}
#[data]
pub struct FolderInfo {
    pub path: String,
    pub name: String,
    /// It has a repository of git.
    pub git: bool,
    /// It is not there any more.
    pub missing: bool,
}
#[method("worker.folder.add", public)]
pub struct AddFolder {
    pub path: String,
    /// Usually the last part of the path.
    pub name: Option<String>,
}
impl Returns for AddFolder {
    type Output = FolderInfo;
    type Error = WorkerError;
}
/// The folders in a folder, to choose one. Without `path` those of the home folder.
#[method("worker.folder.browse", public)]
pub struct BrowseFolders {
    pub path: Option<String>,
}
impl Returns for BrowseFolders {
    type Output = Browsed;
    type Error = WorkerError;
}
#[data]
pub struct Browsed {
    pub path: String,
    pub parent: Option<String>,
    pub folders: Vec<String>,
}

/// A file of the folder, for showing it.
#[method("worker.files.read", public)]
pub struct ReadFile {
    pub folder: String,
    pub path: String,
}
impl Returns for ReadFile {
    type Output = FileText;
    type Error = WorkerError;
}
#[data]
pub struct FileText {
    /// `None` if it is not text.
    pub text: Option<String>,
    pub size: u64,
    /// It is too long, this is only its start.
    pub cut: bool,
}
/// For a prompt. At most 20 MB. Unused ones are deleted after a day.
#[method("worker.files.upload", public)]
pub struct UploadFile {
    pub name: String,
    /// Such as `image/png`.
    pub kind: String,
    /// Base64.
    pub data: String,
}
impl Returns for UploadFile {
    /// Its id.
    type Output = String;
    type Error = WorkerError;
}

/// What differs from the last commit, with files that git does not know yet.
#[method("worker.git.changes", public)]
pub struct Changes {
    pub folder: String,
}
impl Returns for Changes {
    type Output = ChangeList;
    type Error = WorkerError;
}
#[data]
pub struct ChangeList {
    /// `None` if no branch is checked out.
    pub branch: Option<String>,
    /// How many commits are only here, and only at the other side. `None` if the branch has no other side.
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
    pub files: Vec<ChangedFile>,
    /// There are more.
    pub cut: bool,
}
#[data]
pub struct ChangedFile {
    pub path: String,
    /// Its name before, if it was moved.
    pub from: Option<String>,
    pub state: ChangeState,
    /// Lines. `None` for files that are not text.
    pub added: Option<u32>,
    pub removed: Option<u32>,
}
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ChangeState {
    New,
    Changed,
    Deleted,
    Moved,
    Conflict,
}
/// Both sides of a changed file.
#[method("worker.git.file", public)]
pub struct FileChange {
    pub folder: String,
    pub path: String,
}
impl Returns for FileChange {
    type Output = BothSides;
    type Error = WorkerError;
}
#[data]
pub struct BothSides {
    /// `None`: it did not exist, or is not text, or is too long.
    pub before: Option<String>,
    pub after: Option<String>,
    pub text: bool,
    pub cut: bool,
}
/// Commits exactly these files, whatever else is staged.
#[method("worker.git.commit", public)]
pub struct Commit {
    pub folder: String,
    pub files: Vec<String>,
    pub message: String,
}
impl Returns for Commit {
    /// The id of the commit.
    type Output = String;
    type Error = WorkerError;
}
/// Never with force.
#[method("worker.git.push", public)]
pub struct Push {
    pub folder: String,
}
impl Returns for Push {
    type Output = ();
    type Error = WorkerError;
}
/// Those of a session, with their state if `gh` is installed and signed in.
#[method("worker.git.pull_requests", public)]
pub struct PullRequests {
    pub session: String,
}
impl Returns for PullRequests {
    type Output = Vec<PullRequestInfo>;
    type Error = WorkerError;
}
#[data]
pub struct PullRequestInfo {
    pub url: String,
    pub title: Option<String>,
    /// `open`, `draft`, `merged` or `closed`.
    pub state: Option<String>,
    /// `passed`, `failed` or `running`.
    pub checks: Option<String>,
    /// `approved`, `changes_requested` or `required`.
    pub review: Option<String>,
    pub can_merge: Option<bool>,
    pub comments: Option<u32>,
    /// Why there is no state.
    pub problem: Option<String>,
}
#[method("worker.git.link_pull_request", public)]
pub struct LinkPullRequest {
    pub session: String,
    pub url: String,
    /// `false` removes it from the session.
    pub linked: bool,
}
impl Returns for LinkPullRequest {
    type Output = ();
    type Error = WorkerError;
}

/// The newest first.
#[method("worker.checkpoint.list", public)]
pub struct ListCheckpoints {
    pub folder: String,
}
impl Returns for ListCheckpoints {
    type Output = Vec<CheckpointInfo>;
    type Error = WorkerError;
}
#[data]
pub struct CheckpointInfo {
    pub id: String,
    pub at: i64,
    /// Before which message it was made, or why.
    pub about: String,
    pub session: Option<String>,
    /// Too large to be saved. Going back does not touch them.
    #[serde(default)]
    pub left_out: Vec<String>,
}
#[method("worker.checkpoint.add", public)]
pub struct AddCheckpoint {
    pub folder: String,
    pub about: String,
}
impl Returns for AddCheckpoint {
    type Output = CheckpointInfo;
    type Error = WorkerError;
}
/// What going back would change.
#[method("worker.checkpoint.preview", public)]
pub struct PreviewCheckpoint {
    pub folder: String,
    pub id: String,
}
impl Returns for PreviewCheckpoint {
    type Output = CheckpointPreview;
    type Error = WorkerError;
}
#[data]
pub struct CheckpointPreview {
    pub files: Vec<ChangedFile>,
    /// Worked in this folder since then, so their changes would be undone too.
    pub sessions: Vec<String>,
}
/// Saves the state of now first. Refused while an agent works in the folder.
#[method("worker.checkpoint.restore", public)]
pub struct RestoreCheckpoint {
    pub folder: String,
    pub id: String,
}
impl Returns for RestoreCheckpoint {
    /// The state before.
    type Output = CheckpointInfo;
    type Error = WorkerError;
}
