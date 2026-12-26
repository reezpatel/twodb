//! Files of messages, with a real S3 server. Needs `rustfs` in PATH, or its path in `RUSTFS`; otherwise skipped.
use crate::common::*;
use cord_api::*;
use cord_client::FileToSend;
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use serde_json::json;
use std::{io::Read, process::{Child, Command, Stdio}, time::Duration};
use twodb_client::FileVersion;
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
        ("TWODB_S3_ENDPOINT", &*endpoint),
        ("TWODB_S3_PUBLIC_ENDPOINT", &*endpoint),
        ("TWODB_S3_BUCKET", "files"),
        ("TWODB_S3_ACCESS_KEY", "test-access"),
        ("TWODB_S3_SECRET_KEY", "test-secret-key"),
    ];
    let s = start_with(&settings).await;
    Some((storage, s))
}
async fn contents(d: &Device, a: &AttachmentRow) -> Vec<u8> {
    let mut all = vec![];
    d.open_file(a, FileVersion::Original).await.unwrap().read_to_end(&mut all).unwrap();
    all
}
fn with(m: &mut SendMessage, name: &str, kind: &str) -> Id<AttachmentRow> {
    let a = attachment(&m.message, name, kind);
    m.attachments.push(a.clone());
    a.id
}

#[tokio::test(flavor = "multi_thread")]
async fn files_wait_for_the_network() {
    let Some((_storage, s)) = storage().await else { return };
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let phone = Phone::new();
    let (d, other) = (Device::on(&phone, &s, &p[0]).await, Device::new(&s, &p[1]).await);
    s.net.set(Mode::Off);
    let bytes: Vec<u8> = (0..200_000u32).map(|n| (n * 7 % 251) as u8).collect();
    let mut m = write(p[0].id, g, "");
    with(&mut m, "report.pdf", "application/pdf");
    with(&mut m, "b.txt", "text/plain");
    let sent = d.send_with_files(m.clone(), vec![&bytes[..], &b"hello"[..]]).unwrap();
    assert_eq!((sent.attachments[0].size, sent.attachments[1].size, sent.attachments[0].arrived), (200_000, 5, false));
    // Doing it again changes nothing.
    assert_eq!(d.send_with_files(m, vec![&b"x"[..], &b"y"[..]]).unwrap().attachments, sent.attachments);
    assert_eq!(contents(&d, &sent.attachments[0]).await, bytes);
    assert_eq!(d.workspace().uploads().unwrap().len(), 2);
    let files = d.media(ListMedia { chat: g, kind: "files".into(), after: None, count: 0 }).await.unwrap();
    assert_eq!(files.messages.len(), 1);
    refused(d.uploaded(Uploaded { attachment: sent.attachments[0].id }).await, "server.unreachable");
    drop(d);
    // The app is started again, and all of it goes by itself.
    let d = phone.reopen().await;
    s.net.set(Mode::Works);
    d.sync().await;
    d.until("not sent", |d| d.workspace().uploads().unwrap().is_empty()).await;
    for _ in 0..100 {
        other.sync().await;
        if other.rows::<AttachmentRow>().iter().filter(|a| a.arrived).count() == 2 { break }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let there = other.rows::<AttachmentRow>();
    assert!(there.len() == 2 && there.iter().all(|a| a.arrived), "{there:?}");
    // Told once and forgotten.
    d.until("still to be told", |d| d.workspace().read(|r| r.note("cord.sending")).unwrap().is_none()).await;
    assert_eq!(contents(&other, there.iter().find(|a| a.name == "report.pdf").unwrap()).await, bytes);
    // Forwarding files needs the server.
    let to = s.group(&p[1], &[&p[0]]).await;
    other.sync().await;
    s.net.set(Mode::Off);
    refused(other.forward(Forward { key: "a".into(), messages: vec![sent.message.id], to: vec![to] }).await, "server.unreachable");
    s.net.set(Mode::Works);
    other.forward(Forward { key: "a".into(), messages: vec![sent.message.id], to: vec![to] }).await.unwrap();
    let copies = || other.rows::<AttachmentRow>().iter().filter(|a| a.chat_id == to && a.arrived).count();
    for _ in 0..100 {
        s.work().await;
        other.sync().await;
        if copies() == 2 { break }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(copies(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn in_the_background() {
    let Some((_storage, s)) = storage().await else { return };
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let d = Device::new(&s, &p[0]).await;
    s.net.set(Mode::Off);
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("a.jpg");
    std::fs::write(&path, b"not really a picture").unwrap();
    let mut m = write(p[0].id, g, "look");
    let a = with(&mut m, "a.jpg", "image/jpeg");
    let params = serde_json::to_value(&m).unwrap();
    refused(d.call_json_with_files("cord.message.send", params.clone(), vec![]).await, "cord.invalid");
    refused(d.call_json_with_files("cord.message.send", params.clone(), vec![FileToSend { of: a.to_string(), path: "/not/there".into() }]).await, "file.unreadable");
    let file = |of: &str| vec![FileToSend { of: of.into(), path: path.clone() }];
    d.call_json_with_files("cord.message.send", params, file(&a.to_string())).await.unwrap();
    // Pictures of oneself and of a group.
    d.call_json_with_files("cord.person.save", json!({ "about": "", "picture": null, "kind": "image/jpeg" }), file("picture")).await.unwrap();
    let chat = d.get_chat(GetChat { id: g }).await.unwrap().chat;
    d.call_json_with_files("cord.chat.save", json!({ "chat": chat, "kind": "image/jpeg" }), file("picture")).await.unwrap();
    assert_eq!(d.workspace().uploads().unwrap().len(), 3);
    assert!(!d.sync_for(Duration::from_secs(5)).await.unwrap_or(false));
    s.net.set(Mode::Works);
    // One turn does everything, also telling the others.
    assert!(d.sync_for(Duration::from_secs(20)).await.unwrap());
    assert!(s.web(&p[1], list(g)).await.unwrap().messages.iter().any(|m| m.attachments.iter().any(|a| a.arrived)));
    let start = s.web(&p[1], Start {}).await.unwrap();
    assert!(start.people.iter().any(|x| x.id == p[0].id && x.picture.is_some()) && start.chats[0].chat.picture.is_some());
    // Two ticks for what came in the background: one turn is all that Android gives.
    let new = s.say(&p[1], g, "nice").await;
    assert!(d.sync_for(Duration::from_secs(20)).await.unwrap());
    assert!(s.web(&p[1], GetReceipts { message: new.id }).await.unwrap()[0].delivered >= new.number.unwrap());
    // Without the message there is no file.
    s.net.set(Mode::Off);
    let files = || d.media(ListMedia { chat: g, kind: "pictures".into(), after: None, count: 0 });
    assert_eq!(files().await.unwrap().messages.len(), 1);
    d.delete_message(DeleteMessage { id: m.message.id }).await.unwrap();
    assert_eq!(files().await.unwrap().messages.len(), 0);
    let shown = d.list_messages(list(g)).await.unwrap().messages.into_iter().find(|x| x.message.id == m.message.id).unwrap();
    assert_eq!(shown.attachments, vec![]);
    let mut gone = write(p[0].id, g, "");
    with(&mut gone, "a.jpg", "image/jpeg");
    d.send_with_files(gone.clone(), vec![&b"x"[..]]).unwrap();
    assert_eq!(d.workspace().uploads().unwrap().len(), 1);
    d.delete_message(DeleteMessage { id: gone.message.id }).await.unwrap();
    assert!(d.workspace().uploads().unwrap().is_empty());
    s.net.set(Mode::Works);
    d.sync().await;
    assert_eq!(d.workspace().refused().unwrap(), []);
}

/// Half of a message is nothing, and nothing of it stays on the disk.
#[tokio::test(flavor = "multi_thread")]
async fn files_that_cannot_be_read() {
    struct Broken;
    impl Read for Broken {
        fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> { Err(std::io::Error::other("taken out")) }
    }
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let phone = Phone::new();
    let d = Device::on(&phone, &s, &p[0]).await;
    let all = || walk(phone.folder.path());
    fn walk(at: &std::path::Path) -> std::collections::BTreeSet<std::path::PathBuf> {
        std::fs::read_dir(at).unwrap().map(|e| e.unwrap().path()).flat_map(|p| if p.is_dir() { walk(&p) } else { [p].into() }).collect()
    }
    let before = all();
    let mut m = write(p[0].id, g, "two files");
    with(&mut m, "a.txt", "text/plain");
    with(&mut m, "b.txt", "text/plain");
    refused(d.send_with_files(m.clone(), vec![&b"only one"[..]]), "cord.invalid");
    let files: Vec<Box<dyn Read>> = vec![Box::new(&b"good"[..]), Box::new(Broken)];
    assert!(d.send_with_files(m, files).is_err());
    assert_eq!(all(), before);
    assert_eq!(d.texts(g).await, Vec::<String>::new());
}
