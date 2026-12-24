//! One request to the model, with all its tries.
use super::{calls, settings::name_ok, turn::{Halt, Work}};
use crate::{new_id, Call, Event, Finish, ModelError, ModelEvent, ModelRequest, Problem, Reply};
use futures_util::StreamExt;
use serde_json::{Map, Value};
use std::time::Duration;

const TRIES: u32 = 8;
const LONGEST_WAIT: Duration = Duration::from_secs(600);

/// One request to a model and what became of it, for an inspector.
#[derive(Debug, Clone)]
pub struct Exchange {
    /// Exactly what the model got.
    pub request: ModelRequest,
    /// Counts from 1. Higher ones are further tries.
    pub attempt: u32,
    /// It asked for a summary of the conversation.
    pub summary: bool,
    /// In milliseconds since 1970.
    pub started: i64,
    /// When the first piece of the reply came.
    pub first: Option<i64>,
    pub ended: i64,
    /// What arrived, also if it broke off.
    pub reply: Reply,
    /// `None` if it was stopped.
    pub outcome: Option<Result<Finish, ModelError>>,
}

/// Tells about the exchange when it is over, also if it was dropped in the middle.
struct Watched<'a>(&'a Work, Exchange);
impl Drop for Watched<'_> {
    fn drop(&mut self) {
        self.1.ended = self.0.a.now();
        if let Some(f) = &self.0.a.parts().requests {
            f(&self.0.a.id, self.1.clone());
        }
    }
}

impl Work {
    /// The whole reply, or the last error. A summary is not shown while it is written.
    pub(super) async fn request(&self, r: ModelRequest, summary: bool) -> Result<Result<(Reply, Finish), ModelError>, Halt> {
        let mut attempt = 1;
        loop {
            let e = match self.or_stop(self.once(&r, attempt, summary)).await? {
                Ok(done) => return Ok(Ok(done)),
                Err(e) => e,
            };
            if !e.problem.again() || attempt == TRIES || e.retry_after.is_some_and(|t| t > LONGEST_WAIT) {
                return Ok(Err(e));
            }
            let wait = pause(attempt).max(e.retry_after.unwrap_or_default());
            let at = self.a.now() + wait.as_millis() as i64;
            self.a.event(Event::Again { why: e.message, at });
            self.or_leave(self.a.parts().clock.until(at)).await?;
            attempt += 1;
        }
    }

    async fn once(&self, r: &ModelRequest, attempt: u32, summary: bool) -> Result<(Reply, Finish), ModelError> {
        let now = self.a.now();
        let reply = Reply { model: r.model.clone(), ..Reply::default() };
        let x = Exchange { request: r.clone(), attempt, summary, started: now, first: None, ended: now, reply, outcome: None };
        let mut w = Watched(self, x);
        let out = self.read(&mut w.1, !summary).await;
        w.1.outcome = Some(out.clone());
        out.map(|f| (w.1.reply.clone(), f))
    }
    async fn read(&self, x: &mut Exchange, show: bool) -> Result<Finish, ModelError> {
        let mut stream = self.a.parts().model.stream(x.request.clone()).await?;
        let (mut finish, mut inputs) = (None, 0);
        while let Some(e) = stream.next().await {
            let e = match e {
                Ok(e) => e,
                // The reply is there already.
                Err(_) if finish.is_some() => break,
                Err(e) => return Err(e),
            };
            x.first.get_or_insert_with(|| self.a.now());
            let r = &mut x.reply;
            match e {
                ModelEvent::Text(t) => {
                    r.text.push_str(&t);
                    show.then(|| self.a.event(Event::Text(t)));
                }
                ModelEvent::Thinking(t) => {
                    r.thinking.push_str(&t);
                    show.then(|| self.a.event(Event::Thinking(t)));
                }
                ModelEvent::Call { index, id, name, more } if index == inputs => {
                    inputs += 1;
                    let id = self.free_id(id, &r.calls);
                    show.then(|| self.a.event(Event::Calling { call: id.clone(), name: name.clone() }));
                    r.calls.push(Call { id, name: known_name(name), input: String::new(), more });
                }
                ModelEvent::Input { index, text } if index < inputs => r.calls[index].input.push_str(&text),
                ModelEvent::Call { .. } | ModelEvent::Input { .. } => {
                    return Err(ModelError::new(Problem::BrokeOff, "The tool calls in the reply of the model are mixed up."));
                }
                ModelEvent::More(more) => join(&mut r.more, more),
                ModelEvent::Usage(u) => r.usage = u,
                ModelEvent::Finish(f) => finish = Some(f),
            }
        }
        finish.ok_or_else(|| ModelError::new(Problem::BrokeOff, "The reply of the model broke off."))
    }
    /// Some providers count the calls of each reply from 0. Here an id stands for one call of the whole session.
    fn free_id(&self, id: String, now: &[Call]) -> String {
        let mut before = calls::replies(&self.entries).flat_map(|(_, r)| &r.calls).chain(now);
        if id.is_empty() || before.any(|c| c.id == id) { format!("call_{}", new_id(&*self.a.parts().clock)) } else { id }
    }
}
/// Providers refuse a conversation with a wrong name in it, also if the model wrote it.
fn known_name(name: String) -> String {
    if name_ok(&name) {
        return name;
    }
    let ok = |c: char| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' };
    let name: String = name.chars().take(64).map(ok).collect();
    if name.is_empty() { "unknown".into() } else { name }
}
fn join(all: &mut Map<String, Value>, more: Map<String, Value>) {
    for (k, v) in more {
        match (all.get_mut(&k), v) {
            (Some(Value::Array(a)), Value::Array(b)) => a.extend(b),
            (_, v) => {
                all.insert(k, v);
            }
        }
    }
}
/// Grows to a minute. With a random part, so that many agents do not come back at the same moment.
fn pause(attempt: u32) -> Duration {
    let mut random = [0u8; 1];
    getrandom::fill(&mut random).expect("the system has random numbers");
    let full = 1000 * 2u64.pow(attempt).min(60);
    Duration::from_millis(full / 2 + full / 2 * u64::from(random[0]) / 255)
}
pub(super) fn code(p: Problem) -> &'static str {
    match p {
        Problem::Network => "model.network",
        Problem::Server => "model.server",
        Problem::RateLimit => "model.rate_limit",
        Problem::BrokeOff => "model.broke_off",
        Problem::TooLong => "model.too_long",
        Problem::Request => "model.request",
        Problem::SignIn => "model.sign_in",
        Problem::Empty => "model.quota",
        Problem::NoModel => "model.missing",
    }
}
