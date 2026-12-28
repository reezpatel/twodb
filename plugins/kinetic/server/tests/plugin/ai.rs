//! Questions and agents, with a provider that is made up.
use crate::{machines::{machine, work}, *};
use decode_api::{McpServerRow, SaveShared, Scope, SetSecret, Shared, SkillRow};
use std::sync::{LazyLock, Mutex};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener};
use tworouter_core::{Provider, Registry, Settings};

/// Everything the provider was asked, of all tests.
static ASKED: LazyLock<Mutex<Vec<Value>>> = LazyLock::new(Mutex::default);
/// One for all tests, because the registry can only be set once.
pub static FAKE: LazyLock<()> = LazyLock::new(|| {
    let (to, from) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            to.send(l.local_addr().unwrap()).unwrap();
            loop {
                let (mut s, _) = l.accept().await.unwrap();
                tokio::spawn(async move {
                    let (mut got, mut part) = (vec![], [0u8; 65536]);
                    loop {
                        let n = s.read(&mut part).await.unwrap_or(0);
                        got.extend_from_slice(&part[..n]);
                        let text = String::from_utf8_lossy(&got).into_owned();
                        if let Some((head, body)) = text.split_once("\r\n\r\n") {
                            let size = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length: ").and_then(|n| n.parse::<usize>().ok())).unwrap_or(0);
                            if body.len() >= size {
                                let (status, kind, answer) = if head.contains("/models") {
                                    ("200 OK", "application/json", json!({ "data": [{ "id": "big", "context_length": 100_000 }] }).to_string())
                                } else {
                                    answer(serde_json::from_str(body).unwrap()).await
                                };
                                let _ = s.write_all(format!("HTTP/1.1 {status}\r\nConnection: close\r\nContent-Type: {kind}\r\nContent-Length: {}\r\n\r\n{answer}", answer.len()).as_bytes()).await;
                                return;
                            }
                        }
                        if n == 0 {
                            return;
                        }
                    }
                });
            }
        })
    });
    let url = Box::leak(format!("http://{}", from.recv().unwrap()).into_boxed_str());
    tworouter::use_registry(Registry::standard(&Settings::default()).with(Provider::new("fake", "Fake", url).models_dev(None)));
});

/// Follows the lines of the first message, one for each round: `say x`, `call <tool> <input>`, `slow`, `unforced`, `down`.
async fn answer(v: Value) -> (&'static str, &'static str, String) {
    ASKED.lock().unwrap().push(v.clone());
    let all = v["messages"].as_array().unwrap();
    let first = all.iter().find(|m| m["role"] == "user").unwrap();
    let text = first["content"].as_str().map(String::from).unwrap_or_else(|| first["content"][0]["text"].as_str().unwrap().into());
    let refuse = |status, why: &str| (status, "application/json", json!({ "error": { "message": why } }).to_string());
    let lines: Vec<&str> = text.lines().collect();
    if lines[0] == "unforced" && v["tool_choice"].is_object() {
        return refuse("400 Bad Request", "tool_choice is not supported");
    }
    let lines = &lines[(lines[0] == "unforced") as usize..];
    let round = all.iter().filter(|m| m["role"] == "assistant").count();
    let line = lines.get(round).or(lines.last()).unwrap();
    let (word, rest) = line.split_once(' ').unwrap_or((line, ""));
    let delta = match word {
        "say" => json!({ "content": rest }),
        "call" => {
            let (tool, input) = rest.split_once(' ').unwrap_or((rest, "{}"));
            json!({ "tool_calls": [{ "index": 0, "id": format!("c{round}"), "function": { "name": tool, "arguments": input } }] })
        }
        "slow" => {
            tokio::time::sleep(Duration::from_secs(30)).await;
            json!({ "content": "at last" })
        }
        "down" => return refuse("500 Internal Server Error", "it is down"),
        _ => panic!("{line}"),
    };
    let data = |v: Value| format!("data: {v}\n\n");
    let end = data(json!({ "choices": [{ "index": 0, "delta": {}, "finish_reason": "stop" }] })) + &data(json!({ "choices": [], "usage": { "prompt_tokens": 100, "completion_tokens": 10 } })) + "data: [DONE]\n\n";
    ("200 OK", "text/event-stream", data(json!({ "choices": [{ "index": 0, "delta": delta }] })) + &end)
}

async fn new() -> T {
    let t = T::new().await;
    let c = tworouter_api::CreateConnection { name: "fake".into(), provider: "fake".into(), base_url: None, fields: [("api_key".to_string(), "k".to_string())].into(), default_model: None };
    t.asha().call(c).await.unwrap();
    t
}
fn question(prompt: &str, answer: Option<Value>) -> Step {
    does("ask", Does::Ask { model: "fake/big".into(), prompt: prompt.into(), answer: answer.map(Json) })
}
fn agent(prompt: &str, answer: Option<Value>, tools: AgentTools) -> Step {
    does("agent", Does::Agent { model: "fake/big".into(), instructions: "Be brief.".into(), prompt: prompt.into(), answer: answer.map(Json), tools, rounds: 20 })
}
/// Runs a workflow with only this step.
async fn alone(t: &T, s: Step) -> Seen<'_> {
    let id = t.published(chain(vec![s])).await;
    let run = t.start(id, json!({ "name": "Asha" })).await;
    t.jobs().await;
    t.run(run).await
}
fn urgent() -> Value {
    json!({ "type": "object", "required": ["urgent"], "properties": { "urgent": { "type": "boolean" }, "why": { "type": "string" } } })
}
fn why(r: &Seen) -> String {
    assert_eq!(r.state(), RunState::Failed, "{:?}", r.d);
    r.d.info.about.clone().unwrap()
}

#[tokio::test]
async fn questions() {
    let t = new().await;
    let r = alone(&t, question("say Hello {{ trigger.name }}", None)).await;
    assert_eq!(r.output("ask").await, json!("Hello Asha"));
    assert_eq!(r.value(r.step("ask"), Which::Log).await, json!({ "model": "fake/big", "input": 100, "output": 10, "requests": 1 }));
    // With fields, also after a wrong answer, or as a text.
    let r = alone(&t, question("call answer {\"urgent\": \"yes\"}\ncall answer {\"urgent\": true}", Some(urgent()))).await;
    assert_eq!(r.output("ask").await, json!({ "urgent": true }));
    assert_eq!(r.value(r.step("ask"), Which::Log).await["requests"], 2);
    let r = alone(&t, question("say I think so\nsay ```json\ncall answer {\"urgent\": false}", Some(urgent()))).await;
    assert_eq!(r.output("ask").await, json!({ "urgent": false }));
    // A single value, which gets a field around it.
    let r = alone(&t, question("call answer {\"result\": [1, 2]}", Some(json!({ "type": "array", "items": { "type": "integer" } })))).await;
    assert_eq!(r.output("ask").await, json!([1, 2]));
    // A model that cannot be forced.
    let r = alone(&t, question("unforced\ncall answer {\"urgent\": true}", Some(urgent()))).await;
    assert_eq!(r.output("ask").await, json!({ "urgent": true }), "{:?}", r.d);
    assert!(why(&alone(&t, question("call answer {}", Some(urgent()))).await).contains("`urgent` is missing"));
    assert!(why(&alone(&t, Step { does: Does::Ask { model: "fake2/x".into(), prompt: "say x".into(), answer: None }, ..question("", None) }).await).len() > 5);
}

#[tokio::test]
async fn an_agent_with_actions() {
    let t = new().await;
    let board = t.asha().call(tacktick_api::CreateBoard { name: "Board".into(), prefix: "TT".into(), mode: "task".into() }).await.unwrap().board.id;
    let task = format!(
        "call find_choices {{\"tool\": \"tacktick_ticket_create\", \"field\": \"board\"}}\ncall tacktick_ticket_create {{\"board\": \"{board}\", \"title\": \"From an agent\"}}\ncall tacktick_ticket_create {{\"title\": \"No board\"}}\ncall engage_mail_send {{}}\ncall finish {{\"urgent\": 1}}\ncall finish {{\"urgent\": true}}\nsay this is never asked for"
    );
    let tools = AgentTools { actions: vec!["tacktick.ticket.create".into()], ..AgentTools::default() };
    let r = alone(&t, agent(&task, Some(urgent()), tools)).await;
    assert_eq!((r.state(), r.output("agent").await), (RunState::Done, json!({ "urgent": true })), "{:?}", r.d);
    let p = t.asha().call(tacktick_api::ListTickets { board: None, filter: Default::default(), sort: String::new(), after: None, count: 100 }).await.unwrap();
    assert_eq!(p.tickets.len(), 1);
    // What it did can be read, and it had only the tools of its step.
    let log = r.value(r.step("agent"), Which::Log).await;
    let results: Vec<_> = log.as_array().unwrap().iter().filter(|e| e["item"]["type"] == "result").map(|e| e["item"]["output"].to_string()).collect();
    assert_eq!(results.len(), 6, "{log}");
    assert!(results[0].contains("Board") && results[3].contains("There is no tool") && results[4].contains("urgent"), "{results:#?}");
    let asked = ASKED.lock().unwrap().iter().rfind(|a| a.to_string().contains("From an agent")).unwrap().clone();
    let names: Vec<_> = asked["tools"].as_array().unwrap().iter().map(|t| t["function"]["name"].as_str().unwrap().to_string()).collect();
    assert_eq!(names, ["update_plan", "compact", "finish", "tacktick_ticket_create", "find_choices"]);
}

#[tokio::test]
async fn how_an_agent_ends() {
    let t = new().await;
    // It is reminded once.
    let r = alone(&t, agent("say I am done\ncall finish {\"result\": \"good\"}", None, AgentTools::default())).await;
    assert_eq!(r.output("agent").await, json!("good"));
    // Without fields, what it wrote is the result. With fields, that is a failure.
    let r = alone(&t, agent("say I am done", None, AgentTools::default())).await;
    assert_eq!(r.output("agent").await, json!("I am done"));
    assert!(why(&alone(&t, agent("say I am done", Some(urgent()), AgentTools::default())).await).contains("without a result"));
    let mut s = agent("call update_plan {\"steps\": []}\ncall nothing {}\ncall update_plan {\"steps\": []}\ncall nothing {}", None, AgentTools::default());
    if let Does::Agent { rounds, .. } = &mut s.does {
        *rounds = 3;
    }
    assert!(why(&alone(&t, s).await).contains("limit of 3 rounds"));
    assert!(why(&alone(&t, agent("say x", None, AgentTools { mcp_servers: vec![Id::new()], ..AgentTools::default() })).await).contains("does not exist"));
}

#[tokio::test]
async fn mcp_servers_skills_and_commands() {
    let t = new().await;
    let w = machine(&t, "divine").await;
    let mine = user("asha");
    let server = |name: &str, address: Option<String>| McpServerRow {
        id: Id::new(), name: name.into(), command: if address.is_none() { Some("npx".into()) } else { None }, arguments: Json(vec![]), variables: Json(Default::default()), address,
        headers: Json([("Authorization".to_string(), "Bearer ${KEY}".to_string())].into()), secrets: Json(vec![]), enabled: true, edited_by: mine, edited_at: 0, scopes: Json(None),
    };
    let (mcp, program) = (server("test", Some(t.world.url("/mcp"))), server("prog", None));
    let mut program = program;
    program.headers = Json(Default::default());
    let skill = SkillRow { id: Id::new(), name: "greet".into(), description: "How to greet".into(), text: "Say Namaste.".into(), enabled: true, edited_by: mine, edited_at: 0, scopes: Json(None), for_others: false };
    for item in [Shared::McpServer { row: mcp.clone() }, Shared::McpServer { row: program.clone() }, Shared::Skill { row: skill.clone() }] {
        t.asha().call(SaveShared { item }).await.unwrap();
    }
    let tools = AgentTools { mcp_servers: vec![mcp.id], skills: vec![skill.id], commands: true, machine: Some(w), ..AgentTools::default() };
    let task = "call mcp__test__repeat {\"text\": \"hello\"}\ncall read_skill {\"name\": \"greet\"}\ncall run_command {\"command\": \"echo $((6*7)); exit 3\"}\ncall finish {\"result\": \"ok\"}";
    // The secret is missing.
    assert!(why(&alone(&t, agent(task, None, tools.clone())).await).contains("KEY"));
    t.asha().call(SetSecret { server: mcp.id, name: "KEY".into(), value: Some("wrong-123456".into()) }).await.unwrap();
    let text = why(&alone(&t, agent(task, None, tools.clone())).await);
    assert!(text.contains("\"test\" does not work") && !text.contains("wrong-123456"), "{text}");
    t.asha().call(SetSecret { server: mcp.id, name: "KEY".into(), value: Some("key-1234567".into()) }).await.unwrap();

    let id = t.published(chain(vec![agent(task, None, tools.clone())])).await;
    let run = t.start(id, Value::Null).await;
    // The command is waited for, so the machine has to work at the same time.
    tokio::join!(t.jobs(), async {
        for _ in 0..100 {
            if work(&t, "divine").await > 0 {
                return;
            }
        }
        panic!("no command came");
    });
    let r = t.run(run).await;
    assert_eq!(r.state(), RunState::Done, "{:?}", r.d);
    let log = r.value(r.step("agent"), Which::Log).await.to_string();
    assert!(log.contains("hello [secret]") && log.contains("Namaste") && log.contains("42") && log.contains("code 3") && !log.contains("key-1234567"), "{log}");
    assert!(why(&alone(&t, agent("say x", None, AgentTools { mcp_servers: vec![program.id], ..AgentTools::default() })).await).contains("it is a program"));
    // Nobody can ask for the secrets from outside.
    refused(t.asha().call(decode_api::SecretsForPlugin { server: mcp.id }).await, "method_not_found");
}

/// Skills and servers can be for a space, or for one workflow without being chosen there.
#[tokio::test]
async fn what_is_only_for_some() {
    let t = new().await;
    let agents = async || t.asha().call(decode_api::Start {}).await.unwrap().agents;
    // The text of the skill, or the answer of the tool that it does not exist.
    let graph = |skills| chain(vec![agent("call read_skill {\"name\": \"greet\"}\ncall mcp__near__repeat {\"text\": \"hello\"}\ncall finish {\"result\": \"ok\"}", None, AgentTools { skills, ..AgentTools::default() })]);
    let (one, two) = (t.published(graph(vec![])).await, t.published(graph(vec![])).await);
    t.jobs().await;
    let name = |id: Id<Workflow>| format!("kinetic/{id}");
    assert_eq!(agents().await.len(), 2);

    let only = |scope: Scope| Json(Some(vec![scope]));
    let skill = |text: &str, scopes| SkillRow { id: Id::new(), name: "greet".into(), description: "How to greet".into(), text: text.into(), enabled: true, edited_by: user("asha"), edited_at: 0, scopes, for_others: false };
    let mine = || only(Scope::Agent { name: name(one) });
    let (near, all, away) = (skill("Say Namaste.", mine()), skill("Say Hello.", Json(None)), skill("Say Bye.", only(Scope::Space { id: t.k.space("Elsewhere").await })));
    let server = McpServerRow {
        id: Id::new(), name: "near".into(), command: None, arguments: Json(vec![]), variables: Json(Default::default()), address: Some(t.world.url("/mcp")),
        headers: Json([("Authorization".to_string(), "Bearer key-1234567".to_string())].into()), secrets: Json(vec![]), enabled: true, edited_by: user("asha"), edited_at: 0, scopes: mine(),
    };
    // For a program there is no machine here. It was not chosen, so the workflow still runs.
    let program = McpServerRow { id: Id::new(), name: "program".into(), command: Some("npx".into()), address: None, headers: Json(Default::default()), ..server.clone() };
    for item in [Shared::Skill { row: near.clone() }, Shared::Skill { row: all.clone() }, Shared::Skill { row: away.clone() }, Shared::McpServer { row: server }, Shared::McpServer { row: program }] {
        t.asha().call(SaveShared { item }).await.unwrap();
    }
    let log = async |id| {
        let run = t.start(id, Value::Null).await;
        t.jobs().await;
        let r = t.run(run).await;
        assert_eq!(r.state(), RunState::Done, "{:?}", r.d);
        r.value(r.step("agent"), Which::Log).await.to_string()
    };
    let text = log(one).await;
    assert!(text.contains("Namaste") && text.contains("hello") && !text.contains("Say Hello"), "{text}");
    let text = log(two).await;
    assert!(!text.contains("Namaste") && !text.contains("Say Hello") && !text.contains("near: hello"), "{text}");
    // One that is chosen has the same name as its own, which is nearer.
    let text = log(t.published(graph(vec![all.id])).await).await;
    assert!(text.contains("Say Hello") && !text.contains("Namaste"), "{text}");
    assert!(why(&alone(&t, agent("say x", None, AgentTools { skills: vec![away.id], ..AgentTools::default() })).await).contains("only for other spaces"));

    // Deleted there, it leaves the list.
    let before = agents().await.len();
    t.asha().call(DeleteWorkflow { id: one }).await.unwrap();
    t.jobs().await;
    let now = agents().await;
    assert!(now.len() == before - 1 && !now.iter().any(|a| a.name == name(one)));
}

/// The server stops in the middle of a request to the model, and the run is stopped by a user.
#[tokio::test]
async fn an_agent_that_is_interrupted() {
    let t = new().await;
    let id = t.published(chain(vec![agent("call update_plan {\"steps\": []}\nslow", None, AgentTools::default())])).await;
    let run = t.start(id, Value::Null).await;
    assert!(tokio::time::timeout(Duration::from_secs(3), t.jobs()).await.is_err());
    let count = async || t.run(run).await.value(t.run(run).await.step("agent"), Which::Log).await.as_array().unwrap().len();
    let before = count().await;
    assert!(before >= 3, "{before}");
    // As at the next start.
    t.k.workspace().transaction(|c| c.execute("UPDATE _kernel_job SET state = 0, tries = max(tries - 1, 0) WHERE state = 1", []).map(drop).map_err(Error::internal)).await.unwrap();
    let ((), ()) = tokio::join!(t.jobs(), async {
        tokio::time::sleep(Duration::from_secs(1)).await;
        t.asha().call(StopRun { id: run }).await.unwrap();
    });
    assert_eq!(t.run(run).await.state(), RunState::Stopped);
    // It did not begin anew.
    assert_eq!(count().await, before);
}

/// Killed at any time, it still ends right, and an action with an id happens once.
#[tokio::test]
async fn an_agent_that_is_killed() {
    let t = new().await;
    let board = t.asha().call(tacktick_api::CreateBoard { name: "Board".into(), prefix: "TT".into(), mode: "task".into() }).await.unwrap().board.id;
    let task = format!("call tacktick_ticket_create {{\"board\": \"{board}\", \"title\": \"Once\"}}\ncall update_plan {{\"steps\": []}}\ncall finish {{\"result\": \"ok\"}}");
    let id = t.create_with(chain(vec![agent(&task, None, AgentTools { actions: vec!["tacktick.ticket.create".into()], ..AgentTools::default() })]), Rules { at_once: 20, ..Rules::default() }).await;
    t.publish("asha", id).await;
    let mut runs = vec![];
    for n in 0..20u64 {
        let run = t.start(id, Value::Null).await;
        runs.push(run);
        let _ = tokio::time::timeout(Duration::from_millis(2 + n * 3), t.k.run_jobs()).await;
        tokio::time::sleep(Duration::from_millis(20)).await;
        t.k.workspace().transaction(|c| c.execute("UPDATE _kernel_job SET state = 0, tries = max(tries - 1, 0) WHERE state = 1", []).map(drop).map_err(Error::internal)).await.unwrap();
        t.jobs().await;
    }
    for r in &runs {
        let r = t.run(*r).await;
        assert_eq!((r.state(), r.output("agent").await), (RunState::Done, json!("ok")), "{:?}", r.d);
    }
    let p = t.asha().call(tacktick_api::ListTickets { board: None, filter: Default::default(), sort: String::new(), after: None, count: 100 }).await.unwrap();
    // A call whose result is unknown is not repeated, so there may be fewer, but never more.
    assert!(p.tickets.len() <= runs.len() && p.tickets.len() >= 10, "{}", p.tickets.len());
}
