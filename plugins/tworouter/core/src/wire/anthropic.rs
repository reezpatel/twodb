use super::{Decode, Memory, Part, ToolChoice, Wire, broke_off, cache, calls, failed, format, kept::{self, Order, Place}, omitted, part, role, text, tool_choice};
use crate::{Account, ChatEvent, ChatRequest, Finish, Result, RouterError, Usage, chat::Effort};
use regex::Regex;
use serde_json::{Map, Value, json};
use std::{collections::{BTreeMap, HashMap}, sync::{Arc, LazyLock}};

/// `/v1/messages`.
#[derive(Default)]
pub struct Anthropic {
    /// Not another company with the same format.
    first_party: bool,
    claude_code: bool,
    /// Only for callers that do not send them back.
    thoughts: Arc<Memory>,
    /// Conversations in which something before the thinking has changed.
    changed: Memory,
}
impl Anthropic {
    pub fn first_party() -> Self {
        Anthropic { first_party: true, ..Self::default() }
    }
    /// Without the first line it is not paid by the subscription.
    pub fn claude_code() -> Self {
        Anthropic { claude_code: true, ..Self::first_party() }
    }
}

/// What a model of Claude can do, from its name.
#[derive(Default)]
struct Claude {
    thinks: bool,
    /// Decides by itself how long to think.
    adaptive: bool,
    /// Refuses `temperature` and `top_p`.
    fixed: bool,
}
impl Claude {
    fn of(model: &str) -> Self {
        static NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"claude-([a-z]+)-(?:(\d)(?:[.-](\d{1,2}))?(?:\D|$)|latest)").expect("fixed"));
        let Some(c) = NAME.captures(model) else {
            let old = model.contains("claude-3-7") || model.contains("claude-3.7");
            return Claude { thinks: old, ..Claude::default() };
        };
        let of = |i| c.get(i).map_or(0, |m: regex::Match| m.as_str().parse().unwrap_or(0));
        let version = if c.get(2).is_none() { (9, 0) } else { (of(2), of(3)) };
        let own = matches!(&c[1], "fable" | "mythos");
        let from = if &c[1] == "haiku" { (5, 0) } else { (4, 6) };
        Claude { thinks: own || version >= (4, 0), adaptive: own || version >= from, fixed: own || version >= (4, 7) }
    }
}

impl Wire for Anthropic {
    fn path(&self) -> &'static str {
        "/v1/messages"
    }
    fn headers(&self) -> &'static [(&'static str, &'static str)] {
        &[("anthropic-version", "2023-06-01")]
    }
    fn body(&self, _: &Account, r: &ChatRequest, ignored: &mut Vec<String>) -> Result<Value> {
        if format(r).is_some() {
            return Err(RouterError::unsupported("response_format"));
        }
        r.note_more(ignored);
        let choice = tool_choice(r)?;
        let forced = matches!(choice, Some(ToolChoice::Any | ToolChoice::One(_)));
        let claude = Claude::of(&r.model);
        let effort = r.effort()?.filter(|e| *e != Effort::Off && claude.thinks && !forced);
        let mut b = Map::new();
        let mut max = r.max_output().unwrap_or(8192);
        let mut budget = false;
        if let Some(e) = effort {
            if self.first_party && claude.adaptive {
                b.insert("thinking".into(), json!({ "type": "adaptive", "display": "summarized" }));
                let e = match e {
                    Effort::Off | Effort::Low => "low",
                    Effort::Medium => "medium",
                    Effort::High => "high",
                    Effort::Max => "max",
                };
                b.insert("output_config".into(), json!({ "effort": e }));
                // Thinking counts too.
                max = r.max_output().unwrap_or(32_000);
            } else if self.can_think(&r.messages) {
                let tokens = match e {
                    Effort::Off | Effort::Low => 1024,
                    Effort::Medium => 4096,
                    Effort::High => 16_384,
                    Effort::Max => 32_000,
                };
                budget = true;
                b.insert("thinking".into(), json!({ "type": "enabled", "budget_tokens": tokens }));
                max = if r.max_output().is_some() { max.max(tokens + 1024) } else { max.max(tokens + 8192) };
            }
        }
        let thinking = b.contains_key("thinking");
        for (name, v) in [("temperature", r.temperature), ("top_p", r.top_p)] {
            let Some(v) = v else { continue };
            // It takes only one of them.
            if thinking || claude.fixed || (name == "top_p" && r.temperature.is_some()) {
                ignored.push(name.into());
            } else {
                b.insert(name.into(), v.min(1.0).into());
            }
        }
        match &r.stop {
            Some(Value::String(s)) => drop(b.insert("stop_sequences".into(), json!([s]))),
            Some(v @ Value::Array(_)) => drop(b.insert("stop_sequences".into(), v.clone())),
            _ => {}
        }
        let own = self.claude_code.then(|| json!({ "type": "text", "text": "You are Claude Code, Anthropic's official CLI for Claude." }));
        let system: Vec<_> = own.into_iter().chain(system(r)).collect();
        if !system.is_empty() {
            b.insert("system".into(), system.into());
        }
        let tool = |t: crate::chat::Tool| {
            let mut v = json!({ "name": t.name, "description": t.description, "input_schema": t.parameters });
            cache::set(Some(&mut v), t.cache);
            v
        };
        let tools: Vec<_> = r.tools().map(tool).collect();
        if !tools.is_empty() {
            b.insert("tools".into(), tools.into());
            let choice = choice.map(|c| match c {
                ToolChoice::Auto => json!({ "type": "auto" }),
                ToolChoice::None => json!({ "type": "none" }),
                ToolChoice::Any => json!({ "type": "any" }),
                ToolChoice::One(name) => json!({ "type": "tool", "name": name }),
            });
            choice.map(|c| b.insert("tool_choice".into(), c));
        }
        let mut messages = self.messages(r, budget, ignored);
        if let Some(last) = messages.last_mut().and_then(|m| m["content"].as_array_mut()) {
            cache::end(last, r.more.get("cache_control"));
        }
        // For a single question it would only cost more.
        let goes_on = messages.len() > 1 || b.contains_key("tools");
        b.insert("messages".into(), messages.into());
        b.insert("model".into(), r.model.clone().into());
        b.insert("max_tokens".into(), max.into());
        b.insert("stream".into(), true.into());
        let mut b = b.into();
        cache::mark(&mut b, self.first_party && goes_on);
        if conversation(r).is_some_and(|k| self.changed.get(&k).is_some()) {
            drop_changed(&mut b);
        }
        Ok(b)
    }
    fn more_headers(&self, body: &Value) -> Vec<(&'static str, String)> {
        let binds = body["thinking"].get("block_binding").is_some();
        binds.then(|| ("anthropic-beta", "thinking-binding-controls-2026-08-01".into())).into_iter().collect()
    }
    /// Models of Claude leave out by themselves what they cannot read from each other.
    fn maker(&self, provider: &str, model: &str) -> String {
        if self.first_party { "claude".into() } else { format!("{provider}/{model}") }
    }
    fn mend(&self, r: &ChatRequest, b: &mut Value, e: &RouterError) -> bool {
        // Something before the thinking is not as it was, e.g. because the conversation was shortened.
        if self.first_party && e.message.contains("bound to a different conversation") && drop_changed(b) {
            if let Some(k) = conversation(r) {
                self.changed.keep(&k, true.into());
            }
            return true;
        }
        let about = ["signature", "redacted_thinking", "cannot be modified", "block_binding"];
        about.iter().any(|w| e.message.contains(w)) && without_thinking(b)
    }
    fn decoder(&self) -> Box<dyn Decode> {
        let (blocks, kept, order, tools, first_tool, usage, finish) = Default::default();
        Box::new(Decoder { signed: self.first_party, thoughts: self.thoughts.clone(), blocks, kept, order, tools, first_tool, usage, finish })
    }
}

fn conversation(r: &ChatRequest) -> Option<String> {
    Some(format!("{} {}", r.model, r.cache_key()?))
}
/// Asks to leave out thinking that does not fit any more, instead of refusing everything.
fn drop_changed(b: &mut Value) -> bool {
    let t = &b["thinking"];
    let sent = b["messages"].as_array().into_iter().flatten().filter_map(|m| m["content"].as_array()).flatten().any(is_thought);
    if !sent || !(t.is_null() || t["type"] == "adaptive") || t.get("block_binding").is_some() {
        return false;
    }
    if t.is_null() {
        // The usual one of all models that look at this.
        b["thinking"] = json!({ "type": "adaptive" });
    }
    b["thinking"]["block_binding"] = json!({ "prefix_mismatch_behavior": "drop_block" });
    true
}
fn is_thought(b: &Value) -> bool {
    matches!(b["type"].as_str(), Some("thinking" | "redacted_thinking"))
}
fn without_thinking(b: &mut Value) -> bool {
    let Some(messages) = b["messages"].as_array_mut() else { return false };
    let mut found = false;
    for all in messages.iter_mut().filter_map(|m| m["content"].as_array_mut()) {
        let before = all.len();
        all.retain(|p| !is_thought(p));
        found |= all.len() < before;
    }
    messages.retain(|m| m["content"].as_array().is_none_or(|c| !c.is_empty()));
    if found && let Some(b) = b.as_object_mut() {
        match b.get_mut("thinking").filter(|t| t["type"] == "adaptive").and_then(Value::as_object_mut) {
            Some(t) => drop(t.remove("block_binding")),
            // With a budget, calls must have it.
            None => drop(b.remove("thinking")),
        }
    }
    found
}

/// All system messages. A new block begins only where the caller put a mark.
fn system(r: &ChatRequest) -> Vec<Value> {
    let mut all: Vec<Value> = vec![];
    let mut open = false;
    for m in r.messages.iter().filter(|m| matches!(role(m), "system" | "developer")) {
        let mut first = true;
        for (said, mark) in marked(&m["content"]) {
            let said = text(&said);
            if said.is_empty() {
                continue;
            }
            match all.last_mut().filter(|_| open) {
                Some(b) => b["text"] = format!("{}{}{said}", b["text"].as_str().unwrap_or_default(), if first { "\n\n" } else { "" }).into(),
                None => all.push(json!({ "type": "text", "text": said })),
            }
            (first, open) = (false, mark.is_none());
            cache::set(all.last_mut(), mark);
        }
        if let (Some(mark), Some(b)) = (cache::asked(m), all.last_mut().filter(|_| !first)) {
            cache::set(Some(b), Some(mark));
            open = false;
        }
    }
    all
}
/// Each part as a content of its own, with its mark.
fn marked(content: &Value) -> Vec<(Value, Option<&Value>)> {
    match content {
        Value::Array(all) => all.iter().map(|p| (json!([p]), cache::asked(p))).collect(),
        one => vec![(one.clone(), None)],
    }
}
/// The parts of a message of the user or of a result.
fn blocks(content: &Value, ignored: &mut Vec<String>) -> Vec<Value> {
    match content {
        Value::String(s) if !s.is_empty() => vec![json!({ "type": "text", "text": s })],
        Value::Array(all) => {
            let mut one = |p: &Value| {
                let mut b = user_part(part(p)?, ignored);
                cache::set(Some(&mut b), cache::asked(p));
                Some(b)
            };
            all.iter().filter_map(&mut one).collect()
        }
        _ => vec![],
    }
}
/// The mark of a message as a whole, or of one of its parts.
fn mark_of(m: &Value) -> Option<&Value> {
    cache::asked(m).or_else(|| m["content"].as_array()?.iter().find_map(cache::asked))
}
fn result(call: &str, m: Option<&Value>, ignored: &mut Vec<String>) -> Value {
    let content = match m.map(|m| &m["content"]) {
        None => "[no result recorded]".into(),
        Some(Value::Array(all)) if all.iter().any(|p| p["type"] != "text") => {
            let mut all = blocks(&Value::Array(all.clone()), ignored);
            // Only the whole result can have a mark.
            all.iter_mut().filter_map(Value::as_object_mut).for_each(|b| drop(b.remove("cache_control")));
            all.into()
        }
        Some(c) => Value::String(Some(text(c)).filter(|t| !t.is_empty()).unwrap_or_else(|| "[empty]".into())),
    };
    let mut b = json!({ "type": "tool_result", "tool_use_id": call, "content": content });
    cache::set(Some(&mut b), m.and_then(mark_of));
    b
}

impl Anthropic {
    /// What the model thought, and where that stood. It must come back unchanged.
    fn thoughts(&self, m: &Value) -> (Vec<Value>, Value) {
        let (blocks, order) = match &m["thinking_blocks"] {
            Value::Array(all) => (all.clone(), m[kept::FIELD]["order"].clone()),
            _ => {
                let mut kept = calls(m).next().and_then(|c| self.thoughts.get(c.0)).unwrap_or_default();
                (kept["blocks"].as_array().cloned().unwrap_or_default(), kept["order"].take())
            }
        };
        let mut blocks: Vec<_> = blocks.into_iter().filter(|b| is_whole(b, self.first_party)).collect();
        blocks.iter_mut().filter_map(Value::as_object_mut).for_each(|b| drop(b.remove("index")));
        (blocks, order)
    }
    /// With a budget, tool calls of an open round must start with thinking.
    fn can_think(&self, messages: &[Value]) -> bool {
        let open = messages.iter().rev().take_while(|m| role(m) != "user");
        open.filter(|m| calls(m).next().is_some()).all(|m| !self.thoughts(m).0.is_empty())
    }

    fn assistant(&self, m: &Value, budget: bool) -> Vec<Value> {
        let sent = budget || self.first_party || m["thinking_blocks"].is_array();
        let (thoughts, order) = if sent { self.thoughts(m) } else { Default::default() };
        let calls: Vec<_> = calls(m).collect();
        let said = text(&m["content"]);
        let one = |p| match p {
            Place::Block(i) => Some(thoughts[i].clone()),
            // It writes such texts itself, but does not take them back.
            Place::Text(t, _) if t.trim().is_empty() => None,
            Place::Text(t, _) => Some(json!({ "type": "text", "text": t })),
            Place::Call(i) => Some(json!({ "type": "tool_use", "id": calls[i].0, "name": calls[i].1, "input": calls[i].2 })),
        };
        let mut all: Vec<_> = kept::places(&order, thoughts.len(), &said, calls.len()).into_iter().filter_map(one).collect();
        cache::end(&mut all, mark_of(m));
        all
    }

    /// Repairs the history, or the provider refuses all of it.
    fn messages(&self, r: &ChatRequest, budget: bool, ignored: &mut Vec<String>) -> Vec<Value> {
        let results: HashMap<&str, &Value> = r.messages.iter().filter(|m| role(m) == "tool").filter_map(|m| Some((m["tool_call_id"].as_str()?, m))).collect();
        let mut all: Vec<(&str, Vec<Value>)> = vec![];
        // Neighbours of the same role become one.
        let mut add = |role: &'static str, mut content: Vec<Value>| match all.last_mut() {
            _ if content.is_empty() => {}
            Some(last) if last.0 == role => last.1.append(&mut content),
            _ => all.push((role, content)),
        };
        for m in &r.messages {
            match role(m) {
                "assistant" => {
                    add("assistant", self.assistant(m, budget));
                    add("user", calls(m).map(|c| result(c.0, results.get(c.0).copied(), ignored)).collect());
                }
                "user" => {
                    let mut content = blocks(&m["content"], ignored);
                    cache::end(&mut content, cache::asked(m));
                    add("user", content);
                }
                _ => {}
            }
        }
        // It must not end with thinking.
        if let Some(last) = all.last_mut() {
            while last.1.last().is_some_and(is_thought) {
                last.1.pop();
            }
        }
        all.retain(|m| !m.1.is_empty());
        all.into_iter().map(|(role, content)| json!({ "role": role, "content": content })).collect()
    }
}
/// One that was cut off is refused.
fn is_whole(b: &Value, signed: bool) -> bool {
    let has = |k: &str| b[k].as_str().is_some_and(|s| !s.is_empty());
    match b["type"].as_str() {
        Some("thinking") => b["thinking"].is_string() && (!signed || has("signature")),
        Some("redacted_thinking") => has("data"),
        _ => false,
    }
}

fn user_part(p: Part, ignored: &mut Vec<String>) -> Value {
    match p {
        Part::Text(t) => json!({ "type": "text", "text": t }),
        Part::Image { kind, data } => json!({ "type": "image", "source": { "type": "base64", "media_type": kind, "data": data } }),
        Part::ImageUrl(url) => json!({ "type": "image", "source": { "type": "url", "url": url } }),
        Part::File { name, kind: kind @ "application/pdf", data } => {
            json!({ "type": "document", "source": { "type": "base64", "media_type": kind, "data": data }, "title": name })
        }
        Part::Document { name, text } => json!({ "type": "document", "source": { "type": "text", "media_type": "text/plain", "data": text }, "title": name }),
        Part::File { .. } => json!({ "type": "text", "text": omitted("file", ignored) }),
        Part::Audio { .. } => json!({ "type": "text", "text": omitted("audio", ignored) }),
        Part::Video { .. } => json!({ "type": "text", "text": omitted("video", ignored) }),
        Part::Other(what) => json!({ "type": "text", "text": omitted(what, ignored) }),
    }
}

struct Decoder {
    /// Only thinking with a signature can go back.
    signed: bool,
    thoughts: Arc<Memory>,
    blocks: BTreeMap<u64, Block>,
    /// The thinking that was told.
    kept: Vec<Value>,
    order: Order,
    tools: usize,
    first_tool: Option<String>,
    usage: Usage,
    finish: bool,
}
enum Block {
    Tool(usize),
    Thought(Value),
}
impl Decoder {
    fn usage(&mut self, u: &Value) -> ChatEvent {
        let of = |k: &str| u[k].as_u64();
        if let Some(fresh) = of("input_tokens") {
            let cached = of("cache_read_input_tokens");
            self.usage.input = Some(fresh + cached.unwrap_or(0) + of("cache_creation_input_tokens").unwrap_or(0));
            self.usage.cached = cached.filter(|c| *c > 0);
        }
        self.usage.output = of("output_tokens").or(self.usage.output);
        self.usage.thinking = u["output_tokens_details"]["thinking_tokens"].as_u64().or(self.usage.thinking);
        ChatEvent::Usage(self.usage)
    }
    /// Tells the thinking that is over, each block whole.
    fn close(&mut self) -> Vec<ChatEvent> {
        let mut out = vec![];
        let open: Vec<_> = self.blocks.iter().filter(|(_, b)| matches!(b, Block::Thought(_))).map(|(at, _)| *at).collect();
        for at in open {
            let Some(Block::Thought(mut b)) = self.blocks.remove(&at) else { continue };
            if !is_whole(&b, self.signed) {
                continue;
            }
            self.order.block();
            self.kept.push(b.clone());
            // Clients put pieces with the same number together.
            b["index"] = at.into();
            out.push(kept::more("thinking_blocks", json!([b])));
        }
        out
    }
}
impl Decode for Decoder {
    fn event(&mut self, v: &Value) -> Result<Vec<ChatEvent>> {
        let at = v["index"].as_u64().unwrap_or(0);
        let some = |t: &Value, f: fn(String) -> ChatEvent| t.as_str().filter(|t| !t.is_empty()).map(|t| f(t.into())).into_iter().collect::<Vec<_>>();
        Ok(match v["type"].as_str().unwrap_or_default() {
            "message_start" => vec![self.usage(&v["message"]["usage"])],
            "content_block_stop" => self.close(),
            "content_block_start" => {
                let b = &v["content_block"];
                let mut out = self.close();
                out.extend(match b["type"].as_str() {
                    Some("tool_use") => {
                        let (index, id) = (self.tools, b["id"].as_str().unwrap_or_default().to_string());
                        self.tools += 1;
                        self.blocks.insert(at, Block::Tool(index));
                        self.first_tool.get_or_insert(id.clone());
                        self.order.call();
                        vec![ChatEvent::ToolStart { index, id, name: b["name"].as_str().unwrap_or_default().into(), more: Map::new() }]
                    }
                    Some("thinking" | "redacted_thinking") => {
                        self.blocks.insert(at, Block::Thought(b.clone()));
                        some(&b["thinking"], ChatEvent::Thinking)
                    }
                    Some("text") => {
                        self.order.begin_text(None);
                        self.order.text(b["text"].as_str().unwrap_or_default());
                        some(&b["text"], ChatEvent::Text)
                    }
                    _ => vec![],
                });
                out
            }
            "content_block_delta" => {
                let d = &v["delta"];
                match (d["type"].as_str().unwrap_or_default(), self.blocks.get_mut(&at)) {
                    ("text_delta", _) => {
                        self.order.text(d["text"].as_str().unwrap_or_default());
                        some(&d["text"], ChatEvent::Text)
                    }
                    ("thinking_delta", block) => {
                        if let Some(Block::Thought(b)) = block {
                            b["thinking"] = (b["thinking"].as_str().unwrap_or_default().to_string() + d["thinking"].as_str().unwrap_or_default()).into();
                        }
                        some(&d["thinking"], ChatEvent::Thinking)
                    }
                    ("signature_delta", Some(Block::Thought(b))) => {
                        b["signature"] = d["signature"].clone();
                        vec![]
                    }
                    ("input_json_delta", Some(Block::Tool(index))) => {
                        let text = d["partial_json"].as_str().unwrap_or_default();
                        if text.is_empty() { vec![] } else { vec![ChatEvent::ToolArgs { index: *index, text: text.into() }] }
                    }
                    _ => vec![],
                }
            }
            "message_delta" => {
                let mut out = self.close();
                if let Some(why) = v["delta"]["stop_reason"].as_str() {
                    let first = !std::mem::replace(&mut self.finish, true);
                    let order = self.order.told().filter(|_| first);
                    out.push(ChatEvent::Finish(match why {
                        "tool_use" => Finish::ToolCalls,
                        "max_tokens" | "model_context_window_exceeded" => Finish::Length,
                        "refusal" => Finish::ContentFilter,
                        _ => Finish::Stop,
                    }));
                    if let Some(id) = self.first_tool.as_ref().filter(|_| !self.kept.is_empty()) {
                        self.thoughts.keep(id, json!({ "blocks": self.kept, "order": order }));
                    }
                    out.extend(order.map(|o| kept::more(kept::FIELD, json!({ "order": o }))));
                }
                out.push(self.usage(&v["usage"]));
                out
            }
            "error" => return Err(failed(v["error"]["type"].as_str().unwrap_or("error"), &v["error"])),
            _ => vec![],
        })
    }
    fn end(&mut self) -> Result<Vec<ChatEvent>> {
        if self.finish { Ok(vec![]) } else { Err(broke_off()) }
    }
}
