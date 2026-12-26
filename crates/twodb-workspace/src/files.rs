//! Opens, closes, creates and deletes the files. There is only ever one `Hub` per file, because
//! it keeps things in memory.
use crate::{
    Keys, Tables,
    jobs::{self, Waker},
    read::{FOREIGN_ON_SERVER, Readers, WAL_LIMIT},
    sql,
};
use db_sync::{Hub, Schema};
use rusqlite::Connection;
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    fs::{self, File, TryLockError},
    io,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard, RwLock,
        atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
    },
    time::Instant,
};
use tokio::sync::Semaphore;
use twodb_contract::{Error, Id, Result, UserId, WorkspaceId};

pub(crate) const FILE: &str = "db.sqlite";
/// Folders that are not finished, or no longer needed. Removed at the next start.
const LEFTOVER: &str = ".tmp-";

/// All workspaces of a server. A copy is cheap and shares them.
#[derive(Clone)]
pub struct Workspaces(pub(crate) Arc<Inner>);

pub(crate) struct Inner {
    pub(crate) folder: PathBuf,
    schema: Schema,
    pub(crate) tables: Tables,
    keys: Keys,
    pub(crate) waker: Waker,
    known: Mutex<HashMap<WorkspaceId, Arc<Slot>>>,
    clock: AtomicU64,
    pub(crate) max_open: usize,
    /// Queries of users.
    pub(crate) foreign: Arc<Semaphore>,
    pub(crate) wal_limit: u64,
    pub(crate) shared: Mutex<Connection>,
    pub(crate) disabled: RwLock<HashSet<UserId>>,
    pub(crate) names: RwLock<HashMap<UserId, String>>,
    /// Plugins that are switched off.
    pub(crate) off: RwLock<BTreeSet<String>>,
    /// Held while the server runs.
    _lock: File,
}

pub(crate) struct Slot {
    id: WorkspaceId,
    pub(crate) state: Mutex<State>,
    /// Those who only read, beside `state`. Whoever needs both locks takes `state` first, but never waits for readers with it.
    pub(crate) readers: Readers,
    used: AtomicU64,
    /// Jobs that ran when the server stopped are looked at once.
    recovered: AtomicBool,
    /// Plugins that could not follow the offline edits of a user, and when.
    pub(crate) failing: Mutex<HashMap<(UserId, String), Instant>>,
}

pub(crate) enum State {
    Closed,
    Open(Box<Hub>),
    Deleted,
}

/// One workspace. Its file is opened when it is needed.
#[derive(Clone)]
pub struct Workspace {
    pub(crate) all: Workspaces,
    pub(crate) slot: Arc<Slot>,
}

pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    // After a crash in a plugin's code the open transaction was undone, so the state is good.
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Until the file is dropped, no server can use the folder.
pub(crate) fn lock_folder(folder: &Path) -> io::Result<File> {
    let lock = File::create(folder.join("lock"))?;
    lock.try_lock().map_err(|e| match e {
        TryLockError::WouldBlock => io::Error::other("another server already uses this folder"),
        TryLockError::Error(e) => e,
    })?;
    Ok(lock)
}

pub(crate) fn not_found() -> Error {
    Error::new("workspace.not_found", "There is no such workspace.")
}

pub(crate) async fn blocking<T, E>(f: impl FnOnce() -> Result<T, E> + Send + 'static) -> Result<T, E>
where
    T: Send + 'static,
    E: From<Error> + Send + 'static,
{
    match tokio::task::spawn_blocking(f).await {
        Ok(result) => result,
        Err(e) if e.is_panic() => std::panic::resume_unwind(e.into_panic()),
        Err(e) => Err(Error::internal(e).into()),
    }
}

impl Workspaces {
    /// `folder` gets one folder per workspace. `tables` are those of all plugins.
    pub fn open(folder: impl Into<PathBuf>, tables: Tables, keys: Keys) -> io::Result<Self> {
        let folder = folder.into();
        fs::create_dir_all(&folder)?;
        let lock = lock_folder(&folder)?;
        let mut known = HashMap::new();
        for entry in fs::read_dir(&folder)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with(LEFTOVER) {
                fs::remove_dir_all(entry.path())?;
            } else if let Ok(id) = name.parse() {
                known.insert(id, Arc::new(Slot::new(id)));
            }
        }
        // Finds mistakes in the tables now, not when the first workspace is opened.
        let schema = tables.schema();
        let trial = Connection::open_in_memory().map_err(io::Error::other)?;
        sql::add_functions(&trial, &tables.functions).map_err(io::Error::other)?;
        let trial = Hub::open(trial, schema.clone()).map_err(io::Error::other)?;
        tables.install(trial.conn()).map_err(io::Error::other)?;
        let shared = crate::shared::open(&folder, &keys, |id| known.contains_key(id)).map_err(|e| io::Error::other(e.detail.unwrap_or_default()))?;
        let off = crate::shared::plugins_off(&shared).map_err(|e| io::Error::other(e.detail.unwrap_or_default()))?;
        let waker = Waker::default();
        known.keys().for_each(|id| waker.look_again(*id, 0));
        let inner =
            Inner { folder, schema, tables, keys, waker, known: Mutex::new(known), clock: AtomicU64::new(1), max_open: 64, foreign: Arc::new(Semaphore::new(FOREIGN_ON_SERVER)), wal_limit: WAL_LIMIT, shared: Mutex::new(shared), disabled: Default::default(), names: Default::default(), off: RwLock::new(off), _lock: lock };
        Ok(Workspaces(Arc::new(inner)))
    }

    pub fn get(&self, id: WorkspaceId) -> Result<Workspace> {
        let slot = lock(&self.0.known).get(&id).cloned().ok_or_else(not_found)?;
        Ok(Workspace { all: self.clone(), slot })
    }

    /// Where the files are. The lock on it keeps other servers away.
    pub fn folder(&self) -> &Path {
        &self.0.folder
    }

    pub fn keys(&self) -> &Keys {
        &self.0.keys
    }

    /// Opens every workspace once, so no value needs an old master key any more.
    pub async fn renew_secrets(&self) -> Result<()> {
        for id in self.list() {
            self.get(id)?.info().await?;
        }
        Ok(())
    }

    pub fn list(&self) -> Vec<WorkspaceId> {
        let mut ids: Vec<_> = lock(&self.0.known).keys().copied().collect();
        ids.sort();
        ids
    }

    /// With the owner as its only member, and a space called "General".
    pub async fn create(&self, name: &str, owner: UserId) -> Result<Workspace> {
        let name = crate::people::good_name(name)?;
        let all = self.clone();
        blocking(move || {
            let id = Id::new();
            // Made in another folder first, so a half-made workspace is never seen.
            let (tmp, folder) = (all.0.folder.join(format!("{LEFTOVER}{id}")), all.0.path(id));
            fs::create_dir(&tmp).map_err(Error::internal)?;
            let hub = all.0.open_file(id, &tmp.join(FILE))?;
            crate::people::first_rows(&all.0, hub.conn(), id, &name, owner)?;
            hub.into_conn().close().map_err(|(_, e)| Error::internal(e))?;
            fs::rename(&tmp, &folder).and_then(|_| all.0.save_folder()).map_err(Error::internal)?;
            lock(&all.0.known).insert(id, Arc::new(Slot::new(id)));
            all.0.waker.wake(id, 0);
            all.0.waker.list_changed.notify_one();
            all.get(id)
        })
        .await
    }

    /// Deletes the file with everything in it. Whoever may do this is checked by the caller.
    pub async fn delete(&self, id: WorkspaceId) -> Result<()> {
        let w = self.get(id)?;
        blocking(move || {
            let paused = w.slot.readers.pause(); // queries end at once
            let mut state = lock(&w.slot.state); // waits for work that has begun
            if let State::Deleted = *state {
                return Err(not_found());
            }
            // Its files are removed later, see `Kernel::clean_up`.
            w.all.remember_gone(id).map_err(Error::internal)?;
            *state = State::Closed;
            paused.closed();
            let inner = &w.all.0;
            let tmp = inner.folder.join(format!("{LEFTOVER}{id}"));
            fs::rename(inner.path(id), &tmp).and_then(|_| inner.save_folder()).map_err(Error::internal)?;
            *state = State::Deleted;
            lock(&inner.known).remove(&id);
            inner.release_claims(id);
            inner.waker.list_changed.notify_one();
            if let Err(e) = fs::remove_dir_all(&tmp) {
                tracing::warn!(workspace = %id, "files of a deleted workspace are removed at the next start: {e}");
            }
            Ok(())
        })
        .await
    }
}

impl Inner {
    pub(crate) fn path(&self, id: WorkspaceId) -> PathBuf {
        self.folder.join(id.to_string())
    }

    /// Makes a rename last through a power failure.
    fn save_folder(&self) -> io::Result<()> {
        if cfg!(unix) { File::open(&self.folder)?.sync_all() } else { Ok(()) }
    }

    fn open_file(&self, id: WorkspaceId, path: &Path) -> Result<Hub> {
        let conn = Connection::open(path).map_err(Error::internal)?;
        // FULL, because devices would otherwise know of changes the server lost in a power failure.
        conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA temp_store=MEMORY;").map_err(Error::internal)?;
        sql::add_functions(&conn, &self.tables.functions).map_err(Error::internal)?;
        let hub = Hub::open(conn, self.schema.clone()).map_err(Error::internal)?;
        self.tables.install(hub.conn()).map_err(Error::internal)?;
        self.keys.renew(hub.conn(), id)?;
        Ok(hub)
    }

    /// Closes the ones that were not used for the longest time. Those in use are left alone.
    fn close_unused(&self) {
        let mut slots: Vec<_> = lock(&self.known).values().cloned().collect();
        slots.retain(|s| s.used.load(Relaxed) > 0);
        slots.sort_by_key(|s| s.used.load(Relaxed));
        for s in slots.iter().take(slots.len().saturating_sub(self.max_open)) {
            if let Ok(mut state) = s.state.try_lock() {
                if let State::Open(_) = *state {
                    if !s.readers.close_unused() {
                        continue;
                    }
                    *state = State::Closed;
                }
                s.used.store(0, Relaxed);
            }
        }
    }
}

impl Slot {
    fn new(id: WorkspaceId) -> Self {
        Slot { id, state: Mutex::new(State::Closed), readers: Readers::default(), used: AtomicU64::new(0), recovered: AtomicBool::new(false), failing: Mutex::default() }
    }
}

impl Workspace {
    pub fn id(&self) -> WorkspaceId {
        self.slot.id
    }

    pub(crate) async fn with_hub<T, E, F>(&self, f: F) -> Result<T, E>
    where
        T: Send + 'static,
        E: From<Error> + Send + 'static,
        F: FnOnce(&mut Hub) -> Result<T, E> + Send + 'static,
    {
        let w = self.clone();
        blocking(move || w.with_hub_now(f)).await
    }
    pub(crate) fn with_hub_now<T, E: From<Error>>(&self, f: impl FnOnce(&mut Hub) -> Result<T, E>) -> Result<T, E> {
        let (inner, slot) = (&self.all.0, &self.slot);
        let (result, opened) = {
            let mut state = lock(&slot.state);
            let opened = matches!(*state, State::Closed);
            if opened {
                *state = State::Open(Box::new(inner.open_file(slot.id, &inner.path(slot.id).join(FILE))?));
                slot.readers.opened();
            }
            let State::Open(hub) = &mut *state else { return Err(not_found().into()) };
            if !slot.recovered.load(Relaxed) {
                jobs::recover(hub.conn(), &inner.tables.schedules)?;
                slot.recovered.store(true, Relaxed);
            }
            self.mark_used();
            (f(hub), opened)
        };
        if opened {
            inner.close_unused();
        }
        result
    }
    pub(crate) fn mark_used(&self) {
        self.slot.used.store(self.all.0.clock.fetch_add(1, Relaxed), Relaxed);
    }

    /// Runs `f` in one transaction: if it fails or crashes, nothing is saved. Only one runs at a
    /// time per workspace, so do nothing slow in it. It always finishes, also if the caller stops
    /// waiting.
    pub async fn transaction<T, E, F>(&self, f: F) -> Result<T, E>
    where
        T: Send + 'static,
        E: From<Error> + Send + 'static,
        F: FnOnce(&Connection) -> Result<T, E> + Send + 'static,
    {
        self.transaction_then(f, || ()).await
    }
    /// The same, and `saved` runs once everything is saved, before the next transaction begins.
    pub async fn transaction_then<T, E, F>(&self, f: F, saved: impl FnOnce() + Send + 'static) -> Result<T, E>
    where
        T: Send + 'static,
        E: From<Error> + Send + 'static,
        F: FnOnce(&Connection) -> Result<T, E> + Send + 'static,
    {
        self.with_hub(move |hub| {
            let tx = hub.conn().unchecked_transaction().map_err(Error::internal)?;
            let result = f(&tx)?;
            tx.commit().map_err(Error::internal)?;
            saved();
            Ok(result)
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn unused_files_are_closed() {
        let folder = tempfile::tempdir().unwrap();
        let mut all = Workspaces::open(folder.path(), Tables::default(), Keys::default()).unwrap();
        Arc::get_mut(&mut all.0).unwrap().max_open = 2;
        let mut made = vec![];
        for i in 0..5 {
            made.push(all.create(&format!("w{i}"), Id::new()).await.unwrap());
        }
        let open = || lock(&all.0.known).values().filter(|s| matches!(*lock(&s.state), State::Open(_))).count();
        for _ in 0..2 {
            for (i, w) in made.iter().enumerate() {
                assert_eq!(w.info().await.unwrap().name, format!("w{i}"));
                assert!(open() <= 2);
            }
        }
        assert_eq!(open(), 2);
        assert!(matches!(*lock(&made[4].slot.state), State::Open(_)), "the last one used stays open");
    }
}
