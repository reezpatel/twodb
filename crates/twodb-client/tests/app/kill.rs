//! Kills a real app at random moments while it edits and syncs.
use crate::common::{shop_api::*, *};
use std::{io::{Read, Write}, path::Path, process::{Child, Command, Stdio}, sync::Arc, time::Duration};
use twodb_client::{Client, FileVersion, RowAt, Secrets, Waits, Workspace};
use twodb_contract::{Result, Row};

/// A keychain that survives the app.
struct InFiles(std::path::PathBuf);
impl Secrets for InFiles {
    fn get(&self, name: &str) -> Result<Option<String>> {
        Ok(std::fs::read_to_string(self.0.join(name)).ok())
    }
    fn set(&self, name: &str, value: &str) -> Result<()> {
        std::fs::write(self.0.join(name), value).unwrap();
        Ok(())
    }
    fn delete(&self, name: &str) -> Result<()> {
        let _ = std::fs::remove_file(self.0.join(name));
        Ok(())
    }
}
async fn open(folder: &Path) -> Client {
    let waits = Waits { after_edit: Duration::from_millis(3), in_front: Duration::from_millis(15), ..Waits::default() };
    open_with(folder, waits).await
}
async fn open_with(folder: &Path, waits: Waits) -> Client {
    let keys = folder.join("keychain");
    std::fs::create_dir_all(&keys).unwrap();
    Client::open(settings(&folder.join("app"), Arc::new(InFiles(keys)), waits, Arc::default(), 1 << 30)).await.unwrap()
}

/// The server allows only so many requests in a second.
fn slower() -> Waits {
    Waits { after_edit: Duration::from_millis(20), after_failure: Duration::from_millis(200), ..Waits::default() }
}
async fn kill_after(child: &mut Child, ms: u64) {
    tokio::time::sleep(Duration::from_millis(ms)).await;
    assert!(child.try_wait().unwrap().is_none(), "the worker stopped by itself");
    child.kill().unwrap();
    child.wait().unwrap();
}
/// What is in the file of this note.
fn contents(id: &str) -> Vec<u8> {
    let seed = id.bytes().fold(7, |s: u32, b| s.wrapping_mul(31).wrapping_add(b.into()));
    crate::files::bytes(1 + seed as usize % 300_000, seed)
}
async fn add_files(w: &Workspace, folder: &Path) {
    let mut log = std::fs::File::options().append(true).create(true).open(folder.join("saved")).unwrap();
    loop {
        let mut n = note(w.home().user, "x");
        let new = w.add_file(&contents(&n.id.to_string())[..], "a/b").unwrap();
        n.photo = Some(new.id);
        w.edit(|tx| tx.insert(&n).and_then(|_| tx.send_file(&new, &n))).unwrap();
        log.write_all(format!("{}\n", n.id).as_bytes()).unwrap(); // at once, or half of it stays
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
}

/// Not a test by itself: the process that gets killed.
#[tokio::test(flavor = "multi_thread")]
async fn worker() {
    let Ok(folder) = std::env::var("CLIENT_KILL_FOLDER") else { return };
    let folder = Path::new(&folder);
    let c = if std::env::var("CLIENT_KILL_FILES").is_ok() { open_with(folder, slower()).await } else { open(folder).await };
    let w = c.workspace(c.homes()[0].id).await.unwrap();
    if std::env::var("CLIENT_KILL_FILES").is_ok() {
        return add_files(&w, folder).await;
    }
    let mut log = std::fs::File::options().append(true).create(true).open(folder.join("saved")).unwrap();
    let total = w.read(|r| r.first(ItemRow::query().filter(ItemRow::TITLE.eq("total".to_string())))).unwrap().unwrap();
    loop {
        // One transaction: a note, and the total it belongs to.
        let n = note(w.home().user, "x");
        w.edit(|tx| {
            tx.insert(&n)?;
            tx.add(&total.id, ItemRow::QUANTITY, 1)
        })
        .unwrap();
        log.write_all(format!("{}\n", n.id).as_bytes()).unwrap(); // at once, or half of it stays
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn killing_the_app_loses_and_repeats_nothing() {
    let s = start().await;
    let folder = tempfile::tempdir().unwrap();
    let c = open(folder.path()).await;
    let id = s.pair(&c, &s.key).await;
    let w = c.workspace(id).await.unwrap();
    w.sync_now().await.unwrap();
    let total = add(&w, "total");
    w.sync_now().await.unwrap();
    c.close();
    drop((c, w));
    // Saving is slower on some computers, so until there are enough.
    let edits = || std::fs::read_to_string(folder.path().join("saved")).unwrap_or_default().lines().count();
    let mut kills = 0;
    while kills < 30 || edits() <= 100 {
        assert!(kills < 300, "only {} edits", edits());
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["kill::worker", "--exact"])
            .env("CLIENT_KILL_FOLDER", folder.path())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        kill_after(&mut child, 60 + kills * 37 % 200).await;
        kills += 1;
    }
    let c = open(folder.path()).await;
    let w = c.workspace(id).await.unwrap();
    assert!(!w.state().started_again);
    w.sync_now().await.unwrap();
    let phone16 = Phone::new();
    let (_c, other) = phone16.connected(&s, &s.key).await;
    let saved = std::fs::read_to_string(folder.path().join("saved")).unwrap();
    println!("{} edits after {kills} kills", saved.lines().count());
    for w in [&w, &other] {
        let notes: std::collections::HashSet<_> = w.read(|r| r.all(NoteRow::query())).unwrap().into_iter().map(|n| n.id.to_string()).collect();
        assert_eq!(w.read(|r| r.get::<ItemRow>(&total.id)).unwrap().unwrap().quantity, notes.len() as i64);
        for id in saved.lines() {
            assert!(notes.contains(id), "{id} is lost");
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn killing_the_app_loses_no_file() {
    let Some((_storage, s)) = crate::files::storage(&[]).await else { return };
    let folder = tempfile::tempdir().unwrap();
    let c = open_with(folder.path(), slower()).await;
    let id = s.pair(&c, &s.key).await;
    c.workspace(id).await.unwrap().sync_now().await.unwrap();
    c.close();
    drop(c);
    let files = || std::fs::read_to_string(folder.path().join("saved")).unwrap_or_default().lines().count();
    let mut kills = 0;
    while kills < 20 || files() <= 30 {
        assert!(kills < 300, "only {} files", files());
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["kill::worker", "--exact"])
            .env("CLIENT_KILL_FOLDER", folder.path())
            .env("CLIENT_KILL_FILES", "1")
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        kill_after(&mut child, 80 + kills * 53 % 250).await;
        kills += 1;
    }
    let c = open_with(folder.path(), slower()).await;
    let w = c.workspace(id).await.unwrap();
    until(&w, "all files sent", |s| s.last_sync.is_some() && !s.unsent && s.files_waiting == 0 && s.files_failed == 0).await;
    let phone = Phone::new();
    let (_c, other) = phone.connected(&s, &s.key).await;
    let saved = std::fs::read_to_string(folder.path().join("saved")).unwrap();
    let notes = other.read(|r| r.all(NoteRow::query())).unwrap();
    println!("{} files after {kills} kills", saved.lines().count());
    for id in saved.lines() {
        assert!(notes.iter().any(|n| n.id.to_string() == id), "{id} is lost");
    }
    for n in notes {
        let mut all = vec![];
        other.open_file(&RowAt::of(&n), n.photo.unwrap(), FileVersion::Original).await.unwrap().read_to_end(&mut all).unwrap();
        assert!(all == contents(&n.id.to_string()), "{} is not what it was", n.id);
    }
    // Nothing half is left either.
    let files = std::fs::read_dir(folder.path().join("app").join(id.to_string()).join("files")).unwrap().count();
    assert_eq!(files as u64, w.read(|r| r.count(NoteRow::query())).unwrap());
}
