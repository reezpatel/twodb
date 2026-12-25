mod common;
use common::*;
use serde_json::json;
use std::{fs, path::Path, time::{Duration, Instant}};
use tokio_util::sync::CancellationToken;

/// The number a command wrote into a file.
async fn number(p: &Path) -> i32 {
    for _ in 0..200 {
        if let Some(n) = fs::read_to_string(p).ok().and_then(|s| s.trim().parse().ok()) {
            return n;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("{} was not written", p.display());
}
/// Also `true` for nobody's number. A zombie does not run.
fn gone(pid: i32) -> bool {
    let o = std::process::Command::new("ps").args(["-o", "stat=", "-p", &pid.to_string()]).output().unwrap();
    let state = String::from_utf8(o.stdout).unwrap();
    state.trim().is_empty() || state.trim().starts_with('Z')
}

#[tokio::test]
async fn runs() {
    let b = bench_with(|s| s.remove_env = vec!["CARGO_MANIFEST_DIR".into()]);
    b.put("sub/a", "");
    assert_eq!(b.ok("shell", json!({ "command": "echo out; echo err >&2; pwd" })).await, format!("out\nerr\n{}\n[Exit code 0.]", b.dir.display()));
    has(&b.ok("shell", json!({ "command": "ls", "folder": "sub" })).await, "a\n");
    assert_eq!(b.fails("shell", json!({ "command": "printf x; exit 3" })).await, "x\n[Exit code 3.]");
    assert_eq!(b.ok("shell", json!({ "command": "true" })).await, "[No output. Exit code 0.]");
    has(&b.fails("shell", json!({ "command": "kill -9 $$" })).await, "Ended by signal 9");
    has(&b.fails("shell", json!({ "command": "ls", "folder": "none" })).await, "no folder none");
    has(&b.fails("shell", json!({ "command": "ls", "folder": "sub/a" })).await, "no folder");
    // It gets no input, and does not take an option for a command.
    has(&b.ok("shell", json!({ "command": "cat; echo end" })).await, "end");
    has(&b.fails("shell", json!({ "command": "--version" })).await, "Exit code 127");
    has(&b.ok("shell", json!({ "command": "echo \"[$CARGO_MANIFEST_DIR]\"; printf 'a\\377b'" })).await, "[]\na\u{fffd}b\n");
    has(&b.fails("shell", json!({ "command": "echo a\0b" })).await, "could not be started");
}

#[tokio::test]
async fn long_output() {
    let b = bench();
    let text = b.ok("shell", json!({ "command": "seq 1 200000" })).await;
    assert!(text.starts_with("1\n2\n") && text.ends_with("\n200000\n[Exit code 0.]"));
    has(&text, "1288895 bytes");
    let path = text.split("All of it is in ").nth(1).unwrap().split(".]").next().unwrap();
    let all: String = (1..=200000).map(|n| format!("{n}\n")).collect();
    assert_eq!(fs::read_to_string(path).unwrap(), all);
    has(&b.ok("grep", json!({ "path": path, "pattern": "^123456$" })).await, ":123456:123456");
    // The same number of a call twice: nothing is overwritten.
    let text = b.ok("shell", json!({ "command": "seq 1 30000" })).await;
    lacks(&text, &format!("{path}.]"));
    // Too long for the model, but not for memory.
    let text = b.ok("shell", json!({ "command": "seq 1 5000" })).await;
    has(&text, "23893 bytes");
}

#[tokio::test(flavor = "multi_thread")]
async fn shows_output_while_it_runs() {
    let b = bench();
    let run = b.run("shell", json!({ "command": "echo first; while [ ! -e go ]; do sleep 0.02; done; echo second" }));
    let look = async {
        while b.progress.lock().unwrap().is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(b.progress.lock().unwrap().concat(), "first\n");
        b.put("go", "");
    };
    let (o, _) = tokio::join!(run, look);
    assert!(!o.failed);
    assert_eq!(b.progress.lock().unwrap().concat(), "first\nsecond\n");
}

#[tokio::test(flavor = "multi_thread")]
async fn time_over_stops_everything() {
    let b = bench();
    let start = Instant::now();
    let command = "echo begun; (trap '' TERM; bash -c 'trap \"\" TERM; sh -c \"echo \\$PPID\" > deep; while :; do sleep 0.2; done' & wait) & sleep 100";
    let text = b.fails("shell", json!({ "command": command, "timeout": 1 })).await;
    has(&text, "begun");
    has(&text, "not finished after 1 seconds");
    let took = start.elapsed();
    assert!(took >= Duration::from_secs(3) && took < Duration::from_secs(6), "asked first, then forced: {took:?}");
    assert!(gone(number(&b.dir.join("deep")).await));
}

#[tokio::test(flavor = "multi_thread")]
async fn asks_kindly_first() {
    let b = bench();
    let start = Instant::now();
    let command = "trap 'echo cleaned > done; exit 0' TERM; echo $$ > pid; while :; do sleep 0.05; done";
    let stop = async {
        number(&b.dir.join("pid")).await;
        b.cancel.cancel();
    };
    let (o, _) = tokio::join!(b.run("shell", json!({ "command": command })), stop);
    has(&o.text, "Cancelled");
    assert!(o.failed && start.elapsed() < Duration::from_secs(3));
    assert_eq!(b.get("done"), b"cleaned\n");
}

/// The result of a turn that was stopped is not wanted any more, but its programs have to end.
#[tokio::test(flavor = "multi_thread")]
async fn dropped() {
    let b = bench();
    let run = b.run("shell", json!({ "command": "sleep 100 & echo $! > pid; wait" }));
    let pid = tokio::select! {
        _ = run => panic!("it ended"),
        pid = async { number(&b.dir.join("pid")).await } => pid,
    };
    for _ in 0..200 {
        if gone(pid) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("it still runs");
}

#[tokio::test(flavor = "multi_thread")]
async fn background_does_not_hang() {
    let b = bench();
    let start = Instant::now();
    let text = b.ok("shell", json!({ "command": "sleep 100 & echo $! > pid; echo end" })).await;
    has(&text, "end\n[Exit code 0. Programs it left in the background were stopped.]");
    assert!(start.elapsed() < Duration::from_secs(4));
    assert!(gone(number(&b.dir.join("pid")).await));
    // Without our pipe it is stopped all the same.
    let text = b.ok("shell", json!({ "command": "sleep 100 >/dev/null 2>&1 & echo $! > pid2" })).await;
    has(&text, "were stopped");
    assert!(gone(number(&b.dir.join("pid2")).await));

    // Another group is not ours, so it is told, and does not hang.
    let start = Instant::now();
    let text = b.ok("shell", json!({ "command": "perl -e 'use POSIX; POSIX::setsid(); exec @ARGV' bash -c 'echo $$ > pid3; exec sleep 8' & while [ ! -s pid3 ]; do sleep 0.02; done" })).await;
    has(&text, "still runs, and was not stopped");
    assert!(start.elapsed() < Duration::from_secs(4));
    assert!(!gone(number(&b.dir.join("pid3")).await));
}

/// Programs that belong to somebody else are never touched.
#[tokio::test(flavor = "multi_thread")]
async fn leaves_others_alone() {
    let b = bench();
    let mut other = std::process::Command::new("sleep").arg("60").spawn().unwrap();
    b.fails("shell", json!({ "command": "sleep 100 & sleep 100", "timeout": 1 })).await;
    b.ok("shell", json!({ "command": "sleep 100 & true" })).await;
    let runs = other.try_wait().unwrap().is_none();
    other.kill().unwrap();
    other.wait().unwrap();
    assert!(runs);
}

#[tokio::test(flavor = "multi_thread")]
async fn endless_output() {
    let b = bench();
    let text = b.fails("shell", json!({ "command": "yes", "timeout": 1 })).await;
    has(&text, "a part was left out");
    has(&text, "not finished");
    let shown: usize = b.progress.lock().unwrap().iter().map(String::len).sum();
    assert!(shown < 2_000_000, "screens get only a part: {shown}");
    let size: u64 = fs::read_dir(b.outputs.join("s")).unwrap().map(|f| f.unwrap().metadata().unwrap().len()).sum();
    assert!(size <= 200_000_000);
}

#[tokio::test]
async fn switched_off() {
    let b = bench_with(|s| s.commands = false);
    for input in [json!({ "command": "touch made" }), json!({})] {
        assert_eq!(b.fails("shell", input).await, "Commands are switched off here. Nothing was run.");
    }
    assert!(!b.dir.join("made").exists());
    assert!(b.tools.conditions().is_none());
    use agent_core::Conditions;
    assert_eq!(b.tools.command("s", "touch made", CancellationToken::new()).await, None);
    assert!(!b.dir.join("made").exists());
    let shell = b.tools.all().into_iter().map(|t| t.info()).find(|i| i.name == "shell").unwrap();
    has(&shell.description, "switched off");
}

#[tokio::test(flavor = "multi_thread")]
async fn conditions() {
    let b = bench();
    let c = b.tools.conditions().unwrap();
    let new = CancellationToken::new;
    assert_eq!(c.command("s", "echo no; test -e ready", new()).await, None);
    b.put("ready", "");
    assert_eq!(c.command("s", "echo yes; test -e ready", new()).await.unwrap().output, "yes\n");
    let long = c.command("s", "seq 1 100000", new()).await.unwrap().output;
    assert!(long.ends_with("\n100000\n") && long.chars().count() <= 4000);
    assert_eq!(c.job("s", "1", new()).await, None);
    let cancel = new();
    let stop = async {
        let pid = number(&b.dir.join("pid")).await;
        cancel.cancel();
        pid
    };
    let (out, pid) = tokio::join!(c.command("s", "echo $$ > pid; sleep 100", cancel.clone()), stop);
    assert!(out.is_none() && gone(pid));
}

/// For results of tools from elsewhere, e.g. of an MCP server.
#[tokio::test]
async fn long_results_of_others_are_saved() {
    let b = bench();
    assert_eq!(b.tools.shorten("s", "c", "ä".repeat(20_000)).await, "ä".repeat(20_000));
    let long: String = (0..5000).map(|n| format!("zeile {n} ä\n")).collect();
    let short = b.tools.shorten("s/1", "c", long.clone()).await;
    assert!(short.chars().count() <= 20_000 && short.starts_with("zeile 0 ä\n") && short.ends_with("zeile 4999 ä\n"));
    let file = short.split("All of it is in ").nth(1).unwrap().split(".]").next().unwrap();
    assert!(std::path::Path::new(file).starts_with(agent_tools::Tools::outputs_of(&b.outputs, "s/1")));
    assert_eq!(std::fs::read_to_string(file).unwrap(), long);
}
