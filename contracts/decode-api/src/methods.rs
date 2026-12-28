//! What programs can ask.
use crate::{Contract, tables::*};
use std::collections::BTreeMap;
use twodb_contract::prelude::*;

/// What the key of a worker may do, as `twodb_identity::Limits`.
pub fn worker_limits() -> serde_json::Value {
    serde_json::json!({
        "calls": ["decode", "tworouter", "dispatch.worker.work", "dispatch.worker.report", "dispatch.worker.load"],
        "reads": ["decode"],
        "changes": ["decode__memory", "decode__session_memory", "decode__folder"],
    })
}

/// All workers, for other plugins of the server.
#[method("decode.workers", spaces = "none", allow_system)]
pub struct Machines {}
impl Returns for Machines { type Output = Vec<WorkerRow>; type Error = Error; }

/// What the agents of the workspace share: the instruction, prompts, skills, MCP servers and sub-agents. Also the workers
/// (machines) with their folders. Without files of skills and without memory.
#[method("decode.start", public, spaces = "none", tool = "read")]
pub struct Start {}
impl Returns for Start { type Output = Overview; type Error = Error; }
#[data]
pub struct Overview {
    pub instruction: Option<InstructionRow>,
    pub prompts: Vec<PromptRow>,
    pub skills: Vec<SkillRow>,
    pub mcp_servers: Vec<McpServerRow>,
    pub subagents: Vec<SubagentRow>,
    /// Of other plugins.
    pub agents: Vec<AgentRow>,
    pub workers: Vec<WorkerRow>,
    pub folders: Vec<FolderInfo>,
    pub preference: PreferenceRow,
}
#[data]
pub struct FolderInfo { pub folder: FolderRow, pub space: SpaceId }

/// Creates or changes one. Who changed it and when is filled in by the server.
#[method("decode.shared.save", public, interactive_only, spaces = "none")]
pub struct SaveShared { pub item: Shared }
impl Returns for SaveShared { type Output = (); type Error = Error; }
#[data]
pub enum Shared {
    Instruction { row: InstructionRow },
    Prompt { row: PromptRow },
    Skill { row: SkillRow },
    McpServer { row: McpServerRow },
    Subagent { row: SubagentRow },
}
/// Deletes a shared prompt, skill, MCP server or sub-agent for the whole workspace.
#[method("decode.shared.delete", public, interactive_only, spaces = "none")]
pub struct DeleteShared { pub item: SharedId }
impl Returns for DeleteShared { type Output = (); type Error = Error; }
#[data]
pub enum SharedId { Prompt { id: Id<PromptRow> }, Skill { id: Id<SkillRow> }, McpServer { id: Id<McpServerRow> }, Subagent { id: Id<SubagentRow> } }

/// The files of a skill, with what is in them, but without `SKILL.md` itself: its text is in `decode.start`.
#[method("decode.skill.files", public, spaces = "none", tool = "read")]
pub struct SkillFiles { pub skill: Id<SkillRow> }
impl Returns for SkillFiles { type Output = Vec<SkillFileRow>; type Error = Error; }
/// Creates a file of a skill, or replaces the one with this path.
#[method("decode.skill.save_file", public, interactive_only, spaces = "none")]
pub struct SaveSkillFile { pub file: SkillFileRow }
impl Returns for SaveSkillFile { type Output = (); type Error = Error; }
/// Deletes one file of a skill.
#[method("decode.skill.delete_file", public, interactive_only, spaces = "none")]
pub struct DeleteSkillFile { pub skill: Id<SkillRow>, pub path: String }
impl Returns for DeleteSkillFile { type Output = (); type Error = Error; }

/// Sets a secret of an MCP server. Without a value it is deleted. It cannot be read again here, only by workers.
#[method("decode.mcp_server.set_secret", public, interactive_only, spaces = "none")]
pub struct SetSecret { pub server: Id<McpServerRow>, pub name: String, pub value: Option<String> }
impl Returns for SetSecret { type Output = (); type Error = Error; }
/// The secrets of an MCP server. Only for workers, to start the server.
#[method("decode.mcp_server.secrets", public, spaces = "none", tool = false)]
pub struct ServerSecrets { pub server: Id<McpServerRow> }
impl Returns for ServerSecrets { type Output = BTreeMap<String, String>; type Error = Error; }
/// The same for a plugin of the server whose agent uses this server, e.g. Kinetic. It must not show them to anybody.
#[method("decode.mcp_server.secrets_for_plugin", spaces = "none")]
pub struct SecretsForPlugin { pub server: Id<McpServerRow> }
impl Returns for SecretsForPlugin { type Output = BTreeMap<String, String>; type Error = Error; }

/// A plugin says which agents it has now. All members see their titles. Those that are missing go from the list; what is only for them
/// counts nowhere then.
#[method("decode.agents.set", spaces = "none", allow_system)]
pub struct SetAgents { pub agents: Vec<NewAgent> }
impl Returns for SetAgents { type Output = (); type Error = Error; }
#[data]
pub struct NewAgent { /** Begins with the id of the plugin: `kinetic/<workflow>` */ pub name: String, pub title: String }

/// Saves the user's own setting whether they are away.
#[method("decode.preference.save", public, interactive_only, spaces = "none")]
pub struct SavePreference { pub away: bool }
impl Returns for SavePreference { type Output = PreferenceRow; type Error = Error; }

/// Whose memory it is.
#[data]
#[derive(Eq)]
#[serde(tag = "level", rename_all = "snake_case")]
pub enum MemoryOf {
    /// For every agent in the workspace.
    Global,
    /// `folder/twodb`, `agent/ask-fincal`
    Principal { name: String },
    Session { id: String },
}
/// Titles of memories, the last changed first. The text comes from `decode.memory.read`. If `of` is empty, it gives all of the
/// workspace, but not those of sessions.
#[method("decode.memory.list", public, spaces = "none", tool = "read")]
pub struct ListMemories { pub of: Vec<MemoryOf> }
impl Returns for ListMemories { type Output = Vec<MemoryInfo>; type Error = Error; }
#[data]
pub struct MemoryInfo { pub of: MemoryOf, pub title: String, pub edited_by: UserId, pub edited_at: i64 }
/// The text of one memory. Large and small letters in the title make no difference.
#[method("decode.memory.read", public, spaces = "none", tool = "read")]
pub struct ReadMemory { pub of: MemoryOf, pub title: String }
impl Returns for ReadMemory { type Output = String; type Error = Error; }
/// Creates a memory, or replaces the one with this title. All members and their agents can read it, unless it is of a session.
#[method("decode.memory.save", public, spaces = "none")]
pub struct SaveMemory { pub of: MemoryOf, pub title: String, pub text: String, /** The old title, to rename one. It must exist, and gets the title from above */ pub was: Option<String> }
impl Returns for SaveMemory { type Output = (); type Error = Error; }
/// Deletes a memory. Cannot be undone.
#[method("decode.memory.delete", public, spaces = "none")]
pub struct DeleteMemory { pub of: MemoryOf, pub title: String }
impl Returns for DeleteMemory { type Output = (); type Error = Error; }

/// Only for a worker, with its own key: when it has signed in, when it starts, and every few minutes. One key is one worker: after
/// signing in again, `decode.worker_taken` means that it needs a new id.
#[method("decode.worker.register", public, spaces = "none", tool = false)]
pub struct RegisterWorker {
    pub id: Id<WorkerRow>,
    /// Counts only the first time.
    pub name: String,
    pub address: Option<String>,
    pub fingerprint: Option<String>,
    pub system: String,
    pub version: String,
    pub commands: bool,
}
impl Returns for RegisterWorker { type Output = WorkerRow; type Error = Error; }
/// Only for a worker, with its own key: a notification for its owner in browsers, also when Decode is closed there. It passes the push
/// services of the browsers, encrypted, and says nothing of the chat but its name.
#[method("decode.worker.notify", public, spaces = "none", tool = false)]
pub struct NotifyOwner { pub session: String, pub title: String, pub what: Notice }
impl Returns for NotifyOwner { type Output = (); type Error = Error; }
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Notice {
    /// It has a question.
    Waiting,
    Done,
    Failed,
}
/// Gives a worker of the user another name in the list.
#[method("decode.worker.rename", public, interactive_only, spaces = "none")]
pub struct RenameWorker { pub id: Id<WorkerRow>, pub name: String }
impl Returns for RenameWorker { type Output = (); type Error = Error; }
/// Takes a worker of the user off the list, with its folders. Nothing is deleted on the machine, but no app can connect any more.
#[method("decode.worker.remove", public, interactive_only, spaces = "none")]
pub struct RemoveWorker { pub id: Id<WorkerRow> }
impl Returns for RemoveWorker { type Output = (); type Error = Error; }

/// Changes whose memory the agents in this folder use: that of all folders with this name. The folder on the machine keeps its name.
#[method("decode.folder.rename", public, interactive_only, spaces = "none")]
pub struct RenameFolder { pub id: Id<FolderRow>, pub name: String }
impl Returns for RenameFolder { type Output = (); type Error = Error; }
/// Changes how the apps show a folder of the user, and nothing else. Without a title they show its name.
#[method("decode.folder.set_title", public, interactive_only, spaces = "none")]
pub struct SetFolderTitle { pub id: Id<FolderRow>, pub title: Option<String> }
impl Returns for SetFolderTitle { type Output = (); type Error = Error; }
/// Moves a folder with its sessions to another space.
#[method("decode.folder.move", public, interactive_only, spaces = "none")]
pub struct MoveFolder { pub id: Id<FolderRow>, pub space: SpaceId }
impl Returns for MoveFolder { type Output = (); type Error = Error; }
/// Takes a folder off the list. Nothing is deleted on the machine.
#[method("decode.folder.remove", public, interactive_only, spaces = "none")]
pub struct RemoveFolder { pub id: Id<FolderRow> }
impl Returns for RemoveFolder { type Output = (); type Error = Error; }

/// Shows a worker who somebody is, so that an app never gives it its own key. Only for the owner of the worker, for one use within
/// a minute.
#[method("decode.ticket.create", public, interactive_only, spaces = "none")]
pub struct CreateTicket { pub worker: Id<WorkerRow> }
impl Returns for CreateTicket { type Output = Ticket; type Error = Error; }
#[data]
pub struct Ticket { pub ticket: String, pub expires: i64 }
/// Tells a worker who made this ticket. Only for the worker it was made for, with its own key.
#[method("decode.ticket.check", public, spaces = "none", tool = false)]
pub struct CheckTicket { pub ticket: String }
impl Returns for CheckTicket { type Output = UserId; type Error = Error; }
