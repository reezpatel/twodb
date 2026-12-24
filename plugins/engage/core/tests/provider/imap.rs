//! Against an old server that can do very little, and one that answers oddly.
use crate::made_up::{Cable, OldImap, Smtp, account, at, connector, mail, outgoing, start_tls};
use engage_core::provider::{Mail, PageSize, Place, ProviderError, Raw, imap::{Imap, Security, Server, presets}};
use std::sync::atomic::Ordering::SeqCst;

fn numbers(mails: &[Raw]) -> Vec<u32> {
    mails.iter().map(|m| String::from_utf8_lossy(&m.bytes).split_once("Subject: Mail ").unwrap().1.split_once("\r\n").unwrap().0.parse().unwrap()).collect()
}
async fn old_server() -> (OldImap, Imap) {
    let s = OldImap::start(&["INBOX", "Gel&APY-schte Elemente", "Entw&APw-rfe", "Work \"1\\2"]).await;
    s.set(|s| {
        s.folders[0].1 = [3, 4, 5000, 5001, 90_000].iter().map(|n| (*n, mail(*n, ""))).collect();
        s.folders[1].1 = vec![(2, mail(2, ""))];
        s.folders[2].1 = vec![(1, mail(1, ""))];
    });
    let mail = Imap::new(connector(), account(s.server(), s.server(), "u"));
    (s, mail)
}

#[tokio::test]
async fn a_server_that_can_do_little() {
    let (s, mail_) = old_server().await;
    let m = mail_.pages(PageSize { mails: 2, bytes: 1 << 20 });
    let first = m.new(None).await.unwrap();
    assert!(first.mails.is_empty() && first.next.is_none());

    let (mut page, mut all) = (None, vec![]);
    loop {
        let b = m.old(page.as_deref()).await.unwrap();
        assert!(b.mails.len() <= 2);
        assert_eq!(b.total, Some(6), "drafts do not count");
        all.extend(b.mails);
        page = b.next;
        if page.is_none() {
            break;
        }
    }
    let mut n = numbers(&all);
    n.sort();
    assert_eq!(n, [2, 3, 4, 5000, 5001, 90_000]);
    let trash = all.iter().find(|m| m.place == Place::Trash).unwrap();
    assert_eq!((&*trash.remote_id, trash.at, trash.read), ("7.2.Gel&APY-schte Elemente", 1_704_067_202_000, true));

    s.set(|s| {
        s.folders[0].1.extend([(90_001, mail(90_001, "")), (200_000, mail(200_000, "")), (200_001, mail(200_001, ""))]);
        s.folders[3].1.push((1, mail(7, "")));
        // Changes of other mails, whenever the server likes.
        s.chatter = "* 1 FETCH (FLAGS (\\Seen))\r\n* 1 FETCH (UID 3 FLAGS ())\r\n* 1 FETCH (UID 3 INTERNALDATE \" 1-Jan-2024 00:00:03 +0000\" RFC822.SIZE 9)\r\n* 9 EXISTS\r\n* SEARCH 3 4\r\n* OK [ALERT] hi\r\n".into();
    });
    let a = m.new(first.cursor.as_deref()).await.unwrap();
    assert_eq!(numbers(&a.mails), [90_001, 200_000]);
    let b = m.new(a.next.as_deref()).await.unwrap();
    assert_eq!(numbers(&b.mails), [200_001, 7]);
    let c = m.new(b.cursor.as_deref()).await.unwrap();
    assert!(c.mails.is_empty() && c.next.is_none());
    assert!(!m.wait().await.unwrap(), "it has no IDLE");
    let commands = s.set(|s| s.commands.join("\n"));
    assert!(commands.contains("UID SEARCH UID "), "after a large gap it does not ask for everything about all mails");
    for not in ["SELECT", "STORE", "MOVE", "COPY", "EXPUNGE", "BODY[", "DELETE"] {
        assert!(!commands.contains(not), "{not}");
    }
}

#[tokio::test]
async fn one_broken_mail_or_folder_does_not_stop_the_others() {
    let (s, m) = old_server().await;
    let first = m.new(None).await.unwrap();
    s.set(|s| {
        s.folders[0].1.extend((90_001..90_004).map(|n| (n, mail(n, ""))));
        s.folders[3].1.push((1, mail(7, "")));
        s.says = vec![
            ("UID FETCH 90001,90002,90003 (UID FLAGS".into(), "NO [SERVERBUG] broken".into()),
            ("UID FETCH 90002 (UID FLAGS".into(), "NO cannot read this one".into()),
        ];
    });
    assert_eq!(numbers(&m.new(first.cursor.as_deref()).await.unwrap().mails), [90_001, 90_003, 7]);

    // If it reads none of them, the server may only be busy, so nothing is skipped.
    s.set(|s| s.says = ["90001,", "90001 ", "90002 ", "90003 "].map(|n| (format!("UID FETCH {n}"), "NO [UNAVAILABLE] busy".into())).into());
    assert_eq!(m.new(first.cursor.as_deref()).await.unwrap_err(), ProviderError::Later { seconds: 300 });

    s.set(|s| s.says = vec![("EXAMINE \"INBOX\"".into(), "NO not now".into())]);
    let b = m.new(first.cursor.as_deref()).await.unwrap();
    assert_eq!((numbers(&b.mails), b.next), (vec![7], None), "it must not ask again at once");
    s.set(|s| s.says.clear());
    assert_eq!(numbers(&m.new(b.cursor.as_deref()).await.unwrap().mails), [90_001, 90_002, 90_003], "nothing is lost");
}

#[tokio::test]
async fn a_server_that_stops_in_the_middle() {
    let (s, _) = old_server().await;
    let cable = Cable::to(s.port).await;
    let m = Imap::new(connector(), account(at(cable.port, Security::Tls, &s.print), s.server(), "u"));
    let whole = numbers(&m.old(None).await.unwrap().mails);
    let mut failed = 0;
    for cut in (100..9000).step_by(331) {
        cable.cut_after.store(cut, SeqCst);
        let m = Imap::new(connector(), account(at(cable.port, Security::Tls, &s.print), s.server(), "u"));
        match m.old(None).await {
            Ok(b) => assert_eq!(numbers(&b.mails), whole, "cut after {cut}"),
            Err(ProviderError::Connection { .. }) => failed += 1,
            Err(e) => panic!("{cut}: {e:?}"),
        }
    }
    assert!((5..27).contains(&failed), "{failed}");
    // An answer that says NO is not an empty list.
    s.set(|s| s.says = vec![("UID FETCH".into(), "NO not now".into())]);
    cable.cut_after.store(i64::MAX, SeqCst);
    assert!(m.old(None).await.is_err());
    s.set(|s| s.says = vec![("UID SEARCH".into(), "NO not now".into())]);
    assert!(m.ids(None).await.is_err());
}

#[tokio::test]
async fn a_connection_that_died_meanwhile() {
    let (s, _) = old_server().await;
    let cable = Cable::to(s.port).await;
    let m = Imap::new(connector(), account(at(cable.port, Security::Tls, &s.print), s.server(), "u"));
    m.new(None).await.unwrap();
    m.new(None).await.unwrap();
    assert_eq!(cable.connections.load(SeqCst), 1, "it stays open");
    cable.pull();
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    m.new(None).await.unwrap();
    assert_eq!(cable.connections.load(SeqCst), 2);
}

#[tokio::test]
async fn what_the_user_reads_when_it_does_not_work() {
    let (imap, smtp) = (OldImap::start(&["INBOX"]).await, Smtp::start().await);
    let check = async |i: Server, s: Server, user: &str| Imap::new(connector(), account(i, s, user)).check().await;
    check(imap.server(), smtp.server(), "u").await.unwrap();

    let e = check(imap.server(), smtp.server(), "me").await.unwrap_err();
    assert_eq!((e.server, &*e.code, &*e.message), ("imap", "sign_in.refused", "127.0.0.1 did not accept name and password. It said: wrong Proton Mail works only through Proton Bridge, which has to run near this server, with its host in TWODB_PRIVATE_HOSTS. Use the password that Bridge shows, not the one of your Proton account."));
    smtp.set(|s| s.says = vec![("AUTH", "535 5.7.8 no")]);
    let e = check(imap.server(), smtp.server(), "u").await.unwrap_err();
    assert_eq!((e.server, &*e.code), ("smtp", "sign_in.refused"));
    // The two servers mixed up.
    let e = check(smtp.server(), imap.server(), "u").await.unwrap_err();
    assert_eq!((e.server, &*e.code), ("imap", "server.failed"));
    let e = check(imap.server(), imap.server(), "u").await.unwrap_err();
    assert_eq!((e.server, &*e.message), ("smtp", &*format!("127.0.0.1:{} this is not a server for SMTP.", imap.port)));

    let e = check(Server { fingerprint: None, ..imap.server() }, smtp.server(), "u").await.unwrap_err();
    assert_eq!((&*e.code, e.fingerprint.as_deref()), ("certificate.unknown", Some(&*imap.print)));
    let e = check(Server::new("10.0.0.1", 993, Security::Tls), smtp.server(), "u").await.unwrap_err();
    assert_eq!(e.code, "address.private");
    let e = check(Server { host: "imap.example.com".into(), ..imap.server() }, smtp.server(), "u").await.unwrap_err();
    assert_eq!(e.code, "certificate.not_allowed");
}

#[test]
fn all_presets_are_encrypted() {
    let all = presets();
    assert_eq!(all.iter().map(|p| p.id).collect::<Vec<_>>(), ["yahoo", "icloud", "fastmail", "proton"]);
    for p in all {
        assert_eq!(p.imap.security == Security::Tls, p.imap.port == 993);
        assert_eq!(p.smtp.security == Security::Tls, p.smtp.port == 465);
        assert!(p.hint.contains("password"));
    }
}

/// Only looks whether the servers are there. It does not sign in. `cargo test -p engage-core --test provider presets_exist -- --ignored`
#[tokio::test]
#[ignore]
async fn presets_exist() {
    use tokio::io::AsyncReadExt;
    let c = twodb_http::Connector::new(&[]).unwrap();
    for p in presets().into_iter().filter(|p| p.id != "proton") {
        for (s, hello) in [(p.imap, "* OK"), (p.smtp, "220 ")] {
            let mut stream = if s.security == Security::Tls { c.tls(&s.host, s.port).await } else { c.plain(&s.host, s.port).await }.unwrap();
            let mut b = [0; 4];
            stream.read_exact(&mut b).await.unwrap();
            assert_eq!(String::from_utf8_lossy(&b).replace('-', " "), hello, "{}", s.host);
        }
    }
}

/// Asks for pages until there are no more, or until an error.
async fn rest(m: &Imap, mut page: Option<String>) -> (Vec<u32>, Option<ProviderError>, Option<String>) {
    let mut all = vec![];
    loop {
        match m.old(page.as_deref()).await {
            Ok(b) => {
                all.extend(numbers(&b.mails));
                page = b.next;
                if page.is_none() {
                    return (all, None, None);
                }
            }
            Err(e) => return (all, Some(e), page),
        }
    }
}
#[tokio::test]
async fn old_mail_of_a_folder_that_is_closed_for_now() {
    let (s, m) = old_server().await;
    let m = m.pages(PageSize { mails: 2, bytes: 1 << 20 });
    // From the start.
    s.set(|s| s.says = vec![("EXAMINE \"INBOX\"".into(), "NO [INUSE] not now".into())]);
    let (first, e, page) = rest(&m, None).await;
    assert_eq!((first, e), (vec![2], Some(ProviderError::Later { seconds: 300 })), "the others first, then it says so");
    s.set(|s| s.says.clear());
    let (mut then, e, _) = rest(&m, page).await;
    then.sort();
    assert_eq!((then, e), (vec![3, 4, 5000, 5001, 90_000], None), "nothing is lost");

    // In the middle.
    let b = m.old(None).await.unwrap();
    let mut all = numbers(&b.mails);
    s.set(|s| s.says = vec![("UID SEARCH".into(), "NO not now".into()), ("UID FETCH".into(), "NO not now".into())]);
    let (some, e, page) = rest(&m, b.next).await;
    assert!(some.is_empty() && matches!(e, Some(ProviderError::Connection { .. })), "{e:?}");
    s.set(|s| s.says.clear());
    all.extend(rest(&m, page).await.0);
    all.sort();
    assert_eq!(all, [2, 3, 4, 5000, 5001, 90_000]);

    // One that never opens is left out in the end.
    let m = m.skip_after(std::time::Duration::ZERO);
    s.set(|s| s.says = vec![("EXAMINE \"Gel".into(), "NO never".into())]);
    let (all, e, _) = rest(&m, None).await;
    assert_eq!((all.len(), e), (5, None));
}

#[tokio::test]
async fn a_single_mail_that_the_server_does_not_give() {
    let (s, m) = old_server().await;
    let first = m.new(None).await.unwrap().cursor;
    s.set(|s| {
        s.folders[0].1.push((90_001, mail(90_001, "")));
        s.says = vec![("UID FETCH 90001 (UID FLAGS".into(), "NO cannot read".into())];
    });
    // Nobody knows whether it is the mail or the server.
    for _ in 0..2 {
        assert!(matches!(m.new(first.as_deref()).await, Err(ProviderError::Connection { .. })));
    }
    let m = m.skip_after(std::time::Duration::ZERO);
    let b = m.new(first.as_deref()).await.unwrap();
    assert!(b.mails.is_empty() && b.cursor != first, "in the end the others go on");
}

#[tokio::test]
async fn all_numbers_are_new() {
    let (s, m) = old_server().await;
    let m = m.pages(PageSize { mails: 2, bytes: 1 << 20 });
    let (new, old) = (m.new(None).await.unwrap(), m.old(None).await.unwrap());
    let one = old.mails[0].remote_id.clone();
    assert!(m.get(&one).await.unwrap().is_some());
    let page = old.next.unwrap();
    s.set(|s| s.renewed = 1);
    assert!(m.get(&one).await.unwrap().is_none(), "it was open, and is opened again");
    let m = Imap::new(connector(), account(s.server(), s.server(), "u"));
    assert_eq!(m.new(new.cursor.as_deref()).await.unwrap_err(), ProviderError::CursorGone);
    assert_eq!(m.old(Some(&page)).await.unwrap_err(), ProviderError::CursorGone);
    assert!(m.get(&one).await.unwrap().is_none(), "the number belongs to another mail now");
    assert!(m.ids(None).await.unwrap().0.iter().all(|i| i.starts_with("8.")));
}

#[tokio::test]
async fn access_that_ended_is_not_tried_again() {
    let (s, m) = old_server().await;
    for says in ["NO [AUTHENTICATIONFAILED] no", "NO wrong", "NO [EXPIRED] too old"] {
        s.set(|s| (s.says, s.commands) = (vec![("LOGIN".into(), says.into())], vec![]));
        assert_eq!(m.new(None).await.unwrap_err(), ProviderError::SignIn, "{says}");
        assert_eq!(s.set(|s| s.commands.iter().filter(|c| c.starts_with("LOGIN")).count()), 1, "{says}");
    }
    for says in ["NO [UNAVAILABLE] no", "NO Too many logins", "NO [LIMIT] slowly"] {
        s.set(|s| s.says = vec![("LOGIN".into(), says.into())]);
        assert_eq!(m.new(None).await.unwrap_err(), ProviderError::Later { seconds: 300 }, "{says}");
    }
    // Withdrawn while signed in.
    s.set(|s| s.says.clear());
    m.new(None).await.unwrap();
    s.set(|s| s.says = vec![("LIST".into(), "NO [AUTHENTICATIONFAILED] withdrawn".into())]);
    assert_eq!(m.new(None).await.unwrap_err(), ProviderError::SignIn);
}

#[tokio::test]
async fn a_server_that_repeats_the_password() {
    let (imap, smtp) = (OldImap::start(&["INBOX"]).await, Smtp::start().await);
    let m = || Imap::new(connector(), account(imap.server(), smtp.server(), "u"));
    smtp.set(|s| s.says = vec![("AUTH", "535 what is AUTH PLAIN AHUAcHc=")]);
    let e = m().check().await.unwrap_err();
    assert!(e.server == "smtp" && !format!("{e:?}").contains("AHUAcHc"), "{e:?}");
    for says in ["NO what is LOGIN \"u\" \"pw\"", "BAD LOGIN u pw"] {
        imap.set(|s| s.says = vec![("LOGIN".into(), says.into())]);
        let e = m().check().await.unwrap_err();
        assert!(e.code == "sign_in.refused" && !format!("{e:?}").contains("pw"), "{e:?}");
        assert!(!format!("{:?}", m().new(None).await.unwrap_err()).contains("pw"));
    }
}

/// Somebody in between can add text before the encryption starts. It must not count as said by the server.
#[tokio::test]
async fn what_was_not_encrypted() {
    let imap = "* OK hello\r\n";
    for (says, fine) in [("A1 OK go on\r\n", true), ("A1 OK go on\r\n* CAPABILITY IMAP4rev1\r\n", false), ("A1 NO never\r\n", false), ("A1 BAD what?\r\n", false)] {
        let (port, print, got) = start_tls(imap, says).await;
        let s = at(port, Security::StartTls, &print);
        assert!(matches!(Imap::new(connector(), account(s.clone(), s, "u")).new(None).await, Err(ProviderError::Connection { .. })));
        assert_eq!(*got.lock().unwrap(), if fine { vec!["A1 STARTTLS", "encrypted: A2 CAPABILITY"] } else { vec!["A1 STARTTLS"] }, "{says}");
    }
    for (says, fine) in [("220 go on\r\n", true), ("220 go on\r\n250 AUTH PLAIN\r\n", false), ("454 not now\r\n", false), ("502 what?\r\n", false)] {
        let (port, print, got) = start_tls("220 hello\r\n", says).await;
        let s = at(port, Security::StartTls, &print);
        assert!(Imap::new(connector(), account(s.clone(), s, "u")).send(&outgoing(1, "")).await.is_err());
        let all = got.lock().unwrap().clone();
        assert_eq!((all.len(), all.last().unwrap().starts_with("encrypted: EHLO")), if fine { (3, true) } else { (2, false) }, "{says}: {all:?}");
    }
}

#[tokio::test]
async fn new_mail_between_two_waits() {
    let (s, m) = old_server().await;
    s.set(|s| s.chatter = "* CAPABILITY IDLE\r\n".into());
    assert!(m.wait().await.unwrap(), "it has just connected");
    s.set(|s| s.chatter = "* 9 EXISTS\r\n".into());
    assert!(m.wait().await.unwrap());
    // One was deleted, and another one came: the number of mails is the same.
    s.set(|s| s.chatter = "* CAPABILITY IDLE\r\n".into());
    let m = Imap::new(connector(), account(s.server(), s.server(), "u"));
    assert!(m.wait().await.unwrap());
    s.set(|s| s.chatter = "* 1 EXPUNGE\r\n* 5 EXISTS\r\n".into());
    assert!(m.wait().await.unwrap());
    let commands = s.set(|s| s.commands.clone());
    assert!(commands.contains(&"NOOP".into()) && !commands.contains(&"IDLE".into()), "it is known before waiting: {commands:?}");
}

#[tokio::test]
async fn numbers_that_change_while_reading() {
    let (s, m) = old_server().await;
    // The newest mail is in the inbox. That was listed by then, and is only opened again for reading this one.
    s.set(|s| s.folders[0].1.push((90_059, mail(90_059, ""))));
    let m = m.pages(PageSize { mails: 1, bytes: 1 << 20 });
    assert_eq!(numbers(&m.old(None).await.unwrap().mails), [90_059]);
    s.set(|s| s.renews_at = "UID FETCH 1:2 ");
    assert_eq!(m.old(None).await.unwrap_err(), ProviderError::CursorGone);
    assert_eq!(s.set(|s| s.renewed), 1);
}

#[tokio::test]
async fn numbers_that_change_before_a_folder_is_opened() {
    // Only one folder, as another one would tell it as well.
    let s = OldImap::start(&["INBOX"]).await;
    let m = Imap::new(connector(), account(s.server(), s.server(), "u"));
    s.set(|s| s.folders[0].1.push((3, mail(3, ""))));
    let first = m.new(None).await.unwrap().cursor;
    s.set(|s| s.folders[0].1.push((90_001, mail(90_001, ""))));
    // STATUS still tells the old ones. This server is asked twice, as it does not tell UIDNEXT, so the change comes with the second one.
    s.set(|s| s.renews_at = "UID FETCH * ");
    assert_eq!(m.new(first.as_deref()).await.unwrap_err(), ProviderError::CursorGone);
    assert_eq!(s.set(|s| s.renewed), 1);
}

#[tokio::test]
async fn mails_that_vanish_while_reading() {
    let (s, m) = old_server().await;
    s.set(|s| s.says = vec![("UID FETCH 5001 ".into(), "OK done".into())]);
    let mut all = rest(&m.pages(PageSize { mails: 1, bytes: 1 << 20 }), None).await.0;
    all.sort();
    assert_eq!(all, [2, 3, 4, 5000, 90_000], "those behind it are still read");
}

#[tokio::test]
async fn a_folder_whose_name_is_a_command() {
    let s = OldImap::start(&["INBOX", "x\"\r\nA1 DELETE \"INBOX"]).await;
    s.set(|s| s.folders.iter_mut().for_each(|f| f.1.push((1, mail(1, "")))));
    let m = Imap::new(connector(), account(s.server(), s.server(), "u"));
    assert_eq!(rest(&m, None).await.0, [1]);
    assert!(s.set(|s| s.commands.iter().all(|c| !c.starts_with("DELETE"))));
}

#[tokio::test]
async fn since_when_something_is_refused() {
    let time = std::time::Duration::from_millis(400);
    let (s, m) = old_server().await;
    let m = m.skip_after(time);
    let first = m.new(None).await.unwrap().cursor;
    let refuse = |what: &str| { let what = what.to_string(); s.set(|s| s.says = vec![(what, "NO not now".into())]) };
    let later = || tokio::time::sleep(time * 5 / 4);

    // It worked in between, so the time starts again.
    s.set(|s| s.folders[0].1.push((90_001, mail(90_001, ""))));
    refuse("UID FETCH 90001 (UID FLAGS");
    assert!(m.new(first.as_deref()).await.is_err());
    s.set(|s| s.says.clear());
    assert_eq!(numbers(&m.new(first.as_deref()).await.unwrap().mails), [90_001]);
    later().await;
    refuse("UID FETCH 90001 (UID FLAGS");
    assert!(m.new(first.as_deref()).await.is_err());

    refuse("EXAMINE \"Gel");
    assert!(rest(&m, None).await.1.is_some());
    s.set(|s| s.says.clear());
    assert!(rest(&m, None).await.1.is_none());
    later().await;
    refuse("EXAMINE \"Gel");
    assert!(rest(&m, None).await.1.is_some());

    // Five at once are hardly all broken, so they get much more time.
    s.set(|s| s.folders[0].1.extend((90_002..90_006).map(|n| (n, mail(n, "")))));
    refuse("UID FETCH 9000");
    s.set(|s| s.says[0].0 = "UID FETCH 90001,90002".into());
    s.set(|s| s.says.extend((90_001..90_006).map(|n| (format!("UID FETCH {n} (UID FLAGS"), "NO not now".into()))));
    assert!(m.new(first.as_deref()).await.is_err());
    later().await;
    assert!(m.new(first.as_deref()).await.is_err());
}
