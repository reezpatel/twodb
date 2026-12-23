//! Against a real S3 server. Needs `rustfs` in PATH, or its path in `RUSTFS`; without it, the test
//! is skipped and says so.
use std::{net::TcpListener, process::{Child, Command, Stdio}, time::Duration};
use reqwest::{Client, StatusCode};
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use twodb_files::{S3, S3Config};
use twodb_sdk::{UploadLink, runtime::Storage};

struct Server(Child, #[allow(dead_code)] tempfile::TempDir);
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

async fn start() -> Option<(Server, S3)> {
    let program = std::env::var("RUSTFS").unwrap_or("rustfs".into());
    let folder = tempfile::tempdir().unwrap();
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let child = Command::new(&program)
        .args(["server", "--address", &format!("127.0.0.1:{port}"), "--access-key", "test-access", "--secret-key", "test-secret-key"])
        .arg(folder.path())
        .env("RUSTFS_CONSOLE_ENABLE", "false")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    let server = match child {
        Ok(c) => Server(c, folder),
        Err(e) => {
            assert!(std::env::var("RUSTFS").is_err(), "{program}: {e}");
            eprintln!("SKIPPED: there is no rustfs");
            return None;
        }
    };
    let endpoint = format!("http://127.0.0.1:{port}");
    let bucket = Bucket::new(endpoint.parse().unwrap(), UrlStyle::Path, "files", "us-east-1").unwrap();
    let credentials = Credentials::new("test-access", "test-secret-key");
    for i in 0.. {
        let url = bucket.create_bucket(&credentials).sign(Duration::from_secs(60));
        match Client::new().put(url).send().await {
            Ok(r) if r.status().is_success() => break,
            r => assert!(i < 150, "rustfs does not start: {r:?}"),
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    let config = |bucket: &str| S3Config {
        endpoint: endpoint.clone(),
        public_endpoint: Some(format!("http://localhost:{port}")),
        bucket: bucket.into(),
        region: "us-east-1".into(),
        access_key: "test-access".into(),
        secret_key: "test-secret-key".into(),
    };
    assert!(S3::new(config("missing")).unwrap().check().await.is_err());
    let s3 = S3::new(config("files")).unwrap();
    s3.check().await.unwrap();
    Some((server, s3))
}

async fn upload(link: &UploadLink, bytes: &'static [u8]) -> StatusCode {
    let mut r = Client::new().put(&link.url).body(bytes);
    for (name, value) in &link.headers {
        if name != "content-length" {
            r = r.header(name, value);
        }
    }
    r.send().await.unwrap().status()
}

#[tokio::test]
async fn files_in_a_real_s3_server() {
    let Some((_server, s3)) = start().await else { return };
    // Through the public address, with the announced size only, and only once.
    let link = s3.upload_link("w/p/a", 5, 60).unwrap();
    assert!(link.url.starts_with("http://localhost:"));
    assert_eq!(s3.size("w/p/a").await, Ok(None));
    assert_eq!(upload(&link, b"too long").await, StatusCode::FORBIDDEN);
    assert_eq!(s3.size("w/p/a").await, Ok(None));
    assert_eq!(upload(&link, b"hello").await, StatusCode::OK);
    assert_eq!(s3.size("w/p/a").await, Ok(Some(5)));
    assert_eq!(upload(&link, b"HELLO").await, StatusCode::PRECONDITION_FAILED);
    let mut without = link.clone();
    without.headers.retain(|h| h.0 == "content-length");
    assert_eq!(upload(&without, b"HELLO").await, StatusCode::FORBIDDEN);
    assert_eq!(s3.get("w/p/a").await.unwrap(), b"hello");

    let link = s3.download_link("w/p/a", "Übersicht \"1\"\r\n.html", "text/html", 60).unwrap();
    let r = reqwest::get(&link).await.unwrap();
    assert_eq!(r.headers()["content-type"], "text/html");
    assert_eq!(r.headers()["content-disposition"], "attachment; filename*=UTF-8''%C3%9Cbersicht%20%221%22%0D%0A.html");
    assert_eq!(r.bytes().await.unwrap(), "hello");
    assert_eq!(reqwest::get(link.replace("/a?", "/b?")).await.unwrap().status(), StatusCode::FORBIDDEN);
    let short = s3.download_link("w/p/a", "a", "text/plain", 1).unwrap();
    tokio::time::sleep(Duration::from_millis(2500)).await;
    assert_eq!(reqwest::get(short).await.unwrap().status(), StatusCode::FORBIDDEN);

    s3.put("w/p/b", vec![7; 3]).await.unwrap();
    s3.put("w2/p/c", vec![]).await.unwrap();
    assert_eq!(s3.size("w2/p/c").await, Ok(Some(0)));
    assert_eq!(s3.list("w/").await.unwrap(), ["w/p/a", "w/p/b"]);
    s3.delete("w/p/a").await.unwrap();
    s3.delete("w/p/a").await.unwrap();
    assert_eq!(s3.list("w/").await.unwrap(), ["w/p/b"]);
    let e = s3.get("w/p/a").await.unwrap_err();
    assert_eq!((&*e.code, &*e.message), ("internal", "Something went wrong."));
    assert!(!e.detail.unwrap().contains("X-Amz"), "links do not get into the log");
}

#[tokio::test]
async fn a_server_that_is_not_there() {
    let s3 = S3::new(S3Config {
        endpoint: "http://127.0.0.1:1".into(),
        public_endpoint: None,
        bucket: "files".into(),
        region: "us-east-1".into(),
        access_key: "a".into(),
        secret_key: "needle".into(),
    })
    .unwrap();
    let e = s3.check().await.unwrap_err().detail.unwrap();
    assert!(!e.contains("X-Amz") && !e.contains("needle"), "{e}");
}
