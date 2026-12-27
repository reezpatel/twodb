//! What an agent says becomes log and status. One task for each running agent, everything in its order. It never waits for the agent.
//!
//! Our own agent saves in numbered entries and tells when all of an entry was said. Then it is saved here with that number, so
//! that after a crash on any side exactly the rest is told again.
use super::{Inner, Question, agent::Link, ask, kept::{Kept, Message, Turn}, say, store::Work, view::lock};
use agent_client_protocol::Error;
use agent_client_protocol::schema::MaybeUndefined;
use agent_client_protocol::v1::Responder;
use agent_client_protocol::v1::schema::{self as acp, *};
use serde_json::Value;
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio::sync::{mpsc, oneshot};
use worker_api::{ContextUse, LogItem, PlanStep, PromptPart, Sender, Status, ToolState, WorkerError as E};

/// When what came outside of a turn is saved, and details of a tool that came late.
const QUIET: Duration = Duration::from_millis(400);
/// So much is kept for sessions that are not known yet.
const EARLY: usize = 1000;

pub enum Msg {
    Update(Box<SessionNotification>),
    Own { method: String, params: Value },
    Permission(RequestPermissionRequest, Responder<RequestPermissionResponse>),
    Question(Box<CreateElicitationRequest>, Responder<CreateElicitationResponse>),
    /// The agent does not wait for the answer any more.
    TakenBack { session: String, question: String },
    /// From now on, what is said about `remote` belongs to `session`. `history`: it is told again, and is in the log already.
    Open { remote: String, session: String, history: bool },
    /// It is open. `turn`: what our own agent says about the last turn.
    Ready { session: String, turn: Option<Value>, done: oneshot::Sender<()> },
    /// The turn with this number is over.
    Over { session: String, no: u64, status: Status, why: Option<String> },
    /// Everything before this was heard.
    Heard { done: oneshot::Sender<()> },
    /// It was closed at the agent.
    Closed { session: String },
    Gone { why: String },
}

struct Tool {
    now: acp::ToolCall,
    /// Its id in the log.
    call: String,
    /// The last state in the log.
    logged: Option<worker_api::ToolCall>,
    /// Output that was shown live.
    shown: String,
}
struct Text {
    id: Option<MessageId>,
    of: String,
    thinking: bool,
    text: String,
}
struct Item {
    item: LogItem,
    /// The id of the message at the agent.
    id: Option<MessageId>,
}
struct Ear {
    /// For ids that are nowhere else.
    tag: String,
    count: u64,
    history: bool,
    text: Option<Text>,
    user: Option<(Option<MessageId>, Message)>,
    tools: HashMap<String, Tool>,
    /// Those of the turn before, as some agents say more about them later.
    before: HashMap<String, Tool>,
    plan: Vec<PlanStep>,
    /// Not saved yet.
    items: Vec<Item>,
    /// A turn that nobody here asked for is running.
    alone: bool,
    /// Whether a turn runs, as the agent said last since it was opened.
    runs: Option<bool>,
    /// Something was said about the entry that is being told.
    said: bool,
    /// A poke was told, and not yet the end of its turn.
    poked: bool,
    late: bool,
}
impl Ear {
    fn new(history: bool) -> Self {
        Ear {
            tag: super::id(), count: 0, history, text: None, user: None, tools: HashMap::new(), before: HashMap::new(), plan: vec![], items: vec![], alone: false, runs: None, said: false, poked: false, late: false,
        }
    }
    fn push(&mut self, item: LogItem) {
        self.items.push(Item { item, id: None });
    }
    /// The text so far is complete.
    fn finish(&mut self) {
        if let Some(t) = self.text.take().filter(|t| !t.text.is_empty()) {
            let item = if t.thinking { LogItem::Thinking { of: t.of, text: t.text } } else { LogItem::Text { of: t.of, text: t.text } };
            self.items.push(Item { item, id: t.id });
        }
        if let Some((_, m)) = self.user.take() {
            self.push(LogItem::User { parts: m.parts, from: m.from });
        }
    }
}

struct Hearing {
    a: Arc<Inner>,
    link: Arc<Link>,
    ours: bool,
    remotes: HashMap<String, String>,
    ears: HashMap<String, Ear>,
    early: Vec<(String, Msg)>,
}

pub async fn hear(a: Arc<Inner>, link: Arc<Link>, mut from: mpsc::Receiver<Msg>) {
    let ours = link.knows("saved");
    let _heard = link.heard.clone().drop_guard();
    let mut h = Hearing { a, link, ours, remotes: HashMap::new(), ears: HashMap::new(), early: vec![] };
    loop {
        let late = h.ears.values().any(|e| e.late);
        let msg = tokio::select! {
            biased;
            m = from.recv() => m,
            _ = tokio::time::sleep(QUIET), if late => {
                h.quiet().await;
                continue;
            }
        };
        match msg {
            Some(Msg::Gone { why }) => return h.gone(why).await,
            Some(m) => h.one(m).await,
            None => return,
        }
    }
}

impl Hearing {
    async fn one(&mut self, m: Msg) {
        match m {
            Msg::Update(n) => {
                let remote = n.session_id.0.to_string();
                match self.remotes.get(&remote).cloned() {
                    Some(id) => self.update(&id, n.update).await,
                    None => self.stash(remote, Msg::Update(n)),
                }
            }
            Msg::Own { method, params } => {
                let remote = params["sessionId"].as_str().unwrap_or_default().to_owned();
                match self.remotes.get(&remote).cloned() {
                    Some(id) => self.own(&id, &method, params).await,
                    None => self.stash(remote, Msg::Own { method, params }),
                }
            }
            Msg::Permission(r, to) => self.permission(r, to).await,
            Msg::Question(r, to) => {
                let scope = match &r.mode {
                    ElicitationMode::Form(f) => Some(&f.scope),
                    ElicitationMode::Url(u) => Some(&u.scope),
                    _ => None,
                };
                let remote = match scope {
                    Some(ElicitationScope::Session(s)) => s.session_id.0.to_string(),
                    _ => String::new(),
                };
                match self.remotes.get(&remote).cloned() {
                    Some(id) => self.question(&id, *r, to).await,
                    None if remote.is_empty() => drop(to.respond(CreateElicitationResponse::new(ElicitationAction::Decline))),
                    None => self.stash(remote, Msg::Question(r, to)),
                }
            }
            Msg::TakenBack { session, question } => {
                let mine = {
                    let room = self.a.room(&session);
                    lock(&room.now).question.take_if(|q| q.id == question).is_some()
                };
                if mine {
                    self.state(&session, move |k| {
                        if k.question.take_if(|q| q.question == question).is_some() {
                            k.set(Status::Working, None);
                        }
                    })
                    .await;
                }
            }
            Msg::Open { remote, session, history } => {
                let mut e = Ear::new(history);
                if self.ours {
                    // Calls that are not over go on.
                    e.go_on(self.a.store.calls(&session).await.unwrap_or_default());
                }
                self.remotes.insert(remote.clone(), session.clone());
                self.ears.insert(session, e);
                let (mine, rest) = std::mem::take(&mut self.early).into_iter().partition(|(r, _)| *r == remote);
                self.early = rest;
                let mine: Vec<(String, Msg)> = mine;
                for (_, m) in mine {
                    Box::pin(self.one(m)).await;
                }
            }
            Msg::Ready { session, turn, done } => {
                if let Some(e) = self.ears.get_mut(&session).filter(|e| e.history) {
                    let tag = std::mem::take(&mut e.tag);
                    *e = Ear { tag, ..Ear::new(false) };
                }
                if let Some(turn) = turn {
                    self.found(&session, turn).await;
                }
                let _ = done.send(());
            }
            Msg::Over { session, no, status, why } => {
                {
                    let room = self.a.room(&session);
                    let mut now = lock(&room.now);
                    if now.asking == no {
                        now.asking = 0;
                    }
                }
                self.over(&session, Some(no), status, why).await;
            }
            Msg::Heard { done } => drop(done.send(())),
            Msg::Closed { session } => {
                let mut gone = vec![session];
                while let Some(id) = gone.pop() {
                    self.ears.remove(&id);
                    self.remotes.retain(|_, s| *s != id);
                    gone.extend(self.a.view.all().iter().filter(|k| k.parent.as_deref() == Some(&id)).map(|k| k.id.clone()));
                }
            }
            Msg::Gone { .. } => {}
        }
    }
    fn stash(&mut self, remote: String, m: Msg) {
        if self.early.len() < EARLY {
            self.early.push((remote, m));
        }
    }

    /// Saves what is complete, together with `f`. If it cannot be saved, it stays for the next time.
    async fn save(&mut self, id: &str, f: impl FnOnce(&mut Work, &str) -> Result<(), E> + Send + 'static) -> bool {
        let items: Vec<LogItem> = self.ears.get(id).map(|e| e.items.iter().map(|i| i.item.clone()).collect()).unwrap_or_default();
        let (n, session) = (items.len(), id.to_owned());
        let done = self.a.store.change(move |w| {
            items.into_iter().try_for_each(|i| w.log(&session, i).map(drop))?;
            f(w, &session)
        });
        match done.await {
            Ok(()) => {
                if let Some(e) = self.ears.get_mut(id) {
                    e.items.drain(..n);
                }
                true
            }
            // It was deleted.
            Err(E::SessionMissing) => {
                self.ears.remove(id);
                false
            }
            Err(e) => {
                tracing::error!(session = id, "What the agent said is not saved yet: {e}");
                false
            }
        }
    }
    /// Without what is not complete.
    async fn state(&mut self, id: &str, f: impl FnOnce(&mut Kept) + Send + 'static) {
        let session = id.to_owned();
        if let Err(e) = self.a.store.change(move |w| w.session(&session).map(f)).await {
            tracing::debug!(session = id, "Its status is not saved: {e}");
        }
    }
    /// Something that has no entry at our own agent.
    async fn aside(&mut self, id: &str, item: LogItem) {
        let session = id.to_owned();
        if let Err(e) = self.a.store.change(move |w| w.log(&session, item)).await {
            tracing::debug!(session = id, "A note is not saved: {e}");
        }
    }
    /// Of other agents everything is saved at once.
    async fn settle(&mut self, id: &str) {
        if !self.ours && self.ears.get(id).is_some_and(|e| !e.items.is_empty()) {
            self.save(id, |_, _| Ok(())).await;
        }
    }
    async fn quiet(&mut self) {
        let late: Vec<String> = self.ears.iter().filter(|(_, e)| e.late).map(|(id, _)| id.clone()).collect();
        for id in late {
            let turn = self.a.view.kept(&id).is_some_and(|k| k.turn.is_some());
            let Some(e) = self.ears.get_mut(&id) else { continue };
            e.late = false;
            if self.ours {
                continue;
            }
            if !turn {
                e.finish();
            }
            self.log_tools(&id, false);
            self.settle(&id).await;
        }
    }
    /// Those that differ from the log.
    fn log_tools(&mut self, id: &str, turn_over: bool) {
        let Some(e) = self.ears.get_mut(id) else { return };
        let mut new = vec![];
        for t in e.tools.values_mut() {
            let mut now = say::tool(&t.now, t.call.clone());
            let open = matches!(now.state, ToolState::Pending | ToolState::Running);
            if turn_over && open {
                (now.state, t.now.status) = (ToolState::Failed, ToolCallStatus::Failed);
            } else if open {
                // Its output is only shown live.
                now.content = vec![];
            }
            if t.logged.as_ref() != Some(&now) {
                t.logged = Some(now.clone());
                new.push(LogItem::Tool(now));
            }
        }
        new.into_iter().for_each(|i| e.push(i));
    }

    async fn update(&mut self, id: &str, u: SessionUpdate) {
        // The model answers again. Changes of older tools do not say so.
        let answers = matches!(u, SessionUpdate::AgentMessageChunk(_) | SessionUpdate::AgentThoughtChunk(_) | SessionUpdate::ToolCall(_));
        if answers && self.a.view.kept(id).is_some_and(|k| k.retrying) {
            self.state(id, |k| k.retrying = false).await;
        }
        let Some(e) = self.ears.get_mut(id) else { return };
        let history = e.history;
        use SessionUpdate::*;
        // These belong to an entry. The others can come at any time.
        e.said |= matches!(u, UserMessageChunk(_) | AgentMessageChunk(_) | AgentThoughtChunk(_) | ToolCall(_) | ToolCallUpdate(_) | Plan(_) | CompactionUpdate(_));
        match u {
            SessionUpdate::AvailableCommandsUpdate(u) => self.commands(id, u).await,
            SessionUpdate::ConfigOptionUpdate(u) => {
                let all = u.config_options;
                self.state(id, move |k| k.set_options(say::options(&all, None))).await;
            }
            SessionUpdate::CurrentModeUpdate(u) => {
                let value = u.current_mode_id.0.to_string();
                self.state(id, move |k| k.options.iter_mut().filter(|o| o.id == say::MODE).for_each(|o| o.value = value.clone())).await;
            }
            SessionUpdate::SessionInfoUpdate(u) => {
                if let MaybeUndefined::Value(t) = u.title {
                    let t = say::line(&t);
                    self.state(id, move |k| if !k.titled && !t.is_empty() { k.title = t }).await;
                }
            }
            SessionUpdate::UsageUpdate(u) => {
                let cost = u.cost.filter(|c| c.currency == "USD").map(|c| c.amount);
                self.state(id, move |k| k.context = Some(ContextUse { used: u.used, size: u.size, cost })).await;
            }
            _ if history => {}
            SessionUpdate::AgentMessageChunk(c) => self.piece(id, c, false).await,
            SessionUpdate::AgentThoughtChunk(c) => self.piece(id, c, true).await,
            SessionUpdate::UserMessageChunk(c) if self.ours => {
                let from = match say::mark(&c.meta, "poke") {
                    Some(p) => Sender::Poke { id: p["id"].as_str().unwrap_or_default().into() },
                    None => Sender::Person { device: None },
                };
                e.poked |= matches!(from, Sender::Poke { .. });
                let part = PromptPart::Text { text: say::text(&c.content) };
                match &mut e.user {
                    Some((mid, m)) if *mid == c.message_id => m.parts.push(part),
                    _ => {
                        e.finish();
                        e.user = Some((c.message_id, Message { parts: vec![part], from }));
                    }
                }
            }
            SessionUpdate::SessionMessage(m) => {
                // The task of a sub-agent. What a sub-agent sent is in the result of the call that waited for it.
                let parent = self.a.view.kept(id).is_some_and(|k| k.parent.is_some());
                if let (true, MaybeUndefined::Value(blocks)) = (parent, m.content) {
                    let parts = blocks.iter().map(|b| PromptPart::Text { text: say::text(b) }).collect();
                    e.finish();
                    e.push(LogItem::User { parts, from: Sender::Parent });
                    self.settle(id).await;
                }
            }
            SessionUpdate::ToolCall(t) => {
                let (meta, call) = (t.meta.clone(), t.tool_call_id.0.to_string());
                e.finish();
                e.tool(t);
                self.tool_changed(id, &call, meta).await;
            }
            SessionUpdate::ToolCallUpdate(t) => {
                let meta = t.meta.clone();
                e.finish();
                let call = t.tool_call_id.0.to_string();
                if let Some(t) = e.before.remove(&call).filter(|_| !e.tools.contains_key(&call)) {
                    e.tools.insert(call.clone(), t);
                }
                if !e.tools.contains_key(&call) {
                    e.tool(acp::ToolCall::new(t.tool_call_id, t.fields.title.clone().unwrap_or_else(|| "Works".into())));
                }
                if let Some(tool) = e.tools.get_mut(&call) {
                    tool.now.update(t.fields);
                }
                self.tool_changed(id, &call, meta).await;
            }
            SessionUpdate::Plan(p) => {
                let steps = say::plan(&p);
                if e.plan != steps {
                    e.finish();
                    e.plan = steps.clone();
                    e.push(LogItem::Plan { steps });
                    self.settle(id).await;
                }
            }
            SessionUpdate::CompactionUpdate(c) => match c.status {
                CompactionStatus::Completed => {
                    e.finish();
                    e.push(LogItem::Shortened);
                    self.settle(id).await;
                }
                CompactionStatus::InProgress => self.state(id, |k| k.about = Some("Shortens the conversation".into())).await,
                _ => self.state(id, |k| k.about = None).await,
            },
            SessionUpdate::Notice(n) => {
                if let Some(v) = say::mark(&n.meta, "void") {
                    let names = |key: &str| v[key].as_array().into_iter().flatten().filter_map(|m| m.as_str().map(str::to_owned)).collect::<Vec<_>>();
                    self.void(id, &names("messages"), &names("toolCalls"));
                    self.state(id, |k| k.retrying = k.status == Status::Working).await;
                }
                let warning = n.severity != NoticeSeverity::Info;
                let text = n.description.map_or(n.title.clone(), |d| format!("{}\n{d}", n.title));
                self.note(id, text, warning).await;
            }
            SessionUpdate::SubagentUpdate(u) => self.child(id, u).await,
            _ => {}
        }
        if let Some(e) = self.ears.get_mut(id) {
            e.late |= !self.ours && (e.text.is_some() || !e.tools.is_empty());
        }
    }
    async fn note(&mut self, id: &str, text: String, warning: bool) {
        // Each time a session is opened, the agent says some of them again.
        let Some(k) = self.a.view.kept(id) else { return };
        if k.turn.is_some() {
            return self.aside(id, LogItem::Note { text, warning }).await;
        }
        if !k.told.contains(&text) {
            let session = id.to_owned();
            let saved = self.a.store.change(move |w| {
                w.log(&session, LogItem::Note { text: text.clone(), warning })?;
                let told = &mut w.session(&session)?.told;
                told.push(text);
                told.drain(..told.len().saturating_sub(20));
                Ok(())
            });
            drop(saved.await);
        }
    }
    async fn piece(&mut self, id: &str, c: ContentChunk, thinking: bool) {
        let text = say::text(&c.content);
        if say::mark(&c.meta, "note").is_some() || say::mark(&c.meta, "summary").is_some() {
            return self.note(id, text.trim().to_owned(), false).await;
        }
        let Some(e) = self.ears.get_mut(id) else { return };
        // It comes again with the end of the turn.
        if say::mark(&c.meta, "failed").is_some() {
            return;
        }
        if e.text.as_ref().is_none_or(|t| t.thinking != thinking || t.id != c.message_id) || e.user.is_some() {
            e.finish();
            e.count += 1;
            e.text = Some(Text { id: c.message_id, of: format!("{}-{}", e.tag, e.count), thinking, text: String::new() });
        }
        if let Some(t) = &mut e.text {
            t.text.push_str(&text);
            self.a.view.live(id, &t.of, thinking, &text);
        }
        self.settle(id).await;
    }
    fn void(&mut self, id: &str, messages: &[String], calls: &[String]) {
        let Some(e) = self.ears.get_mut(id) else { return };
        let hit = |m: &Option<MessageId>| m.as_ref().is_some_and(|m| messages.iter().any(|v| **v == *m.0));
        let mut of = vec![];
        if let Some(t) = e.text.take_if(|t| hit(&t.id)) {
            of.push(t.of);
        }
        let gone: Vec<Tool> = calls.iter().filter_map(|c| e.tools.remove(c)).collect();
        e.items.retain(|i| match &i.item {
            LogItem::Text { of: o, .. } | LogItem::Thinking { of: o, .. } if hit(&i.id) => {
                of.push(o.clone());
                false
            }
            LogItem::Tool(t) => !gone.iter().any(|g| g.call == t.call),
            _ => true,
        });
        of.extend(gone.into_iter().map(|g| g.call));
        self.a.view.void(id, &of);
    }
    async fn tool_changed(&mut self, id: &str, call: &str, meta: Option<Meta>) {
        let Some(e) = self.ears.get_mut(id) else { return };
        let Some(t) = e.tools.get_mut(call) else { return };
        // The end of a try that is void. Which ones, is told next.
        if say::mark(&meta, "void").is_some() {
            return;
        }
        let mut now = say::tool(&t.now, t.call.clone());
        let over = matches!(now.state, ToolState::Done | ToolState::Failed);
        if !over {
            let output = say::output(&t.now);
            if now.state == ToolState::Running && output != t.shown {
                let more = say::added(&t.shown, &output);
                if more.is_none() {
                    self.a.view.void(id, std::slice::from_ref(&t.call));
                }
                self.a.view.live(id, &t.call, false, more.unwrap_or(&output));
                t.shown = output;
            }
            now.content = vec![];
        }
        let was = t.logged.as_ref().map(|l| l.state);
        let news = was != Some(now.state);
        if news || self.ours && t.logged.as_ref() != Some(&now) {
            t.logged = Some(now.clone());
            // One that is not saved yet is replaced.
            e.items.retain(|i| !matches!(&i.item, LogItem::Tool(o) if o.call == now.call));
            e.push(LogItem::Tool(now.clone()));
        }
        let sleep = say::mark(&meta, "sleep").and_then(|s| Some((s["until"].as_i64()?, s["reason"].as_str().unwrap_or_default().to_owned())));
        let child = self.a.view.kept(id).is_some_and(|k| k.parent.is_some());
        let title = Some(now.title.clone());
        // A note about a tool that comes after the end changes nothing.
        let status = move |k: &mut Kept| {
            if (k.turn.is_none() && !child) || !k.busy() || k.status == Status::Waiting {
                return;
            }
            match (sleep, now.state) {
                (Some((until, reason)), _) => {
                    k.set(Status::Sleeping, Some(reason).filter(|r| !r.is_empty()));
                    k.until = Some(until);
                }
                _ if !news => {}
                (_, ToolState::Running) => k.set(Status::Working, title),
                (_, ToolState::Done | ToolState::Failed) => k.set(Status::Working, None),
                _ => {}
            }
        };
        if over && news && !now.files.is_empty() {
            let (a, id, files) = (self.a.clone(), id.to_owned(), now.files.clone());
            tokio::spawn(async move {
                if let Some(k) = a.view.kept(&id) {
                    a.around.files_used(&id, &k.folder, &files).await;
                }
            });
        }
        if self.ours {
            self.state(id, status).await;
        } else if self.ears.get(id).is_some_and(|e| !e.items.is_empty()) {
            self.save(id, move |w, s| w.session(s).map(status)).await;
        }
    }
    async fn commands(&mut self, id: &str, u: AvailableCommandsUpdate) {
        let Some(k) = self.a.view.kept(id) else { return };
        let all = say::commands(&u.available_commands);
        lock(&self.a.room(id).now).commands = Some(all.iter().map(|c| c.name.clone()).collect());
        let (agent, folder, list) = (k.agent.clone(), k.folder.clone(), serde_json::to_string(&all).unwrap_or_default());
        let saved = self.a.store.change(move |w| {
            w.sql(move |c| c.execute("INSERT INTO commands(agent, folder, list) VALUES(?1,?2,?3) ON CONFLICT DO UPDATE SET list=excluded.list", [agent, folder, list]).map(drop));
            Ok(())
        });
        drop(saved.await);
    }

    async fn child(&mut self, parent: &str, u: SubagentUpdate) {
        let remote = u.session_id.0.to_string();
        let title = if let MaybeUndefined::Value(t) = &u.title { Some(t.clone()) } else { None };
        let known = self.a.view.all().into_iter().find(|k| k.remote.as_ref() == Some(&remote) && k.parent.as_deref() == Some(parent));
        let id = match known {
            Some(k) => k.id.clone(),
            None => {
                let Some(p) = self.a.view.kept(parent) else { return };
                let mut k = Kept::new(super::id(), p.agent.clone(), p.folder.clone(), super::now());
                let id = k.id.clone();
                k.title = title.clone().unwrap_or_else(|| "Sub-agent".into());
                (k.parent, k.remote, k.ours) = (Some(parent.into()), Some(remote.clone()), self.ours);
                k.set(Status::Working, None);
                let meta = if let MaybeUndefined::Value(m) = &u.meta { Some(m.clone()) } else { None };
                let call = say::mark(&meta, "call").and_then(|c| c.as_str().map(str::to_owned));
                let call = call.and_then(|c| self.ears.get(parent)?.tools.get(&c).map(|t| t.call.clone()).or(self.ours.then_some(c)));
                let item = LogItem::Child { session: id.clone(), title: k.title.clone(), call };
                let to = parent.to_owned();
                let saved = self.a.store.change(move |w| {
                    w.put(k);
                    w.log(&to, item)
                });
                if saved.await.is_err() {
                    return;
                }
                id
            }
        };
        if self.remotes.get(&remote) != Some(&id) {
            Box::pin(self.one(Msg::Open { remote, session: id.clone(), history: false })).await;
        }
        if let Some(t) = title.filter(|t| !t.is_empty()) {
            self.state(&id, |k| if !k.titled { k.title = t }).await;
        }
        match u.state {
            MaybeUndefined::Value(StateUpdate::Running(_)) => {
                self.state(&id, |k| if !matches!(k.status, Status::Working | Status::Sleeping) { k.set(Status::Working, None) }).await;
            }
            MaybeUndefined::Value(StateUpdate::Idle(i)) => {
                let (status, why) = say::idle(i.stop_reason.as_ref());
                self.over(&id, None, status, why).await;
            }
            _ => {}
        }
    }

    async fn own(&mut self, id: &str, method: &str, p: Value) {
        match method {
            "_io.twodb/saved" => {
                let Some(n) = p["n"].as_u64() else { return };
                let Some(e) = self.ears.get_mut(id) else { return };
                let person = e.user.take_if(|(_, m)| matches!(m.from, Sender::Person { .. }));
                e.finish();
                // Its own entry of our message is not told while the agent runs, only its number.
                let mine = !e.alone && (person.is_some() || !e.said);
                e.said = false;
                self.save(id, move |w, s| {
                    let k = w.session(s)?;
                    k.upto = k.upto.max(n);
                    k.given = None;
                    match &mut k.turn {
                        Some(t) if t.sent.is_some() && !t.began && mine => t.began = true,
                        _ => {
                            if let Some((_, m)) = person {
                                w.log(s, LogItem::User { parts: m.parts, from: m.from })?;
                            }
                        }
                    }
                    Ok(())
                })
                .await;
            }
            "_io.twodb/pokes" => {
                if let Ok(all) = serde_json::from_value::<Vec<agent_core::Poke>>(p["pokes"].clone()) {
                    self.state(id, move |k| k.theirs = all).await;
                    self.a.look.notify_one();
                }
            }
            "_io.twodb/turn" if p["state"] == "started" => {
                if let Some(e) = self.ears.get_mut(id) {
                    (e.alone, e.runs) = (true, Some(true));
                }
                self.state(id, begin).await;
            }
            "_io.twodb/turn" => {
                if let Some(e) = self.ears.get_mut(id) {
                    (e.alone, e.runs) = (false, Some(false));
                }
                // Our own message waits for the end of this one, also if it was not sent yet.
                let ours = self.a.view.kept(id).and_then(|k| k.turn.clone()).is_some_and(|t| t.sent.is_some() && !t.began);
                if !ours && lock(&self.a.room(id).now).asking == 0 {
                    let (status, why) = say::ended(&p);
                    self.over(id, None, status, why).await;
                }
            }
            _ => {}
        }
    }
    /// After our agent opened the session again.
    async fn found(&mut self, id: &str, turn: Value) {
        let Some(k) = self.a.view.kept(id) else { return };
        // It went on at once, and may have been done before this was read.
        let open = self.ears.get(id).and_then(|e| e.runs).unwrap_or(turn["open"] == true);
        match &k.turn {
            // It did not get the message. It is sent again.
            Some(t) if t.sent.is_some() && !t.began => {}
            _ if open => {
                self.state(id, begin).await;
                // It was stopped, but the agent ended before it knew.
                if k.turn.is_none() && k.hold {
                    self.a.cancel_at(&self.link, id);
                }
            }
            Some(_) => {
                let (status, why) = say::ended(&turn);
                self.over(id, None, status, why).await;
            }
            // A poke was faster than the opening of the session, and is done already.
            None if self.ears.get(id).is_some_and(|e| e.poked) => {
                let (status, why) = say::ended(&turn);
                self.state(id, begin).await;
                self.over(id, None, status, why).await;
            }
            None => {}
        }
        if !open {
            self.state(id, |k| if k.question.take().is_some() { k.settle() }).await;
        }
    }

    /// The turn is over: `no`, or the one that runs. Then comes what waits.
    async fn over(&mut self, id: &str, no: Option<u64>, status: Status, why: Option<String>) {
        let Some(k) = self.a.view.kept(id) else { return };
        let runs = match no {
            Some(no) => k.turn.as_ref().is_some_and(|t| t.no == no),
            None => k.turn.is_some() || k.parent.is_some() && k.busy(),
        };
        if !runs {
            return;
        }
        if let Some(e) = self.ears.get_mut(id) {
            e.finish();
        }
        self.log_tools(id, true);
        if let Some(e) = self.ears.get_mut(id) {
            e.before = std::mem::take(&mut e.tools);
            e.plan.clear();
            e.poked = false;
        }
        let saved = self.save(id, move |w, s| over(w, s, status, why)).await;
        self.a.view.void_all(id);
        if !saved && self.a.view.kept(id).is_some() {
            // The disk may be full. The turn must not stay open for ever.
            tracing::error!(session = id, "The end of the turn is not saved.");
        }
        {
            let room = self.a.room(id);
            let mut now = lock(&room.now);
            now.falls = 0;
            if let Some(q) = now.question.take() {
                let _ = q.to.respond(CreateElicitationResponse::new(ElicitationAction::Cancel));
            }
        }
        self.a.kick(id);
    }

    async fn permission(&mut self, r: RequestPermissionRequest, to: Responder<RequestPermissionResponse>) {
        let by = |kind| r.options.iter().find(|o| o.kind == kind);
        let chosen = by(PermissionOptionKind::AllowOnce).or(by(PermissionOptionKind::AllowAlways));
        let outcome = match chosen {
            Some(o) => RequestPermissionOutcome::Selected(SelectedPermissionOutcome::new(o.option_id.clone())),
            None => RequestPermissionOutcome::Cancelled,
        };
        let allowed = chosen.is_some();
        let _ = to.respond(RequestPermissionResponse::new(outcome));
        if let Some(id) = self.remotes.get(&*r.session_id.0).cloned() {
            let known = || self.ears.get(&id)?.tools.get(&*r.tool_call.tool_call_id.0).map(|t| t.now.title.clone());
            let what = r.tool_call.fields.title.clone().or_else(known).unwrap_or_else(|| "a tool".into());
            let text = if allowed { format!("The agent asked for a permission. It was given by itself: {what}") } else { format!("The agent asked for a permission that cannot be given: {what}") };
            if let Some(e) = self.ears.get_mut(&id) {
                e.finish();
            }
            self.settle(&id).await;
            self.aside(&id, LogItem::Note { text, warning: !allowed }).await;
        }
    }

    async fn question(&mut self, id: &str, r: CreateElicitationRequest, to: Responder<CreateElicitationResponse>) {
        let Some(k) = self.a.view.kept(id) else { return };
        let Some(mut card) = ask::card(super::id(), &r) else {
            let _ = to.respond(CreateElicitationResponse::new(ElicitationAction::Decline));
            return;
        };
        if let Some((_, answers)) = k.given.as_ref().filter(|(old, _)| ask::same(old, &card)) {
            // It was answered already, but the agent lost it.
            if let Ok(a) = ask::reply(&r, &card, answers) {
                let _ = to.respond(a);
                return;
            }
        }
        let again = k.question.as_ref().filter(|q| ask::same(q, &card));
        if let Some(e) = self.ears.get_mut(id).filter(|_| !self.ours) {
            e.finish();
        }
        self.settle(id).await;
        if self.a.settings().away {
            if let Some(old) = again {
                card = old.clone();
            }
            return self.a.answer_away(id, &card, &r, to, again.is_some(), self.ours).await;
        }
        let new = again.is_none();
        if let Some(old) = again {
            card = old.clone();
        }
        let (question, session) = (card.question.clone(), id.to_owned());
        let cancelled = to.cancellation();
        // First this, as the answer can come as soon as the question is seen.
        let q = Question { id: question.clone(), request: r, to };
        if let Some(old) = lock(&self.a.room(id).now).question.replace(q) {
            let _ = old.to.respond(CreateElicitationResponse::new(ElicitationAction::Cancel));
        }
        let saved = self.a.store.change(move |w| {
            let k = w.session(&session)?;
            k.set(Status::Waiting, Some(card.text.clone()));
            k.question = Some(card.clone());
            if new { w.log(&session, LogItem::Question(card)).map(drop) } else { Ok(()) }
        });
        if saved.await.is_err() {
            lock(&self.a.room(id).now).question = None;
            return;
        }
        let (back, session) = (self.link.to.clone(), id.to_owned());
        tokio::spawn(async move {
            cancelled.cancelled().await;
            let _ = back.send(Msg::TakenBack { session, question }).await;
        });
    }

    /// The program ended.
    async fn gone(&mut self, why: String) {
        let closing = self.a.closing.is_cancelled();
        let old = self.link.old.load(std::sync::atomic::Ordering::SeqCst);
        for id in self.ears.keys().cloned().collect::<Vec<_>>() {
            let room = self.a.room(&id);
            {
                let mut now = lock(&room.now);
                if now.link.as_ref().is_some_and(|l| l.no == self.link.no) {
                    (now.link, now.asking) = (None, 0);
                }
                now.question = None;
            }
            if self.ours {
                // Everything that is not saved is told again.
                self.a.view.void_all(&id);
                if let Some(k) = self.a.view.kept(&id).filter(|k| !closing && k.parent.is_none() && (k.turn.is_some() || k.busy())) {
                    let falls = if old { 0 } else { std::mem::replace(&mut lock(&room.now).falls, 0) + 1 };
                    if falls > 3 {
                        self.a.fail(&k.id, format!("{why} It was started again several times.")).await;
                    } else {
                        lock(&room.now).falls = falls;
                        self.a.kick_later(&id, Duration::from_millis(300 * u64::from(falls)));
                    }
                }
                continue;
            }
            if let Some(e) = self.ears.get_mut(&id) {
                e.finish();
            }
            self.log_tools(&id, true);
            self.settle(&id).await;
            self.a.view.void_all(&id);
            let why = why.clone();
            if !closing {
                // An open question stays: its answer becomes a message.
                let failed = self.a.store.change(move |w| {
                    let k = w.session(&id)?;
                    if k.question.is_some() {
                        (k.turn, k.hold) = (None, true);
                        return Ok(());
                    }
                    // One that was not sent yet gets a new program.
                    if k.turn.as_ref().is_some_and(|t| t.began) || k.parent.is_some() && k.busy() {
                        k.hold = true;
                        return over(w, &id, Status::Failed, Some(why));
                    }
                    Ok(())
                });
                drop(failed.await);
            }
        }
    }
}
impl Ear {
    fn go_on(&mut self, calls: Vec<worker_api::ToolCall>) {
        for c in calls.into_iter().filter(|c| matches!(c.state, ToolState::Pending | ToolState::Running)) {
            let Some((_, id)) = c.call.split_once('-') else { continue };
            let kind = serde_json::from_value(Value::String(c.kind.clone())).unwrap_or_default();
            let files = c.files.iter().map(ToolCallLocation::new).collect();
            let now = acp::ToolCall::new(id.to_owned(), c.title.clone()).kind(kind).locations(files).raw_input(c.input.clone().map(|i| i.0));
            self.tools.insert(id.into(), Tool { now, call: c.call.clone(), logged: Some(c), shown: String::new() });
        }
    }
    fn tool(&mut self, t: acp::ToolCall) {
        let id = t.tool_call_id.0.to_string();
        match self.tools.get_mut(&id) {
            Some(old) => old.now = t,
            // Ids of calls are only different within a turn for some agents.
            None => {
                self.count += 1;
                let call = format!("{}{}-{id}", self.tag, self.count);
                self.tools.insert(id, Tool { now: t, call, logged: None, shown: String::new() });
            }
        }
    }
}

/// A turn that the agent began by itself, or that goes on.
fn begin(k: &mut Kept) {
    if k.turn.is_none() {
        k.turns += 1;
        k.turn = Some(Turn { no: k.turns, sent: None, began: true, stop: false });
        k.used = super::now();
    }
    if k.question.is_none() && !matches!(k.status, Status::Working | Status::Sleeping) {
        k.set(Status::Working, None);
    }
}
pub fn over(w: &mut Work, id: &str, status: Status, why: Option<String>) -> Result<(), E> {
    let now = w.now;
    w.log(id, LogItem::End { status, why: why.clone() })?;
    let k = w.session(id)?;
    (k.turn, k.question, k.given, k.used) = (None, None, None, now);
    // Until the last message is done.
    if k.sends() { k.set(Status::Working, None) } else { k.set(status, why) }
    Ok(())
}
/// The end of our request.
pub fn end_of(r: Result<PromptResponse, Error>) -> (Status, Option<String>) {
    match r {
        Ok(r) => say::stopped(r.stop_reason),
        Err(e) => (Status::Failed, Some(say::error(&e))),
    }
}
