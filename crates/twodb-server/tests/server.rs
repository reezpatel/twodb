//! A running server, over real connections.
mod common;
use common::{Running, STOPPED, STOPPED_SLOW, answer, login, settings, start};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{sync::atomic::Ordering::SeqCst, time::{Duration, Instant}};
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async,
    tungstenite::{self, Message, client::IntoClientRequest},
};
use twodb_identity::Ticket;
use twodb_server::{Server, Settings};

struct Ws(WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>);
impl Ws {
    async fn try_open(s: &Running, key: &str, origin: Option<&str>) -> Result<Ws, u16> {
        let mut r = s.url.replace("http:", "ws:").into_client_request().unwrap();
        *r.uri_mut() = format!("{}/api/ws", s.url.replace("http:", "ws:")).parse().unwrap();
        r.headers_mut().insert("authorization", format!("Bearer {key}").parse().unwrap());
        if let Some(o) = origin {
            r.headers_mut().insert("origin", o.parse().unwrap());
        }
        match connect_async(r).await {
            Ok((ws, _)) => Ok(Ws(ws)),
            Err(tungstenite::Error::Http(r)) => Err(r.status().as_u16()),
            Err(e) => panic!("{e}"),
        }
    }
    async fn open(s: &Running, key: &str) -> Ws {
        Ws::try_open(s, key, None).await.unwrap()
    }
    async fn text(&mut self, text: &str) {
        self.0.send(Message::text(text)).await.unwrap()
    }
    async fn send(&mut self, id: Value, method: &str, params: Value) {
        self.text(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }).to_string()).await
    }
    /// The next text, or the code of the end.
    async fn next(&mut self) -> Result<Value, u16> {
        loop {
            match tokio::time::timeout(Duration::from_secs(30), self.0.next()).await.expect("an answer") {
                Some(Ok(Message::Text(t))) => return Ok(serde_json::from_str(&t).unwrap()),
                Some(Ok(Message::Close(c))) => return Err(c.map_or(0, |c| c.code.into())),
                Some(Ok(_)) => {}
                _ => return Err(1),
            }
        }
    }
    async fn call(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.send(json!(1), method, params).await;
        answer(self.next().await.unwrap())
    }
}
/// The key of an API key of root.
async fn script(s: &Running) -> String {
    s.call(&s.key, "kernel.api_key.create", json!({ "name": "Script" })).await.unwrap()["key"].as_str().unwrap().into()
}
fn session(s: &Running) -> String {
    s.server.identity().start_session(&s.root.account)
}
async fn as_admin(s: &Running, method: &str, params: Value) -> Result<Value, String> {
    s.rpc("", json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params, "session": session(s) })).await
}

#[tokio::test(flavor = "multi_thread")]
async fn a_script_lists_the_spaces() {
    let s = start(&[]).await;
    let script = script(&s).await;
    let spaces = s.call(&script, "kernel.spaces", Value::Null).await.unwrap();
    assert_eq!(spaces[0]["name"], "General");
    for (key, wanted) in [("", "key.required"), ("tdb_x", "key.invalid")] {
        assert_eq!(s.call(key, "kernel.spaces", json!({})).await, Err(wanted.into()));
        assert_eq!(s.call(key, "example.slow", json!({ "ms": 0 })).await, Err(wanted.into()));
    }
    let mut c = json!({ "jsonrpc": "2.0", "id": "a", "method": "example.create", "params": { "title": "Hi", "kind": { "type": "plain" } } });
    assert_eq!(s.rpc(&script, c.clone()).await, Err("scope.space_required".into()));
    c["scope"] = json!({ "spaces": [spaces[0]["id"]] });
    let (status, v) = s.http(&script, c.clone(), &[]).await;
    assert_eq!((status, &v["id"], &v["result"]["title"], &v["result"]["spaces"][0]), (200, &json!("a"), &json!("Hi"), &spaces[0]["id"]));
    c["params"]["title"] = json!("x".repeat(30));
    let (_, v) = s.http(&script, c, &[]).await;
    assert_eq!(v["error"], json!({ "code": -32000, "message": "The title is too long.", "data": { "code": "example.title_too_long", "data": { "most": 20 } } }));
    assert_eq!(s.call(&script, "example.hidden", Value::Null).await, Err("method_not_found".into()));
    assert_eq!(s.call(&script, "kernel.nothing", Value::Null).await, Err("method_not_found".into()));
    assert_eq!(s.call(&script, "example.slow", json!({ "ms": "x" })).await, Err("invalid_params".into()));
    let (_, v) = s.http(&script, json!({ "jsonrpc": "2.0", "id": 1, "method": "example.secret" }), &[]).await;
    assert!(!v.to_string().contains("1234"), "{v}");
}

#[tokio::test(flavor = "multi_thread")]
async fn who_may_do_what() {
    let s = start(&[]).await;
    let script = script(&s).await;
    for method in ["example.owner", "example.admin", "kernel.invites", "kernel.api_keys", "kernel.invite.create"] {
        assert_eq!(s.call(&script, method, Value::Null).await, Err("interactive_only".into()), "{method}");
    }
    let file = json!({ "table": "example__note", "key": ["x"], "file": twodb_contract::FileId::new(), "size": 1, "kind": "a/b", "name": "a" });
    for method in ["kernel.file.upload_link", "kernel.file.finish", "kernel.file.download_link"] {
        assert_eq!(s.call(&script, method, file.clone()).await, Err("interactive_only".into()), "{method}");
        assert_ne!(s.call(&s.key, method, file.clone()).await, Err("interactive_only".into()), "{method}");
    }
    let b = twodb_push::FakeBrowser::default();
    let push = json!({ "plugin": "example", "address": "https://push.example.com/1", "public": b.p256dh(), "secret": b.auth() });
    assert_eq!(s.call(&script, "kernel.push.add", push).await, Err("interactive_only".into()));
    s.call(&s.key, "example.owner", Value::Null).await.unwrap();
    assert_eq!(s.call(&s.key, "example.admin", Value::Null).await, Err("forbidden".into()));
    let admin = |key: String, session: String| {
        let r = json!({ "jsonrpc": "2.0", "id": 1, "method": "example.admin", "session": session });
        let s = &s;
        async move { s.rpc(&key, r).await }
    };
    admin(s.key.clone(), session(&s)).await.unwrap();
    assert_eq!(admin(script, session(&s)).await, Err("interactive_only".into()));
    assert_eq!(admin(s.key.clone(), "x".into()).await, Err("session.ended".into()));
    // Somebody else, who is no super admin.
    let i = s.server.identity();
    let ben = i.sign_in(login("ben"), Ticket::None).await.unwrap();
    let bens = i.add_device(&ben.account, None, "Phone", &[ben.open]).await.unwrap().remove(0).key;
    assert_eq!(admin(bens.clone(), i.start_session(&ben.account)).await, Err("forbidden".into()));
    assert_eq!(admin(bens.clone(), session(&s)).await, Err("session.other_user".into()));
    assert_eq!(admin(String::new(), session(&s)).await, Err("key.required".into()));
    // A key does not reach the account or the server, and a session no workspace.
    for method in ["kernel.account", "kernel.admin.users", "kernel.account.create_workspace"] {
        assert_eq!(s.call(&s.key, method, json!({ "name": "x" })).await, Err("session.required".into()));
    }
    assert_eq!(as_admin(&s, "kernel.spaces", Value::Null).await, Err("key.required".into()));
    let r = json!({ "jsonrpc": "2.0", "id": 1, "method": "kernel.admin.users", "session": i.start_session(&ben.account) });
    assert_eq!(s.rpc(&bens, r).await, Err("forbidden".into()));
}

#[tokio::test(flavor = "multi_thread")]
async fn the_methods_of_the_server() {
    let s = start(&[]).await;
    let k = &s.key;
    let me = s.call(k, "kernel.me", Value::Null).await.unwrap();
    assert_eq!((&me["name"], &me["super_admin"], &me["workspace_name"], &me["is_owner"]), (&json!("root"), &json!(true), &json!("root's workspace"), &json!(true)));
    let space = s.call(k, "kernel.space.create", json!({ "name": "Work" })).await.unwrap();
    s.call(k, "kernel.space.rename", json!({ "space": space, "name": "Job" })).await.unwrap();
    assert_eq!(s.call(k, "kernel.space.delete_preview", json!({ "space": space })).await, Ok(json!([])));
    s.call(k, "kernel.space.delete", json!({ "space": space })).await.unwrap();
    assert_eq!(s.call(k, "kernel.spaces", Value::Null).await.unwrap().as_array().unwrap().len(), 1);
    s.call(k, "kernel.workspace.rename", json!({ "name": "Home" })).await.unwrap();

    let invite = s.call(k, "kernel.invite.create", json!({ "days": 2 })).await.unwrap();
    assert_eq!(invite["link"], format!("{}/sign-in#invite={}", s.url, invite["code"].as_str().unwrap()));
    assert_eq!(s.call(k, "kernel.invites", Value::Null).await.unwrap()[0]["id"], invite["id"]);
    let i = s.server.identity();
    let ben = i.sign_in(login("ben"), Ticket::Invite(invite["code"].as_str().unwrap().into())).await.unwrap();
    let bens = i.add_device(&ben.account, None, "Phone", &[ben.open]).await.unwrap().remove(0).key;
    let members = s.call(&bens, "kernel.members", Value::Null).await.unwrap();
    assert_eq!((&members[0]["is_owner"], &members[1]["name"], &members[1]["is_owner"]), (&json!(true), &json!("ben"), &json!(false)));
    assert_eq!(s.call(&bens, "kernel.workspace.rename", json!({ "name": "x" })).await, Err("forbidden".into()));
    assert_eq!(s.call(&bens, "kernel.space.delete", json!({ "space": space })).await, Err("forbidden".into()));
    let new = i.start_pairing("Tablet");
    assert_eq!(s.call(&bens, "kernel.pairing.preview", json!({ "code": new.code })).await, Ok(json!("Tablet")));
    s.call(&bens, "kernel.pairing.approve", json!({ "code": new.code })).await.unwrap();
    s.call(&bens, "kernel.sign_out", Value::Null).await.unwrap();
    assert_eq!(s.call(&bens, "kernel.me", Value::Null).await, Err("key.revoked".into()));
    s.call(k, "kernel.member.remove", json!({ "user": ben.account.user() })).await.unwrap();
    assert_eq!(s.call(k, "kernel.member.add", json!({ "who": ben.account.user() })).await, Ok(json!(ben.account.user())));
    s.call(k, "kernel.member.remove", json!({ "user": ben.account.user() })).await.unwrap();

    assert_eq!(s.call(k, "kernel.push.key", Value::Null).await.unwrap().as_str().unwrap().len(), 87);
    let browser = twodb_push::FakeBrowser::default();
    let address = json!({ "plugin": "example", "address": "https://push.example.com/1", "public": browser.p256dh(), "secret": browser.auth() });
    s.call(k, "kernel.push.add", address.clone()).await.unwrap();
    let home = s.server.kernel().workspaces().get(s.root.open).unwrap();
    let count = async || home.push_addresses(s.root.account.user(), "example").await.unwrap().len();
    assert_eq!(count().await, 1);
    s.call(k, "kernel.push.remove", json!({ "plugin": "example", "address": address["address"] })).await.unwrap();
    assert_eq!(count().await, 0);
    s.call(k, "kernel.push.add", address).await.unwrap();
    i.end_browsers(&s.root.account).await.unwrap();
    assert_eq!(count().await, 0, "signed out everywhere");

    let key = s.call(k, "kernel.api_key.create", json!({ "name": "x", "days": 1 })).await.unwrap();
    assert!(s.call(k, "kernel.api_keys", Value::Null).await.unwrap()[0]["expires"].is_i64());
    s.call(k, "kernel.api_key.revoke", json!({ "key": key["id"] })).await.unwrap();

    let account = as_admin(&s, "kernel.account", Value::Null).await.unwrap();
    assert_eq!((&account["devices"][0]["name"], &account["logins"][0]["provider"], &account["workspaces"][0]["name"]), (&json!("Mac"), &json!("test"), &json!("Home")));
    let second = as_admin(&s, "kernel.account.create_workspace", json!({ "name": "Second" })).await.unwrap();
    as_admin(&s, "kernel.account.set_default_workspace", json!({ "workspace": second })).await.unwrap();
    as_admin(&s, "kernel.account.delete_workspace", json!({ "workspace": second })).await.unwrap();
    assert_eq!(as_admin(&s, "kernel.account.new_recovery_codes", Value::Null).await.unwrap().as_array().unwrap().len(), 8);

    assert_eq!(as_admin(&s, "kernel.admin.users", Value::Null).await.unwrap().as_array().unwrap().len(), 2);
    as_admin(&s, "kernel.admin.set_user_disabled", json!({ "user": ben.account.user(), "on": true })).await.unwrap();
    assert_eq!(as_admin(&s, "kernel.admin.workspaces", Value::Null).await.unwrap()[0]["members"], 1);
    as_admin(&s, "kernel.admin.set_file_limit", json!({ "workspace": s.root.open, "bytes": 5 })).await.unwrap();
    as_admin(&s, "kernel.admin.set_plugin", json!({ "plugin": "example", "enabled": false })).await.unwrap();
    assert_eq!(s.call(k, "example.slow", json!({ "ms": 0 })).await, Err("plugin_disabled".into()));
    assert_eq!(s.call(k, "kernel.plugins", Value::Null).await, Ok(json!([{ "id": "example", "version": "0.1.0", "enabled": false }])));
    as_admin(&s, "kernel.admin.set_plugin", json!({ "plugin": "example", "enabled": true })).await.unwrap();

    // The background work runs as well.
    s.call(k, "example.work", Value::Null).await.unwrap();
    let mut failed = json!([]);
    for _ in 0..100 {
        failed = as_admin(&s, "kernel.admin.failed_jobs", json!({ "workspace": s.root.open })).await.unwrap();
        if failed != json!([]) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!((&failed[0]["name"], &failed[0]["error"]), (&json!("example.broken"), &json!("internal: oh no")));
    let job = json!({ "workspace": s.root.open, "job": failed[0]["id"] });
    as_admin(&s, "kernel.admin.drop_job", job.clone()).await.unwrap();
    assert_eq!(as_admin(&s, "kernel.admin.retry_job", job).await, Err("job.not_found".into()));
    let log = as_admin(&s, "kernel.admin.log", Value::Null).await.unwrap().to_string();
    for what in ["plugin.disabled", "file_limit.changed", "user.disabled", "job.dropped", "invite.created"] {
        assert!(log.contains(what), "{what}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn wrong_requests() {
    let s = start(&[]).await;
    let ok = json!({ "jsonrpc": "2.0", "id": 1, "method": "example.slow", "params": { "ms": 0 } });
    let with = |k: &str, v: Value| {
        let mut r = ok.clone();
        r[k] = v;
        r
    };
    for bad in [json!(1), json!([]), json!("x"), json!({}), with("jsonrpc", json!("1.0")), with("method", json!(1)), with("id", json!([1])), with("scope", json!([])), with("scope", json!({ "space": 1 })), with("scope", json!({ "spaces": ["x"] })), with("scope", json!({ "workspace": "x" })), with("session", json!(1))] {
        let (status, v) = s.http(&s.key, bad.clone(), &[]).await;
        assert_eq!((status, answer(v)), (400, Err("invalid_request".into())), "{bad}");
    }
    let r = with("scope", json!({ "workspace": s.root.open }));
    assert_eq!(s.rpc(&s.key, r).await, Err("invalid_request".into()), "the key decides");
    let (status, _) = s.http(&s.key, with("params", json!("x".repeat(1100 * 1024))), &[]).await;
    assert_eq!(status, 413);
    let raw = reqwest::Client::new().post(format!("{}/api/rpc", s.url)).body("{").send().await.unwrap();
    assert_eq!((raw.status().as_u16(), raw.text().await.unwrap().contains("-32700")), (400, true));
    assert_eq!(s.http(&s.key, ok.clone(), &[("origin", "https://evil.org")]).await.0, 403);
    assert_eq!(s.http("", ok.clone(), &[("authorization", "Basic x")]).await.0, 401);

    // Several at once. No reply without an id.
    let mut quiet = ok.clone();
    quiet.as_object_mut().unwrap().remove("id");
    let (_, v) = s.http(&s.key, json!([ok, quiet, 5, with("id", json!("b")), with("method", json!("example.count"))]), &[]).await;
    let v = v.as_array().unwrap();
    assert_eq!(v.iter().map(|r| r["id"].clone()).collect::<Vec<_>>(), [json!(1), Value::Null, json!("b"), json!(1)]);
    assert_eq!(s.http(&s.key, json!([quiet]), &[]).await.0, 204);
    assert_eq!(s.http(&s.key, quiet, &[]).await.0, 204);
    assert_eq!(s.http(&s.key, json!(vec![&ok; 51]), &[]).await.0, 400);
}

#[tokio::test(flavor = "multi_thread")]
async fn websocket() {
    let s = start(&[]).await;
    assert_eq!(Ws::try_open(&s, "tdb_x", None).await.err(), Some(401));
    assert_eq!(Ws::try_open(&s, &s.key, Some("https://evil.org")).await.err(), Some(403));
    let mut ws = Ws::open(&s, &s.key).await;
    assert_eq!(ws.call("kernel.me", Value::Null).await.unwrap()["name"], "root");
    // A slow one does not hold up the others.
    ws.send(json!("slow"), "example.slow", json!({ "ms": 300 })).await;
    ws.send(json!("fast"), "example.slow", json!({ "ms": 0 })).await;
    assert_eq!(ws.next().await.unwrap()["id"], "fast");
    ws.send(json!("slow"), "example.slow", json!({ "ms": 0 })).await;
    assert_eq!(answer(ws.next().await.unwrap()), Err("invalid_request".into()), "the id is in use");
    assert_eq!(ws.next().await.unwrap()["result"], 300);

    // An id can be used again as soon as there was a reply.
    for _ in 0..200 {
        assert_eq!(ws.call("example.slow", json!({ "ms": 0 })).await, Ok(json!(0)));
    }

    // Pieces.
    ws.send(json!(7), "example.count", json!({ "to": 13, "every_ms": 0 })).await;
    for n in 1..=13 {
        assert_eq!(ws.next().await, Ok(json!({ "jsonrpc": "2.0", "method": "kernel.piece", "params": { "id": 7, "piece": n } })));
    }
    let end = ws.next().await.unwrap();
    assert_eq!((&end["id"], &end["error"]["data"]["data"]["most"]), (&json!(7), &json!(13)));
    ws.send(json!(8), "example.count", json!({ "to": 0, "every_ms": 0 })).await;
    assert_eq!(ws.next().await, Ok(json!({ "jsonrpc": "2.0", "id": 8, "result": null })));

    let space = s.call(&s.key, "kernel.spaces", Value::Null).await.unwrap()[0]["id"].clone();
    ws.text(&json!({ "jsonrpc": "2.0", "id": 9, "method": "example.where", "scope": { "spaces": [space] } }).to_string()).await;
    assert_eq!(ws.next().await.unwrap()["params"]["piece"], space);
    assert_eq!(ws.next().await.unwrap()["result"], Value::Null);

    // Stopping one.
    let before = STOPPED.load(SeqCst);
    ws.send(json!("long"), "example.count", json!({ "to": 1000000, "every_ms": 10 })).await;
    ws.next().await.unwrap();
    ws.send(json!("stop"), "kernel.cancel", json!({ "id": "long" })).await;
    while ws.next().await.unwrap()["id"] != "stop" {}
    assert_eq!(ws.call("example.slow", json!({ "ms": 50 })).await, Ok(json!(50)));
    assert!(STOPPED.load(SeqCst) > before);

    for bad in ["{", "[]", "{}"] {
        ws.text(bad).await;
        assert!(answer(ws.next().await.unwrap()).is_err());
    }
    for n in 0..70 {
        ws.send(json!(n), "example.slow", json!({ "ms": 400 })).await;
    }
    let mut refused = 0;
    for _ in 0..70 {
        refused += (answer(ws.next().await.unwrap()) == Err("too_many_requests".into())) as usize;
    }
    assert_eq!(refused, 6);
    // Going away stops what is running.
    let before = STOPPED.load(SeqCst);
    ws.send(json!("long"), "example.slow", json!({ "ms": 60_000 })).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    drop(ws);
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(STOPPED.load(SeqCst) > before);

    let mut ws = Ws::open(&s, &s.key).await;
    let mut refused = false;
    for _ in 0..1000 {
        refused = refused || ws.call("example.slow", json!({ "ms": 0 })).await == Err("too_many_requests".into());
    }
    assert!(refused);
    let _ = ws.0.send(Message::text("x".repeat(1100 * 1024))).await;
    while ws.next().await.is_ok() {}
}

#[tokio::test(flavor = "multi_thread")]
async fn a_removed_key_ends_the_connection() {
    let s = start(&[]).await;
    let script = script(&s).await;
    let (mut ws, mut other) = (Ws::open(&s, &script).await, Ws::open(&s, &s.key).await);
    ws.send(json!(1), "example.count", json!({ "to": 1000000, "every_ms": 1000 })).await;
    ws.next().await.unwrap();
    let r = json!({ "jsonrpc": "2.0", "id": 5, "method": "example.count", "params": { "to": 1000000, "every_ms": 1000 } });
    let http = reqwest::Client::new().post(format!("{}/api/rpc", s.url)).header("authorization", format!("Bearer {script}")).body(r.to_string());
    let http = http.send().await.unwrap();
    let keys = s.call(&s.key, "kernel.api_keys", Value::Null).await.unwrap();
    s.call(&s.key, "kernel.api_key.revoke", json!({ "key": keys[0]["id"] })).await.unwrap();
    assert_eq!(ws.call("kernel.me", Value::Null).await, Err("invalid_request".into())); // id 1 is running
    ws.send(json!(2), "kernel.me", Value::Null).await;
    let begin = Instant::now();
    let mut told = false;
    let code = loop {
        match ws.next().await {
            Ok(v) => told |= answer(v) == Err("key.revoked".into()),
            Err(code) => break code,
        }
    };
    assert_eq!((told, code), (true, 4401));
    assert!(begin.elapsed() < Duration::from_secs(25));
    let all = tokio::time::timeout(Duration::from_secs(10), http.text()).await.expect("the stream ends").unwrap();
    assert!(all.contains("key.revoked"));
    other.call("kernel.me", Value::Null).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn pieces_over_http() {
    let s = start(&[]).await;
    let ask = |key: String, params: Value| {
        let r = json!({ "jsonrpc": "2.0", "id": 5, "method": "example.count", "params": params });
        reqwest::Client::new().post(format!("{}/api/rpc", s.url)).header("authorization", format!("Bearer {key}")).body(r.to_string()).send()
    };
    let read = |text: String| -> Vec<Value> { text.split("\n\n").filter_map(|e| e.strip_prefix("data:")).map(|d| serde_json::from_str(d).unwrap()).collect() };
    let r = ask(s.key.clone(), json!({ "to": 13, "every_ms": 0 })).await.unwrap();
    assert_eq!(r.headers()["content-type"], "text/event-stream");
    let all = read(r.text().await.unwrap());
    assert_eq!((all.len(), &all[0]["params"]["piece"], &all[13]["id"], answer(all[13].clone())), (14, &json!(1), &json!(5), Err("example.title_too_long".into())));
    let all = read(ask("tdb_x".into(), json!({ "to": 13, "every_ms": 0 })).await.unwrap().text().await.unwrap());
    assert_eq!((all.len(), answer(all[0].clone())), (1, Err("key.invalid".into())));
    // Also if there is nothing to send for a long time.
    let mut r = ask(s.key.clone(), json!({ "to": 2, "every_ms": 60_000 })).await.unwrap();
    r.chunk().await.unwrap();
    drop(r);
    for _ in 0..100 {
        if STOPPED_SLOW.load(SeqCst) > 0 {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("it goes on although nobody listens");
}

#[tokio::test]
async fn webhooks_of_a_plugin() {
    let s = start(&[]).await;
    let w = s.root.open;
    let ask = async |path: &str| {
        let r = reqwest::Client::new().post(format!("{}/api/hooks/{path}", s.url)).body("hi").header("cookie", "x=y").header("authorization", "Bearer x").header("origin", "https://example.com");
        let r = r.send().await.unwrap();
        (r.status().as_u16(), r.text().await.unwrap())
    };
    let (status, text) = ask(&format!("example/{w}/a/b?c=d")).await;
    let v: Value = serde_json::from_str(&text).unwrap();
    assert_eq!((status, v), (201, json!({ "method": "POST", "path": "/a/b", "query": "c=d", "body": "hi", "secret": false, "by_key": false, "user": false })));
    let (status, text) = ask(&format!("example/{w}/crash")).await;
    assert!(status == 500 && !text.contains("1234"), "{text}");

    // Nobody learns which part is wrong.
    let wrong = ask(&format!("example/{w}/wrong")).await;
    assert_eq!(wrong.0, 404);
    for path in ["example/nothing/a", &format!("other/{w}/a"), &format!("example/{}/a", twodb_sdk::Id::<()>::new())] {
        assert_eq!(ask(path).await, wrong, "{path}");
    }
    // Each wrong one counts as many.
    let mut n = 0;
    while ask(&format!("example/{w}/wrong")).await.0 != 429 {
        n += 1;
        assert!(n < 100);
    }
    assert!(n > 20, "{n}");
}

#[tokio::test]
async fn the_routes_of_a_plugin() {
    let s = start(&[]).await;
    let key = script(&s).await;
    let ask = async |method: &str, path: &str, headers: &[(&str, &str)], body: &'static str| {
        let mut r = reqwest::Client::new().request(method.parse().unwrap(), format!("{}/api/x/{path}", s.url)).body(body);
        for (k, v) in headers {
            r = r.header(*k, *v);
        }
        r.send().await.unwrap()
    };
    let json = async |r: reqwest::Response| (r.status().as_u16(), serde_json::from_str::<Value>(&r.text().await.unwrap()).unwrap());
    let bearer = format!("Bearer {key}");
    for h in [("authorization", &*bearer), ("x-api-key", &*key)] {
        let (status, v) = json(ask("PUT", "example/a/b%20c?d=e", &[h, ("cookie", "x=y")], "hi").await).await;
        assert_eq!((status, v), (201, json!({ "method": "PUT", "path": "/a/b c", "query": "d=e", "body": "hi", "secret": false, "by_key": true, "user": true })));
    }
    let auth = ("authorization", &*bearer);
    let device = format!("Bearer {}", s.key);
    assert_eq!(json(ask("GET", "example/a", &[("authorization", &*device)], "").await).await.1["by_key"], false);
    assert_eq!(json(ask("POST", "example/a", &[auth], "more than ten").await).await.1["body"], "body.too_large");

    let code = async |r| {
        let (status, v) = json(r).await;
        (status, v["error"]["code"].as_str().unwrap().to_string())
    };
    assert_eq!(code(ask("GET", "example/a", &[], "").await).await, (401, "key.required".into()));
    assert_eq!(code(ask("GET", "example/a", &[("x-api-key", "tdb_wrong")], "").await).await.0, 401);
    assert_eq!(code(ask("GET", "example/a", &[auth, ("origin", &*s.url)], "").await).await, (403, "wrong_origin".into()));
    assert_eq!(code(ask("GET", "other/a", &[auth], "").await).await, (404, "address.not_found".into()));
    let crashed = ask("GET", "example/crash", &[auth], "").await;
    assert_eq!(crashed.status(), 500);
    assert!(!crashed.text().await.unwrap().contains("1234"));

    // Pieces arrive at once, and leaving stops the work.
    let stopped = || common::STOPPED_SLOW.load(std::sync::atomic::Ordering::SeqCst);
    let mut r = ask("GET", "example/slow", &[auth], "").await;
    assert_eq!(r.headers()["x-accel-buffering"], "no");
    assert_eq!(&r.chunk().await.unwrap().unwrap()[..], b"0;");
    let before = stopped();
    drop(r);
    for _ in 0..200 {
        if stopped() > before {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(stopped() > before);

    as_admin(&s, "kernel.admin.set_plugin", json!({ "plugin": "example", "enabled": false })).await.unwrap();
    assert_eq!(code(ask("GET", "example/a", &[auth], "").await).await, (503, "plugin_disabled".into()));
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn too_many() {
    let s = start(&[("TWODB_BEHIND_PROXY", "true")]).await;
    let c = json!({ "jsonrpc": "2.0", "id": 1, "method": "example.slow", "params": { "ms": 0 } });
    let script = script(&s).await;
    for _ in 0..6 {
        assert_eq!(s.http(&script, json!(vec![&c; 49]), &[]).await.0, 200);
    }
    assert_eq!(s.http(&script, json!(vec![&c; 49]), &[]).await, (429, s.http(&script, json!(vec![&c; 49]), &[]).await.1));
    s.call(&s.key, "kernel.me", Value::Null).await.unwrap(); // another key

    let http = reqwest::Client::new();
    let page = |from: &'static str| {
        let r = http.get(format!("{}/api/auth/state", s.url)).header("x-forwarded-for", from);
        async move { r.send().await.unwrap() }
    };
    for _ in 0..100 {
        page("1.1.1.1").await;
    }
    let r = page("9.9.9.9, 1.1.1.1").await; // the first one is made up
    assert_eq!((r.status().as_u16(), r.headers().contains_key("retry-after")), (429, true));
    assert_eq!(page("1.1.1.1, 2.2.2.2").await.status(), 400);

    // The same as two headers.
    let two = http.get(format!("{}/api/auth/state", s.url)).header("x-forwarded-for", "9.9.9.9").header("x-forwarded-for", "1.1.1.1");
    assert_eq!(two.send().await.unwrap().status(), 429);

    // One address, with keys that are made up.
    let mut refused = false;
    for n in 0..30 {
        let all = (0..50).map(|m| http.post(format!("{}/api/rpc", s.url)).header("x-forwarded-for", "3.3.3.3").header("authorization", format!("Bearer {n}-{m}")).body("{}").send());
        refused |= futures_util::future::join_all(all).await.into_iter().any(|r| r.unwrap().status() == 429);
    }
    assert!(refused);

    // Without a proxy in front, anybody can write that header.
    let s = start(&[]).await;
    let mut last = 0;
    for n in 0..102 {
        last = http.get(format!("{}/api/auth/state", s.url)).header("x-forwarded-for", format!("1.1.1.{n}")).send().await.unwrap().status().as_u16();
    }
    assert_eq!(last, 429);
}

#[tokio::test(flavor = "multi_thread")]
async fn stopping_and_starting_again() {
    let s = start(&[]).await;
    let (key, url) = (s.key.clone(), s.url.clone());
    let mut ws = Ws::open(&s, &key).await;
    let slow = {
        let (key, url) = (key.clone(), url.clone());
        tokio::spawn(async move {
            let r = json!({ "jsonrpc": "2.0", "id": 1, "method": "example.slow", "params": { "ms": 800 } });
            reqwest::Client::new().post(format!("{url}/api/rpc")).header("authorization", format!("Bearer {key}")).body(r.to_string()).send().await.unwrap().text().await.unwrap()
        })
    };
    assert_eq!(reqwest::get(format!("{url}/api/health")).await.unwrap().status(), 200);
    tokio::time::sleep(Duration::from_millis(200)).await;
    let begin = Instant::now();
    let stop = tokio::spawn(s.stop());
    assert_eq!(ws.next().await, Err(1001));
    assert!(slow.await.unwrap().contains("800"), "a running call is finished");
    let folder = stop.await.unwrap();
    assert!(begin.elapsed() < Duration::from_secs(10), "{:?}", begin.elapsed());
    let again = Server::new(settings(folder.path(), 1, &[]), common::plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    again.identity().check_key(&key).await.unwrap();
    let e = Server::new(settings(folder.path(), 1, &[]), common::plugins).await.err().unwrap();
    assert!(e[0].contains("another server"), "{e:?}");
}

#[test]
fn settings_that_are_wrong() {
    let read = |all: &[(&str, &str)]| Settings::read(|n| all.iter().find(|a| a.0 == n).map(|a| a.1.to_string()));
    let e = read(&[]).err().unwrap();
    assert_eq!(e, ["TWODB_DATA_DIR is missing", "TWODB_PUBLIC_URL is missing", "TWODB_MASTER_KEY is missing"]);
    let key = "ab".repeat(32);
    let good = [("TWODB_DATA_DIR", "/data"), ("TWODB_PUBLIC_URL", "https://a.b"), ("TWODB_MASTER_KEY", &*key)];
    let s = read(&good).ok().unwrap();
    assert_eq!((s.listen.port(), s.s3.is_none(), s.providers.len(), &*s.apps[0], s.behind_proxy, s.file_limits.one_file), (4000, true, 0, "twodb://signed-in", false, 2 << 30));
    for (name, value, wanted) in [
        ("TWODB_LISTEN", "4000", "TWODB_LISTEN: "),
        ("TWODB_OLD_MASTER_KEY", "x", "TWODB_OLD_MASTER_KEY: "),
        ("TWODB_MAX_FILE_BYTES", "2 GB", "TWODB_MAX_FILE_BYTES: "),
        ("TWODB_BEHIND_PROXY", "yes", "TWODB_BEHIND_PROXY: "),
        ("ALLOW_REGISTRATION", "yes", "ALLOW_REGISTRATION: "),
        ("TWODB_S3_ENDPOINT", "http://s3", "TWODB_S3_BUCKET is missing"),
        ("GOOGLE_CLIENT_ID", "x", "GOOGLE_CLIENT_SECRET is missing"),
        ("OIDC_ISSUER", "x", "OIDC_CLIENT_ID is missing"),
    ] {
        let e = read(&[&good[..], &[(name, value)]].concat()).err().unwrap_or_else(|| panic!("{name}"));
        assert!(e[0].starts_with(wanted), "{e:?}");
        assert!(read(&[&good[..], &[(name, " ")]].concat()).is_ok(), "an empty line");
    }
    // Every setting is in the sample, and the other way round.
    let sample = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../.env.sample")).unwrap();
    let asked = std::cell::RefCell::new(std::collections::BTreeSet::new());
    let _ = Settings::read(|n| {
        asked.borrow_mut().insert(n.to_string());
        Some("x".into())
    });
    asked.borrow_mut().insert("RUST_LOG".into());
    let listed: std::collections::BTreeSet<String> =
        sample.lines().filter_map(|l| l.trim_start_matches("# ").split_once('=')).map(|l| l.0.to_string()).filter(|n| n.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')).collect();
    assert_eq!(*asked.borrow(), listed);
}

/// An app with the tables of `example`, over HTTP.
async fn sync(s: &Running, key: &str, d: &mut twodb_workspace::sync::Device) -> Result<twodb_workspace::sync::Report, String> {
    use twodb_workspace::sync::Outcome;
    loop {
        let (status, bytes) = post_sync(s, key, d.request().unwrap()).await;
        if status != 200 {
            return Err(answer(serde_json::from_slice(&bytes).unwrap()).unwrap_err());
        }
        if let Outcome::Done(r) = d.receive(&bytes).unwrap() {
            return Ok(r);
        }
    }
}
async fn post_sync(s: &Running, key: &str, body: Vec<u8>) -> (u16, Vec<u8>) {
    let r = reqwest::Client::new().post(format!("{}/api/sync", s.url)).body(body);
    let r = if key.is_empty() { r } else { r.header("authorization", format!("Bearer {key}")) };
    let r = r.send().await.unwrap();
    (r.status().as_u16(), r.bytes().await.unwrap().to_vec())
}

#[tokio::test(flavor = "multi_thread")]
async fn an_app_syncs() {
    use twodb_contract::ContractInfo;
    let s = start(&[]).await;
    let open = || {
        let tables = <common::example_api::Contract as ContractInfo>::TABLES;
        twodb_workspace::sync::Device::open(rusqlite::Connection::open_in_memory().unwrap(), twodb_workspace::app_schema(&[("0.1.0", tables)])).unwrap()
    };
    let i = s.server.identity();
    let phone = i.add_device(&s.root.account, None, "Phone", &[s.root.open]).await.unwrap().remove(0).key;
    let (mut a, mut b) = (open(), open());
    sync(&s, &s.key, &mut a).await.unwrap();
    let note = twodb_contract::Id::<()>::new().to_string();
    a.conn().execute("INSERT INTO example__note(id, user_id, text) VALUES(?1, ?2, 'offline')", [&note, &s.root.account.user().to_string()]).unwrap();
    sync(&s, &s.key, &mut a).await.unwrap();
    sync(&s, &phone, &mut b).await.unwrap();
    let read = |d: &twodb_workspace::sync::Device| d.conn().query_row("SELECT text, (SELECT name FROM kernel__space) FROM example__note", [], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).unwrap();
    assert_eq!(read(&b), ("offline".into(), "General".into()));

    assert_eq!(sync(&s, &script(&s).await, &mut b).await, Err("interactive_only".into()));
    assert_eq!(sync(&s, "", &mut b).await, Err("key.required".into()));
    assert_eq!(post_sync(&s, &phone, b"x".to_vec()).await.0, 400);
    let big = post_sync(&s, &phone, vec![0; (64 << 20) + 1]).await;
    assert_eq!((big.0, answer(serde_json::from_slice(&big.1).unwrap())), (413, Err("sync.too_large".into())));
    let mut tries = 0;
    while post_sync(&s, &phone, b"x".to_vec()).await.0 != 429 {
        tries += 1;
        assert!(tries < 900, "no limit");
    }
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    s.call(&phone, "kernel.sign_out", Value::Null).await.unwrap();
    assert_eq!(sync(&s, &phone, &mut b).await, Err("key.revoked".into()));
    // Another workspace of the same user has nothing of this.
    let second = as_admin(&s, "kernel.account.create_workspace", json!({ "name": "Second" })).await.unwrap();
    let other = i.add_device(&s.root.account, None, "Tablet", &[serde_json::from_value(second).unwrap()]).await.unwrap().remove(0).key;
    let mut c = open();
    sync(&s, &other, &mut c).await.unwrap();
    assert_eq!(c.conn().query_row("SELECT count(*) FROM example__note", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_hub_in_a_browser() {
    let s = start(&[]).await;
    let i = s.server.identity();
    let ben = i.sign_in(login("ben"), Ticket::None).await.unwrap();
    let (root, bens) = (i.start_browser(&s.root.account).await.unwrap(), i.start_browser(&ben.account).await.unwrap());
    let send = |token: &str, workspace: Value, method: &str, params: Value| {
        let r = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params, "scope": { "workspace": workspace } });
        let (cookie, s) = (format!("a=b; twodb-hub={token}"), &s);
        async move { answer(s.http("", r, &[("cookie", &cookie), ("origin", &s.url)]).await.1) }
    };
    let home = json!(s.root.open);
    assert_eq!(send(&root, home.clone(), "kernel.me", Value::Null).await.unwrap()["name"], "root");
    assert_eq!(send(&root, home.clone(), "example.slow", json!({ "ms": 0 })).await, Ok(json!(0)));
    assert_eq!(send(&root, Value::Null, "kernel.me", Value::Null).await, Err("workspace.required".into()));
    assert_eq!(send(&bens, home.clone(), "kernel.me", Value::Null).await, Err("workspace.not_found".into()));
    // No session is needed, but the rights are the same.
    assert_eq!(send(&root, Value::Null, "kernel.account", Value::Null).await.unwrap()["user"]["name"], "root");
    assert_eq!(send(&root, Value::Null, "kernel.admin.users", Value::Null).await.unwrap().as_array().unwrap().len(), 2);
    assert_eq!(send(&bens, Value::Null, "kernel.admin.users", Value::Null).await, Err("forbidden".into()));
    // The settings of a plugin for the whole server: for a super admin who has just signed in, and nobody else.
    assert_eq!(send(&root, home.clone(), "example.admin", Value::Null).await, Ok(Value::Null));
    let bens_home = json!(ben.open);
    assert_eq!(send(&bens, bens_home.clone(), "kernel.me", Value::Null).await.unwrap()["name"], "ben");
    assert_eq!(send(&bens, bens_home, "example.admin", Value::Null).await, Err("forbidden".into()));
    assert_eq!(send(&bens, home.clone(), "example.admin", Value::Null).await, Err("workspace.not_found".into()));
    send(&root, home.clone(), "kernel.api_key.create", json!({ "name": "x" })).await.unwrap();

    // Other sites, and requests that do not say where they come from.
    let r = json!({ "jsonrpc": "2.0", "id": 1, "method": "kernel.account" });
    let cookie = format!("twodb-hub={root}");
    assert_eq!(s.http("", r.clone(), &[("cookie", &cookie), ("origin", "https://evil.org")]).await.0, 403);
    assert_eq!(answer(s.http("", r.clone(), &[("cookie", &cookie)]).await.1), Err("session.required".into()));
    assert_eq!(s.http("", r.clone(), &[("origin", &s.url)]).await.0, 401);
    assert_eq!(s.http(&s.key, r.clone(), &[("cookie", &cookie), ("origin", &s.url)]).await.0, 401, "one or the other");
    let sync = reqwest::Client::new().post(format!("{}/api/sync", s.url)).header("cookie", &cookie).header("origin", &s.url).body("x").send().await.unwrap();
    assert_eq!(sync.status(), 403);

    // Later, risky things need a new sign-in.
    i.move_time(Duration::from_secs(601));
    assert_eq!(send(&root, home.clone(), "kernel.api_key.create", json!({ "name": "x" })).await, Err("session.confirm".into()));
    assert_eq!(send(&root, home.clone(), "example.admin", Value::Null).await, Err("session.confirm".into()));
    assert_eq!(send(&root, Value::Null, "kernel.admin.set_plugin", json!({ "plugin": "example", "enabled": false })).await, Err("session.confirm".into()));
    send(&root, home, "kernel.spaces", Value::Null).await.unwrap();
    i.end_browser(&root).await.unwrap();
    assert_eq!(send(&root, Value::Null, "kernel.account", Value::Null).await, Err("session.ended".into()));
}

#[tokio::test(flavor = "multi_thread")]
async fn the_files_of_the_hub() {
    let s = start(&[]).await;
    let get = |path: &str| reqwest::get(format!("{}{path}", s.url));
    for path in ["/api", "/api/", "/api/x", "/api/auth/x"] {
        let r = get(path).await.unwrap();
        assert!(r.status() == 404 && !r.text().await.unwrap().contains("<html"), "{path}");
    }
    assert_eq!(get("/api/health").await.unwrap().status(), 200);
    assert_eq!(get("/assets/missing.js").await.unwrap().status(), 404);
    let start = get("/").await.unwrap();
    if start.status() == 404 {
        return eprintln!("skipped: webapp/twodb-hub is not built");
    }
    let policy = start.headers()["content-security-policy"].to_str().unwrap().to_string();
    assert!(
        policy.contains("default-src 'none'")
            && policy.contains("frame-ancestors 'none'")
            && policy.contains("script-src 'self' 'wasm-unsafe-eval';")
    );
    assert_eq!(start.headers()["cache-control"], "no-cache");
    assert_eq!(start.headers()["permissions-policy"], "camera=(self), microphone=(), display-capture=()");
    assert!(policy.contains("worker-src 'self' blob:"), "the packaged scanner's WASM worker is allowed");
    let html = start.text().await.unwrap();
    for path in ["/sign-in", "/w/x/members", "/..%2f..%2fCargo.toml", "/api.txt"] {
        assert_eq!(get(path).await.unwrap().text().await.unwrap(), html, "{path}");
    }
    let script = html.split('"').find(|p| p.starts_with("/assets/") && p.ends_with(".js")).unwrap();
    let r = get(script).await.unwrap();
    assert_eq!(r.headers()["content-type"], "text/javascript; charset=utf-8");
    assert!(r.headers()["cache-control"].to_str().unwrap().contains("immutable"));
    assert_eq!(reqwest::Client::new().post(format!("{}/", s.url)).send().await.unwrap().status(), 405);
}

/// The websites of plugins say why they are not there, and the same rules hold for each.
#[tokio::test(flavor = "multi_thread")]
async fn the_websites_of_plugins() {
    let get = async |url: &str, path: &str| reqwest::get(format!("{url}{path}")).await.unwrap();
    let s = start(&[]).await;
    for (id, name) in [("engage", "Engage"), ("tacktick", "Tacktick")] {
        for path in ["", "/", "/a/b", "/assets/x.js"] {
            let r = get(&s.url, &format!("/{id}{path}")).await;
            assert_eq!((r.status().as_u16(), &r.headers()["cache-control"]), (404, &"no-store".parse().unwrap()), "{id}{path}");
            assert_eq!(r.text().await.unwrap(), format!("{name} is not installed on this server."));
        }
    }
    // With the real plugins.
    let folder = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let url = format!("http://localhost:{port}");
    let server = Server::new(settings(folder.path(), port, &[]), twodb_server::plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    let (i, running) = (server.identity(), server.clone());
    let root = i.sign_in(login("root"), Ticket::Setup(i.setup_code().await.unwrap().unwrap())).await.unwrap();
    let session = i.start_session(&root.account);
    tokio::spawn(async move { running.run(listener, std::future::pending()).await });
    let switch = async |enabled: bool| {
        let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "kernel.admin.set_plugin", "params": { "plugin": "tacktick", "enabled": enabled }, "session": &session });
        let r = reqwest::Client::new().post(format!("{url}/api/rpc")).body(body.to_string()).send().await.unwrap();
        answer(serde_json::from_str(&r.text().await.unwrap()).unwrap()).unwrap();
    };
    switch(false).await;
    let r = get(&url, "/tacktick/today").await;
    assert_eq!((r.status().as_u16(), r.text().await.unwrap().as_str()), (404, "Tacktick is switched off on this server."));
    switch(true).await;
    // Engage needs a storage for files, which this server does not have. Tacktick also works without one.
    assert_eq!(get(&url, "/engage/mail").await.text().await.unwrap(), "Engage is not installed on this server.");
    assert_eq!(get(&url, "/twodrive").await.text().await.unwrap(), "TwoDrive is not installed on this server.");
    let r = get(&url, "/tacktick/a/b").await;
    if r.status() == 404 {
        let why = r.text().await.unwrap();
        assert!(why.ends_with("Build webapp/tacktick first."), "{why}");
        return eprintln!("skipped: webapp/tacktick is not built");
    }
    let policy = r.headers()["content-security-policy"].to_str().unwrap().to_string();
    for part in ["default-src 'none'", "script-src 'self';", "connect-src 'self';", "form-action 'none'", "frame-ancestors 'none'"] {
        assert!(policy.contains(part), "{policy}");
    }
    assert_eq!((&r.headers()["cache-control"], &r.headers()["x-content-type-options"]), (&"no-cache".parse().unwrap(), &"nosniff".parse().unwrap()));
    let html = r.text().await.unwrap();
    let script = html.split('"').find(|p| p.starts_with("/tacktick/assets/") && p.ends_with(".js")).unwrap();
    let r = get(&url, script).await;
    assert!(r.headers()["content-type"].to_str().unwrap().starts_with("text/javascript") && r.headers()["cache-control"].to_str().unwrap().contains("immutable"));
    assert_eq!(get(&url, "/tacktick/assets/missing.js").await.status(), 404);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_key_with_limits() {
    let s = start(&[]).await;
    let i = s.server.identity();
    let get = async |calls: &[&str]| {
        let r = json!({ "name": "Worker", "limits": { "calls": calls } });
        let r = reqwest::Client::new().post(format!("{}/api/auth/pair", s.url)).body(r.to_string()).header("content-type", "application/json").send().await.unwrap();
        let new: Value = serde_json::from_str(&r.text().await.unwrap()).unwrap();
        s.call(&s.key, "kernel.pairing.approve", json!({ "code": new["code"] })).await.unwrap();
        i.finish_pairing(new["secret"].as_str().unwrap()).await.unwrap().unwrap().key
    };
    let (one, whole) = (get(&["example.slow"]).await, get(&["example"]).await);
    let limited = || Err("key.limited".to_string());
    for key in [&one, &whole] {
        assert_eq!(s.call(key, "example.slow", json!({ "ms": 0 })).await, Ok(json!(0)));
        s.call(key, "kernel.me", Value::Null).await.unwrap();
        for (method, p) in [("kernel.space.create", json!({ "name": "x" })), ("kernel.api_key.create", json!({ "name": "x" })), ("kernel.pairing.approve", json!({ "code": "x" }))] {
            assert_eq!(s.call(key, method, p).await, limited(), "{method}");
        }
        // It is no person, even if the user owns the workspace, and also not with a session.
        assert_ne!(s.call(key, "example.owner", Value::Null).await, Ok(Value::Null));
        let r = json!({ "jsonrpc": "2.0", "id": 1, "method": "example.admin", "session": i.start_session(&s.root.account) });
        assert!(s.rpc(key, r).await.is_err());
    }
    assert_eq!(s.call(&one, "example.stopped", Value::Null).await, limited());
    assert_eq!(s.call(&whole, "example.owner", Value::Null).await, Err("interactive_only".into()));
    let http = async |key: &str| reqwest::Client::new().get(format!("{}/api/x/example/a", s.url)).header("x-api-key", key).send().await.unwrap().status().as_u16();
    assert_eq!((http(&one).await, http(&whole).await), (403, 201));
    let mut ws = Ws::open(&s, &one).await;
    assert_eq!(ws.call("example.stopped", Value::Null).await, limited());
}
