use crate::{*, made_up::Sending};
use engage_core::provider::ProviderError;
use twodb_kernel::FileOf;
use twodb_sdk::{FileId, Json};

fn text(o: &engage_core::provider::Outgoing) -> String {
    String::from_utf8(o.bytes.to_vec()).unwrap()
}
fn sent(me: &str) -> Vec<String> {
    world(me, |w| w.sent.iter().map(text).collect())
}
async fn save(who: &Caller<'_>, d: &DraftRow) -> DraftRow {
    who.call(SaveDraft { draft: d.clone(), read_at: None }).await.unwrap()
}
async fn send(who: &Caller<'_>, id: Id<DraftRow>) -> DraftRow {
    who.call(SendDraft { id, at: None }).await.unwrap()
}
async fn state(t: &T, id: Id<DraftRow>) -> String {
    t.get(&format!("SELECT state || coalesce(': ' || problem, '') FROM engage__draft WHERE id = '{id}'")).await
}
async fn upload(t: &T, f: &DraftFileRow, bytes: &[u8]) {
    let of = FileOf { user: user("asha"), workspace: t.k.workspace().id(), table: "engage__draft_file".into(), key: vec![f.draft_id.to_string(), f.id.to_string()], file: f.file.unwrap() };
    let link = t.k.kernel().upload_link(of.clone(), bytes.len() as u64, "text/plain").await.unwrap();
    t.k.files().upload(&link, bytes).unwrap();
    t.k.kernel().upload_finished(of).await.unwrap();
}
fn file(d: Id<DraftRow>, name: &str, size: i64) -> DraftFileRow {
    DraftFileRow { draft_id: d, id: Id::new(), name: name.into(), kind: "text/plain".into(), size, content_id: None, file: Some(FileId::new()), copy_of: None }
}

#[tokio::test]
async fn saving_a_draft() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let a = t.account(&asha, &me).await;
    let new = draft(a.id, "x@y.example", "First");
    let one = save(&asha, &new).await;
    assert!(one.edited_at > 0 && one.state == "draft");
    let same = asha.call(SaveDraft { draft: new.clone(), read_at: None }).await.unwrap();
    assert_eq!(same, one, "the answer got lost, and it is saved again");
    let two = asha.call(SaveDraft { draft: DraftRow { subject: "Second".into(), state: "sent".into(), problem: Some("x".into()), ..one.clone() }, read_at: Some(one.edited_at) }).await.unwrap();
    assert!(two.edited_at > one.edited_at && two.subject == "Second" && two.state == "draft" && two.problem.is_none());
    refused(asha.call(SaveDraft { draft: DraftRow { subject: "Third".into(), ..one.clone() }, read_at: Some(one.edited_at) }).await, "engage.draft_changed");
    // Two in the same moment, or a clock that went back: it still differs, so nobody overwrites the other.
    t.sql(&format!("UPDATE engage__draft SET edited_at = {}", now() + HOUR)).await;
    let ahead = asha.call(ListDrafts {}).await.unwrap().remove(0).draft;
    let two = asha.call(SaveDraft { draft: ahead.clone(), read_at: Some(ahead.edited_at) }).await.unwrap();
    assert!(two.edited_at > ahead.edited_at);
    let other = draft(a.id, "x@y.example", "Other");
    refused(asha.call(SaveDraft { draft: other.clone(), read_at: Some(5) }).await, "engage.not_found");
    for bad in [DraftRow { account_id: Id::new(), ..other.clone() }, DraftRow { kind: "odd".into(), ..other.clone() }, DraftRow { recipients: Json(vec![person("a@b.example"); 501]), ..other.clone() }] {
        refused(asha.call(SaveDraft { draft: bad, read_at: None }).await, "engage.invalid");
    }
    // An identity that was removed meanwhile is no reason to lose the text.
    assert_eq!(asha.call(SaveDraft { draft: DraftRow { identity_id: Some(Id::new()), ..other.clone() }, read_at: None }).await.unwrap().identity_id, None);
    // An address may be half typed, but it cannot be sent.
    let half = save(&asha, &DraftRow { recipients: Json(vec![person("half")]), ..draft(a.id, "", "Half") }).await;
    refused(asha.call(SendDraft { id: half.id, at: None }).await, "engage.invalid");
    refused(asha.call(SendDraft { id: save(&asha, &DraftRow { recipients: Default::default(), ..draft(a.id, "", "Nobody") }).await.id, at: None }).await, "engage.invalid");
    let all = asha.call(ListDrafts {}).await.unwrap();
    assert!(all.len() == 4 && all.windows(2).all(|w| w[0].draft.edited_at >= w[1].draft.edited_at));
    asha.call(DeleteDraft { id: one.id }).await.unwrap();
    refused(asha.call(DeleteDraft { id: one.id }).await, "engage.not_found");
    refused(asha.call(SaveDraft { draft: two.clone(), read_at: Some(two.edited_at) }).await, "engage.not_found");
}

#[tokio::test]
async fn sending_and_undoing() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let a = t.account(&asha, &me).await;
    let d = save(&asha, &DraftRow { cc: Json(vec![person("c@y.example")]), bcc: Json(vec![person("hidden@y.example")]), ..draft(a.id, "x@y.example", "Hi") }).await;
    let q = send(&asha, d.id).await;
    assert_eq!((&*q.state, (q.send_at.unwrap() - now() - 10_000).abs() < 2000), ("queued", true));
    refused(asha.call(SaveDraft { draft: q.clone(), read_at: Some(q.edited_at) }).await, "engage.already_sent");
    t.work().await;
    assert!(sent(&me).is_empty());
    let u = asha.call(UndoSend { id: d.id }).await.unwrap();
    assert_eq!((&*u.state, u.send_at, u.edited_at > d.edited_at), ("draft", None, true));
    assert_eq!(asha.call(UndoSend { id: d.id }).await.unwrap(), u);
    t.later(HOUR).await;
    assert!(sent(&me).is_empty(), "it was undone");

    send(&asha, d.id).await;
    t.later(11_000).await;
    assert_eq!(state(&t, d.id).await, "sent");
    let o = world(&me, |w| w.sent.clone());
    assert_eq!((o.len(), &*o[0].sender, o[0].recipients.clone()), (1, &*me, vec!["x@y.example".into(), "c@y.example".into(), "hidden@y.example".to_string()]));
    let m = text(&o[0]);
    assert!(m.contains("Hello") && m.contains("Subject: Hi") && !m.contains("hidden") && !m.to_lowercase().contains("\nbcc:"), "{m}");
    for r in [asha.call(UndoSend { id: d.id }).await, asha.call(SendDraft { id: d.id, at: None }).await, asha.call(SaveDraft { draft: d.clone(), read_at: Some(d.edited_at) }).await] {
        refused(r, "engage.already_sent");
    }
    assert!(asha.call(ListDrafts {}).await.unwrap().is_empty());
    let c = t.thread(&asha, "Hi").await;
    assert_eq!((c.messages.len(), &*c.messages[0].direction, c.messages[0].bcc.0.len(), c.info.unread, &*c.info.thread.place), (1, "out", 1, false, "archive"));
    assert_eq!(t.k.emitted::<MailSent>().await.len(), 1);
    t.later(DAY / 2).await;
    assert_eq!(sent(&me).len(), 1);
    // Deleted some day, and the same draft does not come back.
    asha.call(DeleteDraft { id: d.id }).await.unwrap();
    refused(asha.call(SaveDraft { draft: d.clone(), read_at: None }).await, "engage.not_found");

    // At a time of its own.
    let d = save(&asha, &draft(a.id, "x@y.example", "Later")).await;
    refused(asha.call(SendDraft { id: d.id, at: Some(now() + 400 * DAY) }).await, "engage.invalid");
    asha.call(SendDraft { id: d.id, at: Some(now() + 5 * HOUR) }).await.unwrap();
    t.later(4 * HOUR).await;
    assert_eq!((sent(&me).len(), state(&t, d.id).await), (1, "queued".into()));
    t.later(61 * MINUTE).await;
    assert_eq!((sent(&me).len(), state(&t, d.id).await), (2, "sent".into()));
    // Only hidden ones.
    let d = save(&asha, &DraftRow { recipients: Default::default(), bcc: Json(vec![person("hidden@y.example")]), ..draft(a.id, "", "Quiet") }).await;
    send(&asha, d.id).await;
    t.later(11_000).await;
    let last = world(&me, |w| w.sent.last().unwrap().clone());
    assert!(last.recipients == ["hidden@y.example"] && !text(&last).contains("hidden@"), "{}", text(&last));
}

#[tokio::test]
async fn answers_and_forwarded_files() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    world(&me, |w| {
        w.renames = true;
        w.keeps_copies = true;
        w.put(Place::Inbox, THEN, false, mail("a1", "bob@else.example", &me, "Plan", "In-Reply-To: <a0@test>\r\nReferences: <a0@test>\r\n", "x"));
        w.put(Place::Inbox, THEN + 1, false, with_file("f1", &me, "plan.pdf", b"the content"));
    });
    let a = t.account(&asha, &me).await;
    let i = IdentityRow { account_id: a.id, id: Id::new(), address: "other@me.example".into(), name: "Other".into(), signature: None };
    asha.call(SaveIdentity { identity: i.clone() }).await.unwrap();
    let about = t.thread(&asha, "Plan").await.messages[0].id;
    let d = save(&asha, &DraftRow { about: Some(about), kind: "reply".into(), identity_id: Some(i.id), ..draft(a.id, "bob@else.example", "Another subject") }).await;
    assert_eq!(t.thread(&asha, "Plan").await.drafts.len(), 1);
    send(&asha, d.id).await;
    t.later(11_000).await;
    let m = sent(&me).remove(0);
    assert!(m.contains("In-Reply-To: <a1@test>") && m.contains("References: <a0@test> <a1@test>") && m.contains("From: \"Other\" <other@me.example>"), "{m}");
    let c = t.thread(&asha, "Plan").await;
    assert_eq!((c.messages.len(), c.drafts.len(), &*c.messages[1].header_id, c.info.unread), (2, 0, "renamed-1@made.up", false));
    // The copy at the provider is the same mail, and the answer refers to the new name.
    t.later(11 * MINUTE).await;
    assert_eq!(t.thread(&asha, "Plan").await.messages.len(), 2);
    t.mail(&me, 5, mail("a3", "bob@else.example", &me, "Yes", "In-Reply-To: <renamed-1@made.up>\r\n", "x")).await;
    assert_eq!(t.thread(&asha, "Plan").await.messages.len(), 3);

    let of = t.thread(&asha, "A file").await;
    let pdf = of.attachments.iter().find(|a| a.content_id.is_none()).unwrap();
    let d = save(&asha, &DraftRow { about: Some(of.messages[0].id), kind: "forward".into(), ..draft(a.id, "z@y.example", "Fwd: A file") }).await;
    let f = DraftFileRow { size: 1, file: None, copy_of: Some(pdf.id), name: "new name.pdf".into(), ..file(d.id, "", 0) };
    asha.call(Attach { file: f.clone(), remove: false }).await.unwrap();
    asha.call(Attach { file: f.clone(), remove: false }).await.unwrap();
    let mine = asha.call(ListDrafts {}).await.unwrap().remove(0).files;
    assert_eq!((mine.len(), mine[0].size, &*mine[0].kind, mine[0].file.is_some()), (1, 11, "application/pdf", true));
    refused(asha.call(Attach { file: DraftFileRow { id: Id::new(), copy_of: Some(Id::new()), ..f.clone() }, remove: false }).await, "engage.not_found");
    send(&asha, d.id).await;
    t.later(11_000).await;
    let m = sent(&me).pop().unwrap();
    assert!(m.contains("new name.pdf") && m.contains("dGhlIGNvbnRlbnQ=") && !m.contains("In-Reply-To"), "{m}");
    let c = t.thread(&asha, "Fwd: A file").await;
    assert_eq!((c.messages.len(), c.attachments.len()), (1, 1));
    let link = asha.call(OpenAttachment { message: c.messages[0].id, id: c.attachments[0].id, image: None }).await.unwrap();
    assert_eq!(t.k.files().download(&link), b"the content");
}

#[tokio::test]
async fn files_of_a_draft() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let a = t.account(&asha, &me).await;
    let d = save(&asha, &draft(a.id, "x@y.example", "Files")).await;
    let (f, g) = (file(d.id, "a.txt", 5), file(d.id, "never.txt", 5));
    asha.call(Attach { file: g.clone(), remove: true }).await.unwrap();
    asha.call(Attach { file: f.clone(), remove: false }).await.unwrap();
    asha.call(Attach { file: f.clone(), remove: false }).await.unwrap();
    asha.call(Attach { file: g.clone(), remove: false }).await.unwrap();
    refused(asha.call(Attach { file: file(d.id, "big", 25_000_000), remove: false }).await, "engage.too_large");
    refused(asha.call(Attach { file: file(d.id, "", 1), remove: false }).await, "engage.invalid");
    refused(asha.call(Attach { file: file(Id::new(), "x", 1), remove: false }).await, "engage.not_found");
    upload(&t, &f, b"hello").await;
    refused(asha.call(SendDraft { id: d.id, at: None }).await, "engage.invalid"); // the other one was not uploaded
    asha.call(Attach { file: g, remove: true }).await.unwrap();
    send(&asha, d.id).await;
    t.later(11_000).await;
    assert!(sent(&me)[0].contains("aGVsbG8="), "{}", sent(&me)[0]);
    refused(asha.call(Attach { file: file(d.id, "late", 1), remove: false }).await, "engage.already_sent");
    refused(asha.call(Attach { file: f, remove: true }).await, "engage.already_sent");
}

/// The server stops after each step of sending. The mail goes out once, whatever the provider does.
#[tokio::test]
async fn a_crash_never_sends_twice() {
    for (sending, unsure) in [(Sending::Works, false), (Sending::Lost, false), (Sending::Works, true), (Sending::Lost, true), (Sending::Broken, false), (Sending::Broken, true)] {
        let (mut steps, mut unclear) = (1, 0);
        loop {
            let t = T::start().await;
            let (asha, me) = (t.asha(), address("asha"));
            let a = t.account(&asha, &me).await;
            world(&me, |w| (w.sending, w.unsure) = (sending, unsure));
            let d = save(&asha, &draft(a.id, "x@y.example", "Once")).await;
            send(&asha, d.id).await;
            t.pass(11_000).await;
            let crashed = t.crash_after(steps).await;
            world(&me, |w| if w.sending == Sending::Broken { w.sending = Sending::Works });
            for _ in 0..4 {
                t.later(70_000).await;
            }
            let (n, s) = (sent(&me).len(), state(&t, d.id).await);
            let what = format!("{unsure} {steps}: {n} {s}");
            assert!(n <= 1, "{what}");
            if s == "sent" {
                assert_eq!((n, t.shown(&asha, "sent").await, t.k.emitted::<MailSent>().await.len()), (1, vec!["Once:1".into()], 1), "{what}");
            } else {
                assert!(s.starts_with("unsure") && unsure, "{what}");
                unclear += 1;
                // The user decides. Now it may go out again.
                assert_eq!(asha.call(ListDrafts {}).await.unwrap().len(), 1);
                asha.call(SendDraft { id: d.id, at: Some(0) }).await.unwrap();
                world(&me, |w| w.sending = Sending::Works);
                t.work().await;
                assert_eq!((sent(&me).len(), state(&t, d.id).await), (n + 1, "sent".into()));
            }
            if !crashed {
                break;
            }
            steps += 1;
        }
        assert!(steps > 5, "{steps}");
        assert!(unclear > 0 || !(unsure && sending == Sending::Broken));
    }
}

#[tokio::test]
async fn the_provider_does_not_take_it() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let a = t.account(&asha, &me).await;
    let d = save(&asha, &draft(a.id, "x@y.example", "Hm")).await;
    world(&me, |w| w.fails.insert("send", ProviderError::Refused { why: "too many".into() }));
    send(&asha, d.id).await;
    t.later(11_000).await;
    assert_eq!(state(&t, d.id).await, "failed: too many");
    t.later(HOUR).await;
    let calls = || world(&me, |w| w.calls.iter().filter(|c| c.starts_with("send ")).count());
    assert_eq!(calls(), 1, "not again by itself");
    // It can be changed and sent again.
    let old = asha.call(ListDrafts {}).await.unwrap().remove(0).draft;
    asha.call(SaveDraft { draft: DraftRow { subject: "Better".into(), ..old.clone() }, read_at: Some(old.edited_at) }).await.unwrap();
    assert_eq!(state(&t, d.id).await, "draft");

    world(&me, |w| w.fails.insert("send", ProviderError::Connection { why: "no way".into() }));
    send(&asha, d.id).await;
    t.later(11_000).await;
    assert!(state(&t, d.id).await.starts_with("queued: The provider cannot be reached: no way"));
    // It can be taken back meanwhile.
    assert_eq!(asha.call(UndoSend { id: d.id }).await.unwrap().state, "draft");
    let before = calls();
    t.later(HOUR).await;
    assert_eq!(calls(), before);
    send(&asha, d.id).await;
    for _ in 0..30 {
        t.later(31 * MINUTE).await;
    }
    assert!(calls() - before > 20 && state(&t, d.id).await.starts_with("queued"));
    world(&me, |w| w.fails.clear());
    t.later(31 * MINUTE).await;
    assert_eq!((state(&t, d.id).await, sent(&me).len()), ("sent".into(), 1));

    // For a day.
    world(&me, |w| w.fails.insert("send", ProviderError::Connection { why: "no way".into() }));
    let d = save(&asha, &draft(a.id, "x@y.example", "Never")).await;
    send(&asha, d.id).await;
    for _ in 0..50 {
        t.later(31 * MINUTE).await;
    }
    assert!(state(&t, d.id).await.starts_with("failed: It could not be sent for a day"), "{}", state(&t, d.id).await);
    world(&me, |w| w.fails.clear());
    t.later(DAY).await;
    assert_eq!(sent(&me).len(), 1);

    // Signed out: it waits, and goes out after the next sign-in.
    world(&me, |w| w.password = Some("new".into()));
    let d = save(&asha, &draft(a.id, "x@y.example", "Waits")).await;
    send(&asha, d.id).await;
    t.later(11_000).await;
    t.later(HOUR).await;
    assert_eq!((state(&t, d.id).await, asha.call(Start {}).await.unwrap().accounts[0].state.clone()), ("queued: It waits until the account is connected again.".into(), "needs_sign_in".into()));
    asha.call(AddImap { user: me.clone(), ..imap(&me, "new") }).await.unwrap();
    t.later(2 * MINUTE).await;
    assert_eq!((state(&t, d.id).await, sent(&me).len()), ("sent".into(), 2));
}

/// The provider shows the copy before we know that it was sent, and it does not know the hidden ones.
#[tokio::test]
async fn the_copy_is_faster() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let a = t.account(&asha, &me).await;
    world(&me, |w| (w.sending, w.keeps_copies) = (Sending::Lost, true));
    let d = save(&asha, &DraftRow { bcc: Json(vec![person("hidden@y.example")]), ..draft(a.id, "x@y.example", "Fast") }).await;
    send(&asha, d.id).await;
    t.later(11_000).await;
    asha.call(RefreshAccounts { account: None }).await.unwrap();
    t.sql("UPDATE engage__cursor SET checked_at = 0").await;
    asha.call(RefreshAccounts { account: None }).await.unwrap();
    t.work().await;
    assert_eq!((t.shown(&asha, "sent").await, state(&t, d.id).await), (vec!["Fast:1".into()], "sending".into()));
    t.later(70_000).await;
    let c = t.thread(&asha, "Fast").await;
    assert_eq!((c.messages.len(), c.messages[0].bcc.0.len(), state(&t, d.id).await, t.k.emitted::<MailSent>().await.len()), (1, 1, "sent".into(), 1));
}

#[tokio::test]
async fn nothing_goes_out_for_those_who_left() {
    let t = T::start().await;
    let (bob, me) = (t.bob(), address("bob"));
    let a = t.account(&bob, &me).await;
    let d = save(&bob, &DraftRow { owner_id: user("bob"), ..draft(a.id, "x@y.example", "Later") }).await;
    bob.call(SendDraft { id: d.id, at: Some(now() + HOUR) }).await.unwrap();
    let owner = t.k.workspace().members().await.unwrap()[0].user;
    t.k.workspace().remove_member(owner, user("bob")).await.unwrap();
    t.later(2 * HOUR).await;
    assert_eq!((sent(&me).len(), state(&t, d.id).await), (0, "queued".into()));
}

/// Somebody guessed the id of a mail that is not theirs.
#[tokio::test]
async fn an_answer_to_the_mail_of_others() {
    let t = T::start().await;
    let (asha, bob, me, other) = (t.asha(), t.bob(), address("asha"), address("bob"));
    world(&me, |w| w.put(Place::Inbox, THEN, false, mail("private-id", "x@else.example", &me, "Private", "", "x")));
    t.account(&asha, &me).await;
    let b = t.account(&bob, &other).await;
    let about = t.thread(&asha, "Private").await.messages[0].id;
    let d = save(&bob, &DraftRow { owner_id: user("bob"), about: Some(about), kind: "reply".into(), ..draft(b.id, "x@y.example", "Hm") }).await;
    bob.call(SendDraft { id: d.id, at: Some(0) }).await.unwrap();
    t.work().await;
    assert!(!sent(&other)[0].contains("private-id"), "{}", sent(&other)[0]);
    assert_eq!((t.shown(&bob, "sent").await, t.thread(&asha, "Private").await.messages.len()), (vec!["Hm:1".into()], 1));
}

/// The answer got lost, and while nobody can ask, it stays unclear.
#[tokio::test]
async fn it_cannot_be_asked_for_long() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let a = t.account(&asha, &me).await;
    world(&me, |w| {
        w.sending = Sending::Lost;
        w.fails.insert("was_sent", ProviderError::Connection { why: "x".into() });
    });
    let d = save(&asha, &draft(a.id, "x@y.example", "Lost")).await;
    send(&asha, d.id).await;
    t.later(11_000).await;
    assert_eq!(state(&t, d.id).await, "sending");
    refused(asha.call(UndoSend { id: d.id }).await, "engage.already_sent");
    refused(asha.call(DeleteDraft { id: d.id }).await, "engage.already_sent");
    for _ in 0..49 {
        t.later(31 * MINUTE).await;
    }
    assert!(state(&t, d.id).await.starts_with("unsure: "), "{}", state(&t, d.id).await);
    assert_eq!(sent(&me).len(), 1);
}

#[tokio::test]
async fn in_one_step() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let a = t.account(&asha, &me).await;
    let small = |data: &str| SmallFile { name: "a.txt".into(), kind: "text/plain".into(), data: data.into() };
    let m = SendMail { id: Id::new(), account: a.id, recipients: vec![person("x@y.example")], cc: vec![], bcc: vec![], subject: "Script".into(), text: Some("a < b\nc".into()), html: None, answers: None, files: vec![small("aGVsbG8=")] };
    let script = asha.clone().api_key();
    assert_eq!(script.call(m.clone()).await.unwrap().state, "queued");
    assert_eq!(script.call(m.clone()).await.unwrap().state, "queued");
    t.work().await;
    assert_eq!((script.call(m.clone()).await.unwrap().state, sent(&me).len()), ("sent".into(), 1));
    assert!(sent(&me)[0].contains("aGVsbG8=") && sent(&me)[0].contains("a &lt; b") && sent(&me)[0].contains("a < b"), "{}", sent(&me)[0]);
    asha.call(DeleteDraft { id: m.id }).await.unwrap();
    assert_eq!(script.call(m.clone()).await.unwrap().state, "sent", "also when the draft is gone");
    t.later(HOUR).await;
    assert_eq!(sent(&me).len(), 1);
    let new = |f: fn(SendMail) -> SendMail| f(SendMail { id: Id::new(), files: vec![], ..m.clone() });
    for bad in [new(|m| SendMail { recipients: vec![], ..m }), new(|m| SendMail { text: None, ..m }), new(|m| SendMail { cc: vec![person("x")], ..m }), SendMail { files: vec![small("%")], ..new(|m| m) }] {
        refused(script.call(bad).await, "engage.invalid");
    }
    refused(script.call(SendMail { files: vec![small(&"AAAA".repeat(1_800_000))], ..new(|m| m) }).await, "engage.too_large");
    // It crashed while the files were saved: the caller tries again.
    let m = new(|m| SendMail { subject: "Again".into(), ..m });
    let m = SendMail { files: vec![small("aGVsbG8="), small("dGhlcmU=")], ..m };
    let mut steps = 1;
    loop {
        let m = SendMail { id: Id::new(), ..m.clone() };
        let before = sent(&me).len();
        let mut done = false;
        {
            let (mut left, mut work) = (steps, pin!(script.call(m.clone())));
            std::future::poll_fn(|cx| {
                if left == 0 {
                    return Poll::Ready(());
                }
                left -= 1;
                work.as_mut().poll(cx).map(|_| done = true)
            }).await;
        }
        tokio::time::sleep(Duration::from_millis(3)).await;
        t.later(HOUR).await;
        assert!(sent(&me).len() <= before + 1);
        script.call(m).await.unwrap();
        t.later(HOUR).await;
        assert_eq!(sent(&me).len(), before + 1, "stopped after {steps}");
        assert!(sent(&me)[before].contains("aGVsbG8=") && sent(&me)[before].contains("dGhlcmU="));
        if done {
            break;
        }
        steps += 1;
    }
    assert!(steps > 4);
}

/// The same rules for an app that was offline.
#[tokio::test]
async fn offline_edits() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    world(&me, |w| for n in 0..3 { w.put(Place::Inbox, THEN + n, false, with_file(&format!("m{n}"), &me, "a.pdf", b"x")); });
    let a = t.account(&asha, &me).await;
    let work = t.k.space("work").await;
    let mut phone = t.k.device::<engage_api::Contract>("asha").await;
    phone.sync().await;
    let mut no = async |sql: &str, code: &str| {
        phone.run(sql);
        let r = phone.sync().await.refused;
        assert!(!r.is_empty() && r.iter().all(|r| r.code == code), "{sql}: {:?}", r.iter().map(|r| (&r.table, &r.code)).collect::<Vec<_>>());
        assert!(!phone.has_unsent(), "{sql}");
    };
    let only = "engage.server_only";
    for sql in [
        "UPDATE engage__account SET state = 'x'", "UPDATE engage__account SET address = 'x@y.example'", "DELETE FROM engage__account", "UPDATE engage__thread SET subject = 'x'", "UPDATE engage__thread SET last_in_at = 0",
        "DELETE FROM engage__thread", "UPDATE engage__message SET subject = 'x'", "UPDATE engage__message SET thread_id = id", "DELETE FROM engage__message", "UPDATE engage__message_body SET html = '<script>'",
        "DELETE FROM engage__attachment", "UPDATE engage__attachment SET file = message_id", "UPDATE engage__sender SET written = 9", "DELETE FROM engage__sender",
    ] {
        no(sql, only).await;
    }
    no("UPDATE engage__thread SET place = 'sent'", "engage.invalid").await;
    no("UPDATE engage__account SET notify = 'x'", "engage.invalid").await;
    // A picture that is not one of the user's must not be loaded by a changed text, nor a file by another row.
    assert_eq!(t.count("engage__thread WHERE subject = 'A file'").await, t.count("engage__thread").await);

    // Allowed: all of them do the same as the methods.
    let id = t.get("SELECT id FROM engage__thread ORDER BY id LIMIT 1").await;
    phone.run(&format!("UPDATE engage__thread SET place = 'trash', placed_for = last_at, seen_at = last_at, starred = 1 WHERE id = '{id}'"));
    let d = DraftRow { state: "queued".into(), ..draft(a.id, "x@y.example", "From the phone") };
    phone.insert(&d, &[]);
    let r = phone.sync().await;
    assert!(r.refused.is_empty(), "{:?}", r.refused);
    assert_eq!((t.count("engage__bin").await, state(&t, d.id).await), (1, "queued".into()));
    assert_eq!(t.count("engage__draft WHERE send_at > 0").await, 1);
    phone.sync().await;
    // Undone in time, offline as well.
    phone.run("UPDATE engage__draft SET state = 'draft', send_at = NULL");
    phone.sync().await;
    t.later(HOUR).await;
    assert_eq!((sent(&me).len(), state(&t, d.id).await), (0, "draft".into()));
    phone.run("UPDATE engage__draft SET state = 'queued'");
    phone.sync().await;
    t.later(11_000).await;
    assert_eq!((sent(&me).len(), state(&t, d.id).await), (1, "sent".into()));
    // Too late: it was changed before the phone knew.
    phone.run("UPDATE engage__draft SET state = 'draft', subject = 'Changed'");
    let r = phone.sync().await;
    assert_eq!((r.refused[0].code.as_str(), phone.get("SELECT state || subject FROM engage__draft")), ("engage.already_sent", "sentFrom the phone".into()));
    for (d, code) in [
        (DraftRow { state: "sent".into(), ..draft(a.id, "x@y.example", "x") }, only), (DraftRow { problem: Some("x".into()), ..draft(a.id, "x@y.example", "x") }, only),
        (DraftRow { state: "queued".into(), ..draft(a.id, "nobody", "x") }, "engage.invalid"), (draft(Id::new(), "x@y.example", "x"), "engage.invalid"),
    ] {
        phone.insert(&d, &[]);
        let r = phone.sync().await.refused;
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].code, code, "{}", d.state);
    }
    let _ = work;
    let new = AccountRow { id: Id::new(), ..a };
    phone.insert(&new, &[work]);
    assert_eq!(phone.sync().await.refused[0].code, only);

    // Deleting a mail that is in the queue.
    let d = DraftRow { state: "queued".into(), ..draft(new_account(&t).await, "x@y.example", "Deleted") };
    phone.insert(&d, &[]);
    phone.sync().await;
    phone.run(&format!("DELETE FROM engage__draft WHERE id = '{}'", d.id));
    assert!(phone.sync().await.refused.is_empty());
    t.later(HOUR).await;
    assert_eq!(sent(&me).len(), 1);
}
async fn new_account(t: &T) -> Id<AccountRow> {
    t.asha().call(Start {}).await.unwrap().accounts[0].id
}

/// Rules that only an app can break which was offline, or an old one.
#[tokio::test]
async fn more_offline_edits() {
    let t = T::start().await;
    let (asha, bob, me, other) = (t.asha(), t.bob(), address("asha"), address("bob"));
    world(&me, |w| w.put(Place::Inbox, THEN, true, with_file("f1", &me, "a.pdf", b"secret file")));
    let a = t.account(&asha, &me).await;
    let b = t.account(&bob, &other).await;
    let of = t.thread(&asha, "A file").await;
    let pdf = of.attachments.iter().find(|a| a.content_id.is_none()).unwrap();
    let mut theirs = t.k.device::<engage_api::Contract>("bob").await;
    theirs.sync().await;
    // A file of somebody else, with the ids guessed.
    let d = DraftRow { owner_id: user("bob"), about: Some(of.messages[0].id), kind: "forward".into(), ..draft(b.id, "x@y.example", "Stolen") };
    theirs.insert(&d, &[]);
    theirs.insert(&DraftFileRow { file: None, copy_of: Some(pdf.id), ..file(d.id, "a.pdf", 1) }, &[]);
    theirs.sync().await;
    // Also if it got past the check somehow.
    if t.count("engage__draft_file").await == 0 {
        t.sql(&format!("INSERT INTO engage__draft_file(draft_id, id, name, kind, size, copy_of) VALUES('{}', '{}', 'a.pdf', 'a/b', 1, '{}')", d.id, Id::<DraftFileRow>::new(), pdf.id)).await;
    }
    bob.call(SendDraft { id: d.id, at: Some(0) }).await.unwrap();
    t.work().await;
    assert_eq!((sent(&other).len(), state(&t, d.id).await), (0, "failed: The file a.pdf does not exist any more.".into()));

    // While it is being sent, nothing about it changes.
    let mut phone = t.k.device::<engage_api::Contract>("asha").await;
    world(&me, |w| (w.sending, w.unsure) = (Sending::Broken, true));
    let d = save(&asha, &draft(a.id, "x@y.example", "Going")).await;
    phone.sync().await;
    asha.call(SendDraft { id: d.id, at: Some(0) }).await.unwrap();
    t.work().await;
    assert_eq!(state(&t, d.id).await, "sending");
    phone.run("UPDATE engage__draft SET state = 'draft', subject = 'Changed'");
    assert_eq!(phone.sync().await.refused[0].code, "engage.already_sent");
    phone.run("DELETE FROM engage__draft");
    assert_eq!(phone.sync().await.refused[0].code, "engage.already_sent");

    // A sender has the id of the address, or two devices would make two.
    let s = SenderRow { id: Id::new(), owner_id: user("asha"), address: "new@else.example".into(), name: String::new(), written: 0, last_at: 0, show_images: true, blocked: false };
    phone.insert(&s, &[]);
    assert_eq!(phone.sync().await.refused[0].code, "engage.invalid");
    phone.insert(&SenderRow { id: Id::derived("engage.sender", &format!("{}/new@else.example", user("asha"))), ..s }, &[]);
    assert!(phone.sync().await.refused.is_empty());

    // Moved away offline, while an answer came in: the user has not seen it, so it stays.
    t.mail(&me, 5, mail("f2", "bob@else.example", &me, "Re: A file", "In-Reply-To: <f1@test>\r\n", "x")).await;
    phone.run(&format!("UPDATE engage__thread SET place = 'archive', placed_for = {THEN} WHERE id = '{}'", of.info.thread.id));
    phone.sync().await;
    assert_eq!(t.shown(&asha, "inbox").await, ["A file:2*"]);
    phone.sync().await;
    assert_eq!(phone.get(&format!("SELECT place FROM engage__thread WHERE id = '{}'", of.info.thread.id)), "inbox");

    // Nor does an account change that is being removed.
    let sync = phone.sync().await;
    assert!(sync.refused.is_empty());
    asha.call(RemoveAccount { id: a.id }).await.unwrap();
    phone.run("UPDATE engage__account SET name = 'New'");
    assert_eq!(phone.sync().await.refused[0].code, "engage.server_only");
}
