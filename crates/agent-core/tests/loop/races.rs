//! Many things at once on several threads. What happens is left to chance, but the entries must always fit together.
use crate::rig::*;
use agent_core::testing::{Say, Script};
use agent_core::*;
use serde_json::json;
use std::collections::HashSet;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::time::Duration;

fn check(what: &str, items: &[Item]) {
    let (mut open, mut calls, mut results) = (false, HashSet::new(), HashSet::new());
    for i in items {
        match i {
            Item::User { .. } => assert!(!std::mem::replace(&mut open, true), "{what}: a turn begins in another: {items:#?}"),
            Item::End { .. } => {
                assert!(std::mem::replace(&mut open, false), "{what}: a turn ends twice: {items:#?}");
                assert_eq!(calls, results, "{what}: {items:#?}");
            }
            Item::Reply(r) => calls.extend(r.calls.iter().map(|c| c.id.clone())),
            Item::Result { call, .. } => assert!(results.insert(call.clone()), "{what}: {call} has two results"),
            _ => assert!(open, "{what}: {i:?} is outside of a turn"),
        }
    }
    assert!(!open, "{what}: {items:#?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn everything_at_once() {
    for round in 0..60 {
        let n = AtomicUsize::new(0);
        let model = Script::answering(move |q| {
            let n = n.fetch_add(1, SeqCst);
            let id = |k: &str| format!("{k}{n}");
            match n % 5 {
                0 => Say::nothing().call(&id("r"), "read", json!({})).call(&id("s"), "sleep", json!({ "seconds": 1, "reason": "" })),
                1 => Say::nothing().call(&id("w"), "write", json!({ "n": n })).call(&id("q"), "ask_user", json!({ "questions": [{ "question": "?" }] })),
                2 if q.tools.iter().any(|t| t.name == "spawn_subagent") => {
                    Say::nothing().call(&id("a"), "spawn_subagent", json!({ "task": "x", "title": "x" })).call(&id("p"), "poke", json!({ "prompt": "x" }))
                }
                3 if q.tools.iter().any(|t| t.name == "wait_subagent") => say_call(&id("a"), "wait_subagent", json!({})),
                _ => Say::text("Done."),
            }
        });
        let r = std::sync::Arc::new(rig_with(model, With { ask: Some(Asker::new(None)), ..With::default() }));
        let write = Probe::new("write", false);
        let a = r.agent(settings().tool(Probe::new("read", true)).tool(write.clone())).await;
        let mut jobs = vec![];
        for who in 0..6u64 {
            let (a, r) = (a.clone(), r.clone());
            jobs.push(tokio::spawn(async move {
                for i in 0..25u64 {
                    match (who, i % 3) {
                        (0, _) => drop(a.prompt_text("Go").await),
                        (1, 0) => a.stop().await.unwrap(),
                        (1, _) => {}
                        (2, _) => drop(a.wake().await.unwrap()),
                        (3, 0) => a.leave(),
                        (3, _) => drop(a.resume().await.unwrap()),
                        (4, _) => {
                            if let State::Waiting { call, .. } = a.state() {
                                let _ = a.answer(&call, vec![Answer::Skipped]).await;
                            }
                        }
                        _ => {
                            let _ = a.poke("p", When::After { ms: 100 }, 1).await;
                            r.clock.advance(200);
                        }
                    }
                    tokio::time::sleep(Duration::from_micros(who * 130 + i * 37 % 400)).await;
                }
            }));
        }
        for j in jobs {
            j.await.unwrap();
        }
        tokio::time::timeout(Duration::from_secs(20), a.stop()).await.expect("stop hangs").unwrap();
        until(|| idle(&a)).await;
        r.model.requests();
        check(&format!("round {round}"), &r.items(a.id()).await);
        for c in r.store.inner.children(a.id()).await.unwrap() {
            check(&format!("round {round}, child"), &r.items(&c.id).await);
        }
        let log = write.log();
        let begun: Vec<_> = log.iter().filter(|l| l.starts_with('+')).collect();
        assert_eq!(begun.len(), begun.iter().collect::<HashSet<_>>().len(), "a tool ran twice");
        let saved = r.saved(a.id());
        assert!(saved.windows(2).all(|w| w[0] < w[1]) && saved.len() == r.items(a.id()).await.len(), "each entry is told once, in order");
    }
}
