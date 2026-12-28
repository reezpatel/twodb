use crate::{Image, Part, ToolInfo, Usage};
use async_trait::async_trait;
use futures_util::stream::BoxStream;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{fmt, sync::Arc, time::Duration};

/// Streams replies. It does not try again by itself: the loop does.
#[async_trait]
pub trait Model: Send + Sync {
    async fn stream(&self, r: ModelRequest) -> Result<ModelStream, ModelError>;
    /// What is known about a model, if anything.
    async fn info(&self, model: &str) -> Option<ModelInfo>;
}
pub type ModelStream = BoxStream<'static, Result<ModelEvent, ModelError>>;

#[derive(Debug, Clone)]
pub struct ModelRequest {
    /// The same for a whole conversation, so that the provider can use its cache.
    pub session: String,
    pub model: String,
    pub system: Arc<str>,
    pub messages: Vec<Message>,
    pub tools: Arc<[ToolInfo]>,
    pub effort: Option<Effort>,
    pub max_output: Option<u64>,
}
/// Valid for every provider: each call has exactly one result, right after its reply.
#[derive(Debug, Clone, PartialEq)]
pub enum Message {
    User(Vec<Part>),
    Reply(crate::Reply),
    Result { call: String, name: String, text: String, images: Vec<Image>, failed: bool },
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Effort {
    Off,
    Low,
    Medium,
    High,
    Max,
}

/// A good stream has exactly one `Finish`. One that ends without it broke off.
#[derive(Debug, Clone, PartialEq)]
pub enum ModelEvent {
    Text(String),
    Thinking(String),
    /// The next call. `index` counts from 0.
    Call { index: usize, id: String, name: String, more: Map<String, Value> },
    /// A further piece of its input.
    Input { index: usize, text: String },
    /// For [`Reply::more`](crate::Reply). Lists under the same key are joined, other values replaced.
    More(Map<String, Value>),
    Usage(Usage),
    Finish(Finish),
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Finish {
    Stop,
    Calls,
    /// No room was left. The last call may be cut off.
    Length,
    Refused,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelInfo {
    /// In tokens, for request and reply together.
    pub context: Option<u64>,
    pub max_output: Option<u64>,
    pub sees_images: bool,
    /// It can think before it answers. Not all providers tell.
    pub thinks: bool,
}

/// What is left on the account that a model uses.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Quota {
    /// Its name.
    pub account: String,
    /// Empty without a `problem`: it has none.
    pub limits: Vec<QuotaLimit>,
    /// When the provider said so, in milliseconds since 1970.
    pub checked: Option<i64>,
    /// Why there are no newer numbers.
    pub problem: Option<String>,
}
/// Such as the 5 hours of a subscription, or the money on an account.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct QuotaLimit {
    pub name: String,
    /// `percent`, `tokens`, `credits` or `usd`.
    pub unit: String,
    pub used: Option<f64>,
    pub limit: Option<f64>,
    pub left: Option<f64>,
    /// When it starts again, in milliseconds since 1970.
    pub resets: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelError {
    pub problem: Problem,
    pub message: String,
    pub retry_after: Option<Duration>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Problem {
    // Worth another try.
    Network,
    Server,
    RateLimit,
    BrokeOff,
    // The conversation has to become shorter.
    TooLong,
    // Not worth it.
    Request,
    SignIn,
    /// Nothing is left at the provider.
    Empty,
    NoModel,
}
impl Problem {
    pub fn again(self) -> bool {
        matches!(self, Problem::Network | Problem::Server | Problem::RateLimit | Problem::BrokeOff)
    }
}
impl ModelError {
    pub fn new(problem: Problem, message: impl Into<String>) -> Self {
        ModelError { problem, message: message.into(), retry_after: None }
    }
}
impl fmt::Display for ModelError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for ModelError {}
