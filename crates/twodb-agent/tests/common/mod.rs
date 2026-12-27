//! A small plugin with a chat, the real TwoRouter, and a provider that is made up.
#![allow(dead_code)]
use agent_api::*;
use axum::{Router, body::Body, extract::Request, response::Response};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, LazyLock, Mutex},
    time::Duration,
};
use tokio::{sync::mpsc, task::JoinHandle};
use twodb_agent::{ChatAgent, act, look};
use twodb_kernel::{Kernel, OutsideCall, SignedIn};
use twodb_sdk::{Method, StreamMethod, WorkspaceId, prelude::*};
use tworouter_core::{Provider, Registry, Settings};

pub mod money_api {
    use twodb_contract::prelude::*;
    agent_api::chat_contract!("money", methods = [Spend], jobs = [Forget]);

    /// The usual methods work beside those of the chat.
    #[method("money.spend", public)]
    pub struct Spend {
        pub what: String,
    }
    impl Returns for Spend {
        type Output = ();
        type Error = Error;
    }
    #[job("money.forget")]
    pub struct Forget {}

    #[table(visible = "owner", owner = "user")]
    pub struct SpentRow {
        pub id: Id<SpentRow>,
        pub user: UserId,
        pub what: String,
    }
}
use money_api::*;

twodb_sdk::plugin!(Money, inline = "id = 'money'\nversion = '0.1.0'\nhosts = ['server']\nrequires = ['tworouter-api@^0.1', 'decode-api@^0.1']\ncapabilities = ['db', 'queue']\nscope.spaces = 'none'");
use decode_api;
use tworouter_api;

impl Plugin for Money {
    fn register(r: &mut Registrar<Self>) {
        r.table::<SpentRow>();
        r.method(async |cx: Cx<Money>, q: Spend| spend(cx, q.what).await);
        r.job(async |_: Cx<Money>, _: Forget| Ok::<_, Error>(()));
        twodb_agent::register(r);
    }
}
async fn spend(cx: Cx<Money>, what: String) -> Result<()> {
    let row = SpentRow { id: Id::new(), user: cx.user()?, what };
    cx.db().insert(&row).await
}

#[derive(serde::Deserialize, schemars::JsonSchema)]
struct Nothing {}
#[derive(serde::Deserialize, schemars::JsonSchema)]
struct What {
    /// In one word.
    what: String,
}
/// Of each user, so that tests do not disturb each other. `fail`: the settings cannot be read. `memory`: it has one.
pub static HOW: LazyLock<Mutex<HashMap<UserId, &'static str>>> = LazyLock::new(Mutex::default);
/// The tool `wait` returns once this is there.
pub static GO: LazyLock<Mutex<HashMap<UserId, Arc<tokio::sync::Notify>>>> = LazyLock::new(Mutex::default);
/// How often `wait` was started.
pub static WAITED: LazyLock<Mutex<HashMap<UserId, u32>>> = LazyLock::new(Mutex::default);

/// Jobs that began in this program.
pub static JOBS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

impl ChatAgent for Money {
    async fn settings(cx: Cx<Self>, _: Id<Chat>) -> Result<twodb_agent::Settings> {
        JOBS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let how = HOW.lock().unwrap().get(&cx.user()?).copied().unwrap_or_default();
        if how == "fail" {
            return Err(Error::new("money.no_model", "No model is chosen."));
        }
        let s = twodb_agent::Settings::new("fake/big", "You count money.")
            .tool(look(&cx, "find_spent", "Everything that was bought.", async |cx: Cx<Money>, _: Nothing| {
                let all = cx.db().all(SpentRow::query().order(SpentRow::ID.asc())).await?;
                Ok(all.into_iter().map(|r| r.what).collect::<Vec<_>>())
            }))
            .tool(act(&cx, "spend", "Buys something.", async |cx: Cx<Money>, q: What| spend(cx, q.what).await))
            .tool(look(&cx, "wait", "Waits.", async |cx: Cx<Money>, _: Nothing| {
                let n = GO.lock().unwrap().entry(cx.user()?).or_default().clone();
                *WAITED.lock().unwrap().entry(cx.user()?).or_default() += 1;
                n.notified().await;
                Ok("waited")
            }));
        if how == "memory" { twodb_agent::remember(&cx, "money", s).await } else { Ok(s) }
    }
    async fn commands(_: Cx<Self>) -> Result<Vec<twodb_agent::Command>> {
        Ok(vec![twodb_agent::Command { name: "month".into(), description: "What a month cost".into(), hint: Some("month".into()), prompt: "say Sum of $1".into() }])
    }
    async fn find(cx: Cx<Self>, text: String) -> Result<Found> {
        let all = cx.db().all(SpentRow::query()).await?;
        let files = all.into_iter().filter(|r| r.what.contains(&text)).map(|r| FoundFile { path: r.what, matched: vec![], outside: false, ignored: false }).collect();
        Ok(Found { files, cut: false })
    }
    fn part() -> Duration {
        Duration::from_millis(std::env::var("PART_MS").ok().and_then(|p| p.parse().ok()).unwrap_or(600_000))
    }
}

/// Everything the provider was asked.
pub static ASKED: LazyLock<Mutex<Vec<Value>>> = LazyLock::new(Mutex::default);

/// Follows what the last message says, one word per line: `say x`, `think x`, `buy x`, `list`, `ask x`, `slow x`, `fail`, `forever`, `both`, `wait`.
/// After a result it says `ok: <result>`, or goes on with the next line of the message of the user.
async fn provider(r: Request) -> Response {
    let (head, body) = r.into_parts();
    let v: Value = serde_json::from_slice(&axum::body::to_bytes(body, 1 << 24).await.unwrap()).unwrap_or_default();
    let reply = |status: u16, kind: &str, b: Body| Response::builder().status(status).header("content-type", kind).body(b).unwrap();
    if head.uri.path().ends_with("/models") {
        return reply(200, "application/json", json!({ "data": [{ "id": "big", "context_length": 100_000 }] }).to_string().into());
    }
    ASKED.lock().unwrap().push(v.clone());
    let all = v["messages"].as_array().unwrap();
    let from = all.iter().rposition(|m| m["role"] == "user").unwrap();
    let content = &all[from]["content"];
    let text = content.as_str().map(String::from).unwrap_or_else(|| content.as_array().unwrap().iter().rev().find_map(|p| p["text"].as_str()).unwrap().into());
    // A saved prompt has a line above it.
    let text = text.rsplit("]\n\n").next().unwrap();
    let rounds = all[from..].iter().filter(|m| m["role"] == "assistant").count();
    let lines: Vec<&str> = text.lines().filter(|l| !l.is_empty()).collect();
    let without_end = match lines[0] {
        "forever" => "list",
        "count" => "count",
        _ => "last",
    };
    let line = lines.get(rounds).copied().unwrap_or(without_end);
    let (word, rest) = line.split_once(' ').unwrap_or((line, ""));
    let piece = |delta: Value| format!("data: {}\n\n", json!({ "choices": [{ "index": 0, "delta": delta }] }));
    let call = |i: usize, name: &str, args: Value| piece(json!({ "tool_calls": [{ "index": i, "id": format!("c{from}-{rounds}-{i}"), "function": { "name": name, "arguments": args.to_string() } }] }));
    let end = "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":1000,\"completion_tokens\":100}}\n\ndata: [DONE]\n\n";
    let said = match word {
        "say" => piece(json!({ "content": rest })),
        "think" => piece(json!({ "reasoning_content": rest })) + &piece(json!({ "content": "Thought." })),
        "buy" => piece(json!({ "content": "I buy it." })) + &call(0, "spend", json!({ "what": rest })),
        "list" | "forever" => call(0, "find_spent", json!({})),
        // Never the same twice, so only the number of rounds ends it.
        "count" => call(0, "find_spent", json!({ "n": rounds })),
        "wait" => call(0, "wait", json!({})),
        "both" => call(0, "find_spent", json!({})) + &call(1, "spend", json!({ "what": "both" })) + &call(2, "nothing_like_this", json!({})),
        "wrong" => call(0, "spend", json!({ "who": 1 })),
        "ask" => call(0, "ask_user", json!({ "questions": [{ "question": rest, "options": ["yes", "no"] }] })),
        "remember" => call(0, "save_memory", json!({ "level": "agent", "title": rest, "text": "It is so." })),
        "fail" => return reply(400, "application/json", json!({ "error": { "message": "I do not like this." } }).to_string().into()),
        "slow" => {
            let rest = rest.to_string();
            let steps = futures_util::stream::unfold(0, move |i| {
                let p = piece(json!({ "content": format!("{rest}{i} ") }));
                async move {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                    (i < 500).then(|| (Ok::<_, std::io::Error>(p), i + 1))
                }
            });
            return reply(200, "text/event-stream", Body::from_stream(steps));
        }
        _ => {
            let last = all.last().unwrap();
            piece(json!({ "content": format!("ok: {}", if last["role"] == "tool" { last["content"].as_str().unwrap() } else { "nothing" }) }))
        }
    };
    reply(200, "text/event-stream", (said + end).into())
}

/// One for all tests, because the registry can only be set once.
pub static FAKE: LazyLock<()> = LazyLock::new(|| {
    let (to, from) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
            let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            to.send(l.local_addr().unwrap()).unwrap();
            axum::serve(l, Router::new().fallback(provider)).await.unwrap();
        })
    });
    let url = Box::leak(format!("http://{}", from.recv().unwrap()).into_boxed_str());
    tworouter::use_registry(Registry::standard(&Settings::default()).with(Provider::new("fake", "Fake", url).models_dev(None)));
});
pub fn plugins(k: twodb_kernel::Builder<twodb_sdk::host::Server>) -> twodb_kernel::Builder<twodb_sdk::host::Server> {
    LazyLock::force(&FAKE);
    k.private_hosts(vec!["127.0.0.1".into()]).plugin::<tworouter::TwoRouter>().plugin::<decode::Decode>().plugin::<Money>()
}

/// An app of one user.
#[derive(Clone)]
pub struct App {
    pub kernel: Kernel,
    pub workspace: WorkspaceId,
    pub user: UserId,
}
pub struct Window {
    pub from: mpsc::Receiver<OpenPiece>,
    pub work: JoinHandle<Result<()>>,
}
impl App {
    fn outside(&self, method: &'static str, params: Value) -> OutsideCall<'static> {
        OutsideCall { signed_in: SignedIn::User(self.user), workspace: self.workspace, spaces: vec![], method, params }
    }
    pub async fn call<M: Method>(&self, q: M) -> Result<M::Output> {
        self.kernel.call_from_outside(self.outside(M::NAME, serde_json::to_value(q).unwrap())).await.map(|v| serde_json::from_value(v).unwrap())
    }
    pub fn stream<M: StreamMethod>(&self, q: M) -> (mpsc::Receiver<M::Item>, JoinHandle<Result<()>>) {
        let (to, mut from) = mpsc::channel(1);
        let (put, get) = mpsc::channel(1);
        let (kernel, call) = (self.kernel.clone(), self.outside(M::NAME, serde_json::to_value(q).unwrap()));
        let work = tokio::spawn(async move { kernel.stream_from_outside(call, to).await });
        tokio::spawn(async move {
            while let Some(v) = from.recv().await {
                if put.send(serde_json::from_value(v).unwrap()).await.is_err() {
                    return;
                }
            }
        });
        (get, work)
    }
    pub async fn connect(&self) {
        let c = tworouter_api::CreateConnection { name: "fake".into(), provider: "fake".into(), base_url: None, fields: [("api_key".to_string(), "k".to_string())].into(), default_model: None };
        self.call(c).await.unwrap();
    }
    /// If there is one from an earlier program, it is replaced.
    pub async fn connect_again(&self) {
        for c in self.call(tworouter_api::ListConnections {}).await.unwrap() {
            self.call(tworouter_api::DeleteConnection { id: c.id }).await.unwrap();
        }
        self.connect().await;
    }
    pub async fn chat(&self) -> Id<Chat> {
        self.call(CreateChat { id: Id::new() }).await.unwrap().id
    }
    pub async fn say_as(&self, id: Id<Chat>, message: &str, text: &str) -> Result<ChatInfo> {
        self.call(PromptChat { id, message: message.into(), parts: vec![PromptPart::Text { text: text.into() }] }).await
    }
    pub async fn say(&self, id: Id<Chat>, text: &str) -> ChatInfo {
        self.say_as(id, &Id::<Chat>::new().to_string(), text).await.unwrap()
    }
    pub async fn info(&self, id: Id<Chat>) -> ChatInfo {
        self.call(ListChats {}).await.unwrap().into_iter().find(|c| c.id == id).unwrap()
    }
    pub async fn until(&self, id: Id<Chat>, what: &str, good: impl Fn(&ChatInfo) -> bool) -> ChatInfo {
        for _ in 0..1500 {
            let c = self.info(id).await;
            if good(&c) {
                return c;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("{what} does not happen: {:#?}\n{:#?}", self.info(id).await, self.told(id).await);
    }
    pub async fn rests(&self, id: Id<Chat>) -> ChatInfo {
        self.until(id, "it rests", |c| !matches!(c.status, Status::Working | Status::New)).await
    }
    pub fn open(&self, id: Id<Chat>, after: u64, most: Option<u32>) -> Window {
        let (from, work) = self.stream(OpenChat { id, after, most });
        Window { from, work }
    }
    pub async fn log(&self, id: Id<Chat>, after: u64) -> Vec<LogEntry> {
        self.open(id, after, None).ready().await
    }
    /// The log in short.
    pub async fn told(&self, id: Id<Chat>) -> Vec<String> {
        self.log(id, 0).await.iter().map(|e| short(&e.item)).collect()
    }
    pub async fn spent(&self) -> Vec<String> {
        self.call(FindForChat { text: String::new() }).await.unwrap().files.into_iter().map(|f| f.path).collect()
    }
}
impl Window {
    pub async fn next(&mut self) -> OpenPiece {
        tokio::time::timeout(Duration::from_secs(20), self.from.recv()).await.expect("nothing comes").expect("it is over")
    }
    pub async fn ready(&mut self) -> Vec<LogEntry> {
        let mut all = vec![];
        loop {
            match self.next().await {
                OpenPiece::Log { entries, .. } => all.extend(entries),
                OpenPiece::Ready => return all,
                _ => {}
            }
        }
    }
}
pub fn short(i: &LogItem) -> String {
    let words = |p: &[PromptPart]| p.iter().map(|p| if let PromptPart::Text { text } = p { &**text } else { "?" }).collect::<String>();
    match i {
        LogItem::User { parts, .. } => format!("user {}", words(parts)),
        LogItem::Text { text, .. } => format!("text {text}"),
        LogItem::Thinking { text, .. } => format!("thinking {text}"),
        LogItem::Tool(t) => {
            let out: String = t.content.iter().map(|c| if let ToolContent::Text { text } = c { format!(" {text}") } else { " ?".into() }).collect();
            format!("{} {:?}{out}", t.title, t.state)
        }
        LogItem::Question(q) => format!("question {}", q.text),
        LogItem::Answered { answers, .. } => format!("answered {}", answers.iter().map(|a| format!("{}{}", a.chosen.join(","), a.own)).collect::<Vec<_>>().join(";")),
        LogItem::End { status, why } => format!("end {status:?}{}", why.as_ref().map(|w| format!(" {w}")).unwrap_or_default()),
        i => format!("{i:?}"),
    }
}
