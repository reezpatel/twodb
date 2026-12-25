//! Reads a streamed reply. Every provider does it a little differently.
use super::{Key, REPLY, pieces, told, whole};
use crate::{Finish, ModelError, ModelEvent, ModelStream, Problem, Usage};
use bytes::Bytes;
use eventsource_stream::{Event, EventStreamError, Eventsource};
use futures_util::{StreamExt, stream::{self, BoxStream}};
use reqwest::{Response, header::CONTENT_TYPE};
use serde_json::{Map, Value};
use std::{collections::VecDeque, time::Duration};

/// How long to wait for the usage once the end was told.
const LAST: Duration = Duration::from_secs(10);

pub(super) async fn read(r: Response, key: Key, silence: Duration) -> Result<ModelStream, ModelError> {
    let kind = r.headers().get(CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or_default().to_lowercase();
    if kind.contains("text/html") {
        return Err(ModelError::new(Problem::Request, "This address does not have the API of OpenAI: it sent a web page. Often `/v1` is missing at the end."));
    }
    let mut decoder = Decoder { key: key.clone(), ..Decoder::new() };
    if kind.contains("application/json") {
        // A server that does not stream.
        let v: Value = serde_json::from_str(&whole(&key, r, REPLY).await?).map_err(|_| unreadable())?;
        let mut all = decoder.piece(&v)?;
        all.extend(decoder.end()?);
        return Ok(stream::iter(all.into_iter().map(Ok)).boxed());
    }
    let events = lines(pieces(key, r, REPLY, silence)).eventsource().boxed();
    let state = Reader { events, decoder, ready: VecDeque::new(), over: false };
    Ok(stream::unfold(state, |mut s| async move {
        loop {
            if let Some(e) = s.ready.pop_front() {
                return Some((Ok(e), s));
            }
            if s.over {
                return None;
            }
            match s.more().await {
                Ok(events) => s.ready.extend(events),
                Err(e) => {
                    s.over = true;
                    return Some((Err(e), s));
                }
            }
        }
    }).boxed())
}
/// Only whole lines, since the parser reads an unfinished one from its start again with each piece.
fn lines(pieces: BoxStream<'static, Result<Bytes, ModelError>>) -> BoxStream<'static, Result<Bytes, ModelError>> {
    stream::unfold((pieces, vec![], false), |(mut pieces, mut begun, over)| async move {
        if over {
            return None;
        }
        loop {
            match pieces.next().await {
                Some(Ok(b)) => {
                    let Some(at) = b.iter().rposition(|b| *b == b'\n') else {
                        begun.extend_from_slice(&b);
                        continue;
                    };
                    begun.extend_from_slice(&b[..=at]);
                    let ready = std::mem::replace(&mut begun, b[at + 1..].to_vec());
                    return Some((Ok(ready.into()), (pieces, begun, false)));
                }
                Some(Err(e)) => return Some((Err(e), (pieces, vec![], true))),
                None if begun.is_empty() => return None,
                None => return Some((Ok(begun.into()), (pieces, vec![], true))),
            }
        }
    }).boxed()
}
fn unreadable() -> ModelError {
    ModelError::new(Problem::BrokeOff, "The reply of the provider cannot be read.")
}

struct Reader {
    events: BoxStream<'static, Result<Event, EventStreamError<ModelError>>>,
    decoder: Decoder,
    ready: VecDeque<ModelEvent>,
    over: bool,
}
impl Reader {
    async fn more(&mut self) -> Result<Vec<ModelEvent>, ModelError> {
        let next = if self.decoder.finish.is_some() {
            // Whatever goes wrong now, the reply is complete.
            tokio::time::timeout(LAST, self.events.next()).await.ok().flatten().and_then(Result::ok)
        } else {
            self.events.next().await.transpose().map_err(|e| if let EventStreamError::Transport(e) = e { e } else { unreadable() })?
        };
        let Some(e) = next else {
            self.over = true;
            return self.decoder.end();
        };
        match e.data.trim() {
            "" => Ok(vec![]),
            "[DONE]" => {
                self.over = true;
                self.decoder.done = true;
                self.decoder.end()
            }
            data => {
                let v: Value = serde_json::from_str(data).map_err(|_| unreadable())?;
                if e.event == "error" { Err(told(&self.decoder.key, None, &v)) } else { self.decoder.piece(&v) }
            }
        }
    }
}

pub(super) struct Decoder {
    key: Key,
    calls: Vec<Open>,
    more: Map<String, Value>,
    usage: Option<Usage>,
    finish: Option<Finish>,
    something: bool,
    pub(super) done: bool,
}
struct Open {
    /// The index of the provider.
    index: Option<u64>,
    id: String,
    name: String,
    input: String,
    more: Map<String, Value>,
    /// Only once its name is there.
    told: bool,
}
impl Decoder {
    pub(super) fn new() -> Self {
        Decoder { key: Key("".into()), calls: vec![], more: Map::new(), usage: None, finish: None, something: false, done: false }
    }
    pub(super) fn piece(&mut self, v: &Value) -> Result<Vec<ModelEvent>, ModelError> {
        let choice = &v["choices"][0];
        for with in [v, choice] {
            if with.get("error").is_some_and(|e| !e.is_null()) {
                return Err(told(&self.key, None, with));
            }
        }
        let mut out = vec![];
        // A server that does not stream sends a whole message.
        let delta = choice.get("delta").or(choice.get("message")).and_then(Value::as_object);
        self.something |= delta.is_some();
        let mut parts: Vec<_> = delta.into_iter().flatten().filter(|(_, v)| !v.is_null()).collect();
        // It thinks before it speaks.
        parts.sort_by_key(|(k, _)| !k.starts_with("reasoning"));
        for (k, v) in parts {
            match &**k {
                "content" | "refusal" => said(v, &mut out),
                "reasoning_content" => thought(v, &mut out),
                // The same under another name, or both.
                "reasoning" => {
                    if delta.is_some_and(|d| d.get("reasoning_content").is_none_or(Value::is_null)) && v.as_str().is_some_and(|s| !s.is_empty()) {
                        thought(v, &mut out);
                        // Only a note that it came under this name.
                        self.more.insert("reasoning".into(), "".into());
                    }
                }
                "tool_calls" => v.as_array().into_iter().flatten().for_each(|c| self.call(c, &mut out)),
                // They say nothing the model needs, and some providers refuse them.
                "role" | "function_call" | "annotations" | "audio" | "name" => {}
                _ => join(&mut self.more, k, v),
            }
        }
        if let Some(why) = choice["finish_reason"].as_str().filter(|w| !w.is_empty()) {
            self.finish = Some(match why {
                "length" | "max_tokens" => Finish::Length,
                "content_filter" => Finish::Refused,
                "error" => return Err(ModelError::new(Problem::Server, "The provider ended the reply with an error.")),
                _ => Finish::Stop,
            });
        }
        let u = &v["usage"];
        if u.is_object() {
            self.usage = Some(Usage {
                input: u["prompt_tokens"].as_u64().or(u["input_tokens"].as_u64()),
                cached: u["prompt_tokens_details"]["cached_tokens"].as_u64().or(u["prompt_cache_hit_tokens"].as_u64()),
                output: u["completion_tokens"].as_u64().or(u["output_tokens"].as_u64()),
            });
        }
        Ok(out)
    }

    fn call(&mut self, c: &Value, out: &mut Vec<ModelEvent>) {
        let index = c["index"].as_u64();
        let id = c["id"].as_str().unwrap_or_default();
        let name = c["function"]["name"].as_str().unwrap_or_default();
        let known = match index {
            Some(i) => self.calls.iter().rposition(|k| k.index == Some(i)),
            None if !id.is_empty() => self.calls.iter().rposition(|k| k.id == id),
            // Without both, a name begins the next call, unless it is only repeated.
            None => self.calls.len().checked_sub(1).filter(|last| {
                let last = &self.calls[*last];
                name.is_empty() || last.name.is_empty() || (last.name == name && serde_json::from_str::<Value>(&last.input).is_err())
            }),
        };
        // Some use the same index for all calls.
        let known = known.filter(|k| id.is_empty() || name.is_empty() || self.calls[*k].id == id || self.calls[*k].name.is_empty());
        let at = known.unwrap_or_else(|| {
            let id = if id.is_empty() || self.calls.iter().any(|k| k.id == id) { random_id() } else { id.into() };
            let (name, input, more) = Default::default();
            self.calls.push(Open { index, id, name, input, more, told: false });
            self.calls.len() - 1
        });
        let call = &mut self.calls[at];
        if call.name.is_empty() {
            call.name = name.into();
        }
        let text = match &c["function"]["arguments"] {
            Value::String(s) => s.clone(),
            Value::Null => String::new(),
            v => v.to_string(),
        };
        call.input += &text;
        if call.told {
            if !text.is_empty() {
                out.push(ModelEvent::Input { index: at, text });
            }
            return;
        }
        let more = c.as_object().into_iter().flatten().filter(|(k, v)| !["index", "id", "type", "function"].contains(&&***k) && !v.is_null());
        call.more.extend(more.map(|(k, v)| (k.clone(), v.clone())));
        if !call.name.is_empty() {
            call.tell(at, out);
        }
    }

    /// Nothing more comes.
    pub(super) fn end(&mut self) -> Result<Vec<ModelEvent>, ModelError> {
        let finish = match self.finish {
            Some(f) => f,
            // Not all say how it ended.
            None if self.done && self.something => Finish::Stop,
            None => return Err(ModelError::new(Problem::BrokeOff, "The reply of the provider broke off.")),
        };
        let mut out = vec![];
        for (at, c) in self.calls.iter_mut().enumerate().filter(|(_, c)| !c.told) {
            c.tell(at, &mut out);
        }
        if !self.more.is_empty() {
            out.push(ModelEvent::More(std::mem::take(&mut self.more)));
        }
        out.extend(self.usage.map(ModelEvent::Usage));
        out.push(ModelEvent::Finish(if finish == Finish::Stop && !self.calls.is_empty() { Finish::Calls } else { finish }));
        Ok(out)
    }
}
impl Open {
    fn tell(&mut self, index: usize, out: &mut Vec<ModelEvent>) {
        self.told = true;
        out.push(ModelEvent::Call { index, id: self.id.clone(), name: self.name.clone(), more: std::mem::take(&mut self.more) });
        if !self.input.is_empty() {
            out.push(ModelEvent::Input { index, text: self.input.clone() });
        }
    }
}
fn random_id() -> String {
    let mut random = [0u8; 12];
    getrandom::fill(&mut random).expect("the system has random numbers");
    random.iter().fold("call_".to_string(), |s, b| format!("{s}{b:02x}"))
}

/// A text, or a list of parts, as Mistral sends it.
fn said(v: &Value, out: &mut Vec<ModelEvent>) {
    match v {
        Value::String(s) if !s.is_empty() => out.push(ModelEvent::Text(s.clone())),
        Value::Array(all) => for p in all {
            if p["type"] == "thinking" { thought(&p["thinking"], out) } else { said(&p["text"], out) }
        },
        _ => {}
    }
}
fn thought(v: &Value, out: &mut Vec<ModelEvent>) {
    match v {
        Value::String(s) if !s.is_empty() => out.push(ModelEvent::Thinking(s.clone())),
        Value::Array(all) => all.iter().for_each(|p| thought(&p["text"], out)),
        _ => {}
    }
}

/// Signed thinking comes in pieces, but goes back whole.
fn join(more: &mut Map<String, Value>, k: &str, new: &Value) {
    match (more.get_mut(k), new) {
        (Some(Value::Array(old)), Value::Array(new)) => for v in new {
            if !old.last_mut().is_some_and(|last| continues(last, v)) {
                old.push(v.clone());
            }
        },
        (Some(Value::String(old)), Value::String(new)) => *old += new,
        (None, Value::Array(new)) => {
            more.insert(k.into(), Value::Array(vec![]));
            join(more, k, &Value::Array(new.clone()));
        }
        _ => drop(more.insert(k.into(), new.clone())),
    }
}
/// Adds `new` to `last` if it is a further piece of the same block.
fn continues(last: &mut Value, new: &Value) -> bool {
    let kind = new["type"].as_str().unwrap_or_default();
    let texts = ["text", "summary", "thinking"];
    let signed = last["signature"].as_str().is_some_and(|s| !s.is_empty());
    let same = last["type"] == new["type"] && last["index"] == new["index"] && texts.iter().any(|t| kind.ends_with(t));
    let (Some(last), Some(new)) = (last.as_object_mut(), new.as_object()) else { return false };
    if !same || signed {
        return false;
    }
    for (k, v) in new.iter().filter(|(_, v)| !v.is_null()) {
        match (last.get_mut(k), v) {
            (Some(Value::String(old)), Value::String(new)) if texts.contains(&&**k) => *old += new,
            (Some(_), Value::String(new)) if new.is_empty() => {}
            _ => drop(last.insert(k.clone(), v.clone())),
        }
    }
    true
}
