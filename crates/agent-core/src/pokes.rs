//! Wakes the agent later. Each open session has a keeper: a task that looks at the times and conditions of its pokes, and
//! gives the first one that is due as soon as the agent is free.
use crate::agent::calls::{cut, is_open};
use crate::agent::{Inner, Task, lock};
use crate::{Checked, Conditions, Error, Item, Origin, Part, Poke, Result, When, due, new_id};
use futures_util::{FutureExt, StreamExt, future::BoxFuture, stream::FuturesUnordered};
use std::{collections::HashMap, panic::AssertUnwindSafe, sync::Arc, time::Duration};
use tokio_util::sync::CancellationToken;

/// After an error of the store, or while messages of the user wait.
const LOOK_AGAIN: i64 = 5_000;
const GRACE: Duration = Duration::from_secs(5);
const LONGEST_OUTPUT: usize = 10_000;

#[derive(Default)]
pub(crate) struct Pokes {
    /// `None`: not read yet, or nobody knows what became of the last change.
    list: Option<Vec<Poke>>,
    /// The user stopped the agent. New pokes are paused too.
    pub held: bool,
}
impl Pokes {
    pub fn put(&mut self, list: Vec<Poke>, held: Option<bool>) {
        self.list = Some(list);
        self.held = held.unwrap_or(self.held);
    }
}

/// When something has to be done for it. `None`: never by itself.
pub(crate) fn time(p: &Poke) -> Option<i64> {
    if p.paused { None } else { p.next.or(p.due.as_ref().map(|_| p.created)) }
}
fn is_due(p: &Poke, now: i64) -> bool {
    let by_time = matches!(p.when, When::Now | When::After { .. } | When::Cron { .. }) && p.next.is_some_and(|t| t <= now);
    !p.paused && (p.due.is_some() || by_time)
}
/// Marks it as due at `at`.
fn mark(p: &mut Poke, at: i64, output: String) {
    // One that is due at `until` or later is one whose command never succeeded.
    p.next = Some(match p.when {
        When::Command { until, .. } => at.min(until - 1),
        _ => at,
    });
    p.due = Some(cut(output, LONGEST_OUTPUT));
}
fn never_happened(p: &Poke) -> bool {
    matches!(p.when, When::Command { until, .. } if p.next.is_some_and(|t| t >= until))
}

/// What the agent gets.
fn text(p: &Poke) -> String {
    if p.id.starts_with(crate::subagents::POKE) {
        return p.prompt.clone();
    }
    let mut t = format!("[Poke {} of {}]\n{}", p.done + 1, p.times, p.prompt);
    let output = p.due.as_deref().unwrap_or_default().trim_end();
    if never_happened(p) {
        t.push_str("\n\nWhat this poke waited for did not happen in time: its command never ended with 0.");
    } else if !output.is_empty() {
        t.push_str(&format!("\n\nThe end of the output:\n{output}"));
    }
    t
}
/// The list for the model.
pub(crate) fn told(all: &[Poke]) -> String {
    if all.is_empty() {
        return "There are no pokes.".into();
    }
    let at = |ms: i64| chrono::DateTime::from_timestamp_millis(ms).map(|t| t.format("%Y-%m-%d %H:%M:%S UTC").to_string()).unwrap_or_default();
    let one = |p: &Poke| {
        let when = match &p.when {
            _ if p.due.is_some() => "due now".into(),
            When::Now => "once the turn is over".into(),
            When::After { .. } => at(p.next.unwrap_or_default()),
            When::Cron { cron, zone } => format!("`{cron}` {zone}, next at {}", at(p.next.unwrap_or_default())),
            When::Job { job } => format!("when job {job} ends"),
            When::Command { command, every, until } => format!("when `{command}` ends with 0, every {} s until {}", every / 1000, at(*until)),
        };
        let paused = if p.paused { ", paused" } else { "" };
        format!("- {}: {when}, came {} of {} times{paused}: {}", p.id, p.done, p.times, cut(p.prompt.clone(), 200))
    };
    all.iter().map(one).collect::<Vec<_>>().join("\n")
}

/// A condition that is being looked at.
type Check = BoxFuture<'static, (String, Option<Checked>)>;
#[derive(Default)]
struct Keeper {
    checks: FuturesUnordered<Check>,
    /// The same ones, by poke. One is only taken out when its check is really over, so none runs twice at once.
    running: HashMap<String, CancellationToken>,
}

pub(crate) fn keep(a: &Arc<Inner>) {
    // Not `a` itself: it must be possible to drop the session.
    let (weak, look, closed, clock) = (Arc::downgrade(a), a.look.clone(), a.closed.clone(), a.parts().clock.clone());
    tokio::spawn(async move {
        let mut k = Keeper::default();
        loop {
            let next = match weak.upgrade() {
                Some(a) => k.look(&a).await.unwrap_or_else(|e| {
                    tracing::warn!(session = a.id, "The pokes could not be looked at: {e}");
                    Some(a.now() + LOOK_AGAIN)
                }),
                None => break,
            };
            let time = async {
                match next {
                    Some(at) => clock.until(at).await,
                    None => std::future::pending().await,
                }
            };
            tokio::select! {
                biased;
                _ = closed.cancelled() => break,
                Some((id, out)) = k.checks.next() => {
                    let Some(a) = weak.upgrade() else { break };
                    if !k.checked(&a, id, out).await {
                        let at = a.now() + LOOK_AGAIN;
                        drop(a);
                        tokio::select! { _ = closed.cancelled() => break, _ = clock.until(at) => {} }
                    }
                }
                _ = look.notified() => {}
                _ = time => {}
            }
        }
        k.running.values().for_each(CancellationToken::cancel);
        let _ = tokio::time::timeout(GRACE, k.checks.collect::<Vec<_>>()).await;
    });
}

impl Keeper {
    /// Does what can be done now. Gives the time of the next look.
    async fn look(&mut self, a: &Arc<Inner>) -> Result<Option<i64>> {
        let all = a.list_pokes().await?;
        let now = a.now();
        for (id, cancel) in &self.running {
            if !all.iter().any(|p| p.id == *id && !p.paused && p.due.is_none()) {
                cancel.cancel();
            }
        }
        let mut next: Option<i64> = None;
        let mut soonest = |t: i64| next = Some(next.map_or(t, |n| n.min(t)));
        for p in all.iter().filter(|p| !p.paused && p.due.is_none()) {
            match &p.when {
                When::Command { until, .. } if now >= *until => {
                    self.running.get(&p.id).inspect(|c| c.cancel());
                    let (id, until) = (p.id.clone(), *until);
                    a.change(&id, |p| {
                        p.next = Some(until);
                        p.due = Some(String::new());
                    })
                    .await?;
                    // Changing it wakes the keeper.
                }
                When::Command { command, until, .. } => {
                    soonest(*until);
                    match p.next {
                        Some(t) if t > now => soonest(t),
                        _ => self.check(a, p, command, true),
                    }
                }
                When::Job { job } => self.check(a, p, job, false),
                _ => {
                    if let Some(t) = p.next.filter(|t| *t > now) {
                        soonest(t);
                    }
                }
            }
        }
        if all.iter().any(|p| is_due(p, now)) && a.give_next().await? {
            soonest(now + LOOK_AGAIN);
        }
        Ok(next)
    }
    fn check(&mut self, a: &Arc<Inner>, p: &Poke, what: &str, command: bool) {
        let Some(c) = a.parts().conditions.clone().filter(|_| !self.running.contains_key(&p.id)) else { return };
        let (cancel, session, id, what) = (CancellationToken::new(), a.id.clone(), p.id.clone(), what.to_owned());
        self.running.insert(id.clone(), cancel.clone());
        self.checks.push(Box::pin(async move {
            let looks = AssertUnwindSafe(look_once(&*c, &session, &what, command, cancel.clone())).catch_unwind();
            let out = tokio::select! {
                out = looks => out.unwrap_or_default(),
                // It was told to stop, but does not.
                _ = async { cancel.cancelled().await; tokio::time::sleep(GRACE).await } => None,
            };
            (id, out.filter(|_| !cancel.is_cancelled()))
        }));
    }
    /// `false`: it could not be saved, so it is looked at again.
    async fn checked(&mut self, a: &Arc<Inner>, id: String, out: Option<Checked>) -> bool {
        let cancelled = self.running.remove(&id).is_some_and(|c| c.is_cancelled());
        let now = a.now();
        let saved = a.change(&id, |p| match (out, &p.when) {
            _ if p.due.is_some() || cancelled => {}
            (Some(o), _) => mark(p, now, o.output),
            (None, When::Command { every, .. }) => p.next = Some(now + every),
            // The job is not known here any more.
            (None, _) => mark(p, now, "The end of this job was missed.".into()),
        });
        let saved = saved.await;
        if let Err(e) = &saved {
            tracing::warn!(session = a.id, "What a poke waited for could not be saved: {e}");
        }
        saved.is_ok()
    }
}
async fn look_once(c: &dyn Conditions, session: &str, what: &str, command: bool, cancel: CancellationToken) -> Option<Checked> {
    match command {
        true => c.command(session, what, cancel).await,
        false => c.job(session, what, cancel).await,
    }
}

impl Inner {
    /// Starts a turn with the first poke that is due, if the agent is free. `true`: look again soon, nothing else will tell.
    async fn give_next(self: &Arc<Self>) -> Result<bool> {
        let _door = self.door.lock().await;
        // When the turn is over, the keeper is told.
        if lock(&self.slot).is_some() || self.closed.is_cancelled() {
            return Ok(false);
        }
        let mut entries = self.entries().await?;
        if is_open(&entries) {
            return Ok(false);
        }
        if (self.parts().queue)(&self.id) {
            return Ok(true);
        }
        let now = self.now();
        let given = self.save_with(None, |all| {
            // In the same moment, the one that was made first.
            let first = (0..all.len()).filter(|i| is_due(&all[*i], now)).min_by_key(|i| (all[*i].next, all[*i].created));
            let Some(i) = first else { return vec![] };
            let p = all[i].clone();
            match due::after_given(&p, now) {
                Some(next) => all[i] = next,
                None => drop(all.remove(i)),
            }
            let from = Origin::Poke { id: p.id.clone(), turn: p.done + 1, times: p.times };
            vec![Item::User { parts: vec![Part::Text { text: text(&p) }], from }]
        });
        let given = given.await?;
        if !given.is_empty() {
            entries.extend(given);
            self.launch(entries, Task::Go);
        }
        Ok(false)
    }

    /// Only with the lock on the pokes.
    pub async fn take_pokes(&self, pokes: &mut Pokes) -> Result<Vec<Poke>> {
        match pokes.list.take() {
            Some(all) => Ok(all),
            None => self.parts().store.pokes(&self.id).await,
        }
    }
    pub async fn list_pokes(&self) -> Result<Vec<Poke>> {
        let mut pokes = self.pokes.lock().await;
        let all = self.take_pokes(&mut pokes).await?;
        pokes.put(all.clone(), None);
        Ok(all)
    }
    async fn change(&self, id: &str, f: impl FnOnce(&mut Poke)) -> Result<()> {
        self.save_and(vec![], |all| if let Some(p) = all.iter_mut().find(|p| p.id == id) { f(p) }, None).await.map(|_| ())
    }
    pub async fn new_poke(&self, prompt: String, when: When, times: u32) -> Result<Poke> {
        self.allowed(&when, self.list_pokes().await?.len())?;
        let p = due::new_poke(new_id(&*self.parts().clock), prompt, when, times, self.now())?;
        let (id, new) = (p.id.clone(), p.clone());
        self.save_and(vec![], move |all| all.push(new), None).await?;
        // It may be paused, or given already.
        Ok(self.list_pokes().await?.into_iter().find(|p| p.id == id).unwrap_or(p))
    }
    async fn known(&self, id: &str) -> Result<()> {
        match self.list_pokes().await?.iter().any(|p| p.id == id) {
            true => Ok(()),
            false => Err(Error::new("poke.missing", "This poke does not exist. It may have come already.")),
        }
    }
    pub async fn cancel_poke(&self, id: &str) -> Result<()> {
        self.known(id).await?;
        self.save_and(vec![], |all| all.retain(|p| p.id != id), None).await.map(|_| ())
    }
    pub async fn poke_now(&self, id: &str) -> Result<()> {
        self.known(id).await?;
        let now = self.now();
        self.change(id, |p| {
            p.paused = false;
            if p.due.is_none() {
                mark(p, now, String::new());
            }
        })
        .await
    }
    pub async fn pause(&self, paused: bool) -> Result<()> {
        // First: a poke that is made while this is saved is paused too.
        self.pokes.lock().await.held = paused;
        self.save_and(vec![], |all| all.iter_mut().for_each(|p| p.paused = paused), Some(paused)).await.map(|_| ())
    }
}
