//! A worker with sessions in a folder of its own, the odd agent, and a provider on this computer for our own agent.
#![allow(dead_code)]
use agent_core::Checked;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio_util::sync::CancellationToken;
use twodb_worker::sessions::*;
use worker_api::{WorkerError as E, *};

pub const PATIENCE: Duration = Duration::from_secs(40);

/// Cargo builds the examples of a crate with its tests.
pub fn program(name: &str) -> PathBuf {
    // Not next to this test: since Rust 1.101 each of them is in a folder of its own.
    let p = Path::new(env!("CARGO_BIN_EXE_twodb-worker")).parent().unwrap().join("examples").join(name);
    assert!(p.exists(), "{} is not built", p.display());
    p
}
pub async fn soon<T>(what: &str, f: impl Future<Output = T>) -> T {
    tokio::time::timeout(PATIENCE, f).await.unwrap_or_else(|_| panic!("too slow: {what}"))
}

#[derive(Default)]
pub struct Near {
    pub log: Mutex<Vec<String>>,
    /// The condition of a command is met once this is set.
    pub met: Mutex<Option<String>>,
    pub job: tokio::sync::Notify,
    pub given: Mutex<Given>,
}
#[async_trait::async_trait]
impl Around for Near {
    async fn command(&self, _: &str, _: &str, command: &str, _: CancellationToken) -> Option<Checked> {
        self.log.lock().unwrap().push(format!("command {command}"));
        self.met.lock().unwrap().clone().map(|output| Checked { output })
    }
    async fn job(&self, _: &str, _: &str, _: CancellationToken) -> Option<Checked> {
        self.job.notified().await;
        Some(Checked { output: "job done".into() })
    }
    async fn lines(&self, _: &str, path: &str, (a, b): (u32, u32)) -> Result<String, E> {
        Ok(format!("lines {a} to {b} of {path}"))
    }
    async fn before_message(&self, session: &str, _: &str) {
        self.log.lock().unwrap().push(format!("before {session}"));
    }
    async fn files_used(&self, _: &str, _: &str, files: &[String]) {
        self.log.lock().unwrap().push(format!("used {}", files.join(",")));
    }
    async fn session_over(&self, session: &str, deleted: bool) {
        self.log.lock().unwrap().push(format!("over {session} {deleted}"));
    }
    async fn given(&self, _: &str, _: &str, _: &str) -> Given {
        self.given.lock().unwrap().clone()
    }
}

pub struct World {
    pub path: PathBuf,
    pub near: Arc<Near>,
    pub settings: Settings,
    _temp: Option<tempfile::TempDir>,
}
impl World {
    /// `can`: see the odd agent.
    pub fn new(can: &str) -> World {
        let temp = tempfile::tempdir().unwrap();
        let mut w = World::at(temp.path().canonicalize().unwrap(), can);
        w._temp = Some(temp);
        w
    }
    pub fn at(path: PathBuf, can: &str) -> World {
        std::fs::create_dir_all(path.join("work")).unwrap();
        let env = HashMap::from([("ODD".to_owned(), can.to_owned()), ("ODD_DATA".to_owned(), path.to_str().unwrap().to_owned())]);
        let odd = AgentSettings { id: "odd".into(), name: "Odd".into(), command: program("odd-agent").to_str().unwrap().into(), env, ..Default::default() };
        World { near: Arc::default(), settings: Settings { agents: vec![odd], commands: true, ..Default::default() }, path, _temp: None }
    }
    pub fn provider(mut self, address: &str) -> World {
        self.settings.decode = json!({ "address": format!("{address}/v1"), "key": "sk-secret", "model": "m" }).as_object().unwrap().clone();
        self
    }
    pub fn folder(&self) -> String {
        self.path.join("work").to_str().unwrap().into()
    }
    pub async fn open(&self) -> Sessions {
        let s = Start { data: self.path.join("sessions"), decode: program("decode-acp"), settings: self.settings.clone(), around: self.near.clone() };
        soon("open", Sessions::open(s)).await.unwrap()
    }
    /// What the odd agent got.
    pub fn got(&self, method: &str) -> Vec<Value> {
        let all = std::fs::read_to_string(self.path.join("got")).unwrap_or_default();
        all.lines().map(|l| serde_json::from_str::<Value>(l).unwrap()).filter(|m| m["method"] == method).collect()
    }
    pub fn texts(&self) -> Vec<String> {
        let text = |m: &Value| m["params"]["prompt"].as_array().unwrap().iter().map(|b| b["text"].as_str().unwrap_or("?").to_owned()).collect();
        self.got("session/prompt").iter().map(text).collect()
    }
    pub fn touch(&self, name: &str) {
        std::fs::write(self.path.join(name), "").unwrap();
    }
}

pub async fn create(s: &Sessions, w: &World, agent: &str) -> String {
    s.create(CreateSession { agent: agent.into(), folder: w.folder(), options: vec![], space: None }).await.unwrap().id
}
pub async fn say(s: &Sessions, id: &str, text: &str) -> SessionInfo {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    say_as(s, id, &format!("p{}-{n}", std::process::id()), text).await
}
pub async fn say_as(s: &Sessions, id: &str, prompt: &str, text: &str) -> SessionInfo {
    let parts = vec![PromptPart::Text { text: text.into() }];
    s.prompt(Prompt { session: id.into(), id: prompt.into(), parts }, None).await.unwrap()
}
#[track_caller]
pub fn until(s: &Sessions, id: &str, what: &str, f: impl Fn(&SessionInfo) -> bool) -> impl Future<Output = SessionInfo> {
    let (s, id, what, at) = (s.clone(), id.to_owned(), what.to_owned(), std::panic::Location::caller());
    async move {
        let end = tokio::time::Instant::now() + PATIENCE;
        loop {
            let i = s.info(&id).unwrap();
            if f(&i) {
                return i;
            }
            assert!(tokio::time::Instant::now() < end, "too slow at {at}: {what}, it is {i:?}\n{:#?}", log(&s, &id).await);
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }
}
pub async fn is(s: &Sessions, id: &str, status: Status) -> SessionInfo {
    until(s, id, &format!("{status:?}"), move |i| i.status == status).await
}
/// All of it. Checks the numbers.
pub async fn entries(s: &Sessions, id: &str) -> Vec<LogEntry> {
    let mut o = s.open_session(OpenSession { session: id.into(), after: 0, most: None }).await.unwrap();
    let mut all = vec![];
    loop {
        match soon("log", o.next()).await.unwrap().unwrap() {
            OpenPiece::Log { entries, .. } => all.extend(entries),
            OpenPiece::Ready => break,
            _ => {}
        }
    }
    assert!(all.iter().map(|e| e.n).eq(1..=all.len() as u64), "a gap: {all:?}");
    all
}
pub async fn log(s: &Sessions, id: &str) -> Vec<LogItem> {
    entries(s, id).await.into_iter().map(|e| e.item).collect()
}
/// Short, for comparing.
pub fn short(all: &[LogItem]) -> Vec<String> {
    let parts = |p: &[PromptPart]| p.iter().map(|p| if let PromptPart::Text { text } = p { text.clone() } else { "+".into() }).collect::<String>();
    let one = |i: &LogItem| match i {
        LogItem::User { parts: p, from } => match from {
            Sender::Person { .. } => format!("user {}", parts(p)),
            Sender::Poke { .. } => format!("poke {}", parts(p)),
            Sender::Parent => format!("task {}", parts(p)),
        },
        LogItem::Text { text, .. } => format!("text {text}"),
        LogItem::Thinking { text, .. } => format!("thinking {text}"),
        LogItem::Tool(t) => format!("tool {} {:?}", t.title, t.state),
        LogItem::Question(q) => format!("question {}", q.text),
        LogItem::Answered { by, .. } => format!("answered {}", by.as_deref().unwrap_or("-")),
        LogItem::Note { text, .. } => format!("note {text}"),
        LogItem::End { status, why } => format!("end {status:?}{}", why.as_ref().map(|w| format!(" {w}")).unwrap_or_default()),
        LogItem::Child { title, .. } => format!("child {title}"),
        LogItem::Plan { steps } => format!("plan {}", steps.len()),
        o => format!("{o:?}"),
    };
    all.iter().map(one).collect()
}
pub async fn told(s: &Sessions, id: &str) -> Vec<String> {
    short(&log(s, id).await)
}

/// The API of OpenAI. `think` gets the messages and gives text or a call: name, input.
pub enum Say {
    Text(String),
    Call(String, &'static str, Value),
    /// Some text, and then the connection breaks.
    Break(&'static str),
    /// Nothing more comes.
    Hang(&'static str),
}
pub struct Provider {
    pub address: String,
    pub seen: Arc<Mutex<Vec<Value>>>,
}
pub fn provider(think: impl Fn(&[Value]) -> Vec<Say> + Send + Sync + 'static) -> Provider {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", l.local_addr().unwrap());
    let (seen, think) = (Arc::<Mutex<Vec<Value>>>::default(), Arc::new(think));
    let all = seen.clone();
    std::thread::spawn(move || {
        for c in l.incoming().flatten() {
            let (all, think) = (all.clone(), think.clone());
            std::thread::spawn(move || drop(serve(c, &all, &*think)));
        }
    });
    Provider { address, seen }
}
fn serve(mut s: TcpStream, all: &Mutex<Vec<Value>>, think: &(dyn Fn(&[Value]) -> Vec<Say> + Send + Sync)) -> std::io::Result<()> {
    let mut r = BufReader::new(s.try_clone()?);
    let (mut first, mut line, mut size) = (String::new(), String::new(), 0);
    r.read_line(&mut first)?;
    while r.read_line(&mut line)? > 2 {
        if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
            size = n.trim().parse().unwrap();
        }
        line.clear();
    }
    let mut body = vec![0; size];
    r.read_exact(&mut body)?;
    if first.starts_with("GET /v1/quotas") {
        // Only of this model something is known.
        let left = json!({ "connection": "one", "quotas": [{ "name": "Week", "unit": "percent", "used": 42.0, "limit": 100.0, "left": 58.0, "resets": 9 }], "checked": 5, "problem": null }).to_string();
        let (status, left) = if first.contains("?model=m ") { ("200 OK", left) } else { ("404 Not Found", "{}".into()) };
        return write!(s, "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{left}", left.len());
    }
    if first.starts_with("GET") {
        let models = json!({ "data": [{ "id": "m", "context_window": 200_000, "thinking": true }, { "id": "other" }] }).to_string();
        return write!(s, "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{models}", models.len());
    }
    let q: Value = serde_json::from_slice(&body)?;
    all.lock().unwrap().push(q.clone());
    let said = think(q["messages"].as_array().unwrap());
    write!(s, "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n")?;
    let mut send = |delta: Value, finish: Value| write!(s, "data: {}\n\n", json!({ "choices": [{ "index": 0, "delta": delta, "finish_reason": finish }] }));
    let mut calls = 0;
    for w in said {
        match w {
            Say::Text(t) => send(json!({ "content": t }), Value::Null)?,
            Say::Call(id, name, input) => {
                send(json!({ "tool_calls": [{ "index": calls, "id": id, "function": { "name": name, "arguments": input.to_string() } }] }), Value::Null)?;
                calls += 1;
            }
            Say::Break(t) => return send(json!({ "content": t }), Value::Null),
            Say::Hang(t) => {
                send(json!({ "content": t }), Value::Null)?;
                std::thread::sleep(PATIENCE);
                return Ok(());
            }
        }
    }
    send(json!({}), if calls > 0 { "tool_calls" } else { "stop" }.into())?;
    write!(s, "data: {}\n\ndata: [DONE]\n\n", json!({ "choices": [], "usage": { "prompt_tokens": 10, "completion_tokens": 5 } }))
}
/// The text of the last message. Of several parts, the last one.
pub fn last(m: &[Value]) -> &str {
    let c = &m.last().unwrap()["content"];
    c.as_str().or_else(|| c.as_array()?.last()?["text"].as_str()).unwrap_or_default()
}
pub fn exists(p: &Path) -> bool {
    std::fs::metadata(p).is_ok()
}

/// Everything that runs on this machine, with its arguments.
pub fn all_programs() -> Vec<(i32, String)> {
    let o = std::process::Command::new("ps").args(["-axwwo", "pid=,command="]).output().unwrap();
    let text = String::from_utf8_lossy(&o.stdout).into_owned();
    text.lines().filter_map(|l| l.trim_start().split_once(' ')).filter_map(|(p, c)| Some((p.parse().ok()?, c.to_string()))).collect()
}
