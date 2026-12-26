//! Reading beside the transactions, on connections that cannot write. Whoever reads holds up nobody who writes, and the other
//! way round.
use crate::{
    Workspace,
    files::{Slot, State, blocking, lock},
    foreign, sql,
};
use rusqlite::{Connection, OpenFlags};
use std::{
    path::PathBuf,
    sync::{Arc, Condvar, Mutex, atomic::{AtomicBool, Ordering::Relaxed}},
    time::{Duration, Instant},
};
use tokio::sync::Semaphore;
use twodb_contract::{Error, ForeignReply, ForeignSql, Result, SqlFunction};

/// For everything that one `read` does.
const LONGEST: Duration = Duration::from_secs(30);
/// For each workspace.
const AT_ONCE: usize = 4;
/// Opening one reads the names of all tables, so some are kept.
const IDLE: usize = 2;
/// Queries of users, for each workspace and for the server.
const FOREIGN_AT_ONCE: usize = 2;
pub(crate) const FOREIGN_ON_SERVER: usize = 8;
/// How long such a query waits for others.
const FOREIGN_WAIT: Duration = Duration::from_secs(5);
/// SQLite cannot use the WAL file from the start again as long as somebody reads. If there always is somebody, it would grow for
/// ever. From this size on, new readers wait once until all others are done.
pub(crate) const WAL_LIMIT: u64 = 64 << 20;
/// If something else reads the file, such as a backup, that does not help. So it is not tried again at once.
const WAL_PAUSE: Duration = Duration::from_secs(60);
/// How long new readers wait for that. A query of a user ends within this time.
const WAL_WAIT: Duration = Duration::from_secs(3);

pub(crate) struct Readers {
    state: Mutex<ReadState>,
    changed: Condvar,
    at_once: Arc<Semaphore>,
    foreign: Arc<Semaphore>,
    /// The workspace is being deleted, so queries that run have to end.
    stop: Arc<AtomicBool>,
}
#[derive(Default)]
struct ReadState {
    /// The file is open, so its tables are those of this version.
    open: bool,
    /// Nobody new may begin.
    paused: bool,
    running: usize,
    idle: Vec<Connection>,
    cut_wal: Option<Instant>,
}

impl Default for Readers {
    fn default() -> Self {
        let slots = |n| Arc::new(Semaphore::new(n));
        Readers { state: Default::default(), changed: Condvar::new(), at_once: slots(AT_ONCE), foreign: slots(FOREIGN_AT_ONCE), stop: Default::default() }
    }
}

impl Readers {
    pub(crate) fn opened(&self) {
        lock(&self.state).open = true;
    }
    /// False if somebody reads or wants to. Otherwise nobody can begin before the file is opened again.
    pub(crate) fn close_unused(&self) -> bool {
        let mut s = lock(&self.state);
        if s.running > 0 || s.paused {
            return false;
        }
        s.open = false;
        s.idle.clear();
        true
    }
    /// Waits until nobody reads, and keeps new readers waiting until the result is dropped. All connections are closed then. Never call
    /// it while holding the lock of the file, or two could wait for each other.
    pub(crate) fn pause(&self) -> Paused<'_> {
        self.pause_for(None).expect("it waits as long as needed")
    }
    /// The same, but gives up after some time. Without one, queries that run end with an error, so it does not take long.
    fn pause_for(&self, longest: Option<Duration>) -> Option<Paused<'_>> {
        let begin = Instant::now();
        let mut s = lock(&self.state);
        while s.paused {
            s = self.changed.wait(s).unwrap_or_else(|e| e.into_inner());
        }
        s.paused = true;
        self.stop.store(longest.is_none(), Relaxed);
        while s.running > 0 {
            let left = longest.map_or(Duration::from_secs(60), |l| l.saturating_sub(begin.elapsed()));
            if left.is_zero() {
                drop(s);
                drop(Paused(self));
                return None;
            }
            s = self.changed.wait_timeout(s, left).unwrap_or_else(|e| e.into_inner()).0;
        }
        s.idle.clear();
        Some(Paused(self))
    }
    #[cfg(test)]
    pub(crate) fn count(&self) -> (usize, usize) {
        let s = lock(&self.state);
        (s.running, s.idle.len())
    }
}

pub(crate) struct Paused<'a>(&'a Readers);
impl Paused<'_> {
    /// The file is closed too, so it has to be opened before somebody can read again.
    pub(crate) fn closed(&self) {
        lock(&self.0.state).open = false;
    }
}
impl Drop for Paused<'_> {
    fn drop(&mut self) {
        lock(&self.0.state).paused = false;
        self.0.stop.store(false, Relaxed);
        self.0.changed.notify_all();
    }
}

/// Somebody who reads. The file stays open until this is dropped.
struct Running(Arc<Slot>);
impl Drop for Running {
    fn drop(&mut self) {
        lock(&self.0.readers.state).running -= 1;
        self.0.readers.changed.notify_all();
    }
}

/// Set when the caller stops waiting. Nobody needs the result then.
#[derive(Default)]
struct Left(Arc<AtomicBool>);
impl Drop for Left {
    fn drop(&mut self) {
        self.0.store(true, Relaxed);
    }
}

/// Says whether a query has to stop.
pub(crate) fn watch(until: Instant, flags: Vec<Arc<AtomicBool>>) -> impl FnMut() -> bool + Send + 'static {
    move || flags.iter().any(|f| f.load(Relaxed)) || Instant::now() > until
}

/// Can only read. The functions are those of all plugins.
pub(crate) fn open(path: &PathBuf, functions: &[SqlFunction]) -> Result<Connection> {
    let c = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(Error::internal)?;
    // What does not fit in the cache is sorted in a file, so that a large table does not need as much memory.
    c.execute_batch("PRAGMA query_only=ON; PRAGMA temp_store=FILE;").map_err(Error::internal)?;
    sql::add_functions(&c, functions).map_err(Error::internal)?;
    Ok(c)
}

impl Workspace {
    fn path(&self) -> PathBuf {
        self.all.0.path(self.id()).join(crate::files::FILE)
    }

    fn begin_reading(&self) -> Result<Running> {
        let readers = &self.slot.readers;
        let mut tried = false;
        loop {
            let mut s = lock(&readers.state);
            while s.paused {
                s = readers.changed.wait(s).unwrap_or_else(|e| e.into_inner());
            }
            if !s.open {
                drop(s);
                self.with_hub_now(|_| Ok::<_, Error>(()))?;
                continue;
            }
            let wal = std::fs::metadata(self.path().with_extension("sqlite-wal")).map_or(0, |m| m.len());
            if !tried && wal > self.all.0.wal_limit && s.cut_wal.is_none_or(|t| t.elapsed() > WAL_PAUSE) {
                s.cut_wal = Some(Instant::now());
                drop(s);
                tried = true;
                if self.cut_wal()? {
                    lock(&readers.state).cut_wal = None;
                }
                continue;
            }
            s.running += 1;
            self.mark_used();
            return Ok(Running(self.slot.clone()));
        }
    }

    /// Whether it worked.
    fn cut_wal(&self) -> Result<bool> {
        let Some(_paused) = self.slot.readers.pause_for(Some(WAL_WAIT)) else { return Ok(false) };
        let mut state = lock(&self.slot.state);
        let State::Open(hub) = &mut *state else { return Ok(false) };
        // None of ours reads. So if it is busy, waiting would only hold up everybody.
        let c = hub.conn();
        let cut = c.busy_timeout(Duration::ZERO).and_then(|_| c.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get::<_, bool>(0)));
        c.busy_timeout(Duration::from_secs(5)).map_err(Error::internal)?;
        let busy = cut.map_err(Error::internal)?;
        if busy {
            tracing::warn!(workspace = %self.id(), "the WAL file is large and cannot be cut back, because something else reads the database");
        }
        Ok(!busy)
    }

    /// Runs `f` on a connection that can only read, beside all transactions. It sees everything that was saved before, and the same
    /// state from beginning to end. If the caller stops waiting, or after 30 seconds, its queries end with an error.
    pub async fn read<T, E, F>(&self, f: F) -> Result<T, E>
    where
        T: Send + 'static,
        E: From<Error> + Send + 'static,
        F: FnOnce(&Connection) -> Result<T, E> + Send + 'static,
    {
        let (w, left) = (self.clone(), Left::default());
        let flags = vec![left.0.clone(), self.slot.readers.stop.clone()];
        let slot = self.slot.readers.at_once.clone().acquire_owned().await.map_err(Error::internal)?;
        blocking(move || {
            let _slot = slot;
            let running = w.begin_reading()?;
            let idle = lock(&running.0.readers.state).idle.pop();
            let mut c = match idle {
                Some(c) => c,
                None => open(&w.path(), &w.all.0.tables.functions)?,
            };
            c.progress_handler(1000, Some(watch(Instant::now() + LONGEST, flags))).map_err(Error::internal)?;
            // The state is chosen by the first read, so there is one right away.
            c.execute_batch("BEGIN; SELECT 1 FROM kernel__workspace;").map_err(Error::internal)?;
            let result = f(&c);
            if c.execute_batch("ROLLBACK").is_ok() {
                let mut s = lock(&running.0.readers.state);
                if s.idle.len() < IDLE {
                    s.idle.push(c);
                }
            }
            result
        })
        .await
    }

    /// Runs one `SELECT` that a user wrote. See [`ForeignSql`] and `foreign.rs`.
    pub async fn foreign_sql(&self, plugin: &'static str, query: ForeignSql) -> Result<ForeignReply> {
        let (w, left) = (self.clone(), Left::default());
        let flags = vec![left.0.clone(), self.slot.readers.stop.clone()];
        let (here, server) = (self.slot.readers.foreign.clone(), self.all.0.foreign.clone());
        // First the one of the workspace, so that many queries in one do not keep the others waiting.
        let slots = async { Ok::<_, Error>((here.acquire_owned().await.map_err(Error::internal)?, server.acquire_owned().await.map_err(Error::internal)?)) };
        let busy = |_| Error::new("sql.busy", "Too many queries are running. Try again in a moment.");
        let slots = tokio::time::timeout(FOREIGN_WAIT, slots).await.map_err(busy)??;
        blocking(move || {
            let _slots = slots;
            let _running = w.begin_reading()?;
            // The time begins now, not while it waits for others.
            let watch = watch(Instant::now() + query.limits.time, flags);
            foreign::run(&w.path(), &w.all.0.tables.functions, plugin, &query, watch, foreign::Locks::ALL)
        })
        .await
    }
}


#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Keys, Tables, Workspaces};
    use twodb_contract::{Id, Value};

    const ENDLESS: &str = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT count(*) FROM n";

    /// With `folio__t_1`, which has one row.
    async fn made(change: impl FnOnce(&mut crate::files::Inner)) -> (tempfile::TempDir, Workspaces, Workspace) {
        let folder = tempfile::tempdir().unwrap();
        let mut all = Workspaces::open(folder.path(), Tables::default(), Keys::default()).unwrap();
        change(Arc::get_mut(&mut all.0).unwrap());
        let w = all.create("Home", Id::new()).await.unwrap();
        run(&w, "CREATE TABLE folio__t_1(id TEXT PRIMARY KEY, c_1 TEXT) STRICT; INSERT INTO folio__t_1 VALUES('a', 'one')").await;
        (folder, all, w)
    }
    async fn run(w: &Workspace, sql: &str) {
        let sql = sql.to_string();
        w.transaction(move |c| c.execute_batch(&sql).map_err(Error::internal)).await.unwrap();
    }
    fn one(c: &Connection, sql: &str) -> Result<i64> {
        c.query_row(sql, [], |r| r.get(0)).map_err(Error::internal)
    }
    async fn count(w: &Workspace) -> i64 {
        w.read(|c| one(c, "SELECT count(*) FROM folio__t_1")).await.unwrap()
    }
    fn foreign(sql: &str) -> ForeignSql {
        ForeignSql { sql: sql.into(), tables: vec![1], views: vec![("tasks".into(), "SELECT id, c_1 AS name FROM main.folio__t_1".into())], ..Default::default() }
    }
    async fn ask(w: &Workspace, sql: &str) -> Result<Vec<Vec<Value>>> {
        w.foreign_sql("folio", foreign(sql)).await.map(|r| r.rows)
    }
    fn wal(w: &Workspace) -> u64 {
        std::fs::metadata(w.path().with_extension("sqlite-wal")).map_or(0, |m| m.len())
    }
    async fn until(what: &str, f: impl Fn() -> bool) {
        for _ in 0..1000 {
            if f() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("{what} did not happen");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn reading_and_writing_beside_each_other() {
        let (_folder, _all, w) = made(|_| ()).await;
        let (go, wait) = std::sync::mpsc::channel();
        let (began, has_begun) = std::sync::mpsc::channel();
        let slow = tokio::spawn({
            let w = w.clone();
            async move {
                w.read(move |c| {
                    let before = one(c, "SELECT count(*) FROM folio__t_1")?;
                    began.send(()).unwrap();
                    wait.recv().unwrap();
                    Ok::<_, Error>((before, one(c, "SELECT count(*) FROM folio__t_1")?))
                })
                .await
            }
        });
        has_begun.recv_timeout(Duration::from_secs(10)).unwrap();
        for i in 0..5 {
            run(&w, &format!("INSERT INTO folio__t_1 VALUES('b{i}', '')")).await;
            assert_eq!(count(&w).await, i + 2, "what is saved is seen by the next one");
        }
        go.send(()).unwrap();
        assert_eq!(slow.await.unwrap(), Ok((1, 1)), "it sees one state");

        let e = w.read(|c| c.execute_batch("DELETE FROM folio__t_1").map_err(Error::internal)).await.unwrap_err();
        assert!(e.detail.unwrap().contains("readonly"));
        // After errors and crashes the connection is as before.
        assert_eq!(w.read(|_| Err::<(), _>(Error::new("no", ""))).await.unwrap_err().code, "no");
        let crash = tokio::spawn({
            let w = w.clone();
            async move { w.read(|_| -> Result<()> { panic!("on purpose") }).await }
        });
        assert!(crash.await.is_err());
        assert_eq!((count(&w).await, w.slot.readers.count().0), (6, 0));
        // A new table is seen by connections that were open before.
        run(&w, "CREATE TABLE folio__t_2(id TEXT); ALTER TABLE folio__t_1 DROP COLUMN c_1").await;
        assert_eq!(w.read(|c| one(c, "SELECT count(*) FROM folio__t_2")).await, Ok(0));
        assert_eq!(count(&w).await, 6);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_slow_query_of_a_user_holds_up_nobody() {
        let (_folder, all, w) = made(|_| ()).await;
        let slow: Vec<_> = (0..2).map(|_| tokio::spawn({ let w = w.clone(); async move { ask(&w, ENDLESS).await } })).collect();
        until("the queries", || w.slot.readers.count().0 == 2).await;
        let start = Instant::now();
        run(&w, "INSERT INTO folio__t_1 VALUES('b', '')").await;
        assert_eq!(count(&w).await, 2);
        assert!(start.elapsed() < Duration::from_millis(500), "{:?}", start.elapsed());
        // Only two at once here, but others do not wait for these.
        let other = all.create("Other", Id::new()).await.unwrap();
        assert_eq!(other.foreign_sql("folio", ForeignSql { sql: "SELECT 1".into(), ..Default::default() }).await.unwrap().rows, [[Value::Integer(1)]]);
        assert!(start.elapsed() < Duration::from_millis(1000));
        assert_eq!(ask(&w, "SELECT count(*) FROM tasks").await, Ok(vec![vec![Value::Integer(2)]]));
        assert!(start.elapsed() > Duration::from_millis(1000), "the third one waited: {:?}", start.elapsed());
        for s in slow {
            assert_eq!(s.await.unwrap().unwrap_err().code, "sql.too_slow");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn too_many_queries() {
        let (_folder, _all, w) = made(|i| i.foreign = Arc::new(Semaphore::new(1))).await;
        let held = w.all.0.foreign.clone().acquire_owned().await.unwrap();
        let start = Instant::now();
        assert_eq!(ask(&w, "SELECT 1").await.unwrap_err().code, "sql.busy");
        assert!((4..8).contains(&start.elapsed().as_secs()));
        drop(held);
        assert!(ask(&w, "SELECT 1").await.is_ok());
        assert_eq!(w.slot.readers.foreign.available_permits(), 2);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn nobody_waits_any_more() {
        let (_folder, _all, w) = made(|_| ()).await;
        for user in [false, true] {
            let start = Instant::now();
            let task = tokio::spawn({
                let w = w.clone();
                async move {
                    if user { drop(w.foreign_sql("folio", ForeignSql { limits: twodb_contract::ForeignLimits { time: LONGEST, ..Default::default() }, ..foreign(ENDLESS) }).await) } else { drop(w.read(|c| one(c, ENDLESS)).await) }
                }
            });
            until("the query", || w.slot.readers.count().0 == 1).await;
            task.abort();
            until("the end", || w.slot.readers.count().0 == 0).await;
            assert!(start.elapsed() < Duration::from_secs(3));
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn deleting_a_workspace_ends_its_queries() {
        let (_folder, all, w) = made(|_| ()).await;
        let slow: Vec<_> = (0..2).map(|_| tokio::spawn({ let w = w.clone(); async move { w.read(|c| one(c, ENDLESS)).await } })).collect();
        until("the queries", || w.slot.readers.count().0 == 2).await;
        let start = Instant::now();
        all.delete(w.id()).await.unwrap();
        assert!(start.elapsed() < Duration::from_secs(2), "{:?}", start.elapsed());
        for s in slow {
            assert!(s.await.unwrap().is_err());
        }
        assert_eq!(w.slot.readers.count(), (0, 0));
        assert_eq!(w.read(|_| Ok::<_, Error>(())).await.unwrap_err().code, "workspace.not_found");
        assert_eq!(ask(&w, "SELECT 1").await.unwrap_err().code, "workspace.not_found");
    }

    /// Those that are closed because they were not used take their readers along, but not while somebody reads.
    #[tokio::test(flavor = "multi_thread")]
    async fn unused_files_are_closed_for_readers_too() {
        let (_folder, all, w) = made(|i| i.max_open = 1).await;
        let open = |w: &Workspace| matches!(*lock(&w.slot.state), State::Open(_));
        assert_eq!(count(&w).await, 1);
        assert_eq!(w.slot.readers.count(), (0, 1));
        let other = all.create("Other", Id::new()).await.unwrap();
        other.info().await.unwrap();
        assert_eq!((open(&w), w.slot.readers.count()), (false, (0, 0)));
        assert_eq!(count(&w).await, 1, "opened again");
        assert!(open(&w));

        let (go, wait) = std::sync::mpsc::channel::<()>();
        let slow = tokio::spawn({ let w = w.clone(); async move { w.read(move |c| { wait.recv().unwrap(); one(c, "SELECT count(*) FROM folio__t_1") }).await } });
        until("the reading", || w.slot.readers.count().0 == 1).await;
        other.info().await.unwrap();
        assert!(open(&w), "somebody reads");
        go.send(()).unwrap();
        assert_eq!(slow.await.unwrap(), Ok(1));
        count(&w).await;
        // Whoever only reads uses it too.
        assert!(open(&w));
    }

    /// There always is somebody who reads, so SQLite can never begin the WAL file again by itself.
    #[tokio::test(flavor = "multi_thread")]
    async fn the_wal_file_does_not_grow_for_ever() {
        for limit in [u64::MAX, 6 << 20] {
            let (_folder, _all, w) = made(|i| i.wal_limit = limit).await;
            let stop = Arc::new(AtomicBool::new(false));
            let readers: Vec<_> = (0..3).map(|i| tokio::spawn({
                let (w, stop) = (w.clone(), stop.clone());
                async move {
                    while !stop.load(Relaxed) {
                        w.read(move |c| { let n = one(c, "SELECT count(*) FROM folio__t_1"); std::thread::sleep(Duration::from_millis(20 + i * 7)); n }).await.unwrap();
                    }
                }
            })).collect();
            let mut most = 0;
            for i in 0..500 {
                run(&w, &format!("INSERT INTO folio__t_1 VALUES('x{i}', printf('%100000d', 1)); DELETE FROM folio__t_1 WHERE id <> 'a'")).await;
                most = most.max(wal(&w));
            }
            stop.store(true, Relaxed);
            for r in readers {
                r.await.unwrap();
            }
            println!("limit {limit}: {} MB", most >> 20);
            if limit == u64::MAX {
                assert!(most > 40 << 20, "the test itself: without the limit it grows: {most}");
            } else {
                assert!(most < 30 << 20, "{most}");
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_long_reading_does_not_keep_others_waiting() {
        let (_folder, _all, w) = made(|i| i.wal_limit = 0).await;
        let (go, wait) = std::sync::mpsc::channel::<()>();
        lock(&w.slot.readers.state).cut_wal = Some(Instant::now());
        let long = tokio::spawn({ let w = w.clone(); async move { w.read(move |c| { wait.recv().unwrap(); one(c, "SELECT count(*) FROM folio__t_1") }).await } });
        until("the reading", || w.slot.readers.count().0 == 1).await;
        lock(&w.slot.readers.state).cut_wal = None;
        let start = Instant::now();
        assert_eq!(count(&w).await, 1);
        assert!((WAL_WAIT..WAL_WAIT * 2).contains(&start.elapsed()), "{:?}", start.elapsed());
        let start = Instant::now();
        assert_eq!(count(&w).await, 1, "and it is not tried again at once");
        assert!(start.elapsed() < Duration::from_secs(1));
        go.send(()).unwrap();
        assert_eq!(long.await.unwrap(), Ok(1), "nobody was stopped for it");
    }

    /// Many who read, write and change the structure at once.
    #[tokio::test(flavor = "multi_thread")]
    async fn all_at_once() {
        let (_folder, all, w) = made(|i| (i.max_open, i.wal_limit) = (1, 200_000)).await;
        let other = all.create("Other", Id::new()).await.unwrap();
        let mut tasks = vec![];
        for t in 0..12 {
            let (w, other) = (w.clone(), other.clone());
            tasks.push(tokio::spawn(async move {
                for i in 0..40 {
                    match t {
                        0 => run(&w, &format!("INSERT INTO folio__t_1(id) VALUES('n{i}')")).await,
                        1 => run(&w, &format!("ALTER TABLE folio__t_1 ADD COLUMN x{i} TEXT")).await,
                        2 => drop(other.info().await.unwrap()),
                        3..7 => {
                            let same = w.read(|c| Ok::<_, Error>((one(c, "SELECT count(*) FROM folio__t_1")?, one(c, "SELECT count(*) FROM folio__t_1")?))).await.unwrap();
                            assert_eq!(same.0, same.1);
                        }
                        _ => assert_eq!(ask(&w, "SELECT name FROM tasks WHERE id = 'a'").await, Ok(vec![vec![Value::Text("one".into())]])),
                    }
                }
            }));
        }
        for t in tasks {
            t.await.unwrap();
        }
        assert_eq!((count(&w).await, w.slot.readers.count().0), (41, 0));
    }
}
