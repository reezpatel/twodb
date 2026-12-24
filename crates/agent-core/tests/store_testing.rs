//! The helpers for tests: a script that lets a wrong request pass would hide bugs everywhere.
use agent_core::{
    Call, Clock, Finish, Message, Model, ModelError, ModelEvent, ModelRequest, Part, Problem, Reply, ToolInfo,
    testing::{ManualClock, Say, Script, check},
};
use futures_util::{FutureExt, StreamExt};
use serde_json::{Map, json};
use std::{sync::Arc, time::Duration};
use tokio::sync::Notify;

fn user(t: &str) -> Message {
    Message::User(vec![Part::Text { text: t.into() }])
}
fn reply(text: &str, calls: &[&str]) -> Message {
    let calls = calls.iter().map(|id| Call { id: id.to_string(), name: "t".into(), input: "{}".into(), more: Map::new() }).collect();
    Message::Reply(Reply { model: "m".into(), text: text.into(), calls, ..Reply::default() })
}
fn result(call: &str) -> Message {
    Message::Result { call: call.into(), name: "t".into(), text: String::new(), images: vec![], failed: false }
}
fn request(messages: Vec<Message>) -> ModelRequest {
    ModelRequest { session: "s".into(), model: "m".into(), system: "".into(), messages, tools: [].into(), effort: None, max_output: None }
}

#[test]
fn wrong_requests_are_found() {
    let ok = |m: Vec<Message>| check(&request(m));
    ok(vec![user("a"), reply("", &["1", "2"]), result("1"), result("2"), user("b"), user("c"), reply("x", &[]), user("d")]).unwrap();
    let mut other = reply("x", &[]);
    if let Message::Reply(r) = &mut other {
        (r.model, r.more) = ("o".into(), [("k".to_string(), json!(1))].into_iter().collect());
    }
    let mut input = reply("", &["1"]);
    if let Message::Reply(r) = &mut input {
        r.calls[0].input = "{".into();
    }
    for (m, why) in [
        (vec![], "no messages"),
        (vec![reply("x", &[]), user("a")], "start with the user"),
        (vec![user("")], "empty"),
        (vec![Message::User(vec![])], "empty"),
        (vec![user("a"), reply("", &[]), user("b")], "is empty"),
        (vec![user("a"), reply("x", &[])], "last message is a reply"),
        (vec![user("a"), result("1")], "no call directly before"),
        (vec![user("a"), reply("", &["1"])], "is missing"),
        (vec![user("a"), reply("", &["1"]), user("b"), result("1")], "is missing"),
        (vec![user("a"), reply("", &["1", "2"]), result("2"), result("1")], "is missing"),
        (vec![user("a"), reply("", &["1"]), result("1"), result("1")], "no call directly before"),
        (vec![user("a"), reply("", &["1", "1"]), result("1"), result("1")], "was there before"),
        (vec![user("a"), reply("", &["1"]), result("1"), reply("", &["1"]), result("1")], "was there before"),
        (vec![user("a"), other, user("b")], "another model"),
        (vec![user("a"), input, result("1")], "not an object"),
    ] {
        let e = ok(m.clone()).expect_err(why);
        assert!(e.contains(why), "{e} / {why}");
    }
    let tool = |name: &str| ToolInfo { name: name.into(), description: "".into(), input: json!({}) };
    for tools in [vec![tool("a b")], vec![tool("")], vec![tool("a"), tool("a")]] {
        assert!(check(&ModelRequest { tools: tools.into(), ..request(vec![user("a")]) }).is_err());
    }
}

#[tokio::test]
async fn the_script() {
    let e = ModelError::new(Problem::Server, "no");
    let n = Arc::new(Notify::new());
    let m = Script::new([
        Say::nothing().thinking("hm").and(ModelEvent::Text("ü".into())).raw_call("1", "t", "üa").usage(1, 2),
        Say::error(e.clone()),
        Say::text("x").then_error(e.clone()),
        Say::text("x").breaks_off(),
        Say::text("x").wait_for(&n).hangs(),
    ]);
    let go = || m.stream(request(vec![user("a")]));
    let all: Vec<_> = go().await.unwrap().map(Result::unwrap).collect().await;
    assert_eq!(all.len(), 7);
    assert_eq!(all[6], ModelEvent::Finish(Finish::Calls));
    assert_eq!(go().await.err(), Some(e.clone()));
    let all: Vec<_> = go().await.unwrap().collect().await;
    assert_eq!(all, [Ok(ModelEvent::Text("x".into())), Err(e)]);
    assert_eq!(go().await.unwrap().count().await, 1);
    let mut s = go().await.unwrap();
    assert!(s.next().await.is_some() && s.next().now_or_never().is_none());
    n.notify_one();
    assert!(s.next().now_or_never().is_none());
    assert_eq!(m.open(), 1);
    drop(s);
    assert_eq!((m.open(), m.left(), m.requests().len()), (0, 0, 5));
}

/// A panic in a task is easily lost, so the test finds it when it looks at the requests.
#[tokio::test]
async fn a_wrong_request_is_not_forgotten() {
    let m = Script::new([Say::text("x")]);
    let same = m.clone();
    assert!(tokio::spawn(async move { same.stream(request(vec![])).await.is_ok() }).await.is_err());
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| m.requests())).is_err());
}

#[tokio::test]
async fn the_clock() {
    let c = ManualClock::new(100);
    c.until(100).now_or_never().unwrap();
    let same = c.clone();
    let t = tokio::spawn(async move { same.until(200).await });
    while c.waiting() != [200] {
        tokio::task::yield_now().await;
    }
    c.advance(99);
    tokio::time::sleep(Duration::from_millis(20)).await;
    assert!(!t.is_finished());
    c.set(200);
    t.await.unwrap();
    assert_eq!((c.now(), c.waiting().len()), (200, 0));
    assert!(c.until(300).now_or_never().is_none() && c.waiting().is_empty());
}
