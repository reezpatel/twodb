//! Turns events into what a client of OpenAI expects.
use crate::{ChatEvent, Finish, Usage, now, random};
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

struct Head {
    id: String,
    created: i64,
    model: String,
}
impl Head {
    fn new(model: &str) -> Self {
        Head { id: format!("chatcmpl-{}", random(18)), created: now() / 1000, model: model.into() }
    }
    fn wrap(&self, object: &str, choices: Value) -> Value {
        json!({ "id": self.id, "object": object, "created": self.created, "model": self.model, "choices": choices })
    }
}

fn usage(u: &Usage) -> Value {
    let (input, output) = (u.input.unwrap_or(0), u.output.unwrap_or(0));
    let mut v = json!({ "prompt_tokens": input, "completion_tokens": output, "total_tokens": input + output });
    if let Some(cached) = u.cached {
        v["prompt_tokens_details"] = json!({ "cached_tokens": cached });
    }
    if let Some(t) = u.thinking {
        v["completion_tokens_details"] = json!({ "reasoning_tokens": t });
    }
    v
}

/// A streamed reply, piece by piece.
pub struct Pieces {
    head: Head,
    apart: bool,
    started: bool,
    finish: Option<Finish>,
    usage: Option<Usage>,
}
impl Pieces {
    /// `model` is what the caller asked for. `usage_apart`: a last piece without choices has the usage,
    /// as OpenAI does it when asked. Otherwise it is in the piece with the end.
    pub fn new(model: &str, usage_apart: bool) -> Self {
        Pieces { head: Head::new(model), apart: usage_apart, started: false, finish: None, usage: None }
    }
    fn piece(&mut self, mut delta: Value, finish: Option<Finish>) -> Value {
        if !std::mem::replace(&mut self.started, true) {
            delta["role"] = "assistant".into();
        }
        self.head.wrap("chat.completion.chunk", json!([{ "index": 0, "delta": delta, "finish_reason": finish.map(Finish::as_str) }]))
    }
    pub fn event(&mut self, e: ChatEvent) -> Option<Value> {
        let delta = match e {
            ChatEvent::Text(t) => json!({ "content": t }),
            ChatEvent::Thinking(t) => json!({ "reasoning_content": t }),
            ChatEvent::ToolStart { index, id, name, mut more } => {
                more.extend([("index".into(), index.into()), ("id".into(), id.into()), ("type".into(), "function".into())]);
                more.insert("function".into(), json!({ "name": name, "arguments": "" }));
                json!({ "tool_calls": [more] })
            }
            ChatEvent::ToolArgs { index, text } => json!({ "tool_calls": [{ "index": index, "function": { "arguments": text } }] }),
            ChatEvent::More(more) => Value::Object(more),
            ChatEvent::Finish(f) => {
                self.finish = Some(f);
                return None;
            }
            ChatEvent::Usage(u) => {
                self.usage = Some(u);
                return None;
            }
        };
        Some(self.piece(delta, None))
    }
    /// The last pieces.
    pub fn end(mut self) -> Vec<Value> {
        let mut last = self.piece(json!({}), Some(self.finish.unwrap_or(Finish::Stop)));
        let Some(u) = self.usage else { return vec![last] };
        if !self.apart {
            last["usage"] = usage(&u);
            return vec![last];
        }
        let mut apart = self.head.wrap("chat.completion.chunk", json!([]));
        apart["usage"] = usage(&u);
        vec![last, apart]
    }
}

/// Puts all events into one reply.
pub struct Fold {
    head: Head,
    text: String,
    thinking: String,
    tools: BTreeMap<usize, (String, String, String, Map<String, Value>)>,
    more: Map<String, Value>,
    finish: Finish,
    usage: Option<Usage>,
}
impl Fold {
    pub fn new(model: &str) -> Self {
        let (text, thinking, tools, more) = Default::default();
        Fold { head: Head::new(model), text, thinking, tools, more, finish: Finish::Stop, usage: None }
    }
    pub fn event(&mut self, e: ChatEvent) {
        match e {
            ChatEvent::Text(t) => self.text += &t,
            ChatEvent::Thinking(t) => self.thinking += &t,
            ChatEvent::ToolStart { index, id, name, more } => drop(self.tools.insert(index, (id, name, String::new(), more))),
            ChatEvent::ToolArgs { index, text } => {
                if let Some(t) = self.tools.get_mut(&index) {
                    t.2 += &text;
                }
            }
            ChatEvent::More(more) => {
                for (k, v) in more {
                    match (self.more.get_mut(&k), v) {
                        (Some(Value::Array(old)), Value::Array(new)) => old.extend(new),
                        (Some(Value::String(old)), Value::String(new)) => *old += &new,
                        (_, v) => drop(self.more.insert(k, v)),
                    }
                }
            }
            ChatEvent::Finish(f) => self.finish = f,
            ChatEvent::Usage(u) => self.usage = Some(u),
        }
    }
    pub fn end(self) -> Value {
        let mut message = Value::Object(self.more);
        message["role"] = "assistant".into();
        message["content"] = if self.text.is_empty() && !self.tools.is_empty() { Value::Null } else { self.text.into() };
        if !self.thinking.is_empty() {
            message["reasoning_content"] = self.thinking.into();
        }
        if !self.tools.is_empty() {
            let tools = self.tools.into_values().map(|(id, name, arguments, mut more)| {
                more.extend([("id".into(), id.into()), ("type".into(), "function".into())]);
                more.insert("function".into(), json!({ "name": name, "arguments": arguments }));
                Value::Object(more)
            });
            message["tool_calls"] = tools.collect();
        }
        let mut all = self.head.wrap("chat.completion", json!([{ "index": 0, "message": message, "finish_reason": self.finish.as_str() }]));
        all["usage"] = self.usage.as_ref().map(usage).unwrap_or_default();
        all
    }
}
