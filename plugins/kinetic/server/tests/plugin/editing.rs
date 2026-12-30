use crate::*;

#[tokio::test]
async fn drafts_and_versions() {
    let t = T::new().await;
    let id = t.create(chain(vec![set("a", json!(1))])).await;
    refused(t.asha().call(StartRun { id: Id::new(), workflow: id, input: Json(Value::Null), draft: false, trigger: None }).await, "kinetic.not_published");
    let one = t.publish("asha", id).await;
    assert_eq!((one.version, one.changed, one.active), (Some(1), false, true));
    let w = t.asha().call(GetWorkflow { id }).await.unwrap();
    let new = |graph, revision| SaveDraft { id, revision, graph, rules: Rules::default() };
    let saved = t.who("ben").call(new(chain(vec![set("a", json!(2))]), w.revision)).await.unwrap();
    let e = refused(t.asha().call(new(chain(vec![set("a", json!(3))]), w.revision)).await, "kinetic.changed_meanwhile");
    assert_eq!(e.data.unwrap()["by"], json!(user("ben")));
    // The same content again is no conflict.
    t.asha().call(new(chain(vec![set("a", json!(2))]), w.revision)).await.unwrap();
    assert!(t.asha().call(GetWorkflow { id }).await.unwrap().info.changed);
    refused(t.asha().call(Publish { id, revision: w.revision, note: String::new() }).await, "kinetic.changed_meanwhile");
    // What is published still runs.
    let run = t.start(id, Value::Null).await;
    t.jobs().await;
    assert_eq!(t.run(run).await.output("a").await, json!(1));
    t.publish("asha", id).await;
    let all = t.asha().call(ListVersions { workflow: id }).await.unwrap();
    assert_eq!(all.iter().map(|v| v.number).collect::<Vec<_>>(), [2, 1]);
    t.asha().call(RestoreVersion { id: all[1].id, revision: saved.revision }).await.unwrap();
    let d = t.asha().call(GetWorkflow { id }).await.unwrap();
    assert_eq!(d.graph, chain(vec![set("a", json!(1))]));
    assert_eq!(t.asha().call(GetVersion { id: all[0].id }).await.unwrap().graph, chain(vec![set("a", json!(2))]));
}

#[tokio::test]
async fn problems_stop_publishing() {
    let t = T::new().await;
    let g = chain(vec![set("a", json!("{{ steps.nothing.x }}")), action("mail", "engage.mail.send", json!({})), action("ticket", "tacktick.ticket.create", json!({ "title": "x" }))]);
    let id = t.create(g).await;
    let all = t.asha().call(CheckDraft { id }).await.unwrap();
    let at = |s: &str, f: &str| all.iter().any(|p| p.step.as_deref() == Some(s) && p.field.as_deref() == Some(f) && p.stops);
    // Engage is not on this server.
    assert!(at("_a", "values") && at("_mail", "action") && at("_ticket", "input.board"), "{all:?}");
    let e = refused(t.asha().call(Publish { id, revision: 2, note: String::new() }).await, "kinetic.has_problems");
    assert_eq!(e.data.unwrap()["problems"].as_array().unwrap().len(), 3);
}

#[tokio::test]
async fn folders() {
    let t = T::new().await;
    let (a, b) = (Id::new(), Id::new());
    let save = |id, parent, name: &str| SaveFolder { id, project: t.project, parent, name: name.into() };
    t.asha().call(save(a, None, "A")).await.unwrap();
    t.asha().call(save(b, Some(a), "B")).await.unwrap();
    refused(t.asha().call(save(a, Some(b), "A")).await, "kinetic.wrong");
    let other = Id::new();
    t.asha().call(SaveProject { id: other, name: "Other".into(), space: t.k.space("Home").await }).await.unwrap();
    refused(t.asha().call(SaveFolder { id: Id::new(), project: other, parent: Some(a), name: "C".into() }).await, "kinetic.wrong");
    refused(t.asha().call(SaveFolder { id: a, project: other, parent: None, name: "A".into() }).await, "kinetic.wrong");
    let id = Id::new();
    t.asha().call(CreateWorkflow { id, name: "W".into(), project: t.project, folder: Some(b), template: None }).await.unwrap();
    t.asha().call(DeleteFolder { id: b }).await.unwrap();
    let o = t.asha().call(Start {}).await.unwrap();
    assert_eq!((o.folders.len(), o.workflows[0].folder), (1, Some(a)));
    t.asha().call(DeleteFolder { id: a }).await.unwrap();
    assert_eq!(t.asha().call(Start {}).await.unwrap().workflows[0].folder, None);
}

#[tokio::test]
async fn one_step_alone() {
    let t = T::new().await;
    let mut g = chain(vec![
        http("ask", "GET", t.world.url("/count-ask")),
        for_each("each", "{{ steps.ask.body.items }}", 1, None),
        inside("each", set("in", json!("{{ entry }}/{{ steps.ask.status }}/{{ trigger.n }}"))),
        http("end", "GET", t.world.url("/count-end")),
    ]);
    g.steps[1].does = Does::ForEach { list: "{{ steps.ask.body.items }}".into(), at_once: 1, result: Some("{{ steps.in }}".into()) };
    let id = t.create(g).await;
    let test = |step: &str, from| TestStep { id: Id::new(), workflow: id, step: format!("_{step}"), from };
    // Without any data, it says what is missing.
    refused(t.asha().call(test("in", None)).await, "kinetic.expression");
    let pin = |step: &str, v: Value| SavePin { workflow: id, step: step.into(), value: Some(Json(v)) };
    t.asha().call(pin("_ask", json!({ "status": 200, "body": { "items": ["x", "y"] } }))).await.unwrap();
    t.asha().call(pin("start", json!({ "n": 7 }))).await.unwrap();
    let go = async |step: &str, from| {
        let r = t.asha().call(test(step, from)).await.unwrap();
        t.jobs().await;
        let r = t.run(r.id).await;
        assert_eq!(r.state(), RunState::Done, "{:?}", r.d);
        r.output(step).await
    };
    assert_eq!(go("in", None).await, json!("x/200/7"));
    assert_eq!(go("each", None).await, json!(["x", "y"]));
    assert_eq!((t.world.count("/count-ask"), t.world.count("/count-end")), (0, 0));
    // The whole draft uses what is pinned, a published run never does.
    let run = t.try_draft(id, Value::Null).await;
    t.jobs().await;
    let r = t.run(run).await;
    assert_eq!((r.state(), r.output("each").await, r.step("ask").copied), (RunState::Done, json!(["x/200/7", "y/200/7"]), true));
    assert_eq!((t.world.count("/count-ask"), t.world.count("/count-end")), (0, 1));
    // With the data of that run instead.
    t.asha().call(SavePin { workflow: id, step: "_ask".into(), value: None }).await.unwrap();
    assert_eq!(go("in", Some(run)).await, json!("x/200/7"));
    let say = |step: &str, text: &str, run| TryExpression { workflow: id, run, step: step.into(), text: text.into() };
    assert_eq!(t.asha().call(say("_in", "{{ entry }}!", Some(run))).await.unwrap().0, json!("x!"));
    assert_eq!(t.asha().call(say("_each", "{{ steps.in }}", Some(run))).await.unwrap().0, json!("x/200/7"));
    assert_eq!(t.asha().call(say("start", "{{ trigger.n > 5 }}", None)).await.unwrap().0, json!(true));
    refused(t.asha().call(say("_end", "{{ trigger.missing }}", None)).await, "kinetic.expression");
    t.publish("asha", id).await;
    let run = t.start(id, json!({ "n": 1 })).await;
    t.jobs().await;
    assert_eq!((t.run(run).await.state(), t.world.count("/count-ask")), (RunState::Failed, 1));
}

#[tokio::test]
async fn copies_files_and_templates() {
    let t = T::new().await;
    let c = Id::new();
    t.asha().call(SaveCredential { id: c, name: "Key".into(), how: How::Bearer, hosts: vec!["example.com".into()], secret: Some("s3cret-value".into()) }).await.unwrap();
    let inner = t.create(chain(vec![set("a", json!(1))])).await;
    let mut ask = http("ask", "GET", "https://example.com".into());
    if let Does::Http { credential, .. } = &mut ask.does {
        *credential = Some(c);
    }
    let g = Graph { triggers: vec![trigger("start", On::Webhook { signed: None, once_by: None })], ..chain(vec![ask, does("call", Does::Workflow { workflow: inner, input: Json(json!({})), wait: true })]) };
    let id = t.create(g).await;
    t.asha().call(SavePin { workflow: id, step: "_ask".into(), value: Some(Json(json!("private"))) }).await.unwrap();
    let url = t.asha().call(GetWorkflow { id }).await.unwrap().webhooks["start"].clone();
    let copy = t.asha().call(CopyWorkflow { id, to: Id::new() }).await.unwrap();
    assert!(copy.webhooks["start"] != url && copy.info.name == "Test (copy)" && copy.pins.is_empty());
    let p = t.asha().call(Export { workflows: vec![id, inner] }).await.unwrap();
    let text = json!(p).to_string();
    assert!(!text.contains("s3cret") && !text.contains("private") && !text.contains(url.rsplit('/').next().unwrap()));
    assert_eq!(p.workflows[0].needs.iter().map(|n| (&*n.what, &*n.name)).collect::<Vec<_>>(), [("credential", "Key"), ("workflow", "Test")]);
    let new = t.who("ben").call(Import { package: p.clone(), project: t.project, folder: None }).await.unwrap();
    assert!(new.len() == 2 && new.iter().all(|w| !w.active));
    let d = t.asha().call(GetWorkflow { id: new[0].id }).await.unwrap();
    assert!(matches!(&d.graph.steps[1].does, Does::Workflow { workflow, .. } if *workflow == new[1].id));
    refused(t.asha().call(Import { package: Package { kinetic: 99, ..p }, project: t.project, folder: None }).await, "kinetic.wrong");
    let tp = Id::new();
    t.asha().call(SaveTemplate { id: tp, from: id, name: "Mine".into(), description: String::new() }).await.unwrap();
    let all = t.who("ben").call(ListTemplates {}).await.unwrap();
    assert!(all.iter().any(|t| t.id == tp && t.needs.len() == 2));
    t.asha().call(DeleteTemplate { id: tp }).await.unwrap();
}
/// Each of ours can be opened, and has nothing wrong but what has to be chosen.
#[tokio::test]
async fn templates_of_ours() {
    let t = T::with(true).await;
    let all = t.asha().call(ListTemplates {}).await.unwrap();
    assert!(all.len() >= 5);
    for tpl in &all {
        let w = t.asha().call(CreateWorkflow { id: Id::new(), name: tpl.name.clone(), project: t.project, folder: None, template: Some(tpl.id) }).await.unwrap();
        assert!(!w.graph.steps.is_empty());
        let chosen = ["model", "input.board", "input.chat"];
        let wrong: Vec<_> = w.problems.iter().filter(|p| !p.field.as_deref().is_some_and(|f| chosen.contains(&f))).collect();
        assert!(wrong.is_empty(), "{}: {wrong:?}", tpl.name);
    }
}

#[tokio::test]
async fn deleting() {
    let t = T::new().await;
    let id = t.published(chain(vec![does("wait", Does::Wait { until: Until::Seconds { seconds: "600".into() } })])).await;
    let run = t.start(id, Value::Null).await;
    t.jobs().await;
    refused(t.asha().api_key().call(DeleteWorkflow { id }).await, "interactive_only");
    t.asha().call(DeleteWorkflow { id }).await.unwrap();
    refused(t.asha().call(GetWorkflow { id }).await, "kinetic.missing");
    t.jobs().await;
    refused(t.asha().call(GetRun { id: run }).await, "kinetic.missing");
    let left = t.k.workspace().transaction(|c| {
        let n = |t: &str| c.query_row(&format!("SELECT count(*) FROM kinetic__{t}"), [], |r| r.get::<_, i64>(0)).map_err(Error::internal);
        Ok::<_, Error>(n("workflow")? + n("run")? + n("step")? + n("value")? + n("version")? + n("trigger")?)
    });
    assert_eq!(left.await.unwrap(), 0);
    // A space with all that is in it.
    let id = t.published(chain(vec![does("wait", Does::Wait { until: Until::Seconds { seconds: "600".into() } })])).await;
    t.start(id, Value::Null).await;
    t.jobs().await;
    let space = t.k.space("Work").await;
    t.k.space("Other").await;
    t.k.workspace().delete_space(user("the owner"), space).await.unwrap();
    t.jobs().await;
    refused(t.asha().in_space("Other").call(GetWorkflow { id }).await, "kinetic.missing");
}

#[tokio::test]
async fn catalog() {
    let t = T::new().await;
    let c = t.asha().call(Catalog {}).await.unwrap();
    let create = c.actions.iter().find(|a| a.name == "tacktick.ticket.create").unwrap();
    assert!(create.enabled && create.safe && !create.reads_only);
    assert_eq!(create.input.0["required"], json!(["board", "title"]));
    assert!(create.input.0["properties"]["description"]["description"].as_str().unwrap().contains("Markdown"));
    assert!(!json!(c).to_string().contains("$ref"));
    assert!(c.actions.iter().any(|a| a.plugin == "engage" && !a.enabled));
    assert!(c.events.iter().all(|e| e.gives.0["type"] == "object"), "{:?}", c.events.iter().map(|e| (&e.name, &e.gives.0["type"])).collect::<Vec<_>>());
    let b = events::board(&t, "asha", "Work", "WW").await;
    let pick = |action: &str, field: &str, search: &str| Choices { action: action.into(), field: field.into(), input: Json(json!({ "board": b })), search: search.into() };
    let boards = t.asha().call(pick("tacktick.ticket.create", "board", "w")).await.unwrap();
    assert_eq!((boards.len(), boards[0].value.0.clone()), (1, json!(b)));
    assert!(t.asha().call(pick("tacktick.ticket.create", "status", "done")).await.unwrap().iter().any(|c| c.name == "Done"));
    assert_eq!(t.asha().call(pick("tacktick.ticket.create", "assignee", "ben")).await.unwrap()[0].value.0, json!(user("ben")));
    for what in ["kinetic.models", "kinetic.machines", "kinetic.mcp_servers", "kinetic.skills", "kinetic.chats", "kinetic.workflows"] {
        t.asha().call(pick(what, "", "")).await.unwrap();
    }
}
