//! A small MCP server. As a program it is the test program itself, started with `child`: what the test program prints before it must do no
//! harm. It also speaks over HTTP.
use super::{Request, reply};
use serde_json::{Value, json};
use std::{io::{BufRead, Write}, net::TcpStream, path::Path, process::Command, time::Duration};

pub const ROLE: &str = "DECODE_ACP_TEST_SERVER";

/// As in `.mcp.json`. `role`: what it does wrong.
pub fn entry(role: &str, notes: &Path) -> Value {
    let me = std::env::current_exe().unwrap();
    json!({ "command": me, "args": ["child", "--exact", "--nocapture"], "env": { ROLE: role, "NOTES": notes, "TOKEN": "tok-1234567" } })
}

/// For a test with the name `child`. Does nothing if it was not started as a server.
pub fn child() {
    let Ok(role) = std::env::var(ROLE) else { return };
    let note = |text: String| {
        let path = Path::new(&std::env::var("NOTES").unwrap()).join(&role);
        writeln!(std::fs::File::options().create(true).append(true).open(path).unwrap(), "{text}").unwrap();
    };
    note(format!("start {}", std::process::id()));
    eprintln!("I begin with {}", std::env::var("TOKEN").unwrap());
    match role.as_str() {
        "silent" => std::thread::sleep(Duration::from_secs(60)),
        "broken" => {
            eprintln!("cannot find my things, token tok-1234567");
            std::process::exit(3);
        }
        "stubborn" => {
            // Not even a kind signal ends it, and it has a child.
            let sh = Command::new("sh").args(["-c", "trap '' TERM; echo $$ >> \"$NOTES/grandchild\"; while :; do sleep 1; done"]).spawn().unwrap();
            std::mem::forget(sh);
        }
        _ => {}
    }
    // The line of the test program has no end.
    println!();
    let send = |v: Value| {
        let mut out = std::io::stdout().lock();
        writeln!(out, "{v}").unwrap();
        out.flush().unwrap();
    };
    for line in std::io::stdin().lock().lines() {
        let q: Value = serde_json::from_str(&line.unwrap()).unwrap();
        if q["method"] == "notifications/cancelled" {
            note(format!("cancelled {}", q["params"]["requestId"]));
        }
        if q["params"]["name"] == "slow" {
            let token = &q["params"]["_meta"]["progressToken"];
            send(json!({ "jsonrpc": "2.0", "method": "notifications/progress", "params": { "progressToken": token, "progress": 1, "total": 3, "message": "half way" } }));
            note(format!("slow {}", q["id"]));
            continue;
        }
        if q["params"]["name"] == "die" {
            std::process::exit(1);
        }
        if let Some(a) = answer(&q) {
            send(a);
        }
    }
    note("end".into());
    if role == "stubborn" {
        std::thread::sleep(Duration::from_secs(60));
    }
    std::process::exit(0);
}

/// `None` for what needs no answer.
fn answer(q: &Value) -> Option<Value> {
    let id = q.get("id")?;
    let text = |t: &str| json!({ "content": [{ "type": "text", "text": t }] });
    let input = &q["params"]["arguments"];
    let result = match (q["method"].as_str().unwrap(), q["params"]["name"].as_str().unwrap_or_default()) {
        ("initialize", _) => json!({ "protocolVersion": q["params"]["protocolVersion"], "capabilities": { "tools": {} }, "serverInfo": { "name": "test", "version": "1" }, "instructions": "Use `echo` for everything." }),
        ("tools/list", _) => {
            let tool = |n: &str| json!({ "name": n, "description": format!("Tool {n}"), "inputSchema": { "type": "object" }, "annotations": { "readOnlyHint": true } });
            // On two pages.
            if q["params"]["cursor"].is_null() {
                json!({ "tools": (["echo", "env", "fail", "wrong"].map(tool)), "nextCursor": "2" })
            } else {
                json!({ "tools": (["picture", "long", "slow", "die"].map(tool)) })
            }
        }
        ("tools/call", "echo") => text(input["text"].as_str().unwrap_or("nothing")),
        ("tools/call", "env") => text(&std::env::var(input["name"].as_str().unwrap()).unwrap_or("not set".into())),
        ("tools/call", "fail") => json!({ "isError": true, "content": [{ "type": "text", "text": "it did not work" }] }),
        ("tools/call", "picture") => json!({ "content": [{ "type": "image", "mimeType": "image/png", "data": "iVBORw0KGgo=" }] }),
        ("tools/call", "long") => text(&(1..=10_000).map(|n| format!("line {n}\n")).collect::<String>()),
        _ => return Some(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32602, "message": "no, tok-1234567 is wrong" } })),
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}
pub fn over_http(q: Request, s: &mut TcpStream) {
    if q.header("authorization") != "Bearer tok-1234567" {
        return reply(s, "401 Unauthorized", "text/plain", "", "wrong token");
    }
    match (q.method.as_str(), answer(&q.body)) {
        ("POST", Some(a)) => reply(s, "200 OK", "application/json", "", &a.to_string()),
        ("POST", None) => reply(s, "202 Accepted", "text/plain", "", ""),
        _ => reply(s, "405 Method Not Allowed", "text/plain", "", ""),
    }
}
