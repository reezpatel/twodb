//! What the app does without its window, with a real server, and the whole app in a real window.
mod background;
mod files;
#[path = "../../../../../plugins/engage/server/tests/plugin/servers.rs"]
#[allow(dead_code)]
mod servers;
#[path = "../../../../../crates/twodb-server/tests/rustfs/mod.rs"]
mod rustfs;
mod window;

use engage_client::api::*;
use rusqlite::{params_from_iter, types::Value as Sql};
use std::{collections::HashMap, sync::{Arc, Mutex}, time::Duration};
use tempfile::TempDir;
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::{TcpListener, TcpStream}, sync::watch};
use twodb_app::{App, Device, Event, News, System, client::{HomeId, MemorySecrets, RowAt}};
use twodb_contract::{Id, Json, Row, UserId, Value};
use twodb_identity::{Login, SignIn, Ticket};
use twodb_kernel::{OutsideCall, SignedIn};
use twodb_server::Server;

const MINUTE: i64 = 60_000;
fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}
async fn eventually(what: &str, mut f: impl FnMut() -> bool) {
    for _ in 0..600 {
        if f() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("not seen: {what}");
}

/// The network between the app and the server.
struct Net {
    port: u16,
    works: Arc<watch::Sender<bool>>,
}
impl Net {
    async fn to(server: u16) -> Net {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let net = Net { port: l.local_addr().unwrap().port(), works: Arc::new(watch::Sender::new(true)) };
        let works = net.works.clone();
        tokio::spawn(async move {
            while let Ok((mut app, _)) = l.accept().await {
                let mut on = works.subscribe();
                tokio::spawn(async move {
                    if !*on.borrow_and_update() {
                        return;
                    }
                    let Ok(mut there) = TcpStream::connect(("127.0.0.1", server)).await else { return };
                    tokio::select! {
                        _ = tokio::io::copy_bidirectional(&mut app, &mut there) => {}
                        _ = on.changed() => {}
                    }
                });
            }
        });
        net
    }
    /// Also ends all connections.
    fn set(&self, works: bool) {
        self.works.send_replace(works);
        std::thread::sleep(Duration::from_millis(50));
    }
}
/// The plugin only starts with a file storage. This one says that it is there and can do nothing else.
async fn no_storage() -> String {
    const SAYS: &str = r#"<?xml version="1.0"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>files</Name><IsTruncated>false</IsTruncated></ListBucketResult>"#;
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((mut s, _)) = l.accept().await {
            let _ = s.read(&mut [0; 65536]).await;
            let _ = s.write_all(format!("HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{SAYS}", SAYS.len()).as_bytes()).await;
        }
    });
    format!("http://127.0.0.1:{port}")
}

struct Hub {
    server: Server,
    root: SignIn,
    key: String,
    url: String,
    pub net: Net,
    _folder: TempDir,
}
impl Hub {
    async fn start(more: &[(&str, &str)]) -> Hub {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        Hub::start_at(listener, more).await
    }
    async fn start_at(listener: TcpListener, more: &[(&str, &str)]) -> Hub {
        let folder = tempfile::tempdir().unwrap();
        let net = Net::to(listener.local_addr().unwrap().port()).await;
        let (url, storage) = (format!("http://localhost:{}", net.port), no_storage().await);
        let master = "ab".repeat(32);
        let mut all: HashMap<&str, &str> = [("TWODB_DATA_DIR", folder.path().to_str().unwrap()), ("TWODB_PUBLIC_URL", &url), ("TWODB_MASTER_KEY", &master), ("TWODB_PRIVATE_HOSTS", "127.0.0.1")].into();
        all.extend([("TWODB_S3_ENDPOINT", &*storage), ("TWODB_S3_BUCKET", "files"), ("TWODB_S3_ACCESS_KEY", "x"), ("TWODB_S3_SECRET_KEY", "x")]);
        all.extend(more.iter().copied());
        let settings = twodb_server::Settings::read(|n| all.get(n).map(|v| v.to_string())).unwrap_or_else(|e| panic!("{e:?}"));
        let server = Server::new(settings, |k| k.plugin::<engage::Engage>()).await.unwrap_or_else(|e| panic!("{e:?}"));
        let i = server.identity();
        let login = Login { provider: "test".into(), subject: "asha".into(), name: "Asha Rao".into(), verified_email: None, passkey: None };
        let root = i.sign_in(login, Ticket::Setup(i.setup_code().await.unwrap().unwrap())).await.unwrap();
        let key = i.add_device(&root.account, None, "Hub", &[root.open]).await.unwrap().remove(0).key;
        let s = server.clone();
        tokio::spawn(async move { drop(s.run(listener, std::future::pending()).await) });
        let hub = Hub { server, root, key, url, net, _folder: folder };
        // The plugin starts with the server, and its first call makes its tables.
        let space = hub.space().await.parse().unwrap();
        for i in 0.. {
            let first = OutsideCall { signed_in: SignedIn::User(hub.user()), workspace: hub.root.open, spaces: vec![space], method: "engage.start".into(), params: serde_json::json!({}) };
            match hub.server.kernel().call_from_outside(first).await {
                Ok(_) => break,
                Err(e) => assert!(e.code == "method_not_found" && i < 100, "{e:?}"),
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        hub
    }
    fn user(&self) -> UserId {
        self.root.account.user()
    }
    async fn allow(&self, code: &str) {
        let i = self.server.identity();
        i.approve_pairing(&i.check_key(&self.key).await.unwrap(), code).await.unwrap();
    }
    async fn space(&self) -> String {
        let read = |c: &rusqlite::Connection| c.query_row("SELECT id FROM kernel__space", [], |r| r.get(0)).map_err(twodb_contract::Error::internal);
        self.server.kernel().workspaces().get(self.root.open).unwrap().transaction(read).await.unwrap()
    }
    async fn sql(&self, sql: String, values: Vec<Sql>) {
        let run = move |c: &rusqlite::Connection| c.execute(&sql, params_from_iter(values)).map(drop).map_err(twodb_contract::Error::internal);
        self.server.kernel().workspaces().get(self.root.open).unwrap().transaction(run).await.unwrap_or_else(|e| panic!("{:?}", e.detail));
    }
    /// As if the plugin had written it.
    async fn put<R: Row>(&self, row: &R) {
        let info = R::info();
        let (table, columns) = (info.full_name(), info.columns.iter().map(|c| c.name).collect::<Vec<_>>());
        let value = |v| match v {
            Value::Null => Sql::Null,
            Value::Integer(n) => Sql::Integer(n),
            Value::Real(n) => Sql::Real(n),
            Value::Text(t) => Sql::Text(t),
            Value::Blob(b) => Sql::Blob(b),
        };
        self.sql(format!("INSERT OR REPLACE INTO {table}({}) VALUES({})", columns.join(", "), vec!["?"; columns.len()].join(", ")), row.values().into_iter().map(value).collect()).await;
        if info.spaces {
            let space = self.space().await;
            self.sql(format!("INSERT OR IGNORE INTO {table}__space(item, space) VALUES(?, ?)"), vec![RowAt::of(row).key.remove(0).into(), space.into()]).await;
        }
    }
}

#[derive(Default)]
struct Seen {
    events: Mutex<Vec<Event>>,
    notes: Mutex<Vec<(String, String)>>,
    badge: Mutex<u32>,
}
impl System for Seen {
    fn tell(&self, e: Event) {
        self.events.lock().unwrap().push(e);
    }
    fn notify(&self, title: &str, text: &str) {
        self.notes.lock().unwrap().push((title.into(), text.into()));
    }
    fn badge(&self, count: u32) {
        *self.badge.lock().unwrap() = count;
    }
}
impl Seen {
    fn badge(&self) -> u32 {
        *self.badge.lock().unwrap()
    }
    fn take_notes(&self) -> Vec<(String, String)> {
        std::mem::take(&mut *self.notes.lock().unwrap())
    }
}
/// The app without its window, signed in and up to date. In the background, so it tells what is new.
struct Mac {
    app: App,
    seen: Arc<Seen>,
    home: HomeId,
    folder: TempDir,
    secrets: Arc<MemorySecrets>,
}
impl Mac {
    async fn open(folder: &TempDir, secrets: Arc<MemorySecrets>) -> (App, Arc<Seen>) {
        let seen = Arc::new(Seen::default());
        let device = Device { name: "Mac".into(), folder: folder.path().join("app"), downloads: folder.path().join("Downloads"), secrets };
        let app = App::open(engage_mac::KIND, device, seen.clone()).await.unwrap();
        app.set_in_front(false);
        (app, seen)
    }
    async fn start(hub: &Hub) -> Mac {
        let (folder, secrets) = (tempfile::tempdir().unwrap(), Arc::new(MemorySecrets::default()));
        let (app, seen) = Mac::open(&folder, secrets.clone()).await;
        hub.allow(&app.sign_in_with_code(&hub.url).await.unwrap()).await;
        eventually("signed in", || seen.events.lock().unwrap().contains(&Event::News)).await;
        let News::SignedIn { home: Some(home), error: None } = app.take_news().remove(0) else { panic!("not signed in") };
        app.sync_now(home).await.unwrap();
        Mac { app, seen, home, folder, secrets }
    }
    /// Still signed in, but everything has to be downloaded again.
    async fn without_its_copy(self) -> Mac {
        self.app.close();
        let Mac { app, home, folder, secrets, .. } = self;
        drop(app);
        remove_databases(folder.path());
        let (app, seen) = Mac::open(&folder, secrets.clone()).await;
        Mac { app, seen, home, folder, secrets }
    }
    async fn sync(&self) {
        self.app.sync_now(self.home).await.unwrap();
    }
}

fn remove_databases(folder: &std::path::Path) {
    for path in std::fs::read_dir(folder).unwrap().map(|e| e.unwrap().path()) {
        if path.is_dir() {
            remove_databases(&path);
        } else if path.to_string_lossy().contains(".db") {
            std::fs::remove_file(path).unwrap();
        }
    }
}
fn account(user: UserId, address: &str, notify: &str) -> AccountRow {
    AccountRow {
        id: Id::new(), owner_id: user, provider: "imap".into(), address: address.into(), name: "Asha".into(), color: "#4f63ad".into(), signature: String::new(), calendars: false, contacts: false, notify: notify.into(), state: "ready".into(),
        problem: None, calendars_problem: None, contacts_problem: None, access_until: None, imported: 0, to_import: 0, created_at: now() - 60 * MINUTE,
    }
}
fn person(name: &str, address: &str) -> Person {
    Person { name: name.into(), address: address.into() }
}
/// A conversation in the inbox with one unread mail, which came `ago` minutes ago.
fn mail(a: &AccountRow, from: Person, subject: &str, ago: i64) -> (ThreadRow, MessageRow) {
    let (at, thread) = (now() - ago * MINUTE, Id::new());
    let t = ThreadRow {
        id: thread, owner_id: a.owner_id, account_id: a.id, subject: subject.into(), snippet: "Hello".into(), people: Json(vec![from.clone()]), messages: 1, has_files: false, has_sent: false, last_at: at, last_in_at: at,
        place: "inbox".into(), placed_for: 0, seen_at: 0, starred: false, muted: false, snoozed_until: None,
    };
    let id = Id::new();
    let m = MessageRow {
        id, owner_id: a.owner_id, account_id: a.id, thread_id: thread, direction: "in".into(), header_id: format!("<{id}@x>"), sender: Json(from), recipients: Json(vec![person("", &a.address)]), cc: Json(vec![]), bcc: Json(vec![]),
        reply_to: Json(vec![]), subject: subject.into(), snippet: "Hello".into(), at, size: 100, verified: "pass".into(), unsubscribe: None, invite: Json(None), original: None, trashed: false,
    };
    (t, m)
}
impl Hub {
    async fn arrives(&self, (t, m): &(ThreadRow, MessageRow)) {
        self.put(t).await;
        self.put(m).await;
    }
}
