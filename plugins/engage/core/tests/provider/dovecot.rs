//! Against Dovecot. Set `DOVECOT` to its folder, e.g. of `nix build --no-link --print-out-paths nixpkgs#dovecot`.
use crate::made_up::{Cable, Cert, Smtp, account, at, cert, connector, mail, outgoing};
use engage_core::provider::{Mail, PageSize, Place, ProviderError, Raw, Sent, imap::{Imap, Security}};
use std::{collections::BTreeSet, process::Command, sync::atomic::{AtomicU32, Ordering::SeqCst}, time::{Duration, Instant}};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use twodb_http::Stream;

struct Dovecot {
    dir: tempfile::TempDir,
    program: String,
    child: std::process::Child,
    cert: Cert,
    tls: u16,
    plain: u16,
}
impl Drop for Dovecot {
    fn drop(&mut self) {
        let _ = Command::new(format!("{}/bin/doveadm", self.program)).arg("-c").arg(self.dir.path().join("conf")).arg("stop").output();
        let _ = self.child.wait();
    }
}
fn id(what: &str) -> String {
    String::from_utf8(Command::new("id").arg(what).output().unwrap().stdout).unwrap().trim().into()
}
/// Below those that the system gives to others, or a test running at the same time could get it first.
fn free() -> u16 {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    loop {
        let port = (10_000 + (std::process::id() * 40 + NEXT.fetch_add(1, SeqCst)) % 20_000) as u16;
        if std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return port;
        }
    }
}
impl Dovecot {
    async fn start() -> Option<Dovecot> {
        let Ok(program) = std::env::var("DOVECOT") else {
            eprintln!("skipped: DOVECOT is not set");
            return None;
        };
        // Its sockets need a short path.
        let dir = tempfile::Builder::new().prefix("dove").tempdir_in("/tmp").unwrap();
        let (d, cert, tls, plain) = (dir.path().display().to_string(), cert(), free(), free());
        std::fs::write(format!("{d}/cert"), &cert.pem).unwrap();
        std::fs::write(format!("{d}/key"), &cert.key).unwrap();
        let (user, group, uid, gid) = (id("-un"), id("-gn"), id("-u"), id("-g"));
        let conf = format!("
dovecot_config_version = 2.4.0
dovecot_storage_version = 2.4.0
base_dir = {d}/base
state_dir = {d}/state
log_path = {d}/log
protocols = imap
listen = 127.0.0.1
ssl_server_cert_file = {d}/cert
ssl_server_key_file = {d}/key
default_internal_user = {user}
default_internal_group = {group}
default_login_user = {user}
mail_uid = {uid}
mail_gid = {gid}
first_valid_uid = 1
mail_home = {d}/mail/%{{user}}
mail_driver = maildir
mail_path = ~/Maildir
passdb static {{
  password = pw
}}
service anvil {{
  chroot =
}}
service imap-login {{
  chroot =
  inet_listener imap {{
    port = {plain}
  }}
  inet_listener imaps {{
    port = {tls}
  }}
}}
namespace inbox {{
  inbox = yes
  separator = /
  mailbox Outbox {{
    special_use = \\Sent
    auto = create
  }}
  mailbox Drafts {{
    special_use = \\Drafts
    auto = create
  }}
  mailbox Spam {{
    special_use = \\Junk
    auto = create
  }}
  mailbox Trash {{
    special_use = \\Trash
    auto = create
  }}
}}
");
        std::fs::write(format!("{d}/conf"), conf).unwrap();
        let child = Command::new(format!("{program}/bin/dovecot")).args(["-F", "-c", &format!("{d}/conf")]).spawn().unwrap();
        let me = Dovecot { dir, program, child, cert, tls, plain };
        for _ in 0..100 {
            if tokio::net::TcpStream::connect(("127.0.0.1", tls)).await.is_ok() {
                return Some(me);
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("Dovecot did not start: {}", std::fs::read_to_string(me.dir.path().join("log")).unwrap_or_default());
    }
    fn mail(&self) -> Imap {
        self.through(self.tls)
    }
    fn through(&self, port: u16) -> Imap {
        let s = at(port, Security::Tls, &self.cert.print);
        Imap::new(connector(), account(s.clone(), s, "u"))
    }
    async fn hand(&self) -> Hand {
        let s = connector().accept("127.0.0.1", &self.cert.print).unwrap().tls("127.0.0.1", self.tls).await.unwrap();
        let mut h = Hand(BufReader::new(s));
        h.line().await;
        h.run("LOGIN u pw").await;
        h
    }
}
/// Another mail program of the same user.
struct Hand(BufReader<Box<dyn Stream>>);
impl Hand {
    async fn line(&mut self) -> String {
        let mut l = vec![];
        self.0.read_until(b'\n', &mut l).await.unwrap();
        String::from_utf8_lossy(&l).into()
    }
    async fn run(&mut self, command: &str) -> String {
        self.0.write_all(format!("t {command}\r\n").as_bytes()).await.unwrap();
        self.done(command).await
    }
    async fn done(&mut self, command: &str) -> String {
        self.0.flush().await.unwrap();
        let mut all = String::new();
        loop {
            let l = self.line().await;
            assert!(!l.is_empty(), "closed after {command}");
            if let Some(end) = l.strip_prefix("t ") {
                assert!(end.starts_with("OK"), "{command}: {end}");
                return all;
            }
            all += &l;
        }
    }
    /// `at` are minutes in January 2024.
    async fn put(&mut self, folder: &str, flags: &str, at: u32, bytes: &[u8]) {
        let head = format!("t APPEND \"{folder}\" ({flags}) \"{:02}-Jan-2024 {:02}:{:02}:00 +0000\" {{{}+}}\r\n", 1 + at / 1440, at / 60 % 24, at % 60, bytes.len());
        self.0.write_all(head.as_bytes()).await.unwrap();
        self.0.write_all(bytes).await.unwrap();
        self.0.write_all(b"\r\n").await.unwrap();
        self.done("APPEND").await;
    }
}
fn number(m: &Raw) -> u32 {
    String::from_utf8_lossy(&m.bytes[..200.min(m.bytes.len())]).split_once("Subject: Mail ").unwrap().1.split_once("\r\n").unwrap().0.parse().unwrap()
}
fn numbers(mails: &[Raw]) -> Vec<u32> {
    mails.iter().map(number).collect()
}
/// Asks again after each error, as the plugin does.
async fn all_old(m: &Imap, mut on_error: impl FnMut()) -> Vec<Raw> {
    let (mut all, mut page) = (vec![], None);
    loop {
        match m.old(page.as_deref()).await {
            Ok(b) => {
                all.extend(b.mails);
                page = b.next;
                if page.is_none() {
                    return all;
                }
            }
            Err(ProviderError::Connection { .. }) => on_error(),
            Err(e) => panic!("{e:?}"),
        }
    }
}
/// Mails 1 to 40, spread over folders. The higher the newer.
async fn filled(h: &mut Hand) {
    for f in ["Entw&APw-rfe", "B&APw-ro/Projekt \\\"X\\\"", "Work"] {
        h.run(&format!("CREATE \"{f}\"")).await;
    }
    for n in 1..=40 {
        let folder = ["INBOX", "Outbox", "Work", "B&APw-ro/Projekt \\\"X\\\"", "Spam", "Trash", "Entw&APw-rfe"][n as usize % 7];
        h.put(folder, if n % 2 == 0 { "\\Seen" } else { "" }, n, &mail(n, "")).await;
    }
    h.put("Drafts", "\\Draft", 99, &mail(99, "")).await;
    // Gaps in the numbers.
    h.run("SELECT INBOX").await;
    h.run("STORE 2:3 +FLAGS (\\Deleted)").await;
    h.run("EXPUNGE").await;
    h.run("CLOSE").await;
}

#[tokio::test]
async fn reading_everything() {
    let Some(d) = Dovecot::start().await else { return };
    let mut h = d.hand().await;
    filled(&mut h).await;
    let want: Vec<u32> = (1..=40).rev().filter(|n| ![14, 21].contains(n)).collect();
    for (mails, bytes) in [(50, 1 << 20), (7, 1 << 20), (1, 1 << 20), (50, 400), (50, 1)] {
        let m = d.mail().pages(PageSize { mails, bytes });
        assert_eq!(numbers(&all_old(&m, || panic!()).await), want, "{mails} {bytes}");
    }
    let m = d.mail();
    let all = all_old(&m, || panic!()).await;
    for r in &all {
        let n = number(r);
        // "Entwürfe" is a folder like any other, as the real one has a mark.
        let place = [Place::Inbox, Place::Sent, Place::Archive, Place::Archive, Place::Spam, Place::Trash, Place::Archive][n as usize % 7];
        assert_eq!((r.place, r.read, r.at), (place, n % 2 == 0, 1_704_067_200_000 + i64::from(n) * 60_000), "{n}");
        assert_eq!(r.bytes, mail(n, ""));
    }
    let (mut ids, mut page) = (BTreeSet::new(), None);
    loop {
        let (some, next) = m.ids(page.as_deref()).await.unwrap();
        ids.extend(some);
        page = next;
        if page.is_none() {
            break;
        }
    }
    assert_eq!(ids, all.iter().map(|m| m.remote_id.clone()).collect());
    for r in &all {
        let again = m.get(&r.remote_id).await.unwrap().unwrap();
        assert_eq!((&again.bytes, again.place, again.read, again.at), (&r.bytes, r.place, r.read, r.at));
    }
    let one = &all[0].remote_id;
    let (validity, rest) = one.split_once('.').unwrap();
    for gone in [format!("1{validity}.{rest}"), format!("{validity}.999.{}", rest.split_once('.').unwrap().1), format!("{validity}.1.Nowhere"), "odd".into()] {
        assert!(m.get(&gone).await.unwrap().is_none(), "{gone}");
    }
    // Nothing was changed by reading.
    h.run("SELECT Work").await;
    let flags = h.run("FETCH 1:* FLAGS").await;
    assert_eq!((flags.matches("\\Seen").count(), flags.matches("FETCH").count()), (3, 6), "{flags}");
}

#[tokio::test]
async fn new_mail_in_all_folders() {
    let Some(d) = Dovecot::start().await else { return };
    let mut h = d.hand().await;
    filled(&mut h).await;
    let m = d.mail().pages(PageSize { mails: 3, bytes: 1 << 20 });
    let mut cursor = m.new(None).await.unwrap().cursor;
    assert!(m.new(cursor.as_deref()).await.unwrap().mails.is_empty());

    h.run("CREATE Later").await;
    for (n, f) in [(50, "INBOX"), (51, "Work"), (52, "Later"), (53, "Spam"), (54, "Outbox"), (55, "INBOX"), (56, "Drafts"), (57, "Work"), (58, "INBOX")] {
        h.put(f, "", n, &mail(n, "")).await;
    }
    // One is gone again before we look, also the last one of a folder.
    h.run("SELECT INBOX").await;
    h.run("UID SEARCH ALL").await;
    h.run("STORE * +FLAGS (\\Deleted)").await;
    h.run("EXPUNGE").await;
    let (mut found, mut rounds) = (vec![], 0);
    loop {
        let b = m.new(cursor.as_deref()).await.unwrap();
        assert!(b.mails.len() <= 3);
        // Asking twice with the same cursor gives the same, as after a crash.
        assert_eq!(numbers(&m.new(cursor.as_deref()).await.unwrap().mails), numbers(&b.mails));
        found.extend(numbers(&b.mails));
        cursor = b.cursor;
        rounds += 1;
        if b.next.is_none() {
            break;
        }
        assert!(rounds < 10);
    }
    found.sort();
    assert_eq!(found, [50, 51, 52, 53, 54, 55, 57]);

    h.run("DELETE Later").await;
    assert!(m.new(cursor.as_deref()).await.unwrap().mails.is_empty(), "a folder that is gone is fine");
    h.run("CLOSE").await;
    h.run("DELETE Work").await;
    tokio::time::sleep(Duration::from_millis(1100)).await;
    h.run("CREATE Work").await;
    h.put("Work", "", 60, &mail(60, "")).await;
    assert_eq!(m.new(cursor.as_deref()).await.unwrap_err(), ProviderError::CursorGone, "new numbers for the same folder");
    assert_eq!(m.new(Some("odd")).await.unwrap_err(), ProviderError::CursorGone);
}

#[tokio::test]
async fn the_connection_breaks_anywhere() {
    let Some(d) = Dovecot::start().await else { return };
    let mut h = d.hand().await;
    let before = d.mail().new(None).await.unwrap().cursor;
    filled(&mut h).await;
    let cable = Cable::to(d.tls).await;
    let want: Vec<u32> = (1..=40).rev().filter(|n| ![14, 21].contains(n)).collect();
    let mut errors = 0;
    // Each connection lasts a little longer than the one before, until one is long enough for a page. So it breaks nearly everywhere.
    let mut longer = || {
        errors += 1;
        assert!(cable.cut_after.fetch_add(389, SeqCst) < 100_000, "it never works");
    };
    for start in [500, 600, 700] {
        let m = d.through(cable.port).pages(PageSize { mails: 4, bytes: 1 << 20 });
        cable.cut_after.store(start, SeqCst);
        assert_eq!(numbers(&all_old(&m, &mut longer).await), want);

        cable.pull();
        cable.cut_after.store(start, SeqCst);
        let (mut cursor, mut found) = (before.clone(), vec![]);
        loop {
            match m.new(cursor.as_deref()).await {
                Ok(b) => {
                    found.extend(numbers(&b.mails));
                    cursor = b.cursor;
                    if b.next.is_none() {
                        break;
                    }
                }
                Err(ProviderError::Connection { .. }) => longer(),
                Err(e) => panic!("{e:?}"),
            }
        }
        found.sort();
        found.reverse();
        assert_eq!(found, want);
    }
    println!("{errors} errors, {} connections", cable.connections.load(SeqCst));
    assert!(errors > 60);
}

#[tokio::test]
async fn waiting_for_new_mail() {
    let Some(d) = Dovecot::start().await else { return };
    let mut h = d.hand().await;
    let cable = Cable::to(d.tls).await;
    let m = d.through(cable.port).renew_after(Duration::from_millis(400));
    assert!(m.wait().await.unwrap(), "nobody knows what came before");
    let start = Instant::now();
    let (new, ()) = tokio::join!(m.wait(), async {
        // Longer than one IDLE.
        tokio::time::sleep(Duration::from_millis(1500)).await;
        h.put("INBOX", "", 1, &mail(1, "")).await;
    });
    assert!(new.unwrap());
    assert!((1500..4000).contains(&start.elapsed().as_millis()), "{:?}", start.elapsed());
    assert_eq!(cable.connections.load(SeqCst), 1);
    // Between two waits.
    h.put("INBOX", "", 2, &mail(2, "")).await;
    tokio::time::timeout(Duration::from_secs(3), m.wait()).await.unwrap().unwrap();
    // Nothing new.
    assert!(tokio::time::timeout(Duration::from_secs(1), m.wait()).await.is_err());

    // Given up in the middle, so the next one connects again. Whether something is new is not known now.
    assert!(m.wait().await.unwrap());
    let (broken, ()) = tokio::join!(m.wait(), async {
        tokio::time::sleep(Duration::from_millis(300)).await;
        cable.pull();
    });
    assert!(matches!(broken, Err(ProviderError::Connection { .. })));
    assert!(tokio::time::timeout(Duration::from_secs(1), m.wait()).await.is_err(), "nothing came while it was away");
    h.put("INBOX", "", 3, &mail(3, "")).await;
    assert!(tokio::time::timeout(Duration::from_secs(3), m.wait()).await.unwrap().unwrap(), "this one came while it was away");
}

#[tokio::test]
async fn sending_and_signing_in() {
    let Some(d) = Dovecot::start().await else { return };
    let smtp = Smtp::start().await;
    for (port, security) in [(d.tls, Security::Tls), (d.plain, Security::StartTls)] {
        let m = Imap::new(connector(), account(at(port, security, &d.cert.print), smtp.server(), "u"));
        m.check().await.unwrap();
        let mut a = account(at(port, security, &d.cert.print), smtp.server(), "u");
        a.password = "no".into();
        let e = Imap::new(connector(), a).check().await.unwrap_err();
        assert_eq!((e.server, &*e.code), ("imap", "sign_in.refused"));
    }
    let m = Imap::new(connector(), account(at(d.tls, Security::Tls, &d.cert.print), smtp.server(), "u"));
    let before = m.new(None).await.unwrap().cursor;
    let Sent::Yes { remote_id: Some(id), .. } = m.send(&outgoing(5, "ü\n.\n")).await.unwrap() else { panic!() };
    let copy = m.get(&id).await.unwrap().unwrap();
    assert_eq!((copy.place, copy.read, number(&copy)), (Place::Sent, true, 5));
    assert_eq!(copy.bytes, smtp.mails()[0]);
    assert_eq!(m.was_sent("5@made.up").await.unwrap(), Some(true));
    assert_eq!(m.was_sent("6@made.up").await.unwrap(), None);
    let new = m.new(before.as_deref()).await.unwrap();
    assert_eq!(new.mails.iter().map(|m| &m.remote_id).collect::<Vec<_>>(), [&id], "the plugin sees that it knows it");
}

#[tokio::test]
async fn a_very_large_mail_comes_alone() {
    let Some(d) = Dovecot::start().await else { return };
    let mut h = d.hand().await;
    let line = format!("{}\r\n", "x".repeat(76));
    for (n, size) in [(1, 1), (2, 40 << 20), (3, 12 << 20), (4, 12 << 20), (5, 1)] {
        h.put("INBOX", "", n, &mail(n, &line.repeat(size / 78 + 1))).await;
    }
    // Larger than what we take.
    h.put("INBOX", "", 6, &mail(6, &line.repeat((101 << 20) / 78))).await;
    let m = d.mail();
    let (mut page, mut pages) = (None, vec![]);
    loop {
        let b = m.old(page.as_deref()).await.unwrap();
        pages.push(numbers(&b.mails));
        if number(&b.mails[0]) == 6 {
            assert_eq!(b.mails[0].bytes.len(), 100 << 20, "it is cut");
        }
        page = b.next;
        if page.is_none() {
            break;
        }
    }
    assert_eq!(pages, [vec![6], vec![5, 4], vec![3], vec![2], vec![1]]);
}
