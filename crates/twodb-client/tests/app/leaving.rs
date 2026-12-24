//! When the copy is deleted, and when it must not be.
use crate::common::{shop_api::*, *};
use std::{path::Path, sync::{Arc, atomic::{AtomicBool, Ordering::SeqCst}}, time::Duration};
use tokio::time::timeout;
use twodb_client::{MemorySecrets, Removal, Secrets, Unsent};
use twodb_contract::{Error, Result, Row};

/// Nothing of the workspace is left.
fn assert_gone(p: &Phone, home: twodb_client::HomeId) {
    assert!(!p.folder.path().join(home.to_string()).exists());
    for name in ["key", "database"] {
        assert_eq!(p.secrets.get(&format!("twodb.{home}.{name}")).unwrap(), None);
    }
    assert!(!String::from_utf8(std::fs::read(p.folder.path().join("homes.json")).unwrap()).unwrap().contains(&home.to_string()));
}

#[tokio::test(flavor = "multi_thread")]
async fn removed_access() {
    let s = start().await;
    let (user, key) = s.member("ben").await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &key).await;
    let phone9 = Phone::new();
    let (_cr, root) = phone9.connected(&s, &s.key).await;
    add(&w, "from ben");
    w.sync_now().await.unwrap();
    let mut watch = w.watch(&["shop__item"]).unwrap();
    root.call_json("kernel.member.remove", serde_json::json!({ "user": user })).await.unwrap();
    assert_eq!(w.sync_now().await.unwrap_err().code, "workspace.closed");
    let gone = timeout(Duration::from_secs(5), c.next_removed()).await.unwrap();
    assert_eq!((gone.why, gone.home.id), (Removal::AccessRemoved, w.home().id));
    eventually("gone", || c.homes().is_empty()).await;
    assert_gone(&p, w.home().id);
    assert_eq!(titles_error(&w), "workspace.closed");
    assert_eq!(watch.next().await, None);
    assert_eq!(c.workspace(w.home().id).await.err().unwrap().code, "workspace.closed");
    root.sync_now().await.unwrap();
    assert_eq!(titles(&root), ["from ben"], "nothing is deleted for others");
}
fn titles_error(w: &twodb_client::Workspace) -> String {
    w.read(|r| r.count(ItemRow::query())).unwrap_err().code.into_owned()
}

/// A call finds it out as well.
#[tokio::test(flavor = "multi_thread")]
async fn a_call_with_a_revoked_key() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    w.call_json("kernel.sign_out", serde_json::json!({})).await.unwrap();
    assert_eq!(w.call(Add { a: 1, b: 1 }).await.unwrap_err().code, "key.revoked");
    assert_eq!(timeout(Duration::from_secs(5), c.next_removed()).await.unwrap().why, Removal::AccessRemoved);
    assert_gone(&p, w.home().id);
}

#[tokio::test(flavor = "multi_thread")]
async fn errors_never_delete() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    let row = add(&w, "kept");
    w.sync_now().await.unwrap();
    s.net.set(Mode::Off);
    w.edit(|tx| tx.add(&row.id, ItemRow::QUANTITY, 1)).unwrap();
    let say = |code: &str| format!(r#"{{"jsonrpc":"2.0","id":null,"error":{{"code":-32000,"message":"No.","data":{{"code":"{code}"}}}}}}"#);
    let html = "<html>key.revoked</html>".to_string();
    let bodies = [
        ("401 Unauthorized", say("key.invalid")),
        ("401 Unauthorized", say("key.expired")),
        ("401 Unauthorized", say("user.disabled")),
        ("401 Unauthorized", html.clone()),
        ("404 Not Found", html.clone()),
        ("500 Internal Server Error", say("internal")),
        // Not the answer about a key.
        ("502 Bad Gateway", say("key.revoked")),
        ("302 Found", String::new()),
        ("200 OK", html),
        ("200 OK", String::new()),
    ];
    for (status, body) in bodies {
        s.net.says(status, &body);
        let e = w.sync_now().await.unwrap_err();
        assert_ne!(e.code, "workspace.closed", "{status} {body}");
        assert_eq!(titles(&w), ["kept"], "{status} {body}");
        assert!(w.state().unsent);
    }
    // A server that asks to wait.
    s.net.says("429 Too Many Requests", r#"{"error":{"code":-32000,"message":"Wait.","data":{"code":"too_many_requests","data":{"seconds":7}}}}"#);
    assert_eq!(w.sync_now().await.unwrap_err().code, "too_many_requests");
    s.net.set(Mode::Works);
    w.sync_now().await.unwrap();
    assert!(!w.state().unsent && c.homes().len() == 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn thirty_days() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    add(&w, "a");
    w.sync_now().await.unwrap();
    s.net.set(Mode::Off);
    add(&w, "not sent");
    let at = |days: i64| p.ahead.store(days * DAY + 60_000, SeqCst);
    for (days, left) in [(19, None), (20, Some(10)), (29, Some(1))] {
        at(days);
        w.sync_now().await.unwrap_err();
        assert_eq!((w.state().days_left, w.state().unsent), (left, true), "{days}");
    }
    c.close();
    let (c, w) = p.reopen().await;
    assert_eq!((w.state().days_left, w.state().unsent), (Some(1), true), "already at the start");
    // It answers in time.
    s.net.set(Mode::Works);
    w.sync_now().await.unwrap();
    assert_eq!(w.state().days_left, None);

    // While the app runs.
    s.net.set(Mode::Off);
    at(58);
    assert_eq!(w.sync_now().await.unwrap_err().code, "server.unreachable");
    assert_eq!(w.state().days_left, Some(1), "counted from the last time");
    c.close();
    at(59);
    let c2 = p.open().await;
    // At the start, without asking the server.
    let gone = timeout(Duration::from_secs(5), c2.next_removed()).await.unwrap();
    assert_eq!(gone.why, Removal::AwayTooLong);
    assert!(c2.homes().is_empty());
    assert_gone(&p, w.home().id);
    c2.close();

    p.ahead.store(0, SeqCst);
    s.net.set(Mode::Works);
    let (c, w) = p.connected(&s, &s.key).await;
    assert_eq!(titles(&w), ["a", "not sent"]);
    s.net.set(Mode::Off);
    at(31);
    w.sync_now().await.unwrap_err();
    assert_eq!(timeout(Duration::from_secs(5), c.next_removed()).await.unwrap().why, Removal::AwayTooLong);
    assert_gone(&p, w.home().id);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_lost_or_wrong_database_key() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    let name = format!("twodb.{}.database", w.home().id);
    add(&w, "a");
    w.sync_now().await.unwrap();
    assert!(!w.state().started_again);
    c.close();
    let good = p.secrets.get(&name).unwrap().unwrap();
    for wrong in [Some("11".repeat(32)), Some("nonsense".into()), None] {
        match &wrong {
            Some(v) => p.secrets.set(&name, v).unwrap(),
            None => p.secrets.delete(&name).unwrap(),
        }
        let (c, w) = p.reopen().await;
        assert!(w.state().started_again, "{wrong:?}");
        w.sync_now().await.unwrap();
        assert_eq!(titles(&w), ["a"], "{wrong:?}");
        let new = p.secrets.get(&name).unwrap().unwrap();
        assert!(new.len() == 64 && new != good && Some(&new) != wrong.as_ref());
        c.close();
    }
    let (_c, w) = p.reopen().await;
    assert!(!w.state().started_again);
}

/// A keychain that does not open at the moment.
struct Locked(MemorySecrets, AtomicBool);
impl Locked {
    fn check(&self) -> Result<()> {
        if self.1.load(SeqCst) { Err(Error::new("keychain.locked", "The keychain is locked.")) } else { Ok(()) }
    }
}
impl Secrets for Locked {
    fn get(&self, name: &str) -> Result<Option<String>> {
        self.check()?;
        self.0.get(name)
    }
    fn set(&self, name: &str, value: &str) -> Result<()> {
        self.check()?;
        self.0.set(name, value)
    }
    fn delete(&self, name: &str) -> Result<()> {
        self.check()?;
        self.0.delete(name)
    }
}
#[tokio::test(flavor = "multi_thread")]
async fn a_locked_keychain() {
    let s = start().await;
    let locked = Arc::new(Locked(MemorySecrets::default(), AtomicBool::new(false)));
    let p = Phone { secrets: locked.clone(), ..Phone::new() };
    let (c, w) = p.connected(&s, &s.key).await;
    s.net.set(Mode::Off);
    add(&w, "not sent");
    c.close();
    locked.1.store(true, SeqCst);
    let c = p.open().await;
    let id = c.homes()[0].id;
    assert_eq!(c.workspace(id).await.err().unwrap().code, "keychain.locked");
    // Nobody can look what is unsent, so the user is asked.
    let e = c.sign_out(id, false).await.unwrap_err();
    assert_eq!((&*e.code, e.data), ("workspace.unsent", Some(serde_json::json!({ "edits": true, "files": 0 }))));
    locked.1.store(false, SeqCst);
    let w = c.workspace(id).await.unwrap();
    assert_eq!(titles(&w), ["not sent"], "nothing was lost");

    // Signing out while it is locked: the rest is deleted at the next start.
    locked.1.store(true, SeqCst);
    assert_eq!(c.sign_out(id, true).await.unwrap_err().code, "keychain.locked");
    c.close();
    locked.1.store(false, SeqCst);
    let c = p.open().await;
    assert_eq!(c.homes().len(), 1, "it had not even started");
    assert!(!c.sign_out(id, true).await.unwrap(), "the server was not told");
    assert_gone(&p, id);
}

/// Deleting goes on after the app was killed in the middle of it.
#[tokio::test(flavor = "multi_thread")]
async fn half_deleted() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    c.close();
    let file = p.folder.path().join("homes.json");
    let mut homes: serde_json::Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    homes["homes"][0]["removing"] = "signed_out".into();
    std::fs::write(&file, homes.to_string()).unwrap();
    let c = p.open().await;
    assert!(c.homes().is_empty());
    assert_gone(&p, w.home().id);
}

/// The app was killed while deleting, before it could tell the user.
#[tokio::test(flavor = "multi_thread")]
async fn half_deleted_and_not_told() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    c.close();
    let file = p.folder.path().join("homes.json");
    let mut homes: serde_json::Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    homes["homes"][0]["removing"] = "away_too_long".into();
    homes["homes"][0]["unsent"] = serde_json::json!({ "edits": true, "files": 2 });
    std::fs::write(&file, homes.to_string()).unwrap();
    std::fs::remove_dir_all(p.folder.path().join(w.home().id.to_string())).unwrap();
    let c = p.open().await;
    let gone = timeout(Duration::from_secs(5), c.next_removed()).await.unwrap();
    assert_eq!((gone.why, gone.unsent), (Removal::AwayTooLong, Unsent { edits: true, files: 2 }));
    assert_gone(&p, w.home().id);
}

/// The files could not be deleted. Signing in again ends that first, and does not find old data.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn signing_in_after_half_deleting() {
    use std::os::unix::fs::PermissionsExt;
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    let id = w.home().id;
    let folder = p.folder.path().join(id.to_string());
    let allow = |mode| std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(mode)).unwrap();
    allow(0o500);
    let e = c.sign_out(id, false).await;
    allow(0o700);
    if e.is_ok() {
        return eprintln!("SKIPPED: root may delete everything");
    }
    assert!(c.homes().is_empty() && folder.join("data.db").exists());
    assert_eq!(s.pair(&c, &s.key).await, id);
    let w = c.workspace(id).await.unwrap();
    assert!(!w.state().started_again, "it is a new one, and nothing was lost");
    w.sync_now().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn signing_out() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    let key = p.secrets.get(&format!("twodb.{}.key", w.home().id)).unwrap().unwrap();
    s.server.identity().check_key(&key).await.unwrap();
    assert!(c.sign_out(w.home().id, false).await.unwrap());
    assert_eq!(s.server.identity().check_key(&key).await.unwrap_err().code, "key.revoked");
    assert_gone(&p, w.home().id);
    assert!(timeout(Duration::from_millis(200), c.next_removed()).await.is_err(), "the user did it, so there is nothing to tell");
}

/// Neither text nor keys can be read in any file, while the app runs and afterwards.
#[tokio::test(flavor = "multi_thread")]
async fn nothing_readable_on_the_disk() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    let word = "Zebrafish";
    let row = add(&w, &format!("{word} title"));
    let secret_note = note(s.user(), &format!("{word} {}", "note ".repeat(20_000)));
    w.edit(|tx| tx.insert(&secret_note)).unwrap();
    let photo = w.add_file(format!("{word} file").repeat(20_000).as_bytes(), "text/plain").unwrap();
    w.edit(|tx| {
        let row = tx.edit::<NoteRow>(&secret_note.id, |n| n.photo = Some(photo.id))?;
        tx.send_file(&photo, &row)
    })
    .unwrap();
    add(&w, "bad");
    w.sync_now().await.unwrap();
    // Sorting much needs room for temporary data.
    w.read(|r| r.all(NoteRow::query().order(NoteRow::TEXT.desc()))).unwrap();
    assert!(!w.refused().unwrap().is_empty());
    let keys: Vec<_> = ["key", "database"].iter().map(|n| p.secrets.get(&format!("twodb.{}.{n}", w.home().id)).unwrap().unwrap()).collect();
    let raw: Vec<u8> = (0..32).map(|i| u8::from_str_radix(&keys[1][2 * i..2 * i + 2], 16).unwrap()).collect();
    let check = |folder: &Path| {
        let all = on_disk(folder);
        assert!(all.iter().any(|f| f.0.ends_with("data.db")) && all.iter().any(|f| f.0.contains("/files/")), "{:?}", all.iter().map(|f| &f.0).collect::<Vec<_>>());
        for (name, bytes) in all {
            assert!(!name.contains(word) && !name.contains("text"), "{name}");
            let has = |what: &[u8]| bytes.windows(what.len()).any(|w| w == what);
            for text in [word, "SQLite format", "shop__item", "CREATE TABLE", "bad_word", &row.id.to_string(), &keys[0], &keys[1]] {
                assert!(!has(text.as_bytes()), "{text} is in {name}");
            }
            assert!(!has(&raw), "the key is in {name}");
        }
    };
    check(p.folder.path());
    c.close();
    check(p.folder.path());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o077;
        assert_eq!((mode(&p.folder.path().join(w.home().id.to_string())), mode(&p.folder.path().join("homes.json"))), (0, 0), "others cannot open it");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn one_app_at_a_time() {
    let p = Phone::new();
    let c = p.open().await;
    assert_eq!(twodb_client::Client::open(p.settings()).await.err().unwrap().code, "app.already_running");
    c.close();
    p.open().await;
}

/// Nothing is lost without a question or a message.
#[tokio::test(flavor = "multi_thread")]
async fn unsent_work_is_mentioned() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    let id = w.home().id;
    s.net.set(Mode::Off);
    let text = note(s.user(), "x");
    let photo = w.add_file(&b"x"[..], "a/b").unwrap();
    let row = NoteRow { photo: Some(photo.id), ..text };
    w.edit(|tx| tx.insert(&row).and_then(|_| tx.send_file(&photo, &row))).unwrap();
    let e = c.sign_out(id, false).await.unwrap_err();
    assert_eq!((&*e.code, e.data), ("workspace.unsent", Some(serde_json::json!({ "edits": true, "files": 1 }))));
    assert_eq!(c.homes().len(), 1, "nothing has happened");
    // The row is sent, but not its file: the storage of this server does not work.
    s.net.set(Mode::Works);
    w.sync_now().await.unwrap();
    assert_eq!(c.sign_out(id, false).await.unwrap_err().data, Some(serde_json::json!({ "edits": false, "files": 1 })));
    s.net.set(Mode::Off);
    add(&w, "not sent");

    // 30 days later. The app ends before the user was told.
    c.close();
    p.ahead.store(31 * DAY, SeqCst);
    let c = p.open().await;
    assert!(c.homes().is_empty());
    c.close();
    let c = p.open().await;
    let gone = timeout(Duration::from_secs(5), c.next_removed()).await.unwrap();
    assert_eq!((gone.why, gone.unsent, gone.home.id), (Removal::AwayTooLong, Unsent { edits: true, files: 1 }, id));
    c.close();
    let c = p.open().await;
    assert!(timeout(Duration::from_millis(200), c.next_removed()).await.is_err(), "only once");
    assert_gone_but_told(&p, id);
}
fn assert_gone_but_told(p: &Phone, home: twodb_client::HomeId) {
    assert_gone(p, home);
    assert!(p.secrets.get("twodb.signing_in").unwrap().is_none());
}

/// Removed while there was something that could not be sent any more.
#[tokio::test(flavor = "multi_thread")]
async fn removed_with_unsent_edits() {
    let s = start().await;
    let (user, key) = s.member("ben").await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &key).await;
    let q = Phone::new();
    let (_cr, root) = q.connected(&s, &s.key).await;
    s.net.set(Mode::Off);
    add(&w, "too late");
    s.net.set(Mode::Works);
    // The edit may be faster than the removal otherwise.
    c.close();
    root.call_json("kernel.member.remove", serde_json::json!({ "user": user })).await.unwrap();
    let c = p.open().await;
    let gone = timeout(Duration::from_secs(5), c.next_removed()).await.unwrap();
    assert_eq!((gone.why, gone.unsent), (Removal::AccessRemoved, Unsent { edits: true, files: 0 }));
    root.sync_now().await.unwrap();
    assert!(titles(&root).is_empty());
}

/// It is only told once although deleting goes on at the next start, and what was unsent stays known.
#[tokio::test(flavor = "multi_thread")]
async fn deleting_with_a_locked_keychain() {
    let s = start().await;
    let locked = Arc::new(Locked(MemorySecrets::default(), AtomicBool::new(false)));
    let p = Phone { secrets: locked.clone(), ..Phone::new() };
    let (c, w) = p.connected(&s, &s.key).await;
    s.net.set(Mode::Off);
    add(&w, "not sent");
    p.ahead.store(31 * DAY, SeqCst);
    locked.1.store(true, SeqCst);
    w.sync_now().await.unwrap_err();
    let gone = timeout(Duration::from_secs(5), c.next_removed()).await.unwrap();
    assert_eq!((gone.why, gone.unsent.edits), (Removal::AwayTooLong, true));
    assert!(!p.folder.path().join(w.home().id.to_string()).exists() && c.homes().is_empty());
    assert_eq!(c.workspace(w.home().id).await.err().unwrap().code, "workspace.closed");
    c.close();
    locked.1.store(false, SeqCst);
    let c = p.open().await;
    assert_gone(&p, w.home().id);
    assert!(timeout(Duration::from_millis(200), c.next_removed()).await.is_err());
}

/// After 30 days, but the keychain is locked at the start: the server cannot be asked, so nothing is deleted yet.
#[tokio::test(flavor = "multi_thread")]
async fn thirty_days_with_a_locked_keychain() {
    let s = start().await;
    let locked = Arc::new(Locked(MemorySecrets::default(), AtomicBool::new(false)));
    let p = Phone { secrets: locked.clone(), ..Phone::new() };
    let (c, w) = p.connected(&s, &s.key).await;
    s.net.set(Mode::Off);
    add(&w, "not sent");
    c.close();
    s.net.set(Mode::Works);
    p.ahead.store(31 * DAY, SeqCst);
    locked.1.store(true, SeqCst);
    let c = p.open().await;
    assert_eq!(c.homes().len(), 1);
    locked.1.store(false, SeqCst);
    let w = c.workspace(w.home().id).await.unwrap();
    w.sync_now().await.unwrap();
    assert_eq!((titles(&w), w.state().unsent), (vec!["not sent".to_string()], false));
}

#[tokio::test(flavor = "multi_thread")]
async fn starting_again_is_remembered_until_everything_is_there() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    let name = format!("twodb.{}.database", w.home().id);
    c.close();
    s.net.set(Mode::Off);
    p.secrets.delete(&name).unwrap();
    for _ in 0..2 {
        let (c, w) = p.reopen().await;
        assert!(w.state().started_again && w.state().last_sync.is_none());
        c.close();
    }
    s.net.set(Mode::Works);
    let (c, w) = p.reopen().await;
    w.sync_now().await.unwrap();
    assert!(w.state().started_again, "still shown");
    c.close();
    assert!(!p.reopen().await.1.state().started_again);
}

/// A clock that jumps deletes nothing and loses no edit.
#[tokio::test(flavor = "multi_thread")]
async fn a_wrong_clock() {
    let s = start().await;
    let p = Phone::new();
    p.ahead.store(-400 * DAY, SeqCst);
    let (c, w) = p.connected(&s, &s.key).await;
    let row = add(&w, "a");
    w.sync_now().await.unwrap();
    for days in [25, 0, -9000, 3] {
        p.ahead.store(days * DAY, SeqCst);
        w.edit(|tx| tx.add(&row.id, ItemRow::QUANTITY, 1).and_then(|_| tx.edit::<ItemRow>(&row.id, |i| i.title = format!("{days}")).map(|_| ()))).unwrap();
        s.net.set(Mode::Off);
        w.sync_now().await.unwrap_err();
        s.net.set(Mode::Works);
        w.sync_now().await.unwrap();
        assert!(!w.state().unsent && c.homes().len() == 1, "{days}");
    }
    let q = Phone::new();
    let (_c, other) = q.connected(&s, &s.key).await;
    let there = other.read(|r| r.get::<ItemRow>(&row.id)).unwrap().unwrap();
    assert_eq!((there.quantity, w.read(|r| r.get::<ItemRow>(&row.id)).unwrap().unwrap()), (4, there));

    // Years ahead at the start: the server is asked before anything is deleted.
    s.net.set(Mode::Off);
    w.edit(|tx| tx.add(&row.id, ItemRow::QUANTITY, 1)).unwrap();
    c.close();
    p.ahead.store(400 * DAY, SeqCst);
    s.net.set(Mode::Works);
    let (c, w) = p.reopen().await;
    w.sync_now().await.unwrap();
    assert_eq!(w.read(|r| r.get::<ItemRow>(&row.id)).unwrap().unwrap().quantity, 5);
    // It says no: the reason is the right one.
    let key = p.secrets.get(&format!("twodb.{}.key", w.home().id)).unwrap().unwrap();
    c.close();
    let body = r#"{"jsonrpc":"2.0","id":1,"method":"kernel.sign_out","params":{}}"#;
    reqwest::Client::new().post(format!("{}/api/rpc", s.url)).bearer_auth(&key).body(body).send().await.unwrap().error_for_status().unwrap();
    p.ahead.store(800 * DAY, SeqCst);
    let c = p.open().await;
    assert_eq!(c.next_removed().await.why, Removal::AccessRemoved);
}

/// Telling the server takes a while. What is written meanwhile would be lost, so it is refused.
#[tokio::test(flavor = "multi_thread")]
async fn no_edits_while_signing_out() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    s.net.set(Mode::StopAfter(50));
    let (c2, id) = (c.clone(), w.home().id);
    let out = tokio::spawn(async move { c2.sign_out(id, false).await });
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(w.edit(|tx| tx.insert(&note(s.user(), "x"))).unwrap_err().code, "workspace.closed");
    assert_eq!(timeout(Duration::from_secs(15), out).await.unwrap().unwrap(), Ok(false), "it does not wait for ever");
    assert_gone(&p, id);
    c.close();
    // If it does not happen, everything goes on.
    s.net.set(Mode::Works);
    let (c, w) = p.connected(&s, &s.key).await;
    s.net.set(Mode::Off);
    add(&w, "a");
    assert_eq!(c.sign_out(w.home().id, false).await.unwrap_err().code, "workspace.unsent");
    add(&w, "b");
}

/// Something else is wrong with the database, not its key. It must not be replaced by an empty one.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn a_database_that_does_not_open_is_kept() {
    use std::os::unix::fs::PermissionsExt;
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    s.net.set(Mode::Off);
    add(&w, "not sent");
    c.close();
    let id = w.home().id;
    let file = p.folder.path().join(id.to_string()).join("data.db");
    let allow = |mode| std::fs::set_permissions(&file, std::fs::Permissions::from_mode(mode)).unwrap();
    allow(0);
    if std::fs::read(&file).is_ok() {
        return eprintln!("SKIPPED: root may read everything");
    }
    let c = p.open().await;
    assert_eq!(c.workspace(id).await.err().unwrap().code, "internal");
    allow(0o600);
    let w = c.workspace(id).await.unwrap();
    assert_eq!((titles(&w), w.state().unsent, w.state().started_again), (vec!["not sent".to_string()], true, false));
}
