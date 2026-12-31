//! The phone that has the SIM: taking over its messages, and sending, where nothing may go out twice.
use crate::common::*;
use engage_api::*;
use engage_client::{PhoneSms, SmsReport};
use twodb_contract::prelude::*;

const BOB: &str = "+4915112345678";
const MINUTE: i64 = 60_000;

fn incoming(number: &str, at: i64, body: &str) -> PhoneSms {
    PhoneSms { incoming: true, numbers: vec![number.into()], at, body: body.into(), read: false, failed: false }
}
fn outgoing(number: &str, at: i64, body: &str) -> PhoneSms {
    PhoneSms { incoming: false, read: true, ..incoming(number, at, body) }
}
/// A server, a phone with a line, and the line.
async fn phone() -> (Running, SpaceId, Phone, Device, SmsLineRow) {
    let s = start().await;
    let home = s.space("Home").await;
    let p = Phone::new();
    let d = Device::on(&p, &s, &s.asha).await;
    let l = line(s.asha.id, "+919800000000");
    // Whoever owns it is not for the app to say.
    d.save_sms_line(SmsLineRow { owner_id: UserId::new(), ..l.clone() }, home).unwrap();
    d.sync().await;
    assert_eq!(d.rows::<SmsLineRow>(), [l.clone()]);
    (s, home, p, d, l)
}
fn send(l: &SmsLineRow, body: &str) -> SendSms {
    SendSms { id: Id::new(), line: l.id, numbers: vec![BOB.into()], body: body.into() }
}
fn row(d: &Device, id: Id<SmsRow>) -> SmsRow {
    d.workspace().read(|r| r.get::<SmsRow>(&id)).unwrap().unwrap()
}
async fn there(s: &Running, home: SpaceId, id: Id<SmsRow>) -> SmsRow {
    let numbers = [BOB.to_string()];
    let line = s.web(&s.asha, &[home], Start {}).await.unwrap().lines[0].id;
    let all = s.web(&s.asha, &[home], ListSms { thread: SmsThreadRow::id_of(line, &numbers), after: None, count: 50 }).await.unwrap().messages;
    all.into_iter().find(|m| m.id == id).unwrap()
}
/// What the server does every minute, so much later.
async fn later(s: &Running, ms: i64) {
    s.sql(format!("UPDATE engage__bin SET since = since - {ms}; UPDATE engage__sms SET at = at - {ms} WHERE state = 'queued'; UPDATE _kernel_schedule SET next = 0")).await;
    s.work().await;
}
/// Of two edits in the same millisecond, that of the server counts.
async fn a_moment() {
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
}
async fn take(d: &Device, l: &SmsLineRow) -> Vec<Id<SmsRow>> {
    d.take_sms_to_send(&[l.id]).await.unwrap().into_iter().map(|m| m.id).collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn taking_over_what_is_there() {
    let (s, home, _p, d, l) = phone().await;
    let start = now() - 90 * DAY;
    let mut all: Vec<_> = (0..700).map(|n| {
        let number = ["+4915112345678", "98765 00001", "VK-BANK"][n % 3];
        let m = if n % 5 == 0 { outgoing("+4915112345678", start + n as i64 * MINUTE, &format!("Out {n}")) } else { incoming(number, start + n as i64 * MINUTE, &format!("In {n}")) };
        PhoneSms { failed: n == 5, read: n < 690, ..m }
    }).collect();
    all.push(PhoneSms { numbers: vec![BOB.into(), "+491700000001".into()], ..incoming("", now() - 1000, "To all") });
    all.reverse();
    s.net.set(Mode::Off);
    let mut ids = vec![];
    for (n, part) in all.chunks(200).enumerate() {
        ids.extend(d.take_sms(l.id, part).unwrap());
        // The app stopped before it wrote down that this was done.
        if n % 2 == 0 { assert_eq!(d.take_sms(l.id, part).unwrap(), ids[n * 200..]) }
    }
    assert_eq!((ids.len(), d.rows::<SmsRow>().len()), (701, 701));
    // One that is wrong, and nothing of the others.
    refused(d.take_sms(l.id, &[incoming(BOB, now(), "good"), PhoneSms { numbers: vec![], ..incoming("", now(), "bad") }]), "engage.invalid");
    refused(d.take_sms(Id::new(), &[incoming(BOB, now(), "x")]), "engage.not_found");
    assert_eq!(d.rows::<SmsRow>().len(), 701);
    s.net.set(Mode::Works);
    d.sync().await;
    assert_eq!(d.refused().unwrap(), []);

    let page = s.web(&s.asha, &[home], ListSmsThreads { view: "inbox".into(), lines: vec![], label: None, after: None, count: 50 }).await.unwrap();
    let show: Vec<_> = page.threads.iter().map(|t| (t.numbers.0.join(" "), t.snippet.clone(), t.last_in_at > t.seen_at)).collect();
    let expected = [("+4915112345678 +491700000001", "To all", true), ("+919876500001", "In 697", true), ("VK-BANK", "In 698", true), ("+4915112345678", "In 699", true)];
    let mut sorted = show.clone();
    sorted.sort();
    let mut wanted = expected.map(|(n, t, u)| (n.to_string(), t.to_string(), u));
    wanted.sort();
    assert_eq!(sorted, wanted);
    let states = |state: &str| d.rows::<SmsRow>().iter().filter(|m| m.state == state).count();
    assert_eq!((states("failed"), states("sent"), states("received")), (1, 139, 561));
    // Answering says that what came before was read, and nothing else.
    let at = now();
    d.take_sms(l.id, &[incoming("VK-BANK", at, "Offer"), PhoneSms { read: false, ..outgoing(BOB, at, "OK") }, incoming(BOB, at + 1, "Fine")]).unwrap();
    let bob = d.rows::<SmsThreadRow>().into_iter().find(|t| t.numbers.0 == [BOB]).unwrap();
    assert_eq!((bob.seen_at, bob.last_in_at), (at, at + 1));
    // The newest first, and all of it was read.
    let read = |at: i64| PhoneSms { read: true, ..incoming(BOB, at, "Read") };
    d.take_sms(l.id, &[read(at + 3), read(at + 2)]).unwrap();
    assert_eq!(d.rows::<SmsThreadRow>().into_iter().find(|t| t.id == bob.id).unwrap().seen_at, at + 3);
}

/// What the phone has in its own store, because Engage sent it, is no second message.
#[tokio::test(flavor = "multi_thread")]
async fn ones_own_messages_come_back_from_the_phone() {
    let (_s, _home, _p, d, l) = phone().await;
    let m = d.send_sms_here(send(&l, "Hello")).unwrap().unwrap();
    let id = m.id;
    let foreign = outgoing("+49 1511 2345678", m.at, "Hello");
    assert_eq!(d.take_sms(l.id, &[foreign.clone()]).unwrap(), [id], "the id of the one that is there");
    // An MMS has only seconds.
    assert_eq!(d.take_sms(l.id, &[PhoneSms { at: m.at - m.at.rem_euclid(1000), ..foreign.clone() }]).unwrap(), [id]);
    assert_eq!(d.rows::<SmsRow>().len(), 1);
    // Another text, or another time.
    for other in [PhoneSms { body: "Hello!".into(), ..foreign.clone() }, PhoneSms { at: m.at + 7000, ..foreign.clone() }, PhoneSms { incoming: true, ..foreign }] { d.take_sms(l.id, &[other]).unwrap(); }
    assert_eq!(d.rows::<SmsRow>().len(), 4);
}

#[tokio::test(flavor = "multi_thread")]
async fn sending_what_the_web_wrote() {
    let (s, home, p, d, l) = phone().await;
    let other = line(s.asha.id, "+919800000001");
    s.web(&s.asha, &[home], SaveLine { line: other.clone() }).await.unwrap();
    let web = async |body: &str| s.web(&s.asha, &[home], send(&l, body)).await.unwrap().id;
    let elsewhere = s.web(&s.asha, &[home], send(&other, "Another SIM")).await.unwrap().id;
    let (one, two) = (web("One").await, web("Two").await);
    assert_eq!(take(&d, &l).await, [one, two], "the first one first, and only of this line");
    assert_eq!((there(&s, home, one).await.state, row(&d, elsewhere).state), ("sending".into(), "queued".into()));
    assert_eq!(take(&d, &l).await, [], "never given again");
    d.report_sms(one, SmsReport::Sent).unwrap();
    assert_eq!(row(&d, one).state, "sent");
    d.report_sms(two, SmsReport::Failed("No signal.".into())).unwrap();
    d.sync().await;
    let r = there(&s, home, two).await;
    assert_eq!((there(&s, home, one).await.state, r.state, r.problem.as_deref()), ("sent".into(), "failed".into(), Some("No signal.")));
    a_moment().await;
    d.report_sms(one, SmsReport::Delivered).unwrap();
    // The network says it once more, in another order.
    d.report_sms(one, SmsReport::Sent).unwrap();
    d.sync().await;
    assert_eq!(there(&s, home, one).await.state, "delivered");
    assert_eq!(d.refused().unwrap(), []);

    // The user tries it again, on the web. It goes out once more, also after the app was started again.
    s.sql(format!("UPDATE engage__sms SET state = 'queued', problem = NULL, at = at + 1 WHERE id = '{two}'")).await;
    drop(d);
    let d = p.reopen().await;
    assert_eq!(d.sms_after_start().unwrap(), [], "everything had an answer");
    assert_eq!((take(&d, &l).await, take(&d, &l).await), (vec![two], vec![]));
    a_moment().await;
    d.report_sms(two, SmsReport::Sent).unwrap();
    d.sync().await;
    assert_eq!((there(&s, home, two).await.state, there(&s, home, two).await.problem), ("sent".into(), None));
}

/// Without a network, or if the reply is lost, nothing is sent, as nobody knows whether it was taken back.
#[tokio::test(flavor = "multi_thread")]
async fn a_message_taken_back() {
    let (s, home, _p, d, l) = phone().await;
    let web = async |body: &str| s.web(&s.asha, &[home], send(&l, body)).await.unwrap().id;
    let (back, stays) = (web("Take me back").await, web("Stay").await);
    d.sync().await;
    s.net.set(Mode::Off);
    refused(d.take_sms_to_send(&[l.id]).await, "server.unreachable");
    s.web(&s.asha, &[home], DeleteSms { id: back }).await.unwrap();
    s.net.set(Mode::NoReply);
    d.take_sms_to_send(&[l.id]).await.unwrap_err();
    s.net.set(Mode::Works);
    assert_eq!(take(&d, &l).await, [stays]);

    // It is asked for, and the reply gets lost: the server says `sending`, and nothing was sent.
    let lost = web("Lost").await;
    d.sync().await;
    assert_eq!(row(&d, lost).state, "queued");
    // Between the two syncs of the phone.
    let (me, line) = ((*d).clone(), l.id);
    let asking = tokio::spawn(async move { me.take_sms_to_send(&[line]).await });
    for _ in 0..400 {
        if row(&d, lost).state == "sending" { break }
        tokio::time::sleep(std::time::Duration::from_micros(200)).await;
    }
    s.net.set(Mode::Off);
    let first: Vec<_> = asking.await.unwrap().map_or(vec![], |all| all.into_iter().map(|m| m.id).collect());
    s.net.set(Mode::Works);
    let second = take(&d, &l).await;
    assert_eq!([first, second].concat(), [lost], "exactly once");
}

/// The app ends right after the message was handed over.
#[tokio::test(flavor = "multi_thread")]
async fn stopped_while_sending() {
    let (s, home, p, d, l) = phone().await;
    let one = s.web(&s.asha, &[home], send(&l, "One")).await.unwrap().id;
    assert_eq!(take(&d, &l).await, [one]);
    s.net.set(Mode::Off);
    let here = d.send_sms_here(send(&l, "Here")).unwrap().unwrap();
    assert_eq!(here.state, "sending");
    drop(d);
    let d = p.reopen().await;
    let mut found = d.sms_after_start().unwrap();
    found.sort();
    let mut both = vec![one, here.id];
    both.sort();
    assert_eq!(found, both);
    assert_eq!(d.sms_after_start().unwrap(), []);
    for id in &both { assert_eq!((&*row(&d, *id).state, row(&d, *id).problem.is_some()), ("unsure", true)) }
    s.net.set(Mode::Works);
    assert_eq!(take(&d, &l).await, [], "not by itself");
    assert_eq!((there(&s, home, one).await.state, there(&s, home, here.id).await.state), ("unsure".into(), "unsure".into()));
    // An answer comes after all.
    a_moment().await;
    d.report_sms(one, SmsReport::Delivered).unwrap();
    d.sync().await;
    assert_eq!(there(&s, home, one).await.state, "delivered");
    // The other one the user tries again, here.
    d.workspace().edit(|tx| tx.edit::<SmsRow>(&here.id, |m| m.state = "queued".into()).map(drop)).unwrap();
    assert_eq!((take(&d, &l).await, take(&d, &l).await), (vec![here.id], vec![]));
    assert_eq!(d.refused().unwrap(), []);
}

/// The phone was away for a while after sending. On the web, it looked as if nothing had come of it, and the user tried again.
#[tokio::test(flavor = "multi_thread")]
async fn tried_again_although_it_was_sent() {
    let (s, home, _p, d, l) = phone().await;
    for reports_before_it_knows in [true, false] {
        let id = s.web(&s.asha, &[home], send(&l, if reports_before_it_knows { "A" } else { "B" })).await.unwrap().id;
        assert_eq!(take(&d, &l).await, [id]);
        s.net.set(Mode::Off);
        if reports_before_it_knows { d.report_sms(id, SmsReport::Sent).unwrap() }
        later(&s, 11 * MINUTE).await;
        assert_eq!(there(&s, home, id).await.state, "unsure");
        s.sql(format!("UPDATE engage__sms SET state = 'queued', problem = NULL, at = at + 60000 WHERE id = '{id}'")).await;
        s.net.set(Mode::Works);
        if !reports_before_it_knows {
            d.sync().await;
            assert_eq!(row(&d, id).state, "queued");
            d.report_sms(id, SmsReport::Sent).unwrap();
        }
        assert_eq!(take(&d, &l).await, [], "it went out already");
        assert_eq!(take(&d, &l).await, []);
        d.sync().await;
        assert_eq!(there(&s, home, id).await.state, "sent");
        for r in d.refused().unwrap() { d.dismiss_refused(r.id).unwrap() }
    }
}

/// Whatever happens to its row, a message that was handed over is not given again before the user tries again.
#[tokio::test(flavor = "multi_thread")]
async fn never_given_again() {
    let (s, home, p, d, l) = phone().await;
    let id = s.web(&s.asha, &[home], send(&l, "A")).await.unwrap().id;
    assert_eq!(take(&d, &l).await, [id]);
    let waits_again = |d: &Device| d.workspace().edit(|tx| tx.edit::<SmsRow>(&id, |m| m.state = "queued".into()).map(drop)).unwrap();
    let at = row(&d, id).at;
    s.sql(format!("UPDATE engage__sms SET state = 'queued', at = {at} WHERE id = '{id}'")).await;
    waits_again(&d);
    assert_eq!((row(&d, id).state, row(&d, id).at), ("queued".into(), at));
    assert_eq!(take(&d, &l).await, []);
    drop(d);
    let d = p.reopen().await;
    assert_eq!(take(&d, &l).await, []);
}

/// It was sent, the user tried it again before the server heard that, and something else is being edited all the time.
#[tokio::test(flavor = "multi_thread")]
async fn never_given_again_while_others_edit() {
    let (s, home, _p, d, l) = phone().await;
    let id = s.web(&s.asha, &[home], send(&l, "A")).await.unwrap().id;
    assert_eq!(take(&d, &l).await, [id]);
    s.sql(format!("UPDATE engage__sms SET state = 'queued', at = at + 60000 WHERE id = '{id}'")).await;
    d.sync().await;
    let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let (me, other, ends) = ((*d).clone(), contact(s.asha.id, "Ada"), stop.clone());
    d.workspace().edit(|tx| tx.insert(&other)).unwrap();
    d.report_sms(id, SmsReport::Sent).unwrap();
    let writer = std::thread::spawn(move || {
        for n in 0.. {
            if ends.load(std::sync::atomic::Ordering::Relaxed) { break }
            me.workspace().edit(|tx| tx.edit::<ContactRow>(&other.id, |c| c.notes = n.to_string()).map(drop)).unwrap();
        }
    });
    let mut given = vec![];
    for _ in 0..5 { given.extend(take(&d, &l).await) }
    stop.store(true, std::sync::atomic::Ordering::Relaxed);
    writer.join().unwrap();
    for _ in 0..2 { given.extend(take(&d, &l).await) }
    assert_eq!(given, []);
    d.sync().await;
    assert_eq!(there(&s, home, id).await.state, "sent");
}

/// The same, and it is delivered before the server has heard that it was sent. It has to hear `sending` first.
#[tokio::test(flavor = "multi_thread")]
async fn sent_and_delivered_after_trying_again() {
    let (s, home, _p, d, l) = phone().await;
    let id = s.web(&s.asha, &[home], send(&l, "A")).await.unwrap().id;
    assert_eq!(take(&d, &l).await, [id]);
    later(&s, 11 * MINUTE).await;
    s.sql(format!("UPDATE engage__sms SET state = 'queued', problem = NULL, at = at + 60000 WHERE id = '{id}'")).await;
    d.sync().await;
    s.net.set(Mode::Off);
    d.report_sms(id, SmsReport::Sent).unwrap();
    d.report_sms(id, SmsReport::Delivered).unwrap();
    s.net.set(Mode::Works);
    for _ in 0..2 { assert_eq!(take(&d, &l).await, []) }
    d.sync().await;
    assert_eq!((there(&s, home, id).await.state, d.refused().unwrap()), ("delivered".into(), vec![]));
}

/// The server gave up while the phone was away.
#[tokio::test(flavor = "multi_thread")]
async fn too_late() {
    let (s, home, _p, d, l) = phone().await;
    let id = s.web(&s.asha, &[home], send(&l, "Old")).await.unwrap().id;
    d.sync().await;
    s.net.set(Mode::Off);
    later(&s, DAY + MINUTE).await;
    s.net.set(Mode::Works);
    assert_eq!(take(&d, &l).await, []);
    assert_eq!(row(&d, id).state, "failed");
    // Asked for, but the phone was away before it heard the answer: nothing was sent, and the server is told so.
    let id = s.web(&s.asha, &[home], send(&l, "Between")).await.unwrap().id;
    d.sync().await;
    // As the first half of `take_sms_to_send` leaves it.
    let note = |at: i64| format!("{{\"{id}\":{{\"at\":{at},\"asked\":true,\"began\":false,\"result\":null,\"problem\":null,\"said\":null}}}}");
    let at = row(&d, id).at;
    d.workspace().edit(|tx| { tx.edit::<SmsRow>(&id, |m| m.state = "sending".into())?; tx.set_note("engage.sms_work", Some(&note(at))) }).unwrap();
    d.sync().await;
    later(&s, 11 * MINUTE).await;
    assert_eq!(there(&s, home, id).await.state, "unsure");
    a_moment().await;
    assert_eq!(take(&d, &l).await, []);
    d.sync().await;
    let m = there(&s, home, id).await;
    assert_eq!((&*m.state, m.problem.as_deref()), ("failed", Some("The phone was not connected in time.")));
    // The same for more than a day, and the server still says `sending`.
    let id = s.web(&s.asha, &[home], send(&l, "Yesterday")).await.unwrap().id;
    let at = now() - DAY - MINUTE;
    s.sql(format!("UPDATE engage__sms SET state = 'sending', at = {at} WHERE id = '{id}'")).await;
    d.sync().await;
    let note = format!("{{\"{id}\":{{\"at\":{at},\"asked\":true,\"began\":false,\"result\":null,\"problem\":null,\"said\":null}}}}");
    d.workspace().edit(|tx| tx.set_note("engage.sms_work", Some(&note))).unwrap();
    a_moment().await;
    assert_eq!(take(&d, &l).await, []);
    d.sync().await;
    assert_eq!(there(&s, home, id).await.state, "failed");
}

#[tokio::test(flavor = "multi_thread")]
async fn written_on_the_phone_without_a_network() {
    let (s, home, _p, d, l) = phone().await;
    s.net.set(Mode::Off);
    let r = send(&l, "Hello");
    let m = d.send_sms_here(r.clone()).unwrap().unwrap();
    assert_eq!((&*m.state, d.send_sms_here(r.clone()).unwrap()), ("sending", None), "tapped twice");
    refused(d.send_sms_here(SendSms { numbers: vec!["BANK".into()], ..send(&l, "x") }), "engage.invalid");
    d.report_sms(m.id, SmsReport::Sent).unwrap();
    // The same by the method, which only writes it down. It waits for `take_sms_to_send`.
    let queued = d.send_sms(send(&l, "Later")).await.unwrap();
    s.net.set(Mode::Works);
    assert_eq!(take(&d, &l).await, [queued.id]);
    assert_eq!((there(&s, home, m.id).await.state, there(&s, home, queued.id).await.state), ("sent".into(), "sending".into()));
    // A message came in while the phone was away, and the result of the other one is not held up by that.
    s.net.set(Mode::Off);
    d.take_sms(l.id, &[incoming(BOB, now(), "Hi")]).unwrap();
    a_moment().await;
    d.report_sms(queued.id, SmsReport::Sent).unwrap();
    assert_eq!(row(&d, queued.id).state, "sent");
    s.net.set(Mode::Works);
    d.sync().await;
    assert_eq!((there(&s, home, queued.id).await.state, d.refused().unwrap()), ("sent".into(), vec![]));
}

/// The user deleted the conversation on the web while the phone was away. What came in since is not lost.
#[tokio::test(flavor = "multi_thread")]
async fn a_conversation_deleted_on_the_web() {
    let (s, home, _p, d, l) = phone().await;
    let old = d.take_sms(l.id, &[incoming(BOB, now() - DAY, "Old")]).unwrap()[0];
    d.sync().await;
    s.net.set(Mode::Off);
    let new = d.take_sms(l.id, &[incoming(BOB, now(), "New")]).unwrap()[0];
    s.web(&s.asha, &[home], DeleteSms { id: old }).await.unwrap();
    s.net.set(Mode::Works);
    d.sync().await;
    d.take_sms(l.id, &[]).unwrap();
    assert_eq!(d.refused().unwrap(), [], "the user need not know");
    d.sync().await;
    assert_eq!(there(&s, home, new).await.body, "New");
    assert_eq!(d.rows::<SmsRow>().len(), 1);
}
