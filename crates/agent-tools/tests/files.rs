mod common;
use common::*;
use serde_json::json;
use std::{fs, os::unix::fs::{MetadataExt, PermissionsExt, symlink}, path::Path, process::Command};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01";

fn pipe(p: &Path) {
    assert!(Command::new("mkfifo").arg(p).status().unwrap().success());
}
fn root() -> bool {
    fs::read("/etc/shadow").is_ok()
}

#[tokio::test]
async fn read_text() {
    let b = bench();
    b.put("a.txt", "one\ntwo\nthree");
    b.put("sub/b", "");
    assert_eq!(b.ok("read", json!({ "path": "a.txt" })).await, "     1\tone\n     2\ttwo\n     3\tthree\n");
    let part = b.ok("read", json!({ "path": "./sub/../a.txt", "offset": 2, "limit": 1 })).await;
    assert_eq!(part, "     2\ttwo\n[Lines 2 to 2 of 3. Go on with offset 3.]\n");
    has(&b.fails("read", json!({ "path": "a.txt", "offset": 4 })).await, "only 3 lines");
    b.put("empty", "");
    has(&b.ok("read", json!({ "path": "empty" })).await, "empty");

    b.put("long", (1..=5000).map(|n| format!("line {n}\n")).collect::<String>());
    let text = b.ok("read", json!({ "path": "long" })).await;
    let shown = text.lines().count() - 1;
    has(&text, &format!("[Lines 1 to {shown} of 5000. Go on with offset {}.]", shown + 1));
    has(&text, &format!("\tline {shown}\n["));
    b.put("many", "x\n".repeat(5000));
    has(&b.ok("read", json!({ "path": "many" })).await, "Lines 1 to 2000 of 5000");
}

#[tokio::test]
async fn read_strange_things() {
    let b = bench();
    b.put("wide", format!("{}\nnext\n", "ä".repeat(300_000)));
    let text = b.ok("read", json!({ "path": "wide" })).await;
    has(&text, "600000 bytes");
    has(&text, "Go on with offset 2");
    b.put("latin", b"caf\xe9\r\nx\r\n");
    let text = b.ok("read", json!({ "path": "latin" })).await;
    has(&text, "caf\u{fffd}\n");
    has(&text, "not UTF-8");
    has(&text, "CRLF");
    b.put("bom", "\u{feff}a\n");
    assert_eq!(b.ok("read", json!({ "path": "bom" })).await, "     1\ta\n");

    b.put("picture.txt", PNG);
    let o = b.run("read", json!({ "path": "picture.txt" })).await;
    assert_eq!((o.failed, o.images.len(), &o.images[0].kind[..]), (false, 1, "image/png"));
    let mut big = PNG.to_vec();
    big.resize(5_000_001, 0);
    b.put("big.png", big);
    has(&b.fails("read", json!({ "path": "big.png" })).await, "5 MB");
    b.put("fake.png", "only text");
    has(&b.ok("read", json!({ "path": "fake.png" })).await, "only text");
    b.put("program", [b"\x7fELF\x02\x01\x01", &[0; 60][..]].concat());
    has(&b.fails("read", json!({ "path": "program" })).await, "application/x-executable");

    has(&b.fails("read", json!({ "path": "." })).await, "is a folder");
    has(&b.fails("read", json!({ "path": "nothing/a" })).await, "does not exist");
    has(&b.fails("read", json!({ "path": "bom/a" })).await, "not a folder");
    has(&b.fails("read", json!({ "path": "" })).await, "empty");
    has(&b.fails("read", json!({ "path": "a\0b" })).await, "a\0b");
    has(&b.fails("read", json!({ "file": "a" })).await, "missing field `path`");
    pipe(&b.dir.join("pipe"));
    has(&b.fails("read", json!({ "path": "pipe" })).await, "It was not opened");
    has(&b.fails("read", json!({ "path": "/dev/zero" })).await, "It was not opened");
    symlink("loop", b.dir.join("loop")).unwrap();
    has(&b.fails("read", json!({ "path": "loop" })).await, "too many links");
    if !root() {
        fs::set_permissions(b.put("secret", "x"), fs::Permissions::from_mode(0)).unwrap();
        has(&b.fails("read", json!({ "path": "secret" })).await, "no permission");
    }
    // Larger than what is held in memory.
    let huge = fs::File::create(b.dir.join("huge")).unwrap();
    std::io::Write::write_all(&mut &huge, "text\n".repeat(4000).as_bytes()).unwrap();
    huge.set_len(60_000_000_000).unwrap();
    has(&b.ok("read", json!({ "path": "huge", "limit": 3 })).await, "Go on with offset 4");
    has(&b.fails("write", json!({ "path": "huge", "content": "" })).await, "larger than");
}

#[tokio::test]
async fn searches() {
    let b = bench();
    b.put("src/a.rs", "fn one() {}\nlet x = 1;\nfn two() {}\n");
    b.put("src/deep/b.rs", "fn three() {}\n");
    b.put("out/c.rs", "fn four() {}\n");
    b.put("keep.log", "fn five() {}\n");
    b.put("other.log", "fn six() {}\n");
    b.put(".hidden.rs", "fn seven() {}\n");
    b.put(".git/d.rs", "fn eight() {}\n");
    b.put(".git/info/exclude", "excluded.rs\n");
    b.put("excluded.rs", "fn nine() {}\n");
    b.put(".gitignore", "/out/\n*.log\n!keep.log\n");
    b.put("src/.ignore", "deep\n");
    b.put("binary.rs", b"\0\0fn ten() {}\n");
    pipe(&b.dir.join("pipe.rs"));
    symlink("/dev/zero", b.dir.join("zero.rs")).unwrap();
    symlink("..", b.dir.join("src/up")).unwrap();

    let text = b.ok("list", json!({ "depth": 3 })).await;
    for part in ["src/\n", "src/a.rs  35\n", "keep.log  13\n", "pipe.rs  (device", "zero.rs -> /dev/zero", "src/up -> ..\n"] {
        has(&text, part);
    }
    for part in ["out", "other.log", "deep", ".hidden", ".git", "excluded"] {
        lacks(&text, part);
    }
    lacks(&b.ok("list", json!({})).await, "a.rs");
    let text = b.ok("list", json!({ "all": true, "depth": 9 })).await;
    for part in ["out/c.rs", "other.log", "src/deep/b.rs", ".hidden.rs", ".git/\n"] {
        has(&text, part);
    }
    lacks(&text, ".git/d.rs");
    // The rules of the folders above count too.
    b.put("src/x.log", "fn log() {}");
    lacks(&b.ok("list", json!({ "path": "src" })).await, "x.log");
    has(&b.fails("list", json!({ "path": "keep.log" })).await, "not a folder");

    let text = b.ok("grep", json!({ "pattern": r"fn \w+\(" })).await;
    let mut found: Vec<_> = text.lines().collect();
    found.sort();
    assert_eq!(found, ["keep.log:1:fn five() {}", "src/a.rs:1:fn one() {}", "src/a.rs:3:fn two() {}"]);
    assert_eq!(b.ok("grep", json!({ "pattern": "FN", "ignore_case": true, "files": "*.rs", "show": "count" })).await, "src/a.rs: 2\n");
    assert_eq!(b.ok("grep", json!({ "pattern": "fn", "files": "src/*.rs", "show": "names" })).await, "src/a.rs\n");
    b.put("crlf", "first\r\nsecond\r\nthird");
    assert_eq!(b.ok("grep", json!({ "pattern": "^second$", "path": "crlf" })).await, "crlf:2:second\n");
    assert_eq!(b.ok("grep", json!({ "pattern": "^let.*;$", "path": "src/a.rs" })).await, "src/a.rs:2:let x = 1;\n");
    let text = b.ok("grep", json!({ "pattern": "let", "path": "src/a.rs", "context": 1 })).await;
    assert_eq!(text, "src/a.rs-1-fn one() {}\nsrc/a.rs:2:let x = 1;\nsrc/a.rs-3-fn two() {}\n");
    has(&b.ok("grep", json!({ "pattern": "seven", "all": true })).await, ".hidden.rs:1:");
    has(&b.ok("grep", json!({ "pattern": "nowhere" })).await, "Nothing found");
    has(&b.fails("grep", json!({ "pattern": "(" })).await, "regular expression is wrong");
    has(&b.fails("grep", json!({ "pattern": "x", "path": "pipe.rs" })).await, "not an ordinary file");
    has(&b.fails("grep", json!({ "pattern": "x", "path": "zero.rs" })).await, "not an ordinary file");

    let file = fs::File::options().write(true).open(b.dir.join("src/a.rs")).unwrap();
    file.set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(60)).unwrap();
    let text = b.ok("glob", json!({ "pattern": "*.rs" })).await;
    assert_eq!(text.lines().next(), Some("src/a.rs"));
    has(&text, "binary.rs");
    lacks(&text, "hidden");
    assert_eq!(b.ok("glob", json!({ "pattern": ".hid*" })).await, ".hidden.rs\n");
    has(&b.ok("glob", json!({ "pattern": "**/c.rs", "all": true })).await, "out/c.rs");
    has(&b.fails("glob", json!({ "pattern": "../*" })).await, "must be relative");
}

#[tokio::test]
async fn search_limits() {
    let b = bench();
    for n in 0..1500 {
        b.put(&format!("f{n}"), "needle in a line that is not so short\n".repeat(3));
    }
    b.put("wide", format!("{}needle{}\n", "a".repeat(100_000), "b".repeat(100_000)));
    has(&b.ok("list", json!({})).await, "There is more. Only the first 1000");
    has(&b.ok("glob", json!({ "pattern": "f*" })).await, "The newest 1000 of 1500");
    has(&b.ok("grep", json!({ "pattern": "needle", "show": "names" })).await, "f1499\n");
    has(&b.ok("grep", json!({ "pattern": "needle", "show": "count" })).await, "f1499: 3\n");
    has(&b.ok("grep", json!({ "pattern": "needle" })).await, "not enough room");
    let text = b.ok("grep", json!({ "pattern": "needle", "path": "wide" })).await;
    has(&text, "aneedleb");
    lacks(&text, "could not be read");
    assert!(text.len() < 1000, "{}", text.len());
    b.cancel.cancel();
    has(&b.fails("grep", json!({ "pattern": "needle" })).await, "Cancelled");
}

#[tokio::test]
async fn write_files() {
    let b = bench();
    let o = b.run("write", json!({ "path": "new/er/a.txt", "content": "one\n" })).await;
    has(&o.show.unwrap()["diff"].to_string(), "+one");
    assert_eq!(b.get("new/er/a.txt"), b"one\n");
    // The session wrote it, so it knows it. Another one does not.
    b.ok("write", json!({ "path": "new/er/a.txt", "content": "two\n" })).await;
    let other = b.run_as("other", "write", json!({ "path": "new/er/a.txt", "content": "three\n" })).await;
    assert!(other.failed);
    has(&other.text, "not read yet");
    b.put("new/er/a.txt", "theirs\n");
    has(&b.fails("write", json!({ "path": "new/er/a.txt", "content": "three\n" })).await, "changed by somebody else");
    assert_eq!(b.get("new/er/a.txt"), b"theirs\n");
    b.ok("read", json!({ "path": "new/er/a.txt" })).await;
    b.tools.forget("s");
    has(&b.fails("write", json!({ "path": "new/er/a.txt", "content": "three\n" })).await, "not read yet");

    has(&b.fails("write", json!({ "path": "new", "content": "" })).await, "is a folder");
    has(&b.fails("write", json!({ "path": "new/er/a.txt/b", "content": "" })).await, "not a folder");
    pipe(&b.dir.join("pipe"));
    has(&b.fails("write", json!({ "path": "pipe", "content": "" })).await, "not an ordinary file");
    if !root() {
        let p = b.put("fixed", "x");
        fs::set_permissions(&p, fs::Permissions::from_mode(0o444)).unwrap();
        b.ok("read", json!({ "path": "fixed" })).await;
        has(&b.fails("write", json!({ "path": "fixed", "content": "" })).await, "read-only");
        b.put("closed/a", "x");
        b.ok("read", json!({ "path": "closed/a" })).await;
        fs::set_permissions(b.dir.join("closed"), fs::Permissions::from_mode(0o555)).unwrap();
        has(&b.fails("write", json!({ "path": "closed/a", "content": "" })).await, "Nothing was changed");
        assert_eq!(b.get("closed/a"), b"x");
        fs::set_permissions(b.dir.join("closed"), fs::Permissions::from_mode(0o755)).unwrap();
    }
}

#[tokio::test]
async fn keeps_rights_and_links() {
    let b = bench();
    let p = b.put("real/run.sh", "old\n");
    fs::set_permissions(&p, fs::Permissions::from_mode(0o751)).unwrap();
    symlink("real/run.sh", b.dir.join("link")).unwrap();
    symlink("real/later", b.dir.join("dangling")).unwrap();
    b.ok("read", json!({ "path": "link" })).await;
    // Known by its real name too.
    b.ok("edit", json!({ "path": "real/run.sh", "edits": [{ "old": "old", "new": "new" }] })).await;
    b.ok("write", json!({ "path": "link", "content": "newer\n" })).await;
    assert_eq!(b.get("real/run.sh"), b"newer\n");
    assert!(b.dir.join("link").is_symlink());
    assert_eq!(fs::metadata(&p).unwrap().mode() & 0o7777, 0o751);
    b.ok("write", json!({ "path": "dangling", "content": "x" })).await;
    assert_eq!(b.get("real/later"), b"x");
    assert_eq!(fs::read_dir(b.dir.join("real")).unwrap().count(), 2, "no temporary files are left");
}

#[tokio::test]
async fn edits() {
    let b = bench();
    b.put("a", "one\ntwo\ntwo\nthree");
    let edit = |edits| json!({ "path": "a", "edits": edits });
    has(&b.fails("edit", edit(json!([{ "old": "one", "new": "1" }]))).await, "not read yet");
    b.ok("read", json!({ "path": "a" })).await;
    let before = b.get("a");
    has(&b.fails("edit", edit(json!([{ "old": "two", "new": "2" }]))).await, "2 times, e.g. in the lines 2, 3");
    let text = b.fails("edit", edit(json!([{ "old": "one", "new": "1" }, { "old": "four", "new": "4" }]))).await;
    has(&text, "Edit 2 of 2");
    has(&b.fails("edit", edit(json!([{ "old": "", "new": "4" }]))).await, "empty");
    has(&b.fails("edit", edit(json!([]))).await, "no edits");
    has(&b.fails("edit", edit(json!([{ "old": "one", "new": "one" }]))).await, "same as before");
    assert_eq!(b.get("a"), before, "all or none");

    let o = b.run("edit", edit(json!([{ "old": "one", "new": "1" }, { "old": "1\ntwo", "new": "1\n2" }, { "old": "t", "new": "T", "all": true }]))).await;
    has(&o.text, "4 places");
    assert_eq!(b.get("a"), b"1\n2\nTwo\nThree");
    let show = o.show.unwrap();
    assert_eq!((&show["path"], &show["cut"]), (&json!("a"), &json!(false)));
    has(show["diff"].as_str().unwrap(), "-one\n-two\n-two\n");
    // It knows its own change, but not that of others.
    b.ok("edit", edit(json!([{ "old": "2", "new": "zwei" }]))).await;
    b.put("a", "zwei, but different");
    has(&b.fails("edit", edit(json!([{ "old": "zwei", "new": "2" }]))).await, "changed by somebody else");
    assert_eq!(b.get("a"), b"zwei, but different");
    has(&b.fails("edit", json!({ "path": "none", "edits": [{ "old": "a", "new": "b" }] })).await, "does not exist");
}

#[tokio::test]
async fn edit_keeps_the_rest() {
    let b = bench();
    b.put("a", b"\xef\xbb\xbfone\r\ntwo\r\nlatin \xe9\nthree");
    b.ok("read", json!({ "path": "a" })).await;
    b.ok("edit", json!({ "path": "a", "edits": [{ "old": "\u{feff}one\ntwo\n", "new": "\u{feff}1\n2\n3\n" }, { "old": "three", "new": "3\n4" }] })).await;
    assert_eq!(b.get("a"), b"\xef\xbb\xbf1\r\n2\r\n3\r\nlatin \xe9\n3\r\n4");
    // Overlapping places are not one place.
    b.put("b", "aaa");
    b.ok("read", json!({ "path": "b" })).await;
    has(&b.fails("edit", json!({ "path": "b", "edits": [{ "old": "aa", "new": "b" }] })).await, "2 times");
    b.ok("edit", json!({ "path": "b", "edits": [{ "old": "aa", "new": "b", "all": true }] })).await;
    assert_eq!(b.get("b"), b"ba");
    b.put("c", "a".repeat(1_000_000));
    b.ok("read", json!({ "path": "c" })).await;
    has(&b.fails("edit", json!({ "path": "c", "edits": [{ "old": "a", "new": "b".repeat(100_000), "all": true }] })).await, "too large");
}

#[tokio::test]
async fn shows_the_similar_place() {
    let b = bench();
    b.put("a.rs", "fn first() {}\n\nfn second(a: u32) -> u32 {\n\ta + 1\n}\n\nfn third() {}\n");
    b.ok("read", json!({ "path": "a.rs" })).await;
    let try_old = |old: &str| json!({ "path": "a.rs", "edits": [{ "old": old, "new": "" }] });
    let text = b.fails("edit", try_old("fn second(a: u32) -> u32 {\n    a + 1\n}")).await;
    has(&text, "Only the spaces are different");
    has(&text, "     4\t\ta + 1\n");
    let text = b.fails("edit", try_old("fn second(a: u64) -> u64 {")).await;
    has(&text, "     3\tfn second(a: u32)");
    lacks(&text, "Only the spaces");
    has(&b.fails("edit", try_old("ÄÖ§ 77 %%")).await, "nor anything like it");
}

/// Several sessions, each as in a program of its own, change the same file all the time: no change is lost without a word.
#[tokio::test(flavor = "multi_thread", worker_threads = 8)]
async fn at_the_same_time() {
    let b = std::sync::Arc::new(bench());
    b.put("a", "");
    let one = |s: &'static str| {
        let b = b.clone();
        let tools = agent_tools::Tools::new(agent_tools::ToolSettings::new(&b.dir, &b.outputs)).unwrap();
        tokio::spawn(async move {
            let mut done = 0;
            for n in 0..150 {
                let text = b.run_with(&tools, s, "read", json!({ "path": "a" })).await;
                assert!(!text.failed, "the file is always there: {}", text.text);
                let old: String = text.text.lines().filter_map(|l| Some(format!("{}\n", l.split_once('\t')?.1))).collect();
                done += !b.run_with(&tools, s, "write", json!({ "path": "a", "content": format!("{old}{s}{n}\n") })).await.failed as usize;
            }
            done
        })
    };
    let mut done = 0;
    for w in ["u", "v", "w", "x", "y", "z"].map(one) {
        done += w.await.unwrap();
    }
    assert_eq!(String::from_utf8(b.get("a")).unwrap().lines().count(), done);
    assert!(done >= 100, "{done}");
    let left: Vec<_> = fs::read_dir(&b.dir).unwrap().map(|f| f.unwrap()).map(|f| (f.file_name(), f.metadata().unwrap().len())).collect();
    assert_eq!(left.len(), 1, "nothing is left beside it: {left:?}");
}
