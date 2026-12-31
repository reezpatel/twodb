//! SMS: a phone syncs its tables, the website uses methods.
use crate::*;
use twodb_sdk::Json;
use twodb_sdk_test::TestDevice;

fn line(number: &str) -> SmsLineRow {
    SmsLineRow {
        id: Id::new(),
        owner_id: user("asha"),
        device: "d1".into(),
        phone: "Pixel".into(),
        sim: "SIM 1".into(),
        number: number.into(),
        color: "#4f63ad".into(),
        seen_at: now(),
    }
}
fn thread(l: &SmsLineRow, number: &str) -> SmsThreadRow {
    let numbers = vec![number.to_string()];
    SmsThreadRow {
        id: SmsThreadRow::id_of(l.id, &numbers),
        owner_id: l.owner_id,
        line_id: l.id,
        numbers: Json(numbers),
        snippet: String::new(),
        last_at: 0,
        last_in_at: 0,
        place: "inbox".into(),
        placed_for: 0,
        seen_at: 0,
        starred: false,
        muted: false,
    }
}
fn incoming(l: &SmsLineRow, number: &str, at: i64, body: &str) -> SmsRow {
    SmsRow {
        id: SmsRow::id_of(l.id, "in", number, at, body),
        owner_id: l.owner_id,
        line_id: l.id,
        thread_id: thread(l, number).id,
        direction: "in".into(),
        number: number.into(),
        body: body.into(),
        at,
        state: "received".into(),
        problem: None,
        code: None,
    }
}
async fn phone(t: &T) -> (TestDevice<'_>, SmsLineRow) {
    let (mut p, l) = (t.k.device::<engage_api::Contract>("asha").await, line("+919876543210"));
    p.sync().await;
    p.insert(&l, &[t.k.space("work").await]);
    (p, l)
}
async fn synced(p: &mut TestDevice<'_>) {
    let r = p.sync().await;
    assert!(r.refused.is_empty(), "{:?}", r.refused);
    p.sync().await;
}
fn threads(view: &str) -> ListSmsThreads {
    ListSmsThreads { label: None, view: view.into(), lines: vec![], after: None, count: 50 }
}
async fn inbox(who: &Caller<'_>, view: &str) -> Vec<String> {
    let all = who.call(threads(view)).await.unwrap().threads;
    all.iter().map(|t| format!("{}: {}{}", t.numbers.0.join(","), t.snippet, if t.last_in_at > t.seen_at { "*" } else { "" })).collect()
}
const BOB: &str = "+491701234567";

#[tokio::test]
async fn coming_in() {
    let t = T::start().await;
    let (asha, bob) = (t.asha(), t.bob());
    let (mut p, l) = phone(&t).await;
    let (mine, bank) = (thread(&l, BOB), thread(&l, "BANK"));
    p.insert(&mine, &[]);
    p.insert(&bank, &[]);
    let at = now() - 3 * MINUTE;
    let one = incoming(&l, BOB, at, "Hello\n there");
    p.insert(&one, &[]);
    p.insert(&incoming(&l, "BANK", at + 1, "Your code is 482913. Never share it."), &[]);
    p.insert(&incoming(&l, "BANK", at - 1, "Your code is 111111. Never share it."), &[]);
    p.insert(&incoming(&l, BOB, now() - 2 * DAY, "Long ago"), &[]);
    synced(&mut p).await;
    assert_eq!(inbox(&asha, "inbox").await, ["BANK: Your code is 482913. Never share it.*", &format!("{BOB}: Hello there*")]);
    let plugin = t.k.as_user("asha").inside();
    assert_eq!(plugin.call(GetSms { id: one.id }).await.unwrap(), one);
    refused(plugin.call(GetSms { id: Id::new() }).await, "engage.not_found");
    refused(asha.call(GetSms { id: one.id }).await, "method_not_found");
    let o = asha.call(Start {}).await.unwrap();
    assert_eq!((o.lines.len(), o.unread.iter().map(|u| u.count).collect::<Vec<_>>()), (1, vec![2]));
    let codes = asha.call(threads("codes")).await.unwrap();
    assert_eq!((codes.threads[0].id, codes.codes[0].code.as_deref(), codes.threads.len()), (bank.id, Some("482913"), 1));
    assert_eq!(p.get("SELECT count(*) FROM engage__sms WHERE code IS NOT NULL"), "2", "the phone gets it too");
    t.work().await;
    assert_eq!(t.k.emitted::<SmsReceived>().await.len(), 3, "not for the old one");

    // Nobody else sees any of it.
    let list = |thread| ListSms { thread, after: None, count: 50 };
    assert_eq!((inbox(&bob, "inbox").await.len(), bob.call(Start {}).await.unwrap().lines.len()), (0, 0));
    refused(bob.call(list(mine.id)).await, "engage.not_found");
    refused(bob.call(DeleteSms { id: one.id }).await, "engage.not_found");
    refused(
        bob.call(ChangeSmsThreads { ids: vec![mine.id], place: Some("trash".into()), read: None, starred: None, muted: None, add_labels: vec![], remove_labels: vec![] }).await,
        "engage.not_found",
    );
    refused(bob.call(SendSms { id: Id::new(), line: l.id, numbers: vec![BOB.into()], body: "x".into() }).await, "engage.not_found");
    let find = |text: &str| Search { text: text.into(), kinds: vec!["sms".into()], after: None, count: 10 };
    assert_eq!((asha.call(find("hel")).await.unwrap().sms.len(), bob.call(find("hel")).await.unwrap().sms.len()), (1, 0));
    // Another space has another list, but a conversation is found everywhere.
    let home = t.k.as_user("asha").in_space("home");
    assert_eq!(
        (
            inbox(&home, "inbox").await.len(),
            home.call(find("hel")).await.unwrap().sms.len(),
            home.call(list(mine.id)).await.unwrap().messages.len()
        ),
        (0, 0, 2)
    );

    // The same again, as after taking over the SMS of the phone twice.
    p.run(&format!("DELETE FROM engage__sms WHERE id = '{}'", one.id));
    p.insert(&one, &[]);
    p.sync().await;
    assert_eq!(t.count("engage__sms").await, 4);
    let first = asha.call(ListSms { count: 1, ..list(mine.id) }).await.unwrap();
    let second = asha.call(ListSms { count: 1, after: first.next.clone(), ..list(mine.id) }).await.unwrap();
    assert_eq!((first.messages[0].body.as_str(), second.messages[0].body.as_str(), second.next), ("Hello\n there", "Long ago", None));

    // Read, archived, and something new brings it back. A muted one stays away.
    let change = |id, place: Option<&str>| ChangeSmsThreads {
        ids: vec![id],
        place: place.map(Into::into),
        read: Some(true),
        starred: None,
        muted: None,
        add_labels: vec![],
        remove_labels: vec![],
    };
    asha.call(change(mine.id, Some("archive"))).await.unwrap();
    asha.call(ChangeSmsThreads { muted: Some(true), ..change(bank.id, Some("archive")) }).await.unwrap();
    assert_eq!(
        (inbox(&asha, "inbox").await.len(), inbox(&asha, "archive").await.len(), asha.call(Start {}).await.unwrap().unread[0].count),
        (0, 2, 0)
    );
    p.sync().await;
    p.insert(&incoming(&l, BOB, now(), "New"), &[]);
    p.insert(&incoming(&l, "BANK", now(), "Offer"), &[]);
    synced(&mut p).await;
    assert_eq!(
        (inbox(&asha, "inbox").await, inbox(&asha, "archive").await),
        (vec![format!("{BOB}: New*")], vec!["BANK: Offer*".to_string()])
    );
    asha.call(ChangeSmsThreads { read: Some(false), ..change(mine.id, None) }).await.unwrap();
    assert_eq!(asha.call(Start {}).await.unwrap().unread[0].count, 1);
    // Archived on the phone while something came in here: it was not seen.
    p.run(&format!("UPDATE engage__sms_thread SET place = 'archive', placed_for = {at}, muted = 0 WHERE id = '{}'", mine.id));
    synced(&mut p).await;
    assert_eq!(inbox(&asha, "inbox").await.len(), 1);

    // Blocked numbers go to spam.
    asha.call(SaveSender { address: BOB.into(), show_images: None, blocked: Some(true) }).await.unwrap();
    refused(bob.call(SaveSender { address: BOB.into(), show_images: None, blocked: Some(true) }).await, "engage.invalid");
    p.insert(&incoming(&l, BOB, now() + 1, "Again"), &[]);
    let told = {
        t.work().await;
        t.k.emitted::<SmsReceived>().await.len()
    };
    synced(&mut p).await;
    t.work().await;
    assert_eq!((inbox(&asha, "spam").await.len(), t.k.emitted::<SmsReceived>().await.len()), (1, told));
    assert_eq!(asha.call(find("again")).await.unwrap().sms.len(), 0);

    // Without its newest message, a conversation shows the one before. Without any, it is gone.
    let last: Vec<Id<SmsRow>> = asha.call(list(bank.id)).await.unwrap().messages.iter().map(|m| m.id).collect();
    asha.call(DeleteSms { id: last[0] }).await.unwrap();
    assert!(inbox(&asha, "archive").await[0].contains("482913"));
    asha.call(DeleteSms { id: last[1] }).await.unwrap();
    asha.call(DeleteSms { id: last[2] }).await.unwrap();
    assert_eq!(inbox(&asha, "archive").await.len(), 0);

    // The line goes with everything.
    p.sync().await;
    p.run("DELETE FROM engage__sms_line");
    synced(&mut p).await;
    t.work().await;
    assert_eq!((t.count("engage__sms").await, t.count("engage__sms_thread").await), (0, 0));
}

#[tokio::test]
async fn sending() {
    let t = T::start().await;
    let asha = t.asha();
    let (mut p, l) = phone(&t).await;
    synced(&mut p).await;
    let send = |numbers: &[&str], body: &str| SendSms {
        id: Id::new(),
        line: l.id,
        numbers: numbers.iter().map(|n| n.to_string()).collect(),
        body: body.into(),
    };
    for bad in [send(&[], "x"), send(&["BANK"], "x"), send(&["12"], "x"), send(&[BOB], "  ")] {
        refused(asha.call(bad).await, "engage.invalid");
    }
    // A number of the country of the SIM. The same id again sends nothing more.
    let r = send(&["98765 00000"], "Hi");
    let s = asha.call(r.clone()).await.unwrap();
    assert_eq!((s.number.as_str(), s.state.as_str(), s.thread_id), ("+919876500000", "queued", thread(&l, "+919876500000").id));
    assert_eq!(asha.call(r).await.unwrap(), s);
    let group = asha.call(send(&[BOB, "+919876500000", BOB], "All")).await.unwrap();
    assert_eq!(group.number, format!("{BOB},+919876500000"));
    assert_eq!(inbox(&asha, "inbox").await.len(), 2);

    // The phone takes it, and says how it went.
    synced(&mut p).await;
    assert_eq!(p.get("SELECT count(*) FROM engage__sms WHERE state = 'queued'"), "2");
    let set = |id: Id<SmsRow>, state: &str| format!("UPDATE engage__sms SET state = '{state}' WHERE id = '{id}'");
    p.run(&set(s.id, "sending"));
    synced(&mut p).await;
    // Too late to take it back quietly: it stays what the phone says.
    p.run(&set(s.id, "sent"));
    p.run(&set(group.id, "sending"));
    synced(&mut p).await;
    let state =
        async |id: Id<SmsRow>| t.get(&format!("SELECT state || coalesce(': ' || problem, '') FROM engage__sms WHERE id = '{id}'")).await;
    assert_eq!((state(s.id).await, state(group.id).await), ("sent".into(), "sending".into()));
    p.run(&set(s.id, "queued"));
    assert_eq!(p.sync().await.refused[0].code, "engage.invalid", "it would go out twice");
    t.later(5 * MINUTE).await;
    assert_eq!(state(group.id).await, "sending");
    t.later(6 * MINUTE).await;
    assert_eq!(state(group.id).await, "unsure: The phone did not say whether it was sent.");
    // A moment later: of two edits in the same millisecond, that of the server counts.
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    p.run(&set(group.id, "delivered"));
    synced(&mut p).await;
    assert_eq!(state(group.id).await, "delivered");

    // A phone that is off for a day does not send it by surprise.
    let old = asha.call(send(&[BOB], "Old")).await.unwrap();
    synced(&mut p).await;
    t.later(23 * HOUR).await;
    assert_eq!(state(old.id).await, "queued");
    t.later(61 * MINUTE).await;
    assert_eq!(state(old.id).await, "failed: The phone was not connected for a day.");
    p.run(&set(old.id, "sending"));
    assert_eq!(p.sync().await.refused[0].code, "engage.invalid");
    // The user can send it again, or take one back that waits.
    p.sync().await;
    p.run(&set(old.id, "queued"));
    synced(&mut p).await;
    t.work().await;
    assert_eq!(state(old.id).await, "queued");
    asha.call(DeleteSms { id: old.id }).await.unwrap();
    p.sync().await;
    assert_eq!(p.get("SELECT count(*) FROM engage__sms WHERE state = 'queued'"), "0");
}

#[tokio::test]
async fn what_a_phone_may_not_do() {
    let t = T::start().await;
    let (mut p, l) = phone(&t).await;
    p.insert(&thread(&l, BOB), &[]);
    p.insert(&incoming(&l, BOB, now(), "Hi"), &[]);
    synced(&mut p).await;
    for sql in [
        "UPDATE engage__sms SET body = 'x'",
        "UPDATE engage__sms SET state = 'queued'",
        "UPDATE engage__sms SET direction = 'out'",
        "UPDATE engage__sms_thread SET place = 'x'",
        "UPDATE engage__sms_thread SET numbers = '[\"1\"]'",
        "UPDATE engage__sms_line SET color = 'x'",
        "UPDATE engage__sms_line SET device = ''",
    ] {
        p.run(sql);
        let r = p.sync().await.refused;
        assert!(r.len() == 1 && r[0].code == "engage.invalid", "{sql}: {:?}", r);
        p.sync().await;
    }
    p.insert(&SmsThreadRow { id: Id::new(), ..thread(&l, "+4930123456") }, &[]);
    assert_eq!(p.sync().await.refused[0].code, "engage.invalid", "a second one for the same people");
    // A clock that is wrong would show it as connected for years.
    p.run(&format!("UPDATE engage__sms_line SET seen_at = {}", now() + 300 * DAY));
    synced(&mut p).await;
    assert!(t.get("SELECT seen_at || '' FROM engage__sms_line").await.parse::<i64>().unwrap() <= now());
    // Another user has a line of their own, and cannot write into this one.
    let mut other = t.k.device::<engage_api::Contract>("bob").await;
    other.sync().await;
    assert_eq!(other.all::<SmsRow>().len(), 0);
    other.insert(
        &SmsThreadRow {
            owner_id: user("bob"),
            id: SmsThreadRow::id_of(l.id, &["+1".into()]),
            numbers: Json(vec!["+1".into()]),
            ..thread(&l, BOB)
        },
        &[],
    );
    assert!(!other.sync().await.refused.is_empty());
    let there = SmsThreadRow { owner_id: user("bob"), ..thread(&l, "+4930123456") };
    other.insert(&SmsRow { owner_id: user("bob"), thread_id: thread(&l, BOB).id, ..incoming(&l, BOB, now(), "Mine") }, &[]);
    other.insert(&there, &[]);
    assert_eq!(other.sync().await.refused.len(), 2);

    // A picture, and whoever may see it.
    let mms = t.get("SELECT id FROM engage__sms").await.parse::<Id<SmsRow>>().unwrap();
    p.insert(&SmsFileRow { sms_id: mms, id: Id::new(), kind: "image/png".into(), size: 5, file: twodb_sdk::FileId::new() }, &[]);
    synced(&mut p).await;
    let page = t.asha().call(ListSms { thread: thread(&l, BOB).id, after: None, count: 5 }).await.unwrap();
    assert_eq!((page.files.len(), page.files[0].sms_id), (1, mms));
    p.run("UPDATE engage__sms_file SET kind = 'x/y'");
    assert_eq!(p.sync().await.refused[0].code, "engage.invalid");
}

#[tokio::test]
async fn labels_belong_to_sms_only() {
    let t = T::start().await;
    let asha = t.asha();
    let (mut p, l) = phone(&t).await;
    let mine = thread(&l, BOB);
    p.insert(&mine, &[]);
    p.insert(&incoming(&l, BOB, now(), "Hello"), &[]);
    synced(&mut p).await;
    let label = LabelRow { id: Id::new(), owner_id: user("asha"), name: "Friends".into(), color: "#4f63ad".into(), inside: None, position: 1.0 };
    asha.call(SaveLabel { label: label.clone() }).await.unwrap();
    asha.call(ChangeSmsThreads { ids: vec![mine.id], place: Some("archive".into()), read: None, starred: None, muted: None, add_labels: vec![label.id], remove_labels: vec![] }).await.unwrap();
    let page = asha.call(ListSmsThreads { label: Some(label.id), ..threads("inbox") }).await.unwrap();
    assert_eq!(page.threads.len(), 1, "a label also finds archived conversations");
    assert_eq!(page.labels, [SmsThreadLabelRow { thread_id: mine.id, label_id: label.id }]);
    let direct = asha.call(GetSmsThread { id: mine.id }).await.unwrap();
    assert_eq!(direct.thread.id, mine.id);
    assert_eq!(direct.labels.len(), 1, "a search can open an archived, labelled conversation");
    refused(t.bob().call(GetSmsThread { id: mine.id }).await, "engage.not_found");
    assert_eq!(asha.call(threads("inbox")).await.unwrap().labels.len(), 0, "the unfiltered inbox has no archived conversation");
    assert_eq!(asha.call(ListThreads { view: "inbox".into(), accounts: vec![], label: None, unread_only: false, after: None, count: 50 }).await.unwrap().threads.len(), 0);
    asha.call(ChangeSmsThreads { ids: vec![mine.id], place: None, read: None, starred: None, muted: None, add_labels: vec![], remove_labels: vec![label.id] }).await.unwrap();
    assert_eq!(asha.call(ListSmsThreads { label: Some(label.id), ..threads("inbox") }).await.unwrap().threads.len(), 0);
    p.sync().await;
    assert_eq!(p.get("SELECT count(*) FROM engage__sms_thread_label"), "0", "removing a label syncs to the phone");
}

#[tokio::test]
async fn a_label_has_pages() {
    let t = T::start().await;
    let asha = t.asha();
    let (mut p, l) = phone(&t).await;
    let label = LabelRow { id: Id::new(), owner_id: user("asha"), name: "Friends".into(), color: "#4f63ad".into(), inside: None, position: 1.0 };
    asha.call(SaveLabel { label: label.clone() }).await.unwrap();
    let mut all = vec![];
    for n in 0..3 {
        let thread = thread(&l, &format!("+49170123456{n}"));
        p.insert(&thread, &[]);
        p.insert(&incoming(&l, &thread.numbers.0[0], now() + n as i64, "Hello"), &[]);
        all.push(thread);
    }
    synced(&mut p).await;
    for thread in &all {
        asha.call(ChangeSmsThreads { ids: vec![thread.id], place: Some("archive".into()), read: None, starred: None, muted: None, add_labels: vec![label.id], remove_labels: vec![] }).await.unwrap();
    }
    let first = asha.call(ListSmsThreads { label: Some(label.id), count: 1, ..threads("inbox") }).await.unwrap();
    assert_eq!(first.threads.len(), 1);
    let second = asha.call(ListSmsThreads { after: first.next.clone(), label: Some(label.id), count: 1, ..threads("inbox") }).await.unwrap();
    let third = asha.call(ListSmsThreads { after: second.next.clone(), label: Some(label.id), count: 1, ..threads("inbox") }).await.unwrap();
    let ids = [first, second, third].iter().flat_map(|p| p.threads.iter().map(|t| t.id)).collect::<Vec<_>>();
    assert_eq!(ids.len(), 3, "all labelled conversations, exactly once");
    assert_eq!(ids.iter().collect::<std::collections::BTreeSet<_>>().len(), 3);
}
