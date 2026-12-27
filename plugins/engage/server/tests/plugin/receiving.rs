use crate::*;
use engage_core::provider::ProviderError;
use twodb_sdk::Json;

fn from_bob(id: &str, me: &str, subject: &str, more: &str) -> Vec<u8> {
    mail(id, "Bob <bob@else.example>", me, subject, more, &format!("Text of {id}"))
}
/// Everything that matters, without ids that are different each time.
async fn all(t: &T) -> Vec<String> {
    let threads = "SELECT subject || '|' || snippet || '|' || people || '|' || messages || '|' || has_files || '|' || has_sent || '|' || last_at || '|' || last_in_at || '|' || place || '|' || seen_at || '|' || starred FROM engage__thread ORDER BY 1";
    let messages = "SELECT m.subject || '|' || m.direction || '|' || t.subject || '|' || m.at || '|' || (SELECT count(*) FROM engage__attachment a WHERE a.message_id = m.id) || '|' || (SELECT count(*) FROM engage__message_body b WHERE b.id = m.id)
        || '|' || (SELECT count(*) FROM _kernel_file f WHERE f.id = m.original AND f.deleted IS NULL AND f.stored = 1) FROM engage__message m JOIN engage__thread t ON t.id = m.thread_id ORDER BY 1";
    let fetched = "SELECT remote_id || '|' || header_id || '|' || stored FROM engage__fetched ORDER BY 1";
    let labels = "SELECT t.subject || '|' || l.name FROM engage__thread_label x JOIN engage__thread t ON t.id = x.thread_id JOIN engage__label l ON l.id = x.label_id ORDER BY 1";
    let senders = "SELECT address || '|' || name || '|' || written || '|' || last_at FROM engage__sender ORDER BY 1";
    let accounts = "SELECT state || '|' || imported || '|' || to_import FROM engage__account";
    let mut all = vec![];
    for sql in [threads, messages, fetched, labels, senders, accounts] {
        all.extend(t.list(sql).await);
    }
    let mut events: Vec<_> = vec![];
    for e in t.k.emitted::<MailReceived>().await {
        events.push(format!("event {}", t.get(&format!("SELECT subject FROM engage__message WHERE id = '{}'", e.message)).await));
    }
    events.sort();
    all.extend(events);
    all.push(format!("{} files", t.k.files().keys().len()));
    all
}
fn label(name: &str) -> LabelRow {
    LabelRow { id: Id::new(), owner_id: user("asha"), name: name.into(), color: "#112233".into(), inside: None, position: 1.0 }
}
fn rule(field: Field, has: &str, actions: Vec<Action>) -> RuleRow {
    RuleRow { id: Id::new(), owner_id: user("asha"), account_id: None, name: "R".into(), conditions: Json(vec![Condition { field, has: has.into() }]), actions: Json(actions), active: true, position: 1.0 }
}

#[tokio::test]
async fn one_message_for_another_plugin() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    t.account(&asha, &me).await;
    t.mail(&me, 1, with_file("plugin-mail", &me, "plan.pdf", b"content")).await;
    let message = t.thread(&asha, "A file").await.messages.remove(0);
    let id = message.id;
    let plugin = t.k.as_user("asha").inside();
    let got = plugin.call(GetMail { id }).await.unwrap();
    assert_eq!((got.message, got.text), (message, "See this".into()));
    // The handler returns attachment metadata; file bytes are fetched only when opened.
    let mut files: Vec<_> = got.attachments.iter().map(|a| (&*a.name, a.file.is_some())).collect();
    // They come in no order.
    files.sort();
    assert_eq!(files, [("pic.png", false), ("plan.pdf", false)]);
    refused(plugin.call(GetMail { id: Id::new() }).await, "engage.not_found");
    refused(asha.call(GetMail { id }).await, "method_not_found");
}

#[tokio::test]
async fn conversations() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    t.account(&asha, &me).await;
    t.mail(&me, 1, from_bob("a1", &me, "Plan", "")).await;
    t.mail(&me, 2, from_bob("b1", &me, "Other", "")).await;
    assert_eq!(t.shown(&asha, "inbox").await, ["Other:1*", "Plan:1*"]);
    // An answer that was written in another program, and one to it.
    t.put(&me, Place::Sent, 3, mail("a2", &format!("Asha <{me}>"), "bob@else.example", "Re: Plan", "In-Reply-To: <a1@test>\r\nReferences: <a1@test>\r\n", "Yes")).await;
    assert_eq!(t.shown(&asha, "inbox").await, ["Plan:2", "Other:1*"], "whoever answers has read it");
    t.mail(&me, 4, from_bob("a3", &me, "Re: Plan", "References: <a1@test> <a2@test>\r\n")).await;
    assert_eq!(t.shown(&asha, "inbox").await, ["Plan:3*", "Other:1*"]);
    let d = t.thread(&asha, "Plan").await;
    assert_eq!(d.messages.iter().map(|m| &*m.direction).collect::<Vec<_>>(), ["in", "out", "in"]);
    assert_eq!((d.info.thread.people.0.len(), &*d.info.thread.people.0[0].name, &*d.info.thread.snippet), (1, "Bob", "Text of a3"));
    assert_eq!((d.info.thread.last_at, d.info.thread.last_in_at, d.info.thread.has_sent), (THEN + 4 * MINUTE, THEN + 4 * MINUTE, true));
    assert_eq!(t.shown(&asha, "sent").await, ["Plan:3*"]);

    // Two that turn out to be one: the third names both.
    t.mail(&me, 5, from_bob("c1", &me, "Left", "")).await;
    t.mail(&me, 6, from_bob("d1", &me, "Right", "")).await;
    let (l, r) = (label("L"), label("R"));
    for (l, name) in [(&l, "Left"), (&r, "Right")] {
        asha.call(SaveLabel { label: l.clone() }).await.unwrap();
        let id = t.thread(&asha, name).await.info.thread.id;
        asha.call(ChangeThreads { add_labels: vec![l.id], read: Some(name == "Right"), starred: Some(name == "Right"), ..change(id) }).await.unwrap();
    }
    t.mail(&me, 7, from_bob("c2", &me, "Re: Left", "In-Reply-To: <c1@test>\r\nReferences: <c1@test> <d1@test>\r\n")).await;
    assert_eq!(t.shown(&asha, "inbox").await, ["Left:3*", "Plan:3*", "Other:1*"]);
    let d = t.thread(&asha, "Left").await;
    assert_eq!((d.info.labels.len(), d.info.thread.starred), (2, true));
    // Later ones find it too, whichever they name.
    t.mail(&me, 8, from_bob("d2", &me, "Re: Right", "In-Reply-To: <d1@test>\r\n")).await;
    assert_eq!(t.shown(&asha, "inbox").await[0], "Left:4*");

    // Without references: the same people and subject soon after.
    t.mail(&me, 9, from_bob("e1", &me, "Re: Other", "")).await;
    assert_eq!(t.shown(&asha, "inbox").await[0], "Other:2*");
    t.mail(&me, 10, mail("e2", "eve@evil.example", &me, "Re: Other", "", "x")).await;
    assert_eq!(t.shown(&asha, "inbox").await[..2], ["Re: Other:1*", "Other:2*"]);
    // The mail that is answered comes later than the answer.
    t.mail(&me, 12, from_bob("f2", &me, "Re: Late", "In-Reply-To: <f1@test>\r\n")).await;
    t.mail(&me, 11, from_bob("f1", &me, "Late", "")).await;
    assert_eq!(t.shown(&asha, "inbox").await[0], "Late:2*");
}

#[tokio::test]
async fn the_same_mail_twice() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    t.account(&asha, &me).await;
    t.mail(&me, 1, from_bob("a1", &me, "One", "")).await;
    t.put(&me, Place::Archive, 1, from_bob("a1", &me, "One", "")).await;
    assert_eq!((t.shown(&asha, "inbox").await, t.count("engage__fetched").await, t.k.emitted::<MailReceived>().await.len()), (vec!["One:1*".into()], 2, 1));
    // To oneself: first the copy, then it arrives.
    let mine = mail("s1", &format!("Asha <{me}>"), &me, "Note", "", "To myself");
    t.put(&me, Place::Sent, 2, mine.clone()).await;
    assert_eq!((t.shown(&asha, "inbox").await.len(), t.shown(&asha, "sent").await), (1, vec!["Note:1".into()]));
    t.mail(&me, 2, mine).await;
    assert_eq!(t.shown(&asha, "inbox").await, ["Note:1*", "One:1*"]);
    assert_eq!(t.shown(&asha, "sent").await, ["Note:1*"]);
    // The other way round.
    let mine = mail("s2", &format!("Asha <{me}>"), &me, "Second", "", "To myself");
    t.mail(&me, 3, mine.clone()).await;
    t.put(&me, Place::Sent, 3, mine).await;
    assert_eq!(t.shown(&asha, "inbox").await[0], "Second:1*");
    assert_eq!(t.shown(&asha, "sent").await, ["Second:1*", "Note:1*"]);
    // Somebody else with the same mail has a copy of their own.
    let bob = address("bob");
    t.account(&t.bob(), &bob).await;
    t.mail(&bob, 1, from_bob("a1", &me, "One", "")).await;
    assert_eq!((t.shown(&t.bob(), "inbox").await, t.count("engage__message").await), (vec!["One:1*".into()], 4));
}

#[tokio::test]
async fn spam_and_trash_of_the_provider() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    t.account(&asha, &me).await;
    t.mail(&me, 1, from_bob("a1", &me, "Good", "")).await;
    let events = t.k.emitted::<MailReceived>().await.len();
    t.put(&me, Place::Spam, 2, mail("x1", "eve@evil.example", &me, "Re: Good", "In-Reply-To: <a1@test>\r\nReferences: <a1@test> <later@test>\r\n", "Buy")).await;
    assert_eq!((t.shown(&asha, "inbox").await, t.shown(&asha, "spam").await, t.shown(&asha, "all").await), (vec!["Good:1*".into()], vec!["Re: Good:1*".into()], vec!["Good:1*".into()]));
    assert_eq!(t.k.emitted::<MailReceived>().await.len(), events, "spam makes no noise");
    // What spam has named does not get drawn into it.
    t.mail(&me, 3, from_bob("later", &me, "Honest", "")).await;
    t.mail(&me, 4, from_bob("a2", &me, "Re: Good", "In-Reply-To: <a1@test>\r\n")).await;
    assert_eq!(t.shown(&asha, "inbox").await, ["Good:2*", "Honest:1*"]);
    // Nor can it take the id of a mail that others have named already.
    t.mail(&me, 5, from_bob("b1", &me, "Chain", "References: <missing@test>\r\n")).await;
    t.put(&me, Place::Spam, 6, mail("missing", "eve@evil.example", &me, "Fake", "", "x")).await;
    t.mail(&me, 7, from_bob("b2", &me, "Another subject", "In-Reply-To: <missing@test>\r\n")).await;
    assert_eq!(t.shown(&asha, "inbox").await[0], "Chain:2*");
    // An honest answer to a mail in spam is not spam.
    t.put(&me, Place::Spam, 8, mail("x2", "eve@evil.example", &me, "Win", "", "x")).await;
    t.mail(&me, 9, from_bob("b3", &me, "Re: Win", "In-Reply-To: <x2@test>\r\n")).await;
    assert_eq!((t.shown(&asha, "inbox").await[0].clone(), t.shown(&asha, "spam").await.len()), ("Re: Win:1*".into(), 3));
    t.put(&me, Place::Trash, 5, from_bob("t1", &me, "Thrown", "")).await;
    assert_eq!((t.shown(&asha, "trash").await, t.count("engage__sender WHERE address = 'eve@evil.example'").await), (vec!["Thrown:1*".into()], 0));
    assert_eq!(t.count("engage__bin").await, 5); // the spam, and mail and conversation in the trash
}

#[tokio::test]
async fn rules_and_blocked_senders() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let l = label("Bills");
    asha.call(SaveLabel { label: l.clone() }).await.unwrap();
    let save = async |r: RuleRow| asha.call(SaveRule { rule: r }).await.unwrap();
    save(rule(Field::Subject, "invoice", vec![Action::Label { label: l.id }, Action::MarkRead, Action::Archive])).await;
    save(rule(Field::From, "shop", vec![Action::Star, Action::Mute])).await;
    save(RuleRow { active: false, ..rule(Field::Subject, "plan", vec![Action::Trash]) }).await;
    save(RuleRow { position: 3.0, ..rule(Field::HasFile, "", vec![Action::Trash]) }).await;
    world(&me, |w| w.put(Place::Inbox, THEN, false, mail("old", "a@shop.example", &me, "Old invoice", "", "x")));
    let a = t.account(&asha, &me).await;
    assert_eq!(t.shown(&asha, "inbox").await, ["Old invoice:1*"], "rules are for new mail");
    save(RuleRow { account_id: Some(a.id), ..rule(Field::Text, "secret word", vec![Action::Spam]) }).await;

    t.mail(&me, 1, mail("n1", "a@shop.example", &me, "Your Invoice 7", "", "x")).await;
    let d = t.thread(&asha, "Your Invoice 7").await.info;
    assert_eq!((&*d.thread.place, d.unread, d.thread.starred, d.thread.muted, d.labels), ("archive", false, true, true, vec![l.id]));
    // Muted: it stays in the archive.
    t.mail(&me, 2, mail("n2", "a@shop.example", &me, "Re: Your Invoice 7", "In-Reply-To: <n1@test>\r\n", "x")).await;
    assert_eq!(t.thread(&asha, "Your Invoice 7").await.info.thread.place, "archive");
    t.mail(&me, 3, from_bob("n3", &me, "The plan", "")).await;
    t.mail(&me, 4, with_file("n4", &me, "a.pdf", b"x")).await;
    t.mail(&me, 5, mail("n5", "c@else.example", &me, "Hi", "", "the Secret Word")).await;
    assert_eq!((t.shown(&asha, "inbox").await, t.shown(&asha, "trash").await, t.shown(&asha, "spam").await), (vec!["The plan:1*".into(), "Old invoice:1*".into()], vec!["A file:1*".into()], vec!["Hi:1*".into()]));

    asha.call(SaveSender { address: "Eve@Evil.example".into(), show_images: None, blocked: Some(true) }).await.unwrap();
    t.mail(&me, 6, mail("n6", "Eve <eve@evil.example>", &me, "Hello", "", "x")).await;
    assert_eq!(t.shown(&asha, "spam").await, ["Hello:1*", "Hi:1*"]);
    let s = asha.call(ListSenders {}).await.unwrap();
    assert_eq!((s.len(), &*s[0].address, s[0].blocked, s[0].show_images), (1, "eve@evil.example", true, false));
    // Somebody else has not blocked them.
    let bob = address("bob");
    t.account(&t.bob(), &bob).await;
    t.mail(&bob, 1, mail("n6", "Eve <eve@evil.example>", &bob, "Hello", "", "x")).await;
    assert_eq!(t.shown(&t.bob(), "inbox").await, ["Hello:1*"]);
}

#[tokio::test]
async fn new_mail_and_what_the_user_did() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    t.account(&asha, &me).await;
    for (n, name) in ["Archived", "Snoozed", "Muted", "Thrown", "Spam"].into_iter().enumerate() {
        t.mail(&me, n as i64, from_bob(&format!("a{n}"), &me, name, "")).await;
        let id = t.thread(&asha, name).await.info.thread.id;
        let c = change(id);
        let c = match name {
            "Archived" => ChangeThreads { place: Some("archive".into()), read: Some(true), ..c },
            "Snoozed" => ChangeThreads { snooze: Some(Snooze::Until { at: now() + DAY }), ..c },
            "Muted" => ChangeThreads { place: Some("archive".into()), muted: Some(true), ..c },
            "Thrown" => ChangeThreads { place: Some("trash".into()), ..c },
            _ => ChangeThreads { place: Some("spam".into()), ..c },
        };
        asha.call(c).await.unwrap();
    }
    assert!(t.shown(&asha, "inbox").await.is_empty());
    for n in 0..5 {
        t.mail(&me, 10 + n, from_bob(&format!("b{n}"), &me, "Re", &format!("In-Reply-To: <a{n}@test>\r\n"))).await;
    }
    assert_eq!(t.shown(&asha, "inbox").await, ["Thrown:2*", "Snoozed:2*", "Archived:2*"]);
    assert_eq!((t.shown(&asha, "archive").await, t.shown(&asha, "spam").await, t.shown(&asha, "snoozed").await.len()), (vec!["Muted:2*".into()], vec!["Spam:2*".into()], 0));
    assert_eq!(t.count("engage__bin").await, 1);
}

/// Mail servers tell only the second, and their clocks may be wrong.
#[tokio::test]
async fn an_answer_that_is_older_than_the_question() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    t.account(&asha, &me).await;
    let put = async |place, at: i64, id: &str, more: &str| {
        world(&me, |w| w.put(place, THEN + at, place == Place::Sent, mail(id, if place == Place::Sent { &me } else { "Bob <bob@else.example>" }, "bob@else.example", "Quick", more, id)));
        t.later(11 * MINUTE).await;
    };
    put(Place::Sent, 700, "q1", "").await;
    put(Place::Inbox, 0, "q2", "In-Reply-To: <q1@test>\r\n").await;
    put(Place::Inbox, 0, "q3", "In-Reply-To: <q2@test>\r\n").await;
    let d = t.thread(&asha, "Quick").await;
    assert_eq!((d.info.unread, d.messages.iter().map(|m| &*m.header_id).collect::<Vec<_>>()), (true, vec!["q1@test", "q2@test", "q3@test"]));
    // Much too late: it is where it belongs, but still new.
    asha.call(ChangeThreads { read: Some(true), ..change(d.info.thread.id) }).await.unwrap();
    put(Place::Inbox, -HOUR, "q0", "In-Reply-To: <q1@test>\r\n").await;
    let d = t.thread(&asha, "Quick").await;
    assert_eq!((d.info.unread, &*d.messages[0].header_id), (true, "q0@test"));
}

/// Found while old mail is read, the newest first: what was not read stays so.
#[tokio::test]
async fn joining_does_not_mark_as_read() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    world(&me, |w| {
        w.put(Place::Inbox, THEN, true, from_bob("both", &me, "Both", "References: <unread@test> <read@test>\r\n"));
        w.put(Place::Inbox, THEN + MINUTE, false, from_bob("unread", &me, "Unread", ""));
        w.put(Place::Inbox, THEN + 2 * MINUTE, true, from_bob("read", &me, "Read", ""));
    });
    t.account(&asha, &me).await;
    assert_eq!(t.shown(&asha, "inbox").await, ["Both:3*"]);
}

/// Stops the work after each step, and goes on. The end is always the same.
#[tokio::test]
async fn a_crash_at_any_point_changes_nothing_twice() {
    let run = async |stop: Option<usize>| {
        let t = T::start().await;
        let (asha, me) = (t.asha(), address("asha"));
        let l = label("New");
        asha.call(SaveLabel { label: l.clone() }).await.unwrap();
        asha.call(SaveRule { rule: rule(Field::Subject, "new", vec![Action::Label { label: l.id }, Action::Star]) }).await.unwrap();
        world(&me, |w| {
            for n in 0..8 {
                let more = if n % 3 == 0 { String::new() } else { format!("In-Reply-To: <o{}@test>\r\n", n - 1) };
                w.put(Place::Inbox, THEN + n, n % 2 == 0, from_bob(&format!("o{n}"), &me, &format!("Old {n}"), &more));
            }
        });
        asha.call(imap(&me, "pw")).await.unwrap();
        // The old mail first, then new mail, both with a crash.
        let mut crashed = false;
        if let Some(n) = stop {
            crashed |= t.crash_after(n).await;
        }
        t.work().await;
        world(&me, |w| {
            for n in 0..5 {
                w.put(Place::Inbox, THEN + 100 + n, false, from_bob(&format!("n{n}"), &me, &format!("New {n}"), ""));
            }
            w.put(Place::Inbox, THEN + 110, false, with_file("n9", &me, "a.pdf", b"x"));
        });
        t.pass(11 * MINUTE).await;
        if let Some(n) = stop {
            crashed |= t.crash_after(n).await;
        }
        t.work().await;
        t.later(11 * MINUTE).await;
        (all(&t).await, crashed)
    };
    let (want, _) = run(None).await;
    let has = |s: &str| want.iter().filter(|w| w.contains(s)).count();
    assert_eq!((has("event New"), has("event A file"), has("event Old"), has("|New"), want.last().unwrap().as_str()), (5, 1, 0, 10, "14 files"), "{want:#?}");
    let mut steps = 1;
    loop {
        let (got, crashed) = run(Some(steps)).await;
        assert_eq!(got, want, "stopped after {steps} steps");
        if !crashed {
            break;
        }
        steps += 1;
    }
    assert!(steps > 40, "only {steps} steps");
}

#[tokio::test]
async fn the_provider_forgets() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    world(&me, |w| for n in 0..5 { w.put(Place::Inbox, THEN + n, false, from_bob(&format!("o{n}"), &me, &format!("Old {n}"), "")); });
    t.account(&asha, &me).await;
    // Meanwhile: one that is new, one that is old but was never seen, and one the provider cannot give.
    let bad = world(&me, |w| {
        w.renewed += 1;
        w.put(Place::Inbox, THEN - HOUR, false, from_bob("m1", &me, "Moved here", ""));
        w.put(Place::Inbox, THEN + HOUR, false, from_bob("m2", &me, "Fresh", ""));
        let bad = w.put(Place::Inbox, THEN + HOUR, false, from_bob("m3", &me, "Bad", ""));
        w.broken.push(bad.clone());
        bad
    });
    t.later(6 * MINUTE).await;
    assert_eq!(t.shown(&asha, "inbox").await, ["Fresh:1*", "Old 4:1*", "Old 3:1*", "Old 2:1*", "Old 1:1*", "Old 0:1*", "Moved here:1*"]);
    assert_eq!(asha.call(Start {}).await.unwrap().accounts[0].state, "importing", "one is missing");
    let events = t.k.emitted::<MailReceived>().await;
    assert_eq!(events.len(), 1);
    // New mail comes in as always.
    t.mail(&me, 70, from_bob("m4", &me, "Later", "")).await;
    assert_eq!(t.shown(&asha, "inbox").await[0], "Later:1*");
    // It is tried for hours, and then left out.
    for _ in 0..7 {
        t.later(61 * MINUTE).await;
    }
    assert_eq!(asha.call(Start {}).await.unwrap().accounts[0].state, "importing");
    for _ in 0..3 {
        t.later(61 * MINUTE).await;
    }
    let a = asha.call(Start {}).await.unwrap().accounts.remove(0);
    assert_eq!((&*a.state, a.problem), ("ready", None));
    let asked = world(&me, |w| w.calls.iter().filter(|c| **c == format!("get {bad}")).count());
    t.later(2 * HOUR).await;
    assert_eq!(world(&me, |w| w.calls.iter().filter(|c| **c == format!("get {bad}")).count()), asked);
    // Forgotten while reading old mail.
    let (t, other) = (T::start().await, address("asha"));
    world(&other, |w| for n in 0..7 { w.put(Place::Inbox, THEN + n, false, from_bob(&format!("p{n}"), &other, &format!("P {n}"), "")); });
    world(&other, |w| w.fails.insert("old", ProviderError::Connection { why: "x".into() }));
    t.account(&t.asha(), &other).await;
    world(&other, |w| (w.fails.clear(), w.renewed += 1));
    t.later(6 * MINUTE).await;
    assert_eq!((t.shown(&t.asha(), "inbox").await.len(), t.k.emitted::<MailReceived>().await.len(), t.asha().call(Start {}).await.unwrap().accounts[0].state.clone()), (7, 0, "ready".into()));
}

#[tokio::test]
async fn an_account_that_fails() {
    let t = T::start().await;
    let (asha, me, good) = (t.asha(), address("asha"), address("good"));
    t.account(&asha, &me).await;
    t.account(&asha, &good).await;
    world(&me, |w| w.fails.insert("new", ProviderError::Connection { why: "no answer".into() }));
    let state = async || {
        let a = asha.call(Start {}).await.unwrap().accounts;
        (a[0].state.clone(), a[0].problem.clone().unwrap_or_default(), a[1].state.clone())
    };
    let news = || world(&me, |w| std::mem::take(&mut w.calls).iter().filter(|c| c.starts_with("new ")).count());
    t.later(6 * MINUTE).await;
    assert_eq!(state().await, ("ready".into(), String::new(), "ready".into()), "once is nothing");
    for n in 0..40 {
        world(&good, |w| w.put(Place::Inbox, THEN + n, false, from_bob(&format!("g{n}"), &good, &format!("G {n}"), "")));
        t.later(6 * MINUTE).await;
    }
    assert_eq!(t.threads(&asha, "inbox").await.len(), 40, "the other one goes on");
    assert_eq!(state().await, ("failed".into(), "The provider cannot be reached: no answer".into(), "ready".into()));
    assert_eq!(t.k.emitted::<AccountFailed>().await.len(), 1);
    news();
    for _ in 0..30 {
        t.later(6 * MINUTE).await;
    }
    assert_eq!(news(), 3, "about once an hour");
    world(&me, |w| w.fails.clear());
    // Whoever asks does not wait for an hour.
    asha.call(RefreshAccounts { account: None }).await.unwrap();
    t.work().await;
    assert_eq!(state().await, ("ready".into(), String::new(), "ready".into()));
    assert_eq!(news(), 1);
    asha.call(RefreshAccounts { account: None }).await.unwrap();
    t.work().await;
    assert_eq!(news(), 0, "not again within 10 seconds");

    // It asks us to wait: no problem.
    world(&me, |w| w.fails.insert("new", ProviderError::Later { seconds: 3000 }));
    t.later(6 * MINUTE).await;
    news();
    t.later(40 * MINUTE).await;
    assert_eq!((state().await.0, news()), ("ready".into(), 0));
    t.later(10 * MINUTE).await;
    assert_eq!(news(), 1);

    // The password does not work any more.
    world(&me, |w| (w.fails.clear(), w.password = Some("new".into())));
    t.later(51 * MINUTE).await;
    assert_eq!(state().await, ("needs_sign_in".into(), String::new(), "ready".into()));
    news();
    t.later(DAY).await;
    asha.call(RefreshAccounts { account: None }).await.unwrap();
    t.work().await;
    assert_eq!(news(), 0);
    t.put(&me, Place::Inbox, 500, from_bob("w1", &me, "Waited", "")).await;
    asha.call(AddImap { user: me.clone(), ..imap(&me, "new") }).await.unwrap();
    t.work().await;
    assert_eq!((state().await.0, t.shown(&asha, "inbox").await[0].clone()), ("ready".into(), "Waited:1*".into()));
}

#[tokio::test]
async fn nobody_asks_for_those_who_left() {
    let t = T::start().await;
    let (bob, me) = (t.bob(), address("bob"));
    t.account(&bob, &me).await;
    let owner = t.k.workspace().members().await.unwrap()[0].user;
    t.k.workspace().remove_member(owner, user("bob")).await.unwrap();
    world(&me, |w| w.calls.clear());
    t.later(HOUR).await;
    assert_eq!(world(&me, |w| w.calls.len()), 0);
    // Who comes back has everything again.
    world(&me, |w| w.put(Place::Inbox, THEN, false, from_bob("a1", &me, "Back", "")));
    bob.call(Start {}).await.unwrap();
    t.later(HOUR).await;
    assert_eq!(t.shown(&bob, "inbox").await, ["Back:1*"]);
}

/// Removed while the provider is asked, at any point.
#[tokio::test]
async fn removed_while_mail_comes_in() {
    for steps in 1..80 {
        let t = T::start().await;
        let (asha, me) = (t.asha(), address("asha"));
        world(&me, |w| for n in 0..4 { w.put(Place::Inbox, THEN + n, false, from_bob(&format!("o{n}"), &me, "Old", "")); });
        let a = asha.call(imap(&me, "pw")).await.unwrap();
        let mut left = steps;
        let mut work = pin!(t.k.run_jobs());
        std::future::poll_fn(|cx| {
            left -= 1;
            if left == 0 { Poll::Ready(()) } else { work.as_mut().poll(cx).map(drop) }
        }).await;
        if left > 0 {
            break;
        }
        asha.call(RemoveAccount { id: a.id }).await.unwrap();
        // Every other time, it is cleared before the provider has answered.
        if steps % 2 == 0 {
            t.work().await;
        }
        for (name, e) in work.await {
            assert_eq!(e, None, "{name}, removed after {steps} steps");
        }
        t.work().await;
        let rest = [t.count("engage__message").await, t.count("engage__thread").await, t.count("engage__fetched").await, t.count("engage__cursor").await, t.count("engage__account").await, t.count("_kernel_file WHERE deleted IS NULL").await];
        assert_eq!(rest, [0; 6], "removed after {steps} steps");
    }
}

#[tokio::test]
async fn a_rule_for_mail_that_is_here() {
    let t = T::start().await;
    let (asha, me, bobs) = (t.asha(), address("asha"), address("bob"));
    world(&me, |w| {
        for n in 0..450 {
            w.put(Place::Inbox, THEN + n * MINUTE, false, mail(&format!("o{n}"), &format!("p{n}@else.example"), &me, &format!("{} {n}", if n % 2 == 0 { "Bill" } else { "Chat" }), "", "x"));
        }
        w.put(Place::Trash, THEN, false, from_bob("t", &me, "Bill in the trash", ""));
    });
    t.account(&asha, &me).await;
    world(&bobs, |w| w.put(Place::Inbox, THEN, false, from_bob("t", &bobs, "Bill", "")));
    t.account(&t.bob(), &bobs).await;
    let r = rule(Field::Subject, "bill", vec![Action::Archive, Action::Star, Action::MarkRead]);
    asha.call(SaveRule { rule: r.clone() }).await.unwrap();
    asha.call(RunRule { id: r.id }).await.unwrap();
    t.work().await;
    assert_eq!(t.count("engage__thread WHERE place = 'archive' AND starred = 1 AND last_in_at <= seen_at").await, 225);
    assert_eq!((t.count("engage__thread WHERE place = 'inbox'").await, t.shown(&asha, "trash").await, t.shown(&t.bob(), "inbox").await), (226, vec!["Bill in the trash:1*".into()], vec!["Bill:1*".into()]));
    asha.call(DeleteRule { id: r.id }).await.unwrap();
    assert!(asha.call(ListRules {}).await.unwrap().is_empty());
}
