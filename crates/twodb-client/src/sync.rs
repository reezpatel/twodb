//! Keeps the copy up to date.
use crate::{
    UploadState, Workspace, blocking,
    data::RowAt,
    homes::Removal,
    lock,
    server::{Asked, FAILED, Synced},
    workspace::{Inner, closed, key_missing},
};
use db_sync::{Outcome, Reason, Refused, Report};
use reqwest::StatusCode;
use serde::Serialize;
use serde_json::Value as Json;
use std::{
    collections::BTreeSet,
    sync::{Arc, Mutex, atomic::{AtomicBool, AtomicU64, Ordering::{Relaxed, SeqCst}}},
    time::Duration,
};
use tokio::{sync::{Notify, watch}, time::{Instant, sleep_until, timeout}};
use twodb_contract::{Error, Id, Result, UserId};

/// Between two tries after a failure. It doubles each time.
const LONGEST_WAIT: Duration = Duration::from_secs(5 * 60);
/// More often in a row makes no sense, so something is wrong.
const MOST_REPEATS: u32 = 20;

/// Names of members change rarely.
const NAMES_KEPT: i64 = 60 * 60 * 1000;
/// A sync does not wait longer for them.
const ASK_NAMES: Duration = Duration::from_secs(5);
#[derive(serde::Deserialize)]
struct Person {
    user: UserId,
    name: String,
    disabled: bool,
}

/// How often to look for something new.
#[derive(Debug, Clone)]
pub struct Waits {
    /// After an edit, to send several together. Normally 0.7 seconds.
    pub after_edit: Duration,
    /// While the app is in front. Normally 10 seconds.
    pub in_front: Duration,
    /// While it is not. Normally never; edits are sent anyway.
    pub behind: Option<Duration>,
    /// After the first failure. Normally 5 seconds; later more, up to 5 minutes.
    pub after_failure: Duration,
}
impl Default for Waits {
    fn default() -> Self {
        Waits { after_edit: Duration::from_millis(700), in_front: Duration::from_secs(10), behind: None, after_failure: Duration::from_secs(5) }
    }
}

/// What the screen shows about the sync.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct State {
    pub running: bool,
    /// When everything was up to date, in milliseconds since 1970. After a restart it can be up to 10 minutes
    /// too early. None until the first download is complete.
    pub last_sync: Option<i64>,
    /// Why the last sync did not work. Without a network it is `server.unreachable`; show that only if it stays.
    /// With `key.missing` the user has to sign in again; then the edits are sent.
    pub problem: Option<Error>,
    /// There are edits that the server does not have yet.
    pub unsent: bool,
    /// While a lot is being downloaded.
    pub download: Option<Download>,
    /// How many edits the server has refused, see [`Workspace::refused`].
    pub refused: u32,
    /// Files that still have to be sent, and those that the server does not want. See [`Workspace::uploads`].
    pub files_waiting: u32,
    /// So many of them wait because the workspace is full.
    pub files_no_space: u32,
    pub files_failed: u32,
    /// Tables that cannot be synced now, with the reason: `server_outdated`, `app_outdated`, `different` or
    /// `paused`. Their edits are kept.
    pub waiting: Vec<(String, &'static str)>,
    /// The server was not reached for 20 days or more. After so many more days, the copy is deleted.
    pub days_left: Option<u32>,
    /// The key of the database was lost, so everything is downloaded again. Edits that had not been sent are
    /// gone.
    pub started_again: bool,
}
/// The server does not say how much is still to come.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Download {
    /// Until it is complete, screens may miss rows.
    pub first: bool,
    /// As sent, which is packed.
    pub bytes: u64,
    pub rows: u64,
}

/// An edit that the server did not accept. It is undone already.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RefusedEdit {
    pub id: i64,
    pub at: RowAt,
    pub code: String,
    pub message: String,
    /// In milliseconds since 1970.
    pub time: i64,
    /// The row as it was on this device, for showing or copying what is lost. `None` if the user deleted it, or if it was
    /// gone again before the server answered.
    pub row: Option<Json>,
}

/// Made by [`Workspace::watch`].
pub struct Watch(pub(crate) Arc<Watched>);
impl Watch {
    /// Waits for a change, and gives the full names of the tables. Changes that come while nobody waits are
    /// collected. `None` once the workspace is no longer on this device.
    pub async fn next(&mut self) -> Option<BTreeSet<String>> {
        loop {
            let told = self.0.told.notified();
            let changed = std::mem::take(&mut *lock(&self.0.changed));
            if !changed.is_empty() {
                return Some(changed);
            }
            if self.0.closed.load(SeqCst) {
                return None;
            }
            told.await;
        }
    }
}
pub(crate) struct Watched {
    tables: BTreeSet<String>,
    changed: Mutex<BTreeSet<String>>,
    told: Notify,
    closed: AtomicBool,
}
impl Watched {
    pub fn new(tables: BTreeSet<String>) -> Self {
        Watched { tables, changed: Mutex::default(), told: Notify::new(), closed: AtomicBool::new(false) }
    }
    pub fn tell(&self, changed: &BTreeSet<String>) {
        let mut mine = changed.intersection(&self.tables).peekable();
        if mine.peek().is_some() {
            lock(&self.changed).extend(mine.cloned());
            self.told.notify_one();
        }
    }
    pub fn close(&self) {
        self.closed.store(true, SeqCst);
        self.told.notify_one();
    }
}

/// Tells the loops in the background what to do.
pub(crate) struct Signals {
    pub wake: Notify,
    /// Sync as soon as possible, no matter what went wrong before.
    pub nudge: AtomicBool,
    /// Counts those who wait for a sync that starts after they asked.
    wanted: AtomicU64,
    /// The highest of them that is served, and how it went.
    finished: watch::Sender<(u64, Result<()>)>,
    /// When the first edit was made that is not sent yet.
    edit: Mutex<Option<Instant>>,
    /// What runs now hangs on a connection that is gone.
    pub network: Notify,
    pub upload: Notify,
    closing: watch::Sender<bool>,
}
impl Default for Signals {
    fn default() -> Self {
        Signals {
            wake: Notify::new(),
            nudge: AtomicBool::new(true),
            wanted: AtomicU64::new(0),
            finished: watch::Sender::new((0, Ok(()))),
            edit: Mutex::default(),
            network: Notify::new(),
            upload: Notify::new(),
            closing: watch::Sender::new(false),
        }
    }
}
impl Signals {
    pub fn edited(&self) {
        lock(&self.edit).get_or_insert_with(Instant::now);
        self.wake.notify_one();
    }
    pub fn now(&self) {
        self.nudge.store(true, SeqCst);
        self.wake.notify_one();
    }
    pub fn close(&self) {
        self.closing.send_replace(true);
    }
    pub fn is_closed(&self) -> bool {
        *self.closing.borrow()
    }
    pub async fn closed(&self) {
        let _ = self.closing.subscribe().wait_for(|c| *c).await;
    }
}

impl Workspace {
    /// Syncs now, also if it did not work a moment ago, and waits until it is done. For pulling down a list.
    pub async fn sync_now(&self) -> Result<()> {
        let s = &self.0.signals;
        let mut finished = s.finished.subscribe();
        let mine = s.wanted.fetch_add(1, SeqCst) + 1;
        s.wake.notify_one();
        tokio::select! {
            r = finished.wait_for(|f| f.0 >= mine) => r.map_err(|_| closed())?.1.clone(),
            _ = s.closed() => Err(closed()),
        }
    }
    /// For work in the background with a time limit, such as WorkManager on Android: syncs, and sends files
    /// that wait. False if there is more to do; then ask the system for another turn. What was done is kept.
    pub async fn sync_for(&self, limit: Duration) -> Result<bool> {
        let work = async {
            self.sync_now().await?;
            self.0.send_files(true).await?;
            let me = self.clone();
            let (files, state) = (blocking(move || me.uploads()).await?, self.state());
            // What waits for something else is not done by trying more often.
            let files = files.iter().all(|u| [UploadState::Failed, UploadState::NoSpace].contains(&u.state));
            Ok(files && !(state.unsent && state.waiting.is_empty()))
        };
        timeout(limit, work).await.unwrap_or(Ok(false))
    }
    pub fn state(&self) -> State {
        self.0.state.borrow().clone()
    }
    /// To follow the state: `while states.changed().await.is_ok() { .. }`.
    pub fn watch_state(&self) -> watch::Receiver<State> {
        self.0.state.subscribe()
    }

    /// What the server did not accept, the oldest first. It stays until it is dismissed, also over a restart.
    pub fn refused(&self) -> Result<Vec<RefusedEdit>> {
        self.0.with_db(|db| {
            let mut q = db.device.conn().prepare_cached("SELECT id, tbl, key, code, message, at, row FROM _client_refused ORDER BY id").map_err(Error::internal)?;
            let read = |r: &rusqlite::Row| {
                let key = serde_json::from_str(&r.get::<_, String>(2)?).unwrap_or_default();
                Ok(RefusedEdit { id: r.get(0)?, at: RowAt { table: r.get(1)?, key }, code: r.get(3)?, message: r.get(4)?, time: r.get(5)?, row: r.get::<_, Option<String>>(6)?.and_then(|r| serde_json::from_str(&r).ok()) })
            };
            let all = q.query_map([], read).map_err(Error::internal)?;
            all.collect::<rusqlite::Result<_>>().map_err(Error::internal)
        })
    }
    /// The user has seen this one and all before it.
    pub fn dismiss_refused(&self, id: i64) -> Result<()> {
        self.0.with_db(|db| db.device.conn().execute("DELETE FROM _client_refused WHERE id <= ?1", [id]).map(|_| ()).map_err(Error::internal))?;
        self.0.count_refused()
    }

    pub(crate) fn start(&self) {
        let (sync, files) = (self.0.clone(), self.0.clone());
        tokio::spawn(async move {
            tokio::select! {
                _ = sync.sync_loop() => {}
                _ = sync.signals.closed() => {}
            }
        });
        tokio::spawn(async move {
            tokio::select! {
                _ = files.file_loop() => {}
                _ = files.signals.closed() => {}
            }
        });
    }
}

/// The wait after so many failures in a row. A part is random, so that not all apps come back at the same
/// moment after the server was away.
pub(crate) fn pause(first: Duration, failures: u32) -> Duration {
    let full = first.saturating_mul(1 << failures.saturating_sub(1).min(20)).min(LONGEST_WAIT);
    let random = crate::random::<1>().map_or(0, |r| r[0]);
    full.mul_f64(0.75 + 0.25 * f64::from(random) / 255.0)
}

fn problem(e: db_sync::Error) -> Error {
    match e {
        db_sync::Error::Version => Error::new("sync.other_version", "This app does not fit the server. Update the older one."),
        // E.g. the page of a hotel that wants a password.
        db_sync::Error::Protocol(why) => Error { detail: Some(why.into()), ..Error::new(FAILED, "The server does not answer as it should.") },
        e => Error::internal(e),
    }
}
fn not_removed(e: Error) {
    tracing::error!(detail = e.detail, "a workspace is not deleted completely; this goes on at the next start");
}
fn reason(r: Reason) -> &'static str {
    match r {
        Reason::HubOutdated => "server_outdated",
        Reason::AppOutdated => "app_outdated",
        Reason::Different => "different",
        Reason::Paused => "paused",
    }
}

enum Step {
    Done,
    More,
    Repeat,
}

impl Inner {
    async fn sync_loop(self: &Arc<Self>) {
        let (s, waits) = (&self.signals, &self.shared.timing.waits);
        let (mut failures, mut last, mut wait) = (0, Instant::now(), Duration::ZERO);
        loop {
            let woken = s.wake.notified();
            let wanted = s.wanted.load(SeqCst);
            if s.nudge.swap(false, SeqCst) {
                failures = 0;
            } else if wanted <= s.finished.borrow().0 {
                let edit = lock(&s.edit).map(|e| e + waits.after_edit);
                let every = if self.shared.in_front.load(Relaxed) { Some(waits.in_front) } else { waits.behind };
                let mut due = [edit, every.map(|e| last + e)].into_iter().flatten().min();
                if failures > 0 {
                    due = due.map(|d| d.max(last + wait));
                }
                let time = async {
                    match due {
                        Some(due) => sleep_until(due).await,
                        None => std::future::pending().await,
                    }
                };
                tokio::select! {
                    _ = woken => continue,
                    _ = time => {}
                }
            }
            // Edits from now on may be too late for this sync.
            lock(&s.edit).take();
            self.set_state(|s| s.running = true);
            let result = self.exchange().await;
            last = Instant::now();
            let days_left = self.shared.days_left(self.home.id);
            self.set_state(|s| {
                (s.running, s.problem, s.days_left) = (false, result.as_ref().err().cloned(), days_left);
                if result.is_ok() {
                    s.last_sync = Some(self.shared.now());
                }
            });
            match &result {
                Ok(()) => {
                    failures = 0;
                    s.upload.notify_one();
                }
                Err(e) => {
                    tracing::debug!(home = %self.home.id, code = %e.code, detail = e.detail, "sync failed: {e}");
                    failures += 1;
                    wait = pause(waits.after_failure, failures).max(e.wait());
                    if self.state.borrow().unsent {
                        lock(&s.edit).get_or_insert(last);
                    }
                    if self.shared.is_away_too_long(self.home.id) {
                        let one = self.shared.signing_in.clone().lock_owned().await;
                        // Somebody may have signed in again meanwhile.
                        if self.shared.is_away_too_long(self.home.id) {
                            self.shared.remove(self.home.id, Removal::AwayTooLong, one).await.map_or_else(not_removed, drop);
                        }
                    }
                }
            }
            let _ = s.finished.send_replace((wanted, result));
        }
    }

    /// Until everything is up to date. It may be stopped anywhere: what was received is saved, and what was
    /// sent is sent again, which does no harm.
    async fn exchange(self: &Arc<Self>) -> Result<()> {
        let (mut repeats, mut again) = (0, true);
        let me = self.clone();
        let files = blocking(move || me.files_to_send()).await?;
        loop {
            let key = self.key()?;
            let lost = self.shared.lost_renewal(self.home.id);
            let me = self.clone();
            let request = blocking(move || me.with_db(|db| db.device.request().map_err(problem))).await?;
            // Only this part may be interrupted: a reply that comes late must not meet a new request.
            let sent = tokio::select! {
                r = self.shared.http.sync(&self.home.server, &key, request) => r,
                _ = self.signals.network.notified() => continue,
            };
            let s = match sent {
                Ok(s) => s,
                Err((e, StatusCode::UNAUTHORIZED)) if e.code == "key.revoked" => {
                    // Signing in again replaces the key. If that is going on now, wait for the new one.
                    let one = self.shared.signing_in.clone().lock_owned().await;
                    if self.key()? != key {
                        continue;
                    }
                    if self.shared.is_renewing(self.home.id) {
                        return Err(key_missing());
                    }
                    self.shared.remove(self.home.id, Removal::AccessRemoved, one).await.map_or_else(not_removed, drop);
                    return Err(e);
                }
                Err((e, _)) => return Err(e),
            };
            let me = self.clone();
            match blocking(move || me.receive(s, lost)).await? {
                // After a lost reply, the same edits are sent again, and newer ones only with the next request.
                Step::Done if again && self.has_more() => again = false,
                Step::Done => {
                    self.uploading.ready(files);
                    if let Err(e) = self.ask_names().await {
                        // They are only shown, and the next sync tries it again.
                        tracing::debug!(home = %self.home.id, code = %e.code, detail = e.detail, "the names of the members did not arrive: {e}");
                    }
                    return Ok(());
                }
                Step::More => repeats = 0,
                Step::Repeat if repeats == MOST_REPEATS => return Err(Error { detail: Some("it always wants to start again".into()), ..Error::new(FAILED, "The server does not answer as it should.") }),
                Step::Repeat => repeats += 1,
            }
        }
    }

    /// The server syncs only the ids of members, so their names have to be asked for.
    async fn ask_names(self: &Arc<Self>) -> Result<()> {
        let (me, now) = (self.clone(), self.shared.now());
        let needed = blocking(move || {
            me.with_db(|db| {
                let missing = "SELECT EXISTS(SELECT 1 FROM kernel__member WHERE user NOT IN(SELECT user FROM _client_person))";
                let missing: bool = db.device.conn().query_row(missing, [], |r| r.get(0)).map_err(Error::internal)?;
                let asked = db.note("names_asked")?.and_then(|t| t.parse::<i64>().ok());
                Ok(missing || asked.is_none_or(|t| (now - t).abs() > NAMES_KEPT))
            })
        })
        .await?;
        if !needed {
            return Ok(());
        }
        let all: Vec<Person> = timeout(ASK_NAMES, self.call_kernel("kernel.members", serde_json::json!({}))).await.map_err(Error::internal)??;
        let me = self.clone();
        let changed = blocking(move || {
            me.with_db(|db| {
                let tx = db.device.conn().unchecked_transaction().map_err(Error::internal)?;
                let mut changed = 0;
                for p in &all {
                    let q = "INSERT INTO _client_person VALUES(?1, ?2, ?3) ON CONFLICT DO UPDATE SET name = excluded.name, disabled = excluded.disabled WHERE (name, disabled) <> (excluded.name, excluded.disabled)";
                    changed += tx.execute(q, (p.user.to_string(), &p.name, p.disabled)).map_err(Error::internal)?;
                }
                db.set_note("names_asked", &now.to_string())?;
                tx.commit().map_err(Error::internal)?;
                Ok(changed > 0)
            })
        })
        .await?;
        if changed {
            self.tell(&BTreeSet::from(["kernel__member".to_string()]));
        }
        Ok(())
    }

    fn has_more(&self) -> bool {
        let s = self.state.borrow();
        s.unsent && s.waiting.is_empty()
    }
    fn receive(&self, s: Synced, lost: Option<Id<()>>) -> Result<Step> {
        let bytes = s.reply.len() as u64;
        let (step, changed, unsent, rows, first, waiting) = self.with_db(|db| {
            db.take_changed();
            let old = db.before()?;
            let before = db.written.load(Relaxed);
            let (step, report) = match db.device.receive(&s.reply).map_err(problem)? {
                Outcome::Done(r) => (Step::Done, r),
                Outcome::More(r) => (Step::More, r),
                Outcome::Repeat => (Step::Repeat, Report::default()),
            };
            let mut changed = db.take_changed();
            changed.extend(report.changed);
            let first = db.note("complete")?.is_none();
            if first && matches!(step, Step::Done) {
                db.set_note("complete", "1")?;
            }
            for r in self.refusals(&report.refused) {
                let row = old.as_ref().map(|old| self.all_rows(old).screen_row(&r.at)).transpose()?.flatten().map(|r| r.to_string());
                let key = serde_json::to_string(&r.at.key).map_err(Error::internal)?;
                let q = "INSERT INTO _client_refused(tbl, key, code, message, at, row) VALUES(?1, ?2, ?3, ?4, ?5, ?6)";
                db.device.conn().execute(q, (r.at.table, key, r.code, r.message, r.time, row)).map_err(Error::internal)?;
            }
            let waiting: Vec<_> = report.waiting.iter().map(|w| (w.table.clone(), reason(w.reason))).collect();
            Ok((step, changed, db.device.has_unsent().map_err(Error::internal)?, db.written.load(Relaxed) - before, first, waiting))
        })?;
        // Only now is it sure that it was our server.
        self.shared.heard(self.home.id, s.server_time, lost);
        self.count_refused()?;
        if changed.contains("kernel__space") {
            self.check_spaces()?;
        }
        self.files_changed(&changed);
        self.set_state(|s| {
            s.unsent = unsent;
            if !matches!(step, Step::Repeat) {
                s.waiting = waiting;
            }
            let so_far = s.download.unwrap_or_default();
            s.download = matches!(step, Step::More).then_some(Download { first, bytes: so_far.bytes + bytes, rows: so_far.rows + rows });
        });
        self.tell(&changed);
        Ok(step)
    }
    /// One for each row. If a new row is refused, so is its place in a space, but that is no news.
    fn refusals(&self, all: &[Refused]) -> Vec<RefusedEdit> {
        let mut found: Vec<RefusedEdit> = vec![];
        for r in all {
            let (at, code, message) = match r.table.strip_suffix("__space").filter(|t| self.shared.tables.get(t).is_ok_and(|t| t.spaces)) {
                Some(t) => (RowAt { table: t.into(), key: r.id[..1].to_vec() }, &r.code, &r.message),
                None => (RowAt { table: r.table.clone(), key: r.id.clone() }, &r.code, &r.message),
            };
            let same = found.iter().position(|f| f.at == at);
            // Without a code, it was not a plugin but the rules of the table that did not allow it.
            let (code, message) = match &**code {
                "" if same.is_some() => continue,
                "" => ("forbidden".to_string(), "You may not change this entry like this.".to_string()),
                code => (code.to_string(), message.clone()),
            };
            match same {
                Some(i) if found[i].code == "forbidden" => (found[i].code, found[i].message) = (code, message),
                Some(_) => {}
                None => found.push(RefusedEdit { id: 0, at, code, message, time: self.shared.now(), row: None }),
            }
        }
        found
    }
    pub fn count_refused(&self) -> Result<()> {
        let n = self.with_db(|db| db.device.conn().query_row("SELECT count(*) FROM _client_refused", [], |r| r.get(0)).map_err(Error::internal))?;
        self.set_state(|s| s.refused = n);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_grow_and_then_stay() {
        let first = Duration::from_secs(5);
        for (failures, most) in [(1, 5), (2, 10), (3, 20), (6, 160), (7, 300), (1000, 300)] {
            for _ in 0..50 {
                let p = pause(first, failures).as_secs_f64();
                assert!(p <= most as f64 && p >= most as f64 * 0.74, "{failures}: {p}");
            }
        }
    }
}
