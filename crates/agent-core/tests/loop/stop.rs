use crate::rig::*;
use agent_core::testing::{Say, Script};
use agent_core::*;
use serde_json::json;
use std::sync::Arc;

#[tokio::test(start_paused = true)]
async fn while_the_model_writes() {
    let r = rig(Script::new([Say::text("I am").call("c1", "probe", json!({})).hangs(), Say::text("Hi")]));
    let a = r.agent(settings().tool(Probe::new("probe", false))).await;
    let t = a.prompt_text("Go").await.unwrap();
    until(|| r.model.open() == 1).await;
    a.stop().await.unwrap();
    assert_eq!(t.end().await, Ok(Some(End::Stopped)));
    assert_eq!((r.model.open(), a.state()), (0, State::Idle(Some(End::Stopped))));
    assert_eq!(r.items(a.id()).await.len(), 2);
    assert_eq!(r.exchanges.lock().unwrap()[0].outcome, None);
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
}

#[tokio::test(start_paused = true)]
async fn while_tools_run() {
    for how in ["wait", "stubborn"] {
        let say = Say::nothing().call("c1", "probe", json!({ "do": how })).call("c2", "probe", json!({}));
        let r = rig(Script::new([say, Say::text("Hi")]));
        let p = Probe::new("probe", false);
        let a = r.agent(settings().tool(p.clone())).await;
        let t = a.prompt_text("Go").await.unwrap();
        until(|| !p.log().is_empty()).await;
        let began = tokio::time::Instant::now();
        a.stop().await.unwrap();
        assert!(began.elapsed().as_secs() <= 5);
        assert_eq!(t.end().await, Ok(Some(End::Stopped)));
        // One that ended by itself keeps its result.
        assert_eq!(r.result(a.id(), "c1").await.text, if how == "wait" { "ok c1" } else { "Stopped by the user." });
        assert_eq!(r.result(a.id(), "c2").await.text, "Stopped by the user.");
        assert!(!p.log().contains(&"+c2".to_owned()));
        assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
        r.model.requests();
    }
}

#[tokio::test(start_paused = true)]
async fn while_it_waits_for_something() {
    let ask = json!({ "questions": [{ "question": "Which?" }] });
    for (say, call) in [(say_call("c", "sleep", json!({ "seconds": 9, "reason": "" })), true), (say_call("c", "ask_user", ask), true), (Say::error(ModelError::new(Problem::Server, "no")), false)] {
        let r = rig_with(Script::new([say]), With { ask: Some(Asker::new(None)), ..With::default() });
        let a = r.agent(settings()).await;
        let t = a.prompt_text("Go").await.unwrap();
        a_moment().await;
        a.stop().await.unwrap();
        assert_eq!(t.end().await, Ok(Some(End::Stopped)));
        if call {
            assert_eq!(r.result(a.id(), "c").await.text, "Stopped by the user.");
        }
    }
}

#[tokio::test(start_paused = true)]
async fn a_turn_that_was_left_open() {
    let r = rig(Script::new([say_call("c", "sleep", json!({ "seconds": 9, "reason": "" }))]));
    let a = r.agent(settings()).await;
    let t = a.prompt_text("Go").await.unwrap();
    until(|| matches!(a.state(), State::Sleeping { .. })).await;
    a.leave();
    t.end().await.unwrap();
    a.stop().await.unwrap();
    assert_eq!(a.state(), State::Idle(Some(End::Stopped)));
    assert_eq!(a.open_turn().await.unwrap(), Open::Nothing);
    // Nothing happens the second time.
    let n = r.items(a.id()).await.len();
    a.stop().await.unwrap();
    assert_eq!(r.items(a.id()).await.len(), n);
}

/// Stops after every possible number of steps of the executor, so at each await.
#[tokio::test(start_paused = true)]
async fn at_every_await() {
    let mut stopped = 0;
    for steps in 0..400 {
        let say = Say::text("I").call("r1", "read", json!({})).call("r2", "read", json!({})).call("w", "write", json!({})).call("s", "sleep", json!({ "seconds": 1, "reason": "" }));
        let r = rig(Script::new([say, say_call("w2", "write", json!({})), Say::text("Done."), Say::text("Hi")]));
        let write = Probe::new("write", false);
        let a = r.agent(settings().tool(Probe::new("read", true)).tool(write.clone())).await;
        let c = r.clock.clone();
        let hurry = tokio::spawn(async move {
            loop {
                // Paused time only moves while nothing runs.
                tokio::time::sleep(std::time::Duration::from_micros(700)).await;
                c.advance(100);
            }
        });
        let t = a.prompt_text("Go").await.unwrap();
        for _ in 0..steps {
            tokio::task::yield_now().await;
            if steps % 7 == 0 {
                tokio::time::sleep(std::time::Duration::from_micros(300)).await;
            }
        }
        a.stop().await.unwrap();
        let end = t.end().await.unwrap().unwrap();
        stopped += usize::from(end == End::Stopped);
        let items = r.items(a.id()).await;
        let count = |f: fn(&Item) -> bool| items.iter().filter(|i| f(i)).count();
        assert_eq!(count(|i| matches!(i, Item::End { .. })), 1, "{steps}: {items:#?}");
        assert!(matches!(items.last(), Some(Item::End { .. })));
        for i in &items {
            if let Item::Reply(reply) = i {
                for c in &reply.calls {
                    r.result(a.id(), &c.id).await;
                }
            }
        }
        // Nothing runs any more.
        let log = write.log().len();
        a_moment().await;
        assert_eq!((write.log().len(), r.items(a.id()).await.len(), r.model.open()), (log, items.len(), 0));
        // The next request is valid too. The replies that are left are used up.
        while r.model.left() > 0 {
            a.prompt_text("Go on").await.unwrap().end().await.unwrap();
        }
        r.model.requests();
        hurry.abort();
    }
    assert!(stopped > 20, "{stopped}");
}

#[tokio::test(start_paused = true)]
async fn deleting_ends_everything() {
    let r = rig(Script::new([Say::text("x").hangs()]));
    let a = r.agent(settings()).await;
    let t = a.prompt_text("Go").await.unwrap();
    a.poke("Later", When::After { ms: 1000 }, 1).await.unwrap();
    r.agents.delete(a.id()).await.unwrap();
    assert_eq!(t.end().await, Ok(Some(End::Stopped)));
    r.clock.advance(5000);
    a_moment().await;
    assert_eq!(r.model.requests().len(), 1);
    assert!(a.prompt_text("Go").await.is_err());
}

/// The turn goes on when nobody holds the session, and the session is gone afterwards.
#[tokio::test(start_paused = true)]
async fn dropped_sessions() {
    let p = Probe::new("probe", false);
    let r = rig(Script::new([say_call("c1", "probe", json!({ "do": "wait" })), Say::text("Done.")]));
    let a = r.agent(settings().tool(p.clone())).await;
    let id = a.id().to_owned();
    let t = a.prompt_text("Go").await.unwrap();
    drop(a);
    until(|| !p.log().is_empty()).await;
    p.open.notify_one();
    assert_eq!(t.end().await, Ok(Some(End::Done)));
    a_moment().await;
    assert!(r.agents.get(&id).is_none());
    assert_eq!(Arc::strong_count(&p.log), 1);
}
