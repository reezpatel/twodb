//! Surfaces and their controls.
use crate::{model::asked, *};
use tacktick_api::{BoardSetup, CreateBoard};

fn surface(title: &str, components: Value, data: Value, actions: Value) -> String {
    call("create_surface", json!({ "title": title, "summary": "For a test", "components": components, "data": data, "actions": actions }))
}
fn simple(title: &str) -> String {
    surface(title, json!([{ "id": "root", "component": "Button", "text": "Go", "action": { "event": { "name": "go", "context": { "n": 1 } } } }]), json!({}), json!([]))
}
impl T {
    async fn look(&self, id: Id<Surface>) -> (SurfaceInfo, Value, Value, Vec<PressInfo>) {
        match self.hear("asha", OpenSurface { surface: id }).await.unwrap().pop().unwrap() {
            SurfacePiece::Surface { info, components, data, presses } => (info, components.0, data.0, presses),
            SurfacePiece::Still => panic!("nothing came"),
        }
    }
    async fn board(&self) -> BoardSetup {
        self.asha().call(CreateBoard { name: "Launch".into(), prefix: "LA".into(), mode: "task".into() }).await.unwrap()
    }
}

#[tokio::test]
async fn made_and_changed() {
    let t = T::new().await;
    let all = t.say(&format!("{}\nsay See <@$id>", surface("Plan", json!([{ "id": "root", "component": "Text", "text": { "@path": "/text" } }]), json!({ "text": "Hello" }), json!([])))).await;
    let s = t.surfaces().await[0].clone();
    assert_eq!((&*s.title, &*s.summary, s.revision, &s.niri), ("Plan", "For a test", 1, &None));
    assert_eq!((all[0].names[0].kind, &*all[0].names[0].name), (ReferenceKind::Surface, "Plan"));
    let more = format!("{}\nsay ok", call("update_surface", json!({ "id": s.id, "title": "New plan", "data": { "/text": "Bye" }, "components": [{ "id": "root", "component": "Alert", "text": { "@path": "/text" } }] })));
    t.say(&more).await;
    let (info, components, data, _) = t.look(s.id).await;
    assert_eq!((&*info.title, info.revision, &components[0]["component"], data), ("New plan", 2, &json!("Alert"), json!({ "text": "Bye" })));
    // What is wrong is told to the model, and changes nothing.
    let all = t.say(&call("update_surface", json!({ "id": s.id, "components": [{ "id": "root", "component": "Html" }] }))).await;
    assert!(all[0].text.contains("There is no `Html`"), "{}", all[0].text);
    assert_eq!(t.look(s.id).await.0.revision, 2);
    // Nobody else sees it.
    assert_eq!(code(t.hear("ben", OpenSurface { surface: s.id }).await), "membrain.not_found");
    assert_eq!(code(t.who("ben").call(Act { id: Id::new(), surface: s.id, name: "x".into(), context: Json(json!({})), entered: None }).await), "membrain.not_found");
    assert!(t.who("ben").call(Present { surface: s.id, pinned: Some(true), archived: None }).await.is_err());
    t.asha().call(Present { surface: s.id, pinned: Some(true), archived: Some(true) }).await.unwrap();
    assert!(t.surfaces().await.is_empty());

    // A Niri has its own, and cannot change those of Nora.
    let task = format!("{}\n{}\n{}\nsay done", simple("Of the Niri"), call("update_surface", json!({ "id": s.id, "title": "Mine" })), call("delete_surface", json!({ "id": s.id })));
    t.say(&format!("{}\nsay ok", call("spawn_niri", json!({ "name": "Maker", "task": task, "reply": false })))).await;
    let of = t.surfaces().await[0].clone();
    assert_eq!((&*of.title, &*of.niri.unwrap().name), ("Of the Niri", "Maker"));
    assert_eq!(t.look(s.id).await.0.title, "New plan");
    t.say(&format!("{}\nsay ok", call("delete_surface", json!({ "id": s.id })))).await;
    assert_eq!(code(t.hear("asha", OpenSurface { surface: s.id }).await), "membrain.not_found");
}

#[tokio::test]
async fn a_control_for_the_agent() {
    let t = T::new().await;
    t.say(&format!("{}\nsay ok", simple("Nora's"))).await;
    let s = t.surfaces().await[0].id;
    let act = |id, name: &str| Act { id, surface: s, name: name.into(), context: Json(json!({ "n": 7 })), entered: None };
    assert_eq!(code(t.asha().call(act(Id::new(), "other")).await), "membrain.glance.stale");
    let id = Id::new();
    for _ in 0..2 {
        t.asha().call(act(id, "go")).await.unwrap();
    }
    assert_eq!(t.look(s).await.3[0].state, PressState::Working);
    t.jobs().await;
    let p = t.look(s).await.3;
    assert_eq!((p.len(), p[0].state, p[0].agent), (1, PressState::Done, true));
    let q = asked("used `go` on your surface");
    assert!(q.last().unwrap().to_string().contains("\\\\\\\"n\\\\\\\":7") || q.last().unwrap().to_string().contains("\\\"n\\\":7"), "{}", q.last().unwrap());
    assert!(t.messages().await.last().unwrap().nora);

    // One of a Niri goes to the Niri, also if that is finished.
    t.say(&format!("{}\nsay ok", call("spawn_niri", json!({ "name": "Maker", "task": format!("{}\nsay done", simple("Of the Niri")), "reply": false })))).await;
    let s = t.surfaces().await.into_iter().find(|s| s.niri.is_some()).unwrap();
    let before = t.messages().await.len();
    t.asha().call(Act { id: Id::new(), surface: s.id, name: "go".into(), context: Json(json!({})), entered: None }).await.unwrap();
    t.jobs().await;
    assert_eq!(t.messages().await.len(), before);
    let log = serde_json::to_string(&t.hear("asha", OpenNiri { niri: s.niri.unwrap().id.parse().unwrap(), after: 0, most: None }).await.unwrap()).unwrap();
    assert!(log.contains("The user used `go`"), "{log}");
}

#[tokio::test]
async fn a_control_for_a_plugin() {
    let t = T::new().await;
    let b = t.board().await;
    let make = |tool: &str| {
        surface(
            "Tickets",
            json!([
                { "id": "root", "component": "Column", "children": ["title", "add"] },
                { "id": "title", "component": "TextField", "label": "Title", "value": { "@path": "/title" } },
                { "id": "add", "component": "Button", "text": "Add", "action": { "event": { "name": "add", "context": { "title": { "@path": "/title" } } } } }
            ]),
            json!({ "title": "", "board": b.board.id }),
            json!([{ "name": "add", "tool": tool, "input": { "name": { "@context": "title" }, "prefix": "ZZ", "mode": "task" }, "result": "/made" }]),
        )
    };
    t.say(&format!("{}\nsay ok", make("tacktick.board.create"))).await;
    let s = t.surfaces().await[0].id;
    let asked_before = asked("the user pressed \\\"add\\\"").len();
    let (id, before) = (Id::new(), t.messages().await.len());
    for _ in 0..2 {
        // Whatever the app sends besides, it changes neither the method nor the rest of the input.
        t.asha().call(Act { id, surface: s, name: "add".into(), context: Json(json!({ "title": "From a button", "prefix": "XX", "tool": "tacktick.board.delete" })), entered: None }).await.unwrap();
    }
    t.jobs().await;
    let (info, _, data, p) = t.look(s).await;
    assert_eq!((p.len(), p[0].state, p[0].agent, &p[0].error), (1, PressState::Done, false, &None));
    assert_eq!((&data["made"]["board"]["name"], &data["made"]["board"]["prefix"], info.revision), (&json!("From a button"), &json!("ZZ"), 2));
    // No model was asked, and Nora hears of it the next time.
    assert_eq!((t.messages().await.len(), asked("the user pressed \\\"add\\\"").len()), (before, asked_before));
    t.say("say well").await;
    let q = asked("the user pressed \\\"add\\\"");
    assert!(q.last().is_some_and(|q| q.to_string().contains("tacktick.board.create")));
    // The same prefix again: the error is that of the plugin, and the surface stays.
    t.asha().call(Act { id: Id::new(), surface: s, name: "add".into(), context: Json(json!({ "title": "Again" })), entered: None }).await.unwrap();
    t.jobs().await;
    let (info, _, _, p) = t.look(s).await;
    assert_eq!((p[1].state, info.revision), (PressState::Failed, 2));
    assert!(p[1].error.is_some());
    // Closed since then.
    t.preference(|p| p.closed_tools = vec!["tacktick.*".into()]).await;
    t.asha().call(Act { id: Id::new(), surface: s, name: "add".into(), context: Json(json!({ "title": "Closed" })), entered: None }).await.unwrap();
    t.jobs().await;
    assert_eq!(t.look(s).await.3[2].error.as_deref(), Some("This is not possible any more."));
    let all = t.say(&make("tacktick.board.create")).await;
    assert!(all[0].text.contains("you may not use it"), "{}", all[0].text);
    let all = t.say(&make("dispatch.job.start")).await;
    assert!(all[0].text.contains("There is no method"), "{}", all[0].text);
}

#[tokio::test]
async fn a_box_stays_ticked() {
    let t = T::new().await;
    let tick = |to: &str| json!({ "id": to, "component": "CheckBox", "label": to, "value": { "@path": format!("/{to}") }, "action": { "event": { "name": to } } });
    let make = surface(
        "Boxes",
        json!([{ "id": "root", "component": "Column", "children": ["good", "bad", "mine"] }, tick("good"), tick("bad"), tick("mine")]),
        json!({ "good": false, "bad": false, "mine": false }),
        json!([{ "name": "good", "tool": "tacktick.start", "input": {} }, { "name": "bad", "tool": "tacktick.board.create", "input": { "name": "", "prefix": "", "mode": "task" } }]),
    );
    t.say(&format!("{make}\nsay ok")).await;
    let s = t.surfaces().await[0].id;
    let tick = async |name: &str, path: &str, value: Value| t.asha().call(Act { id: Id::new(), surface: s, name: name.into(), context: Json(json!({})), entered: Some(Entered { path: path.into(), value: Json(value) }) }).await;
    for name in ["good", "bad", "mine"] {
        tick(name, &format!("/{name}"), json!(true)).await.unwrap();
    }
    t.jobs().await;
    // What could not be done is not shown as done.
    assert_eq!(t.look(s).await.2, json!({ "good": true, "bad": false, "mine": true }));
    assert_eq!(code(tick("mine", "/", json!({})).await), "membrain.wrong");
    assert_eq!(code(tick("mine", "/", json!(1)).await), "membrain.wrong");
}

#[tokio::test]
async fn a_button_for_a_plugin() {
    let t = T::new().await;
    let send = |input: Value| call("send_message", json!({ "text": "Shall I?", "buttons": [{ "text": "Make it", "tool": "tacktick.board.create", "input": input }] }));
    let all = t.say(&send(json!({ "name": 5 }))).await;
    assert!(!all[0].text.starts_with("Shall"), "{}", all[0].text);
    let all = t.say(&format!("{}\nsay (done)", send(json!({ "name": "Pressed", "prefix": "PP", "mode": "task" })))).await;
    let m = all[0].id;
    for _ in 0..2 {
        t.asha().call(Press { id: Id::new(), message: m, button: 0 }).await.unwrap();
    }
    t.jobs().await;
    let all = t.messages().await;
    let b = &all.iter().find(|x| x.id == m).unwrap().buttons[0];
    assert_eq!((b.state, &b.error), (PressState::Done, &None));
    let u = t.asha().call(ListUsage { days: 1 }).await.unwrap();
    assert_eq!(u.calls.iter().filter(|c| c.method == "tacktick.board.create").count(), 1);
    assert!(u.tokens[0].requests >= 3 && u.tokens[0].nora);
}
