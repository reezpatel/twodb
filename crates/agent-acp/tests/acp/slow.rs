//! Clients that read slowly or not at all.
use crate::rig::*;
use agent_core::testing::{Say, Script};
use agent_core::{Message, ModelEvent};
use serde_json::json;

/// Three times 200 pieces of 10,000 letters, with a tool in between.
fn long() -> std::sync::Arc<Script> {
    Script::answering(|r| {
        let n = r.messages.iter().filter(|m| matches!(m, Message::Reply(_))).count();
        let mut s = Say::nothing();
        for i in 0..200 {
            s = s.and(ModelEvent::Text(format!("{n}.{i} {}\n", "x".repeat(10_000))));
        }
        if n < 3 { s.call(&format!("c{n}"), "read", json!({})) } else { s }
    })
}
#[tokio::test(flavor = "multi_thread")]
async fn nothing_is_lost_and_nobody_waits() {
    let rig = Rig::new(long());
    rig.model.set_info(agent_core::ModelInfo { context: Some(1_000_000_000), ..Default::default() });
    let mut c = Raw::new(&rig, 1000);
    c.call(1, "initialize", json!({ "protocolVersion": 1, "clientCapabilities": {} })).await;
    let id = c.call(2, "session/new", json!({ "cwd": "/work", "mcpServers": [] })).await.pop().unwrap()["result"]["sessionId"].as_str().unwrap().to_owned();
    c.send(json!({ "jsonrpc": "2.0", "id": 3, "method": "session/prompt", "params": { "sessionId": id, "prompt": [{ "type": "text", "text": "Go" }] } })).await;
    // It reads nothing, but the agent comes to its end.
    soon("the end", async {
        while !matches!(rig.store.entries(&id, 0).await.unwrap().last().map(|e| &e.item), Some(agent_core::Item::End { .. })) {
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
    })
    .await;
    let all = c.reply(3).await;
    assert_eq!(all.last().unwrap()["result"]["stopReason"], "end_turn");
    let updates: Vec<_> = all.iter().filter(|v| v["method"] == "session/update").map(|v| v["params"]["update"].clone()).collect();
    let text: String = updates.iter().filter(|u| u["sessionUpdate"] == "agent_message_chunk").map(|u| u["content"]["text"].as_str().unwrap()).collect();
    let expected: String = (0..4).flat_map(|n| (0..200).map(move |i| format!("{n}.{i} {}\n", "x".repeat(10_000)))).collect();
    assert!(text == expected, "{} instead of {}", text.len(), expected.len());
    for i in 0..3 {
        let last = updates.iter().rfind(|u| u["toolCallId"] == format!("c{i}")).unwrap();
        assert_eq!(last["status"], "completed");
    }
    assert!(updates.len() < 400, "pieces are joined: {}", updates.len());
}
#[tokio::test(flavor = "multi_thread")]
async fn one_that_never_reads_can_go() {
    let rig = Rig::new(long());
    let mut c = Raw::new(&rig, 1000);
    c.call(1, "initialize", json!({ "protocolVersion": 1, "clientCapabilities": {} })).await;
    let id = c.call(2, "session/new", json!({ "cwd": "/work", "mcpServers": [] })).await.pop().unwrap()["result"]["sessionId"].as_str().unwrap().to_owned();
    c.send(json!({ "jsonrpc": "2.0", "id": 3, "method": "session/prompt", "params": { "sessionId": id, "prompt": [{ "type": "text", "text": "Go" }] } })).await;
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    // It only closes its side for writing, and still does not read.
    let served = c.says_no_more().await;
    let began = std::time::Instant::now();
    soon("the end", served).await.unwrap().unwrap();
    assert!(began.elapsed().as_secs() < 5);
    assert_eq!(rig.log().last().unwrap(), &format!("close {id}"));
}
