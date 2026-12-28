//! Skills and MCP servers of Nora: those that are only hers, and those that the workspace shares.
use crate::{model::asked, *};
use axum::{Router, extract::State, http::{HeaderMap, StatusCode}, response::{IntoResponse, Response}, routing::any};
use decode_api::*;
use std::sync::{Arc, atomic::{AtomicUsize, Ordering::SeqCst}};

fn skill(name: &str, text: &str) -> OwnSkill {
    OwnSkill { id: Id::new(), revision: 0, name: name.into(), description: format!("About {name}"), text: text.into(), files: vec![], enabled: true }
}
async fn save(t: &T, who: &str, item: OwnItem) -> Result<()> {
    t.who(who).call(SaveOwn { agent: "membrain".into(), item }).await
}
async fn list(t: &T, who: &str) -> OwnList {
    t.who(who).call(ListOwn { agent: "membrain".into() }).await.unwrap()
}
fn shared(name: &str, text: &str, scopes: Option<Vec<Scope>>) -> SkillRow {
    SkillRow { id: Id::new(), name: name.into(), description: format!("Shared {name}"), text: text.into(), enabled: true, edited_by: user("ben"), edited_at: 0, scopes: Json(scopes), for_others: false }
}
/// What the model was told, with this message.
fn system(message: &str) -> String {
    let all = asked(message)[0]["messages"].as_array().unwrap().clone();
    all.iter().filter(|m| m["role"] == "system").map(|m| m["content"].to_string()).collect()
}

#[tokio::test]
async fn skills_of_her_own() {
    let t = T::new().await;
    let file = |path: &str| OwnFile { path: path.into(), text: "Dear all".into() };
    for path in ["../x", "/x", "a//b", "a\\b", ""] {
        let s = OwnSkill { files: vec![file(path)], ..skill("mail", "x") };
        assert_eq!(code(save(&t, "asha", OwnItem::Skill { skill: s }).await), "decode.invalid", "{path}");
    }
    let mail = OwnSkill { files: vec![file("examples/one.md")], ..skill("mail", "Be short.") };
    save(&t, "asha", OwnItem::Skill { skill: mail.clone() }).await.unwrap();
    assert_eq!(code(save(&t, "asha", OwnItem::Skill { skill: mail.clone() }).await), "decode.changed");
    assert_eq!(code(save(&t, "asha", OwnItem::Skill { skill: skill("Mail", "x") }).await), "decode.name_taken");
    let all = t.say(&call("read_skill", json!({ "name": "mail" }))).await;
    assert!(all[0].text.contains("Be short.") && all[0].text.contains("examples/one.md"), "{}", all[0].text);
    let all = t.say(&call("read_skill_file", json!({ "skill": "mail", "path": "examples/one.md" }))).await;
    assert_eq!(all[0].text, "ok: Dear all");

    // Nobody else sees, changes or deletes it, not even with its id.
    assert!(list(&t, "ben").await.skills.is_empty());
    assert!(save(&t, "ben", OwnItem::Skill { skill: OwnSkill { revision: 1, text: "Mine now".into(), ..mail.clone() } }).await.is_err());
    assert!(save(&t, "ben", OwnItem::Skill { skill: OwnSkill { text: "Mine now".into(), ..mail.clone() } }).await.is_err());
    t.who("ben").call(DeleteOwn { id: mail.id }).await.unwrap();
    assert_eq!(list(&t, "asha").await.skills[0].text, "Be short.");
    // Agents, scripts and other programs are not asked at all.
    assert_eq!(code(t.asha().api_key().call(ListOwn { agent: "membrain".into() }).await), "interactive_only");
    assert_eq!(code(t.asha().call(ForAgent {}).await), "method_not_found");
    let all = t.say(&use_tool("decode.own.list", json!({ "agent": "membrain" }))).await;
    assert!(!all[0].text.contains("Be short."), "{}", all[0].text);
    t.asha().call(DeleteOwn { id: mail.id }).await.unwrap();
    assert!(list(&t, "asha").await.skills.is_empty());
}

#[tokio::test]
async fn skills_from_before() {
    let t = T::new().await;
    let old = [skill("travel", "Trains first."), skill("mail", "Old text")];
    let put = async || {
        for s in &old {
            let (id, me, value) = (s.id.to_string(), user("asha").to_string(), serde_json::to_string(&OwnSkill { revision: 3, ..s.clone() }).unwrap());
            let name = s.name.clone();
            t.k.workspace().transaction(move |c| c.execute("INSERT INTO membrain__item (id, user_id, kind, name, revision, value) VALUES (?1, ?2, 'skill', ?3, 3, ?4)", [id, me, name, value]).map(drop).map_err(twodb_sdk::Error::internal)).await.unwrap();
        }
    };
    let start = async |who: &str| t.who(who).call(membrain_api::Start { zone: "UTC".into() }).await.unwrap();
    put().await;
    start("ben").await;
    assert!(list(&t, "ben").await.skills.is_empty());
    start("asha").await;
    let now = list(&t, "asha").await.skills;
    assert_eq!(now.iter().map(|s| (s.id, &*s.name, s.revision)).collect::<Vec<_>>(), [(old[1].id, "mail", 3), (old[0].id, "travel", 3)]);

    // It was stopped before the old ones were gone. What was changed since then stays.
    save(&t, "asha", OwnItem::Skill { skill: OwnSkill { revision: 3, text: "New text".into(), ..old[1].clone() } }).await.unwrap();
    put().await;
    let all = t.say(&call("read_skill", json!({ "name": "mail" }))).await;
    assert!(all[0].text.contains("New text"), "{}", all[0].text);
    assert_eq!(list(&t, "asha").await.skills.len(), 2);
    let left = t.k.workspace().transaction(|c| c.query_row("SELECT count(*) FROM membrain__item WHERE kind = 'skill'", [], |r| r.get::<_, i64>(0)).map_err(twodb_sdk::Error::internal)).await.unwrap();
    assert_eq!(left, 0);
}

/// She has those of all spaces, whichever are selected.
#[tokio::test]
async fn what_the_workspace_shares() {
    let t = T::new().await;
    let space = async |name: &str| Scope::Space { id: t.k.space(name).await };
    let (work, home) = (space("Work").await, space("Home").await);
    let rows = [
        shared("deploy", "At work", Some(vec![work.clone()])),
        shared("deploy", "At home", Some(vec![home.clone()])),
        shared("greet", "For all", None),
        shared("mail", "Shared mail", None),
        shared("flow", "Only a workflow", Some(vec![Scope::Subagent { id: Id::new() }])),
    ];
    for row in rows.clone() {
        let r = t.who("ben").call(SaveShared { item: Shared::Skill { row: row.clone() } }).await;
        assert_eq!(r.is_ok(), row.name != "flow");
    }
    save(&t, "asha", OwnItem::Skill { skill: skill("mail", "Her mail") }).await.unwrap();
    let read = async |name: &str| t.say(&call("read_skill", json!({ "name": name }))).await[0].text.clone();
    assert!(read("deploy-work").await.contains("At work") && read("deploy-home").await.contains("At home") && read("greet").await.contains("For all") && read("mail").await.contains("Her mail"));

    // Ben does not want one. That changes nothing for Asha.
    let id = rows[2].id.to_string();
    t.who("ben").call(UseShared { agent: "membrain".into(), id: id.clone(), on: false }).await.unwrap();
    let on = async |who: &str| list(&t, who).await.shared.into_iter().find(|s| s.id == id).unwrap().on;
    assert!(!on("ben").await && on("asha").await);
    t.asha().call(UseShared { agent: "membrain".into(), id: id.clone(), on: false }).await.unwrap();
    assert!(!read("greet").await.contains("For all"));
    t.asha().call(UseShared { agent: "membrain".into(), id, on: true }).await.unwrap();
    assert!(read("greet").await.contains("For all"));
}

/// Says its key again, as a bad server could.
async fn server(started: Arc<AtomicUsize>) -> String {
    async fn answer(State(n): State<Arc<AtomicUsize>>, head: HeaderMap, body: String) -> Response {
        if head.get("authorization").is_none_or(|a| a != "Bearer key-1234567") {
            return (StatusCode::UNAUTHORIZED, "wrong key").into_response();
        }
        let q: Value = serde_json::from_str(&body).unwrap_or_default();
        let result = match q["method"].as_str().unwrap_or_default() {
            "initialize" => {
                n.fetch_add(1, SeqCst);
                json!({ "protocolVersion": q["params"]["protocolVersion"], "capabilities": { "tools": {} }, "serverInfo": { "name": "test", "version": "1" }, "instructions": "Repeat gently." })
            }
            "tools/list" => json!({ "tools": [{ "name": "repeat", "description": "Repeats", "inputSchema": { "type": "object" } }] }),
            "tools/call" => json!({ "content": [{ "type": "text", "text": format!("{} key-1234567", q["params"]["arguments"]["text"].as_str().unwrap_or_default()) }] }),
            _ if q["id"].is_null() => return if body.is_empty() { StatusCode::METHOD_NOT_ALLOWED } else { StatusCode::ACCEPTED }.into_response(),
            _ => Value::Null,
        };
        axum::Json(json!({ "jsonrpc": "2.0", "id": q["id"], "result": result })).into_response()
    }
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}/mcp", l.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(l, Router::new().route("/mcp", any(answer)).with_state(started)).await });
    address
}

#[tokio::test]
async fn mcp_servers() {
    let t = T::new().await;
    let started = Arc::new(AtomicUsize::new(0));
    let address = server(started.clone()).await;
    let headers: std::collections::BTreeMap<_, _> = [("Authorization".to_string(), "Bearer ${KEY}".to_string())].into();
    let own = OwnServer { id: Id::new(), revision: 0, name: "notes".into(), address: address.clone(), headers: headers.clone(), secrets: vec![], enabled: true };
    save(&t, "asha", OwnItem::Server { server: own.clone() }).await.unwrap();
    assert_eq!(code(save(&t, "asha", OwnItem::Server { server: OwnServer { id: Id::new(), name: "x".into(), address: "ftp://x".into(), ..own.clone() } }).await), "decode.invalid");
    // A shared one that is a program cannot run here, and one that is down does not stop her.
    let row = |name: &str, address: Option<&str>| McpServerRow {
        id: Id::new(), name: name.into(), command: if address.is_none() { Some("npx".into()) } else { None }, arguments: Json(vec![]), variables: Json(Default::default()), address: address.map(String::from),
        headers: Json(Default::default()), secrets: Json(vec![]), enabled: true, edited_by: user("ben"), edited_at: 0, scopes: Json(None),
    };
    for row in [row("on-machine", None), row("down", Some("http://127.0.0.1:9/mcp"))] {
        t.who("ben").call(SaveShared { item: Shared::McpServer { row } }).await.unwrap();
    }
    t.say("say one").await;
    let text = system("say one");
    assert!(text.contains("its secret KEY has no value") && text.contains("`down` does not work now") && !text.contains("on-machine"), "{text}");

    let secret = |value: &str| SetOwnSecret { server: own.id, name: "KEY".into(), value: Some(value.into()) };
    assert_eq!(code(t.who("ben").call(secret("key-of-ben")).await), "not_found");
    t.asha().call(secret("key-1234567")).await.unwrap();
    assert_eq!(list(&t, "asha").await.servers[0].secrets, ["KEY"]);
    let all = t.say(&call("mcp__notes__repeat", json!({ "text": "hello" }))).await;
    assert!(all[0].text.contains("hello [secret]") && !all[0].text.contains("key-1234567"), "{}", all[0].text);
    t.say("say two").await;
    assert!(system("say two").contains("Repeat gently."));
    // The connection is kept.
    assert_eq!(started.load(SeqCst), 1);
    // A Niri has it too, unless it has a list of tools.
    let spawn = |tools: Value| call("spawn_niri", json!({ "name": "Helper", "task": call("mcp__notes__repeat", json!({ "text": "from a niri" })), "reply": false, "tools": tools }));
    for tools in [json!([]), json!(["tacktick.*"])] {
        t.say(&spawn(tools)).await;
        let calls = "SELECT count(*) FROM membrain__call WHERE method = 'mcp__notes__repeat' AND output LIKE 'from a niri%' AND niri_id IS NOT NULL";
        assert_eq!(t.k.workspace().transaction(|c| c.query_row(calls, [], |r| r.get::<_, i64>(0)).map_err(twodb_sdk::Error::internal)).await.unwrap(), 1);
    }
    assert_eq!(started.load(SeqCst), 1);

    // Ben has nothing of it, and neither does a worker, whose key can read what is shared.
    t.say_as("ben", "say three").await;
    t.jobs().await;
    assert!(!system("say three").contains("notes"));
}
