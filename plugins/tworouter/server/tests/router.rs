//! The whole plugin with a provider that is made up, on a real port.
use axum::{Router, body::{Body, Bytes}, extract::Request, response::Response};
use futures_util::{StreamExt, stream};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::{Arc, LazyLock, Mutex, atomic::{AtomicU32, Ordering::SeqCst}}, time::Duration};
use twodb_kernel::SignedIn;
use twodb_sdk::{HttpReply, HttpRequest, Id, http_types::Method};
use twodb_sdk_test::{TestKernel, user};
use tworouter::{TwoRouter, use_registry};
use tworouter_api::*;
use tworouter_core::{Field, Kind, Provider, Quota, RouterError, Unit, quota::ReadQuota, Registry, Settings, auth, signin::{AccountId, OAuth}, wire};

/// What the provider was asked: path, headers and body.
type Seen = Arc<Mutex<Vec<(String, HashMap<String, String>, String)>>>;
struct Fake {
    url: &'static str,
    seen: Seen,
}
/// Each renewal gives a new pair, and the old ones do not work any more.
static GENERATION: AtomicU32 = AtomicU32::new(1);
/// Access tokens up to this one are refused, although they can still be renewed.
static ENDED: AtomicU32 = AtomicU32::new(0);
/// Tests with subscriptions take turns, as they share the numbers above.
static SUBSCRIPTION: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
/// What the provider answers when asked what is left.
static LEFT: Mutex<Result<f64, Kind>> = Mutex::new(Ok(1.0));

static READS: AtomicU32 = AtomicU32::new(0);
struct Left;
#[async_trait::async_trait]
impl ReadQuota for Left {
    async fn read(&self, _: tworouter_core::Live<'_>) -> tworouter_core::Result<Vec<Quota>> {
        READS.fetch_add(1, SeqCst);
        let left = LEFT.lock().unwrap().map_err(|k| RouterError::new(k, "no numbers"))?;
        Ok(vec![Quota { name: "Balance".into(), unit: Unit::Usd, used: None, limit: None, left: Some(left), resets: None }])
    }
}

fn works(auth: &str) -> bool {
    let n = GENERATION.load(SeqCst);
    n > ENDED.load(SeqCst) && auth == format!("Bearer access-{n}")
}
async fn provider(seen: Seen, r: Request) -> Response {
    let (head, body) = r.into_parts();
    let body = String::from_utf8_lossy(&axum::body::to_bytes(body, 1 << 20).await.unwrap()).into_owned();
    let headers: HashMap<_, _> = head.headers.iter().map(|(k, v)| (k.to_string(), v.to_str().unwrap_or_default().to_string())).collect();
    let path = head.uri.to_string();
    let auth = headers.get("authorization").cloned().unwrap_or_default();
    seen.lock().unwrap().push((path.clone(), headers, body.clone()));
    let reply = |status: u16, kind: &str, b: Body| Response::builder().status(status).header("content-type", kind).header("retry-after", "7").body(b).unwrap();
    let json = |status, v: Value| reply(status, "application/json", v.to_string().into());
    let v: Value = serde_json::from_str(&body).unwrap_or_default();
    let refused = || json(401, json!({ "error": { "message": "Bad key" } }));
    let tokens = |n: u32| json!({ "access_token": format!("access-{n}"), "refresh_token": format!("refresh-{n}"), "expires_in": 3600 });
    let signs_in = path.starts_with("/sub/");
    if path.starts_with("/v1/") && !auth.starts_with("Bearer good") || signs_in && !works(&auth) {
        return refused();
    }
    match &*path {
        "/token" if body.contains("grant_type=authorization_code") => {
            if !body.contains("code=right") || !body.contains("code_verifier=") {
                return json(400, json!({ "error": "invalid_grant", "error_description": "wrong code" }));
            }
            let mut v = tokens(GENERATION.fetch_add(1, SeqCst) + 1);
            if body.contains("code=right-short") {
                v["expires_in"] = 0.into();
            }
            if body.contains("code=right-short-lasting") {
                v["refresh_token"] = "lasting".into();
            }
            if body.contains("code=right-short-ended") {
                v["refresh_token"] = "ended".into();
            }
            json(200, v)
        }
        // As Google does it: the same one can be used again, so there is no new one.
        "/token" if body.contains("refresh_token=lasting") => json(200, json!({ "access_token": format!("access-{}", GENERATION.fetch_add(1, SeqCst) + 1), "expires_in": 0 })),
        "/token" => {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let now = GENERATION.load(SeqCst);
            if !body.contains(&format!("refresh_token=refresh-{now}")) {
                return json(400, json!({ "error": "invalid_grant" }));
            }
            json(200, tokens(GENERATION.fetch_add(1, SeqCst) + 1))
        }
        "/v1/models" | "/sub/models" | "/open/models" => json(200, json!({ "data": [
            { "id": "big/one", "name": "Big", "context_length": 1000, "pricing": { "prompt": "0.000002", "completion": "0.00001", "input_cache_read": "0.000001" } }, { "id": "small" },
        ] })),
        "/v1/audio/transcriptions" => {
            assert!(body.contains("name=\"model\"\r\n\r\nsmall") && body.contains("filename=\"a.mp3\"") && body.contains("name=\"language\"\r\n\r\nde"), "{body}");
            if body.contains("srt") { reply(200, "text/plain", "1\nhallo".into()) } else { json(200, json!({ "text": "hallo" })) }
        }
        "/open/chat/completions" => refused(),
        "/v1/chat/completions" | "/sub/chat/completions" => {
            assert_eq!(v["stream"], true);
            let piece = |delta: Value| format!("data: {}\n\n", json!({ "model": "real", "choices": [{ "index": 0, "delta": delta }] }));
            let end = "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":1000,\"completion_tokens\":100,\"prompt_tokens_details\":{\"cached_tokens\":400}}}\n\ndata: [DONE]\n\n";
            match v["messages"][0]["content"].as_str().unwrap_or_default() {
                "busy" => json(429, json!({ "error": { "message": "slow down" } })),
                "nothing left" => json(429, json!({ "error": { "message": "pay", "code": "insufficient_quota" } })),
                "gone" => json(404, json!({ "error": { "message": "no such model" } })),
                "endless" => reply(200, "text/event-stream", Body::from_stream(stream::iter(0..).then(move |_| {
                    let p = piece(json!({ "content": "x" }));
                    async { tokio::time::sleep(Duration::from_millis(5)).await; Ok::<_, std::io::Error>(p) }
                }))),
                "break" => reply(200, "text/event-stream", (piece(json!({ "content": "a" })) + "data: {\"error\":{\"message\":\"boom\"}}\n\n").into()),
                "tool" => reply(200, "text/event-stream", (piece(json!({ "tool_calls": [{ "index": 0, "id": "c", "function": { "name": "ls", "arguments": "{}" } }] })) + end).into()),
                _ => reply(200, "text/event-stream", (piece(json!({ "content": "hel" })) + &piece(json!({ "content": "lo" })) + end).into()),
            }
        }
        _ => json(404, json!({})),
    }
}

/// One for all tests, because the registry can only be set once.
static FAKE: LazyLock<Fake> = LazyLock::new(|| {
    let seen = Seen::default();
    let own = seen.clone();
    let (to, from) = std::sync::mpsc::channel();
    // Not in the runtime of the first test, which ends with it.
    std::thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
            let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            to.send(l.local_addr().unwrap()).unwrap();
            axum::serve(l, Router::new().fallback(move |r: Request| provider(own.clone(), r))).await.unwrap();
        })
    });
    let text = |s: String| &*Box::leak(s.into_boxed_str());
    let url = text(format!("http://{}", from.recv().unwrap()));
    let oauth = || OAuth {
        client_id: "me", client_secret: None, page: "https://example.com/authorize", token_url: text(format!("{url}/token")), renew_url: None, back: "http://localhost:1/back", scopes: "all",
        more: &[], json: false, account: AccountId::None,
    };
    struct Token;
    impl auth::Auth for Token {
        fn headers(&self, a: &tworouter_core::Account) -> tworouter_core::Result<auth::Headers> {
            Ok(vec![("authorization", format!("Bearer {}", a.access_token.clone().unwrap()))])
        }
    }
    let keyed = Provider::new("keyed", "Keyed", text(format!("{url}/v1"))).models_dev(None).transcribes();
    let plain = [Field::plain("account_id", "Account ID"), Field::secret("api_key", "API key")];
    let public = Provider::new("public", "Public", text(format!("{url}/{{account_id}}"))).models_dev(None).public_list().no_list().fields(plain).models(&["small"]);
    let sub = Provider::new("sub", "Subscription", text(format!("{url}/sub"))).models_dev(None).sign_in(oauth()).quota(Left).auth(Token).wire(wire::OpenAi::default());
    let open = Provider::new("open", "Open list", text(format!("{url}/open"))).models_dev(None).public_list();
    use_registry(Registry::standard(&Settings::default()).with(keyed).with(public).with(sub).with(open));
    Fake { url, seen }
});

async fn start() -> TestKernel {
    LazyLock::force(&FAKE);
    TestKernel::start(|k| k.private_hosts(vec!["127.0.0.1".into()]).plugin::<TwoRouter>()).await
}
fn fields(all: &[(&str, &str)]) -> std::collections::BTreeMap<String, String> {
    all.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
}
fn new(name: &str, provider: &str, f: &[(&str, &str)]) -> CreateConnection {
    CreateConnection { name: name.into(), provider: provider.into(), base_url: None, fields: fields(f), default_model: None }
}
async fn add(t: &TestKernel, name: &str) -> Connection {
    t.as_user("asha").call(new(name, "keyed", &[("api_key", "good-1")])).await.unwrap().connection
}
fn change(id: ConnectionId) -> UpdateConnection {
    UpdateConnection { id, name: None, base_url: None, fields: Default::default(), default_model: None }
}
fn ask(model: &str, text: &str) -> Value {
    json!({ "model": model, "messages": [{ "role": "user", "content": text }] })
}
async fn send(t: &TestKernel, method: Method, path: &str, kind: &str, body: Vec<u8>) -> HttpReply {
    let headers = [("content-type".parse().unwrap(), kind.parse().unwrap())].into_iter().collect();
    let r = HttpRequest { method, path: path.into(), query: String::new(), headers, browser_credential: None, body: stream::once(async { Ok(Bytes::from(body)) }).boxed() };
    let by = SignedIn::ApiKey { key: Id::derived("key", "1"), user: user("asha") };
    t.kernel().http_from_outside("tworouter", by, t.workspace().id(), r).await.unwrap()
}
async fn text(r: HttpReply) -> String {
    let all: Vec<_> = r.body.map(|b| b.unwrap().to_vec()).collect().await;
    String::from_utf8(all.concat()).unwrap()
}
async fn post(t: &TestKernel, body: Value) -> (u16, Value, HttpReply) {
    let r = send(t, Method::POST, "/v1/chat/completions", "application/json", body.to_string().into()).await;
    let (status, headers) = (r.status, r.headers.clone());
    let all = text(r).await;
    (status.as_u16(), serde_json::from_str(&all).unwrap_or(all.into()), HttpReply { status, headers, body: stream::empty().boxed() })
}
/// Recording happens just after the reply.
async fn latest(t: &TestKernel, count: usize) -> Vec<RequestInfo> {
    for _ in 0..200 {
        let all = t.as_user("asha").call(LatestRequests { count: 200, connection: None }).await.unwrap();
        if all.len() >= count {
            assert_eq!(all.len(), count);
            return all;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("not recorded");
}
async fn state(t: &TestKernel, id: ConnectionId) -> ConnectionState {
    t.as_user("asha").call(ListConnections).await.unwrap().into_iter().find(|c| c.id == id).unwrap().state
}

#[tokio::test]
async fn connections() {
    let t = start().await;
    let asha = t.as_user("asha");
    let saved = asha.call(new("Main.1", "keyed", &[("api_key", " good-1 ")])).await.unwrap();
    let c = &saved.connection;
    assert_eq!((c.name.as_str(), c.state, c.models, &c.secrets, &saved.warning), ("Main.1", ConnectionState::Works, 2, &vec!["api_key".to_string()], &None));
    assert_eq!((c.base_url.clone(), c.added_by), (format!("{}/v1", FAKE.url), user("asha")));
    assert!(!format!("{:?}", asha.call(ListConnections).await).contains("good-1"), "the key is never shown");
    let models = t.as_user("ben").call(ListModels { connection: c.id }).await.unwrap();
    assert_eq!((models[0].name.as_deref(), models[0].context, models[0].price_input), (Some("Big"), Some(1000), Some(2.0)));
    assert_eq!(asha.call(AllModels).await.unwrap()[0].id, "Main.1/big/one");

    // A wrong key is saved with a warning.
    let bad = asha.call(new("bad", "keyed", &[("api_key", "wrong")])).await.unwrap();
    assert_eq!((bad.connection.state, bad.connection.models), (ConnectionState::Failed, 0));
    assert!(bad.warning.unwrap().contains("Bad key"));
    let id = bad.connection.id;
    let fixed = asha.call(UpdateConnection { fields: fields(&[("api_key", "good-2")]), ..change(id) }).await.unwrap();
    assert_eq!((fixed.connection.state, fixed.connection.models, fixed.warning), (ConnectionState::Works, 2, None));

    let code = |r: Result<Saved, twodb_sdk::Error>| r.unwrap_err().code.to_string();
    for (name, provider, f, wanted) in [
        ("main.1", "keyed", vec![("api_key", "good")], "tworouter.name_taken"),
        ("a/b", "keyed", vec![("api_key", "good")], "tworouter.invalid_field"),
        ("", "keyed", vec![("api_key", "good")], "tworouter.invalid_field"),
        ("x", "keyed", vec![], "tworouter.invalid_field"),
        ("x", "keyed", vec![("api_key", "a\nb")], "tworouter.invalid_field"),
        ("x", "keyed", vec![("api_key", "good"), ("other", "1")], "tworouter.invalid_field"),
        ("x", "public", vec![("api_key", "good"), ("account_id", "../v1")], "tworouter.invalid_field"),
        ("x", "nobody", vec![], "tworouter.unknown_provider"),
        ("x", "sub", vec![], "tworouter.invalid_field"),
        ("x", "openai-compatible", vec![], "tworouter.invalid_field"),
    ] {
        assert_eq!(code(asha.call(new(name, provider, &f)).await), wanted, "{name} {provider}");
    }
    let private = CreateConnection { base_url: Some("http://10.0.0.1/v1".into()), ..new("x", "openai-compatible", &[]) };
    assert_eq!(code(asha.call(private).await), "address.private");

    // A saved key never goes to a new address.
    let moved = UpdateConnection { base_url: Some(format!("{}/v1/", FAKE.url).replace("127.0.0.1", "1.1.1.1")), ..change(id) };
    assert_eq!(code(asha.call(moved).await), "tworouter.secret_needed");
    asha.call(UpdateConnection { base_url: Some(format!("{}/v1/", FAKE.url)), default_model: Some(" small ".into()), name: Some("other".into()), ..change(id) }).await.unwrap();
    assert_eq!(code(asha.call(UpdateConnection { name: Some("MAIN.1".into()), ..change(id) }).await), "tworouter.name_taken");
    let c = asha.call(UpdateConnection { default_model: Some("".into()), ..change(id) }).await.unwrap().connection;
    assert_eq!((c.name.as_str(), c.default_model), ("other", None));

    // The old models stay if the new key is wrong.
    let c = asha.call(UpdateConnection { fields: fields(&[("api_key", "wrong")]), ..change(id) }).await.unwrap().connection;
    assert_eq!((c.state, c.models), (ConnectionState::Failed, 2));

    let key = asha.api_key();
    assert_eq!(code(key.call(new("x", "keyed", &[("api_key", "good")])).await), "interactive_only");
    assert_eq!(key.call(ListConnections).await.unwrap().len(), 2);
    let asha = t.as_user("asha");
    asha.call(DeleteConnection { id }).await.unwrap();
    assert_eq!(asha.call(DeleteConnection { id }).await.unwrap_err().code, "tworouter.not_found");
    let left = t.workspace().transaction(|c| c.query_row("SELECT count(*) FROM _kernel_kv", [], |r| r.get::<_, i64>(0)).map_err(twodb_sdk::Error::internal)).await.unwrap();
    assert_eq!(left, 1, "the keys are deleted with it");

    let p = asha.call(ListProviders).await.unwrap();
    assert!(p.len() > 20 && p.iter().any(|p| p.id == "claude-code" && p.signs_in && p.fields.is_empty()));
}

#[tokio::test]
async fn chats() {
    let t = start().await;
    let c = add(&t, "main").await;
    let (status, v, r) = post(&t, json!({ "model": "main/big/one", "messages": [{ "role": "user", "content": "hi" }], "seed": 3 })).await;
    assert_eq!((status, &v["choices"][0]["message"]["content"], &v["model"]), (200, &json!("hello"), &json!("main/big/one")));
    assert_eq!(v["usage"]["total_tokens"], 1100);
    assert_eq!(r.headers["x-tworouter-connection"], "main");
    let sent: Value = FAKE.seen.lock().unwrap().iter().rev().find(|s| s.0 == "/v1/chat/completions" && s.2.contains("\"seed\":3")).map(|s| serde_json::from_str(&s.2).unwrap()).unwrap();
    assert_eq!(sent["model"], "big/one");

    // Any connection that has the model, or its default one.
    assert_eq!(post(&t, ask("small", "hi")).await.0, 200);
    assert_eq!(post(&t, ask("main", "hi")).await.1["error"]["code"], "model_not_found");
    t.as_user("asha").call(UpdateConnection { default_model: Some("small".into()), ..change(c.id) }).await.unwrap();
    assert_eq!(post(&t, ask("MAIN", "hi")).await.1["model"], "MAIN");
    assert_eq!(post(&t, ask("unknown", "hi")).await.0, 404);
    assert_eq!(post(&t, ask("main/", "hi")).await.0, 404);

    let mut r = ask("main/small", "hi");
    r["stream"] = true.into();
    let (status, v, reply) = post(&t, r.clone()).await;
    let text = v.as_str().unwrap();
    assert_eq!((status, &reply.headers["content-type"]), (200, &"text/event-stream".parse().unwrap()));
    assert!(text.ends_with("\n\ndata: [DONE]\n\n") && text.contains("\"content\":\"hel\"") && text.contains("\"total_tokens\":1100"), "{text}");
    r["messages"][0]["content"] = "break".into();
    let text = post(&t, r).await.1.as_str().unwrap().to_string();
    assert!(!text.contains("[DONE]") && text.contains("boom"), "{text}");

    for (what, status, code) in [("busy", 429, "rate_limit_exceeded"), ("nothing left", 429, "insufficient_quota"), ("gone", 404, "model_not_found"), ("break", 502, "provider_error")] {
        let (s, v, r) = post(&t, ask("main/small", what)).await;
        assert_eq!((s, v["error"]["code"].as_str().unwrap()), (status, code));
        assert_eq!(r.headers.get("retry-after").is_some(), what != "break");
    }
    assert_eq!(post(&t, json!({ "model": "main/small", "messages": [] })).await.0, 400);
    assert_eq!(send(&t, Method::POST, "/v1/chat/completions", "application/json", b"{".to_vec()).await.status, 400);
    assert_eq!(send(&t, Method::GET, "/v1/chat/completions", "", vec![]).await.status, 405);
    assert_eq!(send(&t, Method::GET, "/v2", "", vec![]).await.status, 404);

    let v: Value = serde_json::from_str(&text_of(&t, "/v1/models").await).unwrap();
    assert_eq!((&v["data"][0]["id"], &v["data"][0]["context_window"], &v["data"][1]["id"]), (&json!("main/big/one"), &json!(1000), &json!("main/small")));
    let v: Value = serde_json::from_str(&text_of(&t, "/v1/models/main/big/one").await).unwrap();
    assert_eq!(v["pricing_per_million"]["output"], 10.0);

    // From the website and other plugins.
    let v = t.as_user("ben").call(Complete { body: ask("main/small", "hi") }).await.unwrap();
    assert_eq!(v["choices"][0]["message"]["content"], "hello");
    let (all, end) = t.as_user("ben").stream(Chat { body: ask("main/small", "hi") }).await;
    end.unwrap();
    assert_eq!((all.len(), &all[2]["usage"]["prompt_tokens"]), (3, &json!(1000)));
    assert_eq!(t.as_user("ben").call(Complete { body: ask("main/small", "busy") }).await.unwrap_err().code, "tworouter.rate_limit_exceeded");
}
async fn text_of(t: &TestKernel, path: &str) -> String {
    text(send(t, Method::GET, path, "", vec![]).await).await
}

#[tokio::test]
async fn a_key_that_stops_working() {
    let t = start().await;
    let asha = t.as_user("asha");
    let c = asha.call(new("public", "public", &[("api_key", "good"), ("account_id", "v1")])).await.unwrap().connection;
    assert_eq!((c.state, c.fields, c.models), (ConnectionState::Unknown, fields(&[("account_id", "v1")]), 1));
    assert_eq!(asha.call(TestConnection { id: c.id }).await.unwrap().state, ConnectionState::Works);
    asha.call(UpdateConnection { fields: fields(&[("api_key", "bad")]), ..change(c.id) }).await.unwrap();
    assert_eq!(state(&t, c.id).await, ConnectionState::Unknown);
    let c2 = asha.call(TestConnection { id: c.id }).await.unwrap();
    assert_eq!(c2.state, ConnectionState::Failed);
    let (status, v, _) = post(&t, ask("public/small", "hi")).await;
    assert_eq!((status, v["error"]["code"].as_str().unwrap()), (502, "provider_sign_in_required"), "not 401, which would be about the key of TwoDB");
    let e = asha.call(UpdateConnection { fields: fields(&[("account_id", "")]), ..change(c.id) }).await.unwrap_err();
    assert_eq!(e.code, "tworouter.invalid_field", "it cannot be left out later either");
    // If everybody may read the list of models, only a chat shows whether the key is right.
    let open = asha.call(new("open", "open", &[("api_key", "bad")])).await.unwrap().connection;
    assert_eq!((open.state, open.models), (ConnectionState::Unknown, 2));
    assert_eq!(asha.call(TestConnection { id: open.id }).await.unwrap().state, ConnectionState::Failed);
    asha.call(DeleteConnection { id: open.id }).await.unwrap();
    // One that works is preferred.
    let good = add(&t, "zz").await;
    assert_eq!(post(&t, ask("small", "hi")).await.2.headers["x-tworouter-connection"], "zz");
    assert_eq!(good.state, ConnectionState::Works);
}

#[tokio::test]
async fn what_was_used() {
    let t = start().await;
    let c = add(&t, "main").await;
    let asha = t.as_user("asha");
    post(&t, ask("main/big/one", "hi")).await;
    post(&t, ask("main/small", "tool")).await;
    asha.call(Complete { body: ask("main/small", "hi") }).await.unwrap();
    asha.call(Complete { body: ask("main/small", "busy") }).await.unwrap_err();
    latest(&t, 4).await;
    // Leaving in the middle.
    let mut r = ask("main/small", "endless");
    r["stream"] = true.into();
    let mut reply = send(&t, Method::POST, "/v1/chat/completions", "application/json", r.to_string().into()).await;
    reply.body.next().await.unwrap().unwrap();
    drop(reply);
    let all = latest(&t, 5).await;
    assert_eq!(all.iter().map(|r| r.result).collect::<Vec<_>>(), [RequestResult::Cancelled, RequestResult::Failed, RequestResult::Ok, RequestResult::Ok, RequestResult::Ok]);
    assert_eq!((all[4].input, all[4].output, all[4].api_key.is_some(), all[2].api_key), (Some(1000), Some(100), true, None));
    assert!(all[1].problem.as_ref().unwrap().contains("slow down"));

    let report = |by| ReportUsage { days: 1, by, connection: None };
    let of = asha.call(report(UsageBy::Model)).await.unwrap();
    assert_eq!((of[0].key.as_str(), of[0].requests, of[0].failed, of[0].input, of[0].unpriced), ("small", 4, 1, 2000, 2));
    // 600 at $2, 400 cached at $1 and 100 at $10 for a million.
    assert_eq!((of[1].key.as_str(), of[1].cached, of[1].cost, of[1].worth), ("big/one", 400, 0.0026, 0.0));
    assert!(of[0].average_ms <= of[0].p95_ms + 1);
    let of = asha.call(report(UsageBy::Connection)).await.unwrap();
    assert_eq!((of.len(), of[0].key.clone(), of[0].name.as_deref(), of[0].requests), (1, c.id.to_string(), Some("main"), 5));
    let days = asha.call(report(UsageBy::Day)).await.unwrap();
    assert_eq!(days.iter().map(|d| d.requests).sum::<u64>(), 5);
    assert!(asha.call(ReportUsage { days: 0, ..report(UsageBy::Day) }).await.is_err());
    let keys = asha.call(report(UsageBy::ApiKey)).await.unwrap();
    assert_eq!(keys.iter().map(|k| k.requests).collect::<Vec<_>>(), [3, 2]);
    let script = t.as_user("asha").api_key();
    assert_eq!(script.call(report(UsageBy::Day)).await.unwrap().len(), 0, "another key gets nothing");
    assert_eq!(script.call(LatestRequests { count: 9, connection: None }).await.unwrap().len(), 0);

    asha.call(LogTool { tool: "ls".into(), connection: c.id, ok: false, ms: 30 }).await.unwrap();
    asha.call(LogTool { tool: "ls".into(), connection: c.id, ok: true, ms: 10 }).await.unwrap();
    assert_eq!(asha.call(ReportTools { days: 1, connection: None }).await.unwrap(), [ToolSum { tool: "ls".into(), asked: 1, ran: 2, failed: 1, average_ms: 20 }]);
    assert_eq!(asha.call(LogTool { tool: "ls".into(), connection: Id::new(), ok: true, ms: 1 }).await.unwrap_err().code, "tworouter.not_found");
    assert_eq!(t.emitted::<RequestDone>().await.len(), 5);

    // The usage outlives the connection, until it is too old.
    asha.call(DeleteConnection { id: c.id }).await.unwrap();
    assert_eq!(asha.call(report(UsageBy::Connection)).await.unwrap()[0].name.as_deref(), Some("main"));
    let old = |days: i64| move |c: &twodb_sdk::runtime::Connection| {
        c.execute("UPDATE tworouter__request SET at = at - ?1", [days * 86_400_000]).map_err(twodb_sdk::Error::internal).map(drop)
    };
    t.workspace().transaction(old(89)).await.unwrap();
    t.wait(Duration::from_secs(25 * 3600));
    assert_eq!(t.run_jobs().await, []);
    assert_eq!(asha.call(LatestRequests { count: 9, connection: None }).await.unwrap().len(), 5);
    t.workspace().transaction(old(2)).await.unwrap();
    t.wait(Duration::from_secs(25 * 3600));
    t.run_jobs().await;
    assert_eq!(asha.call(LatestRequests { count: 9, connection: None }).await.unwrap().len(), 0);
    assert_eq!(asha.call(report(UsageBy::Day)).await.unwrap().len(), days.len());
    let old = |c: &twodb_sdk::runtime::Connection| c.execute("UPDATE tworouter__usage_day SET day = '2020-01-01'", []).map_err(twodb_sdk::Error::internal).map(drop);
    t.workspace().transaction(old).await.unwrap();
    t.wait(Duration::from_secs(25 * 3600));
    t.run_jobs().await;
    let left = t.workspace().transaction(|c| c.query_row("SELECT count(*) FROM tworouter__usage_day", [], |r| r.get::<_, i64>(0)).map_err(twodb_sdk::Error::internal)).await.unwrap();
    assert_eq!(left, 0);

    // A stream that fails when it has begun.
    add(&t, "main").await;
    let mut r = ask("main/small", "break");
    r["stream"] = true.into();
    post(&t, r).await;
    let failed = latest(&t, 1).await.remove(0);
    assert_eq!((failed.result, failed.problem.unwrap().contains("boom")), (RequestResult::Failed, true));
}

#[tokio::test]
async fn recordings() {
    let t = start().await;
    add(&t, "main").await;
    let form = |more: &str| {
        let part = |head: &str, body: &str| format!("--X\r\ncontent-disposition: form-data; {head}\r\n\r\n{body}\r\n");
        let all = part("name=\"file\"; filename=\"a.mp3\"\r\ncontent-type: audio/mpeg", "abc") + &part("name=\"model\"", "main/small") + &part("name=\"language\"", "de");
        (all + more + "--X--\r\n").into_bytes()
    };
    let to = |b| send(&t, Method::POST, "/v1/audio/transcriptions", "multipart/form-data; boundary=X", b);
    assert_eq!(text(to(form("")).await).await, r#"{"text":"hallo"}"#);
    let r = to(form("--X\r\ncontent-disposition: form-data; name=\"response_format\"\r\n\r\nsrt\r\n")).await;
    assert_eq!(r.headers["content-type"], "text/plain");
    assert_eq!(text(r).await, "1\nhallo");
    assert_eq!(to(b"--X--\r\n".to_vec()).await.status, 400);
    assert_eq!(send(&t, Method::POST, "/v1/audio/transcriptions", "application/json", vec![]).await.status, 400);
    let r = Transcribe { model: "main/small".into(), file_name: "a.mp3".into(), kind: "audio/mpeg".into(), data: b"abc".to_vec(), language: Some("de".into()), prompt: None };
    assert_eq!(t.as_user("asha").inside().call(r).await.unwrap(), "hallo");
    assert_eq!(latest(&t, 3).await[0].model, "small");
}

fn state_of(url: &str) -> String {
    url.split("state=").nth(1).unwrap().split('&').next().unwrap().to_string()
}
fn finish(id: SignInId, code: &str, state: &str, name: Option<&str>) -> FinishSignIn {
    FinishSignIn { id, address: format!("http://localhost:1/back?code={code}&state={state}"), name: name.map(Into::into) }
}

#[tokio::test]
async fn subscriptions() {
    let _turn = SUBSCRIPTION.lock().await;
    let t = start().await;
    let asha = t.as_user("asha");
    let begin = || StartSignIn { provider: "sub".into(), connection: None };
    let s = asha.call(begin()).await.unwrap();
    let good = state_of(&s.url);
    let code = |r: Result<Saved, twodb_sdk::Error>| r.unwrap_err().code.to_string();
    assert_eq!(code(t.as_user("ben").call(finish(s.id, "right", &good, Some("sub"))).await), "tworouter.sign_in_expired", "only who started it");
    assert_eq!(code(asha.call(finish(s.id, "right", "other", Some("sub"))).await), "tworouter.invalid_request");
    assert_eq!(code(asha.call(finish(s.id, "right", &good, None)).await), "tworouter.invalid_field");
    assert_eq!(code(asha.call(finish(s.id, "wrong", &good, Some("sub"))).await), "tworouter.invalid_request");
    let c = asha.call(finish(s.id, "right", &good, Some("sub"))).await.unwrap();
    assert_eq!((c.connection.state, c.connection.models, c.warning), (ConnectionState::Works, 2, None));
    assert_eq!(code(asha.call(finish(s.id, "right", &good, Some("sub2"))).await), "tworouter.sign_in_expired", "only once");
    let id = c.connection.id;

    // The provider ends the token early. All at once notice it, but it is renewed only once.
    let renewals = || FAKE.seen.lock().unwrap().iter().filter(|s| s.0 == "/token" && s.2.contains("grant_type=refresh_token")).count();
    let before = renewals();
    let now = GENERATION.load(SeqCst);
    ENDED.store(now, SeqCst);
    let all = futures_util::future::join_all((0..10).map(|_| asha.call(Complete { body: ask("sub/small", "hi") }))).await;
    assert!(all.iter().all(|r| r.is_ok()), "{all:?}");
    assert_eq!((renewals() - before, GENERATION.load(SeqCst)), (1, now + 1));
    latest(&t, 10).await;
    let sum = asha.call(ReportUsage { days: 1, by: UsageBy::Connection, connection: Some(id) }).await.unwrap();
    assert_eq!(sum[0].cost, 0.0, "a subscription is paid already");

    // Somebody signs out at the provider.
    GENERATION.fetch_add(5, SeqCst);
    let e = asha.call(Complete { body: ask("sub/small", "hi") }).await.unwrap_err();
    assert_eq!(e.code, "tworouter.provider_sign_in_required");
    assert_eq!(state(&t, id).await, ConnectionState::NeedsSignIn);
    asha.call(Complete { body: ask("sub/small", "hi") }).await.unwrap_err();
    assert_eq!(t.emitted::<SignInNeeded>().await.len(), 1, "told once");
    let s = asha.call(StartSignIn { connection: Some(id), ..begin() }).await.unwrap();
    let c = asha.call(finish(s.id, "right", &state_of(&s.url), None)).await.unwrap().connection;
    assert_eq!((c.id, c.state, c.name.as_str()), (id, ConnectionState::Works, "sub"));
    asha.call(Complete { body: ask("sub/small", "hi") }).await.unwrap();
}

#[tokio::test]
async fn tokens_that_end_and_what_is_left() {
    let _turn = SUBSCRIPTION.lock().await;
    let t = start().await;
    let asha = t.as_user("asha");
    add(&t, "main").await;
    let sign_in = async |code: &str, name: &str| {
        let s = asha.call(StartSignIn { provider: "sub".into(), connection: None }).await.unwrap();
        // A name that is taken does not use up the code.
        let asked = || FAKE.seen.lock().unwrap().iter().filter(|s| s.0 == "/token").count();
        let before = asked();
        let taken = asha.call(finish(s.id, code, &state_of(&s.url), Some("main"))).await.unwrap_err();
        assert_eq!((&*taken.code, asked()), ("tworouter.name_taken", before));
        asha.call(finish(s.id, code, &state_of(&s.url), Some(name))).await.unwrap().connection.id
    };
    let chat = |model: &str| asha.call(Complete { body: ask(model, "hi") });

    // The caller leaves while the token is renewed. The new one is kept, as the old one is used up.
    let id = sign_in("right", "sub").await;
    ENDED.store(GENERATION.load(SeqCst), SeqCst);
    let before = GENERATION.load(SeqCst);
    let renewals = || FAKE.seen.lock().unwrap().iter().filter(|s| s.0 == "/token" && s.2.contains("grant_type=refresh_token")).count();
    let asked = renewals();
    let begun = async {
        while renewals() == asked {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    };
    tokio::select! { _ = chat("sub/big/one") => panic!("too early"), _ = begun => {} }
    // Until it is saved.
    for _ in 0..200 {
        tokio::time::sleep(Duration::from_millis(10)).await;
        if GENERATION.load(SeqCst) > before { break }
    }
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(GENERATION.load(SeqCst), before + 1);
    chat("sub/big/one").await.unwrap();
    assert_eq!(GENERATION.load(SeqCst), before + 1);
    latest(&t, 2).await;
    let sum = asha.call(ReportUsage { days: 1, by: UsageBy::Model, connection: Some(id) }).await.unwrap();
    assert_eq!((sum[0].cost, sum[0].worth), (0.0, 0.0026), "paid already, but worth something");

    // What is left. When the provider does not say, the old numbers stay.
    let ask_left = || asha.call(RefreshQuotas { connection: Some(id) });
    let first = ask_left().await.unwrap().remove(0);
    assert_eq!((first.quotas[0].left, first.problem.is_none(), first.checked.is_some()), (Some(1.0), true, true));
    *LEFT.lock().unwrap() = Err(Kind::Provider);
    let second = ask_left().await.unwrap().remove(0);
    assert_eq!((second.quotas, second.checked, second.problem.as_deref()), (first.quotas, first.checked, Some("no numbers")));
    assert_eq!(state(&t, id).await, ConnectionState::Works, "it can still chat");
    *LEFT.lock().unwrap() = Ok(1.0);

    // For an agent, by the model it uses.
    let left = async |query: &str| {
        let r = HttpRequest { method: Method::GET, path: "/v1/quotas".into(), query: query.into(), headers: Default::default(), browser_credential: None, body: stream::empty().boxed() };
        let r = t.kernel().http_from_outside("tworouter", SignedIn::ApiKey { key: Id::derived("key", "1"), user: user("asha") }, t.workspace().id(), r).await.unwrap();
        (r.status.as_u16(), serde_json::from_str::<Value>(&text(r).await).unwrap())
    };
    *LEFT.lock().unwrap() = Ok(7.0);
    let (status, v) = left("a=b&model=sub%2Fbig%2Fone").await;
    assert_eq!((status, &v["connection"], &v["quotas"][0]), (200, &json!("sub"), &json!({ "name": "Balance", "unit": "usd", "used": null, "limit": null, "left": 1.0, "resets": null })), "young enough");
    t.workspace().transaction(move |c| c.execute("UPDATE tworouter__connection SET quota_checked = quota_checked - 301000", []).map_err(twodb_sdk::Error::internal)).await.unwrap();
    let before = READS.load(SeqCst);
    // Several at once ask the provider once.
    let all = futures_util::future::join_all((0..5).map(|_| left("model=sub/small"))).await;
    assert!(all.iter().all(|(_, v)| v["quotas"][0]["left"] == 7.0 && v["problem"].is_null() && v["checked"].is_i64()), "{all:?}");
    *LEFT.lock().unwrap() = Ok(1.0);
    assert_eq!(left("model=main/small").await.1, json!({ "object": "quotas", "connection": "main", "quotas": [], "checked": null, "problem": null }), "it has none");
    assert_eq!(READS.load(SeqCst), before + 1);
    for (query, status) in [("", 400), ("model=", 400), ("model=nobody/has", 404)] {
        assert_eq!(left(query).await.0, status, "{query}");
    }

    // It keeps the token for renewing if there is no new one.
    sign_in("right-short-lasting", "lasting").await;
    for _ in 0..3 {
        chat("lasting/small").await.unwrap();
    }
    // The access has ended, and it cannot be renewed.
    let id = sign_in("right-short-ended", "short").await;
    assert_eq!(chat("short/small").await.unwrap_err().code, "tworouter.provider_sign_in_required");
    assert_eq!(state(&t, id).await, ConnectionState::NeedsSignIn);

    let mut last = Ok(());
    for _ in 0..11 {
        last = t.as_user("ben").call(StartSignIn { provider: "sub".into(), connection: None }).await.map(drop);
    }
    assert_eq!(last.unwrap_err().code, "tworouter.too_many");
}
