#![doc = include_str!("../README.md")]
use decode_api::WorkerRow;
use serde_json::Value;
use std::collections::BTreeMap;
use twodb_contract::prelude::*;

contract!("kinetic", methods = [
    Start, Catalog, Choices,
    SaveFolder, DeleteFolder,
    CreateWorkflow, GetWorkflow, SaveDraft, ChangeWorkflow, CopyWorkflow, DeleteWorkflow, CheckDraft, Publish, SetActive,
    ListVersions, GetVersion, RestoreVersion,
    NewWebhook, NextTimes, TryExpression, SavePin, TestStep,
    StartRun, ListRuns, GetRun, GetValue, StopRun, RunAgain, WatchRuns,
    ListApprovals, AnswerApproval,
    ListCredentials, SaveCredential, DeleteCredential,
    Export, Import, ListTemplates, SaveTemplate, DeleteTemplate,
], jobs = [DoStep, DoAgentStep, Wake, TooLate, StopWork, Ended, Due, Tell, Clear], events = [RunEnded]);

// Only names for the ids.
#[data] pub struct Folder {}
#[data] pub struct Workflow {}
#[data] pub struct Version {}
#[data] pub struct Run {}
#[data] pub struct StepRun {}
#[data] pub struct Approval {}
#[data] pub struct Credential {}
#[data] pub struct Template {}

// ---- a workflow ----

/// Texts in it may contain `{{ .. }}`.
#[data]
#[derive(Default)]
pub struct Graph { pub triggers: Vec<Trigger>, pub steps: Vec<Step>, pub lines: Vec<Line>, pub notes: Vec<Note> }
#[data]
pub struct Trigger { pub id: String, pub x: f64, pub y: f64, pub on: On }
#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum On {
    /// By hand, or by another workflow. `input` describes what it wants, as JSON Schema.
    Call { input: Option<Json<Value>> },
    Schedule { cron: String, zone: String, late: Late },
    /// `event` is a name of the catalog. `when` is an expression.
    Event { event: String, when: Option<String> },
    Webhook { signed: Option<Signed>, /** The header with the number of the delivery */ once_by: Option<String> },
}
/// What happens if the server was off at that time.
#[data]
#[derive(Copy)]
#[serde(rename_all = "snake_case")]
pub enum Late { RunOnce, Skip }
/// HMAC with SHA-256 over the body, in hex.
#[data]
pub struct Signed { pub header: String, pub prefix: String, pub credential: Id<Credential> }
#[data]
pub struct Step {
    pub id: String,
    /// For expressions: `steps.<name>`. Letters, digits and `_`.
    pub name: String,
    /// The `for_each` that it is in.
    pub inside: Option<String>,
    pub x: f64, pub y: f64,
    pub does: Does,
    /// In seconds.
    pub time_limit: Option<u32>,
    /// How often it is tried again after an error.
    pub tries: u32,
    pub if_failed: IfFailed,
}
#[data]
#[derive(Copy)]
#[serde(rename_all = "snake_case")]
pub enum IfFailed { Stop, GoOn, /** Leaves by the line `failed` */ OtherWay }
/// `from` is a trigger or step. `way` is `true`, `false`, the name of a case, `failed`, `rejected` or `late`.
#[data]
pub struct Line { pub from: String, pub way: Option<String>, pub to: String }
#[data]
pub struct Note { pub id: String, pub text: String, pub x: f64, pub y: f64, pub w: f64, pub h: f64 }

#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Does {
    Set { values: Json<Value> },
    If { test: String },
    /// The first that is true, otherwise the way `otherwise`.
    Switch { cases: Vec<Case> },
    ForEach { list: String, at_once: u32, /** Of each round */ result: Option<String> },
    Merge { how: Merge },
    /// Of the catalog, e.g. `engage.mail.send`.
    Action { action: String, input: Json<Value> },
    Http { method: String, url: String, headers: BTreeMap<String, String>, query: BTreeMap<String, String>, body: Option<Json<Value>>, credential: Option<Id<Credential>>, /** Also other answers than 2xx are fine */ any_status: bool },
    Wait { until: Until },
    Approval { text: String, /** Who gets a notice. Everybody may answer */ tell: Vec<UserId>, seconds: Option<u64> },
    /// JavaScript. `input` is what the code gets as `input`, `secrets` are variables of the environment.
    Code { code: String, input: Json<Value>, secrets: BTreeMap<String, Id<Credential>>, machine: Option<Id<WorkerRow>> },
    Command { command: String, folder: String, env: BTreeMap<String, String>, secrets: BTreeMap<String, Id<Credential>>, machine: Option<Id<WorkerRow>> },
    Ask { model: String, prompt: String, answer: Option<Json<Value>> },
    Agent { model: String, instructions: String, prompt: String, answer: Option<Json<Value>>, tools: AgentTools, rounds: u32 },
    Workflow { workflow: Id<Workflow>, input: Json<Value>, wait: bool },
    Fail { text: String },
}
#[data] pub struct Case { pub name: String, pub test: String }
#[data]
#[derive(Copy)]
#[serde(rename_all = "snake_case")]
pub enum Merge { /** An object with a field for each step */ Together, /** Of the first one, in the order of the lines */ First, /** One list */ List }
#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Until {
    Seconds { seconds: String },
    Time { at: String },
    Event { event: String, when: Option<String>, seconds: u64 },
}
#[data]
#[derive(Default)]
pub struct AgentTools {
    pub actions: Vec<String>,
    /// Of the shared list in Decode. Only those with an address.
    pub mcp_servers: Vec<Id<decode_api::McpServerRow>>,
    pub skills: Vec<Id<decode_api::SkillRow>>,
    /// Commands on this machine, which also reach its files.
    pub commands: bool,
    pub machine: Option<Id<WorkerRow>>,
    pub folder: String,
}

#[data]
#[serde(default)]
pub struct Rules {
    pub machine: Option<Id<WorkerRow>>,
    /// In seconds, how long steps wait for a machine that is offline.
    pub machine_wait: u32,
    pub at_once: u32,
    /// Others wait, or are left out.
    pub too_many: TooMany,
    /// In seconds.
    pub time_limit: u64,
    pub if_failed: IfRunFails,
    /// Days.
    pub keep: u32,
}
#[data]
#[derive(Copy)]
#[serde(rename_all = "snake_case")]
pub enum TooMany { Wait, LeaveOut }
#[data]
pub struct IfRunFails { pub push: Vec<UserId>, pub chat: Option<Id<CordChat>> }
/// The id of a chat in Cord.
#[data] pub struct CordChat {}

impl Default for Rules {
    fn default() -> Self {
        Rules { machine: None, machine_wait: 3600, at_once: 1, too_many: TooMany::Wait, time_limit: 24 * 3600, if_failed: IfRunFails { push: vec![], chat: None }, keep: 30 }
    }
}

// ---- lists ----

#[method("kinetic.start", public)]
pub struct Start {}
impl Returns for Start { type Output = Overview; type Error = Error; }
#[data]
pub struct Overview { pub folders: Vec<FolderInfo>, pub workflows: Vec<WorkflowInfo>, pub approvals: u32 }
#[data]
pub struct FolderInfo { pub id: Id<Folder>, pub space: SpaceId, pub parent: Option<Id<Folder>>, pub name: String }
#[data]
pub struct WorkflowInfo {
    pub id: Id<Workflow>, pub space: SpaceId, pub folder: Option<Id<Folder>>, pub name: String, pub description: String,
    pub active: bool,
    /// None: never published.
    pub version: Option<u32>,
    /// The draft is not what is published.
    pub changed: bool,
    /// Whose access it uses: whoever published it.
    pub runs_as: Option<UserId>,
    /// Why it was switched off by itself.
    pub paused: Option<String>,
    pub edited_by: UserId, pub edited_at: i64, pub last_run: Option<RunInfo>, pub next_at: Option<i64>,
}
/// Events, actions and kinds of steps, with JSON Schemas for their forms.
#[method("kinetic.catalog", public, spaces = "none")]
pub struct Catalog {}
impl Returns for Catalog { type Output = CatalogInfo; type Error = Error; }
#[data]
pub struct CatalogInfo { pub events: Vec<EventInfo>, pub actions: Vec<ActionInfo> }
#[data]
pub struct EventInfo { pub name: String, pub plugin: String, pub title: String, pub about: String, /** Of `trigger` in expressions */ pub gives: Json<Value>, pub enabled: bool }
#[data]
pub struct ActionInfo {
    pub name: String, pub plugin: String, pub title: String, pub about: String, pub input: Json<Value>, pub gives: Json<Value>,
    /// Fields with a list to choose from, see `Choices`.
    pub choices: Vec<String>,
    pub reads_only: bool,
    /// Done twice, it still happens once.
    pub safe: bool,
    pub enabled: bool,
}
/// E.g. boards or mail accounts, for a field of an action. As `action` also `kinetic.models`, `kinetic.machines`, `kinetic.mcp_servers`, `kinetic.skills`, `kinetic.chats` and
/// `kinetic.workflows`.
#[method("kinetic.choices", public)]
pub struct Choices { pub action: String, pub field: String, pub input: Json<Value>, pub search: String }
impl Returns for Choices { type Output = Vec<Choice>; type Error = Error; }
#[data] pub struct Choice { pub value: Json<Value>, pub name: String }

// ---- folders and workflows ----

#[method("kinetic.folder.save", public, spaces = "single")]
pub struct SaveFolder { pub id: Id<Folder>, pub parent: Option<Id<Folder>>, pub name: String }
impl Returns for SaveFolder { type Output = FolderInfo; type Error = Error; }
/// What is in it goes one level up.
#[method("kinetic.folder.delete", public, spaces = "none")]
pub struct DeleteFolder { pub id: Id<Folder> }
impl Returns for DeleteFolder { type Output = (); type Error = Error; }

#[method("kinetic.workflow.create", public, spaces = "single")]
pub struct CreateWorkflow { pub id: Id<Workflow>, pub name: String, pub folder: Option<Id<Folder>>, pub template: Option<Id<Template>> }
impl Returns for CreateWorkflow { type Output = WorkflowDetails; type Error = Error; }
#[method("kinetic.workflow.get", public, spaces = "none")]
pub struct GetWorkflow { pub id: Id<Workflow> }
impl Returns for GetWorkflow { type Output = WorkflowDetails; type Error = Error; }
#[data]
pub struct WorkflowDetails {
    pub info: WorkflowInfo, pub graph: Graph, pub rules: Rules, pub revision: u32,
    pub problems: Vec<Problem>, pub pins: Vec<Pin>,
    /// By the id of the trigger. Whoever knows it can start the workflow.
    pub webhooks: BTreeMap<String, String>,
}
#[data] pub struct Problem { pub step: Option<String>, pub field: Option<String>, pub text: String, /** Otherwise only a hint */ pub stops: bool }
#[data] pub struct Pin { pub step: String, pub value: Json<Value>, pub by: UserId, pub at: i64 }
/// `kinetic.changed_meanwhile` if `revision` is not the latest.
#[method("kinetic.workflow.save", public, spaces = "none")]
pub struct SaveDraft { pub id: Id<Workflow>, pub revision: u32, pub graph: Graph, pub rules: Rules }
impl Returns for SaveDraft { type Output = Saved; type Error = Error; }
#[data] pub struct Saved { pub revision: u32, pub problems: Vec<Problem> }
/// Name and place. These count at once.
#[method("kinetic.workflow.change", public, spaces = "none")]
pub struct ChangeWorkflow { pub id: Id<Workflow>, pub name: String, pub description: String, pub folder: Option<Id<Folder>>, pub space: SpaceId }
impl Returns for ChangeWorkflow { type Output = WorkflowInfo; type Error = Error; }
#[method("kinetic.workflow.copy", public, spaces = "single")]
pub struct CopyWorkflow { pub id: Id<Workflow>, pub to: Id<Workflow> }
impl Returns for CopyWorkflow { type Output = WorkflowDetails; type Error = Error; }
#[method("kinetic.workflow.delete", public, interactive_only, spaces = "none")]
pub struct DeleteWorkflow { pub id: Id<Workflow> }
impl Returns for DeleteWorkflow { type Output = (); type Error = Error; }
#[method("kinetic.workflow.check", public, spaces = "none")]
pub struct CheckDraft { pub id: Id<Workflow> }
impl Returns for CheckDraft { type Output = Vec<Problem>; type Error = Error; }
/// From now on it runs with the access of the caller.
#[method("kinetic.workflow.publish", public, interactive_only, spaces = "none")]
pub struct Publish { pub id: Id<Workflow>, pub revision: u32, pub note: String }
impl Returns for Publish { type Output = WorkflowInfo; type Error = Error; }
/// Off: triggers start nothing. Runs that have begun go on. On again only by whoever it runs as; others publish.
#[method("kinetic.workflow.set_active", public, interactive_only, spaces = "none")]
pub struct SetActive { pub id: Id<Workflow>, pub active: bool }
impl Returns for SetActive { type Output = WorkflowInfo; type Error = Error; }

#[method("kinetic.version.list", public, spaces = "none")]
pub struct ListVersions { pub workflow: Id<Workflow> }
impl Returns for ListVersions { type Output = Vec<VersionInfo>; type Error = Error; }
#[data] pub struct VersionInfo { pub id: Id<Version>, pub number: u32, pub by: UserId, pub at: i64, pub note: String }
#[method("kinetic.version.get", public, spaces = "none")]
pub struct GetVersion { pub id: Id<Version> }
impl Returns for GetVersion { type Output = VersionDetails; type Error = Error; }
#[data] pub struct VersionDetails { pub info: VersionInfo, pub graph: Graph, pub rules: Rules }
/// Into the draft. It has to be published again.
#[method("kinetic.version.restore", public, spaces = "none")]
pub struct RestoreVersion { pub id: Id<Version>, pub revision: u32 }
impl Returns for RestoreVersion { type Output = Saved; type Error = Error; }

// ---- while editing ----

/// The old address stops working.
#[method("kinetic.webhook.new_address", public, interactive_only, spaces = "none")]
pub struct NewWebhook { pub workflow: Id<Workflow>, pub trigger: String }
impl Returns for NewWebhook { type Output = String; type Error = Error; }
#[method("kinetic.schedule.next", public, spaces = "none")]
pub struct NextTimes { pub cron: String, pub zone: String }
impl Returns for NextTimes { type Output = Vec<i64>; type Error = Error; }
/// With the pinned data, or what the steps of a run gave.
#[method("kinetic.expression.try", public, spaces = "none")]
pub struct TryExpression { pub workflow: Id<Workflow>, pub run: Option<Id<Run>>, pub step: String, pub text: String }
impl Returns for TryExpression { type Output = Json<Value>; type Error = Error; }
/// Without a value, it is removed.
#[method("kinetic.pin.save", public, spaces = "none")]
pub struct SavePin { pub workflow: Id<Workflow>, pub step: String, pub value: Option<Json<Value>> }
impl Returns for SavePin { type Output = (); type Error = Error; }
/// Really does it, with the access of the caller. A run with only this step, which only they see.
#[method("kinetic.step.test", public, spaces = "none")]
pub struct TestStep { pub id: Id<Run>, pub workflow: Id<Workflow>, pub step: String, /** Where data comes from that is not pinned */ pub from: Option<Id<Run>> }
impl Returns for TestStep { type Output = RunInfo; type Error = Error; }

// ---- runs ----

/// What is published runs with the access of whoever published it, a draft with that of the caller. The same id again starts nothing.
#[method("kinetic.run.start", public, spaces = "none")]
pub struct StartRun {
    pub id: Id<Run>, pub workflow: Id<Workflow>,
    /// What expressions get as `trigger`. Null: what is pinned for the trigger, or nothing.
    pub input: Json<Value>,
    /// Instead of what is published. Only the caller sees this run.
    pub draft: bool,
    /// As if this trigger had started it. Otherwise the first one for starting by hand.
    pub trigger: Option<String>,
}
impl Returns for StartRun { type Output = RunInfo; type Error = Error; }
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RunState { Queued, Running, Waiting, Done, Failed, Stopped }
#[data]
pub struct RunInfo {
    pub id: Id<Run>, pub workflow: Id<Workflow>, pub version: Option<u32>, pub state: RunState,
    /// `call`, `schedule`, `event`, `webhook`, `workflow`, `test`
    pub by: String,
    pub runs_as: UserId, pub started_by: Option<UserId>,
    /// The run of another workflow that started it, or the one it repeats.
    pub parent: Option<Id<Run>>, pub again: Option<Id<Run>>,
    /// The step that failed, or what it waits for.
    pub step: Option<String>, pub about: Option<String>,
    pub created: i64, pub started: Option<i64>, pub ended: Option<i64>,
}
#[method("kinetic.run.list", public)]
pub struct ListRuns { pub workflow: Option<Id<Workflow>>, pub states: Vec<RunState>, pub before: Option<Id<Run>>, pub count: u32 }
impl Returns for ListRuns { type Output = Vec<RunInfo>; type Error = Error; }
#[method("kinetic.run.get", public, spaces = "none")]
pub struct GetRun { pub id: Id<Run> }
impl Returns for GetRun { type Output = RunDetails; type Error = Error; }
/// Values are fetched one by one.
#[data] pub struct RunDetails { pub info: RunInfo, pub graph: Graph, pub steps: Vec<StepInfo> }
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum StepState { Ready, Running, Waiting, Done, Failed, Skipped, Stopped }
#[data]
pub struct StepInfo {
    pub id: Id<StepRun>, pub step: String,
    /// Rounds of the loops around it, e.g. `3` or `3.0`.
    pub round: String,
    pub state: StepState, pub way: Option<String>, pub tries: u32, pub error: Option<String>, pub about: Option<String>,
    pub started: Option<i64>, pub ended: Option<i64>, pub until: Option<i64>,
    pub input_size: u32, pub output_size: u32,
    /// Of a loop.
    pub rounds: Option<u32>,
    /// A job of Dispatch.
    pub job: Option<String>, pub child: Option<Id<Run>>,
    /// It was taken from the run that this one repeats.
    pub copied: bool,
}
#[method("kinetic.run.value", public, spaces = "none")]
pub struct GetValue { pub step: Id<StepRun>, pub which: Which }
impl Returns for GetValue { type Output = Json<Value>; type Error = Error; }
#[data]
#[derive(Copy)]
#[serde(rename_all = "snake_case")]
pub enum Which { Input, Output, /** What an agent did */ Log }
#[method("kinetic.run.stop", public, spaces = "none")]
pub struct StopRun { pub id: Id<Run> }
impl Returns for StopRun { type Output = RunInfo; type Error = Error; }
/// A new run with the same version and input, and the access that the first one had. A draft only by whoever tried it. With `from_failed`, steps that were done are not done again.
#[method("kinetic.run.again", public, interactive_only, spaces = "none")]
pub struct RunAgain { pub id: Id<Run>, pub new: Id<Run>, pub from_failed: bool }
impl Returns for RunAgain { type Output = RunInfo; type Error = Error; }
/// First how things are, then what changes.
#[method("kinetic.run.watch", public, stream)]
pub struct WatchRuns { pub run: Option<Id<Run>> }
impl Streams for WatchRuns { type Item = News; type Error = Error; }
#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum News { Run { run: RunInfo }, Step { run: Id<Run>, step: StepInfo }, Workflow { workflow: WorkflowInfo }, /** Something about approvals: load them again */ Approvals, /** Load everything again */ Missed, Still }

// ---- approvals ----

#[method("kinetic.approval.list", public)]
pub struct ListApprovals { pub open: bool, pub before: Option<Id<Approval>> }
impl Returns for ListApprovals { type Output = Vec<ApprovalInfo>; type Error = Error; }
#[data]
pub struct ApprovalInfo {
    pub id: Id<Approval>, pub run: Id<Run>, pub workflow: Id<Workflow>, pub name: String, pub text: String, pub asked: i64, pub until: Option<i64>,
    pub yes: Option<bool>, pub note: String, pub by: Option<UserId>, pub at: Option<i64>,
}
/// The first answer counts: `kinetic.answered` for all others.
#[method("kinetic.approval.answer", public, interactive_only, spaces = "none")]
pub struct AnswerApproval { pub id: Id<Approval>, pub yes: bool, pub note: String }
impl Returns for AnswerApproval { type Output = ApprovalInfo; type Error = Error; }

// ---- credentials ----

#[method("kinetic.credential.list", public, spaces = "none")]
pub struct ListCredentials {}
impl Returns for ListCredentials { type Output = Vec<CredentialInfo>; type Error = Error; }
#[data]
pub struct CredentialInfo { pub id: Id<Credential>, pub name: String, pub how: How, /** Only these get it, e.g. `api.github.com` */ pub hosts: Vec<String>, pub used_by: Vec<Id<Workflow>>, pub by: UserId, pub at: i64 }
#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum How { Bearer, Basic { user: String }, Header { name: String }, /** For signatures and commands, never sent by the HTTP step */ Plain }
/// `secret` is needed for a new one, and if `hosts` or `how` change.
#[method("kinetic.credential.save", public, interactive_only, spaces = "none")]
pub struct SaveCredential { pub id: Id<Credential>, pub name: String, pub how: How, pub hosts: Vec<String>, pub secret: Option<String> }
impl Returns for SaveCredential { type Output = CredentialInfo; type Error = Error; }
#[method("kinetic.credential.delete", public, interactive_only, spaces = "none")]
pub struct DeleteCredential { pub id: Id<Credential> }
impl Returns for DeleteCredential { type Output = (); type Error = Error; }

// ---- files and templates ----

#[method("kinetic.export", public, spaces = "none")]
pub struct Export { pub workflows: Vec<Id<Workflow>> }
impl Returns for Export { type Output = Package; type Error = Error; }
/// Without secrets, addresses of webhooks and pinned data.
#[data]
#[derive(Default)]
pub struct Package { pub kinetic: u32, pub workflows: Vec<Packed> }
#[data]
pub struct Packed { pub id: String, pub name: String, pub description: String, pub graph: Graph, pub rules: Rules, /** Names of what has to be chosen again */ pub needs: Vec<Need> }
#[data] pub struct Need { pub step: Option<String>, pub what: String, pub name: String }
/// As drafts. Nothing runs before it is published.
#[method("kinetic.import", public, spaces = "single")]
pub struct Import { pub package: Package, pub folder: Option<Id<Folder>> }
impl Returns for Import { type Output = Vec<WorkflowInfo>; type Error = Error; }
#[method("kinetic.template.list", public, spaces = "none")]
pub struct ListTemplates {}
impl Returns for ListTemplates { type Output = Vec<TemplateInfo>; type Error = Error; }
#[data] pub struct TemplateInfo { pub id: Id<Template>, pub name: String, pub description: String, /** None: comes with Kinetic */ pub by: Option<UserId>, pub needs: Vec<Need> }
#[method("kinetic.template.save", public, spaces = "none")]
pub struct SaveTemplate { pub id: Id<Template>, pub from: Id<Workflow>, pub name: String, pub description: String }
impl Returns for SaveTemplate { type Output = TemplateInfo; type Error = Error; }
#[method("kinetic.template.delete", public, spaces = "none")]
pub struct DeleteTemplate { pub id: Id<Template> }
impl Returns for DeleteTemplate { type Output = (); type Error = Error; }

/// Not for tests.
#[event("kinetic.run_ended")]
pub struct RunEnded { pub run: Id<Run>, pub workflow: Id<Workflow>, pub state: RunState }

// ---- inside ----

/// Does a step. If it is over already, nothing happens.
#[job("kinetic.step", minutes = 30)]
pub struct DoStep { pub step: Id<StepRun> }
/// The same for one with an agent, which takes no place from other jobs.
#[job("kinetic.agent_step", agent, minutes = 30)]
pub struct DoAgentStep { pub step: Id<StepRun> }
/// The time that a step waits for has come: its end, or its next try.
#[job("kinetic.wake")]
pub struct Wake { pub step: Id<StepRun>, pub at: i64 }
/// The time limit of a run is over.
#[job("kinetic.too_late")]
pub struct TooLate { pub run: Id<Run> }
/// Stops the job of a step on its machine.
#[job("kinetic.stop_work")]
pub struct StopWork { pub job: Id<dispatch_api::Job>, pub user: UserId }
/// A run is over: the next one can begin, and people are told about failures.
#[job("kinetic.ended", minutes = 5)]
pub struct Ended { pub run: Id<Run> }
/// A notice for browsers. `page` is where it leads, below `/kinetic`.
#[job("kinetic.tell", minutes = 5)]
pub struct Tell { pub to: Vec<UserId>, pub title: String, pub body: String, pub page: String }
/// A schedule.
#[job("kinetic.due")]
pub struct Due { pub trigger: Id<OnTime>, pub at: i64 }
/// Only a name for the ids.
#[data] pub struct OnTime {}
/// Deletes a workflow in steps.
#[job("kinetic.clear", minutes = 30)]
pub struct Clear { pub workflow: Id<Workflow> }
