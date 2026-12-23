//! Finds the method, checks the call and runs it.
use futures_util::{FutureExt, future::BoxFuture};
use serde_json::Value;
use std::{any::Any, collections::HashMap, panic::AssertUnwindSafe, sync::{Arc, atomic::AtomicI64}, time::Duration};
use tracing::Instrument;
use twodb_sdk::{
    ApiKeyId, CallError, Error, Id, Method, MethodInfo, Only, Principal, Scope, SpaceId, Spaces, UserId, WorkspaceId,
    runtime::{Boxed, Check, Context, Failure, FileLimits, Handler, Host, Origin, OutEvent, OutJob, Storage, Work, open},
    TableInfo,
};
use crate::work::{JobEntry, Running, WorkerEntry};
use twodb_sdk::runtime::Connection;
use twodb_workspace::{Workspaces, jobs::{EVENT, JOB, NewJob, RETRY}};

/// Plugins that call each other in a circle are stopped here.
const MAX_DEPTH: u32 = 32;

pub(crate) struct Entry {
    pub plugin: &'static str,
    pub spaces: Spaces,
    pub handler: Handler,
}

/// The running plugins. A copy is cheap and shares them.
#[derive(Clone)]
pub struct Kernel {
    pub(crate) methods: Arc<HashMap<&'static str, Entry>>,
    /// By the full name of the table.
    pub(crate) checks: Arc<HashMap<String, Vec<Check>>>,
    /// By the full name.
    pub(crate) tables: Arc<HashMap<String, TableInfo>>,
    pub(crate) plugins: Arc<[&'static str]>,
    /// By kind, plugin and name.
    pub(crate) jobs: Arc<HashMap<(String, String, String), JobEntry>>,
    pub(crate) workers: Arc<[WorkerEntry]>,
    pub(crate) running: Arc<Running>,
    pub(crate) jobs_at_once: usize,
    pub(crate) record_events: bool,
    pub(crate) time_moved: Arc<AtomicI64>,
    pub(crate) workspaces: Workspaces,
    pub(crate) storage: Option<Arc<dyn Storage>>,
    pub(crate) file_limits: FileLimits,
    pub(crate) time_limit: Duration,
}

/// Who a call from outside comes from. There is no way to call without a user.
#[derive(Debug, Clone)]
pub enum SignedIn {
    /// With an app, so the person is there.
    User(UserId),
    /// The same, and it was checked that they are a super admin and signed in just now.
    SuperAdmin(UserId),
    ApiKey { key: ApiKeyId, user: UserId },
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

impl Kernel {
    pub fn workspaces(&self) -> &Workspaces {
        &self.workspaces
    }

    /// For apps, scripts and API keys. If the returned future is dropped, the work stops.
    pub async fn call_from_outside(&self, call: OutsideCall<'_>) -> Result<Value, Error> {
        let (caller, user, origin) = match call.signed_in {
            SignedIn::User(user) => (Principal::User(user), user, Origin::Person),
            SignedIn::SuperAdmin(user) => (Principal::User(user), user, Origin::SuperAdmin),
            SignedIn::ApiKey { key, user } => (Principal::ApiKey { key, user }, user, Origin::Other),
        };
        // The same answer for internal methods, so nobody can find out which ones exist.
        let entry = self.methods.get(call.method).filter(|e| e.handler.info.public);
        let entry = entry.ok_or_else(|| Error::new("method_not_found", format!("There is no method {:?}.", call.method)))?;
        let request = (entry.handler.request_from_json)(call.params)?;
        let scope = Scope { workspace: call.workspace, user: Some(user), spaces: call.spaces, trace: Id::new() };
        let (trace, name) = (scope.trace, entry.handler.info.name);
        let reply = async {
            let scope = self.check_scope(name, scope).await.map_err(Failure::Other)?;
            self.call(name, request, Context { origin, ..self.context(caller, scope) }).await
        };
        let result = match tokio::time::timeout(self.time_limit, reply).await {
            Ok(Ok(reply)) => (entry.handler.reply_to_json)(reply),
            Ok(Err(Failure::Method(e))) => Err((entry.handler.error)(e)),
            Ok(Err(Failure::Other(e))) => Err(e),
            Err(_) => Err(Error::new("timeout", "This took too long.")),
        };
        result.map_err(|e| {
            if let Some(detail) = &e.detail {
                tracing::error!(%trace, method = name, code = %e.code, detail, "call failed");
            }
            Error { detail: None, ..e }
        })
    }

    /// For work the server starts itself. It also reaches internal methods.
    pub async fn call_inside<M: Method>(&self, scope: Scope, request: M) -> Result<M::Output, CallError<M::Error>> {
        let scope = self.check_scope(M::NAME, scope).await.map_err(CallError::Other)?;
        Ok(open(self.call(M::NAME, Box::new(request), self.context(Principal::System, scope)).await?))
    }

    /// Once, where a call enters the kernel. Calls between plugins can only narrow the scope.
    async fn check_scope(&self, method: &str, mut scope: Scope) -> Result<Scope, Error> {
        let ignored = self.methods.get(method).is_some_and(|e| e.spaces == Spaces::None);
        // The method may still call others with these spaces, so only existing ones are kept.
        scope.spaces = self.workspaces.get(scope.workspace)?.check(scope.user, &scope.spaces, !ignored).await?;
        Ok(scope)
    }

    pub(crate) fn context(&self, caller: Principal, scope: Scope) -> Context {
        Context { host: Arc::new(self.clone()), caller, scope, ignore_spaces: false, about: None, origin: Origin::Other, admin_method: false, depth: 0 }
    }
}

impl Host for Kernel {
    fn call(&self, method: &'static str, request: Boxed, mut context: Context) -> BoxFuture<'static, Result<Boxed, Failure>> {
        let (methods, workspaces) = (self.methods.clone(), self.workspaces.clone());
        let work = async move {
            let missing = || Error::new("method_not_found", format!("There is no method {method:?}."));
            let entry = methods.get(method).ok_or_else(missing).map_err(Failure::Other)?;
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

    fn transaction(&self, workspace: WorkspaceId, work: Work) -> BoxFuture<'static, Result<(), Error>> {
        let workspace = self.workspaces.get(workspace);
        async move { workspace?.transaction(move |c| if work(c) { Ok(()) } else { Err(Error::new("undone", "The change was undone.")) }).await }.boxed()
    }

    fn shared(&self, work: Work) -> BoxFuture<'static, Result<(), Error>> {
        let all = self.workspaces.clone();
        async move { all.shared(move |c| if work(c) { Ok(()) } else { Err(Error::new("undone", "The change was undone.")) }).await }.boxed()
    }

    fn seal(&self, workspace: WorkspaceId, plugin: &str, key: &str, plain: &[u8]) -> Result<Vec<u8>, Error> {
        self.workspaces.keys().seal(workspace, plugin, key, plain)
    }
    fn unseal(&self, workspace: WorkspaceId, plugin: &str, key: &str, sealed: &[u8]) -> Result<Vec<u8>, Error> {
        self.workspaces.keys().unseal(workspace, plugin, key, sealed)
    }

    fn table(&self, name: &str) -> Option<&TableInfo> {
        self.tables.get(name)
    }
    fn enqueue(&self, db: &Connection, context: &Context, j: OutJob) -> Result<(), Error> {
        let s = &context.scope;
        self.workspaces.add_job(db, s.workspace, &NewJob {
            kind: JOB, plugin: j.plugin, name: j.name, payload: j.payload, caller: j.caller, user: s.user, spaces: &s.spaces, trace: s.trace,
            about: None, key: j.key, once: j.once, low: j.low, due: self.now() + j.after.as_millis() as i64, retry: j.retry,
        })
    }
    /// One copy for each plugin that listens, so each can fail and be tried again alone.
    fn emit(&self, db: &Connection, context: &Context, e: OutEvent) -> Result<(), Error> {
        let s = &context.scope;
        for plugin in self.workspaces.listeners(e.name).iter().copied().chain(self.record_events.then_some(crate::RECORDER)) {
            self.workspaces.add_job(db, s.workspace, &NewJob {
                kind: EVENT, plugin, name: e.name, payload: e.payload.clone(), caller: e.caller, user: s.user, spaces: &s.spaces, trace: s.trace,
                about: e.about.clone(), key: None, once: false, low: false, due: self.now(), retry: RETRY,
            })?;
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
    fn file_limits(&self) -> FileLimits {
        self.file_limits
    }

    fn checks(&self, table: &str) -> &[Check] {
        self.checks.get(table).map_or(&[], Vec::as_slice)
    }
}

fn check(info: &MethodInfo, spaces: Spaces, context: &Context) -> Result<(), Error> {
    if context.depth >= MAX_DEPTH {
        return Err(Error::internal(format!("{} was called through {MAX_DEPTH} other calls; do plugins call each other in a circle?", info.name)));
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
