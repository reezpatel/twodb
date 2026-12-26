//! Files that wait for the network, with a real S3 server. Needs `rustfs` in PATH, or its path in `RUSTFS`; otherwise skipped.
use crate::{common::*, made_up::world};
use engage_api::*;
use engage_client::PhoneSms;
use engage_core::provider::Place;
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use std::{io::Read, process::{Child, Command, Stdio}, time::Duration};
use twodb_client::{FileVersion, OpenFile};
use twodb_contract::prelude::*;

pub struct Storage {
    pub port: u16,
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
    let storage = Storage { port, child, _folder: folder };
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
        ("TWODB_S3_ENDPOINT", &*endpoint), ("TWODB_S3_PUBLIC_ENDPOINT", &*endpoint), ("TWODB_S3_BUCKET", "files"), ("TWODB_S3_ACCESS_KEY", "test-access"), ("TWODB_S3_SECRET_KEY", "test-secret-key"),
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
fn all_of(mut f: OpenFile) -> Vec<u8> {
    let mut all = vec![];
    f.read_to_end(&mut all).unwrap();
    all
}
const WHOLE: FileVersion = FileVersion::Original;

#[tokio::test(flavor = "multi_thread")]
async fn files_wait_for_the_network() {
    let Some((_storage, s)) = storage().await else { return };
    let home = s.space("Home").await;
    let me = address("asha");
    world(&me, |w| {
        w.keeps_copies = true;
        w.put(Place::Inbox, 1_760_000_000_000, false, with_file("m1", "bob@else.example", &me, "The plan", "plan.pdf"));
    });
    let a = s.account(&s.asha, home, &me).await;
    let l = line(s.asha.id, "+919800000000");
    s.web(&s.asha, &[home], SaveLine { line: l.clone() }).await.unwrap();
    let phone = Phone::new();
    let (d, other) = (Device::on(&phone, &s, &s.asha).await, Device::new(&s, &s.asha).await);
    let found = d.rows::<AttachmentRow>()[0].clone();
    s.net.set(Mode::Off);
    // A file that nobody has opened yet is only at the server.
    refused(d.open_attachment(found.message_id, found.id, WHOLE).await.map(drop), "server.unreachable");

    // A mail with a file, sent right away.
    let mail = d.save_draft(SaveDraft { draft: draft(s.asha.id, a.id, "bob@else.example", "With a file"), read_at: None }).await.unwrap();
    let bytes: Vec<u8> = (0..200_000u32).map(|n| (n * 7 % 251) as u8).collect();
    let file = d.add_draft_file(mail.id, " report.pdf ", "application/pdf", &bytes[..]).unwrap();
    assert_eq!((&*file.name, file.size), ("report.pdf", 200_000));
    assert_eq!(all_of(d.open_draft_file(&file, WHOLE).await.unwrap()), bytes);
    // One that is taken away again leaves nothing.
    let count = || walk(phone.folder.path());
    let before = count();
    let gone = d.add_draft_file(mail.id, "x.txt", "text/plain", &b"x"[..]).unwrap();
    d.attach(Attach { file: gone, remove: true }).await.unwrap();
    for bad in [("", "engage.invalid"), ("big.bin", "engage.too_large")] {
        let size = if bad.0.is_empty() { 5 } else { 25_000_000 };
        refused(d.add_draft_file(mail.id, bad.0, "a/b", std::io::repeat(7).take(size)), bad.1);
    }
    refused(d.add_draft_file(Id::new(), "x.txt", "text/plain", &b"x"[..]), "engage.not_found");
    for _ in 0..100 {
        if count() == before { break }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!((d.workspace().uploads().unwrap().len(), count()), (1, before));
    d.send_draft(SendDraft { id: mail.id, at: None }).await.unwrap();

    // The picture of a contact, and of an MMS. The app stopped in between, and adds the second one again.
    let ada = contact(s.asha.id, "Ada");
    d.save_contact(SaveContact { contact: Contact { contact: ada.clone(), values: vec![], groups: vec![] } }).await.unwrap();
    let ada = d.set_photo(ada.id, "image/png", &b"a face"[..]).unwrap();
    refused(d.set_photo(Id::new(), "image/png", &b"x"[..]), "engage.not_found");
    let mms = PhoneSms { incoming: true, numbers: vec!["+4915112345678".into()], at: now(), body: String::new(), read: false, failed: false };
    let sms = d.take_sms(l.id, &[mms]).unwrap()[0];
    let picture = d.add_sms_file(sms, 0, "image/jpeg", &b"a picture"[..]).unwrap();
    assert_eq!(d.add_sms_file(sms, 0, "image/jpeg", &b"a picture"[..]).unwrap(), picture);
    let text = d.add_sms_file(sms, 1, "text/x-vcard", &b"a card"[..]).unwrap();
    refused(d.add_sms_file(Id::new(), 0, "image/jpeg", &b"x"[..]), "engage.not_found");
    assert_eq!(d.workspace().uploads().unwrap().len(), 4);
    drop(d);

    // The app starts again, and there is a network.
    let d = phone.reopen().await;
    s.net.set(Mode::Works);
    // The server knows of the mail before it has the file.
    d.sync().await;
    s.sql("UPDATE engage__send SET next_at = 1; UPDATE engage__draft SET send_at = 1 WHERE send_at > 0".into()).await;
    uploaded(&d).await;
    assert_eq!(d.refused().unwrap(), []);
    other.sync().await;
    let seen = other.rows::<DraftFileRow>();
    if let Some(f) = seen.iter().find(|f| f.id == file.id) { assert_eq!(all_of(other.open_draft_file(f, WHOLE).await.unwrap()), bytes) }
    assert_eq!(all_of(other.open_photo(&ada, WHOLE).await.unwrap()), b"a face");
    let both = other.rows::<SmsFileRow>();
    assert_eq!((both.len(), both.iter().map(|f| f.id).collect::<std::collections::BTreeSet<_>>()), (2, [picture.id, text.id].into()));
    assert_eq!(all_of(other.open_sms_file(&picture, WHOLE).await.unwrap()), b"a picture");
    for _ in 0..200 {
        s.sql("UPDATE engage__send SET next_at = 1".into()).await;
        s.work().await;
        if world(&me, |w| w.sent.len()) == 1 { break }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let sent = world(&me, |w| w.sent.iter().map(|m| String::from_utf8_lossy(&m.bytes).into_owned()).collect::<Vec<_>>());
    assert!(sent.len() == 1 && sent[0].contains("report.pdf") && sent[0].len() > 260_000, "{} mails", sent.len());

    // Taken out of the mail now, and still there without a network.
    assert_eq!(all_of(d.open_attachment(found.message_id, found.id, WHOLE).await.unwrap()), b"%PDF");
    s.net.set(Mode::Off);
    assert_eq!(all_of(d.open_attachment(found.message_id, found.id, WHOLE).await.unwrap()), b"%PDF");
    refused(d.open_attachment(found.message_id, Id::new(), WHOLE).await.map(drop), "engage.not_found");
}
