//! Saving a folder and going back.
mod folder_world;
use folder_world::*;
use std::{fs, os::unix::fs::{PermissionsExt, symlink}, sync::Mutex, time::Duration};
use worker_api::*;

async fn list(w: &World) -> Vec<CheckpointInfo> {
    w.folders.checkpoints(ListCheckpoints { folder: w.folder() }).await.unwrap()
}
async fn preview(w: &World, id: &str) -> Vec<String> {
    let ask = PreviewCheckpoint { folder: w.folder(), id: id.into() };
    short(&w.folders.preview_checkpoint(ask).await.unwrap().0.files)
}

#[tokio::test(flavor = "multi_thread")]
async fn there_and_back() {
    let w = World::with(&[("a", "a\n"), ("b", "b\n"), ("d/x", "x\n"), ("run", "r\n"), (".gitignore", "ignored\nbuild/\n")]);
    // Staged, more than staged, new, gone, a link, a program, ends of lines, no text.
    w.write("a", "staged\n");
    w.git(["add", "a"]);
    w.write("a", "more\r\n");
    w.write("new", "new\n");
    w.write("deep/er/new", [0, 255, 1]);
    fs::remove_file(w.path("b")).unwrap();
    symlink("nowhere", w.path("link")).unwrap();
    fs::set_permissions(w.path("run"), fs::Permissions::from_mode(0o755)).unwrap();
    w.write("ignored", "1");
    w.write("build/out", "1");
    let (files, git) = (w.all(), w.of_git());
    let first = w.save("Fix   the\nbug").await;
    assert_eq!((&first.about[..], first.session.as_deref(), first.left_out.len()), ("Fix the bug", Some("s1"), 0));
    assert_eq!((w.all(), w.of_git()), (files.clone(), git), "saving changes nothing");

    // Everything is changed.
    w.write("a", "x\n");
    w.write("b", "again\n");
    fs::remove_dir_all(w.path("deep")).unwrap();
    w.write("deep", "a file now");
    fs::remove_file(w.path("link")).unwrap();
    w.write("link/inside/file", "a folder now");
    fs::set_permissions(w.path("run"), fs::Permissions::from_mode(0o644)).unwrap();
    w.write("made/by/agent", "z\n");
    fs::remove_dir_all(w.path("d")).unwrap();
    w.write("ignored", "2");
    w.write("build/out", "2");
    w.commit("work of the agent");
    let (changed, git) = (w.all(), w.of_git());
    let will = preview(&w, &first.id).await;
    let is = ["~ a 1/1", "- b 0/1", "- deep 0/1", "+ deep/er/new ?", "+ d/x 1/0", "+ link 1/0", "- link/inside/file 0/1", "- made/by/agent 0/1", "~ run 0/0"];
    let mut is: Vec<_> = is.iter().map(|s| s.to_string()).collect();
    let mut will_sorted = will.clone();
    (is.sort(), will_sorted.sort());
    assert_eq!(will_sorted, is);
    assert_eq!(w.all(), changed);

    let before = w.back(&first.id).await.unwrap();
    let mut wanted = files.clone();
    wanted.insert("ignored".into(), changed["ignored".as_ref() as &std::path::Path].clone());
    wanted.insert("build/out".into(), changed["build/out".as_ref() as &std::path::Path].clone());
    assert_eq!(w.all(), wanted);
    assert!(!w.path("made").exists(), "no empty folders are left");
    assert_eq!(w.of_git(), git, "HEAD, index and branches stay");
    assert_eq!(before.about, "Before going back to: Fix the bug");
    assert!(preview(&w, &first.id).await.is_empty());

    // And forward again.
    w.back(&before.id).await.unwrap();
    assert_eq!(w.all(), changed);
    let ids: Vec<_> = list(&w).await.into_iter().map(|c| c.id).collect();
    assert_eq!((ids.len(), &ids[1], &ids[2]), (3, &before.id, &first.id), "the newest first");
    // It is not a part of the history, and git sees nothing wrong.
    assert!(!w.git(["log", "--oneline", "main"]).contains("Fix the bug"));
    w.git(["fsck", "--strict"]);
}

/// Random files, saved and restored in any order. What was saved comes back byte for byte.
#[tokio::test(flavor = "multi_thread")]
async fn any_order() {
    for seed in 1..=25 {
        let mut d = Dice(seed * 104729);
        let w = World::new();
        if seed % 2 == 0 {
            w.write(".gitattributes", "*.t text eol=lf\n");
        }
        let names = ["a", "b.t", "c/a", "c/b.t", "c/d/a", "e", "e/x", "f x"];
        let mut saved = vec![];
        for step in 0..14 {
            for _ in 0..4 {
                let p = w.path(names[d.roll(names.len())]);
                match d.roll(5) {
                    0 if p.is_dir() => fs::remove_dir_all(&p).unwrap(),
                    0 => drop(fs::remove_file(&p)),
                    1 if p.is_file() && !p.is_symlink() => fs::set_permissions(&p, fs::Permissions::from_mode(if d.roll(2) == 0 { 0o755 } else { 0o644 })).unwrap(),
                    2 if p.symlink_metadata().is_err() && p.parent().unwrap().is_dir() => symlink("b.t", &p).unwrap(),
                    _ => {
                        let _ = fs::remove_file(p.parent().unwrap());
                        if !p.is_dir() {
                            let _ = fs::remove_file(&p);
                            w.write(&p, ["1\n", "2\n", "1\r\n", "", "long\nlong\n"][d.roll(5)]);
                        }
                    }
                }
            }
            match d.roll(4) {
                0 => w.commit("x"),
                1 => w.git(["add", "-A"]).clear(),
                _ => {}
            }
            let git = w.of_git();
            if step % 3 == 2 {
                let (id, files): &(String, _) = &saved[d.roll(saved.len())];
                w.back(id).await.unwrap();
                assert_eq!(&w.all(), files, "seed {seed}, step {step}");
            } else {
                saved.push((w.save("x").await.id, w.all()));
            }
            assert_eq!(w.of_git(), git);
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn what_git_ignores_is_never_touched() {
    let w = World::with(&[("a", "a\n"), (".gitignore", "old-secret\n")]);
    w.write("old-secret", "1");
    w.write("later", "not ignored yet\n");
    let saved = w.save("x").await;
    // The rules change: one file is no longer ignored, another one is now.
    w.write(".gitignore", "later\nnew-secret\n");
    w.write("later", "changed\n");
    w.write("new-secret", "2");
    let e = w.back(&saved.id).await.unwrap_err();
    assert!(matches!(&e, WorkerError::Wrong { why } if why.contains("later (it is ignored")), "{e:?}");
    assert_eq!((w.read("old-secret"), w.read("new-secret"), w.read("later")), ("1".into(), "2".into(), "changed\n".into()));
    assert_eq!(w.read(".gitignore"), "old-secret\n", "the rest went back");
}

/// `sub` is what the session uses. The rest of the repository is not a part of it, but its rules count.
#[tokio::test(flavor = "multi_thread")]
async fn a_folder_of_a_repository() {
    let w = World::with(&[("top", "1\n"), ("sub/x", "1\n"), (".gitignore", "*.key\n")]);
    w.write("sub/a.key", "k");
    let folder = w.path("sub").display().to_string();
    let saved = w.folders.add_checkpoint(AddCheckpoint { folder: folder.clone(), about: "x".into() }, None).await.unwrap();
    w.write("top", "2\n");
    w.write("sub/x", "2\n");
    w.write("sub/new", "2\n");
    w.write(".gitignore", "");
    w.write("new", "2\n");
    let other = RestoreCheckpoint { folder: w.folder(), id: saved.id.clone() };
    assert!(matches!(w.folders.restore_checkpoint(other, Vec::new).await, Err(WorkerError::Missing { .. })), "it would delete everything else");
    assert!(list(&w).await.is_empty());
    let ask = PreviewCheckpoint { folder: folder.clone(), id: saved.id.clone() };
    assert_eq!(short(&w.folders.preview_checkpoint(ask).await.unwrap().0.files), ["- new 0/1", "~ x 1/1"]);
    w.folders.restore_checkpoint(RestoreCheckpoint { folder, id: saved.id }, Vec::new).await.unwrap();
    assert_eq!((w.read("top"), w.read("sub/x"), w.read("new"), w.read("sub/a.key")), ("2\n".into(), "1\n".into(), "2\n".into(), "k".into()));
    assert!(!w.path("sub/new").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn unusual_repositories() {
    // Without a commit.
    let w = World::new();
    w.write("a", "1");
    let saved = w.save("x").await;
    w.write("a", "2");
    w.back(&saved.id).await.unwrap();
    assert_eq!((w.read("a"), w.of_git().1), ("1".into(), String::new()));
    // Submodules stay as they are, and so do repositories that are no submodule.
    let inner = World::with(&[("x", "x")]);
    w.commit("a");
    w.git(["submodule", "--quiet", "add", inner.at.to_str().unwrap(), "inner"]);
    w.write("other/keep", "1");
    git_in(&w.path("other"), ["init", "-q"]);
    let saved = w.save("x").await;
    w.write("inner/x", "changed");
    w.write("other/keep", "2");
    w.write("a", "3");
    w.back(&saved.id).await.unwrap();
    assert_eq!((w.read("a"), w.read("inner/x"), w.read("other/keep")), ("1".into(), "changed".into(), "2".into()));
    // In the middle of a merge the index has three versions of a file. They stay.
    let w = World::with(&[("a", "1\n")]);
    w.git(["checkout", "-q", "-b", "other"]);
    w.write("a", "other\n");
    w.commit("other");
    w.git(["checkout", "-q", "main"]);
    w.write("a", "main\n");
    w.commit("main");
    let _ = try_git(&w.at, ["merge", "-q", "other"]);
    let (stages, text) = (w.git(["ls-files", "-s"]), w.read("a"));
    let saved = w.save("x").await;
    w.write("a", "solved\n");
    w.back(&saved.id).await.unwrap();
    assert_eq!((w.git(["ls-files", "-s"]), w.read("a")), (stages, text));
    // A worktree has the same checkpoints in its repository, but only sees its own.
    let w = World::with(&[("a", "1\n")]);
    w.save("main").await;
    let tree = w.temp.path().join("tree");
    w.git(["worktree", "add", "-q", tree.to_str().unwrap()]);
    let mine = w.folders.add_checkpoint(AddCheckpoint { folder: tree.display().to_string(), about: "tree".into() }, None).await.unwrap();
    let all = w.folders.checkpoints(ListCheckpoints { folder: tree.display().to_string() }).await.unwrap();
    assert_eq!((all.len(), &all[0].id, list(&w).await.len()), (1, &mine.id, 1));
    // No repository.
    let w = World::empty();
    let ask = AddCheckpoint { folder: w.folder(), about: "x".into() };
    assert_eq!(w.folders.add_checkpoint(ask, None).await.unwrap_err(), WorkerError::NoRepository);
}

/// Links on the way must not lead a restore to somewhere else.
#[tokio::test(flavor = "multi_thread")]
async fn links_lead_nowhere() {
    let w = World::with(&[("dir/file", "mine\n")]);
    let outside = w.temp.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("file"), "theirs\n").unwrap();
    let saved = w.save("x").await;
    fs::remove_dir_all(w.path("dir")).unwrap();
    symlink(&outside, w.path("dir")).unwrap();
    w.back(&saved.id).await.unwrap();
    assert_eq!((w.read("dir/file"), fs::read_to_string(outside.join("file")).unwrap()), ("mine\n".into(), "theirs\n".into()));
    assert!(!w.path("dir").is_symlink());
}

#[tokio::test(flavor = "multi_thread")]
async fn large_files_are_left_out() {
    let w = World::with(&[("a", "1")]);
    w.write("movie", vec![1; 10_000_001]);
    w.write("small", vec![1; 9_000_000]);
    let saved = w.save("x").await;
    assert_eq!(saved.left_out, ["movie"]);
    assert_eq!(list(&w).await[0].left_out, ["movie"]);
    // It is not deleted, also when it is small by now.
    w.write("movie", "short");
    w.write("another", vec![2; 10_000_001]);
    w.write("a", "2");
    w.back(&saved.id).await.unwrap();
    assert_eq!((w.read("movie"), w.read("a"), w.path("another").exists()), ("short".into(), "1".into(), true));
    // Large, but in git and not changed: it is saved without reading it.
    w.commit("large");
    let saved = w.save("y").await;
    assert_eq!(saved.left_out, Vec::<String>::new());
    // Too many files that git does not know.
    for i in 0..20_050 {
        w.write(format!("node_modules/{}/{i}", i % 50), "x");
    }
    let ask = AddCheckpoint { folder: w.folder(), about: "x".into() };
    let e = w.folders.add_checkpoint(ask, None).await.unwrap_err();
    assert!(matches!(&e, WorkerError::Wrong { why } if why.contains(".gitignore")), "{e:?}");
}

#[tokio::test(flavor = "multi_thread")]
async fn refused_while_an_agent_works() {
    let w = World::with(&[("a", "1")]);
    let saved = w.save("x").await;
    w.write("a", "2");
    let ask = || RestoreCheckpoint { folder: w.folder(), id: saved.id.clone() };
    let busy = || vec!["s1".to_owned()];
    let e = w.folders.restore_checkpoint(ask(), busy).await.unwrap_err();
    assert_eq!(e, WorkerError::FolderBusy { sessions: busy() });
    // It starts to work while the state is saved.
    let asked = Mutex::new(0);
    let later = || {
        *asked.lock().unwrap() += 1;
        if *asked.lock().unwrap() > 1 { busy() } else { vec![] }
    };
    assert!(matches!(w.folders.restore_checkpoint(ask(), later).await, Err(WorkerError::FolderBusy { .. })));
    assert_eq!(w.read("a"), "2");
    for id in ["", "x", "../../heads/main", "1700000000000-abcdef", &format!("{}/../x", saved.id)] {
        assert_eq!(w.back(id).await.unwrap_err(), WorkerError::Missing { what: "The checkpoint".into() }, "{id}");
    }
}

/// Git has other bytes than the disk, although it says that nothing changed.
#[tokio::test(flavor = "multi_thread")]
async fn ends_of_lines_stay() {
    let w = World::with(&[(".gitattributes", "*.win text eol=crlf\n* text=auto\n")]);
    w.write("a.win", "1\r\n2\r\n");
    w.write("b", "1\r\n2\n");
    w.write("c", "1\n");
    // Younger files are always read, whatever git says.
    std::thread::sleep(Duration::from_millis(1100));
    w.commit("x");
    assert_eq!(w.git(["show", "HEAD:a.win"]), "1\n2\n");
    let (saved, files) = (w.save("x").await, w.all());
    ["a.win", "b", "c"].iter().for_each(|n| fs::remove_file(w.path(n)).unwrap());
    w.back(&saved.id).await.unwrap();
    assert_eq!(w.all(), files);
}

/// Somebody writes a file after the state was saved, just before the files go back. That would be lost.
#[tokio::test(flavor = "multi_thread")]
async fn changed_in_the_last_moment() {
    let w = World::with(&[("a", "1"), ("b", "1"), ("c", "1")]);
    let saved = w.save("x").await;
    ["a", "b", "new"].iter().for_each(|n| w.write(n, "2"));
    fs::remove_file(w.path("c")).unwrap();
    let asked = Mutex::new(0);
    let meanwhile = || {
        *asked.lock().unwrap() += 1;
        if *asked.lock().unwrap() == 2 {
            ["a", "c", "new"].iter().for_each(|n| w.write(n, "3"));
        }
        vec![]
    };
    let e = w.folders.restore_checkpoint(RestoreCheckpoint { folder: w.folder(), id: saved.id }, meanwhile).await.unwrap_err();
    assert!(matches!(&e, WorkerError::Wrong { why } if ["a (", "c (", "new ("].iter().all(|n| why.contains(n)) && !why.contains("b (")), "{e:?}");
    assert_eq!((w.read("a"), w.read("b"), w.read("c"), w.read("new")), ("3".into(), "1".into(), "3".into(), "3".into()));
}

#[tokio::test(flavor = "multi_thread")]
async fn removed_after_a_month_and_many_at_once() {
    let w = World::with(&[("a", "1")]);
    let new = w.save("new").await;
    let day = 24 * 3600 * 1000;
    let commit = w.git(["rev-parse", &format!("refs/decode/checkpoints/{}", new.id)]);
    for (days, letter) in [(31, 'a'), (29, 'b')] {
        w.git(["update-ref", &format!("refs/decode/checkpoints/{}-{letter}", new.at - days * day), commit.trim()]);
    }
    w.git(["update-ref", "refs/decode/checkpoints/not-ours", commit.trim()]);
    w.git(["pack-refs", "--all"]);
    // Twelve in the same moment, by several apps.
    let all: Vec<_> = (0..12)
        .map(|i| {
            let (f, folder) = (w.folders.clone(), w.folder());
            tokio::spawn(async move { f.add_checkpoint(AddCheckpoint { folder, about: format!("{i}") }, None).await.unwrap() })
        })
        .collect();
    for a in all {
        a.await.unwrap();
    }
    let ids: Vec<_> = list(&w).await.into_iter().map(|c| c.id).collect();
    assert!(ids.len() == 14 && ids.last().unwrap().ends_with("-b") && ids.is_sorted_by(|a, b| a > b), "{ids:?}");
    assert!(w.git(["for-each-ref"]).contains("not-ours"));
}

/// Git's own cleaning must not take them.
#[tokio::test(flavor = "multi_thread")]
async fn survives_gc() {
    let w = World::with(&[("a", "1")]);
    w.write("b", "only here");
    let saved = w.save("x").await;
    fs::remove_file(w.path("b")).unwrap();
    w.git(["gc", "-q", "--prune=now"]);
    tokio::time::sleep(Duration::from_millis(10)).await;
    w.back(&saved.id).await.unwrap();
    assert_eq!(w.read("b"), "only here");
}
