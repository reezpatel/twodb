//! With a real mail server. Set `DOVECOT` to its folder, see engage-core.
use crate::{*, servers::{made_up::Smtp, server::{Dovecot, Hand}}};

struct Real {
    t: T,
    smtp: Smtp,
    hand: Hand,
    account: AccountRow,
    _dovecot: Dovecot,
}
fn add(d: &Dovecot, smtp: &Smtp) -> AddImap {
    let s = |port| MailServer { host: "127.0.0.1".into(), port, security: Security::Tls };
    AddImap { account: None, address: "u@me.example".into(), name: "Asha".into(), user: "u".into(), password: "pw".into(), imap: s(d.tls), smtp: s(smtp.port) }
}
fn one(id: &str, subject: &str, more: &str) -> Vec<u8> {
    mail(id, "Bob <bob@else.example>", "u@me.example", subject, more, "Hello")
}
/// With two mails that are there already.
async fn start() -> Option<Real> {
    let d = Dovecot::start().await?;
    let (t, smtp, mut hand) = (T::start().await, Smtp::start().await, d.hand().await);
    hand.put("INBOX", "", 1, &one("old1", "Old", "")).await;
    hand.put("Outbox", "\\Seen", 2, &mail("old2", "u@me.example", "bob@else.example", "Re: Old", "In-Reply-To: <old1@test>\r\n", "Yes")).await;
    refused(t.asha().call(AddImap { password: "wrong".into(), ..add(&d, &smtp) }).await, "engage.cannot_connect");
    let account = t.asha().call(add(&d, &smtp)).await.unwrap();
    t.work().await;
    Some(Real { t, smtp, hand, account, _dovecot: d })
}

#[tokio::test]
async fn reading_and_answering() {
    let Some(mut r) = start().await else { return };
    let asha = r.t.asha();
    assert_eq!(asha.call(Start {}).await.unwrap().accounts[0].state, "ready");
    assert_eq!((r.t.shown(&asha, "inbox").await, r.t.k.emitted::<MailReceived>().await.len()), (vec!["Old:2".into()], 0));
    r.hand.put("INBOX", "", 5, &one("new1", "New", "")).await;
    r.hand.put("Spam", "", 6, &one("new2", "Bad", "")).await;
    r.t.later(6 * MINUTE).await;
    assert_eq!((r.t.shown(&asha, "inbox").await, r.t.shown(&asha, "spam").await), (vec!["New:1*".into(), "Old:2".into()], vec!["Bad:1*".into()]));

    let about = r.t.thread(&asha, "New").await.messages[0].id;
    let d = DraftRow { about: Some(about), kind: "reply".into(), bcc: twodb_sdk::Json(vec![person("hidden@else.example")]), ..draft(r.account.id, "bob@else.example", "Re: New") };
    asha.call(SaveDraft { draft: d.clone(), read_at: None }).await.unwrap();
    asha.call(SendDraft { id: d.id, at: Some(0) }).await.unwrap();
    r.t.work().await;
    assert_eq!(r.smtp.mails().len(), 1);
    assert!(String::from_utf8_lossy(&r.smtp.mails()[0]).contains("In-Reply-To: <new1@test>"));
    assert!(r.smtp.lines().iter().any(|l| l.starts_with("RCPT TO:<hidden@")));
    // The copy in the folder for sent mail is the same one.
    r.hand.run("SELECT Outbox").await;
    assert!(r.hand.run("UID SEARCH ALL").await.contains("SEARCH 1 2"));
    for _ in 0..3 {
        r.t.later(6 * MINUTE).await;
    }
    let c = r.t.thread(&asha, "New").await;
    assert_eq!((c.messages.len(), c.messages[1].bcc.0.len(), r.t.count("engage__message").await), (2, 1, 5));

    // The folder is a new one: everything is compared, and nothing is there twice.
    r.hand.run("CREATE Work").await;
    r.hand.put("Work", "", 7, &one("w1", "Work", "")).await;
    r.t.later(6 * MINUTE).await;
    r.hand.run("DELETE Work").await;
    tokio::time::sleep(Duration::from_millis(1100)).await;
    r.hand.run("CREATE Work").await;
    r.hand.put("Work", "", 7, &one("w1", "Work", "")).await;
    r.hand.put("Work", "", 8, &one("w2", "Second", "")).await;
    r.t.later(6 * MINUTE).await;
    assert_eq!(r.t.count("engage__message").await, 7);
    assert_eq!(asha.call(Start {}).await.unwrap().accounts[0].state, "ready");
}

#[tokio::test]
async fn an_answer_that_got_lost() {
    let Some(r) = start().await else { return };
    let asha = r.t.asha();
    r.smtp.set(|s| s.breaks_at = "end");
    let d = draft(r.account.id, "bob@else.example", "Lost");
    asha.call(SaveDraft { draft: d.clone(), read_at: None }).await.unwrap();
    asha.call(SendDraft { id: d.id, at: Some(0) }).await.unwrap();
    r.t.work().await;
    r.t.later(70_000).await;
    r.t.later(70_000).await;
    // It is not in the folder for sent mail, and SMTP cannot tell.
    assert_eq!((r.t.get("SELECT state FROM engage__draft").await, r.smtp.mails().len()), ("unsure".into(), 1));
    r.smtp.set(|s| s.breaks_at = "");
    asha.call(SendDraft { id: d.id, at: Some(0) }).await.unwrap();
    r.t.work().await;
    assert_eq!((r.t.get("SELECT state FROM engage__draft").await, r.smtp.mails().len()), ("sent".into(), 2));
}

/// With everything running, as on a server: a mail is there soon after it arrives, also after the account was added again.
#[tokio::test(flavor = "multi_thread")]
async fn waiting_for_new_mail() {
    let Some(mut r) = start().await else { return };
    let asha = r.t.asha();
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let kernel = r.t.k.kernel().clone();
    let running = tokio::spawn(async move { kernel.run(async { drop(stopped.await) }).await });
    let arrives = async |hand: &mut Hand, n: u32| {
        let subject = format!("Arrives {n}");
        hand.put("INBOX", "", 10 + n, &one(&format!("x{n}"), &subject, "")).await;
        for _ in 0..200 {
            if r.t.shown(&asha, "inbox").await.iter().any(|s| s.starts_with(&subject)) {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        false
    };
    assert!(arrives(&mut r.hand, 1).await && arrives(&mut r.hand, 2).await);
    // Another account starts all connections again.
    let other = address("other");
    asha.call(imap(&other, "pw")).await.unwrap();
    assert!(arrives(&mut r.hand, 3).await);
    asha.call(RemoveAccount { id: r.account.id }).await.unwrap();
    assert!(!r.t.shown(&asha, "inbox").await.iter().any(|s| s.starts_with("Arrives")));
    let _ = stop.send(());
    running.await.unwrap();
}
