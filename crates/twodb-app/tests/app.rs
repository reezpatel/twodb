//! Everything besides the window, with a real server and a network that fails. Those for files need `RUSTFS`.
#[path = "../../twodb-client/tests/app/common.rs"]
#[allow(dead_code)]
mod common;

use common::{
    shop_api::{self, *},
    *,
};
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use serde_json::{Value, json};
use std::{
    fs,
    sync::{Arc, Mutex},
    time::Duration,
};
use tempfile::TempDir;
use twodb_app::{
    App, Device, Event, Kind, News, Outside, Pending, Plugin, System,
    client::{MemorySecrets, Removal, Secrets, Workspace},
};
use twodb_contract::{Error, FileId, Result, Row, SpaceId};

struct ShopHere(Workspace);
impl Plugin for ShopHere {
    fn workspace(&self) -> &Workspace {
        &self.0
    }
    fn call<'a>(&'a self, method: &'a str, params: Value, spaces: &'a [SpaceId]) -> Pending<'a, Result<Value>> {
        Box::pin(self.0.call_json_in(method, params, spaces))
    }
    /// The number at the icon is how many items there are, and each new one is told.
    fn run(self: Arc<Self>, out: Outside) -> Pending<'static, ()> {
        Box::pin(async move {
            let mut changes = self.0.watch(&["shop__item"]).unwrap();
            let count = || titles(&self.0).len() as u32;
            out.badge(count());
            while changes.next().await.is_some() {
                out.badge(count());
                out.notify("Shop", &format!("{} items", count()));
            }
        })
    }
}
const KIND: Kind = Kind {
    plugin: "shop",
    name: "Shop",
    link: "twodb://signed-in",
    links: &["mailto:"],
    areas: &[("items", &["shop__item", "shop__part"]), ("notes", &["shop__note"])],
    settings: |s| s.contract::<shop_api::Contract>(),
    open: |w| Arc::new(ShopHere(w)),
};

#[derive(Default)]
struct Seen {
    events: Mutex<Vec<Event>>,
    notes: Mutex<Vec<String>>,
    badge: Mutex<Vec<u32>>,
}
impl System for Seen {
    fn tell(&self, e: Event) {
        self.events.lock().unwrap().push(e);
    }
    fn notify(&self, title: &str, text: &str) {
        self.notes.lock().unwrap().push(format!("{title}: {text}"));
    }
    fn badge(&self, count: u32) {
        self.badge.lock().unwrap().push(count);
    }
}
impl Seen {
    async fn event(&self, what: &str, f: impl Fn(&Event) -> bool) -> Event {
        let find = || self.events.lock().unwrap().iter().find(|e| f(e)).cloned();
        eventually(what, || find().is_some()).await;
        find().unwrap()
    }
    /// Told, and then taken.
    async fn news(&self, app: &App) -> News {
        self.event("news", |e| *e == Event::News).await;
        self.events.lock().unwrap().retain(|e| *e != Event::News);
        let mut all = app.take_news();
        assert_eq!(all.len(), 1, "{all:?}");
        all.remove(0)
    }
    fn forget(&self) {
        self.events.lock().unwrap().clear();
    }
}
/// A computer: what stays when the app ends.
struct Computer {
    dir: TempDir,
    secrets: Arc<dyn Secrets>,
}
impl Computer {
    fn new() -> Computer {
        Computer { dir: tempfile::tempdir().unwrap(), secrets: Arc::new(MemorySecrets::default()) }
    }
    async fn open(&self) -> (App, Arc<Seen>) {
        let seen = Arc::new(Seen::default());
        let device = Device {
            name: "Asha's Mac".into(),
            folder: self.dir.path().join("app"),
            downloads: self.dir.path().join("Downloads"),
            secrets: self.secrets.clone(),
        };
        (App::open(KIND, device, seen.clone()).await.unwrap(), seen)
    }
}
async fn allow(s: &Running, code: &str) {
    let i = s.server.identity();
    i.approve_pairing(&i.check_key(&s.key).await.unwrap(), code).await.unwrap();
}
/// Signed in and up to date.
async fn signed_in(s: &Running, c: &Computer) -> (App, Arc<Seen>, twodb_app::client::HomeId) {
    let (app, seen) = c.open().await;
    let code = app.sign_in_with_code(&s.url).await.unwrap();
    allow(s, &code).await;
    let e = seen.news(&app).await;
    let News::SignedIn { home: Some(home), error: None } = e else { panic!("{e:?}") };
    app.sync_now(home).await.unwrap();
    (app, seen, home)
}
fn code<T: std::fmt::Debug>(r: Result<T>) -> String {
    r.unwrap_err().code.into_owned()
}

#[tokio::test(flavor = "multi_thread")]
async fn with_a_code() {
    let s = start().await;
    let c = Computer::new();
    let (app, seen) = c.open().await;
    assert_eq!(app.homes().await, []);
    assert_eq!(code(app.sign_in_with_code("http://example.com").await), "address.insecure");

    // Only the last code counts, and none after the user has gone back.
    let first = app.sign_in_with_code(&s.url).await.unwrap();
    let stopped = app.sign_in_with_code(&s.url).await.unwrap();
    app.stop_signing_in();
    allow(&s, &first).await;
    allow(&s, &stopped).await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    assert!(app.homes().await.is_empty() && seen.events.lock().unwrap().is_empty());

    // Neither does one that a newer code has replaced.
    let replaced = app.sign_in_with_code(&s.url).await.unwrap();
    let _newer = app.sign_in_with_code(&s.url).await.unwrap();
    allow(&s, &replaced).await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    assert!(app.homes().await.is_empty());

    // The network may be away while it waits.
    let last = app.sign_in_with_code(&s.url).await.unwrap();
    s.net.set(Mode::Off);
    tokio::time::sleep(Duration::from_secs(3)).await;
    s.net.set(Mode::Works);
    allow(&s, &last).await;
    let e = seen.news(&app).await;
    let News::SignedIn { home: Some(home), error: None } = e else { panic!("{e:?}") };
    app.sync_now(home).await.unwrap();
    let all = app.homes().await;
    assert_eq!((all.len(), all[0].id, &*all[0].server, &*all[0].user, all[0].problem.is_none()), (1, home, &*s.url, "root", true));
    assert!(!all[0].workspace.is_empty());
    let devices = s.server.identity().devices(&s.root.account).await.unwrap();
    assert!(devices.iter().any(|d| d.name == "Shop on Asha's Mac"), "{devices:?}");
}

/// The page of the server in the browser, as far as the app needs it.
async fn browser(s: &Running, link: &str) -> String {
    let link: reqwest::Url = link.parse().unwrap();
    let asked: Value =
        link.query_pairs().map(|(k, v)| (k.into_owned(), Value::from(v.into_owned()))).collect::<serde_json::Map<_, _>>().into();
    let mut cookie = String::new();
    let recovery = s.server.identity().new_recovery_codes(&s.root.account).await.unwrap().remove(0);
    let mut last = Value::Null;
    for (path, body) in [("begin", asked), ("recover", json!({ "code": recovery })), ("finish", json!({ "workspaces": [s.workspace()] }))] {
        let r = reqwest::Client::new()
            .post(format!("{}/api/auth/{path}", s.url))
            .header("cookie", &cookie)
            .header("origin", &s.url)
            .header("content-type", "application/json")
            .body(body.to_string());
        let r = r.send().await.unwrap();
        assert!(r.status().is_success(), "{path}: {}", r.text().await.unwrap());
        if let Some(c) = r.headers().get("set-cookie") {
            cookie = c.to_str().unwrap().split(';').next().unwrap().into();
        }
        last = serde_json::from_str(&r.text().await.unwrap()).unwrap_or(Value::Null);
    }
    last["open"].as_str().unwrap().into()
}
#[tokio::test(flavor = "multi_thread")]
async fn with_the_browser() {
    let s = start().await;
    let c = Computer::new();
    let (app, seen) = c.open().await;
    let address = app.sign_in(&s.url).await.unwrap();
    let back = browser(&s, &address).await;

    // Links of strangers change nothing.
    app.link("twodb://signed-in?code=x&state=y");
    let e = seen.news(&app).await;
    assert!(matches!(&e, News::SignedIn { home: None, error: Some(e) } if e.code == "sign_in.ended"), "{e:?}");
    app.link("https://example.com");
    app.link("other://signed-in");
    assert!(app.take_news().is_empty());

    // The app was quit while the browser was open, and is started by the link.
    app.link("twodb://add-transaction");
    assert_eq!(seen.news(&app).await, News::Link { link: "twodb://add-transaction".into() });
    app.close();
    drop(app);
    let (app, seen) = c.open().await;
    app.link(&back);
    let e = seen.news(&app).await;
    let News::SignedIn { home: Some(home), error: None } = e else { panic!("{e:?}") };
    app.sync_now(home).await.unwrap();
    assert_eq!(app.homes().await.len(), 1);

    // Other links wait for the page, once.
    app.link("MAILTO:asha@example.com");
    assert_eq!(seen.news(&app).await, News::Link { link: "MAILTO:asha@example.com".into() });
    assert!(app.take_news().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn what_the_page_can_call() {
    let s = start().await;
    let c = Computer::new();
    let (app, seen, home) = signed_in(&s, &c).await;
    let call = async |m: &str, p: Value| app.call(home, m, p, &[]).await;
    assert_eq!(call("shop.add", json!({ "a": 1, "b": 2 })).await.unwrap(), 3);
    assert_eq!(code(call("shop.add", json!({ "a": 99, "b": 2 })).await), "shop.too_much");
    let me = call("kernel.me", json!({})).await.unwrap();
    assert_eq!(
        (&me["user"], &me["name"], &me["is_owner"], &me["super_admin"]),
        (&json!(s.user()), &json!("root"), &json!(true), &json!(false))
    );
    assert_eq!(call("kernel.members", json!({})).await.unwrap()[0]["name"], "root");
    let spaces = call("kernel.spaces", json!({})).await.unwrap();
    let general: SpaceId = serde_json::from_value(spaces[0]["id"].clone()).unwrap();
    assert_eq!(app.call(home, "shop.where", json!(null), &[general]).await.unwrap(), json!([general]));
    // Nothing of the account, of other plugins, or that only looks like ours.
    for m in [
        "kernel.account",
        "kernel.sign_out",
        "kernel.push.add",
        "kernel.pairing.approve",
        "engage.start",
        "shop",
        "shopping.add",
        "",
        "kernel.me.x",
    ] {
        assert_eq!(code(call(m, json!({})).await), "method.not_here", "{m}");
    }

    // Without a network, what is on the device goes on, and the rest says what it needs.
    s.net.set(Mode::Off);
    assert_eq!(call("kernel.me", json!({})).await.unwrap(), me);
    assert_eq!(call("kernel.spaces", json!({})).await.unwrap(), spaces);
    let e = call("shop.add", json!({ "a": 1, "b": 2 })).await.unwrap_err();
    assert!(e.code == "server.unreachable" && e.message.contains("needs the server"), "{e}");
    assert_eq!(code(app.sync_now(home).await), "server.unreachable");
    seen.event("offline", |e| matches!(e, Event::Sync(s) if s.offline && s.problem.is_none())).await;
    assert!(app.sync_state(home).await.unwrap().offline);
}

#[tokio::test(flavor = "multi_thread")]
async fn changes_refused_edits_and_the_icon() {
    let s = start().await;
    let c = Computer::new();
    let (app, seen, home) = signed_in(&s, &c).await;
    let w = app.plugin(home).await.unwrap().workspace().clone();
    seen.forget();
    // In front, nothing is told twice.
    app.set_in_front(true);
    add(&w, "one");
    seen.event("a change", |e| *e == Event::Changed { home, areas: vec!["items"] }).await;
    eventually("the number", || seen.badge.lock().unwrap().last() == Some(&1)).await;
    assert!(seen.notes.lock().unwrap().is_empty());
    app.set_in_front(false);
    add(&w, "two");
    eventually("a notification", || seen.notes.lock().unwrap().contains(&"Shop: 2 items".to_string())).await;
    eventually("the number", || seen.badge.lock().unwrap().last() == Some(&2)).await;
    // What came back from the server for the items is told before, not together with the note.
    app.sync_now(home).await.unwrap();
    tokio::time::sleep(Duration::from_secs(1)).await;
    seen.forget();
    w.edit(|tx| tx.insert(&note(s.user(), "x"))).unwrap();
    seen.event("a change", |e| *e == Event::Changed { home, areas: vec!["notes"] }).await;

    // The server does not want this one.
    add(&w, "bad");
    seen.event("a refused edit", |e| matches!(e, Event::Sync(s) if s.refused == 1)).await;
    let refused = app.refused(home).await.unwrap();
    assert_eq!((refused.len(), &*refused[0].code, &refused[0].row.as_ref().unwrap()["title"]), (1, "shop.bad_word", &json!("bad")));
    app.dismiss_refused(home, refused[0].id).await.unwrap();
    assert!(app.refused(home).await.unwrap().is_empty());
    assert_eq!(app.sync_state(home).await.unwrap().refused, 0);

    // After the start, the number is there without opening anything.
    app.sync_now(home).await.unwrap();
    app.close();
    drop(app);
    let (_app, seen) = c.open().await;
    eventually("the number", || seen.badge.lock().unwrap().last() == Some(&2)).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn two_workspaces() {
    let s = start().await;
    let c = Computer::new();
    let (app, seen, first) = signed_in(&s, &c).await;
    let i = s.server.identity();
    let other = i.create_workspace(&s.root.account, "Allotment").await.unwrap();
    let key = i.add_device(&s.root.account, None, "Hub", &[other]).await.unwrap().remove(0).key;
    let code = app.sign_in_with_code(&s.url).await.unwrap();
    i.approve_pairing(&i.check_key(&key).await.unwrap(), &code).await.unwrap();
    let e = seen.news(&app).await;
    let News::SignedIn { home: Some(second), error: None } = e else { panic!("{e:?}") };
    app.sync_now(second).await.unwrap();
    assert_eq!(
        app.homes().await.iter().map(|h| (h.id, &*h.workspace == "Allotment")).collect::<Vec<_>>(),
        [(first, false), (second, true)]
    );

    // The number at the icon is that of both, and only the changes of one belong to it.
    let badge = || seen.badge.lock().unwrap().last().copied();
    add(app.plugin(first).await.unwrap().workspace(), "one");
    eventually("the number", || badge() == Some(1)).await;
    seen.forget();
    let w = app.plugin(second).await.unwrap().workspace().clone();
    add(&w, "two");
    add(&w, "three");
    eventually("the number", || badge() == Some(3)).await;
    seen.event("a change", |e| *e == Event::Changed { home: second, areas: vec!["items"] }).await;

    // A new space is part of the workspace, not of a plugin.
    app.sync_now(second).await.unwrap();
    seen.forget();
    s.server.kernel().workspaces().get(other).unwrap().create_space(s.user(), "Garden").await.unwrap();
    app.sync_now(second).await.unwrap();
    seen.event("the space", |e| matches!(e, Event::Changed { home, areas } if *home == second && areas.contains(&"workspace"))).await;
    let spaces = app.call(second, "kernel.spaces", json!({}), &[]).await.unwrap();
    assert!(spaces.as_array().unwrap().iter().any(|s| s["name"] == "Garden"), "{spaces}");

    app.sign_out(second, true).await.unwrap();
    assert_eq!(badge(), Some(1));
    assert_eq!(app.homes().await.iter().map(|h| h.id).collect::<Vec<_>>(), [first]);
}

#[tokio::test(flavor = "multi_thread")]
async fn signing_out() {
    let s = start().await;
    let c = Computer::new();
    let (app, seen, home) = signed_in(&s, &c).await;
    let w = app.plugin(home).await.unwrap().workspace().clone();
    s.net.set(Mode::Off);
    add(&w, "only here");
    eventually("the number", || seen.badge.lock().unwrap().last() == Some(&1)).await;
    let e = app.sign_out(home, false).await.unwrap_err();
    assert_eq!((&*e.code, &e.data.unwrap()["edits"]), ("workspace.unsent", &json!(true)));
    assert_eq!((app.homes().await.len(), titles(&w)), (1, vec!["only here".to_string()]), "nothing has happened");
    app.sign_out(home, true).await.unwrap();
    let e = seen.news(&app).await;
    assert!(matches!(&e, News::Removed { home: h, why: Removal::SignedOut, .. } if *h == home), "{e:?}");
    assert!(app.homes().await.is_empty());
    assert_eq!(seen.badge.lock().unwrap().last(), Some(&0));
    assert!(app.plugin(home).await.is_err() && app.call(home, "kernel.me", json!({}), &[]).await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn the_access_is_taken_away() {
    let s = start().await;
    let c = Computer::new();
    let (app, seen, home) = signed_in(&s, &c).await;
    let i = s.server.identity();
    let device = i.devices(&s.root.account).await.unwrap().into_iter().find(|d| d.name.starts_with("Shop on")).unwrap();
    i.revoke_device(&s.root.account, device.id).await.unwrap();
    let _ = app.sync_now(home).await;
    let e = seen.news(&app).await;
    assert!(matches!(&e, News::Removed { home: h, server, why: Removal::AccessRemoved, .. } if *h == home && *server == s.url), "{e:?}");
    assert!(app.homes().await.is_empty());
}

/// A keychain that is locked.
struct Locked(MemorySecrets, Mutex<bool>);
impl Secrets for Locked {
    fn get(&self, name: &str) -> Result<Option<String>> {
        if *self.1.lock().unwrap() { Err(Error::new("keychain", "Locked.")) } else { self.0.get(name) }
    }
    fn set(&self, name: &str, value: &str) -> Result<()> {
        self.0.set(name, value)
    }
    fn delete(&self, name: &str) -> Result<()> {
        self.0.delete(name)
    }
}
#[tokio::test(flavor = "multi_thread")]
async fn a_locked_keychain_loses_nothing() {
    let s = start().await;
    let locked = Arc::new(Locked(MemorySecrets::default(), Mutex::new(false)));
    let c = Computer { secrets: locked.clone(), ..Computer::new() };
    let (app, _, home) = signed_in(&s, &c).await;
    s.net.set(Mode::Off);
    add(app.plugin(home).await.unwrap().workspace(), "not sent");
    app.close();
    drop(app);
    *locked.1.lock().unwrap() = true;
    let (app, _) = c.open().await;
    let all = app.homes().await;
    assert_eq!((all.len(), all[0].problem.as_ref().map(|e| &*e.code)), (1, Some("keychain")));
    *locked.1.lock().unwrap() = false;
    assert!(app.homes().await[0].problem.is_none());
    assert_eq!(titles(app.plugin(home).await.unwrap().workspace()), ["not sent"]);
}

/// Nothing is here, which must not look like a workspace without anybody in it.
#[tokio::test(flavor = "multi_thread")]
async fn before_the_first_sync() {
    let s = start().await;
    let c = Computer::new();
    let (app, _, home) = signed_in(&s, &c).await;
    app.close();
    drop(app);
    // The copy is lost, but not who is signed in.
    for f in databases(c.dir.path()) {
        fs::remove_file(f).unwrap();
    }
    s.net.set(Mode::Off);
    let (app, _) = c.open().await;
    for m in ["kernel.me", "kernel.spaces", "kernel.members"] {
        let e = app.call(home, m, json!({}), &[]).await.unwrap_err();
        assert!(e.code == "server.unreachable" && e.message.contains("needs the server"), "{m}: {e}");
    }
    s.net.set(Mode::Works);
    assert_eq!(app.call(home, "kernel.me", json!({}), &[]).await.unwrap()["name"], "root");
}
fn databases(folder: &std::path::Path) -> Vec<std::path::PathBuf> {
    let all = fs::read_dir(folder).unwrap().map(|e| e.unwrap().path());
    all.flat_map(|p| {
        if p.is_dir() {
            databases(&p)
        } else if p.to_string_lossy().contains(".db") {
            vec![p]
        } else {
            vec![]
        }
    })
    .collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn files() {
    let Ok(program) = std::env::var("RUSTFS") else { return eprintln!("skipped: RUSTFS is not set") };
    struct Stop(std::process::Child, #[allow(dead_code)] TempDir);
    impl Drop for Stop {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let folder = tempfile::tempdir().unwrap();
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let child = std::process::Command::new(program)
        .args(["server", "--address", &format!("127.0.0.1:{port}"), "--access-key", "test-access", "--secret-key", "test-secret-key"])
        .arg(folder.path())
        .env("RUSTFS_CONSOLE_ENABLE", "false")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .unwrap();
    let _storage = Stop(child, folder);
    let endpoint = format!("http://127.0.0.1:{port}");
    let make = Bucket::new(endpoint.parse().unwrap(), UrlStyle::Path, "files", "us-east-1").unwrap();
    let make = make.create_bucket(&Credentials::new("test-access", "test-secret-key")).sign(Duration::from_secs(300));
    for i in 0.. {
        if reqwest::Client::new().put(make.clone()).send().await.is_ok_and(|r| r.status().is_success()) {
            break;
        }
        assert!(i < 300, "rustfs does not start");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    let s = start_with(&[
        ("TWODB_S3_ENDPOINT", &endpoint),
        ("TWODB_S3_BUCKET", "files"),
        ("TWODB_S3_ACCESS_KEY", "test-access"),
        ("TWODB_S3_SECRET_KEY", "test-secret-key"),
    ])
    .await;
    let c = Computer::new();
    let (app, _, home) = signed_in(&s, &c).await;
    let w = app.plugin(home).await.unwrap().workspace().clone();

    // As the screens do it: a row with the id of a new file, a link, the file. Also without a network.
    s.net.set(Mode::Off);
    let text = b"tomatoes and beans".to_vec();
    let row = NoteRow { photo: Some(FileId::new()), ..note(s.user(), "seeds") };
    w.edit(|tx| tx.insert(&row)).unwrap();
    let place = json!({ "table": "shop__note", "key": [row.id], "file": row.photo, "size": text.len(), "kind": "text/plain" });
    let link = app.call(home, "kernel.file.upload_link", place.clone(), &[]).await.unwrap()["url"].as_str().unwrap().to_string();
    assert!(!link.contains("http"), "{link}");
    assert_eq!(code(app.write_file(home, &link, b"half".to_vec()).await), "file.wrong_size");
    app.write_file(home, &link, text.clone()).await.unwrap();
    app.call(home, "kernel.file.finish", place, &[]).await.unwrap();
    let file = w.read(|r| r.get::<NoteRow>(&row.key())).unwrap().unwrap().photo.unwrap();
    assert_eq!(file, row.photo.unwrap(), "the row keeps the id submitted by the page");
    let ask = |file: FileId, table: &str, name: &str| json!({ "table": table, "key": [row.id], "file": file, "name": name });
    let link = async |file, table, name| {
        app.call(home, "kernel.file.download_link", ask(file, table, name), &[]).await.unwrap().as_str().unwrap().to_string()
    };
    let here = link(file, "shop__note", "../seeds.txt").await;
    assert_eq!(app.read_file(home, &here).await.unwrap(), text);
    let state = app.sync_state(home).await.unwrap();
    assert!(state.unsent || state.files_waiting == 1, "the row and file must await synchronization: {state:?}");

    // It arrives, and another device can open it.
    s.net.set(Mode::Works);
    app.sync_now(home).await.unwrap();
    let mut states = w.watch_state();
    tokio::time::timeout(Duration::from_secs(60), states.wait_for(|s| s.files_waiting == 0 && !s.unsent)).await.unwrap().unwrap();
    let c2 = Computer::new();
    let (other, _, home2) = signed_in(&s, &c2).await;
    assert_eq!(other.read_file(home2, &here).await.unwrap(), text);

    // Saving never replaces anything, and only what was saved can be shown.
    assert_eq!([app.save_file(home, &here).await.unwrap(), app.save_file(home, &here).await.unwrap()], ["_seeds.txt", "_seeds 2.txt"]);
    assert_eq!(fs::read(c.dir.path().join("Downloads/_seeds 2.txt")).unwrap(), text);
    assert_eq!(app.saved_file("_seeds.txt"), Some(c.dir.path().join("Downloads/_seeds.txt")));
    assert_eq!((app.saved_file("../app"), app.saved_file("other.txt")), (None, None));

    // The page asks for a smaller version, which only pictures have.
    let small = json!({ "table": "shop__note", "key": [row.id], "file": file, "name": "seeds.txt", "image": "small" });
    let small = app.call(home, "kernel.file.download_link", small, &[]).await.unwrap().as_str().unwrap().to_string();
    assert_eq!(code(other.read_file(home2, &small).await), "file.not_an_image");
    // Without space, it waits until somebody says that there is some.
    let limit = async |n| s.server.kernel().workspaces().get(s.workspace()).unwrap().set_file_limit(Some(n)).await.unwrap();
    limit(100).await;
    let big = NoteRow { photo: Some(FileId::new()), ..note(s.user(), "big") };
    w.edit(|tx| tx.insert(&big)).unwrap();
    let place = json!({ "table": "shop__note", "key": [big.id], "file": big.photo, "size": 5000, "kind": "text/plain" });
    let to = app.call(home, "kernel.file.upload_link", place, &[]).await.unwrap()["url"].as_str().unwrap().to_string();
    app.write_file(home, &to, vec![b'x'; 5000]).await.unwrap();
    tokio::time::timeout(Duration::from_secs(60), states.wait_for(|s| s.files_no_space == 1)).await.unwrap().unwrap();
    limit(1_000_000).await;
    app.send_files_again(home).await.unwrap();
    tokio::time::timeout(Duration::from_secs(10), states.wait_for(|s| s.files_waiting == 0)).await.expect("at once").unwrap();

    // Tables of others are not even looked for.
    for table in ["engage__attachment", "shopping__list", "kernel__space", "kernel__member"] {
        assert_eq!(code(app.read_file(home, &link(file, table, "x").await).await), "not_found", "{table}");
        let place = json!({ "table": table, "key": ["x"], "file": file, "size": 1, "kind": "text/plain" });
        let link = app.call(home, "kernel.file.upload_link", place, &[]).await.unwrap()["url"].as_str().unwrap().to_string();
        assert_eq!(code(app.write_file(home, &link, vec![1]).await), "not_found", "{table}");
    }
    // A plugin can return a short-lived server-generated export. The native bridge downloads it
    // without giving its signed URL to the WebView, then saves it under the requested safe name.
    let remote = app.call(home, "shop.export", json!({}), &[]).await.unwrap().as_str().unwrap().to_owned();
    assert!(remote.starts_with(&endpoint), "{remote}");
    assert_eq!(app.save_linked_file(home, &remote).await.unwrap(), "Fincal transactions.csv");
    assert_eq!(fs::read_to_string(c.dir.path().join("Downloads/Fincal transactions.csv")).unwrap(), "Day,Paise\n2026-12-29,1250\n");
    assert_eq!(app.save_data(home, "../Inventory.csv", b"Name\nCable\n".to_vec()).await.unwrap(), "Inventory.csv");
    assert_eq!(fs::read_to_string(c.dir.path().join("Downloads/Inventory.csv")).unwrap(), "Name\nCable\n");
    for odd in ["file:///etc/passwd", "javascript:alert(1)", "https://user:secret@example.com/export"] {
        assert_eq!(code(app.save_linked_file(home, odd).await), "address.invalid");
    }
    // Files of no row, of tables of others, or not ours at all.
    for odd in [
        link(FileId::new(), "shop__note", "x").await,
        link(file, "engage__attachment", "x").await,
        link(file, "kernel__file", "x").await,
        format!("{endpoint}/files/x"),
        "file:///etc/passwd".into(),
    ] {
        assert!(app.read_file(home, &odd).await.is_err(), "{odd}");
    }
    let none = json!({ "table": "shop__note", "key": [twodb_contract::Id::<NoteRow>::new()], "file": FileId::new(), "size": 1, "kind": "text/plain" });
    let gone = app.call(home, "kernel.file.upload_link", none, &[]).await.unwrap()["url"].as_str().unwrap().to_string();
    assert_eq!(code(app.write_file(home, &gone, vec![1]).await), "not_found");
}
