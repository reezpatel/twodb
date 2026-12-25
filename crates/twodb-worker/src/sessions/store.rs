//! Sessions and their logs in a SQLite file. One thread writes. What waits at the same time is saved together, and nobody sees
//! anything before it is on the disk.
use super::{kept::Kept, testing, view::View};
use agent_core::{Clock, SystemClock};
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params};
use std::{
    collections::HashMap,
    fs,
    io,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    panic::{AssertUnwindSafe, catch_unwind},
    path::Path,
    sync::{Arc, Mutex, mpsc},
    time::Duration,
};
use tokio::sync::oneshot;
use twodb_contract::Error;
use worker_api::{CommandInfo, LogEntry, LogItem, ToolCall, WorkerError as E};

const VERSION: i64 = 1;
const TABLES: &str = "
    CREATE TABLE session(id TEXT PRIMARY KEY, kept TEXT NOT NULL) STRICT;
    CREATE TABLE log(session TEXT NOT NULL, n INTEGER NOT NULL, at INTEGER NOT NULL, item TEXT NOT NULL, PRIMARY KEY(session, n)) STRICT;
    CREATE TABLE prompt(session TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(session, id)) STRICT, WITHOUT ROWID;
    CREATE TABLE note(session TEXT PRIMARY KEY, text TEXT NOT NULL) STRICT;
    CREATE TABLE commands(agent TEXT NOT NULL, folder TEXT NOT NULL, list TEXT NOT NULL, PRIMARY KEY(agent, folder)) STRICT;
    CREATE TABLE doomed(agent TEXT NOT NULL, remote TEXT NOT NULL, folder TEXT NOT NULL, PRIMARY KEY(agent, remote)) STRICT;";
/// So much is read at once.
const PAGE: usize = 200;
const PAGE_SIZE: usize = 1_000_000;
const TOGETHER: usize = 256;

pub fn internal(e: impl std::fmt::Display) -> E {
    E::Other(Error::internal(e))
}
/// It has nothing to do with what was asked, so it may work later.
pub fn is_internal(e: &E) -> bool {
    matches!(e, E::Other(e) if e.code == "internal")
}

type Sql = Box<dyn FnOnce(&Connection) -> rusqlite::Result<()> + Send>;
type Tell = Box<dyn FnOnce(Result<(), E>) + Send>;
type Job = Box<dyn FnOnce(&mut Work) -> Tell + Send>;

#[derive(Clone)]
pub struct Store {
    jobs: mpsc::Sender<Job>,
    read: Arc<Mutex<Connection>>,
}
/// What is changed together. Only in memory until all of it is saved.
pub struct Work<'a> {
    c: &'a Connection,
    view: &'a View,
    pub now: i64,
    /// `None`: deleted.
    pub sessions: HashMap<String, Option<Kept>>,
    pub log: Vec<(String, LogEntry)>,
    prompts: Vec<(String, String)>,
    sql: Vec<Sql>,
    /// How the sessions were before the change that is being made.
    before: HashMap<String, Option<Option<Kept>>>,
}
impl Work<'_> {
    pub fn session(&mut self, id: &str) -> Result<&mut Kept, E> {
        if !self.sessions.contains_key(id) {
            let k = self.view.kept(id).ok_or(E::SessionMissing)?;
            self.before.entry(id.into()).or_insert(None);
            self.sessions.insert(id.into(), Some((*k).clone()));
        } else if !self.before.contains_key(id) {
            self.before.insert(id.into(), self.sessions.get(id).cloned());
        }
        self.sessions.get_mut(id).and_then(Option::as_mut).ok_or(E::SessionMissing)
    }
    pub fn put(&mut self, k: Kept) {
        let old = self.sessions.get(&k.id).cloned();
        self.before.entry(k.id.clone()).or_insert(old);
        self.sessions.insert(k.id.clone(), Some(k));
    }
    pub fn log(&mut self, id: &str, item: LogItem) -> Result<u64, E> {
        let at = self.now;
        let k = self.session(id)?;
        k.last += 1;
        let n = k.last;
        self.log.push((id.into(), LogEntry { n, at, item }));
        Ok(n)
    }
    /// `false`: it is known already.
    pub fn new_prompt(&mut self, session: &str, id: &str) -> Result<bool, E> {
        let known = self.prompts.iter().any(|(s, i)| s == session && i == id)
            || self.c.prepare_cached("SELECT 1 FROM prompt WHERE session=?1 AND id=?2").and_then(|mut q| q.exists([session, id])).map_err(internal)?;
        if !known {
            self.prompts.push((session.into(), id.into()));
        }
        Ok(!known)
    }
    pub fn sql(&mut self, f: impl FnOnce(&Connection) -> rusqlite::Result<()> + Send + 'static) {
        self.sql.push(Box::new(f));
    }
    /// With everything that belongs to it, but not its sub-agents.
    pub fn delete(&mut self, id: &str) -> Result<Kept, E> {
        let k = self.session(id)?.clone();
        self.sessions.insert(id.into(), None);
        let id = id.to_owned();
        self.sql(move |c| {
            for (table, column) in [("log", "session"), ("prompt", "session"), ("note", "session"), ("session", "id")] {
                c.execute(&format!("DELETE FROM {table} WHERE {column}=?1"), [&id])?;
            }
            Ok(())
        });
        Ok(k)
    }
    /// All of `f` or nothing.
    fn attempt<T>(&mut self, f: impl FnOnce(&mut Self) -> Result<T, E>) -> Result<T, E> {
        self.before.clear();
        let (log, prompts, sql) = (self.log.len(), self.prompts.len(), self.sql.len());
        let r = catch_unwind(AssertUnwindSafe(|| f(self))).unwrap_or_else(|_| Err(internal("a change panicked")));
        if r.is_err() {
            for (id, old) in std::mem::take(&mut self.before) {
                match old {
                    Some(k) => self.sessions.insert(id, k),
                    None => self.sessions.remove(&id),
                };
            }
            self.log.truncate(log);
            self.prompts.truncate(prompts);
            self.sql.truncate(sql);
        }
        r
    }
    fn write(&mut self) -> rusqlite::Result<()> {
        for (s, e) in &self.log {
            let item = serde_json::to_string(&e.item).map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?;
            self.c.prepare_cached("INSERT INTO log(session, n, at, item) VALUES(?1,?2,?3,?4)")?.execute(params![s, e.n as i64, e.at, item])?;
        }
        for (s, id) in &self.prompts {
            self.c.prepare_cached("INSERT INTO prompt(session, id) VALUES(?1,?2)")?.execute([s, id])?;
        }
        for k in self.sessions.values().flatten() {
            let kept = serde_json::to_string(k).map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?;
            self.c.prepare_cached("INSERT INTO session(id, kept) VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET kept=excluded.kept")?.execute([&k.id, &kept])?;
        }
        // Last, as something may be deleted.
        std::mem::take(&mut self.sql).into_iter().try_for_each(|f| f(self.c))
    }
}

impl Store {
    pub fn open(folder: &Path, view: Arc<View>) -> io::Result<Store> {
        fs::DirBuilder::new().recursive(true).mode(0o700).create(folder)?;
        let path = folder.join("sessions.db");
        fs::File::options().create(true).append(true).mode(0o600).open(&path)?;
        let (c, sessions) = open(&path).map_err(|e| io::Error::other(e.to_string()))?;
        view.fill(sessions);
        let read = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(io::Error::other)?;
        let (jobs, todo) = mpsc::channel::<Job>();
        std::thread::Builder::new().name("sessions".into()).spawn(move || {
            while let Ok(first) = todo.recv() {
                let jobs = std::iter::once(first).chain(todo.try_iter().take(TOGETHER - 1)).collect();
                together(&c, &view, jobs);
            }
        })?;
        Ok(Store { jobs, read: Arc::new(Mutex::new(read)) })
    }
    /// Returns when it is on the disk and everybody can see it. It is done also if this future is dropped.
    pub async fn change<T: Send + 'static>(&self, f: impl FnOnce(&mut Work) -> Result<T, E> + Send + 'static) -> Result<T, E> {
        let (tell, told) = oneshot::channel();
        let job: Job = Box::new(move |w| {
            let r = w.attempt(f);
            Box::new(move |saved| drop(tell.send(saved.and(r))))
        });
        self.jobs.send(job).map_err(|_| internal("nothing can be saved any more"))?;
        told.await.map_err(internal)?
    }
    async fn read<T: Send + 'static>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T> + Send + 'static) -> Result<T, E> {
        let c = self.read.clone();
        let done = tokio::task::spawn_blocking(move || f(&c.lock().unwrap_or_else(|e| e.into_inner())));
        done.await.map_err(internal)?.map_err(internal)
    }
    /// The next ones after `after`.
    pub async fn entries(&self, session: &str, after: u64) -> Result<Vec<LogEntry>, E> {
        let id = session.to_owned();
        self.read(move |c| {
            let mut q = c.prepare_cached("SELECT n, at, item FROM log WHERE session=?1 AND n>?2 ORDER BY n LIMIT ?3")?;
            let mut rows = q.query(params![id, i64::try_from(after).unwrap_or(i64::MAX), PAGE as i64])?;
            let (mut all, mut size) = (vec![], 0);
            while let Some(r) = rows.next()?.filter(|_| size < PAGE_SIZE) {
                let text = r.get_ref(2)?.as_str()?;
                size += text.len();
                // The number must not be missing.
                let item = serde_json::from_str(text).unwrap_or(LogItem::Unknown);
                all.push(LogEntry { n: r.get::<_, i64>(0)? as u64, at: r.get(1)?, item });
            }
            Ok(all)
        })
        .await
    }
    /// The latest state of each call, the last one first.
    pub async fn calls(&self, session: &str) -> Result<Vec<ToolCall>, E> {
        let id = session.to_owned();
        let texts: Vec<String> = self
            .read(move |c| {
                let mut q = c.prepare_cached("SELECT item FROM log WHERE session=?1 AND item LIKE '{\"type\":\"tool\"%' ORDER BY n DESC LIMIT 400")?;
                q.query_map([id], |r| r.get(0))?.collect()
            })
            .await?;
        let mut all: Vec<ToolCall> = vec![];
        for t in texts {
            if let Ok(LogItem::Tool(t)) = serde_json::from_str(&t)
                && !all.iter().any(|o| o.call == t.call)
            {
                all.push(t);
            }
        }
        Ok(all)
    }
    pub async fn note(&self, session: &str) -> Result<String, E> {
        let id = session.to_owned();
        self.read(move |c| c.query_row("SELECT text FROM note WHERE session=?1", [id], |r| r.get(0)).optional()).await.map(Option::unwrap_or_default)
    }
    pub async fn commands(&self, agent: &str, folder: &str) -> Result<Vec<CommandInfo>, E> {
        let (a, f) = (agent.to_owned(), folder.to_owned());
        let text = self.read(move |c| c.query_row("SELECT list FROM commands WHERE agent=?1 AND folder=?2", [a, f], |r| r.get::<_, String>(0)).optional()).await?;
        Ok(text.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default())
    }
    /// Sessions that the agents still have to delete: agent, id and folder.
    pub async fn doomed(&self) -> Result<Vec<(String, String, String)>, E> {
        self.read(|c| c.prepare("SELECT agent, remote, folder FROM doomed")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect()).await
    }
}

fn open(path: &Path) -> rusqlite::Result<(Connection, Vec<Kept>)> {
    let mut c = Connection::open(path)?;
    c.busy_timeout(Duration::from_secs(20))?;
    let version = |c: &Connection| c.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0));
    if version(&c)? > VERSION {
        let why = "they were saved by a newer version of this program. Update it to open them";
        return Err(rusqlite::Error::InvalidParameterName(why.into()));
    }
    c.query_row("PRAGMA journal_mode=WAL", [], |r| r.get::<_, String>(0))?;
    c.execute_batch("PRAGMA synchronous=FULL; PRAGMA fullfsync=1;")?;
    let t = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if version(&t)? == 0 {
        t.execute_batch(TABLES)?;
        t.pragma_update(None, "user_version", VERSION)?;
    }
    t.commit()?;
    let texts: Vec<String> = c.prepare("SELECT kept FROM session")?.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
    let read = |t: &String| serde_json::from_str(t).map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, e.into()));
    let all = texts.iter().map(read).collect::<Result<_, _>>()?;
    Ok((c, all))
}
fn together(c: &Connection, view: &View, jobs: Vec<Job>) {
    let mut w = Work {
        c, view, now: SystemClock.now(), sessions: HashMap::new(), log: vec![], prompts: vec![], sql: vec![], before: HashMap::new(),
    };
    let tell: Vec<Tell> = jobs.into_iter().map(|j| j(&mut w)).collect();
    let changed = !w.sessions.is_empty() || !w.sql.is_empty() || !w.prompts.is_empty();
    let saved = if changed { save(&mut w) } else { Ok(()) };
    if let Err(e) = &saved {
        tracing::error!("Sessions cannot be saved: {e}");
    } else {
        view.publish(w.sessions, w.log);
    }
    let saved = saved.map_err(internal);
    tell.into_iter().for_each(|t| t(saved.clone()));
}
fn save(w: &mut Work) -> rusqlite::Result<()> {
    w.c.execute_batch("BEGIN IMMEDIATE")?;
    testing::before_save();
    let done = w.write().and_then(|_| w.c.execute_batch("COMMIT"));
    if done.is_err() {
        let _ = w.c.execute_batch("ROLLBACK");
    }
    done.inspect(|_| testing::after_save())
}
