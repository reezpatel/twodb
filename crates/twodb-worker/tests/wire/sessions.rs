//! With a real `decode-acp` and a model on this machine: what the parts do for each other.
use crate::{
    code, git, repository,
    world::{App, Model, World},
};
use serde_json::{Value, json};
use std::{fs, time::Duration};

async fn started(more: Value) -> (World, Model) {
    let model = Model::start().await;
    let w = World::new(&[]);
    let mut settings = json!({ "decode": { "address": model.address, "key": "sk-test", "model": "test" } });
    settings.as_object_mut().unwrap().extend(more.as_object().cloned().unwrap_or_default());
    fs::write(w.path("settings.json"), settings.to_string().replace("PROJECT", &w.project())).unwrap();
    let file = w.path("settings.json");
    let mut w = w.with(&["--config", file.to_str().unwrap()]);
    w.start().await;
    (w, model)
}
pub async fn session(a: &mut App, w: &World) -> String {
    a.call("worker.session.create", json!({ "agent": "decode", "folder": w.project() })).await["id"].as_str().unwrap().into()
}
pub async fn prompt(a: &mut App, session: &str, id: &str, parts: Value) {
    a.call("worker.session.prompt", json!({ "session": session, "id": id, "parts": parts })).await;
}
pub fn text(t: &str) -> Value {
    json!([{ "type": "text", "text": t }])
}
/// Entries after this number until one fits. Checks that no number is missing or double.
pub async fn log(a: &mut App, session: &str, after: u64, until: impl Fn(&Value) -> bool) -> Vec<Value> {
    let id = a.ask("worker.session.open", json!({ "session": session, "after": after })).await;
    let mut all: Vec<Value> = vec![];
    loop {
        let p = a.piece(id).await.expect("the session is open");
        for e in p["entries"].as_array().into_iter().flatten() {
            assert_eq!(e["n"], after + all.len() as u64 + 1, "a number is missing or double");
            all.push(e.clone());
            if until(&e["item"]) {
                a.cancel(id).await;
                return all;
            }
        }
    }
}
pub fn over(i: &Value) -> bool {
    i["type"] == "end"
}
pub fn said(all: &[Value]) -> String {
    all.iter().filter(|e| e["item"]["type"] == "text").filter_map(|e| e["item"]["text"].as_str()).collect()
}
async fn info(a: &mut App, session: &str) -> Value {
    let all = a.call("worker.session.list", json!({})).await;
    all.as_array().unwrap().iter().find(|s| s["id"] == session).cloned().unwrap_or_default()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_message_and_who_wrote_it() {
    let (w, model) = started(json!({})).await;
    repository(&w);
    let mut a = w.connect(&[]).await.unwrap();
    a.call("worker.sign_in", json!({ "key": w.key(), "device": "Phone" })).await;
    let s = session(&mut a, &w).await;
    // The folder is in the list from now on.
    assert_eq!(a.call("worker.folder.list", json!({})).await[0]["path"], w.project());
    let upload = a.call("worker.files.upload", json!({ "name": "note.txt", "kind": "text/plain", "data": "c2VjcmV0IG5vdGU=" })).await;
    let parts = json!([
        { "type": "text", "text": "Look at this." }, { "type": "file", "path": "a.txt", "lines": [2, 2] }, { "type": "diff" },
        { "type": "upload", "id": upload, "name": "note.txt", "kind": "text/plain" }, { "type": "text", "text": "\nsay Hello there" }
    ]);
    prompt(&mut a, &s, "p1", parts).await;
    let all = log(&mut a, &s, 0, over).await;
    assert_eq!(said(&all), "Hello there");
    let first = all.iter().find(|e| e["item"]["type"] == "user").unwrap();
    assert_eq!(first["item"]["from"], json!({ "from": "person", "device": "Phone" }));
    // The line, the diff and the uploaded file reached the model.
    let asked = model.asked();
    assert!(asked.contains("TWO") && asked.contains("-two") && asked.contains("note.txt"), "{asked}");
    // The state before the message was saved, and the repository looks as before.
    let points = a.call("worker.checkpoint.list", json!({ "folder": w.project() })).await;
    assert_eq!(points.as_array().unwrap().len(), 1, "{points}");
    assert_eq!(git(&w, &["log", "--format=%s"]), "First");
    // Whose work would be undone.
    let preview = a.call("worker.checkpoint.preview", json!({ "folder": w.project(), "id": points[0]["id"] })).await;
    assert_eq!(preview["sessions"], json!([s]));
    // Its files go with it.
    let uploads = || fs::read_dir(w.path("data/folders/uploads")).unwrap().count();
    assert!(uploads() > 0);
    a.call("worker.session.delete", json!({ "session": s })).await;
    assert_eq!(uploads(), 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn only_in_the_folder_of_the_settings() {
    let (w, _model) = started(json!({ "root": "PROJECT" })).await;
    let mut a = w.app().await;
    session(&mut a, &w).await;
    std::os::unix::fs::symlink(w.path("home"), w.path("project/link")).unwrap();
    for folder in [w.path("home"), w.path("project/link"), w.path("project/../home"), w.path("project-x")] {
        let p = json!({ "folder": folder, "path": folder, "agent": "decode", "command": "touch done", "columns": 80, "rows": 24 });
        for m in ["run.start_job", "run.open_terminal", "session.create", "folder.add"] {
            assert_eq!(code(a.try_call(&format!("worker.{m}"), p.clone()).await), "worker.path_wrong", "{m} {folder:?}");
        }
    }
    assert!(!w.path("home/done").exists());
    let run = a.call("worker.run.start_job", json!({ "folder": w.project(), "command": "echo in" })).await;
    assert_eq!(a.output(run["id"].as_str().unwrap(), 0, None).await.0, "in\n");
}

/// Two apps, one of which comes and goes all the time, and the worker ends in the middle.
#[tokio::test(flavor = "multi_thread")]
async fn comes_back_without_a_gap() {
    let (mut w, _model) = started(json!({})).await;
    let (mut a, mut b) = (w.app().await, w.app().await);
    let s = session(&mut a, &w).await;
    prompt(&mut a, &s, "p1", text("slow 60")).await;
    let wanted: String = (0..60).map(|i| format!("{i} ")).collect();
    let mut kept: Vec<Value> = vec![];
    // Until the end of the first message, with a new connection for each entry.
    while !kept.iter().any(|e| over(&e["item"])) {
        let mut c = w.app().await;
        let n = kept.len() as u64;
        kept.push(log(&mut c, &s, n, |_| true).await.remove(0));
    }
    assert_eq!(said(&kept).trim(), wanted.trim());
    assert_eq!(log(&mut b, &s, 0, over).await, kept);
    // The same message once more counts once.
    prompt(&mut b, &s, "p1", text("slow 60")).await;
    prompt(&mut a, &s, "p2", text("say Second")).await;
    let n = kept.len() as u64;
    kept.extend(log(&mut a, &s, n, over).await);
    assert!(said(&kept).ends_with("Second"));
    w.stop("-KILL").await;
    w.start().await;
    let mut a = w.app().await;
    prompt(&mut a, &s, "p2", text("say Second")).await;
    prompt(&mut a, &s, "p3", text("say Third")).await;
    let n = kept.len() as u64;
    let last = log(&mut a, &s, n, over).await;
    kept.extend(last);
    assert!(said(&kept).ends_with("SecondThird"), "{}", said(&kept));
    assert_eq!(kept.iter().filter(|e| e["item"]["type"] == "user").count(), 3);
}

#[tokio::test(flavor = "multi_thread")]
async fn jobs_of_a_session() {
    let (w, model) = started(json!({})).await;
    let mut a = w.app().await;
    let (s, other) = (session(&mut a, &w).await, session(&mut a, &w).await);
    let job = async |a: &mut App, s: &str, command: &str| a.call("worker.run.start_job", json!({ "session": s, "folder": w.project(), "command": command })).await["id"].clone();
    let first = job(&mut a, &s, "read x; echo the job said $x").await;
    let theirs = job(&mut a, &other, "sleep 100").await;
    let jobs = async |a: &mut App, s: &str, n: u32| {
        for _ in 0..200 {
            if info(a, s).await["jobs"] == n {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("not {n}: {}", info(a, s).await);
    };
    jobs(&mut a, &s, 1).await;
    // The agent is woken when the job ends, and gets the end of its output.
    let when = json!({ "kind": "job", "job": first });
    a.call("worker.session.poke", json!({ "session": s, "prompt": "say It is over", "when": when, "times": 1 })).await;
    a.call("worker.run.write", json!({ "run": first, "text": "yes\n" })).await;
    let all = log(&mut a, &s, 0, over).await;
    assert!(said(&all).contains("It is over"));
    assert!(model.requests.lock().unwrap().iter().any(|r| r.to_string().contains("the job said yes")));
    jobs(&mut a, &s, 0).await;
    // Archiving ends jobs and keeps them, deleting removes them. Those of others go on.
    let second = job(&mut a, &s, "sleep 100").await;
    jobs(&mut a, &s, 1).await;
    a.call("worker.session.archive", json!({ "session": s, "archived": true })).await;
    let mine = a.call("worker.run.list", json!({ "session": s })).await;
    assert!(mine.as_array().unwrap().iter().any(|r| r["id"] == second && r["state"]["state"] == "ended"), "{mine}");
    a.call("worker.session.delete", json!({ "session": s })).await;
    assert_eq!(a.call("worker.run.list", json!({ "session": s })).await, json!([]));
    let left = a.call("worker.run.list", json!({})).await;
    assert!(left.as_array().unwrap().len() == 1 && left[0]["id"] == theirs && left[0]["state"]["state"] == "running", "{left}");
}

#[tokio::test(flavor = "multi_thread")]
async fn restoring_waits_for_no_agent() {
    let (w, _model) = started(json!({})).await;
    repository(&w);
    let mut a = w.app().await;
    let s = session(&mut a, &w).await;
    let point = a.call("worker.checkpoint.add", json!({ "folder": w.project(), "about": "Mine" })).await;
    prompt(&mut a, &s, "p1", text("run touch started; sleep 30")).await;
    while !w.path("project/started").exists() {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let e = a.try_call("worker.checkpoint.restore", json!({ "folder": w.project(), "id": point["id"] })).await.unwrap_err();
    assert_eq!((&e["code"], &e["data"]["sessions"]), (&json!("worker.folder_busy"), &json!([s])));
    a.call("worker.session.cancel", json!({ "session": s })).await;
    log(&mut a, &s, 0, over).await;
    a.call("worker.checkpoint.restore", json!({ "folder": w.project(), "id": point["id"] })).await;
    assert!(!w.path("project/started").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn agents_get_nothing_of_the_worker() {
    let (w, _model) = started(json!({ "hide": ["KEPT"] })).await;
    let mut a = w.app().await;
    let s = session(&mut a, &w).await;
    prompt(&mut a, &s, "p1", text("run env > env.txt")).await;
    log(&mut a, &s, 0, over).await;
    let env = fs::read_to_string(w.path("project/env.txt")).unwrap();
    assert!(env.contains("PATH=") && !env.contains("TWODB_SECRET") && !env.contains("KEPT="), "{env}");
    // Nor do jobs.
    let run = a.call("worker.run.start_job", json!({ "folder": w.project(), "command": "env" })).await;
    assert!(!a.output(run["id"].as_str().unwrap(), 0, None).await.0.contains("KEPT="));
}

#[tokio::test(flavor = "multi_thread")]
async fn new_settings_count_without_a_restart() {
    let (w, _model) = started(json!({})).await;
    let mut a = w.app().await;
    let agents = async |a: &mut App| a.call("worker.agent.list", json!({})).await.as_array().unwrap().iter().map(|a| a["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
    assert!(!agents(&mut a).await.contains(&"other".into()));
    fs::write(w.path("settings.json"), "{ broken").unwrap();
    tokio::time::sleep(Duration::from_secs(6)).await;
    assert!(agents(&mut a).await.contains(&"decode".into()));
    fs::write(w.path("settings.json"), r#"{ "agents": [{ "id": "other", "command": "no-such-program" }] }"#).unwrap();
    for _ in 0..100 {
        if agents(&mut a).await.contains(&"other".into()) {
            assert_eq!(code(a.try_call("worker.session.create", json!({ "agent": "other", "folder": w.project() })).await), "worker.agent_not_ready");
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("the settings were not read");
}

#[tokio::test(flavor = "multi_thread")]
async fn pull_requests_of_a_session() {
    let (w, _model) = started(json!({})).await;
    let mut a = w.app().await;
    let s = session(&mut a, &w).await;
    let url = "https://github.com/some/thing/pull/3";
    let link = |url: &str, linked: bool| json!({ "session": s, "url": url, "linked": linked });
    a.call("worker.git.link_pull_request", link(url, true)).await;
    assert_eq!(code(a.try_call("worker.git.link_pull_request", link("https://example.com/", true)).await), "worker.wrong");
    a.call("worker.git.link_pull_request", link(url, false)).await;
    assert_eq!(a.call("worker.git.pull_requests", json!({ "session": s })).await, json!([]));
}
