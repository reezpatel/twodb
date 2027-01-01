//! Jobs and events that are waiting, and schedules. They are rows of the workspace, so they are saved
//! together with the change that caused them.
use crate::{Workspace, Workspaces, files::{Inner, lock}};
use chrono::DateTime;
use chrono_tz::Tz;
use croner::{Cron, parser::CronParser};
use rusqlite::{Connection, OptionalExtension, params};
use std::{
    collections::HashMap,
    sync::{Mutex, MutexGuard},
    time::{Duration, SystemTime},
};
use tokio::sync::Notify;
use twodb_contract::{Error, Event, Id, Result, SpaceId, TraceId, UserId, WorkspaceId, kernel::SpaceDeleting};

pub const JOB: &str = "job";
pub const EVENT: &str = "event";
pub const SCHEDULE: &str = "schedule";

const WAITING: i64 = 0;
const DONE: i64 = 2;
const FAILED: i64 = 3;

pub const RETRY: u32 = 5;
const LARGEST: usize = 64 * 1024;
const MINUTE: i64 = 60_000;
const DAY: i64 = 24 * 60 * MINUTE;
/// How long to wait before each new try. The last one repeats.
const PAUSES: [i64; 5] = [10_000, MINUTE, 10 * MINUTE, 60 * MINUTE, 6 * 60 * MINUTE];

pub(crate) const TABLES: &str = "
    CREATE TABLE IF NOT EXISTS _kernel_job(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, plugin TEXT NOT NULL, name TEXT NOT NULL,
      payload TEXT NOT NULL, caller TEXT NOT NULL, user TEXT, spaces TEXT NOT NULL, trace TEXT NOT NULL, about TEXT, key TEXT,
      low INTEGER NOT NULL, due INTEGER NOT NULL, state INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, most INTEGER NOT NULL,
      error TEXT, ended INTEGER) STRICT;
    CREATE TABLE IF NOT EXISTS _kernel_schedule(plugin TEXT, name TEXT, rule TEXT NOT NULL, next INTEGER NOT NULL, PRIMARY KEY(plugin, name)) STRICT, WITHOUT ROWID;";
pub(crate) const INDEXES: &str = "
    CREATE INDEX IF NOT EXISTS _kernel_job_due ON _kernel_job(state, due);
    CREATE INDEX IF NOT EXISTS _kernel_job_key ON _kernel_job(plugin, key) WHERE key IS NOT NULL AND state < 2;";

/// Milliseconds since 1970.
pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

/// Work that a plugin does again and again in every workspace.
#[derive(Clone)]
pub struct Schedule {
    pub plugin: &'static str,
    pub name: &'static str,
    pub rule: Rule,
}
#[derive(Clone)]
pub enum Rule {
    /// Milliseconds.
    Every(i64),
    Cron(Box<Cron>, Tz),
}
impl Rule {
    pub fn every(time: Duration) -> Result<Rule, String> {
        if time < Duration::from_secs(10) { Err("must be at least 10 seconds".into()) } else { Ok(Rule::Every(time.as_millis() as i64)) }
    }
    pub fn cron(text: &str, zone: Tz) -> Result<Rule, String> {
        let rule = Rule::Cron(Box::new(CronParser::new().parse(text).map_err(|e| format!("{text:?}: {e}"))?), zone);
        // E.g. the 31st of February.
        rule.next(now_ms()).map(|_| rule).ok_or_else(|| format!("{text:?} never happens"))
    }
    fn text(&self) -> String {
        match self {
            Rule::Every(ms) => format!("every {ms}"),
            Rule::Cron(c, zone) => format!("{} {zone}", c.as_str()),
        }
    }
    fn next(&self, now: i64) -> Option<i64> {
        match self {
            Rule::Every(ms) => Some(now + ms),
            Rule::Cron(c, zone) => {
                let now = DateTime::from_timestamp_millis(now)?.with_timezone(zone);
                c.find_next_occurrence(&now, false).ok().map(|t| t.timestamp_millis())
            }
        }
    }
}

pub struct NewJob<'a> {
    pub kind: &'static str,
    /// Who runs it.
    pub plugin: &'a str,
    pub name: &'a str,
    pub payload: String,
    /// The plugin that asked for it, or `kernel`.
    pub caller: &'a str,
    pub user: Option<UserId>,
    pub spaces: &'a [SpaceId],
    pub trace: TraceId,
    pub about: Option<String>,
    pub key: Option<&'a str>,
    pub once: bool,
    pub low: bool,
    pub due: i64,
    pub retry: u32,
}

pub struct Claimed {
    pub id: i64,
    pub kind: String,
    pub plugin: String,
    pub name: String,
    pub payload: String,
    pub caller: String,
    pub user: Option<UserId>,
    pub spaces: Vec<SpaceId>,
    pub trace: TraceId,
    pub about: Option<String>,
}

/// A job that was given up.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FailedJob {
    pub id: i64,
    pub plugin: String,
    pub name: String,
    pub tries: u32,
    pub error: String,
    /// In milliseconds since 1970.
    pub ended: i64,
}

pub enum Outcome {
    Done,
    /// Try again later, if it may.
    Failed(String),
    /// Trying again makes no sense.
    GiveUp(String),
    /// The server stops. This try does not count.
    Back,
}

fn sql(e: rusqlite::Error) -> Error {
    Error::internal(e)
}

fn add(c: &Connection, j: &NewJob) -> Result<()> {
    if j.payload.len() > LARGEST {
        return Err(Error::internal(format!("{} has {} bytes; send the id of a row instead of the data", j.name, j.payload.len())));
    }
    if j.once {
        let mut q = c.prepare_cached("SELECT 1 FROM _kernel_job WHERE plugin = ?1 AND key = ?2 AND name = ?3 AND kind = ?4 AND state = 0").map_err(sql)?;
        if q.exists((j.plugin, j.key, j.name, j.kind)).map_err(sql)? {
            return Ok(());
        }
    }
    let spaces: Vec<_> = j.spaces.iter().map(|s| s.to_string()).collect();
    let mut q = c
        .prepare_cached(
            "INSERT INTO _kernel_job(kind, plugin, name, payload, caller, user, spaces, trace, about, key, low, due, most)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        )
        .map_err(sql)?;
    let (user, trace) = (j.user.map(|u| u.to_string()), j.trace.to_string());
    let values = params![j.kind, j.plugin, j.name, j.payload, j.caller, user, spaces.join(" "), trace, j.about, j.key, j.low, j.due, j.retry + 1];
    q.execute(values).map_err(sql)?;
    Ok(())
}

/// Runs once per server start: what was running when the server stopped is tried again.
pub(crate) fn recover(c: &Connection, schedules: &[Schedule]) -> Result<()> {
    let tx = c.unchecked_transaction().map_err(sql)?;
    // Every try counts, so a job that brings the server down does not do so forever.
    let give_up = "UPDATE _kernel_job SET state = 3, ended = ?1, error = 'the server stopped while it ran' WHERE state = 1 AND tries >= most";
    tx.execute(give_up, [now_ms()]).map_err(sql)?;
    tx.execute("UPDATE _kernel_job SET state = 0 WHERE state = 1", []).map_err(sql)?;
    let known: Vec<(String, String)> = {
        let mut q = tx.prepare("SELECT plugin, name FROM _kernel_schedule").map_err(sql)?;
        q.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(sql)?.collect::<rusqlite::Result<_>>().map_err(sql)?
    };
    for k in known.iter().filter(|k| !schedules.iter().any(|s| s.plugin == k.0 && s.name == k.1)) {
        tx.execute("DELETE FROM _kernel_schedule WHERE plugin = ?1 AND name = ?2", (&k.0, &k.1)).map_err(sql)?;
    }
    tx.commit().map_err(sql)
}

/// Turns schedules whose time has come into jobs, and gives back when the next one is.
fn schedule<'a>(c: &Connection, schedules: impl Iterator<Item = &'a Schedule>, now: i64) -> Result<Option<i64>> {
    let mut soonest = None;
    for s in schedules {
        let mut q = c.prepare_cached("SELECT next FROM _kernel_schedule WHERE plugin = ?1 AND name = ?2 AND rule = ?3").map_err(sql)?;
        let rule = s.rule.text();
        let stored: Option<i64> = q.query_row((s.plugin, s.name, &rule), |r| r.get(0)).optional().map_err(sql)?;
        if stored.is_some_and(|t| t <= now) {
            // If the last one is still waiting for a new try, now is the time.
            let again = "UPDATE _kernel_job SET due = ?3, tries = 0 WHERE kind = 'schedule' AND plugin = ?1 AND key = ?2 AND state = 0";
            let key = format!("schedule/{}", s.name);
            let running = "SELECT 1 FROM _kernel_job WHERE kind = 'schedule' AND plugin = ?1 AND key = ?2 AND state = 1";
            let busy = c.execute(again, (s.plugin, &key, now)).map_err(sql)? > 0 || c.prepare_cached(running).and_then(|mut q| q.exists((s.plugin, &key))).map_err(sql)?;
            if !busy {
                add(c, &NewJob {
                    kind: SCHEDULE, plugin: s.plugin, name: s.name, payload: "null".into(), caller: "kernel", user: None, spaces: &[],
                    trace: Id::new(), about: None, key: Some(&key), once: false, low: false, due: now, retry: RETRY,
                })?;
            }
        }
        let next = match stored {
            Some(t) if t > now => Some(t),
            // Runs that were missed while the server was off are made up for by one.
            _ => {
                let next = s.rule.next(now);
                let set = "INSERT OR REPLACE INTO _kernel_schedule VALUES(?1, ?2, ?3, ?4)";
                c.execute(set, (s.plugin, s.name, &rule, next.unwrap_or(i64::MAX))).map_err(sql)?;
                next
            }
        };
        soonest = soonest.into_iter().chain(next).min();
    }
    Ok(soonest)
}

/// Not blocked by another job with the same key.
const FREE: &str = "j.state = 0 AND (j.key IS NULL OR NOT EXISTS(SELECT 1 FROM _kernel_job o WHERE o.plugin = j.plugin AND o.key = j.key AND o.id <> j.id
    AND o.state < 2 AND (o.state = 1 OR (o.tries > 0 AND (j.tries = 0 OR o.id < j.id)))))";

impl Inner {
    /// An event of the kernel itself. Each plugin that listens gets a copy, so each can fail alone.
    pub(crate) fn tell<E: Event>(&self, c: &Connection, w: WorkspaceId, event: &E, key: Option<&str>) -> Result<()> {
        let payload = serde_json::to_string(event).map_err(Error::internal)?;
        for plugin in self.tables.listeners.get(E::NAME).into_iter().flatten() {
            add(c, &NewJob {
                kind: EVENT, plugin, name: E::NAME, payload: payload.clone(), caller: "kernel", user: None, spaces: &[],
                trace: Id::new(), about: None, key, once: false, low: false, due: now_ms(), retry: RETRY,
            })?;
            self.waker.wake(w, 0);
        }
        Ok(())
    }
}

impl Workspaces {
    pub fn waker(&self) -> &Waker {
        &self.0.waker
    }
    /// Saves a job in the open transaction `c`.
    pub fn add_job(&self, c: &Connection, w: WorkspaceId, job: &NewJob) -> Result<()> {
        add(c, job)?;
        self.0.waker.wake(w, job.due);
        Ok(())
    }
    /// The plugins that react to this event.
    pub fn listeners(&self, event: &str) -> &[&'static str] {
        self.0.tables.listeners.get(event).map_or(&[], Vec::as_slice)
    }
}

impl Workspace {
    /// The next job, if one can run now, and when to look again.
    pub async fn claim_job(&self, now: i64) -> Result<(Option<Claimed>, Option<i64>)> {
        let w = self.clone();
        self.transaction(move |c| {
            let off = w.all.0.off.read().unwrap_or_else(|e| e.into_inner()).clone();
            let mut unavailable = off.clone();
            unavailable.extend(lock(&w.all.0.broken).get(&w.id()).into_iter().flatten().map(|b| b.plugin.clone()));
            let next_schedule = schedule(c, w.all.0.tables.schedules.iter().filter(|s| !unavailable.contains(s.plugin)), now)?;
            // Ids of plugins have only letters, digits and `-`.
            let free = format!("{FREE} AND j.plugin NOT IN ({})", unavailable.iter().map(|p| format!("'{p}'")).collect::<Vec<_>>().join(","));
            let find = format!(
                "SELECT id, kind, plugin, name, payload, caller, user, spaces, trace, about FROM _kernel_job j WHERE {free} AND j.due <= ?1 ORDER BY j.low, j.due, j.id LIMIT 1"
            );
            type Text = (Option<String>, String, String);
            let found = c
                .prepare_cached(&find)
                .and_then(|mut q| {
                    q.query_row([now], |r| {
                        let text: Text = (r.get(6)?, r.get(7)?, r.get(8)?);
                        Ok((text, Claimed {
                            id: r.get(0)?, kind: r.get(1)?, plugin: r.get(2)?, name: r.get(3)?, payload: r.get(4)?, caller: r.get(5)?,
                            user: None, spaces: vec![], trace: Id::new(), about: r.get(9)?,
                        }))
                    })
                    .optional()
                })
                .map_err(sql)?;
            let job = match found {
                None => None,
                Some(((user, spaces, trace), mut job)) => {
                    job.user = user.map(|u| u.parse()).transpose().map_err(Error::internal)?;
                    job.spaces = spaces.split_whitespace().map(str::parse).collect::<Result<_, _>>().map_err(Error::internal)?;
                    job.trace = trace.parse().map_err(Error::internal)?;
                    c.execute("UPDATE _kernel_job SET state = 1, tries = tries + 1 WHERE id = ?1", [job.id]).map_err(sql)?;
                    Some(job)
                }
            };
            let next = c.prepare_cached(&format!("SELECT min(j.due) FROM _kernel_job j WHERE {free}")).and_then(|mut q| q.query_row([], |r| r.get(0))).map_err(sql)?;
            Ok((job, [next, next_schedule].into_iter().flatten().min()))
        })
        .await
    }

    pub async fn finish_job(&self, id: i64, outcome: Outcome, now: i64) -> Result<()> {
        self.transaction(move |c| {
            let row = c.query_row("SELECT tries, most, kind FROM _kernel_job WHERE id = ?1 AND state = 1", [id], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?))
            });
            let Some((tries, most, kind)) = row.optional().map_err(sql)? else { return Ok::<_, Error>(()) };
            let set = |state: i64, due: Option<i64>, error: Option<String>, less: i64| {
                let sql = "UPDATE _kernel_job SET state = ?2, due = coalesce(?3, due), error = ?4, tries = tries - ?5, ended = ?6 WHERE id = ?1";
                let error = error.map(|e| e.chars().take(1000).collect::<String>());
                c.execute(sql, params![id, state, due, error, less, (state >= DONE).then_some(now)])
            };
            match outcome {
                // It says nothing, and there would be very many.
                Outcome::Done if kind == SCHEDULE => c.execute("DELETE FROM _kernel_job WHERE id = ?1", [id]),
                Outcome::Done => set(DONE, None, None, 0),
                Outcome::Failed(e) if tries < most => set(WAITING, Some(now + PAUSES[(tries as usize - 1).min(PAUSES.len() - 1)]), Some(e), 0),
                Outcome::Failed(e) | Outcome::GiveUp(e) => set(FAILED, None, Some(e), 0),
                Outcome::Back => set(WAITING, None, None, 1),
            }
            .map_err(sql)?;
            Ok(())
        })
        .await?;
        // Others with the same key may be able to run now.
        self.all.0.waker.wake(self.id(), 0);
        Ok(())
    }

    /// Jobs that were given up, the newest first. They are kept for 30 days.
    pub async fn failed_jobs(&self) -> Result<Vec<FailedJob>> {
        self.transaction(|c| {
            let mut q = c.prepare_cached("SELECT id, plugin, name, tries, coalesce(error, ''), ended FROM _kernel_job WHERE state = 3 ORDER BY ended DESC, id DESC LIMIT 1000").map_err(sql)?;
            let read = |r: &rusqlite::Row| Ok(FailedJob { id: r.get(0)?, plugin: r.get(1)?, name: r.get(2)?, tries: r.get(3)?, error: r.get(4)?, ended: r.get(5)? });
            q.query_map([], read).map_err(sql)?.collect::<rusqlite::Result<_>>().map_err(sql)
        })
        .await
    }
    /// Runs a failed job again, with all its tries. False if there is no such job.
    pub async fn retry_job(&self, id: i64) -> Result<bool> {
        let done = self.transaction(move |c| c.execute("UPDATE _kernel_job SET state = 0, tries = 0, due = ?2, ended = NULL WHERE id = ?1 AND state = 3", (id, now_ms())).map_err(sql)).await? > 0;
        self.all.0.waker.wake(self.id(), 0);
        Ok(done)
    }
    /// Removes a failed job for good. If it was the clean-up of a plugin for a deleted space, the space is
    /// then deleted without it.
    pub async fn drop_failed_job(&self, id: i64) -> Result<bool> {
        let done = self.transaction(move |c| c.execute("DELETE FROM _kernel_job WHERE id = ?1 AND state = 3", [id]).map_err(sql)).await? > 0;
        self.finish_deleting().await?;
        Ok(done)
    }

    /// Forgets finished jobs after 7 days and failed ones after 30.
    pub async fn forget_jobs(&self, now: i64) -> Result<()> {
        self.transaction(move |c| {
            // A space waits for its clean-up, so a failed one must not disappear.
            let old = "DELETE FROM _kernel_job WHERE (state = 2 AND ended < ?1) OR (state = 3 AND ended < ?2 AND name <> ?3)";
            c.execute(old, (now - 7 * DAY, now - 30 * DAY, SpaceDeleting::NAME)).map(|_| ()).map_err(sql)
        })
        .await
    }
}

/// Knows which workspace has something to do next, so the others can stay closed.
#[derive(Default)]
pub struct Waker {
    due: Mutex<HashMap<WorkspaceId, i64>>,
    pub changed: Notify,
    /// A workspace was created or deleted.
    pub list_changed: Notify,
}

impl Waker {
    fn due(&self) -> MutexGuard<'_, HashMap<WorkspaceId, i64>> {
        self.due.lock().unwrap_or_else(|e| e.into_inner())
    }
    /// May be called before the transaction is saved: looking for jobs waits for it.
    pub fn wake(&self, w: WorkspaceId, due: i64) {
        self.look_again(w, due);
        self.changed.notify_one();
    }
    /// The same, for the one who is looking already.
    pub fn look_again(&self, w: WorkspaceId, due: i64) {
        self.due().entry(w).and_modify(|d| *d = due.min(*d)).or_insert(due);
    }
    /// Takes a workspace with something to do. `rank` is lowest for the one whose turn it is. Look for
    /// jobs only after this, or a new one could be missed.
    pub fn take(&self, now: i64, rank: impl Fn(WorkspaceId) -> u64) -> Option<WorkspaceId> {
        let mut due = self.due();
        let w = due.iter().filter(|(_, d)| **d <= now).map(|(w, _)| *w).min_by_key(|w| rank(*w))?;
        due.remove(&w);
        // One notice may stand for several, so tell the next runner if there is more.
        if due.values().any(|d| *d <= now) {
            self.changed.notify_one();
        }
        Some(w)
    }
    pub fn next(&self) -> Option<i64> {
        self.due().values().copied().min()
    }
}
