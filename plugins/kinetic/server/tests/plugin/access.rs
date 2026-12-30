//! Whose access is used, and who sees what.
use crate::{events::{board, ticket}, *};

fn comment() -> Graph {
    chain(vec![action("say", "tacktick.ticket.comment", json!({ "ticket": "{{ trigger.ticket }}", "text": "Hello" }))])
}
async fn authors(t: &T, ticket: &str) -> Vec<twodb_sdk::UserId> {
    t.asha().call(tacktick_api::GetTicket { ticket: ticket.into() }).await.unwrap().comments.iter().map(|c| c.author_id).collect()
}

#[tokio::test]
async fn whoever_publishes() {
    let t = T::new().await;
    let b = board(&t, "asha", "Work", "WW").await;
    let id = ticket(&t, "asha", b, "x").await.ticket.id.to_string();
    let input = json!({ "ticket": id });
    let w = t.published(comment()).await;
    // Ben starts it: Asha writes.
    let run = Id::new();
    let info = t.who("ben").call(StartRun { id: run, workflow: w, input: Json(input.clone()), draft: false, trigger: None }).await.unwrap();
    assert_eq!((info.runs_as, info.started_by), (user("asha"), Some(user("ben"))));
    t.jobs().await;
    assert_eq!(authors(&t, &id).await, [user("asha")]);
    // He repeats it: still Asha.
    t.who("ben").call(RunAgain { id: run, new: Id::new(), from_failed: false }).await.unwrap();
    t.jobs().await;
    // He tries the draft: himself, and nobody else sees it.
    let mine = Id::new();
    t.who("ben").call(StartRun { id: mine, workflow: w, input: Json(input.clone()), draft: true, trigger: None }).await.unwrap();
    t.jobs().await;
    let mut all = authors(&t, &id).await;
    all.sort();
    let mut wanted = [user("asha"), user("asha"), user("ben")];
    wanted.sort();
    assert_eq!(all, wanted);
    refused(t.asha().call(GetRun { id: mine }).await, "kinetic.missing");
    refused(t.asha().call(StopRun { id: mine }).await, "kinetic.missing");
    refused(t.asha().call(RunAgain { id: mine, new: Id::new(), from_failed: false }).await, "kinetic.missing");
    let step = t.who("ben").call(GetRun { id: mine }).await.unwrap().steps.pop().unwrap();
    refused(t.asha().call(GetValue { step: step.id, which: Which::Output }).await, "kinetic.missing");
    let page = async |who: &str, workflow, states, page| t.who(who).call(PageOfRuns { workflow, states, page, count: 2 }).await.map(|p| (p.runs.len(), p.total)).unwrap();
    assert_eq!((page("asha", Some(w), vec![], 1).await, page("ben", None, vec![], 1).await, page("ben", None, vec![], 2).await, page("ben", None, vec![], 3).await), ((2, 2), (2, 3), (1, 3), (0, 3)));
    assert_eq!(page("asha", None, vec![RunState::Failed], 1).await, (0, 0));
    assert_eq!((t.runs(w).await.len(), t.who("ben").call(ListRuns { workflow: Some(w), states: vec![], before: None, count: 9 }).await.unwrap().len()), (2, 3));
    // Only publishing changes whose access it uses, and Asha is told.
    let d = t.who("ben").call(GetWorkflow { id: w }).await.unwrap();
    t.who("ben").call(SaveDraft { id: w, revision: d.revision, graph: d.graph, rules: Rules { keep: 3, ..d.rules } }).await.unwrap();
    assert_eq!(t.asha().call(GetWorkflow { id: w }).await.unwrap().info.runs_as, Some(user("asha")));
    assert_eq!(t.publish("ben", w).await.runs_as, Some(user("ben")));
    t.jobs().await;
    let told = t.k.kernel().pushed().pop().unwrap();
    assert!(told.user == user("asha") && told.body["body"].as_str().unwrap().contains("ben"));
    t.who("ben").call(SetActive { id: w, active: false }).await.unwrap();
    refused(t.asha().call(SetActive { id: w, active: true }).await, "kinetic.not_yours");
    // A key may start, but not publish.
    refused(t.asha().api_key().call(Publish { id: w, revision: 1, note: String::new() }).await, "interactive_only");
}

#[tokio::test]
async fn private_events_leave_no_trace() {
    let t = T::new().await;
    t.who("cleo").call(Start {}).await.unwrap();
    let on = || Graph { triggers: vec![trigger("start", On::Event { event: "cord.message_sent".into(), when: None })], ..chain(vec![set("a", json!("{{ trigger.message.text }}"))]) };
    let w = t.published(on()).await;
    let waits = t.published(chain(vec![does("wait", Does::Wait { until: Until::Event { event: "cord.message_sent".into(), when: None, seconds: 3600 } })])).await;
    let run = t.start(waits, Value::Null).await;
    t.jobs().await;
    let write = async |from: &str, to: &str, text: &str| {
        let chat = t.who(from).call(cord_api::OpenDirect { user: user(to) }).await.unwrap().chat.id;
        t.who(from).inside().call(cord_api::Post { chat, text: text.into(), id: None }).await.unwrap();
        t.jobs().await;
    };
    write("ben", "cleo", "secret").await;
    assert_eq!((t.runs(w).await.len(), t.run(run).await.state()), (0, RunState::Waiting));
    write("ben", "asha", "hi").await;
    let runs = t.runs(w).await;
    assert_eq!((runs.len(), t.run(run).await.state()), (1, RunState::Done));
    assert_eq!(t.run(runs[0].id).await.output("a").await, json!("hi"));
}

#[tokio::test]
async fn somebody_leaves() {
    let t = T::new().await;
    let w = t.create(chain(vec![does("wait", Does::Wait { until: Until::Seconds { seconds: "60".into() } })])).await;
    t.publish("ben", w).await;
    let run = t.start(w, Value::Null).await;
    t.jobs().await;
    t.k.workspace().remove_member(user("the owner"), user("ben")).await.unwrap();
    t.jobs().await;
    let i = t.asha().call(GetWorkflow { id: w }).await.unwrap().info;
    assert!(!i.active && i.paused.unwrap().contains("left"));
    assert_eq!(t.run(run).await.state(), RunState::Failed);
    refused(t.asha().call(SetActive { id: w, active: true }).await, "kinetic.not_yours");
    t.publish("asha", w).await;
}

/// Ben starts Asha's workflow and leaves: her run goes on.
#[tokio::test]
async fn whoever_started_it_leaves() {
    let t = T::new().await;
    let w = t.published(chain(vec![does("wait", Does::Wait { until: Until::Seconds { seconds: "60".into() } }), set("a", json!(1))])).await;
    let run = Id::new();
    t.who("ben").call(StartRun { id: run, workflow: w, input: Json(Value::Null), draft: false, trigger: None }).await.unwrap();
    t.k.workspace().remove_member(user("the owner"), user("ben")).await.unwrap();
    t.jobs().await;
    t.pass(61).await;
    assert_eq!(t.run(run).await.state(), RunState::Done);
}

#[tokio::test]
async fn spaces() {
    let t = T::new().await;
    let w = t.published(chain(vec![set("a", json!(1))])).await;
    t.start(w, Value::Null).await;
    let home = t.k.as_user("asha").in_space("Home");
    assert_eq!(home.call(Start {}).await.unwrap().workflows.len(), 0);
    let runs = |c: Caller<'static>| async move { c.call(ListRuns { workflow: None, states: vec![], before: None, count: 9 }).await.unwrap().len() };
    let _ = runs;
    let list = || ListRuns { workflow: None, states: vec![], before: None, count: 9 };
    assert_eq!((home.call(list()).await.unwrap().len(), t.asha().call(list()).await.unwrap().len(), t.asha().in_space("Home").call(list()).await.unwrap().len()), (0, 1, 1));
    let space = t.k.space("Home").await;
    // Into a project of another space, with its runs.
    let other = Id::new();
    t.asha().call(SaveProject { id: other, name: "Other".into(), space }).await.unwrap();
    let moved = t.asha().call(ChangeWorkflow { id: w, name: "Moved".into(), description: String::new(), project: other, folder: None }).await.unwrap();
    assert_eq!((moved.project, moved.space), (other, space));
    assert_eq!((home.call(list()).await.unwrap().len(), home.call(Start {}).await.unwrap().workflows[0].name.clone()), (1, "Moved".into()));
}
