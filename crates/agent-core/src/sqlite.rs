//! Sessions in a SQLite file.
use crate::{Change, Entry, Error, Poke, Result, Session, Store, memory::{exists, missing}};
use async_trait::async_trait;
use rusqlite::{Connection, ErrorCode, OptionalExtension, Row, TransactionBehavior, params, types::Type};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Map, Value};
use std::{path::Path, sync::{Arc, Mutex}, time::{Duration, Instant}};

/// Grows with each change of the tables. An older program must not write into a newer file.
const VERSION: i64 = 2;
/// What each version changed, from an empty file on.
const STEPS: [&str; VERSION as usize] = [TABLES, "ALTER TABLE session ADD COLUMN about TEXT NOT NULL DEFAULT '{}'"];
const TABLES: &str = "
    CREATE TABLE session(id TEXT PRIMARY KEY, parent TEXT, parent_call TEXT, agent TEXT, title TEXT NOT NULL, created INTEGER NOT NULL) STRICT;
    CREATE INDEX session_parent ON session(parent) WHERE parent IS NOT NULL;
    CREATE TABLE entry(session TEXT NOT NULL, n INTEGER NOT NULL, at INTEGER NOT NULL, item TEXT NOT NULL, PRIMARY KEY(session, n)) STRICT;
    CREATE TABLE poke(session TEXT NOT NULL, place INTEGER NOT NULL, poke TEXT NOT NULL, PRIMARY KEY(session, place)) STRICT;";
/// How long another process may keep the file for itself.
const BUSY: Duration = Duration::from_secs(20);

/// Several processes may open the same file.
#[derive(Clone)]
pub struct SqliteStore(Arc<Mutex<Connection>>);
impl SqliteStore {
    /// Makes the file if it is not there. Code `store.newer`: a newer version of this program made it.
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref();
        only_mine(path).map_err(|e| Error::store(format!("{} cannot be opened: {e}", path.display())))?;
        let mut c = Connection::open(path).map_err(Error::store)?;
        c.busy_timeout(BUSY).map_err(Error::store)?;
        // Before anything is changed in it.
        not_newer(&c)?;
        wal(&c)?;
        c.execute_batch("PRAGMA synchronous=FULL; PRAGMA fullfsync=1;").map_err(Error::store)?;
        let t = c.transaction_with_behavior(TransactionBehavior::Immediate).map_err(Error::store)?;
        for step in &STEPS[not_newer(&t)? as usize..] {
            t.execute_batch(step).map_err(Error::store)?;
        }
        t.pragma_update(None, "user_version", VERSION).map_err(Error::store)?;
        t.commit().map_err(Error::store)?;
        Ok(SqliteStore(Arc::new(Mutex::new(c))))
    }
    async fn run<T: Send + 'static>(&self, f: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static) -> Result<T> {
        let c = self.0.clone();
        let done = tokio::task::spawn_blocking(move || f(&mut c.lock().unwrap_or_else(|e| e.into_inner())));
        done.await.map_err(Error::store)?
    }
}

fn not_newer(c: &Connection) -> Result<i64> {
    let version = c.pragma_query_value(None, "user_version", |r| r.get(0)).map_err(Error::store)?;
    if version > VERSION {
        return Err(Error::new("store.newer", "These sessions were saved by a newer version of this program. Update it to open them."));
    }
    Ok(version)
}
/// SQLite does not wait by itself if several processes switch at the same time.
fn wal(c: &Connection) -> Result<()> {
    let start = Instant::now();
    loop {
        match c.query_row("PRAGMA journal_mode=WAL", [], |r| r.get::<_, String>(0)) {
            Ok(mode) if mode == "wal" => return Ok(()),
            Ok(mode) => return Err(Error::store(format!("the file cannot be used with WAL, only with `{mode}`"))),
            Err(e) if e.sqlite_error_code() == Some(ErrorCode::DatabaseBusy) && start.elapsed() < BUSY => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => return Err(Error::store(e)),
        }
    }
}
/// Other users of the computer must not read conversations. SQLite gives its other files the same rights.
fn only_mine(path: &Path) -> std::io::Result<()> {
    let mut o = std::fs::OpenOptions::new();
    o.create(true).append(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    o.open(path).map(drop)
}

fn json(v: &impl Serialize) -> Result<String> {
    serde_json::to_string(v).map_err(Error::store)
}
/// Leaving out what is not known would change the conversation without a word, so nothing is given then.
fn known<T: DeserializeOwned>(session: &str, what: &str, text: &str) -> Result<T> {
    serde_json::from_str(text).map_err(|e| {
        let why = format!("{what} of the session `{session}` cannot be read. It may be from a newer version of this program: {e}");
        Error::new("store.unknown", why)
    })
}
const SESSION: &str = "id, parent, parent_call, agent, title, created, about";
fn session(r: &Row) -> rusqlite::Result<Session> {
    let about = serde_json::from_str(r.get_ref(6)?.as_str()?).map_err(|e| rusqlite::Error::FromSqlConversionFailure(6, Type::Text, e.into()))?;
    Ok(Session { id: r.get(0)?, parent: r.get(1)?, parent_call: r.get(2)?, agent: r.get(3)?, title: r.get(4)?, created: r.get(5)?, about })
}
fn must_exist(c: &Connection, id: &str) -> Result<()> {
    let there = c.prepare_cached("SELECT 1 FROM session WHERE id=?1").and_then(|mut q| q.exists([id])).map_err(Error::store)?;
    if there { Ok(()) } else { Err(missing(id)) }
}

#[async_trait]
impl Store for SqliteStore {
    async fn create(&self, s: &Session) -> Result<()> {
        let s = s.clone();
        self.run(move |c| {
            let t = c.transaction_with_behavior(TransactionBehavior::Immediate).map_err(Error::store)?;
            if must_exist(&t, &s.id).is_ok() {
                return Err(exists(&s.id));
            }
            s.parent.as_ref().map_or(Ok(()), |p| must_exist(&t, p))?;
            let values = params![s.id, s.parent, s.parent_call, s.agent, s.title, s.created, json(&s.about)?];
            t.execute("INSERT INTO session(id, parent, parent_call, agent, title, created, about) VALUES(?1,?2,?3,?4,?5,?6,?7)", values).map_err(Error::store)?;
            t.commit().map_err(Error::store)
        }).await
    }
    async fn session(&self, id: &str) -> Result<Option<Session>> {
        let id = id.to_string();
        let sql = format!("SELECT {SESSION} FROM session WHERE id=?1");
        self.run(move |c| c.query_row(&sql, [id], session).optional().map_err(Error::store)).await
    }
    async fn sessions(&self) -> Result<Vec<(Session, Option<i64>)>> {
        let last = "(SELECT at FROM entry WHERE session=s.id ORDER BY n DESC LIMIT 1)";
        let sql = format!("SELECT {SESSION}, {last} AS last FROM session s WHERE parent IS NULL ORDER BY coalesce(last, created) DESC, id DESC");
        self.run(move |c| {
            let mut q = c.prepare_cached(&sql).map_err(Error::store)?;
            q.query_map([], |r| Ok((session(r)?, r.get(7)?))).and_then(|all| all.collect()).map_err(Error::store)
        }).await
    }
    async fn set_about(&self, id: &str, about: &Map<String, Value>) -> Result<()> {
        let (id, about) = (id.to_string(), json(about)?);
        self.run(move |c| match c.execute("UPDATE session SET about=?2 WHERE id=?1", params![id, about]).map_err(Error::store)? {
            0 => Err(missing(&id)),
            _ => Ok(()),
        }).await
    }
    async fn children(&self, id: &str) -> Result<Vec<Session>> {
        let id = id.to_string();
        let sql = format!("SELECT {SESSION} FROM session WHERE parent=?1 ORDER BY created, id");
        self.run(move |c| {
            let mut q = c.prepare_cached(&sql).map_err(Error::store)?;
            q.query_map([id], session).and_then(|all| all.collect()).map_err(Error::store)
        }).await
    }
    async fn delete(&self, id: &str) -> Result<()> {
        let id = id.to_string();
        self.run(move |c| {
            let t = c.transaction_with_behavior(TransactionBehavior::Immediate).map_err(Error::store)?;
            let all = "WITH RECURSIVE gone(id) AS (SELECT ?1 UNION SELECT s.id FROM session s JOIN gone g ON s.parent=g.id)";
            for (table, column) in [("entry", "session"), ("poke", "session"), ("session", "id")] {
                t.execute(&format!("{all} DELETE FROM {table} WHERE {column} IN (SELECT id FROM gone)"), [&id]).map_err(Error::store)?;
            }
            t.commit().map_err(Error::store)
        }).await
    }
    async fn entries(&self, session: &str, after: u64) -> Result<Vec<Entry>> {
        let (id, after) = (session.to_string(), i64::try_from(after).unwrap_or(i64::MAX));
        self.run(move |c| {
            let t = c.transaction().map_err(Error::store)?;
            must_exist(&t, &id)?;
            let mut q = t.prepare_cached("SELECT n, at, item FROM entry WHERE session=?1 AND n>?2 ORDER BY n").map_err(Error::store)?;
            let mut rows = q.query(params![id, after]).map_err(Error::store)?;
            let mut all = vec![];
            while let Some(r) = rows.next().map_err(Error::store)? {
                let n: i64 = r.get(0).map_err(Error::store)?;
                let text = r.get_ref(2).map_err(Error::store)?.as_str().map_err(Error::store)?;
                all.push(Entry { n: n as u64, at: r.get(1).map_err(Error::store)?, item: known(&id, &format!("Entry {n}"), text)? });
            }
            Ok(all)
        }).await
    }
    async fn pokes(&self, session: &str) -> Result<Vec<Poke>> {
        let id = session.to_string();
        self.run(move |c| {
            let t = c.transaction().map_err(Error::store)?;
            must_exist(&t, &id)?;
            let mut q = t.prepare_cached("SELECT poke FROM poke WHERE session=?1 ORDER BY place").map_err(Error::store)?;
            let all: Vec<String> = q.query_map([&id], |r| r.get(0)).and_then(|all| all.collect()).map_err(Error::store)?;
            all.iter().map(|p| known(&id, "A poke", p)).collect()
        }).await
    }
    async fn save(&self, session: &str, at: i64, change: Change) -> Result<Vec<Entry>> {
        let id = session.to_string();
        self.run(move |c| {
            // Takes the right to write at once, so that nobody else gives the same numbers.
            let t = c.transaction_with_behavior(TransactionBehavior::Immediate).map_err(Error::store)?;
            must_exist(&t, &id)?;
            let last: i64 = t.query_row("SELECT coalesce(max(n), 0) FROM entry WHERE session=?1", [&id], |r| r.get(0)).map_err(Error::store)?;
            let mut new = vec![];
            for (n, item) in (last + 1..).zip(change.items) {
                let mut q = t.prepare_cached("INSERT INTO entry(session, n, at, item) VALUES(?1,?2,?3,?4)").map_err(Error::store)?;
                q.execute(params![id, n, at, json(&item)?]).map_err(Error::store)?;
                new.push(Entry { n: n as u64, at, item });
            }
            if let Some(pokes) = change.pokes {
                t.execute("DELETE FROM poke WHERE session=?1", [&id]).map_err(Error::store)?;
                for (place, p) in pokes.iter().enumerate() {
                    t.execute("INSERT INTO poke(session, place, poke) VALUES(?1,?2,?3)", params![id, place as i64, json(p)?]).map_err(Error::store)?;
                }
            }
            t.commit().map_err(Error::store)?;
            Ok(new)
        }).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Only a power cut would show it otherwise.
    #[test]
    fn waits_for_the_disk() {
        let dir = tempfile::tempdir().unwrap();
        let s = SqliteStore::open(dir.path().join("s.db")).unwrap();
        let full: i64 = s.0.lock().unwrap().pragma_query_value(None, "synchronous", |r| r.get(0)).unwrap();
        assert_eq!(full, 2);
    }
}
