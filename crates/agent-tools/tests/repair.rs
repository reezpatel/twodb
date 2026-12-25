//! The loop with these tools, a real file for its sessions and real processes: it repairs a small project, and is killed at every save.
use agent_core::testing::{Say, Script};
use agent_core::{Agents, Change, End, Entry, Item, Message, ModelRequest, Open, Poke, Result, Session, Settings, SqliteStore, Store};
use agent_tools::{ToolSettings, Tools};
use async_trait::async_trait;
use serde_json::json;
use std::{fs, os::unix::process::ExitStatusExt, path::Path, process::Command, sync::Arc, sync::atomic::{AtomicUsize, Ordering::SeqCst}};

const DIR: &str = "AGENT_TOOLS_TEST_DIR";
const AT: &str = "AGENT_TOOLS_TEST_KILL_AT";
const WRITTEN: &str = "AGENT_TOOLS_TEST_WRITTEN";

/// Kills its own process at one save, before or after it is on the disk.
struct Deadly {
    inner: SqliteStore,
    saves: AtomicUsize,
    at: usize,
    written: bool,
}
fn die() -> ! {
    rustix::process::kill_process(rustix::process::getpid(), rustix::process::Signal::KILL).unwrap();
    unreachable!()
}
#[async_trait]
impl Store for Deadly {
    async fn create(&self, s: &Session) -> Result<()> {
        self.inner.create(s).await
    }
    async fn session(&self, id: &str) -> Result<Option<Session>> {
        self.inner.session(id).await
    }
    async fn sessions(&self) -> Result<Vec<(Session, Option<i64>)>> {
        self.inner.sessions().await
    }
    async fn set_about(&self, id: &str, about: &serde_json::Map<String, serde_json::Value>) -> Result<()> {
        self.inner.set_about(id, about).await
    }
    async fn children(&self, id: &str) -> Result<Vec<Session>> {
        self.inner.children(id).await
    }
    async fn delete(&self, id: &str) -> Result<()> {
        self.inner.delete(id).await
    }
    async fn entries(&self, session: &str, after: u64) -> Result<Vec<Entry>> {
        self.inner.entries(session, after).await
    }
    async fn pokes(&self, session: &str) -> Result<Vec<Poke>> {
        self.inner.pokes(session).await
    }
    async fn save(&self, session: &str, at: i64, change: Change) -> Result<Vec<Entry>> {
        let now = self.saves.fetch_add(1, SeqCst) + 1 == self.at;
        if now && !self.written {
            die();
        }
        let new = self.inner.save(session, at, change).await;
        if now {
            die();
        }
        new
    }
}

/// Decides only by what it sees, like a real model. Each command notes its call in `ran`, next to the project.
fn think(q: &ModelRequest) -> Say {
    let id = format!("c{}", q.messages.iter().filter(|m| matches!(m, Message::Reply(_))).count());
    let test = || Say::text("I run the test.").call(&id, "shell", json!({ "command": format!("echo {id} >> ../ran; sh test.sh") }));
    let read = || Say::nothing().call(&id, "grep", json!({ "pattern": "add" })).call(&format!("{id}b"), "read", json!({ "path": "calc.sh" }));
    let Some(Message::Result { name, text, failed, .. }) = q.messages.last() else { return test() };
    match (name.as_str(), failed) {
        ("shell", false) if text.contains("all good") => Say::text("Repaired."),
        ("shell", true) if text.contains("add is wrong") => read(),
        ("shell", _) => test(),
        ("read", false) if text.contains("$1 - $2") => Say::nothing().call(&id, "edit", json!({ "path": "calc.sh", "edits": [{ "old": "$1 - $2", "new": "$1 + $2" }] })),
        ("read", false) | ("edit", false) => test(),
        ("edit", true) => read(),
        other => panic!("{other:?}: {text}"),
    }
}

/// Not a test: the program that is killed. It opens the session, goes on, and gives a turn if there was none yet.
#[test]
fn child() {
    let Ok(dir) = std::env::var(DIR) else { return };
    let (dir, at) = (Path::new(&dir), std::env::var(AT).unwrap().parse().unwrap());
    tokio::runtime::Runtime::new().unwrap().block_on(async {
        let inner = SqliteStore::open(dir.join("s.db")).unwrap();
        let s = Session { id: "one".into(), parent: None, parent_call: None, agent: None, title: "Repair".into(), created: 0, about: Default::default() };
        if inner.session("one").await.unwrap().is_none() {
            inner.create(&s).await.unwrap();
        }
        let store = Arc::new(Deadly { inner, saves: AtomicUsize::new(0), at, written: std::env::var(WRITTEN).is_ok() });
        let agents = Agents::builder(store.clone(), Script::answering(think)).build();
        let tools = Tools::new(ToolSettings::new(dir.join("project"), dir.join("outputs"))).unwrap();
        let mut settings = Settings::new("m", "Repair the project.");
        settings.tools = tools.all();
        let a = agents.open("one", settings).await.unwrap();
        let turn = match a.resume().await.unwrap() {
            Some(t) => t,
            None if store.entries("one", 0).await.unwrap().is_empty() => a.prompt_text("The test fails. Repair it.").await.unwrap(),
            None => return,
        };
        assert_eq!(turn.end().await.unwrap(), Some(End::Done));
        fs::write(dir.join("saves"), store.saves.load(SeqCst).to_string()).unwrap();
    });
}

/// `true`: it came to its end, `false`: it was killed.
fn start(dir: &Path, at: usize, written: bool) -> bool {
    let mut c = Command::new(std::env::current_exe().unwrap());
    c.args(["child", "--exact", "--nocapture"]).env(DIR, dir).env(AT, at.to_string());
    if written {
        c.env(WRITTEN, "1");
    }
    let out = c.output().unwrap();
    assert!(out.status.success() || out.status.signal() == Some(9), "{}", String::from_utf8_lossy(&out.stderr));
    out.status.success()
}
fn project() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path().join("project");
    fs::create_dir(&p).unwrap();
    fs::write(p.join("calc.sh"), "add() {\n    echo $(($1 - $2))\n}\n").unwrap();
    fs::write(p.join("test.sh"), ". ./calc.sh\n[ \"$(add 2 3)\" = 5 ] || { echo add is wrong; exit 1; }\necho all good\n").unwrap();
    dir
}
async fn check(dir: &Path, what: &str) {
    assert_eq!(fs::read_to_string(dir.join("project/calc.sh")).unwrap(), "add() {\n    echo $(($1 + $2))\n}\n", "{what}");
    let ran = fs::read_to_string(dir.join("ran")).unwrap();
    let mut once: Vec<&str> = ran.lines().collect();
    once.sort();
    once.dedup();
    assert_eq!(once.len(), ran.lines().count(), "{what}: a command ran twice: {ran}");
    let s = SqliteStore::open(dir.join("s.db")).unwrap();
    let items: Vec<Item> = s.entries("one", 0).await.unwrap().into_iter().map(|e| e.item).collect();
    let count = |f: fn(&Item) -> bool| items.iter().filter(|i| f(i)).count();
    assert_eq!((count(|i| matches!(i, Item::User { .. })), count(|i| matches!(i, Item::End { end: End::Done }))), (1, 1), "{what}");
    // Nothing is left open.
    let agents = Agents::builder(Arc::new(s), Script::new([])).build();
    assert_eq!(agents.open("one", Settings::new("m", "")).await.unwrap().open_turn().await.unwrap(), Open::Nothing, "{what}");
}

#[tokio::test(flavor = "multi_thread")]
async fn killed_at_every_save() {
    let dir = project();
    assert!(start(dir.path(), 0, false));
    check(dir.path(), "without a kill").await;
    let saves: usize = fs::read_to_string(dir.path().join("saves")).unwrap().parse().unwrap();
    assert!(saves > 10, "{saves}");
    for at in 1..=saves {
        for written in [false, true] {
            let what = format!("save {at} of {saves}, written {written}");
            let dir = project();
            assert!(!start(dir.path(), at, written), "{what}: it was not killed");
            assert!(start(dir.path(), 0, false), "{what}");
            check(dir.path(), &what).await;
        }
    }
}

/// It gets a little further each time. With fewer saves, it would never get past reading again what it has to know before it edits.
#[tokio::test(flavor = "multi_thread")]
async fn killed_again_and_again() {
    for each in [7, 9, 12] {
        let dir = project();
        let kills = (0..50).take_while(|_| !start(dir.path(), each, true)).count();
        assert!((1..50).contains(&kills), "{each}: {kills} kills");
        check(dir.path(), &format!("every {each} saves")).await;
    }
}
