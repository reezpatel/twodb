//! The hub in a real browser. Needs Node.js, `CHROMIUM` with the path of the browser, and a built
//! `webapp/twodb-hub`. With `PICTURES`, it writes pictures of the pages to that folder.
mod common;
use common::settings;
use sha2::{Digest, Sha256};
use tokio::net::TcpListener;
use twodb_server::Server;

#[tokio::test(flavor = "multi_thread")]
async fn the_hub_in_a_browser() {
    if std::env::var_os("CHROMIUM").is_none() {
        return eprintln!("skipped: CHROMIUM is not set");
    }
    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let settings = settings(folder.path(), port, &[("ALLOW_REGISTRATION", "false"), ("TWODB_PRIVATE_HOSTS", "127.0.0.1")]);
    // The real browser covers an installed file store, so TwoDrive is present too.
    let server = Server::new(settings, |k| twodb_server::plugins(common::plugins(k)).files(twodb_sdk_test::MemoryFiles::default()))
        .await
        .unwrap_or_else(|e| panic!("{e:?}"));
    let (s, code) = (server.clone(), server.identity().setup_code().await.unwrap().unwrap());
    let running = tokio::spawn(async move { s.run(listener, std::future::pending()).await });
    // Without it, browsers that know the app that used the domain before keep showing that app.
    let worker = reqwest::get(format!("http://127.0.0.1:{port}/sw.js")).await.unwrap();
    assert!(worker.headers()["content-type"].to_str().unwrap().starts_with("text/javascript"));
    assert_eq!(worker.headers()["cache-control"], "no-cache");
    assert!(worker.text().await.unwrap().contains("registration.unregister()"));

    // The test asks for these when time should pass, or a device wants to sign in.
    let (i, control) = (server.identity().clone(), TcpListener::bind("127.0.0.1:0").await.unwrap());
    let control_port = control.local_addr().unwrap().port();
    let helper = axum::Router::new()
        .route(
            "/later",
            axum::routing::post({
                let i = i.clone();
                async move || i.move_time(std::time::Duration::from_secs(11 * 60))
            }),
        )
        .route("/pair", axum::routing::post(async move || i.start_pairing("Tablet").code));
    tokio::spawn(async move { axum::serve(control, helper).await });

    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/hub.mjs"))
        .env("URL_START", format!("http://localhost:{port}"))
        .env("CONTROL", format!("http://127.0.0.1:{control_port}"))
        .env("CHALLENGE", challenge("x"))
        .env("MODELS", models().await)
        .env("FOLDER", profile.path())
        .env("SETUP", code);
    assert!(test.status().await.unwrap().success());
    running.abort();
}

/// base64url of the hash, as apps send it.
fn challenge(verifier: &str) -> String {
    const LETTERS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let bits: String = Sha256::digest(verifier).iter().map(|b| format!("{b:08b}")).collect();
    bits.as_bytes()
        .chunks(6)
        .map(|c| LETTERS[usize::from_str_radix(&format!("{:0<6}", std::str::from_utf8(c).unwrap()), 2).unwrap()] as char)
        .collect()
}

/// A server with models, for TwoRouter.
async fn models() -> String {
    use axum::{
        Json,
        body::Bytes,
        http::{HeaderMap, StatusCode},
        response::IntoResponse,
        routing::{get, post},
    };
    use futures_util::StreamExt;
    use serde_json::{Value, json};
    let chat = async |h: HeaderMap, Json(v): Json<Value>| {
        if h.get("authorization").is_none_or(|k| k != "Bearer good") {
            return (StatusCode::UNAUTHORIZED, Json(json!({ "error": { "message": "Bad key" } }))).into_response();
        }
        let said = v["messages"].as_array().unwrap().last().unwrap()["content"].as_str().unwrap().to_string();
        let words = if said == "count" { 1000 } else { 1 };
        let piece = |v: Value| Ok::<_, std::io::Error>(Bytes::from(format!("data: {v}\n\n")));
        let first = futures_util::stream::iter([piece(json!({ "choices": [{ "delta": { "reasoning_content": "Let me see" } }] }))]);
        let all = futures_util::stream::iter(0..words).then(move |n| {
            let p = piece(json!({ "choices": [{ "delta": { "content": if words == 1 { format!("You said <i>{said}</i>") } else { format!("{n} ") } } }] }));
            async { tokio::time::sleep(std::time::Duration::from_millis(20)).await; p }
        });
        let end = futures_util::stream::iter([piece(
            json!({ "choices": [{ "delta": {}, "finish_reason": "stop" }], "usage": { "prompt_tokens": 1200, "completion_tokens": 34 } }),
        )]);
        ([("content-type", "text/event-stream")], axum::body::Body::from_stream(first.chain(all).chain(end))).into_response()
    };
    let list = async || {
        Json(
            json!({ "data": (0..120).map(|n| json!({ "id": format!("model-{n:03}"), "context_length": 128000, "pricing": { "prompt": "0.000003", "completion": "0.000015" } })).collect::<Vec<_>>() }),
        )
    };
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v1", l.local_addr().unwrap());
    tokio::spawn(async move {
        axum::serve(l, axum::Router::new().route("/v1/models", get(list)).route("/v1/chat/completions", post(chat))).await
    });
    url
}
