//! With 200,000 mails on the device.
use crate::common::*;
use engage_api::*;
use serde_json::{Value as Json, json};
use std::time::{Duration, Instant};
use twodb_contract::Request;

/// The machines of GitHub are several times slower.
fn slower() -> u64 {
    if std::env::var_os("CI").is_some() { 5 } else { 1 }
}

#[tokio::test(flavor = "multi_thread")]
async fn two_hundred_thousand_mails() {
    let s = start().await;
    let home = s.space("Home").await;
    let a = s.account(&s.asha, home, &address("asha")).await;
    let l = line(s.asha.id, "+919800000000");
    s.web(&s.asha, &[home], SaveLine { line: l.clone() }).await.unwrap();
    let c = calendar(s.asha.id, "Mine");
    s.web(&s.asha, &[home], SaveCalendar { calendar: c.clone() }).await.unwrap();
    let big = label(s.asha.id, "Big");
    s.web(&s.asha, &[home], SaveLabel { label: big.clone() }).await.unwrap();
    let (me, account, line, start) = (s.asha.id, a.id, l.id, now() - 200_000 * 60_000);
    let word = "CASE i % 5 WHEN 0 THEN 'rent' WHEN 1 THEN 'plants' WHEN 2 THEN 'water' WHEN 3 THEN 'report' ELSE 'holiday' END";
    // Two mails in each conversation.
    s.sql(format!(
        "CREATE TEMP TABLE n(i INTEGER PRIMARY KEY); WITH RECURSIVE x(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM x WHERE i < 200000) INSERT INTO n SELECT i FROM x;
        INSERT INTO engage__thread(id, owner_id, account_id, subject, snippet, people, messages, has_files, has_sent, last_at, last_in_at, place, placed_for, seen_at, starred, muted)
        SELECT printf('%026d', i), '{me}', '{account}', {word} || ' ' || i, 'Some text', '[{{\"name\":\"Bob\",\"address\":\"bob' || (i % 900) || '@else.example\"}}]', 2, 0, 0, {start} + i * 60000, {start} + i * 60000,
            CASE WHEN i % 10 = 0 THEN 'inbox' WHEN i % 97 = 1 THEN 'trash' ELSE 'archive' END, 0, CASE WHEN i % 7 = 0 THEN 0 ELSE {start} + i * 60000 END, i % 50 = 0, 0 FROM n WHERE i % 2 = 0;
        INSERT INTO engage__message(id, owner_id, account_id, thread_id, direction, header_id, sender, recipients, cc, bcc, reply_to, subject, snippet, at, size, verified, invite, trashed)
        SELECT printf('%026d', i), '{me}', '{account}', printf('%026d', i + i % 2), 'in', 'h' || i, '{{\"name\":\"Bob\",\"address\":\"bob' || (i % 900) || '@else.example\"}}', '[]', '[]', '[]', '[]', {word} || ' ' || i, 'Some text',
            {start} + i * 60000, 1, 'unknown', 'null', 0 FROM n;
        INSERT INTO engage__message_body(id, owner_id, text, html, cut) SELECT printf('%026d', i), '{me}', 'Hello, this is mail number ' || i || ' about the {{' || {word} || '}} of the house. It says word' || (i % 5000) || ' and thanks.', NULL, 0 FROM n;
        INSERT INTO engage__thread_label(thread_id, label_id) SELECT printf('%026d', i), '{label}' FROM n WHERE i % 40 = 0;
        INSERT INTO engage__sms_thread(id, owner_id, line_id, numbers, snippet, last_at, last_in_at, place, placed_for, seen_at, starred, muted)
        SELECT printf('%026d', i), '{me}', '{line}', '[\"+49151' || (1000000 + i) || '\"]', 'Hi', {start} + i, {start} + i, 'inbox', 0, 0, 0, 0 FROM n WHERE i <= 500;
        INSERT INTO engage__sms(id, owner_id, line_id, thread_id, direction, number, body, at, state)
        SELECT printf('%026d', i), '{me}', '{line}', printf('%026d', i % 500 + 1), 'in', '+49151' || (1000001 + i % 500), 'Message about ' || {word}, {start} + i, 'received' FROM n WHERE i <= 50000;
        INSERT INTO engage__event(id, calendar_id, uid, title, description, location, all_day, starts_at, ends_at, time_zone, repeats, skipped, over_at, state, busy, organizer, guests, reminders, edited_at)
        SELECT printf('%026d', i), '{calendar}', 'u' || i, {word} || ' ' || i, '', '', 0, {start} + i * 3600000, {start} + i * 3600000 + 1800000, 'Europe/Berlin', CASE WHEN i % 100 = 0 THEN 'FREQ=WEEKLY' END, '[]',
            CASE WHEN i % 100 = 0 THEN 253402300799000 ELSE {start} + i * 3600000 + 1800000 END, 'confirmed', 1, 'null', '[]', '[10]', 1 FROM n WHERE i <= 20000;
        INSERT INTO engage__contact(id, owner_id, source, name, first_name, last_name, company, job, notes, starred, edited_at) SELECT printf('%026d', i), '{me}', 'twodb', 'Person ' || i, '', '', '', '', '', 0, 1 FROM n WHERE i <= 3000;
        INSERT INTO engage__contact_value(contact_id, id, kind, label, value, plain) SELECT printf('%026d', i), printf('%026d', i), 'phone', '', '+49151' || (1000000 + i), '+49151' || (1000000 + i) FROM n WHERE i <= 3000;
        DROP TABLE n;",
        label = big.id, calendar = c.id,
    )).await;
    let began = Instant::now();
    let d = Device::new(&s, &s.asha).await;
    println!("took {:?}: the first sync", began.elapsed());
    assert_eq!(d.rows::<MessageRow>().len(), 200_000);
    // Everything is answered here.
    s.net.set(Mode::Off);
    let slow = std::cell::RefCell::new(vec![]);
    let note = |what: &str, most: u64, mut times: Vec<Duration>| {
        times.sort();
        println!("took {:?}, at most {:?}: {what}", times[times.len() / 2], times[times.len() - 1]);
        if times[times.len() / 2] > Duration::from_millis(most * slower()) { slow.borrow_mut().push(what.to_string()) }
    };
    let ask = async |what: &str, most: u64, method: &str, params: Json| {
        let (mut times, mut last) = (vec![], Json::Null);
        for _ in 0..7 {
            let began = Instant::now();
            last = d.call_json_in(method, params.clone(), &[]).await.unwrap_or_else(|e| panic!("{what}: {e} {:?}", e.detail));
            times.push(began.elapsed());
        }
        note(what, most, times);
        last
    };
    // The first time waits up to 5 seconds for the providers.
    d.call_json_in(Start::NAME, json!({}), &[]).await.unwrap();
    let _ = d.workspace().edit(|tx| tx.set_note("engage.providers", Some(&format!("{{\"at\":{},\"all\":[]}}", now()))));
    ask("start with all counts", 100, Start::NAME, json!({})).await;
    for view in ["inbox", "archive", "trash", "starred", "all", "snoozed", "sent"] {
        let r = ask(view, 100, ListThreads::NAME, json!(list(view))).await;
        assert_eq!(r["threads"].as_array().unwrap().len(), if ["snoozed", "sent"].contains(&view) { 0 } else { 50 }, "{view}");
    }
    ask("unread ones", 100, ListThreads::NAME, json!(ListThreads { unread_only: true, ..list("inbox") })).await;
    ask("one label", 100, ListThreads::NAME, json!(ListThreads { label: Some(big.id), ..list("all") })).await;
    let page = d.list_threads(ListThreads { count: 200, ..list("archive") }).await.unwrap();
    ask("the next page", 100, ListThreads::NAME, json!(ListThreads { after: page.next.clone(), ..list("archive") })).await;
    ask("one conversation", 100, GetThread::NAME, json!(GetThread { id: page.threads[0].thread.id, older_texts: true })).await;
    let find = |text: &str| json!(Search { text: text.into(), kinds: ["mail", "events", "contacts", "sms"].map(String::from).into(), after: None, count: 50 });
    for (what, text, some) in [("search for one", "word4321 199321", true), ("search for a common word", "rent", true), ("search while typing", "ho", true), ("search for two common words", "house rent", true), ("search with a place", "rent in:inbox", true), ("search for nothing", "xyzzy", false)] {
        let r = ask(what, 1000, Search::NAME, find(text)).await;
        assert_eq!(r["threads"].as_array().is_some_and(|t| !t.is_empty()), some, "{what}: {r}");
    }
    let from = now() - 150_000 * 60_000;
    ask("a month", 200, ListEvents::NAME, json!(ListEvents { from, until: from + 42 * DAY, calendars: vec![] })).await;
    ask("contacts", 100, ListContacts::NAME, json!(ListContacts { text: None, group: None, starred_only: false, after: None, count: 100 })).await;
    ask("contacts by number", 100, ListContacts::NAME, json!(ListContacts { text: Some("+49151100".into()), group: None, starred_only: false, after: None, count: 100 })).await;
    ask("people while typing", 100, SuggestPeople::NAME, json!(SuggestPeople { text: "per".into() })).await;
    ask("SMS", 100, ListSmsThreads::NAME, json!(ListSmsThreads { view: "inbox".into(), lines: vec![], label: None, after: None, count: 50 })).await;
    let ids: Vec<_> = page.threads.iter().map(|t| t.thread.id).collect();
    let mut times = vec![];
    for id in &ids[..7] {
        let began = Instant::now();
        d.change_threads(ChangeThreads { place: Some("trash".into()), read: Some(true), ..change(*id) }).await.unwrap();
        times.push(began.elapsed());
    }
    note("moving one", 100, times);
    let mut times = vec![];
    for n in 0..7 {
        let began = Instant::now();
        let all: Vec<_> = (0..200).map(|i| engage_client::PhoneSms { incoming: true, numbers: vec![format!("+49151{}", 1000000 + i % 20)], at: start - n * 1000 - i, body: format!("Old {n} {i}"), read: true, failed: false }).collect();
        d.take_sms(l.id, &all).unwrap();
        times.push(began.elapsed());
    }
    note("taking over 200 SMS", 1000, times);
    let time = |f: &dyn Fn()| (0..5).map(|_| { let b = Instant::now(); f(); b.elapsed() }).collect::<Vec<_>>();
    note("reminders", 300, time(&|| assert_eq!(d.reminders(now() - 100 * DAY, 50, "UTC").unwrap().len(), 50)));
    note("contacts for the phone", 500, time(&|| assert_eq!(d.contact_changes(&Default::default()).unwrap().changed.len(), 3000)));
    assert!(slow.borrow().is_empty(), "too slow: {slow:?}");
}
