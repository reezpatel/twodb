//! Files on tickets, with a real S3 server. Needs `rustfs` in PATH, or its path in `RUSTFS`; otherwise skipped.
use crate::common::*;
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use std::{io::Read, process::{Child, Command, Stdio}, time::Duration};
use tacktick_api::*;
use twodb_client::FileVersion;

struct Storage {
    child: Child,
    _folder: tempfile::TempDir,
}
impl Drop for Storage {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
async fn storage() -> Option<(Storage, Running)> {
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
/// How many files there are.
fn walk(folder: &std::path::Path) -> usize {
    std::fs::read_dir(folder).unwrap().map(|f| f.unwrap().path()).map(|p| if p.is_dir() { walk(&p) } else { 1 }).sum()
}
async fn uploaded(d: &Device) {
    for i in 0.. {
        let left = d.workspace().uploads().unwrap();
        if left.is_empty() { return }
        assert!(i < 600, "{left:?}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}
async fn contents(d: &Device, f: &TicketFileRow) -> Vec<u8> {
    let mut all = vec![];
    d.open_file(f, FileVersion::Original).await.unwrap().read_to_end(&mut all).unwrap();
    all
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_waits_for_the_network() {
    let Some((_storage, s)) = storage().await else { return };
    let home = s.space("Home").await;
    let a = s.board(home, "AA").await;
    s.web(&s.asha, &[home], create("AA", "one")).await.unwrap();
    let phone = Phone::new();
    let (d, other) = (Device::on(&phone, &s, &s.asha).await, Device::new(&s, &s.asha).await);
    s.net.set(Mode::Off);
    let bytes: Vec<u8> = (0..200_000u32).map(|n| (n * 7 % 251) as u8).collect();
    let old = d.add_file("AA-1", " report.pdf ", "application/pdf", &bytes[..]).unwrap();
    assert_eq!((&*old.name, old.size, old.added_by), ("report.pdf", 200_000, s.asha.id));
    // Also on a ticket that the server does not know yet.
    let new = d.create_ticket(CreateTicket { ..create(&a.board.id.to_string(), "new") }).await.unwrap().ticket.id;
    let second = d.add_file(&new.to_string(), "b.txt", "text/plain", &b"hello"[..]).unwrap();
    assert_eq!(contents(&d, &old).await, bytes);
    assert_eq!((d.workspace().uploads().unwrap().len(), d.get_ticket(GetTicket { ticket: "AA-1".into() }).await.unwrap().files.len()), (2, 1));
    let on_disk = || walk(phone.folder.path());
    let before = on_disk();
    assert!(before > 2);
    refused(d.add_file("AA-9", "c.txt", "text/plain", &b"x"[..]), "tacktick.not_found");
    refused(d.add_file("AA-1", " ", "text/plain", &b"x"[..]), "tacktick.invalid");
    assert_eq!(d.workspace().uploads().unwrap().len(), 2, "nothing of those is left");
    assert_eq!(on_disk(), before);

    s.net.set(Mode::Works);
    d.sync().await;
    uploaded(&d).await;
    assert_eq!(d.refused().unwrap(), []);
    other.sync().await;
    assert_eq!((contents(&other, &old).await, contents(&other, &second).await), (bytes, b"hello".to_vec()));
}
