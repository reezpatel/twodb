//! The code behind the window, `webapp/agent-chat`, with a real server. Needs Node 22.18 or later, and `pnpm install`.
mod common;
use common::*;
use std::collections::HashMap;
use twodb_identity::{Login, Ticket};
use twodb_sdk::Id;
use twodb_server::{Server, Settings, typescript};

#[tokio::test(flavor = "multi_thread")]
async fn the_window_and_the_server() {
    let script = concat!(env!("CARGO_MANIFEST_DIR"), "/../../webapp/agent-chat/test/plugin.ts");
    if !std::path::Path::new(script).parent().unwrap().join("../node_modules").exists() {
        return eprintln!("skipped: pnpm install was not run");
    }
    // Before the server sets the real providers.
    std::sync::LazyLock::force(&FAKE);
    let folder = tempfile::tempdir().unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://localhost:{}", listener.local_addr().unwrap().port());
    let all: HashMap<_, _> = [("TWODB_DATA_DIR", folder.path().to_str().unwrap()), ("TWODB_PUBLIC_URL", &url), ("TWODB_MASTER_KEY", &"ab".repeat(32))].map(|(k, v)| (k.to_string(), v.to_string())).into();
    let server = Server::new(Settings::read(|n| all.get(n).cloned()).unwrap(), plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    let i = server.identity();
    let login = Login { provider: "test".into(), subject: "asha".into(), name: "Asha".into(), verified_email: None, passkey: None };
    let root = i.sign_in(login, Ticket::Setup(i.setup_code().await.unwrap().unwrap())).await.unwrap();
    let key = i.add_device(&root.account, None, "Mac", &[root.open]).await.unwrap().remove(0).key;
    let app = App { kernel: server.kernel().clone(), workspace: root.open, user: root.account.user() };
    app.connect().await;
    typescript::write(&folder.path().join("types"), &plugins(twodb_kernel::Kernel::server()).contracts()).unwrap();
    std::fs::write(folder.path().join("package.json"), r#"{ "type": "module" }"#).unwrap();
    let s = server.clone();
    tokio::spawn(async move { s.run(listener, std::future::pending()).await });
    let mut node = tokio::process::Command::new("node");
    node.arg(script).arg(folder.path().join("types/client.ts")).args([&url, &key, &Id::<agent_api::Chat>::new().to_string()]).kill_on_drop(true);
    let out = tokio::time::timeout(std::time::Duration::from_secs(60), node.output()).await.expect("the script ends").unwrap();
    assert!(out.status.success() && String::from_utf8_lossy(&out.stdout).contains("all fine"), "{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
}
