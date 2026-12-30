#![doc = include_str!("../README.md")]
use decode_api::WorkerRow;
use serde_json::Value;
use std::collections::BTreeMap;
use twodb_contract::prelude::*;

contract!("kinetic", methods = [
    Start, Catalog, Choices,
    SaveProject, DeleteProject, SaveFolder, DeleteFolder,
    CreateWorkflow, GetWorkflow, SaveDraft, ChangeWorkflow, CopyWorkflow, DeleteWorkflow, CheckDraft, Publish, SetActive,
    ListVersions, GetVersion, RestoreVersion,
    NewWebhook, NextTimes, TryExpression, SavePin, TestStep,
    StartRun, ListRuns, PageOfRuns, GetRun, GetValue, StopRun, RunAgain, WatchRuns,
    ListApprovals, AnswerApproval,
    ListCredentials, SaveCredential, DeleteCredential,
    Export, Import, ListTemplates, SaveTemplate, DeleteTemplate,
], jobs = [DoStep, DoAgentStep, Wake, TooLate, StopWork, Ended, Due, Tell, Clear, TellDecode], events = [RunEnded]);

// Only names for the ids.
#[data] pub struct Project {}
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

/// The projects of the selected spaces with their folders and workflows (automations), with their last run and the next time by schedule, and how
/// many approvals are open.
#[method("kinetic.start", public, tool = "read")]
pub struct Start {}
impl Returns for Start { type Output = Overview; type Error = Error; }
#[data]
pub struct Overview { pub projects: Vec<ProjectInfo>, pub folders: Vec<FolderInfo>, pub workflows: Vec<WorkflowInfo>, pub approvals: u32 }
/// Its workflows are in this space.
#[data]
pub struct ProjectInfo { pub id: Id<Project>, pub space: SpaceId, pub name: String }
#[data]
pub struct FolderInfo { pub id: Id<Folder>, pub project: Id<Project>, pub parent: Option<Id<Folder>>, pub name: String }
#[data]
pub struct WorkflowInfo {
    pub id: Id<Workflow>, pub project: Id<Project>, /** That of the project. */ pub space: SpaceId, pub folder: Option<Id<Folder>>, pub name: String, pub description: String,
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
/// What workflows can use: all events that can start one, and all actions of the plugins, with JSON Schemas of what they take
/// and give. It is long.
#[method("kinetic.catalog", public, spaces = "none", tool = "read")]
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
/// The values a field of an action can have, with their names, e.g. boards or mail accounts. As `action` also `kinetic.models`,
/// `kinetic.machines`, `kinetic.mcp_servers`, `kinetic.skills`, `kinetic.chats` and `kinetic.workflows`: then `field` does not
/// matter.
#[method("kinetic.choices", public, tool = "read")]
pub struct Choices { /** A name from `kinetic.catalog`. */ pub action: String, /** One of the `choices` of the action in the catalog. */ pub field: String, /** What is filled in already, as some lists depend on it. */ pub input: Json<Value>, /** Only those with this in their name. Empty: all. */ pub search: String }
impl Returns for Choices { type Output = Vec<Choice>; type Error = Error; }
#[data] pub struct Choice { pub value: Json<Value>, pub name: String }

// ---- projects, folders and workflows ----

/// Creates a project for workflows, or changes its name and space. The caller chooses the id of a new one. In another space, all
/// its workflows are there too, with their runs.
#[method("kinetic.project.save", public, spaces = "none")]
pub struct SaveProject { pub id: Id<Project>, pub name: String, pub space: SpaceId }
impl Returns for SaveProject { type Output = ProjectInfo; type Error = Error; }
/// Deletes a project with all its folders and workflows, and stops those that are running. Cannot be undone.
#[method("kinetic.project.delete", public, interactive_only, spaces = "none")]
pub struct DeleteProject { pub id: Id<Project> }
impl Returns for DeleteProject { type Output = (); type Error = Error; }

/// Creates a folder for workflows, or changes its name and place. It stays in its project. The caller chooses the id of a new one.
#[method("kinetic.folder.save", public, spaces = "none")]
pub struct SaveFolder { pub id: Id<Folder>, pub project: Id<Project>, pub parent: Option<Id<Folder>>, pub name: String }
impl Returns for SaveFolder { type Output = FolderInfo; type Error = Error; }
/// Deletes a folder. The folders and workflows in it go one level up.
#[method("kinetic.folder.delete", public, spaces = "none")]
pub struct DeleteFolder { pub id: Id<Folder> }
impl Returns for DeleteFolder { type Output = (); type Error = Error; }

/// Creates a workflow, empty or from a template. It does nothing yet: change its draft with `kinetic.workflow.save`, then a
/// person has to publish it.
#[method("kinetic.workflow.create", public, spaces = "none")]
pub struct CreateWorkflow { /** The caller chooses it, so sending it again is safe. */ pub id: Id<Workflow>, pub name: String, /** From `kinetic.start`. */ pub project: Id<Project>, /** One of the project. */ pub folder: Option<Id<Folder>>, /** From `kinetic.template.list`. */ pub template: Option<Id<Template>> }
impl Returns for CreateWorkflow { type Output = WorkflowDetails; type Error = Error; }
/// One workflow with its draft (triggers, steps, lines and rules), what is wrong with it, and the addresses of its webhooks.
/// Needed before changing it.
#[method("kinetic.workflow.get", public, spaces = "none", tool = "read")]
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
/// Replaces the draft of a workflow and tells what is wrong with it. What is published stays as it is until a person publishes
/// the draft. `kinetic.changed_meanwhile` if somebody else changed it since.
#[method("kinetic.workflow.save", public, spaces = "none")]
pub struct SaveDraft { pub id: Id<Workflow>, /** The one that `kinetic.workflow.get` gave. */ pub revision: u32, /** All of it, also what stays. */ pub graph: Graph, pub rules: Rules }
impl Returns for SaveDraft { type Output = Saved; type Error = Error; }
#[data] pub struct Saved { pub revision: u32, pub problems: Vec<Problem> }
/// Changes name, description, project and folder of a workflow, at once. Send all of them; without a folder it goes to the top of
/// the project. It is in the space of its project.
#[method("kinetic.workflow.change", public, spaces = "none")]
pub struct ChangeWorkflow { pub id: Id<Workflow>, pub name: String, pub description: String, pub project: Id<Project>, pub folder: Option<Id<Folder>> }
impl Returns for ChangeWorkflow { type Output = WorkflowInfo; type Error = Error; }
/// Copies the draft of a workflow into a new one beside it, which is not published.
#[method("kinetic.workflow.copy", public, spaces = "none")]
pub struct CopyWorkflow { pub id: Id<Workflow>, /** The id of the new one. The caller chooses it. */ pub to: Id<Workflow> }
impl Returns for CopyWorkflow { type Output = WorkflowDetails; type Error = Error; }
/// Deletes a workflow with its versions and runs, and stops those that are running. Cannot be undone.
#[method("kinetic.workflow.delete", public, interactive_only, spaces = "none")]
pub struct DeleteWorkflow { pub id: Id<Workflow> }
impl Returns for DeleteWorkflow { type Output = (); type Error = Error; }
/// What is wrong with the draft of a workflow. Those with `stops` have to be corrected before it can be published.
#[method("kinetic.workflow.check", public, spaces = "none", tool = "read")]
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

/// The published versions of a workflow, the newest first.
#[method("kinetic.version.list", public, spaces = "none", tool = "read")]
pub struct ListVersions { pub workflow: Id<Workflow> }
impl Returns for ListVersions { type Output = Vec<VersionInfo>; type Error = Error; }
#[data] pub struct VersionInfo { pub id: Id<Version>, pub number: u32, pub by: UserId, pub at: i64, pub note: String }
/// One published version of a workflow with its triggers, steps and rules.
#[method("kinetic.version.get", public, spaces = "none", tool = "read")]
pub struct GetVersion { pub id: Id<Version> }
impl Returns for GetVersion { type Output = VersionDetails; type Error = Error; }
#[data] pub struct VersionDetails { pub info: VersionInfo, pub graph: Graph, pub rules: Rules }
/// Puts an older version of a workflow into the draft and replaces what is there. A person has to publish it again.
#[method("kinetic.version.restore", public, spaces = "none")]
pub struct RestoreVersion { pub id: Id<Version>, /** That of the draft, from `kinetic.workflow.get`. */ pub revision: u32 }
impl Returns for RestoreVersion { type Output = Saved; type Error = Error; }

// ---- while editing ----

/// The old address stops working.
#[method("kinetic.webhook.new_address", public, interactive_only, spaces = "none")]
pub struct NewWebhook { pub workflow: Id<Workflow>, pub trigger: String }
impl Returns for NewWebhook { type Output = String; type Error = Error; }
/// The next 5 times of a schedule, in milliseconds since 1970. Good for checking a cron line before using it.
#[method("kinetic.schedule.next", public, spaces = "none", tool = "read")]
pub struct NextTimes { /** Such as `0 9 * * 1`. */ pub cron: String, /** Such as `Europe/Berlin`. */ pub zone: String }
impl Returns for NextTimes { type Output = Vec<i64>; type Error = Error; }
/// What an expression in a step of the draft gives, with the pinned data or what the steps of a run gave. Saves nothing.
#[method("kinetic.expression.try", public, spaces = "none", tool = "read")]
pub struct TryExpression { pub workflow: Id<Workflow>, /** Where data comes from that is not pinned. */ pub run: Option<Id<Run>>, /** Its id, or that of a trigger. */ pub step: String, /** As in a field of the step, with `{{ .. }}`. */ pub text: String }
impl Returns for TryExpression { type Output = Json<Value>; type Error = Error; }
/// Keeps an example of what a step or trigger gives, for tests of the draft. Without a value, it is removed. Published
/// workflows do not use it.
#[method("kinetic.pin.save", public, spaces = "none")]
pub struct SavePin { pub workflow: Id<Workflow>, /** The id of the step or trigger. */ pub step: String, pub value: Option<Json<Value>> }
impl Returns for SavePin { type Output = (); type Error = Error; }
/// Really does one step of the draft, with the access of the user. It is a run with only this step, which only they see. The
/// result comes with `kinetic.run.get`.
#[method("kinetic.step.test", public, spaces = "none")]
pub struct TestStep { /** Of the new run. The caller chooses it; the same one again does nothing. */ pub id: Id<Run>, pub workflow: Id<Workflow>, /** The id of the step. */ pub step: String, /** Where data comes from that is not pinned */ pub from: Option<Id<Run>> }
impl Returns for TestStep { type Output = RunInfo; type Error = Error; }

// ---- runs ----

/// Starts a workflow and gives back at once; ask with `kinetic.run.get` how it goes. What is published runs with the access of
/// whoever published it, a draft with that of the user.
#[method("kinetic.run.start", public, spaces = "none")]
pub struct StartRun {
    /// The caller chooses it. The same one again starts nothing.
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
/// Lists runs of one workflow, or of all in the selected spaces, the newest first.
#[method("kinetic.run.list", public, tool = "read")]
pub struct ListRuns { pub workflow: Option<Id<Workflow>>, /** Empty: all. */ pub states: Vec<RunState>, /** The last run of the page before. */ pub before: Option<Id<Run>>, /** 1 to 100. */ pub count: u32 }
impl Returns for ListRuns { type Output = Vec<RunInfo>; type Error = Error; }
/// The same as `kinetic.run.list` by the number of the page, with how many runs there are in all.
#[method("kinetic.run.page", public, tool = "read")]
pub struct PageOfRuns { pub workflow: Option<Id<Workflow>>, /** Empty: all. */ pub states: Vec<RunState>, /** The first one is 1. */ pub page: u32, /** On each page, 1 to 100. */ pub count: u32 }
impl Returns for PageOfRuns { type Output = RunPage; type Error = Error; }
#[data] pub struct RunPage { pub runs: Vec<RunInfo>, pub total: u32 }
/// One run with the state of each step, and what failed. What a step got and gave comes from `kinetic.run.value`.
#[method("kinetic.run.get", public, spaces = "none", tool = "read")]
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
/// What one step of a run got, gave, or what its agent did.
#[method("kinetic.run.value", public, spaces = "none", tool = "read")]
pub struct GetValue { /** `id` of the step in `kinetic.run.get`, not the one of the workflow. */ pub step: Id<StepRun>, pub which: Which }
impl Returns for GetValue { type Output = Json<Value>; type Error = Error; }
#[data]
#[derive(Copy)]
#[serde(rename_all = "snake_case")]
pub enum Which { Input, Output, /** What an agent did */ Log }
/// Stops a run. What its steps have done already stays.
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

/// Questions of workflows that wait for a yes or no, or that were answered, the newest first, at most 100. Only a person can
/// answer them.
#[method("kinetic.approval.list", public, tool = "read")]
pub struct ListApprovals { /** Only those without an answer. */ pub open: bool, /** The last one of the page before. */ pub before: Option<Id<Approval>> }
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

/// The names of the keys for other services that workflows can use, and where they may be sent. Never gives the secrets.
#[method("kinetic.credential.list", public, spaces = "none", tool = "read")]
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
/// Deletes a key with its secret. Steps of workflows that use it fail from then on. Cannot be undone.
#[method("kinetic.credential.delete", public, interactive_only, spaces = "none")]
pub struct DeleteCredential { pub id: Id<Credential> }
impl Returns for DeleteCredential { type Output = (); type Error = Error; }

// ---- files and templates ----

/// The drafts of up to 50 workflows as JSON, for `kinetic.import` elsewhere. Without secrets, addresses of webhooks and pinned
/// data.
#[method("kinetic.export", public, spaces = "none", tool = "read")]
pub struct Export { pub workflows: Vec<Id<Workflow>> }
impl Returns for Export { type Output = Package; type Error = Error; }
/// Without secrets, addresses of webhooks and pinned data.
#[data]
#[derive(Default)]
pub struct Package { pub kinetic: u32, pub workflows: Vec<Packed> }
#[data]
pub struct Packed { pub id: String, pub name: String, pub description: String, pub graph: Graph, pub rules: Rules, /** Names of what has to be chosen again */ pub needs: Vec<Need> }
#[data] pub struct Need { pub step: Option<String>, pub what: String, pub name: String }
/// Creates workflows from what `kinetic.export` gave, as drafts. Nothing runs before a person publishes them.
#[method("kinetic.import", public, spaces = "none")]
pub struct Import { pub package: Package, pub project: Id<Project>, pub folder: Option<Id<Folder>> }
impl Returns for Import { type Output = Vec<WorkflowInfo>; type Error = Error; }
/// Lists templates for new workflows: those of the workspace and those that come with Kinetic.
#[method("kinetic.template.list", public, spaces = "none", tool = "read")]
pub struct ListTemplates {}
impl Returns for ListTemplates { type Output = Vec<TemplateInfo>; type Error = Error; }
#[data] pub struct TemplateInfo { pub id: Id<Template>, pub name: String, pub description: String, /** None: comes with Kinetic */ pub by: Option<UserId>, pub needs: Vec<Need> }
/// Saves the draft of a workflow as a template for the whole workspace, or replaces a template.
#[method("kinetic.template.save", public, spaces = "none")]
pub struct SaveTemplate { /** The caller chooses it. One that exists is replaced. */ pub id: Id<Template>, pub from: Id<Workflow>, pub name: String, pub description: String }
impl Returns for SaveTemplate { type Output = TemplateInfo; type Error = Error; }
/// Deletes a template of the workspace. Workflows made from it stay. Cannot be undone.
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
/// Tells Decode which workflows there are, so that skills and servers can be only for one.
#[job("kinetic.tell_decode", minutes = 5)]
pub struct TellDecode {}
