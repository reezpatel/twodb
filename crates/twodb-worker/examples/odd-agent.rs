//! An agent for the tests of sessions. It does what its prompt says, line by line, also what no agent should do. It speaks raw lines, so
//! that it can also send what the crate of the protocol would not. In `ODD` stands what it can: `resume`, `load`, `modes`, `embed`, `http`, `folders`.
//! What it gets is written to `$ODD_DATA/got`, one message for each line.
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    env, fs,
    io::{BufRead, Write},
    path::PathBuf,
    sync::{Arc, Mutex, mpsc},
    thread::sleep,
    time::Duration,
};

struct Odd {
    data: PathBuf,
    can: Vec<String>,
    /// Answers to our requests.
    asked: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
    count: Mutex<u64>,
    /// Sessions that were cancelled.
    stops: Mutex<Vec<String>>,
}
fn send(v: Value) {
    let mut out = std::io::stdout().lock();
    writeln!(out, "{v}").and_then(|_| out.flush()).unwrap_or_else(|_| std::process::exit(0));
}
fn update(s: &str, u: Value) {
    send(json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "sessionId": s, "update": u } }));
}
fn text(s: &str, kind: &str, t: &str) {
    update(s, json!({ "sessionUpdate": kind, "content": { "type": "text", "text": t } }));
}
impl Odd {
    fn can(&self, what: &str) -> bool {
        self.can.iter().any(|c| c == what)
    }
    fn next(&self) -> u64 {
        let mut n = self.count.lock().unwrap();
        *n += 1;
        *n
    }
    fn ask(&self, method: &str, params: Value) -> Value {
        let (id, (tell, told)) = (self.next(), mpsc::channel());
        self.asked.lock().unwrap().insert(id, tell);
        send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
        told.recv().unwrap_or_default()
    }
    fn stopped(&self, s: &str) -> bool {
        self.stops.lock().unwrap().iter().any(|o| o == s)
    }
    /// Gives the reason why the turn ended. `None`: no answer at all.
    fn line(&self, s: &str, l: &str) -> Result<(), Option<&'static str>> {
        let (word, rest) = l.split_once(' ').unwrap_or((l, ""));
        let call = format!("call{}", self.next());
        match word {
            "say" => rest.split_inclusive(' ').for_each(|t| text(s, "agent_message_chunk", t)),
            "think" => text(s, "agent_thought_chunk", rest),
            "tool" => {
                update(s, json!({ "sessionUpdate": "tool_call", "toolCallId": call, "title": rest, "kind": "execute", "status": "pending", "rawInput": { "x": 1 } }));
                for out in ["one\n", "one\ntwo\n"] {
                    let content = json!([{ "type": "content", "content": { "type": "text", "text": out } }]);
                    update(s, json!({ "sessionUpdate": "tool_call_update", "toolCallId": call, "status": "in_progress", "content": content }));
                }
                let content = json!([{ "type": "diff", "path": "/x/a.txt", "oldText": "a", "newText": "b" }]);
                update(s, json!({ "sessionUpdate": "tool_call_update", "toolCallId": call, "status": "completed", "content": content, "locations": [{ "path": "/x/a.txt" }] }));
            }
            // It never tells the end.
            "begin" => update(s, json!({ "sessionUpdate": "tool_call", "toolCallId": call, "title": rest, "kind": "execute", "status": "in_progress" })),
            "ask" => {
                let one = |v: &str| json!({ "const": v, "title": v });
                let schema = json!({ "type": "object", "properties": {
                    "question_0": { "type": "string", "title": "Which?", "oneOf": [one("red"), one("blue")] }, "question_0_custom": { "type": "string" } } });
                let r = self.ask("elicitation/create", json!({ "mode": "form", "sessionId": s, "message": rest, "requestedSchema": schema }));
                text(s, "agent_message_chunk", &format!("answer {} {}", r["result"]["action"].as_str().unwrap_or("none"), r["result"]["content"]));
            }
            "permit" => {
                let option = |id: &str, kind: &str| json!({ "optionId": id, "name": id, "kind": kind });
                let options = json!([option("always", "allow_always"), option("no", "reject_once"), option("once", "allow_once")]);
                let r = self.ask("session/request_permission", json!({ "sessionId": s, "toolCall": { "toolCallId": call, "title": rest }, "options": options }));
                text(s, "agent_message_chunk", &format!("permission {}", r["result"]["outcome"]["optionId"].as_str().unwrap_or("none")));
            }
            "odd" => {
                println!("this is no JSON");
                send(json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "sessionId": s, "update": { "sessionUpdate": "from_the_future", "x": 1 } } }));
                send(json!({ "jsonrpc": "2.0", "method": "session/update", "params": 7 }));
                send(json!({ "jsonrpc": "2.0", "method": "_other/thing", "params": {} }));
                update("nobody", json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "lost" } }));
                update(s, json!({ "sessionUpdate": "tool_call_update", "toolCallId": "never-told", "status": "completed" }));
            }
            "kid" => {
                let kid = format!("{s}-kid");
                update(s, json!({ "sessionUpdate": "subagent_update", "sessionId": kid, "title": rest, "state": { "state": "running" } }));
                text(&kid, "agent_message_chunk", "from the kid");
                update(s, json!({ "sessionUpdate": "subagent_update", "sessionId": kid, "state": { "state": "idle", "stopReason": "end_turn" } }));
            }
            "usage" => update(s, json!({ "sessionUpdate": "usage_update", "used": 100, "size": 1000, "cost": { "amount": 0.5, "currency": "USD" } })),
            "title" => update(s, json!({ "sessionUpdate": "session_info_update", "title": rest })),
            "much" => (0..rest.parse::<usize>().unwrap()).for_each(|_| text(s, "agent_message_chunk", &"x".repeat(1000))),
            "hang" => {
                while !self.stopped(s) {
                    sleep(Duration::from_millis(5));
                }
                return Err(Some("cancelled"));
            }
            "deaf" => return Err(None),
            "go" => {
                while fs::metadata(self.data.join(rest)).is_err() {
                    sleep(Duration::from_millis(5));
                }
            }
            "die" => {
                eprintln!("I am broken");
                std::process::exit(3);
            }
            "refuse" => return Err(Some("refusal")),
            "error" => return Err(Some("error")),
            "signin" => return Err(Some("signin")),
            _ => text(s, "agent_message_chunk", &format!("[{l}]")),
        }
        Ok(())
    }
    fn prompt(&self, id: &Value, s: &str, p: &Value) {
        self.stops.lock().unwrap().retain(|o| o != s);
        let words: Vec<String> = p["prompt"].as_array().into_iter().flatten().map(|b| match b["type"].as_str() {
            Some("text") => b["text"].as_str().unwrap_or_default().to_owned(),
            other => format!("\n[{}]\n", other.unwrap_or_default()),
        }).collect();
        let all = words.concat();
        let mut why = "end_turn";
        for l in all.lines().map(str::trim).filter(|l| !l.is_empty()) {
            match self.line(s, l) {
                Ok(()) => {}
                Err(None) => return,
                Err(Some(w)) => {
                    why = w;
                    break;
                }
            }
            if self.stopped(s) {
                why = "cancelled";
                break;
            }
        }
        if why == "signin" {
            return send(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": "Authentication required" } }));
        }
        if why == "error" {
            return send(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32603, "message": "Internal error", "data": { "details": "the model is gone" } } }));
        }
        send(json!({ "jsonrpc": "2.0", "id": id, "result": { "stopReason": why } }));
        if all.contains("late") {
            sleep(Duration::from_millis(30));
            text(s, "agent_message_chunk", "after the end");
        }
    }
    fn options(&self) -> Value {
        if self.can("modes") {
            let mode = |id: &str| json!({ "id": id, "name": id });
            return json!({ "modes": { "currentModeId": "default", "availableModes": [mode("default"), mode("bypassPermissions")] } });
        }
        json!({ "configOptions": [{ "id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": "a",
            "options": [{ "value": "a", "name": "A" }, { "value": "b", "name": "B" }] }] })
    }
    fn one(self: &Arc<Self>, m: Value) {
        let (id, p) = (m["id"].clone(), m["params"].clone());
        let s = p["sessionId"].as_str().unwrap_or_default().to_owned();
        let answer = |r: Value| send(json!({ "jsonrpc": "2.0", "id": id, "result": r }));
        match m["method"].as_str() {
            None => {
                if let Some(to) = m["id"].as_u64().and_then(|i| self.asked.lock().unwrap().remove(&i)) {
                    let _ = to.send(m);
                }
            }
            Some("initialize") => {
                if self.can("mute") {
                    return;
                }
                let session = json!({ "delete": {}, "resume": if self.can("resume") { json!({}) } else { Value::Null },
                    "additionalDirectories": if self.can("folders") { json!({}) } else { Value::Null } });
                answer(json!({ "protocolVersion": 1, "agentInfo": { "name": "odd", "version": "9.8.7" }, "agentCapabilities": {
                    "loadSession": self.can("load"), "sessionCapabilities": session, "promptCapabilities": { "embeddedContext": self.can("embed"), "image": true },
                    "mcpCapabilities": { "http": self.can("http") } } }));
            }
            Some("session/new") => {
                if self.can("locked") {
                    return send(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": "Authentication required" } }));
                }
                let new = format!("odd-{}-{}", std::process::id(), self.next());
                // Before the reply, as some do.
                let command = |n: &str| json!({ "name": n, "description": "d", "input": { "hint": "h" } });
                update(&new, json!({ "sessionUpdate": "available_commands_update", "availableCommands": [command("own"), command("review")] }));
                let mut r = self.options();
                r["sessionId"] = json!(new);
                answer(r);
            }
            Some("session/resume") => answer(self.options()),
            Some("session/load") => {
                for (kind, t) in [("user_message_chunk", "old question"), ("agent_message_chunk", "old answer")] {
                    text(&s, kind, t);
                }
                answer(self.options());
            }
            Some("session/prompt") => {
                let me = self.clone();
                std::thread::spawn(move || me.prompt(&id, &s, &p));
            }
            Some("session/cancel") => self.stops.lock().unwrap().push(s),
            Some("session/set_config_option") => {
                let mut r = self.options();
                r["configOptions"][0]["currentValue"] = p["value"].clone();
                answer(r);
            }
            Some(_) if !id.is_null() => answer(json!({})),
            Some(_) => {}
        }
    }
}
fn main() {
    let data = PathBuf::from(env::var_os("ODD_DATA").expect("ODD_DATA"));
    let can = env::var("ODD").unwrap_or_default().split(' ').map(str::to_owned).collect();
    let mut got = fs::File::options().create(true).append(true).open(data.join("got")).unwrap();
    let names: Vec<String> = env::vars_os().filter_map(|(n, _)| n.into_string().ok()).collect();
    writeln!(got, "{}", json!({ "method": "start", "env": names })).unwrap();
    let me = Arc::new(Odd { data, can, asked: Mutex::default(), count: Mutex::new(0), stops: Mutex::default() });
    for l in std::io::stdin().lock().lines().map_while(Result::ok) {
        writeln!(got, "{l}").unwrap();
        me.one(serde_json::from_str(&l).unwrap());
    }
}
