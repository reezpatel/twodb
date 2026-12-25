//! `ask_user` as a form.
use crate::rig::*;
use agent_client_protocol::v1::schema::*;
use agent_core::Message;
use agent_core::testing::{Say, Script};
use serde_json::{Value, json};
use std::collections::BTreeMap;

fn asks() -> Say {
    Say::nothing().call("q", "ask_user", json!({ "questions": [
        { "question": "Which one?", "options": ["A", "B"] },
        { "question": "Which ones?", "options": ["C", "D", "E"], "multiple": true },
        { "question": "Why?" },
        { "question": "Else?", "options": ["F"] },
    ] }))
}
fn accept(v: Value) -> Option<ElicitationAction> {
    let map: BTreeMap<String, ElicitationContentValue> = serde_json::from_value(v).unwrap();
    Some(ElicitationAction::Accept(ElicitationAcceptAction::new().content(Some(map))))
}
fn result(rig: &Rig) -> String {
    match rig.model.requests()[1].messages.last() {
        Some(Message::Result { text, .. }) => text.clone(),
        other => panic!("{other:?}"),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn answers() {
    let rig = Rig::new(Script::new([asks(), Say::text("ok")]));
    let c = rig.client().await;
    let id = c.new_session().await;
    c.answer(accept(json!({ "question_0": "B", "question_1": ["C", "E"], "question_1_custom": " and F ", "question_2": "Because.", "question_3_custom": " " })));
    c.prompt(&id, "Go").await.unwrap();
    let skipped = "Skipped, decide yourself and say what you chose.";
    let expected = format!("Question: Which one?\nAnswer: B\n\nQuestion: Which ones?\nAnswer: C\nE\nand F\n\nQuestion: Why?\nAnswer: Because.\n\nQuestion: Else?\nAnswer: {skipped}");
    assert_eq!(result(&rig), expected);
    let form = &c.seen("form")[0];
    assert_eq!((&form["sessionId"], &form["toolCallId"], &form["mode"]), (&json!(id), &json!("q"), &json!("form")));
    let fields = &form["requestedSchema"]["properties"];
    assert_eq!(fields["question_0"]["oneOf"][1]["const"], "B");
    assert_eq!(fields["question_1"]["type"], "array");
    assert_eq!((&fields["question_2"]["type"], &fields["question_2_custom"]), (&json!("string"), &Value::Null));
    assert!(fields["question_3_custom"].is_object());
    // Nothing must be filled in.
    assert!(form["requestedSchema"].get("required").is_none_or(|r| r.as_array().is_none_or(|r| r.is_empty())));
}

#[tokio::test(flavor = "multi_thread")]
async fn declined_and_cancelled() {
    let rig = Rig::new(Script::new([asks(), Say::text("ok")]));
    let c = rig.client().await;
    let id = c.new_session().await;
    c.answer(Some(ElicitationAction::Decline));
    c.prompt(&id, "Go").await.unwrap();
    assert_eq!(result(&rig).matches("Skipped").count(), 4);
    c.answer(Some(ElicitationAction::Cancel));
    rig.model.add(Say::nothing().call("q2", "ask_user", json!({ "questions": [{ "question": "One?" }] })));
    assert_eq!(c.prompt(&id, "Go").await.unwrap().stop_reason, StopReason::Cancelled);
    assert_eq!(c.seen("form")[1]["message"], "One?");
    // The turn is cancelled: the question is taken back.
    rig.model.add(Say::nothing().call("q3", "ask_user", json!({ "questions": [{ "question": "One?" }] })));
    let p = c.send_prompt(&id, "Go");
    until("the question", || c.seen("form").len() == 3).await;
    c.cancel(&id);
    assert_eq!(p.await.unwrap().unwrap().stop_reason, StopReason::Cancelled);
    until("it is taken back", || c.seen("form taken back").len() == 1).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_client_without_forms() {
    let rig = Rig::new(Script::new([Say::text("ok")]));
    let c = rig.client_with(ClientCapabilities::new()).await;
    let id = c.new_session().await;
    c.prompt(&id, "Go").await.unwrap();
    let has = |i: usize| rig.model.requests()[i].tools.iter().any(|t| t.name == "ask_user");
    assert!(!has(0));
    // One that knows forms comes to the same session.
    let d = rig.client().await;
    d.load(&id).await;
    rig.model.add(Say::text("ok"));
    c.prompt(&id, "Go").await.unwrap();
    assert!(has(1));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_client_that_only_said_it_knows_forms() {
    let rig = Rig::new(Script::new([asks(), Say::text("I see.")]));
    let c = rig.client().await;
    let id = c.new_session().await;
    c.answer(None);
    // The turn does not hang: the question is in the text, and the answer is the next message.
    assert_eq!(c.prompt(&id, "Go").await.unwrap().stop_reason, StopReason::EndTurn);
    assert!(c.text(&id).contains("Which one?") && c.text(&id).contains("- B"), "{}", c.text(&id));
    c.prompt(&id, "B").await.unwrap();
    assert!(c.text(&id).ends_with("I see."));
    assert!(format!("{:?}", rig.model.requests()[1].messages).contains("did not answer this, but sent a message"));
}

#[tokio::test(flavor = "multi_thread")]
async fn the_first_answer_counts() {
    let rig = Rig::new(Script::new([asks(), Say::text("ok")]));
    let (a, b) = (rig.client().await, rig.client().await);
    let id = a.new_session().await;
    let p = a.send_prompt(&id, "Go");
    until("the question", || a.seen("form").len() == 1).await;
    // Comes later, and is asked too.
    b.answer(accept(json!({ "question_0": "own words" })));
    b.load(&id).await;
    p.await.unwrap().unwrap();
    assert!(result(&rig).starts_with("Question: Which one?\nAnswer: own words"));
    until("it is taken back", || a.seen("form taken back").len() == 1).await;
}
#[tokio::test(flavor = "multi_thread")]
async fn away() {
    let rig = Rig::new(Script::new([asks(), Say::text("ok")]));
    let mut c = Raw::new(&rig, 64 * 1024);
    c.call(1, "initialize", json!({ "protocolVersion": 1, "clientCapabilities": { "elicitation": { "form": {} } } })).await;
    let id = c.call(2, "session/new", json!({ "cwd": "/work", "mcpServers": [] })).await.pop().unwrap()["result"]["sessionId"].clone();
    c.send(json!({ "jsonrpc": "2.0", "id": 3, "method": "session/prompt", "params": { "sessionId": id, "prompt": [{ "type": "text", "text": "Go" }] } })).await;
    let ask = loop {
        let v = c.next().await.unwrap();
        if v["method"] == "elicitation/create" {
            break v["id"].clone();
        }
    };
    c.send(json!({ "jsonrpc": "2.0", "id": ask, "result": { "action": "decline", "_meta": { "io.twodb/away": true } } })).await;
    c.reply(3).await;
    assert!(result(&rig).contains("The user is away") && result(&rig).contains("Take: A"));
}
