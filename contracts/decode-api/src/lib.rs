#![doc = include_str!("../README.md")]
mod methods;
mod tables;
pub use methods::*;
pub use tables::*;
use twodb_contract::prelude::*;
contract!(
    "decode",
    methods = [
        Start, SaveShared, DeleteShared, SkillFiles, SaveSkillFile, DeleteSkillFile, SetSecret, ServerSecrets, SecretsForPlugin, SetAgents, SavePreference,
        ListMemories, ReadMemory, SaveMemory, DeleteMemory,
        RegisterWorker, NotifyOwner, RenameWorker, RemoveWorker, RenameFolder, MoveFolder, RemoveFolder, CreateTicket, CheckTicket, Machines
    ],
    tables = [InstructionRow, PromptRow, SkillRow, SkillFileRow, McpServerRow, SubagentRow, AgentRow, MemoryRow, SessionMemoryRow, WorkerRow, FolderRow, PreferenceRow]
);
