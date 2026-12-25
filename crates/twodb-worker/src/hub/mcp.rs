//! `decode-mcp`: the memory for every agent, as an MCP server. One JSON message in, at most one out; who asks is known already.
use super::{Memory, Place, now};
use serde_json::{Value, json};
use twodb_client::contract::{Error, Result};

const VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];
/// Every request to a model pays for the titles.
const TITLES: usize = 200;

/// `None` for a notification. Without `memory`, the worker is not signed in to a hub.
pub async fn answer(memory: Option<&Memory>, place: &Place, m: &Value) -> Option<Value> {
    let id = m.get("id").filter(|i| !i.is_null())?;
    let result = match m["method"].as_str().unwrap_or_default() {
        "initialize" => {
            let asked = m["params"]["protocolVersion"].as_str().unwrap_or_default();
            let version = VERSIONS.iter().find(|v| **v == asked).unwrap_or(&VERSIONS[0]);
            Ok(json!({
                "protocolVersion": version, "capabilities": { "tools": {} }, "serverInfo": { "name": "decode", "version": env!("CARGO_PKG_VERSION") },
                "instructions": instructions(memory, place).await,
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": if memory.is_some() { tools() } else { json!([]) } })),
        "tools/call" => match call(memory, place, &m["params"]).await {
            Ok(text) => Ok(json!({ "content": [{ "type": "text", "text": text }] })),
            Err(e) => {
                if let Some(d) = &e.detail {
                    tracing::warn!(code = %e.code, "memory: {d}");
                }
                Ok(json!({ "content": [{ "type": "text", "text": e.message }], "isError": true }))
            }
        },
        _ => Err(json!({ "code": -32601, "message": "There is no such method." })),
    };
    Some(match result {
        Ok(r) => json!({ "jsonrpc": "2.0", "id": id, "result": r }),
        Err(e) => json!({ "jsonrpc": "2.0", "id": id, "error": e }),
    })
}

/// The titles, so that an agent knows what it can read.
async fn instructions(memory: Option<&Memory>, place: &Place) -> String {
    let Some(m) = memory else { return String::new() };
    let all = m.list(place).await.unwrap_or_default();
    let mut out = String::from(
        "Memories from earlier sessions. Only their titles are here; read one with `read_memory` when it may matter. Save what will be useful in later sessions with `add_memory`: decisions of the \
         user, facts that were hard to find. Not what is in the code anyway, and never passwords: everybody in the workspace can read them.",
    );
    if all.is_empty() {
        out += "\n\nThere are none yet.";
    }
    for (level, name) in [("global", "For every project (`global`)"), ("folder", "For this project (`folder`)"), ("session", "Only for this session (`session`)")] {
        let here: Vec<_> = all.iter().filter(|e| e.level == level).collect();
        if here.is_empty() {
            continue;
        }
        out += &format!("\n\n{name}:");
        for e in here.iter().take(TITLES) {
            out += &format!("\n- {}", e.title);
        }
        if here.len() > TITLES {
            out += &format!("\n- .. and {} more, see `list_memories`", here.len() - TITLES);
        }
    }
    out
}

fn tools() -> Value {
    let level = json!({ "type": "string", "enum": ["global", "folder", "session"], "description": "global: every project. folder: this project, on all machines. session: only this session, e.g. working notes" });
    let title = json!({ "type": "string", "description": "At most 120 characters" });
    let tool = |name: &str, about: &str, properties: Value, required: &[&str]| {
        json!({ "name": name, "description": about, "inputSchema": { "type": "object", "properties": properties, "required": required, "additionalProperties": false } })
    };
    json!([
        tool("list_memories", "Lists the titles of all memories that count here, with their level and age.", json!({}), &[]),
        tool("read_memory", "Gives the text of a memory. Without a level: that of the session, then of the folder, then the global one.", json!({ "title": title, "level": level }), &["title"]),
        tool("add_memory", "Saves something for later sessions.", json!({ "level": level, "title": title, "text": { "type": "string", "description": "At most 20,000 characters" } }), &["level", "title", "text"]),
        tool("update_memory", "Changes the text or the title of a memory.", json!({ "level": level, "title": title, "new_title": title, "text": { "type": "string" } }), &["level", "title"]),
        tool("delete_memory", "Deletes a memory that is wrong or not needed any more.", json!({ "level": level, "title": title }), &["level", "title"]),
    ])
}
async fn call(memory: Option<&Memory>, place: &Place, p: &Value) -> Result<String> {
    let m = memory.ok_or_else(|| Error::new("memory.off", "This machine is not signed in to a TwoDB server, so there is no memory."))?;
    let given = |name: &str| p["arguments"][name].as_str();
    let need = |name: &str| given(name).ok_or_else(|| Error::new("memory.input", format!("`{name}` is missing.")));
    match p["name"].as_str().unwrap_or_default() {
        "list_memories" => {
            let all = m.list(place).await?;
            let age = |at: i64| match (now() - at) / 86_400_000 {
                ..=0 => "today".to_string(),
                1 => "yesterday".into(),
                n => format!("{n} days ago"),
            };
            Ok(if all.is_empty() { "There are none.".into() } else { all.iter().map(|e| format!("- {} ({}, {})", e.title, e.level, age(e.edited_at))).collect::<Vec<_>>().join("\n") })
        }
        "read_memory" => m.read(place, given("level"), need("title")?).await,
        "add_memory" => m.add(place, need("level")?, need("title")?, need("text")?).await.map(|_| "Saved.".into()),
        "update_memory" => m.update(place, need("level")?, need("title")?, given("new_title"), given("text")).await.map(|_| "Changed.".into()),
        "delete_memory" => m.delete(place, need("level")?, need("title")?).await.map(|_| "Deleted.".into()),
        _ => Err(Error::new("memory.tool", "There is no such tool.")),
    }
}
