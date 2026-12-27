//! What an AI may call for a user, and many agents at the same time.
use std::{
    sync::atomic::{AtomicUsize, Ordering::SeqCst},
    time::{Duration, Instant},
};
use twodb_sdk::prelude::*;
use twodb_sdk_test::{TestKernel, user};

mod shelf_api {
    use twodb_contract::prelude::*;
    contract!("shelf", methods = [Put, All, Person, Owner, Never, Pieces, Inside, Ask, Fail]);
    /// Puts a book on the shelf.
    #[method("shelf.put", public)]
    pub struct Put { /** Its title */ pub title: String }
    impl Returns for Put { type Output = Vec<String>; type Error = Error; }
    #[method("shelf.all", public, tool = "read")]
    pub struct All {}
    impl Returns for All { type Output = u32; type Error = Error; }
    #[method("shelf.person", public, interactive_only)]
    pub struct Person {}
    impl Returns for Person { type Output = (); type Error = Error; }
    #[method("shelf.owner", public, only = "workspace_owner")]
    pub struct Owner {}
    impl Returns for Owner { type Output = (); type Error = Error; }
    #[method("shelf.never", public, tool = false)]
    pub struct Never {}
    impl Returns for Never { type Output = (); type Error = Error; }
    #[method("shelf.pieces", public, stream)]
    pub struct Pieces {}
    impl Streams for Pieces { type Item = u32; type Error = Error; }
    #[method("shelf.inside")]
    pub struct Inside {}
    impl Returns for Inside { type Output = (); type Error = Error; }
    /// Goes on to a method for persons.
    #[method("shelf.ask", public)]
    pub struct Ask {}
    impl Returns for Ask { type Output = (); type Error = Error; }
    #[method("shelf.fail", public)]
    pub struct Fail {}
    impl Returns for Fail { type Output = (); type Error = Error; }
}
mod mind_api {
    use twodb_contract::prelude::*;
    contract!("mind", methods = [Try, Names, Start], jobs = [Think, Quick]);
    #[method("mind.try", public)]
    pub struct Try { pub method: String, pub input: Json<serde_json::Value>, pub spaces: Option<Vec<SpaceId>> }
    impl Returns for Try { type Output = Json<serde_json::Value>; type Error = Error; }
    #[method("mind.names", public)]
    pub struct Names {}
    impl Returns for Names { type Output = Vec<String>; type Error = Error; }
    #[method("mind.start", public)]
    pub struct Start { pub agents: u32 }
    impl Returns for Start { type Output = (); type Error = Error; }
    #[job("mind.think", agent, minutes = 5)]
    pub struct Think(pub u32);
    #[job("mind.quick")]
    pub struct Quick;
}
use mind_api::*;
use shelf_api::*;

twodb_sdk::plugin!(Shelf, inline = "id = 'shelf'\nversion = '0.1.0'\nscope.spaces = 'multi'");
impl Plugin for Shelf {
    fn register(r: &mut Registrar<Self>) {
        r.method(async |cx: Cx<Shelf>, Put { title }| {
            Ok(vec![title, format!("{:?}", cx.caller()), cx.scope().spaces.len().to_string(), format!("{:?}", cx.agent())])
        });
        r.method(async |_: Cx<Shelf>, _: All| Ok(3));
        r.method(async |_: Cx<Shelf>, _: Person| Ok(()));
        r.method(async |_: Cx<Shelf>, _: Owner| Ok(()));
        r.method(async |_: Cx<Shelf>, _: Never| Ok(()));
        r.stream(async |_: Cx<Shelf>, _: Pieces, _: Out<u32>| Ok(()));
        r.method(async |_: Cx<Shelf>, _: Inside| Ok(()));
        r.method(async |cx: Cx<Shelf>, _: Ask| {
            assert_eq!(cx.agent(), Some("mind"));
            cx.call(Person {}).await.map_err(Error::from)
        });
        r.method(async |_: Cx<Shelf>, _: Fail| Err(Error::internal("a secret of the server")));
    }
}
static WORKING: AtomicUsize = AtomicUsize::new(0);
static MOST: AtomicUsize = AtomicUsize::new(0);
static QUICK: AtomicUsize = AtomicUsize::new(0);
twodb_sdk::plugin!(Mind, inline = r#"
    id = "mind"
    version = "0.1.0"
    capabilities = ["act_as_agent", "db", "queue"]
    scope.spaces = "multi"
"#);
impl Plugin for Mind {
    fn register(r: &mut Registrar<Self>) {
        r.method(async |cx: Cx<Mind>, q: Try| {
            let mut agent = cx.as_agent()?;
            if let Some(s) = &q.spaces {
                agent = agent.in_spaces(s)?;
            }
            agent.call(&q.method, q.input.0).await.map(Json)
        });
        r.method(async |cx: Cx<Mind>, _: Names| Ok(cx.as_agent()?.methods().iter().map(|m| m.name.to_string()).collect::<Vec<_>>()));
        r.method(async |cx: Cx<Mind>, Start { agents }| {
            cx.db()
                .tx(move |tx| {
                    (0..agents).try_for_each(|n| tx.enqueue(Think(n)))?;
                    tx.enqueue(Quick)
                })
                .await
        });
        r.job(async |_: Cx<Mind>, _: Think| {
            MOST.fetch_max(WORKING.fetch_add(1, SeqCst) + 1, SeqCst);
            tokio::time::sleep(Duration::from_secs(4)).await;
            WORKING.fetch_sub(1, SeqCst);
            Ok::<_, Error>(())
        });
        r.job(async |_: Cx<Mind>, _: Quick| {
            QUICK.fetch_add(1, SeqCst);
            Ok::<_, Error>(())
        });
    }
}
async fn start() -> TestKernel {
    TestKernel::start(|k| k.plugin::<Shelf>().plugin::<Mind>().jobs_at_once(4)).await
}
async fn attempt(t: &TestKernel, method: &str, input: serde_json::Value) -> Result<serde_json::Value> {
    t.as_user("asha").in_space("work").in_space("home").call(Try { method: method.into(), input: Json(input), spaces: None }).await.map(|j| j.0)
}

#[tokio::test]
async fn an_agent_has_the_access_of_its_user_and_is_seen_as_one() {
    let t = start().await;
    let r = attempt(&t, "shelf.put", serde_json::json!({ "title": "Tea" })).await.unwrap();
    assert_eq!(r[0], "Tea");
    assert_eq!(r[1], format!("Agent {{ plugin: \"mind\", user: {:?} }}", user("asha")));
    assert_eq!((&r[2], &r[3]), (&"2".into(), &"Some(\"mind\")".into()));
    assert_eq!(attempt(&t, "shelf.all", serde_json::Value::Null).await.unwrap(), 3);
}

#[tokio::test]
async fn closed_methods_do_not_exist_for_an_agent() {
    let t = start().await;
    let names = t.as_user("asha").in_space("work").call(Names {}).await.unwrap();
    assert_eq!(names, ["shelf.all", "shelf.ask", "shelf.fail", "shelf.put"]);
    for closed in ["shelf.person", "shelf.owner", "shelf.never", "shelf.pieces", "shelf.inside", "shelf.none", "mind.try", "mind.start"] {
        let e = attempt(&t, closed, serde_json::json!({ "agents": 1 })).await.unwrap_err();
        assert_eq!((&*e.code, &*e.message), ("method_not_found", &*format!("There is no method {closed:?}.")));
    }
    assert_eq!(attempt(&t, "shelf.ask", serde_json::json!({})).await.unwrap_err().code, "interactive_only", "not through another one either");
    // The owner has no more rights through an agent.
    let e = t.as_owner().in_space("work").call(Try { method: "shelf.owner".into(), input: Json(serde_json::json!({})), spaces: None }).await.unwrap_err();
    assert_eq!(e.code, "method_not_found");
    t.kernel().set_plugin_enabled("shelf", false).await.unwrap();
    assert_eq!(attempt(&t, "shelf.all", serde_json::Value::Null).await.unwrap_err().code, "plugin_disabled");
    assert_eq!(t.as_user("asha").in_space("work").call(Names {}).await.unwrap(), [""; 0]);
}

#[tokio::test]
async fn it_can_use_fewer_spaces_but_not_others() {
    let t = start().await;
    let (work, other) = (t.space("work").await, t.space("other").await);
    let put = |s: Vec<SpaceId>| Try { method: "shelf.put".into(), input: Json(serde_json::json!({ "title": "x" })), spaces: Some(s) };
    let asha = || t.as_user("asha").in_space("work").in_space("home");
    assert_eq!(asha().call(put(vec![work])).await.unwrap().0[2], "1");
    assert_eq!(asha().call(put(vec![other])).await.unwrap_err().code, "scope.space_not_selected");
    let e = attempt(&t, "shelf.put", serde_json::json!({ "name": "x" })).await.unwrap_err();
    assert!(e.code == "invalid_params" && e.message.contains("title"), "{e:?}");
    let e = attempt(&t, "shelf.fail", serde_json::json!({})).await.unwrap_err();
    assert!(!format!("{e:?}").contains("secret"), "{e:?}");
}

#[tokio::test(flavor = "multi_thread")]
async fn any_number_of_agents_leaves_room_for_other_jobs() {
    const AGENTS: usize = 200;
    let t = start().await;
    t.as_user("asha").in_space("work").call(Start { agents: AGENTS as u32 }).await.unwrap();
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let kernel = t.kernel().clone();
    let runs = tokio::spawn(async move { kernel.run(async { drop(stopped.await) }).await });
    let begin = Instant::now();
    let until = async |f: &dyn Fn() -> bool| while !f() { tokio::time::sleep(Duration::from_millis(5)).await };
    // Saved after all agents.
    until(&|| QUICK.load(SeqCst) == 1).await;
    assert!(MOST.load(SeqCst) >= AGENTS / 2, "{}", MOST.load(SeqCst));
    until(&|| WORKING.load(SeqCst) == AGENTS).await;
    assert!(begin.elapsed() < Duration::from_secs(4), "{:?}", begin.elapsed());
    let late = Instant::now();
    t.as_user("asha").in_space("work").call(Start { agents: 0 }).await.unwrap();
    until(&|| QUICK.load(SeqCst) == 2).await;
    assert!(late.elapsed() < Duration::from_secs(1), "{:?}", late.elapsed());
    // They are finished before the server ends.
    stop.send(()).unwrap();
    runs.await.unwrap();
    assert_eq!(WORKING.load(SeqCst), 0);
    assert_eq!(t.run_jobs().await, []);
}
