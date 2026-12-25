//! The same tests for all stores, and what only a file can do wrong.
use agent_core::{Change, End, Entry, Item, MemoryStore, Origin, Output, Part, Poke, Reply, Session, SqliteStore, Store, When};
use rusqlite::Connection;
use std::{io::{BufRead, BufReader}, path::Path, process::{Child, Command, Stdio}, sync::Arc, time::Duration};

fn session(id: &str, parent: Option<&str>, created: i64) -> Session {
    Session { id: id.into(), parent: parent.map(Into::into), parent_call: parent.map(|_| "c1".into()), agent: Some("tester".into()), title: "T".into(), created, about: Default::default() }
}
fn user(text: &str) -> Item {
    Item::User { parts: vec![Part::Text { text: text.into() }], from: Origin::Person }
}
fn poke(id: &str) -> Poke {
    let when = When::Cron { cron: "0 9 * * *".into(), zone: "UTC".into() };
    Poke { id: id.into(), prompt: "p".into(), when, times: 5, done: 1, paused: false, created: 1, next: Some(2), due: Some("out".into()) }
}
fn code<T: std::fmt::Debug>(r: agent_core::Result<T>) -> &'static str {
    r.unwrap_err().code
}

#[tokio::test]
async fn memory() {
    all(&MemoryStore::new()).await;
    list(&MemoryStore::new()).await;
    at_once(Arc::new(MemoryStore::new())).await;
}
#[tokio::test(flavor = "multi_thread")]
async fn sqlite() {
    let dir = tempfile::tempdir().unwrap();
    all(&SqliteStore::open(dir.path().join("a.db")).unwrap()).await;
    list(&SqliteStore::open(dir.path().join("c.db")).unwrap()).await;
    at_once(Arc::new(SqliteStore::open(dir.path().join("b.db")).unwrap())).await;
}

async fn all(s: &dyn Store) {
    // Sessions.
    let one = session("one", None, 5);
    s.create(&one).await.unwrap();
    assert_eq!(code(s.create(&session("one", None, 9)).await), "session.exists");
    assert_eq!(code(s.create(&session("x", Some("nobody"), 9)).await), "session.missing");
    assert_eq!(s.session("one").await.unwrap(), Some(one));
    assert_eq!(s.session("two").await.unwrap(), None);
    // What belongs to the program around it.
    let about = serde_json::json!({ "folder": "/a 'b'", "list": [1, null] }).as_object().unwrap().clone();
    s.set_about("one", &about).await.unwrap();
    assert_eq!(s.session("one").await.unwrap().unwrap().about, about);
    assert_eq!(code(s.set_about("two", &about).await), "session.missing");
    let made = Session { about: about.clone(), ..session("made", None, 1) };
    s.create(&made).await.unwrap();
    assert_eq!(s.session("made").await.unwrap(), Some(made));
    s.delete("made").await.unwrap();
    // Entries.
    assert_eq!(s.entries("one", 0).await.unwrap(), []);
    let items = vec![user("a 'quoted' ü\0"), Item::Reply(Reply { model: "m".into(), ..Reply::default() }), Item::Result { call: "c".into(), output: Output::failed("no") }];
    let new = s.save("one", 7, items.clone().into()).await.unwrap();
    let expected: Vec<_> = (1..).zip(items).map(|(n, item)| Entry { n, at: 7, item }).collect();
    assert_eq!(new, expected);
    let last = s.save("one", 8, vec![Item::End { end: End::Done }].into()).await.unwrap();
    assert_eq!((last[0].n, last[0].at), (4, 8));
    assert_eq!(s.entries("one", 0).await.unwrap(), [new.clone(), last.clone()].concat());
    assert_eq!(s.entries("one", 3).await.unwrap(), last);
    assert_eq!(s.entries("one", 4).await.unwrap(), []);
    assert_eq!(s.entries("one", u64::MAX).await.unwrap(), []);
    // Pokes: in their order, replaced as a whole, and only if told.
    let two = Change { items: vec![], pokes: Some(vec![poke("z"), poke("a")]) };
    assert_eq!(s.save("one", 9, two).await.unwrap(), []);
    s.save("one", 9, vec![user("b")].into()).await.unwrap();
    assert_eq!(s.pokes("one").await.unwrap(), [poke("z"), poke("a")]);
    let fewer = Change { items: vec![user("c")], pokes: Some(vec![poke("a")]) };
    assert_eq!(s.save("one", 9, fewer).await.unwrap()[0].n, 6);
    assert_eq!(s.pokes("one").await.unwrap(), [poke("a")]);
    s.save("one", 9, Change { items: vec![], pokes: Some(vec![]) }).await.unwrap();
    assert_eq!(s.pokes("one").await.unwrap(), []);
    // A session that is not there.
    assert_eq!(code(s.entries("two", 0).await), "session.missing");
    assert_eq!(code(s.pokes("two").await), "session.missing");
    assert_eq!(code(s.save("two", 0, vec![user("a")].into()).await), "session.missing");
    // Children: the oldest first, only the direct ones.
    for (id, parent, created) in [("k2", "one", 20), ("k1", "one", 10), ("k3", "one", 10), ("deep", "k1", 1)] {
        s.create(&session(id, Some(parent), created)).await.unwrap();
        s.save(id, 0, Change { items: vec![user("a")], pokes: Some(vec![poke(id)]) }).await.unwrap();
    }
    let ids = |all: Vec<Session>| all.into_iter().map(|s| s.id).collect::<Vec<_>>();
    assert_eq!(ids(s.children("one").await.unwrap()), ["k1", "k3", "k2"]);
    assert_eq!(ids(s.children("deep").await.unwrap()), [""; 0]);
    // Deleted with everything, and nothing else.
    s.create(&session("other", None, 0)).await.unwrap();
    s.save("other", 0, vec![user("stays")].into()).await.unwrap();
    s.delete("k2").await.unwrap();
    assert_eq!(ids(s.children("one").await.unwrap()), ["k1", "k3"]);
    s.delete("one").await.unwrap();
    s.delete("one").await.unwrap();
    for id in ["one", "k1", "k3", "deep"] {
        assert_eq!(s.session(id).await.unwrap(), None);
        assert_eq!(code(s.entries(id, 0).await), "session.missing");
    }
    assert_eq!(s.entries("other", 0).await.unwrap().len(), 1);
    // The same id again starts empty.
    s.create(&session("one", None, 0)).await.unwrap();
    assert_eq!(s.entries("one", 0).await.unwrap(), []);
    s.create(&session("k1", None, 0)).await.unwrap();
    assert_eq!(s.pokes("k1").await.unwrap(), []);
}

/// The one that was used last comes first, without sub-agents.
async fn list(s: &dyn Store) {
    for (id, parent, created) in [("a", None, 10), ("b", None, 20), ("c", None, 30), ("d", None, 30), ("kid", Some("a"), 99)] {
        s.create(&session(id, parent, created)).await.unwrap();
    }
    s.save("a", 40, vec![user("x")].into()).await.unwrap();
    s.save("b", 5, vec![user("x")].into()).await.unwrap();
    s.save("b", 25, vec![user("x")].into()).await.unwrap();
    s.save("kid", 100, vec![user("x")].into()).await.unwrap();
    let all: Vec<_> = s.sessions().await.unwrap().into_iter().map(|(s, at)| (s.id, at)).collect();
    assert_eq!(all, [("a".into(), Some(40)), ("d".into(), None), ("c".into(), None), ("b".into(), Some(25))]);
}

async fn at_once(s: Arc<dyn Store>) {
    for id in ["a", "b"] {
        s.create(&session(id, None, 0)).await.unwrap();
    }
    let tasks: Vec<_> = (0..40).map(|i| {
        let s = s.clone();
        tokio::spawn(async move { s.save(["a", "b"][i % 2], 0, vec![user("x"), user("y")].into()).await.unwrap() })
    }).collect();
    for t in tasks {
        let new = t.await.unwrap();
        assert_eq!(new[1].n, new[0].n + 1);
    }
    for id in ["a", "b"] {
        no_gaps(&s.entries(id, 0).await.unwrap(), 40);
    }
}
fn no_gaps(e: &[Entry], count: usize) {
    assert_eq!(e.iter().map(|e| e.n).collect::<Vec<_>>(), (1..=count as u64).collect::<Vec<_>>());
}

#[tokio::test]
async fn is_there_after_opening_again() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.db");
    let s = SqliteStore::open(&path).unwrap();
    s.create(&session("one", None, 5)).await.unwrap();
    s.save("one", 1, Change { items: vec![user("a")], pokes: Some(vec![poke("p")]) }).await.unwrap();
    // The other one is still open.
    let again = SqliteStore::open(&path).unwrap();
    assert_eq!(again.entries("one", 0).await.unwrap().len(), 1);
    assert_eq!(again.pokes("one").await.unwrap(), [poke("p")]);
    again.save("one", 1, vec![user("b")].into()).await.unwrap();
    no_gaps(&s.entries("one", 0).await.unwrap(), 2);
}

#[tokio::test]
async fn is_safe_and_private() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.db");
    let s = SqliteStore::open(&path).unwrap();
    s.create(&session("one", None, 5)).await.unwrap();
    let mode: String = Connection::open(&path).unwrap().query_row("PRAGMA journal_mode", [], |r| r.get(0)).unwrap();
    assert_eq!(mode, "wal");
    #[cfg(unix)]
    for f in ["s.db", "s.db-wal"] {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(dir.path().join(f)).unwrap().permissions().mode() & 0o777, 0o600, "{f}");
    }
    assert_eq!(SqliteStore::open(dir.path().join("no/folder/s.db")).err().unwrap().code, "store");
    std::fs::write(dir.path().join("text"), "this is not a database, but a text that is long enough".repeat(20)).unwrap();
    assert_eq!(SqliteStore::open(dir.path().join("text")).err().unwrap().code, "store");
}

#[tokio::test]
async fn a_newer_file_is_refused_and_not_changed() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.db");
    let c = Connection::open(&path).unwrap();
    c.execute_batch("CREATE TABLE future(x); PRAGMA user_version=3;").unwrap();
    drop(c);
    let before = std::fs::read(&path).unwrap();
    let e = SqliteStore::open(&path).err().unwrap();
    assert_eq!(e.code, "store.newer");
    assert_eq!(std::fs::read(&path).unwrap(), before);
}

#[tokio::test]
async fn an_older_file_is_brought_up_to_date() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.db");
    let c = Connection::open(&path).unwrap();
    // As version 1 made it.
    c.execute_batch(
        r#"CREATE TABLE session(id TEXT PRIMARY KEY, parent TEXT, parent_call TEXT, agent TEXT, title TEXT NOT NULL, created INTEGER NOT NULL) STRICT;
        CREATE INDEX session_parent ON session(parent) WHERE parent IS NOT NULL;
        CREATE TABLE entry(session TEXT NOT NULL, n INTEGER NOT NULL, at INTEGER NOT NULL, item TEXT NOT NULL, PRIMARY KEY(session, n)) STRICT, WITHOUT ROWID;
        CREATE TABLE poke(session TEXT NOT NULL, place INTEGER NOT NULL, poke TEXT NOT NULL, PRIMARY KEY(session, place)) STRICT, WITHOUT ROWID;
        INSERT INTO session VALUES('one', NULL, NULL, 'tester', 'T', 5);
        INSERT INTO entry VALUES('one', 1, 7, '{"type":"started","call":"c"}');
        PRAGMA user_version=1;"#,
    )
    .unwrap();
    drop(c);
    for _ in 0..2 {
        let s = SqliteStore::open(&path).unwrap();
        assert_eq!(s.session("one").await.unwrap(), Some(session("one", None, 5)));
        assert_eq!(s.entries("one", 0).await.unwrap()[0].item, Item::Started { call: "c".into() });
        s.set_about("one", &Default::default()).await.unwrap();
    }
}

#[tokio::test]
async fn an_unknown_item_is_told() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.db");
    let s = SqliteStore::open(&path).unwrap();
    s.create(&session("one", None, 5)).await.unwrap();
    s.save("one", 1, vec![user("a"), user("b"), user("c")].into()).await.unwrap();
    let c = Connection::open(&path).unwrap();
    c.execute(r#"UPDATE entry SET item='{"type":"hologram","x":1}' WHERE n=2"#, []).unwrap();
    let e = s.entries("one", 0).await.unwrap_err();
    assert_eq!(e.code, "store.unknown");
    assert!(e.message.contains("Entry 2") && e.message.contains("newer version") && e.message.contains("hologram"), "{e}");
    // What comes after it can be read, and it can still be deleted.
    assert_eq!(s.entries("one", 2).await.unwrap().len(), 1);
    // More fields in a known item are no problem.
    c.execute(r#"UPDATE entry SET item='{"type":"started","call":"c","new":1}' WHERE n=2"#, []).unwrap();
    assert_eq!(s.entries("one", 0).await.unwrap()[1].item, Item::Started { call: "c".into() });
    s.delete("one").await.unwrap();
}

#[tokio::test]
async fn a_change_is_saved_as_a_whole_or_not_at_all() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.db");
    let s = SqliteStore::open(&path).unwrap();
    s.create(&session("one", None, 5)).await.unwrap();
    s.save("one", 1, Change { items: vec![user("a")], pokes: Some(vec![poke("p")]) }).await.unwrap();
    // The last write of the change fails.
    let c = Connection::open(&path).unwrap();
    c.execute_batch("CREATE TRIGGER no BEFORE INSERT ON poke WHEN NEW.place=1 BEGIN SELECT RAISE(ABORT, 'disk full'); END;").unwrap();
    let e = s.save("one", 1, Change { items: vec![user("b")], pokes: Some(vec![poke("q"), poke("r")]) }).await.unwrap_err();
    assert_eq!(e.code, "store");
    assert_eq!(s.entries("one", 0).await.unwrap().len(), 1);
    assert_eq!(s.pokes("one").await.unwrap(), [poke("p")]);
    c.execute_batch("DROP TRIGGER no;").unwrap();
    assert_eq!(s.save("one", 1, vec![user("b")].into()).await.unwrap()[0].n, 2);
}

/// Another process holds the file for a second. The threads of the others must go on meanwhile.
#[tokio::test]
async fn waiting_for_the_file_blocks_nobody() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.db");
    let s = SqliteStore::open(&path).unwrap();
    s.create(&session("one", None, 5)).await.unwrap();
    let c = Connection::open(&path).unwrap();
    c.execute_batch("BEGIN IMMEDIATE").unwrap();
    let mut save = tokio::spawn(async move { s.save("one", 1, vec![user("a")].into()).await });
    let mut ticks = 0;
    while ticks < 20 {
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_millis(20)) => ticks += 1,
            r = &mut save => panic!("it did not wait: {r:?}"),
        }
    }
    c.execute_batch("COMMIT").unwrap();
    assert_eq!(save.await.unwrap().unwrap()[0].n, 1);
}

const CHILD: &str = "AGENT_CORE_TEST_FILE";
/// Not a test: another process that saves without end, and says what was confirmed.
#[test]
fn child() {
    let Ok(path) = std::env::var(CHILD) else { return };
    tokio::runtime::Runtime::new().unwrap().block_on(async {
        let s = SqliteStore::open(path).unwrap();
        // It may be there already.
        let _ = s.create(&session("one", None, 0)).await;
        println!();
        for i in 0.. {
            let text = format!("{}-{i}", std::process::id());
            let mut p = poke(&text);
            p.prompt = "x".repeat(i % 7 * 1000);
            let new = s.save("one", 0, Change { items: vec![user(&text), Item::Started { call: text.clone() }], pokes: Some(vec![p]) }).await.unwrap();
            println!("saved {} {text}", new[1].n);
        }
    });
}
fn start(path: &Path) -> Child {
    let mut c = Command::new(std::env::current_exe().unwrap());
    c.args(["child", "--exact", "--nocapture"]).env(CHILD, path).stdout(Stdio::piped()).spawn().unwrap()
}
/// Kills it after `lines` confirmed ones, and gives them all.
fn kill_after(mut c: Child, lines: usize) -> Vec<(u64, String)> {
    let mut out = BufReader::new(c.stdout.take().unwrap()).lines();
    let of = |l: String| l.strip_prefix("saved ").and_then(|l| l.split_once(' ')).map(|(n, t)| (n.parse().unwrap(), t.to_string()));
    let mut all: Vec<_> = out.by_ref().map_while(Result::ok).filter_map(of).take(lines).collect();
    // At any place in the next save.
    std::thread::sleep(Duration::from_micros(lines as u64 * 137 % 1500));
    c.kill().unwrap();
    c.wait().unwrap();
    // The last line may be cut off by the kill, but only that one.
    let rest: Vec<String> = out.map_while(Result::ok).collect();
    all.extend(rest.iter().filter(|l| l.split(' ').count() == 3).filter_map(|l| of(l.clone())));
    all
}

#[tokio::test(flavor = "multi_thread")]
async fn killed_again_and_again_nothing_confirmed_is_missing() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.db");
    let mut confirmed = vec![];
    for round in 0..40 {
        confirmed.extend(kill_after(start(&path), round % 13));
        let s = SqliteStore::open(&path).unwrap();
        // Killed before it made the session.
        if s.session("one").await.unwrap().is_none() {
            continue;
        }
        let e = s.entries("one", 0).await.unwrap();
        no_gaps(&e, e.len());
        // Two entries and a poke belong together.
        assert_eq!(e.len() % 2, 0);
        for (n, text) in &confirmed {
            assert_eq!(e.get(*n as usize - 1).map(|e| &e.item), Some(&Item::Started { call: text.clone() }), "entry {n} was confirmed");
        }
        if let Some(Item::Started { call }) = e.last().map(|e| &e.item) {
            assert_eq!(&s.pokes("one").await.unwrap()[0].id, call);
        }
    }
    assert!(confirmed.len() > 200, "{}", confirmed.len());
}

#[tokio::test(flavor = "multi_thread")]
async fn two_processes_at_once() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.db");
    // Both make the file.
    let both: Vec<_> = (0..4).map(|_| start(&path)).map(|c| std::thread::spawn(move || kill_after(c, 60))).collect();
    let all: Vec<_> = both.into_iter().flat_map(|t| { let all = t.join().unwrap(); assert!(all.len() >= 60); all }).collect();
    let e = SqliteStore::open(&path).unwrap().entries("one", 0).await.unwrap();
    no_gaps(&e, e.len());
    for (n, text) in all {
        assert_eq!(e[n as usize - 1].item, Item::Started { call: text });
    }
}
