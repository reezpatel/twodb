//! What a model wants to have back unchanged: its thinking, and where that stood among text and calls.
//!
//! A message of OpenAI has one text and one list of calls. So the order and the origin go into the field
//! `tworouter` of the message, which callers send back like every field they do not know.
use super::role;
use crate::{ChatEvent, ChatRequest};
use serde_json::{Map, Value, json};
use std::borrow::Cow;

pub(crate) const FIELD: &str = "tworouter";
/// Those that only their own model understands.
const OPAQUE: &[&str] = &[FIELD, "thinking_blocks", "response_items", "reasoning_details", "extra_content", "reasoning_content", "reasoning"];

/// One thing after the other, as the model wrote it.
#[derive(Default)]
pub(super) struct Order(Vec<Step>);
enum Step {
    Block,
    Call,
    /// How many letters, and the phase of Codex.
    Text(usize, Option<String>),
}
impl Order {
    pub fn block(&mut self) {
        self.0.push(Step::Block);
    }
    pub fn call(&mut self) {
        self.0.push(Step::Call);
    }
    pub fn begin_text(&mut self, phase: Option<&str>) {
        self.0.push(Step::Text(0, phase.map(String::from)));
    }
    /// Said only at the end of the text.
    pub fn phase(&mut self, p: Option<&str>) {
        if let (Some(Step::Text(_, old)), Some(p)) = (self.0.last_mut(), p) {
            *old = Some(p.into());
        }
    }
    pub fn text(&mut self, t: &str) {
        if !matches!(self.0.last(), Some(Step::Text(..))) {
            self.begin_text(None);
        }
        if let Some(Step::Text(n, _)) = self.0.last_mut() {
            *n += t.chars().count();
        }
    }
    /// `None` for the usual order: thinking, text, calls.
    pub fn told(&self) -> Option<Value> {
        let all: Vec<_> = self.0.iter().filter(|s| !matches!(s, Step::Text(0, _))).collect();
        let place = |s: &Step| match s {
            Step::Block => 0,
            Step::Text(..) => 1,
            Step::Call => 2,
        };
        let texts = all.iter().filter(|s| matches!(s, Step::Text(..))).count();
        let phase = all.iter().any(|s| matches!(s, Step::Text(_, Some(_))));
        if texts <= 1 && !phase && all.is_sorted_by_key(|s| place(s)) {
            return None;
        }
        let one = |s: &&Step| match s {
            Step::Block => "block".into(),
            Step::Call => "call".into(),
            Step::Text(n, None) => json!(n),
            Step::Text(n, Some(p)) => json!({ "text": n, "phase": p }),
        };
        Some(all.iter().map(one).collect())
    }
}

/// One part of a message that comes back.
pub(super) enum Place<'a> {
    Block(usize),
    Call(usize),
    Text(&'a str, Option<&'a str>),
}
/// Puts everything where it was. If the message was changed, the usual order is used.
pub(super) fn places<'a>(order: &'a Value, blocks: usize, text: &'a str, calls: usize) -> Vec<Place<'a>> {
    read(order, blocks, text, calls).unwrap_or_else(|| {
        let said = Some(Place::Text(text, None)).filter(|_| !text.is_empty());
        (0..blocks).map(Place::Block).chain(said).chain((0..calls).map(Place::Call)).collect()
    })
}
fn read<'a>(order: &'a Value, blocks: usize, text: &'a str, calls: usize) -> Option<Vec<Place<'a>>> {
    let (mut b, mut c, mut left) = (0, 0, text);
    let mut all = vec![];
    for step in order.as_array()? {
        match step.as_str() {
            Some("block") => {
                all.push(Place::Block(b));
                b += 1;
            }
            Some("call") => {
                all.push(Place::Call(c));
                c += 1;
            }
            _ => {
                let n = step.as_u64().or(step["text"].as_u64())? as usize;
                let at = left.char_indices().map(|(i, _)| i).chain([left.len()]).nth(n)?;
                let (said, rest) = left.split_at(at);
                all.push(Place::Text(said, step["phase"].as_str()));
                left = rest;
            }
        }
    }
    (b == blocks && c == calls && left.is_empty()).then_some(all)
}

/// Leaves out what came from another model. Messages that do not say where they are from stay as they are.
pub(crate) fn own_only<'a>(r: &'a ChatRequest, from: &str) -> Cow<'a, ChatRequest> {
    let foreign = |m: &Value| role(m) == "assistant" && m[FIELD]["from"].as_str().is_some_and(|f| f != from);
    if !r.messages.iter().any(foreign) {
        return Cow::Borrowed(r);
    }
    let mut r = r.clone();
    for m in r.messages.iter_mut().filter(|m| foreign(m)).filter_map(Value::as_object_mut) {
        m.retain(|k, _| !OPAQUE.contains(&&**k));
        for c in m.get_mut("tool_calls").and_then(Value::as_array_mut).into_iter().flatten().filter_map(Value::as_object_mut) {
            c.retain(|k, _| ["id", "type", "function", "index"].contains(&&**k));
        }
    }
    Cow::Owned(r)
}

/// Says where a reply is from, if there is something in it that others do not understand.
pub(crate) struct Mark {
    pub from: String,
    needed: bool,
    done: bool,
}
impl Mark {
    pub fn new(from: String) -> Self {
        Mark { from, needed: false, done: false }
    }
    pub fn event(&mut self, e: &mut ChatEvent) {
        match e {
            ChatEvent::Thinking(_) => self.needed = true,
            ChatEvent::ToolStart { more, .. } => self.needed |= !more.is_empty(),
            ChatEvent::More(more) => {
                self.needed = true;
                if let Some(v) = more.get_mut(FIELD).filter(|v| v.is_object()) {
                    // The provider is a TwoRouter too, and wants its own back.
                    if v.get("from").is_some() {
                        *v = json!({ "inner": v.take() });
                    }
                    v["from"] = self.from.clone().into();
                    self.done = true;
                }
            }
            _ => {}
        }
    }
    pub fn end(&mut self) -> Option<ChatEvent> {
        (self.needed && !std::mem::replace(&mut self.done, true)).then(|| more(FIELD, json!({ "from": self.from })))
    }
}
pub(super) fn more(k: &str, v: Value) -> ChatEvent {
    ChatEvent::More(Map::from_iter([(k.to_string(), v)]))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn told(steps: &[&str]) -> Option<Value> {
        let mut o = Order::default();
        for s in steps {
            match *s {
                "block" => o.block(),
                "call" => o.call(),
                "new" => o.begin_text(None),
                "aside" => o.begin_text(Some("commentary")),
                t => o.text(t),
            }
        }
        o.told()
    }
    fn back(order: &Value, blocks: usize, text: &str, calls: usize) -> String {
        let one = |p| match p {
            Place::Block(i) => format!("b{i}"),
            Place::Call(i) => format!("c{i}"),
            Place::Text(t, p) => format!("{t}{}", p.map(|p| format!("({p})")).unwrap_or_default()),
        };
        places(order, blocks, text, calls).into_iter().map(one).collect::<Vec<_>>().join(" ")
    }

    #[test]
    fn everything_goes_back_to_its_place() {
        assert_eq!(told(&[]), None);
        assert_eq!(told(&["block", "block", "new", "a", "b", "call", "call"]), None, "the usual order is not told");
        assert_eq!(told(&["new", "block", "a"]), None, "an empty text does not count");
        assert_eq!(told(&["block", "hé🎉", "block", "call", "x", "call"]), Some(json!(["block", 3, "block", "call", 1, "call"])));
        assert_eq!(told(&["a", "new", "b"]), Some(json!([1, 1])), "two texts");
        assert_eq!(told(&["aside", "ab", "call"]), Some(json!([{ "text": 2, "phase": "commentary" }, "call"])));

        let order = json!(["block", 3, "block", "call", 1, "call"]);
        assert_eq!(back(&order, 2, "hé🎉x", 2), "b0 hé🎉 b1 c0 x c1");
        for (blocks, text, calls) in [(1, "hé🎉x", 2), (2, "hé🎉", 2), (2, "hé🎉xy", 2), (2, "hé🎉x", 1)] {
            let usual = back(&Value::Null, blocks, text, calls);
            assert!(usual.starts_with("b0"));
            assert_eq!(back(&order, blocks, text, calls), usual, "it was changed");
        }
        assert_eq!(back(&json!(["what", -1]), 0, "x", 1), "x c0");
        assert_eq!(back(&json!([{ "text": 1, "phase": "commentary" }]), 0, "x", 0), "x(commentary)");
    }

    #[test]
    fn others_do_not_get_it() {
        let m = |from: Value| json!({ "role": "assistant", "content": "x", "reasoning_content": "t", "thinking_blocks": [1], "tworouter": from,
            "tool_calls": [{ "id": "a", "type": "function", "function": { "name": "f" }, "extra_content": 1 }] });
        let r = ChatRequest::parse(json!({ "model": "m", "messages": [m(json!({ "from": "a/1" })), m(json!({ "from": "b/1" })), m(json!({}))] })).unwrap();
        assert!(matches!(own_only(&ChatRequest { messages: vec![m(json!({ "from": "a/1" }))], ..r.clone() }, "a/1"), Cow::Borrowed(_)));
        let own = own_only(&r, "a/1");
        assert_eq!((&own.messages[0], &own.messages[2]), (&r.messages[0], &r.messages[2]));
        assert_eq!(own.messages[1], json!({ "role": "assistant", "content": "x", "tool_calls": [{ "id": "a", "type": "function", "function": { "name": "f" } }] }));
    }
}

