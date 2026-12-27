//! A running server with Engage and made-up providers of mail, a network that can fail, and devices.
use crate::made_up::MadeUp;
use serde_json::Value as Json;
use std::{collections::HashMap, path::Path, sync::Arc, time::Duration};
use engage_api::*;
use engage_client::{Engage, Workspace};
use tempfile::TempDir;
use tokio::{io::AsyncReadExt, net::{TcpListener, TcpStream}, sync::{oneshot, watch}, task::JoinHandle};
use twodb_client::{Client, MemorySecrets, Secrets, Settings, Waits};
use twodb_contract::{Method, prelude::*};
use twodb_identity::{Login, SignIn, Ticket};
use twodb_server::Server;

pub const DAY: i64 = 24 * 3600 * 1000;
pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}

pub struct Running {
    pub server: Server,
    pub root: SignIn,
    pub asha: User,
    pub url: String,
    pub net: Net,
    _folder: TempDir,
    _stop: oneshot::Sender<()>,
    _task: JoinHandle<()>,
}
#[derive(Clone)]
pub struct User {
    pub id: UserId,
    key: String,
}
fn login(who: &str) -> Login {
    Login { provider: "test".into(), subject: who.into(), name: who.into(), verified_email: None, passkey: None }
}
pub async fn start() -> Running {
    start_with(&[]).await
}
pub async fn start_with(more: &[(&str, &str)]) -> Running {
    engage::use_providers(MadeUp);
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
    // Without a storage, a server leaves out Engage. This one is enough unless devices bring files.
    let memory = settings.s3.is_none();
    let plugins = move |k: twodb_kernel::Builder<_>| if memory { k.files(twodb_sdk_test::MemoryFiles::default()) } else { k }.plugin::<engage::Engage>();
    let server = Server::new(settings, plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    let i = server.identity();
    let root = i.sign_in(login("Asha Rao"), Ticket::Setup(i.setup_code().await.unwrap().unwrap())).await.unwrap();
    let key = i.add_device(&root.account, None, "Hub", &[root.open]).await.unwrap().remove(0).key;
    let (stop, stopped) = oneshot::channel();
    let s = server.clone();
    let task = tokio::spawn(async move { s.run(listener, async { drop(stopped.await) }).await.unwrap() });
    Running { asha: User { id: root.account.user(), key }, server, root, url, net, _folder: folder, _stop: stop, _task: task }
}
impl Running {
    pub async fn member(&self, name: &str) -> User {
        let i = self.server.identity();
        let access = i.check_key(&self.asha.key).await.unwrap();
        let s = i.sign_in(login(name), Ticket::None).await.unwrap();
        let id = i.add_member(&access, &s.account.user().to_string()).await.unwrap();
        User { id, key: i.add_device(&s.account, None, "Hub", &[self.root.open]).await.unwrap().remove(0).key }
    }
    /// Lets a device in that shows this code.
    pub async fn approve(&self, who: &User, code: &str) -> String {
        let i = self.server.identity();
        format!("{:?}", i.approve_pairing(&i.check_key(&who.key).await.unwrap(), code).await.map_err(|e| e.message))
    }
    pub async fn space(&self, name: &str) -> SpaceId {
        self.server.kernel().workspaces().get(self.root.open).unwrap().create_space(self.asha.id, name).await.unwrap()
    }
    /// As the web app does, without its network.
    pub async fn web_json(&self, who: &User, spaces: &[SpaceId], method: &str, params: Json) -> Result<Json> {
        let call = twodb_kernel::OutsideCall { signed_in: twodb_kernel::SignedIn::User(who.id), workspace: self.root.open, spaces: spaces.to_vec(), method, params };
        let mut done = self.server.kernel().call_from_outside(call).await;
        // It is only for the log, and never sent.
        if let Err(e) = &mut done { e.detail = None }
        done
    }
    pub async fn web<M: Method>(&self, who: &User, spaces: &[SpaceId], request: M) -> Result<M::Output> {
        let done = self.web_json(who, spaces, M::NAME, serde_json::to_value(request).unwrap()).await?;
        Ok(serde_json::from_value(done).unwrap())
    }
    pub async fn sql(&self, sql: String) {
        let run = move |c: &rusqlite::Connection| c.execute_batch(&sql).map_err(Error::internal);
        self.server.kernel().workspaces().get(self.root.open).unwrap().transaction(run).await.unwrap_or_else(|e| panic!("{:?}", e.detail));
    }
    pub async fn work(&self) {
        // The server does jobs by itself too, so one may have been taken already and not be finished.
        for _ in 0..1000 {
            for (name, e) in self.server.kernel().run_due_jobs().await { assert_eq!(e, None, "{name}"); }
            let busy = |c: &rusqlite::Connection| c.query_row("SELECT count(*) FROM _kernel_job WHERE state = 1", [], |r| r.get::<_, i64>(0)).map_err(Error::internal);
            if self.server.kernel().workspaces().get(self.root.open).unwrap().transaction(busy).await.unwrap() == 0 { return }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        panic!("a job does not end");
    }
    /// Mail comes in only when it is asked for.
    pub async fn account(&self, who: &User, space: SpaceId, address: &str) -> AccountRow {
        let server = |port| MailServer { host: "mail.example".into(), port, security: Security::Tls };
        let r = AddImap { account: None, address: address.into(), name: "Asha Rao".into(), user: String::new(), password: "pw".into(), imap: server(993), smtp: server(465) };
        let a = self.web(who, &[space], r).await.unwrap();
        for _ in 0..100 {
            self.work().await;
            let now = self.web(who, &[space], Start {}).await.unwrap().accounts.into_iter().find(|x| x.id == a.id).unwrap();
            if now.state == "ready" { return now }
        }
        panic!("the import does not end")
    }
    /// Takes over what is new at the provider.
    pub async fn fetch(&self, who: &User, space: SpaceId) {
        self.sql("UPDATE engage__cursor SET checked_at = 0, next_at = 0".into()).await;
        self.web(who, &[space], RefreshAccounts { account: None }).await.unwrap();
        // The server looks for work by itself too. Then nothing is left here, and it may still be at it.
        for _ in 0..50 {
            self.work().await;
            let left = |c: &rusqlite::Connection| c.query_row("SELECT count(*) FROM engage__cursor k JOIN engage__account a ON a.id = k.account_id WHERE k.what = 'mail' AND k.checked_at = 0 AND a.state = 'ready'", [], |r| r.get::<_, i64>(0)).map_err(Error::internal);
            if self.server.kernel().workspaces().get(self.root.open).unwrap().transaction(left).await.unwrap_or_else(|e| panic!("{:?}", e.detail)) == 0 { return }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        // Some never answer, as a test wants it so.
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
}
impl Net {
    pub async fn new(to: u16) -> Net {
        // Both, as `localhost` can be either, and another program may have the other one.
        let (four, six, port) = loop {
            let four = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = four.local_addr().unwrap().port();
            match TcpListener::bind(("::1", port)).await {
                Ok(six) => break (four, Some(six), port),
                Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => {}
                Err(_) => break (four, None, port),
            }
        };
        let mode = Arc::new(watch::Sender::new(Mode::Works));
        for listener in std::iter::once(four).chain(six) {
            let m = mode.clone();
            tokio::spawn(async move {
                while let Ok((app, _)) = listener.accept().await {
                    let (mode, mut changes) = (m.borrow().clone(), m.subscribe());
                    tokio::spawn(async move {
                        tokio::select! {
                            _ = connection(app, to, mode) => {}
                            // Every connection ends when the network changes.
                            _ = changes.changed() => {}
                        }
                    });
                }
            });
        }
        Net { port, mode }
    }
    pub fn set(&self, m: Mode) {
        if *self.mode.borrow() == m {
            return;
        }
        self.mode.send_replace(m);
        // Until the app knows that the old connections are gone.
        std::thread::sleep(Duration::from_millis(30));
    }
}
async fn connection(mut app: TcpStream, to: u16, mode: Mode) {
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
    let mut s = engage_client::settings(Settings::new(folder, secrets, "twodb://signed-in"));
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
        Device { t: Engage::new(w), c, _phone: None }
    }
}
pub async fn pair(s: &Running, c: &Client, who: &User) -> Workspace {
    let p = c.start_pairing(&s.url, "Phone").await.unwrap();
    let i = s.server.identity();
    i.approve_pairing(&i.check_key(&who.key).await.unwrap(), &p.code).await.unwrap();
    let id = c.finish_pairing(&p).await.unwrap().unwrap();
    let w = c.workspace(id).await.unwrap();
    w.sync_now().await.unwrap();
    w
}
pub struct Device {
    pub t: Engage,
    pub c: Client,
    pub _phone: Option<Phone>,
}
impl std::ops::Deref for Device {
    type Target = Engage;
    fn deref(&self) -> &Engage {
        &self.t
    }
}
/// Else it would go on in the background, with its files open.
impl Drop for Device {
    fn drop(&mut self) {
        self.c.close();
    }
}
impl Device {
    pub async fn new(s: &Running, who: &User) -> Device {
        let p = Phone::new();
        let mut d = Device::on(&p, s, who).await;
        d._phone = Some(p);
        d
    }
    pub async fn on(p: &Phone, s: &Running, who: &User) -> Device {
        let c = p.open().await;
        Device { t: Engage::new(pair(s, &c, who).await), c, _phone: None }
    }
    pub async fn sync(&self) {
        // A connection from before may break only now.
        if self.workspace().sync_now().await.is_ok() { return }
        self.workspace().sync_now().await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail));
    }
    pub fn rows<R: Row + twodb_contract::Synced>(&self) -> Vec<R> {
        self.workspace().read(|r| r.all(R::query().all_spaces())).unwrap()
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

/// Another one for each call, as the made-up providers belong to all tests.
pub fn address(name: &str) -> String {
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    format!("{name}{}@me.example", NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst))
}
pub fn person(address: &str) -> Person {
    Person { name: String::new(), address: address.into() }
}
/// `more` are lines of the head.
pub fn mail(id: &str, from: &str, to: &str, subject: &str, more: &str, text: &str) -> Vec<u8> {
    format!("Message-ID: <{id}@test>\r\nFrom: {from}\r\nTo: {to}\r\nSubject: {subject}\r\n{more}\r\n{text}\r\n").into_bytes()
}
/// A page, and a file with this name.
pub fn with_file(id: &str, from: &str, to: &str, subject: &str, name: &str) -> Vec<u8> {
    let head = "MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=x\r\n";
    let body = format!("--x\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>See <b>this</b></p>\r\n--x\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=\"{name}\"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERg==\r\n--x--\r\n");
    mail(id, from, to, subject, head, &body)
}
pub fn draft(by: UserId, account: Id<AccountRow>, to: &str, subject: &str) -> DraftRow {
    DraftRow {
        id: Id::new(), owner_id: by, account_id: account, identity_id: None, about: None, kind: "new".into(), recipients: Json_(vec![person(to)]), cc: Default::default(), bcc: Default::default(),
        subject: subject.into(), html: "<p>Hello</p>".into(), state: "draft".into(), send_at: None, problem: None, edited_at: 0,
    }
}
pub fn change(id: Id<ThreadRow>) -> ChangeThreads {
    ChangeThreads { ids: vec![id], place: None, read: None, starred: None, muted: None, snooze: None, add_labels: vec![], remove_labels: vec![] }
}
pub fn list(view: &str) -> ListThreads {
    ListThreads { view: view.into(), accounts: vec![], label: None, unread_only: false, after: None, count: 50 }
}
pub fn label(by: UserId, name: &str) -> LabelRow {
    LabelRow { id: Id::new(), owner_id: by, name: name.into(), color: "#112233".into(), inside: None, position: 0.0 }
}
pub fn calendar(by: UserId, name: &str) -> CalendarRow {
    CalendarRow { id: Id::new(), owner_id: by, account_id: None, name: name.into(), color: "#112233".into(), time_zone: "Europe/Berlin".into(), for_everybody: false, read_only: false, from_link: false, checked_at: None, problem: None }
}
pub fn event(calendar: Id<CalendarRow>, title: &str, starts_at: i64) -> EventRow {
    EventRow {
        id: Id::new(), calendar_id: calendar, uid: String::new(), title: title.into(), description: String::new(), location: String::new(), link: None, all_day: false, starts_at, ends_at: starts_at + 3_600_000,
        time_zone: "Europe/Berlin".into(), repeats: None, skipped: Json_(vec![]), over_at: 0, series_id: None, instead_of: None, state: "confirmed".into(), busy: true, organizer: Json_(None), guests: Json_(vec![]),
        reminders: Json_(None), edited_at: 0,
    }
}
pub fn contact(by: UserId, name: &str) -> ContactRow {
    ContactRow {
        id: Id::new(), owner_id: by, account_id: None, source: "twodb".into(), name: name.into(), first_name: String::new(), last_name: String::new(), company: String::new(), job: String::new(), notes: String::new(),
        birthday: None, photo: None, starred: false, edited_at: 0,
    }
}
pub fn value(contact: Id<ContactRow>, kind: &str, value: &str) -> ContactValueRow {
    ContactValueRow { contact_id: contact, id: Id::new(), kind: kind.into(), label: "home".into(), value: value.into(), plain: String::new() }
}
pub fn line(by: UserId, number: &str) -> SmsLineRow {
    SmsLineRow { id: Id::new(), owner_id: by, device: "phone1".into(), phone: "Pixel".into(), sim: "SIM 1".into(), number: number.into(), color: "#112233".into(), seen_at: 0 }
}
pub fn preference(by: UserId) -> PreferenceRow {
    PreferenceRow {
        id: engage_core::rules::preference_id(by), owner_id: by, default_account: None, default_calendar: None, undo_seconds: 10, time_zone: "Europe/Berlin".into(), week_starts: "monday".into(),
        swipe_left: "archive".into(), swipe_right: "snooze".into(),
    }
}
