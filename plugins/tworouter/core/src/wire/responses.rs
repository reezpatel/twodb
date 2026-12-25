use super::{Decode, Part, ToolChoice, Wire, broke_off, calls, failed, format, inline, kept::{self, Order, Place}, omitted, parts, pictures_after, role, system, text, tool_choice};
use crate::{Account, ChatEvent, ChatRequest, Finish, Result, RouterError, Usage, chat::Effort};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use regex::Regex;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, sync::LazyLock};

/// `/responses` of ChatGPT, for Codex.
pub struct Responses;

impl Wire for Responses {
    fn path(&self) -> &'static str {
        "/responses"
    }
    fn body(&self, _: &Account, r: &ChatRequest, ignored: &mut Vec<String>) -> Result<Value> {
        r.note_more(ignored);
        // ChatGPT refuses these.
        let refused = [("temperature", r.temperature.is_some()), ("top_p", r.top_p.is_some()), ("stop", r.stop.is_some()), ("max_tokens", r.max_output().is_some())];
        ignored.extend(refused.iter().filter(|x| x.1).map(|x| x.0.to_string()));
        let mut input = vec![];
        let messages = pictures_after(&r.messages);
        for m in &messages {
            match role(m) {
                "assistant" => {
                    let thoughts: Vec<_> = m["response_items"].as_array().into_iter().flatten().filter_map(reasoning).collect();
                    let calls: Vec<_> = calls(m).collect();
                    let said = text(&m["content"]);
                    let one = |p| match p {
                        Place::Block(i) => thoughts[i].clone(),
                        Place::Text(t, None) => json!({ "role": "assistant", "content": t }),
                        Place::Text(t, Some(phase)) => json!({ "role": "assistant", "content": t, "phase": phase }),
                        Place::Call(i) => {
                            let (id, name, _, call) = &calls[i];
                            let a = &call["function"]["arguments"];
                            let a = a.as_str().map_or_else(|| if a.is_null() { "{}".into() } else { a.to_string() }, String::from);
                            json!({ "type": "function_call", "call_id": id, "name": name, "arguments": a })
                        }
                    };
                    input.extend(kept::places(&m[kept::FIELD]["order"], thoughts.len(), &said, calls.len()).into_iter().map(one));
                }
                "tool" => input.push(json!({ "type": "function_call_output", "call_id": m["tool_call_id"], "output": text(&m["content"]) })),
                "user" => {
                    let content: Vec<_> = parts(&m["content"]).into_iter().map(|p| user_part(p, ignored)).collect();
                    if !content.is_empty() {
                        input.push(json!({ "role": "user", "content": content }));
                    }
                }
                _ => {}
            }
        }
        // One without the other is refused.
        let of = |input: &[Value], kind: &str| input.iter().filter(|i| i["type"] == kind).filter_map(|i| i["call_id"].as_str().map(String::from)).collect::<Vec<_>>();
        let (asked, answered) = (of(&input, "function_call"), of(&input, "function_call_output"));
        input.retain(|i| i["type"] != "function_call_output" || asked.iter().any(|a| i["call_id"] == **a));
        for id in asked.iter().filter(|a| !answered.contains(a)) {
            let at = input.iter().rposition(|i| i["type"] == "function_call" && i["call_id"] == **id).map_or(input.len(), |i| i + 1);
            input.insert(at, json!({ "type": "function_call_output", "call_id": id, "output": "[no result recorded]" }));
        }

        let system = system(r);
        let mut b = Map::new();
        b.insert("model".into(), r.model.clone().into());
        if after_input(&r.model) && !system.is_empty() {
            input.insert(0, json!({ "role": "developer", "content": [{ "type": "input_text", "text": system }] }));
        } else {
            b.insert("instructions".into(), if system.is_empty() { "You are a helpful assistant.".into() } else { system.into() });
        }
        b.insert("input".into(), input.into());
        b.insert("stream".into(), true.into());
        b.insert("store".into(), false.into());
        b.insert("include".into(), json!(["reasoning.encrypted_content"]));
        if let Some(k) = r.cache_key() {
            // Longer ones are refused.
            let k = if k.len() <= 64 { k.into() } else { URL_SAFE_NO_PAD.encode(Sha256::digest(k)) };
            b.insert("prompt_cache_key".into(), k.into());
        }
        let effort = match r.effort()?.unwrap_or(Effort::Medium) {
            Effort::Off => json!({ "effort": "none" }),
            Effort::Low => json!({ "effort": "low", "summary": "auto" }),
            Effort::Medium => json!({ "effort": "medium", "summary": "auto" }),
            Effort::High => json!({ "effort": "high", "summary": "auto" }),
            Effort::Max => json!({ "effort": "xhigh", "summary": "auto" }),
        };
        b.insert("reasoning".into(), effort);
        if let Some(f) = format(r) {
            let mut own = f["json_schema"].as_object().cloned().unwrap_or_default();
            own.insert("type".into(), f["type"].clone());
            b.insert("text".into(), json!({ "format": own }));
        }
        let tools: Vec<_> =
            r.tools().map(|t| json!({ "type": "function", "name": t.name, "description": t.description, "parameters": t.parameters, "strict": false })).collect();
        if !tools.is_empty() {
            b.insert("tools".into(), tools.into());
            b.insert(
                "tool_choice".into(),
                match tool_choice(r)? {
                    None | Some(ToolChoice::Auto) => "auto".into(),
                    Some(ToolChoice::None) => "none".into(),
                    Some(ToolChoice::Any) => "required".into(),
                    Some(ToolChoice::One(name)) => json!({ "type": "function", "name": name }),
                },
            );
        }
        Ok(b.into())
    }
    /// ChatGPT finds the machine that has the cache by this, as Codex does it.
    fn more_headers(&self, body: &Value) -> Vec<(&'static str, String)> {
        let key = body["prompt_cache_key"].as_str().filter(|k| k.bytes().all(|b| b.is_ascii_graphic()));
        key.map(|k| ("session-id", k.into())).into_iter().collect()
    }
    /// Models leave out by themselves what they cannot read from each other.
    fn maker(&self, provider: &str, _: &str) -> String {
        provider.into()
    }
    fn mend(&self, _: &ChatRequest, b: &mut Value, e: &RouterError) -> bool {
        let Some(input) = b["input"].as_array_mut().filter(|_| ["encrypted", "reasoning"].iter().any(|w| e.message.contains(w))) else { return false };
        let before = input.len();
        input.retain(|i| i["type"] != "reasoning");
        input.len() < before
    }
    fn decoder(&self) -> Box<dyn Decode> {
        Box::new(Decoder::default())
    }
}

/// From GPT-6.2 on, `instructions` come after everything else, so they are never cached.
fn after_input(model: &str) -> bool {
    static GPT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"gpt-(\d+)(?:\.(\d+))?").expect("fixed"));
    let of = |c: &regex::Captures, i| c.get(i).map_or(0, |m| m.as_str().parse().unwrap_or(0));
    GPT.captures(model).is_some_and(|c| (of(&c, 1), of(&c, 2)) >= (6, 2))
}
/// Thinking that can go back. Without what is in it, there would only be its name.
fn reasoning(i: &Value) -> Option<Value> {
    let is = i["type"] == "reasoning" && i["encrypted_content"].as_str().is_some_and(|c| !c.is_empty());
    let own = i.as_object().filter(|_| is)?.iter().filter(|(k, v)| ["type", "id", "summary", "content", "encrypted_content"].contains(&&***k) && !v.is_null());
    let mut own: Map<_, _> = own.map(|(k, v)| (k.clone(), v.clone())).collect();
    own.entry("summary").or_insert_with(|| json!([]));
    Some(own.into())
}

fn user_part(p: Part, ignored: &mut Vec<String>) -> Value {
    let text = |t: String| json!({ "type": "input_text", "text": t });
    match p {
        Part::Text(t) => text(t.into()),
        Part::Image { kind, data } => json!({ "type": "input_image", "image_url": format!("data:{kind};base64,{data}") }),
        Part::ImageUrl(url) => json!({ "type": "input_image", "image_url": url }),
        Part::File { name, kind, data } => json!({ "type": "input_file", "filename": name, "file_data": format!("data:{kind};base64,{data}") }),
        Part::Document { name, text: t } => text(inline(name, t)),
        Part::Audio { .. } => text(omitted("audio", ignored)),
        Part::Video { .. } => text(omitted("video", ignored)),
        Part::Other(what) => text(omitted(what, ignored)),
    }
}

#[derive(Default)]
struct Decoder {
    /// Our index, and whether arguments came, by the provider's index.
    calls: HashMap<u64, (usize, bool)>,
    order: Order,
    finish: bool,
}
impl Decoder {
    fn usage(v: &Value) -> Option<ChatEvent> {
        let u = v.get("usage").filter(|u| u.is_object())?;
        Some(ChatEvent::Usage(Usage {
            input: u["input_tokens"].as_u64(),
            cached: u["input_tokens_details"]["cached_tokens"].as_u64().filter(|c| *c > 0),
            output: u["output_tokens"].as_u64(),
            thinking: u["output_tokens_details"]["reasoning_tokens"].as_u64(),
        }))
    }
}
impl Decode for Decoder {
    fn event(&mut self, v: &Value) -> Result<Vec<ChatEvent>> {
        let at = v["output_index"].as_u64().unwrap_or(0);
        let delta = || v["delta"].as_str().unwrap_or_default().to_string();
        Ok(match v["type"].as_str().unwrap_or_default() {
            "response.output_text.delta" | "response.refusal.delta" => {
                self.order.text(&delta());
                vec![ChatEvent::Text(delta())]
            }
            "response.output_item.added" if v["item"]["type"] == "message" => {
                self.order.begin_text(v["item"]["phase"].as_str());
                vec![]
            }
            "response.output_item.done" if v["item"]["type"] == "message" => {
                self.order.phase(v["item"]["phase"].as_str());
                vec![]
            }
            "response.output_item.done" if v["item"]["type"] == "reasoning" => match reasoning(&v["item"]) {
                Some(i) => {
                    self.order.block();
                    vec![kept::more("response_items", json!([i]))]
                }
                None => vec![],
            },
            "response.reasoning_summary_text.delta" | "response.reasoning_text.delta" => vec![ChatEvent::Thinking(delta())],
            // The summary has several parts.
            "response.reasoning_summary_part.added" if v["summary_index"].as_u64().unwrap_or(0) > 0 => vec![ChatEvent::Thinking("\n\n".into())],
            kind @ ("response.output_item.added" | "response.output_item.done") if v["item"]["type"] == "function_call" => {
                let i = &v["item"];
                let mut out = vec![];
                let next = self.calls.len();
                let call = self.calls.entry(at).or_insert_with(|| {
                    let of = |k: &str| i[k].as_str().unwrap_or_default().to_string();
                    self.order.call();
                    out.push(ChatEvent::ToolStart { index: next, id: of("call_id"), name: of("name"), more: Map::new() });
                    (next, false)
                });
                if let Some(text) = i["arguments"].as_str().filter(|a| !a.is_empty() && !call.1 && kind.ends_with("done")) {
                    call.1 = true;
                    out.push(ChatEvent::ToolArgs { index: call.0, text: text.into() });
                }
                out
            }
            "response.function_call_arguments.delta" => match self.calls.get_mut(&at) {
                Some(call) => {
                    call.1 = true;
                    vec![ChatEvent::ToolArgs { index: call.0, text: delta() }]
                }
                None => vec![],
            },
            kind @ ("response.completed" | "response.done" | "response.incomplete") => {
                let order = self.order.told().filter(|_| !self.finish).map(|o| kept::more(kept::FIELD, json!({ "order": o })));
                self.finish = true;
                let finish = match v["response"]["incomplete_details"]["reason"].as_str() {
                    Some("content_filter") => Finish::ContentFilter,
                    _ if kind.ends_with("incomplete") => Finish::Length,
                    _ if !self.calls.is_empty() => Finish::ToolCalls,
                    _ => Finish::Stop,
                };
                [order, Some(ChatEvent::Finish(finish)), Self::usage(&v["response"])].into_iter().flatten().collect()
            }
            "response.failed" | "error" => {
                let e = [&v["response"]["error"], &v["error"], v].into_iter().find(|e| e.is_object()).unwrap_or(v);
                let code = e["code"].as_str().unwrap_or("error");
                return Err(failed(code, e));
            }
            _ => vec![],
        })
    }
    fn end(&mut self) -> Result<Vec<ChatEvent>> {
        if self.finish { Ok(vec![]) } else { Err(broke_off()) }
    }
}
