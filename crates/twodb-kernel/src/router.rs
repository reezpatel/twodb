//! Finds the method, checks the call and runs it.
use futures_util::{FutureExt, future::BoxFuture};
use serde_json::Value;
use std::{any::Any, collections::{BTreeSet, HashMap}, panic::AssertUnwindSafe, sync::{Arc, atomic::AtomicI64}, time::Duration};
use tokio::sync::mpsc;
use tracing::Instrument;
use twodb_sdk::{
    ApiKeyId, CallError, Error, ForeignReply, ForeignSql, Id, Method, Manifest, MethodInfo, Only, Pieces, Principal, Scope, SpaceId, Spaces, StreamMethod, TraceId, UserId, WorkspaceId,
    runtime::{Boxed, Check, Context, Failure, FileLimits, Handler, Host, HttpHandler, Notification, Origin, OutEvent, OutJob, RawFiles, RawTx, ReadWork, Storage, Untold, Work, open},
    FileId, HttpReply, HttpRequest, ImageSize, SearchInfo, TableInfo, UploadLink,
};
use crate::work::{JobEntry, Running, WorkerEntry};
use twodb_sdk::runtime::Connection;
use twodb_workspace::{Workspaces, sync::{Follow, SyncLimits}, jobs::{EVENT, JOB, NewJob, RETRY}};

/// Plugins that call each other in a circle are stopped here.
const MAX_DEPTH: u32 = 32;
const LONGEST_SILENCE: Duration = Duration::from_secs(5 * 60);
const LONGEST_WEBHOOK: Duration = Duration::from_secs(30);

fn too_long() -> Error {
    Error::new("timeout", "This took too long.")
}
fn plugin_disabled(plugin: &str) -> Error {
    Error::new("plugin_disabled", format!("{plugin} is switched off on this server."))
}
/// The caller must not see the detail.
fn hide(e: Error) -> Error {
    Error { detail: None, ..e }
}

pub(crate) struct Entry {
    pub plugin: &'static str,
    pub spaces: Spaces,
    pub handler: Handler,
}

/// The running plugins. A copy is cheap and shares them.
#[derive(Clone)]
pub struct Kernel {
    pub(crate) methods: Arc<HashMap<&'static str, Entry>>,
    /// By plugin.
    pub(crate) http: Arc<HashMap<&'static str, HttpHandler>>,
    pub(crate) websites: Arc<Vec<HttpHandler>>,
    pub(crate) http_browser: Arc<HashMap<&'static str, HttpHandler>>,
    pub(crate) webhooks: Arc<HashMap<&'static str, HttpHandler>>,
    pub(crate) client: twodb_http::Http,
    pub(crate) domains: Arc<crate::domains::ServerDomains>,
    pub(crate) connector: twodb_http::Connector,
    /// By the full name of the table.
    pub(crate) checks: Arc<HashMap<String, Vec<Check>>>,
    pub(crate) changes: Arc<HashMap<String, Vec<Check>>>,
    /// By the full name.
    pub(crate) tables: Arc<HashMap<String, TableInfo>>,
    pub(crate) searches: Arc<HashMap<String, SearchInfo>>,
    pub(crate) plugins: Arc<[&'static str]>,
    pub(crate) manifests: Arc<[Manifest]>,
    /// By kind, plugin and name.
    pub(crate) jobs: Arc<HashMap<(String, String, String), JobEntry>>,
    pub(crate) workers: Arc<[WorkerEntry]>,
    pub(crate) running: Arc<Running>,
    pub(crate) jobs_at_once: usize,
    pub(crate) record_events: bool,
    pub(crate) pushed: Option<Arc<std::sync::Mutex<Vec<crate::Pushed>>>>,
    pub(crate) contact: Arc<str>,
    pub(crate) time_moved: Arc<AtomicI64>,
    pub(crate) workspaces: Workspaces,
    pub(crate) storage: Option<Arc<dyn Storage>>,
    pub(crate) mounts: Option<Arc<twodb_mounts::Mounts>>,
    pub(crate) file_limits: FileLimits,
    pub(crate) time_limit: Duration,
    pub(crate) live: twodb_sdk::live::Live,
    pub(crate) traffic: Arc<twodb_sdk::runtime::TrafficBuffer>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginStatus {
    pub id: &'static str,
    pub version: &'static str,
    pub enabled: bool,
}

/// Who a call from outside comes from. There is no way to call without a user.
#[derive(Debug, Clone)]
pub enum SignedIn {
    /// With an app, so the person is there.
    User(UserId),
    /// The same, and it was checked that they are a super admin and signed in just now.
    SuperAdmin(UserId),
    ApiKey {
        key: ApiKeyId,
        user: UserId,
    },
}

/// The sign-in must be checked before this is made.
#[derive(Debug, Clone)]
pub struct OutsideCall<'a> {
    pub signed_in: SignedIn,
    pub workspace: WorkspaceId,
    pub spaces: Vec<SpaceId>,
    pub method: &'a str,
    pub params: Value,
}

/// A file, and the row of a synced table it belongs to.
#[derive(Debug, Clone)]
pub struct FileOf {
    pub user: UserId,
    pub workspace: WorkspaceId,
    /// The full name.
    pub table: String,
    /// The id of the row, one text per column.
    pub key: Vec<String>,
    pub file: FileId,
}

impl Kernel {
    pub fn domains(&self) -> &Arc<crate::domains::ServerDomains> {
        &self.domains
    }
    pub fn workspaces(&self) -> &Workspaces {
        &self.workspaces
    }

    /// For apps, scripts and API keys. If the returned future is dropped, the work stops. Methods with
    /// `stream` need [`stream_from_outside`](Self::stream_from_outside).
    pub async fn call_from_outside(&self, call: OutsideCall<'_>) -> Result<Value, Error> {
        let (entry, request) = self.find(&call)?;
        if let Some(error) = self.workspaces.broken_plugin(call.workspace, entry.plugin) {
            return Err(hide(error));
        }
        if entry.handler.info.stream {
            return Err(Error::new("method_streams", "This method gives back many pieces, which is not possible here."));
        }
        let trace = Id::new();
        let reply = async {
            let context = self.outside_context(call, trace).await?;
            self.call(entry.handler.info.name, request, context).await
        };
        let result = tokio::time::timeout(self.time_limit, reply).await.unwrap_or_else(|_| Err(Failure::Other(too_long())));
        self.answer(entry, trace, result).and_then(|reply| (entry.handler.reply_to_json)(reply)).map_err(hide)
    }

    pub fn plugins(&self) -> Vec<PluginStatus> {
        let status = |m: &Manifest| PluginStatus { id: m.id, version: m.version, enabled: !self.workspaces.is_plugin_off(m.id) };
        self.manifests.iter().map(status).collect()
    }
    /// Switches a plugin on or off for the whole server. While it is off, its methods give
    /// `plugin_disabled`, its jobs, events and schedules wait, and its workers are stopped. What runs
    /// at this moment is finished. Its data stays. Whoever may do this is checked by the caller.
    pub async fn set_plugin_enabled(&self, id: &str, on: bool) -> Result<(), Error> {
        let me = self
            .manifests
            .iter()
            .find(|m| m.id == id)
            .copied()
            .ok_or_else(|| Error::new("plugin.not_found", "There is no such plugin."))?;
        let all = self.manifests.clone();
        let check = move |off: &BTreeSet<String>| {
            let needs = |m: &Manifest, other: &str| m.requires.iter().any(|r| r.0 == other);
            let in_the_way =
                |m: &&Manifest| if on { needs(&me, m.id) && off.contains(m.id) } else { needs(m, me.id) && !off.contains(m.id) };
            let names: Vec<_> = all.iter().filter(in_the_way).map(|m| m.id).collect();
            match (names.is_empty(), on) {
                (true, _) => Ok(()),
                (_, true) => Err(Error::new("plugin.needs_others", format!("Switch on first: {}.", names.join(", ")))),
                (_, false) => Err(Error::new("plugin.needed", format!("Switch off first: {}.", names.join(", ")))),
            }
        };
        self.workspaces.set_plugin_off(id, !on, check).await
    }

    /// Whether a public method streams.
    pub fn streams(&self, method: &str) -> bool {
        self.methods.get(method).is_some_and(|e| e.handler.info.public && e.handler.info.stream)
    }
    /// The same for a method with `stream`. It has no time limit as a whole, but ends if there is no
    /// new piece, or nobody takes one, for 5 minutes.
    pub async fn stream_from_outside(&self, call: OutsideCall<'_>, to: mpsc::Sender<Value>) -> Result<(), Error> {
        let (entry, request) = self.find(&call)?;
        if let Some(error) = self.workspaces.broken_plugin(call.workspace, entry.plugin) {
            return Err(hide(error));
        }
        if !entry.handler.info.stream {
            return Err(Error::new("method_does_not_stream", "This method gives back one result."));
        }
        let trace = Id::new();
        let work = async {
            let (out, mut pieces) = mpsc::channel(1);
            let context = Context { out: Some(out), ..self.outside_context(call, trace).await? };
            let mut work = self.call(entry.handler.info.name, request, context);
            let mut done = None;
            loop {
                let next = async {
                    tokio::select! {
                        biased;
                        piece = pieces.recv() => piece,
                        r = &mut work, if done.is_none() => { done = Some(r); pieces.try_recv().ok() }
                    }
                };
                let late = |_| Failure::Other(too_long());
                match tokio::time::timeout(LONGEST_SILENCE, next).await.map_err(late)? {
                    Some(piece) => {
                        let piece = (entry.handler.reply_to_json)(piece).map_err(Failure::Other)?;
                        if tokio::time::timeout(LONGEST_SILENCE, to.send(piece)).await.map_err(late)?.is_err() {
                            return Err(Failure::Other(Error::new("stream.closed", "Nobody is listening any more.")));
                        }
                    }
                    None => match done.take() {
                        Some(r) => return r,
                        // It will send no more, but is not finished.
                        None => return tokio::time::timeout(self.time_limit, work).await.map_err(late)?,
                    },
                }
            }
        };
        self.answer(entry, trace, work.await).map(|_| ()).map_err(hide)
    }

    /// Serves an anonymous host-routed website. The caller has already excluded the hub/API host
    /// and normalized the original Host. The handler resolves its own global claim to a workspace.
    pub async fn website_from_outside(&self, workspace: WorkspaceId, request: HttpRequest) -> Result<HttpReply, Error> {
        if self.workspaces.is_plugin_off("publish") {
            return Err(Error::new("address.not_found", "This website is offline."));
        }
        let handler = self.websites.first().ok_or_else(|| Error::new("address.not_found", "No public website is installed."))?;
        let scope = Scope { workspace, user: None, spaces: vec![], trace: Id::new() };
        let context = Context { ignore_spaces: true, ..self.context(Principal::System, scope) };
        let run = AssertUnwindSafe(async { (handler.run)(context, request).await }).catch_unwind();
        run.await.map_err(|panic| Error::internal(format!("website crashed: {}", text(&*panic))))
    }

    /// A request of another service, from nobody who is known. `address.not_found` for everything that does not exist.
    pub async fn webhook_from_outside(&self, plugin: &str, workspace: WorkspaceId, request: HttpRequest) -> Result<HttpReply, Error> {
        let missing = || Error::new("address.not_found", "There is nothing at this address.");
        let (&plugin, handler) = self.webhooks.get_key_value(plugin).filter(|(p, _)| !self.workspaces.is_plugin_off(p)).ok_or_else(missing)?;
        self.workspaces.get(workspace).map_err(|_| missing())?;
        let trace = Id::new();
        let context = Context { ignore_spaces: true, ..self.context(Principal::System, Scope { workspace, user: None, spaces: vec![], trace }) };
        let run = AssertUnwindSafe(async { (handler.run)(context, request).await }).catch_unwind();
        let run = run.instrument(tracing::info_span!("webhook", plugin, %trace));
        tokio::time::timeout(LONGEST_WEBHOOK, run).await.map_err(|_| too_long())?.map_err(|panic| {
            tracing::error!(%trace, plugin, detail = text(&*panic), "a webhook crashed");
            hide(Error::internal("crashed"))
        })
    }

    /// Answers a request to the HTTP routes of a plugin. The sign-in must be checked before. Dropping the
    /// reply stops the work.
    pub async fn http_from_outside(
        &self,
        plugin: &str,
        signed_in: SignedIn,
        workspace: WorkspaceId,
        request: HttpRequest,
    ) -> Result<HttpReply, Error> {
        let (&plugin, handler) =
            self.http.get_key_value(plugin).ok_or_else(|| Error::new("address.not_found", "There is nothing at this address."))?;
        if let Some(error) = self.workspaces.broken_plugin(workspace, plugin) {
            return Err(hide(error));
        }
        if self.workspaces.is_plugin_off(plugin) {
            return Err(plugin_disabled(plugin));
        }
        let trace = Id::new();
        let call = OutsideCall { signed_in, workspace, spaces: vec![], method: "", params: Value::Null };
        let context = self.outside_context(call, trace).await.map_err(|e| match e {
            Failure::Other(e) => hide(e),
            Failure::Method(_) => Error::internal("no method was called"),
        })?;
        let context = Context { ignore_spaces: true, ..context };
        let span = tracing::info_span!("http", plugin, %trace);
        let run = AssertUnwindSafe(async { (handler.run)(context, request).await }).catch_unwind().instrument(span);
        run.await.map_err(|panic| {
            tracing::error!(%trace, plugin, detail = text(&*panic), "an http request crashed");
            hide(Error::internal("crashed"))
        })
    }

    /// Browser file streams. `signed_in = None` is only for an explicitly public plugin grant: the
    /// workspace id and secret come from that grant, never from an ambient user session.
    pub async fn http_browser(
        &self,
        plugin: &str,
        signed_in: Option<SignedIn>,
        workspace: WorkspaceId,
        request: HttpRequest,
    ) -> Result<HttpReply, Error> {
        let (&plugin, handler) =
            self.http_browser.get_key_value(plugin).ok_or_else(|| Error::new("address.not_found", "There is nothing at this address."))?;
        if let Some(error) = self.workspaces.broken_plugin(workspace, plugin) {
            return Err(hide(error));
        }
        if self.workspaces.is_plugin_off(plugin) {
            return Err(plugin_disabled(plugin));
        }
        let trace = Id::new();
        let context = match signed_in {
            Some(who) => {
                let call = OutsideCall { signed_in: who, workspace, spaces: vec![], method: "", params: Value::Null };
                self.outside_context(call, trace).await.map_err(|e| match e {
                    Failure::Other(e) => hide(e),
                    Failure::Method(_) => Error::internal("no method was called"),
                })?
            }
            None => self.context(Principal::Public, Scope { workspace, user: None, spaces: vec![], trace }),
        };
        let context = Context { ignore_spaces: true, ..context };
        let span = tracing::info_span!("http_browser", plugin, %trace);
        let run = AssertUnwindSafe(async { (handler.run)(context, request).await }).catch_unwind().instrument(span);
        run.await.map_err(|panic| {
            tracing::error!(%trace, plugin, detail = text(&*panic), "a browser file request crashed");
            hide(Error::internal("crashed"))
        })
    }

    fn find(&self, call: &OutsideCall<'_>) -> Result<(&Entry, Boxed), Error> {
        // The same answer for internal methods, so nobody can find out which ones exist.
        let entry = self.methods.get(call.method).filter(|e| e.handler.info.public);
        let entry = entry.ok_or_else(|| Error::new("method_not_found", format!("There is no method {:?}.", call.method)))?;
        let request = (entry.handler.request_from_json)(call.params.clone())?;
        Ok((entry, request))
    }
    async fn outside_context(&self, call: OutsideCall<'_>, trace: TraceId) -> Result<Context, Failure> {
        let (caller, user, origin) = match call.signed_in {
            SignedIn::User(user) => (Principal::User(user), user, Origin::Person),
            SignedIn::SuperAdmin(user) => (Principal::User(user), user, Origin::SuperAdmin),
            SignedIn::ApiKey { key, user } => (Principal::ApiKey { key, user }, user, Origin::Other),
        };
        let scope = Scope { workspace: call.workspace, user: Some(user), spaces: call.spaces, trace };
        if let Some(error) = self.methods.get(call.method).and_then(|entry| self.workspaces.broken_plugin(call.workspace, entry.plugin)) {
            return Err(Failure::Other(error));
        }
        let scope = self.check_scope(call.method, scope).await.map_err(Failure::Other)?;
        Ok(Context { origin, ..self.context(caller, scope) })
    }
    fn answer(&self, entry: &Entry, trace: TraceId, result: Result<Boxed, Failure>) -> Result<Boxed, Error> {
        result
            .map_err(|e| match e {
                Failure::Method(e) => (entry.handler.error)(e),
                Failure::Other(e) => e,
            })
            .inspect_err(|e| {
                if let Some(detail) = &e.detail {
                    tracing::error!(%trace, method = entry.handler.info.name, code = %e.code, detail, "call failed");
                }
            })
    }

    /// Answers an app that keeps synced tables: one request of `db_sync::Device`. The sign-in must be
    /// checked before.
    pub async fn sync(&self, user: UserId, workspace: WorkspaceId, request: Vec<u8>) -> Result<Vec<u8>, Error> {
        self.sync_as(Principal::User(user), Origin::Person, user, workspace, request, None).await
    }
    /// For a key with limits, which does not count as a person.
    pub async fn sync_limited(
        &self,
        key: ApiKeyId,
        user: UserId,
        workspace: WorkspaceId,
        request: Vec<u8>,
        limits: SyncLimits,
    ) -> Result<Vec<u8>, Error> {
        self.sync_as(Principal::ApiKey { key, user }, Origin::Other, user, workspace, request, Some(limits)).await
    }
    async fn sync_as(
        &self,
        by: Principal,
        origin: Origin,
        user: UserId,
        workspace: WorkspaceId,
        request: Vec<u8>,
        limits: Option<SyncLimits>,
    ) -> Result<Vec<u8>, Error> {
        let scope = Scope { workspace, user: Some(user), spaces: vec![], trace: Id::new() };
        let trace = scope.trace;
        let context = Context { origin, ..self.context(by, scope) };
        let reply = self.workspaces.get(workspace)?.sync_limited(user, request, Plugins { kernel: self.clone(), context }, limits).await;
        reply.map_err(|e| {
            if let Some(detail) = &e.detail {
                tracing::error!(%trace, %workspace, code = %e.code, detail, "sync failed");
            }
            hide(e)
        })
    }

    /// For the files of synced tables: apps send and fetch them without a method of the plugin. The
    /// sign-in must be checked before.
    pub async fn upload_link(&self, file: FileOf, size: u64, kind: &str) -> Result<UploadLink, Error> {
        let (files, t, key) = self.files_of(&file)?;
        self.with_trace(&file, files.upload_link(&t, key, file.file, size, kind).await)
    }
    /// `file.not_uploaded` if it has not arrived.
    pub async fn upload_finished(&self, file: FileOf) -> Result<(), Error> {
        let (files, t, key) = self.files_of(&file)?;
        self.with_trace(&file, files.finish(&t, key, file.file).await)
    }
    /// The file itself, or a smaller version of an image.
    pub async fn download_link(&self, file: FileOf, name: &str, image: Option<ImageSize>) -> Result<String, Error> {
        let (files, t, key) = self.files_of(&file)?;
        let link = match image {
            None => files.download_link(&t, key, file.file, name).await,
            Some(size) => files.image_link(&t, key, file.file, size).await,
        };
        self.with_trace(&file, link)
    }
    fn files_of(&self, f: &FileOf) -> Result<(RawFiles, TableInfo, Vec<twodb_sdk::Value>), Error> {
        let missing = || Error::new("not_found", "There is no such entry.");
        let t = self.tables.get(&f.table).filter(|t| t.sync && t.id_columns().count() == f.key.len()).ok_or_else(missing)?;
        if let Some(error) = self.workspaces.broken_plugin(f.workspace, t.plugin) {
            return Err(hide(error));
        }
        if self.workspaces.is_plugin_off(t.plugin) {
            return Err(plugin_disabled(t.plugin));
        }
        let scope = Scope { workspace: f.workspace, user: Some(f.user), spaces: vec![], trace: Id::new() };
        let context = Context { origin: Origin::Person, ..self.context(Principal::User(f.user), scope) };
        Ok((RawFiles::new(context), *t, f.key.iter().cloned().map(twodb_sdk::Value::Text).collect()))
    }
    fn with_trace<T>(&self, f: &FileOf, result: Result<T, Error>) -> Result<T, Error> {
        result.map_err(|e| {
            if let Some(detail) = &e.detail {
                tracing::error!(table = f.table, workspace = %f.workspace, code = %e.code, detail, "a file failed");
            }
            hide(e)
        })
    }

    /// For work the server starts itself. It also reaches internal methods.
    pub async fn call_inside<M: Method>(&self, scope: Scope, request: M) -> Result<M::Output, CallError<M::Error>> {
        let scope = self.check_scope(M::NAME, scope).await.map_err(CallError::Other)?;
        Ok(open(self.call(M::NAME, Box::new(request), self.context(Principal::System, scope)).await?))
    }

    /// The same for a method with `stream`.
    pub async fn stream_inside<M: StreamMethod>(&self, scope: Scope, request: M) -> Result<Pieces<M>, Error> {
        let scope = self.check_scope(M::NAME, scope).await?;
        Ok(Pieces::new(|out| self.call(M::NAME, Box::new(request), Context { out: Some(out), ..self.context(Principal::System, scope) })))
    }

    /// Once, where a call enters the kernel. Calls between plugins can only narrow the scope.
    async fn check_scope(&self, method: &str, mut scope: Scope) -> Result<Scope, Error> {
        let ignored = self.methods.get(method).is_none_or(|e| e.spaces == Spaces::None);
        // The method may still call others with these spaces, so only existing ones are kept.
        scope.spaces = self.workspaces.get(scope.workspace)?.check(scope.user, &scope.spaces, !ignored).await?;
        Ok(scope)
    }

    pub(crate) fn context(&self, caller: Principal, scope: Scope) -> Context {
        Context {
            host: Arc::new(self.clone()),
            caller,
            scope,
            ignore_spaces: false,
            about: None,
            job: None,
            origin: Origin::Other,
            admin_method: false,
            out: None,
            news: Default::default(),
            agent: None,
            depth: 0,
        }
    }
}

fn tell(live: &twodb_sdk::live::Live, workspace: WorkspaceId, news: &Untold) {
    for n in std::mem::take(&mut *news.lock().unwrap_or_else(|e| e.into_inner())) {
        live.tell(workspace, &n);
    }
}

/// Runs what plugins registered with `check` and `on_change` for changes made offline.
struct Plugins {
    kernel: Kernel,
    context: Context,
}
impl Plugins {
    fn run(&self, table: &TableInfo, f: impl FnOnce() -> Result<(), Error>) -> Result<(), Error> {
        let run = std::panic::catch_unwind(AssertUnwindSafe(f));
        run.unwrap_or_else(|panic| Err(Error::internal(format!("following {} crashed: {}", table.full_name(), text(&*panic)))))
    }
}
impl Follow for Plugins {
    fn wants(&self, t: &TableInfo) -> bool {
        let name = t.full_name();
        self.kernel.checks.contains_key(&name) || self.kernel.changes.contains_key(&name)
    }
    fn check(
        &mut self,
        db: &Connection,
        t: &TableInfo,
        old: Option<Vec<twodb_sdk::Value>>,
        new: Option<Vec<twodb_sdk::Value>>,
    ) -> Result<(), Error> {
        self.run(t, || RawTx::new(db, self.context.clone()).check(t, old.as_ref(), new.as_ref()))
    }
    fn changed(
        &mut self,
        db: &Connection,
        t: &TableInfo,
        old: Option<Vec<twodb_sdk::Value>>,
        new: Option<Vec<twodb_sdk::Value>>,
    ) -> Result<(), Error> {
        self.run(t, || RawTx::new(db, self.context.clone()).changed(t, old.as_ref(), new.as_ref()))
    }
    fn begin(&mut self) {
        self.context.news.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }
    fn saved(&mut self) {
        tell(&self.kernel.live, self.context.scope.workspace, &self.context.news);
    }
}

/// Whether an AI may call it.
fn is_open(info: &MethodInfo) -> bool {
    info.public && !info.stream && !info.interactive && info.only.is_none() && info.tool != twodb_sdk::ToolUse::Closed
}

impl Host for Kernel {
    fn open_methods(&self) -> Vec<MethodInfo> {
        let all = self.methods.values().filter(|e| is_open(&e.handler.info) && !self.workspaces.is_plugin_off(e.plugin));
        let mut all: Vec<_> = all.map(|e| MethodInfo { spaces: Some(e.spaces), ..e.handler.info }).collect();
        all.sort_by_key(|m| m.name);
        all
    }
    fn check_open(&self, method: &str, input: Value) -> Result<(), Error> {
        let entry = self.methods.get(method).filter(|e| is_open(&e.handler.info) && !self.workspaces.is_plugin_off(e.plugin));
        let entry = entry.ok_or_else(|| Error::new("method_not_found", format!("There is no method {method:?}.")))?;
        (entry.handler.request_from_json)(input).map(drop)
    }
    fn call_open(&self, method: &str, input: Value, context: Context) -> BoxFuture<'static, Result<Value, Error>> {
        let (kernel, method, trace) = (self.clone(), method.to_string(), context.scope.trace);
        async move {
            // The same answer for all others, as for calls from outside.
            let entry = kernel.methods.get(&*method).filter(|e| is_open(&e.handler.info));
            let entry = entry.ok_or_else(|| Error::new("method_not_found", format!("There is no method {method:?}.")))?;
            let request = (entry.handler.request_from_json)(input)?;
            let work = tokio::time::timeout(kernel.time_limit, kernel.call(entry.handler.info.name, request, context)).await;
            let reply = kernel.answer(entry, trace, work.unwrap_or_else(|_| Err(Failure::Other(too_long()))));
            reply.and_then(|r| (entry.handler.reply_to_json)(r)).map_err(hide)
        }
        .boxed()
    }
    fn call(&self, method: &'static str, request: Boxed, mut context: Context) -> BoxFuture<'static, Result<Boxed, Failure>> {
        let (methods, workspaces) = (self.methods.clone(), self.workspaces.clone());
        let work = async move {
            let missing = || Error::new("method_not_found", format!("There is no method {method:?}."));
            let entry = methods.get(method).ok_or_else(missing).map_err(Failure::Other)?;
            if let Some(error) = workspaces.broken_plugin(context.scope.workspace, entry.plugin) {
                return Err(Failure::Other(error));
            }
            if workspaces.is_plugin_off(entry.plugin) {
                return Err(Failure::Other(plugin_disabled(entry.plugin)));
            }
            check(&entry.handler.info, entry.spaces, &context).map_err(Failure::Other)?;
            check_person(&entry.handler.info, &context, &workspaces).await.map_err(Failure::Other)?;
            context.ignore_spaces = entry.spaces == Spaces::None;
            context.admin_method = entry.handler.info.only == Some(Only::SuperAdmin);
            let span = tracing::info_span!("call", method, plugin = entry.plugin, trace = %context.scope.trace);
            // A crash in one plugin must not take down the others.
            let run = AssertUnwindSafe(async { (entry.handler.run)(context, request).await }).catch_unwind();
            match run.instrument(span).await {
                Ok(result) => result,
                Err(panic) => Err(Failure::Other(Error::internal(format!("{method} crashed: {}", text(&*panic))))),
            }
        };
        work.boxed()
    }

    fn transaction(&self, workspace: WorkspaceId, work: Work, news: Untold) -> BoxFuture<'static, Result<(), Error>> {
        let (to, live) = (self.workspaces.get(workspace), self.live.clone());
        let work = move |c: &Connection| if work(c) { Ok(()) } else { Err(Error::new("undone", "The change was undone.")) };
        async move { to?.transaction_then(work, move || tell(&live, workspace, &news)).await }.boxed()
    }

    fn read(&self, workspace: WorkspaceId, work: ReadWork) -> BoxFuture<'static, Result<(), Error>> {
        let of = self.workspaces.get(workspace);
        async move { of?.read(move |c| Ok(work(c))).await }.boxed()
    }
    fn foreign_sql(&self, workspace: WorkspaceId, plugin: &'static str, query: ForeignSql) -> BoxFuture<'static, Result<ForeignReply, Error>> {
        let of = self.workspaces.get(workspace);
        async move { of?.foreign_sql(plugin, query).await }.boxed()
    }

    fn shared(&self, work: Work) -> BoxFuture<'static, Result<(), Error>> {
        let all = self.workspaces.clone();
        async move { all.shared(move |c| if work(c) { Ok(()) } else { Err(Error::new("undone", "The change was undone.")) }).await }.boxed()
    }

    fn push(&self, workspace: WorkspaceId, plugin: &'static str, user: UserId, n: Notification) -> BoxFuture<'static, Result<u32, Error>> {
        Kernel::push(self, workspace, plugin, user, n)
    }
    fn live(&self) -> &twodb_sdk::live::Live {
        &self.live
    }
    fn http(&self) -> twodb_http::Http {
        self.client.clone()
    }
    fn connect(&self) -> twodb_http::Connector {
        self.connector.clone()
    }
    fn domains(&self) -> &crate::domains::ServerDomains {
        &self.domains
    }
    fn seal(&self, workspace: WorkspaceId, plugin: &str, key: &str, plain: &[u8]) -> Result<Vec<u8>, Error> {
        self.workspaces.keys().seal(workspace, plugin, key, plain)
    }
    fn unseal(&self, workspace: WorkspaceId, plugin: &str, key: &str, sealed: &[u8]) -> Result<Vec<u8>, Error> {
        self.workspaces.keys().unseal(workspace, plugin, key, sealed)
    }

    fn now(&self) -> i64 {
        Kernel::now(self)
    }
    fn traffic(&self) -> &twodb_sdk::runtime::TrafficBuffer {
        &self.traffic
    }
    fn table(&self, name: &str) -> Option<&TableInfo> {
        self.tables.get(name)
    }
    fn search(&self, table: &str) -> Option<&SearchInfo> {
        self.searches.get(table)
    }
    fn check_user(&self, workspace: WorkspaceId, user: UserId, spaces: Vec<SpaceId>) -> BoxFuture<'static, Result<(), Error>> {
        let of = self.workspaces.get(workspace);
        async move {
            let of = of?;
            of.check(None, &spaces, true).await?;
            let gone = |e: Error| if e.code == "workspace.not_found" { Error::new("user_inactive", "This user is not a member any more.") } else { e };
            of.check(Some(user), &[], false).await.map(drop).map_err(gone)
        }
        .boxed()
    }
    fn is_plugin_on(&self, id: &str) -> bool {
        self.plugins.contains(&id) && !self.workspaces.is_plugin_off(id)
    }
    fn user_name(&self, user: UserId) -> Option<String> {
        self.workspaces.user_name(user)
    }
    fn enqueue(&self, db: &Connection, context: &Context, j: OutJob) -> Result<(), Error> {
        let s = &context.scope;
        self.workspaces.add_job(
            db,
            s.workspace,
            &NewJob {
                kind: JOB,
                plugin: j.plugin,
                name: j.name,
                payload: j.payload,
                caller: j.caller,
                user: s.user,
                spaces: &s.spaces,
                trace: s.trace,
                about: None,
                key: j.key,
                once: j.once,
                low: j.low,
                due: self.now() + j.after.as_millis() as i64,
                retry: j.retry,
            },
        )
    }
    /// One copy for each plugin that listens, so each can fail and be tried again alone.
    fn emit(&self, db: &Connection, context: &Context, e: OutEvent) -> Result<(), Error> {
        let s = &context.scope;
        for plugin in self.workspaces.listeners(e.name).iter().copied().chain(self.record_events.then_some(crate::RECORDER)) {
            self.workspaces.add_job(
                db,
                s.workspace,
                &NewJob {
                    kind: EVENT,
                    plugin,
                    name: e.name,
                    payload: e.payload.clone(),
                    caller: e.caller,
                    user: s.user,
                    spaces: &s.spaces,
                    trace: s.trace,
                    about: e.about.clone(),
                    key: None,
                    once: false,
                    low: false,
                    due: self.now(),
                    retry: RETRY,
                },
            )?;
        }
        Ok(())
    }
    fn restart_worker(&self, workspace: WorkspaceId, plugin: &str, name: &str) {
        self.wake_worker(workspace, plugin, name)
    }
    fn shrink_image(&self, bytes: Vec<u8>, side: u32) -> BoxFuture<'static, Result<(Vec<u8>, bool), Error>> {
        crate::images::shrink(bytes, side).boxed()
    }

    fn storage(&self) -> Option<Arc<dyn Storage>> {
        self.storage.clone()
    }
    fn mounts(&self) -> Option<Arc<twodb_mounts::Mounts>> {
        self.mounts.clone()
    }
    fn file_limits(&self) -> FileLimits {
        self.file_limits
    }
    fn workspace_owner(&self, workspace: WorkspaceId) -> BoxFuture<'static, Result<UserId, Error>> {
        let workspace = self.workspaces.get(workspace);
        Box::pin(async move { workspace?.info().await.map(|info| info.owner) })
    }

    fn changes(&self, table: &str) -> &[Check] {
        self.changes.get(table).map_or(&[], Vec::as_slice)
    }
    fn checks(&self, table: &str) -> &[Check] {
        self.checks.get(table).map_or(&[], Vec::as_slice)
    }
}

fn check(info: &MethodInfo, spaces: Spaces, context: &Context) -> Result<(), Error> {
    if context.depth >= MAX_DEPTH {
        return Err(Error::internal(format!(
            "{} was called through {MAX_DEPTH} other calls; do plugins call each other in a circle?",
            info.name
        )));
    }
    if context.scope.user.is_none() && !info.allow_system {
        return Err(Error::new("user_required", "This needs a signed-in user."));
    }
    match (spaces, context.scope.spaces.len()) {
        (Spaces::Single | Spaces::Multi, 0) => Err(Error::new("scope.space_required", "Select a space first.")),
        (Spaces::Single, 2..) => Err(Error::new("scope.single_space_only", "Select only one space.")),
        _ => Ok(()),
    }
}

/// For methods that not every member may call.
async fn check_person(info: &MethodInfo, context: &Context, workspaces: &Workspaces) -> Result<(), Error> {
    if !info.interactive && info.only.is_none() {
        return Ok(());
    }
    if context.origin == Origin::Other {
        return Err(Error::new("interactive_only", "Only a signed-in person can do this."));
    }
    let Scope { workspace, user, .. } = context.scope;
    match info.only {
        None => return Ok(()),
        Some(Only::SuperAdmin) if context.origin != Origin::SuperAdmin => {
            return Err(Error::new("forbidden", "Only a super admin who has just signed in can do this."));
        }
        Some(Only::WorkspaceOwner) if Some(workspaces.get(workspace)?.info().await?.owner) != user => {
            return Err(Error::new("forbidden", "Only the owner of the workspace can do this."));
        }
        Some(_) => {}
    }
    tracing::info!(method = info.name, user = user.map(|u| u.to_string()), %workspace, trace = %context.scope.trace, "audit");
    Ok(())
}

pub(crate) fn text(panic: &(dyn Any + Send)) -> &str {
    panic.downcast_ref::<String>().map(String::as_str).or_else(|| panic.downcast_ref::<&str>().copied()).unwrap_or("no message")
}
