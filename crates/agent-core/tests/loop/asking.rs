//! Questions and sleep.
use crate::rig::*;
use agent_core::testing::{Say, Script};
use agent_core::*;
use serde_json::{Value, json};
use std::sync::Arc;
use std::sync::atomic::Ordering::SeqCst;

fn ask() -> Value {
    json!({ "questions": [{ "question": "Which?", "options": ["Red", "Blue"] }, { "question": "Why?" }] })
}
fn with(ask: &Arc<Asker>) -> With {
    With { ask: Some(ask.clone()), ..With::default() }
}
fn given(chosen: &str, text: &str) -> Answer {
    Answer::Given { chosen: if chosen.is_empty() { vec![] } else { vec![chosen.into()] }, text: text.into() }
}

#[tokio::test(start_paused = true)]
async fn a_question_comes_last_and_is_answered() {
    let asker = Asker::new(Some(Asked::Answers(vec![given("Red", "or pink"), Answer::Skipped])));
    let r = rig_with(Script::new([Say::nothing().call("q", "ask_user", ask()).call("c1", "probe", json!({})), Say::text("Done.")]), with(&asker));
    let a = r.agent(settings().tool(Probe::new("probe", false))).await;
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
    let text = r.result(a.id(), "q").await.text;
    assert!(text.contains("Which?\nAnswer: Red\nor pink") && text.contains("Why?\nAnswer: Skipped, decide yourself"), "{text}");
    let order: Vec<String> = r.items(a.id()).await.into_iter().filter_map(|i| if let Item::Result { call, .. } = i { Some(call) } else { None }).collect();
    assert_eq!(order, ["c1", "q"]);
    assert!(r.states(a.id()).iter().any(|s| matches!(s, State::Waiting { call, questions } if call == "q" && questions.len() == 2)));
}

#[tokio::test(start_paused = true)]
async fn away_and_stopped_by_the_user() {
    let asker = Asker::new(Some(Asked::Away));
    let r = rig_with(Script::new([say_call("q", "ask_user", ask()), Say::text("Done."), say_call("q2", "ask_user", ask())]), with(&asker));
    let a = r.agent(settings()).await;
    a.prompt_text("Go").await.unwrap().end().await.unwrap();
    let text = r.result(a.id(), "q").await.text;
    assert!(text.contains("away and did not answer") && text.contains("Take: Red") && text.contains("Why?\nDecide yourself"), "{text}");
    *asker.says.lock().unwrap() = Some(Asked::Stop);
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Stopped)));
    assert_eq!(r.result(a.id(), "q2").await.text, "Stopped by the user.");
}

#[tokio::test(start_paused = true)]
async fn wrong_questions() {
    let asker = Asker::new(None);
    let many: Vec<Value> = (0..6).map(|i| json!({ "question": format!("{i}?") })).collect();
    let say = Say::nothing().call("a", "ask_user", json!({ "questions": [] })).call("b", "ask_user", json!({ "questions": many })).call("c", "ask_user", json!({}));
    let r = rig_with(Script::new([say, Say::text("Done.")]), with(&asker));
    let a = r.agent(settings()).await;
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(Some(End::Done)));
    assert_eq!(asker.asked.load(SeqCst), 0);
}

#[tokio::test(start_paused = true)]
async fn answered_through_the_agent_only_once() {
    let asker = Asker::new(None);
    let r = rig_with(Script::new([say_call("q", "ask_user", ask()), Say::text("Done.")]), with(&asker));
    let a = r.agent(settings()).await;
    let t = a.prompt_text("Go").await.unwrap();
    until(|| matches!(a.state(), State::Waiting { .. })).await;
    assert_eq!(a.answer("q", vec![]).await.err().unwrap().code, "question.answers");
    assert_eq!(a.answer("other", vec![]).await.err().unwrap().code, "question.missing");
    let both = vec![given("Blue", ""), Answer::Skipped];
    let (x, y) = tokio::join!(a.answer("q", both.clone()), a.answer("q", both));
    assert_eq!([&x, &y].iter().filter(|x| x.is_ok()).count(), 1);
    assert_eq!(t.end().await, Ok(Some(End::Done)));
    assert!(r.result(a.id(), "q").await.text.contains("Blue"));
}

#[tokio::test(start_paused = true)]
async fn later_and_a_day_after_in_another_program() {
    let asker = Asker::new(Some(Asked::Later));
    let r = rig_with(Script::new([say_call("q", "ask_user", ask())]), with(&asker));
    let a = r.agent(settings()).await;
    assert_eq!(a.prompt_text("Go").await.unwrap().end().await, Ok(None));
    assert_eq!(a.state(), State::Idle(None));
    let id = a.id().to_owned();
    drop(a);

    let w = With { store: Some(r.store.inner.clone()), now: Some(START + 86_400_000), ..with(&asker) };
    let r = rig_with(Script::new([Say::text("Done.")]), w);
    let a = r.agents.open(&id, settings()).await.unwrap();
    assert!(matches!(a.open_turn().await.unwrap(), Open::Question { call, .. } if call == "q"));
    let t = a.answer("q", vec![given("Blue", ""), given("", "Because")]).await.unwrap();
    assert_eq!(t.end().await, Ok(Some(End::Done)));
    assert_eq!(asker.asked.load(SeqCst), 1);
    assert_eq!(a.answer("q", vec![]).await.err().unwrap().code, "question.missing");
}

#[tokio::test(start_paused = true)]
async fn asked_again_after_a_restart() {
    let asker = Asker::new(None);
    let r = rig_with(Script::new([say_call("q", "ask_user", ask())]), with(&asker));
    let a = r.agent(settings()).await;
    let t = a.prompt_text("Go").await.unwrap();
    until(|| matches!(a.state(), State::Waiting { .. })).await;
    a.leave();
    assert_eq!(t.end().await, Ok(None));
    *asker.says.lock().unwrap() = Some(Asked::Answers(vec![given("Red", ""), Answer::Skipped]));
    r.model.add(Say::text("Done."));
    let t = a.resume().await.unwrap().unwrap();
    assert_eq!(t.end().await, Ok(Some(End::Done)));
    assert_eq!(asker.asked.load(SeqCst), 2);
}

#[tokio::test(start_paused = true)]
async fn a_message_instead_of_an_answer() {
    let asker = Asker::new(Some(Asked::Later));
    let r = rig_with(Script::new([say_call("q", "ask_user", ask()), Say::text("Done.")]), with(&asker));
    let a = r.agent(settings()).await;
    a.prompt_text("Go").await.unwrap().end().await.unwrap();
    assert_eq!(a.prompt_text("Something else").await.unwrap().end().await, Ok(Some(End::Done)));
    assert!(r.result(a.id(), "q").await.text.contains("sent a message"));
    r.model.requests();
}

fn nap() -> Say {
    say_call("s", "sleep", json!({ "seconds": 60, "reason": "Deployment" }))
}

#[tokio::test(start_paused = true)]
async fn sleep_and_wake_give_the_same_text() {
    let r = rig(Script::new([nap(), Say::text("Done.")]));
    let a = r.agent(settings()).await;
    let t = a.prompt_text("Go").await.unwrap();
    until(|| matches!(a.state(), State::Sleeping { .. })).await;
    assert_eq!(a.state(), State::Sleeping { call: "s".into(), until: START + 60_000, reason: "Deployment".into() });
    r.clock.advance(59_999);
    a_moment().await;
    assert!(a.turn().is_some());
    r.clock.advance(1);
    t.end().await.unwrap();
    let full = r.result(a.id(), "s").await;

    let r = rig(Script::new([nap(), Say::text("Done.")]));
    let a = r.agent(settings()).await;
    assert!(a.wake().await.unwrap().is_none());
    let t = a.prompt_text("Go").await.unwrap();
    until(|| matches!(a.state(), State::Sleeping { .. })).await;
    assert!(a.wake().await.unwrap().is_some());
    t.end().await.unwrap();
    let short = r.result(a.id(), "s").await;
    assert_eq!(full.text, short.text);
    assert_eq!((full.show, short.show), (None, Some(json!({ "shortened": true }))));
}

#[tokio::test(start_paused = true)]
async fn sleeps_only_for_the_rest_after_a_restart() {
    for (later, wake) in [(20_000, false), (90_000, false), (20_000, true)] {
        let r = rig(Script::new([nap()]));
        let a = r.agent(settings()).await;
        let t = a.prompt_text("Go").await.unwrap();
        until(|| matches!(a.state(), State::Sleeping { .. })).await;
        a.leave();
        assert_eq!(t.end().await, Ok(None));
        let r = rig_with(Script::new([Say::text("Done.")]), With { store: Some(r.store.inner.clone()), now: Some(START + later), ..With::default() });
        let a = r.agents.open(a.id(), settings()).await.unwrap();
        assert!(matches!(a.open_turn().await.unwrap(), Open::Sleep { until, .. } if until == START + 60_000));
        let t = if wake { a.wake().await.unwrap().unwrap() } else { a.resume().await.unwrap().unwrap() };
        if later == 20_000 && !wake {
            until(|| r.clock.waiting() == [START + 60_000]).await;
            r.clock.advance(40_000);
        }
        assert_eq!(t.end().await, Ok(Some(End::Done)));
        assert_eq!(r.result(a.id(), "s").await.text, "You slept for 60 seconds.");
    }
}

#[tokio::test(start_paused = true)]
async fn wake_just_when_the_time_is_over() {
    for _ in 0..20 {
        let r = rig(Script::new([nap(), Say::text("Done.")]));
        let a = r.agent(settings()).await;
        let t = a.prompt_text("Go").await.unwrap();
        until(|| matches!(a.state(), State::Sleeping { .. })).await;
        let (_, w) = tokio::join!(async { r.clock.advance(60_000) }, a.wake());
        w.unwrap();
        assert_eq!(t.end().await, Ok(Some(End::Done)));
        r.result(a.id(), "s").await;
    }
}

#[tokio::test(start_paused = true)]
async fn a_sleep_does_not_count_as_working_time() {
    let r = rig(Script::new([nap(), Say::text("Done.")]));
    let limits = Limits { time: Some(std::time::Duration::from_secs(10)), ..Limits::default() };
    let a = r.agent(Settings { limits, ..settings() }).await;
    let t = a.prompt_text("Go").await.unwrap();
    until(|| matches!(a.state(), State::Sleeping { .. })).await;
    r.clock.advance(60_000);
    assert_eq!(t.end().await, Ok(Some(End::Done)));
}

#[tokio::test(start_paused = true)]
async fn too_long_a_sleep_is_refused() {
    let r = rig(Script::new([say_call("s", "sleep", json!({ "seconds": 3601, "reason": "x" })), Say::text("Done.")]));
    let a = r.agent(settings()).await;
    a.prompt_text("Go").await.unwrap().end().await.unwrap();
    let o = r.result(a.id(), "s").await;
    assert!(o.failed && o.text.contains("poke"));
}

/// Who was told that the answer counts must find it, also if the turn is left in the same moment.
#[tokio::test(start_paused = true)]
async fn an_answer_while_the_turn_is_left() {
    for steps in 0..12 {
        for leave_first in [true, false] {
            let asker = Asker::new(None);
            let r = rig_with(Script::answering(|q| if q.messages.len() == 1 { say_call("q", "ask_user", ask()) } else { Say::text("Done.") }), with(&asker));
            let a = r.agent(settings()).await;
            let t = a.prompt_text("Go").await.unwrap();
            until(|| matches!(a.state(), State::Waiting { .. })).await;
            let b = a.clone();
            if leave_first {
                a.leave();
            }
            let answer = tokio::spawn(async move { b.answer("q", vec![given("Blue", ""), Answer::Skipped]).await });
            // In a task, so that it can run between the answer and the turn that gets it.
            let b = a.clone();
            tokio::spawn(async move {
                for _ in 0..steps {
                    tokio::task::yield_now().await;
                }
                b.leave();
            });
            answer.await.unwrap().unwrap().end().await.unwrap();
            t.end().await.unwrap();
            assert!(r.result(a.id(), "q").await.text.contains("Blue"), "{steps}");
        }
    }
}
