//! A worker that is signed in to a real server: what is shared reaches its agents, and they have a memory.
use crate::{
    sessions::{log, over, prompt, said, session, text},
    world::{App, Model, World},
};
use decode::Decode;
use decode_api::*;
use serde_json::{Value, json};
use std::{collections::HashMap, fs, time::Duration};
use tempfile::TempDir;
use tokio::net::TcpListener;
use twodb_client::contract::{Id, Json, Method, Result, UserId};
use twodb_identity::{Login, SignIn, Ticket as SetUp};
use twodb_kernel::{OutsideCall, SignedIn};
use twodb_server::Server;

pub struct Hub {
    pub server: Server,
    pub root: SignIn,
    pub url: String,
    /// Where the editors are: the same server under another name.
    pub editor: String,
    stop: Option<tokio::sync::oneshot::Sender<()>>,
    folder: TempDir,
}
impl Hub {
    pub async fn start() -> Hub {
        let folder = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://localhost:{}", listener.local_addr().unwrap().port());
        let editor = url.replace("localhost", "127.0.0.1");
        let all: HashMap<_, _> = [("TWODB_EDITOR_URL", editor.as_str()), ("TWODB_DATA_DIR", folder.path().to_str().unwrap()), ("TWODB_PUBLIC_URL", &url), ("TWODB_MASTER_KEY", &"ab".repeat(32))].map(|(k, v)| (k.to_string(), v.to_string())).into();
        let settings = twodb_server::Settings::read(|n| all.get(n).cloned()).unwrap_or_else(|e| panic!("{e:?}"));
        let server = Server::new(settings, |k| k.record_pushes().plugin::<Decode>().plugin::<dispatch::Dispatch>()).await.unwrap_or_else(|e| panic!("{e:?}"));
        let i = server.identity();
        let login = Login { provider: "test".into(), subject: "asha".into(), name: "Asha".into(), verified_email: None, passkey: None };
        let root = i.sign_in(login, SetUp::Setup(i.setup_code().await.unwrap().unwrap())).await.unwrap();
        let s = server.clone();
        let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
        tokio::spawn(async move { s.run(listener, async { drop(stopped.await) }).await });
        Hub { server, root, url, editor, stop: Some(stop), folder }
    }
    /// All browsers have signed in half an hour ago.
    pub fn a_while_later(&self) {
        let c = rusqlite::Connection::open(self.folder.path().join("server.sqlite")).unwrap();
        c.busy_timeout(Duration::from_secs(5)).unwrap();
        assert!(c.execute("UPDATE browser SET created = created - 1800000", []).unwrap() > 0);
    }
    /// Which secrets of a plugin are saved in the workspace.
    pub fn secrets(&self, plugin: &str) -> Vec<String> {
        let c = rusqlite::Connection::open(self.folder.path().join(self.root.open.to_string()).join("db.sqlite")).unwrap();
        let mut q = c.prepare("SELECT key FROM _kernel_kv WHERE plugin = ?1 AND secret = 1").unwrap();
        q.query_map([plugin], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect()
    }
    /// Nobody reaches it any more.
    pub async fn ends(&mut self) {
        drop(self.stop.take());
        let address = self.url.strip_prefix("http://").unwrap();
        while tokio::net::TcpStream::connect(address).await.is_ok() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
    /// As the user, in an app.
    pub async fn call<M: Method>(&self, q: M) -> M::Output {
        self.call_as(self.root.account.user(), q).await.unwrap_or_else(|e| panic!("{}: {e} {:?}", M::NAME, e.detail))
    }
    pub async fn call_as<M: Method>(&self, user: UserId, q: M) -> Result<M::Output> {
        let call = OutsideCall { signed_in: SignedIn::User(user), workspace: self.root.open, spaces: vec![], method: M::NAME, params: serde_json::to_value(q).unwrap() };
        self.server.kernel().call_from_outside(call).await.map(|r| serde_json::from_value(r).unwrap())
    }
    pub async fn sign_in(&self, a: &mut App) {
        let code = a.call("worker.hub.sign_in", json!({ "server": self.url })).await["code"].as_str().unwrap().to_string();
        self.allow(&code).await;
        until(a, "worker.hub.state", json!({}), |v| v["home"]["synced"].is_number() && v["home"]["problem"].is_null()).await;
    }
    /// The user enters the code of a worker.
    async fn allow(&self, code: &str) {
        let by = self.server.identity().add_device(&self.root.account, None, "Phone", &[self.root.open]).await.unwrap().remove(0).key;
        let by = self.server.identity().check_key(&by).await.unwrap();
        self.server.identity().approve_pairing(&by, code).await.unwrap();
    }
    /// Once there are some.
    async fn folders(&self) -> Vec<FolderInfo> {
        for _ in 0..300 {
            let all = self.call(Start {}).await.folders;
            if !all.is_empty() {
                return all;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("no folder came");
    }
    async fn share(&self, item: Shared) {
        self.call(SaveShared { item }).await;
    }
    fn instruction(&self, text: &str) -> Shared {
        Shared::Instruction { row: InstructionRow { id: InstructionRow::the_id(), text: text.into(), edited_at: 0, edited_by: self.root.account.user() } }
    }
}
pub async fn until(a: &mut App, method: &str, params: Value, good: impl Fn(&Value) -> bool) -> Value {
    for _ in 0..300 {
        let v = a.call(method, params.clone()).await;
        if good(&v) {
            return v;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("{method} does not become as it should: {}", a.call(method, params).await);
}
/// The first message of each request to the model.
fn system(m: &Model) -> String {
    m.requests.lock().unwrap().last().unwrap()["messages"][0]["content"].to_string()
}
fn tools(m: &Model) -> Vec<String> {
    m.requests.lock().unwrap().last().unwrap()["tools"].as_array().unwrap().iter().map(|t| t["function"]["name"].as_str().unwrap().into()).collect()
}
async fn started(options: &[&str], agents: Value) -> (World, Model) {
    let model = Model::start().await;
    let w = World::new(options);
    let file = w.path("settings.json");
    fs::write(&file, json!({ "decode": { "address": model.address, "key": "sk-test", "model": "test" }, "agents": agents }).to_string()).unwrap();
    let all: Vec<_> = options.iter().copied().chain(["--config", file.to_str().unwrap()]).collect();
    let mut w = w.with(&all);
    w.start().await;
    (w, model)
}
async fn say(a: &mut App, s: &str, id: &str, what: &str, after: u64) -> (String, u64) {
    prompt(a, s, id, text(what)).await;
    let all = log(a, s, after, over).await;
    (said(&all), all.last().unwrap()["n"].as_u64().unwrap())
}

async fn what_is_shared_and_the_memory(options: &[&str]) {
    let hub = Hub::start().await;
    let (w, model) = started(options, json!([])).await;
    let mut a = w.app().await;
    // Not signed in: it works, without memory.
    let s = session(&mut a, &w).await;
    let (_, n) = say(&mut a, &s, "p1", "say Hi", 0).await;
    assert!(!tools(&model).iter().any(|t| t.contains("memor")), "{:?}", tools(&model));

    hub.share(hub.instruction("Always write in rhymes.")).await;
    let user = hub.root.account.user();
    hub.share(Shared::Prompt { row: PromptRow { id: Id::new(), name: "greet".into(), description: "Greets".into(), text: "say Hello $ARGUMENTS".into(), edited_at: 0, edited_by: user } }).await;
    hub.call(SaveMemory { of: MemoryOf::Principal { name: "folder/project".into() }, title: "Where the tests are".into(), text: "In /tests.".into(), was: None }).await;
    hub.sign_in(&mut a).await;

    // The session that is open already gets it with its next message.
    let folders = hub.folders().await;
    assert_eq!(folders.iter().map(|f| (&*f.folder.path, &*f.folder.name)).collect::<Vec<_>>(), [(&*w.project(), "project")]);
    until(&mut a, "worker.compose.commands", json!({ "agent": "decode", "folder": w.project(), "session": s }), |v| v.to_string().contains("greet")).await;
    let (said, _) = say(&mut a, &s, "p2", "/greet you", n).await;
    assert_eq!(said, "Hello you");
    let first = system(&model);
    assert!(first.contains("rhymes") && first.contains("Where the tests are"), "{first}");
    assert!(tools(&model).iter().any(|t| t.contains("read_memory")), "{:?}", tools(&model));

    // Removed from the list: its sessions go to the archive, and stay there.
    hub.call(RemoveFolder { id: folders[0].folder.id }).await;
    until(&mut a, "worker.session.list", json!({}), |v| v == &json!([])).await;
    assert_eq!(a.call("worker.session.list", json!({ "archived": true })).await.as_array().unwrap().len(), 1);
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert!(hub.call(Start {}).await.folders.is_empty());
    // A new session there brings it back.
    session(&mut a, &w).await;
    hub.folders().await;
    assert_eq!(a.call("worker.session.list", json!({})).await.as_array().unwrap().len(), 1);

    // Signed out: nothing of it is left.
    a.call("worker.hub.sign_out", json!({})).await;
    let s = session(&mut a, &w).await;
    say(&mut a, &s, "p3", "say Bye", 0).await;
    assert!(!system(&model).contains("rhymes") && !tools(&model).iter().any(|t| t.contains("memor")));
    // Its key is not written anywhere where others look.
    let log = w.log();
    assert!(!log.contains("tdb_") && !log.contains("Bearer"), "{log}");
}
/// Two folders on one machine, in two spaces.
#[tokio::test(flavor = "multi_thread")]
async fn each_folder_gets_what_is_for_it() {
    let hub = Hub::start().await;
    let odd = std::path::Path::new(env!("CARGO_BIN_EXE_twodb-worker")).parent().unwrap().join("examples/odd-agent");
    let (w, model) = started(&[], json!([{ "id": "odd", "name": "Odd", "command": odd, "env": { "ODD": "resume http folders", "ODD_DATA": "/tmp" } }])).await;
    let mut a = w.app().await;
    hub.sign_in(&mut a).await;
    let user = hub.root.account.user();
    let of = hub.server.kernel().workspaces().get(hub.root.open).unwrap();
    let (work, home) = (of.create_space(user, "Work").await.unwrap(), of.create_space(user, "Home").await.unwrap());
    let spaces = |v: &Value| v["home"]["spaces"].as_array().is_some_and(|s| s.len() >= 3);
    until(&mut a, "worker.hub.state", json!({}), spaces).await;
    fs::create_dir(w.path("other")).unwrap();
    let other = w.path("other").canonicalize().unwrap().to_str().unwrap().to_owned();
    let create = |agent: &str, folder: &str, space| json!({ "agent": agent, "folder": folder, "space": space });

    // Both begin with nothing, in the space that was chosen.
    let s1 = a.call("worker.session.create", create("decode", &w.project(), work)).await["id"].as_str().unwrap().to_owned();
    let s2 = a.call("worker.session.create", create("decode", &other, home)).await["id"].as_str().unwrap().to_owned();
    let mut folders = hub.folders().await;
    while folders.len() < 2 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        folders = hub.folders().await;
    }
    let project = folders.iter().find(|f| f.folder.path == w.project()).unwrap().clone();
    assert_eq!((project.space, folders.iter().find(|f| f.folder.path == other).unwrap().space), (work, home));

    let skill = |name: &str, about: &str, scopes| SkillRow { id: Id::new(), name: name.into(), description: about.into(), text: "x".into(), enabled: true, edited_by: user, edited_at: 0, scopes: Json(scopes), for_others: false };
    let in_space = |id| Some(vec![Scope::Space { id }]);
    hub.share(Shared::Skill { row: skill("deploy", "deploy-for-all", None) }).await;
    hub.share(Shared::Skill { row: skill("deploy", "deploy-at-work", in_space(work)) }).await;
    hub.share(Shared::Skill { row: skill("cook", "cook-at-home", in_space(home)) }).await;
    let local = skill("tests", "tests-of-the-project", Some(vec![Scope::Folder { id: project.folder.id }]));
    hub.share(Shared::Skill { row: local.clone() }).await;
    let sub = |name: &str, scopes| SubagentRow { id: Id::new(), name: name.into(), description: format!("agent-{name}"), instructions: "i".into(), model: None, tools: Json(None), enabled: true, edited_by: user, edited_at: 0, scopes: Json(scopes), skills: Json(None), mcp_servers: Json(None) };
    hub.share(Shared::Subagent { row: sub("reviewer", in_space(work)) }).await;
    // The last change is there: then all are.
    hub.share(Shared::Prompt { row: PromptRow { id: Id::new(), name: "last".into(), description: String::new(), text: "say x".into(), edited_at: 0, edited_by: user } }).await;
    until(&mut a, "worker.compose.commands", json!({ "agent": "decode", "folder": w.project(), "session": null }), |v| v.to_string().contains("\"last\"")).await;

    let offered = |m: &Model| {
        let t = m.requests.lock().unwrap().last().unwrap()["tools"].to_string();
        ["deploy-for-all", "deploy-at-work", "cook-at-home", "tests-of-the-project", "agent-reviewer"].into_iter().filter(|n| t.contains(n)).collect::<Vec<_>>().join(" ")
    };
    let (_, n1) = say(&mut a, &s1, "a1", "say Hi", 0).await;
    assert_eq!(offered(&model), "deploy-at-work tests-of-the-project agent-reviewer");
    let (_, n2) = say(&mut a, &s2, "b1", "say Hi", 0).await;
    assert_eq!(offered(&model), "deploy-for-all cook-at-home");

    // The project moves to the other space, with its open session.
    let marker = |n: &str| Shared::Prompt { row: PromptRow { id: Id::new(), name: n.into(), description: String::new(), text: "say x".into(), edited_at: 0, edited_by: user } };
    hub.call(MoveFolder { id: project.folder.id, space: home }).await;
    hub.share(marker("moved")).await;
    until(&mut a, "worker.compose.commands", json!({ "agent": "decode", "folder": w.project(), "session": null }), |v| v.to_string().contains("\"moved\"")).await;
    let (said, n1) = say(&mut a, &s1, "a2", "say Again", n1).await;
    assert_eq!((said.as_str(), offered(&model)), ("Again", "deploy-for-all cook-at-home tests-of-the-project".into()));
    // Deleted: it does not become one for all. What was said before is still known.
    hub.call(DeleteShared { item: SharedId::Skill { id: local.id } }).await;
    hub.share(marker("deleted")).await;
    until(&mut a, "worker.compose.commands", json!({ "agent": "decode", "folder": w.project(), "session": null }), |v| v.to_string().contains("\"deleted\"")).await;
    say(&mut a, &s1, "a3", "say More", n1).await;
    assert_eq!(offered(&model), "deploy-for-all cook-at-home");
    assert!(model.requests.lock().unwrap().last().unwrap()["messages"].to_string().contains("say Hi"));
    say(&mut a, &s2, "b2", "say Bye", n2).await;
}
#[tokio::test(flavor = "multi_thread")]
async fn agents_get_what_is_shared() {
    what_is_shared_and_the_memory(&[]).await;
}
/// The memory is an address on this machine, which is otherwise not allowed there.
#[tokio::test(flavor = "multi_thread")]
async fn also_without_commands() {
    what_is_shared_and_the_memory(&["--no-commands"]).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_memory_is_only_for_agents() {
    let w = World::started(&[]).await;
    let address = fs::read_to_string(w.path("data/address")).unwrap();
    for (key, origin) in [("", ""), ("x.y", ""), (&*w.key(), ""), (&*format!("{}.{}", "s", "0".repeat(64)), "http://evil.example")] {
        let body = r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#;
        let origin = if origin.is_empty() { String::new() } else { format!("origin: {origin}\r\n") };
        let r = format!("POST /mcp HTTP/1.1\r\nhost: {address}\r\ncontent-type: application/json\r\nauthorization: Bearer {key}\r\n{origin}content-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let mut c = tokio::net::TcpStream::connect(&address).await.unwrap();
        c.write_all(r.as_bytes()).await.unwrap();
        let mut reply = String::new();
        c.read_to_string(&mut reply).await.unwrap();
        assert!(reply.starts_with("HTTP/1.1 401"), "{key}: {reply}");
    }
}

/// On a machine without a screen.
#[tokio::test(flavor = "multi_thread")]
async fn from_the_command_line() {
    use tokio::io::{AsyncBufReadExt, BufReader};
    let mut w = World::started(&[]).await;
    let run = |w: &World, args: &[&str]| {
        let o = w.command(args).output().unwrap();
        (o.status.success(), String::from_utf8([o.stdout, o.stderr].concat()).unwrap())
    };
    assert_eq!(run(&w, &["status"]), (true, "It is running. It is not signed in to a server.\n".into()));
    assert!(run(&w, &["login"]).1.contains("Say where"));
    assert!(!run(&w, &["login", "http://localhost:1"]).0);
    let hub = Hub::start().await;
    let mut login = tokio::process::Command::from(w.command(&["login", &hub.url])).stdout(std::process::Stdio::piped()).spawn().unwrap();
    let mut lines = BufReader::new(login.stdout.take().unwrap()).lines();
    let mut next = async || tokio::time::timeout(Duration::from_secs(30), lines.next_line()).await.unwrap().unwrap().unwrap();
    assert!(next().await.contains(&hub.url));
    next().await;
    let code = next().await.trim().to_string();
    hub.allow(&code).await;
    next().await;
    next().await;
    let done = next().await;
    assert!(done.starts_with("Signed in to") && done.contains("as Asha"), "{done}");
    assert!(login.wait().await.unwrap().success());
    assert!(run(&w, &["status"]).1.contains("Asha"));
    let (again, why) = run(&w, &["login", &hub.url]);
    assert!(!again && why.contains("logout"), "{why}");
    assert!(run(&w, &["logout"]).0 && run(&w, &["status"]).1.contains("not signed in"));
    w.stop("-TERM").await;
    let (runs, why) = run(&w, &["status"]);
    assert!(!runs && why.contains("No worker is running"), "{why}");
}

/// Nobody has the session open, so the owner is told. What was seen in time is no news.
#[tokio::test(flavor = "multi_thread")]
async fn the_owner_is_told_when_a_session_needs_them() {
    let hub = Hub::start().await;
    let (w, _model) = started(&[], json!([])).await;
    let mut a = w.app().await;
    hub.sign_in(&mut a).await;
    let told = async |n: usize| {
        for _ in 0..200 {
            let all = hub.server.kernel().pushed();
            if all.len() >= n {
                return all.iter().map(|p| format!("{} {} {}", p.user == hub.root.account.user(), p.body["session"].as_str().unwrap(), p.body["body"].as_str().unwrap())).collect::<Vec<_>>();
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("nobody is told: {:?}\n{}", hub.server.kernel().pushed(), w.log());
    };
    let (one, two) = (session(&mut a, &w).await, session(&mut a, &w).await);
    // An app shows the second one in front.
    let (_, n) = say(&mut a, &two, "p1", "say Hi", 0).await;
    a.call("worker.session.seen", json!({ "session": two, "n": n })).await;
    say(&mut a, &one, "p1", "say Hi", 0).await;
    assert_eq!(told(1).await, [format!("true {one} Is done")]);
    // A question, also in the one that was seen before.
    prompt(&mut a, &two, "p2", text("ask Which?")).await;
    assert_eq!(told(2).await[1], format!("true {two} Has a question"));
    // Only once each, also if something else about it changes.
    a.call("worker.session.rename", json!({ "session": one, "title": "Another" })).await;
    tokio::time::sleep(Duration::from_secs(10)).await;
    assert_eq!(told(2).await.len(), 2);
    let text = format!("{:?}", hub.server.kernel().pushed());
    assert!(!text.contains("Which?"), "{text}");
}
