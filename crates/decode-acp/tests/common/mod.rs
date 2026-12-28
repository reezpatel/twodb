#![allow(dead_code)]
pub mod mcp;

use serde_json::{Value, json};
use std::{
    collections::VecDeque,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Arc, Mutex, mpsc},
    time::{Duration, Instant},
};

pub const PROGRAM: &str = env!("CARGO_BIN_EXE_decode-acp");
pub const KEY: &str = "sk-very-secret-key";
const PATIENCE: Duration = Duration::from_secs(30);

/// One request over HTTP.
pub struct Request {
    pub method: String,
    pub path: String,
    /// In small letters, each with its value.
    pub headers: Vec<(String, String)>,
    pub body: Value,
}
impl Request {
    pub fn header(&self, name: &str) -> &str {
        self.headers.iter().find(|(n, _)| n == name).map_or("", |(_, v)| v)
    }
}
/// Writes the whole answer itself.
type Answer = dyn Fn(Request, &mut TcpStream) + Send + Sync;

/// Gives `http://127.0.0.1:port`.
pub fn http(answer: impl Fn(Request, &mut TcpStream) + Send + Sync + 'static) -> String {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", l.local_addr().unwrap());
    let answer: Arc<Answer> = Arc::new(answer);
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            let answer = answer.clone();
            std::thread::spawn(move || {
                let mut s = s;
                let mut r = BufReader::new(s.try_clone().unwrap());
                let mut line = String::new();
                if r.read_line(&mut line).unwrap_or(0) == 0 {
                    return;
                }
                let mut first = line.split(' ').map(str::to_owned);
                let (method, path) = (first.next().unwrap(), first.next().unwrap_or_default());
                let mut headers = vec![];
                loop {
                    line.clear();
                    r.read_line(&mut line).unwrap();
                    let Some((n, v)) = line.trim_end().split_once(": ") else { break };
                    headers.push((n.to_lowercase(), v.to_owned()));
                }
                let mut q = Request { method, path, headers, body: Value::Null };
                let mut body = vec![0; q.header("content-length").parse().unwrap_or(0)];
                r.read_exact(&mut body).unwrap();
                q.body = serde_json::from_slice(&body).unwrap_or_default();
                answer(q, &mut s);
            });
        }
    });
    address
}
pub fn reply(s: &mut TcpStream, status: &str, kind: &str, more: &str, body: &str) {
    let _ = write!(s, "HTTP/1.1 {status}\r\ncontent-type: {kind}\r\ncontent-length: {}\r\nconnection: close\r\n{more}\r\n{body}", body.len());
}

/// What the model says.
pub enum Say {
    Text(&'static str),
    /// Id, tool and input.
    Call(String, &'static str, Value),
    /// Says something and then nothing more.
    Hang(&'static str),
}
pub struct Provider {
    pub address: String,
    /// The bodies of all chats.
    pub seen: Arc<Mutex<Vec<Value>>>,
}
/// Speaks the API of OpenAI. `think` gets the messages.
pub fn provider(think: impl Fn(&[Value]) -> Vec<Say> + Send + Sync + 'static) -> Provider {
    let seen: Arc<Mutex<Vec<Value>>> = Arc::default();
    let all = seen.clone();
    let address = http(move |q, s| {
        if q.header("authorization") != format!("Bearer {KEY}") {
            return reply(s, "401 Unauthorized", "application/json", "", &json!({ "error": { "message": "no key" } }).to_string());
        }
        if q.path == "/v1/models" {
            let models = json!({ "data": [{ "id": "one/big", "name": "Big", "context_window": 200_000 }, { "id": "one/small" }] });
            return reply(s, "200 OK", "application/json", "", &models.to_string());
        }
        if q.path == "/v1/quotas?model=one%2Fbig" {
            let left = json!({ "connection": "one", "quotas": [{ "name": "Week", "unit": "percent", "used": 42.0, "limit": 100.0, "left": 58.0, "resets": 9 }], "checked": 5, "problem": null });
            return reply(s, "200 OK", "application/json", "", &left.to_string());
        }
        if q.path.starts_with("/v1/quotas") {
            return reply(s, "404 Not Found", "application/json", "", "{}");
        }
        assert_eq!((q.method.as_str(), q.path.as_str()), ("POST", "/v1/chat/completions"));
        all.lock().unwrap().push(q.body.clone());
        let said = think(q.body["messages"].as_array().unwrap());
        let _ = write!(s, "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n");
        let mut send = |delta: Value, finish: Value| {
            let _ = write!(s, "data: {}\n\n", json!({ "choices": [{ "index": 0, "delta": delta, "finish_reason": finish }] }));
        };
        let mut calls = 0;
        for w in said {
            match w {
                Say::Text(t) => send(json!({ "content": t }), Value::Null),
                Say::Call(id, name, input) => {
                    let call = json!({ "index": calls, "id": id, "function": { "name": name, "arguments": input.to_string() } });
                    send(json!({ "tool_calls": [call] }), Value::Null);
                    calls += 1;
                }
                Say::Hang(t) => {
                    send(json!({ "content": t }), Value::Null);
                    let _ = s.flush();
                    std::thread::sleep(PATIENCE);
                    return;
                }
            }
        }
        send(json!({}), if calls > 0 { "tool_calls" } else { "stop" }.into());
        let _ = write!(s, "data: {}\n\ndata: [DONE]\n\n", json!({ "choices": [], "usage": { "prompt_tokens": 10, "completion_tokens": 5 } }));
    });
    Provider { address, seen }
}
impl Provider {
    /// Without a chat of this number, it waits for it.
    pub fn chat(&self, n: usize) -> Value {
        wait_for(|| self.seen.lock().unwrap().get(n).cloned())
    }
    pub fn count(&self) -> usize {
        self.seen.lock().unwrap().len()
    }
}
/// The text of the last message.
pub fn last(messages: &[Value]) -> &str {
    messages.last().unwrap()["content"].as_str().unwrap_or_default()
}
/// The instructions.
pub fn system(chat: &Value) -> String {
    chat["messages"][0]["content"].as_str().unwrap().into()
}
pub fn tools(chat: &Value) -> Vec<String> {
    chat["tools"].as_array().unwrap().iter().map(|t| t["function"]["name"].as_str().unwrap().into()).collect()
}

#[track_caller]
pub fn wait_for<T>(mut f: impl FnMut() -> Option<T>) -> T {
    let until = Instant::now() + PATIENCE;
    loop {
        if let Some(t) = f() {
            return t;
        }
        assert!(Instant::now() < until, "it did not happen");
        std::thread::sleep(Duration::from_millis(10));
    }
}
pub fn runs(pid: &str) -> bool {
    let o = std::process::Command::new("ps").args(["-o", "stat=", "-p", pid.trim()]).output().unwrap();
    let state = String::from_utf8(o.stdout).unwrap();
    !state.trim().is_empty() && !state.trim().starts_with('Z')
}

/// A home, a project and data of their own, so nothing of the real user is touched.
pub struct Place {
    temp: tempfile::TempDir,
    pub settings: Value,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}
impl Place {
    pub fn new(p: &Provider) -> Self {
        let temp = tempfile::tempdir().unwrap();
        for d in ["home", "project"] {
            std::fs::create_dir(temp.path().join(d)).unwrap();
        }
        let settings = json!({ "address": format!("{}/v1", p.address), "key": KEY, "model": "one/big" });
        Place { temp, settings, args: vec![], env: vec![] }
    }
    pub fn path(&self, name: &str) -> PathBuf {
        self.temp.path().canonicalize().unwrap().join(name)
    }
    pub fn put(&self, name: &str, text: impl AsRef<[u8]>) -> PathBuf {
        let p = self.path(name);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, text).unwrap();
        p
    }
    pub fn get(&self, name: &str) -> String {
        std::fs::read_to_string(self.path(name)).unwrap()
    }
    /// With the settings through a pipe, or from a file if there are any with `--config`.
    pub fn command(&self) -> Command {
        let mut c = Command::new("sh");
        let config = self.args.iter().any(|a| a == "--config");
        // The shell opens the pipe as number 7, as a worker would do it.
        let start = if config { "exec \"$0\" \"$@\"" } else { "exec \"$0\" --settings-fd 7 \"$@\" 7<\"$SETTINGS\"" };
        if !config {
            // Only if it is new: one that was started just now may still be reading it.
            let (file, text) = (self.path("settings.json"), self.settings.to_string());
            if std::fs::read_to_string(&file).ok().as_ref() != Some(&text) {
                self.put("settings.json", &text);
            }
            c.env("SETTINGS", file);
        }
        c.args(["-c", start, PROGRAM]).args(&self.args).arg("--data").arg(self.path("data"));
        c.env("HOME", self.path("home")).env_remove("XDG_CONFIG_HOME").env_remove("XDG_DATA_HOME").envs(self.env.iter().cloned());
        c.current_dir(self.path("project"));
        c
    }
    pub fn start(&self) -> Client {
        Client::new(self.command())
    }
    pub fn inspect(&self, args: &[&str]) -> String {
        let out = Command::new(PROGRAM).arg("inspect").args(args).arg("--data").arg(self.path("data")).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap()
    }
}

/// An editor: writes and reads lines of JSON.
pub struct Client {
    pub child: Child,
    to: Option<ChildStdin>,
    from: mpsc::Receiver<Value>,
    /// Updates and requests of the agent that nobody looked at yet.
    pub news: VecDeque<Value>,
    pub log: Arc<Mutex<String>>,
    next: u64,
}
impl Client {
    fn new(mut c: Command) -> Self {
        let mut child = c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        let (tell, from) = mpsc::channel();
        let out = child.stdout.take().unwrap();
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                // Anything else on standard output is a fault.
                let v = serde_json::from_str(&line).unwrap_or_else(|_| json!({ "no json": line }));
                let _ = tell.send(v);
            }
        });
        let log: Arc<Mutex<String>> = Arc::default();
        let (all, err) = (log.clone(), child.stderr.take().unwrap());
        std::thread::spawn(move || {
            for line in BufReader::new(err).lines().map_while(Result::ok) {
                all.lock().unwrap().push_str(&(line + "\n"));
            }
        });
        let to = child.stdin.take();
        Client { child, to, from, news: VecDeque::new(), log, next: 0 }
    }
    pub fn send(&mut self, method: &str, params: Value) -> u64 {
        self.next += 1;
        self.write(json!({ "jsonrpc": "2.0", "id": self.next, "method": method, "params": params }));
        self.next
    }
    pub fn tell(&mut self, method: &str, params: Value) {
        self.write(json!({ "jsonrpc": "2.0", "method": method, "params": params }));
    }
    #[track_caller]
    fn write(&mut self, v: Value) {
        if let Err(e) = writeln!(self.to.as_mut().unwrap(), "{v}") {
            // What it said comes from another thread.
            let end = self.child.wait();
            std::thread::sleep(Duration::from_millis(200));
            panic!("{e}, {end:?}. Log:\n{}", self.log.lock().unwrap());
        }
    }
    #[track_caller]
    fn read(&mut self) -> Value {
        match self.from.recv_timeout(PATIENCE) {
            Ok(v) => {
                assert!(v["no json"].is_null(), "on standard output: {v}");
                v
            }
            Err(e) => panic!("{e}. Log:\n{}", self.log.lock().unwrap()),
        }
    }
    #[track_caller]
    pub fn answer(&mut self, id: u64) -> Result<Value, Value> {
        loop {
            let v = self.read();
            if v["id"] == id && v["method"].is_null() {
                return if v["error"].is_null() { Ok(v["result"].clone()) } else { Err(v["error"].clone()) };
            }
            self.news.push_back(v);
        }
    }
    #[track_caller]
    pub fn ask(&mut self, method: &str, params: Value) -> Result<Value, Value> {
        let id = self.send(method, params);
        self.answer(id)
    }
    /// The next message that fits.
    #[track_caller]
    pub fn until(&mut self, fits: impl Fn(&Value) -> bool) -> Value {
        loop {
            let v = self.news.pop_front().unwrap_or_else(|| self.read());
            if fits(&v) {
                return v;
            }
        }
    }
    pub fn hello(&mut self) -> Value {
        self.ask("initialize", json!({ "protocolVersion": 1, "clientCapabilities": {} })).unwrap()
    }
    pub fn open(&mut self, folder: &Path) -> String {
        self.open_with(folder, json!([]))
    }
    pub fn open_with(&mut self, folder: &Path, mcp: Value) -> String {
        self.hello();
        self.ask("session/new", json!({ "cwd": folder, "mcpServers": mcp })).unwrap()["sessionId"].as_str().unwrap().into()
    }
    pub fn prompt(&mut self, session: &str, text: &str) -> Value {
        let id = self.send_prompt(session, text);
        self.answer(id).unwrap()["stopReason"].clone()
    }
    pub fn send_prompt(&mut self, session: &str, text: &str) -> u64 {
        self.send("session/prompt", json!({ "sessionId": session, "prompt": [{ "type": "text", "text": text }] }))
    }
    /// All texts that were shown so far.
    pub fn shown(&self) -> String {
        self.news.iter().map(|v| v["params"]["update"].to_string() + "\n").collect()
    }
    pub fn log(&self) -> String {
        self.log.lock().unwrap().clone()
    }
    /// Closes the pipe and gives how long the end took.
    pub fn end(mut self) -> (Duration, String) {
        let start = Instant::now();
        drop(self.to.take());
        let status = wait_for(|| self.child.try_wait().unwrap());
        assert!(status.success(), "{status}: {}", self.log());
        (start.elapsed(), self.log())
    }
    pub fn signal(&self, name: &str) {
        assert!(Command::new("kill").args([name, &self.child.id().to_string()]).status().unwrap().success());
    }
    /// As if the power went off for this program.
    pub fn kill(mut self) {
        self.child.kill().unwrap();
        self.child.wait().unwrap();
    }
}
impl Drop for Client {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
