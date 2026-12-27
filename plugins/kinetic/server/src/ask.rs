//! One question to a model. If the answer has fields, the model has to call a tool with them, as that works with all providers.
use crate::{Cx, engine::{self, Fail, Outcome}, steps::Work};
use kinetic_core::shape;
use serde_json::{Value, json};
use twodb_sdk::prelude::*;

const TOOL: &str = "answer";
/// How often the model may correct its answer.
const CORRECTIONS: usize = 2;

/// The input of a tool is always an object, so everything else gets a field around it.
pub struct Shape {
    schema: Value,
    wrapped: bool,
}
impl Shape {
    pub fn new(schema: Option<&Value>) -> Self {
        let of = |v: Value| Shape { schema: json!({ "type": "object", "properties": { "result": v }, "required": ["result"] }), wrapped: true };
        match schema {
            None => of(json!({ "type": "string", "description": "The whole result, for whoever reads it." })),
            Some(s) if s["type"] == "object" => {
                let mut schema = s.clone();
                if !schema["properties"].is_object() {
                    schema["properties"] = json!({});
                }
                Shape { schema, wrapped: false }
            }
            Some(s) => of(s.clone()),
        }
    }
    pub fn schema(&self) -> &Value {
        &self.schema
    }
    /// The value, or what is wrong with it, for the model.
    pub fn read(&self, v: &Value) -> Result<Value, String> {
        let wrong = shape::problems(v, &self.schema);
        match wrong.is_empty() {
            true => Ok(if self.wrapped { v["result"].clone() } else { v.clone() }),
            false => Err(wrong.join(" ")),
        }
    }
    pub fn parse(&self, text: &str) -> Result<Value, String> {
        self.read(&serde_json::from_str(text).map_err(|e| format!("This is no JSON: {e}."))?)
    }
}

pub async fn ask(cx: &Cx, w: &Work, model: &str, prompt: &str, answer: Option<&Value>, input: &mut Option<Value>) -> Result<Outcome, Fail> {
    *input = Some(json!({ "model": model, "prompt": prompt }));
    let mut messages = vec![json!({ "role": "user", "content": prompt })];
    let mut used = Used::default();
    let result = match answer {
        None => {
            let reply = one(cx, json!({ "model": model, "messages": messages }), &mut used).await;
            reply.map_err(Fail::from).and_then(|r| match text(&r["message"]) {
                t if t.trim().is_empty() => Err(Fail::new("The model gave an empty answer.")),
                t => Ok(Value::String(t)),
            })
        }
        Some(schema) => in_fields(cx, model, &Shape::new(Some(schema)), &mut messages, &mut used).await,
    };
    let (id, log) = (w.row.id, json!({ "model": model, "input": used.input, "output": used.output, "requests": used.requests }));
    crate::db(cx).tx(move |tx| engine::put_log(tx, id, log)).await?;
    Ok(Outcome::Done { way: None, output: result? })
}
#[derive(Default)]
struct Used {
    input: u64,
    output: u64,
    requests: u32,
}
/// The first choice.
async fn one(cx: &Cx, body: Value, used: &mut Used) -> Result<Value> {
    let mut reply = cx.call(tworouter_api::Complete { body }).await?;
    used.requests += 1;
    used.input += reply["usage"]["prompt_tokens"].as_u64().unwrap_or(0);
    used.output += reply["usage"]["completion_tokens"].as_u64().unwrap_or(0);
    let choice = reply["choices"][0].take();
    match choice["finish_reason"].as_str() {
        Some("length") => Err(crate::error("kinetic.model", "The answer was cut off, because it was too long.")),
        Some("content_filter") => Err(crate::error("kinetic.model", "The model refused to answer.")),
        _ => Ok(choice),
    }
}
fn text(message: &Value) -> String {
    match &message["content"] {
        Value::String(s) => s.clone(),
        Value::Array(all) => all.iter().filter_map(|p| p["text"].as_str()).collect(),
        _ => String::new(),
    }
}
async fn in_fields(cx: &Cx, model: &str, shape: &Shape, messages: &mut Vec<Value>, used: &mut Used) -> Result<Value, Fail> {
    let tool = json!({ "type": "function", "function": { "name": TOOL, "description": "Gives the answer. Always call this, exactly once.", "parameters": shape.schema() } });
    let mut force = json!({ "type": "function", "function": { "name": TOOL } });
    let mut why = String::new();
    let mut left = CORRECTIONS + 1;
    while left > 0 {
        let choice = match one(cx, json!({ "model": model, "messages": messages, "tools": [tool], "tool_choice": force }), used).await {
            Ok(c) => c,
            // Some models cannot be forced. Then it is only asked.
            Err(e) if force != "auto" && ["tworouter.unsupported_parameter", "tworouter.invalid_request"].contains(&&*e.code) => {
                force = "auto".into();
                messages.push(json!({ "role": "user", "content": format!("Answer by calling the tool `{TOOL}`.") }));
                continue;
            }
            Err(e) => return Err(e.into()),
        };
        left -= 1;
        let message = &choice["message"];
        let call = message["tool_calls"].as_array().and_then(|c| c.iter().find(|c| c["function"]["name"] == TOOL));
        let said = text(message);
        let answer = match call {
            Some(c) => shape.parse(c["function"]["arguments"].as_str().unwrap_or_default()),
            // It wrote the JSON as a text.
            None => shape.parse(said.trim().trim_start_matches("```json").trim_matches('`')).map_err(|_| format!("Call the tool `{TOOL}`.")),
        };
        why = match answer {
            Ok(v) => return Ok(v),
            Err(why) => why,
        };
        match message["tool_calls"].as_array().filter(|c| !c.is_empty()) {
            Some(calls) => {
                messages.push(message.clone());
                messages.extend(calls.iter().map(|c| json!({ "role": "tool", "tool_call_id": c["id"], "content": format!("This does not fit. {why} Call `{TOOL}` again.") })));
            }
            None => messages.extend([json!({ "role": "assistant", "content": if said.is_empty() { "-".into() } else { said } }), json!({ "role": "user", "content": why })]),
        }
    }
    Err(Fail::new(format!("The answer of the model does not fit. {why}")))
}
