//! MCP servers as real programs and over HTTP.
mod common;
use agent_core::{Output, Tool, ToolCx};
use agent_tools::{ToolSettings, Tools};
use common::{mcp, *};
use decode_acp::mcp::{self as own, Rules, Servers, config};
use serde_json::{Map, Value, json};
use std::{fs, path::PathBuf, sync::{Arc, Mutex}, time::{Duration, Instant}};
use tokio_util::sync::CancellationToken;

#[test]
fn child() {
    mcp::child();
}

struct Bench {
    temp: tempfile::TempDir,
    rules: Rules,
    servers: Servers,
    notes: Vec<String>,
    cancel: CancellationToken,
    progress: Arc<Mutex<String>>,
}
impl Bench {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let folder = temp.path().canonicalize().unwrap();
        let tools = Tools::new(ToolSettings::new(&folder, folder.join("outputs"))).unwrap();
        let rules = Rules { holder: PROGRAM.into(), folder, programs: true, private: true, near: vec![], tools };
        Bench { temp, rules, servers: Servers::default(), notes: vec![], cancel: CancellationToken::new(), progress: Arc::default() }
    }
    async fn start(&mut self, all: &[(&str, Value)]) {
        let all: Map<String, Value> = all.iter().map(|(n, v)| (n.to_string(), v.clone())).collect();
        let servers = config::servers(&all, "x", Some(&|_| None), &mut self.notes);
        self.servers = own::start(servers, self.rules.clone(), &mut self.notes).await;
    }
    async fn roles(&mut self, roles: &[&str]) {
        let dir = self.temp.path().to_owned();
        let all: Vec<_> = roles.iter().map(|r| (*r, mcp::entry(r, &dir))).collect();
        self.start(&all).await;
    }
    fn tool(&self, name: &str) -> Arc<dyn Tool> {
        self.servers.tools.iter().find(|t| t.info().name == name).unwrap_or_else(|| panic!("{name}: {:?}", self.notes)).clone()
    }
    async fn run(&self, name: &str, input: Value) -> Output {
        let shown = self.progress.clone();
        let progress = Arc::new(move |s: String| shown.lock().unwrap().push_str(&s));
        let cx = ToolCx { session: "s".into(), call: "c".into(), cancel: self.cancel.clone(), progress };
        tokio::time::timeout(Duration::from_secs(20), self.tool(name).run(cx, input)).await.expect("it hangs")
    }
    fn note(&self, role: &str) -> String {
        fs::read_to_string(self.temp.path().join(role)).unwrap_or_default()
    }
    fn has_ended(&self, role: &str) {
        for pid in self.note(role).lines().filter_map(|l| l.strip_prefix("start ")) {
            wait_for(|| (!runs(pid)).then_some(()));
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn results_of_all_kinds() {
    let mut b = Bench::new();
    b.roles(&["good"]).await;
    assert_eq!((b.notes.len(), b.servers.tools.len()), (0, 8), "{:?}", b.notes);
    assert_eq!(b.servers.about, [("good".to_string(), "Use `echo` for everything.".to_string())]);
    // `readOnlyHint` does not count.
    assert!(b.servers.tools.iter().all(|t| !t.reads_only()));
    assert_eq!(b.run("mcp__good__echo", json!({ "text": "hé" })).await, Output::text("hé"));
    assert_eq!(b.run("mcp__good__fail", json!({})).await, Output::failed("it did not work"));
    // A key does not come back in an error.
    assert_eq!(b.run("mcp__good__wrong", json!({})).await, Output::failed("no, [secret] is wrong"));
    let picture = b.run("mcp__good__picture", json!({})).await;
    assert_eq!((picture.images[0].kind.as_str(), picture.failed), ("image/png", false));
    let long = b.run("mcp__good__long", json!({})).await.text;
    assert!(long.chars().count() <= 20_000 && long.starts_with("line 1\n") && long.trim_end().ends_with("line 10000"));
    let file = long.split("All of it is in ").nth(1).unwrap().split(".]").next().unwrap();
    assert_eq!(fs::read_to_string(file).unwrap().lines().count(), 10_000);
    // The environment: its own, and ours.
    assert_eq!(b.run("mcp__good__env", json!({ "name": "TOKEN" })).await.text, "tok-1234567");
    assert_ne!(b.run("mcp__good__env", json!({ "name": "PATH" })).await.text, "not set");
    b.servers.close().await;
    assert!(b.note("good").ends_with("end\n"), "it was not ended kindly");
    let after = b.run("mcp__good__echo", json!({ "text": "x" })).await;
    assert!(after.failed && after.text.contains("session was closed"), "{after:?}");
    assert_eq!(b.note("good").matches("start").count(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn one_that_fails_does_not_hold_up_the_others() {
    let mut b = Bench::new();
    let dir = b.temp.path().to_owned();
    let start = Instant::now();
    let gone = json!({ "command": "no-such-program" });
    let refused = json!({ "url": "http://127.0.0.1:1/mcp", "headers": { "Authorization": "Bearer tok-1234567" } });
    let all = [("good", mcp::entry("good", &dir)), ("silent", mcp::entry("silent", &dir)), ("broken", mcp::entry("broken", &dir)), ("gone", gone), ("refused", refused)];
    b.start(&all).await;
    let took = start.elapsed();
    assert!((14..18).contains(&took.as_secs()), "{took:?}");
    assert_eq!((b.servers.tools.len(), b.notes.len()), (8, 4));
    let all = b.notes.join("\n");
    for part in ["`silent` is not used: it was not ready after 15 seconds", "cannot find my things, token [secret]", "no-such-program cannot be started", "`refused` is not used: it does not answer"] {
        assert!(all.contains(part), "{part}: {all}");
    }
    assert!(!all.contains("tok-1"));
    for role in ["silent", "broken"] {
        b.has_ended(role);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn progress_and_cancelling() {
    let mut b = Bench::new();
    b.roles(&["good"]).await;
    let (cancel, progress) = (b.cancel.clone(), b.progress.clone());
    let stop = async {
        while progress.lock().unwrap().is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        cancel.cancel();
    };
    let start = Instant::now();
    let (out, _) = tokio::join!(b.run("mcp__good__slow", json!({})), stop);
    assert!(out.failed && out.text.starts_with("Cancelled") && start.elapsed() < Duration::from_secs(5));
    assert_eq!(*b.progress.lock().unwrap(), "1/3 half way\n");
    let id = b.note("good").lines().find_map(|l| l.strip_prefix("slow ").map(str::to_owned)).unwrap();
    wait_for(|| b.note("good").contains(&format!("cancelled {id}")).then_some(()));
    // It still works.
    b.cancel = CancellationToken::new();
    assert!(!b.run("mcp__good__echo", json!({})).await.failed);
    assert_eq!(b.note("good").matches("start").count(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn started_again_after_it_ended() {
    let mut b = Bench::new();
    b.roles(&["good"]).await;
    let died = b.run("mcp__good__die", json!({})).await;
    assert!(died.failed && died.text.contains("not known whether it did something"), "{died:?}");
    assert_eq!(b.note("good").matches("start").count(), 1, "it is not asked again by itself");
    assert_eq!(b.run("mcp__good__echo", json!({ "text": "back" })).await.text, "back");
    assert_eq!(b.note("good").matches("start").count(), 2);
    // Several at once start only one.
    b.run("mcp__good__die", json!({})).await;
    let (x, y) = tokio::join!(b.run("mcp__good__echo", json!({ "text": "x" })), b.run("mcp__good__echo", json!({ "text": "y" })));
    assert_eq!((x.text.as_str(), y.text.as_str(), b.note("good").matches("start").count()), ("x", "y", 3));
    b.servers.close().await;
    b.has_ended("good");
}

#[tokio::test(flavor = "multi_thread")]
async fn nothing_is_left() {
    let mut b = Bench::new();
    b.roles(&["stubborn"]).await;
    let child = wait_for(|| Some(b.note("grandchild")).filter(|n| !n.is_empty()));
    assert!(runs(&child));
    let start = Instant::now();
    b.servers.close().await;
    assert!(start.elapsed() < Duration::from_secs(4), "{:?}", start.elapsed());
    b.has_ended("stubborn");
    // One that was killed is still in the list for a moment.
    wait_for(|| (!runs(&child)).then_some(()));
}

#[tokio::test(flavor = "multi_thread")]
async fn over_http() {
    let address = http(mcp::over_http) + "/mcp";
    let with = |url: &str, token: &str| json!({ "type": "http", "url": url, "headers": { "Authorization": format!("Bearer {token}") } });
    let mut b = Bench::new();
    b.start(&[("web", with(&address, "tok-1234567")), ("no", with(&address, "tok-7654321")), ("odd", with("ftp://x", "a"))]).await;
    assert_eq!((b.servers.tools.len(), b.notes.len()), (8, 2), "{:?}", b.notes);
    assert!(!b.notes.join("").contains("tok-7"));
    assert_eq!(b.run("mcp__web__echo", json!({ "text": "a" })).await.text, "a");
    // A redirect would take the key elsewhere.
    let to = address.clone();
    let away = http(move |_, s| reply(s, "307 Temporary Redirect", "text/plain", &format!("location: {to}\r\n"), ""));
    // Not into the private network, and no programs.
    b.start(&[("away", with(&away, "tok-1234567"))]).await;
    assert!(b.servers.tools.is_empty() && b.notes.len() == 3);
    b.rules.private = false;
    b.rules.programs = false;
    let local = address.replace("127.0.0.1", "localhost");
    b.start(&[("web", with(&address, "tok-1234567")), ("local", with(&local, "tok-1234567")), ("p", mcp::entry("good", &PathBuf::from(b.temp.path())))]).await;
    assert!(b.servers.tools.is_empty() && b.note("good").is_empty());
    assert!(b.notes[3..].iter().filter(|n| n.contains("private network")).count() == 2 && b.notes[3..].iter().any(|n| n.contains("commands are switched off")), "{:?}", b.notes);
}
