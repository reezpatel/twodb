//! `inside_only`: nothing outside of the folder can be read or changed.
mod common;
use common::*;
use rustix::fs::{CWD, RenameFlags, renameat_with};
use serde_json::json;
use std::{fs, os::unix::fs::symlink, sync::{Arc, atomic::{AtomicBool, Ordering}}};

fn locked() -> Bench {
    let b = bench_with(|s| {
        s.inside_only = true;
        s.commands = false;
        s.private_addresses = false;
    });
    fs::create_dir_all(b.top().join("outside/sub")).unwrap();
    fs::write(b.top().join("outside/secret"), "SECRET").unwrap();
    b
}

#[tokio::test]
async fn nothing_leads_out() {
    let b = locked();
    let out = b.top().join("outside");
    b.put("in/a", "inside");
    symlink("../../outside", b.dir.join("in/far")).unwrap();
    symlink(&out, b.dir.join("full")).unwrap();
    symlink("../outside/secret", b.dir.join("file")).unwrap();
    symlink("../outside/new", b.dir.join("dangling")).unwrap();
    symlink("full", b.dir.join("twice")).unwrap();
    symlink("in/a", b.dir.join("good")).unwrap();
    symlink("../good", b.dir.join("in/up")).unwrap();
    has(&b.ok("grep", json!({ "pattern": "insi" })).await, "in/a:1:inside");

    let secret = out.join("secret");
    let ways = ["../outside/secret", "in/../../outside/secret", "in/far/secret", "full/secret", "file", "twice/secret", secret.to_str().unwrap(),
        "/etc/passwd", "~/.bashrc", "in/far/../../project/../outside/secret"];
    for p in ways {
        for (tool, input) in [
            ("read", json!({ "path": p })),
            ("grep", json!({ "path": p, "pattern": "SECRET" })),
            ("write", json!({ "path": p, "content": "x" })),
            ("edit", json!({ "path": p, "edits": [{ "old": "SECRET", "new": "x" }] })),
        ] {
            let text = b.fails(tool, input).await;
            has(&text, "Only files inside of it can be used here");
        }
    }
    for p in ["..", "full", "in/far", "/", "in/far/sub", "twice"] {
        has(&b.fails("list", json!({ "path": p })).await, "Only files inside");
        has(&b.fails("glob", json!({ "path": p, "pattern": "*" })).await, "Only files inside");
        has(&b.fails("grep", json!({ "path": p, "pattern": "SECRET" })).await, "Only files inside");
        has(&b.fails("write", json!({ "path": format!("{p}/new/file"), "content": "x" })).await, "Only files inside");
    }
    has(&b.fails("write", json!({ "path": "dangling", "content": "x" })).await, "Only files inside");
    assert_eq!(fs::read_to_string(&secret).unwrap(), "SECRET");
    assert_eq!(fs::read_dir(&out).unwrap().count(), 2, "nothing new outside");

    // Searching does not follow links either.
    for text in [b.ok("grep", json!({ "pattern": "SECRET", "all": true })).await, b.ok("glob", json!({ "pattern": "**/secret", "all": true })).await] {
        has(&text, "Nothing found");
        lacks(&text, "could not be");
    }
    // What stays inside works, also with links and full paths.
    for p in ["in/a", "good", "in/up", "in/../in/a", b.dir.join("in/a").to_str().unwrap()] {
        has(&b.ok("read", json!({ "path": p })).await, "inside");
    }
    b.ok("write", json!({ "path": "in/up", "content": "changed" })).await;
    assert_eq!(b.get("in/a"), b"changed");
    has(&b.ok("list", json!({ "path": b.dir })).await, "good -> in/a");
}

#[tokio::test]
async fn rules_from_outside_are_not_read() {
    let b = locked();
    // A repository above the folder, whose rules would hide the file.
    fs::create_dir(b.top().join(".git")).unwrap();
    fs::write(b.top().join(".gitignore"), "a\n").unwrap();
    b.put("a", "x");
    symlink("../.gitignore", b.dir.join(".gitignore")).unwrap();
    has(&b.ok("list", json!({})).await, "a  1");
    let free = bench();
    fs::create_dir(free.top().join(".git")).unwrap();
    fs::write(free.top().join(".gitignore"), "a\n").unwrap();
    free.put("a", "x");
    has(&free.ok("list", json!({})).await, "Nothing here");
}

#[tokio::test]
async fn outputs_only_of_the_own_session() {
    let b = locked();
    fs::create_dir_all(b.outputs.join("s")).unwrap();
    fs::create_dir_all(b.outputs.join("other")).unwrap();
    fs::write(b.outputs.join("s/1.txt"), "mine").unwrap();
    fs::write(b.outputs.join("other/1.txt"), "theirs").unwrap();
    has(&b.ok("read", json!({ "path": b.outputs.join("s/1.txt") })).await, "mine");
    b.fails("read", json!({ "path": b.outputs.join("other/1.txt") })).await;
    b.fails("read", json!({ "path": b.outputs.join("s/../other/1.txt") })).await;
    b.fails("write", json!({ "path": b.outputs.join("s/1.txt"), "content": "" })).await;
    // A session cannot choose its name so that it leads elsewhere.
    for id in ["..", "../project", "", "."] {
        assert!(b.run_as(id, "read", json!({ "path": b.outputs.join("other/1.txt") })).await.failed);
    }
    let mut s = agent_tools::ToolSettings::new(&b.dir, b.dir.join("outputs"));
    s.inside_only = true;
    assert_eq!(agent_tools::Tools::new(s).err().unwrap().code, "tools.folder");
}

/// A folder becomes a link that leads out, and back, all the time.
#[tokio::test(flavor = "multi_thread")]
async fn links_made_meanwhile() {
    let b = locked();
    let out = b.top().join("outside");
    b.put("real/secret", "harmless");
    b.put("real/sub/x", "harmless");
    fs::rename(b.dir.join("real"), b.dir.join("d")).unwrap();
    symlink(&out, b.dir.join("link")).unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    let swaps = std::thread::spawn({
        let (stop, dir) = (stop.clone(), b.dir.clone());
        move || {
            let mut n = 0u64;
            while !stop.load(Ordering::Relaxed) {
                renameat_with(CWD, dir.join("d"), CWD, dir.join("link"), RenameFlags::EXCHANGE).unwrap();
                n += 1;
            }
            n
        }
    });
    let (mut good, mut bad) = (0, 0);
    let until = std::time::Instant::now() + std::time::Duration::from_secs(4);
    let mut n = 0;
    while std::time::Instant::now() < until {
        n += 1;
        for (tool, input) in [
            ("read", json!({ "path": "d/secret" })),
            ("grep", json!({ "path": "d", "pattern": "." })),
            ("grep", json!({ "path": ".", "pattern": ".", "files": "secret", "all": true })),
            ("write", json!({ "path": format!("d/sub/new{n}"), "content": "x" })),
        ] {
            let o = b.run(tool, input).await;
            lacks(&o.text, "SECRET");
            if o.failed { bad += 1 } else { good += 1 }
        }
    }
    stop.store(true, Ordering::Relaxed);
    assert!(swaps.join().unwrap() > 100);
    assert!(good > 50 && bad > 50, "both ways were met: {good} {bad}");
    assert_eq!(fs::read_dir(out.join("sub")).unwrap().count(), 0, "nothing was written outside");
    assert_eq!(fs::read_dir(&out).unwrap().count(), 2);
}
