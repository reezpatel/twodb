//! A running server with Cord, a network that can fail, and devices.
use serde_json::Value as Json;
use std::{collections::HashMap, path::Path, sync::{Arc, Mutex}, time::Duration};
use cord_api::*;
use cord_client::{Cord, Workspace};
use tempfile::TempDir;
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::{TcpListener, TcpStream}, sync::{oneshot, watch}, task::JoinHandle};
use twodb_client::{Client, MemorySecrets, Secrets, Settings, Waits};
use twodb_contract::{Method, prelude::*};
use twodb_identity::{Login, SignIn, Ticket};
use twodb_server::Server;

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}

pub struct Running {
    pub server: Server,
    pub root: SignIn,
    pub asha: Person,
    pub url: String,
    pub net: Net,
    _folder: TempDir,
    _stop: oneshot::Sender<()>,
    _task: JoinHandle<()>,
}
#[derive(Clone)]
pub struct Person {
    pub id: UserId,
    key: String,
}
impl Person {
    pub fn key(&self) -> &str { &self.key }
}
fn login(who: &str) -> Login {
    Login { provider: "test".into(), subject: who.into(), name: who.into(), verified_email: None, passkey: None }
}
pub async fn start() -> Running {
    start_with(&[]).await
}
pub async fn start_with(more: &[(&str, &str)]) -> Running {
    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let net = Net::new(listener.local_addr().unwrap().port()).await;
    let url = format!("http://localhost:{}", net.port);
    let mut all: HashMap<String, String> = HashMap::new();
    let folder_name = folder.path().to_str().unwrap().to_string();
    for (k, v) in [("TWODB_DATA_DIR", &*folder_name), ("TWODB_PUBLIC_URL", &*url), ("TWODB_MASTER_KEY", &*"ab".repeat(32)), ("ALLOW_REGISTRATION", "true")].iter().chain(more) {
        all.insert(k.to_string(), v.to_string());
    }
    let settings = twodb_server::Settings::read(|n| all.get(n).cloned()).unwrap_or_else(|e| panic!("{e:?}"));
    let server = Server::new(settings, |k| k.plugin::<cord::Cord>()).await.unwrap_or_else(|e| panic!("{e:?}"));
    let i = server.identity();
    let root = i.sign_in(login("Asha Rao"), Ticket::Setup(i.setup_code().await.unwrap().unwrap())).await.unwrap();
    let key = i.add_device(&root.account, None, "Hub", &[root.open]).await.unwrap().remove(0).key;
    let (stop, stopped) = oneshot::channel();
    let s = server.clone();
    let task = tokio::spawn(async move { s.run(listener, async { drop(stopped.await) }).await.unwrap() });
    Running { asha: Person { id: root.account.user(), key }, server, root, url, net, _folder: folder, _stop: stop, _task: task }
}
impl Running {
    pub async fn member(&self, name: &str) -> Person {
        let i = self.server.identity();
        let access = i.check_key(&self.asha.key).await.unwrap();
        let s = i.sign_in(login(name), Ticket::None).await.unwrap();
        let id = i.add_member(&access, &s.account.user().to_string()).await.unwrap();
        Person { id, key: i.add_device(&s.account, None, "Hub", &[self.root.open]).await.unwrap().remove(0).key }
    }
    /// As the web app does, without its network.
    pub async fn web_json(&self, who: &Person, method: &str, params: Json) -> Result<Json> {
        let call = twodb_kernel::OutsideCall { signed_in: twodb_kernel::SignedIn::User(who.id), workspace: self.root.open, spaces: vec![], method, params };
        let mut done = self.server.kernel().call_from_outside(call).await;
        // It is only for the log, and never sent.
        if let Err(e) = &mut done { e.detail = None }
        done
    }
    pub async fn web<M: Method>(&self, who: &Person, request: M) -> Result<M::Output> {
        let done = self.web_json(who, M::NAME, serde_json::to_value(request).unwrap()).await?;
        Ok(serde_json::from_value(done).unwrap())
    }
    pub async fn sql(&self, sql: String) {
        let run = move |c: &rusqlite::Connection| c.execute_batch(&sql).map_err(Error::internal);
        self.server.kernel().workspaces().get(self.root.open).unwrap().transaction(run).await.unwrap_or_else(|e| panic!("{:?}", e.detail));
    }
    pub async fn work(&self) {
        for (name, e) in self.server.kernel().run_due_jobs().await { assert_eq!(e, None, "{name}"); }
    }
    /// Asha, and these, with their rows in the list of people.
    pub async fn people(&self, names: &[&str]) -> Vec<Person> {
        let mut all = vec![self.asha.clone()];
        for n in names { all.push(self.member(n).await) }
        self.web(&self.asha, Start {}).await.unwrap();
        all
    }
    pub async fn group(&self, by: &Person, others: &[&Person]) -> Id<ChatRow> {
        let id = Id::new();
        self.web(by, CreateGroup { id, title: "Home".into(), members: others.iter().map(|p| p.id).collect() }).await.unwrap();
        id
    }
    pub async fn say(&self, by: &Person, chat: Id<ChatRow>, text: &str) -> MessageRow {
        self.web(by, write(by.id, chat, text)).await.unwrap().message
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
}
pub struct Net {
    pub port: u16,
    mode: Arc<watch::Sender<Mode>>,
    /// Held by every connection since the network last changed.
    held: Arc<Mutex<Arc<()>>>,
}
impl Net {
    pub async fn new(to: u16) -> Net {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let mode = Arc::new(watch::Sender::new(Mode::Works));
        let held = Arc::new(Mutex::new(Arc::new(())));
        let (m, h) = (mode.clone(), held.clone());
        tokio::spawn(async move {
            while let Ok((mut app, _)) = listener.accept().await {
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
        Net { port, mode, held }
    }
    pub fn set(&self, m: Mode) {
        if *self.mode.borrow() == m {
            return;
        }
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
}
async fn connection(app: &mut TcpStream, to: u16, mode: Mode) {
    if mode == Mode::Off {
        return;
    }
    let Ok(mut server) = TcpStream::connect(("127.0.0.1", to)).await else { return };
    let (mut from_app, mut to_app) = app.split();
    let (mut from_server, mut to_server) = server.split();
    let up = async { drop(tokio::io::copy(&mut from_app, &mut to_server).await) };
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
    secrets: Arc<dyn Secrets>,
}
pub fn settings(folder: &Path, secrets: Arc<dyn Secrets>, waits: Waits) -> Settings {
    let mut s = cord_client::settings(Settings::new(folder, secrets, "twodb-cord://signed-in"));
    s.timing.waits = waits;
    s
}
/// It syncs only when it is told to.
pub fn never() -> Waits {
    let long = Duration::from_secs(3600);
    Waits { after_edit: long, in_front: long, behind: None, after_failure: long }
}
impl Phone {
    pub fn new() -> Phone {
        Phone { folder: tempfile::tempdir().unwrap(), secrets: Arc::new(MemorySecrets::default()) }
    }
    pub async fn open(&self) -> Client {
        Client::open(settings(self.folder.path(), self.secrets.clone(), never())).await.unwrap()
    }
    pub async fn reopen(&self) -> Device {
        let c = self.open().await;
        let w = c.workspace(c.homes()[0].id).await.unwrap();
        Device { cord: Cord::new(w), c, _phone: None }
    }
}
pub async fn pair(s: &Running, c: &Client, who: &Person) -> Workspace {
    let p = c.start_pairing(&s.url, "Phone").await.unwrap();
    let i = s.server.identity();
    i.approve_pairing(&i.check_key(&who.key).await.unwrap(), &p.code).await.unwrap();
    let id = c.finish_pairing(&p).await.unwrap().unwrap();
    let w = c.workspace(id).await.unwrap();
    w.sync_now().await.unwrap();
    w
}
pub struct Device {
    pub cord: Cord,
    pub c: Client,
    pub _phone: Option<Phone>,
}
impl std::ops::Deref for Device {
    type Target = Cord;
    fn deref(&self) -> &Cord {
        &self.cord
    }
}
/// Else it would go on in the background, with its files open.
impl Drop for Device {
    fn drop(&mut self) {
        self.c.close();
    }
}
impl Device {
    pub async fn new(s: &Running, who: &Person) -> Device {
        let p = Phone::new();
        let mut d = Device::on(&p, s, who).await;
        d._phone = Some(p);
        d
    }
    pub async fn on(p: &Phone, s: &Running, who: &Person) -> Device {
        let c = p.open().await;
        Device { cord: Cord::new(pair(s, &c, who).await), c, _phone: None }
    }
    pub async fn sync(&self) {
        self.workspace().sync_now().await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail));
    }
    pub fn rows<R: Row + twodb_contract::Synced>(&self) -> Vec<R> {
        self.workspace().read(|r| r.all(R::query().all_spaces())).unwrap()
    }
}

pub fn write(by: UserId, chat: Id<ChatRow>, text: &str) -> SendMessage {
    let message = MessageRow {
        id: Id::new(), chat_id: chat, number: None, thread_id: None, also_in_chat: false, quote_id: None, sender_id: by, kind: "text".into(), text: text.into(), call_id: None, notice: Json_(None),
        forwarded: false, via: None, sent_at: now(), edited_at: None, deleted_at: None,
    };
    SendMessage { message, attachments: vec![] }
}
pub fn reply(by: UserId, to: &MessageRow, text: &str) -> SendMessage {
    let mut r = write(by, to.chat_id, text);
    r.message.thread_id = Some(to.id);
    r
}
pub fn attachment(m: &MessageRow, name: &str, kind: &str) -> AttachmentRow {
    AttachmentRow {
        id: Id::new(), chat_id: m.chat_id, message_id: m.id, file: Some(FileId::new()), name: name.into(), kind: kind.into(), size: 1, width: None, height: None, millis: None, preview: String::new(),
        place: "aa".into(), arrived: false,
    }
}
pub fn list(chat: Id<ChatRow>) -> ListMessages {
    ListMessages { chat, thread: None, before: None, after: None, around: None, count: 0 }
}
pub fn mine(user: UserId, chat: Id<ChatRow>) -> MyChatRow {
    cord_core::chats::new_mine(user, chat, 0)
}
impl Device {
    /// The texts of a chat, from old to new.
    pub async fn texts(&self, chat: Id<ChatRow>) -> Vec<String> {
        let page = self.list_messages(ListMessages { count: 200, ..list(chat) }).await.unwrap();
        page.messages.into_iter().rev().filter(|m| m.message.kind != "notice").map(|m| m.message.text).collect()
    }
    /// Waits for what happens in the background.
    pub async fn until(&self, what: &str, f: impl Fn(&Device) -> bool) {
        for i in 0.. {
            if f(self) { return }
            assert!(i < 400, "{what}");
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    }
}
pub use twodb_contract::Json as Json_;
#[track_caller]
pub fn refused<X>(r: Result<X>, code: &str) -> Error {
    match r {
        Err(e) if e.code == code => e,
        Err(e) => panic!("{} instead of {code}: {e} {:?}", e.code, e.detail),
        Ok(_) => panic!("it worked instead of {code}"),
    }
}
