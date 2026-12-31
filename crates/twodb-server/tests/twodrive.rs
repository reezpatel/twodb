//! TwoDrive's production website and its live server API in a real browser.
//! Needs Node.js, `CHROMIUM` and a built `webapp/twodrive`. With `PICTURES`,
//! screenshots and a temporary upload folder are written there.
mod common;

use std::io::Write;
use tokio::net::TcpListener;
use twodb_server::Server;

#[tokio::test(flavor = "multi_thread")]
async fn drives_shares_uploads_and_phone_navigation() {
    if std::env::var_os("CHROMIUM").is_none() {
        return eprintln!("skipped: CHROMIUM is not set");
    }
    let folder = tempfile::tempdir().unwrap();
    let site = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../webapp/twodrive/dist/index.html");
    assert!(site.is_file(), "build webapp/twodrive before this live browser test");
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    // A real S3 upload/download is part of this flow, not a mocked host.
    let storage_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let storage_port = storage_listener.local_addr().unwrap().port();
    drop(storage_listener);
    let storage_folder = tempfile::tempdir().unwrap();
    let storage_program = std::env::var("RUSTFS").unwrap_or_else(|_| "rustfs".into());
    let mut storage = match std::process::Command::new(&storage_program)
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
        .env("RUSTFS_CORS_ALLOWED_ORIGINS", format!("http://localhost:{port}"))
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
    {
        Ok(process) => process,
        Err(error) => {
            assert!(std::env::var("RUSTFS").is_err(), "{storage_program}: {error}");
            return eprintln!("skipped: RUSTFS or rustfs in PATH is required for TwoDrive's upload flow");
        }
    };
    let endpoint = format!("http://127.0.0.1:{storage_port}");
    let bucket = rusty_s3::Bucket::new(endpoint.parse().unwrap(), rusty_s3::UrlStyle::Path, "twodrive-browser", "us-east-1").unwrap();
    let credentials = rusty_s3::Credentials::new("test-access", "test-secret-key");
    for attempt in 0.. {
        use rusty_s3::S3Action;
        let url = bucket.create_bucket(&credentials).sign(std::time::Duration::from_secs(60));
        match reqwest::Client::new().put(url).send().await {
            Ok(reply) if reply.status().is_success() => break,
            reply => assert!(attempt < 150, "RustFS does not start: {reply:?}"),
        }
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    }
    let settings = common::settings(
        folder.path(),
        port,
        &[
            ("ALLOW_REGISTRATION", "false"),
            ("TWODB_S3_ENDPOINT", &endpoint),
            ("TWODB_S3_PUBLIC_ENDPOINT", &format!("http://localhost:{storage_port}")),
            ("TWODB_S3_BUCKET", "twodrive-browser"),
            ("TWODB_S3_ACCESS_KEY", "test-access"),
            ("TWODB_S3_SECRET_KEY", "test-secret-key"),
        ],
    );
    let server = Server::new(settings, twodb_server::plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    let (s, code) = (server.clone(), server.identity().setup_code().await.unwrap().unwrap());
    let running = tokio::spawn(async move { s.run(listener, std::future::pending()).await });

    let upload = tempfile::tempdir().unwrap();
    let mut file = std::fs::File::create(upload.path().join("Project notes.txt")).unwrap();
    file.write_all(b"TwoDrive browser QA\n\nA real upload through the redesigned production UI.\n").unwrap();
    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/twodrive.mjs"))
        .env("URL_START", format!("http://localhost:{port}"))
        .env("FOLDER", profile.path())
        .env("SETUP", code)
        .env("UPLOAD", upload.path());
    let passed = test.status().await.unwrap().success();
    let _ = storage.kill();
    let _ = storage.wait();
    assert!(passed);
    running.abort();
}
