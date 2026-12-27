//! Membrain in a real browser with the real plugin, a real file storage (RustFS), and a model that follows a script. Needs Node.js,
//! `CHROMIUM` and `RUSTFS` (the program), `axe-core` from `pnpm install`, and built `webapp/twodb-hub` and `webapp/membrain`. With
//! `PICTURES`, it writes pictures of the screens there.
mod common;
#[path = "../../../plugins/membrain/server/tests/plugin/model.rs"]
#[allow(dead_code)]
mod model;
mod rustfs;
use axum::{Json, routing::post};
use tokio::net::TcpListener;
use twodb_server::Server;

#[tokio::test(flavor = "multi_thread")]
async fn an_assistant_in_a_browser() {
    let (true, Ok(program)) = (std::env::var_os("CHROMIUM").is_some(), std::env::var("RUSTFS")) else { return eprintln!("skipped: CHROMIUM or RUSTFS is not set") };
    std::sync::LazyLock::force(&model::FAKE);
    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let url = format!("http://localhost:{port}");
    let (_storage, files) = rustfs::storage(&program, &url).await;
    let more = [("TWODB_S3_ENDPOINT", &*files), ("TWODB_S3_BUCKET", "files"), ("TWODB_S3_ACCESS_KEY", "test-access"), ("TWODB_S3_SECRET_KEY", "test-secret-key"), ("TWODB_PRIVATE_HOSTS", "127.0.0.1")];
    let server = Server::new(common::settings(folder.path(), port, &more), twodb_server::plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    let (s, code) = (server.clone(), server.identity().setup_code().await.unwrap().unwrap());
    let running = tokio::spawn(async move { s.run(listener, std::future::pending()).await });

    // What the model does at a sentence.
    let control = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let control_port = control.local_addr().unwrap().port();
    let script = async |Json((sentence, script)): Json<(String, String)>| {
        model::SCRIPTS.lock().unwrap().insert(sentence, script);
    };
    tokio::spawn(async move { axum::serve(control, axum::Router::new().route("/script", post(script))).await });

    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/membrain.mjs")).env("URL_START", &url).env("CONTROL", format!("http://127.0.0.1:{control_port}/")).env("FOLDER", profile.path()).env("SETUP", code);
    assert!(test.status().await.unwrap().success());
    running.abort();
}
