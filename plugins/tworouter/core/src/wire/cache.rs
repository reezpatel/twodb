//! Marks up to which Claude keeps a request for a few minutes. What it finds again costs a tenth.
use serde_json::{Value, json};

/// More are refused.
const MOST: usize = 4;

/// The mark of a caller.
pub(super) fn asked(v: &Value) -> Option<&Value> {
    v.get("cache_control").filter(|c| c["type"] == "ephemeral")
}
pub(super) fn set(block: Option<&mut Value>, mark: Option<&Value>) {
    if let (Some(b), Some(m)) = (block, mark) {
        b["cache_control"] = m.clone();
    }
}
/// On the last block of these that can have one.
pub(super) fn end(blocks: &mut [Value], mark: Option<&Value>) {
    set(blocks.iter_mut().rfind(|b| can(b)), mark);
}
/// Thinking and empty texts cannot have one.
fn can(b: &Value) -> bool {
    !matches!(b["type"].as_str(), Some("thinking" | "redacted_thinking")) && b["text"] != ""
}

/// Those of the caller count first. With `own`, the free ones go to the end of the messages, the end of the
/// system prompt, where the messages ended the last time, and the end of the tools. Claude looks only at the 20
/// blocks before a mark, so the third one makes sure that the last request is found.
pub(super) fn mark(body: &mut Value, own: bool) {
    let users: Vec<_> = body["messages"].as_array().into_iter().flatten().map(|m| m["role"] == "user").collect();
    // Tools are 0, the system prompt is 1, and messages follow.
    let mut all: Vec<(usize, &mut Value)> = vec![];
    for (k, v) in body.as_object_mut().into_iter().flatten() {
        let Value::Array(list) = v else { continue };
        match &**k {
            "tools" => all.extend(list.iter_mut().map(|b| (0, b))),
            "system" => all.extend(list.iter_mut().map(|b| (1, b))),
            "messages" => {
                let blocks = list.iter_mut().enumerate().flat_map(|(i, m)| m["content"].as_array_mut().into_iter().flatten().map(move |b| (i + 2, b)));
                all.extend(blocks);
            }
            _ => {}
        }
    }
    all.sort_by_key(|b| b.0);
    // The last ones cover all that is before them.
    let mut free = MOST;
    for (_, b) in all.iter_mut().rev().filter(|b| b.1.get("cache_control").is_some()) {
        if free == 0 {
            b.as_object_mut().and_then(|b| b.remove("cache_control"));
        }
        free = free.saturating_sub(1);
    }
    if !own {
        return;
    }
    let last = users.len().saturating_sub(1);
    let before = users[..last].iter().rposition(|user| *user).map(|i| i + 2);
    for part in [Some(last + 2), Some(1), before, Some(0)].into_iter().flatten() {
        let Some(at) = all.iter().rposition(|(p, b)| *p == part && can(b)) else { continue };
        if free == 0 || all[at].1.get("cache_control").is_some() {
            continue;
        }
        // One that is kept for an hour must not follow one that is not.
        let hour = all[at..].iter().any(|(_, b)| b["cache_control"]["ttl"] == "1h");
        all[at].1["cache_control"] = if hour { json!({ "type": "ephemeral", "ttl": "1h" }) } else { json!({ "type": "ephemeral" }) };
        free -= 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(t: &str) -> Value {
        json!({ "type": "text", "text": t })
    }
    fn marked(mut b: Value, own: bool) -> Vec<String> {
        mark(&mut b, own);
        let mut all = vec![];
        for k in ["tools", "system"] {
            all.extend(b[k].as_array().into_iter().flatten().map(|v| (k.to_string(), v)));
        }
        for (i, m) in b["messages"].as_array().unwrap().iter().enumerate() {
            all.extend(m["content"].as_array().unwrap().iter().map(|v| (i.to_string(), v)));
        }
        let one = |(k, v): (String, &Value)| Some(format!("{k}:{}{}", v["text"].as_str().or(v["name"].as_str())?, v["cache_control"]["ttl"].as_str().unwrap_or_default())).filter(|_| v.get("cache_control").is_some());
        all.into_iter().filter_map(one).collect()
    }

    #[test]
    fn where_they_go() {
        let b = json!({ "tools": [{ "name": "a" }, { "name": "b" }], "system": [text("s"), text("t")], "messages": [
            { "role": "user", "content": [text("1")] }, { "role": "assistant", "content": [text("2")] },
            { "role": "user", "content": [text("3"), text("4")] }, { "role": "assistant", "content": [text("5")] },
            { "role": "user", "content": [text("6"), text("7"), { "type": "thinking", "text": "x" }, text("")] },
        ] });
        assert_eq!(marked(b.clone(), true), ["tools:b", "system:t", "2:4", "4:7"]);
        assert_eq!(marked(b.clone(), false), [""; 0]);

        // Those of the caller come first, and ours fill up.
        let mut own = b.clone();
        for m in [0, 1] {
            own["messages"][m]["content"][0]["cache_control"] = json!({ "type": "ephemeral" });
        }
        assert_eq!(marked(own.clone(), true), ["system:t", "0:1", "1:2", "4:7"]);
        assert_eq!(marked(own.clone(), false), ["0:1", "1:2"]);
        own["messages"][1]["content"][0]["cache_control"]["ttl"] = "1h".into();
        assert_eq!(marked(own, true), ["system:t1h", "0:1", "1:21h", "4:7"]);

        let mut many = b.clone();
        for m in 0..5 {
            many["messages"][m]["content"][0]["cache_control"] = json!({ "type": "ephemeral" });
        }
        assert_eq!(marked(many, true), ["1:2", "2:3", "3:5", "4:6"]);
        assert_eq!(marked(json!({ "messages": [{ "role": "user", "content": [text("1")] }] }), true), ["0:1"]);
        assert_eq!(marked(json!({ "messages": [] }), true), [""; 0]);
    }
}

