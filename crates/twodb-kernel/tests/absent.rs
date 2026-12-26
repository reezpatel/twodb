//! Work for users who are not there, requests of other services, and plugins that may be missing.
use twodb_kernel::Kernel;
use twodb_sdk::{BrowserCredential, HttpReply, HttpRequest, TraceId, http_types::{HeaderMap, Method as Verb, StatusCode}, prelude::*};
use twodb_sdk_test::{TestKernel, user};

mod notes_api {
    use twodb_contract::prelude::*;
    contract!("notes", methods = [Add, List, Person, Newest], tables = [NoteRow]);
    #[method("notes.add", public)]
    pub struct Add(pub String);
    impl Returns for Add { type Output = String; type Error = Error; }
    #[method("notes.list", public)]
    pub struct List;
    impl Returns for List { type Output = Vec<String>; type Error = Error; }
    #[method("notes.person", public, interactive_only)]
    pub struct Person;
    impl Returns for Person { type Output = (); type Error = Error; }
    #[method("notes.newest", public)]
    pub struct Newest;
    impl Returns for Newest { type Output = Id<NoteRow>; type Error = Error; }
    #[table(sync, spaces, visible = "owner", owner = "user_id")]
    pub struct NoteRow { pub id: Id<NoteRow>, pub user_id: UserId, pub text: String }
}
mod night_api {
    use twodb_contract::prelude::*;
    contract!("night", methods = [Act, Has], jobs = [Later]);
    /// What a schedule does: for this user, in these spaces.
    #[method("night.act", allow_system, spaces = "none")]
    pub struct Act { pub user: UserId, pub spaces: Vec<SpaceId>, pub what: String }
    impl Returns for Act { type Output = Vec<String>; type Error = Error; }
    #[method("night.has", allow_system, spaces = "none")]
    pub struct Has(pub String);
    impl Returns for Has { type Output = bool; type Error = Error; }
    #[job("night.later")]
    pub struct Later(pub String);
}
use night_api::*;
use notes_api::*;

twodb_sdk::plugin!(Notes, inline = r#"
    id = "notes"
    version = "0.1.0"
    capabilities = ["db"]
    scope.spaces = "multi"
"#);
impl Plugin for Notes {
    fn register(r: &mut Registrar<Self>) {
        r.method(async |cx: Cx<Notes>, Add(text)| {
            let row = NoteRow { id: Id::new(), user_id: cx.user()?, text };
            let made = format!("{:?}, trace {}", cx.caller(), cx.scope().trace);
            cx.db().tx(move |tx| tx.insert(&row)).await.map(|()| made)
        });
        r.method(async |cx: Cx<Notes>, _: List| Ok(cx.db().all(NoteRow::query()).await?.into_iter().map(|n| n.text).collect::<Vec<_>>()));
        r.method(async |_: Cx<Notes>, _: Person| Ok(()));
        r.method(async |cx: Cx<Notes>, _: Newest| Ok(cx.db().first(NoteRow::query().order(NoteRow::ID.desc())).await?.unwrap().id));
    }
}
twodb_sdk::plugin!(Night, inline = r#"
    id = "night"
    version = "0.1.0"
    optional = ["notes-api@^0.1"]
    capabilities = ["act_as_user", "db", "http.inbound", "queue"]
    scope.spaces = "multi"
"#);
impl Plugin for Night {
    fn register(r: &mut Registrar<Self>) {
        r.method(act);
        r.method(async |cx: Cx<Night>, Has(id)| Ok(cx.has_plugin(&id)));
        r.job(async |cx: Cx<Night>, Later(text)| cx.call(Add(text)).await.map(drop).map_err(Error::from));
        r.webhook(hook);
    }
}
fn trace() -> TraceId {
    Id::derived("test.trace", "the same")
}
async fn act(cx: Cx<Night>, q: Act) -> Result<Vec<String>> {
    let cx = cx.as_user(q.user, &q.spaces, trace(), "test").await?;
    match &*q.what {
        "list" => Ok(cx.call(List).await?),
        "person" => cx.call(Person).await.map(|()| vec![]).map_err(Error::from),
        "where" => {
            let id: Id<NoteRow> = cx.call(Newest).await?;
            assert_eq!(cx.row_spaces::<NoteRow>(&Id::new()).await?, []);
            Ok(cx.row_spaces::<NoteRow>(&id).await?.into_iter().map(|s| s.to_string()).collect())
        }
        "later" => cx.enqueue(Later("later".into())).await.map(|()| vec![]),
        text => Ok(vec![cx.call(Add(text.into())).await?]),
    }
}
async fn hook(cx: Cx<Night>, r: HttpRequest) -> HttpReply {
    assert!(cx.user().is_err() && cx.scope().spaces.is_empty());
    match &*r.path {
        "/secret" => {
            let text = format!("{} {} {}", r.method, r.query, r.headers.contains_key("x-sign"));
            let body = r.bytes(10).await;
            HttpReply::new(StatusCode::ACCEPTED, "text/plain", format!("{text} {:?}", body.map_err(|e| e.code)))
        }
        "/crash" => panic!("oh no"),
        _ => HttpReply::new(StatusCode::NOT_FOUND, "text/plain", "no"),
    }
}

async fn both() -> TestKernel {
    TestKernel::start(|k| k.plugin::<Notes>().plugin::<Night>()).await
}
async fn act_for(t: &TestKernel, who: &str, spaces: &[SpaceId], what: &str) -> Result<Vec<String>> {
    t.as_system().call(Act { user: user(who), spaces: spaces.to_vec(), what: what.into() }).await
}

#[tokio::test]
async fn exactly_the_access_of_the_user() {
    let t = both().await;
    t.as_user("asha").in_space("work").call(Add("asha at work".into())).await.unwrap();
    t.as_user("asha").in_space("home").call(Add("asha at home".into())).await.unwrap();
    t.as_user("ben").in_space("work").call(Add("ben at work".into())).await.unwrap();
    let (work, home) = (t.space("work").await, t.space("home").await);
    assert_eq!(act_for(&t, "asha", &[work], "list").await.unwrap(), ["asha at work"]);
    assert_eq!(act_for(&t, "asha", &[work, home], "list").await.unwrap().len(), 2);
    assert_eq!(act_for(&t, "ben", &[work], "list").await.unwrap(), ["ben at work"]);

    // Also as somebody else than the user who calls.
    let r = t.as_user("ben").inside().call(Act { user: user("asha"), spaces: vec![work], what: "list".into() }).await;
    assert_eq!(r.unwrap(), ["asha at work"]);

    assert_eq!(act_for(&t, "asha", &[home], "where").await.unwrap(), [home.to_string()]);

    let made = act_for(&t, "asha", &[home], "from a schedule").await.unwrap();
    assert_eq!(made, [format!("Plugin(\"night\"), trace {}", trace())]);
    assert_eq!(t.as_user("asha").in_space("home").call(List).await.unwrap(), ["asha at home", "from a schedule"]);

    act_for(&t, "asha", &[work], "later").await.unwrap();
    assert_eq!(t.run_jobs().await, [("night.later".to_string(), None)]);
    assert_eq!(t.as_user("asha").in_space("work").call(List).await.unwrap(), ["asha at work", "later"]);
    assert_eq!(t.as_user("ben").in_space("work").call(List).await.unwrap(), ["ben at work"]);
}

#[tokio::test]
async fn what_stays_closed() {
    let t = both().await;
    t.as_user("asha").in_space("work").call(Add("x".into())).await.unwrap();
    let work = t.space("work").await;
    assert_eq!(act_for(&t, "asha", &[work], "person").await.unwrap_err().code, "interactive_only");
    // Even if a person started it.
    let r = t.as_user("asha").inside().call(Act { user: user("asha"), spaces: vec![work], what: "person".into() }).await;
    assert_eq!(r.unwrap_err().code, "interactive_only");
    assert_eq!(act_for(&t, "stranger", &[work], "list").await.unwrap_err().code, "user_inactive");
    assert_eq!(act_for(&t, "asha", &[Id::new()], "list").await.unwrap_err().code, "scope.space_not_found");
    assert_eq!(act_for(&t, "asha", &[], "list").await.unwrap_err().code, "scope.space_required");
    t.workspace().remove_member(user("the owner"), user("asha")).await.unwrap();
    assert_eq!(act_for(&t, "asha", &[work], "list").await.unwrap_err().code, "user_inactive");
}

#[tokio::test]
async fn a_plugin_that_may_be_missing() {
    let t = both().await;
    let has = async |t: &TestKernel| t.as_system().call(Has("notes".into())).await.unwrap();
    assert!(has(&t).await);
    t.kernel().set_plugin_enabled("notes", false).await.unwrap();
    assert!(!has(&t).await);

    let t = TestKernel::start(|k| k.plugin::<Night>()).await;
    assert!(!has(&t).await);
    let r = t.as_user("asha").inside().call(Act { user: user("asha"), spaces: vec![], what: "list".into() }).await;
    assert_eq!(r.unwrap_err().code, "method_not_found");
}
twodb_sdk::plugin!(Picky, inline = r#"
    id = "night"
    version = "0.1.0"
    optional = ["notes-api@^7"]
    capabilities = ["db", "queue"]
    scope.spaces = "multi"
"#);
impl Plugin for Picky {
    fn register(r: &mut Registrar<Self>) {
        r.method(async |_: Cx<Picky>, _: Act| Ok(vec![]));
        r.method(async |_: Cx<Picky>, _: Has| Ok(true));
        r.job(async |_: Cx<Picky>, _: Later| Ok::<_, Error>(()));
    }
}
#[test]
fn a_wrong_version_is_noticed_at_the_start() {
    let folder = tempfile::tempdir().unwrap();
    let e = Kernel::server().plugin::<Notes>().plugin::<Picky>().start(folder.path()).err().unwrap().to_string();
    assert!(e.contains("night can use notes-api ^7, but it is"), "{e}");
}

fn request(path: &str, body: &str) -> HttpRequest {
    let mut headers = HeaderMap::new();
    headers.insert("x-sign", "1".parse().unwrap());
    let body = HttpReply::new(StatusCode::OK, "", body.to_owned()).body;
    HttpRequest { method: Verb::POST, path: path.into(), query: "a=1".into(), headers, browser_credential: None::<BrowserCredential>, body }
}
#[tokio::test]
async fn webhooks() {
    use futures_util::StreamExt;
    let t = both().await;
    let w = t.workspace().id();
    let r = t.kernel().webhook_from_outside("night", w, request("/secret", "hello")).await.unwrap();
    let text = r.body.map(|p| String::from_utf8(p.unwrap().to_vec()).unwrap()).collect::<String>().await;
    assert_eq!((r.status, &*text), (StatusCode::ACCEPTED, "POST a=1 true Ok(b\"hello\")"));
    assert_eq!(t.kernel().webhook_from_outside("night", w, request("/other", "")).await.unwrap().status, StatusCode::NOT_FOUND);
    let refused = async |plugin: &str, w, path: &str| t.kernel().webhook_from_outside(plugin, w, request(path, "")).await.err().unwrap().code;
    assert_eq!(refused("night", w, "/crash").await, "internal");
    assert_eq!(refused("notes", w, "/secret").await, "address.not_found");
    assert_eq!(refused("nothing", w, "/secret").await, "address.not_found");
    assert_eq!(refused("night", Id::new(), "/secret").await, "address.not_found");
    t.kernel().set_plugin_enabled("night", false).await.unwrap();
    assert_eq!(refused("night", w, "/secret").await, "address.not_found");
}
