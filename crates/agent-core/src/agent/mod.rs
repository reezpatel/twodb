//! The loop. `Agents` is what the sessions of a program share, `Agent` is one session, `Turn` is one of its turns.
//!
//! What happens next always follows from the saved entries. So going on after a crash is the same code as going on after
//! any other step.
pub(crate) mod calls;
mod request;
mod settings;
pub(crate) mod turn;

pub use request::Exchange;
pub use settings::{Limits, Settings, Skill, SubAgent};
pub(crate) use settings::Ready;

use crate::pokes::{self, Pokes};
use crate::subagents::Live;
use crate::{
    Answer, Ask, Change, Clock, Conditions, Effort, End, Entry, Error, Event, Events, Item, Model, Origin, Part, Poke, Question, Result, Session,
    State, Store, SystemClock, ToolInfo, When, new_id, silent,
};
use calls::Why;
use std::collections::HashMap;
use std::future::Future;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, Weak};
use tokio::sync::{Notify, Semaphore, oneshot, watch};
use tokio_util::sync::{CancellationToken, DropGuard};

/// What the sessions of a program share.
#[derive(Clone)]
pub struct Agents(pub(crate) Arc<Shared>);

#[derive(Clone)]
pub(crate) struct Parts {
    pub store: Arc<dyn Store>,
    pub model: Arc<dyn Model>,
    pub clock: Arc<dyn Clock>,
    pub events: Events,
    pub ask: Option<Arc<dyn Ask>>,
    pub conditions: Option<Arc<dyn Conditions>>,
    pub queue: Arc<dyn Fn(&str) -> bool + Send + Sync>,
    pub requests: Option<Arc<dyn Fn(&str, Exchange) + Send + Sync>>,
}
pub(crate) struct Shared {
    pub parts: Parts,
    open: Mutex<HashMap<String, Weak<Inner>>>,
    /// Only one at a time is opened, so that no session is opened twice.
    opening: tokio::sync::Mutex<()>,
}

/// Puts the parts together that all sessions share.
pub struct AgentsBuilder(Parts);
impl AgentsBuilder {
    pub fn clock(mut self, c: Arc<dyn Clock>) -> Self {
        self.0.clock = c;
        self
    }
    pub fn events(mut self, e: Events) -> Self {
        self.0.events = e;
        self
    }
    /// Without it, the agents cannot ask the user.
    pub fn ask(mut self, a: Arc<dyn Ask>) -> Self {
        self.0.ask = Some(a);
        self
    }
    /// Without it, pokes cannot wait for a job or a command.
    pub fn conditions(mut self, c: Arc<dyn Conditions>) -> Self {
        self.0.conditions = Some(c);
        self
    }
    /// Says whether messages of the user wait for this session. They come before pokes.
    pub fn queue(mut self, f: impl Fn(&str) -> bool + Send + Sync + 'static) -> Self {
        self.0.queue = Arc::new(f);
        self
    }
    /// Called after each request to a model, for an inspector. Must not block. The first argument is the session.
    pub fn requests(mut self, f: impl Fn(&str, Exchange) + Send + Sync + 'static) -> Self {
        self.0.requests = Some(Arc::new(f));
        self
    }
    pub fn build(self) -> Agents {
        Agents(Arc::new(Shared { parts: self.0, open: Mutex::default(), opening: tokio::sync::Mutex::default() }))
    }
}

impl Agents {
    pub fn builder(store: Arc<dyn Store>, model: Arc<dyn Model>) -> AgentsBuilder {
        AgentsBuilder(Parts {
            store,
            model,
            clock: Arc::new(SystemClock),
            events: silent(),
            ask: None,
            conditions: None,
            queue: Arc::new(|_| false),
            requests: None,
        })
    }
    /// A new session. To choose its id yourself, create it in the store and use [`Agents::open`].
    pub async fn create(&self, title: impl Into<String>, settings: Settings) -> Result<Agent> {
        let clock = &self.0.parts.clock;
        let (id, title) = (new_id(&**clock), title.into());
        let s = Session { id, parent: None, parent_call: None, agent: None, title, created: clock.now(), about: Default::default() };
        // Wrong settings must not leave a session behind.
        self.ready(settings.clone(), 0)?;
        self.0.parts.store.create(&s).await?;
        self.open(&s.id, settings).await
    }
    /// A session of the store. If it is open already, this is the same one, and the settings count from its next round.
    /// Sub-agents that were working when the program ended are reported to the agent as stopped. An open turn only goes on
    /// with [`Agent::resume`].
    pub async fn open(&self, id: &str, settings: Settings) -> Result<Agent> {
        let _one = self.0.opening.lock().await;
        if let Some(a) = self.get(id) {
            *lock(&a.0.ready) = self.ready(settings, a.0.level)?;
            return Ok(a);
        }
        let store = &self.0.parts.store;
        let s = store.session(id).await?.ok_or_else(|| Error::new("session.missing", "This session does not exist."))?;
        let (mut level, mut parent) = (0, s.parent);
        while let Some(p) = parent {
            level += 1;
            parent = store.session(&p).await?.and_then(|s| s.parent);
        }
        let entries = store.entries(id, 0).await?;
        let last = entries.last().map_or(0, |e| e.n);
        let end = if calls::is_open(&entries) { None } else { calls::last_end(&entries) };
        let end_was_stop = matches!(end, Some(End::Stopped));
        let a = Inner::new(self.clone(), id.to_owned(), level, self.ready(settings, level)?, last, State::Idle(end));
        // Whoever stopped it does not want it to start by itself.
        let goes_on = a.list_pokes().await?.iter().any(|p| !p.paused);
        a.pokes.lock().await.held = !goes_on && end_was_stop;
        a.report_lost(&entries).await?;
        self.register(&a);
        Ok(Agent(a))
    }
    /// A session that is open in this program, e.g. a sub-agent that works.
    pub fn get(&self, id: &str) -> Option<Agent> {
        lock(&self.0.open).get(id).and_then(Weak::upgrade).map(Agent)
    }
    /// Stops the session and deletes it with everything that belongs to it, also its sub-agents.
    pub async fn delete(&self, id: &str) -> Result<()> {
        if let Some(a) = self.get(id) {
            // It is deleted even if the last state cannot be saved.
            let _ = a.stop().await;
            a.0.closed.cancel();
        }
        self.0.parts.store.delete(id).await
    }
    /// When a session has to be open for its next poke, in milliseconds since 1970. It may be in the past. The end of a job
    /// has no time.
    pub async fn next_poke(&self, session: &str) -> Result<Option<i64>> {
        Ok(self.0.parts.store.pokes(session).await?.iter().filter_map(pokes::time).min())
    }
    pub fn store(&self) -> &Arc<dyn Store> {
        &self.0.parts.store
    }
    pub(crate) fn ready(&self, s: Settings, level: u32) -> Result<Ready> {
        Ready::new(s, level, self.0.parts.ask.is_some(), self.0.parts.conditions.is_some())
    }
    pub(crate) fn register(&self, a: &Arc<Inner>) {
        let mut open = lock(&self.0.open);
        open.retain(|_, a| a.strong_count() > 0);
        open.insert(a.id.clone(), Arc::downgrade(a));
        pokes::keep(a);
    }
}

/// One session. Copies are the same session. When the last one is dropped, a running turn goes on to its end, but no more
/// pokes come.
#[derive(Clone)]
pub struct Agent(pub(crate) Arc<Inner>);

pub(crate) struct Inner {
    pub agents: Agents,
    pub id: String,
    /// 0 for a session of the user, 1 for its sub-agents, ..
    pub level: u32,
    pub ready: Mutex<Ready>,
    state: Mutex<State>,
    /// Held while a turn begins or ends. Taken before `pokes`, never after.
    pub door: tokio::sync::Mutex<()>,
    pub slot: Mutex<Option<Arc<Run>>>,
    pub shorten: AtomicBool,
    /// The last entry that was told.
    told: AtomicU64,
    pub pokes: tokio::sync::Mutex<Pokes>,
    pub look: Arc<Notify>,
    pub live: Mutex<HashMap<String, Arc<Live>>>,
    pub places: Arc<Semaphore>,
    /// Sub-agents were left with their work open.
    pub left: AtomicBool,
    /// Something ended. For those who wait until nothing is left to do.
    pub changed: watch::Sender<()>,
    pub closed: CancellationToken,
    _closes: DropGuard,
}

/// A turn that is running.
pub(crate) struct Run {
    pub stop: CancellationToken,
    pub leave: CancellationToken,
    over: CancellationToken,
    outcome: OnceLock<Result<Option<End>>>,
    /// Ends the sleep of this moment, if there is one.
    pub sleep: Mutex<Option<CancellationToken>>,
    pub question: Mutex<Asking>,
}
#[derive(Default)]
pub(crate) enum Asking {
    #[default]
    No,
    Open(String, oneshot::Sender<Vec<Answer>>),
    /// The turn is just being left for this answer.
    Left(String),
}

/// What a run is for.
pub(crate) enum Task {
    /// Takes the turn to its end.
    Go,
    /// The same, but the sleep in this call is over.
    Woken(String),
    /// Only shortens the conversation. It is no turn.
    Shorten,
}

/// A turn that was started. It goes on when this is dropped.
#[derive(Clone)]
pub struct Turn(pub(crate) Arc<Run>);
impl Turn {
    /// Waits for its end. `None`: it is left open, see [`Agent::open_turn`]. An error: something could not be saved. Then it is left
    /// open too.
    pub async fn end(&self) -> Result<Option<End>> {
        self.0.over.cancelled().await;
        self.0.outcome.get().cloned().unwrap_or_else(|| Err(Error::new("turn.lost", "The turn was ended from outside.")))
    }
}

/// What the last turn waits for, if it did not come to an end.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Open {
    Nothing,
    Question { call: String, questions: Vec<Question> },
    Sleep { call: String, until: i64, reason: String },
    /// The program was stopped, or something could not be saved.
    Interrupted,
}

impl Agent {
    pub fn id(&self) -> &str {
        &self.0.id
    }
    pub fn state(&self) -> State {
        lock(&self.0.state).clone()
    }
    /// The turn that is running.
    pub fn turn(&self) -> Option<Turn> {
        lock(&self.0.slot).clone().map(Turn)
    }
    /// Starts a turn. When this returns, the message is saved. While a turn is running: `session.busy`. A turn that was left open
    /// is ended first, as stopped. Pokes that were paused go on.
    pub async fn prompt(&self, parts: Vec<Part>) -> Result<Turn> {
        self.prompt_from(Origin::Person, parts).await
    }
    /// The same for something that no person wrote.
    pub async fn prompt_from(&self, from: Origin, parts: Vec<Part>) -> Result<Turn> {
        if parts.iter().all(|p| matches!(p, Part::Text { text } if text.trim().is_empty())) {
            return Err(Error::new("prompt.empty", "The message is empty."));
        }
        let a = self.0.clone();
        detached(async move {
            let _door = a.door.lock().await;
            a.free()?;
            let mut entries = a.entries().await?;
            a.settle(&entries).await?;
            let mut items = calls::closing(&entries, Why::Message);
            if calls::is_open(&entries) {
                items.push(Item::End { end: End::Stopped });
            }
            items.push(Item::User { parts, from });
            entries.extend(a.save_and(items, |pokes| pokes.iter_mut().for_each(|p| p.paused = false), Some(false)).await?);
            Ok(a.launch(entries, Task::Go))
        })
        .await
    }
    pub async fn prompt_text(&self, text: impl Into<String>) -> Result<Turn> {
        self.prompt(vec![Part::Text { text: text.into() }]).await
    }
    /// What was left open. While a turn is running: `Nothing`; see [`Agent::state`].
    pub async fn open_turn(&self) -> Result<Open> {
        let _door = self.0.door.lock().await;
        if self.turn().is_some() {
            return Ok(Open::Nothing);
        }
        Ok(calls::left_open(&self.0.entries().await?))
    }
    /// Goes on with the turn that was left open, if there is one: asks the question again, sleeps for the rest of the time, runs tools
    /// that were not begun. While a turn is running, gives that one.
    pub async fn resume(&self) -> Result<Option<Turn>> {
        let a = self.0.clone();
        detached(async move {
            let _door = a.door.lock().await;
            if let Some(run) = lock(&a.slot).clone() {
                return Ok(Some(Turn(run)));
            }
            let entries = a.entries().await?;
            a.settle(&entries).await?;
            if !calls::is_open(&entries) {
                return Ok(None);
            }
            Ok(Some(a.launch(entries, Task::Go)))
        })
        .await
    }
    /// Stops the turn, also one that was left open, and all sub-agents, and pauses the pokes. Returns when it is done.
    pub async fn stop(&self) -> Result<()> {
        let a = self.0.clone();
        detached(async move { a.stop().await }).await
    }
    /// Leaves a running turn open at the next step, e.g. because the program ends. A sleep or a question is left at once. It goes on with
    /// [`Agent::resume`], also in another program.
    pub fn leave(&self) {
        self.0.leave();
    }
    /// Lets the time of a sleep pass at once, also of one that was left open. `None`: it does not sleep.
    pub async fn wake(&self) -> Result<Option<Turn>> {
        let a = self.0.clone();
        detached(async move {
            let _door = a.door.lock().await;
            if let Some(run) = lock(&a.slot).clone() {
                let sleep = lock(&run.sleep).take();
                return Ok(sleep.map(|s| {
                    s.cancel();
                    Turn(run)
                }));
            }
            let entries = a.entries().await?;
            let Open::Sleep { call, .. } = calls::left_open(&entries) else { return Ok(None) };
            a.settle(&entries).await?;
            Ok(Some(a.launch(entries, Task::Woken(call))))
        })
        .await
    }
    /// Answers a question, whether [`Ask`] still waits or the turn was left open for it. One answer for each question. Only the first
    /// one counts, later ones get `question.missing`.
    pub async fn answer(&self, call: &str, answers: Vec<Answer>) -> Result<Turn> {
        let (a, call) = (self.0.clone(), call.to_owned());
        detached(async move { a.answer(call, answers).await }).await
    }
    /// All tools as the model gets them, also those of the loop.
    pub fn tools(&self) -> Arc<[ToolInfo]> {
        self.0.ready().infos
    }
    /// Counts from the next request.
    pub fn set_model(&self, model: impl Into<String>) {
        lock(&self.0.ready).s.model = model.into();
    }
    /// Counts from the next request.
    pub fn set_effort(&self, effort: Option<Effort>) {
        lock(&self.0.ready).s.effort = effort;
    }
    /// Shortens the conversation. While a turn is running, before its next request; then this returns at once.
    pub async fn shorten(&self) -> Result<()> {
        let a = self.0.clone();
        detached(async move { a.shorten_now().await }).await
    }
    /// Gives this prompt later, once no turn is running. After [`Agent::stop`] it is paused like the others.
    pub async fn poke(&self, prompt: impl Into<String>, when: When, times: u32) -> Result<Poke> {
        self.0.new_poke(prompt.into(), when, times).await
    }
    pub async fn pokes(&self) -> Result<Vec<Poke>> {
        self.0.list_pokes().await
    }
    pub async fn cancel_poke(&self, id: &str) -> Result<()> {
        self.0.cancel_poke(id).await
    }
    /// Pauses all pokes, or lets them go on. The next message lets them go on too.
    pub async fn pause_pokes(&self, paused: bool) -> Result<()> {
        self.0.pause(paused).await
    }
    /// Looks for pokes that are due, because no message of the user waits any more, see [`AgentsBuilder::queue`]. Otherwise it takes a
    /// few seconds.
    pub fn look_for_pokes(&self) {
        self.0.look.notify_one();
    }
    /// Gives a poke as soon as no turn is running, whatever it waits for.
    pub async fn poke_now(&self, id: &str) -> Result<()> {
        self.0.poke_now(id).await
    }
}

impl Inner {
    pub fn new(agents: Agents, id: String, level: u32, ready: Ready, told: u64, state: State) -> Arc<Self> {
        let closed = CancellationToken::new();
        Arc::new(Inner {
            agents,
            id,
            level,
            ready: Mutex::new(ready),
            state: Mutex::new(state),
            door: Default::default(),
            slot: Mutex::default(),
            shorten: AtomicBool::new(false),
            told: AtomicU64::new(told),
            pokes: Default::default(),
            look: Arc::default(),
            live: Mutex::default(),
            places: Arc::new(Semaphore::new(crate::subagents::AT_ONCE)),
            left: AtomicBool::new(false),
            changed: watch::channel(()).0,
            _closes: closed.clone().drop_guard(),
            closed,
        })
    }
    pub fn parts(&self) -> &Parts {
        &self.agents.0.parts
    }
    pub fn now(&self) -> i64 {
        self.parts().clock.now()
    }
    pub fn ready(&self) -> Ready {
        lock(&self.ready).clone()
    }
    pub fn event(&self, e: Event) {
        (self.parts().events)(&self.id, e);
    }
    pub fn set_state(&self, s: State) {
        if std::mem::replace(&mut *lock(&self.state), s.clone()) != s {
            self.event(Event::State(s));
        }
    }
    fn free(&self) -> Result<()> {
        match *lock(&self.slot) {
            Some(_) => Err(Error::new("session.busy", "The agent is working.")),
            None => Ok(()),
        }
    }
    /// All entries, straight from the store: after an error, nobody knows whether something was saved.
    pub async fn entries(&self) -> Result<Vec<Entry>> {
        let all = self.parts().store.entries(&self.id, 0).await?;
        self.tell(&all);
        Ok(all)
    }
    fn tell(&self, entries: &[Entry]) {
        for e in entries {
            if self.told.fetch_max(e.n, SeqCst) < e.n {
                self.event(Event::Saved(e.clone()));
            }
        }
    }
    pub async fn save(&self, items: Vec<Item>) -> Result<Vec<Entry>> {
        let new = self.parts().store.save(&self.id, self.now(), items.into()).await?;
        self.tell(&new);
        Ok(new)
    }
    pub async fn save_and(&self, items: Vec<Item>, change: impl FnOnce(&mut Vec<Poke>), held: Option<bool>) -> Result<Vec<Entry>> {
        self.save_with(held, |pokes| {
            change(pokes);
            items
        })
        .await
    }
    /// Saves a change of the pokes together with the entries that `change` gives. `held`: whether new pokes are paused from now on.
    pub async fn save_with(&self, held: Option<bool>, change: impl FnOnce(&mut Vec<Poke>) -> Vec<Item>) -> Result<Vec<Entry>> {
        let mut pokes = self.pokes.lock().await;
        // Taken out: if this fails or is dropped, the next one reads them from the store.
        let old = self.take_pokes(&mut pokes).await?;
        let mut list = old.clone();
        let items = change(&mut list);
        let paused = held.unwrap_or(pokes.held);
        list.iter_mut().filter(|p| !old.iter().any(|o| o.id == p.id)).for_each(|p| p.paused = paused);
        let changed = list != old;
        if items.is_empty() && !changed {
            pokes.put(old, held);
            return Ok(vec![]);
        }
        let change = Change { items, pokes: changed.then(|| list.clone()) };
        let new = self.parts().store.save(&self.id, self.now(), change).await?;
        self.tell(&new);
        if changed {
            self.event(Event::Pokes(list.clone()));
        }
        pokes.put(list, held);
        drop(pokes);
        self.look.notify_one();
        Ok(new)
    }

    /// Only with the door held, and when no turn is running.
    pub fn launch(self: &Arc<Self>, entries: Vec<Entry>, task: Task) -> Turn {
        let run = Arc::new(Run {
            stop: CancellationToken::new(),
            leave: CancellationToken::new(),
            over: CancellationToken::new(),
            outcome: OnceLock::new(),
            sleep: Mutex::default(),
            question: Mutex::default(),
        });
        *lock(&self.slot) = Some(run.clone());
        let kept = if matches!(task, Task::Shorten) { calls::last_end(&entries) } else { None };
        let work = turn::Work::new(self.clone(), run.clone(), entries, task);
        let running = Running(self.clone(), run.clone());
        tokio::spawn(async move {
            let Running(a, run) = &running;
            a.set_state(State::Working);
            let out = turn::caught(work.run()).await;
            let _door = a.door.lock().await;
            let _ = run.outcome.set(out.clone());
            *lock(&a.slot) = None;
            if let Err(e) = &out {
                tracing::error!(session = a.id, "A turn was broken off: {e}");
            }
            a.set_state(State::Idle(out.ok().flatten().or(kept)));
        });
        Turn(run)
    }
    pub fn leave(&self) {
        if let Some(run) = &*lock(&self.slot) {
            run.leave.cancel();
        }
        self.leave_children();
    }
    async fn shorten_now(self: &Arc<Self>) -> Result<()> {
        let door = self.door.lock().await;
        let entries = self.entries().await?;
        if lock(&self.slot).is_some() || calls::is_open(&entries) {
            self.shorten.store(true, SeqCst);
            return Ok(());
        }
        let turn = self.launch(entries, Task::Shorten);
        drop(door);
        turn.end().await.map(|_| ())
    }
    pub async fn stop(self: &Arc<Self>) -> Result<()> {
        let paused = self.pause(true).await;
        let mut first = None;
        loop {
            let door = self.door.lock().await;
            let run = lock(&self.slot).clone();
            match (run, &first) {
                (Some(run), None) => {
                    run.stop.cancel();
                    drop(door);
                    match Turn(run.clone()).end().await {
                        // Nothing more can be saved now.
                        Err(e) => {
                            let _ = self.stop_children().await;
                            return Err(e);
                        }
                        // It may have come to its end or been left just before.
                        Ok(_) => first = Some(run),
                    }
                }
                // Somebody started another turn after the one that was meant.
                (Some(_), Some(_)) => return paused,
                (None, _) => {
                    self.stop_children().await?;
                    let entries = self.entries().await?;
                    if calls::is_open(&entries) {
                        let mut items = calls::closing(&entries, Why::Stop);
                        items.push(Item::End { end: End::Stopped });
                        self.save(items).await?;
                        self.set_state(State::Idle(Some(End::Stopped)));
                    }
                    return paused;
                }
            }
        }
    }
    async fn answer(self: &Arc<Self>, call: String, answers: Vec<Answer>) -> Result<Turn> {
        let missing = || Error::new("question.missing", "This question is not open.");
        loop {
            let door = self.door.lock().await;
            let Some(run) = lock(&self.slot).clone() else {
                let mut entries = self.entries().await?;
                let questions = match calls::left_open(&entries) {
                    Open::Question { call: c, questions } if c == call => questions,
                    _ => return Err(missing()),
                };
                fits(&questions, &answers)?;
                self.settle(&entries).await?;
                let output = crate::own_tools::answered(&questions, &answers);
                entries.extend(self.save(vec![Item::Result { call, output }]).await?);
                return Ok(self.launch(entries, Task::Go));
            };
            let left = {
                let mut q = lock(&run.question);
                match std::mem::take(&mut *q) {
                    Asking::Open(c, tell) if c == call => {
                        if let State::Waiting { questions, .. } = &*lock(&self.state)
                            && let Err(e) = fits(questions, &answers)
                        {
                            *q = Asking::Open(c, tell);
                            return Err(e);
                        }
                        // The turn takes it out under the same lock before it stops listening.
                        let _ = tell.send(answers);
                        return Ok(Turn(run.clone()));
                    }
                    other => {
                        let left = matches!(&other, Asking::Left(c) if *c == call);
                        *q = other;
                        left
                    }
                }
            };
            drop(door);
            if !left {
                return Err(missing());
            }
            run.over.cancelled().await;
        }
    }
}
fn fits(questions: &[Question], answers: &[Answer]) -> Result<()> {
    match questions.len() == answers.len() {
        true => Ok(()),
        false => Err(Error::new("question.answers", format!("{} answers are needed.", questions.len()))),
    }
}

/// Makes the session free again, whatever happens to the turn.
struct Running(Arc<Inner>, Arc<Run>);
impl Drop for Running {
    fn drop(&mut self) {
        lock(&self.0.slot).take_if(|r| Arc::ptr_eq(r, &self.1));
        self.1.over.cancel();
        self.0.look.notify_one();
        self.0.changed.send_replace(());
    }
}

/// Runs it to its end, also if the caller goes away: nothing that begins a turn may be left half done.
async fn detached<T: Send + 'static>(f: impl Future<Output = Result<T>> + Send + 'static) -> Result<T> {
    tokio::spawn(f).await.unwrap_or_else(|e| Err(Error::new("loop.broken", format!("This is a mistake in the loop: {e}"))))
}
/// A panic while it is held leaves nothing half done: all of these are only set as a whole.
pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
