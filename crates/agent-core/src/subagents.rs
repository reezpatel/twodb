//! Agents that work for another one. Each is a session of its own, below the one that started it. Its answer goes to that one as a
//! poke, which is taken back if `wait_subagent` gives it first.
use crate::agent::turn::{Halt, Work};
use crate::agent::{Agent, Inner, calls, lock};
use crate::own_tools::{Done, Own};
use crate::{Call, End, Entry, Item, Origin, Output, Part, Poke, Result, Session, State, When, new_id};
use futures_util::future::BoxFuture;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashSet, sync::Arc, sync::atomic::{AtomicBool, Ordering::SeqCst}};
use tokio_util::sync::CancellationToken;

/// So many work at the same time for one session. Further ones wait.
pub(crate) const AT_ONCE: usize = 4;
/// Before the id of the sub-agent, in the id of the poke with its answer.
pub(crate) const POKE: &str = "sub-";
const LONGEST: usize = 15_000;

/// A sub-agent that is not finished.
pub(crate) struct Live {
    agent: Agent,
    stop: CancellationToken,
    leave: CancellationToken,
    /// Nobody wants to be told how it ends.
    quiet: AtomicBool,
    gone: CancellationToken,
}

enum Ended {
    Stopped,
    /// The program ends. It is reported when the parent goes on.
    Left,
    /// There is something to tell.
    Over,
}
struct Gone(Arc<Inner>, Arc<Live>);
impl Drop for Gone {
    fn drop(&mut self) {
        lock(&self.0.live).remove(self.1.agent.id());
        self.1.gone.cancel();
        self.0.changed.send_replace(());
    }
}

#[derive(Deserialize)]
struct Spawn {
    task: String,
    #[serde(default)]
    title: String,
    agent: Option<String>,
}
#[derive(Deserialize)]
struct One {
    id: String,
}
type Answer = Result<Result<Done, String>, Halt>;

fn read<T: serde::de::DeserializeOwned>(input: Value) -> Result<T, String> {
    serde_json::from_value(input).map_err(|e| format!("The input is wrong: {e}."))
}
macro_rules! told {
    ($x:expr) => {
        match $x {
            Ok(x) => x,
            Err(why) => return Ok(Err(why)),
        }
    };
}
/// A result that tells how these ended, so their pokes are not needed any more.
fn ended(text: String, ids: Vec<String>) -> Done {
    let output = Output { show: Some(json!({ "finished": ids })), ..Output::text(text) };
    let gone: HashSet<String> = ids.iter().map(|id| format!("{POKE}{id}")).collect();
    Done { output, items: vec![], pokes: Some(Box::new(move |all| all.retain(|p| !gone.contains(&p.id)))) }
}

impl Work {
    pub(crate) async fn list_subagents(&self) -> Answer {
        let s = self.a.ready().s;
        let mut lines: Vec<String> = s.agents.iter().map(|k| format!("- {}: {}", k.name, k.description)).collect();
        lines.insert(0, if s.agents.is_empty() { "There are no special kinds.".into() } else { "Kinds:".into() });
        lines.push("Started by you:".into());
        let children = self.a.parts().store.children(&self.a.id).await?;
        if children.is_empty() {
            lines.push("none".into());
        }
        for c in children {
            lines.push(format!("- {} ({}): {}", c.id, c.title, self.a.how(&c.id).await?.0));
        }
        Ok(Ok(Output::text(lines.join("\n")).into()))
    }
    pub(crate) async fn spawn_subagent(&self, call: &Call, input: Value) -> Answer {
        let i: Spawn = told!(read(input));
        if i.task.trim().is_empty() {
            return Ok(Err("`task` is empty.".into()));
        }
        let mut s = self.a.ready().s;
        if let Some(name) = &i.agent {
            let Some(kind) = s.agents.iter().find(|k| k.name == *name).cloned() else {
                let all: Vec<&str> = s.agents.iter().map(|k| k.name.as_str()).collect();
                return Ok(Err(format!("There is no kind `{name}`. There are: {}.", all.join(", "))));
            };
            s.instructions = kind.instructions;
            s.model = kind.model.unwrap_or(s.model);
            s.effort = kind.effort.or(s.effort);
            if let Some(names) = kind.tools {
                s.tools.retain(|t| names.contains(&t.info().name));
                let others = Own::ALL.into_iter().filter(|o| !o.harmless() && !names.iter().any(|n| n == o.name()));
                s.without.extend(others.map(|o| o.name().to_owned()));
            }
        }
        let title = if i.title.trim().is_empty() { calls::cut(i.task.clone(), 100) } else { i.title };
        let id = self.a.start_child(&call.id, i.agent, title, i.task, s).await?;
        Ok(Ok(Output { show: Some(json!({ "session": id })), ..Output::text(format!("The sub-agent {id} was started.")) }.into()))
    }
    pub(crate) async fn wait_subagent(&mut self, input: Value) -> Answer {
        #[derive(Deserialize)]
        struct In {
            #[serde(default)]
            ids: Vec<String>,
        }
        let mut ids = told!(read::<In>(input)).ids;
        if ids.is_empty() {
            ids = lock(&self.a.live).keys().cloned().collect();
            let told = self.a.list_pokes().await?;
            ids.extend(told.iter().filter_map(|p| p.id.strip_prefix(POKE)).map(str::to_owned));
            ids.sort();
        }
        let mut seen = HashSet::new();
        ids.retain(|id| seen.insert(id.clone()));
        if ids.is_empty() {
            return Ok(Ok(Output::text("No sub-agent is working.").into()));
        }
        for id in &ids {
            told!(self.a.is_child(id).await?);
        }
        for id in &ids {
            let live = lock(&self.a.live).get(id).cloned();
            if let Some(l) = live {
                self.or_leave(l.gone.cancelled()).await?;
            }
        }
        let told = self.a.list_pokes().await?;
        let mut texts = vec![];
        for id in &ids {
            // The poke knows best why it ended.
            let poke = told.iter().find(|p| p.id.strip_prefix(POKE) == Some(id));
            texts.push(match poke {
                Some(p) => p.prompt.clone(),
                None => self.a.report(id).await?,
            });
        }
        // Each gets its part, or a long one would push out the others.
        let max = 19_000 / texts.len();
        let texts: Vec<String> = texts.into_iter().map(|t| calls::cut(t, max)).collect();
        Ok(Ok(ended(texts.join("\n\n---\n\n"), ids)))
    }
    pub(crate) async fn check_subagent(&self, input: Value) -> Answer {
        let id = told!(read::<One>(input)).id;
        told!(self.a.is_child(&id).await?);
        let (how, last) = self.a.how(&id).await?;
        let last = if last.is_empty() { "It wrote nothing yet.".into() } else { format!("Its last text:\n{last}") };
        Ok(Ok(Output::text(format!("The sub-agent {id}: {how}. {last}")).into()))
    }
    pub(crate) async fn stop_subagent(&self, input: Value) -> Answer {
        let id = told!(read::<One>(input)).id;
        told!(self.a.is_child(&id).await?);
        let live = lock(&self.a.live).get(&id).cloned();
        if let Some(l) = live {
            l.end().await;
        }
        Ok(Ok(ended(self.a.report(&id).await?, vec![id])))
    }
}

impl Live {
    async fn end(&self) {
        self.quiet.store(true, SeqCst);
        self.stop.cancel();
        self.gone.cancelled().await;
    }
}

impl Inner {
    async fn start_child(
        self: &Arc<Self>, call: &str, kind: Option<String>, title: String, task: String, s: crate::Settings,
    ) -> Result<String> {
        let ready = self.agents.ready(s, self.level + 1)?;
        let id = new_id(&*self.parts().clock);
        let session =
            Session { id: id.clone(), parent: Some(self.id.clone()), parent_call: Some(call.into()), agent: kind, title, created: self.now(), about: Default::default() };
        self.parts().store.create(&session).await?;
        self.event(crate::Event::Child(session));
        let child = Inner::new(self.agents.clone(), id.clone(), self.level + 1, ready, 0, State::Idle(None));
        child.save(vec![Item::User { parts: vec![Part::Text { text: task }], from: Origin::Parent }]).await?;
        self.agents.register(&child);
        let live = Live {
            agent: Agent(child), stop: Default::default(), leave: Default::default(), quiet: Default::default(), gone: Default::default(),
        };
        let live = Arc::new(live);
        lock(&self.live).insert(id.clone(), live.clone());
        let gone = Gone(self.clone(), live);
        tokio::spawn(async move {
            let Gone(parent, live) = &gone;
            let ended = tokio::select! {
                biased;
                _ = live.stop.cancelled() => Ended::Stopped,
                ended = live.agent.0.work_for(parent, &live.leave) => ended,
            };
            if matches!(ended, Ended::Stopped) {
                let _ = live.agent.stop().await;
            }
            // Before it is taken out of the list: whoever waits then finds the answer.
            if matches!(ended, Ended::Over) && !live.quiet.load(SeqCst) {
                let id = live.agent.id();
                let told = match parent.report(id).await {
                    Ok(text) => parent.add_report(id, text).await,
                    Err(e) => Err(e),
                };
                if let Err(e) = told {
                    tracing::error!(session = id, "The answer of a sub-agent could not be saved: {e}");
                }
            }
        });
        Ok(id)
    }
    /// Does the task as soon as there is a place.
    async fn work_for(self: &Arc<Self>, parent: &Arc<Inner>, leave: &CancellationToken) -> Ended {
        let _place = tokio::select! {
            biased;
            _ = leave.cancelled() => return Ended::Left,
            p = parent.places.acquire() => p,
        };
        let agent = Agent(self.clone());
        let mut changed = self.changed.subscribe();
        let mut turn = match agent.resume().await {
            Ok(t) => t,
            Err(_) => return Ended::Over,
        };
        loop {
            changed.borrow_and_update();
            if let Some(t) = turn.take().or_else(|| agent.turn()) {
                match t.end().await {
                    Ok(None) => return Ended::Left,
                    Err(_) => {
                        let _ = self.stop_children().await;
                        return Ended::Over;
                    }
                    Ok(Some(_)) => continue,
                }
            }
            // Its own sub-agents still work, or their answers are just coming.
            // With the door: between taking a poke and starting its turn, it looks as if there was nothing left.
            let door = self.door.lock().await;
            let more = !lock(&self.live).is_empty() || self.list_pokes().await.is_ok_and(|all| all.iter().any(|p| !p.paused));
            let over = !more && agent.turn().is_none();
            drop(door);
            if over {
                return Ended::Over;
            }
            tokio::select! {
                _ = leave.cancelled() => return Ended::Left,
                _ = changed.changed() => {}
            }
        }
    }
    async fn add_report(&self, id: &str, prompt: String) -> Result<()> {
        let now = self.now();
        let id = format!("{POKE}{id}");
        let p = Poke { id, prompt, when: When::Now, times: 1, done: 0, paused: false, created: now, next: Some(now), due: None };
        self.save_and(vec![], |all| if !all.iter().any(|o| o.id == p.id) { all.push(p) }, None).await.map(|_| ())
    }
    async fn is_child(&self, id: &str) -> Result<Result<(), String>> {
        let s = self.parts().store.session(id).await?;
        let mine = s.is_some_and(|s| s.parent.as_deref() == Some(&self.id));
        Ok(if mine { Ok(()) } else { Err(format!("You have no sub-agent `{id}`.")) })
    }
    /// What it does, and its last text.
    async fn how(&self, id: &str) -> Result<(String, String)> {
        let entries = self.parts().store.entries(id, 0).await?;
        let last = calls::cut(calls::last_text(&entries).to_owned(), LONGEST);
        let live = lock(&self.live).get(id).cloned();
        let how = match (live, calls::last_end(&entries)) {
            (Some(l), _) => match l.agent.state() {
                State::Idle(None) => "waits for a free place".into(),
                State::Sleeping { reason, .. } => format!("sleeps: {reason}"),
                _ => "works".into(),
            },
            _ if calls::is_open(&entries) => "was stopped, because the program was ended or something could not be saved".into(),
            (_, Some(End::Done)) => "finished".into(),
            (_, Some(End::Failed { message, .. })) => format!("failed: {message}"),
            (_, Some(End::Stopped)) => "was stopped".into(),
            (_, None) => "did not begin".into(),
        };
        Ok((how, last))
    }
    async fn report(&self, id: &str) -> Result<String> {
        let entries: Vec<Entry> = self.parts().store.entries(id, 0).await?;
        let title = self.parts().store.session(id).await?.map(|s| s.title).unwrap_or_default();
        let last = calls::cut(calls::last_text(&entries).to_owned(), LONGEST);
        let end = if calls::is_open(&entries) { None } else { calls::last_end(&entries) };
        let how = match end {
            Some(End::Done) => "finished. Its answer".into(),
            Some(End::Failed { message, .. }) => format!("failed: {message}\nIts last text"),
            Some(End::Stopped) => "was stopped before it was finished. Its last text".into(),
            None => "was stopped, because the program was ended or something could not be saved. Its last text".to_owned(),
        };
        let last = if last.is_empty() { "(none)" } else { &last };
        Ok(format!("The sub-agent {id} ({title}) {how}:\n\n{last}"))
    }

    /// Also those that were left with their work open: nobody wants to hear of them any more.
    pub fn stop_children(&self) -> BoxFuture<'_, Result<()>> {
        let all: Vec<Arc<Live>> = lock(&self.live).values().cloned().collect();
        Box::pin(async move {
            futures_util::future::join_all(all.iter().map(|l| l.end())).await;
            for c in self.parts().store.children(&self.id).await? {
                if !self.works(&c.id) {
                    self.close_lost(&c.id).await?;
                }
            }
            Ok(())
        })
    }
    /// Somebody may have opened a sub-agent by itself, and it works again.
    fn works(&self, child: &str) -> bool {
        lock(&self.live).contains_key(child) || self.agents.get(child).is_some_and(|a| a.turn().is_some())
    }
    pub fn leave_children(&self) {
        let all: Vec<Arc<Live>> = lock(&self.live).values().cloned().collect();
        for l in &all {
            self.left.store(true, SeqCst);
            l.leave.cancel();
            l.agent.leave();
        }
    }
    /// Before a turn begins or goes on: tells what became of sub-agents, if that may be unknown. Only with the door held.
    pub async fn settle(self: &Arc<Self>, entries: &[Entry]) -> Result<()> {
        let left = self.left.load(SeqCst);
        if left {
            let all: Vec<Arc<Live>> = lock(&self.live).values().filter(|l| l.leave.is_cancelled()).cloned().collect();
            for l in all {
                l.gone.cancelled().await;
            }
        }
        if left || calls::is_open(entries) {
            self.report_lost(entries).await?;
            self.left.store(false, SeqCst);
        }
        Ok(())
    }

    /// Tells the agent about sub-agents that ended without its knowledge, because the program was stopped.
    pub async fn report_lost(self: &Arc<Self>, entries: &[Entry]) -> Result<()> {
        let children = self.parts().store.children(&self.id).await?;
        if children.is_empty() {
            return Ok(());
        }
        let pokes = self.list_pokes().await?;
        for c in children {
            if self.works(&c.id) {
                continue;
            }
            let list = self.parts().store.entries(&c.id, 0).await?;
            // Whoever stopped it knows, unless the program ended before the turn was stopped too.
            let this_turn = calls::is_open(entries) && c.created >= calls::turn(entries)[0].at;
            let stopped = !this_turn && !calls::is_open(&list) && calls::last_end(&list) == Some(End::Stopped);
            if !stopped && !told(entries, &pokes, &c.id) {
                let text = self.report(&c.id).await?;
                self.add_report(&c.id, text).await?;
            }
            // Only after it is told, or a crash in between would hide it.
            self.close_lost(&c.id).await?;
        }
        Ok(())
    }
    fn close_lost<'a>(&'a self, id: &'a str) -> BoxFuture<'a, Result<()>> {
        Box::pin(async move {
            let store = &self.parts().store;
            for c in store.children(id).await? {
                self.close_lost(&c.id).await?;
            }
            let entries = store.entries(id, 0).await?;
            if calls::is_open(&entries) {
                let mut items = calls::closing(&entries, calls::Why::Stop);
                items.push(Item::End { end: End::Stopped });
                store.save(id, self.now(), items.into()).await?;
            }
            Ok(())
        })
    }
}
/// Whether the agent knows how this sub-agent ended, or will soon.
fn told(entries: &[Entry], pokes: &[Poke], child: &str) -> bool {
    let poke = format!("{POKE}{child}");
    pokes.iter().any(|p| p.id == poke)
        || entries.iter().any(|e| match &e.item {
            Item::User { from: Origin::Poke { id, .. }, .. } => *id == poke,
            Item::Result { output, .. } => {
                let ids = output.show.as_ref().and_then(|s| s["finished"].as_array());
                ids.is_some_and(|ids| ids.iter().any(|i| i == child))
            }
            _ => false,
        })
}
