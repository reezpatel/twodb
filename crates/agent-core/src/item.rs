//! What is saved of a session: a list that only grows. Everything else follows from it, e.g. an open
//! question is a call of `ask_user` without a result.
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// One line of the list. `n` starts at 1 and has no gaps.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    pub n: u64,
    /// In milliseconds since 1970.
    pub at: i64,
    pub item: Item,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Item {
    /// Starts a turn.
    User { parts: Vec<Part>, from: Origin },
    /// A whole reply of the model. Saved before any of its tools runs.
    Reply(Reply),
    /// Saved right before a tool runs. Without it, a call without a result was never begun.
    Started { call: String },
    Result { call: String, output: Output },
    /// The agent sleeps in this call until then.
    Sleeping { call: String, until: i64, reason: String },
    /// Stands for everything up to and including the entry `upto`.
    Summary { upto: u64, text: String },
    /// Results up to and including this entry are no longer shown to the model.
    Cleared { upto: u64 },
    Plan { steps: Vec<Step> },
    /// Ends a turn.
    End { end: End },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Part {
    Text { text: String },
    Image(Image),
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Image {
    /// `image/png`, ..
    pub kind: String,
    /// In base64.
    pub data: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Origin {
    Person,
    /// The `turn`th of `times`.
    Poke { id: String, turn: u32, times: u32 },
    /// The task of a sub-agent.
    Parent,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Reply {
    pub model: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub thinking: String,
    #[serde(default)]
    pub calls: Vec<Call>,
    /// What the provider wants back unchanged, e.g. signed thinking. Only for the model it came from.
    #[serde(default)]
    pub more: Map<String, Value>,
    #[serde(default)]
    pub usage: Usage,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Call {
    pub id: String,
    pub name: String,
    /// As the model wrote it. It may be wrong JSON.
    pub input: String,
    #[serde(default)]
    pub more: Map<String, Value>,
}
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct Usage {
    /// With the cached ones.
    pub input: Option<u64>,
    pub cached: Option<u64>,
    /// With those for thinking.
    pub output: Option<u64>,
}

/// The result of a tool.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Output {
    /// For the model.
    pub text: String,
    #[serde(default)]
    pub images: Vec<Image>,
    /// It did not work. The model is told and decides what to do.
    #[serde(default)]
    pub failed: bool,
    /// Only for screens, e.g. a diff.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show: Option<Value>,
}
impl Output {
    pub fn text(text: impl Into<String>) -> Self {
        Output { text: text.into(), ..Output::default() }
    }
    pub fn failed(text: impl Into<String>) -> Self {
        Output { text: text.into(), failed: true, ..Output::default() }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Step {
    pub text: String,
    pub state: StepState,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepState {
    Open,
    Doing,
    Done,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Question {
    pub question: String,
    /// The recommended one first.
    #[serde(default)]
    pub options: Vec<String>,
    /// Several options may be chosen.
    #[serde(default)]
    pub multiple: bool,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Answer {
    /// Chosen options and own text.
    Given { chosen: Vec<String>, text: String },
    Skipped,
}

/// How a turn ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum End {
    Done,
    /// By the user.
    Stopped,
    /// `code` never changes, e.g. `model.sign_in`, `model.refused`, `limit.rounds`, `loop.repeated`.
    Failed { code: String, message: String },
}
