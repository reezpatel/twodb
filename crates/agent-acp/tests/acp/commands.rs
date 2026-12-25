//! Commands, pokes and sleep.
use crate::rig::*;
use agent_client_protocol::v1::schema::*;
use agent_core::testing::{Say, Script};
use agent_core::{Message, ModelInfo};
use serde_json::json;

#[tokio::test(flavor = "multi_thread")]
async fn commands() {
    let rig = Rig::new(Script::new([Say::text("a").usage(900, 1), Say::text("b"), Say::text("c")]));
    rig.model.set_info(ModelInfo { context: Some(10_000), ..ModelInfo::default() });
    let c = rig.client().await;
    let id = c.new_session().await;
    // With nothing in it yet. None of these asks the model.
    c.prompt(&id, "/compact").await.unwrap();
    assert!(c.text(&id).contains("nothing to shorten"));
    c.prompt(&id, "/review src/a.rs now").await.unwrap();
    let sent = |i: usize| format!("{:?}", rig.model.requests()[i].messages);
    assert!(sent(0).contains("/review src/a.rs now") && sent(0).contains("Review src/a.rs well."), "{}", sent(0));
    // An unknown one is text.
    c.prompt(&id, "/etc/hosts is broken").await.unwrap();
    assert!(sent(1).contains("/etc/hosts is broken"));
    c.forget();
    c.prompt(&id, "/context").await.unwrap();
    let t = c.text(&id);
    assert!(t.contains("of 10000 tokens") && t.contains("`m1`") && t.contains("| Tools |") && t.contains("counted 900"), "{t}");
    assert_eq!(rig.model.requests().len(), 2);
    // The history has what the user wrote, not what it stands for, and nothing of our own commands.
    c.forget();
    c.load(&id).await;
    let said: Vec<_> = c.updates(&id, "user_message_chunk").iter().map(|u| u["content"]["text"].as_str().unwrap().to_owned()).collect();
    assert_eq!(said, ["/review src/a.rs now", "/etc/hosts is broken"]);
    assert_eq!(c.text(&id), "ab");
    // Only at the start.
    c.prompt(&id, " /compact").await.unwrap();
    assert_eq!(rig.model.requests().len(), 3);
}

#[tokio::test(flavor = "multi_thread")]
async fn pokes() {
    let rig = Rig::new(Script::new([Say::text("a"), Say::text("Poked."), Say::text("Again.").hangs(), Say::text("Now.")]));
    let c = rig.client().await;
    let id = c.new_session().await;
    c.prompt(&id, "Hi").await.unwrap();
    let poke = |mut v: serde_json::Value| {
        v["sessionId"] = json!(id);
        c.ask(Poke(v))
    };
    let r = poke(json!({ "action": "add", "prompt": "Look", "when": { "after": "10m" } })).await.unwrap();
    assert_eq!((&r["poke"]["prompt"], r["pokes"].as_array().unwrap().len()), (&json!("Look"), 1));
    until("the list", || c.seen("pokes").last().is_some_and(|p| p["pokes"][0]["prompt"] == "Look" && p["sessionId"] == *id)).await;
    c.forget();
    until("it waits", || rig.clock.waiting().contains(&(START + 600_000))).await;
    rig.clock.advance(600_000);
    until("the turn", || c.turns() == ["started poke -", "ended poke end_turn"]).await;
    assert_eq!(c.text(&id), "Poked.");
    // Its message is told, marked. The start comes before it, the end after everything.
    let user = c.updates(&id, "user_message_chunk").pop().unwrap();
    assert_eq!(user["_meta"]["io.twodb/poke"]["times"], 1);
    assert!(c.seen("pokes").last().unwrap()["pokes"].as_array().unwrap().is_empty());
    // A turn of a poke can be cancelled, and that pauses the others.
    poke(json!({ "action": "add", "prompt": "Later", "when": { "after": "1h" } })).await.unwrap();
    poke(json!({ "action": "add", "prompt": "At once" })).await.unwrap();
    until("the turn", || c.text(&id).ends_with("Again.")).await;
    c.cancel(&id);
    until("the end", || c.turns().last().unwrap() == "ended poke cancelled").await;
    let r = poke(json!({ "action": "list" })).await.unwrap();
    assert_eq!((r["pokes"].as_array().unwrap().len(), &r["pokes"][0]["paused"]), (1, &json!(true)));
    let later = r["pokes"][0]["id"].clone();
    let r = poke(json!({ "action": "pause", "paused": false })).await.unwrap();
    assert_eq!(r["pokes"][0]["paused"], false);
    poke(json!({ "action": "now", "id": later })).await.unwrap();
    until("now", || c.text(&id).ends_with("Now.")).await;
    let r = poke(json!({ "action": "add", "prompt": "x", "when": { "cron": "0 9 * * *" }, "times": 3 })).await.unwrap();
    let r = poke(json!({ "action": "cancel", "id": r["poke"]["id"] })).await.unwrap();
    assert!(r["pokes"].as_array().unwrap().is_empty());
    // By command.
    c.forget();
    c.prompt(&id, "/poke").await.unwrap();
    c.prompt(&id, "/poke 2h Look again").await.unwrap();
    assert!(c.text(&id).starts_with("Nothing is planned.") && c.text(&id).contains("Look again"), "{}", c.text(&id));
    for wrong in [json!({ "action": "add", "prompt": " " }), json!({ "action": "add", "prompt": "x", "when": { "after": "soon" } }),
        json!({ "action": "cancel" }), json!({ "action": "cancel", "id": "x" }), json!({ "action": "dance" }),
        json!({ "action": "add", "prompt": "x", "when": { "command": "true" } })] {
        assert_eq!(i32::from(poke(wrong.clone()).await.unwrap_err().code), -32602, "{wrong}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn messages_of_the_user_come_before_pokes() {
    let rig = Rig::new(Script::new([Say::text("a"), Say::text("b"), Say::text("Poked.")]));
    let c = rig.client().await;
    let id = c.new_session().await;
    c.prompt(&id, "Hi").await.unwrap();
    c.cx.send_notification(Queue(json!({ "sessionId": id, "waiting": true }))).unwrap();
    c.ask(Poke(json!({ "sessionId": id, "action": "add", "prompt": "At once" }))).await.unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    c.prompt(&id, "Me first").await.unwrap();
    assert_eq!(c.text(&id), "ab");
    c.cx.send_notification(Queue(json!({ "sessionId": id, "waiting": false }))).unwrap();
    until("the poke", || c.text(&id) == "abPoked.").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn sleep_and_wake() {
    let rig = Rig::new(Script::new([Say::nothing().call("s", "sleep", json!({ "seconds": 60, "reason": "Building" })), Say::text("Awake.")]));
    let c = rig.client().await;
    let id = c.new_session().await;
    let r = c.ask(Wake(json!({ "sessionId": id }))).await.unwrap();
    assert_eq!(r["woken"], false);
    let p = c.send_prompt(&id, "Go");
    let sleeps = || c.updates(&id, "tool_call_update").into_iter().find_map(|u| u["_meta"]["io.twodb/sleep"].as_object().cloned());
    until("it sleeps", || sleeps().is_some()).await;
    assert_eq!(json!(sleeps()), json!({ "until": START + 60_000, "reason": "Building" }));
    until("it waits", || !rig.clock.waiting().is_empty()).await;
    assert_eq!(c.ask(Wake(json!({ "sessionId": id }))).await.unwrap()["woken"], true);
    assert_eq!(p.await.unwrap().unwrap().stop_reason, StopReason::EndTurn);
    let done = c.updates(&id, "tool_call_update").pop().unwrap();
    assert_eq!(done["_meta"]["io.twodb/shortened"], true);
    let Some(Message::Result { text, .. }) = rig.model.requests()[1].messages.last().cloned() else { panic!() };
    assert_eq!(text, "You slept for 60 seconds.");
}
