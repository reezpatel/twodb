use crate::{End, Entry, Poke, Question, Session};
use std::sync::Arc;

/// Told to whoever shows the session. Must not block. The first argument is the session, also of a sub-agent.
pub type Events = Arc<dyn Fn(&str, Event) + Send + Sync>;

#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    /// It is saved. Whoever has all entries has everything; the others are only for showing it live.
    Saved(Entry),
    Text(String),
    Thinking(String),
    /// The model begins to write a call.
    Calling { call: String, name: String },
    /// Output of a running tool.
    Progress { call: String, text: String },
    /// The pieces of the reply so far are void: it is asked again, at `at`.
    Again { why: String, at: i64 },
    State(State),
    /// The session started this sub-agent. Comes before everything of the sub-agent itself.
    Child(Session),
    /// All pokes of the session.
    Pokes(Vec<Poke>),
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    Working,
    Waiting { call: String, questions: Vec<Question> },
    Sleeping { call: String, until: i64, reason: String },
    /// The conversation is being shortened.
    Shortening,
    /// No turn is running. `None` if there was none yet, or it is left open for an answer.
    Idle(Option<End>),
}

/// For nobody.
pub fn silent() -> Events {
    Arc::new(|_, _| {})
}
