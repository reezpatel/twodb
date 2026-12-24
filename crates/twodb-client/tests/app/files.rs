//! With a real S3 server. Needs `rustfs` in PATH, or its path in `RUSTFS`; otherwise those tests are skipped
//! and say so.
use crate::common::{shop_api::*, *};
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use std::{io::Read, process::{Child, Command, Stdio}, time::Duration};
use twodb_client::{Client, FileVersion, RowAt, UploadState, Workspace};
use twodb_contract::{FileId, Row};

pub struct Storage {
    child: Child,
    pub net: Net,
    _folder: tempfile::TempDir,
}
impl Drop for Storage {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
pub async fn storage(more: &[(&str, &str)]) -> Option<(Storage, Running)> {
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
    let storage = Storage { child, net: Net::new(port).await, _folder: folder };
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
    let public = format!("http://localhost:{}", storage.net.port);
    let mut settings = vec![
        ("TWODB_S3_ENDPOINT", &*endpoint),
        ("TWODB_S3_PUBLIC_ENDPOINT", &*public),
        ("TWODB_S3_BUCKET", "files"),
        ("TWODB_S3_ACCESS_KEY", "test-access"),
        ("TWODB_S3_SECRET_KEY", "test-secret-key"),
    ];
    settings.extend(more);
    let s = start_with(&settings).await;
    Some((storage, s))
}

pub fn bytes(size: usize, seed: u32) -> Vec<u8> {
    let mut x = seed | 1;
    (0..size).map(|_| { x ^= x << 13; x ^= x >> 17; x ^= x << 5; x as u8 }).collect()
}
/// A note with this file.
fn add_note(w: &Workspace, data: &[u8]) -> (RowAt, FileId) {
    let new = w.add_file(data, "application/pdf").unwrap();
    let row = NoteRow { photo: Some(new.id), ..note(w.home().user, "with a file") };
    w.edit(|tx| {
        tx.insert(&row)?;
        tx.send_file(&new, &row)
    })
    .unwrap();
    (RowAt::of(&row), new.id)
}
async fn open(w: &Workspace, at: &RowAt, file: FileId) -> Result<Vec<u8>, String> {
    let mut f = w.open_file(at, file, FileVersion::Original).await.map_err(|e| e.code.into_owned())?;
    let mut all = vec![];
    f.read_to_end(&mut all).unwrap();
    assert_eq!((f.size(), &*f.kind), (all.len() as u64, "application/pdf"));
    Ok(all)
}
fn stored(p: &Phone, w: &Workspace) -> Vec<String> {
    let mut all: Vec<_> = std::fs::read_dir(p.folder.path().join(w.home().id.to_string()).join("files")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    all.sort();
    all
}
fn states(w: &Workspace) -> Vec<UploadState> {
    w.uploads().unwrap().into_iter().map(|u| u.state).collect()
}
async fn all_sent(w: &Workspace) {
    until(w, "all files sent", |s| s.files_waiting == 0).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn offline_and_then_sent() {
    let Some((_storage, s)) = storage(&[]).await else { return };
    let (p, q) = (Phone::new(), Phone::new());
    let (_c, w) = p.connected(&s, &s.key).await;
    let (_c2, other) = q.connected(&s, &s.key).await;
    s.net.set(Mode::Off);
    let (data, none) = (bytes(3_000_000, 1), vec![]);
    let (at, file) = add_note(&w, &data);
    let (at2, empty) = add_note(&w, &none);
    let ups = w.uploads().unwrap();
    assert_eq!((ups.len(), ups[0].state, ups[0].size, ups[0].at.clone(), w.state().files_waiting), (2, UploadState::Waiting, 3_000_000, at.clone(), 2));
    assert!(open(&w, &at, file).await.unwrap() == data, "it opens before it is sent");
    s.net.set(Mode::Works);
    w.sync_now().await.unwrap();
    all_sent(&w).await;
    assert!(w.uploads().unwrap().is_empty());

    other.sync_now().await.unwrap();
    assert!(open(&other, &at, file).await.unwrap() == data);
    assert_eq!(open(&other, &at2, empty).await.unwrap(), none);
    // Now both have it without a network.
    s.net.set(Mode::Off);
    assert!(open(&other, &at, file).await.unwrap() == data && open(&w, &at, file).await.unwrap() == data);
    // Only as a file of its own row.
    assert_eq!(open(&other, &at2, file).await, Err("not_found".into()));

    // When the row goes, so does the file, on all devices.
    s.net.set(Mode::Works);
    w.screen_edit(&[serde_json::from_value(serde_json::json!({ "do": "delete", "table": at.table, "key": at.key })).unwrap()]).unwrap();
    w.sync_now().await.unwrap();
    other.sync_now().await.unwrap();
    for (p, w) in [(&p, &w), (&q, &other)] {
        eventually("removed", || stored(p, w) == [empty.to_string()]).await;
        assert_eq!(open(w, &at, file).await, Err("not_found".into()));
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_restart_in_the_middle_of_an_upload() {
    let Some((storage, s)) = storage(&[]).await else { return };
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    storage.net.set(Mode::StopAfter(1_000_000));
    let data = bytes(20_000_000, 2);
    let (at, file) = add_note(&w, &data);
    eventually("uploading", || w.uploads().unwrap().first().is_some_and(|u| u.state == UploadState::Uploading && u.sent > 900_000)).await;
    assert!(w.uploads().unwrap()[0].sent < 20_000_000);
    c.close();
    drop((c, w));
    storage.net.set(Mode::Works);
    let (_c, w) = p.reopen().await;
    all_sent(&w).await;
    let phone13 = Phone::new();
    let (_c, other) = phone13.connected(&s, &s.key).await;
    assert!(open(&other, &at, file).await.unwrap() == data);
}

/// The file arrives, but not the reply; then the app starts again.
#[tokio::test(flavor = "multi_thread")]
async fn lost_replies_of_the_storage() {
    let Some((storage, s)) = storage(&[]).await else { return };
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    storage.net.set(Mode::NoReply);
    let data = bytes(100_000, 3);
    let before = storage.net.connections.load(std::sync::atomic::Ordering::SeqCst);
    let (at, file) = add_note(&w, &data);
    eventually("tried", || storage.net.connections.load(std::sync::atomic::Ordering::SeqCst) > before && states(&w) == [UploadState::Waiting]).await;
    storage.net.set(Mode::Works);
    c.network_changed();
    all_sent(&w).await;
    let phone14 = Phone::new();
    let (_c, other) = phone14.connected(&s, &s.key).await;
    assert!(open(&other, &at, file).await.unwrap() == data);
}

#[tokio::test(flavor = "multi_thread")]
async fn no_space_and_files_that_are_refused() {
    let Some((_storage, s)) = storage(&[("TWODB_MAX_FILE_BYTES", "50000")]).await else { return };
    let p = Phone::new();
    let (_c, w) = p.connected(&s, &s.key).await;
    let limit = async |n| s.server.kernel().workspaces().get(s.workspace()).unwrap().set_file_limit(Some(n)).await.unwrap();
    limit(10_000).await;
    let (at, file) = add_note(&w, &bytes(20_000, 4));
    let state = until(&w, "tried", |s| s.files_no_space == 1).await;
    assert_eq!(states(&w), [UploadState::NoSpace]);
    assert_eq!((state.files_waiting, state.files_failed), (1, 0));
    assert_eq!(w.uploads().unwrap()[0].error.as_ref().unwrap().code, "storage_full");
    // A large one does not hold up a small one.
    add_note(&w, &bytes(500, 5));
    until(&w, "the small one", |s| s.files_waiting == 1 && s.files_no_space == 1).await;
    limit(100_000).await;
    w.retry_upload(file).unwrap();
    all_sent(&w).await;

    let (_, large) = add_note(&w, &bytes(60_000, 6));
    until(&w, "refused", |s| s.files_failed == 1).await;
    let up = w.uploads().unwrap().remove(0);
    assert_eq!((up.file, up.state, &*up.error.unwrap().code), (large, UploadState::Failed, "file.too_large"));
    assert_eq!(w.sync_for(Duration::from_secs(10)).await, Ok(true), "trying again would not help");
    // Another file for the same row: the old one is removed.
    let new = w.add_file(&bytes(10, 7)[..], "a/b").unwrap();
    w.edit(|tx| {
        let id = at.key[0].parse().unwrap();
        let row = tx.edit::<NoteRow>(&id, |n| n.photo = Some(new.id))?;
        tx.send_file(&new, &row)
    })
    .unwrap();
    assert_eq!(w.sync_for(Duration::from_secs(10)).await, Ok(true));
    eventually("replaced", || !stored(&p, &w).contains(&file.to_string())).await;
    assert!(stored(&p, &w).contains(&new.id.to_string()));
    assert_eq!(open(&w, &at, file).await, Err("not_found".into()));
}

#[tokio::test(flavor = "multi_thread")]
async fn opened_files_are_removed_oldest_first() {
    let Some((_storage, s)) = storage(&[]).await else { return };
    let phone15 = Phone::new();
    let (_c, w) = phone15.connected(&s, &s.key).await;
    let all: Vec<_> = (0..4).map(|n| add_note(&w, &bytes(10_000, 10 + n))).collect();
    w.sync_now().await.unwrap();
    all_sent(&w).await;
    let q = Phone { keep_files: 25_000, ..Phone::new() };
    let (_c2, other) = q.connected(&s, &s.key).await;
    let names = |which: &[usize]| {
        let mut v: Vec<_> = which.iter().map(|i| all[*i].1.to_string()).collect();
        v.sort();
        v
    };
    for (n, there) in [(0, &[0][..]), (1, &[0, 1]), (0, &[0, 1]), (2, &[0, 2]), (3, &[2, 3]), (0, &[0, 3])] {
        open(&other, &all[n].0, all[n].1).await.unwrap();
        assert_eq!(stored(&q, &other), names(there), "{n}");
    }
    // One that is larger than the limit still opens.
    let (at, big) = add_note(&w, &bytes(40_000, 20));
    w.sync_now().await.unwrap();
    all_sent(&w).await;
    other.sync_now().await.unwrap();
    assert_eq!(open(&other, &at, big).await.unwrap().len(), 40_000);
    assert!(stored(&q, &other).is_empty());
    // Files that still have to be sent are never removed for room.
    s.net.set(Mode::Off);
    let (at, own) = add_note(&other, &bytes(40_000, 21));
    assert_eq!(open(&other, &at, own).await.unwrap().len(), 40_000);
    assert_eq!(stored(&q, &other), [own.to_string()]);
}

#[tokio::test(flavor = "multi_thread")]
async fn damaged_files_and_half_downloads() {
    let Some((storage, s)) = storage(&[]).await else { return };
    let p = Phone::new();
    let (_c, w) = p.connected(&s, &s.key).await;
    let data = bytes(300_000, 8);
    let (at, file) = add_note(&w, &data);
    w.sync_now().await.unwrap();
    all_sent(&w).await;
    let path = p.folder.path().join(w.home().id.to_string()).join("files").join(file.to_string());
    let sealed = std::fs::read(&path).unwrap();
    std::fs::write(&path, &sealed[..100_000]).unwrap();
    assert!(open(&w, &at, file).await.unwrap() == data, "it is fetched again");

    let q = Phone::new();
    let (c, other) = q.connected(&s, &s.key).await;
    storage.net.set(Mode::Off);
    assert_eq!(open(&other, &at, file).await, Err("server.unreachable".into()));
    storage.net.says("403 Forbidden", "<Error/>");
    assert_eq!(open(&other, &at, file).await, Err("server.failed".into()));
    storage.net.set(Mode::Says("HTTP/1.1 200 OK\r\ncontent-length: 300000\r\n\r\nshort".into()));
    assert_eq!(open(&other, &at, file).await, Err("server.unreachable".into()));
    assert!(stored(&q, &other).is_empty());
    // Left over from an app that was killed.
    std::fs::write(q.folder.path().join(other.home().id.to_string()).join("files/x.y"), "z").unwrap();
    c.close();
    let (_c, other) = q.reopen().await;
    assert!(stored(&q, &other).is_empty());
}

/// Without a storage.
#[tokio::test(flavor = "multi_thread")]
async fn adding_files() {
    let s = start().await;
    let p = Phone::new();
    let (c, w): (Client, Workspace) = p.connected(&s, &s.key).await;
    s.net.set(Mode::Off);
    let insert = |values: serde_json::Value| serde_json::from_value(serde_json::json!({ "do": "insert", "table": "shop__note", "values": values })).unwrap();
    let at = w.screen_add_file(insert(serde_json::json!({ "text": "a" })), "photo", &b"hello"[..], "text/plain").unwrap();
    assert_eq!(states(&w), [UploadState::Waiting]);
    assert_eq!(w.uploads().unwrap()[0].at, at);
    let kept = stored(&p, &w);
    for (values, column, code) in [(serde_json::json!({ "text": "a" }), "text", "column.no_file"), (serde_json::json!({}), "photo", "column.missing")] {
        assert_eq!(w.screen_add_file(insert(values), column, &b"hello"[..], "text/plain").unwrap_err().code, code);
    }
    struct Broken;
    impl Read for Broken {
        fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
            Err(std::io::Error::other("gone"))
        }
    }
    assert_eq!(w.add_file(Broken, "a/b").unwrap_err().code, "file.unreadable");
    assert_eq!(stored(&p, &w), kept, "nothing is left of these");
    let new = w.add_file(&b"x"[..], "a/b").unwrap();
    assert_eq!(w.edit(|tx| tx.send_file(&new, &note(s.user(), "x"))).unwrap_err().code, "file.no_row");
    assert_eq!(stored(&p, &w).len(), 2);
    c.close();
    // One that was never used is removed at the next start, the other one stays.
    let (_c, w) = p.reopen().await;
    assert_eq!((stored(&p, &w), states(&w)), (kept, vec![UploadState::Waiting]));
    // The row is refused by nobody, but the user deletes it before it was sent.
    w.edit(|tx| tx.delete::<NoteRow>(&at.key[0].parse().unwrap())).unwrap();
    assert!(w.uploads().unwrap().is_empty());
    eventually("removed", || stored(&p, &w).is_empty() && w.state().files_waiting == 0).await;
    assert!(w.read(|r| r.all(NoteRow::query())).unwrap().is_empty());
}

/// Without a network, a small version is shown from the original if that is here. A link without https is not
/// used, as others could read the file.
#[tokio::test(flavor = "multi_thread")]
async fn small_versions_and_links() {
    let Some((_storage, s)) = storage(&[]).await else { return };
    let p = Phone::new();
    let (_c, w) = p.connected(&s, &s.key).await;
    let (at, file) = add_note(&w, &bytes(1000, 30));
    w.sync_now().await.unwrap();
    all_sent(&w).await;
    assert_eq!(w.open_file(&at, file, FileVersion::Small).await.unwrap_err().code, "file.not_an_image");
    s.net.set(Mode::Off);
    let mut all = vec![];
    w.open_file(&at, file, FileVersion::Small).await.unwrap().read_to_end(&mut all).unwrap();
    assert!(all == bytes(1000, 30));

    let q = Phone::new();
    s.net.set(Mode::Works);
    let (_c2, other) = q.connected(&s, &s.key).await;
    s.net.says("200 OK", r#"{"jsonrpc":"2.0","id":1,"result":"http://s3.example.com/a"}"#);
    assert_eq!(open(&other, &at, file).await, Err("address.insecure".into()));
    s.net.says("200 OK", r#"{"jsonrpc":"2.0","id":1,"result":5}"#);
    assert_eq!(open(&other, &at, file).await, Err("server.failed".into()));
    assert!(stored(&q, &other).is_empty());
}

/// A space that is selected here but was deleted elsewhere must not stop files that wait.
#[tokio::test(flavor = "multi_thread")]
async fn files_do_not_depend_on_the_selected_spaces() {
    let Some((_storage, s)) = storage(&[]).await else { return };
    let p = Phone::new();
    let (_c, w) = p.connected(&s, &s.key).await;
    w.select_spaces(&[twodb_contract::Id::new()]).unwrap();
    add_note(&w, &bytes(100, 31));
    all_sent(&w).await;
}

/// Without a network, not every file is tried; and one that never arrives does not stop the others.
#[tokio::test(flavor = "multi_thread")]
async fn many_files_and_no_storage() {
    let Some((storage, s)) = storage(&[]).await else { return };
    let mut p = Phone::new();
    p.waits.after_failure = Duration::from_millis(500);
    let (c, w) = p.connected(&s, &s.key).await;
    let tries = || storage.net.connections.load(std::sync::atomic::Ordering::SeqCst);
    storage.net.set(Mode::Off);
    let before = tries();
    for n in 0..20 {
        add_note(&w, &bytes(100, 40 + n));
    }
    w.sync_now().await.unwrap();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let n = tries() - before;
    assert!((1..=8).contains(&n), "{n} tries");
    // The server is there and stops after so many bytes: only small ones arrive.
    storage.net.set(Mode::StopAfter(100_000));
    let (_, large) = add_note(&w, &bytes(500_000, 70));
    // It hangs until the network changes.
    for _ in 0..10 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        c.network_changed();
    }
    until(&w, "the small ones", |s| s.files_waiting == 1).await;
    assert_eq!(w.uploads().unwrap()[0].file, large);
}

/// The server refuses the row, so its file is not sent and does not stay.
#[tokio::test(flavor = "multi_thread")]
async fn a_file_of_a_refused_row() {
    let Some((storage, s)) = storage(&[]).await else { return };
    let (ben, _) = s.member("ben").await;
    let p = Phone::new();
    let (_c, w) = p.connected(&s, &s.key).await;
    let new = w.add_file(&bytes(100, 80)[..], "a/b").unwrap();
    let row = NoteRow { photo: Some(new.id), ..note(ben, "for ben") };
    w.edit(|tx| tx.insert(&row).and_then(|_| tx.send_file(&new, &row))).unwrap();
    until(&w, "refused", |s| s.refused == 1 && s.files_waiting == 0).await;
    eventually("removed", || stored(&p, &w).is_empty()).await;
    assert!(w.uploads().unwrap().is_empty());
    assert_eq!(storage.net.connections.load(std::sync::atomic::Ordering::SeqCst), 0, "nothing was sent");
}

/// The server refuses a file whose row it does not have, and then the file waits for nothing.
#[tokio::test(flavor = "multi_thread")]
async fn a_file_waits_for_its_row() {
    let s = start().await;
    let p = Phone::new();
    let (_c, w) = p.connected(&s, &s.key).await;
    s.net.set(Mode::StopAfter(50));
    let connections = || s.net.connections.load(std::sync::atomic::Ordering::SeqCst);
    let before = connections();
    let (_, file) = add_note(&w, &bytes(100, 90));
    eventually("the row is on its way", || w.state().running && connections() == before + 1).await;
    w.retry_upload(file).unwrap();
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!((connections(), states(&w)), (before + 1, vec![UploadState::Waiting]));
}

/// The storage says that the file is there already, but it is not. Only the server knows.
#[tokio::test(flavor = "multi_thread")]
async fn the_storage_is_not_believed() {
    let Some((storage, s)) = storage(&[]).await else { return };
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    storage.net.says("412 Precondition Failed", "<Error/>");
    let before = storage.net.connections.load(std::sync::atomic::Ordering::SeqCst);
    let data = bytes(1000, 91);
    let (at, file) = add_note(&w, &data);
    eventually("tried", || storage.net.connections.load(std::sync::atomic::Ordering::SeqCst) > before && states(&w) != [UploadState::Uploading]).await;
    assert_eq!(states(&w), [UploadState::Waiting]);
    storage.net.set(Mode::Works);
    c.network_changed();
    all_sent(&w).await;
    let q = Phone::new();
    let (_c, other) = q.connected(&s, &s.key).await;
    assert!(open(&other, &at, file).await.unwrap() == data);
}

/// The server has noted that the file arrived, but the app does not know it.
#[tokio::test(flavor = "multi_thread")]
async fn a_lost_reply_at_the_end() {
    let Some((storage, s)) = storage(&[]).await else { return };
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    storage.net.set(Mode::NoReply);
    let (at, file) = add_note(&w, &bytes(1000, 92));
    let before = storage.net.connections.load(std::sync::atomic::Ordering::SeqCst);
    eventually("tried", || w.state().last_sync.is_some() && !w.state().unsent && states(&w) == [UploadState::Waiting] && storage.net.connections.load(std::sync::atomic::Ordering::SeqCst) >= before.max(1)).await;
    w.call_json("kernel.file.finish", serde_json::json!({ "table": at.table, "key": at.key, "file": file })).await.unwrap();
    storage.net.set(Mode::Off);
    c.network_changed();
    all_sent(&w).await;
}

/// Nobody says that the storage works again, and there is nothing to sync.
#[tokio::test(flavor = "multi_thread")]
async fn files_are_tried_again_after_a_while() {
    let Some((storage, s)) = storage(&[]).await else { return };
    let mut p = Phone::new();
    p.waits.after_failure = Duration::from_millis(200);
    let (_c, w) = p.connected(&s, &s.key).await;
    storage.net.set(Mode::Off);
    let before = storage.net.connections.load(std::sync::atomic::Ordering::SeqCst);
    add_note(&w, &bytes(1000, 93));
    eventually("tried", || storage.net.connections.load(std::sync::atomic::Ordering::SeqCst) >= before + 4).await;
    storage.net.set(Mode::Works);
    all_sent(&w).await;
}
