//! What workers and apps keep offline.
use crate::Contract;
use std::collections::BTreeMap;
use twodb_contract::prelude::*;

/// Added to every session. There is only one, with the id of [`InstructionRow::the_id`].
#[table(sync, visible = "workspace")]
pub struct InstructionRow {
    pub id: Id<InstructionRow>,
    pub text: String,
    pub edited_by: UserId,
    pub edited_at: i64,
}
impl InstructionRow {
    pub fn the_id() -> Id<InstructionRow> {
        Id::derived("decode.instruction", "")
    }
}

/// Written as `/name`.
#[table(sync, visible = "workspace")]
pub struct PromptRow {
    pub id: Id<PromptRow>,
    pub name: String,
    pub description: String,
    /// `$ARGUMENTS` is what was typed after the name.
    pub text: String,
    pub edited_by: UserId,
    pub edited_at: i64,
}

/// For whom a skill, an MCP server or a sub-agent is. A list with several counts for each of them, and without a list it is for all. If all
/// that a list names is gone, it counts nowhere: it never becomes one for all by itself.
#[data]
#[derive(Eq, Hash, PartialOrd, Ord)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Scope {
    /// All folders and agents in this space.
    Space { id: SpaceId },
    /// The real folder on one machine, not others with its name. Its path is only known to its owner.
    Folder { id: Id<FolderRow> },
    /// An agent of a plugin, such as `kinetic/<workflow>`.
    Agent { name: String },
    /// A sub-agent from the settings, wherever it is started. What starts it does not get this.
    Subagent { id: Id<SubagentRow> },
}

#[table(sync, visible = "workspace")]
pub struct SkillRow {
    pub id: Id<SkillRow>,
    /// Small letters, digits and `-`.
    pub name: String,
    /// When to use it. The model sees this in every session.
    pub description: String,
    /// What follows in `SKILL.md` after the name and description.
    pub text: String,
    pub enabled: bool,
    pub edited_by: UserId,
    pub edited_at: i64,
    pub scopes: Json<Option<Vec<Scope>>>,
    /// Claude Code and Antigravity get it too. Only for all or for spaces.
    pub for_others: bool,
}
/// A file beside `SKILL.md`.
#[table(sync, visible = "parent(SkillRow, skill_id)")]
pub struct SkillFileRow {
    #[id]
    pub skill_id: Id<SkillRow>,
    /// Such as `scripts/check.py`.
    #[id]
    pub path: String,
    /// Text, or base64.
    pub data: String,
    pub base64: bool,
    pub executable: bool,
}

/// Has a command or an address. `${NAME}` in the arguments, variables, headers and the address stands for a secret.
#[table(sync, visible = "workspace")]
pub struct McpServerRow {
    pub id: Id<McpServerRow>,
    pub name: String,
    pub command: Option<String>,
    pub arguments: Json<Vec<String>>,
    pub variables: Json<BTreeMap<String, String>>,
    pub address: Option<String>,
    pub headers: Json<BTreeMap<String, String>>,
    /// Names of those that have a value. The server changes this.
    pub secrets: Json<Vec<String>>,
    pub enabled: bool,
    pub edited_by: UserId,
    /// Also when a secret got another value.
    pub edited_at: i64,
    pub scopes: Json<Option<Vec<Scope>>>,
}

/// An agent that another one can start.
#[table(sync, visible = "workspace")]
pub struct SubagentRow {
    pub id: Id<SubagentRow>,
    /// Small letters, digits and `-`.
    pub name: String,
    /// When to use it.
    pub description: String,
    pub instructions: String,
    /// Without one, that of the agent which starts it.
    pub model: Option<String>,
    /// Without a list, all tools.
    pub tools: Json<Option<Vec<String>>>,
    pub enabled: bool,
    pub edited_by: UserId,
    pub edited_at: i64,
    /// Which agents can start it. Never a sub-agent.
    pub scopes: Json<Option<Vec<Scope>>>,
    /// In place of those of the agent that starts it. Without a list, it has the same as that one. What is only for this sub-agent comes on
    /// top in both cases.
    pub skills: Json<Option<Vec<Id<SkillRow>>>>,
    pub mcp_servers: Json<Option<Vec<Id<McpServerRow>>>>,
}

/// An agent of another plugin, so that skills and servers can be only for it. The plugin says which ones there are.
#[table(sync, visible = "workspace")]
pub struct AgentRow {
    /// [`AgentRow::id_of`]
    pub id: Id<AgentRow>,
    /// As in [`Scope::Agent`]: `kinetic/<workflow>`. Begins with the id of the plugin.
    pub name: String,
    /// For people.
    pub title: String,
}
impl AgentRow {
    pub fn id_of(name: &str) -> Id<AgentRow> {
        Id::derived("decode.agent", name)
    }
}

/// What agents remember. All members and their agents read it.
#[table(sync, visible = "workspace")]
pub struct MemoryRow {
    /// [`MemoryRow::id_of`], so the same title on two machines is the same row.
    pub id: Id<MemoryRow>,
    /// Empty for everybody, otherwise whose it is: `folder/twodb` for a project, `agent/ask-fincal` for the agent of a plugin.
    #[index]
    pub principal: String,
    pub title: String,
    pub text: String,
    pub edited_by: UserId,
    pub edited_at: i64,
}
impl MemoryRow {
    pub fn id_of(principal: &str, title: &str) -> Id<MemoryRow> {
        Id::derived("decode.memory", &format!("{}/{principal}{}", principal.len(), title.to_lowercase()))
    }
}
/// Only for one session.
#[table(sync, visible = "owner", owner = "user_id")]
pub struct SessionMemoryRow {
    /// [`SessionMemoryRow::id_of`]
    pub id: Id<SessionMemoryRow>,
    pub user_id: UserId,
    #[index]
    pub session: String,
    pub title: String,
    pub text: String,
    pub edited_at: i64,
}
impl SessionMemoryRow {
    pub fn id_of(user: UserId, session: &str, title: &str) -> Id<SessionMemoryRow> {
        Id::derived("decode.session_memory", &format!("{user}/{}/{session}{}", session.len(), title.to_lowercase()))
    }
}

/// A machine with a worker. Belongs to one user.
#[table(sync, visible = "workspace")]
pub struct WorkerRow {
    pub id: Id<WorkerRow>,
    #[index]
    pub user_id: UserId,
    pub name: String,
    /// Where apps reach it in the private network, such as `100.69.1.2:4700`. Without one, only from the machine itself.
    pub address: Option<String>,
    /// SHA-256 of its certificate, in hex. An app must refuse any other one.
    pub fingerprint: Option<String>,
    /// linux, macos
    pub system: String,
    pub version: String,
    /// `false`: nothing can start a program there.
    pub commands: bool,
    /// The key it signs in with. Another one cannot change this row.
    pub key: String,
    pub seen_at: i64,
    pub added_at: i64,
}

/// A folder in which there are sessions. In exactly one space, and its sessions follow it.
#[table(sync, spaces, visible = "owner", owner = "user_id")]
pub struct FolderRow {
    /// [`FolderRow::id_of`]
    pub id: Id<FolderRow>,
    pub user_id: UserId,
    #[index]
    pub worker_id: Id<WorkerRow>,
    pub path: String,
    /// Also decides whose memory it uses: `folder/<name>`.
    pub name: String,
    pub added_at: i64,
    /// Only how the apps show it. Without one, the name.
    pub title: Option<String>,
}
impl FolderRow {
    pub fn id_of(worker: Id<WorkerRow>, path: &str) -> Id<FolderRow> {
        Id::derived("decode.folder", &format!("{worker}/{path}"))
    }
}

#[table(sync, visible = "owner", owner = "user_id")]
pub struct PreferenceRow {
    /// [`PreferenceRow::id_of`]
    pub id: Id<PreferenceRow>,
    pub user_id: UserId,
    /// No question waits: the first option is taken.
    pub away: bool,
}
impl PreferenceRow {
    pub fn id_of(user: UserId) -> Id<PreferenceRow> {
        Id::derived("decode.preference", &user.to_string())
    }
}
