use crate::Contract;
use twodb_contract::prelude::*;

/// The agents this worker knows, whether they are installed or not.
#[method("worker.agent.list", public)]
pub struct ListAgents;
impl Returns for ListAgents {
    type Output = Vec<AgentInfo>;
    type Error = Error;
}
/// Looks again whether it is installed and signed in.
#[method("worker.agent.check", public)]
pub struct CheckAgent {
    pub agent: String,
}
impl Returns for CheckAgent {
    type Output = AgentInfo;
    type Error = Error;
}
#[data]
pub struct AgentInfo {
    /// `decode`, `claude`, `antigravity`, or the name from the settings.
    pub id: String,
    pub name: String,
    pub version: Option<String>,
    pub ready: bool,
    /// What is missing, with what to do about it.
    pub problem: Option<String>,
}

/// The list for `/`. Before the first message it is the one that this agent had last in this folder.
#[method("worker.compose.commands", public)]
pub struct Commands {
    pub agent: String,
    pub folder: String,
    pub session: Option<String>,
}
impl Returns for Commands {
    type Output = Vec<CommandInfo>;
    type Error = Error;
}
#[data]
pub struct CommandInfo {
    /// Without the `/`.
    pub name: String,
    pub description: String,
    /// What to write after it.
    pub hint: Option<String>,
    /// A saved prompt that the worker puts in, not a command of the agent.
    pub prompt: bool,
}

/// Files and folders for `@`.
#[method("worker.compose.find", public)]
pub struct Find {
    pub folder: String,
    /// Files that this session used come first.
    pub session: Option<String>,
    /// What was typed after the `@`. If empty: files used last, and changed ones.
    pub text: String,
}
impl Returns for Find {
    type Output = Found;
    type Error = Error;
}
#[data]
pub struct Found {
    pub files: Vec<FoundFile>,
    /// The folder is too large, so not all of it was looked at.
    pub cut: bool,
}
#[data]
pub struct FoundFile {
    /// From the folder of the session, or a full one if it is outside. A folder ends with `/`.
    pub path: String,
    /// Which letters of `path` fit, counted in characters from 0.
    pub matched: Vec<u32>,
    pub outside: bool,
    /// Git ignores it.
    pub ignored: bool,
}
