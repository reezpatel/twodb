//! Settings of this machine and those of the hub, as sessions get them; and the memory for each session.
use super::Worker;
use crate::{
    hub::{Hub, Place, Shared, mcp},
    sessions::Settings,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    net::SocketAddr,
    sync::{Arc, Mutex, PoisonError},
};
use subtle::ConstantTimeEq;
use worker_api::Archive;

/// Our own agent. It reads the shared settings itself.
const OURS: &str = "decode";

pub(super) struct Together {
    pub hub: Hub,
    own: Mutex<Settings>,
    /// Of the memory, for agents.
    address: String,
    /// The keys of the agents come from it. Another one after each start, as agents also start anew.
    secret: [u8; 32],
}
impl Together {
    pub fn new(hub: Hub, own: Settings, address: SocketAddr) -> Result<Self, String> {
        let mut secret = [0; 32];
        getrandom::fill(&mut secret).map_err(|e| e.to_string())?;
        Ok(Together { hub, own: Mutex::new(own), address: format!("http://{address}/mcp"), secret })
    }
    fn shared(&self) -> Arc<Shared> {
        self.hub.shared().borrow().clone()
    }
    /// Those of the file, after a change.
    pub fn own(&self, s: Settings) {
        *self.own.lock().unwrap_or_else(PoisonError::into_inner) = s;
    }
    pub fn settings(&self) -> Settings {
        let own = self.own.lock().unwrap_or_else(PoisonError::into_inner).clone();
        merged(own, &self.shared(), &self.address)
    }

    // ---- the memory ----

    fn key(&self, session: &str) -> String {
        let mut h = Sha256::new();
        h.update(self.secret);
        h.update(session);
        // Once more, so that nothing can be added to it.
        let h = Sha256::digest([&self.secret[..], &h.finalize()].concat());
        format!("{session}.{}", h.iter().map(|b| format!("{b:02x}")).collect::<String>())
    }
    /// Whose key it is.
    pub fn session(&self, key: &str) -> Option<String> {
        let (session, _) = key.rsplit_once('.')?;
        bool::from(self.key(session).as_bytes().ct_eq(key.as_bytes())).then(|| session.to_string())
    }
    /// As in `session/new` of ACP. Other agents get the shared servers here, ours has them in its settings.
    pub fn mcp_servers(&self, agent: &str, session: &str) -> Vec<Value> {
        // Not signed in: there is nothing to offer.
        if self.hub.memory().is_none() {
            return vec![];
        }
        let memory = json!({ "type": "http", "name": "memory", "url": self.address, "headers": [{ "name": "Authorization", "value": format!("Bearer {}", self.key(session)) }] });
        let mut all = vec![memory];
        if agent != OURS {
            all.extend(self.shared().servers.iter().map(|(name, s)| for_acp(name, s, &|n| std::env::var(n).ok().filter(|_| !n.starts_with("TWODB_")))));
        }
        all
    }
    pub async fn answer(&self, agent: &str, session: &str, folder: &str, m: &Value) -> Option<Value> {
        let shared = self.shared();
        let name = shared.folders.iter().find(|f| f.path == folder).map_or_else(|| last_part(folder), |f| f.name.clone());
        let place = Place { session: session.into(), folder: name };
        let mut reply = mcp::answer(self.hub.memory().as_ref(), &place, m).await?;
        // The only way to tell other agents something from the start.
        if agent != OURS
            && !shared.instructions.trim().is_empty()
            && let Some(Value::String(i)) = reply.pointer_mut("/result/instructions")
        {
            *i = format!("Instructions of the user, for every project:\n{}\n\n{i}", shared.instructions.trim());
        }
        Some(reply)
    }

    // ---- folders ----

    /// Into the list of the hub. It is only a list, so nothing else fails with it.
    pub async fn add_folder(&self, path: &str) {
        if let Err(e) = self.hub.add_folder(path, &last_part(path), None).await {
            tracing::warn!(folder = path, "It is not in the list of the hub: {e}");
        }
    }
}
fn last_part(path: &str) -> String {
    path.trim_end_matches('/').rsplit('/').next().unwrap_or_default().into()
}

/// What this machine says counts more than what all have in common.
fn merged(mut s: Settings, all: &Shared, memory: &str) -> Settings {
    let more = all.prompts.iter().filter(|p| !s.prompts.iter().any(|own| own.name == p.name)).cloned().collect::<Vec<_>>();
    s.prompts.extend(more);
    s.away |= all.away;

    let d = &mut s.decode;
    let text = |v: Option<&Value>| v.and_then(Value::as_str).unwrap_or_default().trim().to_string();
    let instructions: Vec<_> = [all.instructions.trim().to_string(), text(d.get("instructions"))].into_iter().filter(|t| !t.is_empty()).collect();
    d.insert("instructions".into(), json!(instructions.join("\n\n")));
    // It may be written like in `.mcp.json`, but not in both ways.
    let own = d.remove("mcpServers").or_else(|| d.remove("mcp_servers"));
    let mut servers = all.servers.clone();
    servers.extend(own.and_then(|v| if let Value::Object(o) = v { Some(o) } else { None }).unwrap_or_default());
    d.insert("mcp_servers".into(), Value::Object(servers));
    let mut add = |name: &str, v: Value| match d.entry(name).or_insert_with(|| json!([])) {
        Value::Array(a) => a.push(v),
        // Wrong, and `decode-acp` says so.
        _ => {}
    };
    if let Some(f) = &all.skills {
        add("skills", json!(f));
    }
    if let Some(f) = &all.agents {
        add("agents", json!(f));
    }
    add("near_servers", json!(memory));
    // An address without its key would send ours to somebody else.
    if text(d.get("address")).is_empty()
        && let Some(m) = &all.models
    {
        d.insert("address".into(), json!(m.address));
        d.insert("key".into(), json!(m.key));
        d.remove("key_command");
    }
    s
}

/// From the form of `.mcp.json` to that of ACP, with the variables of this machine filled in.
fn for_acp(name: &str, s: &Value, variable: &dyn Fn(&str) -> Option<String>) -> Value {
    let text = |v: &Value| json!(fill(v.as_str().unwrap_or_default(), variable));
    let pairs = |v: &Value| v.as_object().into_iter().flatten().map(|(k, v)| json!({ "name": k, "value": text(v) })).collect::<Vec<_>>();
    if s["url"].is_string() {
        return json!({ "type": "http", "name": name, "url": text(&s["url"]), "headers": pairs(&s["headers"]) });
    }
    let args: Vec<_> = s["args"].as_array().into_iter().flatten().map(text).collect();
    json!({ "name": name, "command": text(&s["command"]), "args": args, "env": pairs(&s["env"]) })
}
/// `${NAME}`; one that is not known stays as it is.
fn fill(t: &str, variable: &dyn Fn(&str) -> Option<String>) -> String {
    let (mut out, mut rest) = (String::new(), t);
    while let Some((before, after)) = rest.split_once("${") {
        out += before;
        match after.split_once('}').and_then(|(name, end)| Some((variable(name)?, end))) {
            Some((v, end)) => (out, rest) = (out + &v, end),
            None => (out, rest) = (out + "${", after),
        }
    }
    out + rest
}

/// Takes over each change in the hub, until the worker ends.
pub(super) async fn follow(w: Worker) {
    let together = &w.0.together;
    let mut changes = together.hub.shared();
    let mut problems = vec![];
    loop {
        let now = changes.borrow_and_update().clone();
        if now.problems != problems {
            now.problems.iter().for_each(|p| tracing::warn!("{p}"));
            problems = now.problems.clone();
        }
        w.0.sessions.change_settings(together.settings()).await;
        folders(&w, &now).await;
        tokio::select! {
            _ = w.0.stop.cancelled() => return,
            more = changes.changed() => if more.is_err() { return },
        }
    }
}
async fn folders(w: &Worker, now: &Shared) {
    let hub = &w.0.together.hub;
    let sessions = w.0.sessions.list(false);
    let mut done = vec![];
    for path in &now.removed {
        let mut all = true;
        for s in sessions.iter().filter(|s| s.folder == *path && s.parent.is_none()) {
            all &= w.0.sessions.archive(Archive { session: s.id.clone(), archived: true }).await.inspect_err(|e| tracing::warn!(session = s.id, "It cannot be archived: {e:?}")).is_ok();
        }
        if all {
            done.push(path.clone());
        }
    }
    if !done.is_empty()
        && let Err(e) = hub.forget_folders(&done)
    {
        tracing::warn!("The list of folders cannot be saved: {e}");
    }
    // Those from before it was signed in.
    if hub.memory().is_some() {
        let mut new: Vec<_> = sessions.iter().map(|s| &s.folder).filter(|f| !now.removed.contains(f) && !now.folders.iter().any(|k| k.path == **f)).collect();
        new.sort();
        new.dedup();
        for f in new {
            w.0.together.add_folder(f).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{hub::Models, sessions::SavedPrompt};
    use serde_json::Map;

    fn map(v: Value) -> Map<String, Value> {
        serde_json::from_value(v).unwrap()
    }
    fn shared() -> Shared {
        let prompt = |name: &str| SavedPrompt { name: name.into(), description: String::new(), text: "shared".into() };
        Shared {
            instructions: "All.\n".into(), prompts: vec![prompt("a"), prompt("b")], servers: map(json!({ "one": { "url": "https://1" }, "two": { "url": "https://2" } })),
            skills: Some("/s".into()), agents: Some("/a".into()), models: Some(Models { address: "https://hub/v1".into(), key: "tdb_1".into() }), ..Shared::default()
        }
    }
    #[test]
    fn this_machine_counts_more() {
        let own = Settings {
            prompts: vec![SavedPrompt { name: "a".into(), description: String::new(), text: "own".into() }],
            decode: map(json!({ "instructions": "Own.", "mcpServers": { "two": { "command": "x" } }, "skills": ["/mine"] })),
            ..Settings::default()
        };
        let s = merged(own, &shared(), "http://127.0.0.1:1/mcp");
        assert_eq!(s.prompts.iter().map(|p| &*p.text).collect::<Vec<_>>(), ["own", "shared"]);
        let wanted = json!({
            "instructions": "All.\n\nOwn.", "mcp_servers": { "one": { "url": "https://1" }, "two": { "command": "x" } }, "skills": ["/mine", "/s"], "agents": ["/a"],
            "near_servers": ["http://127.0.0.1:1/mcp"], "address": "https://hub/v1", "key": "tdb_1",
        });
        assert_eq!(Value::Object(s.decode), wanted);
        assert!(!s.away && merged(Settings::default(), &Shared { away: true, ..shared() }, "").away);
    }
    #[test]
    fn our_key_goes_only_to_the_hub() {
        let own = Settings { decode: map(json!({ "address": "https://other/v1" })), ..Settings::default() };
        let s = merged(own, &shared(), "");
        assert_eq!((&s.decode["address"], s.decode.get("key")), (&json!("https://other/v1"), None));
        let s = merged(Settings { decode: map(json!({ "key_command": "x", "key": "sk" })), ..Settings::default() }, &shared(), "");
        assert_eq!((&s.decode["key"], s.decode.get("key_command")), (&json!("tdb_1"), None));
    }
    #[test]
    fn servers_for_other_agents() {
        let var = |n: &str| (n == "HOME").then(|| "/h".to_string());
        let s = json!({ "command": "npx", "args": ["-y", "${HOME}/x", "${NO}"], "env": { "A": "${HOME}" } });
        assert_eq!(for_acp("n", &s, &var), json!({ "name": "n", "command": "npx", "args": ["-y", "/h/x", "${NO}"], "env": [{ "name": "A", "value": "/h" }] }));
        let s = json!({ "type": "http", "url": "https://x", "headers": { "K": "v" } });
        assert_eq!(for_acp("n", &s, &var), json!({ "type": "http", "name": "n", "url": "https://x", "headers": [{ "name": "K", "value": "v" }] }));
    }
}
