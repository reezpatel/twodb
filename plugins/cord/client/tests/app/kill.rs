//! Kills a real app at random moments while it edits and syncs.
use crate::common::*;
use std::{io::Write, path::Path, process::{Command, Stdio}, sync::Arc, time::Duration};
use cord_api::*;
use cord_client::Cord;
use twodb_client::{Client, Secrets, Waits};
use twodb_contract::prelude::*;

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
async fn open(folder: &Path, waits: Waits) -> Client {
    let keys = folder.join("keychain");
    std::fs::create_dir_all(&keys).unwrap();
    Client::open(settings(&folder.join("app"), Arc::new(InFiles(keys)), waits)).await.unwrap()
}

/// Not a test by itself: the process that gets killed. Everything it was told to be saved is in `saved`.
#[tokio::test(flavor = "multi_thread")]
async fn worker() {
    let Ok(folder) = std::env::var("CORD_KILL_FOLDER") else { return };
    let folder = Path::new(&folder);
    let chat: Id<ChatRow> = std::env::var("CORD_KILL_CHAT").unwrap().parse().unwrap();
    // The server allows only so many requests in a second.
    let waits = Waits { after_edit: Duration::from_millis(20), in_front: Duration::from_millis(50), after_failure: Duration::from_millis(100), ..Waits::default() };
    let c = open(folder, waits).await;
    let cord = Cord::new(c.workspace(c.homes()[0].id).await.unwrap());
    let me = cord.workspace().home().user;
    let mut log = std::fs::File::options().append(true).create(true).open(folder.join("saved")).unwrap();
    let begin = saved(folder).len() as i64;
    for n in begin.. {
        // Two minutes apart, as nobody may write 60 in a minute.
        let mut m = write(me, chat, "x");
        m.message.sent_at = 1_600_000_000_000 + n * 2_000 * 60 + std::process::id() as i64;
        let id = m.message.id;
        // One transaction with a file.
        m.attachments.push(attachment(&m.message, "a.txt", "text/plain"));
        cord.send_with_files_at(m).unwrap();
        cord.edit_message(EditMessage { id, text: "changed".into() }).await.unwrap();
        cord.star(Star { message: id, on: true }).await.unwrap();
        log.write_all(format!("{id}\n").as_bytes()).unwrap(); // at once, or half of it stays
        tokio::time::sleep(Duration::from_millis(3)).await;
    }
}
fn saved(folder: &Path) -> Vec<String> {
    std::fs::read_to_string(folder.join("saved")).unwrap_or_default().lines().map(String::from).collect()
}
trait At {
    fn send_with_files_at(&self, m: SendMessage) -> Result<()>;
}
/// `send` sets the time to now, which would be too fast here. The rest is the same.
impl At for Cord {
    fn send_with_files_at(&self, m: SendMessage) -> Result<()> {
        let file = self.workspace().add_file(&b"hello"[..], "text/plain")?;
        self.workspace().edit(|tx| {
            let a = AttachmentRow { file: Some(file.id), ..m.attachments[0].clone() };
            tx.insert(&m.message)?;
            tx.insert(&a)?;
            tx.send_file(&file, &a)
        })
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn killing_the_app_loses_and_repeats_nothing() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let folder = tempfile::tempdir().unwrap();
    let c = open(folder.path(), never()).await;
    pair(&s, &c, &p[0]).await;
    c.close();
    drop(c);
    let mut kills = 0;
    while kills < 30 || saved(folder.path()).len() <= 100 {
        assert!(kills < 300, "only {} messages", saved(folder.path()).len());
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["kill::worker", "--exact"])
            .env("CORD_KILL_FOLDER", folder.path())
            .env("CORD_KILL_CHAT", g.to_string())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        tokio::time::sleep(Duration::from_millis(80 + kills * 37 % 220)).await;
        assert!(child.try_wait().unwrap().is_none(), "the worker stopped by itself");
        child.kill().unwrap();
        child.wait().unwrap();
        kills += 1;
    }
    let c = open(folder.path(), never()).await;
    let d = Device { cord: Cord::new(c.workspace(c.homes()[0].id).await.unwrap()), c, _phone: None };
    d.sync().await;
    let (other, ben) = (Device::new(&s, &p[0]).await, Device::new(&s, &p[1]).await);
    println!("{} messages after {kills} kills", saved(folder.path()).len());
    for d in [&d, &other, &ben] {
        assert_eq!(d.workspace().refused().unwrap(), []);
        let all = d.rows::<MessageRow>();
        for id in saved(folder.path()) {
            let m = all.iter().find(|m| m.id.to_string() == id).unwrap_or_else(|| panic!("{id} is lost"));
            assert_eq!(&*m.text, "changed");
        }
        // All of it or nothing, and nothing twice.
        assert_eq!(d.rows::<AttachmentRow>().len(), all.iter().filter(|m| m.kind == "text").count());
        let mut numbers: Vec<_> = all.iter().map(|m| m.number.unwrap()).collect();
        numbers.sort();
        assert_eq!(numbers, (1..=all.len() as i64).collect::<Vec<_>>());
    }
    assert!(d.rows::<StarRow>().len() >= saved(folder.path()).len());
    // Every file is still waiting, as there is no storage here.
    assert_eq!(d.workspace().uploads().unwrap().len(), d.rows::<AttachmentRow>().len());
}
