//! Kills a real app at random moments while it edits and syncs.
use crate::common::*;
use std::{io::Write, path::Path, process::{Command, Stdio}, sync::Arc, time::Duration};
use tacktick_api::*;
use tacktick_client::Tacktick;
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
    let Ok(folder) = std::env::var("TACKTICK_KILL_FOLDER") else { return };
    let folder = Path::new(&folder);
    // The server allows only so many requests in a second.
    let waits = Waits { after_edit: Duration::from_millis(20), in_front: Duration::from_millis(50), after_failure: Duration::from_millis(100), ..Waits::default() };
    let c = open(folder, waits).await;
    let t = Tacktick::new(c.workspace(c.homes()[0].id).await.unwrap());
    let mut log = std::fs::File::options().append(true).create(true).open(folder.join("saved")).unwrap();
    loop {
        // One transaction: a ticket with two items and a label that is new.
        let new = CreateTicket { items: vec!["one".into(), "two".into()], values: Values { add_labels: vec!["home".into()], ..Default::default() }, ..create("AA", "x") };
        let id = t.create_ticket(new).await.unwrap().ticket.id;
        t.change_tickets(ChangeTickets { title: Some("changed".into()), ..change(&id.to_string(), status("Done")) }).await.unwrap();
        log.write_all(format!("{id}\n").as_bytes()).unwrap(); // at once, or half of it stays
        tokio::time::sleep(Duration::from_millis(3)).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn killing_the_app_loses_and_repeats_nothing() {
    let s = start().await;
    let home = s.space("Home").await;
    let a = s.board(home, "AA").await;
    let label = LabelRow { board_id: a.board.id, id: Id::new(), name: "home".into(), color: "#112233".into() };
    s.web(&s.asha, &[home], SavePart { part: Part::Label { row: label } }).await.unwrap();
    let folder = tempfile::tempdir().unwrap();
    let c = open(folder.path(), never()).await;
    pair(&s, &c, &s.asha).await;
    c.close();
    drop(c);
    let saved = || std::fs::read_to_string(folder.path().join("saved")).unwrap_or_default();
    let mut kills = 0;
    while kills < 30 || saved().lines().count() <= 100 {
        assert!(kills < 300, "only {} tickets", saved().lines().count());
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["kill::worker", "--exact"])
            .env("TACKTICK_KILL_FOLDER", folder.path())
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
    let d = Device { t: Tacktick::new(c.workspace(c.homes()[0].id).await.unwrap()), c, _phone: None };
    d.sync().await;
    let other = Device::new(&s, &s.asha).await;
    println!("{} tickets after {kills} kills", saved().lines().count());
    for d in [&d, &other] {
        assert_eq!(d.refused().unwrap(), []);
        let tickets = d.rows::<TicketRow>();
        for id in saved().lines() {
            let t = tickets.iter().find(|t| t.id.to_string() == id).unwrap_or_else(|| panic!("{id} is lost"));
            assert_eq!((&*t.title, t.status_id), ("changed", a.statuses[3].id));
        }
        // All of it or nothing, and nothing twice.
        assert_eq!((d.rows::<ChecklistItemRow>().len(), d.rows::<TicketLabelRow>().len()), (tickets.len() * 2, tickets.len()));
        let mut numbers: Vec<_> = tickets.iter().map(|t| t.number.unwrap()).collect();
        numbers.sort();
        assert_eq!(numbers, (1..=tickets.len() as i64).collect::<Vec<_>>());
    }
}
