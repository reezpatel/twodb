//! Jobs that members and plugins of the hub start on this machine, see the plugin `dispatch`. The worker keeps a connection open and gets them
//! there. The holder runs them, as it does all others.
use super::{Worker, runs::Runs};
use base64::{Engine, prelude::BASE64_STANDARD};
use dispatch_api::{Job, JobState, Load, Order, Report, TellLoad, Work};
use std::{
    collections::HashMap,
    fs,
    io::{self, Write},
    path::PathBuf,
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, SystemTime},
};
use tokio::{sync::mpsc, time::{Instant, sleep, sleep_until, timeout}};
use tokio_util::sync::CancellationToken;
use twodb_client::{Workspace, contract::{Error, Id}};
use twodb_holder::{Piece, State};
use worker_api::{StartJob, WorkerError};

/// The hub says something at least every 20 seconds.
const SILENCE: Duration = Duration::from_secs(60);
const LOAD: Duration = Duration::from_secs(30);
const LONGEST_PAUSE: Duration = Duration::from_secs(30);
/// Output that comes in a short time is sent together.
const GATHER: Duration = Duration::from_millis(200);
const MOST_AT_ONCE: usize = 256 * 1024;
/// As long as the hub could ask for a job again.
const NOTES_KEPT: Duration = Duration::from_secs(30 * 24 * 3600);

/// What was started here, one file for each job. It is written **before** the start, so whatever happens, nothing is started twice.
#[derive(Clone)]
struct Notes(PathBuf);
impl Notes {
    fn open(folder: PathBuf) -> io::Result<Notes> {
        fs::create_dir_all(&folder)?;
        for f in fs::read_dir(&folder)?.flatten() {
            let old = f.metadata().and_then(|m| m.modified()).is_ok_and(|t| SystemTime::now().duration_since(t).is_ok_and(|d| d > NOTES_KEPT));
            if old {
                fs::remove_file(f.path())?;
            }
        }
        Ok(Notes(folder))
    }
    /// How many inputs it got. `None`: it was never started.
    fn read(&self, id: Id<Job>) -> io::Result<Option<i64>> {
        match fs::read_to_string(self.0.join(id.to_string())) {
            Ok(t) => Ok(Some(t.trim().parse().unwrap_or(i64::MAX))),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        }
    }
    fn write(&self, id: Id<Job>, inputs: i64) -> io::Result<()> {
        let (path, part) = (self.0.join(id.to_string()), self.0.join(format!("{id}.new")));
        let mut f = fs::File::create(&part)?;
        f.write_all(inputs.to_string().as_bytes())?;
        f.sync_all()?;
        fs::rename(part, path)?;
        fs::File::open(&self.0)?.sync_all()
    }
}

enum Told {
    Input { n: i64, text: String, end: bool },
    Stop,
}
/// Jobs that this program takes care of now.
type Now = Arc<Mutex<HashMap<Id<Job>, mpsc::UnboundedSender<Told>>>>;

pub(super) async fn run(w: Worker, folder: PathBuf) {
    let notes = match Notes::open(folder) {
        Ok(n) => n,
        // Without it a job could be started twice, so none is taken.
        Err(e) => return tracing::error!("no jobs are taken from the hub, as the folder for them cannot be used: {e}"),
    };
    let hub = &w.0.together.hub;
    let mut changes = hub.shared();
    let (now, mut pause) = (Now::default(), Duration::from_secs(1));
    loop {
        changes.borrow_and_update();
        let began = Instant::now();
        let wait = match hub.workspace() {
            None => None,
            Some(hub) => {
                let e = tokio::select! {
                    _ = w.0.stop.cancelled() => return,
                    e = connected(&w, &notes, &now, &hub) => e,
                };
                pause = if began.elapsed() > SILENCE { Duration::from_secs(1) } else { (pause * 2).min(LONGEST_PAUSE) };
                match &*e.code {
                    // It was signed in by a version that knew nothing of jobs, or has just been.
                    "key.limited" | "forbidden" | "method.not_found" => tracing::debug!(code = %e.code, "the hub gives no jobs to this worker"),
                    c if c.starts_with("server.") => {}
                    c => tracing::warn!(code = c, "the connection for jobs ended: {e}"),
                }
                Some(pause)
            }
        };
        tokio::select! {
            _ = w.0.stop.cancelled() => return,
            _ = async { match wait { Some(d) => sleep(d).await, None => std::future::pending().await } } => {}
            // It was signed in or out.
            more = changes.changed(), if wait.is_none() => if more.is_err() { return },
        }
    }
}

/// Until the connection ends, and why.
async fn connected(w: &Worker, notes: &Notes, now: &Now, hub: &Workspace) -> Error {
    let mut orders = match hub.stream(Work {}).await {
        Ok(o) => o,
        Err(e) => return e,
    };
    let mut load = Instant::now();
    loop {
        let next = tokio::select! {
            next = timeout(SILENCE, orders.next()) => next,
            _ = sleep_until(load) => {
                load = Instant::now() + LOAD;
                let hub = hub.clone();
                // It must not hold up the jobs.
                w.0.calls.spawn(async move {
                    if let Ok(l) = tokio::task::spawn_blocking(measure).await {
                        let _ = timeout(LOAD, hub.call(TellLoad { load: l })).await;
                    }
                });
                continue;
            }
        };
        match next {
            Err(_) => return Error::new("server.silent", "The hub says nothing any more."),
            Ok(None) => return Error::new("server.ended", "The hub ended the connection."),
            Ok(Some(Err(e))) => return e,
            Ok(Some(Ok(o))) => order(w, notes, now, hub, o),
        }
    }
}
fn order(w: &Worker, notes: &Notes, now: &Now, hub: &Workspace, o: Order) {
    let mut all = now.lock().unwrap_or_else(PoisonError::into_inner);
    match o {
        Order::Still => {}
        Order::Input { id, n, text, end } => drop(all.get(&id).map(|j| j.send(Told::Input { n, text, end }))),
        Order::Stop { id } => drop(all.get(&id).map(|j| j.send(Told::Stop))),
        // After a new connection all come again. Those that are taken care of go on by themselves.
        Order::Job { id, .. } if all.contains_key(&id) => {}
        Order::Job { id, command, title, folder, env, have, late } => {
            tracing::debug!(job = %id, "a job of the hub");
            let (to, told) = mpsc::unbounded_channel();
            all.insert(id, to);
            let folder = if folder.is_empty() { std::env::var("HOME").unwrap_or_else(|_| "/".into()) } else { folder };
            let new = New { start: StartJob { session: None, folder, command, title: Some(title) }, env: env.into_iter().collect(), late };
            let one = One { id, runs: w.0.runs.clone(), notes: notes.clone(), hub: hub.clone(), stop: w.0.stop.clone() };
            let (now, w) = (now.clone(), w.clone());
            w.0.calls.clone().spawn(async move {
                let stop = one.stop.clone();
                tokio::select! {
                    // The job itself goes on, and the next worker takes care of it.
                    _ = stop.cancelled() => {}
                    done = one.take_care(&w, new, have, told) => if let Err(e) = done {
                        tracing::warn!(job = %id, "nobody follows this job any more, until the next connection to the hub: {e}");
                    }
                }
                now.lock().unwrap_or_else(PoisonError::into_inner).remove(&id);
            });
        }
    }
}

struct New {
    start: StartJob,
    env: Vec<(String, String)>,
    late: bool,
}
struct One {
    id: Id<Job>,
    runs: Runs,
    notes: Notes,
    hub: Workspace,
    stop: CancellationToken,
}
impl One {
    async fn take_care(&self, w: &Worker, mut new: New, have: i64, told: mpsc::UnboundedReceiver<Told>) -> Result<(), String> {
        let id = self.id.to_string();
        let inputs = match self.notes.read(self.id).map_err(|e| e.to_string())? {
            Some(n) => {
                // Started once. Whether it is still there is known only by the holder.
                match self.runs.get(&id).await {
                    Ok(_) => n,
                    Err(WorkerError::Missing { .. }) => return self.tell(have, &[], Some(JobState::Lost)).await.map(drop),
                    Err(e) => return Err(format!("{e:?}")),
                }
            }
            None if new.late => return self.tell(have, &[], Some(JobState::Expired)).await.map(drop),
            None => {
                self.notes.write(self.id, 0).map_err(|e| e.to_string())?;
                let env: Vec<_> = new.env.iter().map(|(k, v)| (&**k, &**v)).collect();
                let started = match w.known(&mut new.start.folder, None) {
                    Ok(()) => self.runs.job_as(id.clone(), new.start, &env).await.map(drop),
                    Err(e) => Err(e),
                };
                tracing::debug!(job = id, ok = started.is_ok(), "it was given to the holder");
                if let Err(e) = started {
                    // It may have been started although the answer was lost.
                    if let Err(WorkerError::Missing { .. }) = self.runs.get(&id).await {
                        let why = match e {
                            WorkerError::Wrong { why } => why,
                            WorkerError::PathWrong { path, why } => format!("{path}: {why}"),
                            e => format!("{e:?}"),
                        };
                        return self.tell(have, &[], Some(JobState::Refused { why })).await.map(drop);
                    }
                }
                0
            }
        };
        let over = CancellationToken::new();
        let done = tokio::select! {
            done = self.follow(have) => done,
            _ = self.listen(told, inputs, &over) => unreachable!("it waits for ever"),
        };
        done?;
        // The hub has all of it now. The note stays.
        let _ = self.runs.remove(&id).await;
        Ok(())
    }

    async fn listen(&self, mut told: mpsc::UnboundedReceiver<Told>, mut had: i64, over: &CancellationToken) {
        let id = self.id.to_string();
        while let Some(t) = told.recv().await {
            match t {
                Told::Stop => {
                    let (runs, id, over) = (self.runs.clone(), id.clone(), over.clone());
                    tokio::spawn(async move {
                        if let Err(e) = runs.stop(&id).await {
                            tracing::warn!(job = id, "it could not be stopped: {e:?}");
                        }
                        over.cancel();
                    });
                }
                Told::Input { n, .. } if n <= had => {}
                Told::Input { n, text, end } => {
                    // Noted first: rather lost than given twice, if the worker is killed in between.
                    if let Err(e) = self.notes.write(self.id, n) {
                        tracing::warn!(job = id, "input is not passed on: {e}");
                        continue;
                    }
                    had = n;
                    // It is refused as long as the program has not read what came before.
                    while !over.is_cancelled() && self.runs.write(&id, &text, end).await.is_err() {
                        sleep(Duration::from_millis(500)).await;
                    }
                }
            }
        }
        std::future::pending().await
    }

    /// Passes on all output from this place until it is over.
    async fn follow(&self, have: i64) -> Result<(), String> {
        let mut at = have;
        self.tell(at, &[], Some(JobState::Running)).await?;
        let mut pieces = self.runs.pieces(&self.id.to_string(), have.max(0) as u64);
        let mut waiting: Vec<u8> = vec![];
        let mut send = None;
        loop {
            let next = tokio::select! {
                p = pieces.next(), if waiting.len() < MOST_AT_ONCE => Some(p.map_err(|e| format!("{e:?}"))?),
                _ = async { match send { Some(t) => sleep_until(t).await, None => std::future::pending().await } } => None,
            };
            let over = match next {
                Some(Some(Piece::Output { at: from, data })) => {
                    // Some of it is not kept any more.
                    if from as i64 != at + waiting.len() as i64 {
                        self.pass(at, &waiting).await?;
                        waiting.clear();
                        at = from as i64;
                    }
                    waiting.extend(data);
                    send.get_or_insert_with(|| Instant::now() + GATHER);
                    continue;
                }
                Some(Some(Piece::Size(_))) => continue,
                Some(Some(Piece::Over { state })) => Some(match state {
                    State::Ended { code, .. } => JobState::Ended { code },
                    _ => JobState::Lost,
                }),
                Some(None) => Some(JobState::Lost),
                None => None,
            };
            self.pass(at, &waiting).await?;
            at += waiting.len() as i64;
            waiting.clear();
            send = None;
            if over.is_some() {
                return self.tell(at, &[], over).await.map(drop);
            }
        }
    }
    async fn pass(&self, mut at: i64, data: &[u8]) -> Result<(), String> {
        for part in data.chunks(MOST_AT_ONCE) {
            self.tell(at, part, None).await?;
            at += part.len() as i64;
        }
        Ok(())
    }
    /// Tries again until the hub has it.
    async fn tell(&self, at: i64, data: &[u8], state: Option<JobState>) -> Result<i64, String> {
        let report = Report { id: self.id, at, data: BASE64_STANDARD.encode(data), state };
        let mut pause = Duration::from_millis(500);
        loop {
            match timeout(SILENCE, self.hub.call(report.clone())).await {
                Ok(Ok(have)) => return Ok(have),
                // These do not get better by themselves.
                Ok(Err(e)) if ["not_found", "forbidden", "key.", "dispatch.", "workspace."].iter().any(|c| e.code.starts_with(c)) => return Err(format!("{e} ({})", e.code)),
                _ => sleep(pause).await,
            }
            pause = (pause * 2).min(LONGEST_PAUSE);
        }
    }
}

fn measure() -> Load {
    let mut s = sysinfo::System::new();
    s.refresh_memory();
    let disk = rustix::fs::statvfs(std::env::var("HOME").as_deref().unwrap_or("/")).ok();
    let disk = disk.map_or((0, 0), |d| (d.f_blocks * d.f_frsize, d.f_bavail * d.f_frsize));
    Load {
        cpus: std::thread::available_parallelism().map_or(1, |n| n.get() as u32), busy: sysinfo::System::load_average().one, memory: s.total_memory() as i64, memory_used: s.used_memory() as i64,
        disk: disk.0 as i64, disk_used: disk.0.saturating_sub(disk.1) as i64,
    }
}
