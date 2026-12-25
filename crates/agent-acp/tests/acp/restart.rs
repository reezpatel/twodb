//! The program or the client ends at any moment.
use crate::rig::*;
use agent_client_protocol::v1::schema::*;
use agent_core::testing::{Say, Script};
use agent_core::{Message, ModelRequest, SqliteStore};
use serde_json::json;
use std::collections::BTreeMap;
use std::sync::Arc;

#[tokio::test(flavor = "multi_thread")]
async fn a_question_is_asked_again() {
    let rig = Rig::new(Script::new([Say::nothing().call("q", "ask_user", json!({ "questions": [{ "question": "Which?" }] }))]));
    let c = rig.client().await;
    let id = c.new_session().await;
    let _p = c.send_prompt(&id, "Go");
    until("the question", || c.seen("form").len() == 1).await;
    c.leave().await;
    let two = rig.again(Script::new([Say::text("Thanks.")]));
    let c = two.client().await;
    let answer = BTreeMap::from([("question_0".to_owned(), ElicitationContentValue::String("This".into()))]);
    c.answer(Some(ElicitationAction::Accept(ElicitationAcceptAction::new().content(Some(answer)))));
    c.ask(ResumeSessionRequest::new(id.clone(), "/work")).await.unwrap();
    until("the turn", || c.turns() == ["started resume -", "ended resume end_turn"]).await;
    assert_eq!((c.text(&id).as_str(), c.updates(&id, "tool_call").len()), ("Thanks.", 0));
    assert_eq!(c.updates(&id, "tool_call_update").last().unwrap()["status"], "completed");
}

#[tokio::test(flavor = "multi_thread")]
async fn sleep_goes_on_for_the_rest() {
    let rig = Rig::new(Script::new([Say::nothing().call("s", "sleep", json!({ "seconds": 60, "reason": "r" }))]));
    let c = rig.client().await;
    let id = c.new_session().await;
    let _p = c.send_prompt(&id, "Go");
    until("it sleeps", || !rig.clock.waiting().is_empty()).await;
    c.leave().await;
    let two = rig.again(Script::new([Say::text("Awake.")]));
    two.clock.advance(20_000);
    let c = two.client().await;
    c.load(&id).await;
    until("it sleeps", || two.clock.waiting().contains(&(START + 60_000))).await;
    until("it is told", || c.updates(&id, "tool_call_update").iter().any(|u| u["_meta"]["io.twodb/sleep"]["until"] == START + 60_000)).await;
    two.clock.advance(40_000);
    until("the end", || c.turns() == ["started resume -", "ended resume end_turn"]).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn resume_tells_nothing_old() {
    let rig = Rig::new(Script::new([Say::text("a"), Say::text("b")]));
    let c = rig.client().await;
    let id = c.new_session().await;
    c.prompt(&id, "Hi").await.unwrap();
    c.leave().await;
    let c = rig.client().await;
    c.ask(ResumeSessionRequest::new(id.clone(), "/work")).await.unwrap();
    c.prompt(&id, "Hi").await.unwrap();
    assert_eq!((c.text(&id).as_str(), c.updates(&id, "user_message_chunk").len()), ("b", 0));
    assert!(c.turns().is_empty());
}

fn think(r: &ModelRequest) -> Say {
    let id = format!("c{}", r.messages.len());
    match r.messages.iter().filter(|m| matches!(m, Message::Reply(_))).count() {
        0 => Say::nothing().thinking("Hm").and(agent_core::ModelEvent::Text("One".into())).call(&id, "read", json!({ "path": "a" })).call(&format!("{id}b"), "read", json!({})),
        1 => Say::nothing().call(&id, "update_plan", json!({ "steps": [{ "text": "x", "state": "doing" }] })),
        2 => Say::text("Two").call(&id, "read", json!({ "do": "talk" })),
        _ => Say::text("Three"),
    }
}
/// The client goes away after each single line, together with the program. Then a new one loads.
#[tokio::test(flavor = "multi_thread")]
async fn gone_after_every_line() {
    let whole = {
        let rig = Rig::new(Script::answering(think));
        let c = rig.client().await;
        let id = c.new_session().await;
        c.prompt(&id, "Go").await.unwrap();
        let d = rig.client().await;
        d.load(&id).await;
        shown(&d.updates(&id, ""))
    };
    assert!(whole.len() >= 9, "{whole:#?}");
    let dir = tempfile::tempdir().unwrap();
    for lines in 0.. {
        let store = Arc::new(SqliteStore::open(dir.path().join(format!("{lines}.db"))).unwrap());
        let rig = Rig::with(Script::answering(think), store, |b| b);
        // So small that the program cannot run ahead of what is read.
        let mut c = Raw::new(&rig, 64);
        c.call(1, "initialize", json!({ "protocolVersion": 1, "clientCapabilities": {} })).await;
        let id = c.call(2, "session/new", json!({ "cwd": "/work", "mcpServers": [] })).await.pop().unwrap()["result"]["sessionId"].as_str().unwrap().to_owned();
        c.send(json!({ "jsonrpc": "2.0", "id": 3, "method": "session/prompt", "params": { "sessionId": id, "prompt": [{ "type": "text", "text": "Go" }] } })).await;
        let mut over = false;
        for _ in 0..lines {
            over = c.next().await.unwrap()["id"] == 3;
            if over {
                break;
            }
        }
        let (served, since) = (c.gone(), std::time::Instant::now());
        soon("the end", served).await.unwrap().unwrap();
        // Nothing here has to be waited for.
        assert!(since.elapsed().as_millis() < 2500, "after {lines} lines: it took {:?}", since.elapsed());
        assert_eq!(rig.log().last().unwrap(), &format!("close {id}"));
        let two = rig.again(Script::answering(think));
        let c = two.client().await;
        c.load(&id).await;
        if rig.store.entries(&id, 0).await.unwrap().is_empty() {
            // The message was not saved, and the client never got an answer to it.
            continue;
        }
        soon("the turn", async {
            loop {
                let last = two.store.entries(&id, 0).await.unwrap().pop().unwrap();
                if matches!(last.item, agent_core::Item::End { .. }) && !c.text(&id).is_empty() && c.text(&id).ends_with("Three") {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(2)).await;
            }
        })
        .await;
        let c = two.client().await;
        c.load(&id).await;
        let entries = rig.store.entries(&id, 0).await.unwrap();
        assert_eq!(shown(&c.updates(&id, "")), whole, "after {lines} lines: {entries:#?}");
        two.model.requests();
        if over {
            assert!(lines > 15, "{lines}");
            break;
        }
    }
}
/// Another client sees the same live as one that loads later.
#[tokio::test(flavor = "multi_thread")]
async fn live_is_like_loaded() {
    let rig = Rig::new(Script::answering(think));
    let c = rig.client().await;
    let id = c.new_session().await;
    let live = rig.client().await;
    live.load(&id).await;
    c.prompt(&id, "Go").await.unwrap();
    until("the end", || live.turns().len() == 2).await;
    c.forget();
    c.load(&id).await;
    assert_eq!(shown(&live.updates(&id, "")), shown(&c.updates(&id, "")));
}
/// One comes while the turn runs, at many different moments. It must not miss or double anything.
#[tokio::test(flavor = "multi_thread")]
async fn loading_while_it_works() {
    for i in 0..60 {
        let rig = Rig::new(Script::answering(think));
        let c = rig.client().await;
        let d = rig.client().await;
        let id = c.new_session().await;
        let p = c.send_prompt(&id, "Go");
        tokio::time::sleep(std::time::Duration::from_micros(i * 25)).await;
        d.load(&id).await;
        p.await.unwrap().unwrap();
        until("everything", || d.text(&id).ends_with("Three")).await;
        c.forget();
        c.load(&id).await;
        assert_eq!(shown(&d.updates(&id, "")), shown(&c.updates(&id, "")), "{i}");
    }
}
/// The next client cannot show forms, so the agent has no tool for questions any more. It must not hang.
#[tokio::test(flavor = "multi_thread")]
async fn a_question_and_then_a_client_without_forms() {
    let rig = Rig::new(Script::new([Say::nothing().call("q", "ask_user", json!({ "questions": [{ "question": "Which?" }] }))]));
    let c = rig.client().await;
    let id = c.new_session().await;
    let _p = c.send_prompt(&id, "Go");
    until("the question", || c.seen("form").len() == 1).await;
    c.leave().await;
    let two = rig.again(Script::new([Say::text("Which one do you want?")]));
    let c = two.client_with(ClientCapabilities::new()).await;
    c.load(&id).await;
    until("the end", || c.turns() == ["started resume -", "ended resume end_turn"]).await;
    assert_eq!(c.text(&id), "Which one do you want?");
}
