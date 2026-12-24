//! A real file storage (RustFS) for tests in a browser.
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use std::{process::{Child, Command, Stdio}, time::Duration};

pub struct Storage(Child, #[allow(dead_code)] tempfile::TempDir);
impl Drop for Storage {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
/// With an empty bucket that this website may use.
pub async fn storage(program: &str, website: &str) -> (Storage, String) {
    let (folder, port) = (tempfile::tempdir().unwrap(), std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port());
    let child = Command::new(program)
        .args(["server", "--address", &format!("127.0.0.1:{port}"), "--access-key", "test-access", "--secret-key", "test-secret-key"])
        .arg(folder.path())
        .env("RUSTFS_CONSOLE_ENABLE", "false")
        .env("RUSTFS_CORS_ALLOWED_ORIGINS", website)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap_or_else(|e| panic!("{program}: {e}"));
    let (storage, url) = (Storage(child, folder), format!("http://127.0.0.1:{port}"));
    let bucket = Bucket::new(url.parse().unwrap(), UrlStyle::Path, "files", "us-east-1").unwrap();
    let credentials = Credentials::new("test-access", "test-secret-key");
    for i in 0.. {
        match reqwest::Client::new().put(bucket.create_bucket(&credentials).sign(Duration::from_secs(60))).send().await {
            Ok(r) if r.status().is_success() => break,
            r => assert!(i < 150, "rustfs does not start: {r:?}"),
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    (storage, url)
}
