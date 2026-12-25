//! Invitations by mail: to others, and from others.
use crate::{calendar::{at, calendar, delete, event, guest, save, shown}, *};
use twodb_sdk::Json;

/// The mails that went out: to whom, subject, method.
fn sent(me: &str) -> Vec<(String, String, String)> {
    let line = |text: &str, name: &str| text.lines().find_map(|l| l.strip_prefix(name)).unwrap_or_default().trim().to_string();
    world(me, |w| w.sent.drain(..).map(|m| {
        let text = String::from_utf8(m.bytes.to_vec()).unwrap();
        let method = text.split("method=").nth(1).map(|t| t.split([';', '\r', '"', ' ']).find(|p| !p.is_empty()).unwrap().to_uppercase()).unwrap_or_default();
        (m.recipients.join(" "), line(&text, "Subject:"), method)
    }).collect())
}
fn ics_of(me: &str) -> String {
    world(me, |w| {
        let text = String::from_utf8(w.sent.last().unwrap().bytes.to_vec()).unwrap();
        let part = text.split("text/calendar").nth(1).unwrap();
        let (head, body) = part.split_once("\r\n\r\n").unwrap();
        let body = body.split("\r\n--").next().unwrap();
        if !head.contains("base64") {
            return body.replace("=\r\n", "").replace("=3D", "=").replace("\r\n ", "");
        }
        use base64::Engine;
        String::from_utf8(base64::engine::general_purpose::STANDARD.decode(body.replace("\r\n", "")).unwrap()).unwrap().replace("\r\n ", "")
    })
}
pub fn invitation(id: &str, from: &str, to: &str, method: &str, body: &str) -> Vec<u8> {
    let ics = format!("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:{method}\r\n{body}END:VCALENDAR");
    mail(id, from, to, "Party", &format!("MIME-Version: 1.0\r\nContent-Type: text/calendar; charset=utf-8; method={method}\r\n"), &ics)
}
pub fn vevent(uid: &str, sequence: u32, title: &str, start: &str, from: &str, to: &str, more: &str) -> String {
    format!("BEGIN:VEVENT\r\nUID:{uid}\r\nDTSTAMP:20260101T000000Z\r\nSEQUENCE:{sequence}\r\nSUMMARY:{title}\r\nDTSTART:{start}\r\nDURATION:PT1H\r\nORGANIZER:mailto:{from}\r\nATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:{to}\r\n{more}END:VEVENT\r\n")
}

#[tokio::test]
async fn inviting_others() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let c = calendar(&asha, "C", "asha").await;
    let tell = |event: EventRow, which: Which| SaveEvent { event, which, tell_guests: true };
    let with = |all: &[&str]| Json(all.iter().map(|a| guest(a)).collect::<Vec<_>>());
    refused(asha.call(tell(EventRow { guests: with(&["bob@else.example"]), ..event(c.id, "Chess", "2030-01-07 09:00") }, Which::All)).await, "engage.invalid");
    assert_eq!(t.count("engage__event").await, 0, "all or nothing");
    let _a = t.account(&asha, &me).await;
    // Without guests, there is nobody to tell.
    asha.call(tell(event(c.id, "Alone", "2030-01-07 09:00"), Which::All)).await.unwrap();
    let e = asha.call(tell(EventRow { guests: with(&["bob@else.example", &me]), location: "Club".into(), repeats: Some("FREQ=DAILY;COUNT=3".into()), ..event(c.id, "Chess", "2030-01-07 09:00") }, Which::All)).await.unwrap();
    assert_eq!(e.organizer.0.as_ref().unwrap().address, me);
    t.work().await;
    let ics = ics_of(&me);
    assert!(ics.contains("METHOD:REQUEST") && ics.contains(&format!("UID:{}", e.uid)) && ics.contains("RRULE:FREQ=DAILY;COUNT=3") && ics.contains("LOCATION:Club"), "{ics}");
    assert_eq!(sent(&me), [("bob@else.example".into(), "Invitation: Chess".into(), "REQUEST".into())]);
    assert_eq!(t.count("engage__draft_invite").await, 1);

    // Bob answers by mail. Somebody else cannot do it for him.
    let reply = |from: &str, id: &str, says: &str, more: &str| {
        let body = format!("BEGIN:VEVENT\r\nUID:{}\r\nDTSTAMP:20260101T000000Z\r\nDTSTART:20300107T090000Z\r\n{more}ORGANIZER:mailto:{me}\r\nATTENDEE;PARTSTAT={says}:mailto:bob@else.example\r\nEND:VEVENT\r\n", e.uid);
        invitation(id, from, &me, "REPLY", &body)
    };
    let answer = async |id: Id<EventRow>| format!("{:?}", asha.call(GetEvent { id }).await.unwrap().guests.0[0].answer);
    t.mail(&me, 1, reply("eve@else.example", "r1", "DECLINED", "")).await;
    assert_eq!(answer(e.id).await, "Waiting");
    t.mail(&me, 2, reply("Bob <BOB@else.example>", "r2", "ACCEPTED", "")).await;
    assert_eq!(answer(e.id).await, "Yes");
    // Only for one day.
    let day = at("2030-01-08 09:00");
    t.mail(&me, 3, reply("bob@else.example", "r3", "DECLINED", "RECURRENCE-ID:20300108T090000Z\r\n")).await;
    assert_eq!((answer(e.id).await, answer(EventRow::occurrence_id(e.id, day)).await), ("Yes".into(), "No".into()));
    assert_eq!(shown(&asha, "2030-01-08", "2030-01-10").await.len(), 2);
    sent(&me);

    // A new guest gets an invitation, the old one a change, and one who is gone hears it.
    let e = asha.call(GetEvent { id: e.id }).await.unwrap();
    asha.call(tell(EventRow { title: "Go".into(), guests: Json(vec![e.guests.0[0].clone(), guest(&me), guest("carol@else.example")]), ..e.clone() }, Which::All)).await.unwrap();
    t.work().await;
    assert_eq!(sent(&me), [("bob@else.example carol@else.example".into(), "Changed: Go".into(), "REQUEST".into())]);
    let e = asha.call(GetEvent { id: e.id }).await.unwrap();
    asha.call(tell(EventRow { guests: with(&["carol@else.example"]), ..e.clone() }, Which::All)).await.unwrap();
    t.work().await;
    assert!(ics_of(&me).contains("STATUS:CANCELLED"));
    let mut all = sent(&me);
    all.sort();
    assert_eq!(all, [("bob@else.example".into(), "Cancelled: Go".into(), "CANCEL".into()), ("carol@else.example".into(), "Changed: Go".into(), "REQUEST".to_string())]);
    // One day, then all; quietly, nobody hears of it.
    asha.call(DeleteEvent { id: e.id, which: Which::OnlyThis { starts_at: at("2030-01-07 09:00") }, tell_guests: true }).await.unwrap();
    t.work().await;
    assert!(ics_of(&me).contains("RECURRENCE-ID"), "{}", ics_of(&me));
    assert_eq!(sent(&me).len(), 1);
    delete(&asha, e.id, Which::OnlyThis { starts_at: at("2030-01-09 09:00") }).await.unwrap();
    t.work().await;
    assert_eq!(sent(&me).len(), 0);
    asha.call(DeleteEvent { id: e.id, which: Which::All, tell_guests: true }).await.unwrap();
    t.work().await;
    assert_eq!(sent(&me), [("carol@else.example".into(), "Cancelled: Go".into(), "CANCEL".into())]);
}

#[tokio::test]
async fn being_invited() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha").replace("me.example", "icloud.com"));
    let a = t.account(&asha, &me).await;
    // A shared calendar is not the place for private invitations.
    let shared = calendar(&asha, "Team", "asha").await;
    asha.call(ShareCalendar { id: shared.id, everybody: true, with: vec![] }).await.unwrap();
    t.bob().call(Start {}).await.unwrap();
    let two = calendar(&asha, "Us", "asha").await;
    asha.call(ShareCalendar { id: two.id, everybody: false, with: vec![user("bob")] }).await.unwrap();
    let boss = "boss@else.example";
    let one = |id: &str, from: &str, sequence: u32, title: &str, start: &str| invitation(id, from, &me, "REQUEST", &vevent("party@else", sequence, title, start, boss, &me, ""));
    t.mail(&me, 1, one("i1", &format!("Boss <{boss}>"), 1, "Party", "20300107T190000Z")).await;
    let m = t.thread(&asha, "Party").await.messages.remove(0);
    let i = m.invite.0.clone().unwrap();
    assert_eq!((i.uid.as_str(), i.title.as_str(), i.starts_at, i.cancelled), ("party@else", "Party", at("2030-01-07 19:00"), false));
    let id = i.event_id.unwrap();
    let e = asha.call(GetEvent { id }).await.unwrap();
    assert_eq!((e.organizer.0.as_ref().unwrap().address.as_str(), format!("{:?}", e.guests.0[0].answer)), (boss, "Waiting".into()));
    let of: CalendarRow = asha.call(Start {}).await.unwrap().calendars.into_iter().find(|c| c.id == e.calendar_id).unwrap();
    assert_eq!((of.name.as_str(), of.for_everybody, of.read_only), ("Invitations", false, false));
    refused(t.bob().call(GetEvent { id }).await, "engage.not_found");
    refused(t.bob().call(AnswerInvite { id, answer: Answer::Yes, note: None }).await, "engage.not_found");

    refused(asha.call(AnswerInvite { id, answer: Answer::Waiting, note: None }).await, "engage.invalid");
    asha.call(AnswerInvite { id, answer: Answer::Maybe, note: Some("Late".into()) }).await.unwrap();
    t.work().await;
    let ics = ics_of(&me);
    assert!(ics.contains("METHOD:REPLY") && ics.contains("PARTSTAT=TENTATIVE") && ics.contains("COMMENT:Late") && ics.contains("SEQUENCE:1"), "{ics}");
    assert_eq!(sent(&me), [(boss.into(), "Maybe: Party".into(), "REPLY".into())]);

    // A change by the one who invited. The answer stays as long as the time does.
    t.mail(&me, 2, one("i2", boss, 2, "Big party", "20300107T190000Z")).await;
    let now_ = async || { let e = asha.call(GetEvent { id }).await.unwrap(); (e.title, format!("{:?}", e.guests.0[0].answer), e.state) };
    assert_eq!(now_().await, ("Big party".into(), "Maybe".into(), "confirmed".into()));
    // An old one that comes late, and one from somebody else with the same uid.
    t.mail(&me, 3, one("i3", boss, 1, "Old party", "20300107T190000Z")).await;
    t.mail(&me, 4, one("i4", "eve@else.example", 9, "Eve", "20300107T190000Z")).await;
    let forged = String::from_utf8(one("i5", boss, 10, "Forged", "20300107T190000Z")).unwrap();
    t.mail(&me, 5, format!("Authentication-Results: icloud.com; dmarc=fail\r\n{forged}").into_bytes()).await;
    assert_eq!(now_().await.0, "Big party");
    t.mail(&me, 6, one("i6", boss, 11, "Big party", "20300108T190000Z")).await;
    assert_eq!(now_().await.1, "Waiting", "another day needs another answer");
    assert_eq!(t.count("engage__event").await, 1);
    // Called off.
    t.mail(&me, 7, invitation("i7", "eve@else.example", &me, "CANCEL", &vevent("party@else", 12, "Big party", "20300108T190000Z", boss, &me, ""))).await;
    assert_eq!(now_().await.2, "confirmed");
    t.mail(&me, 8, invitation("i8", boss, &me, "CANCEL", &vevent("party@else", 12, "Big party", "20300108T190000Z", boss, &me, ""))).await;
    assert_eq!(now_().await.2, "cancelled");
    refused(asha.call(AnswerInvite { id, answer: Answer::Yes, note: None }).await, "engage.invalid");

    // A series with a day at another time; whoever deletes it does not come.
    let day = vevent("run@else", 1, "Run late", "20300109T090000Z", boss, &me, "RECURRENCE-ID:20300109T080000Z\r\n");
    let body = vevent("run@else", 1, "Run", "20300108T080000Z", boss, &me, "RRULE:FREQ=DAILY;COUNT=3\r\n") + &day;
    t.mail(&me, 9, invitation("i9", boss, &me, "REQUEST", &body)).await;
    assert_eq!(shown(&asha, "2030-01-08", "2030-01-09").await.len(), 2);
    let run = asha.call(ListEvents { from: at("2030-01-08"), until: at("2030-01-11"), calendars: vec![] }).await.unwrap().into_iter().filter(|o| o.event.title.starts_with("Run")).collect::<Vec<_>>();
    assert_eq!(run.iter().map(|o| o.starts_at).collect::<Vec<_>>(), [at("2030-01-08 08:00"), at("2030-01-09 09:00"), at("2030-01-10 08:00")]);
    sent(&me);
    asha.call(DeleteEvent { id: run[0].event.id, which: Which::All, tell_guests: true }).await.unwrap();
    t.work().await;
    assert_eq!(sent(&me), [(boss.into(), "Declined: Run".into(), "REPLY".into())]);
    // The same invitation again, e.g. from another folder, does not bring it back. A new version does.
    t.mail(&me, 10, invitation("i10", boss, &me, "REQUEST", &body)).await;
    assert_eq!(shown(&asha, "2030-01-10", "2030-01-11").await.len(), 0);
    t.mail(&me, 11, invitation("i11", boss, &me, "REQUEST", &body.replace("SEQUENCE:1", "SEQUENCE:2"))).await;
    assert_eq!(shown(&asha, "2030-01-10", "2030-01-11").await.len(), 1);

    // Spam does not write into the calendar.
    t.put(&me, Place::Spam, 12, invitation("s1", "win@else.example", &me, "REQUEST", &vevent("win@else", 1, "You won", "20300110T100000Z", "win@else.example", &me, ""))).await;
    assert_eq!(shown(&asha, "2030-01-10", "2030-01-11").await.len(), 1);
    // The user organizes this one. A copy that comes back changes nothing.
    let own = save(&asha, EventRow { uid: "own@x".into(), organizer: Json(Some(person(&me))), ..event(shared.id, "Own", "2030-02-01 09:00") }, Which::All).await.unwrap();
    t.mail(&me, 13, invitation("o1", boss, &me, "REQUEST", &vevent("own@x", 5, "Not own", "20300201T090000Z", &me, boss, ""))).await;
    assert_eq!(asha.call(GetEvent { id: own.id }).await.unwrap().title, "Own");
    // Nor does it bring back one that was deleted.
    t.mail(&me, 14, invitation("o2", boss, &me, "REQUEST", &vevent("deleted@x", 5, "Deleted", "20300202T090000Z", &me, boss, ""))).await;
    assert_eq!(t.count("engage__event WHERE title = 'Deleted'").await, 0);
    asha.call(RemoveAccount { id: a.id }).await.unwrap();
    t.work().await;
    assert_eq!(t.count("engage__invite").await, 0);
}

/// Old mail makes events only if they are still to come.
#[tokio::test]
async fn old_invitations() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("asha"));
    let boss = "boss@else.example";
    world(&me, |w| {
        w.put(Place::Inbox, THEN, true, invitation("a", boss, &me, "REQUEST", &vevent("past@x", 1, "Past", "20200107T190000Z", boss, &me, "")));
        w.put(Place::Inbox, THEN + 1, true, invitation("b", boss, &me, "REQUEST", &vevent("next@x", 1, "Next", "20300107T190000Z", boss, &me, "")));
    });
    t.account(&asha, &me).await;
    assert_eq!(t.list("SELECT title FROM engage__event").await, ["Next"]);
}
