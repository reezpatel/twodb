//! The app without its screens, with a real server and real workers.
use decode::Decode as Plugin;
use decode_api::*;
use decode_client::{Client, Connection, Decode, Own, Secrets, Settings, settings};
use serde_json::{Value, json};
use std::{collections::HashMap, fs, path::{Path, PathBuf}, sync::Arc, time::Duration};
use tempfile::TempDir;
use tokio::{net::TcpListener, sync::oneshot, time::{sleep, timeout}};
use twodb_client::MemorySecrets;
use twodb_contract::{Method, Request, Result, prelude::Id};
use twodb_identity::{Login, SignIn, Ticket as SetUp};
use twodb_kernel::{OutsideCall, SignedIn};
use twodb_server::Server;
use twodb_worker::wire::{self, Remote, Worker};
use worker_api as api;

struct Hub {
    server: Server,
    root: SignIn,
    url: String,
    stop: Option<oneshot::Sender<()>>,
    _folder: TempDir,
}
impl Hub {
    async fn start() -> Hub {
        let folder = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://localhost:{}", listener.local_addr().unwrap().port());
        let all: HashMap<_, _> = [("TWODB_DATA_DIR", folder.path().to_str().unwrap()), ("TWODB_PUBLIC_URL", &url), ("TWODB_MASTER_KEY", &"ab".repeat(32))].map(|(k, v)| (k.to_string(), v.to_string())).into();
        let settings = twodb_server::Settings::read(|n| all.get(n).cloned()).unwrap_or_else(|e| panic!("{e:?}"));
        let server = Server::new(settings, |k| k.plugin::<Plugin>()).await.unwrap_or_else(|e| panic!("{e:?}"));
        let i = server.identity();
        let login = Login { provider: "test".into(), subject: "asha".into(), name: "Asha".into(), verified_email: None, passkey: None };
        let root = i.sign_in(login, SetUp::Setup(i.setup_code().await.unwrap().unwrap())).await.unwrap();
        let (stop, stopped) = oneshot::channel::<()>();
        let s = server.clone();
        tokio::spawn(async move { s.run(listener, async { drop(stopped.await) }).await });
        Hub { server, root, url, stop: Some(stop), _folder: folder }
    }
    async fn ends(&mut self) {
        drop(self.stop.take());
        while tokio::net::TcpStream::connect(self.url.strip_prefix("http://").unwrap()).await.is_ok() {
            sleep(Duration::from_millis(50)).await;
        }
    }
    /// The same user in the browser.
    async fn call<M: Method>(&self, q: M) -> M::Output {
        let call = OutsideCall { signed_in: SignedIn::User(self.root.account.user()), workspace: self.root.open, spaces: vec![], method: M::NAME, params: serde_json::to_value(q).unwrap() };
        serde_json::from_value(self.server.kernel().call_from_outside(call).await.unwrap()).unwrap()
    }
    async fn app(&self) -> App {
        let folder = tempfile::tempdir().unwrap();
        let secrets = Arc::new(MemorySecrets::default());
        let c = Client::open(settings(Settings::new(folder.path(), secrets.clone(), "twodb-decode://signed-in"))).await.unwrap();
        let p = c.start_pairing(&self.url, "Mac").await.unwrap();
        let i = self.server.identity();
        let by = i.add_device(&self.root.account, None, "Hub", &[self.root.open]).await.unwrap().remove(0).key;
        i.approve_pairing(&i.check_key(&by).await.unwrap(), &p.code).await.unwrap();
        let home = c.finish_pairing(&p).await.unwrap().unwrap();
        App { d: Decode::new(c.workspace(home).await.unwrap(), secrets.clone()), c, secrets, _folder: folder }
    }
}
struct App {
    d: Decode,
    c: Client,
    secrets: Arc<MemorySecrets>,
    _folder: TempDir,
}
impl App {
    async fn try_call<M: Method>(&self, q: M) -> Result<M::Output> {
        Ok(serde_json::from_value(self.d.call_json(M::NAME, serde_json::to_value(q).unwrap(), &[]).await?).unwrap())
    }
    async fn call<M: Method>(&self, q: M) -> M::Output {
        self.try_call(q).await.unwrap_or_else(|e| panic!("{}: {e} {:?}", M::NAME, e.detail))
    }
}
impl Drop for App {
    fn drop(&mut self) {
        self.c.close();
    }
}

/// A worker as its program makes it.
struct Machine {
    own: Own,
    stop: Option<oneshot::Sender<()>>,
    task: tokio::task::JoinHandle<()>,
}
/// `cargo build -p twodb-worker --examples` makes them.
fn built(name: &str) -> PathBuf {
    std::env::current_exe().unwrap().parent().unwrap().parent().unwrap().join("examples").join(name)
}
async fn serve(data: &Path, remote: Remote, end: impl Future<Output = ()>) {
    let config = data.join("none.json");
    let sessions = wire::config::Config::read(&config, false).unwrap().sessions(true);
    fs::create_dir_all(data).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let s = wire::Settings {
        data: data.into(), name: Some("Mac".into()), key: wire::key(data).unwrap(), origins: vec![], root: None, holder: built("twodb-holder"), editor: Some(built("odd-editor").to_str().unwrap().into()), decode: built("decode-acp"), sessions, address, remote,
    };
    let w = Worker::open(s).await.unwrap();
    fs::write(data.join("address"), address.to_string()).unwrap();
    w.serve(listener, end).await.unwrap();
    fs::remove_file(data.join("address")).unwrap();
}
impl Machine {
    async fn start(data: &Path, remote: Option<&str>) -> Machine {
        let (stop, stopped) = oneshot::channel::<()>();
        let (at, remote) = (data.to_path_buf(), Remote::read(remote, None).unwrap());
        let task = tokio::spawn(async move { serve(&at, remote, async { drop(stopped.await) }).await });
        let own = Own::new(data);
        until(async || own.connect("Test").await.is_ok()).await;
        Machine { own, stop: Some(stop), task }
    }
    async fn ends(mut self) {
        drop(self.stop.take());
        self.task.await.unwrap();
    }
}
#[track_caller]
fn until(f: impl AsyncFn() -> bool) -> impl Future<Output = ()> {
    let at = std::panic::Location::caller();
    async move {
        let wait = async {
            while !f().await {
                sleep(Duration::from_millis(50)).await;
            }
        };
        timeout(Duration::from_secs(30), wait).await.unwrap_or_else(|_| panic!("it did not happen: {at}"));
    }
}
async fn works(c: &mut Connection) -> api::WorkerInfo {
    c.ask(api::Info).await.unwrap()
}
fn prompt(name: &str, user: twodb_contract::UserId) -> PromptRow {
    PromptRow { id: Id::new(), name: name.into(), description: "What".into(), text: "Look at $1.".into(), edited_by: user, edited_at: 0 }
}

/// All that is read here is the same as the server says, also without it.
#[tokio::test(flavor = "multi_thread")]
async fn what_is_shared() {
    let mut hub = Hub::start().await;
    let user = hub.root.account.user();
    let app = hub.app().await;
    let mut changes = app.d.changes().unwrap();
    // Changed here: it is there at once.
    let p = prompt("review", user);
    app.call(SaveShared { item: Shared::Prompt { row: p.clone() } }).await;
    let now = app.call(Start {}).await;
    assert_eq!((now.prompts.len(), &*now.prompts[0].name), (1, "review"));
    let skill = SkillRow { id: Id::new(), name: "check".into(), description: "When".into(), text: "Do".into(), enabled: true, edited_by: user, edited_at: 0, scopes: twodb_contract::prelude::Json(None), for_others: false };
    app.call(SaveShared { item: Shared::Skill { row: skill.clone() } }).await;
    app.call(SaveSkillFile { file: SkillFileRow { skill_id: skill.id, path: "a.sh".into(), data: "x".into(), base64: false, executable: true } }).await;
    app.call(SavePreference { away: true }).await;
    let all = [MemoryOf::Global, MemoryOf::Principal { name: "folder/twodb".into() }, MemoryOf::Session { id: "s1".into() }];
    for (n, of) in all.iter().enumerate() {
        app.call(SaveMemory { of: of.clone(), title: format!("Title {n}"), text: format!("Text {n}"), was: None }).await;
    }
    // Changed elsewhere.
    hub.call(SaveShared { item: Shared::Prompt { row: prompt("other", user) } }).await;
    app.d.workspace().sync_now().await.unwrap();

    let seen = async |method: &str, params: Value| app.d.call_json(method, params, &[]).await.unwrap();
    let mut same = vec![];
    for (method, params) in [
        ("decode.start", json!({})),
        ("decode.skill.files", json!({ "skill": skill.id })),
        ("decode.memory.list", json!({ "of": [] })),
        ("decode.memory.list", json!({ "of": all })),
        ("decode.memory.read", json!({ "of": all[1], "title": "title 1" })),
        ("decode.memory.read", json!({ "of": all[2], "title": "Title 2" })),
        ("kernel.me", json!({})),
        ("kernel.members", json!({})),
        ("kernel.spaces", json!({})),
    ] {
        let here = seen(method, params.clone()).await;
        let mut there = app.d.workspace().call_json_in(method, params.clone(), &[]).await.unwrap();
        if method == "kernel.me" {
            there["super_admin"] = json!(false);
        }
        assert_eq!(here, there, "{method}");
        same.push((method, params, here));
    }
    let mut told = vec![];
    while let Ok(Some(more)) = timeout(Duration::from_millis(300), changes.next()).await {
        told.extend(more);
    }
    assert!(told.contains(&"shared") && told.contains(&"memory"), "{told:?}");

    hub.ends().await;
    for (method, params, before) in same {
        assert_eq!(seen(method, params).await, before, "{method}");
    }
    assert_eq!(app.try_call(SavePreference { away: false }).await.unwrap_err().code, "server.unreachable");
    assert_eq!(app.try_call(ReadMemory { of: MemoryOf::Global, title: "None".into() }).await.unwrap_err().code, "not_found");
    let wrong = app.d.call_json(ReadMemory::NAME, json!({ "of": 1 }), &[]).await.unwrap_err();
    assert_eq!(wrong.code, "invalid_params");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_worker_of_this_machine() {
    let hub = Hub::start().await;
    let app = hub.app().await;
    let d = tempfile::tempdir().unwrap();
    let own = Own::new(d.path());
    assert_eq!(own.state().await.unwrap_err().code, "worker.unreachable");
    let m = Machine::start(d.path(), Some("off")).await;
    let s = own.state().await.unwrap();
    assert!(s.hub.home.is_none() && s.working == 0 && s.info.name == "Mac");

    let s = own.sign_in(app.d.workspace()).await.unwrap();
    let home = s.hub.home.unwrap();
    assert_eq!((home.user_name.as_str(), home.workspace), ("Asha", hub.root.open));
    // It is in the list of the app, but nobody else can reach it.
    let id = home.worker.parse::<Id<WorkerRow>>().unwrap();
    until(async || app.call(Start {}).await.workers.iter().any(|w| w.id == id && w.name == "Mac")).await;
    assert_eq!(app.d.connect(id, "Mac").await.map(drop).unwrap_err().code, "worker.unreachable");
    // Once more changes nothing, and another workspace does not take it over.
    let again = own.sign_in(app.d.workspace()).await.unwrap().hub;
    assert!(again.code.is_none() && again.home.unwrap().worker == home.worker);
    let far = Hub::start().await;
    let stranger = far.app().await;
    let e = own.sign_in(stranger.d.workspace()).await.unwrap_err();
    assert!(e.code == "worker.signed_in" && e.message.contains("Asha"), "{e}");
    assert_eq!(own.state().await.unwrap().hub.home.unwrap().worker, home.worker);
    m.ends().await;
    assert_eq!(own.state().await.unwrap_err().code, "worker.unreachable");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_worker_elsewhere() {
    let mut hub = Hub::start().await;
    let (app, other) = (hub.app().await, hub.app().await);
    let d = tempfile::tempdir().unwrap();
    let m = Machine::start(d.path(), Some("127.0.0.1:0")).await;
    let home = m.own.sign_in(app.d.workspace()).await.unwrap().hub.home.unwrap();
    let id = home.worker.parse::<Id<WorkerRow>>().unwrap();
    let there = async |a: &App| {
        a.d.workspace().sync_now().await.unwrap();
        a.call(Start {}).await.workers.iter().any(|w| w.id == id && w.address.is_some())
    };
    until(async || there(&app).await).await;
    let mut c = app.d.connect(id, "Phone").await.unwrap();
    assert_eq!(works(&mut c).await.name, "Mac");
    // The key of the app does not work there and is not known there, only the one that the worker has given.
    let mine = app.d.workspace().key().unwrap();
    for f in walk(d.path()) {
        assert!(!String::from_utf8_lossy(&fs::read(&f).unwrap()).contains(&mine), "{}", f.display());
    }
    let kept = format!("decode.workers/{}", app.d.workspace().home().id);
    let key = app.secrets.get(&kept).unwrap().unwrap();
    assert!(key.contains("twa_") && key.contains(&id.to_string()));
    // The same key is used again.
    drop(app.d.connect(id, "Phone").await.unwrap());
    assert_eq!(app.secrets.get(&kept).unwrap().unwrap(), key);

    // Without the hub it goes on for a while, but only for those who were there before.
    until(async || there(&other).await).await;
    hub.ends().await;
    let mut c = app.d.connect(id, "Phone").await.unwrap();
    works(&mut c).await;
    assert_eq!(other.d.connect(id, "Phone").await.map(drop).unwrap_err().code, "server.unreachable");
    app.d.forget_keys().unwrap();
    assert_eq!(app.secrets.get(&kept).unwrap(), None);
    assert!(app.d.connect(id, "Phone").await.is_err());
    assert_eq!(app.d.connect(Id::new(), "Phone").await.map(drop).unwrap_err().code, "not_found");
    m.ends().await;
}
fn walk(p: &Path) -> Vec<PathBuf> {
    fs::read_dir(p).unwrap().flatten().flat_map(|e| if e.file_type().unwrap().is_dir() { walk(&e.path()) } else if e.file_type().unwrap().is_file() { vec![e.path()] } else { vec![] }).collect()
}

mod service {
    use super::*;
    use decode_client::service::{Installed, Service};
    use std::os::unix::fs::PermissionsExt;
    use tokio::signal::unix::{SignalKind, signal};

    /// Is started by the stand-in for `launchctl`, as the worker.
    #[tokio::test(flavor = "multi_thread")]
    async fn child() {
        let Ok(data) = std::env::var("WORKER_CHILD") else { return };
        let mut term = signal(SignalKind::terminate()).unwrap();
        serve(Path::new(&data), Remote::Off, async { _ = term.recv().await }).await;
    }
    fn script(p: &Path, text: &str) {
        fs::write(p, text).unwrap();
        fs::set_permissions(p, fs::Permissions::from_mode(0o755)).unwrap();
    }
    /// Does with the file what the system would do: also refuses a second one while the first has not ended.
    const LAUNCHCTL: &str = r#"#!/bin/sh
cd "$(dirname "$0")"
echo "$1 $2" >> calls
runs() { [ -f pid ] && kill -0 "$(cat pid)" 2>/dev/null; }
case "$1" in
bootout) runs || exit 3; kill "$(cat pid)" ;;
bootstrap)
  runs && { echo "Bootstrap failed: 37" >&2; exit 37; }
  python3 -c '
import plistlib, sys, os
p = plistlib.load(open(sys.argv[1], "rb"))
assert p["RunAtLoad"] and p["AbandonProcessGroup"] and p["Label"] == "io.twodb.decode.worker"
log = os.open(p["StandardErrorPath"], os.O_CREAT | os.O_APPEND | os.O_WRONLY)
if os.fork(): sys.exit()
os.setsid(); os.dup2(log, 2); os.dup2(log, 1)
open("pid", "w").write(str(os.getpid()))
os.execv(p["ProgramArguments"][0], p["ProgramArguments"])
' "$3" ;;
esac
"#;

    #[tokio::test(flavor = "multi_thread")]
    async fn the_login_item() {
        let d = tempfile::tempdir().unwrap();
        let at = |n: &str| d.path().join(n);
        fs::create_dir(at("app")).unwrap();
        let make = |version: &str| {
            let me = std::env::current_exe().unwrap();
            // `serve --data <folder>`
            script(&at("app/twodb-worker"), &format!("#!/bin/sh\n# {version}\n[ \"$1 $2\" = 'serve --data' ] || exit 1\nWORKER_CHILD=\"$3\" exec {} service::child --exact\n", me.display()));
            for p in ["twodb-holder", "decode-acp"] {
                script(&at("app").join(p), "#!/bin/sh\n");
            }
        };
        make("1");
        script(&at("launchctl"), LAUNCHCTL);
        let s = Service { own: Own::new(at("data & more")), programs: at("app"), agents: at("Library/LaunchAgents"), launchctl: at("launchctl") };
        let calls = || fs::read_to_string(at("calls")).unwrap_or_default();
        assert_eq!((s.installed().unwrap(), calls()), (Installed::No, String::new()));
        s.start().await.unwrap();
        assert_eq!(s.installed().unwrap(), Installed::This);
        let first = s.own.state().await.unwrap().info.id;
        let pid = fs::read_to_string(at("pid")).unwrap();
        let versions = || fs::read_dir(at("data & more/programs")).unwrap().count();

        // The app is replaced, but the one that runs stays until somebody says so.
        make("2");
        assert_eq!((s.installed().unwrap(), versions()), (Installed::Other, 1));
        assert_eq!(s.own.state().await.unwrap().info.id, first);
        s.start().await.unwrap();
        assert_eq!((s.installed().unwrap(), versions()), (Installed::This, 2));
        assert_ne!(fs::read_to_string(at("pid")).unwrap(), pid);
        assert_eq!(s.own.state().await.unwrap().info.id, first, "it has the same data");
        make("3");
        s.start().await.unwrap();
        assert_eq!(versions(), 2, "only the last two are kept");
        // The app is gone: the worker does not need it.
        fs::remove_dir_all(at("app")).unwrap();
        assert!(s.own.state().await.is_ok());

        s.stop().await.unwrap();
        s.stop().await.unwrap();
        assert!(s.own.state().await.is_err() && at("Library/LaunchAgents/io.twodb.decode.worker.plist").exists());
        s.remove().await.unwrap();
        s.remove().await.unwrap();
        assert!(!at("Library/LaunchAgents/io.twodb.decode.worker.plist").exists());
        s.start().await.unwrap_err();

        // One that cannot start says why.
        fs::create_dir(at("app")).unwrap();
        for p in ["twodb-worker", "twodb-holder", "decode-acp"] {
            script(&at("app").join(p), "#!/bin/sh\necho 'It is broken.' >&2\nexit 1\n");
        }
        let e = s.start().await.unwrap_err();
        assert!(e.code == "worker.not_started" && e.message.contains("It is broken."), "{e}");
        assert!(calls().lines().all(|l| l.contains(" gui/")));
    }
}

/// The real app in a real window: `DECODE_APP=<program> TAURI_DRIVER=<program>`, with a display.
#[tokio::test(flavor = "multi_thread")]
async fn in_a_window() {
    use tokio::io::{AsyncBufReadExt, BufReader};
    let Ok(app) = std::env::var("DECODE_APP") else { return eprintln!("skipped: DECODE_APP is not set") };
    let hub = Hub::start().await;
    let home = tempfile::tempdir().unwrap();
    let data = home.path().join(".local/share/twodb-worker");
    fs::create_dir_all(home.path().join("project")).unwrap();
    let far = tempfile::tempdir().unwrap();
    let elsewhere = Machine::start(far.path(), Some("127.0.0.1:0")).await;
    let other = hub.app().await;
    elsewhere.own.sign_in(other.d.workspace()).await.unwrap();
    let mut here = Some(Machine::start(&data, Some("off")).await);
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../apps/decode/test/window.mjs");
    let mut node = tokio::process::Command::new("node")
        .arg(script).env("DECODE_APP", app).env("SERVER", &hub.url).env("HOME", home.path()).env_remove("XDG_DATA_HOME").env_remove("XDG_CONFIG_HOME").env_remove("XDG_CACHE_HOME")
        .stdout(std::process::Stdio::piped()).stdin(std::process::Stdio::piped()).kill_on_drop(true).spawn().unwrap();
    let mut lines = BufReader::new(node.stdout.take().unwrap()).lines();
    let mut to = node.stdin.take().unwrap();
    while let Some(l) = timeout(Duration::from_secs(120), lines.next_line()).await.expect("the script hangs").unwrap() {
        println!("{l}");
        let words: Vec<_> = l.split(' ').collect();
        match words[..] {
            ["do", "allow", code] => {
                let i = hub.server.identity();
                let by = i.add_device(&hub.root.account, None, "Hub", &[hub.root.open]).await.unwrap().remove(0).key;
                i.approve_pairing(&i.check_key(&by).await.unwrap(), code).await.unwrap();
            }
            ["do", "worker", "off"] => here.take().unwrap().ends().await,
            ["do", "worker", "on"] => here = Some(Machine::start(&data, Some("off")).await),
            ["do", "prompt", name] => hub.call(SaveShared { item: Shared::Prompt { row: prompt(name, hub.root.account.user()) } }).await,
            _ => continue,
        }
        tokio::io::AsyncWriteExt::write_all(&mut to, b"done\n").await.unwrap();
    }
    assert!(node.wait().await.unwrap().success());
    // What the app keeps can only be read by this user.
    use std::os::unix::fs::PermissionsExt;
    let secrets = home.path().join(".local/share/io.twodb.decode/secrets");
    assert_eq!(fs::metadata(&secrets).unwrap().permissions().mode() & 0o77, 0);
    // It has signed out.
    assert_eq!(fs::read_dir(&secrets).unwrap().flatten().map(|f| f.file_name()).collect::<Vec<_>>(), Vec::<std::ffi::OsString>::new());
}

/// The app on a phone or emulator that `adb` reaches: `ADB=<program> SERIAL=<device>`. It must be installed, as a debug build.
/// **It deletes what the app and Chrome have there.**
#[tokio::test(flavor = "multi_thread")]
async fn on_a_phone() {
    use tokio::io::{AsyncBufReadExt, BufReader};
    if std::env::var("ADB").is_err() || std::env::var("SERIAL").is_err() {
        return eprintln!("skipped: ADB or SERIAL is not set");
    }
    let hub = Hub::start().await;
    let (data, project) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let odd = json!({ "id": "odd", "name": "Odd", "command": built("odd-agent"), "env": { "ODD_DATA": data.path(), "ODD": "load embed image" } });
    fs::write(data.path().join("none.json"), json!({ "agents": [odd] }).to_string()).unwrap();
    let mut m = Some(Machine::start(data.path(), Some("127.0.0.1:0")).await);
    let other = hub.app().await;
    let id = m.as_ref().unwrap().own.sign_in(other.d.workspace()).await.unwrap().hub.home.unwrap().worker;
    let address = loop {
        other.d.workspace().sync_now().await.unwrap();
        if let Some(a) = other.call(Start {}).await.workers.into_iter().find(|w| w.id.to_string() == id).and_then(|w| w.address) {
            break a;
        }
        sleep(Duration::from_millis(100)).await;
    };
    let code = hub.server.identity().new_recovery_codes(&hub.root.account).await.unwrap().remove(0);
    let folder = project.path().canonicalize().unwrap();
    m.as_ref().unwrap().own.connect("Test").await.unwrap().0.ask(api::AddFolder { path: folder.to_str().unwrap().into(), name: None }).await.unwrap();
    let mut node = tokio::process::Command::new("node")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../apps/decode/test/android.mjs"))
        .env("SERVER", &hub.url).env("WORKER", &address).env("CODE", code)
        .stdout(std::process::Stdio::piped()).stdin(std::process::Stdio::piped()).kill_on_drop(true).spawn().unwrap();
    let mut lines = BufReader::new(node.stdout.take().unwrap()).lines();
    let mut to = node.stdin.take().unwrap();
    while let Some(l) = timeout(Duration::from_secs(180), lines.next_line()).await.expect("the script hangs").unwrap() {
        println!("{l}");
        match l.split(' ').collect::<Vec<_>>()[..] {
            ["do", "worker", "off"] => m.take().unwrap().ends().await,
            ["do", "worker", "on"] => m = Some(Machine::start(data.path(), Some(&address)).await),
            ["do", "write", name] => fs::write(data.path().join(name), "").unwrap(),
            _ => continue,
        }
        tokio::io::AsyncWriteExt::write_all(&mut to, b"done\n").await.unwrap();
    }
    assert!(node.wait().await.unwrap().success());
    m.take().unwrap().ends().await;
}
