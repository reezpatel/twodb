//! Tacktick in a real browser with the real plugin and a real file storage (RustFS). Needs Node.js, `CHROMIUM` and `RUSTFS`,
//! `axe-core` from `pnpm install`, and built `webapp/twodb-hub` and `webapp/tacktick`. With `PICTURES`, it writes pictures of
//! the screens there.
mod common;
mod rustfs;
use axum::{extract::Path, routing::post};
use tokio::net::TcpListener;
use twodb_identity::Ticket;
use twodb_server::Server;

/// Each has a server of its own.
async fn in_a_browser(script: &str) {
    let (true, Ok(program)) = (std::env::var_os("CHROMIUM").is_some(), std::env::var("RUSTFS")) else { return eprintln!("skipped: CHROMIUM or RUSTFS is not set") };
    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let url = format!("http://localhost:{port}");
    let (_storage, files) = rustfs::storage(&program, &url).await;
    let more = [("TWODB_S3_ENDPOINT", &*files), ("TWODB_S3_BUCKET", "files"), ("TWODB_S3_ACCESS_KEY", "test-access"), ("TWODB_S3_SECRET_KEY", "test-secret-key"), ("TWODB_PRIVATE_HOSTS", "127.0.0.1")];
    let server = Server::new(common::settings(folder.path(), port, &more), twodb_server::plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    let (s, code) = (server.clone(), server.identity().setup_code().await.unwrap().unwrap());
    let running = tokio::spawn(async move { s.run(listener, std::future::pending()).await });

    // Somebody else, who works with a key and not in this browser. Gives the key.
    let control = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let control_port = control.local_addr().unwrap().port();
    let identity = server.identity().clone();
    let join = async move |Path(invite): Path<String>| {
        let ben = identity.sign_in(common::login("Ben Okri"), Ticket::Invite(invite)).await.unwrap();
        let all: Vec<_> = identity.homes(&ben.account).await.unwrap().iter().map(|w| w.id).collect();
        let keys = identity.add_device(&ben.account, None, "Phone", &all).await.unwrap();
        serde_json::to_string(&keys.iter().map(|k| k.key.clone()).collect::<Vec<_>>()).unwrap()
    };
    tokio::spawn(async move { axum::serve(control, axum::Router::new().route("/join/{invite}", post(join))).await });

    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(format!("{}/tests/{script}", env!("CARGO_MANIFEST_DIR")))
        .env("URL_START", &url)
        .env("CONTROL", format!("http://127.0.0.1:{control_port}/"))
        .env("FOLDER", profile.path())
        .env("SETUP", code);
    assert!(test.status().await.unwrap().success());
    running.abort();
}

#[tokio::test(flavor = "multi_thread")]
async fn boards_and_tickets() {
    in_a_browser("tacktick.mjs").await;
}
#[tokio::test(flavor = "multi_thread")]
async fn habits_notices_and_settings() {
    in_a_browser("tacktick_more.mjs").await;
}
#[tokio::test(flavor = "multi_thread")]
async fn how_it_looks() {
    in_a_browser("tacktick_looks.mjs").await;
}
