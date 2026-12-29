//! A disposable real server for Fincal's real-hub Chromium test.
//!
//! Run from the repository root. It prints one JSON line containing the loopback API URL,
//! workspace, user, and short-lived test browser cookie. No production state is read.
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use std::{
    collections::HashMap,
    process::{Command, Stdio},
    time::Duration,
};
use tokio::{net::TcpListener, sync::oneshot};
use twodb_identity::{Login, Ticket};

#[tokio::main]
async fn main() {
    let folder = tempfile::tempdir().unwrap();
    let public_url = std::env::var("FINCAL_BROWSER_PUBLIC_URL").expect("the browser harness supplies its origin");
    let storage_folder = tempfile::tempdir().unwrap();
    let storage_port = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port();
    let storage_endpoint = format!("http://127.0.0.1:{storage_port}");
    let program = std::env::var("RUSTFS").unwrap_or("rustfs".into());
    let _storage = Storage(
        Command::new(program)
            .args([
                "server",
                "--address",
                &format!("127.0.0.1:{storage_port}"),
                "--access-key",
                "test-access",
                "--secret-key",
                "test-secret-key",
            ])
            .arg(storage_folder.path())
            .env("RUSTFS_CONSOLE_ENABLE", "false")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("RustFS is needed for the real browser file tests"),
    );
    let bucket = Bucket::new(storage_endpoint.parse().unwrap(), UrlStyle::Path, "files", "us-east-1").unwrap();
    let credentials = Credentials::new("test-access", "test-secret-key");
    let create = bucket.create_bucket(&credentials).sign(Duration::from_secs(60));
    let cors = format!(
        r#"<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><CORSRule><AllowedOrigin>{public_url}</AllowedOrigin><AllowedMethod>PUT</AllowedMethod><AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedHeader>*</AllowedHeader><MaxAgeSeconds>600</MaxAgeSeconds></CORSRule></CORSConfiguration>"#
    );
    let mut set_cors = bucket.create_bucket(&credentials);
    set_cors.query_mut().insert("cors", "");
    set_cors.headers_mut().insert("content-md5", base64::Engine::encode(&base64::engine::general_purpose::STANDARD, md5::compute(&cors).0));
    let cors_url = set_cors.sign(Duration::from_secs(60));
    for attempt in 0.. {
        match reqwest::Client::new().put(create.clone()).send().await {
            Ok(reply) if reply.status().is_success() => break,
            _ if attempt < 150 => tokio::time::sleep(Duration::from_millis(100)).await,
            result => panic!("RustFS did not start: {result:?}"),
        }
    }
    let cors_response = reqwest::Client::new()
        .put(cors_url)
        .header("content-type", "application/xml")
        .header("content-md5", base64::Engine::encode(&base64::engine::general_purpose::STANDARD, md5::compute(&cors).0))
        .body(cors)
        .send()
        .await
        .unwrap();
    assert!(cors_response.status().is_success(), "test bucket CORS: {}", cors_response.text().await.unwrap());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let url = format!("http://localhost:{port}");
    let values = HashMap::from([
        ("TWODB_DATA_DIR", folder.path().to_string_lossy().into_owned()),
        ("TWODB_PUBLIC_URL", public_url.clone()),
        ("TWODB_MASTER_KEY", "ab".repeat(32)),
        ("ALLOW_REGISTRATION", "true".into()),
        ("TWODB_S3_ENDPOINT", storage_endpoint.clone()),
        ("TWODB_S3_PUBLIC_ENDPOINT", storage_endpoint.replacen("127.0.0.1", "localhost", 1)),
        ("TWODB_S3_BUCKET", "files".into()),
        ("TWODB_S3_ACCESS_KEY", "test-access".into()),
        ("TWODB_S3_SECRET_KEY", "test-secret-key".into()),
    ]);
    let settings = twodb_server::Settings::read(|name| values.get(name).cloned()).unwrap();
    let server = twodb_server::Server::new(settings, |k| k.plugin::<fincal::Fincal>()).await.unwrap();
    let identity = server.identity();
    let account = identity
        .sign_in(
            Login {
                provider: "fincal-browser-test".into(),
                subject: "test-user".into(),
                name: "Test User".into(),
                verified_email: None,
                passkey: None,
            },
            Ticket::Setup(identity.setup_code().await.unwrap().unwrap()),
        )
        .await
        .unwrap();
    let browser = identity.start_browser(&account.account).await.unwrap();
    println!(
        "{}",
        serde_json::json!({ "url": url, "public_url": public_url, "workspace": account.open, "user": account.account.user(), "cookie": format!("twodb-hub={browser}") })
    );
    let (stop, stopped) = oneshot::channel::<()>();
    let running = server.clone();
    let task = tokio::spawn(async move { running.run(listener, async { drop(stopped.await) }).await.unwrap() });
    // stdin closes when the browser harness is done. All rows stay in this temporary folder.
    let mut input = String::new();
    let _ = std::io::stdin().read_line(&mut input);
    let _ = stop.send(());
    let _ = task.await;
}

/// Also runs on an early return or panic, so a failed browser test cannot leak a public test S3 server.
struct Storage(std::process::Child);
impl Drop for Storage {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
