//! A worker as a real program in a folder of its own, and a small app for it.
use base64::{Engine, prelude::BASE64_STANDARD};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    fs,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tempfile::TempDir;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    time::timeout_at,
};
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async,
    tungstenite::{self, Message, client::IntoClientRequest},
};

const LIMIT: Duration = Duration::from_secs(30);

/// By another program: if this one had the copy open for writing while another test starts something, that would keep it open too, and
/// Linux does not start a program that is open for writing ("Text file busy").
pub fn copy_program(from: &Path, to: &Path) {
    // Rather a link: a Mac examines each new copy when it starts first, one after the other, which takes too long for all tests together.
    if fs::hard_link(from, to).is_ok() {
        return;
    }
    assert!(Command::new("cp").args([from, to]).status().unwrap().success(), "run `cargo build -p twodb-worker --examples` first");
}

pub struct World {
    pub dir: TempDir,
    worker: Option<Child>,
    more: Vec<String>,
}
impl World {
    /// With more options. The settings can be written before `start`.
    pub fn new(options: &[&str]) -> Self {
        twodb_worker::allow_more_files();
        let dir = tempfile::tempdir().unwrap();
        for f in ["bin", "home", "project"] {
            fs::create_dir(dir.path().join(f)).unwrap();
        }
        let worker = Path::new(env!("CARGO_BIN_EXE_twodb-worker"));
        copy_program(worker, &dir.path().join("bin/twodb-worker"));
        // `cargo test --test wire` alone does not build these, or leaves old ones: `cargo build -p twodb-worker --examples` before it.
        for other in ["twodb-holder", "decode-acp"] {
            let built = worker.parent().unwrap().join("examples").join(other);
            copy_program(&built, &dir.path().join("bin").join(other));
        }
        World { dir, worker: None, more: options.iter().map(|o| o.to_string()).collect() }
    }
    /// With these options instead, from the next start on.
    pub fn with(mut self, options: &[&str]) -> Self {
        self.more = options.iter().map(|o| o.to_string()).collect();
        self
    }
    pub async fn started(options: &[&str]) -> Self {
        let mut w = World::new(options);
        w.start().await;
        w
    }
    pub fn path(&self, name: &str) -> PathBuf {
        self.dir.path().canonicalize().unwrap().join(name)
    }
    pub fn project(&self) -> String {
        self.path("project").to_str().unwrap().into()
    }
    /// Not started yet.
    pub fn command(&self, args: &[&str]) -> Command {
        let mut c = Command::new(self.path("bin/twodb-worker"));
        c.args(args).arg("--data").arg(self.path("data")).env_clear().current_dir(self.path("home"));
        c.env("PATH", std::env::var("PATH").unwrap()).env("HOME", self.path("home")).env("TWODB_SECRET", "hidden").env("SHELL", "/bin/sh").env("KEPT", "kept");
        c
    }
    pub async fn start(&mut self) {
        let c = self.command(&["serve", "--listen", "127.0.0.1:0", "--log", "debug"]);
        self.start_as(c).await;
    }
    pub async fn start_as(&mut self, mut c: Command) {
        let log = fs::OpenOptions::new().create(true).append(true).open(self.path("log")).unwrap();
        let _ = fs::remove_file(self.path("data/address"));
        self.worker = Some(c.args(&self.more).stdin(Stdio::null()).stdout(Stdio::null()).stderr(log).spawn().unwrap());
        let start = Instant::now();
        while !self.path("data/address").exists() {
            assert!(start.elapsed() < LIMIT && self.runs(), "the worker did not start: {}", self.log());
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
    pub fn runs(&mut self) -> bool {
        self.worker.as_mut().is_some_and(|w| w.try_wait().unwrap().is_none())
    }
    pub fn signal(&self, signal: &str) {
        assert!(Command::new("kill").args([signal, &self.worker.as_ref().unwrap().id().to_string()]).status().unwrap().success());
    }
    /// With a signal, such as `-TERM`. Gives the exit code.
    pub async fn stop(&mut self, signal: &str) -> Option<i32> {
        self.signal(signal);
        let mut w = self.worker.take().unwrap();
        let start = Instant::now();
        loop {
            if let Some(s) = w.try_wait().unwrap() {
                return s.code();
            }
            if start.elapsed() > LIMIT {
                w.kill().unwrap();
                panic!("the worker did not end: {}", self.log());
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
    pub fn log(&self) -> String {
        fs::read_to_string(self.path("log")).unwrap_or_default()
    }
    pub fn key(&self) -> String {
        fs::read_to_string(self.path("data/key")).unwrap()
    }
    pub async fn connect(&self, headers: &[(&'static str, &str)]) -> Result<App, tungstenite::Error> {
        let address = fs::read_to_string(self.path("data/address")).unwrap();
        let mut r = format!("ws://{address}/api/ws").into_client_request()?;
        for (k, v) in headers {
            r.headers_mut().append(*k, v.parse().unwrap());
        }
        let (socket, _) = connect_async(r).await?;
        Ok(App { socket, last: 0, waiting: HashMap::new() })
    }
    pub async fn at(r: impl IntoClientRequest + Unpin) -> Result<App, tungstenite::Error> {
        let (socket, _) = connect_async(r).await?;
        Ok(App { socket, last: 0, waiting: HashMap::new() })
    }
    pub async fn app(&self) -> App {
        self.connect(&[("authorization", &format!("Bearer {}", self.key()))]).await.unwrap()
    }
}
impl Drop for World {
    /// All that has our folder as its own or in its arguments. Nothing else can have it.
    fn drop(&mut self) {
        if std::thread::panicking() {
            eprintln!("{}", self.log());
        }
        for _ in 0..3 {
            for p in processes(self.dir.path()) {
                let _ = Command::new("kill").args(["-9", &p.to_string()]).stderr(Stdio::null()).status();
            }
        }
        if let Some(w) = &mut self.worker {
            let _ = w.wait();
        }
    }
}
/// Without `/proc`: from what `ps` and `lsof` tell.
#[cfg(not(target_os = "linux"))]
pub fn processes(folder: &Path) -> Vec<u32> {
    let folder = folder.to_str().unwrap();
    let out = |c: &str, a: &[&str]| String::from_utf8_lossy(&Command::new(c).args(a).output().unwrap().stdout).into_owned();
    let mut all: Vec<u32> = out("/bin/ps", &["-axwwo", "pid=,command="]).lines().filter(|l| l.contains(folder)).filter_map(|l| l.split_whitespace().next()?.parse().ok()).collect();
    let mut p = 0;
    for l in out("/usr/sbin/lsof", &["-a", "-d", "cwd", "-F", "pn"]).lines() {
        match l.split_at(1) {
            ("p", n) => p = n.parse().unwrap(),
            ("n", at) if at.contains(folder) => all.push(p),
            _ => {}
        }
    }
    all.retain(|p| *p != std::process::id());
    all.sort();
    all.dedup();
    all
}
#[cfg(target_os = "linux")]
pub fn processes(folder: &Path) -> Vec<u32> {
    let shown = folder.to_str().unwrap();
    let all = fs::read_dir("/proc").unwrap().flatten().filter_map(|e| e.file_name().to_str()?.parse::<u32>().ok());
    all.filter(|p| {
        let args = fs::read(format!("/proc/{p}/cmdline")).unwrap_or_default();
        let cwd = fs::read_link(format!("/proc/{p}/cwd")).unwrap_or_default();
        *p != std::process::id() && (String::from_utf8_lossy(&args).contains(shown) || cwd.starts_with(folder))
    })
    .collect()
}

pub struct App {
    socket: WebSocketStream<MaybeTlsStream<TcpStream>>,
    last: u64,
    /// What came while something else was waited for, for each request.
    waiting: HashMap<String, VecDeque<Value>>,
}
impl App {
    pub async fn send(&mut self, m: impl Into<Message>) {
        self.socket.send(m.into()).await.unwrap();
    }
    /// Gives its id.
    pub async fn ask(&mut self, method: &str, params: Value) -> u64 {
        self.last += 1;
        let r = json!({ "jsonrpc": "2.0", "id": self.last, "method": method, "params": params });
        self.send(r.to_string()).await;
        self.last
    }
    /// The next message, or why the connection ended.
    pub async fn any(&mut self) -> Result<Value, Option<(u16, String)>> {
        // For all together: pings come also if nothing else does.
        let until = tokio::time::Instant::now() + LIMIT;
        loop {
            match timeout_at(until, self.socket.next()).await.expect("nothing came") {
                Some(Ok(Message::Text(t))) => return Ok(serde_json::from_str(&t).unwrap()),
                Some(Ok(Message::Close(c))) => return Err(c.map(|c| (c.code.into(), c.reason.to_string()))),
                Some(Ok(_)) => {}
                _ => return Err(None),
            }
        }
    }
    /// The next piece or the reply of this request.
    pub async fn next(&mut self, id: u64) -> Value {
        loop {
            if let Some(v) = self.waiting.get_mut(&id.to_string()).and_then(VecDeque::pop_front) {
                return v;
            }
            let v = self.any().await.expect("the connection ended");
            let of = if v["method"] == "kernel.piece" { &v["params"]["id"] } else { &v["id"] };
            self.waiting.entry(of.to_string()).or_default().push_back(v);
        }
    }
    pub async fn result(&mut self, id: u64) -> Result<Value, Value> {
        let mut v = self.next(id).await;
        match v.get_mut("error") {
            Some(e) => Err(e["data"].take()),
            None => Ok(v["result"].take()),
        }
    }
    pub async fn try_call(&mut self, method: &str, params: Value) -> Result<Value, Value> {
        let id = self.ask(method, params).await;
        self.result(id).await
    }
    pub async fn call(&mut self, method: &str, params: Value) -> Value {
        self.try_call(method, params.clone()).await.unwrap_or_else(|e| panic!("{method} {params}: {e}"))
    }
    /// `None`: it is over.
    pub async fn piece(&mut self, id: u64) -> Option<Value> {
        let mut v = self.next(id).await;
        assert!(v.get("error").is_none(), "{v}");
        (v["method"] == "kernel.piece").then(|| v["params"]["piece"].take())
    }
    pub async fn cancel(&mut self, id: u64) {
        self.call("kernel.cancel", json!({ "id": id })).await;
    }
    /// Why the connection ended, whatever comes before.
    pub async fn any_end(&mut self) -> Option<(u16, String)> {
        loop {
            if let Err(why) = self.any().await {
                return why;
            }
        }
    }
    pub fn forget(&mut self, id: u64) {
        self.waiting.remove(&id.to_string());
    }
    pub fn has(&self, id: u64) -> bool {
        self.waiting.contains_key(&id.to_string())
    }
    /// Output from this place until this text came, or until its end. Checks that nothing is missing or double.
    pub async fn output(&mut self, run: &str, after: usize, until: Option<&str>) -> (String, Value) {
        let id = self.ask("worker.run.watch", json!({ "run": run, "after": after })).await;
        let mut out = vec![];
        loop {
            let p = self.piece(id).await.expect("no end");
            match p["kind"].as_str().unwrap() {
                "output" => {
                    assert_eq!(p["at"], after + out.len());
                    out.extend(BASE64_STANDARD.decode(p["data"].as_str().unwrap()).unwrap());
                    let text = String::from_utf8_lossy(&out);
                    if until.is_some_and(|u| text.contains(u)) {
                        let text = text.into_owned();
                        self.cancel(id).await;
                        return (text, Value::Null);
                    }
                }
                "over" => {
                    assert_eq!(self.piece(id).await, None);
                    assert!(until.is_none(), "{until:?} is not in {}", String::from_utf8_lossy(&out));
                    return (String::from_utf8(out).unwrap(), p["state"].clone());
                }
                _ => {}
            }
        }
    }
}

/// The API of OpenAI on this machine. It answers with what the last message of the user asks for:
/// `say <text>` in single words, `slow <n>` writes n numbers, `run <command>` calls the shell and then tells its output.
pub struct Model {
    pub address: String,
    pub requests: Arc<Mutex<Vec<Value>>>,
    task: tokio::task::JoinHandle<()>,
}
impl Drop for Model {
    fn drop(&mut self) {
        self.task.abort();
    }
}
impl Model {
    pub async fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}/v1", listener.local_addr().unwrap());
        let requests = Arc::<Mutex<Vec<Value>>>::default();
        let all = requests.clone();
        let task = tokio::spawn(async move {
            loop {
                let (c, _) = listener.accept().await.unwrap();
                let all = all.clone();
                tokio::spawn(async move { drop(answer(c, all).await) });
            }
        });
        Model { address, requests, task }
    }
    /// What the user said last in the newest request.
    pub fn asked(&self) -> String {
        self.requests.lock().unwrap().iter().rev().find_map(last_user).unwrap_or_default()
    }
}
fn last_user(r: &Value) -> Option<String> {
    let m = r["messages"].as_array()?.iter().rev().find(|m| m["role"] == "user")?;
    Some(match &m["content"] {
        Value::String(s) => s.clone(),
        parts => parts.as_array()?.iter().filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n"),
    })
}
async fn answer(c: TcpStream, all: Arc<Mutex<Vec<Value>>>) -> std::io::Result<()> {
    let mut c = BufReader::new(c);
    let (mut first, mut length) = (String::new(), 0);
    c.read_line(&mut first).await?;
    loop {
        let mut line = String::new();
        c.read_line(&mut line).await?;
        if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
            length = n.trim().parse().unwrap();
        }
        if line.trim().is_empty() {
            break;
        }
    }
    let mut body = vec![0; length];
    c.read_exact(&mut body).await?;
    if first.starts_with("GET") {
        let list = json!({ "data": [{ "id": "test", "context_window": 100_000 }] }).to_string();
        return c.write_all(format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{list}", list.len()).as_bytes()).await;
    }
    let r: Value = serde_json::from_slice(&body)?;
    let user = last_user(&r).unwrap_or_default();
    let last = r["messages"].as_array().unwrap().last().unwrap().clone();
    all.lock().unwrap().push(r);
    c.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n").await?;
    let order = user.lines().rev().find(|l| ["say ", "slow ", "run ", "ask "].iter().any(|o| l.starts_with(o))).unwrap_or("say Fine.").to_owned();
    let (what, rest) = order.split_once(' ').unwrap();
    let mut pieces = vec![];
    let mut end = "stop";
    if last["role"] == "tool" {
        pieces.push(json!({ "content": format!("It said: {}", last["content"].as_str().unwrap_or_default()) }));
    } else if what == "run" {
        let input = json!({ "command": rest }).to_string();
        pieces.push(json!({ "tool_calls": [{ "index": 0, "id": format!("c{}", all.lock().unwrap().len()), "type": "function", "function": { "name": "shell", "arguments": input } }] }));
        end = "tool_calls";
    } else if what == "ask" {
        let input = json!({ "questions": [{ "question": rest, "options": ["yes", "no"] }] }).to_string();
        pieces.push(json!({ "tool_calls": [{ "index": 0, "id": format!("c{}", all.lock().unwrap().len()), "type": "function", "function": { "name": "ask_user", "arguments": input } }] }));
        end = "tool_calls";
    } else if what == "slow" {
        pieces.extend((0..rest.trim().parse::<u32>().unwrap()).map(|i| json!({ "content": format!("{i} ") })));
    } else {
        pieces.extend(rest.split_inclusive(' ').map(|w| json!({ "content": w })));
    }
    for p in pieces {
        c.write_all(format!("data: {}\n\n", json!({ "choices": [{ "index": 0, "delta": p }] })).as_bytes()).await?;
        c.flush().await?;
        if what == "slow" {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
    let last = json!({ "choices": [{ "index": 0, "delta": {}, "finish_reason": end }], "usage": { "prompt_tokens": 10, "completion_tokens": 5 } });
    c.write_all(format!("data: {last}\n\ndata: [DONE]\n\n").as_bytes()).await?;
    c.shutdown().await
}
