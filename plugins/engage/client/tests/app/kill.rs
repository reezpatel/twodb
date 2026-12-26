//! Kills a real app at random moments while it edits, sends SMS and syncs.
use crate::common::*;
use engage_api::*;
use engage_client::{Engage, PhoneSms, SmsReport};
use std::{collections::BTreeMap, io::Write, path::Path, process::{Command, Stdio}, sync::Arc, time::Duration};
use twodb_client::{Client, Secrets, Waits};
use twodb_contract::prelude::*;

const BOB: &str = "+4915112345678";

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

/// Not a test by itself: the process that gets killed. `saved` has what it was told to be saved, `sent` what went to the network
/// of the phone, before anything else is done with it.
#[tokio::test(flavor = "multi_thread")]
async fn worker() {
    let Ok(folder) = std::env::var("ENGAGE_KILL_FOLDER") else { return };
    let folder = Path::new(&folder);
    let waits = Waits { after_edit: Duration::from_millis(20), in_front: Duration::from_millis(50), after_failure: Duration::from_millis(100), ..Waits::default() };
    let c = open(folder, waits).await;
    let e = Engage::new(c.workspace(c.homes()[0].id).await.unwrap());
    let log = |name: &str, line: String| {
        let mut f = std::fs::File::options().append(true).create(true).open(folder.join(name)).unwrap();
        f.write_all(format!("{line}\n").as_bytes()).unwrap(); // at once, or half of it stays
    };
    let me = c.homes()[0].user;
    e.sms_after_start().unwrap();
    let all = e.start(Start {}).await.unwrap();
    let (line, calendar, account) = (all.lines[0].id, all.calendars[0].id, all.accounts[0].id);
    let sender = async {
        loop {
            for m in e.take_sms_to_send(&[line]).await.unwrap_or_default() {
                log("sent", format!("{} {}", m.id, m.at));
                tokio::time::sleep(Duration::from_millis(5)).await;
                e.report_sms(m.id, SmsReport::Sent).unwrap();
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    };
    let writer = async {
        loop {
            // Each is one transaction.
            let people: Vec<_> = (0..2).map(|n| value(Id::new(), "phone", &format!("+49151123456{n}8"))).collect();
            let new = contact(me, "Ada");
            e.save_contact(SaveContact { contact: Contact { contact: new.clone(), values: people, groups: vec![] } }).await.unwrap();
            log("saved", format!("contact {}", new.id));
            let day = event(calendar, "Run", now());
            e.save_event(SaveEvent { event: day.clone(), which: Which::All, tell_guests: false }).await.unwrap();
            log("saved", format!("event {}", day.id));
            let d = draft(me, account, "bob@else.example", "Hello");
            e.save_draft(SaveDraft { draft: d.clone(), read_at: None }).await.unwrap();
            log("saved", format!("draft {}", d.id));
            // Taken over, and once more after the app ended before it could write that down.
            let m = PhoneSms { incoming: true, numbers: vec![BOB.into()], at: now(), body: "Hi".into(), read: false, failed: false };
            let id = e.take_sms(line, std::slice::from_ref(&m)).unwrap()[0];
            log("saved", format!("sms {id}"));
            assert_eq!(e.take_sms(line, &[m]).unwrap(), [id]);
            if let Some(m) = e.send_sms_here(SendSms { id: Id::new(), line, numbers: vec![BOB.into()], body: "Here".into() }).unwrap() {
                log("sent", format!("{} {}", m.id, m.at));
                e.report_sms(m.id, SmsReport::Sent).unwrap();
            }
            tokio::time::sleep(Duration::from_millis(3)).await;
        }
    };
    tokio::join!(sender, writer);
}

#[tokio::test(flavor = "multi_thread")]
async fn killing_the_app_loses_and_repeats_nothing() {
    let s = start().await;
    let home = s.space("Home").await;
    s.account(&s.asha, home, &address("asha")).await;
    let l = line(s.asha.id, "+919800000000");
    s.web(&s.asha, &[home], SaveLine { line: l.clone() }).await.unwrap();
    s.web(&s.asha, &[home], SaveCalendar { calendar: calendar(s.asha.id, "Mine") }).await.unwrap();
    let folder = tempfile::tempdir().unwrap();
    let c = open(folder.path(), never()).await;
    pair(&s, &c, &s.asha).await;
    c.close();
    drop(c);
    let read = |name: &str| std::fs::read_to_string(folder.path().join(name)).unwrap_or_default();
    let (mut kills, mut asked) = (0, vec![]);
    while kills < 40 || read("saved").lines().count() <= 400 {
        assert!(kills < 400, "only {} things", read("saved").lines().count());
        let mut child = Command::new(std::env::current_exe().unwrap()).args(["kill::worker", "--exact"]).env("ENGAGE_KILL_FOLDER", folder.path()).stdout(Stdio::null()).spawn().unwrap();
        // The web writes messages for the phone all the time.
        for _ in 0..3 {
            let r = SendSms { id: Id::new(), line: l.id, numbers: vec![BOB.into()], body: "From the web".into() };
            asked.push(s.web(&s.asha, &[home], r).await.unwrap().id);
            tokio::time::sleep(Duration::from_millis(40 + kills * 37 % 90)).await;
        }
        assert!(child.try_wait().unwrap().is_none(), "the worker stopped by itself");
        child.kill().unwrap();
        child.wait().unwrap();
        kills += 1;
    }
    let c = open(folder.path(), never()).await;
    let d = Device { t: Engage::new(c.workspace(c.homes()[0].id).await.unwrap()), c, _phone: None };
    d.sms_after_start().unwrap();
    d.sync().await;
    // What was asked for, but not begun, goes now.
    let mut sent: Vec<String> = read("sent").lines().map(String::from).collect();
    for m in d.take_sms_to_send(&[l.id]).await.unwrap() {
        sent.push(format!("{} {}", m.id, m.at));
        d.report_sms(m.id, SmsReport::Sent).unwrap();
    }
    for _ in 0..3 { d.sync().await; assert_eq!(d.take_sms_to_send(&[l.id]).await.unwrap(), []) }
    let other = Device::new(&s, &s.asha).await;
    let saved = read("saved");
    let times = sent.iter().fold(BTreeMap::<&str, u32>::new(), |mut all, l| { *all.entry(l.split(' ').next().unwrap()).or_default() += 1; all });
    assert!(times.values().all(|n| *n == 1), "sent twice: {times:?}");
    println!("{} things and {} messages after {kills} kills", saved.lines().count(), sent.len());
    for d in [&d, &other] {
        assert_eq!(d.refused().unwrap(), []);
        let (contacts, events, drafts, sms) = (d.rows::<ContactRow>(), d.rows::<EventRow>(), d.rows::<DraftRow>(), d.rows::<SmsRow>());
        for line in saved.lines() {
            let (what, id) = line.split_once(' ').unwrap();
            let there = match what {
                "contact" => contacts.iter().any(|c| c.id.to_string() == id),
                "event" => events.iter().any(|c| c.id.to_string() == id),
                "draft" => drafts.iter().any(|c| c.id.to_string() == id),
                _ => sms.iter().any(|c| c.id.to_string() == id),
            };
            assert!(there, "{line} is lost");
        }
        // All of it or nothing, and nothing twice.
        assert_eq!(d.rows::<ContactValueRow>().len(), contacts.len() * 2);
        for m in sms.iter().filter(|m| m.direction == "out") {
            let went = times.contains_key(&*m.id.to_string());
            // Killed after it was handed over, and before the phone could say how it went, or before it could be handed over.
            assert!(if went { ["sent", "unsure"].contains(&&*m.state) } else { m.state == "unsure" }, "{m:?} {went}");
        }
        assert!(asked.iter().all(|id| sms.iter().any(|m| m.id == *id)));
        let done = sms.iter().filter(|m| m.state == "sent").count();
        assert!(done > sent.len() / 2, "{done} of {}", sent.len());
    }
}
