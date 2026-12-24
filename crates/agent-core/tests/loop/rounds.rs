use crate::rig::*;
use agent_core::testing::{Say, Script};
use agent_core::*;
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;

fn err(p: Problem) -> ModelError {
    ModelError::new(p, "no")
}

#[tokio::test(start_paused = true)]
async fn a_turn_with_a_tool() {
    let r = rig(Script::new([Say::text("I look.").call("c1", "probe", json!({})), Say::text("Done.")]));
    let a = r.agent(settings().tool(Probe::new("probe", false))).await;
    assert_eq!(a.state(), State::Idle(None));
    let t = a.prompt_text("Go").await.unwrap();
    assert_eq!(a.prompt_text("Again").await.err().unwrap().code, "session.busy");
    assert_eq!(t.end().await, Ok(Some(End::Done)));
    let items = r.items(a.id()).await;
    let kinds: Vec<_> = items.iter().map(|i| serde_json::to_value(i).unwrap()["type"].as_str().unwrap().to_owned()).collect();
    assert_eq!(kinds, ["user", "reply", "started", "result", "reply", "end"]);
    assert_eq!(r.saved(a.id()), [1, 2, 3, 4, 5, 6]);
    assert_eq!(r.states(a.id()), [State::Working, State::Idle(Some(End::Done))]);
    assert_eq!(a.open_turn().await.unwrap(), Open::Nothing);
    assert!(a.resume().await.unwrap().is_none());
    let x = r.exchanges.lock().unwrap();
    assert_eq!(x.len(), 2);
    assert_eq!(x[1].request.messages, r.model.requests()[1].messages);
    assert_eq!((x[0].attempt, x[0].reply.text.as_str(), x[0].first), (1, "I look.", Some(START)));
}

#[tokio::test(start_paused = true)]
async fn only_readers_run_together() {
    let mut say = Say::nothing();
    for i in 0..10 {
        say = say.call(&format!("r{i}"), "read", json!({}));
    }
    say = say.call("w1", "write", json!({})).call("w2", "write", json!({})).call("r10", "read", json!({}));
    let r = rig(Script::new([say, Say::text("Done.")]));
    let read = Probe::new("read", true);
    let write = Probe { name: "write", reads: false, now: Arc::default(), most: Arc::default(), ..read.clone() };
    let a = r.agent(settings().tool(read.clone()).tool(write.clone())).await;
    a.prompt_text("Go").await.unwrap().end().await.unwrap();
    assert_eq!(read.most.load(std::sync::atomic::Ordering::SeqCst), 8);
    assert_eq!(write.most.load(std::sync::atomic::Ordering::SeqCst), 1);
    let log = read.log();
    assert_eq!(log[20..], ["+w1", "-w1", "+w2", "-w2", "+r10", "-r10"]);
    // Readers are not marked as started: they may run again.
    let started = r.items(a.id()).await.iter().filter(|i| matches!(i, Item::Started { .. })).count();
    assert_eq!(started, 2);
}

#[tokio::test(start_paused = true)]
async fn what_the_model_does_wrong_is_told() {
    let say = Say::nothing()
        .call("c1", "nothing_like_it", json!({}))
        .raw_call("c2", "probe", "{\"a\": ")
        .raw_call("c3", "probe", "[1]")
        .call("c4", "probe", json!({ "do": "panic" }))
        .call("c5", "probe", json!({ "do": "fail" }))
        .call("c6", "probe", json!({ "do": "long" }))
        .raw_call("c7", "probe", "")
        .call("c8", "bad name!", json!({}));
    let r = rig(Script::new([say, Say::text("Done.")]));
    let p = Probe::new("probe", false);
    let a = r.agent(settings().tool(p.clone())).await;
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
    for (call, part) in [("c1", "no tool"), ("c2", "not valid JSON"), ("c3", "must be a JSON object"), ("c4", "crashed"), ("c5", "It failed"), ("c8", "no tool")] {
        let o = r.result(a.id(), call).await;
        assert!(o.failed && o.text.contains(part), "{call}: {o:?}");
    }
    let long = r.result(a.id(), "c6").await.text;
    assert!(long.chars().count() <= 20_000 && long.contains("left out") && long.starts_with("abab") && long.ends_with("abab"));
    assert!(!r.result(a.id(), "c7").await.failed);
    assert!(!p.log().iter().any(|l| l == "+c2" || l == "+c3"));
    r.model.requests();
}

#[tokio::test(start_paused = true)]
async fn a_reply_that_is_too_long_runs_nothing() {
    let cut = Say::text("I").call("c1", "probe", json!({})).raw_call("c2", "probe", "{\"x").finish(Finish::Length);
    let r = rig(Script::new([cut, Say::text("Only half").finish(Finish::Length)]));
    let p = Probe::new("probe", false);
    let a = r.agent(settings().tool(p.clone())).await;
    assert_eq!(failed_with(a.prompt_text("Go").await.unwrap().end().await.unwrap()), "model.length");
    assert!(p.log().is_empty());
    assert!(r.result(a.id(), "c1").await.text.contains("smaller steps"));
    r.model.requests();
}

#[tokio::test(start_paused = true)]
async fn a_refusal_ends_the_turn() {
    let r = rig(Script::new([Say::nothing().call("c1", "probe", json!({})).finish(Finish::Refused), Say::text("Hi")]));
    let p = Probe::new("probe", false);
    let a = r.agent(settings().tool(p.clone())).await;
    assert_eq!(failed_with(a.prompt_text("Go").await.unwrap().end().await.unwrap()), "model.refused");
    assert!(p.log().is_empty());
    assert_eq!(a.prompt_text("Go on").await.unwrap().end().await, Ok(Some(End::Done)));
    r.model.requests();
}

/// Moves the clock whenever somebody waits.
fn hurry(r: &Rig) -> tokio::task::JoinHandle<Vec<i64>> {
    let c = r.clock.clone();
    tokio::spawn(async move {
        let mut waits = vec![];
        for _ in 0..400 {
            tokio::time::sleep(Duration::from_millis(5)).await;
            if let Some(at) = c.waiting().first().copied() {
                waits.push(at - Clock::now(&*c));
                c.set(at);
            }
        }
        waits
    })
}

#[tokio::test(start_paused = true)]
async fn tries_again() {
    let mut limited = err(Problem::RateLimit);
    limited.retry_after = Some(Duration::from_secs(300));
    let half = Say::text("Hal").call("c1", "probe", json!({}));
    let says = [Say::error(err(Problem::Network)), half.clone().breaks_off(), Say::error(limited), half.then_error(err(Problem::Server)), Say::text("Whole.")];
    let r = rig(Script::new(says));
    let p = Probe::new("probe", false);
    let a = r.agent(settings().tool(p.clone())).await;
    let waits = hurry(&r);
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
    let waits = waits.await.unwrap();
    assert_eq!(waits.len(), 4);
    assert!(waits[0] >= 1000 && waits[0] <= 2000 && waits[1] >= 2000 && waits[1] <= 4000 && waits[2] == 300_000, "{waits:?}");
    assert!(p.log().is_empty(), "nothing of a broken reply runs");
    let again = r.events.lock().unwrap().iter().filter(|(_, e)| matches!(e, Event::Again { .. })).count();
    assert_eq!(again, 4);
    assert_eq!(r.items(a.id()).await.len(), 3);
    let attempts: Vec<u32> = r.exchanges.lock().unwrap().iter().map(|x| x.attempt).collect();
    assert_eq!(attempts, [1, 2, 3, 4, 5]);
}

#[tokio::test(start_paused = true)]
async fn gives_up() {
    let r = rig(Script::answering(|_| Say::error(err(Problem::Server))));
    let a = r.agent(settings()).await;
    let waits = hurry(&r);
    assert_eq!(failed_with(a.prompt_text("Go").await.unwrap().end().await.unwrap()), "model.server");
    assert_eq!(r.model.requests().len(), 8);
    assert!(waits.await.unwrap().iter().all(|w| *w <= 60_000));

    let mut limited = err(Problem::RateLimit);
    limited.retry_after = Some(Duration::from_secs(601));
    for (e, code) in [(limited, "model.rate_limit"), (err(Problem::SignIn), "model.sign_in"), (err(Problem::NoModel), "model.missing")] {
        let r = rig(Script::new([Say::error(e)]));
        let a = r.agent(settings()).await;
        assert_eq!(failed_with(a.prompt_text("Go").await.unwrap().end().await.unwrap()), code);
    }
}

#[tokio::test(start_paused = true)]
async fn an_empty_reply_is_asked_once_more() {
    let r = rig(Script::new([Say::nothing(), Say::text("Yes."), Say::nothing(), Say::nothing(), Say::text("Hi")]));
    let a = r.agent(settings()).await;
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
    assert_eq!(failed_with(a.prompt_text("Go").await.unwrap().end().await.unwrap()), "model.empty");
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
    r.model.requests();
}

/// Several calls that take turns, also side by side in one reply.
#[tokio::test(start_paused = true)]
async fn the_same_calls_in_a_circle() {
    let run = async |sleeps: bool, new_each_time: bool| {
        let n = std::sync::atomic::AtomicUsize::new(0);
        let r = rig(Script::answering(move |_| {
            let n = n.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            let (a, b, c) = (format!("a{n}"), format!("b{n}"), format!("c{n}"));
            match n % 3 {
                _ if n > 60 => Say::text("Done."),
                0 => Say::nothing().call(&a, "probe", json!({ "do": "fail", "x": 1 })).call(&b, "probe", json!({ "do": "fail", "x": 2 })),
                1 if sleeps => say_call(&c, "sleep", json!({ "seconds": 1, "reason": "wait" })),
                1 => say_call(&c, "probe", json!({ "do": "fail", "x": 3 })),
                _ if new_each_time => say_call(&c, "probe", json!({ "do": "fail", "n": n })),
                _ => say_call(&c, "probe", json!({ "do": "fail" })),
            }
        }));
        let a = r.agent(settings().tool(Probe::new("probe", true))).await;
        let waits = hurry(&r);
        let end = a.prompt_text("Go").await.unwrap().end().await.unwrap();
        waits.abort();
        (end, r.model.requests())
    };
    let (end, requests) = run(false, false).await;
    assert_eq!(failed_with(end), "loop.repeated");
    assert_eq!(requests.len(), 8 * 3);
    let told = |q: &ModelRequest| q.messages.iter().any(|m| matches!(m, Message::Result { text, .. } if text.contains("the same calls several times")));
    assert_eq!(requests.iter().position(told), Some(4 * 3));
    assert_eq!(run(true, false).await.0, Some(End::Done));
    assert_eq!(run(false, true).await.0, Some(End::Done));
}

#[tokio::test(start_paused = true)]
async fn the_same_call_again_and_again() {
    let n = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let r = rig(Script::answering(move |_| {
        let n = n.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        say_call(&format!("c{n}"), "probe", json!({ "do": "fail" }))
    }));
    let a = r.agent(settings().tool(Probe::new("probe", true))).await;
    assert_eq!(failed_with(a.prompt_text("Go").await.unwrap().end().await.unwrap()), "loop.repeated");
    assert_eq!(r.model.requests().len(), 8);
    assert!(!r.result(a.id(), "c2").await.text.contains("several times"));
    assert!(r.result(a.id(), "c3").await.text.contains("several times"));
    assert!(r.result(a.id(), "c7").await.text.contains("several times"));

    // With another result each time it is no repetition.
    let n = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let r = rig(Script::answering(move |_| match n.fetch_add(1, std::sync::atomic::Ordering::SeqCst) {
        12 => Say::text("Done."),
        n => say_call(&format!("c{n}"), "probe", json!({ "do": "count" })),
    }));
    let a = r.agent(settings().tool(Probe::new("probe", true))).await;
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
}

#[tokio::test(start_paused = true)]
async fn too_long_is_shortened_once() {
    let long = || Say::error(err(Problem::TooLong));
    let r = rig(Script::new([Say::text("One."), Say::text("Two."), long(), Say::text("A summary."), Say::text("Three."), long(), Say::text("S."), long()]));
    let a = r.agent(settings()).await;
    for _ in 0..3 {
        assert_eq!(a.prompt_text("Go ".repeat(3000)).await.unwrap().end().await, Ok(Some(End::Done)));
    }
    assert!(r.items(a.id()).await.iter().any(|i| matches!(i, Item::Summary { text, .. } if text == "A summary.")));
    assert!(r.states(a.id()).contains(&State::Shortening));
    let end = a.prompt_text("Go ".repeat(3000)).await.unwrap().end().await.unwrap();
    assert_eq!(failed_with(end), "model.too_long");
    r.model.requests();
}

#[tokio::test(start_paused = true)]
async fn limits() {
    let endless = || {
        let n = std::sync::atomic::AtomicUsize::new(0);
        Script::answering(move |_| {
            let n = n.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            say_call(&format!("c{n}"), "probe", json!({ "do": "fail", "n": n })).usage(100, 10)
        })
    };
    for (limits, code, requests) in [
        (Limits { rounds: Some(3), ..Limits::default() }, "limit.rounds", 3),
        (Limits { tokens: Some(200), ..Limits::default() }, "limit.tokens", 2),
        (Limits { time: Some(Duration::ZERO), ..Limits::default() }, "limit.time", 0),
    ] {
        let r = rig(endless());
        let a = r.agent(Settings { limits, ..settings().tool(Probe::new("probe", true)) }).await;
        assert_eq!(failed_with(a.prompt_text("Go").await.unwrap().end().await.unwrap()), code);
        assert_eq!(r.model.requests().len(), requests);
    }
}

#[tokio::test(start_paused = true)]
async fn model_and_effort_count_from_the_next_round() {
    let p = Probe::new("probe", false);
    let r = rig(Script::new([say_call("c1", "probe", json!({ "do": "wait" })), Say::text("Done.")]));
    let a = r.agent(settings().tool(p.clone())).await;
    let t = a.prompt_text("Go").await.unwrap();
    until(|| !p.log().is_empty()).await;
    a.set_model("other");
    a.set_effort(Some(Effort::High));
    p.open.notify_one();
    t.end().await.unwrap();
    let all = r.model.requests();
    assert_eq!((all[0].model.as_str(), all[1].model.as_str(), all[1].effort), ("m", "other", Some(Effort::High)));
}

#[tokio::test(start_paused = true)]
async fn ids_of_calls_that_come_twice() {
    let r = rig(Script::new([say_call("call_0", "probe", json!({})), say_call("call_0", "probe", json!({ "b": 1 })), Say::text("Done.")]));
    let p = Probe::new("probe", false);
    let a = r.agent(settings().tool(p.clone())).await;
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
    assert_eq!(p.log().len(), 4);
    r.model.requests();
}

#[tokio::test(start_paused = true)]
async fn two_sessions_at_once() {
    let r = rig(Script::answering(|q| match q.messages.len() {
        1 => say_call("c1", "probe", json!({ "do": "wait" })),
        _ => Say::text(format!("Done {}", q.session)),
    }));
    let p = Probe::new("probe", false);
    let (a, b) = (r.agent(settings().tool(p.clone())).await, r.agent(settings().tool(p.clone())).await);
    let (x, y) = (a.prompt_text("A").await.unwrap(), b.prompt_text("B").await.unwrap());
    until(|| p.log().len() == 2).await;
    p.open.notify_waiters();
    assert_eq!((x.end().await, y.end().await), (Ok(Some(End::Done)), Ok(Some(End::Done))));
    for (s, t) in [(&a, "A"), (&b, "B")] {
        assert_eq!(r.prompts(s.id()).await, [t]);
        let done = format!("Done {}", s.id());
        assert!(r.items(s.id()).await.iter().any(|i| matches!(i, Item::Reply(r) if r.text == done)));
    }
}

#[tokio::test(start_paused = true)]
async fn only_one_of_two_prompts_starts() {
    let r = rig(Script::new([Say::text("Done.")]));
    let a = r.agent(settings()).await;
    let (x, y) = tokio::join!(a.prompt_text("1"), a.prompt_text("2"));
    assert_eq!([&x, &y].iter().filter(|t| t.is_ok()).count(), 1);
    x.or(y).unwrap().end().await.unwrap();
    assert_eq!(r.prompts(a.id()).await.len(), 1);
    assert_eq!(a.prompt_text("  ").await.err().unwrap().code, "prompt.empty");
}

#[tokio::test(start_paused = true)]
async fn shorten_on_request() {
    let r = rig(Script::new([Say::text("One."), Say::text("Two."), Say::text("Sum."), Say::text("Three."), say_call("c1", "compact", json!({}))]));
    let a = r.agent(settings()).await;
    a.shorten().await.unwrap();
    for _ in 0..2 {
        a.prompt_text("Go ".repeat(3000)).await.unwrap().end().await.unwrap();
    }
    a.shorten().await.unwrap();
    assert!(matches!(r.items(a.id()).await.last(), Some(Item::Summary { .. })));
    assert_eq!(a.state(), State::Idle(Some(End::Done)));
    assert_eq!(a.open_turn().await.unwrap(), Open::Nothing);
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
    // By the agent itself.
    r.model.add(Say::text("Sum 2."));
    r.model.add(Say::text("Four."));
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
    r.model.requests();
}

#[tokio::test(start_paused = true)]
async fn plan_and_skill() {
    let say = Say::nothing()
        .call("c1", "update_plan", json!({ "steps": [{ "text": "Look", "state": "doing" }] }))
        .call("c2", "read_skill", json!({ "name": "deploy" }))
        .call("c3", "read_skill", json!({ "name": "no" }))
        .call("c4", "update_plan", json!({ "steps": 3 }));
    let r = rig(Script::new([say, Say::text("Done.")]));
    let skill = Skill { name: "deploy".into(), description: "How to deploy".into(), text: "Press the button.".into() };
    let a = r.agent(Settings { skills: vec![skill], ..settings() }).await;
    a.prompt_text("Go").await.unwrap().end().await.unwrap();
    assert!(r.items(a.id()).await.contains(&Item::Plan { steps: vec![Step { text: "Look".into(), state: StepState::Doing }] }));
    assert_eq!(r.result(a.id(), "c2").await.text, "Press the button.");
    assert!(r.result(a.id(), "c3").await.failed && r.result(a.id(), "c4").await.failed);
    let tools = r.model.requests()[0].tools.clone();
    assert!(tools.iter().any(|t| t.name == "read_skill" && t.description.contains("How to deploy")));
    assert!(!tools.iter().any(|t| t.name == "ask_user"), "nobody can be asked");
}

#[tokio::test(start_paused = true)]
async fn wrong_settings() {
    let r = rig(Script::new([]));
    for s in [settings().tool(Probe::new("sleep", true)), settings().tool(Probe::new("a b", true)), settings().tool(Probe::new("a", true)).tool(Probe::new("a", true))] {
        assert_eq!(r.agents.create("x", s).await.err().unwrap().code, "settings.tool");
    }
    assert_eq!(r.agents.open("no", settings()).await.err().unwrap().code, "session.missing");
}

#[tokio::test(start_paused = true)]
async fn a_refused_summary_replaces_nothing() {
    let refused = Say::text("I cannot do that.").finish(Finish::Refused);
    let r = rig(Script::new([Say::text("One."), Say::text("Two."), refused]));
    let a = r.agent(settings()).await;
    for _ in 0..2 {
        a.prompt_text("Go ".repeat(3000)).await.unwrap().end().await.unwrap();
    }
    assert_eq!(a.shorten().await.unwrap_err().code, "shorten.failed");
    assert!(!r.items(a.id()).await.iter().any(|i| matches!(i, Item::Summary { .. })));
}
