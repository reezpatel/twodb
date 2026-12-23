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
    let settings = settings(folder.path(), port, &[("ALLOW_REGISTRATION", "false")]);
    let server = Server::new(settings, common::plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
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
        .route("/later", axum::routing::post({
            let i = i.clone();
            async move || i.move_time(std::time::Duration::from_secs(11 * 60))
        }))
        .route("/pair", axum::routing::post(async move || i.start_pairing("Tablet").code));
    tokio::spawn(async move { axum::serve(control, helper).await });

    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/hub.mjs"))
        .env("URL_START", format!("http://localhost:{port}"))
        .env("CONTROL", format!("http://127.0.0.1:{control_port}"))
        .env("CHALLENGE", challenge("x"))
        .env("FOLDER", profile.path())
        .env("SETUP", code);
    assert!(test.status().await.unwrap().success());
    running.abort();
}

/// base64url of the hash, as apps send it.
fn challenge(verifier: &str) -> String {
    const LETTERS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let bits: String = Sha256::digest(verifier).iter().map(|b| format!("{b:08b}")).collect();
    bits.as_bytes().chunks(6).map(|c| LETTERS[usize::from_str_radix(&format!("{:0<6}", std::str::from_utf8(c).unwrap()), 2).unwrap()] as char).collect()
}
