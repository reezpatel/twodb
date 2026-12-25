//! A small app over the real WebSocket against the real program.
mod dispatch;
mod editor;
mod hub;
mod remote;
mod sessions;
mod world;

use serde_json::{Value, json};
use std::{fs, os::unix::fs::PermissionsExt, time::Duration};
use tokio_tungstenite::tungstenite::{self, Message};
use world::{World, processes};

pub fn code(r: Result<Value, Value>) -> String {
    r.expect_err("this must fail")["code"].as_str().unwrap().into()
}

#[tokio::test(flavor = "multi_thread")]
async fn only_with_the_key() {
    let w = World::started(&[]).await;
    let key = w.key();
    assert_eq!(fs::metadata(w.path("data/key")).unwrap().permissions().mode() & 0o777, 0o600);
    assert_eq!(fs::metadata(w.path("data")).unwrap().permissions().mode() & 0o777, 0o700);
    // `twodb-worker key` prints the same, also while it runs.
    let shown = w.command(&["key"]).output().unwrap();
    assert_eq!(String::from_utf8(shown.stdout).unwrap().trim(), key);

    let refused = async |headers: &[(&'static str, &str)]| match w.connect(headers).await {
        Err(tungstenite::Error::Http(r)) => r.status().as_u16(),
        other => panic!("{:?}", other.map(|_| ())),
    };
    assert_eq!(refused(&[("authorization", "Bearer twk_wrong")]).await, 401);
    assert_eq!(refused(&[("authorization", &key)]).await, 401);
    let good = format!("Bearer {key}");
    // A web page cannot help sending its origin.
    assert_eq!(refused(&[("authorization", &good), ("origin", "https://evil.example")]).await, 403);
    assert_eq!(refused(&[("origin", "null")]).await, 403);

    // In the first message.
    let mut a = w.connect(&[]).await.unwrap();
    let info = a.call("worker.sign_in", json!({ "key": key, "device": "Phone" })).await["worker"].take();
    assert_eq!(info["commands"], true);
    assert_eq!(a.call("worker.info", json!({})).await, info);

    let mut a = w.connect(&[]).await.unwrap();
    let id = a.ask("worker.info", json!({})).await;
    assert_eq!(code(a.result(id).await), "key.required");
    assert_eq!(a.any().await, Err(Some((4401, "key.invalid".into()))));

    let mut a = w.connect(&[]).await.unwrap();
    let id = a.ask("worker.sign_in", json!({ "key": "twk_wrong" })).await;
    // Nothing that comes after it is done either.
    a.ask("worker.run.start_job", json!({ "folder": w.project(), "command": "touch done" })).await;
    let e = a.result(id).await.unwrap_err();
    assert!(e["code"] == "key.invalid" && !e.to_string().contains("twk_wrong"));
    assert_eq!(a.any().await, Err(Some((4401, "key.invalid".into()))));
    assert!(!w.path("project/done").exists());

    // Neither a file nor a very long text comes in before.
    let mut a = w.connect(&[]).await.unwrap();
    a.send("x".repeat(100_000)).await;
    assert_eq!(a.any().await.unwrap()["error"]["data"]["code"], "key.required");
    assert!(!w.log().contains(&key));
}

#[tokio::test(flavor = "multi_thread")]
async fn who_shows_no_key_keeps_nobody_out() {
    let w = World::started(&[]).await;
    let mut idle = vec![];
    for _ in 0..20 {
        idle.push(w.connect(&[]).await.unwrap());
    }
    assert!(matches!(w.connect(&[]).await, Err(tungstenite::Error::Http(r)) if r.status() == 429));
    w.app().await.call("worker.info", json!({})).await;
    // They are sent away after a while.
    assert_eq!(idle[0].any().await, Err(Some((4401, "key.required".into()))));
    w.connect(&[]).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_known_web_page_may_connect() {
    let mut w = World::new(&[]);
    fs::write(w.path("settings.json"), r#"{ "origins": ["https://app.example"], "name": "Divine" }"#).unwrap();
    let file = w.path("settings.json");
    w = w.with(&["--config", file.to_str().unwrap()]);
    w.start().await;
    let mut a = w.connect(&[("origin", "https://app.example")]).await.unwrap();
    assert_eq!(a.call("worker.sign_in", json!({ "key": w.key() })).await["worker"]["name"], "Divine");
    assert!(w.connect(&[("origin", "https://app.example.evil")]).await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn speaks_like_the_server() {
    let w = World::started(&[]).await;
    let mut a = w.app().await;
    let mut raw = async |text: &str| {
        a.send(text).await;
        let v = a.any().await.unwrap();
        (v["error"]["code"].as_i64(), v["id"].clone())
    };
    assert_eq!(raw("{").await, (Some(-32700), Value::Null));
    assert_eq!(raw("[]").await, (Some(-32600), Value::Null));
    assert_eq!(raw(r#"{ "jsonrpc": "1.0", "id": 4, "method": "worker.info" }"#).await, (Some(-32600), 4.into()));
    assert_eq!(raw(r#"{ "jsonrpc": "2.0", "id": {}, "method": "worker.info" }"#).await, (Some(-32600), Value::Null));
    assert_eq!(raw(r#"{ "jsonrpc": "2.0", "id": "x", "method": "worker.nothing" }"#).await, (Some(-32601), "x".into()));
    assert_eq!(raw(r#"{ "jsonrpc": "2.0", "id": "x", "method": "worker.run.stop", "params": { "run": 3 } }"#).await, (Some(-32602), "x".into()));
    // No parameters, in each way.
    for params in ["", r#", "params": null"#, r#", "params": {}"#] {
        assert_eq!(raw(&format!(r#"{{ "jsonrpc": "2.0", "id": 1, "method": "worker.info"{params} }}"#)).await, (None, 1.into()));
        assert_eq!(raw(&format!(r#"{{ "jsonrpc": "2.0", "id": 1, "method": "worker.session.list"{params} }}"#)).await.0, None);
    }
    // An id can be used again as soon as there was a reply.
    for _ in 0..2000 {
        assert_eq!(raw(r#"{ "jsonrpc": "2.0", "id": 1, "method": "worker.info" }"#).await, (None, 1.into()));
    }
    // Without an id there is no reply.
    a.send(r#"{ "jsonrpc": "2.0", "method": "worker.info" }"#).await;
    a.call("worker.info", json!({})).await;
    a.send(Message::Binary(vec![1].into())).await;
    assert_eq!(a.any().await, Err(Some((1003, "text only".into()))));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_request_can_be_cancelled() {
    let w = World::started(&[]).await;
    let mut a = w.app().await;
    let run = a.call("worker.run.start_job", json!({ "folder": w.project(), "command": "while :; do echo x; sleep 0.02; done" })).await;
    let id = a.ask("worker.run.watch", json!({ "run": run["id"] })).await;
    a.piece(id).await.unwrap();
    // The same id is taken.
    a.send(json!({ "jsonrpc": "2.0", "id": id, "method": "worker.info" }).to_string()).await;
    while a.next(id).await.get("error").is_none() {}
    a.cancel(id).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    // What was on its way has come by now, then there is nothing more and no reply.
    a.call("worker.info", json!({})).await;
    a.forget(id);
    tokio::time::sleep(Duration::from_millis(200)).await;
    a.call("worker.info", json!({})).await;
    assert!(!a.has(id));
    // At most 64 at once.
    let mut ids = vec![];
    for _ in 0..65 {
        ids.push(a.ask("worker.session.watch", json!({})).await);
    }
    assert_eq!(code(a.result(ids[64]).await), "too_many_requests");
    a.cancel(ids[0]).await;
    a.call("worker.info", json!({})).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_job() {
    let w = World::started(&[]).await;
    let mut a = w.app().await;
    let run = a.call("worker.run.start_job", json!({ "folder": w.project(), "command": "pwd; env; exit 4" })).await;
    assert!(run["terminal"] == false && run["state"]["state"] == "running" && run["title"] == "pwd; env; exit 4", "{run}");
    let id = run["id"].as_str().unwrap();
    let (out, state) = a.output(id, 0, None).await;
    assert_eq!(out.lines().next(), Some(&*w.project()));
    assert!(out.contains("KEPT=kept"));
    assert!(!out.contains("TWODB_SECRET"), "{out}");
    assert_eq!((&state["state"], &state["code"]), (&json!("ended"), &json!(4)));
    assert_eq!(a.call("worker.run.list", json!({})).await[0]["state"], state);
    assert_eq!(a.call("worker.run.list", json!({ "session": "none" })).await, json!([]));
    a.call("worker.run.remove", json!({ "run": id })).await;
    assert_eq!(a.call("worker.run.list", json!({})).await, json!([]));
    for m in ["watch", "stop", "remove", "write", "resize"] {
        let r = a.try_call(&format!("worker.run.{m}"), json!({ "run": id, "text": "", "columns": 1, "rows": 1 })).await;
        assert_eq!(code(r), "worker.missing", "{m}");
    }
    let start = async |a: &mut world::App, p: Value| code(a.try_call("worker.run.start_job", p).await);
    assert_eq!(start(&mut a, json!({ "folder": w.project(), "command": " " })).await, "worker.wrong");
    assert_eq!(start(&mut a, json!({ "folder": "project", "command": "ls" })).await, "worker.path_wrong");
    assert_eq!(start(&mut a, json!({ "folder": "/no/such", "command": "ls" })).await, "worker.wrong");
    assert_eq!(start(&mut a, json!({ "folder": w.project(), "command": "ls", "session": "none" })).await, "worker.session_missing");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_terminal_for_two_apps() {
    let w = World::started(&[]).await;
    let (mut a, mut b) = (w.app().await, w.app().await);
    let run = a.call("worker.run.open_terminal", json!({ "folder": w.project(), "columns": 90, "rows": 20 })).await;
    let id = run["id"].as_str().unwrap();
    let watching = b.ask("worker.run.watch", json!({ "run": id })).await;
    assert_eq!(b.piece(watching).await.unwrap(), json!({ "kind": "size", "columns": 90, "rows": 20 }));
    // Sent letter by letter without waiting for a reply: the order stays.
    let text = "echo the quick brown fox jumps over $((40+2)) lazy dogs\n";
    for c in text.chars() {
        a.ask("worker.run.write", json!({ "run": id, "text": c.to_string() })).await;
    }
    a.output(id, 0, Some("the quick brown fox jumps over 42 lazy dogs")).await;
    a.call("worker.run.resize", json!({ "run": id, "columns": 100, "rows": 30 })).await;
    loop {
        let p = b.piece(watching).await.unwrap();
        if p["kind"] == "size" {
            assert_eq!(p["columns"], 100);
            break;
        }
    }
    b.call("worker.run.write", json!({ "run": id, "text": "stty size\n" })).await;
    a.output(id, 0, Some("30 100")).await;
    a.call("worker.run.stop", json!({ "run": id })).await;
    assert_eq!(a.call("worker.run.list", json!({})).await[0]["state"]["state"], "ended");
}

/// The worker is ended by force and in order, and its program is replaced.
#[tokio::test(flavor = "multi_thread")]
async fn a_job_survives_the_end_and_an_update_of_the_worker() {
    let mut w = World::started(&[]).await;
    let mut a = w.app().await;
    let run = a.call("worker.run.start_job", json!({ "folder": w.project(), "command": "i=0; while [ $i -lt 400 ]; do echo line $i; i=$((i+1)); sleep 0.01; done" })).await;
    let id = run["id"].as_str().unwrap().to_owned();
    let mut all = a.output(&id, 0, Some("line 20\n")).await.0;
    w.stop("-KILL").await;
    w.start().await;
    // A new address, a new connection, and it goes on where this app was.
    let mut a = w.app().await;
    assert_eq!(a.call("worker.run.list", json!({})).await[0]["state"]["state"], "running");
    all += &a.output(&id, all.len(), Some("line 60\n")).await.0;
    assert_eq!(w.stop("-TERM").await, Some(0));
    assert_eq!(a.any_end().await, Some((1001, "server.stopping".into())));
    let bin = w.path("bin/twodb-worker");
    fs::rename(&bin, w.path("bin/old")).unwrap();
    // A new file, as after an update.
    assert!(std::process::Command::new("cp").args([w.path("bin/old"), bin]).status().unwrap().success());
    w.start().await;
    let (rest, state) = w.app().await.output(&id, all.len(), None).await;
    all += &rest;
    assert_eq!(all, (0..400).map(|i| format!("line {i}\n")).collect::<String>());
    assert_eq!(state["code"], 0);
}

/// A Mac starts it with 256, which is not enough for everything it does.
#[tokio::test(flavor = "multi_thread")]
async fn many_files_can_be_open() {
    let mut w = World::new(&[]);
    let plain = w.command(&["serve", "--listen", "127.0.0.1:0"]);
    let mut c = std::process::Command::new("sh");
    c.args(["-c", "ulimit -S -n 256; exec \"$0\" \"$@\""]).arg(plain.get_program()).args(plain.get_args()).env_clear().current_dir(w.path("home"));
    c.envs(plain.get_envs().filter_map(|(k, v)| Some((k, v?))));
    w.start_as(c).await;
    let mut a = w.app().await;
    let run = a.call("worker.run.start_job", json!({ "folder": w.project(), "command": "ulimit -n" })).await;
    let (out, _) = a.output(run["id"].as_str().unwrap(), 0, None).await;
    assert!(out.trim().parse::<u64>().unwrap() > 1000, "{out}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_lost_connection_stops_nothing_that_was_started() {
    let w = World::started(&[]).await;
    let mut a = w.app().await;
    let slow = a.call("worker.run.start_job", json!({ "folder": w.project(), "command": "trap '' TERM; echo ready; while :; do sleep 0.1; done" })).await;
    a.output(slow["id"].as_str().unwrap(), 0, Some("ready")).await;
    // Takes 3 seconds, as it does not listen. The app goes at once.
    a.ask("worker.run.remove", json!({ "run": slow["id"] })).await;
    a.call("worker.info", json!({})).await;
    drop(a);
    let mut b = w.app().await;
    for _ in 0..100 {
        if b.call("worker.run.list", json!({})).await == json!([]) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("it was not removed");
}

#[tokio::test(flavor = "multi_thread")]
async fn without_commands_nothing_is_started() {
    let mut w = World::started(&["--no-commands"]).await;
    let mut a = w.app().await;
    assert_eq!(a.call("worker.info", json!({})).await["commands"], false);
    let mine = json!({ "folder": w.project(), "command": "touch done", "columns": 80, "rows": 24, "run": "x", "text": "x" });
    for m in ["start_job", "open_terminal"] {
        assert_eq!(code(a.try_call(&format!("worker.run.{m}"), mine.clone()).await), "worker.commands_off", "{m}");
    }
    assert_eq!(a.call("worker.run.list", json!({})).await, json!([]));
    assert_eq!(code(a.try_call("worker.run.write", mine).await), "worker.missing");
    assert_eq!(fs::read_dir(w.path("project")).unwrap().count(), 0);
    // Only the worker itself.
    assert_eq!(processes(w.dir.path()).len(), 1);
    assert!(!w.path("data/holder").exists());
    drop(a);
    assert_eq!(w.stop("-INT").await, Some(0));
    // The settings can only take it away, never give it back.
    fs::write(w.path("settings.json"), r#"{ "commands": true }"#).unwrap();
    let file = w.path("settings.json");
    w = w.with(&["--no-commands", "--config", file.to_str().unwrap()]);
    w.start().await;
    assert_eq!(w.app().await.call("worker.info", json!({})).await["commands"], false);
}

#[tokio::test(flavor = "multi_thread")]
async fn one_worker_for_each_folder_and_only_on_this_machine() {
    let w = World::started(&[]).await;
    let fails = |args: &[&str]| {
        let out = w.command(args).output().unwrap();
        assert_eq!(out.status.code(), Some(1));
        String::from_utf8(out.stderr).unwrap()
    };
    assert!(fails(&["--listen", "127.0.0.1:0"]).contains("Another worker uses"));
    assert!(fails(&["--dance"]).contains("--help"));
    // The first one was not disturbed.
    w.app().await.call("worker.info", json!({})).await;
    // Kept for examples, so no machine has it: also if this check were missing, nobody outside could connect.
    let out = World::new(&[]).command(&["--listen", "192.0.2.1:0"]).output().unwrap();
    let why = String::from_utf8(out.stderr).unwrap();
    assert!(!out.status.success() && why.contains("other machines"), "{why}");
}

#[tokio::test(flavor = "multi_thread")]
async fn its_id_stays() {
    let mut w = World::started(&[]).await;
    let first = w.app().await.call("worker.info", json!({})).await;
    w.stop("-TERM").await;
    w.start().await;
    assert_eq!(w.app().await.call("worker.info", json!({})).await, first);
}

pub fn git(w: &World, args: &[&str]) -> String {
    let mut c = std::process::Command::new("git");
    c.args(args).current_dir(w.path("project")).env_clear().env("PATH", std::env::var("PATH").unwrap()).env("HOME", w.path("home"));
    let out = c.output().unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8(out.stdout).unwrap().trim().into()
}
/// A repository with one commit and one change. Nothing of the user is read, as `HOME` is ours.
pub fn repository(w: &World) {
    fs::write(w.path("home/.gitconfig"), "[user]\nname = Test\nemail = test@example.com\n").unwrap();
    git(w, &["init", "-q", "-b", "main"]);
    fs::write(w.path("project/a.txt"), "one\ntwo\n").unwrap();
    git(w, &["add", "."]);
    git(w, &["commit", "-q", "-m", "First"]);
    fs::write(w.path("project/a.txt"), "one\nTWO\n").unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn files_and_git() {
    let w = World::started(&[]).await;
    repository(&w);
    let mut a = w.app().await;
    let folder = w.project();
    a.call("worker.folder.add", json!({ "path": folder })).await;
    assert_eq!(a.call("worker.folder.list", json!({})).await[0]["path"], folder);
    assert_eq!(a.call("worker.files.read", json!({ "folder": folder, "path": "a.txt" })).await["text"], "one\nTWO\n");
    assert_eq!(a.call("worker.compose.find", json!({ "folder": folder, "text": "a.t" })).await["files"][0]["path"], "a.txt");
    assert_eq!(a.call("worker.git.changes", json!({ "folder": folder })).await["files"][0]["state"], "changed");
    let point = a.call("worker.checkpoint.add", json!({ "folder": folder, "about": "Mine" })).await;
    fs::write(w.path("project/a.txt"), "broken").unwrap();
    let preview = a.call("worker.checkpoint.preview", json!({ "folder": folder, "id": point["id"] })).await;
    assert_eq!((&preview["files"][0]["path"], &preview["sessions"]), (&json!("a.txt"), &json!([])));
    a.call("worker.checkpoint.restore", json!({ "folder": folder, "id": point["id"] })).await;
    assert_eq!(fs::read_to_string(w.path("project/a.txt")).unwrap(), "one\nTWO\n");
    // 20 MB as Base64 is the largest message.
    let big = "QUJD".repeat(20_000_000 / 3);
    assert!(a.call("worker.files.upload", json!({ "name": "big.bin", "kind": "application/octet-stream", "data": big })).await.is_string());
}

/// The app goes while a hook of the repository still runs.
#[tokio::test(flavor = "multi_thread")]
async fn a_commit_is_finished_without_the_app() {
    let w = World::started(&[]).await;
    repository(&w);
    let hook = w.path("project/.git/hooks/pre-commit");
    fs::create_dir_all(hook.parent().unwrap()).unwrap();
    fs::write(&hook, "#!/bin/sh\ntouch \"$HOME/hook\"\nsleep 1.5\n").unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    let mut a = w.app().await;
    a.ask("worker.git.commit", json!({ "folder": w.project(), "files": ["a.txt"], "message": "Second" })).await;
    while !w.path("home/hook").exists() {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    drop(a);
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(git(&w, &["log", "--format=%s"]), "First");
    let mut b = w.app().await;
    for _ in 0..100 {
        if git(&w, &["log", "--format=%s"]) == "Second\nFirst" {
            return assert_eq!(b.call("worker.git.changes", json!({ "folder": w.project() })).await["files"], json!([]));
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("there is no commit");
}

#[tokio::test(flavor = "multi_thread")]
async fn without_commands_git_is_only_read() {
    let w = World::started(&["--no-commands"]).await;
    repository(&w);
    let mut a = w.app().await;
    let folder = w.project();
    assert_eq!(a.call("worker.git.changes", json!({ "folder": folder })).await["files"][0]["path"], "a.txt");
    assert_eq!(code(a.try_call("worker.git.commit", json!({ "folder": folder, "files": ["a.txt"], "message": "x" })).await), "worker.commands_off");
    assert_eq!(code(a.try_call("worker.git.push", json!({ "folder": folder })).await), "worker.commands_off");
    assert_eq!(git(&w, &["log", "--format=%s"]), "First");
}
