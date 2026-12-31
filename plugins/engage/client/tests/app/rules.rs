//! What works without a network, what does not, and what the user is told.
use crate::common::*;
use engage_api::*;
use twodb_contract::prelude::*;

#[tokio::test(flavor = "multi_thread")]
async fn a_new_calendar_for_everybody() {
    let s = start().await;
    let ben = s.member("Ben Cho").await;
    let home = s.space("Home").await;
    let (d, other) = (Device::new(&s, &s.asha).await, Device::new(&s, &ben).await);
    s.net.set(Mode::Off);
    d.workspace().select_spaces(&[home]).unwrap();
    let c = d.save_calendar(SaveCalendar { calendar: CalendarRow { for_everybody: true, ..calendar(s.asha.id, "Holidays") } }).await.unwrap();
    d.view_calendar(ViewCalendar { view: CalendarMemberRow { calendar_id: c.id, user_id: s.asha.id, color: None, shown: true, reminders: Json_(vec![15]) } }).await.unwrap();
    s.net.set(Mode::Works);
    d.sync().await;
    other.sync().await;
    assert_eq!(d.refused().unwrap(), []);
    assert_eq!(other.rows::<CalendarRow>(), [c]);
    d.sync().await;
    let mine = d.rows::<CalendarMemberRow>();
    assert_eq!(mine.iter().find(|m| m.user_id == s.asha.id).unwrap().reminders.0, [15], "what was set before it was sent");
    assert!(mine.iter().any(|m| m.user_id == ben.id));
}

/// One account of Asha with some mails.
async fn with_mail(count: usize) -> (Running, SpaceId, AccountRow) {
    let s = start().await;
    let home = s.space("Home").await;
    let me = address("asha");
    crate::made_up::world(&me, |w| {
        for n in 0..count {
            w.put(engage_core::provider::Place::Inbox, 1_760_000_000_000 + n as i64 * 60_000, false, mail(&format!("m{n}"), "bob@else.example", &me, &format!("About {n}"), "", "Some text"));
        }
    });
    let a = s.account(&s.asha, home, &me).await;
    (s, home, a)
}
/// With a sync in between that did not get through, as the app tries it by itself.
async fn label_off_and_on(failed_sync: bool) {
    let (s, home, _) = with_mail(2).await;
    let d = Device::new(&s, &s.asha).await;
    let l = label(s.asha.id, "Rent");
    d.save_label(SaveLabel { label: l.clone() }).await.unwrap();
    let t = d.rows::<ThreadRow>()[0].id;
    let set = async |on: bool| {
        let (add_labels, remove_labels) = if on { (vec![l.id], vec![]) } else { (vec![], vec![l.id]) };
        d.change_threads(ChangeThreads { add_labels, remove_labels, ..change(t) }).await.unwrap();
    };
    set(true).await;
    d.sync().await;
    s.net.set(Mode::Off);
    set(false).await;
    if failed_sync { d.workspace().sync_now().await.unwrap_err(); }
    set(true).await;
    s.net.set(Mode::Works);
    d.sync().await;
    d.sync().await;
    assert_eq!(d.refused().unwrap(), []);
    assert_eq!(d.rows::<ThreadLabelRow>(), [ThreadLabelRow { thread_id: t, label_id: l.id }]);
    let there = s.web(&s.asha, &[home], ListThreads { label: Some(l.id), ..list("all") }).await.unwrap();
    assert_eq!(there.threads.len(), 1);
}
#[tokio::test(flavor = "multi_thread")]
async fn a_label_taken_off_and_put_on_again() {
    label_off_and_on(false).await;
}
#[tokio::test(flavor = "multi_thread")]
async fn a_label_put_on_again_after_a_failed_sync() {
    label_off_and_on(true).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn two_phones_with_the_same_conversation() {
    let s = start().await;
    let home = s.space("Home").await;
    let l = line(s.asha.id, "+919800000000");
    s.web(&s.asha, &[home], SaveLine { line: l.clone() }).await.unwrap();
    let (one, two) = (Device::new(&s, &s.asha).await, Device::new(&s, &s.asha).await);
    let sms = |body: &str, number: &str| engage_client::PhoneSms { incoming: true, numbers: vec![number.into()], at: now() - 60_000, body: body.into(), read: false, failed: false };
    s.net.set(Mode::Off);
    let kept = one.take_sms(l.id, &[sms("one", "+4915112345678")]).unwrap()[0];
    let gone = two.take_sms(l.id, &[sms("two", "+4915112345678"), sms("three", "+4915112345679")]).unwrap();
    for id in gone { two.delete_sms(DeleteSms { id }).await.unwrap() }
    let shown = async |d: &Device| d.list_sms_threads(ListSmsThreads { view: "inbox".into(), lines: vec![], label: None, after: None, count: 50 }).await.unwrap().threads.len();
    assert_eq!(shown(&two).await, 0);
    s.net.set(Mode::Works);
    one.sync().await;
    two.sync().await;
    s.work().await;
    s.sql("UPDATE _kernel_schedule SET next = 0".into()).await;
    s.work().await;
    for d in [&one, &two] {
        d.sync().await;
        assert_eq!(d.rows::<SmsRow>().iter().map(|m| m.id).collect::<Vec<_>>(), [kept]);
        assert_eq!((d.rows::<SmsThreadRow>().len(), shown(d).await), (1, 1), "the empty one is gone everywhere");
        assert_eq!(d.refused().unwrap(), []);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_day_of_a_series_goes_to_another_calendar() {
    let s = start().await;
    let home = s.space("Home").await;
    let d = Device::new(&s, &s.asha).await;
    d.workspace().select_spaces(&[home]).unwrap();
    let (a, b) = (calendar(s.asha.id, "A"), calendar(s.asha.id, "B"));
    for c in [&a, &b] { d.save_calendar(SaveCalendar { calendar: c.clone() }).await.unwrap(); }
    let at = now() - now().rem_euclid(DAY) + DAY;
    let series = d.save_event(SaveEvent { event: EventRow { repeats: Some("FREQ=DAILY".into()), uid: "s1".into(), ..event(a.id, "Run", at) }, which: Which::All, tell_guests: false }).await.unwrap();
    d.sync().await;
    s.net.set(Mode::Off);
    let one = SaveEvent { event: EventRow { title: "Swim".into(), ..series.clone() }, which: Which::OnlyThis { starts_at: at }, tell_guests: false };
    let day = d.save_event(one).await.unwrap();
    let moved = SaveEvent { event: EventRow { calendar_id: b.id, ..day.clone() }, which: Which::All, tell_guests: false };
    refused(d.save_event(moved.clone()).await, "server.unreachable");
    s.net.set(Mode::Works);
    d.save_event(moved).await.unwrap();
    d.sync().await;
    assert_eq!(d.refused().unwrap(), []);
    assert_eq!(d.get_event(GetEvent { id: day.id }).await.unwrap().calendar_id, b.id);
}

/// The server clears away a conversation without messages, before the phone hears of it.
#[tokio::test(flavor = "multi_thread")]
async fn a_message_into_a_conversation_that_was_empty() {
    let s = start().await;
    let home = s.space("Home").await;
    let l = line(s.asha.id, "+919800000000");
    s.web(&s.asha, &[home], SaveLine { line: l.clone() }).await.unwrap();
    let d = Device::new(&s, &s.asha).await;
    let sms = |body: &str| engage_client::PhoneSms { incoming: true, numbers: vec!["+4915112345678".into()], at: now() - 60_000, body: body.into(), read: false, failed: false };
    s.net.set(Mode::Off);
    let gone = d.take_sms(l.id, &[sms("one")]).unwrap()[0];
    d.delete_sms(DeleteSms { id: gone }).await.unwrap();
    s.net.set(Mode::Works);
    d.sync().await;
    s.sql("UPDATE _kernel_schedule SET next = 0".into()).await;
    s.work().await;
    let kept = d.take_sms(l.id, &[sms("two")]).unwrap()[0];
    d.sync().await;
    assert_eq!(d.workspace().refused().unwrap(), []);
    assert_eq!(s.web(&s.asha, &[home], ListSms { thread: d.rows::<SmsThreadRow>()[0].id, after: None, count: 9 }).await.unwrap().messages[0].id, kept);
}

/// The server gets the conversation first, then the mail that came back, which would bring the conversation back.
#[tokio::test(flavor = "multi_thread")]
async fn a_mail_comes_back_and_then_all_goes_to_the_trash() {
    let (s, home, _) = with_mail(1).await;
    let d = Device::new(&s, &s.asha).await;
    let m = d.rows::<MessageRow>()[0].clone();
    d.trash_message(TrashMessage { id: m.id, back: false }).await.unwrap();
    d.sync().await;
    let place = async |p: &str| d.change_threads(ChangeThreads { place: Some(p.into()), ..change(m.thread_id) }).await;
    s.net.set(Mode::Off);
    place("archive").await.unwrap();
    refused(place("trash").await, "server.unreachable");
    s.net.set(Mode::Works);
    place("trash").await.unwrap();
    d.sync().await;
    let there = s.web(&s.asha, &[home], list("trash")).await.unwrap();
    assert_eq!((there.threads.len(), &*d.rows::<ThreadRow>()[0].place), (1, "trash"));
}

/// Part of it was sent already, without a reply.
#[tokio::test(flavor = "multi_thread")]
async fn out_of_the_trash_and_on_to_another_place() {
    for (first, mode) in [("archive", Mode::Off), ("archive", Mode::NoReply), ("inbox", Mode::Off), ("inbox", Mode::NoReply)] {
        let (s, home, _) = with_mail(1).await;
        let d = Device::new(&s, &s.asha).await;
        let m = d.rows::<MessageRow>()[0].clone();
        d.trash_message(TrashMessage { id: m.id, back: false }).await.unwrap();
        d.sync().await;
        let place = async |p: &str| d.change_threads(ChangeThreads { place: Some(p.into()), ..change(m.thread_id) }).await.unwrap();
        s.net.set(mode.clone());
        place(first).await;
        d.workspace().sync_now().await.unwrap_err();
        place("spam").await;
        s.net.set(Mode::Works);
        d.sync().await;
        d.sync().await;
        let there = s.web(&s.asha, &[home], list("spam")).await.unwrap();
        assert_eq!((there.threads.len(), &*d.rows::<ThreadRow>()[0].place), (1, "spam"), "{first} {mode:?}");
        assert!(!d.rows::<MessageRow>()[0].trashed);
    }
}

/// The server hears first that the old message was deleted, and would delete the conversation with it.
#[tokio::test(flavor = "multi_thread")]
async fn the_last_old_message_goes_while_a_new_one_waits() {
    let s = start().await;
    let home = s.space("Home").await;
    let l = line(s.asha.id, "+919800000000");
    s.web(&s.asha, &[home], SaveLine { line: l.clone() }).await.unwrap();
    let d = Device::new(&s, &s.asha).await;
    let sms = |body: &str| engage_client::PhoneSms { incoming: true, numbers: vec!["+4915112345678".into()], at: now() - 60_000, body: body.into(), read: false, failed: false };
    let old = d.take_sms(l.id, &[sms("one"), sms("two")]).unwrap();
    d.sync().await;
    s.net.set(Mode::Off);
    let new = d.take_sms(l.id, &[sms("three"), sms("four")]).unwrap();
    d.workspace().sync_now().await.unwrap_err();
    // Any but the last one that the server knows.
    for id in [old[0], new[0]] { d.delete_sms(DeleteSms { id }).await.unwrap() }
    refused(d.delete_sms(DeleteSms { id: old[1] }).await, "server.unreachable");
    s.net.set(Mode::Works);
    d.delete_sms(DeleteSms { id: old[1] }).await.unwrap();
    d.sync().await;
    assert_eq!(d.workspace().refused().unwrap(), []);
    let there = s.web(&s.asha, &[home], ListSms { thread: d.rows::<SmsThreadRow>()[0].id, after: None, count: 9 }).await.unwrap().messages;
    assert_eq!(there.iter().map(|m| m.id).collect::<Vec<_>>(), [new[1]]);
}

/// Both are new, and the first one was sent already, without an answer. It must not come to the server before what it names.
#[tokio::test(flavor = "multi_thread")]
async fn something_new_that_names_something_newer() {
    let (s, home, a) = with_mail(1).await;
    let d = Device::new(&s, &s.asha).await;
    d.workspace().select_spaces(&[home]).unwrap();
    s.net.set(Mode::Off);
    let (old, outer) = (label(s.asha.id, "Old"), label(s.asha.id, "Outer"));
    let (one, two) = (calendar(s.asha.id, "One"), calendar(s.asha.id, "Two"));
    let me = IdentityRow { account_id: a.id, id: Id::new(), address: "me@else.example".into(), name: String::new(), signature: None };
    d.save_label(SaveLabel { label: old.clone() }).await.unwrap();
    d.save_calendar(SaveCalendar { calendar: one.clone() }).await.unwrap();
    let e = d.save_event(SaveEvent { event: event(one.id, "Run", now()), which: Which::All, tell_guests: false }).await.unwrap();
    let t = d.save_draft(SaveDraft { draft: draft(s.asha.id, a.id, "bob@else.example", "Hello"), read_at: None }).await.unwrap();
    d.save_preference(SavePreference { preference: preference(s.asha.id) }).await.unwrap();
    let rule = RuleRow {
        id: Id::new(), owner_id: s.asha.id, account_id: None, name: "Rent".into(), active: true, position: 0.0, conditions: Json_(vec![Condition { field: Field::Subject, has: "rent".into() }]),
        actions: Json_(vec![Action::Star]),
    };
    d.save_rule(SaveRule { rule: rule.clone() }).await.unwrap();
    d.workspace().sync_now().await.unwrap_err();
    d.save_label(SaveLabel { label: outer.clone() }).await.unwrap();
    d.save_calendar(SaveCalendar { calendar: two.clone() }).await.unwrap();
    d.save_identity(SaveIdentity { identity: me.clone() }).await.unwrap();
    let first = "server.unreachable";
    refused(d.save_label(SaveLabel { label: LabelRow { inside: Some(outer.id), ..old.clone() } }).await, first);
    let to = SaveEvent { event: EventRow { calendar_id: two.id, ..e.clone() }, which: Which::All, tell_guests: false };
    refused(d.save_event(to.clone()).await, first);
    let from = SaveDraft { draft: DraftRow { identity_id: Some(me.id), ..t.clone() }, read_at: Some(t.edited_at) };
    refused(d.save_draft(from.clone()).await, first);
    let usual = SavePreference { preference: PreferenceRow { default_calendar: Some(two.id), ..preference(s.asha.id) } };
    refused(d.save_preference(usual.clone()).await, first);
    let labels = SaveRule { rule: RuleRow { actions: Json_(vec![Action::Label { label: outer.id }]), ..rule } };
    refused(d.save_rule(labels.clone()).await, first);
    // The other way round, nothing has to wait.
    d.save_label(SaveLabel { label: LabelRow { inside: Some(old.id), ..outer.clone() } }).await.unwrap();
    d.save_label(SaveLabel { label: outer.clone() }).await.unwrap();
    s.net.set(Mode::Works);
    d.save_event(to).await.unwrap();
    d.save_draft(from).await.unwrap();
    d.save_preference(usual).await.unwrap();
    d.save_rule(labels).await.unwrap();
    d.save_label(SaveLabel { label: LabelRow { inside: Some(outer.id), ..old.clone() } }).await.unwrap();
    d.sync().await;
    assert_eq!(d.refused().unwrap(), []);
    assert_eq!((d.rows::<DraftRow>()[0].identity_id, d.rows::<EventRow>()[0].calendar_id), (Some(me.id), two.id));
}

/// What is inside a label that is deleted goes where that label is. The server hears of the deletion before it hears where that was.
#[tokio::test(flavor = "multi_thread")]
async fn a_label_is_moved_and_then_deleted() {
    let (s, _, _) = with_mail(1).await;
    let d = Device::new(&s, &s.asha).await;
    let (outer, middle) = (label(s.asha.id, "Outer"), label(s.asha.id, "Middle"));
    let inner = LabelRow { inside: Some(middle.id), ..label(s.asha.id, "Inner") };
    for l in [&outer, &middle, &inner] { d.save_label(SaveLabel { label: l.clone() }).await.unwrap() }
    d.sync().await;
    s.net.set(Mode::Off);
    d.save_label(SaveLabel { label: LabelRow { inside: Some(outer.id), ..middle.clone() } }).await.unwrap();
    let gone = async || d.delete_label(DeleteLabel { id: middle.id }).await;
    refused(gone().await, "server.unreachable");
    s.net.set(Mode::Works);
    gone().await.unwrap();
    d.sync().await;
    d.sync().await;
    assert_eq!(d.refused().unwrap(), []);
    assert_eq!(d.rows::<LabelRow>().into_iter().find(|l| l.id == inner.id).unwrap().inside, Some(outer.id));
}

/// The same for one that is taken out of a label just before that is deleted.
#[tokio::test(flavor = "multi_thread")]
async fn a_label_is_emptied_and_then_deleted() {
    let (s, _, _) = with_mail(1).await;
    let d = Device::new(&s, &s.asha).await;
    let (outer, other) = (label(s.asha.id, "Outer"), label(s.asha.id, "Other"));
    let inner = LabelRow { inside: Some(outer.id), ..label(s.asha.id, "Inner") };
    for l in [&outer, &other, &inner] { d.save_label(SaveLabel { label: l.clone() }).await.unwrap() }
    d.sync().await;
    s.net.set(Mode::Off);
    d.save_label(SaveLabel { label: LabelRow { inside: Some(other.id), ..inner.clone() } }).await.unwrap();
    let gone = async || d.delete_label(DeleteLabel { id: outer.id }).await;
    refused(gone().await, "server.unreachable");
    s.net.set(Mode::Works);
    gone().await.unwrap();
    for _ in 0..2 { d.sync().await }
    assert_eq!(d.refused().unwrap(), []);
    assert_eq!(d.rows::<LabelRow>().into_iter().find(|l| l.id == inner.id).unwrap().inside, Some(other.id));
}

/// The server makes the changed days of a series again when that goes to another calendar.
#[tokio::test(flavor = "multi_thread")]
async fn a_series_and_its_days_change_together() {
    let s = start().await;
    let home = s.space("Home").await;
    let d = Device::new(&s, &s.asha).await;
    d.workspace().select_spaces(&[home]).unwrap();
    let (a, b) = (calendar(s.asha.id, "A"), calendar(s.asha.id, "B"));
    for c in [&a, &b] { d.save_calendar(SaveCalendar { calendar: c.clone() }).await.unwrap(); }
    let at = now() - now().rem_euclid(DAY) + DAY;
    let save = async |event: EventRow, which: Which| d.save_event(SaveEvent { event, which, tell_guests: false }).await;
    let series = save(EventRow { repeats: Some("FREQ=DAILY".into()), ..event(a.id, "Run", at) }, Which::All).await.unwrap();
    let day = save(EventRow { title: "Swim".into(), ..series.clone() }, Which::OnlyThis { starts_at: at }).await.unwrap();
    d.sync().await;
    let named = |title: &str| EventRow { title: title.into(), ..d.rows::<EventRow>().into_iter().find(|e| e.id == day.id).unwrap() };
    let moved = |to: &CalendarRow| EventRow { calendar_id: to.id, ..d.rows::<EventRow>().into_iter().find(|e| e.id == series.id).unwrap() };
    // First a day, then the series.
    s.net.set(Mode::Off);
    save(named("Dive"), Which::All).await.unwrap();
    refused(save(moved(&b), Which::All).await, "server.unreachable");
    s.net.set(Mode::Works);
    save(moved(&b), Which::All).await.unwrap();
    d.sync().await;
    // First the series, then a day.
    s.net.set(Mode::Off);
    save(moved(&a), Which::All).await.unwrap();
    refused(save(named("Row"), Which::All).await, "server.unreachable");
    s.net.set(Mode::Works);
    save(named("Row"), Which::All).await.unwrap();
    d.sync().await;
    assert_eq!(d.refused().unwrap(), []);
    let there = s.web(&s.asha, &[home], GetEvent { id: day.id }).await.unwrap();
    assert_eq!((&*there.title, there.calendar_id), ("Row", a.id));
}

/// Two labels change places. If the first sync has no answer, one of them comes where it is now, before the other has moved away.
#[tokio::test(flavor = "multi_thread")]
async fn two_labels_change_places() {
    let (s, _, _) = with_mail(1).await;
    let d = Device::new(&s, &s.asha).await;
    let outer = label(s.asha.id, "Outer");
    let inner = LabelRow { inside: Some(outer.id), ..label(s.asha.id, "Inner") };
    for l in [&outer, &inner] { d.save_label(SaveLabel { label: l.clone() }).await.unwrap() }
    d.sync().await;
    s.net.set(Mode::Off);
    d.save_label(SaveLabel { label: LabelRow { name: "Big".into(), ..outer.clone() } }).await.unwrap();
    d.workspace().sync_now().await.unwrap_err();
    d.save_label(SaveLabel { label: LabelRow { inside: None, ..inner.clone() } }).await.unwrap();
    let other_way = SaveLabel { label: LabelRow { inside: Some(inner.id), ..outer.clone() } };
    refused(d.save_label(other_way.clone()).await, "server.unreachable");
    s.net.set(Mode::Works);
    d.save_label(other_way).await.unwrap();
    d.sync().await;
    assert_eq!(d.refused().unwrap(), []);
    let inside = |id| d.rows::<LabelRow>().into_iter().find(|l| l.id == id).unwrap().inside;
    assert_eq!((inside(inner.id), inside(outer.id)), (None, Some(inner.id)));
}

/// Once the server has it, it may be sending it right now, so only the server can take it back.
#[tokio::test(flavor = "multi_thread")]
async fn taking_back_a_mail() {
    let (s, _, a) = with_mail(1).await;
    let d = Device::new(&s, &s.asha).await;
    let written = async || {
        let t = d.save_draft(SaveDraft { draft: draft(s.asha.id, a.id, "bob@else.example", "Hello"), read_at: None }).await.unwrap();
        d.send_draft(SendDraft { id: t.id, at: Some(now() + DAY) }).await.unwrap();
        t.id
    };
    // The server has not heard of these.
    s.net.set(Mode::Off);
    let (one, two) = (written().await, written().await);
    assert_eq!(d.undo_send(UndoSend { id: one }).await.unwrap().state, "draft");
    d.delete_draft(DeleteDraft { id: two }).await.unwrap();
    let (three, four) = (written().await, written().await);
    s.net.set(Mode::Works);
    d.sync().await;
    s.net.set(Mode::Off);
    refused(d.undo_send(UndoSend { id: three }).await, "server.unreachable");
    refused(d.delete_draft(DeleteDraft { id: four }).await, "server.unreachable");
    let state = |id| d.rows::<DraftRow>().into_iter().find(|t| t.id == id).map(|t| t.state);
    assert_eq!((state(three).as_deref(), state(four).as_deref()), (Some("queued"), Some("queued")));
    s.net.set(Mode::Works);
    assert_eq!(d.undo_send(UndoSend { id: three }).await.unwrap().state, "draft");
    d.delete_draft(DeleteDraft { id: four }).await.unwrap();
    assert_eq!((state(three).as_deref(), state(four)), (Some("draft"), None));
    assert_eq!(d.refused().unwrap(), []);
}

/// The server hears of the deleted address first, and would refuse the mail that names it.
#[tokio::test(flavor = "multi_thread")]
async fn an_address_of_a_new_mail_is_deleted() {
    let (s, _, a) = with_mail(1).await;
    let d = Device::new(&s, &s.asha).await;
    let me = IdentityRow { account_id: a.id, id: Id::new(), address: "me@else.example".into(), name: String::new(), signature: None };
    d.save_identity(SaveIdentity { identity: me.clone() }).await.unwrap();
    d.sync().await;
    s.net.set(Mode::Off);
    let t = d.save_draft(SaveDraft { draft: DraftRow { identity_id: Some(me.id), ..draft(s.asha.id, a.id, "bob@else.example", "Hello") }, read_at: None }).await.unwrap();
    let gone = async || d.delete_identity(DeleteIdentity { account: a.id, id: me.id }).await;
    refused(gone().await, "server.unreachable");
    s.net.set(Mode::Works);
    gone().await.unwrap();
    d.sync().await;
    assert_eq!(d.refused().unwrap(), []);
    assert!(d.rows::<DraftRow>().iter().any(|x| x.id == t.id));
}

/// The time is chosen again after a sync that did not get through. The server must never hear only that the mail is to be sent, or
/// it would go out at once.
#[tokio::test(flavor = "multi_thread")]
async fn a_mail_for_later_gets_another_time() {
    let (s, home, a) = with_mail(1).await;
    let d = Device::new(&s, &s.asha).await;
    let (one, two) = (now() + 2 * DAY, now() + 5 * DAY);
    for (first, then) in [(Some(one), Some(two)), (None, Some(two))] {
        let t = d.save_draft(SaveDraft { draft: draft(s.asha.id, a.id, "bob@else.example", "Hello"), read_at: None }).await.unwrap();
        d.sync().await;
        s.net.set(Mode::Off);
        d.send_draft(SendDraft { id: t.id, at: first }).await.unwrap();
        d.workspace().sync_now().await.unwrap_err();
        d.send_draft(SendDraft { id: t.id, at: then }).await.unwrap();
        s.net.set(Mode::Works);
        for _ in 0..2 { d.sync().await }
        assert_eq!(d.refused().unwrap(), []);
        let there = s.web(&s.asha, &[home], ListDrafts {}).await.unwrap().into_iter().find(|x| x.draft.id == t.id).unwrap().draft;
        assert_eq!((&*there.state, there.send_at), ("queued", then), "{first:?}");
    }
}

/// The same for the times of an event: the start must not come without the end.
#[tokio::test(flavor = "multi_thread")]
async fn an_event_is_moved_twice() {
    let s = start().await;
    let home = s.space("Home").await;
    let d = Device::new(&s, &s.asha).await;
    d.workspace().select_spaces(&[home]).unwrap();
    let c = d.save_calendar(SaveCalendar { calendar: calendar(s.asha.id, "A") }).await.unwrap();
    let save = async |event: EventRow| d.save_event(SaveEvent { event, which: Which::All, tell_guests: false }).await.unwrap();
    let e = save(event(c.id, "Run", now())).await;
    d.sync().await;
    s.net.set(Mode::Off);
    let e = save(EventRow { starts_at: e.starts_at + DAY, ends_at: e.ends_at + DAY, ..e }).await;
    d.workspace().sync_now().await.unwrap_err();
    let e = save(EventRow { ends_at: e.ends_at + 3_600_000, ..e }).await;
    s.net.set(Mode::Works);
    for _ in 0..2 { d.sync().await }
    assert_eq!(d.refused().unwrap(), []);
    let there = s.web(&s.asha, &[home], GetEvent { id: e.id }).await.unwrap();
    assert_eq!((there.starts_at, there.ends_at), (e.starts_at, e.ends_at));
}

/// The server wakes a conversation every minute. A device shows it at once, and does not write that.
#[tokio::test(flavor = "multi_thread")]
async fn a_snoozed_conversation_comes_back() {
    let (s, home, _) = with_mail(3).await;
    let d = Device::new(&s, &s.asha).await;
    let l = label(s.asha.id, "Rent");
    d.save_label(SaveLabel { label: l.clone() }).await.unwrap();
    d.sync().await;
    s.net.set(Mode::Off);
    let ids: Vec<_> = d.list_threads(list("inbox")).await.unwrap().threads.into_iter().map(|t| t.thread.id).collect();
    let until = now() + 700;
    let snooze = ChangeThreads { ids: ids[1..].to_vec(), place: Some("archive".into()), snooze: Some(Snooze::Until { at: until }), add_labels: vec![l.id], ..change(ids[0]) };
    d.change_threads(snooze).await.unwrap();
    let shown = async |r: ListThreads| d.list_threads(r).await.unwrap().threads.into_iter().map(|t| t.thread.id).collect::<Vec<_>>();
    assert_eq!((shown(list("inbox")).await, shown(list("snoozed")).await.len()), (ids[..1].to_vec(), 2));
    tokio::time::sleep(std::time::Duration::from_millis((until - now()).max(0) as u64 + 20)).await;
    assert_eq!((shown(list("inbox")).await, shown(list("snoozed")).await), (ids.clone(), vec![]), "in their order");
    assert_eq!(shown(ListThreads { label: Some(l.id), ..list("inbox") }).await, ids[1..]);
    assert_eq!(shown(list("archive")).await, []);
    assert_eq!(d.start(Start {}).await.unwrap().unread.iter().map(|u| u.count).sum::<u32>(), 3);
    assert_eq!(d.get_thread(GetThread { id: ids[1], older_texts: false }).await.unwrap().info.thread.place, "inbox");
    assert!(d.rows::<ThreadRow>().iter().any(|t| t.snoozed_until == Some(until)), "not written");
    // Now the user does something with it. The server has to hear of the place too.
    d.change_threads(ChangeThreads { place: Some("archive".into()), ..change(ids[1]) }).await.unwrap();
    s.net.set(Mode::Works);
    d.sync().await;
    // The server wakes the other one within a minute.
    let there = s.web(&s.asha, &[home], list("archive")).await.unwrap().threads;
    assert!(there.iter().any(|t| t.thread.id == ids[1] && t.thread.snoozed_until.is_none()));
    assert_eq!(shown(list("archive")).await, [ids[1]]);
}

/// Only the server can ask a provider, or write mails to guests.
#[tokio::test(flavor = "multi_thread")]
async fn what_needs_the_server() {
    let (s, home, a) = with_mail(1).await;
    s.sql(format!("UPDATE engage__account SET calendars = 1, contacts = 1 WHERE id = '{}'", a.id)).await;
    let d = Device::new(&s, &s.asha).await;
    d.workspace().select_spaces(&[home]).unwrap();
    let c = d.save_calendar(SaveCalendar { calendar: calendar(s.asha.id, "A") }).await.unwrap();
    let guest = Guest { person: Person { name: "Bob".into(), address: "bob@else.example".into() }, answer: Answer::Waiting, optional: false };
    let with = |guests: Vec<Guest>| EventRow { guests: Json_(guests), ..event(c.id, "Run", now() + DAY) };
    let save = async |event: EventRow, tell_guests: bool| d.save_event(SaveEvent { event, which: Which::All, tell_guests }).await;
    let there = save(with(vec![guest.clone()]), false).await.unwrap();
    d.sync().await;
    s.net.set(Mode::Off);
    let set = SaveAccount { id: a.id, name: None, color: None, signature: None, notify: None, calendars: Some(false), contacts: None };
    for r in [set.clone(), SaveAccount { calendars: None, contacts: Some(false), ..set.clone() }] { refused(d.save_account(r).await, "server.unreachable"); }
    assert!(d.save_account(SaveAccount { calendars: Some(true), name: Some("Me".into()), ..set }).await.unwrap().calendars, "nothing is switched");
    let off = "server.unreachable";
    refused(save(with(vec![guest.clone()]), true).await, off);
    refused(save(EventRow { guests: Json_(vec![]), ..there.clone() }, true).await, off);
    refused(d.delete_event(DeleteEvent { id: there.id, which: Which::All, tell_guests: true }).await, off);
    assert_eq!(d.rows::<EventRow>(), [there.clone()]);
    // Without telling them, and without guests, it can wait.
    save(with(vec![guest]), false).await.unwrap();
    let alone = save(with(vec![]), true).await.unwrap();
    d.delete_event(DeleteEvent { id: alone.id, which: Which::All, tell_guests: true }).await.unwrap();
    d.delete_event(DeleteEvent { id: there.id, which: Which::All, tell_guests: false }).await.unwrap();
    s.net.set(Mode::Works);
    d.sync().await;
    assert_eq!((d.refused().unwrap(), d.rows::<EventRow>().len()), (vec![], 1));
}

/// It is refused at once, not only when the server gets it.
#[tokio::test(flavor = "multi_thread")]
async fn what_belongs_to_somebody_else() {
    let s = start().await;
    let ben = s.member("Ben Cho").await;
    let home = s.space("Home").await;
    let c = s.web(&s.asha, &[home], SaveCalendar { calendar: calendar(s.asha.id, "Asha's") }).await.unwrap();
    s.web(&s.asha, &[home], ShareCalendar { id: c.id, everybody: false, with: vec![ben.id] }).await.unwrap();
    let d = Device::new(&s, &ben).await;
    s.net.set(Mode::Off);
    refused(d.delete_calendar(DeleteCalendar { id: c.id }).await, "engage.not_your_calendar");
    refused(d.save_calendar(SaveCalendar { calendar: CalendarRow { name: "Ben's".into(), ..c.clone() } }).await, "engage.not_your_calendar");
    assert_eq!(d.rows::<CalendarRow>(), [c]);
}

/// What only the server can do: it hears of everything first, and what it did is here when the method returns.
#[tokio::test(flavor = "multi_thread")]
async fn two_new_contacts_are_merged() {
    let s = start().await;
    let home = s.space("Home").await;
    let d = Device::new(&s, &s.asha).await;
    d.workspace().select_spaces(&[home]).unwrap();
    let (ada, bea) = (contact(s.asha.id, "Ada"), ContactRow { job: "Pilot".into(), ..contact(s.asha.id, "Bea") });
    for c in [&ada, &bea] { d.save_contact(SaveContact { contact: Contact { contact: c.clone(), values: vec![], groups: vec![] } }).await.unwrap() }
    let merged = d.merge_contacts(MergeContacts { ids: vec![ada.id, bea.id] }).await.unwrap().contact;
    assert_eq!((merged.id, &*merged.job), (ada.id, "Pilot"));
    assert_eq!(d.rows::<ContactRow>(), [merged]);
}

/// Out of the trash, the conversation brings its mails back, also on the server.
#[tokio::test(flavor = "multi_thread")]
async fn a_mail_comes_back_with_its_conversation_and_goes_again() {
    let (s, home, _) = with_mail(1).await;
    let d = Device::new(&s, &s.asha).await;
    let m = d.rows::<MessageRow>()[0].clone();
    let away = async || d.trash_message(TrashMessage { id: m.id, back: false }).await;
    away().await.unwrap();
    d.sync().await;
    s.net.set(Mode::Off);
    d.change_threads(ChangeThreads { place: Some("spam".into()), ..change(m.thread_id) }).await.unwrap();
    assert!(!d.rows::<MessageRow>()[0].trashed);
    refused(away().await, "server.unreachable");
    s.net.set(Mode::Works);
    away().await.unwrap();
    for _ in 0..2 { d.sync().await }
    let there = s.web(&s.asha, &[home], GetThread { id: m.thread_id, older_texts: false }).await.unwrap();
    assert!(there.messages[0].trashed && d.rows::<MessageRow>()[0].trashed);
    assert_eq!(there.info.thread.place, "spam");
}

/// Which providers there are, only the server knows. A device remembers them. The server wants to hear which spaces, also if none is
/// selected here, which means all.
#[tokio::test(flavor = "multi_thread")]
async fn the_providers_are_remembered() {
    let (s, home, _) = with_mail(1).await;
    let d = Device::new(&s, &s.asha).await;
    let there = s.web(&s.asha, &[home], Start {}).await.unwrap().providers;
    assert!(!there.is_empty());
    assert_eq!(d.start(Start {}).await.unwrap().providers, there);
    s.net.set(Mode::Off);
    let here = d.start(Start {}).await.unwrap();
    assert_eq!((here.providers, here.accounts.len()), (there, 1));
    // In no space, the server would find no account to refresh.
    s.net.set(Mode::Works);
    let a = &here.accounts[0].address;
    crate::made_up::world(a, |w| w.put(engage_core::provider::Place::Inbox, now(), true, mail("new", "bob@else.example", a, "New", "", "Some text")));
    s.sql("UPDATE engage__cursor SET checked_at = 0, next_at = 0".into()).await;
    d.workspace().select_spaces(&[]).unwrap();
    d.refresh(RefreshAccounts { account: None }).await.unwrap();
    s.work().await;
    d.sync().await;
    assert_eq!(d.rows::<MessageRow>().len(), 2);
}

/// The server takes a deleted label off all conversations later. A device does not show it any more.
#[tokio::test(flavor = "multi_thread")]
async fn a_deleted_label_is_not_shown() {
    let (s, _, _) = with_mail(1).await;
    let d = Device::new(&s, &s.asha).await;
    let l = label(s.asha.id, "Rent");
    d.save_label(SaveLabel { label: l.clone() }).await.unwrap();
    let t = d.rows::<ThreadRow>()[0].id;
    d.change_threads(ChangeThreads { add_labels: vec![l.id], ..change(t) }).await.unwrap();
    d.sync().await;
    let labels = async || d.get_thread(GetThread { id: t, older_texts: false }).await.unwrap().info.labels;
    assert_eq!(labels().await, [l.id]);
    s.net.set(Mode::Off);
    d.delete_label(DeleteLabel { id: l.id }).await.unwrap();
    assert_eq!(labels().await, []);
}

/// Something new that the server refuses is gone here, so the user has to see what it was.
#[tokio::test(flavor = "multi_thread")]
async fn a_new_event_is_refused() {
    let s = start().await;
    let ben = s.member("Ben Cho").await;
    let home = s.space("Home").await;
    let c = s.web(&s.asha, &[home], SaveCalendar { calendar: calendar(s.asha.id, "Asha's") }).await.unwrap();
    s.web(&s.asha, &[home], ShareCalendar { id: c.id, everybody: false, with: vec![ben.id] }).await.unwrap();
    let d = Device::new(&s, &ben).await;
    s.net.set(Mode::Off);
    let e = d.save_event(SaveEvent { event: event(c.id, "Run", now()), which: Which::All, tell_guests: false }).await.unwrap();
    s.web(&s.asha, &[home], DeleteCalendar { id: c.id }).await.unwrap();
    s.net.set(Mode::Works);
    d.sync().await;
    let all = d.refused().unwrap();
    assert_eq!((all.len(), &*all[0].what, all[0].name.as_deref(), all[0].at.key[0].clone()), (1, "event", Some("Run"), e.id.to_string()));
    assert_eq!(all[0].row.as_ref().unwrap()["title"], "Run");
    assert!(!all[0].message.is_empty() && d.rows::<EventRow>().is_empty());
    d.dismiss_refused(all[0].id).unwrap();
    assert_eq!(d.refused().unwrap(), []);
}

/// One day of a series is deleted, and a series ends before a day that was changed.
#[tokio::test(flavor = "multi_thread")]
async fn a_series_ends_before_a_changed_day() {
    let s = start().await;
    let home = s.space("Home").await;
    let d = Device::new(&s, &s.asha).await;
    d.workspace().select_spaces(&[home]).unwrap();
    let c = d.save_calendar(SaveCalendar { calendar: calendar(s.asha.id, "A") }).await.unwrap();
    let at = now() - now().rem_euclid(DAY) + DAY;
    let save = async |event: EventRow, which: Which| d.save_event(SaveEvent { event, which, tell_guests: false }).await.unwrap();
    let series = save(EventRow { repeats: Some("FREQ=DAILY".into()), time_zone: "UTC".into(), ..event(c.id, "Run", at) }, Which::All).await;
    let fifth = at + 4 * DAY;
    save(EventRow { title: "Swim".into(), starts_at: fifth, ends_at: fifth + 3_600_000, ..series.clone() }, Which::OnlyThis { starts_at: fifth }).await;
    d.sync().await;
    s.net.set(Mode::Off);
    let delete = async |which: Which| d.delete_event(DeleteEvent { id: series.id, which, tell_guests: false }).await;
    refused(delete(Which::FromHere { starts_at: at + 3 * DAY }).await, "server.unreachable");
    // Two days, left out one after the other, with a sync in between that did not get through.
    delete(Which::OnlyThis { starts_at: at + DAY }).await.unwrap();
    d.workspace().sync_now().await.unwrap_err();
    delete(Which::OnlyThis { starts_at: at + 2 * DAY }).await.unwrap();
    let there = d.rows::<EventRow>().into_iter().find(|e| e.id == series.id).unwrap();
    assert_eq!((there.skipped.0, d.rows::<EventRow>().iter().filter(|e| e.state == "cancelled").count()), (vec![], 2), "as rows of their own");
    refused(delete(Which::FromHere { starts_at: at + 3 * DAY }).await, "server.unreachable");
    let shown = async || {
        let all = d.list_events(ListEvents { from: at, until: at + 10 * DAY, calendars: vec![] }).await.unwrap();
        all.into_iter().filter(|o| o.event.state != "cancelled").map(|o| (o.starts_at - at) / DAY).collect::<Vec<_>>()
    };
    assert_eq!(shown().await, [0, 3, 4, 5, 6, 7, 8, 9]);
    s.net.set(Mode::Works);
    delete(Which::FromHere { starts_at: at + 3 * DAY }).await.unwrap();
    assert_eq!((shown().await, d.refused().unwrap()), (vec![0], vec![]));
}

/// A device may know somebody who has left. Only the server adds everybody to a calendar.
#[tokio::test(flavor = "multi_thread")]
async fn everybody_is_added_by_the_server() {
    let s = start().await;
    s.member("Ben Cho").await;
    let home = s.space("Home").await;
    let d = Device::new(&s, &s.asha).await;
    d.workspace().select_spaces(&[home]).unwrap();
    s.net.set(Mode::Off);
    d.save_calendar(SaveCalendar { calendar: CalendarRow { for_everybody: true, ..calendar(s.asha.id, "Holidays") } }).await.unwrap();
    assert_eq!(d.rows::<CalendarMemberRow>().len(), 1);
    s.net.set(Mode::Works);
    for _ in 0..2 { d.sync().await }
    assert_eq!((d.rows::<CalendarMemberRow>().len(), d.refused().unwrap()), (2, vec![]));
    // One that was there before.
    let c = d.save_calendar(SaveCalendar { calendar: calendar(s.asha.id, "Work") }).await.unwrap();
    d.sync().await;
    s.net.set(Mode::Off);
    d.share_calendar(ShareCalendar { id: c.id, everybody: true, with: vec![] }).await.unwrap();
    let members = || d.rows::<CalendarMemberRow>().iter().filter(|m| m.calendar_id == c.id).count();
    assert_eq!(members(), 1);
    s.net.set(Mode::Works);
    for _ in 0..2 { d.sync().await }
    assert_eq!((members(), d.refused().unwrap()), (2, vec![]));
}

/// The seconds for undoing begin when the server gets the mail, not when it was written in a train.
#[tokio::test(flavor = "multi_thread")]
async fn the_time_for_undoing() {
    let (s, _, a) = with_mail(1).await;
    let d = Device::new(&s, &s.asha).await;
    s.net.set(Mode::Off);
    let t = d.save_draft(SaveDraft { draft: draft(s.asha.id, a.id, "bob@else.example", "Hello"), read_at: None }).await.unwrap();
    assert_eq!(d.send_draft(SendDraft { id: t.id, at: None }).await.unwrap().send_at, None);
    s.net.set(Mode::Works);
    let before = now();
    d.sync().await;
    let at = d.rows::<DraftRow>()[0].send_at.unwrap();
    assert!((before + 9_000..=now() + 10_000).contains(&at), "{}", at - before);
}

/// Both mails of a conversation are in the trash, and one comes back. The other one must not come with it.
#[tokio::test(flavor = "multi_thread")]
async fn one_of_two_mails_comes_back() {
    let s = start().await;
    let home = s.space("Home").await;
    let me = address("asha");
    crate::made_up::world(&me, |w| {
        w.put(engage_core::provider::Place::Inbox, 1_760_000_000_000, false, mail("m1", "bob@else.example", &me, "Rent", "", "One"));
        w.put(engage_core::provider::Place::Inbox, 1_760_000_060_000, false, mail("m2", "bob@else.example", &me, "Re: Rent", "In-Reply-To: <m1@test>\r\n", "Two"));
    });
    s.account(&s.asha, home, &me).await;
    let d = Device::new(&s, &s.asha).await;
    let all = d.rows::<MessageRow>();
    assert_eq!((all.len(), d.rows::<ThreadRow>().len()), (2, 1));
    // The last one takes a snoozed conversation with it.
    d.change_threads(ChangeThreads { snooze: Some(Snooze::Until { at: now() + DAY }), ..change(all[0].thread_id) }).await.unwrap();
    d.sync().await;
    s.net.set(Mode::Off);
    for m in &all { d.trash_message(TrashMessage { id: m.id, back: false }).await.unwrap() }
    let thread = || d.rows::<ThreadRow>()[0].clone();
    assert_eq!((&*thread().place, thread().snoozed_until), ("trash", None));
    s.net.set(Mode::Works);
    d.sync().await;
    assert_eq!((&*thread().place, thread().snoozed_until), ("trash", None));
    s.net.set(Mode::Off);
    d.trash_message(TrashMessage { id: all[0].id, back: true }).await.unwrap();
    s.net.set(Mode::Works);
    for _ in 0..2 { d.sync().await }
    let trashed: Vec<_> = all.iter().map(|m| d.rows::<MessageRow>().into_iter().find(|x| x.id == m.id).unwrap().trashed).collect();
    assert_eq!((trashed, &*thread().place), (vec![false, true], "inbox"));
}

/// Others got the calendar with a sync whose answer was lost. Whoever takes it away from them must know them.
#[tokio::test(flavor = "multi_thread")]
async fn a_calendar_is_taken_back_from_everybody() {
    let s = start().await;
    let ben = s.member("Ben Cho").await;
    let home = s.space("Home").await;
    let d = Device::new(&s, &s.asha).await;
    d.workspace().select_spaces(&[home]).unwrap();
    s.net.set(Mode::Off);
    let c = d.save_calendar(SaveCalendar { calendar: CalendarRow { for_everybody: true, ..calendar(s.asha.id, "Ours") } }).await.unwrap();
    d.workspace().sync_now().await.unwrap_err();
    let share = async || d.share_calendar(ShareCalendar { id: c.id, everybody: false, with: vec![] }).await;
    refused(share().await, "server.unreachable");
    s.net.set(Mode::Works);
    share().await.unwrap();
    d.sync().await;
    assert_eq!(d.refused().unwrap(), []);
    let other = Device::new(&s, &ben).await;
    assert_eq!(other.rows::<CalendarRow>().iter().filter(|x| x.id == c.id).count(), 0);
}

/// All mails of a conversation are in the trash, and it goes from there to the archive. Its newest mail came back with it and is not new.
#[tokio::test(flavor = "multi_thread")]
async fn from_the_trash_to_the_archive() {
    let s = start().await;
    let home = s.space("Home").await;
    let me = address("asha");
    crate::made_up::world(&me, |w| {
        w.put(engage_core::provider::Place::Inbox, 1_760_000_000_000, false, mail("m1", "bob@else.example", &me, "Rent", "", "One"));
        w.put(engage_core::provider::Place::Inbox, 1_760_000_060_000, false, mail("m2", "bob@else.example", &me, "Re: Rent", "In-Reply-To: <m1@test>\r\n", "Two"));
    });
    s.account(&s.asha, home, &me).await;
    let d = Device::new(&s, &s.asha).await;
    let mut all = d.rows::<MessageRow>();
    all.sort_by_key(|m| -m.at);
    let thread = || d.rows::<ThreadRow>()[0].clone();
    // Without the newest, the conversation is as old as the other one. That is all this device knows when it moves it.
    d.trash_message(TrashMessage { id: all[0].id, back: false }).await.unwrap();
    for _ in 0..2 { d.sync().await }
    assert_eq!(thread().last_at, all[1].at);
    s.net.set(Mode::Off);
    d.trash_message(TrashMessage { id: all[1].id, back: false }).await.unwrap();
    assert_eq!(thread().place, "trash");
    // The app tried to send that, so it goes by itself, and the new place after it.
    d.workspace().sync_now().await.unwrap_err();
    d.change_threads(ChangeThreads { place: Some("archive".into()), ..change(thread().id) }).await.unwrap();
    s.net.set(Mode::Works);
    for _ in 0..2 { d.sync().await }
    assert_eq!((thread().place, d.rows::<MessageRow>().iter().filter(|m| m.trashed).count()), ("archive".into(), 0));
}

/// The server never gets the message, but the conversation still had its time.
#[tokio::test(flavor = "multi_thread")]
async fn a_message_deleted_before_it_was_ever_sent() {
    let s = start().await;
    let home = s.space("Home").await;
    let d = Device::new(&s, &s.asha).await;
    let l = line(s.asha.id, "phone1");
    d.save_sms_line(l.clone(), home).unwrap();
    let send = |body: &str| SendSms { id: Id::new(), line: l.id, numbers: vec!["+4915112345678".into()], body: body.into() };
    let first = send("one");
    d.send_sms(first).await.unwrap();
    d.sync().await;
    let before = d.rows::<SmsThreadRow>();
    s.net.set(Mode::Off);
    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    let second = send("two");
    let id = second.id;
    d.send_sms(second).await.unwrap();
    assert_ne!(d.rows::<SmsThreadRow>(), before);
    // The app tried to send it. The next try still has the time of the conversation, but not the message.
    d.workspace().sync_now().await.unwrap_err();
    d.delete_sms(DeleteSms { id }).await.unwrap();
    s.net.set(Mode::Works);
    for _ in 0..2 { d.sync().await }
    assert_eq!(d.rows::<SmsThreadRow>(), before);
}
