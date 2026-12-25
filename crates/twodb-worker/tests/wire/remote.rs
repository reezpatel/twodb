//! Apps on other machines: a certificate, tickets of the hub, and keys that work only here.
use crate::{
    hub::{Hub, until},
    world::{App, Model, World},
};
use async_trait::async_trait;
use decode_api::*;
use serde_json::{Value, json};
use std::{fs, sync::{Arc, atomic::{AtomicU32, Ordering::SeqCst}}, time::{Duration, Instant}};
use tokio_tungstenite::tungstenite::{self, client::IntoClientRequest};
use twodb_client::contract::{Error, Id, Result, UserId};
use worker_client::{Connection, Place, Tickets, Visitor, open};

struct FromHub(Arc<tokio::sync::Mutex<Hub>>, UserId, Id<WorkerRow>, AtomicU32);
#[async_trait]
impl Tickets for FromHub {
    async fn ticket(&self) -> Result<String> {
        self.3.fetch_add(1, SeqCst);
        Ok(self.0.lock().await.call_as(self.1, CreateTicket { worker: self.2 }).await?.ticket)
    }
}
/// The hub is gone, or it is a ticket that somebody has found.
struct Fixed(Result<String>);
#[async_trait]
impl Tickets for Fixed {
    async fn ticket(&self) -> Result<String> {
        self.0.clone()
    }
}
fn offline() -> Arc<dyn Tickets> {
    Arc::new(Fixed(Err(Error::new("server.unreachable", "No network."))))
}

pub struct Remote {
    pub hub: Arc<tokio::sync::Mutex<Hub>>,
    pub w: World,
    user: UserId,
    pub row: WorkerRow,
}
impl Remote {
    async fn start() -> Remote {
        Self::with(json!({})).await
    }
    pub async fn with(mut settings: Value) -> Remote {
        let w = World::new(&[]);
        let file = w.path("settings.json");
        (settings["remote"], settings["name"]) = (json!("127.0.0.1:0"), json!("Divine"));
        fs::write(&file, settings.to_string()).unwrap();
        let mut w = w.with(&["--config", file.to_str().unwrap()]);
        w.start().await;
        let hub = Hub::start().await;
        hub.sign_in(&mut w.app().await).await;
        let user = hub.root.account.user();
        let mut r = Remote { hub: Arc::new(tokio::sync::Mutex::new(hub)), w, user, row: row() };
        r.look().await;
        r
    }
    /// Its address in the list of the hub, which is another one after each start here.
    async fn look(&mut self) {
        let old = self.row.address.take();
        let start = Instant::now();
        loop {
            let row = self.hub.lock().await.call(Start {}).await.workers.into_iter().find(|w| w.address.is_some() && w.address != old);
            if let Some(row) = row {
                self.row = row;
                return;
            }
            assert!(start.elapsed() < Duration::from_secs(30), "it is not in the list");
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
    pub fn place(&self) -> Place {
        Place::There { address: self.row.address.clone().unwrap(), fingerprint: self.row.fingerprint.clone().unwrap() }
    }
    pub fn tickets(&self) -> Arc<dyn Tickets> {
        Arc::new(FromHub(self.hub.clone(), self.user, self.row.id, AtomicU32::new(0)))
    }
    async fn visit(&self, tickets: Arc<dyn Tickets>, key: Option<&str>) -> Result<(Connection, worker_api::SignedIn)> {
        open(&self.place(), Some(Visitor { tickets, key: key.map(Into::into), keep: true }), "Phone").await
    }
}
fn row() -> WorkerRow {
    WorkerRow {
        id: Id::new(), user_id: Id::new(), name: String::new(), address: None, fingerprint: None, system: String::new(), version: String::new(), commands: true, key: String::new(), seen_at: 0, added_at: 0,
    }
}
async fn call(c: &mut Connection, method: &str, params: Value) -> Value {
    assert!(c.sender().send(json!({ "jsonrpc": "2.0", "id": method, "method": method, "params": params }).to_string()).await);
    let mut v: Value = serde_json::from_str(&c.next().await.expect("it ended")).unwrap();
    assert!(v["error"].is_null(), "{v}");
    v["result"].take()
}
async fn code(r: impl Future<Output = Result<(Connection, worker_api::SignedIn)>>) -> String {
    r.await.map(|r| r.1).expect_err("it came in").code.into_owned()
}

#[tokio::test(flavor = "multi_thread")]
async fn an_app_on_another_machine() {
    let mut r = Remote::start().await;
    let (mut c, signed) = r.visit(r.tickets(), None).await.unwrap();
    assert_eq!((&*signed.worker.name, r.row.name.as_str()), ("Divine", "Divine"));
    let key = signed.key.unwrap();
    assert_eq!(call(&mut c, "worker.session.list", json!({})).await, json!([]));
    // The same key goes on with a new ticket.
    assert_eq!(r.visit(r.tickets(), Some(&key)).await.unwrap().1.key, None);
    // For a few minutes it is enough alone, as after a short loss of the network.
    r.visit(offline(), Some(&key)).await.unwrap();
    // Without asking for one, no key is given, and none is written down.
    let (_c, signed) = open(&r.place(), Some(Visitor { tickets: r.tickets(), key: None, keep: false }), "Browser").await.unwrap();
    assert_eq!(signed.key, None);
    let file = fs::read_to_string(r.w.path("data/apps.json")).unwrap();
    assert!(serde_json::from_str::<Value>(&file).unwrap().as_object().unwrap().len() == 1 && !file.contains(&key[4..]), "{file}");

    // An old one needs the hub, if there is one.
    assert_eq!(r.w.stop("-TERM").await, Some(0));
    assert_eq!(c.next().await, None);
    let mut kept: Value = serde_json::from_str(&file).unwrap();
    for a in kept.as_object_mut().unwrap().values_mut() {
        a["confirmed"] = json!(a["confirmed"].as_i64().unwrap() - 11 * 60_000);
    }
    fs::write(r.w.path("data/apps.json"), kept.to_string()).unwrap();
    r.w.start().await;
    r.look().await;
    assert_eq!(code(r.visit(offline(), Some(&key))).await, "worker.ticket_required");
    r.hub.lock().await.ends().await;
    let (mut c, _) = r.visit(offline(), Some(&key)).await.unwrap();
    assert_eq!(call(&mut c, "worker.info", json!({})).await["name"], "Divine");
    assert_eq!(code(r.visit(offline(), Some("twa_wrong"))).await, "worker.ticket_required");

    // The worker signs out: whoever is still there has to go.
    r.w.app().await.call("worker.hub.sign_out", json!({})).await;
    assert_eq!(tokio::time::timeout(Duration::from_secs(30), c.next()).await.expect("it is still connected"), None);
    assert_eq!(code(r.visit(offline(), Some(&key))).await, "worker.unreachable");
    let log = r.w.log();
    assert!(!log.contains("twa_") && !log.contains(&key[4..]), "{log}");
}

#[tokio::test(flavor = "multi_thread")]
async fn nobody_else_comes_in() {
    let r = Remote::start().await;
    let fixed = |t: &str| Arc::new(Fixed(Ok(t.into()))) as Arc<dyn Tickets>;
    assert_eq!(code(r.visit(fixed("0".repeat(64).as_str()), None)).await, "decode.ticket_invalid");
    // Used once.
    let ticket = r.tickets().ticket().await.unwrap();
    r.visit(fixed(&ticket), None).await.unwrap();
    assert_eq!(code(r.visit(fixed(&ticket), None)).await, "decode.ticket_invalid");
    // A wrong ticket is not helped by a key that would do alone.
    let key = r.visit(r.tickets(), None).await.unwrap().1.key.unwrap();
    assert_eq!(code(r.visit(fixed(&ticket), Some(&key))).await, "decode.ticket_invalid");
    // The key of the worker itself is only for this machine.
    assert_eq!(code(r.visit(offline(), Some(&r.w.key()))).await, "worker.ticket_required");
    // Somebody else gets no ticket for it.
    let other = FromHub(r.hub.clone(), Id::new(), r.row.id, AtomicU32::new(0));
    assert!(other.ticket().await.is_err());

    // Another certificate at this address: nothing is sent, not even a ticket.
    let asked = Arc::new(FromHub(r.hub.clone(), r.user, r.row.id, AtomicU32::new(0)));
    let wrong = Place::There { address: r.row.address.clone().unwrap(), fingerprint: "0".repeat(64) };
    assert_eq!(code(open(&wrong, Some(Visitor { tickets: asked.clone(), key: None, keep: true }), "Phone")).await, "worker.unreachable");
    assert_eq!(asked.3.load(SeqCst), 0);

    // Without encryption there is nothing, and the port for apps on this machine does not know tickets.
    let plain = Place::Here { address: r.row.address.clone().unwrap(), key: r.w.key() };
    assert_eq!(code(open(&plain, None, "Phone")).await, "worker.unreachable");
    let here = fs::read_to_string(r.w.path("data/address")).unwrap();
    assert_eq!(code(open(&Place::Here { address: here.clone(), key }, None, "Phone")).await, "key.invalid");
    open(&Place::Here { address: here, key: r.w.key() }, None, "Mac").await.unwrap();
}

/// As a browser does it, with the cookie of the hub.
async fn browser(r: &Remote, token: &str, worker: &str, origin: Option<&str>) -> Result<App, tungstenite::Error> {
    let (url, workspace) = { let h = r.hub.lock().await; (h.url.clone(), h.root.open) };
    let mut q = format!("{}/api/decode/ws?workspace={workspace}&worker={worker}", url.replace("http", "ws")).into_client_request().unwrap();
    q.headers_mut().insert("origin", origin.unwrap_or(&url).parse().unwrap());
    q.headers_mut().insert("cookie", format!("twodb-hub={token}").parse().unwrap());
    World::at(q).await
}
async fn first(r: &Remote, token: &str, worker: &str) -> (App, Value) {
    let mut a = browser(r, token, worker, None).await.unwrap();
    let mut m = a.any().await.unwrap();
    let said = m["method"].take();
    (a, if said == "decode.connected" { said } else { m["params"]["code"].take() })
}
#[tokio::test(flavor = "multi_thread")]
async fn the_website() {
    let r = Remote::start().await;
    let id = r.row.id.to_string();
    let (i, account) = { let h = r.hub.lock().await; (h.server.identity().clone(), h.root.account.clone()) };
    let token = i.start_browser(&account).await.unwrap();
    let (mut a, said) = first(&r, &token, &id).await;
    assert_eq!(said, "decode.connected");
    assert_eq!(a.call("worker.info", json!({})).await["name"], "Divine");
    // Much at once, in both ways.
    let text = "x".repeat(3 << 20);
    fs::write(r.w.path("project/big.txt"), &text).unwrap();
    let file = a.call("worker.files.read", json!({ "folder": r.w.project(), "path": "big.txt" })).await;
    assert!(file["text"].as_str().is_some_and(|t| !t.is_empty() && text.starts_with(t)));
    let data = base64::Engine::encode(&base64::prelude::BASE64_STANDARD, vec![7; 20_000_000]);
    a.call("worker.files.upload", json!({ "name": "a.bin", "kind": "application/octet-stream", "data": data })).await;
    // Ids of the page and of the server do not get in each other's way.
    a.send(json!({ "jsonrpc": "2.0", "id": "mine", "method": "worker.info" }).to_string()).await;
    assert_eq!(a.any().await.unwrap()["id"], "mine");

    // Another page, and somebody who is not signed in.
    match browser(&r, &token, &id, Some("https://evil.example")).await {
        Err(tungstenite::Error::Http(r)) => assert_eq!(r.status().as_u16(), 403),
        _ => panic!("it came in"),
    }
    assert_eq!(first(&r, "x", &id).await.1, "session.ended");
    // A worker that is not in the list.
    assert_eq!(first(&r, &token, &Id::<WorkerRow>::new().to_string()).await.1, "not_found");
    // Later on this browser has confirmed it already, but a new sign-in that is not fresh has not.
    let other = i.start_browser(&account).await.unwrap();
    r.hub.lock().await.a_while_later();
    assert_eq!(first(&r, &token, &id).await.1, "decode.connected");
    assert_eq!(first(&r, &other, &id).await.1, "session.confirm");
    // Signed out: the connection ends too.
    i.end_browsers(&account).await.unwrap();
    assert_eq!(a.any_end().await, Some((4401, "session.ended".into())));
}

/// Needs Node.js, `CHROMIUM`, and `webapp/decode` built before `twodb-server`. With `PICTURES`, it writes pictures of the screens there.
#[tokio::test(flavor = "multi_thread")]
async fn the_website_in_a_browser() {
    if std::env::var_os("CHROMIUM").is_none() {
        return eprintln!("skipped: CHROMIUM is not set");
    }
    let model = Model::start().await;
    for width in ["1280", "390"] {
        let r = Remote::with(json!({ "editor": crate::editor::program(), "decode": { "address": model.address, "key": "sk-test", "model": "test" } })).await;
        let git = |args: &[&str]| assert!(std::process::Command::new("git").args(args).current_dir(r.w.project()).output().unwrap().status.success());
        git(&["init", "-q"]);
        let h = r.hub.lock().await;
        let row = PromptRow { id: Id::new(), name: "greet".into(), description: "Greets somebody".into(), text: "say Good day $ARGUMENTS".into(), edited_at: 0, edited_by: r.user };
        h.call(SaveShared { item: Shared::Prompt { row } }).await;
        let token = h.server.identity().start_browser(&h.root.account).await.unwrap();
        let url = h.url.clone();
        drop(h);
        // It comes with the next sync.
        until(&mut r.w.app().await, "worker.compose.commands", json!({ "agent": "decode", "folder": r.w.project(), "session": null }), |v| v.to_string().contains("greet")).await;
        let profile = tempfile::tempdir().unwrap();
        let mut test = tokio::process::Command::new("node");
        test.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/wire/website.mjs"));
        test.env("URL_START", url).env("TOKEN", token).env("PROJECT", r.w.project()).env("WIDTH", width).env("FOLDER", profile.path());
        assert!(test.status().await.unwrap().success(), "{width}");
    }
}
