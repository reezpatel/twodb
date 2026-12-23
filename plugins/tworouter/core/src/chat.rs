//! One chat request, the same for all providers.
use crate::{Kind, Live, Result, RouterError, provider::post, wire::Decode};
use bytes::Bytes;
use eventsource_stream::{Event, EventStreamError, Eventsource};
use futures_util::{StreamExt, stream::{self, BoxStream}};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::{collections::VecDeque, time::Duration};

/// Some models think for minutes without a word.
const SILENCE: Duration = Duration::from_secs(300);

/// The body of `/v1/chat/completions`.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct ChatRequest {
    pub model: String,
    pub messages: Vec<Value>,
    #[serde(default)]
    pub stream: Option<bool>,
    #[serde(default)]
    pub stream_options: Option<Value>,
    #[serde(default)]
    pub temperature: Option<f64>,
    #[serde(default)]
    pub top_p: Option<f64>,
    #[serde(default)]
    pub stop: Option<Value>,
    #[serde(default)]
    pub max_tokens: Option<u64>,
    #[serde(default)]
    pub max_completion_tokens: Option<u64>,
    #[serde(default)]
    pub reasoning_effort: Option<String>,
    /// Another name for `reasoning_effort`.
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub tools: Option<Vec<Value>>,
    #[serde(default)]
    pub tool_choice: Option<Value>,
    #[serde(default)]
    pub response_format: Option<Value>,
    #[serde(default)]
    pub n: Option<u64>,
    /// Options only some providers know.
    #[serde(flatten)]
    pub more: Map<String, Value>,
}

/// How much a model should think.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Effort {
    Off,
    Low,
    Medium,
    High,
    Max,
}

impl ChatRequest {
    pub fn parse(body: Value) -> Result<Self> {
        let wrong = |why: String| RouterError::new(Kind::Request, why);
        let r: ChatRequest = serde_json::from_value(body).map_err(|e| wrong(format!("The request is wrong: {e}.")))?;
        if r.messages.is_empty() {
            return Err(wrong("`messages` is empty.".into()));
        }
        for (i, m) in r.messages.iter().enumerate() {
            if !["system", "developer", "user", "assistant", "tool"].contains(&m["role"].as_str().unwrap_or_default()) {
                return Err(wrong(format!("Message {i} has no known role.")));
            }
        }
        if r.n.is_some_and(|n| n > 1) {
            return Err(RouterError::new(Kind::Unsupported, "`n` can only be 1."));
        }
        r.effort()?;
        Ok(r)
    }
    pub fn effort(&self) -> Result<Option<Effort>> {
        let Some(e) = self.reasoning_effort.as_deref().or(self.effort.as_deref()) else { return Ok(None) };
        Ok(Some(match e {
            "off" | "none" => Effort::Off,
            "minimal" | "low" => Effort::Low,
            "medium" => Effort::Medium,
            "high" => Effort::High,
            "xhigh" | "max" => Effort::Max,
            _ => return Err(RouterError::new(Kind::Request, "`reasoning_effort` must be off, low, medium, high or max.")),
        }))
    }
    pub fn max_output(&self) -> Option<u64> {
        self.max_completion_tokens.or(self.max_tokens)
    }
    pub fn tools(&self) -> impl Iterator<Item = Tool<'_>> {
        self.tools.iter().flatten().filter_map(Tool::read)
    }
    /// Whether the caller asked for a last piece with only the usage.
    pub fn wants_usage(&self) -> bool {
        self.stream_options.as_ref().is_some_and(|o| o["include_usage"] == true)
    }
    /// The options that are neither used nor understood.
    pub(crate) fn note_more(&self, ignored: &mut Vec<String>) {
        ignored.extend(self.more.keys().filter(|k| !["user", "metadata", "store", "parallel_tool_calls"].contains(&&***k)).cloned());
    }
}

/// `{"type": "function", "function": {..}}`, or the same without the outer part.
pub struct Tool<'a> {
    pub name: &'a str,
    pub description: &'a str,
    pub parameters: Value,
}
impl Tool<'_> {
    fn read(v: &Value) -> Option<Tool<'_>> {
        let f = v.get("function").unwrap_or(v);
        let parameters = f.get("parameters").filter(|p| p.is_object()).cloned().unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
        Some(Tool { name: f["name"].as_str()?, description: f["description"].as_str().unwrap_or_default(), parameters })
    }
}

/// What every provider's reply is turned into.
#[derive(Debug, Clone, PartialEq)]
pub enum ChatEvent {
    Text(String),
    Thinking(String),
    /// `more` is what the provider wants to have back, e.g. a signature.
    ToolStart { index: usize, id: String, name: String, more: Map<String, Value> },
    /// A piece of the JSON.
    ToolArgs { index: usize, text: String },
    /// Something only this provider has, for the message.
    More(Map<String, Value>),
    Finish(Finish),
    /// Can come more than once; the last one counts.
    Usage(Usage),
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Finish {
    Stop,
    ToolCalls,
    Length,
    ContentFilter,
}
impl Finish {
    pub fn as_str(self) -> &'static str {
        match self {
            Finish::Stop => "stop",
            Finish::ToolCalls => "tool_calls",
            Finish::Length => "length",
            Finish::ContentFilter => "content_filter",
        }
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Usage {
    /// With the cached ones.
    pub input: Option<u64>,
    pub cached: Option<u64>,
    /// With those for thinking.
    pub output: Option<u64>,
    pub thinking: Option<u64>,
}

pub type ChatStream = BoxStream<'static, Result<ChatEvent>>;

impl Live<'_> {
    /// Sends the request; `r.model` is the provider's own name. Gives the reply and the options that were
    /// left out. It always streams, so there is only one way to read each provider.
    pub async fn chat(&self, r: &ChatRequest) -> Result<(ChatStream, Vec<String>)> {
        let wire = &self.provider.wire;
        let mut ignored = vec![];
        let body = wire.body(self.account, r, &mut ignored)?;
        ignored.sort();
        ignored.dedup();
        let mut http = post(self.http, &self.account.url(wire.path()))?.header("accept", "text/event-stream");
        for (k, v) in wire.headers() {
            http = http.header(*k, *v);
        }
        let sent = tokio::time::timeout(SILENCE, self.signed(http)?.json(&body).send());
        let reply = sent.await.map_err(|_| silent())??;
        if !reply.status().is_success() {
            return Err(RouterError::read(reply).await);
        }
        let kind = reply.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or_default();
        if kind.contains("json") {
            // It does not stream. That is one big piece.
            let text = tokio::time::timeout(SILENCE, crate::error::limited_text(reply)).await.map_err(|_| silent())??;
            let body = stream::once(async move { Ok(Bytes::from(format!("data: {}\n\n", text.replace(['\r', '\n'], " ")))) });
            return Ok((read(body.boxed(), wire.decoder()), ignored));
        }
        Ok((read(reply.bytes_stream().map(|b| b.map_err(RouterError::from)).boxed(), wire.decoder()), ignored))
    }
}
fn silent() -> RouterError {
    RouterError::new(Kind::Timeout, "The provider did not answer in time.")
}

/// Turns server-sent events into ours.
pub fn read(body: BoxStream<'static, Result<Bytes>>, decode: Box<dyn Decode>) -> ChatStream {
    let reader = Reader { events: body.eventsource().boxed(), decode, ready: VecDeque::new(), over: false, something: false };
    let next = |mut r: Reader| async move {
        while r.ready.is_empty() && !r.over {
            match r.more().await {
                Ok(all) => r.ready.extend(all),
                Err(e) => {
                    r.over = true;
                    return Some((Err(e), r));
                }
            }
        }
        let e = r.ready.pop_front()?;
        Some((Ok(e), r))
    };
    stream::unfold(reader, next).boxed()
}

struct Reader {
    events: BoxStream<'static, std::result::Result<Event, EventStreamError<RouterError>>>,
    decode: Box<dyn Decode>,
    ready: VecDeque<ChatEvent>,
    over: bool,
    something: bool,
}
impl Reader {
    async fn more(&mut self) -> Result<Vec<ChatEvent>> {
        let event = match tokio::time::timeout(SILENCE, self.events.next()).await.map_err(|_| silent())?.transpose() {
            Err(EventStreamError::Transport(e)) => return Err(e),
            Err(_) => return Err(RouterError::provider("The reply of the provider cannot be read.")),
            Ok(event) => event.filter(|e| e.data.trim() != "[DONE]"),
        };
        if let Some(e) = event {
            let Ok(v) = serde_json::from_str(&e.data) else { return Ok(vec![]) };
            self.something = true;
            return self.decode.event(&v);
        }
        self.over = true;
        if self.something { self.decode.end() } else { Err(RouterError::provider("The provider sent an empty reply.")) }
    }
}
