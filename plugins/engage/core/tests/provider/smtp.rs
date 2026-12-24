use crate::made_up::{Cable, OldImap, Smtp, account, at, connector, outgoing};
use engage_core::provider::{Mail, Outgoing, ProviderError, Sent, imap::{Imap, Security}};
use std::{sync::atomic::Ordering::SeqCst, time::Duration};

async fn both() -> (Smtp, OldImap, Imap) {
    let (smtp, imap) = (Smtp::start().await, OldImap::start(&["INBOX", "Sent"]).await);
    let mail = Imap::new(connector(), account(imap.server(), smtp.server(), "u"));
    (smtp, imap, mail)
}

#[tokio::test]
async fn a_mail_arrives_as_it_is_and_is_copied_once() {
    let (smtp, imap, mail) = both().await;
    let text = ".\r\n..two\r\n.\nü alone\n\r\n.";
    let m = outgoing(1, text);
    // The server has no UIDPLUS, so the number is found by searching.
    assert_eq!(mail.send(&m).await.unwrap(), Sent::Yes { remote_id: Some("7.1.Sent".into()), header_id: None });
    let want = String::from_utf8(m.bytes.to_vec()).unwrap().replace("\r\n", "\n").replace('\n', "\r\n") + "\r\n";
    assert_eq!(String::from_utf8(smtp.mails()[0].clone()).unwrap(), want);
    let sent = imap.set(|s| s.folders[1].1.clone());
    assert_eq!(sent.len(), 1);
    assert_eq!(String::from_utf8(sent[0].1.clone()).unwrap(), want);
    let lines = smtp.lines();
    assert!(lines.contains(&"MAIL FROM:<a@made.up> SIZE=153 BODY=8BITMIME".to_string()) || lines.iter().any(|l| l.ends_with(&format!("SIZE={} BODY=8BITMIME", want.len()))), "{lines:?}");
    assert!(lines.contains(&"RCPT TO:<hidden@made.up>".into()));

    assert_eq!(mail.was_sent("<1@made.up>").await.unwrap(), Some(true));
    assert_eq!(mail.was_sent("<2@made.up>").await.unwrap(), None, "SMTP cannot know");
    // A server that puts it there itself.
    imap.set(|s| s.folders[1].1.push((9, outgoing(3, "").bytes.to_vec())));
    assert_eq!(mail.send(&outgoing(3, "")).await.unwrap(), Sent::Yes { remote_id: Some("7.9.Sent".into()), header_id: None });
    assert_eq!(imap.set(|s| s.folders[1].1.len()), 2);
}

#[tokio::test]
async fn a_failed_copy_is_not_a_failed_mail() {
    let (smtp, imap, mail) = both().await;
    imap.set(|s| s.says.push(("APPEND".into(), "NO [OVERQUOTA] full".into())));
    assert_eq!(mail.send(&outgoing(1, "")).await.unwrap(), Sent::Yes { remote_id: None, header_id: None });
    imap.set(|s| s.folders.pop());
    assert_eq!(mail.send(&outgoing(2, "")).await.unwrap(), Sent::Yes { remote_id: None, header_id: None });
    imap.set(|s| s.says = vec![("LOGIN".into(), "NO [AUTHENTICATIONFAILED] no".into())]);
    let fresh = Imap::new(connector(), account(imap.server(), smtp.server(), "u"));
    assert_eq!(fresh.send(&outgoing(3, "")).await.unwrap(), Sent::Yes { remote_id: None, header_id: None });
    assert_eq!(smtp.mails().len(), 3);
}

#[tokio::test]
async fn broken_connections() {
    let (smtp, imap, mail) = both().await;
    for at in ["EHLO", "AUTH", "MAIL", "RCPT", "DATA"] {
        smtp.set(|s| s.breaks_at = at);
        let e = mail.send(&outgoing(1, "")).await.unwrap_err();
        assert!(matches!(e, ProviderError::Connection { .. }), "{at}: {e:?}");
    }
    assert_eq!(smtp.mails().len(), 0);
    // While it is being written. So large that it does not fit into any buffer on the way.
    smtp.set(|s| (s.breaks_at, s.can) = ("text", vec!["AUTH PLAIN"]));
    let e = mail.send(&outgoing(1, &"a line\r\n".repeat(4 << 20))).await.unwrap_err();
    assert!(matches!(e, ProviderError::Connection { .. }), "{e:?}");
    smtp.set(|s| s.breaks_at = "end");
    assert_eq!(mail.send(&outgoing(1, "")).await.unwrap(), Sent::Unsure);
    assert_eq!(smtp.mails().len(), 1, "it was sent, but we cannot know");
    assert_eq!(imap.set(|s| s.folders[1].1.len()), 0, "so there is no copy that says it was");
}

#[tokio::test]
async fn refused() {
    let (smtp, _imap, mail) = both().await;
    let later = ProviderError::Later { seconds: 300 };
    let no = |why: &str| ProviderError::Refused { why: why.into() };
    for (at, says, error) in [
        ("MAIL", "550 not you", no("not you")),
        ("RCPT TO:<hidden", "550-5.1.1 nobody\r\n550 here", no("hidden@made.up: 5.1.1 nobody here")),
        ("RCPT TO:<hidden", "450 busy", later.clone()),
        ("DATA", "554 no", no("no")),
        ("end", "552 looks like spam", no("looks like spam")),
        ("end", "451 later", later.clone()),
        ("AUTH", "454 too many", later.clone()),
        ("AUTH", "535 wrong", ProviderError::SignIn),
    ] {
        smtp.set(|s| s.says = vec![(at, says)]);
        assert_eq!(mail.send(&outgoing(1, "")).await.unwrap_err(), error, "{at} {says}");
    }
    smtp.set(|s| s.says.clear());
    smtp.lines();
    let try_it = async |f: fn(&mut Outgoing)| {
        let mut m = outgoing(1, "");
        f(&mut m);
        mail.send(&m).await.unwrap_err()
    };
    assert_eq!(try_it(|m| m.recipients.clear()).await, no("It has no recipients."));
    assert!(matches!(try_it(|m| m.recipients[0] = "a@b>\r\nRCPT TO:<x@y".into()).await, ProviderError::Refused { .. }));
    assert!(matches!(try_it(|m| m.sender = "".into()).await, ProviderError::Refused { .. }));
    assert_eq!(try_it(|m| m.bytes = vec![b'a'; 1_000_001].into()).await, no("It is too large. This server takes at most 0 MB."));
    assert_eq!(try_it(|m| m.recipients[0] = "ü@made.up".into()).await, no("This server cannot send to or from ü@made.up, because of its letters."));
    assert!(smtp.lines().iter().all(|l| !l.starts_with("MAIL") && !l.starts_with("RCPT")));
    assert!(smtp.mails().is_empty());
}

#[tokio::test]
async fn ways_to_sign_in() {
    let (smtp, _imap, mail) = both().await;
    for can in [vec!["AUTH LOGIN"], vec!["AUTH=LOGIN PLAIN", "SMTPUTF8"], vec!["AUTH PLAIN"]] {
        smtp.set(|s| s.can = can);
        assert!(matches!(mail.send(&outgoing(1, "")).await.unwrap(), Sent::Yes { .. }));
    }
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(smtp.lines().iter().filter(|l| *l == "AUTH LOGIN").count(), 1);
    smtp.set(|s| (s.can, s.says) = (vec!["AUTH LOGIN"], vec![("AUTH", "535 no")]));
    assert_eq!(mail.send(&outgoing(1, "")).await.unwrap_err(), ProviderError::SignIn);
    assert_eq!(smtp.lines().last().unwrap(), "AUTH LOGIN", "after a no, neither name nor password are sent");
}

/// Cuts the connections to both servers after every few bytes.
#[tokio::test]
async fn a_mail_is_sent_once_or_unsure() {
    let (smtp, imap) = (Smtp::start().await, OldImap::start(&["INBOX", "Sent"]).await);
    let cable = Cable::to(smtp.port).await;
    let (mut errors, mut unsure, mut sent) = (0, 0, 0);
    for cut in (0..2600).step_by(13) {
        cable.cut_after.store(cut, SeqCst);
        smtp.set(|s| s.mails.clear());
        imap.set(|s| s.folders[1].1.clear());
        let m = Imap::new(connector(), account(imap.server(), at(cable.port, Security::Tls, &smtp.print), "u"));
        let result = m.send(&outgoing(1, "")).await;
        let (mails, copies) = (smtp.mails().len(), imap.set(|s| s.folders[1].1.len()));
        match result {
            Err(ProviderError::Connection { .. }) => { errors += 1; assert_eq!((mails, copies), (0, 0), "cut after {cut}") }
            Ok(Sent::Unsure) => { unsure += 1; assert!(mails <= 1 && copies == 0, "cut after {cut}") }
            Ok(Sent::Yes { .. }) => { sent += 1; assert_eq!((mails, copies), (1, 1), "cut after {cut}") }
            other => panic!("{other:?}"),
        }
    }
    assert!(errors > 20 && unsure > 0 && sent > 5, "{errors} {unsure} {sent}");

    let cable = Cable::to(imap.port).await;
    let mut without = 0;
    for cut in (0..4000).step_by(61) {
        cable.cut_after.store(cut, SeqCst);
        smtp.set(|s| s.mails.clear());
        imap.set(|s| s.folders[1].1.clear());
        let m = Imap::new(connector(), account(at(cable.port, Security::Tls, &imap.print), smtp.server(), "u"));
        let Ok(Sent::Yes { remote_id, .. }) = m.send(&outgoing(1, "")).await else { panic!("a missing copy is not a missing mail") };
        without += usize::from(remote_id.is_none());
        assert_eq!(smtp.mails().len(), 1);
        assert!(imap.set(|s| s.folders[1].1.len()) <= 1);
    }
    assert!((5..60).contains(&without), "{without}");
}

#[tokio::test]
async fn a_server_that_answers_oddly() {
    let (smtp, _imap, mail) = both().await;
    for (at, says) in [("end", "354 go on"), ("end", "what?")] {
        smtp.set(|s| s.says = vec![(at, says)]);
        assert_eq!(mail.send(&outgoing(1, "")).await.unwrap(), Sent::Unsure, "{says}");
    }
    let long = |line: String, times| -> &'static str { (line.repeat(times) + "250 ok").leak() };
    for says in [long("250-x\r\n".into(), 5000), long(format!("250-{}\r\n", "x".repeat(20_000)), 1), "250", "hello", ""] {
        smtp.set(|s| s.says = vec![("MAIL", says)]);
        let r = mail.send(&outgoing(1, "")).await;
        assert!(if says == "250" { r.is_ok() } else { matches!(r, Err(ProviderError::Connection { .. })) }, "{r:?}");
    }
}

#[tokio::test]
async fn servers_that_make_the_copy_themselves() {
    for greeting in [" Proton Mail Bridge", " gluon"] {
        let (_smtp, imap, mail) = both().await;
        imap.set(|s| s.greeting = greeting);
        // It is not there yet.
        assert_eq!(mail.send(&outgoing(1, "")).await.unwrap(), Sent::Yes { remote_id: None, header_id: None });
        assert_eq!(imap.set(|s| s.folders[1].1.len()), 0, "it would be there twice");
    }
}
