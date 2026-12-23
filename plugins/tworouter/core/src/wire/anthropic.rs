use super::{Decode, Memory, Part, ToolChoice, Wire, broke_off, calls, failed, format, omitted, parts, role, system, text, tool_choice};
use crate::{Account, ChatEvent, ChatRequest, Finish, Result, RouterError, Usage, chat::Effort};
use regex::Regex;
use serde_json::{Map, Value, json};
use std::{collections::HashMap, sync::{Arc, LazyLock}};

/// `/v1/messages`.
#[derive(Default)]
pub struct Anthropic {
    /// Not another company with the same format.
    first_party: bool,
    claude_code: bool,
    thoughts: Arc<Memory>,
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
        let own = self.claude_code.then_some("You are Claude Code, Anthropic's official CLI for Claude.".to_string());
        let system: Vec<_> = own.into_iter().chain(Some(system(r)).filter(|s| !s.is_empty())).map(|t| json!({ "type": "text", "text": t })).collect();
        if !system.is_empty() {
            b.insert("system".into(), system.into());
        }
        let tools: Vec<_> = r.tools().map(|t| json!({ "name": t.name, "description": t.description, "input_schema": t.parameters })).collect();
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
        if self.claude_code && messages.len() > 1 {
            // The next request repeats all of this, and then it costs a tenth.
            if let Some(last) = messages.last_mut().and_then(|m| m["content"].as_array_mut()?.last_mut()).filter(|p| p["type"] != "thinking") {
                last["cache_control"] = json!({ "type": "ephemeral" });
            }
        }
        b.insert("messages".into(), messages.into());
        b.insert("model".into(), r.model.clone().into());
        b.insert("max_tokens".into(), max.into());
        b.insert("stream".into(), true.into());
        Ok(b.into())
    }
    fn decoder(&self) -> Box<dyn Decode> {
        Box::new(Decoder { thoughts: self.thoughts.clone(), blocks: HashMap::new(), tools: 0, first_tool: None, usage: Usage::default(), finish: false })
    }
}

impl Anthropic {
    /// What the model thought before its tool calls. It must come back unchanged.
    fn thoughts(&self, m: &Value) -> Vec<Value> {
        let own = m["thinking_blocks"].as_array().cloned();
        let kept = || self.thoughts.get(calls(m).next()?.0)?.as_array().cloned();
        own.or_else(kept).unwrap_or_default()
    }
    /// With a budget, tool calls of an open round must start with thinking.
    fn can_think(&self, messages: &[Value]) -> bool {
        let open = messages.iter().rev().take_while(|m| role(m) != "user");
        open.filter(|m| calls(m).next().is_some()).all(|m| !self.thoughts(m).is_empty())
    }

    /// Repairs the history, or the provider refuses all of it.
    fn messages(&self, r: &ChatRequest, budget: bool, ignored: &mut Vec<String>) -> Vec<Value> {
        let results: HashMap<&str, String> =
            r.messages.iter().filter(|m| role(m) == "tool").filter_map(|m| Some((m["tool_call_id"].as_str()?, text(&m["content"])))).collect();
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
                    let mut content = if budget || self.first_party { self.thoughts(m) } else { vec![] };
                    let said = text(&m["content"]);
                    if !said.is_empty() {
                        content.push(json!({ "type": "text", "text": said }));
                    }
                    if !content.iter().any(|c| c["type"] == "text") && calls(m).next().is_none() {
                        content.clear();
                    }
                    let mut answers = vec![];
                    for (id, name, input, _) in calls(m) {
                        content.push(json!({ "type": "tool_use", "id": id, "name": name, "input": input }));
                        let result = results.get(id).map_or("[no result recorded]", |r| if r.is_empty() { "[empty]" } else { r });
                        answers.push(json!({ "type": "tool_result", "tool_use_id": id, "content": result }));
                    }
                    add("assistant", content);
                    add("user", answers);
                }
                "user" => add("user", parts(&m["content"]).into_iter().map(|p| user_part(p, ignored)).collect()),
                _ => {}
            }
        }
        all.into_iter().map(|(role, content)| json!({ "role": role, "content": content })).collect()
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
    thoughts: Arc<Memory>,
    blocks: HashMap<u64, Block>,
    tools: usize,
    first_tool: Option<String>,
    usage: Usage,
    finish: bool,
}
enum Block {
    Tool(usize),
    /// With its place among the others.
    Thought(u64, Value),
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
        ChatEvent::Usage(self.usage)
    }
    /// All thinking, in order.
    fn kept(&self) -> Vec<Value> {
        let mut all: Vec<_> = self.blocks.values().filter_map(|b| if let Block::Thought(at, v) = b { Some((at, v)) } else { None }).collect();
        all.sort_by_key(|(at, _)| **at);
        all.into_iter().map(|(_, v)| v.clone()).collect()
    }
}
impl Decode for Decoder {
    fn event(&mut self, v: &Value) -> Result<Vec<ChatEvent>> {
        let at = v["index"].as_u64().unwrap_or(0);
        let some = |t: &Value, f: fn(String) -> ChatEvent| t.as_str().filter(|t| !t.is_empty()).map(|t| f(t.into())).into_iter().collect::<Vec<_>>();
        Ok(match v["type"].as_str().unwrap_or_default() {
            "message_start" => vec![self.usage(&v["message"]["usage"])],
            "content_block_start" => {
                let b = &v["content_block"];
                match b["type"].as_str() {
                    Some("tool_use") => {
                        let (index, id) = (self.tools, b["id"].as_str().unwrap_or_default().to_string());
                        self.tools += 1;
                        self.blocks.insert(at, Block::Tool(index));
                        self.first_tool.get_or_insert(id.clone());
                        vec![ChatEvent::ToolStart { index, id, name: b["name"].as_str().unwrap_or_default().into(), more: Map::new() }]
                    }
                    Some("thinking" | "redacted_thinking") => {
                        self.blocks.insert(at, Block::Thought(at, b.clone()));
                        some(&b["thinking"], ChatEvent::Thinking)
                    }
                    Some("text") => some(&b["text"], ChatEvent::Text),
                    _ => vec![],
                }
            }
            "content_block_delta" => {
                let d = &v["delta"];
                match (d["type"].as_str().unwrap_or_default(), self.blocks.get_mut(&at)) {
                    ("text_delta", _) => some(&d["text"], ChatEvent::Text),
                    ("thinking_delta", block) => {
                        if let Some(Block::Thought(_, b)) = block {
                            b["thinking"] = (b["thinking"].as_str().unwrap_or_default().to_string() + d["thinking"].as_str().unwrap_or_default()).into();
                        }
                        some(&d["thinking"], ChatEvent::Thinking)
                    }
                    ("signature_delta", Some(Block::Thought(_, b))) => {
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
                let mut out = vec![];
                if let Some(why) = v["delta"]["stop_reason"].as_str() {
                    self.finish = true;
                    out.push(ChatEvent::Finish(match why {
                        "tool_use" => Finish::ToolCalls,
                        "max_tokens" | "model_context_window_exceeded" => Finish::Length,
                        "refusal" => Finish::ContentFilter,
                        _ => Finish::Stop,
                    }));
                    let kept = self.kept();
                    if let Some(id) = self.first_tool.as_ref().filter(|_| !kept.is_empty()) {
                        self.thoughts.keep(id, kept.into());
                    }
                }
                out.push(self.usage(&v["usage"]));
                out
            }
            "error" => return Err(failed(v["error"]["type"].as_str().unwrap_or("error"), v["error"]["message"].as_str().unwrap_or_default())),
            _ => vec![],
        })
    }
    fn end(&mut self) -> Result<Vec<ChatEvent>> {
        if self.finish { Ok(vec![]) } else { Err(broke_off()) }
    }
}
