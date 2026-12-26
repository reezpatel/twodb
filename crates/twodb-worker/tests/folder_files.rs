//! Search, looking at files, and uploads.
mod folder_world;
use base64::{Engine, engine::general_purpose::STANDARD};
use folder_world::*;
use std::{fs, os::unix::fs::symlink, path::Path, time::{Duration, Instant}};
use twodb_worker::folder::Folders;
use worker_api::*;

async fn find(w: &World, text: &str) -> Found {
    w.folders.find(Find { folder: w.folder(), session: Some("s".into()), text: text.into() }).await
}
async fn paths(w: &World, text: &str) -> Vec<String> {
    find(w, text).await.files.into_iter().map(|f| f.path).collect()
}
/// The system tells about changes a moment later.
async fn soon(w: &World, text: &str, is: &[&str]) {
    let start = Instant::now();
    loop {
        let now = paths(w, text).await;
        if now == is {
            return;
        }
        assert!(start.elapsed() < Duration::from_secs(5), "{text}: {now:?} instead of {is:?}");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn order_and_letters() {
    let w = World::with(&[("src/main.rs", ""), ("main/lib/other.txt", ""), ("src/domain.rs", ""), ("docs/über uns.md", ""), ("README.md", ""), ("src/a.rs", ""), ("lib/a.rs", "")]);
    let f = find(&w, "srvmain").await;
    assert!(f.files.is_empty());
    let f = find(&w, "main").await.files;
    assert_eq!(f.iter().map(|f| &f.path[..]).collect::<Vec<_>>(), ["main/", "src/main.rs", "src/domain.rs", "main/lib/", "main/lib/other.txt"]);
    assert_eq!((&f[1].matched[..], f[1].ignored, f[1].outside), (&[4, 5, 6, 7][..], false, false));
    assert_eq!(paths(&w, "srcmai").await, ["src/main.rs", "src/domain.rs"]);
    assert_eq!(paths(&w, "src/ma").await[0], "src/main.rs");
    assert_eq!(find(&w, "src/main.rs:10-40").await.files[0].path, "src/main.rs");
    // Counted in letters, not in bytes.
    let f = find(&w, "uns").await.files;
    assert_eq!((&f[0].path[..], &f[0].matched[..]), ("docs/über uns.md", &[10, 11, 12][..]));
    assert_eq!(paths(&w, "uber").await, ["docs/über uns.md"]);
    // Used ones first, changed ones after that.
    assert_eq!(paths(&w, "a.rs").await[0], "lib/a.rs");
    w.write("src/a.rs", "changed");
    // What is changed is looked up beside the search, which takes long on a busy machine.
    let start = Instant::now();
    while paths(&w, "a.rs").await[0] != "src/a.rs" {
        assert!(start.elapsed() < Duration::from_secs(30), "the changed file does not come first");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    w.folders.used("s", &w.path("lib/a.rs").display().to_string());
    assert_eq!(paths(&w, "a.rs").await[0], "lib/a.rs");
    // Nothing typed yet.
    w.folders.used("s", "README.md");
    w.folders.used("s", "gone");
    assert_eq!(paths(&w, "").await, ["README.md", "lib/a.rs", "src/a.rs"]);
    w.folders.forget_session("s");
    assert_eq!(paths(&w, "").await, ["src/a.rs"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn always_as_it_is_now() {
    let w = World::with(&[("keep", ""), (".gitignore", "*.log\nout/\n")]);
    w.write("out/zebra", "");
    assert!(paths(&w, "zebra").await.is_empty());
    w.write("zebra", "");
    soon(&w, "zebra", &["zebra"]).await;
    fs::rename(w.path("zebra"), w.path("zebra2")).unwrap();
    soon(&w, "zebra", &["zebra2"]).await;
    fs::remove_file(w.path("zebra2")).unwrap();
    soon(&w, "zebra", &[]).await;
    // Folders in new folders, made at once.
    w.write("n/e/w/zebra", "");
    soon(&w, "zebra", &["n/e/w/zebra"]).await;
    w.write("n/e/w/zebra.log", "");
    w.write("n/e/zebra3", "");
    soon(&w, "zebra", &["n/e/zebra3", "n/e/w/zebra"]).await;
    // Moved, and then changed at its new place and at the old one.
    fs::rename(w.path("n"), w.path("m")).unwrap();
    soon(&w, "zebra", &["m/e/zebra3", "m/e/w/zebra"]).await;
    w.write("m/e/w/zebra4", "");
    w.write("n/zebra5", "");
    soon(&w, "zebra", &["n/zebra5", "m/e/zebra3", "m/e/w/zebra", "m/e/w/zebra4"]).await;
    fs::remove_dir_all(w.path("m")).unwrap();
    fs::remove_dir_all(w.path("n")).unwrap();
    soon(&w, "zebra", &[]).await;
    // Other rules.
    w.write(".gitignore", "*.log\n");
    soon(&w, "zebra", &["out/zebra"]).await;
    w.write("out/.gitignore", "zebra\n");
    soon(&w, "zebra", &[]).await;
    w.write("out/.gitignore", "");
    soon(&w, "zebra", &["out/zebra"]).await;
    w.write(".git/info/exclude", "zebra\n");
    soon(&w, "zebra", &[]).await;
}

/// Changes at random while somebody types. In the end the list is right.
#[tokio::test(flavor = "multi_thread")]
async fn random_changes() {
    for seed in 1..=20 {
        let mut d = Dice(seed * 6151);
        let w = World::empty();
        w.write("q/start", "");
        for i in 0..300 {
            let p = format!("q{}/q{}/q{}", d.roll(3), d.roll(3), d.roll(4));
            let dir = w.path(Path::new(&p).parent().unwrap());
            match d.roll(6) {
                0 => drop(fs::remove_dir_all(dir)),
                1 => drop(fs::rename(dir, w.path(format!("q{}/q{}", d.roll(3), d.roll(3))))),
                2 => drop(fs::remove_file(w.path(&p))),
                _ => w.write(&p, ""),
            }
            if i % 7 == 0 {
                paths(&w, "q").await;
            }
        }
        let mut real: Vec<String> = w.all().keys().map(|p| p.display().to_string()).collect();
        real.sort();
        let start = Instant::now();
        loop {
            // Each of them, as only 20 are shown for one question.
            let mut found = vec![];
            for a in ["q/", "q0/q0/", "q0/q1/", "q0/q2/", "q1/q0/", "q1/q1/", "q1/q2/", "q2/q0/", "q2/q1/", "q2/q2/"] {
                found.extend(paths(&w, a).await.into_iter().filter(|p| p.starts_with(a) && !p.ends_with('/')));
            }
            (found.sort(), found.dedup());
            if found == real {
                break;
            }
            assert!(start.elapsed() < Duration::from_secs(5), "seed {seed}: {found:?} instead of {real:?}");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn links_and_strange_names() {
    let w = World::empty();
    w.write("real/deep/file", "");
    symlink("..", w.path("real/circle")).unwrap();
    symlink(".", w.path("self")).unwrap();
    symlink("nowhere", w.path("broken")).unwrap();
    for n in ["with space", "line\nbreak", "crab 🦀", "-rf"] {
        w.write(n, "");
    }
    assert_eq!(paths(&w, "file").await, ["real/deep/file"]);
    assert_eq!(paths(&w, "circle").await, ["real/circle/"]);
    assert_eq!(paths(&w, "self").await, ["self/"]);
    assert_eq!(paths(&w, "broken").await, ["broken"]);
    assert_eq!(paths(&w, "h s").await, ["with space"]);
    assert_eq!(paths(&w, "🦀").await, ["crab 🦀"]);
    assert_eq!(paths(&w, "break").await, ["line\nbreak"]);
    assert_eq!(paths(&w, "-rf").await, ["-rf"]);
    assert!(paths(&w, "🦀🦀").await.is_empty() && paths(&w, " ").await.len() <= 20);
}

#[tokio::test(flavor = "multi_thread")]
async fn typed_in_full() {
    let w = World::with(&[("a", ""), (".gitignore", ".env\nout/\n")]);
    w.write(".env", "x");
    w.write("out/deep/file", "x");
    let one = |f: Found| f.files.into_iter().map(|f| (f.path, f.ignored, f.outside)).next();
    assert!(paths(&w, ".en").await.is_empty());
    assert_eq!(one(find(&w, ".env").await), Some((".env".into(), true, false)));
    assert_eq!(one(find(&w, "out/deep/file").await), Some(("out/deep/file".into(), true, false)));
    assert_eq!(one(find(&w, "out").await), Some(("out/".into(), true, false)));
    assert_eq!(one(find(&w, w.path("a").to_str().unwrap()).await), Some(("a".into(), false, false)));
    // Outside.
    let other = w.temp.path().canonicalize().unwrap().join("other");
    fs::create_dir(&other).unwrap();
    fs::write(other.join("file one"), "").unwrap();
    fs::write(other.join("file two"), "").unwrap();
    let text = other.display().to_string();
    assert_eq!(one(find(&w, &text).await), Some((format!("{text}/"), false, true)));
    assert_eq!(paths(&w, &format!("{text}/file")).await, [format!("{text}/file one"), format!("{text}/file two")]);
    assert!(paths(&w, "../other/file one").await.is_empty(), "only with a full path");
    fs::write(home().join("in-home"), "").unwrap();
    assert_eq!(one(find(&w, "~/in-home").await), Some((home().join("in-home").display().to_string(), false, true)));
    // The hub shows nothing outside.
    let f = w.no_commands();
    let ask = |text: &str| f.find(Find { folder: w.folder(), session: None, text: text.into() });
    symlink("/etc", w.path("etc")).unwrap();
    for t in ["/etc/passwd", "/etc", "/etc/pass", "etc/passwd", "/../etc/passwd"] {
        assert!(ask(t).await.files.iter().all(|f| f.path == "etc/"), "{t}");
    }
}

/// The goal is 50 ms for each letter.
#[tokio::test(flavor = "multi_thread")]
async fn two_hundred_thousand_paths() {
    let w = World::empty();
    let words = ["server", "client", "model", "view", "index", "utils", "render", "config"];
    for i in 0..2000 {
        let dir = w.path(format!("packages/{}{}/{}{i}", words[i % 8], i / 100, words[(i / 8) % 8]));
        fs::create_dir_all(&dir).unwrap();
        for j in 0..104 {
            fs::File::create(dir.join(format!("{}_{}{j}.rs", words[j % 8], words[(i + j) % 8]))).unwrap();
        }
    }
    fs::File::create(w.path("srvmain.rs")).unwrap();
    let start = Instant::now();
    let first = find(&w, "s").await;
    println!("first list: {:?}", start.elapsed());
    assert!(first.cut, "it says that this is not all");
    let mut times = vec![];
    let text = "serverrenderclient1.rs";
    for _ in 0..3 {
        for i in 1..=text.len() {
            let start = Instant::now();
            let f = find(&w, &text[..i]).await;
            times.push(start.elapsed());
            assert!(!f.files.is_empty() && f.files.len() <= 20, "{}", &text[..i]);
        }
    }
    assert_eq!(paths(&w, "srvmain").await, ["srvmain.rs"], "near ones are always there");
    times.sort();
    println!("200,000 paths, each letter: middle {:?}, slowest {:?}", times[times.len() / 2], times.last().unwrap());
    // A machine that is busy with other things is slower.
    assert!(times[times.len() / 2] < Duration::from_millis(250));
    // While a new file changes the list.
    w.write("packages/quagga", "");
    let start = Instant::now();
    soon(&w, "quagga", &[]).await;
    println!("after a change, with the list full: {:?}", start.elapsed());
}

#[tokio::test(flavor = "multi_thread")]
async fn looks_at_files() {
    let w = World::empty();
    let read = |p: &str| w.folders.read(ReadFile { folder: w.folder(), path: p.into() });
    w.write("a", "text\n");
    w.write("bin", [0, 159]);
    w.write("latin", [b'a', 0xe4]);
    w.write("long", "ü".repeat(600_000));
    let is = |f: FileText| (f.text, f.size, f.cut);
    assert_eq!(is(read("a").await.unwrap()), (Some("text\n".into()), 5, false));
    assert_eq!(is(read(w.path("a").to_str().unwrap()).await.unwrap()).1, 5);
    assert_eq!(is(read("bin").await.unwrap()), (None, 2, false));
    assert_eq!(is(read("latin").await.unwrap()).0, None);
    let long = is(read("long").await.unwrap());
    assert_eq!((long.0.unwrap().chars().count(), long.1, long.2), (500_000, 1_200_000, true));
    w.write("odd", format!("a{}", "ü".repeat(600_000)));
    assert_eq!(is(read("odd").await.unwrap()).0.unwrap().len(), 999_999, "never half a letter");
    std::process::Command::new("mkfifo").arg(w.path("pipe")).status().unwrap();
    for p in [".", "missing", "pipe", "/dev/zero", "a/b", ""] {
        assert!(matches!(tokio::time::timeout(Duration::from_secs(5), read(p)).await.unwrap(), Err(WorkerError::PathWrong { .. })), "{p}");
    }
    let f = w.no_commands();
    symlink("/etc/passwd", w.path("link")).unwrap();
    let up = format!("{}etc/passwd", "../".repeat(30));
    for p in ["/etc/passwd", "link", &up] {
        assert!(read(p).await.is_ok());
        assert!(matches!(f.read(ReadFile { folder: w.folder(), path: p.into() }).await, Err(WorkerError::PathWrong { .. })), "{p}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn the_list_of_folders() {
    let w = World::new();
    let other = w.temp.path().canonicalize().unwrap().join("other");
    fs::create_dir(&other).unwrap();
    let add = |p: &Path, name: Option<&str>| w.folders.add_folder(AddFolder { path: p.display().to_string(), name: name.map(Into::into) });
    let one = add(&w.at, None).await.unwrap();
    assert_eq!((one.name.as_str(), one.git, one.missing), ("repo", true, false));
    add(&other, Some(" Other one ")).await.unwrap();
    symlink(&other, w.path("link")).unwrap();
    add(&w.path("link"), None).await.unwrap();
    let names = |all: Vec<FolderInfo>| all.into_iter().map(|f| (f.name, f.git, f.missing)).collect::<Vec<_>>();
    assert_eq!(names(w.folders.folders().await), [("Other one".into(), false, false), ("repo".into(), true, false)]);
    w.folders.folder_used(&w.folder()).await;
    fs::remove_dir(&other).unwrap();
    // Also after a restart.
    let again = Folders::new(settings(w.temp.path())).unwrap();
    assert_eq!(names(again.folders().await), [("repo".into(), true, false), ("Other one".into(), false, true)]);
    assert!(matches!(add(&other, None).await, Err(WorkerError::PathWrong { .. })));
    assert!(matches!(add(Path::new("relative"), None).await, Err(WorkerError::PathWrong { .. })));
    // Many at once: none is lost.
    let all: Vec<_> = (0..20)
        .map(|i| {
            w.write(format!("many/{i}/x"), "");
            let (f, path) = (w.folders.clone(), w.path(format!("many/{i}")).display().to_string());
            tokio::spawn(async move { f.add_folder(AddFolder { path, name: None }).await.unwrap() })
        })
        .collect();
    for a in all {
        a.await.unwrap();
    }
    assert_eq!(w.folders.folders().await.len(), 22);

    let browse = |f: &Folders, path: Option<String>| {
        let f = f.clone();
        async move { f.browse(BrowseFolders { path }).await }
    };
    fs::create_dir(w.path(".hidden")).unwrap();
    fs::create_dir(w.path("Zoo")).unwrap();
    let b = browse(&w.folders, Some(w.folder())).await.unwrap();
    assert_eq!((b.folders, b.parent), (vec!["many".into(), "Zoo".into(), ".git".into(), ".hidden".into()], w.at.parent().map(|p| p.display().to_string())));
    assert_eq!(browse(&w.folders, None).await.unwrap().path, home().display().to_string());
    assert!(browse(&w.folders, Some("/does/not/exist".into())).await.is_err());
    let hub = w.no_commands();
    let b = browse(&hub, None).await.unwrap();
    assert_eq!((b.path, b.parent), (w.at.parent().unwrap().display().to_string(), None), "not above the root");
    assert!(browse(&hub, Some("/".into())).await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn uploads() {
    let w = World::empty();
    let send = |f: &Folders, name: &str, data: &[u8]| {
        let (f, ask) = (f.clone(), UploadFile { name: name.into(), kind: "image/png".into(), data: STANDARD.encode(data) });
        async move { f.upload(ask).await }
    };
    let f = &w.folders;
    let (kept, unused) = (send(f, "../a b.png", b"123").await.unwrap(), send(f, "x", b"1").await.unwrap());
    let u = f.use_upload(&kept).await.unwrap();
    assert_eq!((&u.name[..], &u.kind[..], fs::read(&u.path).unwrap()), ("../a b.png", "image/png", b"123".to_vec()));
    assert!(u.path.ends_with("a b.png") && u.path.starts_with(w.temp.path().canonicalize().unwrap().join("data/uploads")));
    // Two days later.
    for id in [&kept, &unused] {
        let about = w.temp.path().join("data/uploads").join(id).join("about.json");
        let mut v: serde_json::Value = serde_json::from_slice(&fs::read(&about).unwrap()).unwrap();
        v["at"] = (v["at"].as_i64().unwrap() - 2 * 24 * 3600 * 1000).into();
        fs::write(about, v.to_string()).unwrap();
    }
    let new = send(f, "y", b"1").await.unwrap();
    let again = Folders::new(settings(w.temp.path())).unwrap();
    assert!(again.use_upload(&kept).await.is_ok() && again.use_upload(&new).await.is_ok());
    let missing = |r: Result<_, WorkerError>| assert!(matches!(r.map(|_| ()), Err(WorkerError::Missing { .. })));
    missing(again.use_upload(&unused).await);
    missing(again.use_upload("../../repo").await);
    again.drop_upload(&kept).await;
    missing(again.use_upload(&kept).await);
    assert!(!u.path.exists());
    assert!(send(f, "large", &vec![0; 20_000_000]).await.is_ok());
    assert!(matches!(send(f, "large", &vec![0; 20_000_001]).await, Err(WorkerError::Wrong { .. })));
    let bad = UploadFile { name: "x".into(), kind: String::new(), data: "%%%".into() };
    assert!(matches!(f.upload(bad).await, Err(WorkerError::Wrong { .. })));
}
