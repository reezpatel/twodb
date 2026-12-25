//! Cord in a real browser with the real plugin, a real file storage (RustFS), and for calls a real LiveKit. Several people use it at
//! the same time, each in a window with cookies of its own. Needs Node.js, `CHROMIUM`, `RUSTFS` and `LIVEKIT` (the programs),
//! `axe-core` from `pnpm install`, and built `webapp/twodb-hub` and `webapp/cord`. With `PICTURES`, it writes pictures of the
//! screens there.
mod common;
mod rustfs;
use axum::{extract::Path, routing::post};
use std::sync::Arc;
use tokio::net::TcpListener;
use twodb_identity::Ticket;
use twodb_server::Server;

const SECRET: &str = "only-for-tests-0123456789-0123456789";

/// All tests share it, as the plugin has one address for all servers of a process. None without `LIVEKIT`.
/// Gives its address and its process.
async fn calls() -> Option<(String, String)> {
    static RUNNING: tokio::sync::OnceCell<Option<(tempfile::TempDir, Arc<std::process::Child>, String)>> = tokio::sync::OnceCell::const_new();
    let start = async || {
        let program = std::env::var("LIVEKIT").ok()?;
        let free = || std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let (port, tcp, folder) = (free(), free(), tempfile::tempdir().unwrap());
        let settings = format!(
            "port: {port}\nbind_addresses: [127.0.0.1]\nrtc:\n  tcp_port: {tcp}\n  udp_port: {}\n  node_ip: 127.0.0.1\n  use_external_ip: false\nkeys:\n  test: {SECRET}\n",
            free()
        );
        let file = folder.path().join("livekit.yaml");
        std::fs::write(&file, settings).unwrap();
        let log = std::fs::File::create(folder.path().join("log")).unwrap();
        // It ends with this test, also if the test is killed.
        let run = format!("\"$0\" --config \"$1\" & P=$!; echo $P > \"$1.pid\"; while kill -0 {}; do sleep 1; done; kill $P", std::process::id());
        let child = std::process::Command::new("sh").args(["-c", &run, &program]).arg(&file).stdout(log.try_clone().unwrap()).stderr(log).spawn().unwrap();
        for _ in 0..100 {
            if reqwest::get(format!("http://127.0.0.1:{port}")).await.is_ok() {
                return Some((folder, Arc::new(child), format!("ws://127.0.0.1:{port}")));
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        panic!("LiveKit does not start: {}", std::fs::read_to_string(folder.path().join("log")).unwrap());
    };
    RUNNING.get_or_init(start).await.as_ref().map(|r| (r.2.clone(), std::fs::read_to_string(r.0.path().join("livekit.yaml.pid")).unwrap().trim().into()))
}

/// Each has a server of its own.
async fn in_a_browser(script: &str) {
    let (true, Ok(program)) = (std::env::var_os("CHROMIUM").is_some(), std::env::var("RUSTFS")) else { return eprintln!("skipped: CHROMIUM or RUSTFS is not set") };
    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let url = format!("http://localhost:{port}");
    let (_storage, files) = rustfs::storage(&program, &url).await;
    let livekit = calls().await;
    let mut more = vec![("TWODB_S3_ENDPOINT", &*files), ("TWODB_S3_BUCKET", "files"), ("TWODB_S3_ACCESS_KEY", "test-access"), ("TWODB_S3_SECRET_KEY", "test-secret-key"), ("TWODB_PRIVATE_HOSTS", "127.0.0.1")];
    if let Some((l, _)) = &livekit {
        more.extend([("TWODB_LIVEKIT_URL", &**l), ("TWODB_LIVEKIT_KEY", "test"), ("TWODB_LIVEKIT_SECRET", SECRET)]);
    }
    let server = Server::new(common::settings(folder.path(), port, &more), twodb_server::plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    let (s, code) = (server.clone(), server.identity().setup_code().await.unwrap().unwrap());
    let running = tokio::spawn(async move { s.run(listener, std::future::pending()).await });

    // Somebody else, who works with a key and not in a browser. Gives the key.
    let control = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let control_port = control.local_addr().unwrap().port();
    let identity = server.identity().clone();
    let join = async move |Path(invite): Path<String>| {
        let cleo = identity.sign_in(common::login("Cleo Diaz"), Ticket::Invite(invite)).await.unwrap();
        let all: Vec<_> = identity.homes(&cleo.account).await.unwrap().iter().map(|w| w.id).collect();
        let keys = identity.add_device(&cleo.account, None, "Phone", &all).await.unwrap();
        serde_json::to_string(&keys.iter().map(|k| k.key.clone()).collect::<Vec<_>>()).unwrap()
    };
    // `STOP` and `CONT`: the server for calls does not answer, as if the network was gone, and does again.
    let process = livekit.as_ref().map(|l| l.1.clone());
    let signal = async move |Path(name): Path<String>| {
        let done = std::process::Command::new("sh").args(["-c", "kill -$0 $1", &name, process.as_ref().unwrap()]).status().unwrap();
        assert!(done.success());
    };
    let all = axum::Router::new().route("/join/{invite}", post(join)).route("/livekit/{signal}", post(signal));
    tokio::spawn(async move { axum::serve(control, all).await });

    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(format!("{}/tests/{script}", env!("CARGO_MANIFEST_DIR")))
        .env("URL_START", &url)
        .env("CONTROL", format!("http://127.0.0.1:{control_port}/"))
        .env("FOLDER", profile.path())
        .env("SETUP", code);
    if livekit.is_some() {
        test.env("CALLS", "yes");
    }
    assert!(test.status().await.unwrap().success());
    running.abort();
}

#[tokio::test(flavor = "multi_thread")]
async fn writing_and_reading() {
    in_a_browser("cord.mjs").await;
}
#[tokio::test(flavor = "multi_thread")]
async fn groups_lists_and_settings() {
    in_a_browser("cord_more.mjs").await;
}
#[tokio::test(flavor = "multi_thread")]
async fn how_it_looks() {
    in_a_browser("cord_looks.mjs").await;
}
#[tokio::test(flavor = "multi_thread")]
async fn calls_between_two() {
    in_a_browser("cord_calls.mjs").await;
}
