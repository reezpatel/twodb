use agent_core::{Conditions, Exchange, Quota, Result, Settings};
use async_trait::async_trait;
use std::{path::PathBuf, sync::Arc};

/// What this crate does not know: the machine, its files and its settings. The program or plugin around it knows them.
#[async_trait]
pub trait Host: Send + Sync {
    /// Puts together everything for a session: when it is made, and each time it is opened again. An error is shown to the user and
    /// the session is not opened. What only partly works, e.g. one MCP server, belongs into `Opened::notes`.
    async fn open(&self, o: &Opening) -> Result<Opened>;
    /// Nobody uses the session any more: its MCP servers can end. Also called if opening it failed later.
    async fn close(&self, session: &str);
    /// The session was deleted, so what was kept for it can go, e.g. long outputs. Also called for each of its sub-agents.
    async fn deleted(&self, _session: &str) {}
    /// All that can be chosen, the usual one first. Empty if they are not known.
    async fn models(&self) -> Vec<ModelChoice>;
    /// What is left on the account of this model. `None` if nobody tells it.
    async fn quota(&self, _model: &str) -> Result<Option<Quota>> {
        Ok(None)
    }
    /// For pokes that wait for a command. Gets the id of the session, also of a sub-agent.
    fn conditions(&self) -> Option<Arc<dyn Conditions>> {
        None
    }
    /// Each request to a model, for an inspector. Must not block.
    fn exchange(&self, _session: &str, _x: Exchange) {}
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Opening {
    pub session: String,
    /// Absolute. `None` in a plugin on the server, which has no folders.
    pub folder: Option<PathBuf>,
    /// Those that the client gave. They come on top of the ones of the host.
    pub mcp: Vec<McpServer>,
    /// What a client that knows the host says about the session: `_meta["io.twodb/session"]`. `Null` without it. It is not saved, and a
    /// session that is opened with something else is put together anew.
    pub more: More,
}
/// `Debug` shows nothing, as it can contain keys.
#[derive(Clone, PartialEq, Default)]
pub struct More(pub serde_json::Value);
impl std::fmt::Debug for More {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("More(..)")
    }
}
pub struct Opened {
    /// `model` is the usual one. What the user chose for the session is put in its place.
    pub settings: Settings,
    /// Prompts that the user can start with `/name`. Those of this crate, e.g. `/compact`, are not in here.
    pub commands: Vec<Command>,
    /// For the user, e.g. that a file could not be read.
    pub notes: Vec<String>,
}
/// `/name some words` sends `prompt`, with `$ARGUMENTS` replaced by the words, and `$1`, `$2`, .. by single ones. If there is neither,
/// the words are put below it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Command {
    pub name: String,
    pub description: String,
    /// What to write after it, e.g. `file`. `None` if it takes nothing.
    pub hint: Option<String>,
    pub prompt: String,
}
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ModelChoice {
    pub id: String,
    pub name: String,
    /// How much it can read, in tokens. A client that knows the host gets this and the next one as `_meta["io.twodb/model"]`.
    pub context: Option<u64>,
    pub thinks: bool,
}

/// `Debug` shows only the name, as the rest can contain keys.
#[derive(Clone, PartialEq, Eq)]
pub struct McpServer {
    pub name: String,
    pub how: McpHow,
}
#[derive(Clone, PartialEq, Eq)]
pub enum McpHow {
    Program { command: PathBuf, args: Vec<String>, env: Vec<(String, String)> },
    /// Streamable HTTP.
    Http { url: String, headers: Vec<(String, String)> },
}
impl std::fmt::Debug for McpServer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "McpServer({})", self.name)
    }
}
