use crate::rig::*;
use agent_core::testing::{Say, Script};
use agent_core::*;
use serde_json::json;
use std::sync::Arc;
use std::sync::atomic::Ordering::SeqCst;

fn done() -> Arc<Script> {
    Script::answering(|_| Say::text("Done."))
}
fn looks(l: &Arc<Looks>) -> With {
    With { conditions: Some(l.clone()), ..With::default() }
}
fn command(every: i64, until: i64) -> When {
    When::Command { command: "test".into(), every, until: START + until }
}

#[tokio::test(start_paused = true)]
async fn after_a_time() {
    let r = rig(done());
    let a = r.agent(settings()).await;
    let p = a.poke("Look", When::After { ms: 1000 }, 1).await.unwrap();
    assert_eq!(r.agents.next_poke(a.id()).await.unwrap(), Some(START + 1000));
    r.clock.advance(999);
    a_moment().await;
    assert!(r.prompts(a.id()).await.is_empty());
    r.clock.advance(1);
    until(|| r.model.requests().len() == 1).await;
    until(|| idle(&a)).await;
    assert_eq!(r.prompts(a.id()).await, ["[Poke 1 of 1]\nLook"]);
    assert!(matches!(&r.items(a.id()).await[0], Item::User { from: Origin::Poke { id, turn: 1, times: 1 }, .. } if *id == p.id));
    assert!(a.pokes().await.unwrap().is_empty());
    assert_eq!(a.cancel_poke(&p.id).await.unwrap_err().code, "poke.missing");
}

/// Whoever keeps the messages of the user says when the last one is gone.
#[tokio::test(start_paused = true)]
async fn looked_for_when_no_message_waits_any_more() {
    let r = rig(done());
    let a = r.agent(settings()).await;
    r.queue.store(true, SeqCst);
    a.poke("Look", When::Now, 1).await.unwrap();
    a_moment().await;
    assert!(r.model.requests().is_empty());
    r.queue.store(false, SeqCst);
    let before = tokio::time::Instant::now();
    a.look_for_pokes();
    until(|| r.model.requests().len() == 1).await;
    assert!(before.elapsed().as_millis() < 500, "{:?}", before.elapsed());
}

#[test]
fn a_time_as_the_tool_takes_it() {
    let read = |v| When::parse(v, "Asia/Kolkata", START);
    assert_eq!(read(json!({})), Ok(When::Now));
    assert_eq!(read(json!({ "after": "10m" })), Ok(When::After { ms: 600_000 }));
    assert_eq!(read(json!({ "cron": "0 9 * * *" })), Ok(When::Cron { cron: "0 9 * * *".into(), zone: "Asia/Kolkata".into() }));
    assert!(read(json!({ "after": "soon" })).is_err() && read(json!({ "after": "1m", "cron": "0 9 * * *" })).is_err());
}

#[tokio::test(start_paused = true)]
async fn waits_for_the_turn_and_for_messages() {
    let p = Probe::new("probe", false);
    let r = rig(Script::new([say_call("c1", "probe", json!({ "do": "wait" })), Say::text("One."), Say::text("Two."), Say::text("Three."), Say::text("Four.")]));
    let a = r.agent(settings().tool(p.clone())).await;
    let t = a.prompt_text("Go").await.unwrap();
    until(|| !p.log().is_empty()).await;
    a.poke("second", When::After { ms: 20 }, 1).await.unwrap();
    a.poke("first", When::After { ms: 10 }, 1).await.unwrap();
    r.clock.advance(100);
    a_moment().await;
    assert_eq!(r.prompts(a.id()).await.len(), 1);
    r.queue.store(true, SeqCst);
    p.open.notify_one();
    t.end().await.unwrap();
    a_moment().await;
    assert_eq!(r.prompts(a.id()).await.len(), 1, "a message waits");
    r.queue.store(false, SeqCst);
    a.prompt_text("Message").await.unwrap().end().await.unwrap();
    until(|| r.model.left() == 0).await;
    until(|| idle(&a)).await;
    assert_eq!(r.prompts(a.id()).await, ["Go", "Message", "[Poke 1 of 1]\nfirst", "[Poke 1 of 1]\nsecond"]);
}

#[tokio::test(start_paused = true)]
async fn a_poke_and_a_message_in_the_same_moment() {
    for _ in 0..30 {
        let r = rig(done());
        let a = r.agent(settings()).await;
        a.poke("poke", When::After { ms: 10 }, 1).await.unwrap();
        let (_, m) = tokio::join!(async { r.clock.advance(10) }, a.prompt_text("message"));
        if let Err(e) = &m {
            assert_eq!(e.code, "session.busy");
        }
        until(|| r.model.requests().len() == 1 + usize::from(m.is_ok())).await;
        until(|| idle(&a)).await;
        a_moment().await;
        assert_eq!(r.prompts(a.id()).await.iter().filter(|p| p.contains("poke")).count(), 1);
        assert_eq!(r.prompts(a.id()).await.len(), 1 + usize::from(m.is_ok()));
    }
}

#[tokio::test(start_paused = true)]
async fn stop_pauses_and_a_message_goes_on() {
    let r = rig(Script::new([Say::text("x").hangs(), Say::text("One."), Say::text("Two.")]));
    let a = r.agent(settings()).await;
    a.prompt_text("Go").await.unwrap();
    a.poke("later", When::After { ms: 10 }, 1).await.unwrap();
    until(|| r.model.open() == 1).await;
    a.stop().await.unwrap();
    assert!(a.pokes().await.unwrap()[0].paused);
    assert_eq!(r.agents.next_poke(a.id()).await.unwrap(), None);
    // One that is added now must not start it either.
    assert!(a.poke("now", When::Now, 1).await.unwrap().paused);
    r.clock.advance(1000);
    a_moment().await;
    assert_eq!(r.prompts(a.id()).await.len(), 1);
    a.cancel_poke(&a.pokes().await.unwrap()[1].id).await.unwrap();
    a.prompt_text("On").await.unwrap().end().await.unwrap();
    until(|| r.model.left() == 0).await;
    until(|| idle(&a)).await;
    assert_eq!(r.prompts(a.id()).await.len(), 3);
}

#[tokio::test(start_paused = true)]
async fn cron_comes_as_often_as_said() {
    let r = rig(done());
    let a = r.agent(settings()).await;
    a.poke("tick", When::Cron { cron: "* * * * *".into(), zone: "UTC".into() }, 3).await.unwrap();
    // Off for an hour: that is one time only.
    r.clock.advance(3_600_000);
    until(|| r.model.requests().len() == 1).await;
    for n in 2..=3 {
        until(|| idle(&a)).await;
        a_moment().await;
        assert_eq!(r.model.requests().len(), n - 1);
        r.clock.advance(60_000);
        until(|| r.model.requests().len() == n).await;
    }
    r.clock.advance(600_000);
    a_moment().await;
    let all = r.prompts(a.id()).await;
    assert_eq!(all, ["[Poke 1 of 3]\ntick", "[Poke 2 of 3]\ntick", "[Poke 3 of 3]\ntick"]);
}

#[tokio::test(start_paused = true)]
async fn when_a_command_succeeds() {
    let l = Arc::new(Looks::default());
    let r = rig_with(done(), looks(&l));
    let a = r.agent(settings()).await;
    a.poke("built", command(5000, 100_000), 1).await.unwrap();
    until(|| l.runs.load(SeqCst) == 1).await;
    a_moment().await;
    r.clock.advance(4999);
    a_moment().await;
    assert_eq!(l.runs.load(SeqCst), 1);
    l.meet("test", "all fine\n");
    r.clock.advance(1);
    until(|| r.model.requests().len() == 1).await;
    assert_eq!(r.prompts(a.id()).await, ["[Poke 1 of 1]\nbuilt\n\nThe end of the output:\nall fine"]);
    r.clock.advance(50_000);
    a_moment().await;
    assert_eq!(l.runs.load(SeqCst), 2);
}

#[tokio::test(start_paused = true)]
async fn when_a_command_never_succeeds_or_hangs() {
    for hangs in [false, true] {
        let l = Arc::new(Looks::default());
        l.hangs.store(hangs, SeqCst);
        let r = rig_with(done(), looks(&l));
        let a = r.agent(settings()).await;
        a.poke("built", command(5000, 21_000), 1).await.unwrap();
        for _ in 0..30 {
            a_moment().await;
            r.clock.advance(1000);
        }
        a_moment().await;
        assert_eq!(l.runs.load(SeqCst), if hangs { 1 } else { 5 });
        assert_eq!((l.most.load(SeqCst), l.now.load(SeqCst)), (1, 0));
        let all = r.prompts(a.id()).await;
        assert!(all.len() == 1 && all[0].contains("did not happen in time"), "{all:?}");
    }
}

#[tokio::test(start_paused = true)]
async fn when_a_job_ends() {
    let l = Arc::new(Looks::default());
    let r = rig_with(done(), looks(&l));
    let a = r.agent(settings()).await;
    a.poke("job", When::Job { job: "j1".into() }, 1).await.unwrap();
    assert_eq!(r.agents.next_poke(a.id()).await.unwrap(), None);
    a_moment().await;
    l.meet("j1", "exit 1");
    until(|| r.model.requests().len() == 1).await;
    assert!(r.prompts(a.id()).await[0].ends_with("exit 1"));
}

#[tokio::test(start_paused = true)]
async fn now_and_paused() {
    let r = rig(done());
    let a = r.agent(settings()).await;
    let p = a.poke("early", When::After { ms: 1_000_000 }, 1).await.unwrap();
    a.pause_pokes(true).await.unwrap();
    r.clock.advance(2_000_000);
    a_moment().await;
    assert!(r.model.requests().is_empty());
    a.poke_now(&p.id).await.unwrap();
    until(|| r.model.requests().len() == 1).await;
    a_moment().await;
    assert_eq!(r.prompts(a.id()).await.len(), 1);
    let _ = a.poke("x", When::After { ms: 5 }, 1).await.unwrap();
    a.pause_pokes(false).await.unwrap();
    r.clock.advance(5);
    until(|| r.model.requests().len() == 2).await;
}

#[tokio::test(start_paused = true)]
async fn the_tools() {
    let l = Arc::new(Looks::default());
    let say = Say::nothing()
        .call("a", "poke", json!({ "prompt": "ten", "when": { "after": "10m" } }))
        .call("b", "poke", json!({ "prompt": "x", "when": { "after": "10m", "job": "j" } }))
        .call("c", "poke", json!({ "prompt": "x", "when": { "cron": "0 9 * * *" } }))
        .call("d", "poke", json!({ "prompt": "x", "when": { "after": "ten" } }))
        .call("e", "list_pokes", json!({}))
        .call("f", "cancel_poke", json!({ "id": "none" }))
        .call("g", "poke", json!({ "prompt": "cmd", "when": { "command": "true", "every": "5s", "until": "2h" } }));
    let r = rig_with(Script::new([say, Say::text("Done.")]), looks(&l));
    let a = r.agent(settings()).await;
    a.prompt_text("Go").await.unwrap().end().await.unwrap();
    for (c, failed) in [("a", false), ("b", true), ("c", true), ("d", true), ("e", false), ("f", true), ("g", false)] {
        assert_eq!(r.result(a.id(), c).await.failed, failed, "{c}");
    }
    assert!(r.result(a.id(), "e").await.text.contains("ten"));
    let all = a.pokes().await.unwrap();
    assert_eq!(all.len(), 2);
    assert_eq!(all[1].when, When::Command { command: "true".into(), every: 5000, until: START + 7_200_000 });

    let r = rig(done());
    let a = r.agent(settings()).await;
    assert_eq!(a.poke("x", When::Job { job: "j".into() }, 1).await.unwrap_err().code, "poke.wrong");
}

#[tokio::test(start_paused = true)]
async fn not_during_a_turn_that_was_left_open() {
    let r = rig(Script::new([say_call("s", "sleep", json!({ "seconds": 60, "reason": "" })), Say::text("One."), Say::text("Two.")]));
    let a = r.agent(settings()).await;
    let t = a.prompt_text("Go").await.unwrap();
    a.poke("poke", When::After { ms: 10 }, 1).await.unwrap();
    until(|| matches!(a.state(), State::Sleeping { .. })).await;
    a.leave();
    t.end().await.unwrap();
    r.clock.advance(1000);
    a_moment().await;
    assert_eq!(r.model.requests().len(), 1);
    a.wake().await.unwrap().unwrap().end().await.unwrap();
    until(|| r.model.left() == 0).await;
}

#[tokio::test(start_paused = true)]
async fn after_a_restart() {
    let r = rig(done());
    let a = r.agent(settings()).await;
    a.poke("once", When::After { ms: 10_000 }, 1).await.unwrap();
    let id = a.id().to_owned();
    drop(a);
    a_moment().await;
    r.clock.advance(20_000);
    a_moment().await;
    assert!(r.model.requests().is_empty(), "nobody has it open");
    let a = r.agents.open(&id, settings()).await.unwrap();
    until(|| r.model.requests().len() == 1).await;
    until(|| idle(&a)).await;
    a_moment().await;
    assert_eq!(r.prompts(&id).await.len(), 1);
}

#[tokio::test(start_paused = true)]
async fn in_the_order_they_were_made() {
    let r = rig(done());
    let a = r.agent(settings()).await;
    a.pause_pokes(true).await.unwrap();
    for i in 0..8 {
        a.poke(format!("p{i}"), When::After { ms: 10 }, 1).await.unwrap();
    }
    r.clock.advance(10);
    a.pause_pokes(false).await.unwrap();
    until(|| r.model.requests().len() == 8).await;
    let all: Vec<String> = r.prompts(a.id()).await.iter().map(|p| p[p.len() - 2..].to_owned()).collect();
    assert_eq!(all, ["p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7"]);
}

#[tokio::test(start_paused = true)]
async fn stop_pauses_also_when_nothing_runs() {
    let r = rig(done());
    let a = r.agent(settings()).await;
    a.poke("later", When::After { ms: 10 }, 1).await.unwrap();
    a.stop().await.unwrap();
    r.clock.advance(1000);
    a_moment().await;
    assert!(r.model.requests().is_empty() && a.pokes().await.unwrap()[0].paused);
}
