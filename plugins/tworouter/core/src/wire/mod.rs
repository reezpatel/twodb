//! The formats providers speak. Each builds a request, and turns the reply into [`ChatEvent`]s.
mod anthropic;
mod cache;
mod cloudcode;
pub(crate) mod kept;
mod openai;
mod responses;

pub use anthropic::Anthropic;
pub use cloudcode::CloudCode;
pub use openai::{EffortStyle, OpenAi, OpenRouter};
pub use responses::Responses;

use crate::{Account, ChatEvent, ChatRequest, Kind, Result, RouterError};
use serde_json::{Value, json};
use std::{collections::{HashMap, VecDeque}, sync::Mutex};

pub trait Wire: Send + Sync {
    /// Follows the base address.
    fn path(&self) -> &'static str;
    /// Besides those of the sign-in.
    fn headers(&self) -> &'static [(&'static str, &'static str)] {
        &[]
    }
    /// `ignored` gets the names of options that were left out. What cannot be left out is an error.
    fn body(&self, a: &Account, r: &ChatRequest, ignored: &mut Vec<String>) -> Result<Value>;
    /// Besides `headers`, for this request.
    fn more_headers(&self, _body: &Value) -> Vec<(&'static str, String)> {
        vec![]
    }
    /// Who understands the thinking of this model. What came from others is not sent to it.
    fn maker(&self, provider: &str, model: &str) -> String {
        format!("{provider}/{model}")
    }
    /// The provider refused the request. If that is because of thinking that came back to it, repairs the body and
    /// gives `true`. Then it is sent again.
    fn mend(&self, _: &ChatRequest, _body: &mut Value, _: &RouterError) -> bool {
        false
    }
    /// For one reply.
    fn decoder(&self) -> Box<dyn Decode>;
}

/// Reads one reply.
pub trait Decode: Send {
    fn event(&mut self, v: &Value) -> Result<Vec<ChatEvent>>;
    /// Nothing follows.
    fn end(&mut self) -> Result<Vec<ChatEvent>>;
}

fn broke_off() -> RouterError {
    RouterError::provider("The reply of the provider broke off.")
}
/// An error inside a reply that began well.
fn failed(code: &str, e: &Value) -> RouterError {
    RouterError::inside(code, e["message"].as_str().or(e.as_str()).unwrap_or_default(), e)
}

/// One part of a message.
enum Part<'a> {
    Text(&'a str),
    /// The kind and the data in base64.
    Image { kind: &'a str, data: &'a str },
    ImageUrl(&'a str),
    File { name: &'a str, kind: &'a str, data: &'a str },
    Document { name: &'a str, text: &'a str },
    Audio { format: &'a str, data: &'a str },
    Video { kind: &'a str, data: &'a str },
    Other(&'a str),
}
fn data_url(url: &str) -> Option<(&str, &str)> {
    let (kind, data) = url.strip_prefix("data:")?.split_once(";base64,")?;
    Some((kind.split(';').next()?, data))
}
fn parts(content: &Value) -> Vec<Part<'_>> {
    match content {
        Value::String(s) if !s.is_empty() => vec![Part::Text(s)],
        Value::Array(all) => all.iter().filter_map(part).collect(),
        _ => vec![],
    }
}
fn part(p: &Value) -> Option<Part<'_>> {
    let kind = p["type"].as_str().unwrap_or("part");
    Some(match kind {
        "text" => return p["text"].as_str().filter(|t| !t.is_empty()).map(Part::Text),
        "image_url" => match p["image_url"].as_str().or(p["image_url"]["url"].as_str()) {
            Some(url) => match data_url(url) {
                Some((kind, data)) => Part::Image { kind, data },
                None if url.starts_with("http") => Part::ImageUrl(url),
                None => Part::Other("image"),
            },
            None => Part::Other("image"),
        },
        "file" => match p["file"]["file_data"].as_str().and_then(data_url) {
            Some((kind, data)) => Part::File { name: p["file"]["filename"].as_str().unwrap_or("file"), kind, data },
            None => Part::Other("file"),
        },
        "document_text" => match (p["document_text"]["name"].as_str(), p["document_text"]["text"].as_str()) {
            (name, Some(text)) => Part::Document { name: name.unwrap_or("file"), text },
            _ => Part::Other("document"),
        },
        "input_audio" => match p["input_audio"]["data"].as_str() {
            Some(data) => Part::Audio { format: p["input_audio"]["format"].as_str().unwrap_or("wav"), data },
            None => Part::Other("audio"),
        },
        "video_url" => match p["video_url"]["url"].as_str().and_then(data_url) {
            Some((kind, data)) => Part::Video { kind, data },
            None => Part::Other("video"),
        },
        other => Part::Other(other),
    })
}
/// Only the text, for messages that cannot have anything else.
fn text(content: &Value) -> String {
    let of = |p| if let Part::Text(t) = p { t } else { "" };
    parts(content).into_iter().map(of).collect()
}
fn inline(name: &str, text: &str) -> String {
    format!("<file name=\"{}\">\n{text}\n</file>", name.replace('"', "'"))
}
/// The model and the caller both get to know that something is missing.
fn omitted(what: &str, ignored: &mut Vec<String>) -> String {
    ignored.push(what.into());
    format!("[{what} omitted: this provider cannot accept it]")
}

/// Pictures and files in the results of tools, for providers that take only text there: they follow as a message of the
/// user, once all results are there.
fn pictures_after(messages: &[Value]) -> Vec<Value> {
    let mut all: Vec<Value> = vec![];
    let mut waiting = vec![];
    let names: HashMap<_, _> = messages.iter().flat_map(calls).map(|(id, name, ..)| (id, name)).collect();
    let user = |parts: &mut Vec<Value>| (!parts.is_empty()).then(|| json!({ "role": "user", "content": std::mem::take(parts) }));
    for m in messages {
        if role(m) != "tool" {
            all.extend(user(&mut waiting));
            all.push(m.clone());
            continue;
        }
        let mut m = m.clone();
        let (texts, others): (Vec<_>, Vec<_>) = m["content"].as_array().into_iter().flatten().cloned().partition(|p| p["type"] == "text");
        if !others.is_empty() {
            let id = m["tool_call_id"].as_str().unwrap_or_default();
            waiting.push(json!({ "type": "text", "text": format!("Images in the result of `{}`, call {id}:", names.get(id).unwrap_or(&"a tool")) }));
            waiting.extend(others);
            let said = text(&texts.into());
            m["content"] = if said.is_empty() { "[see the images below]".into() } else { said.into() };
        }
        all.push(m);
    }
    all.extend(user(&mut waiting));
    all
}

fn role(m: &Value) -> &str {
    m["role"].as_str().unwrap_or_default()
}
/// All system messages as one text.
fn system(r: &ChatRequest) -> String {
    let all: Vec<_> = r.messages.iter().filter(|m| matches!(role(m), "system" | "developer")).map(|m| text(&m["content"])).filter(|t| !t.is_empty()).collect();
    all.join("\n\n")
}
/// Id, name, arguments and the call itself.
fn calls(m: &Value) -> impl Iterator<Item = (&str, &str, Value, &Value)> {
    m["tool_calls"].as_array().into_iter().flatten().filter_map(|c| {
        let arguments = match &c["function"]["arguments"] {
            Value::String(s) => serde_json::from_str(s).ok().filter(Value::is_object).unwrap_or_else(|| json!({})),
            v if v.is_object() => v.clone(),
            _ => json!({}),
        };
        Some((c["id"].as_str().unwrap_or_default(), c["function"]["name"].as_str().filter(|n| !n.is_empty())?, arguments, c))
    })
}

enum ToolChoice<'a> {
    Auto,
    None,
    Any,
    One(&'a str),
}
fn tool_choice(r: &ChatRequest) -> Result<Option<ToolChoice<'_>>> {
    let Some(v) = &r.tool_choice else { return Ok(None) };
    Ok(Some(match v.as_str() {
        Some("auto") => ToolChoice::Auto,
        Some("none") => ToolChoice::None,
        Some("required" | "any") => ToolChoice::Any,
        _ => ToolChoice::One(v["function"]["name"].as_str().or(v["name"].as_str()).ok_or_else(|| RouterError::new(Kind::Request, "`tool_choice` is wrong."))?),
    }))
}
/// The format, if it is more than plain text.
fn format(r: &ChatRequest) -> Option<&Value> {
    r.response_format.as_ref().filter(|f| !f.is_null() && f["type"] != "text")
}

/// Things a provider wants to have back with a tool call, though a client of OpenAI has no place for
/// them. By the id of the call.
#[derive(Default)]
struct Memory(Mutex<(HashMap<String, Value>, VecDeque<String>)>);
impl Memory {
    fn keep(&self, id: &str, v: Value) {
        let mut m = self.0.lock().expect("nothing fails in it");
        if m.0.insert(id.into(), v).is_none() {
            m.1.push_back(id.into());
        }
        if m.1.len() > 2000
            && let Some(old) = m.1.pop_front()
        {
            m.0.remove(&old);
        }
    }
    fn get(&self, id: &str) -> Option<Value> {
        self.0.lock().expect("nothing fails in it").0.get(id).cloned()
    }
}
