//! Lines of JSON, as an editor writes them.
use crate::rig::*;
use agent_core::testing::{Say, Script};
use serde_json::{Value, json};

#[tokio::test(flavor = "multi_thread")]
async fn as_zed_does_it() {
    let rig = Rig::new(Script::new([Say::nothing().thinking("Hm").call("c1", "shell", json!({ "command": "ls" })), Say::text("Done.")]));
    let mut c = Raw::new(&rig, 64 * 1024);
    let hello = json!({
        "protocolVersion": 1,
        "clientCapabilities": { "fs": { "readTextFile": true, "writeTextFile": true }, "terminal": true, "_meta": { "terminal_output": true } },
        "clientInfo": { "name": "zed", "title": "Zed", "version": "0.250.0" },
    });
    let r = c.call(0, "initialize", hello).await.pop().unwrap();
    assert_eq!((&r["jsonrpc"], &r["result"]["protocolVersion"], &r["result"]["authMethods"]), (&json!("2.0"), &json!(1), &json!([])));
    let r = c.call(1, "session/new", json!({ "cwd": "/work", "mcpServers": [] })).await.pop().unwrap();
    let id = r["result"]["sessionId"].as_str().unwrap().to_owned();
    assert_eq!(r["result"]["configOptions"][0]["type"], "select");
    let all = c.call(2, "session/prompt", json!({ "sessionId": id, "prompt": [{ "type": "text", "text": "Hi" }] })).await;
    assert_eq!(all.last().unwrap()["result"], json!({ "stopReason": "end_turn" }));
    let kinds: Vec<_> = all.iter().filter_map(|v| v["params"]["update"]["sessionUpdate"].as_str()).collect();
    let expected = ["available_commands_update", "session_info_update", "agent_thought_chunk", "tool_call", "tool_call_update", "tool_call_update", "tool_call_update", "agent_message_chunk"];
    assert_eq!(kinds, expected);
    // It says nothing that this client does not know.
    assert!(all.iter().all(|v| v["method"].as_str().is_none_or(|m| m == "session/update")));
    let r = c.call(3, "session/load", json!({ "sessionId": id, "cwd": "/work", "mcpServers": [] })).await;
    assert!(r.iter().any(|v| v["params"]["update"]["content"]["text"] == "Done."));
    let served = c.gone();
    soon("the end", served).await.unwrap().unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn odd_input() {
    let rig = Rig::new(Script::new([Say::text("ok")]));
    let mut c = Raw::new(&rig, 64 * 1024);
    // Another version: we answer with ours.
    let r = c.call(0, "initialize", json!({ "protocolVersion": 7 })).await.pop().unwrap();
    assert_eq!(r["result"]["protocolVersion"], 1);
    let code = |v: Option<Value>| v.unwrap()["error"]["code"].as_i64().unwrap();
    c.line("this is no JSON").await;
    assert_eq!(code(c.next().await), -32700);
    c.line("[]").await;
    assert_eq!(code(c.next().await), -32600);
    c.line("").await;
    c.next().await;
    assert_eq!(code(c.call(1, "session/dance", json!({})).await.pop()), -32601);
    assert_eq!(code(c.call(2, "session/new", json!({ "cwd": 5 })).await.pop()), -32602);
    assert_eq!(code(c.call(3, "session/prompt", json!({ "sessionId": "x", "prompt": [] })).await.pop()), -32002);
    assert_eq!(code(c.call(4, "_io.twodb/poke", json!({ "sessionId": "x", "action": "list" })).await.pop()), -32002);
    assert_eq!(code(c.call(5, "_io.twodb/poke", json!({})).await.pop()), -32602);
    // Notifications that make no sense are left alone.
    c.send(json!({ "jsonrpc": "2.0", "method": "session/cancel", "params": { "sessionId": "x" } })).await;
    c.send(json!({ "jsonrpc": "2.0", "method": "session/cancel", "params": 5 })).await;
    c.send(json!({ "jsonrpc": "2.0", "method": "$/what" })).await;
    c.send(json!({ "jsonrpc": "2.0", "id": 99, "result": {} })).await;
    let id = c.call(6, "session/new", json!({ "cwd": "/work", "mcpServers": [] })).await.pop().unwrap()["result"]["sessionId"].clone();
    let all = c.call(7, "session/prompt", json!({ "sessionId": id, "prompt": [{ "type": "text", "text": "Hi" }], "new": 1 })).await;
    assert_eq!(all.last().unwrap()["result"]["stopReason"], "end_turn");
}
