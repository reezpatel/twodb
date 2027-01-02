//! The connection between plugins and the kernel. Plugins do not use this.
use crate::{
    Error, ForeignReply, ForeignSql, MethodInfo, Principal, Scope, SearchInfo, SpaceId, SqlFunction, TableInfo, UploadLink, UserId,
    WorkspaceId,
};
pub use crate::{db::RawTx, files::RawFiles};
use futures_util::future::BoxFuture;
pub use rusqlite::Connection;
use serde_json::Value;
use std::{any::Any, pin::Pin, sync::Arc, time::Duration};

/// A request, reply or error whose type only the two plugins know. Calls between plugins are not
/// turned into JSON.
pub type Boxed = Box<dyn Any + Send>;

pub enum Failure {
    /// The method's own error type.
    Method(Boxed),
    Other(Error),
}

/// Implemented by the kernel.
pub trait Host: Send + Sync {
    fn http(&self) -> twodb_http::Http;
    fn connect(&self) -> twodb_http::Connector;
    fn call(&self, method: &'static str, request: Boxed, context: Context) -> BoxFuture<'static, Result<Boxed, Failure>>;
    /// Runs `work` in one transaction, which is saved if it returns true. Then tells what is in `news`, also if the caller
    /// has stopped waiting.
    fn transaction(&self, workspace: WorkspaceId, work: Work, news: Untold) -> BoxFuture<'static, Result<(), Error>>;
    /// Runs `work` on a connection that can only read, beside the transactions.
    fn read(&self, workspace: WorkspaceId, work: ReadWork) -> BoxFuture<'static, Result<(), Error>>;
    fn foreign_sql(
        &self,
        workspace: WorkspaceId,
        plugin: &'static str,
        query: ForeignSql,
    ) -> BoxFuture<'static, Result<ForeignReply, Error>>;
    /// The same as `transaction` for the values of the whole server. The connection has no other tables.
    fn shared(&self, work: Work) -> BoxFuture<'static, Result<(), Error>>;
    /// The checks for a table, by its full name.
    fn checks(&self, table: &str) -> &[Check];
    /// What follows a change of a table.
    fn changes(&self, table: &str) -> &[Check];
    /// By its full name.
    fn table(&self, name: &str) -> Option<&TableInfo>;
    /// The search of a table, by its full name.
    fn search(&self, table: &str) -> Option<&SearchInfo>;
    fn user_name(&self, user: UserId) -> Option<String>;
    /// For `Cx::as_user`. The spaces must exist.
    fn check_user(&self, workspace: WorkspaceId, user: UserId, spaces: Vec<SpaceId>) -> BoxFuture<'static, Result<(), Error>>;
    fn is_plugin_on(&self, id: &str) -> bool;
    /// Saves a job in the open transaction.
    fn enqueue(&self, db: &Connection, context: &Context, job: OutJob) -> Result<(), Error>;
    fn emit(&self, db: &Connection, context: &Context, event: OutEvent) -> Result<(), Error>;
    /// How many browsers it was sent to.
    fn push(&self, workspace: WorkspaceId, plugin: &'static str, user: UserId, n: Notification) -> BoxFuture<'static, Result<u32, Error>>;
    fn live(&self) -> &crate::live::Live;
    fn restart_worker(&self, workspace: WorkspaceId, plugin: &str, name: &str);
    /// The small version, and whether it is a PNG instead of a JPEG.
    fn shrink_image(&self, bytes: Vec<u8>, side: u32) -> BoxFuture<'static, Result<(Vec<u8>, bool), Error>>;
    fn storage(&self) -> Option<Arc<dyn Storage>>;
    fn domains(&self) -> &twodb_domains::ServerDomains;
    fn mounts(&self) -> Option<Arc<twodb_mounts::Mounts>>;
    fn traffic(&self) -> &TrafficBuffer;
    fn file_limits(&self) -> FileLimits;
    fn workspace_owner(&self, workspace: WorkspaceId) -> BoxFuture<'static, Result<UserId, Error>>;
    /// Encrypts a value of the encrypted key-value store.
    fn seal(&self, workspace: WorkspaceId, plugin: &str, key: &str, plain: &[u8]) -> Result<Vec<u8>, Error>;
    /// The kernel's clock; test hosts may move it without sleeping in real time.
    fn now(&self) -> i64;
    fn unseal(&self, workspace: WorkspaceId, plugin: &str, key: &str, sealed: &[u8]) -> Result<Vec<u8>, Error>;
    /// The methods an AI may call.
    fn open_methods(&self) -> Vec<MethodInfo>;
    /// The same as `call` for one of them, with JSON. Others do not exist here.
    /// Whether such a call is possible, without making it.
    fn check_open(&self, method: &str, input: Value) -> Result<(), Error>;
    fn call_open(&self, method: &str, input: Value, context: Context) -> BoxFuture<'static, Result<Value, Error>>;
}

/// In bytes.
#[derive(Debug, Clone, Copy)]
pub struct FileLimits {
    pub one_file: u64,
    /// All files of a workspace together. A workspace can have a limit of its own.
    pub workspace: Option<u64>,
}

pub type TrafficKey = (String, i64, String);
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct TrafficCount {
    pub requests: u64,
    pub status_2xx: u64,
    pub status_3xx: u64,
    pub status_4xx: u64,
    pub status_5xx: u64,
    pub response_bytes: u64,
    pub cache_hits: u64,
}
impl TrafficCount {
    fn merge(&mut self, other: &Self) {
        self.requests += other.requests;
        self.status_2xx += other.status_2xx;
        self.status_3xx += other.status_3xx;
        self.status_4xx += other.status_4xx;
        self.status_5xx += other.status_5xx;
        self.response_bytes += other.response_bytes;
        self.cache_hits += other.cache_hits;
    }
}
#[derive(Default)]
pub struct TrafficBuffer(std::sync::Mutex<std::collections::BTreeMap<TrafficKey, TrafficCount>>);
impl TrafficBuffer {
    pub fn add(&self, key: TrafficKey, status: u16, bytes: u64, hit: bool) {
        let mut map = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if map.len() >= 512 && !map.contains_key(&key) {
            return;
        }
        let row = map.entry(key).or_default();
        row.requests += 1;
        row.status_2xx += u64::from((200..300).contains(&status));
        row.status_3xx += u64::from((300..400).contains(&status));
        row.status_4xx += u64::from((400..500).contains(&status));
        row.status_5xx += u64::from(status >= 500);
        row.response_bytes = row.response_bytes.saturating_add(bytes);
        row.cache_hits += u64::from(hit);
    }
    pub fn take(&self) -> Vec<(TrafficKey, TrafficCount)> {
        let mut map = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let keys = map.keys().cloned().collect::<Vec<_>>();
        keys.into_iter().filter_map(|key| map.remove(&key).map(|row| (key, row))).collect()
    }
    pub fn restore(&self, rows: Vec<(TrafficKey, TrafficCount)>) {
        let mut map = self.0.lock().unwrap_or_else(|e| e.into_inner());
        for (key, row) in rows {
            map.entry(key).or_default().merge(&row);
        }
    }
    pub fn snapshot(&self) -> Vec<(TrafficKey, TrafficCount)> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).iter().map(|(key, row)| (key.clone(), row.clone())).collect()
    }
}

/// The keys of all smaller versions a file may have.
pub type StoredStream = Pin<Box<dyn futures_util::Stream<Item = Result<bytes::Bytes, Error>> + Send>>;

pub fn image_versions(key: &str) -> Vec<String> {
    use crate::ImageSize::{Large, Small};
    [Small, Large].into_iter().flat_map(|s| [false, true].map(|png| crate::files::version(key, s as u32, png))).collect()
}

/// Where the bytes of files are. Keys look like `<workspace>/<plugin>/<file>`.
pub trait Storage: Send + Sync {
    /// The link works for this size only, and not if there already is a file.
    fn upload_link(&self, key: &str, size: u64, seconds: u64) -> Result<UploadLink, Error>;
    fn download_link(&self, key: &str, name: &str, kind: &str, seconds: u64) -> Result<String, Error>;
    /// None if there is no such file.
    fn size<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<Option<u64>, Error>>;
    fn put<'a>(&'a self, key: &'a str, bytes: Vec<u8>) -> BoxFuture<'a, Result<(), Error>>;
    /// Create one exact-size object from a bounded stream. The storage must not accept a truncated
    /// or oversized body, nor silently replace an object created by another upload.
    fn put_stream<'a>(&'a self, key: &'a str, size: u64, body: StoredStream) -> BoxFuture<'a, Result<(), Error>>;
    fn get<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<Vec<u8>, Error>>;
    /// No error if there is no such file.
    fn delete<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<(), Error>>;
    /// Independently copy an object inside the same managed storage.
    fn copy<'a>(&'a self, from: &'a str, to: &'a str) -> BoxFuture<'a, Result<(), Error>>;
    /// Stream a whole object or one inclusive byte range, without buffering the entire file.
    fn stream<'a>(&'a self, key: &'a str, range: Option<(u64, Option<u64>)>) -> BoxFuture<'a, Result<StoredStream, Error>>;
    /// Some of the keys that start with `prefix`; empty only if there are none.
    fn list<'a>(&'a self, prefix: &'a str) -> BoxFuture<'a, Result<Vec<String>, Error>>;
}

/// See [`Push`](crate::Push).
pub struct Notification {
    pub body: Vec<u8>,
    pub urgent: bool,
    pub keep: Duration,
    pub replaces: Option<String>,
}

/// Something for users who listen now.
pub struct News {
    pub plugin: &'static str,
    pub to: Vec<UserId>,
    pub what: Arc<dyn Any + Send + Sync>,
}
/// What to tell once the transaction is saved.
pub type Untold = Arc<std::sync::Mutex<Vec<News>>>;

pub type Work = Box<dyn FnOnce(&Connection) -> bool + Send>;
pub type ReadWork = Box<dyn FnOnce(&Connection) + Send>;
/// Gets the old and the new values of the row.
pub type Check = Box<dyn Fn(&RawTx, Option<Vec<crate::Value>>, Option<Vec<crate::Value>>) -> Result<(), Error> + Send + Sync>;

pub struct OutJob<'a> {
    pub caller: &'static str,
    /// Who runs it.
    pub plugin: &'static str,
    pub name: &'static str,
    pub payload: String,
    pub key: Option<&'a str>,
    pub once: bool,
    pub low: bool,
    pub after: Duration,
    pub retry: u32,
}
pub struct OutEvent {
    pub caller: &'static str,
    pub name: &'static str,
    pub payload: String,
    /// The table and id of a row, as JSON.
    pub about: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum JobKind {
    Job,
    Event,
    Schedule,
}
/// The payload cannot be read.
pub struct JobError(pub String);
pub type Running = BoxFuture<'static, Result<(), Error>>;
pub struct JobHandler {
    pub kind: JobKind,
    pub name: &'static str,
    pub minutes: u32,
    /// It runs beside the others, as many as there are.
    pub agent: bool,
    #[allow(clippy::type_complexity)]
    pub run: Box<dyn Fn(Context, &str) -> Result<Running, JobError> + Send + Sync>,
}
pub struct WorkerHandler {
    pub name: &'static str,
    pub run: Box<dyn Fn(Context) -> Running + Send + Sync>,
}
pub enum When {
    Every(Duration),
    Cron(&'static str),
}

/// Everything a plugin registered.
#[derive(Default)]
pub struct Offer {
    pub handlers: Vec<Handler>,
    pub tables: Vec<TableInfo>,
    pub migrations: Vec<&'static str>,
    pub schema: Vec<&'static str>,
    pub retired: Vec<&'static str>,
    /// Full table name and exact owner-only kind before it became workspace-wide.
    pub shared: Vec<(&'static str, &'static str)>,
    pub searches: Vec<SearchInfo>,
    pub functions: Vec<SqlFunction>,
    /// With the full name of the table.
    pub checks: Vec<(String, Check)>,
    pub changes: Vec<(String, Check)>,
    /// Older apps cannot sync the plugin's tables.
    pub minimum_app: Option<&'static str>,
    pub jobs: Vec<JobHandler>,
    pub schedules: Vec<(&'static str, When)>,
    pub workers: Vec<WorkerHandler>,
    /// At most one each.
    pub http: Vec<HttpHandler>,
    pub http_browser: Vec<HttpHandler>,
    pub webhooks: Vec<HttpHandler>,
    /// Anonymous host-routed public websites. At most one per plugin.
    pub websites: Vec<HttpHandler>,
}
pub struct HttpHandler {
    #[allow(clippy::type_complexity)]
    pub run: Box<dyn Fn(Context, crate::HttpRequest) -> BoxFuture<'static, crate::HttpReply> + Send + Sync>,
}

/// Who started the chain of calls. It stays the same when a plugin calls another one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origin {
    /// A script, a job, or the server itself.
    Other,
    Person,
    /// A person who is a super admin and has signed in just now.
    SuperAdmin,
}

#[derive(Clone)]
pub struct Context {
    pub host: Arc<dyn Host>,
    pub caller: Principal,
    pub scope: Scope,
    /// The method that runs does not look at spaces.
    pub ignore_spaces: bool,
    /// The row that the event is about, as in `OutEvent`.
    pub about: Option<Arc<str>>,
    /// The job or event that is worked on.
    pub job: Option<i64>,
    pub origin: Origin,
    /// The method that runs is only for super admins, so it may change values of the whole server.
    pub admin_method: bool,
    /// Where the pieces of a method with `stream` go.
    pub out: Option<tokio::sync::mpsc::Sender<Boxed>>,
    /// Of the open transaction.
    pub news: Untold,
    /// The plugin whose AI decided to make this call, also for the calls that follow from it.
    pub agent: Option<&'static str>,
    /// How many calls led to this one.
    pub depth: u32,
}

/// A method with its types hidden, so the kernel can keep all of them in one list.
pub struct Handler {
    pub info: MethodInfo,
    pub run: Box<dyn Fn(Context, Boxed) -> BoxFuture<'static, Result<Boxed, Failure>> + Send + Sync>,
    pub request_from_json: fn(Value) -> Result<Boxed, Error>,
    /// For one piece, if the method streams.
    pub reply_to_json: fn(Boxed) -> Result<Value, Error>,
    pub error: fn(Boxed) -> Error,
}

/// The kernel only connects a request with the handler of the same method, so the types match.
pub fn open<T: 'static>(b: Boxed) -> T {
    *b.downcast().expect("two methods have the same name")
}

/// Nothing, `null` and `{}` mean the same for a request without fields.
pub fn read_params<M: crate::Request>(params: Value) -> Result<M, Error> {
    crate::registrar::read(params)
}
