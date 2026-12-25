//! Sub-agents.
use crate::rig::*;
use agent_client_protocol::v1::schema::*;
use agent_core::Message;
use agent_core::testing::{Say, Script};
use serde_json::{Value, json};
use std::sync::Arc;
use tokio::sync::Notify;

/// The parent starts one and waits for it. The child runs a tool first.
fn model(open: Arc<Notify>) -> Arc<Script> {
    Script::answering(move |r| {
        let child = r.messages.iter().any(|m| matches!(m, Message::User(p) if format!("{p:?}").contains("The task")));
        match (child, r.messages.len()) {
            (false, 1) => Say::nothing().call("spawn", "spawn_subagent", json!({ "task": "The task", "title": "Helper" })),
            (false, 3) => Say::nothing().call("wait", "wait_subagent", json!({})),
            (false, _) => Say::text("Parent done."),
            (true, 1) => Say::text("I begin.").call("k", "shell", json!({ "command": "ls" })),
            (true, _) => Say::text("Child ").wait_for(&open).and(agent_core::ModelEvent::Text("done.".into())),
        }
    })
}

#[tokio::test(flavor = "multi_thread")]
async fn child_sessions() {
    let open = Arc::new(Notify::new());
    let rig = Rig::new(model(open.clone()));
    let c = rig.client().await;
    let id = c.new_session().await;
    let p = c.send_prompt(&id, "Go");
    until("the child", || c.updates(&id, "subagent_update").iter().any(|u| u["state"]["state"] == "running")).await;
    let kid = c.updates(&id, "subagent_update")[0]["sessionId"].as_str().unwrap().to_owned();
    until("its text", || c.text(&kid) == "I begin.Child ").await;
    // It cannot be used like a session.
    for e in [c.prompt(&kid, "Hi").await.unwrap_err(), c.ask(LoadSessionRequest::new(kid.clone(), "/work")).await.unwrap_err(),
        c.ask(DeleteSessionRequest::new(kid.clone())).await.unwrap_err(), c.ask(SetSessionTitleRequest::new(kid.clone(), "x")).await.unwrap_err()] {
        assert_eq!(i32::from(e.code), -32602);
    }
    open.notify_one();
    p.await.unwrap().unwrap();
    assert_eq!((c.text(&id).as_str(), c.text(&kid).as_str()), ("Parent done.", "I begin.Child done."));
    let all = c.updates(&id, "subagent_update");
    assert_eq!((&all[0]["title"], &all[0]["_meta"]["io.twodb/call"], &all[0]["capabilities"]), (&json!("Helper"), &json!("spawn"), &json!({ "cancel": {} })));
    assert_eq!(all.last().unwrap()["state"], json!({ "state": "idle", "stopReason": "end_turn" }));
    // It is announced before anything of it is told, and its task is a message of the parent.
    let first = c.seen("update").iter().position(|u| u["sessionId"] == *kid).unwrap();
    let known = c.seen("update").iter().position(|u| u["update"]["sessionUpdate"] == "subagent_update").unwrap();
    assert!(known < first);
    let task = &c.updates(&kid, "session_message")[0];
    assert_eq!((&task["senderSessionId"], &task["content"][0]["text"]), (&json!(id), &json!("The task")));
    let spawn = c.updates(&id, "tool_call_update").into_iter().rfind(|u| u["toolCallId"] == "spawn").unwrap();
    assert_eq!(spawn["content"].as_array().unwrap().last().unwrap(), &json!({ "type": "session", "sessionId": kid }));
    // Not in the list, and loaded with its parent.
    let ids: Vec<_> = c.ask(ListSessionsRequest::new()).await.unwrap().sessions.iter().map(|s| s.session_id.0.to_string()).collect();
    assert_eq!(ids, [id.clone()]);
    // The other one has the message of the user too.
    let before = (shown(&c.updates(&id, "")), shown(&c.updates(&kid, "")));
    let d = rig.client().await;
    d.load(&id).await;
    assert_eq!((d.text(&id), d.text(&kid)), (c.text(&id), c.text(&kid)));
    assert_eq!((shown(&d.updates(&id, "")).len(), shown(&d.updates(&kid, "")).len()), (before.0.len() + 1, before.1.len()));
    until("its state", || d.updates(&id, "subagent_update").last().unwrap()["state"]["stopReason"] == "end_turn").await;
    // Deleted with its parent.
    c.ask(DeleteSessionRequest::new(id.clone())).await.unwrap();
    assert!(rig.log().contains(&format!("deleted {kid}")));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_child_is_cancelled_alone() {
    let rig = Rig::new(model(Arc::new(Notify::new())));
    let c = rig.client().await;
    let id = c.new_session().await;
    let p = c.send_prompt(&id, "Go");
    until("the child", || c.updates(&id, "subagent_update").iter().any(|u| u["state"]["state"] == "running")).await;
    let kid = c.updates(&id, "subagent_update")[0]["sessionId"].as_str().unwrap().to_owned();
    until("its text", || c.text(&kid).ends_with("Child ")).await;
    c.cancel(&kid);
    assert_eq!(p.await.unwrap().unwrap().stop_reason, StopReason::EndTurn);
    until("its end", || c.updates(&id, "subagent_update").last().unwrap()["state"]["stopReason"] == "cancelled").await;
    assert_eq!(c.text(&id), "Parent done.");
}

#[tokio::test(flavor = "multi_thread")]
async fn for_clients_that_do_not_know_children() {
    let open = Arc::new(Notify::new());
    let rig = Rig::new(model(open.clone()));
    let c = rig.client_with(ClientCapabilities::new()).await;
    let id = c.new_session().await;
    let p = c.send_prompt(&id, "Go");
    let spawn = || c.updates(&id, "tool_call_update").into_iter().rfind(|u| u["toolCallId"] == "spawn");
    until("what it does", || spawn().is_some_and(|u| u["content"].to_string().contains("Runs `ls`"))).await;
    assert_eq!(spawn().unwrap()["status"], "in_progress");
    open.notify_one();
    p.await.unwrap().unwrap();
    let last = spawn().unwrap();
    assert_eq!((&last["status"], &last["content"][0]["content"]["text"]), (&json!("completed"), &json!("Child done.")));
    let kid = last["_meta"]["io.twodb/session"].as_str().unwrap().to_owned();
    // It gets nothing that it does not know.
    assert!(c.updates(&kid, "").is_empty() && c.updates(&id, "subagent_update").is_empty());
    assert!(!json!(c.seen("update")).to_string().contains("session_message"));
    c.forget();
    c.load(&id).await;
    let again: Value = spawn().unwrap();
    assert_eq!((&again["status"], &again["content"]), (&last["status"], &last["content"]));
}

/// A client that loads at any moment still hears of the end.
#[tokio::test(flavor = "multi_thread")]
async fn loaded_while_a_child_ends() {
    for round in 0..40 {
        let open = Arc::new(Notify::new());
        let rig = Rig::new(model(open.clone()));
        let c = rig.client().await;
        let id = c.new_session().await;
        let p = c.send_prompt(&id, "Go");
        until("the child", || !c.updates(&id, "subagent_update").is_empty()).await;
        let kid = c.updates(&id, "subagent_update")[0]["sessionId"].as_str().unwrap().to_owned();
        until("its text", || c.text(&kid).ends_with("Child ")).await;
        let (old, new) = (rig.client_with(ClientCapabilities::new()).await, rig.client().await);
        open.notify_one();
        tokio::time::sleep(std::time::Duration::from_micros(round * 50)).await;
        tokio::join!(old.load(&id), new.load(&id));
        p.await.unwrap().unwrap();
        let shows = |c: &Tester| c.updates(&id, "tool_call_update").into_iter().rfind(|u| u["toolCallId"] == "spawn").unwrap();
        until("the end for the old one", || shows(&old)["content"][0]["content"]["text"] == "Child done.").await;
        until("the end for the new one", || new.updates(&id, "subagent_update").last().unwrap()["state"]["stopReason"] == "end_turn").await;
        until("the whole text", || new.text(&kid) == "I begin.Child done.").await;
    }
}
