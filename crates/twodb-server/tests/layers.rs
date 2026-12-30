//! Layers in a real browser with the real plugin: two people look while an agent draws. Needs Node.js, `CHROMIUM` (the
//! program), `axe-core` from `pnpm install`, and built `webapp/twodb-hub` and `webapp/layers`. With `PICTURES`, it writes
//! pictures of the screens there.
mod common;
#[path = "../../../plugins/membrain/server/tests/plugin/model.rs"]
#[allow(dead_code)]
mod model;
use axum::{Json, routing::post};
use tokio::net::TcpListener;
use twodb_server::Server;

/// Each has a server of its own.
async fn in_a_browser(script: &str) {
    run(script, &[], &[]).await
}
async fn run(script: &str, more: &[(&str, &str)], env: &[(&str, String)]) {
    if std::env::var_os("CHROMIUM").is_none() {
        return eprintln!("skipped: CHROMIUM is not set");
    }
    // It can only be set before the first server of this program starts.
    std::sync::LazyLock::force(&model::FAKE);
    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = Server::new(common::settings(folder.path(), port, more), twodb_server::plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    let (s, code) = (server.clone(), server.identity().setup_code().await.unwrap().unwrap());
    let running = tokio::spawn(async move { s.run(listener, std::future::pending()).await });

    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(format!("{}/tests/{script}", env!("CARGO_MANIFEST_DIR")))
        .env("URL_START", format!("http://localhost:{port}"))
        .env("FOLDER", profile.path())
        .env("SETUP", code)
        .envs(env.iter().cloned());
    assert!(test.status().await.unwrap().success());
    running.abort();
}

/// Boards, comments, changes with undo, moving, and two people at once.
#[tokio::test(flavor = "multi_thread")]
async fn on_a_board() {
    in_a_browser("layers.mjs").await;
}
/// Somebody without an account, and all kinds of files.
#[tokio::test(flavor = "multi_thread")]
async fn guests_and_files() {
    in_a_browser("layers_guests.mjs").await;
}
/// Wide and as on a phone, light and dark, and every type of diagram.
#[tokio::test(flavor = "multi_thread")]
async fn how_it_looks() {
    in_a_browser("layers_looks.mjs").await;
}

/// The agent of a board, with a model that follows a script.
#[tokio::test(flavor = "multi_thread")]
async fn with_the_agent() {
    let control = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = control.local_addr().unwrap().port();
    let script = async |Json((sentence, script)): Json<(String, String)>| {
        model::SCRIPTS.lock().unwrap().insert(sentence, script);
    };
    tokio::spawn(async move { axum::serve(control, axum::Router::new().route("/script", post(script))).await });
    run("layers_chat.mjs", &[("TWODB_PRIVATE_HOSTS", "127.0.0.1")], &[("CONTROL", format!("http://127.0.0.1:{port}/"))]).await;
}
