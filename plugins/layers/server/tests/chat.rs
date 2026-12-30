//! The agent of a board, with the real TwoRouter and Decode and a provider that is made up.
use decode_api::{McpServerRow, SaveShared, Scope, Shared, SkillRow};
use layers::Layers;
use layers_api::*;
use serde_json::{Value, json};
use std::{sync::{LazyLock, Mutex}};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener};
use tworouter_core::{Provider, Registry, Settings};
use twodb_sdk::{Error, Id, Json, Result};
use twodb_sdk_test::{Caller, TestKernel, user};

/// Everything the provider was asked, of all tests.
static ASKED: LazyLock<Mutex<Vec<Value>>> = LazyLock::new(Mutex::default);
/// One for all tests, because the registry can only be set once.
static FAKE: LazyLock<()> = LazyLock::new(|| {
    let (to, from) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            to.send(l.local_addr().unwrap()).unwrap();
            loop {
                let (mut s, _) = l.accept().await.unwrap();
                tokio::spawn(async move {
                    let (mut got, mut part) = (vec![], vec![0u8; 65536]);
                    loop {
                        let n = s.read(&mut part).await.unwrap_or(0);
                        got.extend_from_slice(&part[..n]);
                        let text = String::from_utf8_lossy(&got);
                        if let Some((head, body)) = text.split_once("\r\n\r\n") {
                            let size = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length: ").and_then(|n| n.parse::<usize>().ok())).unwrap_or(0);
                            if body.len() >= size {
                                let (kind, out) = if head.contains("/models") {
                                    ("application/json", json!({ "data": [{ "id": "big", "context_length": 100_000 }, { "id": "small", "context_length": 100_000 }] }).to_string())
                                } else {
                                    ("text/event-stream", answer(serde_json::from_str(body).unwrap()))
                                };
                                let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: {kind}\r\nContent-Length: {}\r\n\r\n{out}", out.len()).as_bytes()).await;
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

fn text_of(content: &Value) -> String {
    content.as_str().map(String::from).unwrap_or_else(|| content[0]["text"].as_str().unwrap_or_default().into())
}
/// Follows the lines of the last message of a person, one for each round: `say x`, `call <tool> <input>`.
fn answer(v: Value) -> String {
    ASKED.lock().unwrap().push(v.clone());
    let all = v["messages"].as_array().unwrap();
    // Pictures come back as messages of the user too.
    let last = all.iter().rposition(|m| m["role"] == "user" && text_of(&m["content"]).contains(": ")).unwrap();
    let text = text_of(&all[last]["content"]);
    let lines: Vec<&str> = text.split_once(": ").map_or("", |t| t.1).lines().collect();
    let round = all[last..].iter().filter(|m| m["role"] == "assistant").count();
    let line = lines.get(round).unwrap_or(&"say done");
    let (word, rest) = line.split_once(' ').unwrap_or((line, ""));
    let delta = match word {
        "call" => {
            let (tool, input) = rest.split_once(' ').unwrap_or((rest, "{}"));
            json!({ "tool_calls": [{ "index": 0, "id": format!("c{}-{round}", all.len()), "function": { "name": tool, "arguments": input } }] })
        }
        _ => json!({ "content": rest }),
    };
    let data = |v: Value| format!("data: {v}\n\n");
    data(json!({ "choices": [{ "index": 0, "delta": delta }] }))
        + &data(json!({ "choices": [{ "index": 0, "delta": {}, "finish_reason": "stop" }] }))
        + &data(json!({ "choices": [], "usage": { "prompt_tokens": 100, "completion_tokens": 10 } }))
        + "data: [DONE]\n\n"
}

struct T {
    k: TestKernel,
}
impl T {
    async fn start() -> T {
        LazyLock::force(&FAKE);
        let k = TestKernel::start(|k| k.private_hosts(vec!["127.0.0.1".into()]).plugin::<tworouter::TwoRouter>().plugin::<decode::Decode>().plugin::<Layers>()).await;
        let t = T { k };
        t.asha().call(tworouter_api::CreateConnection { name: "fake".into(), provider: "fake".into(), base_url: None, fields: [("api_key".to_string(), "k".to_string())].into(), default_model: Some("big".into()) }).await.unwrap();
        t
    }
    fn who(&self, name: &str) -> Caller<'_> {
        self.k.as_user(name).in_space("work")
    }
    fn asha(&self) -> Caller<'_> {
        self.who("asha")
    }
    async fn board(&self, name: &str) -> Id<Board> {
        self.asha().call(CreateBoard { id: None, name: name.into(), theme: None }).await.unwrap().id
    }
    async fn say(&self, who: &str, board: Id<Board>, text: &str) {
        let parts = vec![PromptPart::Text { text: text.into() }];
        self.who(who).call(PromptChat { board, message: Id::<()>::new().to_string(), parts }).await.unwrap();
        self.run().await;
    }
    async fn run(&self) {
        for (name, e) in self.k.run_jobs().await {
            if let Some(e) = e {
                panic!("{name}: {e}");
            }
        }
    }
    /// The saved conversation, as JSON lines, which is easy to search.
    async fn log(&self, board: Id<Board>) -> String {
        let read = move |c: &twodb_sdk::runtime::Connection| {
            let mut q = c.prepare("SELECT item FROM layers__agent_entry WHERE chat = ?1 ORDER BY n").map_err(Error::internal)?;
            let rows = q.query_map([board.to_string()], |r| r.get::<_, String>(0)).map_err(Error::internal)?;
            rows.collect::<std::result::Result<Vec<_>, _>>().map(|r| r.join("\n")).map_err(Error::internal)
        };
        self.k.workspace().transaction(read).await.unwrap()
    }
    async fn status(&self, board: Id<Board>) -> String {
        serde_json::to_string(&self.asha().call(GetChat { board }).await.unwrap()).unwrap()
    }
}
#[track_caller]
fn refused<X>(r: Result<X>, code: &str) -> Error {
    match r {
        Err(e) if e.code == code => e,
        Err(e) => panic!("{} instead of {code}: {e} {:?}", e.code, e.detail),
        Ok(_) => panic!("it worked instead of {code}"),
    }
}
/// The last request with this text in it.
fn asked(with: &str) -> Value {
    ASKED.lock().unwrap().iter().rfind(|a| a.to_string().contains(with)).unwrap().clone()
}
fn tools_of(request: &Value) -> Vec<String> {
    request["tools"].as_array().unwrap().iter().map(|t| t["function"]["name"].as_str().unwrap().to_string()).collect()
}
const DRAW: &str = r#"call put_diagram {"key": "flow", "kind": "architecture", "data": {"nodes": [{"key": "web", "name": "Website"}, {"key": "api", "name": "API"}], "arrows": [{"from": "web", "to": "api"}]}}"#;

#[tokio::test(flavor = "multi_thread")]
async fn members_share_the_chat_of_a_board_and_the_agent_draws() {
    let t = T::start().await;
    let board = t.board("Shop").await;
    let other = t.board("Secret plans").await;
    t.say("asha", board, &format!("{DRAW}\ncall picture {{\"key\": \"flow\"}}\nsay marker-drawn")).await;
    let content = t.asha().call(GetBoard { id: board }).await.unwrap();
    assert_eq!(content.diagrams.len(), 1, "{}", t.status(board).await);
    let changes = t.asha().call(ListChanges { board, key: None }).await.unwrap();
    assert_eq!((&*changes[0].agent, changes[0].request.starts_with("chat-")), ("Layers agent", true));
    assert!(t.status(board).await.contains("done"), "{}", t.status(board).await);

    // The tools have no field for the board, and one that is made up changes nothing.
    let request = asked("marker-drawn");
    assert_eq!(tools_of(&request).iter().filter(|n| *n == "put_diagram").count(), 1);
    let put = request["tools"].as_array().unwrap().iter().find(|t| t["function"]["name"] == "put_diagram").unwrap();
    let fields = put["function"]["parameters"]["properties"].as_object().unwrap();
    assert!(fields.contains_key("key") && !["board", "agent", "request"].iter().any(|f| fields.contains_key(*f)), "{put}");
    assert!(request.to_string().contains("The board is \\\"Shop\\\"") && request.to_string().contains("This is how it looks"), "{}", request["messages"]);
    t.say("asha", board, &format!("{}\nsay elsewhere", DRAW.replace("\"key\": \"flow\"", &format!("\"board\": \"{other}\", \"key\": \"sneaky\"")))).await;
    assert!(t.asha().call(GetBoard { id: other }).await.unwrap().diagrams.is_empty());
    assert_eq!(t.asha().call(GetBoard { id: board }).await.unwrap().diagrams.len(), 2, "{}", t.log(board).await);

    // Ben reads what Asha wrote, and writes into the same chat.
    assert!(t.who("ben").call(GetChat { board }).await.unwrap().last > 0);
    let log = t.log(board).await;
    assert!(log.contains("asha: call put_diagram") && log.contains("marker-drawn"), "{log}");
    t.say("ben", board, "say hello ben").await;
    let log = t.log(board).await;
    assert!(log.contains("ben: say hello ben") && log.contains("hello ben"), "{log}");

    // What belongs to another board is not there for it.
    t.asha().call(AddComment { board: other, id: None, key: None, part: None, answer_to: None, text: "mine".into(), agent: String::new() }).await.unwrap();
    let comment = t.asha().call(ListComments { board: other, done: false }).await.unwrap()[0].id;
    t.say("asha", board, &format!("call finish_comment {{\"id\": \"{comment}\", \"done\": true}}\nsay tried")).await;
    assert!(!t.asha().call(ListComments { board: other, done: false }).await.unwrap()[0].done);
    assert!(t.log(board).await.contains("does not exist"));

    t.say("ben", board, "/comments").await;
    assert!(ASKED.lock().unwrap().iter().any(|a| a.to_string().contains("Work through the open comments of this board.")));

    t.say("asha", board, "call guide {}\nsay read").await;
    let guide = asked("asha: call guide").to_string();
    assert!(guide.contains("Call guide with `kind`") && !guide.contains("layers.diagram") && !guide.contains("layers.guide") && !guide.contains("<id>"), "{guide}");

    // Each board has its own chat, which can be forgotten, and goes with the board.
    assert!(!t.log(other).await.contains("hello ben"));
    t.who("ben").call(ClearChat { board }).await.unwrap();
    assert!(!t.log(board).await.contains("hello ben"));
    t.say("asha", board, "say again").await;
    t.asha().call(DeleteBoard { id: board }).await.unwrap();
    refused(t.asha().call(GetChat { board }).await, "layers.not_found");
    let count = |c: &twodb_sdk::runtime::Connection| Ok::<_, Error>(c.query_row("SELECT count(*) FROM layers__agent_entry", [], |r| r.get::<_, i64>(0)).unwrap());
    assert_eq!(t.k.workspace().transaction(count).await.unwrap(), 0);
    // Agents from outside have their own chat with their own program.
    assert!(t.asha().api_key().call(GetChat { board: other }).await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn what_the_agent_is_set_up_with() {
    let t = T::start().await;
    let board = t.board("Shop").await;
    let setup = t.asha().call(GetAgent { board: Some(board) }).await.unwrap();
    assert!(setup.models.iter().any(|m| m.id == "fake/small") && setup.tools.len() == 14 && setup.skills.is_empty());

    let me = user("asha");
    let skill = |name: &str, scopes: Option<Vec<Scope>>| SkillRow { id: Id::new(), name: name.into(), description: format!("About {name}"), text: format!("Do {name}."), enabled: true, edited_by: me, edited_at: 0, scopes: Json(scopes), for_others: false };
    let agent = Some(vec![Scope::Agent { name: "layers/default".into() }]);
    let (ours, all, theirs) = (skill("house-style", agent.clone()), skill("greet", None), skill("elsewhere", Some(vec![Scope::Space { id: t.k.space("home").await }])));
    let server = McpServerRow { id: Id::new(), name: "gone".into(), command: None, arguments: Json(vec![]), variables: Json(Default::default()), address: Some("http://127.0.0.1:1/mcp".into()), headers: Json(Default::default()), secrets: Json(vec![]), enabled: true, edited_by: me, edited_at: 0, scopes: Json(None) };
    // Decode only knows the agent after it was asked for once, above.
    for item in [Shared::Skill { row: ours.clone() }, Shared::Skill { row: all.clone() }, Shared::Skill { row: theirs }, Shared::McpServer { row: server.clone() }] {
        t.asha().call(SaveShared { item }).await.unwrap();
    }
    let setup = t.asha().call(GetAgent { board: Some(board) }).await.unwrap();
    let names: Vec<&str> = setup.skills.iter().map(|s| &*s.name).collect();
    assert_eq!((names.len(), setup.servers.len()), (2, 1), "{names:?}");

    let config = AgentConfig { instructions: Some("Always draw in blue.".into()), model: Some("fake/small".into()), tools: Some(vec!["put_diagram".into(), "describe".into()]), ..Default::default() };
    t.asha().call(SaveAgent { board: None, config }).await.unwrap();
    t.say("asha", board, "say one").await;
    let request = asked("asha: say one");
    let text = request.to_string();
    assert_eq!(request["model"], "small");
    assert!(text.contains("Always draw in blue.") && text.contains("house-style") && text.contains("greet"), "{text}");
    let tools = tools_of(&request);
    assert!(tools.contains(&"put_diagram".to_string()) && !tools.contains(&"delete_diagram".to_string()), "{tools:?}");
    // The server that does not answer does not stop it.
    assert!(text.contains("does not work now"), "{text}");

    // A board overrides what it names, and takes the rest from the workspace.
    let config = AgentConfig { model: Some("fake/big".into()), skills: Some(vec![ours.id.to_string()]), servers: Some(vec![]), ..Default::default() };
    t.asha().call(SaveAgent { board: Some(board), config }).await.unwrap();
    t.say("asha", board, "say two").await;
    let request = asked("asha: say two");
    let text = request.to_string();
    assert_eq!(request["model"], "big");
    assert!(text.contains("Always draw in blue.") && text.contains("house-style") && !text.contains("About greet") && !text.contains("does not work now"), "{text}");
    let setup = t.asha().call(GetAgent { board: Some(board) }).await.unwrap();
    assert_eq!((setup.workspace.model.as_deref(), setup.board.model.as_deref()), (Some("fake/small"), Some("fake/big")));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_board_of_another_space_and_questions() {
    let t = T::start().await;
    let board = t.k.as_user("asha").in_space("home").call(CreateBoard { id: None, name: "Home".into(), theme: None }).await.unwrap().id;
    // The page of a board is opened with whichever spaces are selected.
    t.say("asha", board, "call ask_user {\"questions\": [{\"question\": \"Which one?\", \"options\": [\"this\"]}]}\ncall describe {}\nsay chosen").await;
    let status = t.status(board).await;
    assert!(status.contains("waiting") && status.contains("Which one?"), "{status}");
    let log = t.log(board).await;
    // The question is that of the call which asked it.
    let question = log.split("\"name\":\"ask_user\"").next().unwrap().rsplit("\"id\":\"").next().unwrap().split('"').next().unwrap().to_string();
        t.who("ben").call(AnswerChat { board, question, answers: vec![Answered { field: "question_0".into(), chosen: vec!["this".into()], own: String::new() }] }).await.unwrap();
    t.run().await;
    let log = t.log(board).await;
    assert!(log.contains("# Home") && log.contains("chosen"), "{log}");
}
