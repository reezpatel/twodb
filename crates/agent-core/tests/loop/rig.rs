use agent_core::testing::{ManualClock, Say, Script};
use agent_core::*;
use async_trait::async_trait;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Notify;

pub const START: i64 = 1_750_000_000_000;

/// Fails from the `at`th save on, like a program that is killed there.
#[derive(Default)]
pub struct Breaks {
    pub inner: Arc<MemoryStore>,
    pub saves: AtomicUsize,
    pub at: AtomicUsize,
    /// The save at which it breaks is written, but nobody hears of it.
    pub written: AtomicBool,
    /// Only that one fails.
    pub once: AtomicBool,
}
impl Breaks {
    fn broken(&self, n: usize) -> bool {
        let at = self.at.load(SeqCst);
        at > 0 && (n == at || (n > at && !self.once.load(SeqCst)))
    }
    fn gone() -> Error {
        Error::new("store", "The disk is gone.")
    }
}
#[async_trait]
impl Store for Breaks {
    async fn create(&self, s: &Session) -> Result<()> {
        if self.broken(self.saves.fetch_add(1, SeqCst) + 1) { Err(Breaks::gone()) } else { self.inner.create(s).await }
    }
    async fn session(&self, id: &str) -> Result<Option<Session>> {
        self.inner.session(id).await
    }
    async fn sessions(&self) -> Result<Vec<(Session, Option<i64>)>> {
        self.inner.sessions().await
    }
    async fn set_about(&self, id: &str, about: &serde_json::Map<String, Value>) -> Result<()> {
        self.inner.set_about(id, about).await
    }
    async fn children(&self, id: &str) -> Result<Vec<Session>> {
        self.inner.children(id).await
    }
    async fn delete(&self, id: &str) -> Result<()> {
        self.inner.delete(id).await
    }
    async fn entries(&self, session: &str, after: u64) -> Result<Vec<Entry>> {
        self.inner.entries(session, after).await
    }
    async fn pokes(&self, session: &str) -> Result<Vec<Poke>> {
        self.inner.pokes(session).await
    }
    async fn save(&self, session: &str, at: i64, change: Change) -> Result<Vec<Entry>> {
        tokio::task::yield_now().await;
        let n = self.saves.fetch_add(1, SeqCst) + 1;
        if !self.broken(n) {
            return self.inner.save(session, at, change).await;
        }
        if n == self.at.load(SeqCst) && self.written.load(SeqCst) {
            self.inner.save(session, at, change).await?;
        }
        Err(Breaks::gone())
    }
}

/// A tool that writes down when it begins and ends.
#[derive(Clone)]
pub struct Probe {
    pub name: &'static str,
    pub reads: bool,
    pub log: Arc<Mutex<Vec<String>>>,
    pub now: Arc<AtomicUsize>,
    pub most: Arc<AtomicUsize>,
    pub open: Arc<Notify>,
}
impl Probe {
    pub fn new(name: &'static str, reads: bool) -> Self {
        Probe { name, reads, log: Arc::default(), now: Arc::default(), most: Arc::default(), open: Arc::default() }
    }
    pub fn log(&self) -> Vec<String> {
        self.log.lock().unwrap().clone()
    }
    fn write(&self, t: String) {
        self.log.lock().unwrap().push(t);
    }
}
#[async_trait]
impl Tool for Probe {
    fn info(&self) -> ToolInfo {
        ToolInfo { name: self.name.into(), description: "For tests.".into(), input: json!({ "type": "object" }) }
    }
    fn reads_only(&self) -> bool {
        self.reads
    }
    async fn run(&self, cx: ToolCx, input: Value) -> Output {
        self.write(format!("+{}", cx.call));
        self.most.fetch_max(self.now.fetch_add(1, SeqCst) + 1, SeqCst);
        (cx.progress)("working".into());
        match input["do"].as_str().unwrap_or_default() {
            "panic" => {
                self.now.fetch_sub(1, SeqCst);
                panic!("on purpose")
            }
            "fail" => return Output::failed("It failed."),
            "long" => return Output::text("ab".repeat(20_000)),
            "wait" => tokio::select! {
                _ = self.open.notified() => {}
                _ = cx.cancel.cancelled() => {}
            },
            "stubborn" => std::future::pending().await,
            "count" => {
                let n = self.log().len();
                return Output::text(format!("{n}"));
            }
            _ => tokio::time::sleep(Duration::from_millis(10)).await,
        }
        self.now.fetch_sub(1, SeqCst);
        self.write(format!("-{}", cx.call));
        Output::text(format!("ok {}", cx.call))
    }
}

/// Answers questions when told to.
pub struct Asker {
    pub says: Mutex<Option<Asked>>,
    pub asked: AtomicUsize,
}
impl Asker {
    pub fn new(says: Option<Asked>) -> Arc<Self> {
        Arc::new(Asker { says: Mutex::new(says), asked: AtomicUsize::new(0) })
    }
}
#[async_trait]
impl Ask for Asker {
    async fn ask(&self, _: &str, _: &str, _: &[Question]) -> Asked {
        self.asked.fetch_add(1, SeqCst);
        let says = self.says.lock().unwrap().clone();
        match says {
            Some(a) => a,
            None => std::future::pending().await,
        }
    }
}

/// Conditions that are met when their name is set.
#[derive(Default)]
pub struct Looks {
    pub met: Mutex<HashMap<String, String>>,
    pub changed: Notify,
    pub runs: AtomicUsize,
    pub now: AtomicUsize,
    pub most: AtomicUsize,
    pub hangs: AtomicBool,
}
impl Looks {
    pub fn meet(&self, what: &str, output: &str) {
        self.met.lock().unwrap().insert(what.into(), output.into());
        self.changed.notify_waiters();
    }
    fn get(&self, what: &str) -> Option<Checked> {
        self.met.lock().unwrap().get(what).map(|o| Checked { output: o.clone() })
    }
}
struct Counted<'a>(&'a Looks);
impl Drop for Counted<'_> {
    fn drop(&mut self) {
        self.0.now.fetch_sub(1, SeqCst);
    }
}
#[async_trait]
impl Conditions for Looks {
    async fn command(&self, _: &str, command: &str, cancel: tokio_util::sync::CancellationToken) -> Option<Checked> {
        self.runs.fetch_add(1, SeqCst);
        self.most.fetch_max(self.now.fetch_add(1, SeqCst) + 1, SeqCst);
        let _now = Counted(self);
        if self.hangs.load(SeqCst) {
            cancel.cancelled().await;
        }
        self.get(command)
    }
    async fn job(&self, _: &str, job: &str, cancel: tokio_util::sync::CancellationToken) -> Option<Checked> {
        loop {
            let changed = self.changed.notified();
            if let Some(c) = self.get(job) {
                return Some(c);
            }
            tokio::select! {
                _ = changed => {}
                _ = cancel.cancelled() => return None,
            }
        }
    }
}

pub struct Rig {
    pub model: Arc<Script>,
    pub clock: Arc<ManualClock>,
    pub store: Arc<Breaks>,
    pub agents: Agents,
    pub events: Arc<Mutex<Vec<(String, Event)>>>,
    pub queue: Arc<AtomicBool>,
    pub exchanges: Arc<Mutex<Vec<Exchange>>>,
}
#[derive(Default)]
pub struct With {
    pub ask: Option<Arc<dyn Ask>>,
    pub conditions: Option<Arc<Looks>>,
    pub store: Option<Arc<MemoryStore>>,
    pub now: Option<i64>,
}
pub fn rig(model: Arc<Script>) -> Rig {
    rig_with(model, With::default())
}
pub fn rig_with(model: Arc<Script>, w: With) -> Rig {
    let clock = ManualClock::new(w.now.unwrap_or(START));
    let store = Arc::new(Breaks { inner: w.store.unwrap_or_default(), ..Breaks::default() });
    let (events, exchanges) = (Arc::new(Mutex::new(vec![])), Arc::new(Mutex::new(vec![])));
    let queue = Arc::new(AtomicBool::new(false));
    let (e, x, q, s) = (events.clone(), exchanges.clone(), queue.clone(), store.clone());
    let mut b = Agents::builder(store.clone(), model.clone())
        .clock(clock.clone())
        .events(Arc::new(move |id: &str, event: Event| {
            // Every save comes before its event.
            if let Event::Saved(entry) = &event {
                let all = futures_util::FutureExt::now_or_never(s.inner.entries(id, 0)).unwrap().unwrap();
                assert_eq!(all[entry.n as usize - 1], *entry);
            }
            e.lock().unwrap().push((id.to_owned(), event));
        }))
        .queue(move |_| q.load(SeqCst))
        .requests(move |_, exchange| x.lock().unwrap().push(exchange));
    if let Some(a) = w.ask {
        b = b.ask(a);
    }
    if let Some(c) = w.conditions {
        b = b.conditions(c);
    }
    Rig { model, clock, store, agents: b.build(), events, queue, exchanges }
}
impl Rig {
    pub async fn agent(&self, s: Settings) -> Agent {
        self.agents.create("Test", s).await.unwrap()
    }
    pub async fn items(&self, id: &str) -> Vec<Item> {
        self.store.inner.entries(id, 0).await.unwrap().into_iter().map(|e| e.item).collect()
    }
    pub async fn result(&self, id: &str, call: &str) -> Output {
        let all = self.items(id).await;
        let mut found = all.iter().filter_map(|i| match i {
            Item::Result { call: c, output } if c == call => Some(output.clone()),
            _ => None,
        });
        let first = found.next().unwrap_or_else(|| panic!("{call} has no result: {all:#?}"));
        assert!(found.next().is_none(), "{call} has two results");
        first
    }
    pub fn states(&self, id: &str) -> Vec<State> {
        let all = self.events.lock().unwrap();
        all.iter().filter_map(|(i, e)| if let (true, Event::State(s)) = (i == id, e) { Some(s.clone()) } else { None }).collect()
    }
    pub fn saved(&self, id: &str) -> Vec<u64> {
        let all = self.events.lock().unwrap();
        all.iter().filter_map(|(i, e)| if let (true, Event::Saved(s)) = (i == id, e) { Some(s.n) } else { None }).collect()
    }
    /// The prompts that began a turn.
    pub async fn prompts(&self, id: &str) -> Vec<String> {
        let text = |i: Item| match i {
            Item::User { parts, .. } => Some(parts.iter().map(|p| if let Part::Text { text } = p { text.as_str() } else { "" }).collect::<String>()),
            _ => None,
        };
        self.items(id).await.into_iter().filter_map(text).collect()
    }
}

pub fn settings() -> Settings {
    Settings::new("m", "Help.")
}
/// Waits until this is true.
#[track_caller]
pub fn until(f: impl Fn() -> bool) -> impl Future<Output = ()> {
    let at = std::panic::Location::caller();
    async move {
        for _ in 0..2000 {
            if f() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        panic!("It never happened: {at}");
    }
}
pub async fn a_moment() {
    tokio::time::sleep(Duration::from_millis(50)).await;
}
pub fn idle(a: &Agent) -> bool {
    a.turn().is_none()
}
pub fn failed_with(end: Option<End>) -> String {
    match end {
        Some(End::Failed { code, .. }) => code,
        other => panic!("It did not fail: {other:?}"),
    }
}
pub fn say_call(id: &str, name: &str, input: Value) -> Say {
    Say::nothing().call(id, name, input)
}
