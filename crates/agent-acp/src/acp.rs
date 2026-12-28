//! The sessions. They belong to `Acp`, not to a connection.
use crate::about::{About, Secrets, known};
use crate::ask::Asks;
use crate::line::{Line, Sizes, lock};
use crate::{Command, Host, McpServer, ModelChoice, More, Opening, show, tell};
use agent_client_protocol::Error;
use agent_client_protocol::v1::schema::{
    AvailableCommand, AvailableCommandInput, AvailableCommandsUpdate, ConfigOptionUpdate, SessionConfigOption, SessionConfigOptionCategory,
    SessionConfigSelectOption, SessionInfoUpdate, SessionUpdate, UnstructuredCommandInput,
};
use agent_core::{
    Agent, Agents, Clock, Effort, End, Entry, Event, Item, Model, Open, Origin, Part, Session, Settings, State, Store, SystemClock, new_id,
};
use serde_json::json;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, Weak, atomic::{AtomicBool, AtomicU64, Ordering::SeqCst}};
use std::time::Duration;
use tokio::sync::watch;

/// How long a turn may take to come to a place where it can be left.
const LEAVE: Duration = Duration::from_secs(3);

/// What happens with a turn when the last client that shows the session is gone.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gone {
    /// It is left open at the next step, and goes on when a client loads or resumes the session. For a program that ends with its client.
    Leave,
    /// It goes on. For a program that has more to do than this, e.g. a server.
    GoOn,
}

/// Agents for clients that speak ACP. Copies are the same.
#[derive(Clone)]
pub struct Acp(pub(crate) Arc<Inner>);

pub struct AcpBuilder {
    store: Arc<dyn Store>,
    model: Arc<dyn Model>,
    host: Arc<dyn Host>,
    clock: Arc<dyn Clock>,
    name: (String, String),
    gone: Gone,
    folders: bool,
}
impl AcpBuilder {
    /// What the client is told about this program.
    pub fn name(mut self, name: impl Into<String>, version: impl Into<String>) -> Self {
        self.name = (name.into(), version.into());
        self
    }
    /// [`Gone::Leave`] if not said.
    pub fn gone(mut self, g: Gone) -> Self {
        self.gone = g;
        self
    }
    /// `false`: there are none here, so [`Opening::folder`] is always `None`.
    pub fn folders(mut self, yes: bool) -> Self {
        self.folders = yes;
        self
    }
    pub fn clock(mut self, c: Arc<dyn Clock>) -> Self {
        self.clock = c;
        self
    }
    pub fn build(self) -> Acp {
        Acp(Arc::new_cyclic(|me: &Weak<Inner>| {
            let (events, queue, host) = (me.clone(), me.clone(), self.host.clone());
            let mut b = Agents::builder(self.store.clone(), self.model.clone())
                .clock(self.clock.clone())
                .ask(Arc::new(Asks(me.clone())))
                .events(Arc::new(move |id, e| if let Some(a) = events.upgrade() { a.event(id, &e) }))
                .queue(move |id| queue.upgrade().is_some_and(|a| lock(&a.lines).iter().any(|l| l.waits(id))))
                .requests(move |id, x| host.exchange(id, x));
            if let Some(c) = self.host.conditions() {
                b = b.conditions(c);
            }
            Inner {
                me: me.clone(),
                agents: b.build(),
                store: self.store,
                model: self.model,
                host: self.host,
                clock: self.clock,
                name: self.name,
                gone: self.gone,
                folders: self.folders,
                lines: Mutex::default(),
                sessions: Mutex::default(),
                keys: Mutex::default(),
                changed: watch::channel(()).0,
                sizes: Arc::default(),
                leaving: AtomicBool::new(false),
            }
        }))
    }
}

impl Acp {
    pub fn new(store: Arc<dyn Store>, model: Arc<dyn Model>, host: Arc<dyn Host>) -> Acp {
        Acp::builder(store, model, host).build()
    }
    pub fn builder(store: Arc<dyn Store>, model: Arc<dyn Model>, host: Arc<dyn Host>) -> AcpBuilder {
        let name = ("agent-acp".into(), env!("CARGO_PKG_VERSION").into());
        AcpBuilder { store, model, host, clock: Arc::new(SystemClock), name, gone: Gone::Leave, folders: true }
    }
    /// The program ends: leaves all turns open, so that they go on next time, and closes all sessions. Takes at most about 3 seconds.
    /// Nothing can be opened after that.
    pub async fn leave(&self) {
        self.0.leaving.store(true, SeqCst);
        let all: Vec<String> = lock(&self.0.sessions).keys().cloned().collect();
        let all: Vec<_> = all.into_iter().map(|id| {
            let a = self.0.clone();
            tokio::spawn(async move { a.shut(&id).await })
        })
        .collect();
        for one in all {
            let _ = one.await;
        }
    }
}

pub struct Inner {
    pub me: Weak<Inner>,
    pub agents: Agents,
    pub store: Arc<dyn Store>,
    pub model: Arc<dyn Model>,
    pub host: Arc<dyn Host>,
    pub clock: Arc<dyn Clock>,
    pub name: (String, String),
    gone: Gone,
    pub folders: bool,
    pub lines: Mutex<Vec<Arc<Line>>>,
    sessions: Mutex<HashMap<String, Arc<Opened>>>,
    /// Held while a session is opened, closed or changed.
    keys: Mutex<HashMap<String, Weak<tokio::sync::Mutex<()>>>>,
    /// A client came to a session or left it.
    pub changed: watch::Sender<()>,
    pub sizes: Arc<Sizes>,
    leaving: AtomicBool,
}
/// What a client has of a session already.
pub enum Has {
    Nothing,
    All,
    /// Up to and including this entry, for each session. It wants the rest.
    Upto(HashMap<String, u64>),
}
/// A session that is open here.
pub struct Opened {
    pub agent: Agent,
    pub about: Mutex<About>,
    pub commands: Vec<Command>,
    /// As the host gave them.
    pub settings: Settings,
    opening: Opening,
    asks: AtomicBool,
    notes: Vec<String>,
    /// Nothing may begin in it any more. Looked at with the door held.
    pub closed: AtomicBool,
    /// One prompt after the other.
    pub door: tokio::sync::Mutex<()>,
    /// Counts how often it was cancelled, and how many of these are done.
    pub stops: AtomicU64,
    pub stopped: watch::Sender<u64>,
    /// What began the turn.
    pub why: Mutex<&'static str>,
}

pub fn error(e: agent_core::Error) -> Error {
    let code = match e.code {
        "session.missing" => -32002,
        "session.busy" => -32600,
        c if ["prompt.", "poke.", "question."].iter().any(|p| c.starts_with(p)) => -32602,
        _ => -32603,
    };
    Error::new(code, e.message).data(json!({ "code": e.code }))
}
pub fn wrong(why: impl Into<String>) -> Error {
    Error::new(-32602, why)
}
pub fn missing(id: &str) -> Error {
    Error::new(-32002, "This session does not exist, or it is not open here.").data(json!({ "sessionId": id, "code": "session.missing" }))
}

impl Inner {
    pub fn session(&self, id: &str) -> Option<Arc<Opened>> {
        lock(&self.sessions).get(id).cloned()
    }
    /// A session that this client has opened.
    pub fn of(&self, line: &Line, id: &str) -> Result<Arc<Opened>, Error> {
        match self.session(id).filter(|_| line.has(id)) {
            Some(o) => Ok(o),
            None if line.knows(id) || self.agents.get(id).is_some_and(|_| self.session(id).is_none()) => {
                Err(wrong("This is a sub-agent. It can only be cancelled."))
            }
            None => Err(missing(id)),
        }
    }
    pub fn lines_of(&self, id: &str) -> Vec<Arc<Line>> {
        lock(&self.lines).iter().filter(|l| l.has(id)).cloned().collect()
    }
    fn key(&self, id: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut keys = lock(&self.keys);
        if let Some(k) = keys.get(id).and_then(Weak::upgrade) {
            return k;
        }
        keys.retain(|_, k| k.strong_count() > 0);
        let k = Arc::default();
        keys.insert(id.into(), Arc::downgrade(&k));
        k
    }

    fn event(&self, id: &str, e: &Event) {
        let open = self.session(id);
        if let (Some(o), Event::Saved(Entry { item: Item::User { from, .. }, .. })) = (&open, e) {
            *lock(&o.why) = if matches!(from, Origin::Poke { .. }) { "poke" } else { "prompt" };
        }
        let lines = lock(&self.lines).clone();
        for l in &lines {
            let Some(o) = &open else {
                l.event(id, e);
                continue;
            };
            let why = *lock(&o.why);
            // The client hears of the turn before its first message.
            if matches!(e, Event::Saved(Entry { item: Item::User { .. }, .. })) {
                l.started(id, why);
            }
            l.event(id, e);
            match e {
                // Shortening is no turn, so this is the end of an earlier one.
                Event::State(State::Idle(end)) => l.ended(id, why, end.as_ref().filter(|_| why != "compact")),
                Event::State(_) => l.started(id, why),
                Event::Pokes(all) => l.pokes(id, all.clone()),
                _ => {}
            }
        }
        match e {
            Event::Saved(Entry { item: Item::Reply(r), .. }) if self.sizes.get(&r.model).is_none() => {
                let (id, r) = (id.to_owned(), agent_core::Reply { model: r.model.clone(), usage: r.usage, ..Default::default() });
                self.learn_size(r.model.clone(), move |size| {
                    for l in lines.iter().filter(|l| l.knows(&id)) {
                        tell::usage(&r, size).into_iter().for_each(|t| l.tell(&id, t));
                    }
                });
            }
            Event::State(State::Idle(_)) if open.is_some() && self.gone == Gone::GoOn => {
                let (me, id) = (self.me.clone(), id.to_owned());
                tokio::spawn(async move {
                    if let Some(a) = me.upgrade() {
                        a.release(&id).await;
                    }
                });
            }
            _ => {}
        }
    }
    fn learn_size(&self, model: String, then: impl FnOnce(u64) + Send + 'static) {
        let (m, sizes) = (self.model.clone(), self.sizes.clone());
        tokio::spawn(async move {
            if let Some(size) = m.info(&model).await.and_then(|i| i.context) {
                sizes.set(&model, size);
                then(size);
            }
        });
    }

    pub async fn create(&self, line: &Arc<Line>, folder: Option<PathBuf>, mcp: Vec<McpServer>, more: More) -> Result<Arc<Opened>, Error> {
        let id = new_id(&*self.clock);
        let about = About { folder: folder.clone(), mcp: mcp.iter().map(known).collect(), ..About::default() };
        let (key, opening) = (self.key(&id), Opening { session: id.clone(), folder, mcp, more });
        let _key = key.lock().await;
        self.open_now(line, opening, about, true).await
    }
    /// One that is in the store.
    pub async fn open(&self, line: &Arc<Line>, opening: Opening) -> Result<Arc<Opened>, Error> {
        let key = self.key(&opening.session);
        let _key = key.lock().await;
        let id = opening.session.clone();
        let s = self.store.session(&id).await.map_err(error)?.ok_or_else(|| missing(&id))?;
        if s.parent.is_some() {
            return Err(wrong("This is a sub-agent. Open the session that started it."));
        }
        if let Some(o) = self.session(&id) {
            let busy = self.works(&o).await;
            if o.opening == opening || busy {
                if o.opening != opening {
                    line.warn(&id, "The session is working, so its folder, skills and MCP servers stay as they are.");
                }
                self.allow_questions(line, &o).await?;
                return Ok(o);
            }
            self.drop_session(&id, &o).await;
        }
        let mut about = About::read(&s.about);
        let new = opening.mcp.iter().map(known).collect();
        let old = std::mem::replace(&mut about.mcp, new);
        about.folder = opening.folder.clone();
        let o = self.open_now(line, opening, about, false).await?;
        let gone: Vec<String> = old.into_iter().map(|k| k.name).filter(|n| !lock(&o.about).mcp.iter().any(|k| k.name == *n)).collect();
        if !gone.is_empty() {
            line.warn(&id, &format!("This session had MCP servers that the client did not give now: {}.", gone.join(", ")));
        }
        Ok(o)
    }
    async fn open_now(&self, line: &Arc<Line>, opening: Opening, about: About, new: bool) -> Result<Arc<Opened>, Error> {
        if self.leaving.load(SeqCst) {
            return Err(Error::new(-32603, "The program is ending."));
        }
        let secrets = Secrets::of(&opening);
        let hidden = |mut e: agent_core::Error| {
            e.message = secrets.hide(&e.message);
            error(e)
        };
        let id = opening.session.clone();
        let got = self.host.open(&opening).await.map_err(&hidden)?;
        if self.leaving.load(SeqCst) {
            self.host.close(&id).await;
            return Err(Error::new(-32603, "The program is ending."));
        }
        let asks = line.can().form;
        let made = async {
            let map = about.write()?;
            if new {
                let title = String::new();
                let s = Session { id: id.clone(), parent: None, parent_call: None, agent: None, title, created: self.clock.now(), about: map };
                self.store.create(&s).await?;
            } else {
                self.store.set_about(&id, &map).await?;
            }
            self.agents.open(&id, settings(&got.settings, &about, asks)).await
        };
        let agent = match made.await {
            Ok(a) => a,
            Err(e) => {
                self.host.close(&id).await;
                if new {
                    let _ = self.store.delete(&id).await;
                }
                return Err(hidden(e));
            }
        };
        self.learn_size(about.model.clone().unwrap_or(got.settings.model.clone()), |_| {});
        let o = Arc::new(Opened {
            agent,
            about: Mutex::new(about),
            commands: got.commands,
            settings: got.settings,
            opening,
            asks: AtomicBool::new(asks),
            notes: got.notes.iter().map(|n| secrets.hide(n)).collect(),
            closed: AtomicBool::new(false),
            door: Default::default(),
            stops: AtomicU64::new(0),
            stopped: watch::channel(0).0,
            why: Mutex::new("resume"),
        });
        lock(&self.sessions).insert(id, o.clone());
        Ok(o)
    }
    /// A client that knows forms came to a session that was opened by one that does not.
    async fn allow_questions(&self, line: &Line, o: &Opened) -> Result<(), Error> {
        if line.can().form && !o.asks.swap(true, SeqCst) {
            let s = settings(&o.settings, &lock(&o.about).clone(), true);
            self.agents.open(o.agent.id(), s).await.map_err(error)?;
        }
        Ok(())
    }

    /// All sub-agents, those that started others before these.
    async fn below(&self, id: &str) -> agent_core::Result<Vec<Session>> {
        let mut all = self.store.children(id).await?;
        let mut i = 0;
        while i < all.len() {
            all.extend(self.store.children(&all[i].id).await?);
            i += 1;
        }
        Ok(all)
    }
    /// Shows the session to this client. Then comes the reply to the client, and then [`Inner::greet`].
    pub async fn show(&self, line: &Arc<Line>, o: &Opened, has: &Has) -> Result<(), Error> {
        let id = o.agent.id();
        let entries = self.store.entries(id, 0).await.map_err(error)?;
        let below = self.below(id).await.map_err(error)?;
        let mut kids = vec![];
        for c in below {
            let all = self.store.entries(&c.id, 0).await.map_err(error)?;
            kids.push((c, all));
        }
        let knows = |id: &str, all: &[Entry]| match has {
            Has::Nothing => None,
            Has::All => Some(all.to_vec()),
            Has::Upto(n) => Some(all.iter().take_while(|e| e.n <= n.get(id).copied().unwrap_or(0)).cloned().collect()),
        };
        line.sit(id, o.opening.folder.clone(), knows(id, &entries).as_deref());
        if !matches!(o.agent.state(), State::Idle(_)) {
            line.missed(id);
        }
        for (c, all) in &kids {
            let works = self.agents.get(&c.id).is_some_and(|a| !matches!(a.state(), State::Idle(_)));
            line.old_child(c, knows(&c.id, all).as_deref(), last_end(all).filter(|_| !works).as_ref(), last_text(all));
            if works {
                line.missed(&c.id);
            }
        }
        line.catch_up(id);
        kids.iter().filter(|(c, _)| line.knows(&c.id)).for_each(|(c, _)| line.catch_up(&c.id));
        self.changed.send_replace(());
        Ok(())
    }
    /// For the reply to a client that keeps a log: whether a turn is open, which then goes on, how the last one ended, and the last entry.
    pub async fn turn_now(&self, o: &Opened) -> Result<serde_json::Value, Error> {
        let open = !matches!(o.agent.state(), State::Idle(_)) || o.agent.open_turn().await.map_err(error)? != Open::Nothing;
        let entries = self.store.entries(o.agent.id(), 0).await.map_err(error)?;
        // A poke may have begun a turn since.
        let open = open || !is_over(&entries);
        let mut now = json!({ "open": open, "last": entries.last().map_or(0, |e| e.n) });
        if let Some(end) = last_end(&entries).filter(|_| !open) {
            tell::put_end(&mut now, &end);
        }
        Ok(now)
    }
    /// What the client gets after the reply to its request. Then an open turn goes on. `told`: what [`Inner::turn_now`] said for that reply.
    pub async fn greet(&self, line: &Arc<Line>, o: &Arc<Opened>, told: Option<serde_json::Value>) {
        let id = o.agent.id();
        line.tell(id, commands(o));
        o.notes.iter().for_each(|n| line.warn(id, n));
        line.ready(id);
        for c in self.below(id).await.unwrap_or_default() {
            let now = || self.agents.get(&c.id).map(|a| a.state());
            loop {
                let state = now();
                let all = self.store.entries(&c.id, 0).await.unwrap_or_default();
                line.child_now(&c.id, &state.clone().unwrap_or_else(|| State::Idle(last_end(&all))), &last_text(&all));
                // Otherwise it changed before this was told, so what came last may be old.
                if now() == state {
                    break;
                }
            }
        }
        // Also none, for a client that kept the list: the last one may have been given before it heard of pokes.
        let mut list: Option<Vec<_>> = None;
        while let Ok(pokes) = o.agent.pokes().await
            && list.as_ref() != Some(&pokes)
        {
            if list.is_some() || !pokes.is_empty() || line.can().saved {
                line.pokes(id, pokes.clone());
            }
            list = Some(pokes);
        }
        let state = o.agent.state();
        if !matches!(state, State::Idle(_)) {
            let why = *lock(&o.why);
            line.started(id, why);
            if let State::Sleeping { call, until, reason } = &state {
                line.tell(id, tell::sleeping(call, *until, reason));
            }
            // It may just have come to its end.
            if let State::Idle(end) = o.agent.state() {
                line.ended(id, why, end.as_ref());
            }
            return;
        }
        // A turn, e.g. of a poke, may have come to its end after the reply was made, but before the client heard of turns.
        if let Some(told) = told
            && let Ok(entries) = self.store.entries(id, 0).await
            && is_over(&entries)
            && let Some((n, end)) = entries.iter().rev().find_map(|e| if let Item::End { end } = &e.item { Some((e.n, end)) } else { None })
            && (told["open"] == true || told["last"].as_u64().is_some_and(|last| n > last))
        {
            line.missed_end(id, *lock(&o.why), end);
        }
        let _door = o.door.lock().await;
        if o.closed.load(SeqCst) {
            return;
        }
        let gone_on = match o.agent.open_turn().await {
            Ok(Open::Nothing) => return,
            Ok(_) => {
                *lock(&o.why) = "resume";
                let turn = o.agent.resume().await;
                if o.closed.load(SeqCst) {
                    o.agent.leave();
                }
                turn
            }
            Err(e) => Err(e),
        };
        if let Err(e) = gone_on {
            line.warn(id, &format!("The turn that was interrupted cannot go on: {}", e.message));
        }
    }

    /// This client is gone.
    pub async fn left(&self, line: &Arc<Line>) {
        line.gone.cancel();
        lock(&self.lines).retain(|l| l.id != line.id);
        self.changed.send_replace(());
        let all: Vec<_> = line.sessions().into_iter().map(|id| {
            let me = self.me.clone();
            tokio::spawn(async move {
                if let Some(a) = me.upgrade() {
                    a.release(&id).await;
                }
            })
        })
        .collect();
        for one in all {
            let _ = one.await;
        }
    }
    /// Closes the session if nobody needs it any more.
    pub async fn release(&self, id: &str) {
        if self.lines_of(id).is_empty() && (self.gone == Gone::Leave || !self.has_work(id).await) {
            self.shut(id).await;
        }
    }
    async fn has_work(&self, id: &str) -> bool {
        let Some(o) = self.session(id) else { return false };
        self.works(&o).await || o.agent.pokes().await.is_ok_and(|all| all.iter().any(|p| !p.paused))
    }
    /// The agent, or one of its sub-agents.
    async fn works(&self, o: &Opened) -> bool {
        // The turn that just ended is not quite gone when its end is told, so its state is asked.
        !matches!(o.agent.state(), State::Idle(_))
            || self.below(o.agent.id()).await.is_ok_and(|all| all.iter().any(|c| self.agents.get(&c.id).is_some()))
    }
    async fn shut(&self, id: &str) {
        let key = self.key(id);
        let _key = key.lock().await;
        let leaving = self.leaving.load(SeqCst);
        // Somebody came back while this waited.
        let Some(o) = self.session(id).filter(|_| leaving || self.lines_of(id).is_empty()) else { return };
        self.drop_session(id, &o).await;
    }
    async fn drop_session(&self, id: &str, o: &Opened) {
        o.closed.store(true, SeqCst);
        o.agent.leave();
        let left = async {
            // A prompt that is just being saved, or a conversation that is just being shortened.
            let _door = o.door.lock().await;
            let turn = o.agent.turn();
            o.agent.leave();
            if let Some(t) = turn {
                let _ = t.end().await;
            }
        };
        if tokio::time::timeout(LEAVE, left).await.is_err() {
            // The model still writes. Its reply is asked for again next time.
            self.lines_of(id).iter().for_each(|l| l.give_up(id));
        }
        lock(&self.sessions).remove(id);
        self.host.close(id).await;
    }
    /// The client does not want it any more. `f` is called when it was told everything.
    pub async fn close(&self, line: &Arc<Line>, id: &str, f: impl FnOnce() + Send + 'static) {
        if let Some(o) = self.session(id).filter(|_| line.has(id)) {
            let others = self.lines_of(id).iter().any(|l| l.id != line.id);
            // Pokes of a session that rests are not paused.
            if !others && self.works(&o).await {
                self.stop(&o).await;
            }
            line.part(id, f);
            self.changed.send_replace(());
            if !others {
                self.shut(id).await;
            }
        } else {
            line.after(move |_| f());
        }
    }
    pub async fn delete(&self, id: &str) -> Result<(), Error> {
        let key = self.key(id);
        let _key = key.lock().await;
        let Some(s) = self.store.session(id).await.map_err(error)? else { return Ok(()) };
        if s.parent.is_some() {
            return Err(wrong("This is a sub-agent. Delete the session that started it."));
        }
        let below = self.below(id).await.map_err(error)?;
        if let Some(o) = self.session(id) {
            o.closed.store(true, SeqCst);
        }
        self.agents.delete(id).await.map_err(error)?;
        if lock(&self.sessions).remove(id).is_some() {
            self.host.close(id).await;
        }
        self.lines_of(id).iter().for_each(|l| l.part(id, || {}));
        self.changed.send_replace(());
        for id in below.iter().map(|c| c.id.as_str()).chain([id]) {
            self.host.deleted(id).await;
        }
        Ok(())
    }

    /// Changes what belongs to the session. It is saved first.
    pub async fn change(&self, o: &Opened, f: impl FnOnce(&mut About)) -> Result<(), Error> {
        let key = self.key(o.agent.id());
        let _key = key.lock().await;
        self.change_now(o, f).await
    }
    /// With the key held.
    async fn change_now(&self, o: &Opened, f: impl FnOnce(&mut About)) -> Result<(), Error> {
        // Somebody may have opened it again meanwhile, so this is not what belongs to it any more.
        if o.closed.load(SeqCst) {
            return Err(error(crate::commands::closed()));
        }
        let mut about = lock(&o.about).clone();
        f(&mut about);
        self.store.set_about(o.agent.id(), &about.write().map_err(error)?).await.map_err(error)?;
        o.agent.set_model(about.model.clone().unwrap_or(o.settings.model.clone()));
        o.agent.set_effort(about.effort.or(o.settings.effort));
        *lock(&o.about) = about;
        Ok(())
    }
    pub async fn set_title(&self, id: &str, title: &str) -> Result<(), Error> {
        let set = |a: &mut About| a.title = Some(title.to_owned());
        let key = self.key(id);
        let _key = key.lock().await;
        if let Some(o) = self.session(id) {
            self.change_now(&o, set).await?;
        } else {
            let s = self.store.session(id).await.map_err(error)?.ok_or_else(|| missing(id))?;
            if s.parent.is_some() {
                return Err(wrong("This is a sub-agent. Its title cannot be changed."));
            }
            let mut about = About::read(&s.about);
            set(&mut about);
            self.store.set_about(id, &about.write().map_err(error)?).await.map_err(error)?;
        }
        let update = SessionUpdate::SessionInfoUpdate(SessionInfoUpdate::new().title(title));
        self.lines_of(id).iter().for_each(|l| l.tell(id, update.clone().into()));
        Ok(())
    }
    pub async fn set_option(&self, line: &Line, o: &Opened, option: &str, value: &str) -> Result<Vec<SessionConfigOption>, Error> {
        match option {
            "model" => {
                let known = value == model_of(o) || self.host.models().await.iter().any(|m| m.id == value);
                if !known {
                    return Err(wrong(format!("There is no model `{value}`.")));
                }
                self.change(o, |a| a.model = Some(value.to_owned())).await?;
                self.learn_size(value.to_owned(), |_| {});
            }
            "effort" => {
                let effort = match value {
                    "default" => None,
                    v => Some(serde_json::from_value(json!(v)).map_err(|_| wrong(format!("There is no effort `{v}`.")))?),
                };
                self.change(o, |a| a.effort = effort).await?;
            }
            _ => return Err(wrong(format!("There is no option `{option}`."))),
        }
        let all = self.options(o).await;
        let update = SessionUpdate::ConfigOptionUpdate(ConfigOptionUpdate::new(all.clone()));
        for l in self.lines_of(o.agent.id()).iter().filter(|l| l.id != line.id) {
            l.tell(o.agent.id(), tell::Tell { key: Some(tell::Key::Options), update: update.clone() });
        }
        Ok(all)
    }
    pub async fn options(&self, o: &Opened) -> Vec<SessionConfigOption> {
        let now = model_of(o);
        let mut models: Vec<_> = self.host.models().await.into_iter().map(choice).collect();
        if !models.iter().any(|m| *m.value.0 == *now) {
            models.insert(0, SessionConfigSelectOption::new(now.clone(), now.clone()));
        }
        let effort = lock(&o.about).effort.map_or("default", effort_id);
        let efforts = [("default", "Usual"), ("off", "Off"), ("low", "Low"), ("medium", "Medium"), ("high", "High"), ("max", "Highest")];
        let efforts: Vec<_> = efforts.into_iter().map(|(id, name)| SessionConfigSelectOption::new(id, name)).collect();
        vec![
            SessionConfigOption::select("model", "Model", now, models).category(Some(SessionConfigOptionCategory::Model)),
            SessionConfigOption::select("effort", "Thinking", effort, efforts).category(Some(SessionConfigOptionCategory::ThoughtLevel)),
        ]
    }
}
fn choice(m: ModelChoice) -> SessionConfigSelectOption {
    let known = json!({ "context": m.context, "thinks": m.thinks });
    SessionConfigSelectOption::new(m.id, m.name).meta(json!({ "io.twodb/model": known }).as_object().cloned())
}
pub fn model_of(o: &Opened) -> String {
    lock(&o.about).model.clone().unwrap_or(o.settings.model.clone())
}
fn effort_id(e: Effort) -> &'static str {
    match e {
        Effort::Off => "off",
        Effort::Low => "low",
        Effort::Medium => "medium",
        Effort::High => "high",
        Effort::Max => "max",
    }
}
fn settings(s: &Settings, about: &About, asks: bool) -> Settings {
    let mut s = s.clone();
    s.model = about.model.clone().unwrap_or(s.model);
    s.effort = about.effort.or(s.effort);
    if !asks {
        // Then the agent asks in its text.
        s.without.push("ask_user".into());
    }
    s
}
fn commands(o: &Opened) -> tell::Tell {
    let one = |name: &str, about: &str, hint: Option<&str>| {
        let input = hint.map(|h| AvailableCommandInput::Unstructured(UnstructuredCommandInput::new(h)));
        AvailableCommand::new(name, about).input(input)
    };
    let own = crate::commands::OWN.iter().map(|(name, about, hint)| one(name, about, *hint));
    let hosts = o.commands.iter().filter(|c| !crate::commands::is_own(&c.name));
    let all = own.chain(hosts.map(|c| one(&c.name, &c.description, c.hint.as_deref()))).collect();
    let update = SessionUpdate::AvailableCommandsUpdate(AvailableCommandsUpdate::new(all));
    tell::Tell { key: Some(tell::Key::Commands), update }
}
/// No turn is open.
fn is_over(all: &[Entry]) -> bool {
    all.iter().rev().find_map(|e| match e.item {
        Item::End { .. } => Some(true),
        Item::User { .. } => Some(false),
        _ => None,
    })
    .unwrap_or(true)
}
fn last_end(all: &[Entry]) -> Option<End> {
    all.iter().rev().find_map(|e| if let Item::End { end } = &e.item { Some(end.clone()) } else { None })
}
fn last_text(all: &[Entry]) -> String {
    let text = |e: &Entry| if let Item::Reply(r) = &e.item { Some(r.text.trim().to_owned()).filter(|t| !t.is_empty()) } else { None };
    all.iter().rev().find_map(text).unwrap_or_default()
}
/// For the list of sessions, from the first message.
pub fn title(parts: &[Part]) -> Option<String> {
    parts.iter().find_map(|p| match p {
        Part::Text { text } if !tell::is_resource(text) => Some(show::line(text)).filter(|t| !t.is_empty()),
        _ => None,
    })
}
