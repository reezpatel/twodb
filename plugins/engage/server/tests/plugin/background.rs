use crate::*;

fn one(id: &str, me: &str) -> Vec<u8> {
    mail(id, "Bob <bob@else.example>", me, id, "", "x")
}

#[tokio::test]
async fn snoozed_ones_come_back() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    world(&me, |w| for n in ["a", "b", "c"] { w.put(Place::Inbox, THEN, false, one(n, &me)); });
    t.account(&asha, &me).await;
    for (name, hours) in [("a", 1), ("b", 5)] {
        let id = t.thread(&asha, name).await.info.thread.id;
        asha.call(ChangeThreads { place: Some("archive".into()), read: Some(true), snooze: Some(Snooze::Until { at: now() + hours * HOUR }), ..change(id) }).await.unwrap();
    }
    t.later(59 * MINUTE).await;
    assert_eq!((t.shown(&asha, "inbox").await, t.shown(&asha, "snoozed").await), (vec!["c:1*".into()], vec!["a:1".into(), "b:1".into()]));
    t.later(2 * MINUTE).await;
    assert_eq!((t.shown(&asha, "inbox").await.len(), t.shown(&asha, "snoozed").await), (2, vec!["b:1".into()]));
    assert_eq!(asha.call(ChangeThreads { snooze: Some(Snooze::Until { at: now() - 1 }), ..change(t.thread(&asha, "c").await.info.thread.id) }).await, Ok(()));
    assert_eq!(t.shown(&asha, "inbox").await.len(), 2, "a time that is over does not hide it");
}

#[tokio::test]
async fn the_trash_is_emptied() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    world(&me, |w| {
        for n in ["keep", "old", "back"] { w.put(Place::Inbox, THEN, false, one(n, &me)); }
        w.put(Place::Inbox, THEN + 1, false, mail("part2", "bob@else.example", &me, "Re: keep", "In-Reply-To: <keep@test>\r\n", "x"));
        w.put(Place::Spam, THEN, false, one("spam", &me));
    });
    t.account(&asha, &me).await;
    let id = async |s: &str| t.thread(&asha, s).await;
    let (keep, old, back) = (id("keep").await, id("old").await.info.thread.id, id("back").await.info.thread.id);
    asha.call(TrashMessage { id: keep.messages[1].id, back: false }).await.unwrap();
    asha.call(ChangeThreads { ids: vec![old, back], place: Some("trash".into()), ..change(old) }).await.unwrap();
    t.later(29 * DAY).await;
    assert_eq!((t.count("engage__message").await, t.count("engage__thread").await), (5, 4));
    asha.call(ChangeThreads { place: Some("inbox".into()), ..change(back) }).await.unwrap();
    // Thrown away just now: it stays for a month from here.
    asha.call(ChangeThreads { place: Some("trash".into()), ..change(back) }).await.unwrap();
    t.later(2 * DAY).await;
    assert_eq!((t.shown(&asha, "inbox").await, t.shown(&asha, "trash").await, t.shown(&asha, "spam").await.len()), (vec!["keep:1*".into()], vec!["back:1*".into()], 0));
    assert_eq!((t.count("engage__message").await, t.count("engage__message_body").await, t.count("engage__head").await, t.count("_kernel_file WHERE deleted IS NULL").await), (2, 2, 2, 2));
    // They are still at the provider, and do not come back, even if everything is compared again.
    world(&me, |w| w.renewed += 1);
    t.later(HOUR).await;
    assert_eq!((t.count("engage__message").await, t.count("engage__fetched").await), (2, 5));
}

#[tokio::test]
async fn thirty_days_from_the_last_move() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let moment = now();
    world(&me, |w| for n in ["moved", "more"] { w.put(Place::Spam, moment, false, one(n, &me)); });
    t.account(&asha, &me).await;
    let id = t.thread(&asha, "moved").await.info.thread.id;
    t.later(20 * DAY).await;
    asha.call(ChangeThreads { place: Some("trash".into()), ..change(id) }).await.unwrap();
    // Another one into the spam that is there.
    world(&me, |w| w.put(Place::Spam, now() + 1, false, mail("more2", "bob@else.example", &me, "Re: more", "In-Reply-To: <more@test>\r\n", "x")));
    t.later(HOUR).await;
    t.sql(&format!("UPDATE engage__thread SET last_at = last_at - {} WHERE id = '{id}'", 40 * DAY)).await;
    // Only the notes get older here, so for the clean-up the new one is as young as it was.
    t.later(11 * DAY).await;
    assert_eq!((t.shown(&asha, "trash").await.len(), t.shown(&asha, "spam").await), (1, vec!["more:2*".into()]));
    t.sql(&format!("UPDATE engage__thread SET last_at = last_at - {}", 40 * DAY)).await;
    t.later(20 * DAY).await;
    assert_eq!((t.shown(&asha, "trash").await.len(), t.shown(&asha, "spam").await.len()), (0, 0));
}

#[tokio::test]
async fn an_access_that_ends_soon() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    t.account(&asha, &me).await;
    let warned = async || t.k.emitted::<AccountFailed>().await.len();
    t.sql(&format!("UPDATE engage__account SET access_until = {}", now() + 40 * HOUR)).await;
    t.later(2 * HOUR).await;
    assert_eq!(warned().await, 0);
    t.sql(&format!("UPDATE engage__account SET access_until = {}", now() + 23 * HOUR)).await;
    let until = t.count("engage__account WHERE access_until > 0").await;
    // Moving the time in all rows would make it another date each time, so only the kernel's time moves.
    for _ in 0..3 {
        t.k.wait(Duration::from_secs(3700));
        t.work().await;
    }
    assert_eq!((until, warned().await), (1, 1), "once is enough");
    assert_eq!(asha.call(Start {}).await.unwrap().accounts[0].state, "ready");
}

#[tokio::test]
async fn sent_drafts_go_away() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let a = t.account(&asha, &me).await;
    for s in ["Sent", "Kept"] {
        asha.call(SaveDraft { draft: draft(a.id, "x@y.example", s), read_at: None }).await.unwrap();
    }
    let d = asha.call(ListDrafts {}).await.unwrap().into_iter().find(|d| d.draft.subject == "Sent").unwrap().draft;
    asha.call(SendDraft { id: d.id, at: Some(0) }).await.unwrap();
    t.work().await;
    t.later(DAY).await;
    assert_eq!(t.count("engage__draft").await, 2);
    t.sql(&format!("UPDATE engage__draft SET edited_at = edited_at - {}", 8 * DAY)).await;
    t.later(DAY).await;
    assert_eq!((t.list("SELECT subject FROM engage__draft").await, t.count("engage__send").await), (vec!["Kept".into()], 1));
}

/// Passwords, addresses, names and subjects are nobody's business. Also when something goes wrong.
#[tokio::test]
async fn nothing_private_in_logs() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), format!("very-{}", address("private")));
    let secrets = ["Hemlig-subject", "hemlig-text", "hemlig-password", "hemlig@else.example", "Hemlig Name"];
    world(&me, |w| {
        w.password = Some(secrets[2].into());
        w.put(Place::Inbox, THEN, false, mail("h1", &format!("{} <{}>", secrets[4], secrets[3]), &me, secrets[0], "", secrets[1]));
    });
    refused(asha.call(imap(&me, "hemlig-wrong")).await, "engage.cannot_connect");
    let a = asha.call(imap(&me, secrets[2])).await.unwrap();
    t.work().await;
    let d = DraftRow { about: Some(t.thread(&asha, secrets[0]).await.messages[0].id), kind: "reply".into(), ..draft(a.id, secrets[3], secrets[0]) };
    asha.call(SaveDraft { draft: d.clone(), read_at: None }).await.unwrap();
    use engage_core::provider::ProviderError;
    for e in [ProviderError::Connection { why: format!("{} said no", secrets[3]) }, ProviderError::Refused { why: format!("{} said no", secrets[3]) }] {
        world(&me, |w| for call in ["new", "send", "old", "get"] { w.fails.insert(call, e.clone()); });
        asha.call(SendDraft { id: d.id, at: Some(0) }).await.unwrap();
        t.later(6 * MINUTE).await;
        t.later(6 * MINUTE).await;
    }
    t.sql("UPDATE engage__message SET original = NULL").await;
    let e = asha.call(OpenOriginal { id: d.about.unwrap() }).await.unwrap_err();
    assert_eq!(e.code, "engage.cannot_connect");
    let log = log();
    assert!(log.contains("the provider said: refused"), "the log is not read");
    for s in secrets.iter().chain([&&*me, &"hemlig-wrong"]) {
        assert!(!log.to_lowercase().contains(&s.to_lowercase()), "{s} is in the log: {}", log.lines().find(|l| l.to_lowercase().contains(&s.to_lowercase())).unwrap());
    }
}

/// With many rows, so that no list gets slow without anybody noticing. The numbers are far above what it takes here.
#[tokio::test]
async fn many_mails() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    t.account(&asha, &me).await;
    let (owner, a) = (user("asha"), t.get("SELECT id FROM engage__account").await);
    t.sql(&format!(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60000)
        INSERT INTO engage__thread(id, owner_id, account_id, subject, snippet, people, messages, has_files, has_sent, last_at, last_in_at, place, placed_for, seen_at, starred, muted)
        SELECT printf('%026d', i), '{owner}', '{a}', 'S' || i, '', '[]', 1, 0, 0, {THEN} + i, {THEN} + i, CASE WHEN i % 3 = 0 THEN 'inbox' ELSE 'archive' END, 0, CASE WHEN i % 7 = 0 THEN 0 ELSE {THEN} + i END, 0, 0 FROM n;
        INSERT INTO engage__message(id, owner_id, account_id, thread_id, direction, header_id, sender, recipients, cc, bcc, reply_to, subject, snippet, at, size, verified, invite, trashed)
        SELECT id, owner_id, account_id, id, 'in', id, '{{\"name\":\"\",\"address\":\"a@b.example\"}}', '[]', '[]', '[]', '[]', subject, '', last_at, 1, 'unknown', 'null', 0 FROM engage__thread;"
    )).await;
    for (what, most, q) in [("inbox", 400, list("inbox")), ("all", 400, list("all")), ("unread", 400, ListThreads { unread_only: true, ..list("inbox") }), ("starred", 400, list("starred"))] {
        let began = std::time::Instant::now();
        asha.call(q).await.unwrap();
        assert!(began.elapsed().as_millis() < most, "{what} took {:?}", began.elapsed());
    }
    let began = std::time::Instant::now();
    asha.call(Start {}).await.unwrap();
    assert!(began.elapsed().as_millis() < 400, "start took {:?}", began.elapsed());
    let id = asha.call(list("inbox")).await.unwrap().threads[0].thread.id;
    let began = std::time::Instant::now();
    asha.call(GetThread { id, older_texts: false }).await.unwrap();
    assert!(began.elapsed().as_millis() < 200, "one conversation took {:?}", began.elapsed());
}
