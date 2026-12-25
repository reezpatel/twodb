//! The editor of a worker: only for those who are connected, with nothing that is not meant for it.
use crate::{
    code,
    remote::Remote,
    world::{World, processes},
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{fs, path::Path, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{Message, client::IntoClientRequest},
};
use worker_client::{Editor, EditorAddress, Place, Visitor, open};

pub fn program() -> String {
    Path::new(env!("CARGO_BIN_EXE_twodb-worker")).parent().unwrap().join("examples/odd-editor").to_str().unwrap().into()
}
async fn world() -> World {
    let w = World::new(&[]);
    let file = w.path("settings.json");
    fs::write(&file, json!({ "editor": program() }).to_string()).unwrap();
    let mut w = w.with(&["--config", file.to_str().unwrap()]);
    w.start().await;
    w
}
/// Status, headers and body.
pub async fn http(address: &str, method: &str, path: &str, headers: &[(&str, &str)], body: &[u8]) -> (u16, String, Vec<u8>) {
    let mut c = TcpStream::connect(address).await.unwrap();
    let more: String = headers.iter().map(|(k, v)| format!("{k}: {v}\r\n")).collect();
    let host = if headers.iter().any(|h| h.0 == "host") { String::new() } else { format!("host: {address}\r\n") };
    c.write_all(format!("{method} {path} HTTP/1.1\r\n{host}{more}content-length: {}\r\nconnection: close\r\n\r\n", body.len()).as_bytes()).await.unwrap();
    c.write_all(body).await.unwrap();
    let mut all = vec![];
    c.read_to_end(&mut all).await.unwrap();
    let end = all.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let head = String::from_utf8(all[..end].to_vec()).unwrap().to_ascii_lowercase();
    (head.split(' ').nth(1).unwrap().parse().unwrap(), head, all[end + 4..].to_vec())
}
fn json_of(body: &[u8]) -> Value {
    let text = String::from_utf8_lossy(body);
    serde_json::from_str(&text[text.find('{').unwrap()..=text.rfind('}').unwrap()]).unwrap()
}
async fn here(w: &World) -> EditorAddress {
    let (address, key) = (fs::read_to_string(w.path("data/address")).unwrap(), w.key());
    let connect = move || {
        let place = Place::Here { address: address.clone(), key: key.clone() };
        Box::pin(async move { Ok((open(&place, None, "App").await?.0, place)) }) as _
    };
    EditorAddress::start(Editor::new(Box::new(connect))).await.unwrap()
}
/// Host and path.
fn split(address: &str) -> (&str, &str) {
    let rest = address.strip_prefix("http://").unwrap();
    rest.split_at(rest.find('/').unwrap())
}

#[tokio::test(flavor = "multi_thread")]
async fn over_an_address_on_this_machine() {
    let mut w = world().await;
    fs::create_dir(w.path("project/a b&c")).unwrap();
    let folder = format!("{}/a b&c", w.project());
    let a = here(&w).await;
    let address = a.open(&folder).await.unwrap();
    assert!(address.ends_with("/a%20b%26c"), "{address}");
    let (host, path) = split(&address);
    let base = path.split_once('?').unwrap().0;
    assert_eq!((base.len(), http(host, "GET", path, &[], b"").await.0), (66, 200));

    // Nothing of ours goes there, and nothing that others made up.
    let more = [("cookie", "vscode-tkn=1; __Host-session=secret; other=2"), ("authorization", "Bearer mine"), ("x-forwarded-host", "evil"), ("connection", "x-odd"), ("x-odd", "1"), ("x-kept", "1")];
    let (status, head, body) = http(host, "POST", &format!("{base}a/b?c=/x&d=%20"), &more, &vec![7; 3 << 20]).await;
    let v = json_of(&body);
    assert_eq!((status, &v["method"], &v["uri"], &v["body"]), (200, &json!("POST"), &json!("/a/b?c=/x&d=%20"), &json!(3 << 20)));
    let got = v["headers"].as_object().unwrap();
    assert_eq!((&got["cookie"], &got["x-kept"], &got["host"]), (&json!("vscode-tkn=1"), &json!("1"), &json!(host)));
    for no in ["authorization", "x-forwarded-host", "x-odd"] {
        assert!(!got.contains_key(no), "{no}");
    }
    assert!(!body.windows(4).any(|w| w == b"twe_") && v["secret"] == false);
    // It may only have its own part of the address.
    assert!(head.contains(&format!("service-worker-allowed: {base}")) && head.contains("script-src 'self'") && !head.contains("keep-alive: timeout"), "{head}");
    let args = v["args"].to_string();
    assert!(args.contains(r#""--auth","none""#) && args.contains(r#""--socket-mode","600""#), "{args}");
    assert_eq!(http(host, "GET", &format!("{base}big"), &[], b"").await.2.len() >> 20, 30);

    // Another address, and the worker itself without a key.
    for wrong in ["/", "/x/", &format!("/{}/", "0".repeat(64))] {
        assert_eq!(http(host, "GET", wrong, &[], b"").await.0, 404);
    }
    let worker = fs::read_to_string(w.path("data/address")).unwrap();
    for key in ["", "Bearer x", &format!("Bearer {}", w.key())] {
        assert_eq!(http(&worker, "GET", "/editor/", &[("authorization", key)], b"").await.0, 401, "{key}");
    }

    // A WebSocket, which ends with the address.
    let at = format!("ws://{host}{base}ws");
    let (mut s, _) = connect_async(&at).await.unwrap();
    for m in [Message::Text("hello".into()), Message::Binary(vec![1; 5 << 20].into())] {
        s.send(m.clone()).await.unwrap();
        assert_eq!(s.next().await.unwrap().unwrap(), m);
    }

    // The worker ends, and its editor with it.
    let old = v["pid"].as_u64().unwrap() as u32;
    w.stop("-TERM").await;
    assert!(!processes(w.dir.path()).contains(&old), "it goes on without the worker");
    assert!(tokio::time::timeout(Duration::from_secs(5), s.next()).await.unwrap().is_none_or(|m| m.is_err()));
    assert_eq!(http(host, "GET", path, &[], b"").await.0, 502);
    drop(a);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(TcpStream::connect(host).await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn it_comes_back() {
    let w = world().await;
    let a = here(&w).await;
    let address = a.open(&w.project()).await.unwrap();
    let (host, path) = split(&address);
    let base = path.split_once('?').unwrap().0;
    let pid = async || json_of(&http(host, "GET", &format!("{base}x"), &[], b"").await.2)["pid"].as_u64().unwrap();
    let first = pid().await;
    // It ends by itself after a while, or crashes.
    assert!(std::process::Command::new("kill").args(["-9", &first.to_string()]).status().unwrap().success());
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_ne!(pid().await, first);
    // Two at once start only one.
    let mut b = w.app().await;
    let mut c = w.app().await;
    let q = json!({ "folder": w.project() });
    let (one, two) = tokio::join!(b.call("worker.editor.open", q.clone()), c.call("worker.editor.open", q));
    assert_ne!(one["key"], two["key"]);
    assert_eq!(http(&fs::read_to_string(w.path("data/address")).unwrap(), "GET", "/editor/x", &[("authorization", &format!("Bearer {}", one["key"].as_str().unwrap()))], b"").await.0, 200);
}

#[tokio::test(flavor = "multi_thread")]
async fn when_there_is_none() {
    let mut w = World::new(&[]);
    let file = w.path("settings.json");
    let with = |p: &str| fs::write(&file, json!({ "editor": p }).to_string()).unwrap();
    with("no-such-editor");
    w = w.with(&["--config", file.to_str().unwrap()]);
    w.start().await;
    let open = json!({ "folder": w.project() });
    // The one of the settings is wanted, so no other is taken.
    for (method, q) in [("worker.editor.open", open.clone()), ("worker.editor.prepare", json!({}))] {
        let e = w.app().await.try_call(method, q).await.unwrap_err();
        assert!(e.to_string().contains("is not installed"), "{e}");
    }
    assert!(!w.path("data/editor/program").exists());
    let mut a = w.app().await;
    assert_eq!(code(a.try_call("worker.editor.open", json!({ "folder": "/no/such" })).await), "worker.path_wrong");
    w.stop("-TERM").await;
    let broken = w.path("broken");
    fs::write(&broken, "#!/bin/sh\necho 'the editor is broken' >&2\nexit 3\n").unwrap();
    fs::set_permissions(&broken, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    with(broken.to_str().unwrap());
    w.start().await;
    let e = w.app().await.try_call("worker.editor.open", open.clone()).await.unwrap_err();
    assert!(e.to_string().contains("the editor is broken"), "{e}");
    w.stop("-TERM").await;
    with(&program());
    w = w.with(&["--config", file.to_str().unwrap(), "--no-commands"]);
    w.start().await;
    assert_eq!(code(w.app().await.try_call("worker.editor.open", open).await), "worker.commands_off");
    assert_eq!(code(w.app().await.try_call("worker.editor.prepare", json!({})).await), "worker.commands_off");
}

/// Gets 220 MB: `INSTALL_EDITOR=1 cargo test -p twodb-worker --test wire it_is_installed`
#[tokio::test(flavor = "multi_thread")]
async fn it_is_installed_when_it_is_needed() {
    if std::env::var_os("INSTALL_EDITOR").is_none() {
        return eprintln!("skipped: INSTALL_EDITOR is not set");
    }
    let w = World::started(&[]).await;
    let mut a = w.app().await;
    let start = std::time::Instant::now();
    let mut seen = vec![];
    loop {
        let r = a.call("worker.editor.prepare", json!({})).await;
        if r["ready"] == true {
            break;
        }
        let got = r["got"].as_u64().unwrap();
        assert!(got <= r["size"].as_u64().unwrap() && seen.last().is_none_or(|l| *l <= got) && start.elapsed() < Duration::from_secs(600), "{r}");
        seen.push(got);
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    eprintln!("installed after {:?}", start.elapsed());
    assert!(seen.len() > 3, "one on this machine was used");
    let e = a.call("worker.editor.open", json!({ "folder": w.project() })).await;
    let at = fs::read_to_string(w.path("data/address")).unwrap();
    let key = format!("Bearer {}", e["key"].as_str().unwrap());
    let (status, _, body) = http(&at, "GET", &format!("/editor/{}", e["query"].as_str().unwrap()), &[("authorization", &key)], b"").await;
    assert_eq!(status, 200);
    assert!(String::from_utf8_lossy(&body).contains("vscode"));
}

#[tokio::test(flavor = "multi_thread")]
async fn of_another_machine() {
    let r = Remote::with(json!({ "editor": program() })).await;
    let (place, tickets) = (r.place(), r.tickets());
    let connect = move || {
        let (place, tickets) = (place.clone(), tickets.clone());
        Box::pin(async move { Ok((open(&place, Some(Visitor { tickets, key: None, keep: false }), "Phone").await?.0, place)) }) as _
    };
    let a = EditorAddress::start(Editor::new(Box::new(connect))).await.unwrap();
    let address = a.open(&r.w.project()).await.unwrap();
    let (host, path) = split(&address);
    let base = path.split_once('?').unwrap().0;
    let v = json_of(&http(host, "POST", &format!("{base}x"), &[], &vec![1; 2 << 20]).await.2);
    assert_eq!(v["body"], 2 << 20);
    let (mut s, _) = connect_async(format!("ws://{host}{base}ws")).await.unwrap();
    s.send(Message::Text("hello".into())).await.unwrap();
    assert_eq!(s.next().await.unwrap().unwrap(), Message::Text("hello".into()));
    // The worker is signed out: nobody can come in any more, and what is open ends.
    r.w.app().await.call("worker.hub.sign_out", json!({})).await;
    assert_ne!(http(host, "GET", &format!("{base}x"), &[], b"").await.0, 200);
    let ended = tokio::time::timeout(Duration::from_secs(25), async { while let Some(Ok(_)) = s.next().await {} }).await;
    assert!(ended.is_ok(), "the editor stays open");
}

#[tokio::test(flavor = "multi_thread")]
async fn on_the_website() {
    let r = Remote::with(json!({ "editor": program() })).await;
    let id = r.row.id.to_string();
    let h = r.hub.lock().await;
    let (i, account, workspace, url, at) = (h.server.identity().clone(), h.root.account.clone(), h.root.open.to_string(), h.url.clone(), h.editor.clone());
    drop(h);
    let (host, editor) = (url.strip_prefix("http://").unwrap(), at.strip_prefix("http://").unwrap());
    let token = i.start_browser(&account).await.unwrap();
    let ask = async |token: &str, origin: &str, folder: &str| {
        let q = json!({ "workspace": workspace, "worker": id, "folder": folder }).to_string();
        let (status, _, body) = http(host, "POST", "/api/decode/editor", &[("origin", origin), ("cookie", &format!("twodb-hub={token}")), ("content-type", "application/json")], q.as_bytes()).await;
        (status, json_of(&body))
    };
    let (status, v) = ask(&token, &url, &r.w.project()).await;
    assert_eq!(status, 200, "{v}");
    let address = v["address"].as_str().unwrap();
    let path = address.strip_prefix(&at).unwrap();
    let base = path.split_once('?').unwrap().0;
    let get = async |path: &str, host: &str| http(editor, "GET", path, &[("host", host), ("cookie", &format!("twodb-hub={token}; vscode-x=1"))], b"").await;
    let (status, head, body) = get(&format!("{base}x"), editor).await;
    let v = json_of(&body);
    assert_eq!((status, &v["uri"], &v["headers"]["cookie"]), (200, &json!("/x"), &json!("vscode-x=1")));
    assert!(head.contains(&format!("frame-ancestors {url}")) && head.contains("script-src 'self'") && head.contains(&format!("service-worker-allowed: {base}")), "{head}");
    // At this address there is nothing of the hub, and at that of the hub no editor.
    for wrong in ["/", "/api/health", "/decode", "/sign-in", "/x/y"] {
        assert_eq!(get(wrong, editor).await.0, 404, "{wrong}");
    }
    assert_ne!(json_or_none(&get(&format!("{base}x"), host).await.2), Some(v));
    let mut q = format!("ws://{editor}{base}ws").into_client_request().unwrap();
    q.headers_mut().insert("origin", at.parse().unwrap());
    let (mut s, _) = connect_async(q).await.unwrap();
    s.send(Message::Text("hello".into())).await.unwrap();
    assert_eq!(s.next().await.unwrap().unwrap(), Message::Text("hello".into()));

    // The page in the editor cannot ask for another one, or for anything else of the hub.
    assert_eq!(ask(&token, &at, &r.w.project()).await.0, 403);
    assert_eq!(ask("x", &url, &r.w.project()).await.1["error"]["data"]["code"], "session.ended");
    assert_eq!(ask(&token, &url, "/no/such").await.1["error"]["data"]["code"], "worker.path_wrong");
    // A sign-in that is not fresh has to be confirmed.
    let other = i.start_browser(&account).await.unwrap();
    r.hub.lock().await.a_while_later();
    assert_eq!(ask(&other, &url, &r.w.project()).await.1["error"]["data"]["code"], "session.confirm");
    // Signed out: it ends.
    i.end_browsers(&account).await.unwrap();
    assert_eq!(get(&format!("{base}x"), editor).await.0, 404);
    let ended = tokio::time::timeout(Duration::from_secs(30), async { while let Some(Ok(_)) = s.next().await {} }).await;
    assert!(ended.is_ok(), "the editor stays open");
}
fn json_or_none(body: &[u8]) -> Option<Value> {
    serde_json::from_slice(body).ok()
}

/// `CODE_SERVER=<program> CHROMIUM=<program> cargo test -p twodb-worker --test wire real_code_server`
#[tokio::test(flavor = "multi_thread")]
async fn the_real_code_server() {
    let Ok(program) = std::env::var("CODE_SERVER") else { return eprintln!("skipped: CODE_SERVER is not set") };
    let r = Remote::with(json!({ "editor": program, "decode": { "address": "http://127.0.0.1:1", "key": "x", "model": "x" } })).await;
    fs::write(r.w.path("project/hello.txt"), "written\n").unwrap();
    let mut a = r.w.app().await;
    let e = a.call("worker.editor.open", json!({ "folder": r.w.project() })).await;
    assert_eq!(http(&fs::read_to_string(r.w.path("data/address")).unwrap(), "GET", "/editor/healthz", &[("authorization", &format!("Bearer {}", e["key"].as_str().unwrap()))], b"").await.0, 200);
    // Not ready is enough: only its folder is used.
    let s = a.call("worker.session.create", json!({ "agent": "decode", "folder": r.w.project() })).await;
    let h = r.hub.lock().await;
    let token = h.server.identity().start_browser(&h.root.account).await.unwrap();
    let url = h.url.clone();
    drop(h);
    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/wire/code_server.mjs"));
    test.env("URL_START", url).env("TOKEN", token).env("PROJECT", r.w.project()).env("FOLDER", profile.path());
    test.env("PAGE", format!("/decode/s/{}/{}/editor", r.row.id, s["id"].as_str().unwrap()));
    assert!(test.status().await.unwrap().success());
}
