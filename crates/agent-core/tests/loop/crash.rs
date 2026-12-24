//! The program is killed, or the disk fails, at every single save.
use crate::rig::*;
use agent_core::testing::{Say, Script};
use agent_core::*;
use serde_json::json;
use std::sync::Arc;
use std::sync::atomic::Ordering::SeqCst;

/// Works through a conversation that depends only on what the model sees.
fn model() -> Arc<Script> {
    Script::answering(|q| {
        // Sub-agents see only their task.
        if matches!(&q.messages[0], Message::User(p) if matches!(&p[0], Part::Text { text } if text == "child")) {
            return match q.messages.len() {
                1 => say_call("k1", "write", json!({ "who": "child" })),
                _ => Say::text("Child answer."),
            };
        }
        let has = |id: &str| q.messages.iter().any(|m| matches!(m, Message::Reply(r) if r.calls.iter().any(|c| c.id == id)));
        if !has("r1") {
            let say = Say::text("Look").call("r1", "read", json!({})).call("w1", "write", json!({})).call("r2", "read", json!({}));
            return say.call("s1", "sleep", json!({ "seconds": 5, "reason": "x" })).call("w2", "write", json!({ "n": 2 }));
        }
        if !has("p1") {
            let say = Say::nothing().call("p1", "poke", json!({ "prompt": "poked" })).call("a1", "spawn_subagent", json!({ "task": "child", "title": "C" }));
            return say.call("a2", "wait_subagent", json!({}));
        }
        if !has("w3") {
            return say_call("w3", "write", json!({ "n": 3 }));
        }
        Say::text("Done.")
    })
}
fn tools(read: &Probe, write: &Probe) -> Settings {
    settings().tool(read.clone()).tool(write.clone())
}
async fn hurry(r: &Rig) {
    for _ in 0..60 {
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        r.clock.advance(1000);
    }
}

async fn run(at: usize, written: bool, once: bool) -> (usize, bool) {
    let what = format!("save {at}, written {written}, once {once}");
    let (read, write) = (Probe::new("read", true), Probe::new("write", false));
    let r = rig(model());
    let a = r.agent(tools(&read, &write)).await;
    r.store.saves.store(0, SeqCst);
    r.store.written.store(written, SeqCst);
    r.store.once.store(once, SeqCst);
    r.store.at.store(at, SeqCst);
    let id = a.id().to_owned();
    let first = a.prompt_text("Go").await;
    hurry(&r).await;
    assert!(idle(&a), "{what}: it still works");
    let (saves, broke) = (r.store.saves.load(SeqCst), at > 0 && r.store.saves.load(SeqCst) >= at);
    r.model.requests();
    drop((a, first));

    // Another program with the same data.
    let r2 = rig_with(model(), With { store: Some(r.store.inner.clone()), now: Some(START + 100_000), ..With::default() });
    let b = r2.agents.open(&id, tools(&read, &write)).await.unwrap();
    b.resume().await.unwrap();
    hurry(&r2).await;
    assert!(idle(&b), "{what}: it still works after the restart");
    r2.model.requests();
    assert_eq!(b.open_turn().await.unwrap(), Open::Nothing, "{what}");

    let items = r2.items(&id).await;
    let log = write.log();
    for call in ["w1", "w2", "w3", "k1"] {
        let n = log.iter().filter(|l| **l == format!("+{call}")).count();
        assert!(n <= 1, "{what}: {call} ran {n} times");
    }
    if !items.is_empty() {
        for i in &items {
            if let Item::Reply(reply) = i {
                for c in &reply.calls {
                    let o = r2.result(&id, &c.id).await;
                    let ran = log.contains(&format!("+{}", c.id));
                    assert!(!c.name.contains("write") || ran || o.failed, "{what}: {} has a result, but did not run", c.id);
                }
            }
        }
        let count = |f: &dyn Fn(&Item) -> bool| items.iter().filter(|i| f(i)).count();
        assert_eq!(count(&|i| matches!(i, Item::User { from: Origin::Person, .. })), 1, "{what}");
        assert_eq!(count(&|i| matches!(i, Item::User { .. })), count(&|i| matches!(i, Item::End { .. })), "{what}: {items:#?}");
        let pokes: Vec<String> = r2.prompts(&id).await.into_iter().filter(|p| p.contains("poked")).collect();
        assert_eq!(pokes.len(), 1, "{what}: {pokes:?}");
        // Each sub-agent is told exactly once: in the result of waiting, or as a poke.
        for c in r2.store.inner.children(&id).await.unwrap() {
            let begun = !r2.items(&c.id).await.is_empty();
            let waited = count(&|i| matches!(i, Item::Result { output, .. } if output.show.as_ref().is_some_and(|s| s["finished"].to_string().contains(&c.id))));
            let poked = count(&|i| matches!(i, Item::User { from: Origin::Poke { id, .. }, .. } if id.contains(&c.id)));
            assert_eq!(waited + poked, 1, "{what}: child begun {begun}, waited {waited}, poked {poked}: {items:#?}");
        }
    } else {
        assert!(broke, "{what}");
    }
    assert!(b.pokes().await.unwrap().is_empty(), "{what}: {:?}", b.pokes().await);
    (saves, broke)
}

#[tokio::test(start_paused = true)]
async fn at_every_save() {
    let (saves, _) = run(0, false, false).await;
    assert!(saves > 20, "{saves}");
    for (written, once) in [(false, false), (true, false), (false, true), (true, true)] {
        for at in 1..=saves {
            let (_, broke) = run(at, written, once).await;
            assert!(broke, "{at}");
        }
    }
}

#[tokio::test(start_paused = true)]
async fn an_error_of_the_store_runs_nothing_more() {
    let write = Probe::new("write", false);
    // 1: the message, 2: the reply, 3: `Started`.
    for at in [2, 3] {
        let r = rig(Script::new([say_call("c1", "write", json!({}))]));
        let a = r.agent(settings().tool(write.clone())).await;
        r.store.saves.store(0, SeqCst);
        r.store.at.store(at, SeqCst);
        let t = a.prompt_text("Go").await.unwrap();
        assert_eq!(t.end().await.unwrap_err().code, "store");
        assert_eq!(a.state(), State::Idle(None));
        assert!(write.log().is_empty());
        assert_eq!(r.saved(a.id()).len(), at - 1);
    }
}

#[tokio::test(start_paused = true)]
async fn a_started_tool_is_unknown_afterwards() {
    let r = rig(Script::new([]));
    let a = r.agent(settings()).await;
    let id = a.id().to_owned();
    drop(a);
    let call = |id: &str, name: &str| Call { id: id.into(), name: name.into(), input: "{}".into(), more: Default::default() };
    let reply = Reply { model: "m".into(), calls: vec![call("w1", "write"), call("w2", "write"), call("r", "read")], ..Reply::default() };
    let items = vec![Item::User { parts: vec![Part::Text { text: "Go".into() }], from: Origin::Person }, Item::Reply(reply), Item::Started { call: "w1".into() }];
    r.store.inner.save(&id, START, items.into()).await.unwrap();
    let (read, write) = (Probe::new("read", true), Probe::new("write", false));
    r.model.add(Say::text("Done."));
    let a = r.agents.open(&id, tools(&read, &write)).await.unwrap();
    assert_eq!(a.open_turn().await.unwrap(), Open::Interrupted);
    assert_eq!(a.resume().await.unwrap().unwrap().end().await, Ok(Some(End::Done)));
    assert!(r.result(&id, "w1").await.text.starts_with("Unknown"));
    assert_eq!(write.log(), ["+w2", "-w2"]);
    assert_eq!(read.log(), ["+r", "-r"]);
}

/// The same with a real file.
#[tokio::test]
async fn with_sqlite() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.db");
    let write = Probe::new("write", false);
    let id = {
        let store = Arc::new(SqliteStore::open(&path).unwrap());
        let agents = Agents::builder(store, Script::new([say_call("c1", "write", json!({})), say_call("s", "sleep", json!({ "seconds": 1, "reason": "" }))])).build();
        let a = agents.create("T", settings().tool(write.clone())).await.unwrap();
        let t = a.prompt_text("Go").await.unwrap();
        until(|| matches!(a.state(), State::Sleeping { .. })).await;
        a.leave();
        assert_eq!(t.end().await, Ok(None));
        a.id().to_owned()
    };
    let store = Arc::new(SqliteStore::open(&path).unwrap());
    let agents = Agents::builder(store, Script::new([Say::text("Done.")])).build();
    let a = agents.open(&id, settings().tool(write.clone())).await.unwrap();
    assert_eq!(a.resume().await.unwrap().unwrap().end().await, Ok(Some(End::Done)));
    assert_eq!(write.log(), ["+c1", "-c1"]);
}
