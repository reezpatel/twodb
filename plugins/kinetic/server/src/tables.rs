//! Only the server has them. Lists hang directly below the workflow, as only those follow the selected spaces.
use kinetic_api::*;
use serde_json::Value;
use twodb_contract::prelude::*;

/// In exactly one space. So are its folders and workflows: `workflows::save_project` keeps them together.
#[table(spaces, visible = "workspace")]
pub struct ProjectRow {
    pub id: Id<Project>,
    pub name: String,
}
/// Before there were projects, folders and workflows were directly in a space. Each such space gets a project with its name and,
/// as SQL cannot make one, its id. Everything stays where it was.
pub const FIRST_PROJECTS: &str = "
    CREATE TABLE kinetic__project(id TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', PRIMARY KEY(id)) STRICT;
    CREATE TABLE kinetic__project__space(item TEXT, space TEXT, PRIMARY KEY(item, space)) STRICT, WITHOUT ROWID;
    INSERT INTO kinetic__project(id, name) SELECT s.id, s.name FROM kernel__space s
      WHERE s.id IN (SELECT space FROM kinetic__workflow__space UNION SELECT space FROM kinetic__folder__space);
    INSERT INTO kinetic__project__space(item, space) SELECT id, id FROM kinetic__project;
    ALTER TABLE kinetic__folder ADD COLUMN project_id TEXT NOT NULL DEFAULT '';
    ALTER TABLE kinetic__workflow ADD COLUMN project_id TEXT NOT NULL DEFAULT '';
    UPDATE kinetic__folder SET project_id = coalesce((SELECT min(s.space) FROM kinetic__folder__space s WHERE s.item = kinetic__folder.id), '00000000000000000000000000');
    UPDATE kinetic__workflow SET project_id = coalesce((SELECT min(s.space) FROM kinetic__workflow__space s WHERE s.item = kinetic__workflow.id), '00000000000000000000000000');";

#[table(spaces, visible = "workspace")]
pub struct FolderRow {
    pub id: Id<Folder>,
    #[index]
    pub project_id: Id<Project>,
    pub parent_id: Option<Id<Folder>>,
    pub name: String,
}
/// In the space of its project.
#[table(spaces, visible = "workspace")]
pub struct WorkflowRow {
    pub id: Id<Workflow>,
    #[index]
    pub project_id: Id<Project>,
    #[index]
    pub folder_id: Option<Id<Folder>>,
    pub name: String,
    pub description: String,
    /// The draft.
    pub graph: Json<Graph>,
    pub rules: Json<Rules>,
    pub revision: u32,
    pub edited_by: UserId,
    pub edited_at: i64,
    /// What is published, and the revision of the draft it was made from.
    pub version_id: Option<Id<Version>>,
    pub version_revision: u32,
    pub run_as: Option<UserId>,
    pub active: bool,
    /// Why it was switched off by itself.
    pub paused: Option<String>,
    /// One after the other.
    pub failures: i64,
    pub told_at: Option<i64>,
    /// Its rows are being deleted.
    pub deleted: bool,
}
/// Never changed.
#[table(visible = "parent(WorkflowRow, workflow_id)")]
pub struct VersionRow {
    pub id: Id<Version>,
    pub workflow_id: Id<Workflow>,
    pub number: u32,
    pub graph: Json<Graph>,
    pub rules: Json<Rules>,
    pub note: String,
    pub published_by: UserId,
    pub published_at: i64,
}
/// Made from the published version, so nothing searches in graphs.
#[table(visible = "parent(WorkflowRow, workflow_id)")]
pub struct TriggerRow {
    /// Derived from the workflow and `name`, so an address and a schedule stay.
    pub id: Id<OnTime>,
    pub workflow_id: Id<Workflow>,
    /// Its id in the graph.
    pub name: String,
    #[index]
    pub event: Option<String>,
    /// SHA-256 of the secret part of the address.
    #[index]
    pub address_hash: Option<String>,
    #[index]
    pub next_at: Option<i64>,
    pub config: Json<Option<On>>,
}
#[table(visible = "parent(WorkflowRow, workflow_id)", index = "workflow_id, created_at", index = "workflow_id, state", index = "state, ended_at")]
pub struct RunRow {
    pub id: Id<Run>,
    pub workflow_id: Id<Workflow>,
    /// None for a draft. Then the graph is in `draft`.
    pub version_id: Option<Id<Version>>,
    pub version: Option<u32>,
    pub draft: Json<Option<(Graph, Rules)>>,
    /// See `RunState`.
    pub state: String,
    /// Its id in the graph.
    pub trigger: String,
    /// call, schedule, event, webhook, workflow, test
    pub kind: String,
    pub run_as: UserId,
    pub started_by: Option<UserId>,
    /// Only this user sees it.
    pub only_for: Option<UserId>,
    /// The test of a single step.
    pub only_step: Option<String>,
    /// Follows everything that the run causes, also in other plugins.
    #[index]
    pub trace: String,
    /// The run that caused it, and how many there are in this row.
    pub cause_id: Option<Id<Run>>,
    pub depth: i64,
    /// The step of another run that waits for this one.
    pub parent_id: Option<Id<StepRun>>,
    pub parent_run_id: Option<Id<Run>>,
    pub again_id: Option<Id<Run>>,
    /// The step that failed, or what it waits for.
    pub step: Option<String>,
    pub about: Option<String>,
    pub bytes: i64,
    pub steps: i64,
    #[index]
    pub created_at: i64,
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
}
/// Also one for the trigger. Its output is what started the run.
#[table(visible = "parent(RunRow, run_id)", index = "run_id, round", index = "run_id, state")]
pub struct StepRow {
    /// Derived from run, step and round, so there is never a second one.
    pub id: Id<StepRun>,
    pub run_id: Id<Run>,
    pub step: String,
    /// `3.0`: the first round of a loop, in the fourth one of the loop around it.
    pub round: String,
    /// See `StepState`.
    pub state: String,
    pub way: Option<String>,
    /// How often it failed.
    pub tries: i64,
    /// How often it was begun since it failed last. More than one if the server stopped.
    pub starts: i64,
    pub error: Option<String>,
    pub about: Option<String>,
    /// The event it waits for.
    #[index]
    pub event: Option<String>,
    /// A job of Dispatch.
    #[index]
    pub job: Option<String>,
    pub child_id: Option<Id<Run>>,
    /// Ready: not before. Waiting: the longest.
    pub until: Option<i64>,
    /// Loops: how many there are, how many were begun, and how many are not over.
    pub rounds: Option<i64>,
    pub begun: i64,
    pub open: i64,
    /// Taken from another run, or from pinned data.
    pub copied: bool,
    pub input_size: u32,
    pub output_size: u32,
    pub started_at: Option<i64>,
    pub ended_at: Option<i64>,
}
/// What went into a step and came out. Loops also have `list`, and `r/000003` for the result of a round.
#[table(visible = "parent(StepRow, step_id)")]
pub struct ValueRow {
    #[id]
    pub step_id: Id<StepRun>,
    #[id]
    pub which: String,
    pub value: Json<Value>,
    pub size: u32,
}
/// The conversation of an agent.
#[table(visible = "parent(StepRow, step_id)")]
pub struct AgentRow {
    #[id]
    pub step_id: Id<StepRun>,
    /// `000042`, as an id is made of texts.
    #[id]
    pub n: String,
    pub item: Json<Value>,
    pub at: i64,
}
#[table(visible = "parent(WorkflowRow, workflow_id)")]
pub struct ApprovalRow {
    pub id: Id<Approval>,
    pub workflow_id: Id<Workflow>,
    #[index]
    pub run_id: Id<Run>,
    pub step_id: Id<StepRun>,
    pub only_for: Option<UserId>,
    pub name: String,
    pub text: String,
    pub until: Option<i64>,
    pub asked_at: i64,
    /// Without one, but with `answered_at`: nobody answered in time.
    pub yes: Option<bool>,
    pub note: String,
    pub answered_by: Option<UserId>,
    pub answered_at: Option<i64>,
}
#[table(visible = "parent(WorkflowRow, workflow_id)")]
pub struct PinRow {
    #[id]
    pub workflow_id: Id<Workflow>,
    /// Of a step or trigger.
    #[id]
    pub step: String,
    pub value: Json<Value>,
    pub pinned_by: UserId,
    pub pinned_at: i64,
}
/// The secret is in the encrypted store.
#[table(visible = "workspace")]
pub struct CredentialRow {
    pub id: Id<Credential>,
    pub name: String,
    pub how: Json<Option<How>>,
    pub hosts: Json<Vec<String>>,
    pub saved_by: UserId,
    pub saved_at: i64,
}
#[table(visible = "workspace")]
pub struct TemplateRow {
    pub id: Id<Template>,
    pub name: String,
    pub description: String,
    pub package: Json<Package>,
    pub saved_by: UserId,
    pub saved_at: i64,
}
