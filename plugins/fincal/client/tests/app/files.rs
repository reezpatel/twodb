//! Files on transactions, with a real S3 server. Needs `rustfs` in PATH, or its path in `RUSTFS`; otherwise skipped.
use crate::common::*;
use fincal_api::*;
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use std::{
    io::Read,
    process::{Child, Command, Stdio},
    time::Duration,
};
use twodb_client::FileVersion;
use twodb_contract::Id;

pub struct Storage {
    child: Child,
    _folder: tempfile::TempDir,
}
impl Drop for Storage {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
pub async fn storage() -> Option<(Storage, Running)> {
    let program = std::env::var("RUSTFS").unwrap_or("rustfs".into());
    let folder = tempfile::tempdir().unwrap();
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let child = Command::new(&program)
        .args(["server", "--address", &format!("127.0.0.1:{port}"), "--access-key", "test-access", "--secret-key", "test-secret-key"])
        .arg(folder.path())
        .env("RUSTFS_CONSOLE_ENABLE", "false")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    let child = match child {
        Ok(c) => c,
        Err(e) => {
            assert!(std::env::var("RUSTFS").is_err(), "{program}: {e}");
            eprintln!("SKIPPED: there is no rustfs");
            return None;
        }
    };
    let storage = Storage { child, _folder: folder };
    let endpoint = format!("http://127.0.0.1:{port}");
    let bucket = Bucket::new(endpoint.parse().unwrap(), UrlStyle::Path, "files", "us-east-1").unwrap();
    let credentials = Credentials::new("test-access", "test-secret-key");
    for i in 0.. {
        match reqwest::Client::new().put(bucket.create_bucket(&credentials).sign(Duration::from_secs(60))).send().await {
            Ok(r) if r.status().is_success() => break,
            r => assert!(i < 600, "rustfs does not start: {r:?}"),
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    let settings = [
        ("TWODB_S3_ENDPOINT", &*endpoint),
        ("TWODB_S3_PUBLIC_ENDPOINT", &*endpoint),
        ("TWODB_S3_BUCKET", "files"),
        ("TWODB_S3_ACCESS_KEY", "test-access"),
        ("TWODB_S3_SECRET_KEY", "test-secret-key"),
    ];
    let s = start_with(&settings).await;
    Some((storage, s))
}

/// The native store adds a durable encrypted file and its row in one local transaction.
#[allow(dead_code)]
#[allow(dead_code)]
pub fn attach_offline(device: &Device, transaction: Id<TransactionRow>, id: Id<TransactionFileRow>, bytes: &[u8]) -> TransactionFileRow {
    let workspace = device.workspace();
    let file = workspace.add_file(bytes, "text/plain").unwrap();
    let row = TransactionFileRow {
        transaction_id: transaction,
        id,
        name: "receipt.txt".into(),
        kind: "text/plain".into(),
        size: bytes.len() as i64,
        file: Some(file.id),
    };
    let result = workspace.edit(|tx| {
        fincal_core::mutations::attach(&fincal_client::store::Edit(tx), Attach { file: row.clone(), remove: false })?;
        tx.send_file(&file, &row)
    });
    if result.is_err() {
        workspace.drop_file(file);
    }
    result.unwrap();
    row
}

pub async fn read_file(device: &Device, row: &TransactionFileRow) -> Vec<u8> {
    let at =
        twodb_client::RowAt { table: "fincal__transaction_file".into(), key: vec![row.transaction_id.to_string(), row.id.to_string()] };
    let mut file = device.workspace().open_file(&at, row.file.unwrap(), FileVersion::Original).await.unwrap();
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).unwrap();
    bytes
}
