//! The methods of all plugins.
use crate::*;
use tacktick_api::CreateBoard;

#[tokio::test]
async fn found_and_called() {
    let t = T::new().await;
    let all = t.say(&call("search_tools", json!({ "query": "create a board" }))).await;
    assert!(all[0].text.contains("- `tacktick.board.create`: Makes") || all[0].text.contains("- `tacktick.board.create`: "), "{}", all[0].text);
    let all = t.say(&call("get_tool_info", json!({ "names": ["tacktick.board.create", "membrain.start", "dispatch.job.start"] }))).await;
    let v: Value = serde_json::from_str(all[0].text.strip_prefix("ok: ").unwrap()).unwrap();
    assert_eq!((&v[0]["spaces"], &v[0]["changes_something"], &v[0]["input"]["required"]), (&json!("exactly one"), &json!(true), &json!(["name", "prefix", "mode"])));
    assert!(v[1]["error"].is_string() && v[2]["error"].is_string());

    let new = |prefix: &str| json!({ "name": prefix, "prefix": prefix, "mode": "task" });
    let all = t.say(&use_tool("tacktick.board.create", new("AA"))).await;
    assert!(all[0].text.contains("\"prefix\":\"AA\""), "{}", all[0].text);
    // Some models write JSON as a text.
    let all = t.say(&call("call_tool", json!({ "name": "tacktick.board.create", "input": new("BB").to_string() }))).await;
    assert!(all[0].text.contains("\"prefix\":\"BB\""), "{}", all[0].text);
    // What an agent cannot reach.
    for name in ["membrain.nora.prompt", "membrain.start", "dispatch.job.start", "dispatch.run", "tworouter.chat", "tworouter.connections.create", "nothing.at.all"] {
        let all = t.say(&use_tool(name, json!({}))).await;
        assert!(all[0].text.contains(&format!("There is no method `{name}`")), "{}", all[0].text);
    }
    // The error of the plugin.
    let all = t.say(&use_tool("tacktick.board.create", new("AA"))).await;
    assert!(all[0].text.contains("(tacktick."), "{}", all[0].text);
    // Closed by the user, also for the search.
    t.preference(|p| p.closed_tools = vec!["tacktick.board.create".into()]).await;
    let all = t.say(&use_tool("tacktick.board.create", new("CC"))).await;
    assert!(all[0].text.contains("you may not use it"), "{}", all[0].text);
    let all = t.say(&call("search_tools", json!({ "query": "create a board" }))).await;
    assert!(!all[0].text.contains("tacktick.board.create"), "{}", all[0].text);
}

#[tokio::test]
async fn spaces() {
    let t = T::new().await;
    let both = async |text: &str| {
        t.asha().in_space("Home").call(Prompt { id: Id::new(), text: text.into(), images: vec![], quote: None }).await.unwrap();
        t.jobs().await;
        t.messages().await.pop().unwrap().text
    };
    let new = |spaces: Value| call("call_tool", json!({ "name": "tacktick.board.create", "input": { "name": "x", "prefix": "SP", "mode": "task" }, "spaces": spaces }));
    let said = both(&new(json!([]))).await;
    assert!(said.contains("Give exactly one in `spaces`"), "{said}");
    let said = both(&new(json!(["Secret"]))).await;
    assert!(said.contains("You do not have the space"), "{said}");
    let said = both(&new(json!(["home"]))).await;
    assert!(said.contains("\"prefix\":\"SP\""), "{said}");
    // Only in Work: the board of Home is not there.
    let said = t.say(&use_tool("tacktick.start", json!({}))).await[0].text.clone();
    assert!(!said.contains("\"SP\""), "{said}");
}

/// The plugins see the user, and nothing that the user could not see.
#[tokio::test]
async fn rights_of_the_user() {
    let t = T::new().await;
    t.who("ben").in_space("Ben alone").call(CreateBoard { name: "x".into(), prefix: "BE".into(), mode: "task".into() }).await.unwrap_err();
    t.k.as_user("ben").in_space("Ben alone").call(CreateBoard { name: "Hidden".into(), prefix: "BE".into(), mode: "task".into() }).await.unwrap();
    let said = t.say(&use_tool("tacktick.start", json!({}))).await[0].text.clone();
    assert!(!said.contains("Hidden"), "{said}");
    let all = t.asha().call(ListTools {}).await.unwrap();
    assert!(all.iter().any(|m| m.name == "tacktick.ticket.create" && !m.reads && !m.about.is_empty()));
    assert!(!all.iter().any(|m| m.name.starts_with("membrain.") || m.name.starts_with("dispatch.")));
}
