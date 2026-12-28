//! A host, tools and two kinds of clients: one made with the crate of the protocol, and one that writes lines.
use agent_acp::{Acp, AcpBuilder, Command, Host, ModelChoice, Opened, Opening};
use agent_client_protocol::v1::ConnectionTo;
use agent_client_protocol::v1::schema::*;
use agent_client_protocol::{Agent, Client, JsonRpcNotification, JsonRpcRequest, on_receive_notification, on_receive_request};
use agent_core::testing::{ManualClock, Script};
use agent_core::{Error, MemoryStore, Output, Settings, Store, Tool, ToolCx, ToolInfo};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::future::Future;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream, ReadHalf, WriteHalf};
use tokio::sync::{Notify, oneshot};
use tokio::task::JoinHandle;
use tokio_util::compat::{TokioAsyncReadCompatExt, TokioAsyncWriteCompatExt};

pub const START: i64 = 1_750_000_000_000;

pub async fn soon<T>(what: &str, f: impl Future<Output = T>) -> T {
    tokio::time::timeout(Duration::from_secs(20), f).await.unwrap_or_else(|_| panic!("too slow: {what}"))
}
pub async fn until(what: &str, mut f: impl FnMut() -> bool) {
    soon(what, async {
        while !f() {
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
    })
    .await
}

/// Does what its input says.
#[derive(Clone)]
pub struct Probe {
    pub name: &'static str,
    pub open: Arc<Notify>,
    pub log: Arc<Mutex<Vec<String>>>,
}
#[async_trait]
impl Tool for Probe {
    fn info(&self) -> ToolInfo {
        ToolInfo { name: self.name.into(), description: "For tests.".into(), input: json!({ "type": "object" }) }
    }
    fn reads_only(&self) -> bool {
        self.name == "read"
    }
    async fn run(&self, cx: ToolCx, input: Value) -> Output {
        self.log.lock().unwrap().push(cx.call.clone());
        match input["do"].as_str().unwrap_or_default() {
            "fail" => return Output::failed("It failed."),
            "talk" => (0..3).for_each(|i| (cx.progress)(format!("line {i}\n"))),
            "diff" => {
                let diff = "--- a.txt\n+++ a.txt\n@@ -1 +1 @@\n-old\n+new\n";
                return Output { show: Some(json!({ "type": "diff", "path": "a.txt", "diff": diff, "cut": false })), ..Output::text("Changed.") };
            }
            "wait" => {
                (cx.progress)("waiting\n".into());
                tokio::select! {
                    _ = self.open.notified() => {}
                    _ = cx.cancel.cancelled() => return Output::failed("Cancelled."),
                }
            }
            _ => {}
        }
        Output::text(format!("ok {}", cx.call))
    }
}

pub struct TestHost {
    pub settings: Mutex<Settings>,
    pub log: Mutex<Vec<String>>,
    pub openings: Mutex<Vec<Opening>>,
    pub refuse: Mutex<Option<String>>,
    pub notes: Mutex<Vec<String>>,
    pub models: Mutex<Vec<ModelChoice>>,
}
#[async_trait]
impl Host for TestHost {
    async fn open(&self, o: &Opening) -> agent_core::Result<Opened> {
        self.log.lock().unwrap().push(format!("open {}", o.session));
        self.openings.lock().unwrap().push(o.clone());
        if let Some(why) = self.refuse.lock().unwrap().clone() {
            return Err(Error::new("host.refused", why));
        }
        let review = Command { name: "review".into(), description: "Reviews".into(), hint: Some("file".into()), prompt: "Review $1 well.".into() };
        // The name of one that is there already.
        let compact = Command { name: "compact".into(), description: "Other".into(), hint: None, prompt: "x".into() };
        Ok(Opened { settings: self.settings.lock().unwrap().clone(), commands: vec![review, compact], notes: self.notes.lock().unwrap().clone() })
    }
    async fn close(&self, session: &str) {
        self.log.lock().unwrap().push(format!("close {session}"));
    }
    async fn deleted(&self, session: &str) {
        self.log.lock().unwrap().push(format!("deleted {session}"));
    }
    async fn models(&self) -> Vec<ModelChoice> {
        self.models.lock().unwrap().clone()
    }
    async fn quota(&self, model: &str) -> agent_core::Result<Option<agent_core::Quota>> {
        match model {
            "m1" => Ok(Some(agent_core::Quota { account: "acc".into(), ..Default::default() })),
            "bad" => Err(Error::new("model.quota", "The provider is down.")),
            _ => Ok(None),
        }
    }
}

pub struct Rig {
    pub acp: Acp,
    pub store: Arc<dyn Store>,
    pub model: Arc<Script>,
    pub host: Arc<TestHost>,
    pub clock: Arc<ManualClock>,
    pub tool: Probe,
}
impl Rig {
    pub fn new(model: Arc<Script>) -> Self {
        Rig::with(model, Arc::new(MemoryStore::new()), |b| b)
    }
    pub fn with(model: Arc<Script>, store: Arc<dyn Store>, f: impl FnOnce(AcpBuilder) -> AcpBuilder) -> Self {
        let tool = Probe { name: "shell", open: Arc::default(), log: Arc::default() };
        let settings = Settings::new("m1", "Be good.").tool(tool.clone()).tool(Probe { name: "read", ..tool.clone() });
        let choice = |id: &str| ModelChoice { id: id.into(), name: id.to_uppercase(), ..Default::default() };
        let host = Arc::new(TestHost {
            settings: Mutex::new(settings),
            log: Mutex::default(),
            openings: Mutex::default(),
            refuse: Mutex::default(),
            notes: Mutex::default(),
            models: Mutex::new(vec![choice("m1"), choice("m2")]),
        });
        let clock = ManualClock::new(START);
        let acp = f(Acp::builder(store.clone(), model.clone(), host.clone()).clock(clock.clone()).name("test", "1.2.3")).build();
        Rig { acp, store, model, host, clock, tool }
    }
    /// The program is started again with the same store.
    pub fn again(&self, model: Arc<Script>) -> Self {
        Rig::with(model, self.store.clone(), |b| b)
    }
    pub fn log(&self) -> Vec<String> {
        self.host.log.lock().unwrap().clone()
    }
    /// Its input and output, and the task that serves it.
    pub fn pipe(&self, size: usize) -> (DuplexStream, JoinHandle<agent_core::Result<()>>) {
        let (mine, theirs) = tokio::io::duplex(size);
        let (r, w) = tokio::io::split(theirs);
        let acp = self.acp.clone();
        (mine, tokio::spawn(async move { acp.serve(r, w).await }))
    }
    pub async fn client(&self) -> Tester {
        self.client_with(all_of_it()).await
    }
    pub async fn client_with(&self, can: ClientCapabilities) -> Tester {
        let t = self.connect();
        t.ask(InitializeRequest::new(1.into()).client_capabilities(can)).await.unwrap();
        t
    }
    pub fn connect(&self) -> Tester {
        let (pipe, served) = self.pipe(64 * 1024);
        let (r, w) = tokio::io::split(pipe);
        let shared = Arc::new(Shared::default());
        let (tell, told) = std::sync::mpsc::channel();
        let (end, ends) = oneshot::channel::<()>();
        let (a, b, c, d) = (shared.clone(), shared.clone(), shared.clone(), shared.clone());
        let run = async move {
            Client
                .v1()
                .on_receive_notification(async move |n: SessionNotification, _| {
                    a.push("update", json!(n));
                    Ok(())
                }, on_receive_notification!())
                .on_receive_notification(async move |n: TurnNote, _| {
                    b.push("turn", json!(n));
                    Ok(())
                }, on_receive_notification!())
                .on_receive_notification(async move |n: PokesNote, _| {
                    c.push("pokes", json!(n));
                    Ok(())
                }, on_receive_notification!())
                .on_receive_request(async move |r: CreateElicitationRequest, to, _: ConnectionTo<Agent>| {
                    d.push("form", json!(r));
                    let answer = d.answers.lock().unwrap().pop_front();
                    match answer {
                        Some(Some(a)) => to.respond(CreateElicitationResponse::new(a))?,
                        Some(None) => to.respond_with_error(agent_client_protocol::Error::method_not_found())?,
                        None => {
                            let (d, cancelled) = (d.clone(), to.cancellation());
                            tokio::spawn(async move {
                                cancelled.cancelled().await;
                                d.push("form taken back", Value::Null);
                                drop(to.respond_with_error(agent_client_protocol::Error::request_cancelled()));
                            });
                        }
                    }
                    Ok(())
                }, on_receive_request!())
                .connect_with(agent_client_protocol::ByteStreams::new(w.compat_write(), r.compat()), async move |cx| {
                    tell.send(cx).unwrap();
                    let _ = ends.await;
                    Ok(())
                })
                .await
        };
        let task = tokio::spawn(async move { drop(run.await) });
        let cx = tokio::task::block_in_place(|| told.recv_timeout(Duration::from_secs(10)).unwrap());
        Tester { cx, shared, end: Some(end), served, task }
    }
}

pub fn all_of_it() -> ClientCapabilities {
    let session = ClientSessionCapabilities::new().compaction(CompactionCapabilities::new()).notices(NoticeCapabilities::new());
    ClientCapabilities::new().session(session).subagents(SubagentCapabilities::new()).elicitation(ElicitationCapabilities::new().form(ElicitationFormCapabilities::new()))
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonRpcNotification)]
#[notification(method = "_io.twodb/turn")]
struct TurnNote(Value);
#[derive(Debug, Clone, Serialize, Deserialize, JsonRpcNotification)]
#[notification(method = "_io.twodb/pokes")]
struct PokesNote(Value);
#[derive(Debug, Clone, Serialize, Deserialize, JsonRpcRequest)]
#[request(method = "_io.twodb/poke", response = Value)]
pub struct Poke(pub Value);
#[derive(Debug, Clone, Serialize, Deserialize, JsonRpcRequest)]
#[request(method = "_io.twodb/wake", response = Value)]
pub struct Wake(pub Value);
#[derive(Debug, Clone, Serialize, Deserialize, JsonRpcNotification)]
#[notification(method = "_io.twodb/queue")]
pub struct Queue(pub Value);

#[derive(Default)]
pub struct Shared {
    seen: Mutex<Vec<(&'static str, Value)>>,
    /// `None`: an error. If there are none, the question waits.
    pub answers: Mutex<VecDeque<Option<ElicitationAction>>>,
}
impl Shared {
    fn push(&self, what: &'static str, v: Value) {
        self.seen.lock().unwrap().push((what, v));
    }
}
pub struct Tester {
    pub cx: ConnectionTo<Agent>,
    pub shared: Arc<Shared>,
    end: Option<oneshot::Sender<()>>,
    served: JoinHandle<agent_core::Result<()>>,
    task: JoinHandle<()>,
}
impl Tester {
    pub async fn ask<R: JsonRpcRequest>(&self, r: R) -> Result<R::Response, agent_client_protocol::Error>
    where
        R::Response: Send,
    {
        let name = r.method().to_owned();
        soon(&name, self.cx.send_request(r).block_task()).await
    }
    pub async fn new_session(&self) -> String {
        self.ask(NewSessionRequest::new("/work")).await.unwrap().session_id.0.to_string()
    }
    pub async fn load(&self, id: &str) -> LoadSessionResponse {
        self.ask(LoadSessionRequest::new(id.to_owned(), "/work")).await.unwrap()
    }
    pub async fn prompt(&self, id: &str, text: &str) -> Result<PromptResponse, agent_client_protocol::Error> {
        self.ask(PromptRequest::new(id.to_owned(), vec![text.into()])).await
    }
    /// It is sent when this returns.
    pub fn send_prompt(&self, id: &str, text: &str) -> JoinHandle<Result<PromptResponse, agent_client_protocol::Error>> {
        let sent = self.cx.send_request(PromptRequest::new(id.to_owned(), vec![text.into()])).block_task();
        tokio::spawn(async move { soon("prompt", sent).await })
    }
    pub fn cancel(&self, id: &str) {
        self.cx.send_notification(CancelNotification::new(id.to_owned())).unwrap();
    }
    pub fn answer(&self, a: Option<ElicitationAction>) {
        self.shared.answers.lock().unwrap().push_back(a);
    }
    pub fn seen(&self, what: &str) -> Vec<Value> {
        self.shared.seen.lock().unwrap().iter().filter(|(w, _)| *w == what).map(|(_, v)| v.clone()).collect()
    }
    pub fn forget(&self) {
        self.shared.seen.lock().unwrap().clear();
    }
    /// Of this session, only of this kind if it is given.
    pub fn updates(&self, id: &str, kind: &str) -> Vec<Value> {
        let all = self.seen("update").into_iter().filter(|v| v["sessionId"] == id).map(|v| v["update"].clone());
        all.filter(|u| kind.is_empty() || u["sessionUpdate"] == kind).collect()
    }
    pub fn text(&self, id: &str) -> String {
        self.updates(id, "agent_message_chunk").iter().map(|u| u["content"]["text"].as_str().unwrap()).collect()
    }
    pub fn turns(&self) -> Vec<String> {
        let one = |t: &Value| format!("{} {} {}", t["state"].as_str().unwrap(), t["why"].as_str().unwrap(), t["stopReason"].as_str().unwrap_or("-"));
        self.seen("turn").iter().map(one).collect()
    }
    /// Goes away, and waits until the other side noticed.
    pub async fn leave(mut self) {
        drop(self.end.take());
        soon("the end of the client", async { (&mut self.task).await }).await.unwrap();
        soon("the end of serving", async { (&mut self.served).await }).await.unwrap().unwrap();
    }
}

/// What a client shows in the end, without ids of messages.
pub fn shown(updates: &[Value]) -> Vec<String> {
    let mut all: Vec<(String, String)> = vec![];
    for u in updates {
        let kind = u["sessionUpdate"].as_str().unwrap();
        let (key, text) = match kind {
            "user_message_chunk" | "agent_message_chunk" | "agent_thought_chunk" => {
                (format!("{kind} {}", u["messageId"]), u["content"]["text"].as_str().unwrap_or("?").to_owned())
            }
            "tool_call" | "tool_call_update" => (format!("tool {}", u["toolCallId"]), String::new()),
            "plan" => ("plan".into(), u["entries"].to_string()),
            _ => continue,
        };
        let at = all.iter().position(|(k, _)| *k == key).unwrap_or_else(|| {
            all.push((key.clone(), "{}".into()));
            all.len() - 1
        });
        let old = &mut all[at].1;
        match kind {
            "plan" => *old = text,
            "tool_call" | "tool_call_update" => {
                let mut now: Value = serde_json::from_str(old).unwrap();
                for (k, v) in u.as_object().unwrap().iter().filter(|(k, _)| !["sessionUpdate", "_meta"].contains(&k.as_str())) {
                    now[k] = v.clone();
                }
                // What stands for "pending" is left out by one and not by the other.
                *old = now.to_string();
            }
            _ if old == "{}" => *old = text,
            _ => old.push_str(&text),
        }
    }
    all.into_iter().map(|(k, t)| format!("{} {t}", k.split('"').next().unwrap())).collect()
}

/// Writes and reads lines, as an editor does. Reads only when it is told to.
pub struct Raw {
    r: tokio::io::Lines<BufReader<ReadHalf<DuplexStream>>>,
    w: WriteHalf<DuplexStream>,
    served: JoinHandle<agent_core::Result<()>>,
}
impl Raw {
    pub fn new(rig: &Rig, size: usize) -> Self {
        let (pipe, served) = rig.pipe(size);
        let (r, w) = tokio::io::split(pipe);
        Raw { r: BufReader::new(r).lines(), w, served }
    }
    pub async fn line(&mut self, text: &str) {
        self.w.write_all(format!("{text}\n").as_bytes()).await.unwrap();
    }
    pub async fn send(&mut self, v: Value) {
        self.line(&v.to_string()).await;
    }
    pub async fn next(&mut self) -> Option<Value> {
        let line = soon("a line", self.r.next_line()).await.ok()??;
        Some(serde_json::from_str(&line).unwrap_or_else(|_| panic!("no JSON: {line}")))
    }
    /// All lines up to the reply with this id, which is the last one.
    pub async fn reply(&mut self, id: i64) -> Vec<Value> {
        let mut all = vec![];
        loop {
            let v = self.next().await.expect("it ended before the reply");
            all.push(v);
            let v = all.last().unwrap();
            if v["id"] == id && v.get("method").is_none() {
                return all;
            }
        }
    }
    /// The client ends in the middle of whatever it does.
    pub fn gone(self) -> JoinHandle<agent_core::Result<()>> {
        let Raw { r, w, served } = self;
        drop((r, w));
        served
    }
    pub async fn says_no_more(self) -> JoinHandle<agent_core::Result<()>> {
        let Raw { r, mut w, served } = self;
        w.shutdown().await.unwrap();
        // It stays open, but nobody reads.
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(30)).await;
            drop((r, w));
        });
        served
    }
    pub async fn call(&mut self, id: i64, method: &str, params: Value) -> Vec<Value> {
        self.send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })).await;
        self.reply(id).await
    }
}
