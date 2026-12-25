use crate::*;

fn call(chat: Id<ChatRow>, device: &str) -> StartCall {
    StartCall { chat, video: true, device: device.into() }
}
fn answer(id: Id<CallRow>, device: &str) -> AnswerCall {
    AnswerCall { id, device: device.into() }
}
fn end(id: Id<CallRow>, why: &str) -> EndCall {
    EndCall { id, why: why.into() }
}
async fn state(t: &T, id: Id<CallRow>) -> String {
    t.rows(&format!("SELECT state FROM cord__call WHERE id = '{id}'")).await.remove(0)
}
/// Time passes for calls and for jobs.
async fn time(t: &T, seconds: i64) {
    t.pass(seconds * 1000).await;
    t.later(Duration::from_secs(seconds as u64)).await;
}

#[tokio::test]
async fn an_ordinary_call() {
    let t = T::start().await;
    let d = t.direct("asha", "ben").await;
    let a = t.who("asha").call(call(d, "a")).await.unwrap();
    assert_eq!((&*a.call.state, a.call.by, a.call.video, &*a.address), ("ringing", user("asha"), true, "wss://calls.test"));
    assert_eq!(a.token, format!("{}/{}/asha", a.call.id, user("asha")));
    // The ticket was lost: the same app gets a new one, another does not.
    assert_eq!(t.who("asha").call(call(d, "a")).await.unwrap().call.id, a.call.id);
    refused(t.who("asha").call(call(d, "a2")).await, "cord.busy");
    refused(t.who("asha").call(answer(a.call.id, "a")).await, "cord.invalid");
    let b = t.who("ben").call(answer(a.call.id, "b")).await.unwrap();
    assert!(b.call.state == "running" && b.call.answered_at.is_some() && b.token.ends_with(&format!("{}/ben", user("ben"))));
    assert_eq!(t.who("ben").call(answer(a.call.id, "b")).await.unwrap().call, b.call);
    refused(t.who("ben").call(answer(a.call.id, "b2")).await, "cord.call_over");
    refused(t.who("ben").call(call(d, "b2")).await, "cord.busy");
    t.who("asha").call(end(a.call.id, "ended")).await.unwrap();
    t.who("ben").call(end(a.call.id, "ended")).await.unwrap();
    refused(t.who("ben").call(answer(a.call.id, "b")).await, "cord.call_over");
    let p = t.who("ben").call(list(d)).await.unwrap();
    assert_eq!((p.messages.len(), p.messages[0].call.as_ref().map(|c| (&*c.state, c.ended_at.is_some()))), (1, Some(("ended", true))));
    assert_eq!((t.info("ben", d).await.unread, t.count("call_side").await), (0, 0));
    assert_eq!(t.k.emitted::<CallEnded>().await.iter().map(|e| (e.call, e.chat)).collect::<Vec<_>>(), [(a.call.id, d)]);
    t.work().await;
    assert!(CLOSED.lock().unwrap().contains(&a.call.id.to_string()));
}

#[tokio::test]
async fn how_it_can_end() {
    let t = T::start().await;
    let d = t.direct("asha", "ben").await;
    for (who, why, state_then) in [("asha", "ended", "cancelled"), ("asha", "declined", "cancelled"), ("ben", "declined", "declined"), ("ben", "ended", "declined"), ("ben", "busy", "busy"), ("asha", "failed", "failed"), ("ben", "failed", "failed")] {
        let id = t.who("asha").call(call(d, "a")).await.unwrap().call.id;
        t.who(who).call(end(id, why)).await.unwrap();
        assert_eq!(state(&t, id).await, state_then, "{who} {why}");
    }
    for (who, why, state_then) in [("asha", "ended", "ended"), ("ben", "declined", "ended"), ("ben", "failed", "failed")] {
        let id = t.who("asha").call(call(d, "a")).await.unwrap().call.id;
        t.who("ben").call(answer(id, "b")).await.unwrap();
        t.who(who).call(end(id, why)).await.unwrap();
        assert_eq!(state(&t, id).await, state_then, "{who} {why}");
    }
    let id = t.who("asha").call(call(d, "a")).await.unwrap().call.id;
    refused(t.who("asha").call(end(id, "bored")).await, "cord.invalid");
    // Only people start and end calls, not scripts.
    refused(t.who("asha").api_key().call(end(id, "ended")).await, "interactive_only");
    // 11 calls, of which Ben missed two and was busy once.
    let calls = |missed, after, count| ListCalls { missed, after, count };
    assert_eq!(t.who("ben").call(calls(true, None, 0)).await.unwrap().calls.len(), 3);
    assert_eq!(t.who("asha").call(calls(true, None, 0)).await.unwrap().calls.len(), 0);
    let p = t.who("ben").call(calls(false, None, 6)).await.unwrap();
    let q = t.who("ben").call(calls(false, p.next, 6)).await.unwrap();
    assert_eq!((p.calls.len(), p.calls[0].id, q.calls.len(), q.next), (6, id, 5, None));
    assert_eq!(t.who("cleo").call(calls(false, None, 0)).await.unwrap().calls, []);
}

#[tokio::test]
async fn nobody_answers() {
    let t = T::start().await;
    let d = t.direct("asha", "ben").await;
    let id = t.who("asha").call(call(d, "a")).await.unwrap().call.id;
    time(&t, 40).await;
    assert_eq!(state(&t, id).await, "ringing");
    time(&t, 10).await;
    assert_eq!(state(&t, id).await, "missed");
    refused(t.who("ben").call(answer(id, "b")).await, "cord.call_over");
    assert_eq!(t.chat("ben", d).await, ["asha called"]);
}

#[tokio::test]
async fn both_at_the_same_time() {
    let t = T::start().await;
    let d = t.direct("asha", "ben").await;
    for _ in 0..20 {
        let (asha, ben) = (t.who("asha"), t.who("ben"));
        let (a, b) = tokio::join!(asha.call(call(d, "a")), ben.call(call(d, "b")));
        let (a, b) = (a.unwrap().call, b.unwrap().call);
        assert_eq!((a.id, state(&t, a.id).await), (b.id, "running".into()));
        ben.call(end(a.id, "ended")).await.unwrap();
    }
    assert_eq!(t.count("call").await, 20);
}

#[tokio::test]
async fn in_another_call() {
    let t = T::start().await;
    let (ab, bc, ac) = (t.direct("asha", "ben").await, t.direct("ben", "cleo").await, t.direct("asha", "cleo").await);
    let first = t.who("asha").call(call(ab, "a")).await.unwrap().call.id;
    // Ben is called already, so Cleo hears that he is busy; he can see it later.
    refused(t.who("cleo").call(call(bc, "c")).await, "cord.busy");
    assert_eq!(t.rows("SELECT state FROM cord__call WHERE state <> 'ringing'").await, ["busy"]);
    assert_eq!(t.chat("ben", bc).await, ["cleo called"]);
    refused(t.who("asha").call(call(ac, "a")).await, "cord.busy");
    assert_eq!(t.count("call").await, 2, "one's own is not a call that somebody missed");
    // Instead of answering, he may call somebody else.
    t.who("asha").call(end(first, "ended")).await.unwrap();
    let ring = t.who("asha").call(call(ab, "a")).await.unwrap().call.id;
    let other = t.who("ben").call(call(bc, "b")).await.unwrap().call.id;
    refused(t.who("ben").call(answer(ring, "b")).await, "cord.busy");
    t.who("cleo").call(answer(other, "c")).await.unwrap();
    refused(t.who("ben").call(answer(ring, "b")).await, "cord.busy");
    t.who("ben").call(end(other, "ended")).await.unwrap();
    t.who("ben").call(answer(ring, "b")).await.unwrap();
}

#[tokio::test]
async fn a_device_vanishes() {
    let t = T::start().await;
    let d = t.direct("asha", "ben").await;
    let start = async || {
        let id = t.who("asha").call(call(d, "a")).await.unwrap().call.id;
        enters(id, "asha");
        time(&t, 5).await;
        t.who("ben").call(answer(id, "b")).await.unwrap();
        id
    };
    // Both are there: it goes on.
    let id = start().await;
    enters(id, "ben");
    for _ in 0..5 { time(&t, 60).await; }
    assert_eq!(state(&t, id).await, "running");
    // One breaks off and comes back within 30 seconds.
    vanishes(id, "ben");
    time(&t, 60).await;
    time(&t, 20).await;
    assert_eq!(state(&t, id).await, "running");
    enters(id, "ben");
    time(&t, 60).await;
    vanishes(id, "ben");
    time(&t, 60).await;
    time(&t, 25).await;
    assert_eq!(state(&t, id).await, "running", "it counts from the last time");
    time(&t, 10).await;
    assert_eq!(state(&t, id).await, "ended");
    // The end is when it was noticed that they are gone.
    let ended: i64 = t.rows("SELECT CAST(ended_at AS TEXT) FROM cord__call").await[0].parse().unwrap();
    assert!(ended < now() - 20_000, "{ended}");
    // Ben answers, but never gets in.
    let id = start().await;
    time(&t, 45).await;
    assert_eq!(state(&t, id).await, "running");
    time(&t, 45).await;
    assert_eq!(state(&t, id).await, "ended");
    // He answers at the last moment. Then he still has a minute for getting in.
    let id = t.who("asha").call(call(d, "a")).await.unwrap().call.id;
    enters(id, "asha");
    time(&t, 40).await;
    t.who("ben").call(answer(id, "b")).await.unwrap();
    time(&t, 10).await;
    time(&t, 40).await;
    assert_eq!(state(&t, id).await, "running");
    enters(id, "ben");
    for _ in 0..3 { time(&t, 60).await; }
    assert_eq!(state(&t, id).await, "running");
}

#[tokio::test]
async fn livekit_does_not_answer() {
    let t = T::start().await;
    let d = t.direct("asha", "ben").await;
    let id = t.who("asha").call(call(d, "a")).await.unwrap().call.id;
    t.who("ben").call(answer(id, "b")).await.unwrap();
    BROKEN.lock().unwrap().insert(id.to_string());
    for _ in 0..5 { time(&t, 60).await; }
    assert_eq!(state(&t, id).await, "running");
    // The job was lost, e.g. as it failed too often. The next look finds the call.
    t.sql("DELETE FROM _kernel_job WHERE name = 'cord.watch_call'").await;
    BROKEN.lock().unwrap().remove(&id.to_string());
    for _ in 0..3 { time(&t, 300).await; }
    assert_eq!(state(&t, id).await, "ended");
    let id = t.who("asha").call(call(d, "a")).await.unwrap().call.id;
    t.who("ben").call(answer(id, "b")).await.unwrap();
    BROKEN.lock().unwrap().insert(id.to_string());
    time(&t, 86_400 + 60).await;
    assert_eq!(state(&t, id).await, "ended", "not forever");
}

#[tokio::test]
async fn who_can_be_called() {
    let t = T::start().await;
    let (d, g) = (t.direct("asha", "ben").await, t.group(&["asha", "ben"]).await);
    refused(t.who("asha").call(call(g, "a")).await, "cord.invalid");
    refused(t.who("cleo").call(call(d, "c")).await, "cord.not_found");
    refused(t.who("asha").call(call(d, "")).await, "cord.invalid");
    let id = t.who("asha").call(call(d, "a")).await.unwrap().call.id;
    refused(t.who("cleo").call(answer(id, "c")).await, "cord.not_found");
    refused(t.who("cleo").call(end(id, "ended")).await, "cord.not_found");
    // Ben leaves the workspace.
    t.k.workspace().remove_member(user("the owner"), user("ben")).await.unwrap();
    t.work().await;
    assert_eq!(state(&t, id).await, "cancelled");
    refused(t.who("asha").call(call(d, "a")).await, "cord.not_found");
}

/// Every order of four steps, compared with a simple model.
#[tokio::test]
async fn every_order() {
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum S {
        No,
        Rings(usize),
        Runs(usize),
    }
    let t = T::start().await;
    let d = t.direct("asha", "ben").await;
    let who = ["asha", "ben"];
    for order in 0..7usize.pow(4) {
        let (mut s, mut last, mut was) = (S::No, None, "");
        let steps: Vec<_> = (0..4).map(|n| order / 7usize.pow(n) % 7).collect();
        for step in &steps {
            let p = step % 2;
            let caller = t.who(who[p]);
            let at = format!("{steps:?} at {step}, {s:?}");
            match step {
                0 | 1 => {
                    let c = caller.call(call(d, who[p])).await.unwrap_or_else(|e| panic!("{at}: {e}")).call;
                    if s == S::No { assert_ne!(last, Some(c.id), "{at}") } else { assert_eq!(last, Some(c.id), "{at}") }
                    last = Some(c.id);
                    s = match s {
                        S::No => S::Rings(p),
                        S::Rings(by) if by != p => S::Runs(by),
                        s => s,
                    };
                }
                2 | 3 => {
                    let Some(id) = last else { continue };
                    let r = caller.call(answer(id, who[p])).await;
                    match s {
                        S::No => drop(refused(r, "cord.call_over")),
                        S::Rings(by) if by == p => drop(refused(r, "cord.invalid")),
                        S::Runs(by) if by == p => drop(refused(r, "cord.call_over")),
                        S::Rings(by) | S::Runs(by) => {
                            assert_eq!(r.unwrap().call.id, id, "{at}");
                            s = S::Runs(by);
                        }
                    }
                }
                4 | 5 => {
                    let Some(id) = last else { continue };
                    caller.call(end(id, "ended")).await.unwrap();
                    was = match s {
                        S::No => was,
                        S::Rings(by) if by == p => "cancelled",
                        S::Rings(_) => "declined",
                        S::Runs(_) => "ended",
                    };
                    s = S::No;
                }
                _ => {
                    if let S::Runs(_) = s { who.iter().for_each(|w| enters(last.unwrap(), w)) }
                    time(&t, 46).await;
                    if let S::Rings(_) = s { (s, was) = (S::No, "missed") }
                }
            }
            if let Some(id) = last {
                let wanted = match s { S::No => was, S::Rings(_) => "ringing", S::Runs(_) => "running" };
                assert_eq!(state(&t, id).await, wanted, "{at}");
            }
        }
        if s != S::No { t.who("asha").call(end(last.unwrap(), "ended")).await.unwrap() }
    }
    assert_eq!(t.count("call_side").await, 0);
    // One line for each call.
    assert_eq!(t.count("message WHERE kind = 'call'").await, t.count("call").await);
}
