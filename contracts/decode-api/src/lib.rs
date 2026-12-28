#![doc = include_str!("../README.md")]
mod methods;
mod own;
mod tables;
pub use methods::*;
pub use own::*;
pub use tables::*;
use twodb_contract::prelude::*;
contract!(
    "decode",
    methods = [
        Start, SaveShared, DeleteShared, SkillFiles, SaveSkillFile, DeleteSkillFile, SetSecret, ServerSecrets, SecretsForPlugin, SetAgents, SavePreference,
        ListOwn, SaveOwn, DeleteOwn, SetOwnSecret, UseShared, ForAgent, AdoptSkills,
        ListMemories, ReadMemory, SaveMemory, DeleteMemory,
        RegisterWorker, NotifyOwner, RenameWorker, RemoveWorker, RenameFolder, SetFolderTitle, MoveFolder, RemoveFolder, CreateTicket, CheckTicket, Machines
    ],
    tables = [InstructionRow, PromptRow, SkillRow, SkillFileRow, McpServerRow, SubagentRow, AgentRow, MemoryRow, SessionMemoryRow, WorkerRow, FolderRow, PreferenceRow]
);
