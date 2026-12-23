use super::{Decode, Part, ToolChoice, Wire, broke_off, calls, failed, format, inline, omitted, parts, role, system, text, tool_choice};
use crate::{Account, ChatEvent, ChatRequest, Finish, Kind, Result, RouterError, Usage, chat::Effort};
use serde_json::{Map, Value, json};
use std::collections::HashMap;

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
        for m in &r.messages {
            match role(m) {
                "assistant" => {
                    let said = text(&m["content"]);
                    if !said.is_empty() {
                        input.push(json!({ "role": "assistant", "content": said }));
                    }
                    for (id, name, _, call) in calls(m) {
                        let a = &call["function"]["arguments"];
                        let a = a.as_str().map_or_else(|| if a.is_null() { "{}".into() } else { a.to_string() }, String::from);
                        input.push(json!({ "type": "function_call", "call_id": id, "name": name, "arguments": a }));
                    }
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
        b.insert("instructions".into(), if system.is_empty() { "You are a helpful assistant.".into() } else { system.into() });
        b.insert("input".into(), input.into());
        b.insert("stream".into(), true.into());
        b.insert("store".into(), false.into());
        b.insert("include".into(), json!(["reasoning.encrypted_content"]));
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
    fn decoder(&self) -> Box<dyn Decode> {
        Box::new(Decoder::default())
    }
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
            "response.output_text.delta" | "response.refusal.delta" => vec![ChatEvent::Text(delta())],
            "response.reasoning_summary_text.delta" | "response.reasoning_text.delta" => vec![ChatEvent::Thinking(delta())],
            // The summary has several parts.
            "response.reasoning_summary_part.added" if v["summary_index"].as_u64().unwrap_or(0) > 0 => vec![ChatEvent::Thinking("\n\n".into())],
            kind @ ("response.output_item.added" | "response.output_item.done") if v["item"]["type"] == "function_call" => {
                let i = &v["item"];
                let mut out = vec![];
                let next = self.calls.len();
                let call = self.calls.entry(at).or_insert_with(|| {
                    let of = |k: &str| i[k].as_str().unwrap_or_default().to_string();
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
                self.finish = true;
                let finish = match v["response"]["incomplete_details"]["reason"].as_str() {
                    Some("content_filter") => Finish::ContentFilter,
                    _ if kind.ends_with("incomplete") => Finish::Length,
                    _ if !self.calls.is_empty() => Finish::ToolCalls,
                    _ => Finish::Stop,
                };
                [Some(ChatEvent::Finish(finish)), Self::usage(&v["response"])].into_iter().flatten().collect()
            }
            "response.failed" | "error" => {
                let e = [&v["response"]["error"], &v["error"], v].into_iter().find(|e| e.is_object()).unwrap_or(v);
                let code = e["code"].as_str().unwrap_or("error");
                let mut e = failed(code, e["message"].as_str().unwrap_or_default());
                if code == "model_not_found" {
                    e.kind = Kind::ModelNotFound;
                }
                return Err::<_, RouterError>(e);
            }
            _ => vec![],
        })
    }
    fn end(&mut self) -> Result<Vec<ChatEvent>> {
        if self.finish { Ok(vec![]) } else { Err(broke_off()) }
    }
}
