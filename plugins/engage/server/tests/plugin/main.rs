//! The whole plugin with providers that are made up, and with Dovecot.
mod accounts;
mod background;
mod calendar;
mod contacts;
mod dovecot;
mod google;
#[path = "../../../core/tests/provider/google_things.rs"]
mod google_things;
mod invites;
mod links;
mod made_up;
mod reading;
mod receiving;
mod sending;
mod servers;
mod sms;

use engage::{Engage, use_providers};
use engage_api::*;
use engage_core::provider::Place;
use made_up::{MadeUp, now, world};
use std::{pin::pin, sync::{Mutex, Once, atomic::{AtomicU32, Ordering::SeqCst}}, task::Poll, time::Duration};
use twodb_sdk::{Error, Id, Result};
use twodb_sdk_test::{Caller, TestKernel, user};

const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;
/// Mails in tests came at this time, plus some minutes.
const THEN: i64 = 1_760_000_000_000;

/// Everything the plugin has written to the log.
static LOG: Mutex<Vec<u8>> = Mutex::new(vec![]);
struct Writer;
impl std::io::Write for Writer {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        LOG.lock().unwrap().extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
fn log() -> String {
    String::from_utf8_lossy(&LOG.lock().unwrap()).into_owned()
}

struct T {
    k: TestKernel,
}
/// Another one for each call, as the made-up providers belong to all tests.
fn address(name: &str) -> String {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    format!("{name}{}@me.example", NEXT.fetch_add(1, SeqCst))
}
#[track_caller]
fn refused<X>(r: Result<X>, code: &str) {
    match r {
        Err(e) if e.code == code => {}
        Err(e) => panic!("{} instead of {code}: {e} {:?}", e.code, e.detail),
        Ok(_) => panic!("it worked instead of {code}"),
    }
}
fn imap(address: &str, password: &str) -> AddImap {
    let s = |port| MailServer { host: "mail.example".into(), port, security: Security::Tls };
    AddImap { account: None, address: address.into(), name: "Asha".into(), user: String::new(), password: password.into(), imap: s(993), smtp: s(465) }
}
fn person(address: &str) -> Person {
    Person { name: String::new(), address: address.into() }
}
/// `more` are lines of the head.
fn mail(id: &str, from: &str, to: &str, subject: &str, more: &str, text: &str) -> Vec<u8> {
    format!("Message-ID: <{id}@test>\r\nFrom: {from}\r\nTo: {to}\r\nSubject: {subject}\r\n{more}\r\n{text}\r\n").into_bytes()
}
/// A text, a page with a picture in it, and a file.
fn with_file(id: &str, to: &str, name: &str, file: &[u8]) -> Vec<u8> {
    use base64::Engine;
    let b64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
    let head = "MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=x\r\n";
    let body = format!(
        "--x\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>See <b>this</b><img src=\"cid:pic1\"><img src=\"http://pictures.example/a.png?x=1&amp;y=2\"></p>\r\n--x\r\nContent-Type: image/png\r\nContent-ID: <pic1>\r\nContent-Disposition: inline; filename=pic.png\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n--x\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=\"{name}\"\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n--x--\r\n",
        b64(b"\x89PNG\r\n\x1a\npicture"), b64(file)
    );
    mail(id, "Bob <bob@else.example>", to, "A file", head, &body)
}

impl T {
    async fn start() -> T {
        static ONCE: Once = Once::new();
        ONCE.call_once(|| {
            use_providers(MadeUp);
            tracing_subscriber::fmt().with_env_filter("engage=trace,engage_core=trace,twodb_sdk=trace,twodb_kernel=trace").with_ansi(false).with_writer(|| Writer).init();
        });
        T { k: TestKernel::start(|k| k.private_hosts(vec!["127.0.0.1".into()]).plugin::<Engage>()).await }
    }
    fn asha(&self) -> Caller<'_> {
        self.k.as_user("asha").in_space("work")
    }
    fn bob(&self) -> Caller<'_> {
        self.k.as_user("bob").in_space("work")
    }
    async fn sql(&self, sql: &str) {
        let text = sql.to_string();
        self.k.workspace().transaction(move |c| c.execute_batch(&text).map_err(Error::internal)).await.unwrap_or_else(|e| panic!("{sql}: {:?}", e.detail));
    }
    /// The first column of each row, as text.
    async fn list(&self, sql: &str) -> Vec<String> {
        let text = sql.to_string();
        self.k
            .workspace()
            .transaction(move |c| {
                let mut q = c.prepare(&text).map_err(Error::internal)?;
                let rows = q.query_map([], |r| r.get::<_, Option<String>>(0)).map_err(Error::internal)?;
                rows.map(|r| r.map(|r| r.unwrap_or("null".into())).map_err(Error::internal)).collect::<Result<Vec<_>>>()
            })
            .await
            .unwrap_or_else(|e| panic!("{sql}: {:?}", e.detail))
    }
    async fn get(&self, sql: &str) -> String {
        self.list(sql).await.into_iter().next().unwrap_or("nothing".into())
    }
    async fn count(&self, what: &str) -> i64 {
        self.get(&format!("SELECT CAST(count(*) AS TEXT) FROM {what}")).await.parse().unwrap()
    }
    /// Does all work that is due. None may fail.
    async fn work(&self) -> Vec<String> {
        let done = self.k.run_jobs().await;
        for (name, e) in &done {
            assert_eq!(*e, None, "{name}");
        }
        done.into_iter().map(|d| d.0).collect()
    }
    /// Lets time pass, for the kernel and in all rows, and then does what is due.
    async fn later(&self, ms: i64) -> Vec<String> {
        self.pass(ms).await;
        self.work().await
    }
    async fn pass(&self, ms: i64) {
        let all = [
            ("cursor", "next_at"), ("cursor", "checked_at"), ("send", "next_at"), ("send", "first_at"), ("send", "began_at"), ("draft", "send_at"), ("bin", "since"),
            ("thread", "snoozed_until"), ("account", "access_until"), ("push", "next_at"), ("source", "next_at"),
        ];
        let sql: Vec<_> = all.iter().map(|(t, c)| format!("UPDATE engage__{t} SET {c} = {c} - {ms} WHERE {c} > 0")).collect();
        self.sql(&sql.join(";")).await;
        self.sql(&format!("UPDATE engage__sms SET at = at - {ms}; UPDATE _kernel_kv SET value = CAST(CAST(CAST(CAST(value AS TEXT) AS INTEGER) - {ms} AS TEXT) AS BLOB) WHERE key = 'soon'")).await;
        self.k.wait(Duration::from_millis(ms as u64));
    }
    /// Does all work, but stops after so many steps, as if the server had crashed. `false` if it was done before.
    async fn crash_after(&self, steps: usize) -> bool {
        let mut left = steps;
        let mut done = false;
        {
            let mut work = pin!(self.k.run_jobs());
            std::future::poll_fn(|cx| {
                if left == 0 {
                    return Poll::Ready(());
                }
                left -= 1;
                match work.as_mut().poll(cx) {
                    Poll::Ready(_) => {
                        done = true;
                        Poll::Ready(())
                    }
                    Poll::Pending => Poll::Pending,
                }
            })
            .await;
        }
        // A transaction that has begun still ends.
        tokio::time::sleep(Duration::from_millis(3)).await;
        // What the kernel does at the next start.
        self.sql("UPDATE _kernel_job SET state = 3, error = 'stopped' WHERE state = 1 AND tries >= most; UPDATE _kernel_job SET state = 0 WHERE state = 1").await;
        !done
    }

    /// An account whose old mail is here already.
    async fn account(&self, who: &Caller<'_>, address: &str) -> AccountRow {
        let a = who.call(imap(address, "pw")).await.unwrap();
        self.work().await;
        who.call(Start {}).await.unwrap().accounts.into_iter().find(|x| x.id == a.id).unwrap()
    }
    /// A new mail in the inbox, `minutes` after the others.
    async fn mail(&self, address: &str, minutes: i64, bytes: Vec<u8>) {
        self.put(address, Place::Inbox, minutes, bytes).await;
    }
    async fn put(&self, address: &str, place: Place, minutes: i64, bytes: Vec<u8>) {
        world(address, |w| w.put(place, THEN + minutes * MINUTE, false, bytes));
        self.later(11 * MINUTE).await;
    }
    async fn threads(&self, who: &Caller<'_>, view: &str) -> Vec<ThreadInfo> {
        who.call(list(view)).await.unwrap().threads
    }
    /// `subject:messages` of a list, with a star behind the unread ones.
    async fn shown(&self, who: &Caller<'_>, view: &str) -> Vec<String> {
        self.threads(who, view).await.iter().map(|t| format!("{}:{}{}", t.thread.subject, t.thread.messages, if t.unread { "*" } else { "" })).collect()
    }
    async fn thread(&self, who: &Caller<'_>, subject: &str) -> ThreadDetails {
        let all = self.threads(who, "all").await;
        let more = [self.threads(who, "trash").await, self.threads(who, "spam").await].concat();
        let t = all.into_iter().chain(more).find(|t| t.thread.subject == subject).unwrap_or_else(|| panic!("no {subject}"));
        who.call(GetThread { id: t.thread.id, older_texts: false }).await.unwrap()
    }
}
fn list(view: &str) -> ListThreads {
    ListThreads { view: view.into(), accounts: vec![], label: None, unread_only: false, after: None, count: 50 }
}
fn change(id: Id<ThreadRow>) -> ChangeThreads {
    ChangeThreads { ids: vec![id], place: None, read: None, starred: None, muted: None, snooze: None, add_labels: vec![], remove_labels: vec![] }
}
fn draft(account: Id<AccountRow>, to: &str, subject: &str) -> DraftRow {
    DraftRow {
        id: Id::new(), owner_id: user("asha"), account_id: account, identity_id: None, about: None, kind: "new".into(), recipients: twodb_sdk::Json(vec![person(to)]), cc: Default::default(),
        bcc: Default::default(), subject: subject.into(), html: "<p>Hello</p>".into(), state: "draft".into(), send_at: None, problem: None, edited_at: 0,
    }
}
