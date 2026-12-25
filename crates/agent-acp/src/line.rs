//! One client. What it is told waits in a queue of limited size, so that a slow one neither stops an agent nor fills the memory:
//! if there is too much, the rest is read from the store once the client has caught up.
use crate::show;
use crate::tell::{self, Can, Key, Tell, Teller, meta};
use agent_client_protocol::Client;
use agent_client_protocol::v1::ConnectionTo;
use agent_client_protocol::v1::schema::{
    ContentBlock, ErrorStopReason, IdleStateUpdate, IdleStopReason, Notice, NoticeSeverity, RunningStateUpdate, SessionCancelCapabilities,
    SessionNotification, SessionUpdate, StateUpdate, StopReason, SubagentSessionCapabilities, SubagentUpdate, ToolCallStatus, ToolCallUpdate,
    ToolCallUpdateFields, UnknownStateUpdate,
};
use agent_client_protocol::{UntypedMessage, v1::schema};
use agent_core::{End, Entry, Event, Error, Item, Origin, Poke, Session, State, Store};
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, atomic::{AtomicU64, Ordering::SeqCst}};
use tokio::sync::{Notify, Semaphore};
use tokio_util::sync::CancellationToken;

/// So many updates are on their way to the client at once.
const ON_THE_WAY: usize = 16;
/// How many bytes may wait before the rest is left to the store.
const MOST: usize = 2_000_000;
/// How many lines about the work of a sub-agent are shown in its call.
const LINES: usize = 10;

type Do = Box<dyn FnOnce(&ConnectionTo<Client>) + Send>;
/// Answers a prompt.
pub type Reply = Box<dyn FnOnce(Result<End, Error>) + Send>;
#[derive(Default)]
enum Asked {
    #[default]
    No,
    /// The message is not saved yet. With the number of the prompt.
    Soon(u64, Reply),
    /// The turn that runs is from this client, which waits for the reply.
    Mine(u64, Reply),
    /// Something that is no turn, e.g. `/compact`.
    Command,
}
enum Out {
    Update { session: String, tell: Tell, size: usize },
    /// All pokes of a session, only the last list counts.
    Pokes { session: String, pokes: Vec<Poke> },
    Do(Do),
    /// Tells what is in the store and was not told yet.
    CatchUp(String),
}
struct Seat {
    teller: Teller,
    /// Events are left out until the queue comes to `CatchUp`.
    behind: bool,
    /// Pieces of the reply that is being written were left out. Otherwise all of it can be shown live after catching up.
    missed: bool,
    /// The last entry that was left out.
    seen: u64,
    /// Comes before the next entry.
    before: Vec<Tell>,
    /// The client got the reply to `session/new`, `load` or `resume`.
    ready: bool,
    asked: Asked,
    /// The client reported that messages of the user wait on its side.
    waiting: bool,
    /// It is about to leave, once it was told everything.
    parting: bool,
    /// It was told that a turn has started, so it has to hear of its end.
    noted: bool,
    /// It heard of the end of a turn, or asked for one itself, since it opened the session.
    heard: bool,
    parent: Option<String>,
}
/// A sub-agent as a part of the call that started it, for clients that do not know child sessions.
struct Kid {
    parent: String,
    call: String,
    lines: VecDeque<String>,
    /// Whether it failed, and its last text.
    end: Option<(bool, String)>,
    last: String,
    /// Something of it was not told, because the client was behind.
    stale: bool,
}
#[derive(Default)]
struct Queue {
    out: VecDeque<Out>,
    size: usize,
    seats: HashMap<String, Seat>,
    kids: HashMap<String, Kid>,
}

pub struct Line {
    pub id: u64,
    /// Makes ids of messages different from those of earlier connections.
    pub tag: String,
    pub gone: CancellationToken,
    cx: OnceLock<ConnectionTo<Client>>,
    can: Mutex<Can>,
    q: Mutex<Queue>,
    wake: Notify,
    places: Semaphore,
    store: Arc<dyn Store>,
    sizes: Arc<Sizes>,
    says: AtomicU64,
}
/// How much fits into the models.
#[derive(Default)]
pub struct Sizes(Mutex<HashMap<String, u64>>);
impl Sizes {
    pub fn get(&self, model: &str) -> Option<u64> {
        lock(&self.0).get(model).copied()
    }
    pub fn set(&self, model: &str, size: u64) {
        lock(&self.0).insert(model.into(), size);
    }
}

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Asked {
    /// The client knows of this turn, because it waits for its reply.
    fn covers(&self, why: &str) -> bool {
        matches!(self, Asked::Mine(..) | Asked::Command) || (why == "prompt" && matches!(self, Asked::Soon(..)))
    }
}

impl Queue {
    fn push(&mut self, session: &str, tell: Tell) {
        let size = weight(&tell.update);
        self.size += size;
        if let Some(key) = &tell.key {
            let text = matches!(key, Key::Text(_));
            for o in self.out.iter_mut().rev().take(200) {
                let (old, had) = match o {
                    Out::Update { session: s, tell, size } if s == session => (tell, size),
                    Out::CatchUp(s) if s == session => break,
                    _ => continue,
                };
                if old.key.as_ref() == Some(key) {
                    if !text {
                        self.size -= *had;
                        (*old, *had) = (tell, size);
                        return;
                    }
                    if join(&mut old.update, &tell.update) {
                        *had += size;
                        return;
                    }
                }
                // Text may only be joined with what comes directly before it, and news of a call must not come before older ones.
                let same_call = matches!((key, &old.update), (Key::Progress(c), SessionUpdate::ToolCallUpdate(u)) if *u.tool_call_id.0 == **c);
                if text || same_call {
                    break;
                }
            }
        }
        self.out.push_back(Out::Update { session: session.into(), tell, size });
    }
}
fn join(old: &mut SessionUpdate, new: &SessionUpdate) -> bool {
    let (a, b) = match (old, new) {
        (SessionUpdate::AgentMessageChunk(a), SessionUpdate::AgentMessageChunk(b)) => (a, b),
        (SessionUpdate::AgentThoughtChunk(a), SessionUpdate::AgentThoughtChunk(b)) => (a, b),
        _ => return false,
    };
    match (&mut a.content, &b.content) {
        (ContentBlock::Text(a), ContentBlock::Text(b)) => a.text.push_str(&b.text),
        _ => return false,
    }
    true
}
fn weight(u: &SessionUpdate) -> usize {
    100 + match u {
        SessionUpdate::AgentMessageChunk(c) | SessionUpdate::AgentThoughtChunk(c) => match &c.content {
            ContentBlock::Text(t) => t.text.len(),
            _ => 0,
        },
        other => serde_json::to_vec(other).map_or(0, |v| v.len()),
    }
}

impl Line {
    pub fn new(id: u64, tag: String, store: Arc<dyn Store>, sizes: Arc<Sizes>) -> Arc<Self> {
        Arc::new(Line {
            id,
            tag,
            gone: CancellationToken::new(),
            cx: OnceLock::new(),
            can: Mutex::default(),
            q: Mutex::default(),
            wake: Notify::new(),
            places: Semaphore::new(ON_THE_WAY),
            store,
            sizes,
            says: AtomicU64::new(0),
        })
    }
    /// The client said what it can.
    pub fn begin(self: &Arc<Self>, cx: ConnectionTo<Client>, can: Can) {
        *lock(&self.can) = can;
        if self.cx.set(cx).is_ok() {
            let me = self.clone();
            tokio::spawn(async move {
                tokio::select! {
                    _ = me.gone.cancelled() => {}
                    _ = me.pump() => me.gone.cancel(),
                }
            });
        }
    }
    pub fn can(&self) -> Can {
        *lock(&self.can)
    }
    /// An update was written to the client.
    pub fn written(&self) {
        self.places.add_permits(1);
    }

    /// The session is there for this client, but nothing is told until [`Line::ready`].
    /// `knows`: what the client has already. Then come [`Line::catch_up`] and [`Line::ready`].
    pub fn sit(&self, session: &str, folder: Option<PathBuf>, knows: Option<&[Entry]>) {
        let teller = self.teller(folder, None, knows);
        let mut q = lock(&self.q);
        // It may open a session that it has open already.
        let (asked, waiting) = q.seats.remove(session).map(|s| (s.asked, s.waiting)).unwrap_or_default();
        let heard = !matches!(asked, Asked::No);
        let seat = Seat { seen: teller.n, teller, behind: true, missed: false, before: vec![], ready: false, asked, waiting, parting: false, noted: false, heard, parent: None };
        q.seats.insert(session.into(), seat);
    }
    fn teller(&self, folder: Option<PathBuf>, parent: Option<String>, knows: Option<&[Entry]>) -> Teller {
        let tag = if knows.is_some() { format!("-{}", self.tag) } else { String::new() };
        let mut t = Teller::new(self.can(), folder, parent, 0, tag);
        t.pieces = false;
        for e in knows.unwrap_or_default() {
            t.entry(e, false);
        }
        t
    }
    /// With its sub-agents.
    pub fn leave(&self, session: &str) {
        let mut q = lock(&self.q);
        let mut gone = vec![session.to_owned()];
        while let Some(id) = gone.pop() {
            q.seats.remove(&id);
            gone.extend(q.seats.iter().filter(|(_, s)| s.parent.as_deref() == Some(&id)).map(|(k, _)| k.clone()));
            q.kids.retain(|_, k| k.parent != id);
        }
    }
    /// Once everything before this is told. `f` comes after it.
    pub fn part(self: &Arc<Self>, session: &str, f: impl FnOnce() + Send + 'static) {
        if let Some(s) = lock(&self.q).seats.get_mut(session) {
            s.parting = true;
        }
        let (me, id) = (self.clone(), session.to_owned());
        self.after(move |_| {
            // Unless the client loaded it again.
            if lock(&me.q).seats.get(&id).is_some_and(|s| s.parting) {
                me.leave(&id);
            }
            f();
        });
    }
    /// Its own session, not a sub-agent.
    pub fn has(&self, session: &str) -> bool {
        lock(&self.q).seats.get(session).is_some_and(|s| s.parent.is_none() && !s.parting)
    }
    pub fn sessions(&self) -> Vec<String> {
        lock(&self.q).seats.iter().filter(|(_, s)| s.parent.is_none()).map(|(id, _)| id.clone()).collect()
    }
    /// Also a sub-agent.
    pub fn knows(&self, session: &str) -> bool {
        lock(&self.q).seats.contains_key(session)
    }
    pub fn catch_up(&self, session: &str) {
        self.queue(Out::CatchUp(session.into()));
    }
    /// From now on the client hears of turns. `why`: one is running already.
    pub fn ready(&self, session: &str) {
        if let Some(s) = lock(&self.q).seats.get_mut(session) {
            s.ready = true;
        }
    }
    /// The agent may have been writing already when this client came. Before [`Line::catch_up`].
    pub fn missed(&self, session: &str) {
        if let Some(s) = lock(&self.q).seats.get_mut(session) {
            s.missed = true;
        }
    }
    /// The next message of a person is from this client. It is answered when that turn is over. Gives a number for
    /// [`Line::take_reply`], or the reply back if the one before is not answered yet.
    pub fn asks(&self, session: &str, reply: Reply) -> Result<u64, Reply> {
        let mut q = lock(&self.q);
        let Some(s) = q.seats.get_mut(session).filter(|s| matches!(s.asked, Asked::No)) else { return Err(reply) };
        let n = self.says.fetch_add(1, SeqCst);
        (s.asked, s.heard) = (Asked::Soon(n, reply), true);
        Ok(n)
    }
    /// If it was not answered.
    pub fn take_reply(&self, session: &str, n: u64) -> Option<Reply> {
        let mut q = lock(&self.q);
        let asked = &mut q.seats.get_mut(session)?.asked;
        match std::mem::take(asked) {
            Asked::Soon(i, r) | Asked::Mine(i, r) if i == n => Some(r),
            other => {
                *asked = other;
                None
            }
        }
    }
    /// The turn is left without an end.
    pub fn give_up(&self, session: &str) {
        let asked = lock(&self.q).seats.get_mut(session).map(|s| std::mem::take(&mut s.asked));
        if let Some(Asked::Soon(_, r) | Asked::Mine(_, r)) = asked {
            self.after(move |_| r(Err(crate::commands::left())));
        }
    }
    /// `false`: a prompt is not answered yet.
    pub fn command(&self, session: &str, runs: bool) -> bool {
        let mut q = lock(&self.q);
        let Some(s) = q.seats.get_mut(session) else { return true };
        match (&s.asked, runs) {
            (Asked::No, true) => s.asked = Asked::Command,
            (Asked::Command, false) => s.asked = Asked::No,
            _ => return false,
        }
        true
    }
    pub fn set_waiting(&self, session: &str, waiting: bool) {
        if let Some(s) = lock(&self.q).seats.get_mut(session) {
            s.waiting = waiting;
        }
    }
    pub fn waits(&self, session: &str) -> bool {
        lock(&self.q).seats.get(session).is_some_and(|s| s.waiting)
    }

    fn queue(&self, o: Out) {
        lock(&self.q).out.push_back(o);
        self.wake.notify_one();
    }
    pub fn tell(&self, session: &str, tell: Tell) {
        lock(&self.q).push(session, tell);
        self.wake.notify_one();
    }
    /// After everything that is told already.
    pub fn after(&self, f: impl FnOnce(&ConnectionTo<Client>) + Send + 'static) {
        self.queue(Out::Do(Box::new(f)));
    }
    /// A text for the user that is not a part of the conversation.
    pub fn say(&self, session: &str, text: &str) {
        let id = format!("s{}-{}", self.says.fetch_add(1, SeqCst), self.tag);
        self.tell(session, tell::say(&id, text, meta("note", json!(true))));
    }
    pub fn warn(&self, session: &str, text: &str) {
        match self.can().notices {
            true => self.tell(session, SessionUpdate::Notice(Notice::new(NoticeSeverity::Warning, text)).into()),
            false => self.say(session, &format!("{text}\n\n")),
        }
    }
    fn note(&self, method: &'static str, params: Value) {
        self.after(move |cx| {
            if let Ok(m) = UntypedMessage::new(method, params) {
                let _ = cx.send_notification(m);
            }
        });
    }
    pub fn pokes(&self, session: &str, pokes: Vec<Poke>) {
        let mut q = lock(&self.q);
        if !q.seats.get(session).is_some_and(|s| s.ready) {
            return;
        }
        // In the place of the older list, so that it still comes before the reply to what changed it.
        let old = q.out.iter_mut().find_map(|o| if let Out::Pokes { session: s, pokes } = o { (s == session).then_some(pokes) } else { None });
        match old {
            Some(old) => *old = pokes,
            None => q.out.push_back(Out::Pokes { session: session.into(), pokes }),
        }
        drop(q);
        self.wake.notify_one();
    }

    /// A turn that is not from a prompt of this client.
    pub fn started(&self, session: &str, why: &str) {
        match lock(&self.q).seats.get_mut(session) {
            Some(s) if s.ready && !s.noted && !s.asked.covers(why) => s.noted = true,
            _ => return,
        }
        self.note("_io.twodb/turn", json!({ "sessionId": session, "state": "started", "why": why }));
    }
    pub fn ended(&self, session: &str, why: &str, end: Option<&End>) {
        match lock(&self.q).seats.get_mut(session) {
            Some(s) if s.noted => (s.noted, s.heard) = (false, true),
            _ => return,
        }
        let mut params = json!({ "sessionId": session, "state": "ended", "why": why });
        if let Some(end) = end {
            tell::put_end(&mut params, end);
        }
        self.note("_io.twodb/turn", params);
    }
    /// A turn that began and ended while the client could not hear of it.
    pub fn missed_end(&self, session: &str, why: &str, end: &End) {
        match lock(&self.q).seats.get_mut(session) {
            Some(s) if !s.noted && !s.heard => s.noted = true,
            _ => return,
        }
        self.note("_io.twodb/turn", json!({ "sessionId": session, "state": "started", "why": why }));
        self.ended(session, why, Some(end));
    }

    /// Called while the agent works, so it only puts something into the queue.
    pub fn event(&self, session: &str, e: &Event) {
        let mut q = lock(&self.q);
        let q = &mut *q;
        if q.kids.contains_key(session) {
            self.kid(q, session, e);
            self.wake.notify_one();
        }
        let full = q.size > MOST;
        let Some(s) = q.seats.get_mut(session) else { return };
        if full && !s.behind {
            (s.behind, s.teller.pieces, s.missed) = (true, false, true);
            q.out.push_back(Out::CatchUp(session.into()));
        }
        if let Event::Saved(Entry { n, item: Item::User { from: Origin::Person, .. }, .. }) = e {
            match std::mem::take(&mut s.asked) {
                Asked::Soon(i, r) => (s.asked, s.teller.own) = (Asked::Mine(i, r), *n),
                other => s.asked = other,
            }
        }
        match e {
            // The next reply is seen from its start.
            Event::Saved(_) => s.missed = false,
            Event::Text(_) | Event::Thinking(_) | Event::Calling { .. } => s.missed |= !s.teller.pieces,
            _ => {}
        }
        let mut out: Vec<Tell> = vec![];
        let mut told = None;
        match e {
            // Something in between is missing.
            Event::Saved(e) if e.n > s.teller.n + 1 && !s.behind => {
                (s.behind, s.seen) = (true, e.n);
                q.out.push_back(Out::CatchUp(session.into()));
            }
            Event::Saved(e) if s.behind => s.seen = s.seen.max(e.n),
            Event::Saved(e) if e.n > s.teller.n => {
                out = s.teller.entry(e, true);
                if let Item::Reply(r) = &e.item {
                    out.extend(tell::usage(r, self.size(r)));
                }
                told = Some(e.n);
            }
            Event::Text(t) => out.extend(s.teller.piece(t, false)),
            Event::Thinking(t) => out.extend(s.teller.piece(t, true)),
            Event::Calling { call, name } => out.extend(s.teller.calling(call.clone(), name.clone())),
            Event::Progress { call, text } if !s.behind => out.extend(s.teller.progress(call, text)),
            // Nothing of this try was shown.
            Event::Again { .. } if s.behind && s.seen > s.teller.n => {}
            Event::Again { why, .. } => {
                let told = s.teller.again(why);
                if s.behind {
                    s.teller.pieces = false;
                    s.before.extend(told);
                } else {
                    out = told;
                }
            }
            Event::State(State::Shortening) if !s.behind => out.extend(s.teller.shortening()),
            Event::State(state) if !s.behind => {
                out.extend(s.teller.shortened());
                if let State::Sleeping { call, until, reason } = state {
                    out.push(tell::sleeping(call, *until, reason));
                }
            }
            _ => {}
        }
        for t in out {
            q.push(session, t);
        }
        if let Some(n) = told.filter(|_| self.can().saved) {
            let m = saved(session, n);
            q.out.push_back(Out::Do(Box::new(move |cx| drop(m.map(|m| cx.send_notification(m))))));
        }
        match e {
            Event::Saved(Entry { item: Item::Result { output, .. }, .. }) => {
                if let Some(id) = tell::child(output) {
                    self.show_kid(q, id);
                }
            }
            Event::Child(c) => self.child(q, c, Some(&[]), true),
            Event::State(state) => {
                self.child_state(q, session, state);
                // Right here, before the next turn can begin.
                if let State::Idle(Some(end)) = state
                    && let Some(s) = q.seats.get_mut(session)
                {
                    match std::mem::take(&mut s.asked) {
                        Asked::Mine(_, reply) => {
                            let end = end.clone();
                            q.out.push_back(Out::Do(Box::new(move |_| reply(Ok(end)))));
                        }
                        other => s.asked = other,
                    }
                }
            }
            _ => {}
        }
        self.wake.notify_one();
    }
    fn size(&self, r: &agent_core::Reply) -> u64 {
        self.sizes.get(&r.model).unwrap_or(tell::SIZE)
    }

    /// Makes a sub-agent known, the parent first.
    fn child(&self, q: &mut Queue, c: &Session, knows: Option<&[Entry]>, live: bool) {
        let (Some(parent), Some(call)) = (&c.parent, &c.parent_call) else { return };
        let Some(folder) = q.seats.get(parent).map(|s| s.teller.folder.clone()) else { return };
        if !self.can().subagents {
            let k = Kid { parent: parent.clone(), call: call.clone(), lines: VecDeque::new(), end: None, last: String::new(), stale: false };
            q.kids.insert(c.id.clone(), k);
            return;
        }
        let mut u = SubagentUpdate::new(c.id.clone()).title(c.title.clone()).meta(meta("call", json!(call)));
        if let Some(kind) = &c.agent {
            u = u.description(kind.clone());
        }
        if live {
            u = u.capabilities(cancels());
        }
        q.push(parent, SessionUpdate::SubagentUpdate(u).into());
        let mut teller = self.teller(folder, Some(parent.clone()), knows);
        teller.pieces = live;
        let seat = Seat { seen: teller.n, teller, behind: !live, missed: false, before: vec![], ready: true, asked: Asked::No, waiting: false, parting: false, noted: false, heard: false, parent: Some(parent.clone()) };
        q.seats.insert(c.id.clone(), seat);
    }
    /// One that is in the store. `end`: `None` if it still works. Then come [`Line::catch_up`] and [`Line::child_now`].
    pub fn old_child(&self, c: &Session, knows: Option<&[Entry]>, end: Option<&End>, last: String) {
        let mut q = lock(&self.q);
        self.child(&mut q, c, knows, false);
        if let Some(k) = q.kids.get_mut(&c.id) {
            k.end = end.map(|e| (*e != End::Done, last.clone()));
            k.last = last;
        }
    }
    fn child_state(&self, q: &mut Queue, id: &str, state: &State) {
        let Some(parent) = q.seats.get(id).and_then(|s| s.parent.clone()) else { return };
        let now = match state {
            State::Idle(None) => StateUpdate::Unknown(UnknownStateUpdate::new()),
            State::Idle(Some(end)) => StateUpdate::Idle(IdleStateUpdate::new().stop_reason(stop(end))),
            _ => StateUpdate::Running(RunningStateUpdate::new()),
        };
        // Everything it did comes first, also if it is still in the store.
        q.push(&parent, SessionUpdate::SubagentUpdate(SubagentUpdate::new(id.to_owned()).state(now)).into());
    }
    /// What it does now, after the client loaded its parent.
    pub fn child_now(&self, id: &str, state: &State, last: &str) {
        let mut q = lock(&self.q);
        if let (Some(k), State::Idle(Some(end))) = (q.kids.get_mut(id), state) {
            // It may have ended while the parent was being loaded.
            let end = Some((*end != End::Done, last.to_owned()));
            if k.end != end {
                k.end = end;
                self.show_kid(&mut q, id);
                self.wake.notify_one();
            }
        }
        if let Some(parent) = q.seats.get(id).and_then(|s| s.parent.clone()) {
            if !matches!(state, State::Idle(_)) {
                q.push(&parent, SessionUpdate::SubagentUpdate(SubagentUpdate::new(id.to_owned()).capabilities(cancels())).into());
            }
            self.child_state(&mut q, id, state);
            self.wake.notify_one();
        }
    }

    fn kid(&self, q: &mut Queue, id: &str, e: &Event) {
        let Some(k) = q.kids.get_mut(id) else { return };
        match e {
            Event::Saved(Entry { item: Item::Reply(r), .. }) => {
                if !r.text.trim().is_empty() {
                    k.last = r.text.trim().into();
                    k.lines.push_back(show::line(&r.text));
                }
                let title = |c: &agent_core::Call| show::title(&c.name, &serde_json::from_str(&c.input).unwrap_or_default());
                k.lines.extend(r.calls.iter().map(title));
                k.lines.drain(..k.lines.len().saturating_sub(LINES));
            }
            Event::State(State::Idle(end)) => k.end = Some((!matches!(end, Some(End::Done)), k.last.clone())),
            Event::State(State::Working) => k.end = None,
            _ => return,
        }
        self.show_kid(q, id);
    }
    fn show_kid(&self, q: &mut Queue, id: &str) {
        let Some(k) = q.kids.get_mut(id) else { return };
        k.stale = q.seats.get(&k.parent).is_none_or(|s| s.behind);
        if k.stale {
            return;
        }
        let (parent, tell) = (k.parent.clone(), kid_update(id, k));
        q.push(&parent, tell);
    }

    async fn pump(&self) {
        loop {
            let next = {
                let mut q = lock(&self.q);
                let next = q.out.pop_front();
                if let Some(Out::Update { size, .. }) = &next {
                    q.size -= size;
                }
                next
            };
            let sent = match next {
                None => {
                    self.wake.notified().await;
                    continue;
                }
                Some(Out::Update { session, tell, .. }) => self.send(&session, tell).await,
                Some(Out::Pokes { session, pokes }) => {
                    // Not at the end of the queue, where the reply may be already.
                    if let (Some(cx), Ok(m)) = (self.cx.get(), UntypedMessage::new("_io.twodb/pokes", json!({ "sessionId": session, "pokes": pokes }))) {
                        let _ = cx.send_notification(m);
                    }
                    true
                }
                Some(Out::Do(f)) => {
                    self.cx.get().map(f);
                    true
                }
                Some(Out::CatchUp(session)) => self.read_on(&session).await,
            };
            if !sent {
                return;
            }
        }
    }
    /// Waits until there is a place on the way to the client.
    async fn send(&self, session: &str, tell: Tell) -> bool {
        let (Some(cx), Ok(place)) = (self.cx.get(), self.places.acquire().await) else { return false };
        place.forget();
        cx.send_notification(SessionNotification::new(session.to_owned(), tell.update)).is_ok()
    }
    async fn read_on(&self, session: &str) -> bool {
        let mut usage = None;
        loop {
            let Some(n) = lock(&self.q).seats.get(session).filter(|s| s.behind).map(|s| s.teller.n) else { return true };
            let entries = match self.store.entries(session, n).await {
                Ok(e) => e,
                Err(e) => {
                    tracing::warn!(session, "A client cannot be told what happened: {e}");
                    self.warn(session, &format!("The conversation cannot be read: {}", e.message));
                    return true;
                }
            };
            for e in &entries {
                let told = {
                    let mut q = lock(&self.q);
                    let q = &mut *q;
                    // It was left meanwhile, or somebody loaded it again.
                    let Some(s) = q.seats.get_mut(session).filter(|s| s.behind && s.teller.n + 1 == e.n) else { return true };
                    let mut told = std::mem::take(&mut s.before);
                    told.extend(s.teller.entry(e, false));
                    if let Item::Result { output, .. } = &e.item
                        && let Some(id) = tell::child(output)
                        && let Some(k) = q.kids.get_mut(id)
                    {
                        k.stale = false;
                        told.push(kid_update(id, k));
                    }
                    told
                };
                for t in told {
                    if !self.send(session, t).await {
                        return false;
                    }
                }
                if let (true, Ok(m), Some(cx)) = (self.can().saved, saved(session, e.n), self.cx.get()) {
                    let _ = cx.send_notification(m);
                }
                if let Item::Reply(r) = &e.item {
                    usage = tell::usage(r, self.size(r)).or(usage);
                }
            }
            let rest = {
                let mut q = lock(&self.q);
                let q = &mut *q;
                let Some(s) = q.seats.get_mut(session) else { return true };
                if s.teller.n < s.seen {
                    // Another program works on it if it stays so.
                    if entries.is_empty() {
                        s.seen = s.teller.n;
                    }
                    continue;
                }
                s.behind = false;
                s.teller.pieces |= !s.missed;
                let mut rest = std::mem::take(&mut s.before);
                rest.extend(s.teller.next_runs());
                for (id, k) in q.kids.iter_mut().filter(|(_, k)| k.stale && k.parent == session) {
                    k.stale = false;
                    rest.push(kid_update(id, k));
                }
                rest
            };
            for t in rest.into_iter().chain(usage) {
                if !self.send(session, t).await {
                    return false;
                }
            }
            return true;
        }
    }
}
/// The client was told all of this entry and of those before it.
fn saved(session: &str, n: u64) -> Result<UntypedMessage, agent_client_protocol::Error> {
    UntypedMessage::new("_io.twodb/saved", json!({ "sessionId": session, "n": n }))
}
fn cancels() -> SubagentSessionCapabilities {
    SubagentSessionCapabilities::new().cancel(SessionCancelCapabilities::new())
}
fn stop(end: &End) -> IdleStopReason {
    match (tell::reason(end), end) {
        (Some(StopReason::EndTurn), _) => IdleStopReason::EndTurn,
        (Some(StopReason::MaxTokens), _) => IdleStopReason::MaxTokens,
        (Some(StopReason::MaxTurnRequests), _) => IdleStopReason::MaxTurnRequests,
        (Some(StopReason::Refusal), _) => IdleStopReason::Refusal,
        (None, End::Failed { code, message }) => {
            let e = schema::Error::new(-32603, message.clone()).data(json!({ "code": code }));
            IdleStopReason::Error(ErrorStopReason::new().error(e))
        }
        _ => IdleStopReason::Cancelled,
    }
}
fn kid_update(id: &str, k: &Kid) -> Tell {
    let (status, text) = match &k.end {
        None => (ToolCallStatus::InProgress, k.lines.iter().map(|l| format!("- {l}\n")).collect()),
        Some((failed, last)) => (if *failed { ToolCallStatus::Failed } else { ToolCallStatus::Completed }, last.clone()),
    };
    let text = if text.is_empty() { "It has not said anything yet.".into() } else { text };
    let fields = ToolCallUpdateFields::new().status(status).content(vec![show::content(show::text(text))]);
    let u = ToolCallUpdate::new(k.call.clone(), fields).meta(meta("session", json!(id)));
    Tell { key: Some(Key::Progress(k.call.clone())), update: SessionUpdate::ToolCallUpdate(u) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use agent_core::MemoryStore;

    /// What waits for a client that reads nothing has a limit, and nothing is added once it is reached.
    #[tokio::test]
    async fn a_full_queue() {
        let line = Line::new(1, "t".into(), Arc::new(MemoryStore::new()), Arc::default());
        line.sit("s", None, Some(&[]));
        if let Some(s) = lock(&line.q).seats.get_mut("s") {
            (s.behind, s.teller.pieces) = (false, true);
        }
        for _ in 0..100 {
            line.event("s", &Event::Text("x".repeat(100_000)));
        }
        let q = lock(&line.q);
        assert!(q.size > MOST / 2 && q.size < MOST + 200_000, "{}", q.size);
        assert!(q.seats["s"].behind);
        assert_eq!(q.out.iter().filter(|o| matches!(o, Out::CatchUp(_))).count(), 1);
    }
}
