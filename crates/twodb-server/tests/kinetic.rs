//! Kinetic in a real browser with the real plugin. Needs Node.js and `CHROMIUM`, `axe-core` from `pnpm install`, and built
//! `webapp/twodb-hub` and `webapp/kinetic`. With `PICTURES`, it writes pictures of the screens there.
mod common;
use tokio::net::TcpListener;
use twodb_server::Server;

#[tokio::test(flavor = "multi_thread")]
async fn workflows_in_a_browser() {
    if std::env::var_os("CHROMIUM").is_none() {
        return eprintln!("skipped: CHROMIUM is not set");
    }
    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let url = format!("http://localhost:{port}");
    let settings = common::settings(folder.path(), port, &[("TWODB_PRIVATE_HOSTS", "127.0.0.1")]);
    let server = Server::new(settings, |k| twodb_server::plugins(k).files(twodb_sdk_test::MemoryFiles::default())).await.unwrap_or_else(|e| panic!("{e:?}"));
    let (s, code) = (server.clone(), server.identity().setup_code().await.unwrap().unwrap());
    let running = tokio::spawn(async move { s.run(listener, std::future::pending()).await });

    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/kinetic.mjs")).env("URL_START", &url).env("CONTROL", &url).env("FOLDER", profile.path()).env("SETUP", code);
    assert!(test.status().await.unwrap().success());
    running.abort();
}
