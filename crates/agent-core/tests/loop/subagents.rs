use crate::rig::*;
use agent_core::testing::{Say, Script};
use agent_core::*;
use serde_json::json;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

fn task(q: &ModelRequest) -> String {
    match &q.messages[0] {
        Message::User(p) => match &p[0] {
            Part::Text { text } => text.clone(),
            _ => String::new(),
        },
        _ => String::new(),
    }
}
fn spawn(s: Say, call: &str, task: &str) -> Say {
    s.call(call, "spawn_subagent", json!({ "task": task, "title": task }))
}
async fn child(r: &Rig, a: &Agent, nth: usize) -> String {
    r.store.inner.children(a.id()).await.unwrap()[nth].id.clone()
}

#[tokio::test(start_paused = true)]
async fn three_at_once_and_one_fails() {
    let r = rig(Script::answering(|q| match (task(q).as_str(), q.messages.len()) {
        ("Go", 1) => spawn(spawn(spawn(Say::nothing(), "a", "one"), "b", "two"), "c", "bad"),
        ("Go", 5) => say_call("w", "wait_subagent", json!({})),
        ("Go", _) => Say::text("All done."),
        ("bad", _) => Say::error(ModelError::new(Problem::SignIn, "No key")),
        (t, _) => Say::text(format!("Answer {t}")),
    }));
    let a = r.agent(settings()).await;
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
    let text = r.result(a.id(), "w").await.text;
    assert!(text.contains("Answer one") && text.contains("Answer two") && text.contains("failed: No key"), "{text}");
    a_moment().await;
    assert_eq!(r.prompts(a.id()).await, ["Go"], "nothing is told twice");
    assert!(a.pokes().await.unwrap().is_empty());
    let s = r.store.inner.children(a.id()).await.unwrap().into_iter().find(|s| s.title == "one").unwrap();
    let id = s.id.clone();
    // Told by the parent, before anything of the sub-agent.
    let events = r.events.lock().unwrap().clone();
    let told = events.iter().position(|(from, e)| from == a.id() && *e == Event::Child(s.clone())).unwrap();
    assert!(told < events.iter().position(|(from, _)| *from == id).unwrap());
    let names: Vec<String> = a.tools().iter().map(|t| t.name.clone()).collect();
    assert_eq!(names, r.model.requests()[0].tools.iter().map(|t| t.name.clone()).collect::<Vec<_>>());
    assert_eq!((s.parent.as_deref(), s.parent_call.as_deref(), s.title.as_str()), (Some(a.id()), Some("a"), "one"));
    assert!(matches!(&r.items(&id).await[0], Item::User { from: Origin::Parent, .. }));
    let all = r.model.requests();
    let sub = all.iter().find(|q| task(q) == "one").unwrap();
    assert!(sub.system.contains("sub-agent"));
    assert!(!sub.tools.iter().any(|t| ["ask_user", "poke", "list_pokes", "cancel_poke"].contains(&t.name.as_str())));
}

#[tokio::test(start_paused = true)]
async fn an_answer_comes_as_a_poke_if_nobody_waits() {
    let go = Arc::new(tokio::sync::Notify::new());
    let g = go.clone();
    let r = rig(Script::answering(move |q| match (task(q).as_str(), q.messages.len()) {
        ("Go", 1) => spawn(Say::nothing(), "a", "one"),
        ("Go", _) => Say::text("I go on."),
        _ => Say::nothing().wait_for(&g).and(ModelEvent::Text("Late answer".into())),
    }));
    let a = r.agent(settings()).await;
    a.prompt_text("Go").await.unwrap().end().await.unwrap();
    go.notify_one();
    until(|| r.model.requests().len() == 4).await;
    until(|| idle(&a)).await;
    let all = r.prompts(a.id()).await;
    assert!(all.len() == 2 && all[1].contains("Late answer") && !all[1].contains("[Poke"), "{all:?}");
}

#[tokio::test(start_paused = true)]
async fn at_most_four_work() {
    let go = Arc::new(tokio::sync::Notify::new());
    let g = go.clone();
    let r = rig(Script::answering(move |q| match (task(q).as_str(), q.messages.len()) {
        ("Go", 1) => (0..6).fold(Say::nothing(), |s, i| spawn(s, &format!("a{i}"), &format!("t{i}"))),
        ("Go", 8) => say_call("w", "wait_subagent", json!({})),
        ("Go", _) => Say::text("Done."),
        _ => Say::nothing().wait_for(&g).and(ModelEvent::Text("ok".into())),
    }));
    let a = r.agent(settings()).await;
    let t = a.prompt_text("Go").await.unwrap();
    until(|| r.model.open() == 4).await;
    a_moment().await;
    assert_eq!(r.model.open(), 4);
    for _ in 0..6 {
        go.notify_one();
        a_moment().await;
    }
    assert_eq!(t.end().await, Ok(Some(End::Done)));
    assert_eq!(r.result(a.id(), "w").await.text.matches("finished").count(), 6);
}

#[tokio::test(start_paused = true)]
async fn stopping_the_parent_stops_all() {
    for waits in [true, false] {
        let r = rig(Script::answering(move |q| match (task(q).as_str(), q.messages.len()) {
            ("Go", 1) => spawn(spawn(Say::nothing(), "a", "deep"), "b", "x"),
            ("Go", 4) if waits => say_call("w", "wait_subagent", json!({})),
            ("Go", _) => Say::text("Done."),
            ("deep", 1) => spawn(Say::nothing(), "d", "deepest"),
            ("deep", 3) => say_call("dw", "wait_subagent", json!({})),
            _ => Say::text("x").hangs(),
        }));
        let a = r.agent(settings()).await;
        a.prompt_text("Go").await.unwrap();
        until(|| r.model.open() == 2 && (waits || idle(&a))).await;
        a.stop().await.unwrap();
        assert_eq!(r.model.open(), 0);
        for nth in 0..2 {
            let id = child(&r, &a, nth).await;
            assert_eq!(r.items(&id).await.last(), Some(&Item::End { end: End::Stopped }));
        }
        a_moment().await;
        assert_eq!(r.prompts(a.id()).await, ["Go"]);
        assert!(a.pokes().await.unwrap().is_empty());
    }
}

/// The sub-agent ends in the same moment in which its parent is stopped.
#[tokio::test(start_paused = true)]
async fn ends_while_the_parent_is_stopped() {
    for steps in 0..40 {
        let go = Arc::new(tokio::sync::Notify::new());
        let g = go.clone();
        let r = rig(Script::answering(move |q| match (task(q).as_str(), q.messages.len()) {
            ("Go", 1) => spawn(Say::nothing(), "a", "one"),
            ("Go", 3) => say_call("w", "wait_subagent", json!({})),
            ("one", _) => Say::nothing().wait_for(&g).and(ModelEvent::Text("ok".into())),
            _ => Say::text("Done."),
        }));
        let a = r.agent(settings()).await;
        let t = a.prompt_text("Go").await.unwrap();
        until(|| r.model.open() == 1 && r.model.requests().len() == 3).await;
        go.notify_one();
        for _ in 0..steps {
            tokio::task::yield_now().await;
        }
        a.stop().await.unwrap();
        assert!(t.end().await.unwrap().is_some());
        a_moment().await;
        assert!(idle(&a), "nothing starts by itself after a stop");
        assert!(a.pokes().await.unwrap().iter().all(|p| p.paused));
        assert_eq!(r.prompts(a.id()).await, ["Go"]);
        r.model.requests();
    }
}

#[tokio::test(start_paused = true)]
async fn stop_and_check_one() {
    let r = rig(Script::answering(|q| {
        let id = q.messages.iter().find_map(|m| match m {
            Message::Result { text, .. } if text.contains("was started") => Some(text.split(' ').nth(2).unwrap().to_owned()),
            _ => None,
        });
        match (task(q).as_str(), q.messages.len(), id) {
            ("Go", 1, _) => spawn(Say::nothing(), "a", "one"),
            ("Go", 3, Some(id)) => say_call("k", "check_subagent", json!({ "id": id })),
            ("Go", 5, _) => say_call("l", "list_subagents", json!({})),
            ("Go", 7, Some(id)) => Say::nothing().call("s", "stop_subagent", json!({ "id": id })).call("o", "stop_subagent", json!({ "id": q.session })),
            ("one", _, _) => Say::text("x").hangs(),
            _ => Say::text("Done."),
        }
    }));
    let a = r.agent(settings()).await;
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
    assert!(r.result(a.id(), "l").await.text.contains("(one)"));
    assert!(r.result(a.id(), "s").await.text.contains("stopped before it was finished"));
    assert!(r.result(a.id(), "o").await.failed, "not its own");
    assert!(!r.result(a.id(), "k").await.failed);
    a_moment().await;
    assert_eq!(r.prompts(a.id()).await, ["Go"]);
}

#[tokio::test(start_paused = true)]
async fn kinds_and_their_tools() {
    let r = rig(Script::answering(|q| match (task(q).as_str(), q.messages.len()) {
        ("Go", 1) => Say::nothing()
            .call("a", "spawn_subagent", json!({ "task": "look", "title": "t", "agent": "finder" }))
            .call("b", "spawn_subagent", json!({ "task": "look", "title": "t", "agent": "nobody" }))
            .call("w", "wait_subagent", json!({})),
        ("look", 1) => say_call("x", "write", json!({})),
        _ => Say::text("Done."),
    }));
    let finder = SubAgent {
        name: "finder".into(),
        description: "Finds".into(),
        instructions: "Find.".into(),
        model: Some("small".into()),
        effort: None,
        tools: Some(vec!["read".into(), "shell".into()]),
        ..SubAgent::default()
    };
    let write = Probe::new("write", false);
    let a = r.agent(Settings { agents: vec![finder], ..settings().tool(Probe::new("read", true)).tool(write.clone()) }).await;
    a.prompt_text("Go").await.unwrap().end().await.unwrap();
    assert!(r.result(a.id(), "b").await.text.contains("There are: finder"));
    let all = r.model.requests();
    let q = all.iter().find(|q| task(q) == "look").unwrap();
    let names: Vec<&str> = q.tools.iter().map(|t| t.name.as_str()).collect();
    assert_eq!((q.model.as_str(), names), ("small", vec!["update_plan", "compact", "read"]));
    assert!(q.system.starts_with("Find."));
    assert!(write.log().is_empty());
}

#[tokio::test(start_paused = true)]
async fn three_levels() {
    let most = Arc::new(AtomicUsize::new(0));
    let m = most.clone();
    let r = rig(Script::answering(move |q| {
        let level = task(q).len();
        m.fetch_max(level, SeqCst);
        let can = q.tools.iter().any(|t| t.name == "spawn_subagent");
        assert_eq!(can, level < 4);
        match q.messages.len() {
            1 if can => spawn(Say::nothing(), "a", &"x".repeat(level + 1)).call("w", "wait_subagent", json!({})),
            _ => Say::text(format!("level {level}")),
        }
    }));
    let a = r.agent(settings()).await;
    a.prompt_text("x").await.unwrap().end().await.unwrap();
    r.model.requests();
    assert_eq!(most.load(SeqCst), 4);
}

/// Its own sub-agent still works when its turn ends: it is only finished after that one's answer.
#[tokio::test(start_paused = true)]
async fn a_sub_agent_waits_for_its_own() {
    let r = rig(Script::answering(|q| match (task(q).as_str(), q.messages.len()) {
        ("Go", 1) => spawn(Say::nothing(), "a", "mid").call("w", "wait_subagent", json!({})),
        ("mid", 1) => spawn(Say::nothing(), "m", "low"),
        ("mid", 3) => Say::text("Not yet."),
        ("mid", _) => Say::text("Now all."),
        ("low", _) => Say::text("low answer"),
        _ => Say::text("Done."),
    }));
    let a = r.agent(settings()).await;
    a.prompt_text("Go").await.unwrap().end().await.unwrap();
    let text = r.result(a.id(), "w").await.text;
    assert!(text.contains("Now all."), "{text}");
}

#[tokio::test(start_paused = true)]
async fn left_and_resumed() {
    let script = |second: bool| {
        Script::answering(move |q| match (task(q).as_str(), q.messages.len()) {
            ("Go", 1) => spawn(Say::nothing(), "a", "one"),
            ("Go", 3) => say_call("w", "wait_subagent", json!({})),
            ("one", _) if !second => say_call("z", "sleep", json!({ "seconds": 100, "reason": "" })),
            _ => Say::text("Done."),
        })
    };
    for restart in [true, false] {
        let r = rig(script(false));
        let a = r.agent(settings()).await;
        let t = a.prompt_text("Go").await.unwrap();
        until(|| r.clock.waiting().len() == 1 && r.model.requests().len() == 3).await;
        a_moment().await;
        a.leave();
        assert_eq!(t.end().await, Ok(None));
        let (r, a) = if restart {
            a_moment().await;
            let n = rig_with(script(true), With { store: Some(r.store.inner.clone()), ..With::default() });
            let b = n.agents.open(a.id(), settings()).await.unwrap();
            (n, b)
        } else {
            (r, a)
        };
        assert_eq!(a.resume().await.unwrap().unwrap().end().await, Ok(Some(End::Done)));
        let text = r.result(a.id(), "w").await.text;
        assert!(text.contains("the program was ended"), "{restart}: {text}");
        a_moment().await;
        assert_eq!(r.prompts(a.id()).await, ["Go"]);
        let c = child(&r, &a, 0).await;
        assert!(matches!(r.items(&c).await.last(), Some(Item::End { .. })));
    }
}

#[tokio::test(start_paused = true)]
async fn wrong_input() {
    let say = Say::nothing().call("a", "spawn_subagent", json!({ "title": "x" })).call("b", "wait_subagent", json!({ "ids": ["no"] })).call("c", "wait_subagent", json!({}));
    let r = rig(Script::new([say, Say::text("Done.")]));
    let a = r.agent(settings()).await;
    a.prompt_text("Go").await.unwrap().end().await.unwrap();
    assert!(r.result(a.id(), "a").await.failed && r.result(a.id(), "b").await.failed);
    assert!(!r.result(a.id(), "c").await.failed);
}

#[tokio::test(start_paused = true)]
async fn left_and_then_stopped() {
    let r = rig(Script::answering(|q| match (task(q).as_str(), q.messages.len()) {
        ("Go", 1) => spawn(Say::nothing(), "a", "one").call("w", "wait_subagent", json!({})),
        _ => say_call("z", "sleep", json!({ "seconds": 100, "reason": "" })),
    }));
    let a = r.agent(settings()).await;
    let t = a.prompt_text("Go").await.unwrap();
    until(|| r.clock.waiting().len() == 1).await;
    a.leave();
    assert_eq!(t.end().await, Ok(None));
    a_moment().await;
    a.stop().await.unwrap();
    let c = child(&r, &a, 0).await;
    assert_eq!(r.items(&c).await.last(), Some(&Item::End { end: End::Stopped }));
    let n = rig_with(Script::new([]), With { store: Some(r.store.inner.clone()), ..With::default() });
    let a = n.agents.open(a.id(), settings()).await.unwrap();
    a_moment().await;
    assert!(a.pokes().await.unwrap().is_empty() && idle(&a));
}
