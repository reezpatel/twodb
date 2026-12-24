//! For tests of everything that uses this crate: a model that follows a script, and a clock that is set by hand.
//!
//! ```
//! # use agent_core::{Message, Model, ModelRequest, Part, testing::{Say, Script}};
//! # tokio::runtime::Builder::new_current_thread().build().unwrap().block_on(async {
//! let model = Script::new([Say::text("I look.").call("c1", "read", serde_json::json!({ "path": "a.txt" })), Say::text("Done.")]);
//! # let messages = vec![Message::User(vec![Part::Text { text: "Go".into() }])];
//! # let r = ModelRequest { session: "s".into(), model: "m".into(), system: "".into(), messages, tools: [].into(), effort: None, max_output: None };
//! model.stream(r).await.unwrap();
//! assert_eq!(model.requests().len(), 1);
//! assert_eq!(model.left(), 1);
//! # });
//! ```
use crate::{Clock, Finish, Message, Model, ModelError, ModelEvent, ModelInfo, ModelRequest, ModelStream, Part, Usage};
use async_trait::async_trait;
use futures_util::{StreamExt, stream};
use serde_json::{Map, Value};
use std::{collections::{HashSet, VecDeque}, sync::{Arc, Mutex, MutexGuard, atomic::{AtomicUsize, Ordering}}};
use tokio::sync::{Notify, watch};

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// One prepared reply. It ends with the right `Finish`, unless something else is said.
#[derive(Clone, Default)]
pub struct Say {
    refused: Option<ModelError>,
    steps: Vec<Step>,
    calls: usize,
    over: bool,
}
#[derive(Clone)]
enum Step {
    Event(ModelEvent),
    Fail(ModelError),
    Wait(Arc<Notify>),
    Hang,
}
impl Say {
    /// An empty reply, to build on.
    pub fn nothing() -> Self {
        Say::default()
    }
    pub fn text(text: impl Into<String>) -> Self {
        Say::nothing().and(ModelEvent::Text(text.into()))
    }
    /// There is no reply at all, only this error.
    pub fn error(e: ModelError) -> Self {
        Say { refused: Some(e), ..Say::default() }
    }
    /// Any further event.
    pub fn and(mut self, e: ModelEvent) -> Self {
        self.over |= matches!(e, ModelEvent::Finish(_));
        self.steps.push(Step::Event(e));
        self
    }
    pub fn thinking(self, text: impl Into<String>) -> Self {
        self.and(ModelEvent::Thinking(text.into()))
    }
    pub fn call(self, id: &str, name: &str, input: Value) -> Self {
        self.raw_call(id, name, &input.to_string())
    }
    /// With an input that may be wrong JSON. It comes in two pieces.
    pub fn raw_call(mut self, id: &str, name: &str, input: &str) -> Self {
        let index = self.calls;
        self.calls += 1;
        let half = input.char_indices().nth(input.chars().count() / 2).map_or(0, |(at, _)| at);
        let (a, b) = input.split_at(half);
        let me = self.and(ModelEvent::Call { index, id: id.into(), name: name.into(), more: Map::new() });
        me.and(ModelEvent::Input { index, text: a.into() }).and(ModelEvent::Input { index, text: b.into() })
    }
    pub fn more(self, more: Map<String, Value>) -> Self {
        self.and(ModelEvent::More(more))
    }
    pub fn usage(self, input: u64, output: u64) -> Self {
        self.and(ModelEvent::Usage(Usage { input: Some(input), cached: None, output: Some(output) }))
    }
    pub fn finish(self, f: Finish) -> Self {
        self.and(ModelEvent::Finish(f))
    }
    /// The next event comes only once `n` is notified.
    pub fn wait_for(mut self, n: &Arc<Notify>) -> Self {
        self.steps.push(Step::Wait(n.clone()));
        self
    }
    /// The error comes after what was said so far.
    pub fn then_error(self, e: ModelError) -> Self {
        self.last(Some(Step::Fail(e)))
    }
    /// The stream ends without `Finish`.
    pub fn breaks_off(self) -> Self {
        self.last(None)
    }
    /// Nothing more comes, but the stream stays open until it is dropped.
    pub fn hangs(self) -> Self {
        self.last(Some(Step::Hang))
    }
    fn last(mut self, s: Option<Step>) -> Self {
        self.steps.extend(s);
        self.over = true;
        self
    }
}

type Answer = Box<dyn Fn(&ModelRequest) -> Say + Send + Sync>;

/// A model that gives prepared replies, one for each request, and keeps all requests.
/// It panics on a request that a provider would refuse, see [`check`], and if no reply is left.
/// Since such a panic can get lost in a task, [`Script::requests`] panics with the same text again.
#[derive(Default)]
pub struct Script {
    replies: Mutex<VecDeque<Say>>,
    answer: Option<Answer>,
    requests: Mutex<Vec<ModelRequest>>,
    wrong: Mutex<Option<String>>,
    info: Mutex<Option<ModelInfo>>,
    open: Arc<AtomicUsize>,
}
impl Script {
    pub fn new(replies: impl IntoIterator<Item = Say>) -> Arc<Self> {
        Arc::new(Script { replies: Mutex::new(replies.into_iter().collect()), ..Script::default() })
    }
    /// Works out each reply from its request, e.g. when several agents ask at the same time.
    pub fn answering(f: impl Fn(&ModelRequest) -> Say + Send + Sync + 'static) -> Arc<Self> {
        Arc::new(Script { answer: Some(Box::new(f)), ..Script::default() })
    }
    /// One more at the end.
    pub fn add(&self, s: Say) {
        lock(&self.replies).push_back(s);
    }
    /// What `info` says of every model. Nothing if never set.
    pub fn set_info(&self, i: ModelInfo) {
        *lock(&self.info) = Some(i);
    }
    pub fn requests(&self) -> Vec<ModelRequest> {
        if let Some(why) = &*lock(&self.wrong) {
            panic!("{why}");
        }
        lock(&self.requests).clone()
    }
    /// The replies nobody asked for yet.
    pub fn left(&self) -> usize {
        lock(&self.replies).len()
    }
    /// The streams that are neither read to the end nor dropped.
    pub fn open(&self) -> usize {
        self.open.load(Ordering::SeqCst)
    }
    fn fail(&self, why: String) -> ! {
        lock(&self.wrong).get_or_insert(why.clone());
        panic!("{why}")
    }
}

struct Open(Arc<AtomicUsize>);
impl Drop for Open {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

#[async_trait]
impl Model for Script {
    async fn stream(&self, r: ModelRequest) -> Result<ModelStream, ModelError> {
        let nth = {
            let mut all = lock(&self.requests);
            all.push(r.clone());
            all.len()
        };
        if let Err(why) = check(&r) {
            self.fail(format!("Request {nth} is not valid: {why}\n{:#?}", r.messages));
        }
        let next = self.answer.as_ref().map(|f| f(&r)).or_else(|| lock(&self.replies).pop_front());
        let Some(mut s) = next else { self.fail(format!("The script has no reply for request {nth}.\n{:#?}", r.messages)) };
        if let Some(e) = s.refused {
            return Err(e);
        }
        if !s.over {
            s = if s.calls > 0 { s.finish(Finish::Calls) } else { s.finish(Finish::Stop) };
        }
        self.open.fetch_add(1, Ordering::SeqCst);
        let state = (s.steps.into_iter(), Open(self.open.clone()));
        Ok(stream::unfold(state, |(mut steps, open)| async move {
            loop {
                match steps.next()? {
                    Step::Event(e) => return Some((Ok(e), (steps, open))),
                    Step::Fail(e) => return Some((Err(e), (vec![].into_iter(), open))),
                    Step::Wait(n) => n.notified().await,
                    Step::Hang => std::future::pending().await,
                }
            }
        }).boxed())
    }
    async fn info(&self, _: &str) -> Option<ModelInfo> {
        lock(&self.info).clone()
    }
}

/// Whether every provider would take this request. The error says what is wrong.
pub fn check(r: &ModelRequest) -> Result<(), String> {
    let mut names = HashSet::new();
    for t in r.tools.iter() {
        let letters = t.name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
        if t.name.is_empty() || t.name.len() > 64 || !letters || !names.insert(&t.name) || !t.input.is_object() {
            return Err(format!("the tool `{}` has a wrong name or schema, or is there twice", t.name));
        }
    }
    check_messages(&r.messages, &r.model)?;
    // Many take it as the beginning of the next reply, or refuse it.
    if matches!(r.messages.last(), Some(Message::Reply(_))) { Err("the last message is a reply".into()) } else { Ok(()) }
}
/// The part of [`check`] for the conversation.
pub fn check_messages(messages: &[Message], model: &str) -> Result<(), String> {
    match messages.first() {
        None => return Err("there are no messages".into()),
        Some(Message::User(_)) => {}
        Some(_) => return Err("it does not start with the user".into()),
    }
    let mut ids = HashSet::new();
    let mut rest = messages.iter().enumerate();
    while let Some((at, m)) = rest.next() {
        let r = match m {
            Message::User(parts) if parts.is_empty() || parts.iter().any(|p| matches!(p, Part::Text { text } if text.is_empty())) => {
                return Err(format!("message {at} is empty, or has an empty part"));
            }
            Message::User(_) => continue,
            Message::Result { call, .. } => return Err(format!("message {at}: the result of `{call}` has no call directly before it")),
            Message::Reply(r) => r,
        };
        if r.text.is_empty() && r.calls.is_empty() {
            return Err(format!("reply {at} is empty"));
        }
        if r.model != model && (!r.more.is_empty() || r.calls.iter().any(|c| !c.more.is_empty())) {
            return Err(format!("reply {at} has `more` of another model"));
        }
        for c in &r.calls {
            if c.id.is_empty() || !ids.insert(&c.id) {
                return Err(format!("reply {at} has a call without id, or its id `{}` was there before", c.id));
            }
            if !serde_json::from_str::<Value>(&c.input).is_ok_and(|v| v.is_object()) {
                return Err(format!("the input of the call `{}` is not an object: {}", c.id, c.input));
            }
            match rest.next() {
                Some((_, Message::Result { call, name, .. })) if *call == c.id && *name == c.name => {}
                other => return Err(format!("after reply {at} the result of `{}` is missing, instead there is {other:?}", c.id)),
            }
        }
    }
    Ok(())
}

/// A clock that stands still until it is moved.
pub struct ManualClock {
    now: watch::Sender<i64>,
    waiting: Mutex<Vec<i64>>,
}
impl ManualClock {
    pub fn new(now: i64) -> Arc<Self> {
        Arc::new(ManualClock { now: watch::Sender::new(now), waiting: Mutex::default() })
    }
    pub fn set(&self, now: i64) {
        self.now.send_replace(now);
    }
    pub fn advance(&self, ms: i64) {
        self.now.send_modify(|n| *n += ms);
    }
    /// The times somebody waits for right now, the first one first.
    pub fn waiting(&self) -> Vec<i64> {
        let mut all = lock(&self.waiting).clone();
        all.sort();
        all
    }
}
struct Waiting<'a>(&'a ManualClock, i64);
impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        let mut all = lock(&self.0.waiting);
        if let Some(i) = all.iter().position(|at| *at == self.1) {
            all.swap_remove(i);
        }
    }
}
#[async_trait]
impl Clock for ManualClock {
    fn now(&self) -> i64 {
        *self.now.borrow()
    }
    async fn until(&self, at: i64) {
        let mut now = self.now.subscribe();
        lock(&self.waiting).push(at);
        let _waiting = Waiting(self, at);
        // The sender lives as long as `self`.
        let _ = now.wait_for(|n| *n >= at).await;
    }
}
