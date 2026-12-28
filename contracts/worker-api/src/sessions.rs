use crate::Contract;
use serde_json::Value;
use twodb_contract::prelude::*;

/// Without archived ones, the last used first.
#[method("worker.session.list", public)]
pub struct ListSessions {
    #[serde(default)]
    pub archived: bool,
}
impl Returns for ListSessions {
    type Output = Vec<SessionInfo>;
    type Error = Error;
}
/// First all sessions, then each that changes.
#[method("worker.session.watch", public, stream)]
pub struct WatchSessions;
impl Streams for WatchSessions {
    type Item = SessionNews;
    type Error = Error;
}
#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SessionNews {
    /// Replaces everything known before.
    All { sessions: Vec<SessionInfo> },
    Changed { session: SessionInfo },
    Deleted { id: String },
}

#[data]
pub struct SessionInfo {
    pub id: String,
    /// Of a sub-agent: the session that started it.
    pub parent: Option<String>,
    pub agent: String,
    pub folder: String,
    pub title: String,
    pub status: Status,
    /// What it does now, the question, or why it failed.
    pub about: Option<String>,
    /// When it goes on by itself: the end of a sleep, or of the pause before the model is asked again.
    pub until: Option<i64>,
    /// The model did not answer, or broke off, and is asked again. Missing from older workers.
    #[serde(default)]
    pub retrying: bool,
    /// Given by the user, to keep order. Missing from older workers, which cannot keep one.
    #[serde(default)]
    pub tag: Option<Tag>,
    pub created: i64,
    pub used: i64,
    /// The last number in the log.
    pub last: u64,
    /// The last number that the user saw, on any device.
    pub seen: u64,
    pub archived: bool,
    /// Messages that wait until the agent is free.
    pub queue: Vec<Queued>,
    pub options: Vec<OptionInfo>,
    pub context: Option<ContextUse>,
    pub pokes: u32,
    pub next_poke: Option<i64>,
    pub jobs: u32,
}
/// It says nothing about what the agent does.
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Tag {
    Progress,
    Review,
    Hold,
    Done,
    Attention,
}
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    /// No message yet.
    New,
    Working,
    /// For an answer.
    Waiting,
    Sleeping,
    Done,
    Failed,
    Stopped,
}
#[data]
pub struct ContextUse {
    pub used: u64,
    pub size: u64,
    /// In dollars, if the agent tells it.
    pub cost: Option<f64>,
}
/// Something to choose for a session, e.g. the model.
#[data]
pub struct OptionInfo {
    pub id: String,
    pub name: String,
    /// `model`, `thinking`, `mode` or another one.
    pub category: Option<String>,
    pub value: String,
    pub choices: Vec<ChoiceInfo>,
}
#[data]
pub struct ChoiceInfo {
    pub value: String,
    pub name: String,
    /// Of a model: how much it can read, in tokens, if its agent tells it.
    #[serde(default)]
    pub context: Option<u64>,
    /// Of a model: it can think before it answers.
    #[serde(default)]
    pub thinks: bool,
}
impl ChoiceInfo {
    pub fn new(value: impl Into<String>, name: impl Into<String>) -> Self {
        ChoiceInfo { value: value.into(), name: name.into(), context: None, thinks: false }
    }
}

#[method("worker.session.create", public)]
pub struct CreateSession {
    pub agent: String,
    pub folder: String,
    /// Chosen before the first message: id of the option and value.
    #[serde(default)]
    pub options: Vec<(String, String)>,
    /// Of the folder, if it is new in the list of TwoDB. Without one it comes into the first. It decides which skills, servers and
    /// sub-agents count.
    #[serde(default)]
    pub space: Option<SpaceId>,
}
impl Returns for CreateSession {
    type Output = SessionInfo;
    type Error = WorkerError;
}

/// Everything in the log after `after`, then what comes.
#[method("worker.session.open", public, stream)]
pub struct OpenSession {
    pub session: String,
    /// The last number that the app has, 0 for none.
    #[serde(default)]
    pub after: u64,
    /// At most so many old ones, the newest.
    pub most: Option<u32>,
}
impl Streams for OpenSession {
    type Item = OpenPiece;
    type Error = WorkerError;
}
#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum OpenPiece {
    /// In their order. `first`: older ones exist if this is more than `after` + 1.
    Log { first: u64, entries: Vec<LogEntry> },
    /// Everything old was sent.
    Ready,
    /// To be added to what is shown for this message or call. Gone as soon as an entry with the same `of` comes.
    Live { of: String, thinking: bool, text: String },
    /// What was shown live for these is void: the model is asked again.
    Void { of: Vec<String> },
}
#[data]
pub struct LogEntry {
    pub n: u64,
    pub at: i64,
    pub item: LogItem,
}
#[data]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LogItem {
    User { parts: Vec<PromptPart>, from: Sender },
    /// Text of the agent. `of` is the id of its message.
    Text { of: String, text: String },
    Thinking { of: String, text: String },
    /// The latest state of a call. One with the same `call` replaces it.
    Tool(ToolCall),
    Plan { steps: Vec<PlanStep> },
    Question(QuestionCard),
    /// `by`: who answered, e.g. the name of the device.
    Answered { question: String, answers: Vec<Answered>, by: Option<String> },
    /// A sub-agent was started. It is a session of its own.
    Child { session: String, title: String, call: Option<String> },
    /// The conversation was shortened for the model. The log keeps everything.
    Shortened,
    /// From the worker or agent, not a part of the conversation.
    Note { text: String, warning: bool },
    PullRequest { url: String, linked: bool },
    /// The turn is over.
    End { status: Status, why: Option<String> },
    /// From a newer version.
    #[serde(other)]
    Unknown,
}
#[data]
#[serde(tag = "from", rename_all = "snake_case")]
pub enum Sender {
    Person { device: Option<String> },
    Poke { id: String },
    Parent,
}
#[data]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PromptPart {
    Text { text: String },
    /// `lines`: the first and the last one, counted from 1.
    File { path: String, lines: Option<(u32, u32)> },
    /// All changes in git.
    Diff,
    /// Uploaded before with `worker.files.upload`.
    Upload { id: String, name: String, kind: String },
}
#[data]
pub struct ToolCall {
    pub call: String,
    pub title: String,
    /// `read`, `edit`, `delete`, `move`, `search`, `execute`, `think`, `fetch` or `other`.
    pub kind: String,
    pub state: ToolState,
    pub files: Vec<String>,
    pub input: Option<Json<Value>>,
    pub content: Vec<ToolContent>,
}
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ToolState {
    Pending,
    Running,
    Done,
    Failed,
}
#[data]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ToolContent {
    Text { text: String },
    /// `before` is `None` for a new file.
    Diff { path: String, before: Option<String>, after: String },
    /// Base64.
    Image { kind: String, data: String },
}
#[data]
pub struct PlanStep {
    pub text: String,
    /// `pending`, `in_progress` or `completed`.
    pub state: String,
}
#[data]
pub struct QuestionCard {
    pub question: String,
    pub text: String,
    pub fields: Vec<QuestionField>,
    /// A page to open instead of fields, e.g. to sign in.
    pub url: Option<String>,
}
#[data]
pub struct QuestionField {
    pub id: String,
    pub text: String,
    pub options: Vec<ChoiceInfo>,
    pub multiple: bool,
    /// Something else can be written, too.
    pub own: bool,
    /// `text`, `number` or `yes_no`.
    pub kind: String,
    pub required: bool,
}
#[data]
pub struct Answered {
    pub field: String,
    pub chosen: Vec<String>,
    pub own: String,
}

/// Waits in the queue if the agent works. `id` is made by the app: sent twice, it counts once.
#[method("worker.session.prompt", public)]
pub struct Prompt {
    pub session: String,
    pub id: String,
    pub parts: Vec<PromptPart>,
}
impl Returns for Prompt {
    type Output = SessionInfo;
    type Error = WorkerError;
}
#[data]
pub struct Queued {
    pub id: String,
    pub parts: Vec<PromptPart>,
}
/// Interrupts the agent and sends what waits.
#[method("worker.session.send_now", public)]
pub struct SendNow {
    pub session: String,
}
impl Returns for SendNow {
    type Output = ();
    type Error = WorkerError;
}
/// Replaces a waiting message, or removes it if there are no parts.
#[method("worker.session.change_queue", public)]
pub struct ChangeQueue {
    pub session: String,
    pub id: String,
    pub parts: Vec<PromptPart>,
}
impl Returns for ChangeQueue {
    type Output = ();
    type Error = WorkerError;
}
/// Stops the agent, its sub-agents and its pokes. Waiting messages stay, but are not sent by themselves.
#[method("worker.session.cancel", public)]
pub struct Cancel {
    pub session: String,
}
impl Returns for Cancel {
    type Output = ();
    type Error = WorkerError;
}
/// The first answer counts; later ones get `worker.question_over`. Fields left out are skipped.
#[method("worker.session.answer", public)]
pub struct AnswerQuestion {
    pub session: String,
    pub question: String,
    pub answers: Vec<Answered>,
}
impl Returns for AnswerQuestion {
    type Output = ();
    type Error = WorkerError;
}
/// Ends a sleep at once.
#[method("worker.session.wake", public)]
pub struct WakeUp {
    pub session: String,
}
impl Returns for WakeUp {
    type Output = ();
    type Error = WorkerError;
}
#[method("worker.session.set_option", public)]
pub struct SetOption {
    pub session: String,
    pub option: String,
    pub value: String,
}
impl Returns for SetOption {
    type Output = SessionInfo;
    type Error = WorkerError;
}
/// The user saw the log up to this number.
#[method("worker.session.seen", public)]
pub struct Seen {
    pub session: String,
    pub n: u64,
}
impl Returns for Seen {
    type Output = ();
    type Error = WorkerError;
}
#[method("worker.session.rename", public)]
pub struct Rename {
    pub session: String,
    pub title: String,
}
impl Returns for Rename {
    type Output = ();
    type Error = WorkerError;
}
/// Without `tag`, it has none any more. Sub-agents have none.
#[method("worker.session.set_tag", public)]
pub struct SetTag {
    pub session: String,
    pub tag: Option<Tag>,
}
impl Returns for SetTag {
    type Output = ();
    type Error = WorkerError;
}
/// Ends its pokes and jobs. It can be opened again.
#[method("worker.session.archive", public)]
pub struct Archive {
    pub session: String,
    pub archived: bool,
}
impl Returns for Archive {
    type Output = ();
    type Error = WorkerError;
}
/// With its log, notes, jobs and sub-agents, also at the agent if it can do that.
#[method("worker.session.delete", public)]
pub struct DeleteSession {
    pub session: String,
}
impl Returns for DeleteSession {
    type Output = ();
    type Error = WorkerError;
}

/// Private notes of the user. The agent never gets them.
#[method("worker.session.notes", public)]
pub struct ReadNotes {
    pub session: String,
}
impl Returns for ReadNotes {
    type Output = Notes;
    type Error = WorkerError;
}
#[data]
pub struct Notes {
    pub text: String,
    /// Counts the changes.
    pub version: u64,
}
/// `version` is the one that was changed. If there is a newer one: `worker.notes_changed`.
#[method("worker.session.write_notes", public)]
pub struct WriteNotes {
    pub session: String,
    pub text: String,
    pub version: u64,
}
impl Returns for WriteNotes {
    type Output = Notes;
    type Error = WorkerError;
}

/// What is left on the account that the model of this session uses. `None`: the agent or the provider does not tell it. Only Decode's own
/// agent does, with a model of TwoRouter. Of a sub-agent: that of the session which started it.
#[method("worker.session.quota", public)]
pub struct ReadQuota {
    pub session: String,
}
impl Returns for ReadQuota {
    type Output = Option<SessionQuota>;
    type Error = WorkerError;
}
#[data]
pub struct SessionQuota {
    pub model: String,
    /// The name of the connection in TwoRouter.
    pub account: String,
    /// Empty without a `problem`: it has no quota.
    pub limits: Vec<QuotaLimit>,
    /// When the provider said so.
    pub checked: Option<i64>,
    /// Why there are no newer numbers.
    pub problem: Option<String>,
}
#[data]
pub struct QuotaLimit {
    /// `5 hours`, `Week`, `Balance`, ..
    pub name: String,
    /// `percent`, `tokens`, `credits` or `usd`.
    pub unit: String,
    pub used: Option<f64>,
    pub limit: Option<f64>,
    pub left: Option<f64>,
    /// When it starts again.
    pub resets: Option<i64>,
}

#[method("worker.session.pokes", public)]
pub struct ListPokes {
    pub session: String,
}
impl Returns for ListPokes {
    type Output = Vec<PokeInfo>;
    type Error = WorkerError;
}
#[data]
pub struct PokeInfo {
    pub id: String,
    pub prompt: String,
    /// For people, e.g. "every day at 9:00".
    pub when: String,
    pub times: u32,
    pub done: u32,
    pub paused: bool,
    pub next: Option<i64>,
}
#[method("worker.session.poke", public)]
pub struct AddPoke {
    pub session: String,
    pub prompt: String,
    pub when: PokeWhen,
    pub times: u32,
}
impl Returns for AddPoke {
    type Output = Vec<PokeInfo>;
    type Error = WorkerError;
}
#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PokeWhen {
    /// As soon as the agent is free.
    Now,
    After { ms: i64 },
    /// `0 9 * * *`, in this time zone.
    Cron { cron: String, zone: String },
    Job { job: String },
    /// Once the command ends with 0. Looked at every `every` ms.
    Command { command: String, every: i64 },
}
#[method("worker.session.change_poke", public)]
pub struct ChangePoke {
    pub session: String,
    pub id: String,
    pub change: PokeChange,
}
impl Returns for ChangePoke {
    type Output = Vec<PokeInfo>;
    type Error = WorkerError;
}
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PokeChange {
    Now,
    Pause,
    Resume,
    Delete,
}

/// What was sent to the model, only for our own agent. Without `request`: the list, without their content.
#[method("worker.session.inspect", public)]
pub struct Inspect {
    pub session: String,
    pub request: Option<String>,
}
impl Returns for Inspect {
    type Output = Vec<Json<Value>>;
    type Error = WorkerError;
}

#[contract_error]
pub enum WorkerError {
    /// This session does not exist.
    SessionMissing,
    /// This agent cannot be used here.
    AgentNotReady { agent: String, why: String },
    /// The agent failed.
    AgentFailed { why: String },
    /// The agent cannot do this.
    NotOffered,
    /// The question was already answered.
    QuestionOver,
    /// The notes were changed on another device.
    NotesChanged { version: u64 },
    /// Commands are switched off on this worker. Nothing was run.
    CommandsOff,
    /// This file or folder cannot be used.
    PathWrong { path: String, why: String },
    /// This is not a repository of git.
    NoRepository,
    /// Git refused.
    GitFailed { why: String },
    /// An agent works in this folder.
    FolderBusy { sessions: Vec<String> },
    /// This does not exist.
    Missing { what: String },
    /// This cannot be done.
    Wrong { why: String },
}
