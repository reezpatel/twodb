use crate::{
    client::Shared,
    data::{RowAt, Rows, Tx},
    database::{Database, Failed},
    files::Uploading,
    homes::{Home, HomeId, private_folder, save_folder},
    lock,
    screen::{ScreenEdit, ScreenQuery},
    server::{Pieces, failed},
    sync::{Signals, State, Watch, Watched},
};
use rusqlite::Connection;
use serde::de::DeserializeOwned;
use serde_json::Value as Json;
use std::{
    collections::BTreeSet,
    fs,
    path::PathBuf,
    sync::{
        Arc, Mutex, Weak,
        atomic::{AtomicBool, Ordering::SeqCst},
    },
};
use tokio::sync::watch;
use twodb_contract::{Error, Method, Only, Request, Result, SpaceId, StreamMethod};

/// The copy of one workspace. Clones are the same one. It syncs by itself in the background.
///
/// Reading and changing rows takes no network, but may wait a moment for the disk. So call it where that does
/// no harm, not on the thread that draws the screen. Do not call [`read`](Self::read) or
/// [`edit`](Self::edit) inside one of them.
#[derive(Clone)]
pub struct Workspace(pub(crate) Arc<Inner>);

pub(crate) struct Inner {
    pub home: Home,
    pub shared: Arc<Shared>,
    pub folder: PathBuf,
    /// Also for the files.
    pub database_key: [u8; 32],
    /// None after signing out.
    pub db: Mutex<Option<Database>>,
    reader: Mutex<Option<Connection>>,
    pub key: Mutex<Option<String>>,
    spaces: Mutex<Vec<SpaceId>>,
    pub state: watch::Sender<State>,
    watchers: Mutex<Vec<Weak<Watched>>>,
    pub signals: Signals,
    pub uploading: Uploading,
    /// The user is signing out, so nothing can be changed any more.
    leaving: AtomicBool,
}

/// While it exists, the workspace cannot be changed.
pub(crate) struct Leaving<'a>(&'a Inner);
impl<'a> Leaving<'a> {
    pub fn new(w: &'a Inner) -> Self {
        w.leaving.store(true, SeqCst);
        Leaving(w)
    }
}
impl Drop for Leaving<'_> {
    fn drop(&mut self) {
        self.0.leaving.store(false, SeqCst);
    }
}

/// The names in the keychain.
pub(crate) fn key_name(home: HomeId) -> String {
    format!("twodb.{home}.key")
}
pub(crate) fn database_key_name(home: HomeId) -> String {
    format!("twodb.{home}.database")
}

pub(crate) fn closed() -> Error {
    Error::new("workspace.closed", "This workspace is no longer on this device.")
}

pub(crate) fn key_missing() -> Error {
    Error::new("key.missing", "Please sign in again.")
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|b| format!("{b:02x}")).collect()
}
pub(crate) fn unhex(s: &str) -> Option<[u8; 32]> {
    let bytes = (0..32).map(|i| s.get(2 * i..2 * i + 2).and_then(|p| u8::from_str_radix(p, 16).ok())).collect::<Option<Vec<_>>>()?;
    bytes.try_into().ok().filter(|_| s.len() == 64)
}

impl Inner {
    /// Takes a moment.
    pub fn open(shared: Arc<Shared>, home: Home) -> Result<Arc<Inner>> {
        let folder = shared.folder.join(home.id.to_string());
        let disk = |e: std::io::Error| Error::internal(format!("{}: {e}", folder.display()));
        let (secrets, name) = (&shared.secrets, database_key_name(home.id));
        let key = secrets.get(&key_name(home.id))?;
        let known = secrets.get(&name)?;
        let had_one = Database::exists(&folder);
        let start_again = || -> Result<_> {
            // The key comes first: if the app ends in between, the old database is found again, and the user learns
            // that it cannot be read.
            let new = crate::random()?;
            secrets.set(&name, &hex(&new))?;
            if folder.exists() {
                fs::remove_dir_all(&folder).map_err(disk)?;
            }
            private_folder(&folder.join("files")).and_then(|_| save_folder(&shared.folder)).map_err(disk)?;
            Ok(new)
        };
        let open = |key: &[u8; 32]| {
            let migrations: Vec<(&str, &[&str])> = shared.migrations.iter().map(|(name, steps)| (*name, steps.as_slice())).collect();
            Database::open(&folder, key, &shared.tables, &migrations, shared.timing.clock.clone())
        };
        let failed = |f| match f {
            Failed::Unreadable => Error::internal("a new database cannot be read"),
            Failed::Other(e) => e,
        };
        let first = match known.as_deref().and_then(unhex).filter(|_| had_one) {
            Some(key) => match open(&key) {
                Ok(db) => Some((key, db)),
                Err(Failed::Unreadable) => None,
                Err(Failed::Other(e)) => return Err(e),
            },
            None => None,
        };
        let again = first.is_none() && had_one;
        let (database_key, (db, reader)) = match first {
            Some(found) => found,
            None => {
                if had_one {
                    tracing::warn!(home = %home.id, "the key of the database is lost or wrong; everything is downloaded again");
                }
                let key = start_again()?;
                (key, open(&key).map_err(failed)?)
            }
        };
        let complete = db.note("complete")?.is_some();
        if again {
            db.set_note("started_again", "1")?;
        }
        // Also after a restart, until everything is there again.
        let started_again = again || (!complete && db.note("started_again")?.is_some());
        let state = State {
            last_sync: complete.then_some(home.own_time),
            unsent: db.device.has_unsent().map_err(Error::internal)?,
            days_left: home.days_left(shared.now()),
            started_again,
            ..State::default()
        };
        let spaces = db.note("spaces")?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        let inner = Inner {
            home,
            shared,
            folder,
            database_key,
            db: Mutex::new(Some(db)),
            reader: Mutex::new(Some(reader)),
            key: Mutex::new(key),
            spaces: Mutex::new(spaces),
            state: watch::Sender::new(state),
            watchers: Mutex::default(),
            signals: Signals::default(),
            uploading: Uploading::default(),
            leaving: AtomicBool::new(false),
        };
        inner.clean_files()?;
        inner.sweep_files()?;
        inner.count_refused()?;
        Ok(Arc::new(inner))
    }

    pub fn close(&self) {
        self.signals.close();
        lock(&self.db).take();
        lock(&self.reader).take();
        lock(&self.watchers).drain(..).filter_map(|w| w.upgrade()).for_each(|w| w.close());
    }

    /// Anything that is not one transaction of the app.
    pub fn with_db<T>(&self, f: impl FnOnce(&mut Database) -> Result<T>) -> Result<T> {
        f(lock(&self.db).as_mut().ok_or_else(closed)?)
    }
    fn rows<'a>(&'a self, db: &'a Connection, spaces: &'a [SpaceId]) -> Rows<'a> {
        Rows { db, tables: &self.shared.tables, spaces, user: self.home.user }
    }
    pub fn all_rows<'a>(&'a self, db: &'a Connection) -> Rows<'a> {
        self.rows(db, &[])
    }
    pub fn selected(&self) -> Vec<SpaceId> {
        lock(&self.spaces).clone()
    }

    pub fn read<T, E: From<Error>>(&self, f: impl FnOnce(&Rows) -> Result<T, E>) -> Result<T, E> {
        let spaces = self.selected();
        let reader = lock(&self.reader);
        let c = reader.as_ref().ok_or_else(closed)?;
        let tx = c.unchecked_transaction().map_err(Error::internal)?;
        let result = f(&self.rows(&tx, &spaces));
        drop(tx);
        result
    }
    pub fn edit<T, E: From<Error>>(&self, f: impl FnOnce(&Tx) -> Result<T, E>) -> Result<T, E> {
        let spaces = self.selected();
        let (result, changed, unsent) = {
            let guard = lock(&self.db);
            let db = guard.as_ref().filter(|_| !self.leaving.load(SeqCst)).ok_or_else(closed)?;
            db.take_changed();
            let all_sent = !db.device.has_unsent().map_err(Error::internal)?;
            let tx = db.device.conn().unchecked_transaction().map_err(Error::internal)?;
            let result = f(&Tx { rows: self.rows(&tx, &spaces), all_sent })?;
            tx.commit().map_err(Error::internal)?;
            // It is saved, so nothing may look like an error from here on.
            (result, db.take_changed(), db.device.has_unsent().unwrap_or(true))
        };
        self.set_state(|s| s.unsent = unsent);
        if unsent {
            self.signals.edited();
        }
        if changed.iter().any(|t| self.shared.tables.has_files(t)) {
            self.files_changed(&changed);
            let _ = self.count_files(); // the clean-up counts again
        }
        self.tell(&changed);
        Ok(result)
    }

    pub fn set_state(&self, f: impl FnOnce(&mut State)) {
        self.state.send_if_modified(|s| {
            let mut new = s.clone();
            f(&mut new);
            let differs = new != *s;
            *s = new;
            differs
        });
    }
    /// Tells everybody who watches one of these tables.
    pub fn tell(&self, changed: &BTreeSet<String>) {
        if changed.is_empty() {
            return;
        }
        let shown: BTreeSet<String> = changed.iter().flat_map(|t| self.shared.tables.shown(t)).collect();
        lock(&self.watchers).retain(|w| w.upgrade().map(|w| w.tell(&shown)).is_some());
    }

    pub fn save_spaces(&self, spaces: Vec<SpaceId>) -> Result<()> {
        self.with_db(|db| db.set_note("spaces", &serde_json::to_string(&spaces).map_err(Error::internal)?))?;
        *lock(&self.spaces) = spaces;
        Ok(())
    }
    /// A space that is gone cannot stay selected.
    pub fn check_spaces(&self) -> Result<()> {
        let old = self.selected();
        let there: Vec<SpaceId> = self.read(|r| {
            let there = |s: &&SpaceId| {
                r.one("SELECT 1 FROM kernel__space WHERE id = ?", &[twodb_contract::Value::Text(s.to_string())], |_| Ok(()))
                    .map(|f| f.is_some())
            };
            old.iter().map(|s| Ok(there(&s)?.then_some(*s))).collect::<Result<Vec<_>>>().map(|v| v.into_iter().flatten().collect())
        })?;
        if there == old { Ok(()) } else { self.save_spaces(there) }
    }

    pub fn key(&self) -> Result<String> {
        lock(&self.key).clone().ok_or_else(key_missing)
    }
    async fn call(&self, method: &str, params: Json, spaces: &[SpaceId], with_session: bool) -> Result<Json> {
        let s = &self.shared;
        let session = if with_session { Some(s.session(&self.home.server, self.home.user)?) } else { None };
        let result = s.http.call(&self.home.server, Some(&self.key()?), method, params, spaces, session.as_deref()).await;
        self.check_key(result)
    }
    /// The sync finds out what is wrong with the key, and what to do about it.
    fn check_key<T>(&self, result: Result<T>) -> Result<T> {
        if result.as_ref().is_err_and(|e| e.code == "key.revoked") {
            self.signals.now();
        }
        result
    }
    pub async fn call_kernel<T: DeserializeOwned>(&self, method: &str, params: Json) -> Result<T> {
        // The server's own methods do not look at the selected spaces.
        serde_json::from_value(self.call(method, params, &[], false).await?).map_err(failed)
    }
}

impl Workspace {
    pub fn home(&self) -> &Home {
        &self.0.home
    }

    // ---- rows ----

    /// Reads rows; everything inside belongs to the same moment. An edit or a sync does not wait for it.
    pub fn read<T, E: From<Error>>(&self, f: impl FnOnce(&Rows) -> Result<T, E>) -> Result<T, E> {
        self.0.read(f)
    }
    /// Changes rows, in one transaction: if `f` gives an error, nothing is saved. It is sent a moment later.
    /// The server may still refuse it, see [`refused`](Self::refused).
    pub fn edit<T, E: From<Error>>(&self, f: impl FnOnce(&Tx) -> Result<T, E>) -> Result<T, E> {
        self.0.edit(f)
    }
    /// Says when one of these tables has changed, here or by a sync. Full names, e.g. `example__item`; the
    /// server's own are `kernel__workspace`, `kernel__member` and `kernel__space`.
    pub fn watch(&self, tables: &[&str]) -> Result<Watch> {
        for t in tables {
            self.0.shared.tables.get(t)?;
        }
        let w = Arc::new(Watched::new(tables.iter().map(|t| t.to_string()).collect()));
        lock(&self.0.watchers).push(Arc::downgrade(&w));
        if self.0.signals.is_closed() {
            w.close();
        }
        Ok(Watch(w))
    }

    // ---- the same for screens ----

    pub fn screen_rows(&self, q: &ScreenQuery) -> Result<Vec<Json>> {
        self.read(|r| r.screen(q))
    }
    pub fn screen_count(&self, q: &ScreenQuery) -> Result<u64> {
        self.read(|r| r.screen_count(q))
    }
    /// One row, in any space.
    pub fn screen_row(&self, at: &RowAt) -> Result<Option<Json>> {
        self.read(|r| r.screen_row(at))
    }
    /// All of them or none. Gives back which rows it were.
    pub fn screen_edit(&self, edits: &[ScreenEdit]) -> Result<Vec<RowAt>> {
        self.edit(|tx| edits.iter().map(|e| tx.screen_edit(e)).collect())
    }

    // ---- spaces ----

    /// Filters what is read, and says where new rows go. None means all. It is remembered. What is on the
    /// device does not depend on it.
    pub fn select_spaces(&self, spaces: &[SpaceId]) -> Result<()> {
        self.0.save_spaces(spaces.to_vec())
    }
    pub fn selected_spaces(&self) -> Vec<SpaceId> {
        self.0.selected()
    }

    /// Names of application-owned notes by their unprefixed name.
    pub fn notes(&self, prefix: &str) -> Result<Vec<(String, String)>> {
        self.0.notes(prefix)
    }

    // ---- calls ----

    /// The key of this workspace, for another program that calls the server itself. Never show or log it.
    pub fn key(&self) -> Result<String> {
        self.0.key()
    }

    /// Calls a method on the server, with the selected spaces. Look at `code` of the error to handle a certain
    /// one; `server.unreachable` means that there is no network.
    pub async fn call<M: Method>(&self, request: M) -> Result<M::Output> {
        self.call_in(request, &self.0.selected()).await
    }
    /// The same with these spaces instead of the selected ones.
    pub async fn call_in<M: Method>(&self, request: M, spaces: &[SpaceId]) -> Result<M::Output> {
        let params = serde_json::to_value(request).map_err(Error::internal)?;
        let reply = self.0.call(M::NAME, params, spaces, M::ONLY == Some(Only::SuperAdmin)).await?;
        serde_json::from_value(reply).map_err(failed)
    }
    pub async fn stream<M: StreamMethod>(&self, request: M) -> Result<Pieces<M::Item>> {
        self.pieces(<M as Request>::NAME, serde_json::to_value(request).map_err(Error::internal)?).await
    }
    /// For screens, and for the methods of the server itself. Those that need somebody who has just signed in
    /// (`kernel.account..`, `kernel.admin..`, and methods for super admins) give `session.ended` later than 10
    /// minutes after that.
    pub async fn call_json(&self, method: &str, params: Json) -> Result<Json> {
        self.call_json_in(method, params, &self.0.selected()).await
    }
    /// The same with these spaces instead of the selected ones.
    pub async fn call_json_in(&self, method: &str, params: Json, spaces: &[SpaceId]) -> Result<Json> {
        let account =
            ["kernel.account", "kernel.admin"].iter().any(|p| method.strip_prefix(p).is_some_and(|r| r.is_empty() || r.starts_with('.')));
        self.0.call(method, params, spaces, account || self.0.shared.for_admins.contains(method)).await
    }
    pub async fn stream_json(&self, method: &str, params: Json) -> Result<Pieces<Json>> {
        self.pieces(method, params).await
    }
    async fn pieces<T: DeserializeOwned>(&self, method: &str, params: Json) -> Result<Pieces<T>> {
        let i = &self.0;
        i.check_key(i.shared.http.stream(&i.home.server, &i.key()?, method, params, &i.selected()).await)
    }

    pub(crate) fn set_key(&self, key: String) {
        *lock(&self.0.key) = Some(key);
        self.0.signals.now();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_as_text() {
        let key = [0xa7; 32];
        assert_eq!(unhex(&hex(&key)), Some(key));
        for bad in ["", "a7", &"zz".repeat(32), &"a7".repeat(33), &"é".repeat(32)] {
            assert_eq!(unhex(bad), None);
        }
    }
}
