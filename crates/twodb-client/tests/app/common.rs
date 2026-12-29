//! A made-up plugin, a running server, and a network that can fail in several ways.
use std::{
    collections::HashMap,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicI64, AtomicU64, Ordering::SeqCst},
    },
    time::Duration,
};
use tempfile::TempDir;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{oneshot, watch},
    task::JoinHandle,
};
use twodb_client::{Client, HomeId, MemorySecrets, Secrets, Settings, State, Waits, Workspace};
use twodb_contract::{Id, SpaceId, UserId, WorkspaceId};
use twodb_identity::{Login, SignIn, Ticket};
use twodb_sdk::prelude::*;
use twodb_server::Server;

pub mod shop_api {
    use twodb_contract::prelude::*;
    contract!("shop", methods = [Where, Add, Numbers, OnlyAdmins, Export], tables = [ItemRow, PartRow, NoteRow]);

    #[table(sync, spaces, visible = "workspace")]
    pub struct ItemRow {
        pub id: Id<ItemRow>,
        pub title: String,
        #[merge(sum)]
        pub quantity: i64,
        #[merge(max)]
        pub seen: i64,
        pub done: bool,
        pub color: Option<String>,
        pub tags: Json<Vec<String>>,
        #[index]
        pub at: i64,
        pub owner: Option<Id<NoteRow>>,
        pub price: f64,
        pub small: u32,
        pub state: Json<Status>,
        pub raw: Vec<u8>,
    }
    #[table(sync, visible = "parent(ItemRow, item_id)")]
    pub struct PartRow {
        #[id]
        pub item_id: Id<ItemRow>,
        #[id]
        pub name: String,
        pub text: String,
    }
    #[table(sync, visible = "owner", owner = "user_id")]
    pub struct NoteRow {
        pub id: Id<NoteRow>,
        pub user_id: UserId,
        pub text: String,
        pub photo: Option<FileId>,
    }
    #[data]
    #[derive(Default)]
    #[serde(rename_all = "snake_case")]
    pub enum Status {
        #[default]
        Open,
        Closed,
    }

    /// The selected spaces.
    #[method("shop.export", public, spaces = "none")]
    pub struct Export;
    impl Returns for Export {
        type Output = String;
        type Error = Error;
    }
    #[method("shop.where", public, spaces = "multi")]
    pub struct Where;
    impl Returns for Where {
        type Output = Vec<SpaceId>;
        type Error = Error;
    }
    #[method("shop.add", public, spaces = "none")]
    pub struct Add {
        pub a: u32,
        pub b: u32,
    }
    impl Returns for Add {
        type Output = u32;
        type Error = ShopError;
    }
    #[method("shop.numbers", public, stream, spaces = "none")]
    pub struct Numbers {
        pub to: u32,
        pub fail: bool,
    }
    impl Streams for Numbers {
        type Item = u32;
        type Error = ShopError;
    }
    #[method("shop.only_admins", public, only = "super_admin", spaces = "none")]
    pub struct OnlyAdmins;
    impl Returns for OnlyAdmins {
        type Output = bool;
        type Error = Error;
    }
    #[contract_error]
    pub enum ShopError {
        /// This is too much.
        TooMuch { most: u32 },
        /// This word is not allowed.
        BadWord,
    }
}
use shop_api::*;

twodb_sdk::plugin!(Shop, inline = "id = 'shop'\nversion = '0.1.0'\ncapabilities = ['db', 'blob']\nscope.spaces = 'multi'");
impl Plugin for Shop {
    fn register(r: &mut Registrar<Self>) {
        r.method(async |cx: Cx<Self>, _: Where| Ok(cx.scope().spaces.clone()));
        r.method(async |_, a: Add| a.a.checked_add(a.b).filter(|n| *n <= 100).ok_or(ShopError::TooMuch { most: 100 }));
        r.stream(async |_, n: Numbers, mut out: Out<u32>| {
            for i in 1..=n.to {
                out.send(i).await?;
            }
            if n.fail { Err(ShopError::BadWord) } else { Ok(()) }
        });
        r.method(async |_, _: OnlyAdmins| Ok(true));
        r.method(async |cx: Cx<Self>, _: Export| {
            let row = NoteRow { id: Id::new(), user_id: cx.user()?, text: "generated export".into(), photo: Some(FileId::new()) };
            let file = row.photo.unwrap();
            cx.db()
                .tx({
                    let row = row.clone();
                    move |tx| tx.insert(&row)
                })
                .await?;
            cx.files().save(&row, file, "text/plain", b"Day,Paise\n2026-12-29,1250\n".to_vec()).await?;
            cx.files().download_link(&row, file, "Fincal transactions.csv").await
        });
        r.check(|_, c: &Change<ItemRow>| if c.new.as_ref().is_some_and(|n| n.title == "bad") { Err(ShopError::BadWord) } else { Ok(()) });
    }
}

pub fn item(title: &str) -> ItemRow {
    ItemRow {
        id: Id::new(),
        title: title.into(),
        quantity: 0,
        seen: 0,
        done: false,
        color: None,
        tags: Json(vec!["x".into()]),
        at: 5,
        owner: None,
        price: 1.5,
        small: 7,
        state: Json(Status::Closed),
        raw: vec![1, 2],
    }
}
pub fn note(user: UserId, text: &str) -> NoteRow {
    NoteRow { id: Id::new(), user_id: user, text: text.into(), photo: None }
}

/// The server's end of the network.
pub struct Running {
    pub server: Server,
    pub root: SignIn,
    /// A device key of root.
    pub key: String,
    /// What the server believes to be its address.
    pub url: String,
    pub net: Net,
    _folder: TempDir,
    _stop: oneshot::Sender<()>,
    _task: JoinHandle<()>,
}
/// The server asks once whether its file storage is there. This one says yes and cannot do anything else.
async fn no_storage() -> String {
    let net = Net::new(1).await;
    net.says("200 OK", r#"<?xml version="1.0"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>files</Name><IsTruncated>false</IsTruncated></ListBucketResult>"#);
    let url = format!("http://127.0.0.1:{}", net.port);
    tokio::spawn(async move {
        std::future::pending::<()>().await;
        drop(net);
    });
    url
}
pub fn login(who: &str) -> Login {
    Login { provider: "test".into(), subject: who.into(), name: who.into(), verified_email: None, passkey: None }
}
pub async fn start() -> Running {
    start_with(&[]).await
}
pub async fn start_with(more: &[(&str, &str)]) -> Running {
    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let net = Net::new(port).await;
    let mut all: HashMap<String, String> = [
        ("TWODB_DATA_DIR", folder.path().to_str().unwrap()),
        ("TWODB_PUBLIC_URL", &*format!("http://localhost:{}", net.port)),
        ("TWODB_MASTER_KEY", &*"ab".repeat(32)),
        ("ALLOW_REGISTRATION", "true"),
    ]
    .map(|(k, v)| (k.into(), v.into()))
    .into();
    let storage = no_storage().await;
    for (name, value) in [("ENDPOINT", &*storage), ("BUCKET", "files"), ("ACCESS_KEY", "x"), ("SECRET_KEY", "x")] {
        all.insert(format!("TWODB_S3_{name}"), value.into());
    }
    all.extend(more.iter().map(|(k, v)| (k.to_string(), v.to_string())));
    let settings = twodb_server::Settings::read(|n| all.get(n).cloned()).unwrap_or_else(|e| panic!("{e:?}"));
    let server = Server::new(settings, |k| k.plugin::<Shop>()).await.unwrap_or_else(|e| panic!("{e:?}"));
    let i = server.identity();
    let root = i.sign_in(login("root"), Ticket::Setup(i.setup_code().await.unwrap().unwrap())).await.unwrap();
    let key = i.add_device(&root.account, None, "Hub", &[root.open]).await.unwrap().remove(0).key;
    let (stop, stopped) = oneshot::channel();
    let s = server.clone();
    let task = tokio::spawn(async move { s.run(listener, async { drop(stopped.await) }).await.unwrap() });
    Running { server, root, key, url: format!("http://localhost:{}", net.port), net, _folder: folder, _stop: stop, _task: task }
}
impl Running {
    pub fn user(&self) -> UserId {
        self.root.account.user()
    }
    pub fn workspace(&self) -> WorkspaceId {
        self.root.open
    }
    /// Lets a device in that shows a code, as the user of `key`.
    pub async fn pair(&self, c: &Client, key: &str) -> HomeId {
        let p = c.start_pairing(&self.url, "Phone").await.unwrap();
        assert_eq!(c.finish_pairing(&p).await.unwrap(), None);
        let i = self.server.identity();
        i.approve_pairing(&i.check_key(key).await.unwrap(), &p.code).await.unwrap();
        c.finish_pairing(&p).await.unwrap().unwrap()
    }
    pub async fn member(&self, name: &str) -> (UserId, String) {
        let i = self.server.identity();
        let access = i.check_key(&self.key).await.unwrap();
        let s = i.sign_in(login(name), Ticket::None).await.unwrap();
        let user = i.add_member(&access, &s.account.user().to_string()).await.unwrap();
        (user, i.add_device(&s.account, None, "Hub", &[self.workspace()]).await.unwrap().remove(0).key)
    }
}

/// How the network behaves.
#[derive(Clone, PartialEq, Debug)]
pub enum Mode {
    Works,
    /// Nobody answers.
    Off,
    /// The request arrives, but the reply is lost.
    NoReply,
    /// After so many bytes from the app, nothing goes on.
    StopAfter(u64),
    /// Somebody else answers.
    Says(String),
}
pub struct Net {
    pub port: u16,
    mode: Arc<watch::Sender<Mode>>,
    /// Held by every connection since the network last changed.
    held: Arc<Mutex<Arc<()>>>,
    /// Requests that were answered by the server or not at all.
    pub connections: Arc<AtomicU64>,
}
impl Net {
    pub async fn new(to: u16) -> Net {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let mode = Arc::new(watch::Sender::new(Mode::Works));
        let connections = Arc::new(AtomicU64::new(0));
        let held = Arc::new(Mutex::new(Arc::new(())));
        let (m, n, h) = (mode.clone(), connections.clone(), held.clone());
        tokio::spawn(async move {
            while let Ok((mut app, _)) = listener.accept().await {
                n.fetch_add(1, SeqCst);
                let (hold, mode, mut changes) = {
                    let held = h.lock().unwrap();
                    (held.clone(), m.borrow().clone(), m.subscribe())
                };
                tokio::spawn(async move {
                    let _hold = hold;
                    tokio::select! {
                        _ = connection(&mut app, to, mode) => {}
                        // Every connection ends when the network changes.
                        _ = changes.changed() => {}
                    }
                    // It is over when the app has closed it too.
                    let _ = app.shutdown().await;
                    let _ = tokio::time::timeout(Duration::from_secs(5), tokio::io::copy(&mut app, &mut tokio::io::sink())).await;
                });
            }
        });
        Net { port, mode, held, connections }
    }
    pub fn set(&self, m: Mode) {
        let old = {
            let mut held = self.held.lock().unwrap();
            self.mode.send_replace(m);
            std::mem::replace(&mut *held, Arc::new(()))
        };
        // Until the app knows that the old connections are gone. Otherwise it may use one for its next request.
        for _ in 0..5000 {
            if Arc::strong_count(&old) == 1 {
                break;
            }
            std::thread::sleep(Duration::from_millis(1));
        }
    }
    /// Only for new connections; the old ones go on as they were.
    pub fn set_for_new(&self, m: Mode) {
        self.mode.send_if_modified(|old| {
            *old = m;
            false
        });
    }
    /// Answers everything with this.
    pub fn says(&self, status: &str, body: &str) {
        self.set(Mode::Says(format!("HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len())));
    }
}
async fn connection(app: &mut TcpStream, to: u16, mode: Mode) {
    if mode == Mode::Off {
        return;
    }
    if let Mode::Says(text) = mode {
        let _ = app.read(&mut [0; 65536]).await;
        let _ = app.write_all(text.as_bytes()).await;
        let _ = app.shutdown().await;
        let _ = tokio::time::timeout(Duration::from_secs(1), app.read(&mut [0; 65536])).await;
        return;
    }
    let Ok(mut server) = TcpStream::connect(("127.0.0.1", to)).await else { return };
    let (mut from_app, mut to_app) = app.split();
    let (mut from_server, mut to_server) = server.split();
    let up = async {
        match mode {
            Mode::StopAfter(n) => {
                let _ = tokio::io::copy(&mut (&mut from_app).take(n), &mut to_server).await;
                std::future::pending::<()>().await
            }
            _ => drop(tokio::io::copy(&mut from_app, &mut to_server).await),
        }
    };
    let down = async {
        match mode {
            Mode::NoReply => drop(from_server.read(&mut [0; 1]).await),
            _ => drop(tokio::io::copy(&mut from_server, &mut to_app).await),
        }
    };
    tokio::select! {
        _ = up => {}
        _ = down => {}
    }
}

/// A device: what stays when the app ends.
pub struct Phone {
    pub folder: TempDir,
    pub secrets: Arc<dyn Secrets>,
    /// How much its clock is ahead.
    pub ahead: Arc<AtomicI64>,
    pub waits: Waits,
    pub keep_files: u64,
}
pub const DAY: i64 = 24 * 3600 * 1000;
impl Phone {
    pub fn new() -> Phone {
        // By itself, only edits are sent, so that a test knows what happens when.
        let waits = Waits {
            after_edit: Duration::from_millis(50),
            in_front: Duration::from_secs(3600),
            behind: None,
            after_failure: Duration::from_secs(3600),
        };
        Phone {
            folder: tempfile::tempdir().unwrap(),
            secrets: Arc::new(MemorySecrets::default()),
            ahead: Arc::default(),
            waits,
            keep_files: 1 << 30,
        }
    }
    pub fn settings(&self) -> Settings {
        settings(self.folder.path(), self.secrets.clone(), self.waits.clone(), self.ahead.clone(), self.keep_files)
    }
    pub async fn open(&self) -> Client {
        Client::open(self.settings()).await.unwrap()
    }
    /// With the first workspace, up to date.
    pub async fn connected(&self, s: &Running, key: &str) -> (Client, Workspace) {
        let c = self.open().await;
        let id = s.pair(&c, key).await;
        let w = c.workspace(id).await.unwrap();
        w.sync_now().await.unwrap();
        (c, w)
    }
    pub async fn reopen(&self) -> (Client, Workspace) {
        let c = self.open().await;
        let w = c.workspace(c.homes()[0].id).await.unwrap();
        (c, w)
    }
}
pub fn settings(folder: &Path, secrets: Arc<dyn Secrets>, waits: Waits, ahead: Arc<AtomicI64>, keep_files: u64) -> Settings {
    let mut s = Settings::new(folder, secrets, "twodb://signed-in").contract::<Contract>();
    let clock = twodb_client::system_clock();
    s.timing.waits = waits;
    s.timing.clock = Arc::new(move || clock() + ahead.load(SeqCst));
    s.keep_files = keep_files;
    s
}

pub fn general(w: &Workspace) -> SpaceId {
    space(w, "General")
}
pub fn space(w: &Workspace, name: &str) -> SpaceId {
    let all = w.read(|r| r.spaces()).unwrap();
    all.into_iter().find(|s| s.1 == name).unwrap_or_else(|| panic!("no space {name}")).0
}
/// Adds an item to the first space.
pub fn add(w: &Workspace, title: &str) -> ItemRow {
    let (row, space) = (item(title), general(w));
    w.edit(|tx| tx.insert_in(&row, &[space])).unwrap();
    row
}
pub fn titles(w: &Workspace) -> Vec<String> {
    let mut all: Vec<_> = w.read(|r| r.all(ItemRow::query())).unwrap().into_iter().map(|i| i.title).collect();
    all.sort();
    all
}

/// Waits until the state is like this.
pub async fn until(w: &Workspace, what: &str, f: impl FnMut(&State) -> bool) -> State {
    let mut states = w.watch_state();
    let found = tokio::time::timeout(Duration::from_secs(60), states.wait_for(f)).await;
    match found {
        Ok(s) => s.unwrap().clone(),
        Err(_) => panic!("not {what}: {:?}", w.state()),
    }
}
pub async fn eventually(what: &str, mut f: impl FnMut() -> bool) {
    for _ in 0..1000 {
        if f() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("not {what}");
}
/// All files of the app, with their contents.
pub fn on_disk(folder: &Path) -> Vec<(String, Vec<u8>)> {
    let mut all = vec![];
    for e in std::fs::read_dir(folder).unwrap() {
        let path = e.unwrap().path();
        if path.is_dir() {
            all.extend(on_disk(&path));
        } else {
            all.push((path.to_str().unwrap().into(), std::fs::read(&path).unwrap()));
        }
    }
    all
}
