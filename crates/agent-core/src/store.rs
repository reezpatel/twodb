use crate::{Entry, Item, Result};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// Keeps sessions.
#[async_trait]
pub trait Store: Send + Sync {
    /// An error if the id exists.
    async fn create(&self, s: &Session) -> Result<()>;
    async fn session(&self, id: &str) -> Result<Option<Session>>;
    /// All that are not sub-agents, each with the time of its last entry if it has one. The one that was used last comes first.
    async fn sessions(&self) -> Result<Vec<(Session, Option<i64>)>>;
    /// Replaces [`Session::about`].
    async fn set_about(&self, id: &str, about: &Map<String, Value>) -> Result<()>;
    /// All sub-agents started by this session, the oldest first.
    async fn children(&self, id: &str) -> Result<Vec<Session>>;
    /// With everything that belongs to it, also its children.
    async fn delete(&self, id: &str) -> Result<()>;
    /// Those after `after`, in their order.
    async fn entries(&self, session: &str, after: u64) -> Result<Vec<Entry>>;
    async fn pokes(&self, session: &str) -> Result<Vec<Poke>>;
    /// All of it or nothing. When it returns, it is on the disk. Gives the new entries with their numbers.
    async fn save(&self, session: &str, at: i64, change: Change) -> Result<Vec<Entry>>;
}
#[derive(Debug, Clone, Default)]
pub struct Change {
    pub items: Vec<Item>,
    /// Replaces all pokes of the session.
    pub pokes: Option<Vec<Poke>>,
}
impl From<Vec<Item>> for Change {
    fn from(items: Vec<Item>) -> Self {
        Change { items, pokes: None }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Session {
    pub id: String,
    /// Of a sub-agent: who started it, and in which call.
    pub parent: Option<String>,
    pub parent_call: Option<String>,
    /// The name of its settings, for a sub-agent that has some.
    pub agent: Option<String>,
    pub title: String,
    pub created: i64,
    /// For the program around it, e.g. the folder. The loop does not look at it.
    #[serde(default)]
    pub about: Map<String, Value>,
}

/// A prompt that is given to the agent later, once its turn is over.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Poke {
    pub id: String,
    pub prompt: String,
    pub when: When,
    /// How often in all.
    pub times: u32,
    /// How often it came already.
    pub done: u32,
    pub paused: bool,
    pub created: i64,
    /// The next time it is due, or its condition is looked at. `None` for a job.
    pub next: Option<i64>,
    /// It is due, but the agent was not free yet. With the output of its condition.
    pub due: Option<String>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum When {
    /// As soon as the turn is over.
    Now,
    After { ms: i64 },
    /// `0 9 * * *`, in this time zone, e.g. `Asia/Kolkata`.
    Cron { cron: String, zone: String },
    Job { job: String },
    /// When the command ends with 0. Looked at every `every` ms until `until`; then the agent is told that it did not happen.
    Command { command: String, every: i64, until: i64 },
}
