use super::{Decode, Memory, Part, ToolChoice, Wire, broke_off, calls, failed, format, inline, omitted, parts, role, system, text, tool_choice};
use crate::{Account, ChatEvent, ChatRequest, Finish, Kind, Result, RouterError, Usage, chat::Effort, random};
use serde_json::{Map, Value, json};
use std::{collections::HashMap, sync::Arc};

const IDENTITY: &str = "You are Antigravity, a powerful agentic AI coding assistant designed by the Google DeepMind team working on Advanced Agentic Coding.\nYou are pair programming with a USER to solve their coding task.";
/// Gemini wants a signature with each call. This one stands for "I do not have it".
const NO_SIGNATURE: &str = "skip_thought_signature_validator";

/// Gemini inside an envelope, for Antigravity.
#[derive(Default)]
pub struct CloudCode {
    signatures: Arc<Memory>,
}

impl Wire for CloudCode {
    fn path(&self) -> &'static str {
        "/v1internal:streamGenerateContent?alt=sse"
    }
    fn body(&self, a: &Account, r: &ChatRequest, ignored: &mut Vec<String>) -> Result<Value> {
        let project = a.account_id.as_deref().ok_or_else(|| RouterError::new(Kind::SignIn, "The Google project of this account is not known. Sign in again."))?;
        r.note_more(ignored);
        let claude = r.model.contains("claude");
        let mut config = Map::new();
        let mut put = |k: &str, v: Option<Value>| drop(v.map(|v| config.insert(k.into(), v)));
        let thinking = thinking(&r.model, r.effort()?);
        let budget = thinking.as_ref().and_then(|t| t["thinking_budget"].as_u64());
        put("temperature", r.temperature.map(Value::from));
        put("topP", r.top_p.map(Value::from));
        put("stopSequences", r.stop.clone().map(|s| if s.is_string() { json!([s]) } else { s }));
        // Claude's thinking must fit into it.
        put("maxOutputTokens", match (r.max_output(), budget) {
            (Some(m), b) => Some(m.max(b.map_or(0, |b| b + 1024)).into()),
            (None, Some(_)) => Some(64_000.into()),
            (None, None) => None,
        });
        put("thinkingConfig", thinking);
        if let Some(f) = format(r) {
            if claude {
                return Err(RouterError::unsupported("response_format"));
            }
            put("responseMimeType", Some("application/json".into()));
            put("responseSchema", f["json_schema"].get("schema").map(clean));
        }
        let own = [IDENTITY.to_string(), system(r)].into_iter().filter(|t| !t.is_empty()).map(|t| json!({ "text": t }));
        let mut request = json!({
            "contents": self.contents(r, claude, ignored),
            "systemInstruction": { "role": "user", "parts": own.collect::<Vec<_>>() },
        });
        let tools: Vec<_> = r.tools().map(|t| json!({ "name": t.name, "description": t.description, "parameters": clean(&t.parameters) })).collect();
        if !tools.is_empty() {
            let mode = match tool_choice(r)? {
                None | Some(ToolChoice::Auto) => json!({ "mode": "AUTO" }),
                Some(ToolChoice::None) => json!({ "mode": "NONE" }),
                Some(ToolChoice::Any) => json!({ "mode": "ANY" }),
                Some(ToolChoice::One(name)) => json!({ "mode": "ANY", "allowedFunctionNames": [name] }),
            };
            request["tools"] = json!([{ "functionDeclarations": tools }]);
            request["toolConfig"] = json!({ "functionCallingConfig": mode });
        }
        if !config.is_empty() {
            request["generationConfig"] = config.into();
        }
        Ok(json!({
            "project": project, "model": r.model, "requestType": "agent", "userAgent": "antigravity",
            "requestId": format!("agent-{}", random(16)), "request": request,
        }))
    }
    fn decoder(&self) -> Box<dyn Decode> {
        Box::new(Decoder { signatures: self.signatures.clone(), tools: 0, finish: None })
    }
}

fn thinking(model: &str, effort: Option<Effort>) -> Option<Value> {
    let (gemini, claude) = (model.contains("gemini"), model.contains("claude") && model.contains("thinking"));
    let Some(e) = effort else {
        return if gemini { Some(json!({ "includeThoughts": true })) } else { claude.then(|| json!({ "include_thoughts": true, "thinking_budget": 8192 })) };
    };
    let (level, budget) = match e {
        Effort::Off => return None,
        Effort::Low => ("low", 1024),
        Effort::Medium => ("medium", 8192),
        Effort::High | Effort::Max => ("high", 24_576),
    };
    match () {
        _ if claude => Some(json!({ "include_thoughts": true, "thinking_budget": budget })),
        _ if model.contains("gemini-3") => Some(json!({ "includeThoughts": true, "thinkingLevel": level })),
        _ if gemini => Some(json!({ "includeThoughts": true, "thinkingBudget": budget })),
        _ => None,
    }
}

impl CloudCode {
    fn contents(&self, r: &ChatRequest, claude: bool, ignored: &mut Vec<String>) -> Vec<Value> {
        let names: HashMap<_, _> = r.messages.iter().flat_map(calls).map(|(id, name, ..)| (id, name)).collect();
        let results: HashMap<_, _> = r.messages.iter().filter(|m| role(m) == "tool").filter_map(|m| Some((m["tool_call_id"].as_str()?, m))).collect();
        let mut all: Vec<(&str, Vec<Value>)> = vec![];
        let mut add = |role: &'static str, mut parts: Vec<Value>| match all.last_mut() {
            _ if parts.is_empty() => {}
            Some(last) if last.0 == role => last.1.append(&mut parts),
            _ => all.push((role, parts)),
        };
        for m in &r.messages {
            match role(m) {
                "tool" => {
                    let id = m["tool_call_id"].as_str().unwrap_or_default();
                    // Without its call it is refused.
                    if let Some(name) = names.get(id) {
                        add("user", vec![json!({ "functionResponse": { "name": name, "id": id, "response": { "output": text(&m["content"]) } } })]);
                    }
                }
                "assistant" => {
                    let said = text(&m["content"]);
                    let mut parts: Vec<_> = (!said.is_empty()).then(|| json!({ "text": said })).into_iter().collect();
                    let mut missing = vec![];
                    for (id, name, args, _) in calls(m) {
                        let mut p = json!({ "functionCall": { "name": name, "args": args, "id": id } });
                        if let Some(s) = self.signatures.get(id).or((!claude).then(|| NO_SIGNATURE.into())) {
                            p["thoughtSignature"] = s;
                        }
                        parts.push(p);
                        if !results.contains_key(id) {
                            missing.push(json!({ "functionResponse": { "name": name, "id": id, "response": { "output": "[no result recorded]" } } }));
                        }
                    }
                    add("model", parts);
                    add("user", missing);
                }
                "user" => add("user", parts(&m["content"]).into_iter().map(|p| user_part(p, ignored)).collect()),
                _ => {}
            }
        }
        // It must start with the user.
        if all.first().is_some_and(|m| m.0 == "model") {
            all.insert(0, ("user", vec![json!({ "text": "(continue)" })]));
        }
        all.into_iter().map(|(role, parts)| json!({ "role": role, "parts": parts })).collect()
    }
}

fn user_part(p: Part, ignored: &mut Vec<String>) -> Value {
    let data = |kind: &str, data: &str| json!({ "inlineData": { "mimeType": kind, "data": data } });
    match p {
        Part::Text(t) => json!({ "text": t }),
        Part::Image { kind, data: d } | Part::File { kind, data: d, .. } | Part::Video { kind, data: d } => data(kind, d),
        Part::Audio { format, data: d } => data(&format!("audio/{format}"), d),
        Part::Document { name, text } => json!({ "text": inline(name, text) }),
        Part::ImageUrl(_) => json!({ "text": omitted("image", ignored) }),
        Part::Other(what) => json!({ "text": omitted(what, ignored) }),
    }
}

/// Google knows only a part of JSON schema, and refuses the rest.
fn clean(schema: &Value) -> Value {
    fn one(v: &Value, root: &Value, depth: u8) -> Value {
        let Value::Object(o) = v else { return v.clone() };
        if depth > 24 {
            return json!({ "type": "object" });
        }
        // What it refers to may be this same schema again.
        if let Some(to) = o.get("$ref").and_then(Value::as_str).and_then(|r| root.pointer(r.strip_prefix('#')?)) {
            return one(to, root, depth + 4);
        }
        let mut out = Map::new();
        for (k, v) in o {
            let v = match &**k {
                "$schema" | "$id" | "$ref" | "$defs" | "$comment" | "definitions" | "additionalProperties" | "default" | "examples" | "title" | "patternProperties" => continue,
                "const" => {
                    if v.is_string() {
                        out.insert("enum".into(), json!([v]));
                    }
                    continue;
                }
                // The names in it are the user's.
                "properties" => v.as_object().into_iter().flatten().map(|(n, s)| (n.clone(), one(s, root, depth + 1))).collect::<Map<_, _>>().into(),
                "items" | "not" => one(v, root, depth + 1),
                "anyOf" | "oneOf" | "allOf" | "prefixItems" => v.as_array().into_iter().flatten().map(|s| one(s, root, depth + 1)).collect(),
                _ => v.clone(),
            };
            out.insert(k.clone(), v);
        }
        out.into()
    }
    one(schema, schema, 0)
}

struct Decoder {
    signatures: Arc<Memory>,
    tools: usize,
    finish: Option<Finish>,
}
impl Decode for Decoder {
    fn event(&mut self, v: &Value) -> Result<Vec<ChatEvent>> {
        let e = &v["error"];
        if e.is_object() {
            return Err(failed(e["status"].as_str().unwrap_or("error"), e["message"].as_str().unwrap_or_default()));
        }
        let v = v.get("response").unwrap_or(v);
        if let Some(why) = v["promptFeedback"]["blockReason"].as_str() {
            return Err(failed("invalid", &format!("the request was blocked ({why})")));
        }
        let mut out = vec![];
        for p in v["candidates"][0]["content"]["parts"].as_array().into_iter().flatten() {
            if let Some(call) = p.get("functionCall") {
                let id = call["id"].as_str().map_or_else(|| format!("call_{}", random(18)), String::from);
                if p["thoughtSignature"].is_string() {
                    self.signatures.keep(&id, p["thoughtSignature"].clone());
                }
                let index = self.tools;
                self.tools += 1;
                out.push(ChatEvent::ToolStart { index, id, name: call["name"].as_str().unwrap_or_default().into(), more: Map::new() });
                out.push(ChatEvent::ToolArgs { index, text: call.get("args").map_or("{}".into(), Value::to_string) });
            } else if let Some(t) = p["text"].as_str().filter(|t| !t.is_empty()) {
                out.push(if p["thought"] == true { ChatEvent::Thinking(t.into()) } else { ChatEvent::Text(t.into()) });
            }
        }
        if let Some(why) = v["candidates"][0]["finishReason"].as_str() {
            self.finish = Some(match why {
                "MAX_TOKENS" => Finish::Length,
                "SAFETY" | "RECITATION" | "BLOCKLIST" | "PROHIBITED_CONTENT" | "SPII" => Finish::ContentFilter,
                _ => Finish::Stop,
            });
        }
        let u = &v["usageMetadata"];
        if u.is_object() {
            let (said, thought) = (u["candidatesTokenCount"].as_u64(), u["thoughtsTokenCount"].as_u64());
            let output = said.or(thought).map(|_| said.unwrap_or(0) + thought.unwrap_or(0));
            out.push(ChatEvent::Usage(Usage { input: u["promptTokenCount"].as_u64(), cached: u["cachedContentTokenCount"].as_u64().filter(|c| *c > 0), output, thinking: thought }));
        }
        Ok(out)
    }
    fn end(&mut self) -> Result<Vec<ChatEvent>> {
        match self.finish {
            None => Err(broke_off()),
            Some(Finish::Stop) if self.tools > 0 => Ok(vec![ChatEvent::Finish(Finish::ToolCalls)]),
            Some(f) => Ok(vec![ChatEvent::Finish(f)]),
        }
    }
}
