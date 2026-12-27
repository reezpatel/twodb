//! One turn: asks the model, runs tools, repeats.
use super::{Inner, Ready, Run, Task, calls, calls::Why, lock, request::code};
use super::settings::Found;
use crate::context::{self, Shorten};
use crate::own_tools::{self, Done};
use crate::{
    Call, End, Entry, Error, Event, Finish, Item, ModelError, ModelInfo, ModelRequest, Output, Problem, Reply, Result, State, Tool,
    ToolCx,
};
use futures_util::{FutureExt, StreamExt, stream};
use serde_json::Value;
use std::{future::Future, panic::AssertUnwindSafe, sync::Arc, sync::atomic::Ordering::SeqCst, time::Duration};
use tokio_util::sync::CancellationToken;

/// So many tools that change nothing run at the same time.
const AT_ONCE: usize = 8;
/// How long a tool may take to clean up after it was cancelled.
const GRACE: Duration = Duration::from_secs(5);
const LONGEST: usize = 20_000;
const REPEATED_TOLD: usize = 4;
const REPEATED_END: usize = 8;

/// Why the turn does not go on.
pub(crate) enum Halt {
    End(End),
    Stop,
    /// It stays open.
    Leave,
    Broken(Error),
}
impl From<Error> for Halt {
    fn from(e: Error) -> Self {
        Halt::Broken(e)
    }
}
pub(crate) fn failed(code: &str, message: impl Into<String>) -> Halt {
    Halt::End(End::Failed { code: code.into(), message: message.into() })
}

pub(crate) struct Work {
    pub a: Arc<Inner>,
    pub run: Arc<Run>,
    pub entries: Vec<Entry>,
    task: Task,
    began: i64,
    /// How long it slept or waited for an answer, in ms.
    pub idle: i64,
    /// Tokens for summaries. All others are in the entries.
    spent: u64,
    empty: bool,
    too_long: bool,
}

/// A call that can run now.
type Job = (Call, Arc<dyn Tool>, Value);

impl Work {
    pub fn new(a: Arc<Inner>, run: Arc<Run>, entries: Vec<Entry>, task: Task) -> Self {
        let began = a.now();
        Work { a, run, entries, task, began, idle: 0, spent: 0, empty: false, too_long: false }
    }

    /// `None`: it stays open.
    pub async fn run(mut self) -> Result<Option<End>> {
        if matches!(self.task, Task::Shorten) {
            return self.only_shorten().await;
        }
        self.close_unknown().await?;
        let end = match self.rounds().await {
            Halt::End(end) => end,
            Halt::Leave => return Ok(None),
            Halt::Broken(e) => return Err(e),
            Halt::Stop => {
                self.a.stop_children().await?;
                End::Stopped
            }
        };
        let mut items = calls::closing(&self.entries, Why::StopNow);
        // It may have been saved together with the last reply.
        if calls::is_open(&self.entries) {
            items.push(Item::End { end: end.clone() });
        }
        if end == End::Stopped {
            // The pokes too, or the agent would start again by itself.
            self.a.save_and(items, |all| all.iter_mut().for_each(|p| p.paused = true), Some(true)).await?;
        } else if !items.is_empty() {
            self.save(items).await?;
        }
        Ok(Some(end))
    }
    /// Tools that ran when the program was stopped. Later, open calls that were started are always from this run.
    async fn close_unknown(&mut self) -> Result<()> {
        let unknown = |w: calls::Waiting| Item::Result { call: w.call.id.clone(), output: Output::failed(calls::UNKNOWN) };
        let lost: Vec<Item> = calls::waiting(&self.entries).into_iter().filter(|w| w.started).map(unknown).collect();
        if lost.is_empty() { Ok(()) } else { self.save(lost).await }
    }
    async fn only_shorten(&mut self) -> Result<Option<End>> {
        let before = calls::last_end(&self.entries);
        if calls::turn(&self.entries).is_empty() {
            return Ok(before);
        }
        let ready = self.a.ready();
        match self.shorten(&ready, true).await {
            Err(Halt::Broken(e)) => Err(e),
            Err(Halt::End(End::Failed { message, .. })) => Err(Error::new("shorten.failed", message)),
            _ => Ok(before),
        }
    }

    async fn rounds(&mut self) -> Halt {
        loop {
            if let Err(h) = self.round().await {
                return h;
            }
        }
    }
    /// The next step, whatever that is. It follows from the entries alone.
    async fn round(&mut self) -> Result<(), Halt> {
        self.look()?;
        if !calls::waiting(&self.entries).is_empty() {
            return self.run_calls().await;
        }
        if calls::repeats(&self.entries, None) >= REPEATED_END {
            return Err(failed("loop.repeated", "The agent made the same calls again and again."));
        }
        let last = calls::turn(&self.entries).iter().rev().find(|e| matches!(e.item, Item::User { .. } | Item::Reply(_)));
        if last.is_some_and(|e| matches!(&e.item, Item::Reply(r) if r.calls.is_empty())) {
            return Err(Halt::End(End::Done));
        }
        self.limits()?;
        let ready = self.a.ready();
        let force = self.a.shorten.swap(false, SeqCst);
        let info = self.shorten(&ready, force).await?;
        self.ask_model(&ready, &info).await
    }
    fn look(&self) -> Result<(), Halt> {
        match (self.run.stop.is_cancelled(), self.run.leave.is_cancelled()) {
            (true, _) => Err(Halt::Stop),
            (_, true) => Err(Halt::Leave),
            _ => Ok(()),
        }
    }
    fn limits(&self) -> Result<(), Halt> {
        let l = self.a.ready().s.limits;
        let replies: Vec<&Reply> = calls::replies(calls::turn(&self.entries)).map(|(_, r)| r).collect();
        if let Some(max) = l.rounds.filter(|max| replies.len() >= *max as usize) {
            return Err(failed("limit.rounds", format!("The limit of {max} rounds is reached.")));
        }
        let tokens = replies.iter().map(|r| r.usage.input.unwrap_or(0) + r.usage.output.unwrap_or(0)).sum::<u64>() + self.spent;
        if l.tokens.is_some_and(|max| tokens >= max) {
            return Err(failed("limit.tokens", format!("The limit of tokens is reached: {tokens} were used.")));
        }
        let worked = (self.a.now() - self.began - self.idle).max(0) as u128;
        if l.time.is_some_and(|max| worked >= max.as_millis()) {
            return Err(failed("limit.time", "The time limit is reached."));
        }
        Ok(())
    }

    /// Makes room for the next request.
    async fn shorten(&mut self, ready: &Ready, mut force: bool) -> Result<ModelInfo, Halt> {
        let (a, model) = (self.a.clone(), &ready.s.model);
        let info = self.or_stop(a.parts().model.info(model)).await?.unwrap_or_default();
        // Each time leaves out more. If even that is not enough, the provider decides.
        for _ in 0..4 {
            let size = context::estimate(&ready.system, &ready.infos, &context::messages(&self.entries, model));
            let item = match context::shorten(&self.entries, size, self.used(model), &info, force) {
                Shorten::No => break,
                Shorten::Clear { upto } => Item::Cleared { upto },
                Shorten::Summarise { upto } => {
                    a.set_state(State::Shortening);
                    let text = self.summary(ready, &info, upto).await?;
                    Item::Summary { upto, text }
                }
            };
            self.save(vec![item]).await?;
            force = false;
        }
        a.set_state(State::Working);
        Ok(info)
    }
    /// What the provider said about the last request, if that still tells something about the next one.
    fn used(&self, model: &str) -> Option<(u64, u64)> {
        let (n, r) = calls::replies(&self.entries).next_back()?;
        let shorter = self.entries.iter().any(|e| e.n > n && matches!(e.item, Item::Summary { .. } | Item::Cleared { .. }));
        if shorter || r.model != model { None } else { Some((r.usage.input?, n - 1)) }
    }
    async fn summary(&mut self, ready: &Ready, info: &ModelInfo, upto: u64) -> Result<String, Halt> {
        let (system, messages) = context::summary_request(&self.entries, upto, &ready.s.model, info);
        let size = context::estimate(&system, &[], &messages);
        let r = ModelRequest {
            session: self.a.id.clone(),
            model: ready.s.model.clone(),
            system: system.into(),
            messages,
            tools: [].into(),
            effort: ready.s.effort,
            max_output: context::max_output(info, size),
        };
        let (reply, finish) = self.request(r, true).await?.map_err(ended)?;
        self.spent += reply.usage.input.unwrap_or(0) + reply.usage.output.unwrap_or(0);
        match reply.text.trim() {
            _ if finish == Finish::Refused => Err(failed("model.refused", "The model refused to write a summary of the conversation.")),
            "" => Err(failed("model.empty", "The model gave no summary of the conversation.")),
            text => Ok(text.to_owned()),
        }
    }

    async fn ask_model(&mut self, ready: &Ready, info: &ModelInfo) -> Result<(), Halt> {
        let messages = context::messages(&self.entries, &ready.s.model);
        let size = context::estimate(&ready.system, &ready.infos, &messages);
        let r = ModelRequest {
            session: self.a.id.clone(),
            model: ready.s.model.clone(),
            system: ready.system.clone(),
            messages,
            tools: ready.infos.clone(),
            effort: ready.s.effort,
            max_output: context::max_output(info, size),
        };
        let (reply, finish) = match self.request(r, false).await? {
            Ok(done) => done,
            Err(e) if e.problem == Problem::TooLong && !self.too_long => {
                self.too_long = true;
                let before = self.entries.len();
                self.shorten(ready, true).await?;
                return if self.entries.len() > before { Ok(()) } else { Err(ended(e)) };
            }
            Err(e) => return Err(ended(e)),
        };
        self.too_long = false;
        self.take(reply, finish).await
    }
    /// Saves a reply. Whatever must not be forgotten about it is saved in the same step.
    async fn take(&mut self, reply: Reply, finish: Finish) -> Result<(), Halt> {
        let nothing = reply.text.trim().is_empty() && reply.calls.is_empty();
        let end = match finish {
            Finish::Refused => Some(("model.refused", "The model refused to answer.")),
            Finish::Length if reply.calls.is_empty() => Some(("model.length", "The reply was cut off, because it was too long.")),
            _ if nothing && self.empty => Some(("model.empty", "The model gave an empty reply.")),
            _ if nothing => {
                self.empty = true;
                self.a.event(Event::Again { why: "The model gave an empty reply.".into(), at: self.a.now() });
                return Ok(());
            }
            _ => None,
        };
        self.empty = false;
        let not_run = match finish {
            Finish::Refused => Some("It was not run."),
            Finish::Length => Some("It was not run: your reply was too long and was cut off. Do it in smaller steps."),
            _ => None,
        };
        let results: Vec<Item> = not_run.iter().flat_map(|why| {
            reply.calls.iter().map(|c| Item::Result { call: c.id.clone(), output: Output::failed(*why) })
        })
        .collect();
        let done = reply.calls.is_empty();
        let mut items = if nothing { vec![] } else { vec![Item::Reply(reply)] };
        items.extend(results);
        let end = match end {
            Some((code, message)) => Some(End::Failed { code: code.into(), message: message.into() }),
            None => done.then_some(End::Done),
        };
        items.extend(end.clone().map(|end| Item::End { end }));
        self.save(items).await?;
        end.map_or(Ok(()), |e| Err(Halt::End(e)))
    }

    /// Runs the next of the open calls: one, or several that change nothing.
    async fn run_calls(&mut self) -> Result<(), Halt> {
        let open = calls::waiting(&self.entries);
        let ready = self.a.ready();
        let mut open: Vec<(Call, Option<i64>)> = open.iter().map(|w| (w.call.clone(), w.sleeps.map(|s| s.0))).collect();
        // Stable: the others stay in the order of the model.
        open.sort_by_key(|(c, _)| own_tools::comes_last(&c.name));
        let mut group: Vec<Job> = vec![];
        for (call, sleeps) in open {
            let input = own_tools::input(&call.input);
            match (ready.find(&call.name), input) {
                (Some(Found::Tool(t)), Ok(input)) if t.only_reads(&input) => group.push((call, t, input)),
                _ if !group.is_empty() => break,
                (None, _) => return self.result(call.clone(), Output::failed(format!("There is no tool `{}`.", call.name))).await,
                (_, Err(why)) => return self.result(call, Output::failed(why)).await,
                (Some(Found::Tool(t)), Ok(input)) => {
                    self.save(vec![Item::Started { call: call.id.clone() }]).await?;
                    return self.run_tools(vec![(call, t, input)]).await;
                }
                (Some(Found::Own(o)), Ok(input)) => {
                    if o.is_started() {
                        self.save(vec![Item::Started { call: call.id.clone() }]).await?;
                    }
                    let done = self.own(o, &call, input, sleeps).await?;
                    return self.done(call, done).await;
                }
            }
        }
        self.run_tools(group).await
    }
    async fn run_tools(&mut self, group: Vec<Job>) -> Result<(), Halt> {
        let (cancel, stop) = (CancellationToken::new(), self.run.stop.clone());
        // Also if a result cannot be saved.
        let _cancel = cancel.clone().drop_guard();
        let jobs: Vec<_> = group.into_iter().map(|j| run_tool(&self.a, j, cancel.clone())).collect();
        let mut running = stream::iter(jobs).buffer_unordered(AT_ONCE);
        let over = async {
            stop.cancelled().await;
            cancel.cancel();
            tokio::time::sleep(GRACE).await;
        };
        tokio::pin!(over);
        loop {
            let next = tokio::select! {
                biased;
                _ = &mut over => break,
                next = running.next() => next,
            };
            match next {
                Some((call, Some(output))) => self.result(call, output).await?,
                Some((_, None)) => {}
                None => break,
            }
        }
        self.look()
    }
    async fn result(&mut self, call: Call, output: Output) -> Result<(), Halt> {
        self.done(call, output.into()).await
    }
    /// Saves a result, with everything that belongs to it.
    async fn done(&mut self, call: Call, mut d: Done) -> Result<(), Halt> {
        d.output.text = calls::cut(d.output.text, LONGEST);
        if calls::repeats(&self.entries, Some((&call, &d.output))) >= REPEATED_TOLD {
            calls::add_note(&mut d.output);
        }
        let mut items = d.items;
        items.push(Item::Result { call: call.id, output: d.output });
        match d.pokes {
            None => self.save(items).await?,
            Some(change) => {
                let new = self.a.save_and(items, change, None).await?;
                self.add(new)?;
            }
        }
        Ok(())
    }

    pub async fn save(&mut self, items: Vec<Item>) -> Result<()> {
        let new = self.a.save(items).await?;
        self.add(new)
    }
    fn add(&mut self, new: Vec<Entry>) -> Result<()> {
        let last = self.entries.last().map_or(0, |e| e.n);
        let follows = new.first().is_none_or(|e| e.n == last + 1);
        self.entries.extend(new);
        match follows {
            true => Ok(()),
            false => Err(Error::new("session.elsewhere", "Another program works on this session too.")),
        }
    }
    pub async fn or_stop<T>(&self, f: impl Future<Output = T>) -> Result<T, Halt> {
        tokio::select! {
            biased;
            _ = self.run.stop.cancelled() => Err(Halt::Stop),
            x = f => Ok(x),
        }
    }
    pub async fn or_leave<T>(&self, f: impl Future<Output = T>) -> Result<T, Halt> {
        tokio::select! {
            biased;
            _ = self.run.stop.cancelled() => Err(Halt::Stop),
            _ = self.run.leave.cancelled() => Err(Halt::Leave),
            x = f => Ok(x),
        }
    }
    /// The sleep in this call was ended before this run began.
    pub fn woken(&self, call: &str) -> bool {
        matches!(&self.task, Task::Woken(c) if c == call)
    }
    pub fn sleeping(&self, s: Option<CancellationToken>) {
        *lock(&self.run.sleep) = s;
    }
}
fn ended(e: ModelError) -> Halt {
    failed(code(e.problem), e.message)
}

/// `None`: it was cancelled before it began.
fn run_tool(a: &Arc<Inner>, (call, tool, input): Job, cancel: CancellationToken) -> impl Future<Output = (Call, Option<Output>)> + Send + use<> {
    let (weak, id) = (Arc::downgrade(a), call.id.clone());
    let progress = Arc::new(move |text: String| {
        if let Some(a) = weak.upgrade() {
            a.event(Event::Progress { call: id.clone(), text });
        }
    });
    let cx = ToolCx { session: a.id.clone(), call: call.id.clone(), cancel: cancel.clone(), progress };
    async move {
        if cancel.is_cancelled() {
            return (call, None);
        }
        // In a task of its own, so that one that blocks its thread does not hold up the stop.
        let mut task = Aborts(tokio::spawn(async move { tool.run(cx, input).await }));
        let output = (&mut task.0).await.unwrap_or_else(|_| Output::failed("The tool crashed. It may have done a part of its work."));
        (call, Some(output))
    }
}
struct Aborts<T>(tokio::task::JoinHandle<T>);
impl<T> Drop for Aborts<T> {
    fn drop(&mut self) {
        self.0.abort();
    }
}

pub(crate) async fn caught<T>(f: impl Future<Output = Result<T>>) -> Result<T> {
    AssertUnwindSafe(f).catch_unwind().await.unwrap_or_else(|p| {
        let why = p.downcast_ref::<String>().map(String::as_str).or_else(|| p.downcast_ref::<&str>().copied());
        Err(Error::new("loop.broken", format!("This is a mistake in the program: {}", why.unwrap_or("no reason is known"))))
    })
}
