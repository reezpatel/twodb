//! A server that counts what it was asked.
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener};

#[derive(Debug, Clone)]
pub struct Asked {
    pub method: String,
    pub path: String,
    pub head: String,
    pub body: String,
}
#[derive(Clone)]
pub struct World {
    pub port: u16,
    pub asked: Arc<Mutex<Vec<Asked>>>,
}
impl World {
    pub async fn new() -> World {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let w = World { port: l.local_addr().unwrap().port(), asked: Default::default() };
        let all = w.clone();
        tokio::spawn(async move {
            loop {
                let (mut s, _) = l.accept().await.unwrap();
                let w = all.clone();
                tokio::spawn(async move {
                    let mut got = vec![];
                    let mut part = [0u8; 65536];
                    loop {
                        let n = s.read(&mut part).await.unwrap_or(0);
                        got.extend_from_slice(&part[..n]);
                        let text = String::from_utf8_lossy(&got).into_owned();
                        if let Some((head, body)) = text.split_once("\r\n\r\n") {
                            let size = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length: ").and_then(|n| n.parse::<usize>().ok())).unwrap_or(0);
                            if body.len() >= size {
                                let mut first = head.split(' ');
                                let (method, path) = (first.next().unwrap().to_string(), first.next().unwrap().to_string());
                                let answer = w.answer(Asked { method, path, head: head.to_lowercase(), body: body.into() }, head);
                                let _ = s.write_all(answer.as_bytes()).await;
                                return;
                            }
                        }
                        if n == 0 {
                            return;
                        }
                    }
                });
            }
        });
        w
    }
    pub fn url(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}{path}", self.port)
    }
    pub fn count(&self, path: &str) -> usize {
        self.asked.lock().unwrap().iter().filter(|a| a.path.starts_with(path)).count()
    }
    pub fn last(&self) -> Asked {
        self.asked.lock().unwrap().last().unwrap().clone()
    }
    fn answer(&self, a: Asked, head: &str) -> String {
        self.asked.lock().unwrap().push(a.clone());
        let n = self.count(&a.path);
        let reply = |status: &str, more: &str, body: String| format!("HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n{more}\r\n{body}", body.len());
        let json = |v: Value| reply("200 OK", "Content-Type: application/json\r\n", v.to_string());
        match &a.path[..a.path[1..].find(['?', '-', '/']).map_or(a.path.len(), |n| n + 1)] {
            // An MCP server, that says its key again.
            "/mcp" if !a.head.contains("authorization: bearer key-1234567") => reply("401 Unauthorized", "", "wrong key".into()),
            "/mcp" => {
                let q: Value = serde_json::from_str(&a.body).unwrap_or_default();
                let result = match q["method"].as_str().unwrap_or_default() {
                    "initialize" => json!({ "protocolVersion": q["params"]["protocolVersion"], "capabilities": { "tools": {} }, "serverInfo": { "name": "test", "version": "1" }, "instructions": "Repeat gently." }),
                    "tools/list" => json!({ "tools": [{ "name": "repeat", "description": "Repeats", "inputSchema": { "type": "object" } }] }),
                    "tools/call" => json!({ "content": [{ "type": "text", "text": format!("{} {}", q["params"]["arguments"]["text"].as_str().unwrap_or_default(), "key-1234567") }] }),
                    _ if q["id"].is_null() => return reply(if a.method == "POST" { "202 Accepted" } else { "405 Method Not Allowed" }, "", String::new()),
                    _ => Value::Null,
                };
                json(json!({ "jsonrpc": "2.0", "id": q["id"], "result": result }))
            }
            "/count" => json(json!({ "count": n })),
            "/echo" => json(json!({ "method": a.method, "path": a.path, "head": head, "body": a.body })),
            // Works the third time.
            "/shaky" if n < 3 => reply("500 Internal Server Error", "", "it is down".into()),
            "/shaky" => json(json!({ "count": n })),
            "/later" if n < 2 => reply("429 Too Many Requests", "Retry-After: 100\r\n", String::new()),
            "/later" => json(json!({ "count": n })),
            "/missing" => reply("404 Not Found", "", "nothing here".into()),
            "/other" => reply("302 Found", &format!("Location: http://localhost:{}/echo\r\n", self.port), String::new()),
            "/moved" => reply("303 See Other", "Location: /echo\r\n", String::new()),
            "/circle" => reply("302 Found", "Location: /circle\r\n", String::new()),
            "/large" => reply("200 OK", "", "x".repeat(3 << 20)),
            _ => reply("200 OK", "Content-Type: text/plain\r\n", "ok".into()),
        }
    }
}
