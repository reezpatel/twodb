//! Changes, commits and pushing, in real repositories.
mod folder_world;
use folder_world::*;
use std::{collections::BTreeSet, ffi::OsStr, fs, os::unix::{ffi::OsStrExt, fs::{PermissionsExt, symlink}}, time::{Duration, Instant}};
use twodb_worker::folder::Folders;
use worker_api::*;

const TEN: &str = "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n";

#[tokio::test(flavor = "multi_thread")]
async fn what_changed() {
    let w = World::with(&[("a", "1\n2\n"), ("b", "b\n"), ("c", TEN), ("d", "exactly\n"), ("e", "e\n"), ("run", "r\n"), ("sub/x", "x\n"), (".gitignore", "ignored\n")]);
    assert_eq!(short(&w.changes().await.files), Vec::<String>::new());
    w.write("a", "1\n3\n4\n");
    w.git(["add", "a"]);
    w.write("a", "1\n3\n");
    fs::remove_file(w.path("b")).unwrap();
    fs::rename(w.path("c"), w.path("moved")).unwrap();
    w.write("moved", TEN.replace("10", "ten"));
    w.git(["mv", "d", "sub/d"]);
    w.git(["rm", "-q", "--cached", "e"]);
    fs::set_permissions(w.path("run"), fs::Permissions::from_mode(0o755)).unwrap();
    w.write("new/file", "n\nn");
    w.write("staged", "s\n");
    w.git(["add", "staged"]);
    w.write("bin", [0, 1, 2]);
    w.write("ignored", "i");
    let all = w.changes().await;
    assert_eq!((all.branch.as_deref(), all.ahead, all.behind, all.cut), (Some("main"), None, None, false));
    let is = ["~ a 1/1", "- b 0/1", "+ bin ?", "> c > moved 1/1", "+ new/file 2/0", "~ run 0/0", "+ staged 1/0", "> d > sub/d 0/0"];
    assert_eq!(short(&all.files), is);

    let ask = |p: &str| w.folders.file_change(FileChange { folder: w.folder(), path: p.into() });
    let sides = |b: BothSides| (b.before, b.after, b.text, b.cut);
    let s = |t: &str| Some(t.to_owned());
    assert_eq!(sides(ask("a").await.unwrap()), (s("1\n2\n"), s("1\n3\n"), true, false));
    assert_eq!(sides(ask("b").await.unwrap()), (s("b\n"), None, true, false));
    assert_eq!(sides(ask("moved").await.unwrap()).0, s(TEN));
    assert_eq!(sides(ask("new/file").await.unwrap()), (None, s("n\nn"), true, false));
    assert_eq!(sides(ask("bin").await.unwrap()), (None, None, false, false));
    assert_eq!(sides(ask("sub/x").await.unwrap()), (s("x\n"), s("x\n"), true, false));
    assert_eq!(ask("../x").await.unwrap_err(), WorkerError::Missing { what: "../x".into() });
    w.write("long", "x\n".repeat(600_000));
    assert_eq!(sides(ask("long").await.unwrap()), (None, None, true, true));

    let diff = w.folders.diff(&w.folder()).await.unwrap();
    assert!(diff.contains("--- a/a\n+++ b/a\n@@ -1,2 +1,2 @@\n 1\n-2\n+3\n"), "{diff}");
    assert!(diff.contains("deleted file\n--- a/b\n+++ /dev/null") && diff.contains("rename from c\nrename to moved\n"));
    assert!(diff.contains("+++ b/bin\nIt is not") || diff.contains("new file\nIt is not text."), "{diff}");
    w.write("much", "word\n".repeat(100_000));
    w.write("more", "word\n".repeat(100_000));
    let diff = w.folders.diff(&w.folder()).await.unwrap();
    assert!(diff.len() < 200_200 && diff.contains("only the start"));

    // Only what is in the folder, with names from there.
    let sub = w.folders.changes(Changes { folder: w.path("sub").display().to_string() }).await.unwrap();
    assert_eq!(short(&sub.files), ["+ d 1/0"]);
}

/// Git itself says what differs, after many random changes.
#[tokio::test(flavor = "multi_thread")]
async fn the_same_as_git() {
    for seed in 1..=60 {
        let mut d = Dice(seed * 7919);
        let w = World::new();
        let names = ["a", "b", "d/a", "d/b", "d/e/a", "a.txt", "f", "f/x", "run", "ignored/x", "x.log", "d.x"];
        w.write(".gitignore", "ignored/\n*.log\n");
        w.write(".gitattributes", if seed % 3 == 0 { "*.txt text eol=crlf\na text\n" } else { "" });
        for step in 0..30 {
            let name = names[d.roll(names.len())];
            let p = w.path(name);
            match d.roll(9) {
                0..=2 => {
                    let _ = fs::remove_file(p.parent().unwrap());
                    if !p.is_dir() {
                        let _ = fs::remove_file(&p);
                        w.write(name, ["one\n", "two\n", "one\r\ntwo\r\n", "", "x\0y"][d.roll(5)]);
                    }
                }
                3 => drop(fs::remove_file(&p)),
                4 if p.is_dir() => drop(fs::remove_dir_all(&p)),
                4 if p.symlink_metadata().is_err() && p.parent().unwrap().is_dir() => symlink("a", &p).unwrap(),
                5 if p.is_file() => fs::set_permissions(&p, fs::Permissions::from_mode(if d.roll(2) == 0 { 0o755 } else { 0o644 })).unwrap(),
                6 => drop(try_git(&w.at, ["add", if d.roll(2) == 0 { "--" } else { "-f" }, name])),
                7 => drop(try_git(&w.at, ["rm", "-rq", "--cached", name])),
                8 if step < 20 => w.commit("some"),
                _ => {}
            }
        }
        // A copy of the index with everything in it, compared with the last commit.
        let index = w.temp.path().join("index");
        let _ = fs::copy(w.path(".git/index"), &index);
        let run = |args: &[&str]| std::process::Command::new("git").args(args).env("GIT_INDEX_FILE", &index).current_dir(&w.at).output().unwrap();
        assert!(run(&["add", "-A"]).status.success());
        let head = if try_git(&w.at, ["rev-parse", "-q", "--verify", "HEAD"]).status.success() { "HEAD" } else { "4b825dc642cb6eb9a060e54bf8d69288fbee4904" };
        let out = run(&["diff-index", "--cached", "--name-status", "--no-renames", head]);
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        let git: BTreeSet<String> = String::from_utf8(out.stdout).unwrap().lines().map(|l| l.replace('\t', " ").replacen('T', "M", 1)).collect();
        for f in [&w.folders, &w.no_commands()] {
            let mut ours = BTreeSet::new();
            for c in f.changes(Changes { folder: w.folder() }).await.unwrap().files {
                let sign = match c.state {
                    ChangeState::New | ChangeState::Moved => "A",
                    ChangeState::Changed => "M",
                    ChangeState::Deleted => "D",
                    ChangeState::Conflict => "?",
                };
                ours.insert(format!("{sign} {}", c.path));
                ours.extend(c.from.map(|f| format!("D {f}")));
            }
            assert_eq!(ours, git, "seed {seed}");
        }
        assert!(!w.ran().exists());
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn strange_names() {
    let w = World::with(&[("start", "")]);
    let mut names: Vec<&[u8]> = vec![b"with space", b"line\nbreak", b"quote\"\\", b"-rf", b"*", b":(top)x", "ümläut 🦀".as_bytes(), b" "];
    // A Mac takes only text.
    let bytes = cfg!(target_os = "linux");
    if bytes {
        names.push(b"not\xfftext");
    }
    for n in &names {
        w.write(OsStr::from_bytes(n), "1\n");
    }
    let files = w.changes().await.files;
    let shown: BTreeSet<&str> = files.iter().map(|f| &f.path[..]).collect();
    assert!(shown.contains("not\\xFFtext") == bytes && shown.contains("line\nbreak") && shown.len() == names.len(), "{shown:?}");
    // Each one alone, so that a name with a `*` does not take the others too.
    for (i, f) in files.iter().enumerate() {
        w.try_commit(&[&f.path]).await.unwrap();
        assert_eq!(w.changes().await.files.len(), names.len() - 1 - i, "{}", f.path);
    }
    let all = git_in(&w.at, ["ls-tree", "-z", "--name-only", "HEAD"]);
    let all: BTreeSet<&[u8]> = all.split(|b| *b == 0).filter(|n| !n.is_empty() && *n != b"start").collect();
    assert_eq!(all, names.into_iter().collect());
}

#[tokio::test(flavor = "multi_thread")]
async fn unusual_repositories() {
    // Without a commit.
    let w = World::new();
    w.write("a", "a\n");
    let c = w.changes().await;
    assert_eq!((c.branch.as_deref(), short(&c.files)), (Some("main"), vec!["+ a 1/0".into()]));
    let id = w.try_commit(&["a"]).await.unwrap();
    assert_eq!(w.git(["rev-parse", "HEAD"]).trim(), id);
    // Detached.
    w.git(["checkout", "-q", "--detach"]);
    assert_eq!(w.changes().await.branch, None);
    assert!(matches!(w.folders.push(Push { folder: w.folder() }).await, Err(WorkerError::GitFailed { why }) if why.contains("No branch")));
    // In the middle of a merge.
    w.git(["checkout", "-q", "-b", "other"]);
    w.write("a", "other\n");
    w.commit("other");
    w.git(["checkout", "-q", "main"]);
    w.write("a", "main\n");
    w.commit("main");
    assert!(!try_git(&w.at, ["merge", "-q", "other"]).status.success());
    let c = w.changes().await;
    assert_eq!((c.files[0].state, c.files.len()), (ChangeState::Conflict, 1));
    assert!(matches!(w.try_commit(&["a"]).await, Err(WorkerError::GitFailed { why }) if why.contains("merge")));
    w.git(["merge", "--abort"]);
    // A worktree has its own branch and changes.
    let tree = w.temp.path().join("tree");
    w.git(["worktree", "add", "-q", tree.to_str().unwrap(), "other"]);
    fs::write(tree.join("a"), "in the tree\n").unwrap();
    let c = w.folders.changes(Changes { folder: tree.display().to_string() }).await.unwrap();
    assert_eq!((c.branch.as_deref(), short(&c.files)), (Some("other"), vec!["~ a 1/1".into()]));
    assert!(w.changes().await.files.is_empty());
    // A submodule.
    let inner = World::with(&[("x", "x")]);
    w.git(["submodule", "--quiet", "add", inner.at.to_str().unwrap(), "inner"]);
    w.commit("with submodule");
    assert!(w.changes().await.files.is_empty());
    w.write("inner/x", "changed");
    assert!(w.changes().await.files.is_empty(), "only its commit counts here");
    git_in(&w.path("inner"), ["commit", "-qam", "next"]);
    assert_eq!(short(&w.changes().await.files), ["~ inner 1/1"]);
    w.try_commit(&["inner"]).await.unwrap();
    assert!(w.changes().await.files.is_empty());
    // One that was not fetched.
    let copy = w.temp.path().join("copy");
    w.git(["clone", "-q", ".", copy.to_str().unwrap()]);
    assert!(w.folders.changes(Changes { folder: copy.display().to_string() }).await.unwrap().files.is_empty());
    // No repository at all.
    let w = World::empty();
    assert_eq!(w.folders.changes(Changes { folder: w.folder() }).await.unwrap_err(), WorkerError::NoRepository);
    assert!(matches!(w.folders.changes(Changes { folder: "relative".into() }).await, Err(WorkerError::PathWrong { .. })));
}

#[tokio::test(flavor = "multi_thread")]
async fn commits_only_what_was_chosen() {
    let w = World::with(&[("a", "a\n"), ("b", "b\n"), ("c", "c\n"), ("old", TEN), ("gone", "g\n")]);
    w.write("a", "staged\n");
    w.git(["add", "a"]);
    w.write("a", "staged, and more\n");
    w.write("b", "b2\n");
    w.write("new", "new\n");
    w.write("other-new", "new\n");
    w.git(["add", "other-new"]);
    fs::rename(w.path("old"), w.path("moved")).unwrap();
    fs::remove_file(w.path("gone")).unwrap();

    let id = w.try_commit(&["b", "new", "moved", "gone"]).await.unwrap();
    assert_eq!(id, w.git(["rev-parse", "HEAD"]).trim());
    assert_eq!(w.git(["log", "-1", "--format=%an %B"]).trim(), "Test from the app");
    assert_eq!(w.git(["show", "--format=", "--name-status", "--no-renames"]), "M\tb\nD\tgone\nA\tmoved\nA\tnew\nD\told\n");
    // What was staged is staged as before, and not more.
    assert_eq!(w.git(["diff", "--cached", "--name-status"]), "M\ta\nA\tother-new\n");
    assert_eq!(w.git(["show", ":a"]), "staged\n");
    // The file as it is on the disk, although something else was staged.
    w.try_commit(&["a"]).await.unwrap();
    assert_eq!(w.git(["show", "HEAD:a"]), "staged, and more\n");

    for (files, message) in [(vec![], "m"), (vec!["other-new".to_owned()], " \n"), (vec!["c".into()], "m"), (vec!["../x".into()], "m")] {
        assert!(matches!(w.folders.commit(Commit { folder: w.folder(), files, message: message.into() }).await, Err(WorkerError::Wrong { .. })));
    }
    assert_eq!(w.git(["rev-list", "--count", "HEAD"]).trim(), "3");
    // A message that looks like a setting, and one with lines.
    let ask = Commit { folder: w.folder(), files: vec!["other-new".into()], message: "--amend\n\n# not a comment".into() };
    w.folders.commit(ask).await.unwrap();
    assert_eq!((w.git(["rev-list", "--count", "HEAD"]).trim(), w.git(["log", "-1", "--format=%s"]).trim()), ("4", "--amend"));
}

#[tokio::test(flavor = "multi_thread")]
async fn hooks_of_a_commit() {
    let w = World::with(&[("a", "a\n"), ("b", "b\n")]);
    let hook = |name: &str, script: &str| {
        let p = w.path(".git/hooks").join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, format!("#!/bin/sh\n{script}")).unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
    };
    w.write("a", "a2\n");
    w.git(["add", "a"]);
    w.write("new", "new\n");
    hook("pre-commit", "echo 'the tests failed' >&2; exit 1");
    let before = w.git(["status", "--porcelain"]);
    assert!(matches!(w.try_commit(&["new"]).await, Err(WorkerError::GitFailed { why }) if why.contains("the tests failed")));
    assert_eq!(w.git(["status", "--porcelain"]), before, "as if nothing happened");
    assert_eq!(w.git(["rev-list", "--count", "HEAD"]).trim(), "1");
    // Nobody can answer here, so it must not wait for one.
    hook("pre-commit", "read x < /dev/tty && exit 1; read y; exit 0");
    w.try_commit(&["new"]).await.unwrap();
    assert_eq!(w.git(["show", "--format=", "--name-only"]), "new\n");
    // It goes on although nobody waits for it any more.
    w.write("b", "b2\n");
    hook("pre-commit", "sleep 1");
    let ask = w.try_commit(&["b"]);
    assert!(tokio::time::timeout(Duration::from_millis(500), ask).await.is_err());
    let start = Instant::now();
    while w.git(["rev-list", "--count", "HEAD"]).trim() != "3" {
        assert!(start.elapsed() < Duration::from_secs(10));
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(!w.path(".git/index.lock").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn pushes_without_force() {
    let w = World::with(&[("a", "a\n")]);
    let push = || w.folders.push(Push { folder: w.folder() });
    assert!(matches!(push().await, Err(WorkerError::GitFailed { why }) if why.contains("no other side")));
    let bare = w.temp.path().join("bare.git");
    git_in(w.temp.path().canonicalize().unwrap().as_path(), ["init", "-q", "--bare", "bare.git"]);
    let there = |what: &str| String::from_utf8(git_in(&bare.canonicalize().unwrap(), ["rev-parse", what])).unwrap();
    w.git(["remote", "add", "origin", bare.to_str().unwrap()]);
    push().await.unwrap();
    assert_eq!(there("main"), w.git(["rev-parse", "HEAD"]));
    let c = w.changes().await;
    assert_eq!((c.ahead, c.behind), (Some(0), Some(0)), "it follows the other side now");
    w.commit("next");
    w.commit("next");
    assert_eq!(w.changes().await.ahead, Some(2));
    push().await.unwrap();
    // The history is another one now, and a setting asks for force.
    w.git(["reset", "-q", "--hard", "HEAD~2"]);
    w.commit("another");
    w.git(["config", "remote.origin.push", "+refs/heads/main:refs/heads/main"]);
    let c = w.changes().await;
    assert_eq!((c.ahead, c.behind), (Some(1), Some(2)));
    let before = there("main");
    assert!(matches!(push().await, Err(WorkerError::GitFailed { why }) if why.contains("rejected")));
    assert_eq!(there("main"), before);
    // Checkpoints and other branches never leave.
    w.git(["reset", "-q", "--hard", "origin/main"]);
    w.save("hidden").await;
    w.git(["branch", "private"]);
    w.commit("last");
    push().await.unwrap();
    assert_eq!(String::from_utf8(git_in(&bare.canonicalize().unwrap(), ["for-each-ref", "--format=%(refname)"])).unwrap(), "refs/heads/main\n");
    // A branch that started at `origin/main` does not go to `main`.
    w.git(["checkout", "-q", "-b", "topic", "origin/main"]);
    w.commit("topic");
    assert!(matches!(push().await, Err(WorkerError::GitFailed { why }) if why.contains("another name")));
    assert_eq!(there("main"), w.git(["rev-parse", "main"]));
}

/// The server wants a password, and nobody can type one.
#[tokio::test(flavor = "multi_thread")]
async fn never_asks_for_a_password() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let w = World::with(&[("a", "a\n")]);
    let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = server.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((mut s, _)) = server.accept().await {
            let mut b = [0; 4096];
            let _ = s.read(&mut b).await;
            let _ = s.write_all(b"HTTP/1.1 401 No\r\nWWW-Authenticate: Basic realm=\"x\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
        }
    });
    w.git(["remote", "add", "origin", &format!("http://127.0.0.1:{port}/x.git")]);
    let start = Instant::now();
    assert!(matches!(w.folders.push(Push { folder: w.folder() }).await, Err(WorkerError::GitFailed { .. })));
    assert!(start.elapsed() < Duration::from_secs(10));
}

/// Large files (LFS) and ends of lines: git saves something else than what is on the disk.
#[tokio::test(flavor = "multi_thread")]
async fn filters_and_line_ends() {
    let w = World::new();
    w.git(["config", "filter.up.clean", "tr a-z A-Z"]);
    w.git(["config", "filter.up.smudge", "tr A-Z a-z"]);
    w.write(".gitattributes", "*.up filter=up\n*.win text eol=crlf\n");
    w.write("x.up", "abc\n");
    w.write("y.up", "abc\n");
    w.write("a.win", "1\r\n2\r\n");
    w.commit("first");
    assert_eq!(w.git(["show", "HEAD:x.up"]), "ABC\n");
    // The time is another one, the content is not.
    for n in ["x.up", "a.win"] {
        let text = w.read(n);
        fs::remove_file(w.path(n)).unwrap();
        std::thread::sleep(Duration::from_millis(1100));
        w.write(n, text);
    }
    assert!(w.changes().await.files.is_empty(), "{:?}", short(&w.changes().await.files));
    w.write("a.win", "1\r\n3\r\n");
    w.write("x.up", "other\n");
    let files = w.changes().await.files;
    assert_eq!(files.iter().map(|f| &f.path[..]).collect::<Vec<_>>(), ["a.win", "x.up"]);
    assert_eq!((files[0].added, files[0].removed), (Some(1), Some(1)), "only one line, not all");
    w.git(["config", "core.autocrlf", "true"]);
    w.write("b.txt", "1\r\n");
    w.commit("b");
    assert!(w.changes().await.files.is_empty());
}

/// Every setting that could start a program. With commands off, none of them runs.
#[tokio::test(flavor = "multi_thread")]
async fn no_program_runs_without_commands() {
    let w = World::with(&[("a.x", "a\n"), ("b.x", "b\n"), ("c", "c\n")]);
    let bad = w.program("bad", &format!("touch {}; cat", w.ran().display())).display().to_string();
    for key in ["core.fsmonitor", "diff.external", "diff.d.textconv", "diff.d.command", "filter.f.clean", "filter.f.smudge", "filter.f.process", "core.sshCommand", "core.pager", "gpg.program", "core.editor"] {
        w.git(["config", key, &bad]);
    }
    w.git(["config", "filter.f.required", "true"]);
    w.git(["config", "commit.gpgsign", "true"]);
    w.write(".git/config.more", format!("[core]\nhooksPath = {}\n", w.temp.path().display()));
    w.git(["config", "include.path", "config.more"]);
    for hook in ["pre-commit", "post-checkout", "reference-transaction", "post-index-change", "pre-push"] {
        w.program(hook, &format!("touch {}", w.ran().display()));
    }
    w.write(".gitattributes", "*.x filter=f diff=d\n");
    w.write("a.x", "changed\n");
    w.write("new.x", "new\n");
    let _ = fs::remove_file(w.ran());

    let f = w.no_commands();
    let folder = w.folder();
    assert_eq!(f.changes(Changes { folder: folder.clone() }).await.unwrap().files.len(), 3);
    f.file_change(FileChange { folder: folder.clone(), path: "a.x".into() }).await.unwrap();
    f.diff(&folder).await.unwrap();
    f.find(Find { folder: folder.clone(), session: None, text: String::new() }).await;
    f.find(Find { folder: folder.clone(), session: None, text: "a".into() }).await;
    let saved = f.add_checkpoint(AddCheckpoint { folder: folder.clone(), about: "x".into() }, None).await.unwrap();
    w.write("a.x", "again\n");
    f.preview_checkpoint(PreviewCheckpoint { folder: folder.clone(), id: saved.id.clone() }).await.unwrap();
    f.restore_checkpoint(RestoreCheckpoint { folder: folder.clone(), id: saved.id }, Vec::new).await.unwrap();
    assert_eq!(w.read("a.x"), "changed\n");
    let off = |r: Result<(), WorkerError>| assert_eq!(r, Err(WorkerError::CommandsOff));
    off(f.commit(Commit { folder: folder.clone(), files: vec!["c".into()], message: "m".into() }).await.map(|_| ()));
    off(f.push(Push { folder }).await);
    let p = f.pull_requests(vec!["https://github.com/a/b/pull/1".into()]).await;
    assert!(p[0].problem.as_ref().unwrap().contains("switched off"));
    assert!(!w.ran().exists(), "a program was started");
    // The trap works: git itself does run it.
    let _ = try_git(&w.at, ["status"]);
    assert!(w.ran().exists());
}

/// On the hub nothing outside of the folders may be seen, also not through a repository.
#[tokio::test(flavor = "multi_thread")]
async fn stays_inside_on_the_hub() {
    let secret = World::with(&[("secret", "s\n")]);
    let w = World::empty();
    let f = w.no_commands();
    let ask = |folder: String| f.changes(Changes { folder });
    assert!(matches!(ask(secret.folder()).await, Err(WorkerError::PathWrong { .. })));
    symlink(&secret.at, w.path("link")).unwrap();
    assert!(matches!(ask(w.path("link").display().to_string()).await, Err(WorkerError::PathWrong { .. })));
    assert!(matches!(ask(format!("{}/../../x/..", w.folder())).await, Err(WorkerError::PathWrong { .. })));
    // `.git` can be a file or a link that leads somewhere else.
    w.write("one/.git", format!("gitdir: {}/.git", secret.folder()));
    let e = ask(w.path("one").display().to_string()).await;
    assert!(e.is_err(), "{e:?}");
    fs::create_dir(w.path("two")).unwrap();
    symlink(secret.path(".git"), w.path("two/.git")).unwrap();
    assert!(ask(w.path("two").display().to_string()).await.is_err());
    // Only the first part of it is outside, and leads back.
    let inside = World::with(&[("x", "x\n")]);
    fs::rename(&inside.at, w.path("real")).unwrap();
    let part = secret.temp.path().join("part");
    fs::create_dir(&part).unwrap();
    fs::write(part.join("HEAD"), "ref: refs/heads/main\n").unwrap();
    fs::write(part.join("commondir"), w.path("real/.git").display().to_string()).unwrap();
    w.write("three/.git", format!("gitdir: {}", part.display()));
    assert!(w.folders.changes(Changes { folder: w.path("three").display().to_string() }).await.is_ok(), "it is a repository that works");
    let e = ask(w.path("three").display().to_string()).await;
    assert!(matches!(&e, Err(WorkerError::GitFailed { why }) if why.contains("outside")), "{e:?}");
    let own = World { at: w.at.clone(), folders: w.folders.clone(), temp: tempfile::tempdir().unwrap() };
    own.git(["init", "-q"]);
    own.write(".git/objects/info/alternates", secret.path(".git/objects").display().to_string());
    assert!(ask(w.folder()).await.is_err());
    // A link on the way to a file is not followed by a change.
    fs::remove_file(own.path(".git/objects/info/alternates")).unwrap();
    symlink(&secret.at, own.path("way")).unwrap();
    let c = ask(w.folder()).await.unwrap();
    assert!(c.files.iter().all(|f| !f.path.starts_with("way/") && !f.path.starts_with("link/")), "{:?}", short(&c.files));
}

#[tokio::test(flavor = "multi_thread")]
async fn environment_of_programs() {
    let w = World::with(&[("a", "a\n")]);
    // Safety: nothing else reads this name.
    unsafe { std::env::set_var("WORKER_SECRET_FOR_TEST", "1") };
    let out = w.temp.path().join("env");
    let git = w.program("git-that-tells", &format!("env >> {0}; echo \"session $(cut -d' ' -f6 /proc/$$/stat) of $$\" >> {0}; exec git \"$@\"", out.display()));
    let s = twodb_worker::folder::FolderSettings { hide_env: vec!["WORKER_SECRET_FOR_TEST".into()], ..settings(w.temp.path()) };
    let f = Folders::with_programs(s, git, "gh".into()).unwrap();
    w.write("a", "b\n");
    f.commit(Commit { folder: w.folder(), files: vec!["a".into()], message: "m".into() }).await.unwrap();
    let env = fs::read_to_string(out).unwrap();
    assert!(env.contains("GIT_TERMINAL_PROMPT=0") && !env.contains("WORKER_SECRET_FOR_TEST"));
    // A session of its own, so it cannot reach a terminal.
    let line = env.lines().find_map(|l| l.strip_prefix("session ")).unwrap();
    assert!(!cfg!(target_os = "linux") || line.split_once(" of ").is_some_and(|(a, b)| a == b), "{line}");
}

#[tokio::test(flavor = "multi_thread")]
async fn pull_requests() {
    let w = World::empty();
    for (url, is) in [
        ("https://github.com/a/b/pull/12", Some("https://github.com/a/b/pull/12")),
        (" https://github.com/a-b/c.d/pull/12/files#x ", Some("https://github.com/a-b/c.d/pull/12")),
        ("https://git.example.com/a/b/pull/1?x=1", Some("https://git.example.com/a/b/pull/1")),
        ("http://github.com/a/b/pull/12", None),
        ("https://github.com/a/b/issues/12", None),
        ("https://github.com/a/b/pull/x", None),
        ("https://user@github.com/a/b/pull/1", None),
        ("https://github.com/--web/b/pull/1", None),
        ("https://github.com/../b/pull/1", None),
        ("--web", None),
        ("", None),
    ] {
        assert_eq!(Folders::pull_request_url(url).ok().as_deref(), is, "{url}");
    }
    let asked = w.temp.path().join("asked");
    let script = format!(
        r#"echo "$@" >> {}
case "$3" in
*/1) echo '{{"title":"One","state":"OPEN","isDraft":false,"mergeable":"MERGEABLE","reviewDecision":"APPROVED","comments":[{{"a":1}},{{}}],"statusCheckRollup":[{{"status":"COMPLETED","conclusion":"SUCCESS"}},{{"state":"SUCCESS"}}]}}';;
*/2) echo '{{"title":"Two","state":"OPEN","isDraft":true,"mergeable":"CONFLICTING","reviewDecision":"","comments":[],"statusCheckRollup":[{{"status":"IN_PROGRESS","conclusion":""}},{{"state":"SUCCESS"}}]}}';;
*/3) echo '{{"title":"Three","state":"MERGED","isDraft":false,"mergeable":"UNKNOWN","reviewDecision":"REVIEW_REQUIRED","comments":[],"statusCheckRollup":[{{"state":"FAILURE"}},{{"state":"PENDING"}}]}}';;
*) echo 'not signed in' >&2; exit 4;;
esac"#,
        asked.display()
    );
    let f = Folders::with_programs(settings(w.temp.path()), "git".into(), w.program("gh", &script)).unwrap();
    let url = |n| format!("https://github.com/a/b/pull/{n}");
    let p = f.pull_requests(vec![url(1), url(2), url(3), url(4), "--web".into()]).await;
    let s = |t: &str| Some(t.to_owned());
    let one = PullRequestInfo { url: url(1), title: s("One"), state: s("open"), checks: s("passed"), review: s("approved"), can_merge: Some(true), comments: Some(2), problem: None };
    assert_eq!(p[0], one);
    assert_eq!((p[1].state.clone(), p[1].checks.clone(), p[1].review.clone(), p[1].can_merge), (s("draft"), s("running"), None, Some(false)));
    assert_eq!((p[2].state.clone(), p[2].checks.clone(), p[2].review.clone(), p[2].can_merge), (s("merged"), s("failed"), s("required"), None));
    assert!(p[3].problem.as_ref().unwrap().contains("not signed in") && p[4].problem.is_some() && p.len() == 5);
    let calls = fs::read_to_string(&asked).unwrap();
    assert_eq!(calls.lines().count(), 4, "{calls}");
    f.pull_requests(vec![url(1), url(4)]).await;
    assert_eq!(fs::read_to_string(&asked).unwrap(), calls, "kept for a minute");
    let without = Folders::with_programs(settings(w.temp.path()), "git".into(), "/does/not/exist".into()).unwrap();
    assert!(without.pull_requests(vec![url(1)]).await[0].problem.as_ref().unwrap().contains("not installed"));
}
