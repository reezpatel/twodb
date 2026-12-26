//! Layers in a real browser with the real plugin: two people look while an agent draws. Needs Node.js, `CHROMIUM` (the
//! program), `axe-core` from `pnpm install`, and built `webapp/twodb-hub` and `webapp/layers`. With `PICTURES`, it writes
//! pictures of the screens there.
mod common;
use tokio::net::TcpListener;
use twodb_server::Server;

/// Each has a server of its own.
async fn in_a_browser(script: &str) {
    if std::env::var_os("CHROMIUM").is_none() {
        return eprintln!("skipped: CHROMIUM is not set");
    }
    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = Server::new(common::settings(folder.path(), port, &[]), twodb_server::plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    let (s, code) = (server.clone(), server.identity().setup_code().await.unwrap().unwrap());
    let running = tokio::spawn(async move { s.run(listener, std::future::pending()).await });

    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(format!("{}/tests/{script}", env!("CARGO_MANIFEST_DIR")))
        .env("URL_START", format!("http://localhost:{port}"))
        .env("FOLDER", profile.path())
        .env("SETUP", code);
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

