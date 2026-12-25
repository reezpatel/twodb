//! The worker is killed at each of its saves, and started again. Each time an app sends its messages once more, as it did not hear whether
//! they arrived.
use crate::world::*;
use serde_json::json;
use std::{path::PathBuf, process::Command, time::Duration};
use twodb_worker::sessions::*;
use worker_api::*;

const PLACE: &str = "SESSIONS_TEST_PLACE";

/// Does the same whenever it is started, until everything is done.
async fn work(path: PathBuf, agent: &str, address: &str) -> (Sessions, String) {
    let w = World::at(path, "resume").provider(address);
    let s = w.open().await;
    let id = match s.list(true).into_iter().find(|i| i.parent.is_none()) {
        Some(i) => i.id,
        None => create(&s, &w, agent).await,
    };
    let prompts = if agent == "odd" { ["say one\ntool t", "say two"] } else { ["first", "second"] };
    for (i, p) in prompts.iter().enumerate() {
        say_as(&s, &id, &format!("prompt{i}"), p).await;
        let rests = until(&s, &id, "it rests", |i| !matches!(i.status, Status::Working | Status::New));
        if tokio::time::timeout(Duration::from_secs(20), rests).await.is_err() {
            panic!("{p} hangs: {:?}\n{:#?}", s.list(true), told(&s, &id).await);
        }
    }
    (s, id)
}
/// Only runs when it is started below.
#[test]
fn child() {
    let Ok(place) = std::env::var(PLACE) else { return };
    let get = |n: &str| std::env::var(n).unwrap();
    if let Ok(n) = place.parse() {
        testing::die_at(n);
    }
    let rt = tokio::runtime::Runtime::new().unwrap();
    rt.block_on(async {
        let (s, _) = work(get("SESSIONS_TEST_PATH").into(), &get("SESSIONS_TEST_AGENT"), &get("SESSIONS_TEST_ADDRESS")).await;
        s.close().await;
    });
    // So that the end can be told from a failure.
    std::process::exit(7);
}
/// Until the agents of the killed worker are gone.
fn settled(path: &str) {
    for _ in 0..400 {
        if !crate::world::all_programs().iter().any(|p| p.1.contains(path)) {
            return;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}
async fn at_every_save(agent: &'static str, step: usize, check: impl Fn(&str, &[String], &str)) {
    let api = provider(|m| match last(m) {
        "first" => vec![Say::Text("I run it.".into()), Say::Call("c1".into(), "shell", json!({ "command": "echo ran >> ran" }))],
        "second" => vec![Say::Text("Second.".into())],
        _ => vec![Say::Text("First.".into())],
    });
    let (mut n, mut kills) = (0, 0);
    loop {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().canonicalize().unwrap();
        let run = |place: String| {
            let mut c = Command::new(std::env::current_exe().unwrap());
            c.args(["killed::child", "--exact", "--nocapture"]).env(PLACE, place).env("SESSIONS_TEST_PATH", &path).env("SESSIONS_TEST_AGENT", agent).env("SESSIONS_TEST_ADDRESS", &api.address);
            let out = c.output().unwrap();
            (out.status.code(), String::from_utf8_lossy(&out.stderr).into_owned())
        };
        // Twice: also while it recovers.
        let first = tokio::task::block_in_place(|| run(n.to_string()));
        if first.0 == Some(7) {
            break;
        }
        assert_eq!(first.0, None, "at {n}: {}", first.1);
        kills += 1;
        if n % 3 == 1 {
            let again = tokio::task::block_in_place(|| run((n % 7).to_string()));
            assert!(again.0.is_none() || again.0 == Some(7), "at {n}: {}", again.1);
        }
        settled(path.to_str().unwrap());
        let (s, id) = soon(&format!("work at {n}"), work(path.clone(), agent, &api.address)).await;
        let all = told(&s, &id).await;
        let ran = std::fs::read_to_string(path.join("work/ran")).unwrap_or_default();
        check(&format!("at {n}"), &all, &ran);
        s.close().await;
        n += step;
    }
    assert!(kills > 10, "only {kills} places");
    println!("{agent}: killed at {kills} places");
}
fn count(all: &[String], what: &str) -> usize {
    all.iter().filter(|t| *t == what).count()
}

#[tokio::test(flavor = "multi_thread")]
async fn ours_at_every_save() {
    at_every_save("decode", 1, |at, all, ran| {
        for once in ["user first", "user second", "text I run it.", "text First.", "text Second."] {
            assert_eq!(count(all, once), 1, "{at}: {once} in {all:#?}");
        }
        assert_eq!(count(all, "end Done"), 2, "{at}: {all:#?}");
        // Never twice. If the agent does not know whether it ran, it says so to the model.
        assert!(ran.lines().count() <= 1, "{at}: {ran}");
        assert_eq!(all.iter().filter(|t| t.contains("echo ran") && t.ends_with("Running")).count(), 1, "{at}: {all:#?}");
    })
    .await;
}
#[tokio::test(flavor = "multi_thread")]
async fn others_at_every_save() {
    at_every_save("odd", 1, |at, all, _| {
        let users: Vec<&String> = all.iter().filter(|t| t.starts_with("user")).collect();
        let sent: String = users.iter().map(|t| t.as_str()).collect();
        // What was interrupted is not repeated by itself, but each message is there once, and nothing stays open.
        assert_eq!((sent.matches("say one").count(), sent.matches("say two").count()), (1, 1), "{at}: {all:#?}");
        assert_eq!(all.iter().filter(|t| t.starts_with("end")).count(), users.len(), "{at}: {all:#?}");
        assert!(all.iter().filter(|t| t.starts_with("tool") && t.ends_with("Running")).count() <= 1, "{at}: {all:#?}");
        assert!(all.last().unwrap().starts_with("end"), "{at}: {all:#?}");
    })
    .await;
}
