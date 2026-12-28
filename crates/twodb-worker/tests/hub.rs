//! The hub part of a worker against a real server with the plugin `decode`.
use decode::Decode;
use decode_api::*;
use serde_json::{Value, json};
use std::{collections::{BTreeMap, HashMap}, os::unix::fs::PermissionsExt, path::Path, time::Duration};
use tempfile::TempDir;
use tokio::{net::TcpListener, sync::oneshot, task::JoinHandle, time::timeout};
use twodb_client::contract::{Id, Json, Method, SpaceId};
use twodb_identity::{Login, SignIn, Ticket as SetUp};
use twodb_kernel::{OutsideCall, SignedIn};
use twodb_server::Server;
use twodb_worker::hub::{Address, Hub, Place, Settings, Shared, mcp};

struct World {
    server: Server,
    root: SignIn,
    url: String,
    port: u16,
    folder: TempDir,
    running: Option<(oneshot::Sender<()>, JoinHandle<()>)>,
}
impl World {
    async fn start() -> World {
        let folder = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let url = format!("http://localhost:{port}");
        let server = World::server(folder.path(), &url).await;
        let i = server.identity();
        let login = Login { provider: "test".into(), subject: "asha".into(), name: "Asha".into(), verified_email: None, passkey: None };
        let root = i.sign_in(login, SetUp::Setup(i.setup_code().await.unwrap().unwrap())).await.unwrap();
        let mut w = World { server, root, url, port, folder, running: None };
        w.run(listener);
        w
    }
    async fn server(folder: &Path, url: &str) -> Server {
        let all: HashMap<_, _> = [("TWODB_DATA_DIR", folder.to_str().unwrap()), ("TWODB_PUBLIC_URL", url), ("TWODB_MASTER_KEY", &"ab".repeat(32))].map(|(k, v)| (k.to_string(), v.to_string())).into();
        let settings = twodb_server::Settings::read(|n| all.get(n).cloned()).unwrap_or_else(|e| panic!("{e:?}"));
        Server::new(settings, |k| k.plugin::<Decode>()).await.unwrap_or_else(|e| panic!("{e:?}"))
    }
    fn run(&mut self, listener: TcpListener) {
        let (stop, stopped) = oneshot::channel();
        let s = self.server.clone();
        self.running = Some((stop, tokio::spawn(async move { s.run(listener, async { drop(stopped.await) }).await.unwrap() })));
    }
    async fn off(&mut self) {
        let (stop, task) = self.running.take().unwrap();
        drop(stop);
        task.abort();
        let _ = task.await;
    }
    async fn on(&mut self) {
        let listener = TcpListener::bind(("127.0.0.1", self.port)).await.unwrap();
        self.run(listener);
    }
    /// As the user, in an app.
    async fn call<M: Method>(&self, q: M) -> M::Output {
        let user = self.root.account.user();
        let call = OutsideCall { signed_in: SignedIn::User(user), workspace: self.root.open, spaces: vec![], method: M::NAME, params: serde_json::to_value(q).unwrap() };
        let r = self.server.kernel().call_from_outside(call).await.unwrap_or_else(|e| panic!("{}: {e} {:?}", M::NAME, e.detail));
        serde_json::from_value(r).unwrap()
    }
    async fn allow(&self, code: &str) {
        let by = self.server.identity().add_device(&self.root.account, None, "Phone", &[self.root.open]).await.unwrap().remove(0).key;
        let by = self.server.identity().check_key(&by).await.unwrap();
        self.server.identity().approve_pairing(&by, code).await.unwrap();
    }
    /// A worker that is signed in.
    async fn worker(&self, data: &Path, name: &str) -> Hub {
        let h = open(data, name).await;
        assert!(h.state().await.unwrap().home.is_none() && h.memory().is_none());
        let code = h.sign_in(&self.url).await.unwrap().code;
        assert_eq!(h.state().await.unwrap().code.unwrap().code, code);
        self.allow(&code).await;
        until(async || h.state().await.unwrap().home.is_some_and(|h| h.synced.is_some() && h.problem.is_none())).await;
        h
    }
}
async fn open(data: &Path, name: &str) -> Hub {
    Hub::open(Settings { data: data.into(), name: name.into(), commands: true, home: None }).await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail))
}
#[track_caller]
fn until(f: impl AsyncFn() -> bool) -> impl Future<Output = ()> {
    let at = std::panic::Location::caller();
    async move {
        let wait = async {
            while !f().await {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        };
        if timeout(Duration::from_secs(25), wait).await.is_err() {
            panic!("it did not happen: {at}");
        }
    }
}
async fn shows(h: &Hub, f: impl Fn(&Shared) -> bool) {
    let mut s = h.shared();
    let found = timeout(Duration::from_secs(25), s.wait_for(|s| f(s))).await.is_ok();
    if !found {
        let s = h.shared().borrow().clone();
        panic!("not shown: {:?} {:?} {:?} {:?} {:?}", s.instructions, s.prompts.len(), s.servers.iter().map(|s| &s.name).collect::<Vec<_>>(), s.folders, s.problems);
    }
}
fn me() -> Id<twodb_client::contract::User> {
    Id::derived("x", "nobody")
}
fn skill(name: &str) -> SkillRow {
    SkillRow { id: Id::new(), name: name.into(), description: "Use it: \"often\" # yes".into(), text: "Do it.".into(), enabled: true, edited_by: me(), edited_at: 0, scopes: Json(None), for_others: false }
}
fn server() -> McpServerRow {
    McpServerRow {
        id: Id::new(), name: "git".into(), command: Some("mcp-git".into()), arguments: Json(vec!["--token=${TOKEN}".into(), "${HOME}".into()]), variables: Json([("T".to_string(), "${TOKEN}".to_string())].into()),
        address: None, headers: Json(BTreeMap::new()), secrets: Json(vec![]), enabled: true, edited_by: me(), edited_at: 0, scopes: Json(None),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn what_is_shared_reaches_a_worker_and_works_offline() {
    let mut w = World::start().await;
    let d = tempfile::tempdir().unwrap();
    let (s, git) = (skill("review"), server());
    w.call(SaveShared { item: Shared_::Skill { row: s.clone() } }).await;
    w.call(SaveSkillFile { file: SkillFileRow { skill_id: s.id, path: "scripts/a.sh".into(), data: "ZWNobw==".into(), base64: true, executable: true } }).await;
    w.call(SaveShared { item: Shared_::Instruction { row: InstructionRow { id: InstructionRow::the_id(), text: "Be kind.".into(), edited_by: me(), edited_at: 0 } } }).await;
    w.call(SaveShared { item: Shared_::McpServer { row: git.clone() } }).await;
    w.call(SetSecret { server: git.id, name: "TOKEN".into(), value: Some("s3cret".into()) }).await;
    let sub = SubagentRow { id: Id::new(), name: "tester".into(), description: "Tests".into(), instructions: "Test it.".into(), model: Some("m".into()), tools: Json(Some(vec!["read".into()])), enabled: true, edited_by: me(), edited_at: 0, scopes: Json(None), skills: Json(None), mcp_servers: Json(None) };
    w.call(SaveShared { item: Shared_::Subagent { row: sub.clone() } }).await;

    let h = w.worker(d.path(), "divine").await;
    shows(&h, |s| !s.servers.is_empty() && s.instructions == "Be kind.").await;
    let now = h.shared().borrow().clone();
    assert_eq!(Value::Object(now.servers("/x")), json!({ "git": { "command": "mcp-git", "args": ["--token=s3cret", "${HOME}"], "env": { "T": "s3cret" } } }));
    let (skills, agents) = (now.copies.clone().unwrap().join(s.id.to_string()), now.given("/x")["agents"][0].clone());
    let text = std::fs::read_to_string(skills.join("review/SKILL.md")).unwrap();
    assert_eq!(text, "---\nname: \"review\"\ndescription: \"Use it: \\\"often\\\" # yes\"\n---\n\nDo it.\n");
    let script = skills.join("review/scripts/a.sh");
    assert_eq!((std::fs::read_to_string(&script).unwrap(), std::fs::metadata(&script).unwrap().permissions().mode() & 0o777), ("echo".into(), 0o700));
    assert_eq!((&agents["name"], &agents["instructions"], &agents["model"], &agents["tools"], &agents["skills"]), (&json!("tester"), &json!("Test it."), &json!("m"), &json!(["read"]), &Value::Null));
    // Its key can reach models and nothing that is for people.
    let m = now.models.clone().unwrap();
    assert_eq!(m.address, format!("{}/api/x/tworouter/v1", w.url));
    let access = w.server.identity().check_key(&m.key).await.unwrap();
    assert!(access.person().is_err() && access.limits().is_some());

    // Another value of a secret with the same name, a skill that is switched off, one with another name.
    w.call(SetSecret { server: git.id, name: "TOKEN".into(), value: Some("other".into()) }).await;
    shows(&h, |s| s.servers.iter().any(|s| s.how["env"]["T"] == "other")).await;
    w.call(SaveShared { item: Shared_::Skill { row: SkillRow { name: "check".into(), ..s.clone() } } }).await;
    until(async || skills.join("check/scripts/a.sh").exists() && !skills.join("review").exists()).await;
    w.call(SaveShared { item: Shared_::Skill { row: SkillRow { name: "check".into(), enabled: false, ..s.clone() } } }).await;
    until(async || !skills.join("check").exists()).await;
    w.call(SavePreference { away: true }).await;
    shows(&h, |s| s.away).await;
    let workers = w.call(Start {}).await.workers;
    assert_eq!((workers.len(), &*workers[0].name, workers[0].id), (1, "divine", h.worker().unwrap()));
    h.set_address(Some(Address { address: "100.1.1.1:4820".into(), fingerprint: "b".repeat(64) }));
    until(async || w.call(Start {}).await.workers[0].address.as_deref() == Some("100.1.1.1:4820")).await;

    // Started again without the server.
    h.close().await;
    drop(h);
    w.off().await;
    let h = open(d.path(), "divine").await;
    let now = h.shared().borrow().clone();
    assert_eq!((&*now.instructions, now.away, &now.servers[0].how["env"]["T"]), ("Be kind.", true, &json!("other")));
    let place = Place { session: "s1".into(), folder: "twodb".into() };
    h.memory().unwrap().add(&place, "folder", "Deploy", "With tags").await.unwrap();
    w.on().await;
    // By itself it would try again after a while.
    h.workspace().unwrap().sync_now().await.unwrap();
    until(async || !w.call(ListMemories { of: vec![] }).await.is_empty()).await;
    assert_eq!(w.call(ReadMemory { of: MemoryOf::Principal { name: "folder/twodb".into() }, title: "Deploy".into() }).await, "With tags");
    assert_eq!(w.call(Start {}).await.workers.len(), 1);

    // Only this user can read anything of it.
    fn all(p: &Path, out: &mut Vec<(String, u32)>) {
        for f in std::fs::read_dir(p).unwrap().flatten() {
            let m = f.metadata().unwrap();
            out.push((f.path().display().to_string(), m.permissions().mode() & 0o777));
            if m.is_dir() {
                all(&f.path(), out);
            }
        }
    }
    let mut files = vec![];
    all(&d.path().join("secrets"), &mut files);
    all(&d.path().join("shared"), &mut files);
    assert!(files.len() > 3 && files.iter().all(|f| f.1 & 0o077 == 0), "{files:?}");
    h.close().await;
}
use decode_api::Shared as Shared_;

#[tokio::test(flavor = "multi_thread")]
async fn a_memory_written_on_one_machine_is_read_on_the_other() {
    let w = World::start().await;
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (divine, mac) = (w.worker(a.path(), "divine").await, w.worker(b.path(), "mac").await);
    let place = |session: &str, folder: &str| Place { session: session.into(), folder: folder.into() };
    let ask = async |h: &Hub, p: &Place, name: &str, arguments: Value| {
        let q = json!({ "jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": { "name": name, "arguments": arguments } });
        let r = mcp::answer(h.memory().as_ref(), p, &q).await.unwrap();
        assert_eq!(r["id"], 7);
        (r["result"]["isError"] == true, r["result"]["content"][0]["text"].as_str().unwrap().to_string())
    };
    let here = place("s1", "twodb");
    let ok = |t: &str| (false, t.to_string());
    assert_eq!(ask(&divine, &here, "add_memory", json!({ "level": "folder", "title": "Deploy", "text": "With tags" })).await, ok("Saved."));
    assert_eq!(ask(&divine, &here, "add_memory", json!({ "level": "global", "title": "Deploy", "text": "Never on Friday" })).await, ok("Saved."));
    assert_eq!(ask(&divine, &here, "add_memory", json!({ "level": "session", "title": "Notes", "text": "x" })).await, ok("Saved."));
    let start = async |h: &Hub, p: &Place| {
        let q = json!({ "jsonrpc": "2.0", "id": "a", "method": "initialize", "params": { "protocolVersion": "2025-06-18" } });
        mcp::answer(h.memory().as_ref(), p, &q).await.unwrap()["result"].clone()
    };
    let there = place("other", "twodb");
    until(async || start(&mac, &there).await["instructions"].as_str().unwrap().matches("- Deploy").count() == 2).await;
    let first = start(&mac, &there).await;
    assert_eq!(first["protocolVersion"], "2025-06-18");
    assert!(!first["instructions"].as_str().unwrap().contains("Notes"), "of another session");
    assert_eq!(ask(&mac, &there, "read_memory", json!({ "title": "deploy" })).await, ok("With tags"));
    assert_eq!(ask(&mac, &there, "read_memory", json!({ "title": "Deploy", "level": "global" })).await, ok("Never on Friday"));
    assert_eq!(ask(&mac, &place("x", "fincal"), "read_memory", json!({ "title": "Deploy" })).await, ok("Never on Friday"));
    assert!(ask(&mac, &place("x", "fincal"), "read_memory", json!({ "title": "Deploy", "level": "folder" })).await.0);

    for (name, input) in [
        ("add_memory", json!({ "level": "folder", "title": "DEPLOY", "text": "again" })),
        ("add_memory", json!({ "level": "folder", "title": "", "text": "x" })),
        ("add_memory", json!({ "level": "folder", "title": "x", "text": "x".repeat(20_001) })),
        ("add_memory", json!({ "level": "other", "title": "x", "text": "x" })),
        ("add_memory", json!({ "level": "folder", "title": "x" })),
        ("update_memory", json!({ "level": "folder", "title": "gone", "text": "x" })),
        ("delete_memory", json!({ "level": "folder", "title": "gone" })),
        ("nothing", json!({})),
    ] {
        assert!(ask(&mac, &there, name, input.clone()).await.0, "{name} {input}");
    }
    assert_eq!(ask(&mac, &there, "update_memory", json!({ "level": "folder", "title": "Deploy", "new_title": "Release" })).await, ok("Changed."));
    assert_eq!(ask(&mac, &there, "update_memory", json!({ "level": "folder", "title": "release", "text": "By tag" })).await, ok("Changed."));
    until(async || ask(&divine, &here, "read_memory", json!({ "title": "Release", "level": "folder" })).await == ok("By tag")).await;
    assert!(ask(&divine, &here, "read_memory", json!({ "title": "Deploy", "level": "folder" })).await.0);
    assert!(ask(&divine, &here, "list_memories", json!({})).await.1.contains("- Release (folder, today)"));
    assert_eq!(ask(&divine, &here, "delete_memory", json!({ "level": "global", "title": "Deploy" })).await, ok("Deleted."));
    until(async || ask(&mac, &there, "read_memory", json!({ "title": "Deploy" })).await.0).await;
    // Nothing was refused by the server.
    for h in [&divine, &mac] {
        assert_eq!(h.workspace().unwrap().state().refused, 0);
    }
    // The rest of the protocol, and a machine without a hub.
    assert!(mcp::answer(None, &here, &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).await.is_none());
    let list = |m| async move { mcp::answer(m, &place("s", "f"), &json!({ "id": 1, "method": "tools/list" })).await.unwrap()["result"]["tools"].as_array().unwrap().len() };
    assert_eq!((list(divine.memory().as_ref()).await, list(None).await), (5, 0));
    assert_eq!(mcp::answer(None, &here, &json!({ "id": 1, "method": "x" })).await.unwrap()["error"]["code"], -32601);
}

#[tokio::test(flavor = "multi_thread")]
async fn folders_and_a_worker_that_is_removed() {
    let w = World::start().await;
    let d = tempfile::tempdir().unwrap();
    let h = w.worker(d.path(), "divine").await;
    let spaces = h.state().await.unwrap().home.unwrap().spaces;
    let space: SpaceId = spaces[0].id;
    h.add_folder("/home/asha/twodb", "twodb", Some(space)).await.unwrap();
    h.add_folder("/home/asha/twodb", "again", None).await.unwrap();
    h.add_folder("/", "", None).await.unwrap();
    until(async || w.call(Start {}).await.folders.len() == 2).await;
    shows(&h, |s| s.folders.iter().map(|f| (&*f.path, &*f.name)).collect::<Vec<_>>().contains(&("/home/asha/twodb", "twodb"))).await;
    let id = FolderRow::id_of(h.worker().unwrap(), "/home/asha/twodb");
    w.call(RenameFolder { id, name: "TwoDB".into() }).await;
    shows(&h, |s| s.folders.iter().any(|f| f.name == "TwoDB")).await;
    w.call(RemoveFolder { id }).await;
    shows(&h, |s| s.removed == ["/home/asha/twodb"]).await;
    h.forget_folders(&["/home/asha/twodb".into()]).unwrap();
    assert!(h.shared().borrow().removed.is_empty());
    // Used again.
    h.add_folder("/home/asha/twodb", "twodb", None).await.unwrap();
    shows(&h, |s| s.folders.len() == 2 && s.removed.is_empty()).await;

    w.call(RemoveWorker { id: h.worker().unwrap() }).await;
    // It learns that when it tells the server about itself the next time.
    h.set_address(Some(Address { address: "a:1".into(), fingerprint: "c".repeat(64) }));
    until(async || h.state().await.unwrap().home.is_none()).await;
    assert!(h.state().await.unwrap().problem.unwrap().contains("removed"));
    let now = h.shared().borrow().clone();
    assert!(now.models.is_none() && now.folders.is_empty() && now.removed.is_empty() && h.memory().is_none());

    // Signed in once more, and out.
    let code = h.sign_in(&w.url).await.unwrap().code;
    let other = h.sign_in(&w.url).await.unwrap().code;
    assert_ne!(code, other);
    w.allow(&other).await;
    until(async || h.state().await.unwrap().home.is_some_and(|h| h.synced.is_some())).await;
    until(async || w.call(Start {}).await.workers.len() == 1).await;
    assert!(h.state().await.unwrap().problem.is_none());
    let key = h.shared().borrow().models.clone().unwrap().key;
    h.sign_out().await.unwrap();
    assert!(h.state().await.unwrap().home.is_none());
    assert_eq!(w.server.identity().check_key(&key).await.err().unwrap().code, "key.revoked");
    assert!(std::fs::read_dir(d.path().join("secrets")).unwrap().next().is_none(), "no key is left");
    assert!(h.sign_in("http://192.168.1.5").await.is_err());
    h.close().await;
    let _ = &w.folder;
}

/// Claude Code and Antigravity look for skills in the home folder. What is only for a space must not be there.
#[tokio::test(flavor = "multi_thread")]
async fn skills_for_other_agents() {
    use std::fs;
    let w = World::start().await;
    let (d, home) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    fs::create_dir_all(home.path().join(".claude/skills/mine")).unwrap();
    fs::create_dir_all(home.path().join(".claude/skills/taken")).unwrap();
    std::os::unix::fs::symlink("/nowhere", home.path().join(".claude/skills/own-link")).unwrap();
    let data = d.path().canonicalize().unwrap();
    let h = Hub::open(Settings { data: data.clone(), name: "divine".into(), commands: true, home: Some(home.path().into()) }).await.unwrap_or_else(|e| panic!("{e}"));
    let code = h.sign_in(&w.url).await.unwrap().code;
    w.allow(&code).await;
    until(async || h.state().await.unwrap().home.is_some_and(|h| h.synced.is_some())).await;
    let space = w.server.kernel().workspaces().get(w.root.open).unwrap().create_space(w.root.account.user(), "Work").await.unwrap();

    let there = |dir: &Path| {
        let mut all: Vec<_> = fs::read_dir(dir).into_iter().flatten().flatten().map(|f| f.file_name().into_string().unwrap()).collect();
        all.sort();
        all.join(" ")
    };
    let (claude, agents) = (home.path().join(".claude/skills"), home.path().join(".agents/skills"));
    let save = async |s: &SkillRow| w.call(SaveShared { item: Shared_::Skill { row: s.clone() } }).await;
    let for_all = |name: &str| SkillRow { for_others: true, ..skill(name) };
    let for_work = |name: &str| SkillRow { scopes: Json(Some(vec![Scope::Space { id: space }])), ..for_all(name) };
    let (mut plain, taken) = (for_all("plain"), for_all("taken"));
    for s in [&skill("silent"), &plain, &taken, &for_work("office"), &for_all("both"), &for_work("both")] {
        save(s).await;
    }
    until(async || there(&claude) == "mine own-link plain taken" && h.shared().borrow().others.contains_key(&space)).await;
    assert!(fs::read_to_string(claude.join("plain/SKILL.md")).unwrap().contains("Do it."));
    assert!(fs::symlink_metadata(claude.join("taken")).unwrap().is_dir(), "it belongs to the user");
    assert!(!agents.exists(), "nobody reads that here");
    let problems = h.state().await.unwrap().home.unwrap().problems;
    assert!(problems.len() == 1 && problems[0].contains("`taken`"), "{problems:?}");
    // The home folder would win, so the general one of two with the same name comes over the folder of the space too.
    let of_space = h.shared().borrow().others[&space].clone();
    assert_eq!((there(&of_space.join(".claude/skills")), there(&of_space.join(".agents/skills"))), ("both office".into(), "both office".into()));
    let mine = h.shared().borrow().skills.iter().find(|s| s.name == "both" && s.scopes.is_some()).unwrap().folder.clone();
    assert_eq!(fs::read_link(of_space.join(".claude/skills/both")).unwrap(), mine);

    // Another agent is installed; one is switched off, one gets another name.
    fs::create_dir(home.path().join(".gemini")).unwrap();
    save(&SkillRow { for_others: false, ..taken }).await;
    plain.name = "simple".into();
    save(&plain).await;
    until(async || there(&claude) == "mine own-link simple taken" && there(&agents) == "simple").await;
    until(async || h.state().await.unwrap().home.unwrap().problems.is_empty()).await;
    // Started again, and signed out: only what belongs to the user is left.
    h.close().await;
    drop(h);
    let h = Hub::open(Settings { data, name: "divine".into(), commands: true, home: Some(home.path().into()) }).await.unwrap_or_else(|e| panic!("{e}"));
    assert_eq!(there(&agents), "simple");
    h.sign_out().await.unwrap();
    assert_eq!((there(&claude), there(&agents), of_space.exists()), ("mine own-link taken".into(), String::new(), false));
    h.close().await;
}
