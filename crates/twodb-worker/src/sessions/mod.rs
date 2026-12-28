//! Sessions with agents: their log, status, queue and questions. Knows no connections.
//!
//! - `store`, `view`: what is saved, and what apps see of it. Everything is on the disk before anybody sees it.
//! - `agent`, `hear`, `say`: a running agent, and what it says.
//! - `run`: opens sessions at their agents and sends messages.
//! - `ask`, `parts`, `pokes`: questions, the parts of a message, prompts for later.
mod agent;
mod ask;
mod hear;
mod kept;
mod parts;
mod pokes;
mod run;
mod say;
mod store;
#[doc(hidden)]
pub mod testing;
mod view;

pub use view::{Opened, Watch};

use agent::Link;
use agent_client_protocol::v1::Responder;
use agent_client_protocol::v1::schema::*;
use agent_core::{Checked, Clock, SystemClock};
use async_trait::async_trait;
use kept::Kept;
use serde::Deserialize;
use serde_json::{Map, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use store::{Store, internal};
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;
use view::{View, lock};
use worker_api::{SessionInfo, WorkerError as E, *};

const DAY: i64 = 24 * 60 * 60 * 1000;
/// How long `create` waits for the agent. After that it goes on behind the scenes.
const CREATE: Duration = Duration::from_secs(20);
const LONGEST_TITLE: usize = 200;
const LONGEST_NOTE: usize = 1_000_000;

pub struct Start {
    /// A folder of its own.
    pub data: PathBuf,
    /// The program `decode-acp`.
    pub decode: PathBuf,
    pub settings: Settings,
    pub around: Arc<dyn Around>,
}
/// Can be replaced while it runs.
#[derive(Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// More agents. One with the id of a known agent takes its place.
    pub agents: Vec<AgentSettings>,
    pub prompts: Vec<SavedPrompt>,
    /// As `decode-acp` takes it: address, key, model and so on.
    pub decode: Map<String, Value>,
    /// `false`: nothing starts a program, except `decode-acp`, which then does not either.
    pub commands: bool,
    /// Nobody is there to answer questions.
    pub away: bool,
    /// Names in our environment that no agent gets. `TWODB_..` never gets there.
    pub hide: Vec<String>,
}
#[derive(Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct AgentSettings {
    pub id: String,
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub env: HashMap<String, String>,
    /// It can only have one session, so each gets a process of its own.
    pub single: bool,
}
#[derive(Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct SavedPrompt {
    pub name: String,
    pub description: String,
    pub text: String,
}

/// What sessions need from the other parts of the worker.
#[async_trait]
pub trait Around: Send + Sync {
    /// The condition of a poke. Runs it once. `None`: not yet.
    async fn command(&self, _session: &str, _folder: &str, _command: &str, _cancel: CancellationToken) -> Option<Checked> {
        None
    }
    /// Returns when the job has ended. `None`: it is not known.
    async fn job(&self, _session: &str, _job: &str, _cancel: CancellationToken) -> Option<Checked> {
        None
    }
    async fn lines(&self, _folder: &str, _path: &str, _lines: (u32, u32)) -> Result<String, E> {
        Err(E::NotOffered)
    }
    async fn diff(&self, _folder: &str) -> Result<String, E> {
        Err(E::NotOffered)
    }
    async fn upload(&self, _id: &str) -> Result<PathBuf, E> {
        Err(E::NotOffered)
    }
    /// For a checkpoint. At most 30 seconds are waited for.
    async fn before_message(&self, _session: &str, _folder: &str) {}
    async fn files_used(&self, _session: &str, _folder: &str, _files: &[String]) {}
    /// It was archived or deleted, so its jobs end.
    async fn session_over(&self, _session: &str, _deleted: bool) {}
    /// Asked before each message. If it is something else than the last time, the session is opened anew with it. `agent`: ours is `decode`.
    async fn given(&self, _agent: &str, _session: &str, _folder: &str) -> Given {
        Given::default()
    }
}
/// For a session when it is opened at its agent. Never log it, as there are keys in it.
#[derive(Clone, Default, PartialEq)]
pub struct Given {
    /// MCP servers, written as in `session/new` of ACP.
    pub servers: Vec<Value>,
    /// Only for ours: skills, servers and sub-agents, see `decode-acp`.
    pub more: Option<Value>,
    /// Further folders, in which other agents find skills.
    pub folders: Vec<PathBuf>,
}

struct Question {
    id: String,
    request: CreateElicitationRequest,
    to: Responder<CreateElicitationResponse>,
}
/// What is known of a session only as long as this program runs.
#[derive(Default)]
struct Room {
    now: Mutex<Now>,
    /// Held while it is opened at the agent.
    door: tokio::sync::Mutex<()>,
}
#[derive(Default)]
struct Now {
    link: Option<Arc<Link>>,
    /// What it was opened with there.
    given: Given,
    /// The turn whose message was sent and is not answered yet, or 0.
    asking: u64,
    question: Option<Question>,
    /// Names of the commands of the agent.
    commands: Option<Vec<String>>,
    /// How often its program ended during this turn.
    falls: u32,
    driving: bool,
    /// Look again.
    again: bool,
    /// After its agent could not be started for a poke: not before this time.
    later: i64,
}
struct Inner {
    me: std::sync::Weak<Inner>,
    data: PathBuf,
    decode: PathBuf,
    settings: Mutex<Settings>,
    around: Arc<dyn Around>,
    view: Arc<View>,
    store: Store,
    rooms: Mutex<HashMap<String, Arc<Room>>>,
    /// By agent, or by session for those that can only have one.
    links: Mutex<HashMap<String, Arc<Link>>>,
    /// Held while a program is started.
    doors: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// What was found out about an agent: its version, and why it does not work.
    known: Mutex<HashMap<String, (Option<String>, Option<String>)>>,
    /// The keeper of pokes looks again.
    look: Notify,
    closing: CancellationToken,
}

/// All sessions of this worker. Copies are the same.
#[derive(Clone)]
pub struct Sessions(Arc<Inner>);

fn now() -> i64 {
    SystemClock.now()
}
fn id() -> String {
    agent_core::new_id(&SystemClock)
}
fn wrong(why: impl Into<String>) -> E {
    E::Wrong { why: why.into() }
}

impl Inner {
    fn settings(&self) -> Settings {
        lock(&self.settings).clone()
    }
    fn room(&self, id: &str) -> Arc<Room> {
        lock(&self.rooms).entry(id.into()).or_default().clone()
    }
    fn kept(&self, id: &str) -> Result<Arc<Kept>, E> {
        self.view.kept(id).ok_or(E::SessionMissing)
    }
    /// One that the user talks to.
    fn top(&self, id: &str) -> Result<Arc<Kept>, E> {
        let k = self.kept(id)?;
        if k.parent.is_some() { Err(wrong("This is a sub-agent. Use the session that started it.")) } else { Ok(k) }
    }
    fn children(&self, id: &str) -> Vec<Arc<Kept>> {
        let all = self.view.all();
        let mut out: Vec<Arc<Kept>> = vec![];
        let mut of = vec![id.to_owned()];
        while let Some(p) = of.pop() {
            for k in all.iter().filter(|k| k.parent.as_deref() == Some(&p)) {
                of.push(k.id.clone());
                out.push(k.clone());
            }
        }
        out
    }
    async fn answer_away(&self, id: &str, card: &QuestionCard, r: &CreateElicitationRequest, to: Responder<CreateElicitationResponse>, known: bool, ours: bool) {
        let answers = ask::first_options(card);
        let (item, log, session) = (LogItem::Answered { question: card.question.clone(), answers: answers.clone(), by: Some("Away mode".into()) }, card.clone(), id.to_owned());
        let saved = self.store.change(move |w| {
            if !known {
                w.log(&session, LogItem::Question(log))?;
            }
            w.log(&session, item)?;
            let k = w.session(&session)?;
            k.question = None;
            k.set(Status::Working, None);
            Ok(())
        });
        if let Err(e) = saved.await {
            tracing::warn!(session = id, "The answer to a question is not saved: {e}");
        }
        let mut reply = ask::reply(r, card, &answers).unwrap_or_else(|_| CreateElicitationResponse::new(ElicitationAction::Decline));
        if ours {
            reply = reply.meta(Meta::from_iter([("io.twodb/away".to_owned(), Value::Bool(true))]));
        }
        let _ = to.respond(reply);
    }
}

impl Sessions {
    pub async fn open(s: Start) -> Result<Sessions, E> {
        let view = Arc::<View>::default();
        let (folder, v) = (s.data.clone(), view.clone());
        let store = tokio::task::spawn_blocking(move || Store::open(&folder, v)).await.map_err(internal)?;
        let store = store.map_err(|e| wrong(format!("The sessions in {} cannot be opened: {e}.", s.data.display())))?;
        let a = Arc::new_cyclic(|me| Inner {
            me: me.clone(), data: s.data, decode: s.decode, settings: Mutex::new(s.settings), around: s.around, view, store, rooms: Mutex::default(), links: Mutex::default(),
            doors: Mutex::default(), known: Mutex::default(), look: Notify::new(), closing: CancellationToken::new(),
        });
        a.recover().await?;
        pokes::keep(&a);
        Ok(Sessions(a))
    }
    /// Ends all agents in order. Ours goes on with its turns next time.
    pub async fn close(&self) {
        self.0.closing.cancel();
        self.0.look.notify_waiters();
        let links: Vec<_> = lock(&self.0.links).values().cloned().collect();
        links.iter().for_each(|l| l.close());
        for l in links {
            l.heard.cancelled().await;
        }
    }
    pub fn settings(&self) -> Settings {
        self.0.settings()
    }
    /// Agents that work go on as they are and get it afterwards.
    pub async fn change_settings(&self, new: Settings) {
        let old = std::mem::replace(&mut *lock(&self.0.settings), new.clone());
        if old == new {
            return;
        }
        lock(&self.0.known).clear();
        let common = old.commands != new.commands || old.hide != new.hide;
        let own = |s: &Settings, id: &str| s.agents.iter().find(|a| a.id == id).cloned();
        let changed = |l: &Link| common || own(&old, &l.agent) != own(&new, &l.agent) || l.agent == run::DECODE && (old.decode != new.decode || old.prompts != new.prompts);
        let links: Vec<_> = lock(&self.0.links).values().filter(|l| changed(l)).cloned().collect();
        for l in links {
            l.old.store(true, std::sync::atomic::Ordering::SeqCst);
            // What is no longer allowed does not go on.
            if old.commands && !new.commands || !self.0.works_on(&l, "") {
                l.close();
            }
        }
        if new.away && !old.away {
            for k in self.0.view.all().into_iter().filter(|k| k.question.is_some()) {
                let q = lock(&self.0.room(&k.id).now).question.take();
                if let (Some(q), Some(card)) = (q, &k.question) {
                    self.0.answer_away(&k.id, card, &q.request, q.to, true, k.ours).await;
                }
            }
        }
    }

    pub fn list(&self, archived: bool) -> Vec<SessionInfo> {
        self.0.view.list(archived)
    }
    pub fn info(&self, id: &str) -> Result<SessionInfo, E> {
        self.0.view.info(id).ok_or(E::SessionMissing)
    }
    pub fn watch(&self) -> Watch {
        Watch::new(self.0.view.clone())
    }
    pub async fn open_session(&self, q: OpenSession) -> Result<Opened, E> {
        Opened::new(self.0.view.clone(), self.0.store.clone(), &q).ok_or(E::SessionMissing)
    }

    /// Also starts it at the agent, so that its commands and options are known before the first message.
    pub async fn create(&self, q: CreateSession) -> Result<SessionInfo, E> {
        let a = &self.0;
        a.ready(&q.agent)?;
        let folder = Path::new(&q.folder);
        if !folder.is_absolute() || !tokio::fs::metadata(folder).await.is_ok_and(|m| m.is_dir()) {
            return Err(E::PathWrong { path: q.folder, why: "This is not a folder.".into() });
        }
        let mut k = Kept::new(id(), q.agent, q.folder, now());
        k.chosen = q.options;
        let id = k.id.clone();
        a.store.change(move |w| {
            w.put(k);
            Ok(())
        })
        .await?;
        let (b, s) = (a.clone(), id.clone());
        let opening = tokio::spawn(async move { b.ensure_open(&s).await.map(drop) });
        if let Ok(Ok(Err(e))) = tokio::time::timeout(CREATE, opening).await {
            let _ = self.delete(&id).await;
            return Err(e);
        }
        self.info(&id)
    }
    /// `device`: who sent it, for the other devices.
    pub async fn prompt(&self, q: Prompt, device: Option<String>) -> Result<SessionInfo, E> {
        let a = &self.0;
        a.top(&q.session)?;
        if q.parts.iter().all(|p| matches!(p, PromptPart::Text { text } if text.trim().is_empty())) {
            return Err(wrong("The message is empty."));
        }
        let id = q.session.clone();
        a.store.change(move |w| {
            if !w.new_prompt(&q.session, &q.id)? {
                return Ok(());
            }
            let now = w.now;
            let k = w.session(&q.session)?;
            if k.title.is_empty() && !k.titled {
                k.title = parts::title(&q.parts).unwrap_or_default();
            }
            k.queue.push(Queued { id: q.id, parts: q.parts });
            (k.hold, k.archived, k.used, k.device) = (false, false, now, device);
            k.pokes.iter_mut().for_each(|p| p.paused = false);
            if !k.busy() {
                k.set(Status::Working, None);
            }
            Ok(())
        })
        .await?;
        a.tell_waiting(&id);
        a.kick(&id);
        self.info(&id)
    }
    pub async fn send_now(&self, session: &str) -> Result<(), E> {
        self.0.top(session)?;
        self.0.stop(session, false).await
    }
    pub async fn change_queue(&self, q: ChangeQueue) -> Result<(), E> {
        let id = q.session.clone();
        self.0.top(&id)?;
        self.0.store.change(move |w| {
            let k = w.session(&q.session)?;
            let i = k.queue.iter().position(|m| m.id == q.id).ok_or(E::Missing { what: "This message is not waiting any more.".into() })?;
            if q.parts.is_empty() {
                k.queue.remove(i);
                k.settle();
            } else {
                k.queue[i].parts = q.parts;
            }
            Ok(())
        })
        .await?;
        self.0.tell_waiting(&id);
        Ok(())
    }
    /// Also a single sub-agent.
    pub async fn cancel(&self, session: &str) -> Result<(), E> {
        self.0.stop(session, true).await
    }
    /// `by`: the device of the user.
    pub async fn answer(&self, q: AnswerQuestion, by: Option<String>) -> Result<(), E> {
        let a = &self.0;
        let k = a.kept(&q.session)?;
        let card = k.question.clone().filter(|c| c.question == q.question).ok_or(E::QuestionOver)?;
        let room = a.room(&q.session);
        let reply = {
            let now = lock(&room.now);
            now.question.as_ref().filter(|o| o.id == q.question).map(|o| ask::reply(&o.request, &card, &q.answers)).transpose()?
        };
        // The agent asks once more when it is opened, or gets it as a message.
        let (live, ours) = (reply.is_some(), k.ours);
        let (id, question) = (q.session.clone(), q.question.clone());
        a.store.change(move |w| {
            let k = w.session(&q.session)?;
            let card = k.question.take_if(|c| c.question == q.question).ok_or(E::QuestionOver)?;
            k.set(Status::Working, None);
            if ours {
                k.given = Some((card, q.answers.clone()));
            } else if !live {
                k.queue.insert(0, Queued { id: format!("answer-{}", q.question), parts: vec![PromptPart::Text { text: ask::as_text(&card, &q.answers) }] });
                k.hold = false;
            }
            w.log(&q.session, LogItem::Answered { question: q.question, answers: q.answers, by }).map(drop)
        })
        .await?;
        let asked = lock(&room.now).question.take_if(|o| o.id == question);
        if let (Some(q), Some(r)) = (asked, reply) {
            let _ = q.to.respond(r);
        }
        a.kick(&id);
        Ok(())
    }
    pub async fn wake(&self, session: &str) -> Result<(), E> {
        let k = self.0.kept(session)?;
        let link = lock(&self.0.room(session).now).link.clone();
        let (Some(link), Some(remote)) = (link.filter(|l| l.knows("wake")), &k.remote) else { return Err(E::NotOffered) };
        let r = link.own("_io.twodb/wake", serde_json::json!({ "sessionId": remote }), Duration::from_secs(20)).await.map_err(run::failed)?;
        if r["woken"] == true {
            self.add_to_log(session, LogItem::Note { text: "The sleep was ended early.".into(), warning: false }).await?;
        }
        Ok(())
    }
    pub async fn seen(&self, q: Seen) -> Result<(), E> {
        // Most of the time nothing changes.
        if self.0.kept(&q.session)?.seen >= q.n {
            return Ok(());
        }
        self.0.store.change(move |w| {
            let k = w.session(&q.session)?;
            k.seen = k.seen.max(q.n.min(k.last));
            Ok(())
        })
        .await
    }
    pub async fn rename(&self, q: Rename) -> Result<(), E> {
        let title: String = say::line(&q.title).chars().take(LONGEST_TITLE).collect();
        if title.is_empty() {
            return Err(wrong("The title is empty."));
        }
        let (id, t) = (q.session.clone(), title.clone());
        self.0.store.change(move |w| {
            let k = w.session(&id)?;
            (k.title, k.titled) = (t, true);
            Ok(())
        })
        .await?;
        // Whoever opens the session elsewhere sees it too.
        let link = lock(&self.0.room(&q.session).now).link.clone();
        if let (Some(l), Some(remote)) = (link, self.0.kept(&q.session)?.remote.clone())
            && l.init.agent_capabilities.session_capabilities.title.is_some()
        {
            tokio::spawn(async move { drop(l.ask(SetSessionTitleRequest::new(remote, title), Duration::from_secs(20)).await) });
        }
        Ok(())
    }
    pub async fn set_tag(&self, q: SetTag) -> Result<(), E> {
        self.0.top(&q.session)?;
        self.0.store.change(move |w| {
            w.session(&q.session)?.tag = q.tag;
            Ok(())
        })
        .await
    }
    pub async fn archive(&self, q: Archive) -> Result<(), E> {
        let k = self.0.top(&q.session)?;
        if q.archived && k.busy() {
            self.0.stop_and_wait(&q.session).await?;
        }
        if q.archived {
            self.0.end_their_pokes(&k).await;
        }
        let (id, ids) = (q.session.clone(), self.0.children(&q.session).iter().map(|k| k.id.clone()).collect::<Vec<_>>());
        self.0.store.change(move |w| {
            for i in ids.iter().chain([&id]) {
                w.session(i)?.archived = q.archived;
            }
            if q.archived {
                let k = w.session(&id)?;
                (k.pokes, k.theirs, k.ready) = (vec![], vec![], vec![]);
                k.settle();
            }
            Ok(())
        })
        .await?;
        if q.archived {
            self.0.close_session(&q.session).await;
            self.0.around.session_over(&q.session, false).await;
        }
        Ok(())
    }
    pub async fn delete(&self, session: &str) -> Result<(), E> {
        let k = self.0.top(session)?;
        if k.busy() {
            // It may hang. It is deleted anyway.
            let _ = self.0.stop_and_wait(session).await;
        }
        let ids: Vec<String> = self.0.children(session).iter().map(|k| k.id.clone()).chain([session.to_owned()]).collect();
        let all = ids.clone();
        self.0.store.change(move |w| {
            for i in &all {
                let k = w.delete(i)?;
                if let (Some(remote), None) = (k.remote, k.parent) {
                    w.sql(move |c| c.execute("INSERT OR IGNORE INTO doomed(agent, remote, folder) VALUES(?1,?2,?3)", [k.agent, remote, k.folder]).map(drop));
                }
            }
            Ok(())
        })
        .await?;
        self.0.close_session(session).await;
        for i in &ids {
            lock(&self.0.rooms).remove(i);
            self.0.around.session_over(i, true).await;
        }
        if k.remote.is_some() {
            let a = self.0.clone();
            tokio::spawn(async move { a.delete_at(&k.agent, k.ours).await });
        }
        Ok(())
    }

    pub async fn read_notes(&self, session: &str) -> Result<Notes, E> {
        self.0.kept(session)?;
        // The version first: a newer text with an older version is only asked about once more.
        let version = self.0.kept(session)?.notes;
        Ok(Notes { text: self.0.store.note(session).await?, version })
    }
    pub async fn write_notes(&self, q: WriteNotes) -> Result<Notes, E> {
        if q.text.len() > LONGEST_NOTE {
            return Err(wrong("The notes are too long."));
        }
        self.0.store.change(move |w| {
            let k = w.session(&q.session)?;
            if k.notes != q.version {
                return Err(E::NotesChanged { version: k.notes });
            }
            k.notes += 1;
            let (version, text, id) = (k.notes, q.text.clone(), q.session);
            w.sql(move |c| c.execute("INSERT INTO note(session, text) VALUES(?1,?2) ON CONFLICT DO UPDATE SET text=excluded.text", [id, text]).map(drop));
            Ok(Notes { text: q.text, version })
        })
        .await
    }

    /// What was sent to the model. Without a request: the list, without their content.
    pub async fn inspect(&self, q: Inspect) -> Result<Vec<twodb_contract::Json<Value>>, E> {
        let k = self.0.kept(&q.session)?;
        let (Some(remote), run::DECODE) = (&k.remote, k.agent.as_str()) else { return Err(E::NotOffered) };
        if q.request.as_ref().is_some_and(|r| r.parse::<i64>().is_err()) {
            return Err(E::Missing { what: "This request is not there.".into() });
        }
        let mut c = tokio::process::Command::new(&self.0.decode);
        c.args(["inspect", remote]).arg("--data").arg(self.0.decode_data()).kill_on_drop(true).stdin(std::process::Stdio::null());
        match &q.request {
            Some(r) => c.args(["--request", r]),
            None => c.arg("--heads"),
        };
        let out = tokio::time::timeout(Duration::from_secs(60), c.output()).await.map_err(|_| wrong("It takes too long."))?.map_err(internal)?;
        if !out.status.success() {
            let why = String::from_utf8_lossy(&out.stderr).trim().to_owned();
            // There are none yet, or not any more.
            return if why.contains("were kept") { Ok(vec![]) } else { Err(E::AgentFailed { why }) };
        }
        let read = |l: &str| serde_json::from_str(l).map(twodb_contract::Json).map_err(internal);
        String::from_utf8_lossy(&out.stdout).lines().map(read).collect()
    }

    /// Something that does not come from the agent.
    pub async fn add_to_log(&self, session: &str, item: LogItem) -> Result<(), E> {
        let id = session.to_owned();
        self.0.store.change(move |w| w.log(&id, item).map(drop)).await
    }
    pub fn set_jobs(&self, session: &str, running: u32) {
        self.0.view.set_jobs(session, running);
    }
    /// Sessions whose agent works in this folder, or in one above or below it.
    pub fn working_in(&self, folder: &str) -> Vec<String> {
        let (f, all) = (Path::new(folder), self.0.view.all());
        let there = |k: &&Arc<Kept>| Path::new(&k.folder).starts_with(f) || f.starts_with(&k.folder);
        all.iter().filter(|k| k.busy() && k.parent.is_none()).filter(there).map(|k| k.id.clone()).collect()
    }
    async fn whole_log(&self, session: &str) -> Result<Vec<LogItem>, E> {
        self.0.kept(session)?;
        let (mut all, mut n) = (vec![], 0);
        loop {
            let page = self.0.store.entries(session, n).await?;
            let Some(last) = page.last() else { return Ok(all) };
            n = last.n;
            all.extend(page.into_iter().map(|e| e.item));
        }
    }
    /// Those that are linked now.
    pub async fn pull_requests(&self, session: &str) -> Result<Vec<String>, E> {
        let mut out: Vec<String> = vec![];
        for i in self.whole_log(session).await? {
            if let LogItem::PullRequest { url, linked } = i {
                out.retain(|u| *u != url);
                out.extend(linked.then_some(url));
            }
        }
        Ok(out)
    }
    /// All files that were sent with a message, or wait with one.
    pub async fn uploads(&self, session: &str) -> Vec<String> {
        let log = self.whole_log(session).await.unwrap_or_default();
        let sent = log.into_iter().filter_map(|i| if let LogItem::User { parts, .. } = i { Some(parts) } else { None });
        let waiting = self.0.view.kept(session).map(|k| k.queue.clone()).unwrap_or_default().into_iter().map(|q| q.parts);
        let mut all: Vec<String> = sent.chain(waiting).flatten().filter_map(|p| if let PromptPart::Upload { id, .. } = p { Some(id) } else { None }).collect();
        all.sort();
        all.dedup();
        all
    }
}
