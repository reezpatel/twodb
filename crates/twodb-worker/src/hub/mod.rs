//! The TwoDB server that this worker belongs to: shared settings and memory as a copy that works offline, and the key for models.
mod counts;
mod files;
pub mod mcp;
mod memory;
mod secrets;
mod shared;

pub use counts::{McpServer, Skill};
pub use memory::{Memory, Place};
pub use secrets::write_file;
pub use shared::{HubFolder, Models, Shared};

use crate::sessions::SavedPrompt;
use decode_api::*;
use files::Files;
use secrets::FileSecrets;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard},
    time::Duration,
};
use tokio::{sync::watch, time::{Instant, sleep, timeout}};
use tokio_util::{sync::CancellationToken, task::TaskTracker};
use twodb_client::{Client, HomeId, Pairing, Workspace, contract::{Error, Id, Result, SpaceId}};
use worker_api::{HubCode, HubHome, HubSpace, HubState, WorkerError};

/// The list of workers shows who was there lately.
const TELL: Duration = Duration::from_secs(5 * 60);
/// How often it asks whether the user has allowed the sign-in.
const ASK: Duration = Duration::from_secs(3);
/// Several changes that come together are read once.
const GATHER: Duration = Duration::from_millis(300);
const TABLES: [&str; 9] = [
    "decode__instruction", "decode__prompt", "decode__skill", "decode__skill_file", "decode__mcp_server", "decode__subagent", "decode__preference", "decode__folder", "kernel__space",
];

pub struct Settings {
    /// Only for this part.
    pub data: PathBuf,
    /// Of the machine, for the list of workers.
    pub name: String,
    pub commands: bool,
    /// Of the user. Skills that are also for other agents are linked there. `None`: nothing is put there.
    pub home: Option<PathBuf>,
}
/// How apps on other machines reach this worker.
#[derive(Debug, Clone, PartialEq)]
pub struct Address {
    pub address: String,
    pub fingerprint: String,
}

/// Clones are the same one.
#[derive(Clone)]
pub struct Hub(Arc<Inner>);
struct Inner {
    client: Client,
    s: Settings,
    files: Files,
    secrets: Arc<FileSecrets>,
    kept: Mutex<Kept>,
    now: Mutex<Now>,
    shared: watch::Sender<Arc<Shared>>,
    address: watch::Sender<Option<Address>>,
    /// Held while everything is read, so that nothing older comes last.
    reading: tokio::sync::Mutex<()>,
    stop: CancellationToken,
    tasks: TaskTracker,
}
/// In a file.
#[derive(Default, Clone, Serialize, Deserialize)]
struct Kept {
    /// In the list of workers.
    worker: Option<Id<WorkerRow>>,
    /// Folders that were in the list. One that is missing later was removed there.
    folders: Vec<String>,
}
#[derive(Default)]
struct Now {
    open: Option<Open>,
    code: Option<(HubCode, CancellationToken)>,
    problem: Option<String>,
}
#[derive(Clone)]
struct Open {
    id: HomeId,
    w: Workspace,
    worker: Id<WorkerRow>,
    stop: CancellationToken,
    /// Why the server does not want this worker in its list.
    refused: Arc<Mutex<Option<String>>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
fn wrong(e: Error) -> WorkerError {
    if let Some(d) = &e.detail {
        tracing::warn!(code = %e.code, "hub: {d}");
    }
    WorkerError::Wrong { why: e.message.into_owned() }
}
/// Reading and writing rows waits for the disk.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.map_err(Error::internal)?
}

impl Hub {
    pub async fn open(s: Settings) -> Result<Hub> {
        let secrets = Arc::new(FileSecrets::new(s.data.join("secrets"))?);
        // Nobody opens a link, but the client wants one.
        let client = twodb_client::Settings::new(s.data.join("copy"), secrets.clone(), "twodb-worker://signed-in").contract::<Contract>();
        let client = Client::open(client).await?;
        std::fs::create_dir_all(&s.data).map_err(Error::internal)?;
        let files = Files::new(&s.data, s.home.clone());
        let kept = files.kept().unwrap_or_default();
        let hub = Hub(Arc::new(Inner {
            client, s, files, secrets, kept: Mutex::new(kept), now: Mutex::default(), shared: watch::Sender::new(Arc::default()), address: watch::Sender::new(None), reading: Default::default(),
            stop: CancellationToken::new(), tasks: TaskTracker::new(),
        }));
        let mut homes: Vec<_> = hub.0.client.homes().into_iter().map(|h| h.id).collect();
        // The last one that was signed in. Others are left if it was killed between two steps of signing in.
        if let Some(id) = homes.pop() {
            for old in homes {
                let _ = hub.0.client.sign_out(old, true).await;
            }
            if let Err(e) = hub.enter(id).await {
                tracing::error!(code = %e.code, "the copy of the hub cannot be opened: {e} {}", e.detail.as_deref().unwrap_or_default());
                lock(&hub.0.now).problem = Some(e.message.into_owned());
            }
        }
        hub.0.tasks.spawn(hub.clone().watch_removed());
        Ok(hub)
    }
    pub async fn close(&self) {
        self.0.stop.cancel();
        self.0.tasks.close();
        let _ = timeout(Duration::from_secs(3), self.0.tasks.wait()).await;
        self.0.client.close();
    }

    /// What is shared by all machines. Changes whenever something in it does.
    pub fn shared(&self) -> watch::Receiver<Arc<Shared>> {
        self.0.shared.subscribe()
    }
    pub fn worker(&self) -> Option<Id<WorkerRow>> {
        self.opened().map(|o| o.worker)
    }
    /// The memory, if it is signed in.
    pub fn memory(&self) -> Option<Memory> {
        self.opened().map(|o| Memory(o.w))
    }
    /// The program that asks for a page of the server, e.g. to check a ticket.
    pub fn workspace(&self) -> Option<Workspace> {
        self.opened().map(|o| o.w)
    }
    /// Tells the list of workers how to reach this one.
    pub fn set_address(&self, a: Option<Address>) {
        self.0.address.send_replace(a);
    }
    fn opened(&self) -> Option<Open> {
        lock(&self.0.now).open.clone()
    }

    pub async fn state(&self) -> Result<HubState> {
        let (open, mut state) = {
            let n = lock(&self.0.now);
            (n.open.clone(), HubState { home: None, code: n.code.as_ref().map(|c| c.0.clone()), problem: n.problem.clone() })
        };
        if let Some(o) = open {
            let problems = self.0.shared.borrow().problems.clone();
            state.home = Some(HubHome { problems, ..blocking(move || home(&o)).await? });
        }
        Ok(state)
    }
    /// `HubState` has the home once the user has allowed the code.
    pub async fn sign_in(&self, server: &str) -> Result<HubCode, WorkerError> {
        let p = self.0.client.start_limited_pairing(server, &format!("Decode on {}", self.0.s.name), worker_limits()).await.map_err(wrong)?;
        let (code, stop) = (HubCode { code: p.code.clone(), expires: p.expires }, self.0.stop.child_token());
        {
            let mut n = lock(&self.0.now);
            n.problem = None;
            if let Some((_, old)) = n.code.replace((code.clone(), stop.clone())) {
                old.cancel();
            }
        }
        let me = self.clone();
        self.0.tasks.spawn(async move {
            let done = tokio::select! {
                _ = stop.cancelled() => return,
                done = me.wait_for(&p) => done,
            };
            let done = match done {
                Ok(id) => me.arrived(id).await,
                Err(e) => Err(e),
            };
            let mut n = lock(&me.0.now);
            // Another sign-in may have begun.
            if !stop.is_cancelled() {
                n.code = None;
                n.problem = done.err().map(|e| e.message.into_owned());
            }
        });
        Ok(code)
    }
    async fn wait_for(&self, p: &Pairing) -> Result<HomeId> {
        loop {
            sleep(ASK).await;
            match self.0.client.finish_pairing(p).await {
                Ok(Some(id)) => return Ok(id),
                Ok(None) => {}
                // No network for a moment is no reason to give up.
                Err(e) if e.code.starts_with("server.") && now() < p.expires => {}
                Err(e) => return Err(e),
            }
        }
    }
    async fn arrived(&self, id: HomeId) -> Result<()> {
        // One worker belongs to one workspace.
        self.leave().await;
        for old in self.0.client.homes().into_iter().filter(|h| h.id != id) {
            let _ = self.0.client.sign_out(old.id, true).await;
        }
        // With the new key it is another one for the list.
        self.keep(|k| *k = Kept::default())?;
        self.enter(id).await
    }
    pub async fn sign_out(&self) -> Result<(), WorkerError> {
        self.end(None).await
    }
    /// `why` is there as soon as the worker is seen to be signed out.
    async fn end(&self, why: Option<String>) -> Result<(), WorkerError> {
        let open = {
            let mut n = lock(&self.0.now);
            if let Some((_, waiting)) = n.code.take() {
                waiting.cancel();
            }
            n.problem = why;
            n.open.clone()
        };
        if let Some(o) = open {
            // While the key still works. It is only a list, so it does not matter if this fails.
            let _ = timeout(Duration::from_secs(5), o.w.sync_now()).await;
            self.leave().await;
            self.0.client.sign_out(o.id, true).await.map_err(wrong)?;
        }
        self.keep(|k| *k = Kept::default()).map_err(wrong)?;
        Ok(())
    }
    /// Shared settings go. Sessions that run keep what they have.
    async fn leave(&self) {
        if let Some(o) = lock(&self.0.now).open.take() {
            o.stop.cancel();
        }
        let _one = self.0.reading.lock().await;
        self.0.secrets.forget("mcp/");
        self.0.files.clear();
        self.0.shared.send_replace(Arc::default());
    }

    async fn enter(&self, id: HomeId) -> Result<()> {
        let w = self.0.client.workspace(id).await?;
        let worker = match lock(&self.0.kept).worker {
            Some(id) => id,
            None => Id::new(),
        };
        self.keep(|k| k.worker = Some(worker))?;
        let o = Open { id, w, worker, stop: self.0.stop.child_token(), refused: Arc::default() };
        lock(&self.0.now).open = Some(o.clone());
        self.read(&o).await;
        self.0.tasks.spawn(self.clone().follow(o.clone()));
        self.0.tasks.spawn(self.clone().tell(o));
        Ok(())
    }
    fn keep(&self, f: impl FnOnce(&mut Kept)) -> Result<()> {
        let mut k = lock(&self.0.kept);
        f(&mut k);
        self.0.files.keep(&k)
    }

    async fn watch_removed(self) {
        loop {
            tokio::select! {
                _ = self.0.stop.cancelled() => return,
                gone = self.0.client.next_removed() => {
                    // Only if it was the one in use.
                    if lock(&self.0.now).open.as_ref().is_some_and(|o| o.id == gone.home.id) {
                        lock(&self.0.now).problem = Some("The access of this worker was taken away, or it did not reach the server for 30 days. Sign in again.".into());
                        self.leave().await;
                        let _ = self.keep(|k| *k = Kept::default());
                    }
                }
            }
        }
    }
    /// Reads everything again after a change.
    async fn follow(self, o: Open) {
        let Ok(mut changes) = o.w.watch(&TABLES) else { return };
        loop {
            tokio::select! {
                _ = o.stop.cancelled() => return,
                more = changes.next() => if more.is_none() { return },
            }
            sleep(GATHER).await;
            self.read(&o).await;
        }
    }
    async fn read(&self, o: &Open) {
        let _one = self.0.reading.lock().await;
        // Before reading: a folder that is added meanwhile must not look like one that was removed.
        let known = lock(&self.0.kept).folders.clone();
        let (me, w) = (self.clone(), o.clone());
        let read = blocking(move || {
            let all = shared::read(&w.w, w.worker)?;
            // Signed out meanwhile: nothing may be left of it.
            if w.stop.is_cancelled() {
                return Ok(None);
            }
            let skills = me.0.files.write(&all.skills)?;
            let mut problems = vec![];
            let others = me.0.files.link(&skills, &all.spaces, &mut problems)?;
            Ok(Some((all, Shared { skills, others, problems, copies: Some(me.0.files.skills.clone()), worker: Some(w.worker), ..Shared::default() })))
        });
        match read.await {
            Ok(None) => {}
            Ok(Some((all, new))) => self.show(o, all, new, known).await,
            Err(e) => tracing::error!(code = %e.code, "the shared settings cannot be read: {e} {}", e.detail.as_deref().unwrap_or_default()),
        }
    }
    async fn show(&self, o: &Open, all: shared::Rows, new: Shared, known: Vec<String>) {
        let mut problems = new.problems;
        let mut servers = vec![];
        for s in all.servers.into_iter().filter(|s| counts::used_here(s, o.worker, &all.folders, &all.subagents)) {
            match self.server(o, &s).await {
                Ok(how) => servers.push(McpServer { id: s.id, name: s.name, scopes: s.scopes.0, how }),
                Err(why) => problems.push(format!("The MCP server `{}` is not used: {why}.", s.name)),
            }
        }
        let removed = known.into_iter().filter(|p| !all.folders.iter().any(|f| f.path == *p)).collect();
        let new = Shared {
            instructions: all.instructions,
            prompts: all.prompts.into_iter().map(|p| SavedPrompt { name: p.name, description: p.description, text: p.text }).collect(),
            servers,
            subagents: all.subagents,
            away: all.away,
            models: o.w.key().ok().map(|key| Models { address: format!("{}/api/x/tworouter/v1", o.w.home().server), key }),
            folders: all.folders,
            removed,
            problems,
            ..new
        };
        // It may have been signed out meanwhile.
        if !o.stop.is_cancelled() {
            self.0.shared.send_if_modified(|old| {
                let changed = **old != new;
                if changed {
                    *old = Arc::new(new);
                }
                changed
            });
        }
    }
    /// As in `.mcp.json`, with its secrets.
    async fn server(&self, o: &Open, s: &McpServerRow) -> Result<Value, String> {
        let secrets = if s.secrets.0.is_empty() { BTreeMap::new() } else { self.secrets(o, s).await? };
        shared::server(s, &secrets)
    }
    /// From the server if they changed, otherwise those from the last time, so that it works offline.
    async fn secrets(&self, o: &Open, s: &McpServerRow) -> Result<BTreeMap<String, String>, String> {
        let name = format!("mcp/{}", s.id);
        let old: Option<(i64, BTreeMap<String, String>)> = self.0.secrets.read(&name);
        if let Some((at, all)) = &old
            && *at == s.edited_at
        {
            return Ok(all.clone());
        }
        // The first time, the worker may not be in the list yet.
        match o.w.call_in(ServerSecrets { server: s.id }, &[]).await {
            Ok(all) => {
                self.0.secrets.write(&name, &(s.edited_at, &all));
                Ok(all)
            }
            Err(e) => old.map(|o| o.1).ok_or_else(|| format!("its secrets could not be read ({})", e.message)),
        }
    }

    /// Keeps the entry in the list of workers up to date.
    async fn tell(self, o: Open) {
        let mut address = self.0.address.subscribe();
        let mut wait = Duration::from_secs(2);
        loop {
            let a = address.borrow_and_update().clone();
            let system = if cfg!(target_os = "macos") { "macos" } else { std::env::consts::OS };
            let me = RegisterWorker {
                id: o.worker, name: self.0.s.name.clone(), address: a.as_ref().map(|a| a.address.clone()), fingerprint: a.map(|a| a.fingerprint), system: system.into(),
                version: crate::VERSION.into(), commands: self.0.s.commands,
            };
            let first = wait < TELL;
            let next = match o.w.call_in(me, &[]).await {
                Ok(_) => {
                    *lock(&o.refused) = None;
                    // Only now does the server give it the secrets, and takes its folders.
                    if first {
                        self.read(&o).await;
                    }
                    wait = TELL;
                    TELL
                }
                Err(e) if e.code == "decode.worker_removed" => {
                    let _ = self.end(Some("This worker was removed. Sign in again to use it with the hub.".into())).await;
                    return;
                }
                Err(e) => {
                    if !e.code.starts_with("server.") {
                        tracing::warn!(code = %e.code, "the hub does not take this worker: {e}");
                        *lock(&o.refused) = Some(e.message.into_owned());
                    }
                    wait = (wait * 2).min(TELL / 2);
                    wait
                }
            };
            let until = Instant::now() + next;
            tokio::select! {
                _ = o.stop.cancelled() => return,
                _ = tokio::time::sleep_until(until) => {}
                more = address.changed() => if more.is_err() { return },
            }
        }
    }

    // ---- folders ----

    /// Puts a folder with sessions into the list, if it is not there. Without `space`, into the first one.
    pub async fn add_folder(&self, path: &str, name: &str, space: Option<SpaceId>) -> Result<()> {
        let Some(o) = self.opened() else { return Ok(()) };
        let (path, name) = (path.to_string(), name.to_string());
        let added = path.clone();
        let open = o.clone();
        let (there, new) = blocking(move || {
            o.w.edit(|tx| {
                let id = FolderRow::id_of(o.worker, &path);
                if tx.get::<FolderRow>(&id)?.is_some() {
                    return Ok((true, false));
                }
                let all = tx.spaces()?;
                if space.is_some_and(|s| !all.iter().any(|a| a.0 == s)) {
                    return Err(Error::new("space.missing", "This space does not exist any more."));
                }
                // Before the first sync there is none. Then it is added with the next session.
                let Some(space) = space.or(all.first().map(|s| s.0)) else { return Ok((false, false)) };
                let name: String = name.chars().filter(|c| !c.is_control()).take(100).collect();
                let name = if name.trim().is_empty() { "/".to_string() } else { name.trim().to_string() };
                tx.insert_in(&FolderRow { id, user_id: tx.user(), worker_id: o.worker, path, name, added_at: now(), title: None }, &[space])?;
                Ok((true, true))
            })
        })
        .await?;
        // One that never was in the list would look like one that was removed.
        if !there {
            return Ok(());
        }
        self.keep(|k| {
            if !k.folders.contains(&added) {
                k.folders.push(added);
            }
        })?;
        // A session that is started right now already gets what is for its space.
        if new {
            self.read(&open).await;
        }
        Ok(())
    }
    /// What was in `Shared::removed` is taken care of.
    pub fn forget_folders(&self, paths: &[String]) -> Result<()> {
        self.keep(|k| k.folders.retain(|p| !paths.contains(p)))?;
        self.0.shared.send_if_modified(|s| {
            let mut new = Shared::clone(s);
            new.removed.retain(|p| !paths.contains(p));
            let changed = new != **s;
            *s = Arc::new(new);
            changed
        });
        Ok(())
    }
}

fn home(o: &Open) -> Result<HubHome> {
    let h = o.w.home();
    let s = o.w.state();
    o.w.read(|r| {
        let user_name = r.members()?.into_iter().find(|m| m.user == h.user).map(|m| m.name).unwrap_or_default();
        Ok(HubHome {
            server: h.server.clone(), workspace: h.workspace, workspace_name: r.workspace()?.map(|w| w.0).unwrap_or_default(), user: h.user, user_name, worker: o.worker.to_string(),
            spaces: r.spaces()?.into_iter().map(|(id, name)| HubSpace { id, name }).collect(), synced: s.last_sync,
            problems: vec![], problem: lock(&o.refused).clone().or(s.problem.map(|p| p.message.into_owned())),
        })
    })
}
