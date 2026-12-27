//! A provider that follows a script: the lines of the last message of the user, one for each round.
use axum::{Router, body::Body, extract::Request, response::Response};
use serde_json::{Value, json};
use std::{sync::{LazyLock, Mutex}, time::Duration};
use tworouter_core::{Provider, Registry, Settings};

/// Everything it was asked, of all tests.
pub static ASKED: LazyLock<Mutex<Vec<Value>>> = LazyLock::new(Mutex::default);
/// Scripts for sentences, so that a test in a browser can talk as people do.
pub static SCRIPTS: LazyLock<Mutex<std::collections::HashMap<String, String>>> = LazyLock::new(Mutex::default);
/// Those with this text in the last message.
pub fn asked(text: &str) -> Vec<Value> {
    ASKED.lock().unwrap().iter().filter(|v| last_message(v).to_string().contains(text)).cloned().collect()
}
pub fn last_message(v: &Value) -> &Value {
    &v["messages"].as_array().unwrap().iter().rev().find(|m| m["role"] == "user").unwrap()["content"]
}
/// What the user wrote, or the saved prompt that it names, which comes behind it.
fn text_of(content: &Value) -> String {
    let Some(parts) = content.as_array() else { return content.as_str().unwrap().into() };
    let texts = || parts.iter().filter_map(|p| p["text"].as_str());
    texts().find(|t| t.starts_with("[The saved prompt")).or(texts().next()).unwrap().into()
}
/// The first id in it.
fn id_in(text: &str) -> &str {
    text.split(|c: char| !c.is_ascii_alphanumeric()).find(|w| w.len() == 26 && w.starts_with('0')).unwrap_or_default()
}

/// `say x`, `both x` (text and a call), `think x`, `ask x`, `call <tool> <input>`, `slow`, `wait 500` (milliseconds, and a call), `fail`, `empty`. In these, `$id` is the first id in the last
/// result. After the script it says `ok: <last result>`.
async fn provider(r: Request) -> Response {
    let (head, body) = r.into_parts();
    let v: Value = serde_json::from_slice(&axum::body::to_bytes(body, 1 << 26).await.unwrap()).unwrap_or_default();
    let reply = |status: u16, kind: &str, b: Body| Response::builder().status(status).header("content-type", kind).body(b).unwrap();
    if head.uri.path().ends_with("/models") {
        return reply(200, "application/json", json!({ "data": [{ "id": "big", "context_length": 200_000, "input_modalities": ["text", "image"] }, { "id": "small", "context_length": 100_000 }] }).to_string().into());
    }
    ASKED.lock().unwrap().push(v.clone());
    let all = v["messages"].as_array().unwrap();
    let from = all.iter().rposition(|m| m["role"] == "user").unwrap();
    let text = text_of(&all[from]["content"]);
    // What comes from the program has a line above it.
    let text = text.rsplit("]\n\n").next().unwrap();
    let known = SCRIPTS.lock().unwrap().get(text.trim()).cloned();
    let text = known.as_deref().unwrap_or(text);
    let round = all[from..].iter().filter(|m| m["role"] == "assistant").count();
    let last = all.last().unwrap();
    let result = if last["role"] == "tool" { last["content"].as_str().unwrap_or_default() } else { "" };
    let line = text.lines().filter(|l| !l.trim().is_empty()).nth(round).map(|l| l.replace("$id", id_in(result))).unwrap_or_else(|| format!("say ok: {result}"));
    let (word, rest) = line.split_once(' ').unwrap_or((&line, ""));
    let piece = |delta: Value| format!("data: {}\n\n", json!({ "choices": [{ "index": 0, "delta": delta }] }));
    let call = |line: &str| {
        let (tool, input) = line.split_once(' ').unwrap_or((line, "{}"));
        piece(json!({ "tool_calls": [{ "index": 0, "id": format!("c{from}-{round}"), "function": { "name": tool, "arguments": input } }] }))
    };
    let said = match word {
        "say" => piece(json!({ "content": rest.replace("\\n", "\n") })),
        "think" => piece(json!({ "reasoning_content": rest })) + &piece(json!({ "content": "Thought." })),
        "both" => piece(json!({ "content": "Let me look." })) + &call(rest),
        "call" => call(rest),
        "ask" => piece(json!({ "content": "One thing." })) + &call(&format!("ask_user {}", json!({ "questions": [{ "question": rest, "options": ["yes", "no"] }] }))),
        "empty" => String::new(),
        "slow" => {
            tokio::time::sleep(Duration::from_secs(1)).await;
            piece(json!({ "content": "at last" }))
        }
        "wait" => {
            tokio::time::sleep(Duration::from_millis(rest.parse().unwrap())).await;
            piece(json!({ "reasoning_content": "It takes a while." })) + &call("search_tools {\"query\":\"tickets\"}")
        }
        "fail" => return reply(400, "application/json", json!({ "error": { "message": "I do not like this." } }).to_string().into()),
        _ => piece(json!({ "content": format!("ok: {line}") })),
    };
    let end = "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":1000,\"completion_tokens\":100}}\n\ndata: [DONE]\n\n";
    reply(200, "text/event-stream", (said + end).into())
}

/// One for all tests, because the registry can only be set once.
pub static FAKE: LazyLock<()> = LazyLock::new(|| {
    let (to, from) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
            let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            to.send(l.local_addr().unwrap()).unwrap();
            axum::serve(l, Router::new().fallback(provider)).await.unwrap();
        })
    });
    let url = Box::leak(format!("http://{}", from.recv().unwrap()).into_boxed_str());
    tworouter::use_registry(Registry::standard(&Settings::default()).with(Provider::new("fake", "Fake", url).models_dev(None)));
});
