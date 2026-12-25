//! `server.sqlite`: what belongs to no single workspace.
use crate::{Registration, secret};
use rusqlite::{Connection, OptionalExtension, Row, Transaction, TransactionBehavior, params, types::Type};
use std::{
    collections::HashMap,
    future::Future,
    io,
    path::Path,
    str::FromStr,
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicI64, Ordering::Relaxed},
    },
    time::Duration,
};
use twodb_contract::{Error, Id, Result, UserId};
use twodb_workspace::{Workspaces, jobs::now_ms};

pub(crate) const MINUTE: i64 = 60_000;
pub(crate) const HOUR: i64 = 60 * MINUTE;
pub(crate) const DAY: i64 = 24 * HOUR;
const YEAR: i64 = 365 * DAY;

const TABLES: &str = "
    CREATE TABLE IF NOT EXISTS user(id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE, created INTEGER NOT NULL,
      super_admin INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0, home TEXT) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS login(provider TEXT, subject TEXT, user TEXT NOT NULL REFERENCES user, email TEXT, passkey TEXT, created INTEGER NOT NULL,
      PRIMARY KEY(provider, subject)) STRICT, WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS login_user ON login(user);
    -- A copy of what the workspaces say, to find those of a user. `follow` keeps it right.
    CREATE TABLE IF NOT EXISTS member(user TEXT REFERENCES user, workspace TEXT, owner INTEGER NOT NULL, joined INTEGER NOT NULL,
      PRIMARY KEY(user, workspace)) STRICT, WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS member_workspace ON member(workspace);
    CREATE TABLE IF NOT EXISTS key(id TEXT PRIMARY KEY, hash BLOB NOT NULL, user TEXT NOT NULL REFERENCES user, workspace TEXT NOT NULL,
      device TEXT, name TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER, used INTEGER, revoked INTEGER, limits TEXT) STRICT, WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS key_user ON key(user, workspace);
    CREATE INDEX IF NOT EXISTS key_workspace ON key(workspace);
    CREATE TABLE IF NOT EXISTS invite(id TEXT PRIMARY KEY, hash BLOB NOT NULL UNIQUE, workspace TEXT NOT NULL, by TEXT NOT NULL REFERENCES user,
      created INTEGER NOT NULL, expires INTEGER NOT NULL, used_by TEXT) STRICT, WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS invite_workspace ON invite(workspace);
    CREATE TABLE IF NOT EXISTS recovery(hash BLOB PRIMARY KEY, user TEXT NOT NULL REFERENCES user, expires INTEGER) STRICT, WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS recovery_user ON recovery(user);
    CREATE TABLE IF NOT EXISTS browser(hash BLOB PRIMARY KEY, user TEXT NOT NULL REFERENCES user, created INTEGER NOT NULL, used INTEGER NOT NULL) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, by TEXT, what TEXT NOT NULL, about TEXT NOT NULL) STRICT;";

/// Accounts and keys of a server. A copy is cheap and shares them.
#[derive(Clone)]
pub struct Identity(pub(crate) Arc<Inner>);

pub(crate) struct Inner {
    db: Mutex<Connection>,
    pub workspaces: Workspaces,
    pub registration: Registration,
    /// Until there is a first user.
    pub setup: Option<String>,
    /// By the hash of the token. They are short, so a restart may forget them.
    pub sessions: Mutex<HashMap<Vec<u8>, (UserId, i64)>>,
    pub pairs: Mutex<Vec<crate::pairing::Pair>>,
    /// Changes to members touch two files, so only one runs at a time.
    changes: Arc<tokio::sync::Mutex<()>>,
    time_moved: AtomicI64,
}

/// Something that was done, for the super admin to look up.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuditEntry {
    /// In milliseconds since 1970.
    pub at: i64,
    pub by: Option<UserId>,
    /// E.g. `key.created`.
    pub what: String,
    /// The id of what it was done to.
    pub about: String,
}

/// Takes the right to write at once. Otherwise a change could fail half way, if an admin command
/// writes at the same time.
pub(crate) fn begin(c: &Connection) -> Result<Transaction<'_>> {
    Transaction::new_unchecked(c, TransactionBehavior::Immediate).map_err(sql)
}
pub(crate) fn sql(e: rusqlite::Error) -> Error {
    Error::internal(e)
}
pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
pub(crate) fn id<T>(r: &Row, column: usize) -> rusqlite::Result<Id<T>> {
    let text: String = r.get(column)?;
    Id::from_str(&text).map_err(|e| rusqlite::Error::FromSqlConversionFailure(column, Type::Text, Box::new(e)))
}
pub(crate) fn one<T>(c: &Connection, q: &str, p: impl rusqlite::Params, f: impl FnOnce(&Row) -> rusqlite::Result<T>) -> Result<Option<T>> {
    c.prepare_cached(q).and_then(|mut q| q.query_row(p, f).optional()).map_err(sql)
}
pub(crate) fn all<T>(c: &Connection, q: &str, p: impl rusqlite::Params, f: impl FnMut(&Row) -> rusqlite::Result<T>) -> Result<Vec<T>> {
    c.prepare_cached(q).and_then(|mut q| q.query_map(p, f)?.collect()).map_err(sql)
}
/// How many rows changed.
pub(crate) fn run(c: &Connection, q: &str, p: impl rusqlite::Params) -> Result<usize> {
    c.prepare_cached(q).and_then(|mut q| q.execute(p)).map_err(sql)
}

/// The admin commands open the file too, while the server runs.
pub(crate) fn open_file(folder: &Path) -> rusqlite::Result<Connection> {
    let c = Connection::open(folder.join("server.sqlite"))?;
    c.busy_timeout(Duration::from_secs(10))?;
    c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;")?;
    c.execute_batch(TABLES)?;
    // Files from before there were limits. Another process may do the same at this moment.
    let old = |c: &Connection| c.query_row("SELECT count(*) = 0 FROM pragma_table_info('key') WHERE name = 'limits'", [], |r| r.get::<_, bool>(0));
    if old(&c)? {
        let tx = Transaction::new_unchecked(&c, TransactionBehavior::Immediate)?;
        if old(&tx)? {
            tx.execute_batch("ALTER TABLE key ADD COLUMN limits TEXT")?;
        }
        tx.commit()?;
    }
    Ok(c)
}

impl Identity {
    /// Opens `server.sqlite` in the folder of the workspaces.
    pub async fn open(workspaces: Workspaces, registration: Registration) -> io::Result<Self> {
        let c = open_file(workspaces.folder()).map_err(io::Error::other)?;
        let empty: bool = c.query_row("SELECT NOT EXISTS(SELECT 1 FROM user)", [], |r| r.get(0)).map_err(io::Error::other)?;
        let inner = Inner {
            db: Mutex::new(c),
            workspaces,
            registration,
            setup: empty.then(secret::code),
            sessions: Default::default(),
            pairs: Default::default(),
            changes: Default::default(),
            time_moved: Default::default(),
        };
        let me = Identity(Arc::new(inner));
        me.tell_users().await.map_err(io::Error::other)?;
        me.catch_up().await.map_err(|e| io::Error::other(format!("{e} {}", e.detail.as_deref().unwrap_or_default())))?;
        Ok(me)
    }

    pub(crate) fn now(&self) -> i64 {
        now_ms() + self.0.time_moved.load(Relaxed)
    }
    #[doc(hidden)]
    pub fn move_time(&self, by: Duration) {
        self.0.time_moved.fetch_add(by.as_millis() as i64, Relaxed);
    }

    /// If `f` fails, nothing is saved. It gets the time as well.
    pub(crate) async fn tx<T: Send + 'static>(&self, f: impl FnOnce(&Connection, i64) -> Result<T> + Send + 'static) -> Result<T> {
        let me = self.clone();
        let work = move || {
            let c = lock(&me.0.db);
            let tx = begin(&c)?;
            let done = f(&tx, me.now())?;
            tx.commit().map_err(sql)?;
            Ok(done)
        };
        tokio::task::spawn_blocking(work).await.map_err(Error::internal)?
    }

    /// For changes in several steps: alone, and to the end even if the caller goes away.
    pub(crate) async fn change<T, F>(&self, f: impl FnOnce(Identity) -> F) -> Result<T>
    where
        T: Send + 'static,
        F: Future<Output = Result<T>> + Send + 'static,
    {
        let (turn, work) = (self.0.changes.clone(), f(self.clone()));
        let task = tokio::spawn(async move {
            let _turn = turn.lock().await;
            work.await
        });
        task.await.map_err(Error::internal)?
    }

    /// So that calls and jobs of disabled users do not run, and plugins know the names.
    pub(crate) async fn tell_users(&self) -> Result<()> {
        let workspaces = self.0.workspaces.clone();
        // In the transaction, so that an older list never replaces a newer one.
        self.tx(move |c, _| {
            let users = all(c, "SELECT id FROM user WHERE disabled", [], |r| id(r, 0))?;
            workspaces.set_disabled_users(users.into_iter().collect());
            workspaces.set_user_names(all(c, "SELECT id, name FROM user", [], |r| Ok((id(r, 0)?, r.get(1)?)))?.into_iter().collect());
            Ok(())
        })
        .await
    }

    /// The code the first user needs, or none if there is one already. Show it to whoever runs the
    /// server, e.g. in the log. It is a new one after each start.
    pub async fn setup_code(&self) -> Result<Option<String>> {
        let empty = self.tx(|c, _| one(c, "SELECT 1 FROM user LIMIT 1", [], |_| Ok(()))).await?.is_none();
        Ok(self.0.setup.clone().filter(|_| empty))
    }

    /// Forgets what is no longer needed. Call it now and then, e.g. every hour.
    pub async fn clean_up(&self) -> Result<()> {
        let now = self.now();
        lock(&self.0.sessions).retain(|_, s| s.1 > now);
        self.tx(|c, now| {
            run(c, "DELETE FROM invite WHERE expires < ?1", [now - 30 * DAY])?;
            // Until then a device can be told that its access was removed.
            run(c, "DELETE FROM key WHERE coalesce(revoked, expires) < ?1", [now - YEAR])?;
            run(c, "DELETE FROM recovery WHERE expires < ?1", [now])?;
            crate::browsers::forget_old(c, now)?;
            run(c, "DELETE FROM audit WHERE at < ?1", [now - YEAR])?;
            Ok(())
        })
        .await
    }
}

pub(crate) fn audit(c: &Connection, now: i64, by: Option<UserId>, what: &str, about: impl ToString) -> Result<()> {
    let (by, about) = (by.map(|b| b.to_string()), about.to_string());
    tracing::info!(what, about, by, "audit");
    run(c, "INSERT INTO audit(at, by, what, about) VALUES(?1, ?2, ?3, ?4)", params![now, by, what, about]).map(|_| ())
}
