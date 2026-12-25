//! Everything about sessions except their turns.
use crate::rig::*;
use agent_acp::{Gone, McpHow};
use agent_client_protocol::v1::schema::*;
use agent_core::testing::{Say, Script};
use agent_core::{MemoryStore, SqliteStore};
use serde_json::{Value, json};
use std::sync::Arc;

fn servers() -> Vec<McpServer> {
    let program = McpServerStdio::new("files", "/bin/files").args(vec!["--key=arg-secret".into()]).env(vec![EnvVariable::new("TOKEN", "env-secret")]);
    let web = McpServerHttp::new("web", "https://user:url-secret@mcp.example/path-secret").headers(vec![HttpHeader::new("A", "Bearer head-secret")]);
    vec![McpServer::Stdio(program), McpServer::Http(web)]
}

#[tokio::test(flavor = "multi_thread")]
async fn initialize_says_what_works() {
    let rig = Rig::new(Script::new([]));
    let c = rig.connect();
    // Before anything else.
    assert_eq!(i32::from(c.ask(NewSessionRequest::new("/work")).await.unwrap_err().code), -32600);
    let r = json!(c.ask(InitializeRequest::new(1.into())).await.unwrap());
    assert_eq!(r["agentInfo"], json!({ "name": "test", "version": "1.2.3" }));
    let can = &r["agentCapabilities"];
    assert_eq!((&can["loadSession"], &can["promptCapabilities"]["image"], &can["promptCapabilities"]["audio"]), (&json!(true), &json!(true), &json!(false)));
    assert_eq!((&can["mcpCapabilities"]["http"], &can["mcpCapabilities"]["sse"]), (&json!(true), &json!(false)));
    let mut session: Vec<_> = can["sessionCapabilities"].as_object().unwrap().keys().cloned().collect();
    session.sort();
    assert_eq!(session, ["close", "delete", "list", "resume", "title"]);
    assert!(can["_meta"]["io.twodb/poke"].is_object() && can["_meta"]["io.twodb/turn"].is_object());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_session_and_its_settings() {
    let rig = Rig::new(Script::new([Say::text("a"), Say::text("b"), Say::text("c")]));
    *rig.host.notes.lock().unwrap() = vec!["`web` cannot be reached with head-secret.".into()];
    let c = rig.client().await;
    let r = c.ask(NewSessionRequest::new("/work").mcp_servers(servers())).await.unwrap();
    let id = r.session_id.0.to_string();
    let options = json!(r.config_options.unwrap());
    assert_eq!((&options[0]["id"], &options[0]["currentValue"], &options[1]["currentValue"]), (&json!("model"), &json!("m1"), &json!("default")));
    let opening = rig.host.openings.lock().unwrap()[0].clone();
    assert_eq!((opening.session.as_str(), opening.folder.unwrap().to_str().unwrap()), (id.as_str(), "/work"));
    let McpHow::Program { command, args, env } = &opening.mcp[0].how else { panic!() };
    assert_eq!((command.to_str(), args[0].as_str(), env[0].1.as_str()), (Some("/bin/files"), "--key=arg-secret", "env-secret"));
    // Commands: ours once, then those of the host.
    until("the commands", || !c.updates(&id, "available_commands_update").is_empty() && !c.updates(&id, "notice").is_empty()).await;
    let commands = c.updates(&id, "available_commands_update")[0]["availableCommands"].clone();
    let names: Vec<_> = commands.as_array().unwrap().iter().map(|c| c["name"].as_str().unwrap()).collect();
    assert_eq!((names, &commands[3]["input"]["hint"]), (vec!["compact", "context", "poke", "review"], &json!("file")));
    assert_eq!(c.updates(&id, "notice")[0]["title"], "`web` cannot be reached with ***.");
    // Options.
    let set = |option: &'static str, value: &'static str| c.ask(SetSessionConfigOptionRequest::new(id.clone(), option, value));
    let all = json!(set("model", "m2").await.unwrap().config_options);
    assert_eq!(all[0]["currentValue"], "m2");
    assert_eq!(json!(set("effort", "high").await.unwrap().config_options)[1]["currentValue"], "high");
    for (option, value) in [("model", "m9"), ("effort", "huge"), ("color", "red")] {
        assert_eq!(i32::from(set(option, value).await.unwrap_err().code), -32602, "{option}");
    }
    c.prompt(&id, "Hi").await.unwrap();
    let r = &rig.model.requests()[0];
    assert_eq!((r.model.as_str(), r.effort), ("m2", Some(agent_core::Effort::High)));
    c.leave().await;
    // Nothing secret is on the disk, and the choice is there after a restart.
    let about = rig.store.session(&id).await.unwrap().unwrap().about;
    let text = json!(about).to_string();
    assert!(!text.contains("secret") && text.contains("mcp.example") && text.contains("/bin/files"), "{text}");
    let two = rig.again(rig.model.clone());
    let c = two.client().await;
    let options = json!(c.load(&id).await.config_options.unwrap());
    assert_eq!((&options[0]["currentValue"], &options[1]["currentValue"]), (&json!("m2"), &json!("high")));
    until("the note", || c.updates(&id, "notice").iter().any(|n| n["title"].as_str().unwrap().contains("files, web"))).await;
    c.prompt(&id, "Hi").await.unwrap();
    assert_eq!(two.model.requests()[1].model, "m2");
    let back = c.ask(SetSessionConfigOptionRequest::new(id.clone(), "effort", "default")).await.unwrap();
    assert_eq!(json!(back.config_options)[1]["currentValue"], "default");
    c.prompt(&id, "Hi").await.unwrap();
    assert_eq!(two.model.requests()[2].effort, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_host_that_refuses() {
    let rig = Rig::new(Script::new([]));
    *rig.host.refuse.lock().unwrap() = Some("No access with env-secret or head-secret.".into());
    let c = rig.client().await;
    let e = c.ask(NewSessionRequest::new("/work").mcp_servers(servers())).await.unwrap_err();
    assert_eq!(e.message, "No access with *** or ***.");
    assert!(rig.store.sessions().await.unwrap().is_empty());
    // Settings that cannot work: what was opened is closed again.
    *rig.host.refuse.lock().unwrap() = None;
    let twice = rig.tool.clone();
    rig.host.settings.lock().unwrap().tools.push(Arc::new(twice));
    assert!(c.ask(NewSessionRequest::new("/work")).await.unwrap_err().message.contains("two tools"));
    assert!(rig.store.sessions().await.unwrap().is_empty());
    assert_eq!(rig.log().iter().filter(|l| l.starts_with("close")).count(), 1);
    // A folder must be a full path, and only two kinds of servers are known.
    assert_eq!(i32::from(c.ask(NewSessionRequest::new("work")).await.unwrap_err().code), -32602);
    let sse = NewSessionRequest::new("/work").mcp_servers(vec![McpServer::Sse(McpServerSse::new("x", "https://x"))]);
    assert_eq!(i32::from(c.ask(sse).await.unwrap_err().code), -32602);
}

#[tokio::test(flavor = "multi_thread")]
async fn without_folders() {
    let rig = Rig::with(Script::new([Say::text("a")]), Arc::new(MemoryStore::new()), |b| b.folders(false));
    let c = rig.client().await;
    let id = c.ask(NewSessionRequest::new("nowhere")).await.unwrap().session_id.0.to_string();
    assert_eq!(rig.host.openings.lock().unwrap()[0].folder, None);
    c.prompt(&id, "Hi").await.unwrap();
    assert_eq!(c.ask(ListSessionsRequest::new().cwd(Some("/x".into()))).await.unwrap().sessions.len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn list_and_titles() {
    let rig = Rig::new(Script::answering(|_| Say::text("a")));
    let c = rig.client().await;
    let mut all = vec![];
    for i in 0..53 {
        let folder = if i % 2 == 0 { "/even" } else { "/odd" };
        let id = c.ask(NewSessionRequest::new(folder)).await.unwrap().session_id.0.to_string();
        // Several in the same moment.
        rig.clock.advance(i % 3);
        c.prompt(&id, &format!("Number {i}\nmore")).await.unwrap();
        all.push(id);
    }
    // Without a message, it is not worth to be in the list.
    let empty = c.new_session().await;
    let (mut found, mut cursor) = (vec![], None);
    loop {
        let r = c.ask(ListSessionsRequest::new().cursor(cursor)).await.unwrap();
        found.extend(r.sessions);
        cursor = r.next_cursor;
        if cursor.is_none() {
            break;
        }
        assert_eq!(found.len(), 50);
    }
    let mut ids: Vec<String> = found.iter().map(|s| s.session_id.0.to_string()).collect();
    assert_eq!(ids[0], all[52]);
    let s = json!(found[0]);
    assert_eq!((&s["title"], &s["cwd"]), (&json!("Number 52 .."), &json!("/even")));
    assert!(s["updatedAt"].as_str().unwrap().starts_with("2025-06-15T"), "{s}");
    ids.sort();
    all.sort();
    assert_eq!(ids, all);
    let odd = c.ask(ListSessionsRequest::new().cwd(Some("/odd".into()))).await.unwrap().sessions;
    assert_eq!(odd.len(), 26);
    assert_eq!(i32::from(c.ask(ListSessionsRequest::new().cursor(Some("nonsense".into()))).await.unwrap_err().code), -32602);
    // The user gives it another title, also if it is not open.
    let two = rig.client().await;
    let r = two.ask(SetSessionTitleRequest::new(all[0].clone(), " My\ntitle ")).await.unwrap();
    assert_eq!(r.title, "My ..");
    until("the title", || c.updates(&all[0], "session_info_update").last().is_some_and(|u| u["title"] == "My ..")).await;
    rig.clock.advance(1);
    c.prompt(&all[0], "Another text").await.unwrap();
    let list = c.ask(ListSessionsRequest::new()).await.unwrap().sessions;
    assert_eq!((list[0].title.as_deref(), &*list[0].session_id.0), (Some("My .."), all[0].as_str()));
    assert_eq!(i32::from(two.ask(SetSessionTitleRequest::new("nobody", "x")).await.unwrap_err().code), -32002);
    assert_eq!(i32::from(two.ask(SetSessionTitleRequest::new(empty, " ")).await.unwrap_err().code), -32602);
}

#[tokio::test(flavor = "multi_thread")]
async fn close_and_delete() {
    let rig = Rig::new(Script::new([Say::text("Working").hangs(), Say::text("a"), Say::text("Working").hangs()]));
    let c = rig.client().await;
    let id = c.new_session().await;
    let p = c.send_prompt(&id, "Go");
    until("the text", || c.text(&id) == "Working").await;
    c.ask(CloseSessionRequest::new(id.clone())).await.unwrap();
    assert_eq!(p.await.unwrap().unwrap().stop_reason, StopReason::Cancelled);
    until("the host", || rig.log().last().unwrap() == &format!("close {id}")).await;
    // Closed: nothing works, but closing again does.
    let e = c.prompt(&id, "Hi").await.unwrap_err();
    assert_eq!((i32::from(e.code), &e.data.unwrap()["sessionId"]), (-32002, &json!(id)));
    c.ask(CloseSessionRequest::new(id.clone())).await.unwrap();
    c.ask(CloseSessionRequest::new("nobody")).await.unwrap();
    c.load(&id).await;
    c.prompt(&id, "Hi").await.unwrap();
    // Deleted while it works.
    let p = c.send_prompt(&id, "Go");
    until("the text", || c.text(&id).ends_with("Working")).await;
    c.ask(DeleteSessionRequest::new(id.clone())).await.unwrap();
    assert_eq!(p.await.unwrap().unwrap().stop_reason, StopReason::Cancelled);
    assert_eq!(rig.log()[rig.log().len() - 2..], [format!("close {id}"), format!("deleted {id}")]);
    assert!(rig.store.session(&id).await.unwrap().is_none());
    assert_eq!(i32::from(c.ask(LoadSessionRequest::new(id.clone(), "/work")).await.unwrap_err().code), -32002);
    c.ask(DeleteSessionRequest::new(id)).await.unwrap();
    assert!(c.ask(ListSessionsRequest::new()).await.unwrap().sessions.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn two_clients_at_one_session() {
    let model = Script::new([Say::text("One").hangs(), Say::text("Two")]);
    let rig = Rig::new(model);
    let a = rig.client().await;
    let b = rig.client().await;
    let id = a.new_session().await;
    // Not opened here yet.
    assert_eq!(i32::from(b.prompt(&id, "Hi").await.unwrap_err().code), -32002);
    b.load(&id).await;
    let p = a.send_prompt(&id, "Hello");
    until("both", || a.text(&id) == "One" && b.text(&id) == "One").await;
    // The other one sees the message too, and that a turn runs.
    assert_eq!(b.updates(&id, "user_message_chunk")[0]["content"]["text"], "Hello");
    assert!(a.updates(&id, "user_message_chunk").is_empty());
    until("the turn", || b.turns() == ["started prompt -"]).await;
    let e = b.prompt(&id, "Me too").await.unwrap_err();
    assert!(e.message.contains("is working") && e.data.unwrap()["code"] == "session.busy");
    b.cancel(&id);
    assert_eq!(p.await.unwrap().unwrap().stop_reason, StopReason::Cancelled);
    until("the end", || b.turns().last().unwrap() == "ended prompt cancelled").await;
    assert!(a.turns().is_empty());
    // One leaves, the session stays open for the other one.
    a.leave().await;
    b.prompt(&id, "Go").await.unwrap();
    assert_eq!(rig.log().len(), 1);
    b.leave().await;
    assert_eq!(rig.log().last().unwrap(), &format!("close {id}"));
}

#[tokio::test(flavor = "multi_thread")]
async fn two_sessions_at_the_same_time() {
    let model = Script::answering(|r| match &r.messages[..] {
        [agent_core::Message::User(p)] if format!("{p:?}").contains("slow") => Say::text("slow").hangs(),
        _ => Say::text("fast"),
    });
    let dir = tempfile::tempdir().unwrap();
    let rig = Rig::with(model, Arc::new(SqliteStore::open(dir.path().join("s.db")).unwrap()), |b| b);
    let c = rig.client().await;
    let (a, b) = (c.new_session().await, c.new_session().await);
    let p = c.send_prompt(&a, "slow");
    until("it works", || c.text(&a) == "slow").await;
    for _ in 0..5 {
        assert_eq!(c.prompt(&b, "fast").await.unwrap().stop_reason, StopReason::EndTurn);
    }
    c.cancel(&b);
    assert_eq!((c.text(&a), c.text(&b)), ("slow".into(), "fast".repeat(5)));
    c.cancel(&a);
    assert_eq!(p.await.unwrap().unwrap().stop_reason, StopReason::Cancelled);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_end_of_the_program() {
    let rig = Rig::new(Script::new([Say::text("One").hangs()]));
    let c = rig.client().await;
    let (id, other) = (c.new_session().await, c.new_session().await);
    let p = c.send_prompt(&id, "Hello");
    until("it works", || c.text(&id) == "One").await;
    soon("the end", rig.acp.leave()).await;
    let closed: Vec<_> = rig.log().into_iter().filter(|l| l.starts_with("close")).collect();
    assert_eq!(closed.len(), 2, "{closed:?} {other}");
    // The turn was not stopped, it goes on next time.
    assert!(p.await.unwrap().unwrap_err().message.contains("goes on"));
    assert!(!format!("{:?}", rig.store.entries(&id, 0).await.unwrap()).contains("End"));
    assert!(c.ask(NewSessionRequest::new("/work")).await.unwrap_err().message.contains("ending"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_plugin_goes_on_without_clients() {
    let model = Script::new([Say::text("I ").call("c1", "shell", json!({ "do": "wait" })), Say::text("am done.")]);
    let rig = Rig::with(model, Arc::new(MemoryStore::new()), |b| b.gone(Gone::GoOn));
    let c = rig.client().await;
    let id = c.new_session().await;
    let _p = c.send_prompt(&id, "Hello");
    until("the tool", || !rig.tool.log.lock().unwrap().is_empty()).await;
    c.leave().await;
    assert_eq!(rig.log().len(), 1);
    rig.tool.open.notify_one();
    until("it is closed at the end", || rig.log().last().unwrap().starts_with("close")).await;
    let c = rig.client().await;
    c.load(&id).await;
    assert_eq!(c.text(&id), "I am done.");
    assert_eq!(c.updates(&id, "tool_call_update").last().unwrap()["status"], "completed");
}

#[tokio::test(flavor = "multi_thread")]
async fn loading_with_other_settings() {
    let rig = Rig::new(Script::new([Say::text("a"), Say::text("b").hangs()]));
    let c = rig.client().await;
    let id = c.new_session().await;
    c.prompt(&id, "Hi").await.unwrap();
    // The same again: nothing is started anew. Something else: it is.
    c.load(&id).await;
    assert_eq!(rig.log().len(), 1);
    c.ask(LoadSessionRequest::new(id.clone(), "/other").mcp_servers(servers())).await.unwrap();
    assert_eq!(rig.log(), [format!("open {id}"), format!("close {id}"), format!("open {id}")]);
    assert_eq!(rig.store.session(&id).await.unwrap().unwrap().about["folder"], "/other");
    let p = c.send_prompt(&id, "Go");
    until("it works", || c.text(&id).ends_with('b')).await;
    // Not while it works.
    c.load(&id).await;
    assert_eq!(rig.log().len(), 3);
    until("the note", || !c.updates(&id, "notice").is_empty()).await;
    c.cancel(&id);
    assert_eq!(p.await.unwrap().unwrap().stop_reason, StopReason::Cancelled);
    let _: Vec<Value> = c.seen("update");
}
