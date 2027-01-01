//! Runs jobs, events, schedules and workers.
use crate::{Kernel, router::text};
use futures_util::FutureExt;
use std::{
    collections::HashMap,
    future::Future,
    panic::AssertUnwindSafe,
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicU64, Ordering::Relaxed},
    },
    time::Duration,
};
use tokio::{
    sync::{Notify, watch},
    task::{JoinHandle, JoinSet},
    time::Instant,
};
use tracing::Instrument;
use twodb_sdk::{
    Error, Id, Principal, Scope, WorkspaceId,
    runtime::{Context, JobHandler, WorkerHandler},
};
use twodb_workspace::{
    Workspace,
    jobs::{Claimed, EVENT, Outcome, now_ms},
};

/// How long running jobs may go on when the server stops.
const LAST_CHANCE: Duration = Duration::from_secs(20);
const HOUR: Duration = Duration::from_secs(60 * 60);
/// The clock of the computer may change, so nobody sleeps longer.
const LONGEST_SLEEP: i64 = 60_000;
const FIRST_PAUSE: Duration = Duration::from_secs(1);
const LONGEST_PAUSE: Duration = Duration::from_secs(5 * 60);

pub(crate) struct JobEntry {
    pub handler: JobHandler,
    /// The plugin does not use spaces.
    pub ignore_spaces: bool,
}
pub(crate) struct WorkerEntry {
    pub plugin: &'static str,
    pub handler: WorkerHandler,
}

type WorkerKey = (WorkspaceId, &'static str, &'static str);
#[derive(Default)]
pub(crate) struct Running {
    restart: Mutex<HashMap<WorkerKey, Arc<Notify>>>,
    /// When each workspace had its last turn.
    turns: Mutex<HashMap<WorkspaceId, u64>>,
    turn: AtomicU64,
}
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Clone, Copy, PartialEq, PartialOrd)]
enum Stage {
    Work,
    /// Nothing new is started.
    Stopping,
    /// What still runs is dropped.
    Stop,
}

impl Kernel {
    /// Milliseconds since 1970, including the test clock offset.
    pub fn now(&self) -> i64 {
        now_ms() + self.time_moved.load(Relaxed)
    }
    #[doc(hidden)]
    pub fn move_time(&self, by: Duration) {
        self.time_moved.fetch_add(by.as_millis() as i64, Relaxed);
    }

    /// Does all work in the background: jobs, events, schedules, workers, and a [clean-up](Self::clean_up)
    /// every hour. **Without it, none of these run.** Call it once. It ends some time after `stop`: running
    /// jobs have 20 seconds to finish, and are otherwise done again at the next start.
    pub async fn run(&self, stop: impl Future<Output = ()>) {
        let (stage, _) = watch::channel(Stage::Work);
        let mut runners = JoinSet::new();
        for _ in 0..self.jobs_at_once {
            runners.spawn(self.clone().run_jobs(stage.subscribe()));
        }
        let (k, w) = (self.clone(), self.clone());
        let clean_up = tokio::spawn(async move {
            loop {
                k.clean_up().await;
                tokio::time::sleep(HOUR).await;
            }
        });
        let workers = tokio::spawn(async move { w.run_workers().await });
        stop.await;
        let _ = stage.send(Stage::Stopping);
        // Dropping the task drops the workers too.
        workers.abort();
        clean_up.abort();
        let _ = workers.await;
        let all = async { while runners.join_next().await.is_some() {} };
        if tokio::time::timeout(LAST_CHANCE, all).await.is_err() {
            let _ = stage.send(Stage::Stop);
            while runners.join_next().await.is_some() {}
        }
    }

    /// Runs all jobs that are due, one after the other, and those they start. For tests. Gives back the
    /// name of each and its error.
    #[doc(hidden)]
    pub async fn run_due_jobs(&self) -> Vec<(String, Option<String>)> {
        let mut done = vec![];
        let (_keep, stage) = watch::channel(Stage::Work);
        for id in self.workspaces.list() {
            let Ok(w) = self.workspaces.get(id) else { continue };
            while let Some(job) = w.claim_job(self.now()).await.expect("the next job").0 {
                let recorded = job.plugin == crate::RECORDER;
                let name = job.name.clone();
                let outcome = self.run_job(&w, job, stage.clone()).await;
                if !recorded {
                    done.push((name, outcome));
                }
            }
        }
        done
    }

    async fn run_jobs(self, mut stage: watch::Receiver<Stage>) {
        let waker = self.workspaces.waker();
        // They mostly wait for a model, so any number of them works beside the other jobs.
        let mut agents = JoinSet::new();
        while *stage.borrow() == Stage::Work {
            let now = self.now();
            let turns = lock(&self.running.turns).clone();
            let Some(id) = waker.take(now, |w| turns.get(&w).copied().unwrap_or(0)) else {
                let wait = waker.next().map_or(LONGEST_SLEEP, |t| (t - now).clamp(1, LONGEST_SLEEP));
                tokio::select! {
                    _ = waker.changed.notified() => {}
                    _ = tokio::time::sleep(Duration::from_millis(wait as u64)) => {}
                    _ = stage.changed() => {}
                }
                continue;
            };
            let Ok(w) = self.workspaces.get(id) else {
                lock(&self.running.turns).remove(&id);
                continue; // deleted
            };
            lock(&self.running.turns).insert(id, self.running.turn.fetch_add(1, Relaxed) + 1);
            match w.claim_job(now).await {
                Ok((job, next)) => {
                    // Before the job, so that another runner can take the next one.
                    if let Some(next) = next {
                        waker.wake(id, next);
                    }
                    while agents.try_join_next().is_some() {}
                    if let Some(job) = job {
                        if self.jobs.get(&(job.kind.clone(), job.plugin.clone(), job.name.clone())).is_some_and(|e| e.handler.agent) {
                            let (kernel, stage) = (self.clone(), stage.clone());
                            agents.spawn(async move { kernel.run_job(&w, job, stage).await });
                        } else {
                            self.run_job(&w, job, stage.clone()).await;
                        }
                    }
                }
                Err(e) if e.code == "workspace.not_found" => {}
                Err(e) => {
                    tracing::error!(workspace = %id, detail = e.detail, "cannot look for jobs: {e}");
                    waker.wake(id, now + LONGEST_SLEEP);
                }
            }
        }
        while agents.join_next().await.is_some() {}
    }

    /// Gives back what went wrong.
    async fn run_job(&self, w: &Workspace, job: Claimed, mut stage: watch::Receiver<Stage>) -> Option<String> {
        let (id, name, plugin) = (job.id, job.name.clone(), job.plugin.clone());
        let deleting = job.kind == EVENT && name == <twodb_sdk::kernel::SpaceDeleting as twodb_sdk::Event>::NAME;
        let span = tracing::info_span!("job", name, plugin, workspace = %w.id(), trace = %job.trace);
        let outcome = async {
            let work = AssertUnwindSafe(self.do_job(w, job)).catch_unwind();
            let outcome = tokio::select! {
                r = work => r.unwrap_or_else(|panic| Outcome::Failed(format!("it crashed: {}", text(&*panic)))),
                _ = stage.wait_for(|s| *s == Stage::Stop) => Outcome::Back,
            };
            match &outcome {
                Outcome::Failed(e) => tracing::warn!("failed: {e}"),
                Outcome::GiveUp(e) => tracing::error!("given up: {e}"),
                Outcome::Done | Outcome::Back => {}
            }
            outcome
        }
        .instrument(span)
        .await;
        let error = match &outcome {
            Outcome::Failed(e) | Outcome::GiveUp(e) => Some(e.clone()),
            _ => None,
        };
        let done = async {
            w.finish_job(id, outcome, self.now()).await?;
            if deleting { w.finish_deleting().await } else { Ok(()) }
        };
        match done.await {
            Err(e) if e.code != "workspace.not_found" => tracing::error!(workspace = %w.id(), job = name, detail = e.detail, "cannot save what became of a job: {e}"),
            _ => {}
        }
        error
    }

    async fn do_job(&self, w: &Workspace, job: Claimed) -> Outcome {
        let is_event = job.kind == EVENT;
        let Some(entry) = self.jobs.get(&(job.kind, job.plugin, job.name)) else {
            // Nobody listens any more, but a job was meant to be done.
            return if is_event { Outcome::Done } else { Outcome::GiveUp("the plugin does not have this job any more".into()) };
        };
        let failed = |e: Error| Outcome::Failed(match e.detail {
            Some(detail) => format!("{}: {detail}", e.code),
            None => e.to_string(),
        });
        let (mut user, spaces) = (job.user, job.spaces);
        let spaces = match w.check(user, &spaces, false).await {
            Ok(s) => s,
            // Not a member any more. A job is done with somebody's rights; an event only tells.
            Err(e) if e.code == "workspace.not_found" && user.is_some() && !is_event => {
                return Outcome::GiveUp("user_inactive: the user is not a member any more".into());
            }
            Err(e) if e.code == "workspace.not_found" && user.is_some() => {
                user = None;
                match w.check(None, &spaces, false).await {
                    Ok(s) => s,
                    Err(e) => return failed(e),
                }
            }
            Err(e) => return failed(e),
        };
        let scope = Scope { workspace: w.id(), user, spaces, trace: job.trace };
        let caller = self.plugins.iter().find(|p| **p == job.caller).map_or(Principal::System, |p| Principal::Plugin(p));
        let context = Context { ignore_spaces: entry.ignore_spaces, job: Some(job.id), about: job.about.map(Into::into), ..self.context(caller, scope) };
        let work = match (entry.handler.run)(context, &job.payload) {
            Ok(work) => work,
            Err(e) => return Outcome::GiveUp(e.0),
        };
        match tokio::time::timeout(Duration::from_secs(entry.handler.minutes as u64 * 60), work).await {
            Ok(Ok(())) => Outcome::Done,
            Ok(Err(e)) => failed(e),
            Err(_) => Outcome::Failed(format!("it took longer than {} minutes", entry.handler.minutes)),
        }
    }

    pub(crate) fn wake_worker(&self, w: WorkspaceId, plugin: &str, name: &str) {
        if !self.workers.iter().any(|e| e.plugin == plugin && e.handler.name == name) {
            tracing::error!("{plugin} has no worker {name:?}");
        }
        for (key, restart) in lock(&self.running.restart).iter() {
            if key.0 == w && key.1 == plugin && key.2 == name {
                restart.notify_one();
            }
        }
    }

    /// Starts the workers of new workspaces and stops those of deleted ones.
    async fn run_workers(&self) {
        /// Stops the task when it is dropped.
        struct Task(JoinHandle<()>);
        impl Drop for Task {
            fn drop(&mut self) {
                self.0.abort();
            }
        }
        if self.workers.is_empty() {
            return;
        }
        let mut tasks: HashMap<(WorkspaceId, usize), Task> = HashMap::new();
        loop {
            let list = self.workspaces.list();
            let runs = |i: usize, w: WorkspaceId| !self.workspaces.is_plugin_off(self.workers[i].plugin) && self.workspaces.broken_plugin(w, self.workers[i].plugin).is_none();
            tasks.retain(|(w, i), _| list.contains(w) && runs(*i, *w));
            lock(&self.running.restart).retain(|k, _| list.contains(&k.0));
            for w in list {
                for i in (0..self.workers.len()).filter(|i| runs(*i, w)) {
                    tasks.entry((w, i)).or_insert_with(|| {
                        let e = &self.workers[i];
                        let restart = lock(&self.running.restart).entry((w, e.plugin, e.handler.name)).or_default().clone();
                        Task(tokio::spawn(self.clone().run_worker(w, i, restart)))
                    });
                }
            }
            self.workspaces.waker().list_changed.notified().await;
        }
    }

    async fn run_worker(self, w: WorkspaceId, i: usize, restart: Arc<Notify>) {
        let e = &self.workers[i];
        let mut pause = FIRST_PAUSE;
        loop {
            let scope = Scope { workspace: w, user: None, spaces: vec![], trace: Id::new() };
            let span = tracing::info_span!("worker", name = e.handler.name, plugin = e.plugin, workspace = %w);
            let context = self.context(Principal::System, scope);
            let started = Instant::now();
            // The call itself may crash too, not only the future.
            let work = async { (e.handler.run)(context).await };
            let result = tokio::select! {
                r = AssertUnwindSafe(work).catch_unwind().instrument(span.clone()) => r,
                _ = restart.notified() => { pause = FIRST_PAUSE; continue }
            };
            let why = match result {
                Ok(Ok(())) => {
                    restart.notified().await;
                    pause = FIRST_PAUSE;
                    continue;
                }
                Ok(Err(e)) => format!("{e} {}", e.detail.as_deref().unwrap_or_default()),
                Err(panic) => format!("it crashed: {}", text(&*panic)),
            };
            if started.elapsed() > LONGEST_PAUSE {
                pause = FIRST_PAUSE; // it did work for a while
            }
            span.in_scope(|| tracing::warn!("starts again in {} seconds: {why}", pause.as_secs()));
            tokio::select! {
                _ = tokio::time::sleep(pause) => pause = (pause * 2).min(LONGEST_PAUSE),
                _ = restart.notified() => pause = FIRST_PAUSE,
            }
        }
    }
}
