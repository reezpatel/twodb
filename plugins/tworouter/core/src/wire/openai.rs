use super::{Decode, Part, Wire, failed, inline, part};
use crate::{Account, ChatEvent, ChatRequest, Finish, Result, Usage, chat::Effort, random};
use serde_json::{Map, Value, json};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EffortStyle {
    /// `reasoning_effort`, as OpenAI does it.
    ReasoningEffort,
    /// `thinking`, on or off, as z.ai does it.
    Thinking,
}

/// `/chat/completions`. The request goes through almost unchanged, with options only this provider knows.
pub struct OpenAi {
    pub effort: EffortStyle,
    /// Some servers refuse to be asked for the usage.
    pub usage: bool,
}
impl Default for OpenAi {
    fn default() -> Self {
        OpenAi { effort: EffortStyle::ReasoningEffort, usage: true }
    }
}

impl Wire for OpenAi {
    fn path(&self) -> &'static str {
        "/chat/completions"
    }
    fn body(&self, _: &Account, r: &ChatRequest, _: &mut Vec<String>) -> Result<Value> {
        let mut b = r.more.clone();
        b.insert("model".into(), r.model.clone().into());
        b.insert("stream".into(), true.into());
        b.insert("messages".into(), r.messages.iter().map(message).collect());
        if self.usage {
            b.insert("stream_options".into(), json!({ "include_usage": true }));
        }
        let mut put = |k: &str, v: Option<Value>| v.map(|v| b.insert(k.into(), v));
        put("temperature", r.temperature.map(Value::from));
        put("top_p", r.top_p.map(Value::from));
        put("stop", r.stop.clone());
        put("max_tokens", r.max_tokens.map(Value::from));
        put("max_completion_tokens", r.max_completion_tokens.map(Value::from));
        put("response_format", r.response_format.clone());
        if r.tools().next().is_some() {
            // Those in the shape of OpenAI may have more options, such as `strict`.
            let all = r.tools.iter().flatten().map(|v| if v.get("function").is_some() { v.clone() } else { json!({ "type": "function", "function": v }) });
            put("tools", Some(all.collect()));
            put("tool_choice", r.tool_choice.clone());
        }
        match (self.effort, r.effort()?) {
            (_, None) => {}
            (EffortStyle::ReasoningEffort, Some(e)) => {
                let own = r.reasoning_effort.as_deref().or(r.effort.as_deref()).unwrap_or_default();
                let own = match e {
                    Effort::Off => "none",
                    Effort::Max => "xhigh",
                    _ => own,
                };
                put("reasoning_effort", Some(own.into()));
            }
            (EffortStyle::Thinking, Some(e)) => drop(put("thinking", Some(json!({ "type": if e == Effort::Off { "disabled" } else { "enabled" } })))),
        }
        Ok(b.into())
    }
    fn decoder(&self) -> Box<dyn Decode> {
        Box::new(Decoder { calls: vec![], finish: false })
    }
}

/// Some servers refuse `null`, and none knows `document_text`.
fn message(m: &Value) -> Value {
    let mut m = m.clone();
    match &mut m["content"] {
        c @ Value::Null => *c = "".into(),
        Value::Array(all) => {
            for p in all {
                if let Some(Part::Document { name, text }) = part(p) {
                    *p = json!({ "type": "text", "text": inline(name, text) });
                }
            }
        }
        _ => {}
    }
    m
}

struct Decoder {
    /// The provider's index and id of each call.
    calls: Vec<(u64, String)>,
    finish: bool,
}
impl Decoder {
    fn call(&mut self, c: &Value, out: &mut Vec<ChatEvent>) {
        let id = c["id"].as_str().unwrap_or_default();
        let name = c["function"]["name"].as_str().unwrap_or_default();
        let known = match c["index"].as_u64() {
            Some(i) => self.calls.iter().rposition(|k| k.0 == i),
            None if id.is_empty() => self.calls.len().checked_sub(1),
            None => self.calls.iter().rposition(|k| k.1 == id),
        };
        // Some use the same index for all calls.
        let known = known.filter(|k| id.is_empty() || name.is_empty() || self.calls[*k].1 == id);
        let index = known.unwrap_or_else(|| {
            let index = self.calls.len();
            let id = if id.is_empty() { format!("call_{}", random(18)) } else { id.into() };
            let more = c.as_object().into_iter().flatten().filter(|(k, _)| !["index", "id", "type", "function"].contains(&&***k));
            let more: Map<_, _> = more.map(|(k, v)| (k.clone(), v.clone())).collect();
            self.calls.push((c["index"].as_u64().unwrap_or(index as u64), id.clone()));
            out.push(ChatEvent::ToolStart { index, id, name: name.into(), more });
            index
        });
        let text = match &c["function"]["arguments"] {
            Value::String(s) => s.clone(),
            Value::Null => String::new(),
            v => v.to_string(),
        };
        if !text.is_empty() {
            out.push(ChatEvent::ToolArgs { index, text });
        }
    }
}
impl Decode for Decoder {
    fn event(&mut self, v: &Value) -> Result<Vec<ChatEvent>> {
        let e = &v["error"];
        if !e.is_null() {
            let code = [&e["code"], &e["type"]].into_iter().find_map(Value::as_str).unwrap_or("error");
            return Err(failed(code, e["message"].as_str().or(e.as_str()).unwrap_or_default()));
        }
        let mut out = vec![];
        let choice = &v["choices"][0];
        // A server that does not stream sends a whole message.
        let delta = choice.get("delta").or(choice.get("message")).and_then(Value::as_object);
        let mut more = Map::new();
        for (k, v) in delta.into_iter().flatten().filter(|(_, v)| !v.is_null()) {
            match (&**k, v) {
                ("role" | "tool_calls", _) => {}
                ("content", Value::String(s)) => out.extend(Some(s).filter(|s| !s.is_empty()).map(|s| ChatEvent::Text(s.clone()))),
                ("reasoning_content", Value::String(s)) => out.extend(Some(s).filter(|s| !s.is_empty()).map(|s| ChatEvent::Thinking(s.clone()))),
                // The same under another name.
                ("reasoning", Value::String(s)) if delta.is_some_and(|d| d.get("reasoning_content").is_none_or(Value::is_null)) => {
                    out.extend(Some(s).filter(|s| !s.is_empty()).map(|s| ChatEvent::Thinking(s.clone())))
                }
                ("reasoning", _) => {}
                _ => drop(more.insert(k.clone(), v.clone())),
            }
        }
        if !more.is_empty() {
            out.push(ChatEvent::More(more));
        }
        for c in delta.and_then(|d| d.get("tool_calls")?.as_array()).into_iter().flatten() {
            self.call(c, &mut out);
        }
        if let Some(f) = choice["finish_reason"].as_str() {
            self.finish = true;
            out.push(ChatEvent::Finish(match f {
                "length" => Finish::Length,
                "content_filter" => Finish::ContentFilter,
                "tool_calls" | "function_call" => Finish::ToolCalls,
                _ if !self.calls.is_empty() => Finish::ToolCalls,
                _ => Finish::Stop,
            }));
        }
        let u = &v["usage"];
        if u.is_object() {
            out.push(ChatEvent::Usage(Usage {
                input: u["prompt_tokens"].as_u64().or(u["input_tokens"].as_u64()),
                cached: u["prompt_tokens_details"]["cached_tokens"].as_u64().or(u["prompt_cache_hit_tokens"].as_u64()),
                output: u["completion_tokens"].as_u64().or(u["output_tokens"].as_u64()),
                thinking: u["completion_tokens_details"]["reasoning_tokens"].as_u64(),
            }));
        }
        Ok(out)
    }
    fn end(&mut self) -> Result<Vec<ChatEvent>> {
        // Not all say how it ended.
        let calls = !self.calls.is_empty();
        Ok(if self.finish { vec![] } else { vec![ChatEvent::Finish(if calls { Finish::ToolCalls } else { Finish::Stop })] })
    }
}
