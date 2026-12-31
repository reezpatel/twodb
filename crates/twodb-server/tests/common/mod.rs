//! A made-up plugin and a running server.
#![allow(dead_code)]
use serde_json::{Value, json};
use std::{collections::HashMap, time::Duration};
use tempfile::TempDir;
use tokio::{net::TcpListener, sync::oneshot, task::JoinHandle};
use twodb_identity::{Login, SignIn, Ticket};
use twodb_kernel::Builder;
use twodb_sdk::{HttpReply, HttpRequest, host, http_types::StatusCode, prelude::*};
use twodb_server::{Server, Settings};

pub mod example_api {
    use std::collections::BTreeMap;
    use twodb_contract::prelude::*;
    contract!(
        "example",
        methods = [Create, Count, Where, Stopped, Owner, Admin, Hidden, Secret, Slow, Work],
        jobs = [Broken],
        tables = [NoteRow]
    );

    /// Creates an item.
    /// Not twice.
    #[method("example.create", public, spaces = "multi")]
    pub struct Create {
        /// At most 20 letters.
        pub title: String,
        #[serde(default)]
        pub tags: Vec<String>,
        pub kind: Kind,
        pub near: Option<Place>,
        pub trip: Option<Trip>,
    }
    impl Returns for Create {
        type Output = Item;
        type Error = ExampleError;
    }
    /// Counts up.
    #[method("example.count", public, stream)]
    pub struct Count {
        pub to: u32,
        pub every_ms: u64,
    }
    impl Streams for Count {
        type Item = u32;
        type Error = ExampleError;
    }
    /// The selected spaces.
    #[method("example.where", public, stream, spaces = "multi")]
    pub struct Where;
    impl Streams for Where {
        type Item = SpaceId;
        type Error = Error;
    }
    /// How many calls were stopped before their end.
    #[method("example.stopped", public)]
    pub struct Stopped;
    impl Returns for Stopped {
        type Output = u32;
        type Error = Error;
    }
    #[method("example.owner", public, only = "workspace_owner")]
    pub struct Owner;
    impl Returns for Owner {
        type Output = ();
        type Error = Error;
    }
    #[method("example.admin", public, only = "super_admin")]
    pub struct Admin;
    impl Returns for Admin {
        type Output = ();
        type Error = Error;
    }
    #[method("example.hidden")]
    pub struct Hidden;
    impl Returns for Hidden {
        type Output = ();
        type Error = Error;
    }
    #[method("example.secret", public)]
    pub struct Secret;
    impl Returns for Secret {
        type Output = ();
        type Error = Error;
    }
    #[method("example.slow", public)]
    pub struct Slow {
        pub ms: u64,
    }
    impl Returns for Slow {
        type Output = u64;
        type Error = Error;
    }
    /// Starts a job that fails.
    #[method("example.work", public)]
    pub struct Work;
    impl Returns for Work {
        type Output = ();
        type Error = Error;
    }
    #[job("example.broken", retry = 0)]
    pub struct Broken;

    #[data]
    pub struct Item {
        pub id: Id<Item>,
        pub title: String,
        pub tags: Vec<String>,
        pub spaces: Vec<SpaceId>,
        pub near: Option<Place>,
        pub trip: Option<Trip>,
        pub counts: BTreeMap<String, u32>,
        pub pair: (String, bool),
        pub marks: Vec<Option<u32>>,
    }
    /// Somewhere.
    #[data]
    pub struct Place {
        pub name: String,
        #[serde(default)]
        pub far: bool,
    }
    #[data]
    pub struct Trip {
        pub to: Place,
    }
    #[data]
    #[serde(rename_all = "snake_case", tag = "type")]
    pub enum Kind {
        Plain,
        Sized { size: f64 },
    }
    #[contract_error]
    pub enum ExampleError {
        /// The title is empty.
        TitleEmpty,
        /// The title is too long.
        TitleTooLong { most: u32 },
    }
    #[table(sync, visible = "owner", owner = "user_id")]
    pub struct NoteRow {
        pub id: Id<NoteRow>,
        pub user_id: UserId,
        pub text: Option<String>,
    }
}
use example_api::{Admin, Broken, Count, Create, ExampleError, Hidden, Item, Owner, Slow, Work};

twodb_sdk::plugin!(
    Example,
    inline = "id = 'example'\nversion = '0.1.0'\ncapabilities = ['db', 'http.api', 'http.inbound', 'push', 'queue']\nscope.spaces = 'none'"
);
impl Plugin for Example {
    fn register(r: &mut Registrar<Self>) {
        r.method(create);
        r.method(async |_, _: example_api::Stopped| Ok(STOPPED.load(std::sync::atomic::Ordering::SeqCst) as u32));
        r.stream(count);
        r.stream(async |cx: Cx<Self>, _: example_api::Where, mut out: Out<SpaceId>| {
            for s in cx.scope().spaces.clone() {
                out.send(s).await?;
            }
            Ok(())
        });
        r.method(async |_, _: Owner| Ok(()));
        r.method(async |_, _: Admin| Ok(()));
        r.method(async |_, _: Hidden| Ok(()));
        r.method(async |_, _: example_api::Secret| Err(Error::internal("the password is 1234")));
        r.method(slow);
        r.method(work);
        r.job(broken);
        r.http_api(web);
        r.webhook(
            async |cx, r: HttpRequest| {
                if r.path == "/wrong" { HttpReply::new(StatusCode::NOT_FOUND, "text/plain", "why") } else { web(cx, r).await }
            },
        );
    }
}
async fn create(cx: Cx<Example>, c: Create) -> Result<Item, ExampleError> {
    match c.title.len() {
        0 => Err(ExampleError::TitleEmpty),
        1..=20 => Ok(Item {
            id: Id::new(),
            title: c.title,
            tags: c.tags,
            spaces: cx.scope().spaces.clone(),
            near: c.near,
            trip: c.trip,
            counts: [("a".to_string(), 1)].into(),
            pair: ("b".into(), true),
            marks: vec![Some(1), None],
        }),
        _ => Err(ExampleError::TitleTooLong { most: 20 }),
    }
}
pub static STOPPED: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
/// Only for `count` with 60 seconds, because tests run at the same time.
pub static STOPPED_SLOW: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
struct Stop(bool);
impl Drop for Stop {
    fn drop(&mut self) {
        STOPPED.fetch_add(self.0 as usize, std::sync::atomic::Ordering::SeqCst);
    }
}
struct StopSlow;
impl Drop for StopSlow {
    fn drop(&mut self) {
        STOPPED_SLOW.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    }
}
async fn count(_: Cx<Example>, c: Count, mut out: Out<u32>) -> Result<(), ExampleError> {
    let mut stop = Stop(true);
    let _slow = (c.every_ms == 60_000).then(|| StopSlow);
    for n in 1..=c.to {
        out.send(n).await?;
        tokio::time::sleep(Duration::from_millis(c.every_ms)).await;
    }
    stop.0 = false;
    if c.to == 13 { Err(ExampleError::TitleTooLong { most: 13 }) } else { Ok(()) }
}
/// Says what it was asked, or counts slowly.
async fn web(cx: Cx<Example>, r: HttpRequest) -> HttpReply {
    if r.path == "/slow" {
        let pieces = futures_util::stream::unfold((0, StopSlow), async |(n, stop)| {
            tokio::time::sleep(Duration::from_millis(if n == 0 { 0 } else { 60_000 })).await;
            Some((Ok(format!("{n};").into()), (n + 1, stop)))
        });
        return HttpReply::stream(StatusCode::OK, "text/plain", pieces);
    }
    if r.path == "/crash" {
        panic!("the password is 1234");
    }
    let secret = ["authorization", "x-api-key", "cookie"].iter().any(|h| r.headers.contains_key(*h));
    let by_key = matches!(cx.caller(), Principal::ApiKey { .. });
    let (method, path, query) = (r.method.to_string(), r.path.clone(), r.query.clone());
    let body = r.bytes(10).await.map_or_else(|e| e.code.to_string(), |b| String::from_utf8_lossy(&b).into_owned());
    HttpReply::json(
        StatusCode::CREATED,
        &json!({ "method": method, "path": path, "query": query, "body": body, "secret": secret, "by_key": by_key, "user": cx.user().is_ok() }),
    )
}
async fn slow(_: Cx<Example>, s: Slow) -> Result<u64> {
    let mut stop = Stop(true);
    tokio::time::sleep(Duration::from_millis(s.ms)).await;
    stop.0 = false;
    Ok(s.ms)
}
async fn work(cx: Cx<Example>, _: Work) -> Result<()> {
    cx.enqueue(Broken).await
}
async fn broken(_: Cx<Example>, _: Broken) -> Result<()> {
    Err(Error::internal("oh no"))
}

pub fn plugins(k: Builder<host::Server>) -> Builder<host::Server> {
    k.plugin::<Example>()
}

pub struct Running {
    pub server: Server,
    pub url: String,
    pub root: SignIn,
    /// A device key of root.
    pub key: String,
    pub folder: TempDir,
    stop: oneshot::Sender<()>,
    task: JoinHandle<()>,
}
pub fn settings(folder: &std::path::Path, port: u16, more: &[(&str, &str)]) -> Settings {
    let mut all: HashMap<String, String> = [
        ("TWODB_DATA_DIR", folder.to_str().unwrap()),
        ("TWODB_PUBLIC_URL", &*format!("http://localhost:{port}")),
        ("TWODB_MASTER_KEY", &*"ab".repeat(32)),
        ("ALLOW_REGISTRATION", "true"),
    ]
    .map(|(k, v)| (k.into(), v.into()))
    .into();
    all.extend(more.iter().map(|(k, v)| (k.to_string(), v.to_string())));
    Settings::read(|n| all.get(n).cloned()).unwrap_or_else(|e| panic!("{e:?}"))
}
pub fn login(who: &str) -> Login {
    Login { provider: "test".into(), subject: who.into(), name: who.into(), verified_email: None, passkey: None }
}
pub async fn start(more: &[(&str, &str)]) -> Running {
    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = Server::new(settings(folder.path(), port, more), plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    let i = server.identity();
    let root = i.sign_in(login("root"), Ticket::Setup(i.setup_code().await.unwrap().unwrap())).await.unwrap();
    let key = i.add_device(&root.account, None, "Mac", &[root.open]).await.unwrap().remove(0).key;
    let (stop, stopped) = oneshot::channel();
    let s = server.clone();
    let task = tokio::spawn(async move { s.run(listener, async { drop(stopped.await) }).await.unwrap() });
    Running { server, url: format!("http://localhost:{port}"), root, key, folder, stop, task }
}
impl Running {
    /// As JSON-RPC over HTTP. The error is its code.
    pub async fn rpc(&self, key: &str, request: Value) -> Result<Value, String> {
        let (_, v) = self.http(key, request, &[]).await;
        answer(v)
    }
    pub async fn call(&self, key: &str, method: &str, params: Value) -> Result<Value, String> {
        self.rpc(key, json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params })).await
    }
    /// The status and the reply.
    pub async fn http(&self, key: &str, body: Value, headers: &[(&str, &str)]) -> (u16, Value) {
        let mut r = reqwest::Client::new().post(format!("{}/api/rpc", self.url)).body(body.to_string());
        if !key.is_empty() {
            r = r.header("authorization", format!("Bearer {key}"));
        }
        for (k, v) in headers {
            r = r.header(*k, *v);
        }
        let r = r.send().await.unwrap();
        let status = r.status().as_u16();
        (status, serde_json::from_str(&r.text().await.unwrap()).unwrap_or_default())
    }
    pub async fn stop(self) -> TempDir {
        let _ = self.stop.send(());
        self.task.await.unwrap();
        self.folder
    }
}
pub fn answer(v: Value) -> Result<Value, String> {
    match v["error"]["data"]["code"].as_str() {
        Some(code) => Err(code.into()),
        None => Ok(v["result"].clone()),
    }
}
