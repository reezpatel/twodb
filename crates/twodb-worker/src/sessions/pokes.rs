//! Prompts for later. Our agent keeps its own, and is started here when one is due. For the others, and for those that wait for a job,
//! they are kept here and sent as a normal message.
use super::{DAY, Inner, Sessions, hear::Msg, id, kept::{Kept, Message, time}, lock, now, run, wrong};
use agent_core::{Checked, Clock, Poke, SystemClock, When, due};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio::sync::{mpsc, oneshot};
use tokio_util::sync::CancellationToken;
use worker_api::{WorkerError as E, *};

/// After the agent could not be started.
const LATER: i64 = 60_000;
const LONGEST_OUTPUT: usize = 10_000;
const MOST: usize = 50;

fn info(p: &Poke) -> PokeInfo {
    let span = |ms: i64| match ms / 1000 {
        s if s >= 86_400 && s % 86_400 == 0 => format!("{} d", s / 86_400),
        s if s >= 3600 && s % 3600 == 0 => format!("{} h", s / 3600),
        s if s >= 60 && s % 60 == 0 => format!("{} min", s / 60),
        s => format!("{s} s"),
    };
    let when = match &p.when {
        _ if p.due.is_some() => "as soon as the agent is free".into(),
        When::Now => "as soon as the agent is free".into(),
        When::After { ms } => format!("once, after {}", span(*ms)),
        When::Cron { cron, zone } => cron_text(cron).map_or_else(|| format!("{cron} ({zone})"), |t| format!("{t} ({zone})")),
        When::Job { job } => format!("when the job {job} ends"),
        When::Command { command, every, .. } => format!("when `{command}` succeeds, tried every {}", span(*every)),
    };
    PokeInfo { id: p.id.clone(), prompt: p.prompt.clone(), when, times: p.times, done: p.done, paused: p.paused, next: p.next }
}
/// The usual ones in words.
fn cron_text(cron: &str) -> Option<String> {
    let f: Vec<&str> = cron.split_whitespace().collect();
    let [m, h, "*", "*", d] = f[..] else { return None };
    let time = format!("{}:{:02}", h.parse::<u8>().ok()?, m.parse::<u8>().ok()?);
    let days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    match d {
        "*" => Some(format!("every day at {time}")),
        "1-5" => Some(format!("Monday to Friday at {time}")),
        d => Some(format!("every {} at {time}", days.get(d.parse::<usize>().ok()?)?)),
    }
}
/// What the agent gets.
fn text(p: &Poke, out: Option<&Checked>, in_time: bool) -> String {
    let mut t = format!("[Poke {} of {}]\n{}", p.done + 1, p.times, p.prompt);
    let output = out.map_or("", |o| o.output.trim_end());
    if !in_time {
        t.push_str("\n\nWhat this poke waited for did not happen in time: its command never ended with 0.");
    } else if !output.is_empty() {
        let from = output.char_indices().rev().nth(LONGEST_OUTPUT).map_or(0, |(i, _)| i);
        t.push_str(&format!("\n\nThe end of the output:\n{}", &output[from..]));
    }
    t
}
/// It comes after what runs and waits now.
fn give(k: &mut Kept, id: &str, out: Option<&Checked>, in_time: bool, now: i64) {
    let Some(i) = k.pokes.iter().position(|p| p.id == id) else { return };
    let p = k.pokes[i].clone();
    k.ready.push(Message { parts: vec![PromptPart::Text { text: text(&p, out, in_time) }], from: Sender::Poke { id: p.id.clone() } });
    match due::after_given(&p, now) {
        Some(next) => k.pokes[i] = next,
        None => drop(k.pokes.remove(i)),
    }
    if !k.busy() && k.sends() {
        k.set(Status::Working, None);
    }
}

impl Sessions {
    fn poke_list(&self, session: &str) -> Result<Vec<PokeInfo>, E> {
        Ok(self.0.kept(session)?.all_pokes().map(info).collect())
    }
    pub async fn pokes(&self, session: &str) -> Result<Vec<PokeInfo>, E> {
        self.poke_list(session)
    }
    pub async fn add_poke(&self, q: AddPoke) -> Result<Vec<PokeInfo>, E> {
        let a = &self.0;
        let k = a.top(&q.session)?;
        if matches!(q.when, PokeWhen::Command { .. } | PokeWhen::Job { .. }) && !a.settings().commands {
            return Err(E::CommandsOff);
        }
        if k.all_pokes().count() >= MOST {
            return Err(wrong(format!("There can be at most {MOST} pokes.")));
        }
        let when = match &q.when {
            PokeWhen::Now => When::Now,
            PokeWhen::After { ms } => When::After { ms: *ms },
            PokeWhen::Cron { cron, zone } => When::Cron { cron: cron.clone(), zone: zone.clone() },
            PokeWhen::Job { job } => When::Job { job: job.clone() },
            PokeWhen::Command { command, every } => When::Command { command: command.clone(), every: *every, until: now() + DAY },
        };
        // Also for our agent: the same rules, but the error comes without starting it.
        let p = due::new_poke(id(), q.prompt.clone(), when, q.times, now()).map_err(|e| wrong(e.message))?;
        let session = q.session.clone();
        if k.agent == run::DECODE && !matches!(q.when, PokeWhen::Job { .. }) {
            let (when, zone) = match q.when {
                PokeWhen::Now | PokeWhen::Job { .. } => (json!({}), None),
                PokeWhen::After { ms } => (json!({ "after": format!("{}s", (ms + 999) / 1000) }), None),
                PokeWhen::Cron { cron, zone } => (json!({ "cron": cron }), Some(zone)),
                PokeWhen::Command { command, every } => (json!({ "command": command, "every": format!("{}s", (every + 999) / 1000) }), None),
            };
            a.their_pokes(&session, json!({ "action": "add", "prompt": q.prompt, "when": when, "times": q.times, "zone": zone })).await?;
        } else {
            a.store.change(move |w| {
                let k = w.session(&q.session)?;
                k.pokes.push(p);
                k.archived = false;
                Ok(())
            })
            .await?;
        }
        a.look.notify_one();
        self.poke_list(&session)
    }
    pub async fn change_poke(&self, q: ChangePoke) -> Result<Vec<PokeInfo>, E> {
        let a = &self.0;
        let k = a.top(&q.session)?;
        let session = q.session.clone();
        if k.theirs.iter().any(|p| p.id == q.id) {
            // Ours pauses all at once.
            let r = match q.change {
                PokeChange::Now => json!({ "action": "now", "id": q.id }),
                PokeChange::Delete => json!({ "action": "cancel", "id": q.id }),
                PokeChange::Pause => json!({ "action": "pause", "paused": true }),
                PokeChange::Resume => json!({ "action": "pause", "paused": false }),
            };
            a.their_pokes(&session, r).await?;
        } else {
            a.store.change(move |w| {
                let now = w.now;
                let k = w.session(&q.session)?;
                let p = k.pokes.iter_mut().find(|p| p.id == q.id).ok_or(E::Missing { what: "This poke is not there any more.".into() })?;
                match q.change {
                    PokeChange::Pause => p.paused = true,
                    PokeChange::Resume => p.paused = false,
                    PokeChange::Delete => k.pokes.retain(|p| p.id != q.id),
                    PokeChange::Now => {
                        k.hold = false;
                        give(k, &q.id, None, true, now);
                    }
                }
                Ok(())
            })
            .await?;
            a.kick(&session);
        }
        a.look.notify_one();
        self.poke_list(&session)
    }
}

impl Inner {
    /// `_io.twodb/poke`
    async fn their_pokes(&self, id: &str, mut r: Value) -> Result<(), E> {
        let l = self.ensure_open(id).await?;
        r["sessionId"] = json!(self.kept(id)?.remote);
        l.own("_io.twodb/poke", r, Duration::from_secs(20)).await.map_err(|e| wrong(super::say::error(&e)))?;
        // It tells the new list before it replies. The one in the reply is not used: a poke may be given since it was made, which was then
        // told already.
        let (done, heard) = oneshot::channel();
        if l.to.send(Msg::Heard { done }).await.is_ok() {
            let _ = heard.await;
        }
        Ok(())
    }
    /// The agent does not run, so nobody else does it.
    pub async fn pause_theirs(&self, id: &str) {
        if let Err(e) = self.their_pokes(id, json!({ "action": "pause", "paused": true })).await {
            tracing::warn!(session = id, "Its pokes could not be paused: {e}");
        }
    }
    pub async fn end_their_pokes(&self, k: &Kept) {
        for p in &k.theirs {
            if let Err(e) = self.their_pokes(&k.id, json!({ "action": "cancel", "id": p.id })).await {
                tracing::warn!(session = k.id, "A poke could not be ended: {e}");
            }
        }
    }
}

type Seen = (String, String, Option<Checked>);
struct Keeper {
    running: HashMap<String, CancellationToken>,
    tell: mpsc::UnboundedSender<Seen>,
}
/// Until the sessions are closed.
pub fn keep(a: &Arc<Inner>) {
    let (weak, closing) = (Arc::downgrade(a), a.closing.clone());
    let (tell, mut told) = mpsc::unbounded_channel::<Seen>();
    let mut k = Keeper { running: HashMap::new(), tell };
    tokio::spawn(async move {
        loop {
            let Some(a) = weak.upgrade().filter(|_| !closing.is_cancelled()) else { break };
            let next = k.look(&a).await.min(now() + 3_600_000);
            tokio::select! {
                _ = closing.cancelled() => break,
                _ = a.look.notified() => {}
                _ = SystemClock.until(next) => {}
                Some((session, poke, out)) = told.recv() => k.seen(&a, session, poke, out).await,
            }
        }
        k.running.values().for_each(CancellationToken::cancel);
    });
}
impl Keeper {
    /// Gives the time of the next look.
    async fn look(&mut self, a: &Arc<Inner>) -> i64 {
        let (now, mut next) = (now(), i64::MAX);
        let mut there = vec![];
        for k in a.view.all().iter().filter(|k| !k.archived && k.parent.is_none()) {
            if let Some(at) = k.theirs.iter().filter_map(time).min() {
                let at = {
                    let room = a.room(&k.id);
                    let n = lock(&room.now);
                    // An open one looks itself.
                    if n.link.as_ref().is_some_and(|l| l.works()) { i64::MAX } else { at.max(n.later) }
                };
                if at <= now {
                    lock(&a.room(&k.id).now).not_before(now + LATER);
                    let (a, id) = (a.clone(), k.id.clone());
                    tokio::spawn(async move {
                        if let Err(e) = a.ensure_open(&id).await {
                            tracing::warn!(session = id, "A poke is due, but its agent does not start: {}", run::text_of(&e));
                        }
                    });
                    next = next.min(now + LATER);
                } else {
                    next = next.min(at);
                }
            }
            for p in &k.pokes {
                there.push(p.id.clone());
                let waits = |m: &Message| matches!(&m.from, Sender::Poke { id } if *id == p.id);
                if p.paused {
                    self.running.remove(&p.id).inspect(|c| c.cancel());
                    continue;
                }
                match (&p.when, p.next) {
                    (When::Command { until, .. }, _) if now >= *until => self.give(a, k, p, None, false).await,
                    (When::Command { command, until, .. }, at) => {
                        next = next.min(*until);
                        match at.filter(|t| *t > now) {
                            Some(t) => next = next.min(t),
                            None => self.check(a, k, p, Some(command.clone()), String::new()),
                        }
                    }
                    (When::Job { job }, _) => self.check(a, k, p, None, job.clone()),
                    // The last one was not even sent yet.
                    (_, Some(at)) if at <= now && !k.ready.iter().any(waits) => self.give(a, k, p, None, true).await,
                    (_, Some(at)) if at > now => next = next.min(at),
                    _ => next = next.min(now + 5000),
                }
            }
        }
        self.running.retain(|id, c| {
            let stays = there.contains(id);
            if !stays {
                c.cancel();
            }
            stays
        });
        next
    }
    async fn give(&mut self, a: &Arc<Inner>, k: &Kept, p: &Poke, out: Option<Checked>, in_time: bool) {
        self.running.remove(&p.id).inspect(|c| c.cancel());
        let (session, id) = (k.id.clone(), p.id.clone());
        let done = a.store.change(move |w| {
            let now = w.now;
            let k = w.session(&session)?;
            if k.pokes.iter().any(|p| p.id == id && !p.paused) {
                give(k, &id, out.as_ref(), in_time, now);
            }
            Ok(())
        });
        match done.await {
            Ok(()) => a.kick(&k.id),
            Err(e) => {
                tracing::warn!(session = k.id, "A poke could not be saved: {e}");
                let me = a.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(5)).await;
                    me.look.notify_one();
                });
            }
        }
        a.look.notify_one();
    }
    /// Never the same twice at once.
    fn check(&mut self, a: &Arc<Inner>, k: &Kept, p: &Poke, command: Option<String>, job: String) {
        if self.running.contains_key(&p.id) || !a.settings().commands {
            return;
        }
        let cancel = CancellationToken::new();
        self.running.insert(p.id.clone(), cancel.clone());
        let (around, tell, session, folder, id) = (a.around.clone(), self.tell.clone(), k.id.clone(), k.folder.clone(), p.id.clone());
        tokio::spawn(async move {
            let out = match command {
                Some(c) => around.command(&session, &folder, &c, cancel.clone()).await,
                None => around.job(&session, &job, cancel.clone()).await,
            };
            if !cancel.is_cancelled() {
                let _ = tell.send((session, id, out));
            }
        });
    }
    async fn seen(&mut self, a: &Arc<Inner>, session: String, poke: String, out: Option<Checked>) {
        self.running.remove(&poke);
        let Some(k) = a.view.kept(&session) else { return };
        let Some(p) = k.pokes.iter().find(|p| p.id == poke && !p.paused) else { return };
        match (out, &p.when) {
            (None, When::Command { every, .. }) => {
                let at = now() + every;
                let done = a.store.change(move |w| {
                    w.session(&session)?.pokes.iter_mut().filter(|p| p.id == poke).for_each(|p| p.next = Some(at));
                    Ok(())
                });
                drop(done.await);
            }
            (None, _) => self.give(a, &k, p, Some(Checked { output: "The end of this job was missed.".into() }), true).await,
            (out, _) => self.give(a, &k, p, out, true).await,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words() {
        for (cron, text) in [("0 9 * * *", Some("every day at 9:00")), ("5 18 * * 1-5", Some("Monday to Friday at 18:05")), ("0 0 * * 0", Some("every Sunday at 0:00")), ("*/5 * * * *", None), ("0 9 * * 9", None)] {
            assert_eq!(cron_text(cron).as_deref(), text);
        }
    }
}
