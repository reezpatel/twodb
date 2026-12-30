//! The whole plugin, as agents and windows use it.
use layers::Layers;
use layers_api::*;
use layers_core::TYPES;
use serde_json::{Value, json};
use std::time::Duration;
use tokio::sync::mpsc;
use twodb_kernel::{OutsideCall, SignedIn};
use futures_util::StreamExt;
use twodb_sdk::{Error, HttpReply, HttpRequest, Id, Result, WorkspaceId, http_types};
use twodb_sdk_test::{Caller, TestKernel, user};

const DAY: u64 = 24 * 3600;

struct T {
    k: TestKernel,
}
impl T {
    async fn start() -> T {
        T { k: TestKernel::start(|k| k.plugin::<tworouter::TwoRouter>().plugin::<decode::Decode>().plugin::<Layers>()).await }
    }
    fn asha(&self) -> Caller<'_> {
        self.k.as_user("asha").in_space("work")
    }
    /// An agent of Asha.
    fn agent(&self) -> Caller<'_> {
        self.asha().api_key()
    }
    async fn board(&self, name: &str) -> Id<Board> {
        self.asha().call(CreateBoard { id: None, name: name.into(), theme: None }).await.unwrap().id
    }
    async fn put(&self, r: PutDiagram) -> PutReply {
        self.agent().call(r).await.unwrap()
    }
    async fn all(&self, id: Id<Board>) -> BoardContent {
        self.asha().call(GetBoard { id }).await.unwrap()
    }
    async fn data(&self, board: Id<Board>, key: &str) -> Value {
        self.agent().call(GetDiagram { board, key: key.into() }).await.unwrap().data
    }
    async fn changes(&self, board: Id<Board>) -> Vec<ChangeInfo> {
        self.asha().call(ListChanges { board, key: None }).await.unwrap()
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
fn put(board: Id<Board>, key: &str, data: Value) -> PutDiagram {
    PutDiagram { board, key: key.into(), kind: None, title: None, data: Some(data), remove: vec![], replace: false, text: None, beside: None, request: String::new(), label: String::new(), agent: String::new() }
}
fn flow(board: Id<Board>, key: &str) -> PutDiagram {
    PutDiagram { kind: Some("architecture".into()), title: Some("Checkout".into()), agent: "Claude Code".into(), label: "First draft".into(), ..put(board, key, json!({
        "nodes": [{ "key": "web", "name": "Website" }, { "key": "api", "name": "API" }, { "key": "db", "name": "Database" }],
        "arrows": [{ "from": "web", "to": "api", "label": "HTTPS" }, { "from": "api", "to": "db" }]
    })) }
}
fn covers(a: &DiagramInfo, b: &DiagramInfo) -> bool {
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}
fn no_covers(all: &[DiagramInfo]) {
    for (i, a) in all.iter().enumerate() {
        all[i + 1..].iter().for_each(|b| assert!(!covers(a, b), "{} and {}", a.key, b.key));
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_draws_a_board() {
    let t = T::start().await;
    let g = t.agent().call(ReadGuide { kind: None, form: None }).await.unwrap();
    assert_eq!((g.types.len(), g.detail.is_none()), (TYPES.len(), true));
    let of = |name: &str| g.methods.iter().find(|m| m.method == name).unwrap_or_else(|| panic!("{name} is missing")).clone();
    assert_eq!((of("layers.change.undo").fields, of("layers.icon.search").fields), (vec!["id".to_string(), "whole?".into()], vec!["words".to_string(), "most?".into()]));
    assert!(of("layers.diagram.put").fields.starts_with(&["board".into(), "key".into()]) && g.methods.iter().all(|m| !m.about.is_empty()), "{:?}", g.methods);
    // A name that is wrong must not look like success.
    let ask = |params| t.k.kernel().call_from_outside(OutsideCall { signed_in: SignedIn::User(user("asha")), workspace: t.k.workspace().id(), spaces: vec![], method: "layers.guide", params });
    assert!(ask(json!({ "kinds": "bar" })).await.is_err());
    let g = t.agent().call(ReadGuide { kind: Some("bar".into()), form: Some("stacked".into()) }).await.unwrap();
    assert_eq!(g.types.len(), 4);
    assert_eq!(g.detail.unwrap().example["form"], json!("stacked"));
    let e = refused(t.agent().call(ReadGuide { kind: Some("bar".into()), form: Some("x".into()) }).await, "layers.value");
    assert!(e.message.contains("grouped, stacked, dumbbell"), "{e}");
    let icons = t.agent().call(SearchIcons { words: "s3".into(), most: Some(3) }).await.unwrap();
    assert!(icons.len() <= 3 && icons.iter().any(|i| i.starts_with("aws/")), "{icons:?}");

    let b = t.board("Shop").await;
    let r = t.put(flow(b, "flow")).await;
    assert_eq!((r.created, r.added, r.changed, r.removed), (true, 5, 0, 0));
    assert!(r.findings.is_empty() && r.change.is_some(), "{r:?}");
    t.put(PutDiagram { kind: Some("sequence".into()), beside: Some("flow".into()), text: Some("## Steps".into()), ..put(b, "steps", serde_json::from_str(TYPES.iter().find(|t| t.id == "sequence").unwrap().example).unwrap()) }).await;
    let all = t.all(b).await;
    assert_eq!((&*all.board.theme, all.board.diagrams, all.themes.len()), ("twodb", 2, 7));
    no_covers(&all.diagrams);
    let (a, c) = (all.diagrams.iter().find(|d| d.key == "flow").unwrap(), all.diagrams.iter().find(|d| d.key == "steps").unwrap());
    assert!(c.x > a.x + a.width && c.y == a.y && c.text == "## Steps");
    assert!(a.svg.contains("data-part=\"api\"") && a.svg.contains("var(--layers-ink)") && a.agent == "Claude Code");

    let text = t.agent().call(Describe { board: b, key: None }).await.unwrap();
    assert!(text.contains("# Shop") && text.contains("key: flow, type: architecture") && text.contains("Website"), "{text}");
    let text = t.agent().call(Describe { board: b, key: Some("flow".into()) }).await.unwrap();
    assert!(text.contains("\"name\": \"Database\""), "{text}");
    for (key, theme) in [(Some("flow".to_string()), None), (None, Some("twodb-dark".to_string()))] {
        let p = t.agent().call(GetPicture { board: b, key, theme, pixels: Some(800) }).await.unwrap();
        assert!(p.kind == "image/png" && p.data.starts_with("iVBORw0KGgo") && p.data.len() > 5_000);
    }
    refused(t.agent().call(GetPicture { board: b, key: None, theme: Some("pink".into()), pixels: None }).await, "layers.value");
}

#[tokio::test(flavor = "multi_thread")]
async fn every_type_can_be_put_and_shown() {
    let t = T::start().await;
    let b = t.board("All").await;
    for y in TYPES {
        let r = t.put(PutDiagram { kind: Some(y.id.into()), title: Some(y.name.into()), ..put(b, &y.key(), serde_json::from_str(y.example).unwrap()) }).await;
        assert!(r.created && r.findings.is_empty(), "{}: {r:?}", y.key());
    }
    let all = t.all(b).await.diagrams;
    assert_eq!(all.len(), TYPES.len());
    no_covers(&all);
    assert!(all.iter().any(|d| d.kind == "bar" && d.form == "stacked"));
    let p = t.agent().call(GetPicture { board: b, key: None, theme: None, pixels: None }).await.unwrap();
    assert!(p.data.len() > 50_000);
}

#[tokio::test(flavor = "multi_thread")]
async fn changes_by_key() {
    let t = T::start().await;
    let b = t.board("Shop").await;
    t.put(flow(b, "flow")).await;
    // Only what is different is sent.
    let r = t.put(put(b, "flow", json!({ "nodes": [{ "key": "api", "name": "Payments" }, { "key": "log", "name": "Log" }], "arrows": [{ "from": "api", "to": "log" }] }))).await;
    assert_eq!((r.created, r.added, r.changed, r.removed), (false, 2, 1, 0));
    let d = t.data(b, "flow").await;
    assert_eq!(d["nodes"].as_array().unwrap().iter().map(|n| n["name"].as_str().unwrap()).collect::<Vec<_>>(), ["Website", "Payments", "Log", "Database"]);
    let r = t.put(PutDiagram { data: None, title: Some("".into()), ..put(b, "flow", json!({})) }).await;
    assert_eq!((r.words_changed, r.changed, &*r.findings[0].code), (true, 0, "no_title"));
    t.asha().call(UndoChange { id: r.change.unwrap(), whole: false }).await.unwrap();
    // The same again is no change.
    let r = t.put(put(b, "flow", d.clone())).await;
    assert_eq!((r.change, r.added, r.changed), (None, 0, 0));
    assert_eq!(t.changes(b).await.iter().filter(|c| !c.undone).count(), 2);
    // Taking a part away takes its arrows along.
    let r = t.put(PutDiagram { data: None, remove: vec!["db".into()], ..put(b, "flow", json!({})) }).await;
    assert_eq!(r.removed, 2);
    refused(t.agent().call(PutDiagram { data: None, remove: vec!["db".into()], ..put(b, "flow", json!({})) }).await, "layers.data");
    // One wrong part refuses all, and says where.
    let before = t.data(b, "flow").await;
    let e = refused(t.agent().call(put(b, "flow", json!({ "nodes": [{ "key": "api", "name": "X" }], "arrows": [{ "from": "api", "to": "nowhere" }] }))).await, "layers.data");
    assert!(e.data.unwrap()["at"].as_str().unwrap().starts_with("arrows["));
    assert_eq!(t.data(b, "flow").await, before);
    // All of it anew.
    let r = t.put(PutDiagram { replace: true, ..put(b, "flow", json!({ "nodes": [{ "key": "web", "name": "Website" }] })) }).await;
    assert_eq!((r.added, r.changed, r.removed), (0, 0, 4));
}

#[tokio::test(flavor = "multi_thread")]
async fn what_is_refused() {
    let t = T::start().await;
    let b = t.board("Shop").await;
    for (r, code) in [
        (put(b, "new", json!({})), "layers.value"),
        (PutDiagram { kind: Some("nonsense".into()), ..put(b, "new", json!({})) }, "layers.data"),
        (PutDiagram { key: "Big Key".into(), ..flow(b, "x") }, "layers.value"),
        (PutDiagram { data: Some(json!([1])), ..flow(b, "x") }, "layers.value"),
        (PutDiagram { data: None, replace: true, ..flow(b, "x") }, "layers.value"),
        (PutDiagram { text: Some("x".repeat(100_001)), ..flow(b, "x") }, "layers.limit"),
        (PutDiagram { beside: Some("nothing".into()), ..flow(b, "x") }, "layers.not_found"),
        (flow(Id::new(), "x"), "layers.not_found"),
    ] {
        refused(t.agent().call(r).await, code);
    }
    assert!(t.all(b).await.diagrams.is_empty() && t.changes(b).await.is_empty());
    refused(t.asha().call(CreateBoard { id: None, name: "  ".into(), theme: None }).await, "layers.value");
    refused(t.asha().call(CreateBoard { id: None, name: "a".into(), theme: Some("pink".into()) }).await, "layers.value");
    // Nothing changes in the archive, but it can be read.
    t.put(flow(b, "x")).await;
    let put_away = |archived| ChangeBoard { id: b, name: None, theme: None, archived: Some(archived), spaces: None };
    t.asha().call(put_away(true)).await.unwrap();
    refused(t.agent().call(flow(b, "y")).await, "layers.archived");
    refused(t.agent().call(UndoChange { id: t.changes(b).await[0].id, whole: false }).await, "layers.archived");
    assert_eq!(t.all(b).await.diagrams.len(), 1);
    t.asha().call(put_away(false)).await.unwrap();
    // An agent cannot delete a board, a person can.
    refused(t.agent().call(DeleteBoard { id: b }).await, "interactive_only");
    t.asha().call(DeleteBoard { id: b }).await.unwrap();
    refused(t.asha().call(GetBoard { id: b }).await, "layers.not_found");
}

#[tokio::test(flavor = "multi_thread")]
async fn undo_and_redo() {
    let t = T::start().await;
    let b = t.board("Shop").await;
    t.put(flow(b, "flow")).await;
    let mut states = vec![t.data(b, "flow").await];
    for i in 0..3 {
        t.put(PutDiagram { label: format!("Step {i}"), text: Some(format!("text {i}")), ..put(b, "flow", json!({ "nodes": [{ "key": "api", "name": format!("API {i}") }] })) }).await;
        states.push(t.data(b, "flow").await);
    }
    t.asha().call(MoveDiagram { board: b, key: "flow".into(), x: 700.0, y: -50.0 }).await.unwrap();
    t.agent().call(DeleteDiagram { board: b, key: "flow".into(), request: String::new(), label: String::new(), agent: String::new() }).await.unwrap();
    let all = t.changes(b).await;
    assert_eq!(all.iter().map(|c| (c.what, c.next)).collect::<Vec<_>>(), [(ChangeKind::Deleted, true), (ChangeKind::Changed, false), (ChangeKind::Changed, false), (ChangeKind::Changed, false), (ChangeKind::Created, false)]);
    refused(t.asha().call(UndoChange { id: all[1].id, whole: false }).await, "layers.not_next");
    // Back to the empty board, one step after the other. The deleted one comes back where it was moved to.
    for (i, c) in all.iter().enumerate() {
        let r = t.asha().call(UndoChange { id: c.id, whole: false }).await.unwrap();
        assert_eq!((&*r[0].key, r[0].there), ("flow", i < states.len()));
        match states.len().checked_sub(i + 1) {
            Some(s) => {
                let d = t.agent().call(GetDiagram { board: b, key: "flow".into() }).await.unwrap();
                assert_eq!((d.data, d.diagram.x, d.diagram.y), (states[s].clone(), 700.0, -50.0), "{i}");
            }
            None => assert!(t.all(b).await.diagrams.is_empty()),
        }
    }
    refused(t.asha().call(UndoChange { id: all[4].id, whole: false }).await, "layers.not_next");
    refused(t.asha().call(RedoChange { id: all[0].id, whole: false }).await, "layers.not_next");
    for (c, state) in all.iter().rev().zip(&states) {
        t.asha().call(RedoChange { id: c.id, whole: false }).await.unwrap();
        assert_eq!(&t.data(b, "flow").await, state);
    }
    assert_eq!(t.all(b).await.diagrams[0].text, "text 2");
    // After a new change what was undone cannot come back.
    let now = t.changes(b).await;
    t.asha().call(UndoChange { id: now[1].id, whole: false }).await.unwrap();
    t.put(put(b, "flow", json!({ "nodes": [{ "key": "web", "name": "Shop" }] }))).await;
    assert_eq!(t.changes(b).await.len(), 4);
    refused(t.asha().call(RedoChange { id: now[1].id, whole: false }).await, "layers.not_found");
}

#[tokio::test(flavor = "multi_thread")]
async fn one_request_is_undone_at_once() {
    let t = T::start().await;
    let b = t.board("Shop").await;
    t.put(flow(b, "one")).await;
    let before = t.data(b, "one").await;
    let rename = |key: &str, name: &str| PutDiagram { request: "r1".into(), ..put(b, key, json!({ "nodes": [{ "key": "api", "name": name }] })) };
    t.put(rename("one", "Orders")).await;
    t.put(PutDiagram { request: "r1".into(), ..flow(b, "two") }).await;
    let last = t.put(rename("one", "Order API")).await.change.unwrap();
    let after = t.data(b, "one").await;
    let undo = |whole| UndoChange { id: last, whole };
    let r = t.asha().call(undo(true)).await.unwrap();
    assert_eq!(r.iter().map(|s| (&*s.key, s.there)).collect::<Vec<_>>(), [("one", true), ("two", false)]);
    assert_eq!((t.data(b, "one").await, t.all(b).await.diagrams.len()), (before.clone(), 1));
    t.asha().call(RedoChange { id: last, whole: true }).await.unwrap();
    assert_eq!((t.data(b, "one").await, t.all(b).await.diagrams.len()), (after, 2));
    // If one of them cannot be undone any more, none is.
    t.put(put(b, "two", json!({ "nodes": [{ "key": "web", "name": "New" }] }))).await;
    let now = t.data(b, "one").await;
    refused(t.asha().call(undo(true)).await, "layers.not_next");
    assert_eq!((t.data(b, "one").await, t.changes(b).await.iter().any(|c| c.undone)), (now, false));
}

#[tokio::test(flavor = "multi_thread")]
async fn comments_for_agents() {
    let t = T::start().await;
    let b = t.board("Shop").await;
    t.put(flow(b, "flow")).await;
    let add = |key: Option<&str>, part: Option<&str>, text: &str| AddComment { board: b, id: None, key: key.map(Into::into), part: part.map(Into::into), answer_to: None, text: text.into(), agent: String::new() };
    let list = async |done| t.agent().call(ListComments { board: b, done }).await.unwrap();
    let id = Id::new();
    let first = AddComment { id: Some(id), ..add(Some("flow"), Some("api"), " Rename this to Billing ") };
    t.asha().call(first.clone()).await.unwrap();
    t.asha().call(first).await.unwrap();
    t.asha().call(add(Some("flow"), Some("web->api"), "Is this safe?")).await.unwrap();
    t.asha().call(add(None, None, "Add a diagram of the database")).await.unwrap();
    for (r, code) in [(add(Some("no"), None, "x"), "layers.not_found"), (add(Some("flow"), Some("no"), "x"), "layers.not_found"), (add(None, Some("api"), "x"), "layers.value"), (add(None, None, " "), "layers.value")] {
        refused(t.asha().call(r).await, code);
    }
    let all = list(false).await;
    assert_eq!(all.iter().map(|c| (&*c.text, &*c.part_name)).collect::<Vec<_>>(), [("Rename this to Billing", "API"), ("Is this safe?", "HTTPS"), ("Add a diagram of the database", "")]);
    assert_eq!(all[0].about.as_ref().unwrap()["name"], json!("API"));
    assert_eq!(t.all(b).await.board.open_comments, 3);
    assert!(t.agent().call(Describe { board: b, key: None }).await.unwrap().contains("Open comments: 3"));
    // The agent does it, answers, and is done.
    t.put(PutDiagram { remove: vec!["api".into()], ..put(b, "flow", json!({ "nodes": [{ "key": "billing", "name": "Billing" }] })) }).await;
    t.agent().call(FinishComment { id, done: true, text: "Done, it is Billing now.".into(), agent: "Claude Code".into() }).await.unwrap();
    assert_eq!(list(false).await.len(), 2);
    let all = list(true).await;
    // It stays although its part is gone.
    assert_eq!((all[0].done, &all[0].about, &*all[0].answers[0].agent), (true, &None, "Claude Code"));
    let bob = t.k.as_user("bob").in_space("work");
    refused(bob.call(DeleteComment { id }).await, "layers.not_yours");
    refused(t.agent().call(DeleteComment { id }).await, "interactive_only");
    t.asha().call(DeleteComment { id }).await.unwrap();
    assert_eq!(list(true).await.len(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn agents_at_the_same_time_lose_nothing() {
    let t = T::start().await;
    let b = t.board("Shop").await;
    t.put(flow(b, "flow")).await;
    let one = |i: usize| t.put(put(b, "flow", json!({ "nodes": [{ "key": format!("n{i}"), "name": format!("Part {i}") }] })));
    tokio::join!(one(0), one(1), one(2), one(3), one(4));
    assert_eq!(t.data(b, "flow").await["nodes"].as_array().unwrap().len(), 8);
    let all = t.changes(b).await;
    assert_eq!(all.len(), 6);
    for c in all {
        t.asha().call(UndoChange { id: c.id, whole: false }).await.unwrap();
    }
    assert!(t.all(b).await.diagrams.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_growing_diagram_makes_room() {
    let t = T::start().await;
    let b = t.board("Shop").await;
    for i in 0..5 {
        t.put(flow(b, &format!("d{i}"))).await;
    }
    no_covers(&t.all(b).await.diagrams);
    let nodes: Vec<Value> = (0..12).map(|i| json!({ "key": format!("x{i}"), "name": format!("Another service {i}") })).collect();
    let arrows: Vec<Value> = (1..12).map(|i| json!({ "from": format!("x{}", i - 1), "to": format!("x{i}") })).collect();
    let r = t.put(put(b, "d0", json!({ "nodes": nodes, "arrows": arrows }))).await;
    no_covers(&t.all(b).await.diagrams);
    t.asha().call(UndoChange { id: r.change.unwrap(), whole: false }).await.unwrap();
    no_covers(&t.all(b).await.diagrams);
}

#[tokio::test(flavor = "multi_thread")]
async fn lists_and_search() {
    let t = T::start().await;
    let (a, b) = (t.board("Checkout").await, t.board("Payroll").await);
    t.put(PutDiagram { text: Some("Runs in Dublin".into()), ..flow(b, "flow") }).await;
    let list = async |words: &str| -> Vec<Id<Board>> { t.asha().call(ListBoards { archived: false, words: (!words.is_empty()).then(|| words.into()) }).await.unwrap().into_iter().map(|b| b.id).collect() };
    assert_eq!(list("").await, [b, a]);
    // The name of a board, the title of a diagram, a part in it, and the text beside it.
    assert_eq!(list("checkout").await, [b, a]);
    assert_eq!((list("payroll").await, list("database").await, list("dublin").await, list("nothing").await), (vec![b], vec![b], vec![b], vec![]));
    let home = t.k.as_user("asha").in_space("home");
    assert!(home.call(ListBoards { archived: false, words: None }).await.unwrap().is_empty());
    let space = t.k.space("home").await;
    let moved = t.asha().call(ChangeBoard { id: a, name: Some("Till".into()), theme: Some("blueprint".into()), archived: None, spaces: Some(vec![space]) }).await.unwrap();
    assert_eq!((&*moved.name, &*moved.theme, moved.spaces), ("Till", "blueprint", vec![space]));
    assert_eq!(home.call(ListBoards { archived: false, words: None }).await.unwrap().len(), 1);
    // Its diagrams can still be read and changed by its id, from any space.
    t.put(flow(a, "flow")).await;
    assert_eq!(home.call(ListBoards { archived: false, words: None }).await.unwrap()[0].diagrams, 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn old_changes_go() {
    let t = T::start().await;
    let b = t.board("Shop").await;
    t.put(flow(b, "flow")).await;
    // From the first run on, a schedule counts.
    t.k.run_jobs().await;
    t.k.wait(Duration::from_secs(20 * DAY));
    t.put(put(b, "flow", json!({ "nodes": [{ "key": "api", "name": "New" }] }))).await;
    t.k.wait(Duration::from_secs(11 * DAY));
    for (name, error) in t.k.run_jobs().await {
        assert_eq!(error, None, "{name}");
    }
    let all = t.changes(b).await;
    assert_eq!(all.iter().map(|c| c.what).collect::<Vec<_>>(), [ChangeKind::Changed]);
    t.asha().call(UndoChange { id: all[0].id, whole: false }).await.unwrap();
    assert_eq!(t.data(b, "flow").await["nodes"][1]["name"], json!("API"));
}

/// An open window.
struct Window {
    from: mpsc::Receiver<Value>,
    task: tokio::task::JoinHandle<Result<()>>,
}
impl Window {
    async fn open(t: &T, who: &str, board: Id<Board>) -> Window {
        t.k.as_user(who).in_space("work").call(GetBoard { id: board }).await.unwrap();
        let (k, w, space) = (t.k.kernel().clone(), t.k.workspace().id(), t.k.space("work").await);
        let (to, from) = mpsc::channel(1);
        let who = user(who);
        let task = tokio::spawn(async move { k.stream_from_outside(OutsideCall { signed_in: SignedIn::User(who), workspace: w, spaces: vec![space], method: "layers.live", params: json!({ "board": board }) }, to).await });
        let mut w = Window { from, task };
        assert_eq!(w.next().await, json!("Ready"));
        w
    }
    async fn next(&mut self) -> Value {
        tokio::time::timeout(Duration::from_secs(5), self.from.recv()).await.expect("some news").expect("it is open")
    }
    async fn here(&mut self, who: &[&str]) {
        let mut all: Vec<_> = who.iter().map(|w| user(w)).collect();
        all.sort();
        assert_eq!(self.next().await, json!({ "Here": { "users": all } }));
    }
}
#[tokio::test(flavor = "multi_thread")]
async fn windows_see_changes_and_each_other() {
    let t = T::start().await;
    let (b, other) = (t.board("Shop").await, t.board("Other").await);
    let mut asha = Window::open(&t, "asha", b).await;
    asha.here(&["asha"]).await;
    let mut bob = Window::open(&t, "bob", b).await;
    bob.here(&["asha", "bob"]).await;
    asha.here(&["asha", "bob"]).await;
    // Nothing of another board.
    t.put(flow(other, "flow")).await;
    let id = t.put(flow(b, "flow")).await.id;
    assert_eq!(bob.next().await, json!({ "Diagrams": { "ids": [id] } }));
    // The page is closed.
    bob.task.abort();
    drop(bob.from);
    assert_eq!(asha.next().await, json!({ "Diagrams": { "ids": [id] } }));
    asha.here(&["asha"]).await;
    t.asha().call(ChangeBoard { id: b, name: Some("Till".into()), theme: None, archived: None, spaces: None }).await.unwrap();
    assert_eq!(asha.next().await, json!("Board"));
    t.asha().call(DeleteBoard { id: b }).await.unwrap();
    refused(asha.task.await.unwrap(), "layers.not_found");
}


/// Asks as a page without an account does. Gives the status, what the page has now, and the body.
async fn guest(t: &T, workspace: WorkspaceId, secret: &str, seen: &str, path: &str) -> (u16, String, Vec<u8>) {
    let (path, query) = path.split_once('?').unwrap_or((path, ""));
    let mut headers = http_types::HeaderMap::new();
    headers.insert("x-layers-link", secret.parse().unwrap());
    headers.insert("x-layers-seen", seen.parse().unwrap());
    let r = HttpRequest { method: http_types::Method::GET, path: path.into(), query: query.into(), headers, browser_credential: None, body: HttpReply::new(http_types::StatusCode::OK, "", "").body };
    let r = t.k.kernel().webhook_from_outside("layers", workspace, r).await.unwrap();
    let seen = r.headers.get("x-layers-seen").map(|v| v.to_str().unwrap().to_string()).unwrap_or_default();
    let body = r.body.fold(vec![], |mut all, p| async move { all.extend_from_slice(&p.unwrap()); all }).await;
    (r.status.as_u16(), seen, body)
}
fn link(board: Id<Board>, days: Option<u32>) -> CreateLink {
    CreateLink { board, name: "For Mia".into(), days }
}
#[tokio::test(flavor = "multi_thread")]
async fn guests_see_one_board_and_nothing_else() {
    let t = T::start().await;
    let w = t.k.workspace().id();
    let (b, other) = (t.board("Shop").await, t.board("Secret plans").await);
    t.put(PutDiagram { text: Some("How it **pays**".into()), ..flow(b, "flow") }).await;
    t.put(flow(other, "hidden")).await;
    t.asha().call(AddComment { board: b, id: None, key: None, part: None, answer_to: None, text: "Only for us".into(), agent: String::new() }).await.unwrap();
    assert!(!t.all(b).await.board.shared);
    let NewLink { link: l, secret } = t.asha().call(link(b, None)).await.unwrap();
    assert!(secret.len() == 64 && t.all(b).await.board.shared && !t.all(other).await.board.shared);

    let (status, seen, body) = guest(&t, w, &secret, "", "/board").await;
    let text = String::from_utf8(body).unwrap();
    let v: Value = serde_json::from_str(&text).unwrap();
    assert_eq!((status, v["name"].as_str(), v["diagrams"].as_array().unwrap().len()), (200, Some("Shop"), 1));
    // Nothing about people, spaces, comments or what is elsewhere.
    for hidden in ["Only for us", "Secret plans", "Claude Code", "edited_by", "created_by", "spaces", "agent", &user("asha").to_string(), &b.to_string(), &secret] {
        assert!(!text.contains(hidden), "a guest sees {hidden}");
    }
    // The same again is not sent again, until something is different.
    let (status, _, body) = guest(&t, w, &secret, &seen, "/board").await;
    assert!(status == 204 && body.is_empty());
    t.put(put(b, "flow", json!({ "nodes": [{ "key": "log", "name": "Log" }] }))).await;
    assert_eq!(guest(&t, w, &secret, &seen, "/board").await.0, 200);

    let (status, _, png) = guest(&t, w, &secret, "", "/picture?key=flow&theme=dark").await;
    assert!(status == 200 && png.starts_with(b"\x89PNG"));
    for (format, begins) in [("svg", "<svg"), ("json", "{"), ("markdown", "# Shop")] {
        let (status, _, file) = guest(&t, w, &secret, "", &format!("/file?format={format}")).await;
        assert!(status == 200 && file.starts_with(begins.as_bytes()), "{format}");
    }

    // Everything else is the same "nothing here".
    let wrong = "0".repeat(64);
    for (w, secret, path) in [
        (w, &*wrong, "/board"), (w, "", "/board"), (w, &secret, "/"), (w, &secret, "/boards"), (w, &secret, "/file"), (w, &secret, "/file?format=pdf"),
        (w, &secret, "/file?format=svg&key=hidden"), (w, &secret, "/picture?key=hidden"), (w, &secret, "/picture?theme=pink"),
    ] {
        let (status, _, body) = guest(&t, w, secret, "", path).await;
        assert!(status == 404 && body.is_empty(), "{path}");
    }
    let elsewhere = t.k.kernel().workspaces().create("Elsewhere", user("eve")).await.unwrap().id();
    assert_eq!(guest(&t, elsewhere, &secret, "", "/board").await.0, 404);

    // Removed, ended, switched off, deleted.
    refused(t.agent().call(link(b, None)).await, "interactive_only");
    let short = t.asha().call(link(b, Some(7))).await.unwrap().secret;
    refused(t.asha().call(link(b, Some(0))).await, "layers.limit");
    refused(t.asha().call(ChangeSharing { allowed: false }).await, "forbidden");
    assert!(!t.asha().call(GetSharing {}).await.unwrap().can_change);
    t.k.as_owner().call(ChangeSharing { allowed: false }).await.unwrap();
    assert!(guest(&t, w, &short, "", "/board").await.0 == 404 && !t.all(b).await.board.shared);
    refused(t.asha().call(link(b, None)).await, "layers.sharing_off");
    t.k.as_owner().call(ChangeSharing { allowed: true }).await.unwrap();
    assert_eq!(guest(&t, w, &short, "", "/board").await.0, 200);
    t.asha().call(RemoveLink { id: l.id }).await.unwrap();
    assert_eq!(guest(&t, w, &secret, "", "/board").await.0, 404);
    let forever = t.asha().call(link(b, None)).await.unwrap().secret;
    t.k.wait(Duration::from_secs(8 * DAY));
    assert_eq!((guest(&t, w, &short, "", "/board").await.0, guest(&t, w, &forever, "", "/board").await.0), (404, 200));
    t.k.run_jobs().await;
    assert_eq!(t.asha().call(ListLinks { board: b }).await.unwrap().len(), 1);
    t.asha().call(DeleteBoard { id: b }).await.unwrap();
    assert_eq!(guest(&t, w, &forever, "", "/board").await.0, 404);
}

#[tokio::test(flavor = "multi_thread")]
async fn files_to_take_along() {
    let t = T::start().await;
    let b = t.board("Shop <script>").await;
    t.put(PutDiagram { title: Some("<script>alert(1)</script>".into()), text: Some("Words".into()), ..flow(b, "flow") }).await;
    let file = async |key: Option<&str>, format| t.agent().call(Export { board: b, key: key.map(Into::into), format, theme: Some("dark".into()) }).await.unwrap();
    for key in [None, Some("flow")] {
        let f = file(key, Format::Svg).await;
        assert_eq!(f.kind, "image/svg+xml");
        assert!(f.text.starts_with("<svg") && f.text.contains("@font-face") && !f.text.contains("var(--") && !f.text.contains("<script"), "{}", &f.text[..300]);
    }
    let json: Value = serde_json::from_str(&file(None, Format::Json).await.text).unwrap();
    assert_eq!(json["diagrams"][0]["data"]["nodes"][2]["name"], "Database");
    assert!(file(None, Format::Markdown).await.text.contains("\n\nWords\n"));
}

#[tokio::test(flavor = "multi_thread")]
async fn everybody_chooses_their_own_theme() {
    let t = T::start().await;
    let ben = || t.k.as_user("ben").in_space("work");
    let first = t.asha().call(GetPreference {}).await.unwrap();
    assert_eq!((first.theme.as_str(), first.themes.is_empty()), ("twodb", false));
    refused(t.asha().call(SavePreference { theme: "neon".into() }).await, "layers.value");
    for theme in ["dark", "blueprint"] {
        t.asha().call(SavePreference { theme: theme.into() }).await.unwrap();
        assert_eq!(t.asha().call(GetPreference {}).await.unwrap().theme, theme);
    }
    assert_eq!(ben().call(GetPreference {}).await.unwrap().theme, "twodb");
}
