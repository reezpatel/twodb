//! Calendars and events of TwoDB: who sees them, series and their parts, edits of apps that were offline, reminders.
use crate::*;
use twodb_sdk::{Json, UserId};

pub fn at(t: &str) -> i64 {
    // `2026-01-05 09:00` in UTC.
    let n: Vec<i64> = t.split([' ', '-', ':']).map(|p| p.parse().unwrap()).collect();
    let (y, m, d) = if n[1] > 2 { (n[0], n[1] - 3, n[2]) } else { (n[0] - 1, n[1] + 9, n[2]) };
    let days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * m + 2) / 5 + d - 719_469;
    days * DAY + n.get(3).copied().unwrap_or(0) * HOUR + n.get(4).copied().unwrap_or(0) * MINUTE
}
pub fn new_calendar(who: &str, name: &str) -> CalendarRow {
    CalendarRow {
        id: Id::new(), owner_id: user(who), account_id: None, name: name.into(), color: "#4f63ad".into(), time_zone: "Europe/Berlin".into(), for_everybody: false, read_only: false, from_link: false, checked_at: None,
        problem: None,
    }
}
/// An hour, in Berlin.
pub fn event(calendar_id: Id<CalendarRow>, title: &str, start: &str) -> EventRow {
    let starts_at = at(start);
    EventRow {
        id: Id::new(), calendar_id, uid: String::new(), title: title.into(), description: String::new(), location: String::new(), link: None, all_day: false, starts_at, ends_at: starts_at + HOUR,
        time_zone: "Europe/Berlin".into(), repeats: None, skipped: Json(vec![]), over_at: 0, series_id: None, instead_of: None, state: "confirmed".into(), busy: true, organizer: Json(None), guests: Json(vec![]),
        reminders: Json(None), edited_at: 0,
    }
}
pub fn guest(address: &str) -> Guest {
    Guest { person: person(address), answer: Answer::Waiting, optional: false }
}
pub async fn calendar(who: &Caller<'_>, name: &str, owner: &str) -> CalendarRow {
    who.call(SaveCalendar { calendar: new_calendar(owner, name) }).await.unwrap()
}
pub async fn save(who: &Caller<'_>, event: EventRow, which: Which) -> Result<EventRow> {
    who.call(SaveEvent { event, which, tell_guests: false }).await
}
pub async fn delete(who: &Caller<'_>, id: Id<EventRow>, which: Which) -> Result<()> {
    who.call(DeleteEvent { id, which, tell_guests: false }).await
}
pub fn time(ms: i64) -> String {
    let (days, rest) = (ms.div_euclid(DAY), ms.rem_euclid(DAY));
    // Close enough: the tests only use a few months.
    let start = at("2026-01-01 00:00") / DAY;
    let (mut left, mut month) = (days - start, 1);
    for m in [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] {
        if left < m {
            break;
        }
        (left, month) = (left - m, month + 1);
    }
    format!("{month:02}-{:02} {:02}:{:02}", left + 1, rest / HOUR, rest / MINUTE % 60)
}
/// `title day time`, in UTC.
pub async fn shown(who: &Caller<'_>, from: &str, until: &str) -> Vec<String> {
    let all = who.call(ListEvents { from: at(from), until: at(until), calendars: vec![] }).await.unwrap();
    all.iter().map(|o| format!("{} {}{}", o.event.title, time(o.starts_at), if o.event.state == "cancelled" { " x" } else { "" })).collect()
}

#[tokio::test]
async fn who_sees_a_calendar() {
    let t = T::start().await;
    let (asha, bob) = (t.asha(), t.bob());
    let c = calendar(&asha, "Private", "asha").await;
    let e = save(&asha, event(c.id, "Dentist", "2026-01-05 09:00"), Which::All).await.unwrap();
    assert_eq!(shown(&asha, "2026-01-01", "2026-02-01").await, ["Dentist 01-05 09:00"]);
    assert_eq!(shown(&t.k.as_user("asha").in_space("home"), "2026-01-01", "2026-02-01").await, Vec::<String>::new(), "another space");
    // It is found in every space.
    assert_eq!(t.k.as_user("asha").in_space("home").call(GetEvent { id: e.id }).await.unwrap().title, "Dentist");

    let gone = "engage.not_found";
    assert_eq!(shown(&bob, "2026-01-01", "2026-02-01").await, Vec::<String>::new());
    refused(bob.call(GetEvent { id: e.id }).await, gone);
    refused(delete(&bob, e.id, Which::All).await, gone);
    refused(save(&bob, event(c.id, "Mine", "2026-01-05 09:00"), Which::All).await, gone);
    refused(bob.call(ShareCalendar { id: c.id, everybody: true, with: vec![] }).await, gone);
    refused(bob.call(DeleteCalendar { id: c.id }).await, gone);
    refused(bob.call(ViewCalendar { view: CalendarMemberRow { calendar_id: c.id, user_id: user("asha"), color: None, shown: false, reminders: Json(vec![]) } }).await, gone);
    refused(bob.call(SaveCalendar { calendar: c.clone() }).await, "already_exists");
    let find = |text: &str| Search { text: text.into(), kinds: vec!["events".into()], after: None, count: 10 };
    assert_eq!(t.k.as_user("asha").in_space("home").call(find("dent")).await.unwrap().events.len(), 0, "lists show the chosen spaces");
    assert_eq!((asha.call(find("dent")).await.unwrap().events.len(), bob.call(find("dent")).await.unwrap().events.len()), (1, 0));

    // Shared with one.
    refused(asha.call(ShareCalendar { id: c.id, everybody: false, with: vec![user("stranger")] }).await, "engage.invalid");
    asha.call(ShareCalendar { id: c.id, everybody: false, with: vec![user("bob")] }).await.unwrap();
    assert_eq!(shown(&bob, "2026-01-01", "2026-02-01").await, ["Dentist 01-05 09:00"]);
    let o = asha.call(Start {}).await.unwrap();
    assert_eq!((o.calendars.len(), o.calendar_views.len()), (1, 2), "the owner sees who has it");
    assert_eq!(bob.call(Start {}).await.unwrap().calendar_views.len(), 1);
    // Bob can write, but the calendar itself is Asha's.
    let theirs = save(&bob, EventRow { title: "Doctor".into(), ..e.clone() }, Which::All).await.unwrap();
    assert_eq!((theirs.title.as_str(), shown(&asha, "2026-01-01", "2026-02-01").await), ("Doctor", vec!["Doctor 01-05 09:00".to_string()]));
    for r in [
        bob.call(ShareCalendar { id: c.id, everybody: true, with: vec![] }).await, bob.call(DeleteCalendar { id: c.id }).await,
        bob.call(SaveCalendar { calendar: CalendarRow { name: "Bobs".into(), ..c.clone() } }).await.map(drop),
    ] {
        refused(r, "engage.not_your_calendar");
    }
    // Each one sees it in their own way.
    bob.call(ViewCalendar { view: CalendarMemberRow { calendar_id: c.id, user_id: user("asha"), color: Some("#112233".into()), shown: false, reminders: Json(vec![5]) } }).await.unwrap();
    let view = |o: Overview, u: UserId| o.calendar_views.into_iter().find(|v| v.user_id == u).unwrap();
    assert_eq!((view(bob.call(Start {}).await.unwrap(), user("bob")).color, view(asha.call(Start {}).await.unwrap(), user("asha")).shown), (Some("#112233".into()), true));

    // Not even the owner decides how others see it.
    let mut hers = t.k.device::<engage_api::Contract>("asha").await;
    hers.sync().await;
    hers.run(&format!("UPDATE engage__calendar_member SET shown = 1 WHERE user_id = '{}'", user("bob")));
    assert_eq!(hers.sync().await.refused[0].code, "engage.not_your_calendar");

    // Bob leaves by himself, and Asha cannot.
    let mut phone = t.k.device::<engage_api::Contract>("bob").await;
    phone.sync().await;
    assert_eq!((phone.all::<EventRow>().len(), phone.all::<CalendarRow>().len()), (1, 1));
    phone.run(&format!("DELETE FROM engage__calendar_member WHERE user_id = '{}'", user("asha")));
    assert_eq!(phone.sync().await.refused[0].code, "engage.not_your_calendar");
    phone.run(&format!("DELETE FROM engage__calendar_member WHERE user_id = '{}'", user("bob")));
    assert!(phone.sync().await.refused.is_empty());
    phone.sync().await;
    assert_eq!((phone.all::<EventRow>().len(), shown(&bob, "2026-01-01", "2026-02-01").await.len()), (0, 0));

    // For everybody, also those who come later; then again only for herself.
    asha.call(ShareCalendar { id: c.id, everybody: true, with: vec![] }).await.unwrap();
    assert_eq!(shown(&bob, "2026-01-01", "2026-02-01").await.len(), 1);
    let carol = t.k.as_user("carol").in_space("work");
    let _ = carol.call(Start {}).await.unwrap();
    t.work().await;
    assert_eq!(shown(&carol, "2026-01-01", "2026-02-01").await.len(), 1, "who joined later");
    asha.call(ShareCalendar { id: c.id, everybody: false, with: vec![] }).await.unwrap();
    assert_eq!((shown(&bob, "2026-01-01", "2026-02-01").await.len(), shown(&carol, "2026-01-01", "2026-02-01").await.len(), shown(&asha, "2026-01-01", "2026-02-01").await.len()), (0, 0, 1));

    // Whoever leaves the workspace loses those of others, and keeps the own ones.
    asha.call(ShareCalendar { id: c.id, everybody: false, with: vec![user("bob")] }).await.unwrap();
    let own = calendar(&bob, "Bobs", "bob").await;
    save(&bob, event(own.id, "Private", "2026-01-06 09:00"), Which::All).await.unwrap();
    let owner = t.k.workspace().members().await.unwrap()[0].user;
    t.k.workspace().remove_member(owner, user("bob")).await.unwrap();
    t.work().await;
    bob.call(Start {}).await.unwrap();
    assert_eq!(shown(&bob, "2026-01-01", "2026-02-01").await, ["Private 01-06 09:00"], "who came back");
    bob.call(DeleteCalendar { id: own.id }).await.unwrap();

    // It takes everything with it.
    asha.call(DeleteCalendar { id: c.id }).await.unwrap();
    refused(asha.call(GetEvent { id: e.id }).await, gone);
    t.work().await;
    assert_eq!((t.count("engage__event").await, t.count("engage__calendar_member").await), (0, 0));
}

const JANUARY: (&str, &str) = ("2026-01-01", "2026-02-01");
fn daily(c: Id<CalendarRow>, count: u32) -> EventRow {
    EventRow { repeats: Some(format!("FREQ=DAILY;COUNT={count}")), ..event(c, "Chess", "2026-01-05 09:00") }
}

#[tokio::test]
async fn one_day_of_a_series() {
    let t = T::start().await;
    let asha = t.asha();
    let c = calendar(&asha, "C", "asha").await;
    let s = save(&asha, daily(c.id, 5), Which::All).await.unwrap();
    assert_eq!((s.over_at, s.repeats.as_deref()), (at("2026-01-09 10:00"), Some("FREQ=DAILY;COUNT=5")));
    let only = |d: &str| Which::OnlyThis { starts_at: at(d) };

    // Changed, and once more: it is one row with an id that follows from the series.
    let moved = EventRow { title: "Moved".into(), starts_at: at("2026-01-06 15:00"), ends_at: at("2026-01-06 16:00"), ..s.clone() };
    let one = save(&asha, moved.clone(), only("2026-01-06 09:00")).await.unwrap();
    assert_eq!((one.id, one.series_id, one.instead_of, &one.repeats), (EventRow::occurrence_id(s.id, at("2026-01-06 09:00")), Some(s.id), Some(at("2026-01-06 09:00")), &None));
    assert_eq!(shown(&asha, JANUARY.0, JANUARY.1).await, ["Chess 01-05 09:00", "Moved 01-06 15:00", "Chess 01-07 09:00", "Chess 01-08 09:00", "Chess 01-09 09:00"]);
    let two = save(&asha, EventRow { title: "Again".into(), ..one.clone() }, Which::All).await.unwrap();
    assert_eq!((two.id, two.instead_of), (one.id, one.instead_of));
    let two = save(&asha, EventRow { title: "Third".into(), ..moved }, only("2026-01-06 09:00")).await.unwrap();
    assert_eq!((two.id, t.count("engage__event").await), (one.id, 2));
    // Moved far away, it is missing on its old day, although the row is not of that week.
    save(&asha, EventRow { starts_at: at("2026-03-01 09:00"), ends_at: at("2026-03-01 10:00"), ..two.clone() }, Which::All).await.unwrap();
    assert_eq!(shown(&asha, "2026-01-06", "2026-01-08").await, ["Chess 01-07 09:00"]);
    assert_eq!(shown(&asha, "2026-02-28", "2026-03-02").await, ["Third 03-01 09:00"]);

    // Left out: one that was changed, and one that was not.
    delete(&asha, one.id, Which::All).await.unwrap();
    delete(&asha, s.id, only("2026-01-07 09:00")).await.unwrap();
    assert_eq!(shown(&asha, JANUARY.0, "2026-04-01").await, ["Chess 01-05 09:00", "Chess 01-08 09:00", "Chess 01-09 09:00"]);
    refused(delete(&asha, s.id, only("2026-01-07 09:00")).await, "engage.invalid");
    refused(save(&asha, s.clone(), only("2026-01-07 10:00")).await, "engage.invalid");
    // The end of the last one that is left.
    delete(&asha, s.id, only("2026-01-09 09:00")).await.unwrap();
    assert_eq!(asha.call(GetEvent { id: s.id }).await.unwrap().over_at, at("2026-01-08 10:00"));
    delete(&asha, s.id, Which::All).await.unwrap();
    assert_eq!(t.count("engage__event").await, 0);
}

#[tokio::test]
async fn all_from_here() {
    let t = T::start().await;
    let asha = t.asha();
    let c = calendar(&asha, "C", "asha").await;
    let s = save(&asha, daily(c.id, 6), Which::All).await.unwrap();
    let only = |d: &str| Which::OnlyThis { starts_at: at(d) };
    let from = |d: &str| Which::FromHere { starts_at: at(d) };
    save(&asha, EventRow { title: "Early".into(), ..event(c.id, "", "2026-01-06 08:00") }, Which::All).await.unwrap();
    save(&asha, EventRow { title: "Special".into(), starts_at: at("2026-01-09 09:00"), ends_at: at("2026-01-09 10:00"), ..s.clone() }, only("2026-01-09 09:00")).await.unwrap();
    delete(&asha, s.id, only("2026-01-10 09:00")).await.unwrap();
    // One hour later, from the third on. What was changed or left out goes with it.
    let s = asha.call(GetEvent { id: s.id }).await.unwrap();
    let later = save(&asha, EventRow { title: "Late".into(), starts_at: at("2026-01-07 10:00"), ends_at: at("2026-01-07 11:00"), ..s.clone() }, from("2026-01-07 09:00")).await.unwrap();
    assert!(later.id != s.id && later.uid != s.uid);
    assert_eq!(shown(&asha, "2026-01-01", "2026-02-01").await, ["Chess 01-05 09:00", "Early 01-06 08:00", "Chess 01-06 09:00", "Late 01-07 10:00", "Late 01-08 10:00", "Special 01-09 10:00"]);
    assert_eq!(later.repeats.as_deref(), Some("FREQ=DAILY;COUNT=4"));

    // The end of a series.
    delete(&asha, later.id, from("2026-01-08 10:00")).await.unwrap();
    assert_eq!(shown(&asha, "2026-01-07", "2026-02-01").await, ["Late 01-07 10:00"]);
    // From the first one on: all of them.
    delete(&asha, s.id, from("2026-01-05 09:00")).await.unwrap();
    assert_eq!(shown(&asha, "2026-01-01", "2026-02-01").await, ["Early 01-06 08:00", "Late 01-07 10:00"]);
    // The day it begins with was changed before: that one belongs to the new series too.
    let d = calendar(&asha, "D", "asha").await;
    let s = save(&asha, daily(d.id, 3), Which::All).await.unwrap();
    save(&asha, EventRow { title: "First".into(), starts_at: at("2026-01-06 09:00"), ends_at: at("2026-01-06 10:00"), ..s.clone() }, only("2026-01-06 09:00")).await.unwrap();
    let later = save(&asha, EventRow { title: "Late".into(), starts_at: at("2026-01-06 09:00"), ends_at: at("2026-01-06 10:00"), ..s.clone() }, from("2026-01-06 09:00")).await.unwrap();
    assert_eq!(t.get("SELECT series_id FROM engage__event WHERE title = 'First'").await, later.id.to_string());
    asha.call(DeleteCalendar { id: d.id }).await.unwrap();
    t.work().await;

    let whole = save(&asha, daily(c.id, 3), Which::All).await.unwrap();
    let same = save(&asha, EventRow { title: "New".into(), ..whole.clone() }, from("2026-01-05 09:00")).await.unwrap();
    assert_eq!((same.id, same.title.as_str()), (whole.id, "New"));
}

#[tokio::test]
async fn all_of_a_series_and_the_clocks() {
    let t = T::start().await;
    let asha = t.asha();
    let c = calendar(&asha, "C", "asha").await;
    // 9 o'clock in Berlin, over the change to summer time on 29 March.
    let s = save(&asha, EventRow { repeats: Some("freq=weekly;count=4".into()), ..event(c.id, "Yoga", "2026-03-19 08:00") }, Which::All).await.unwrap();
    let spring = ("2026-03-01", "2026-05-01");
    assert_eq!(shown(&asha, spring.0, spring.1).await, ["Yoga 03-19 08:00", "Yoga 03-26 08:00", "Yoga 04-02 07:00", "Yoga 04-09 07:00"]);
    let only = |d: &str| Which::OnlyThis { starts_at: at(d) };
    delete(&asha, s.id, only("2026-04-02 07:00")).await.unwrap();
    let one = EventRow { title: "Outside".into(), starts_at: at("2026-04-09 07:00"), ends_at: at("2026-04-09 08:00"), ..s.clone() };
    save(&asha, one, only("2026-04-09 07:00")).await.unwrap();
    // All of them two hours later, there. The day that is left out and the one that is changed move with them.
    let now = asha.call(GetEvent { id: s.id }).await.unwrap();
    let all = save(&asha, EventRow { starts_at: now.starts_at + 2 * HOUR, ends_at: now.ends_at + 2 * HOUR, ..now.clone() }, Which::All).await.unwrap();
    assert_eq!(all.skipped.0, [at("2026-04-02 09:00")]);
    assert_eq!(shown(&asha, spring.0, spring.1).await, ["Yoga 03-19 10:00", "Yoga 03-26 10:00", "Outside 04-09 09:00"]);
    // Another time zone, with the same clock. New York changed its clocks on 8 March already.
    let there = save(&asha, EventRow { time_zone: "America/New_York".into(), starts_at: at("2026-03-19 15:00"), ends_at: at("2026-03-19 16:00"), ..all.clone() }, Which::All).await.unwrap();
    assert_eq!(shown(&asha, spring.0, spring.1).await, ["Yoga 03-19 15:00", "Yoga 03-26 15:00", "Outside 04-09 15:00"]);
    // A rule without these days: they are gone.
    save(&asha, EventRow { repeats: Some("FREQ=DAILY;COUNT=2".into()), ..there.clone() }, Which::All).await.unwrap();
    assert_eq!((shown(&asha, spring.0, spring.1).await, t.count("engage__event").await), (vec!["Yoga 03-19 15:00".to_string(), "Yoga 03-20 15:00".into()], 1));

    // Whole days are the same in all zones.
    let days = EventRow { all_day: true, starts_at: at("2026-03-28 00:00"), ends_at: at("2026-03-30 00:00"), repeats: Some("FREQ=MONTHLY".into()), ..event(c.id, "Trip", "2026-03-28 00:00") };
    let d = save(&asha, days.clone(), Which::All).await.unwrap();
    assert_eq!((d.time_zone.as_str(), d.over_at > at("2300-01-01 00:00")), ("UTC", true));
    assert_eq!(shown(&asha, "2026-04-29", "2026-05-30").await, ["Trip 04-28 00:00", "Trip 05-28 00:00"], "it began before");
    refused(save(&asha, EventRow { starts_at: at("2026-03-28 01:00"), ..days }, Which::All).await, "engage.invalid");
    refused(asha.call(ListEvents { from: 0, until: 401 * DAY, calendars: vec![] }).await, "engage.invalid");
    refused(asha.call(ListEvents { from: 5, until: 5, calendars: vec![] }).await, "engage.invalid");
}

#[tokio::test]
async fn to_another_calendar() {
    let t = T::start().await;
    let asha = t.asha();
    let (a, b) = (calendar(&asha, "A", "asha").await, calendar(&asha, "B", "asha").await);
    let s = save(&asha, daily(a.id, 3), Which::All).await.unwrap();
    save(&asha, EventRow { title: "Special".into(), starts_at: at("2026-01-06 09:00"), ends_at: at("2026-01-06 10:00"), ..s.clone() }, Which::OnlyThis { starts_at: at("2026-01-06 09:00") }).await.unwrap();
    save(&asha, EventRow { calendar_id: b.id, ..s.clone() }, Which::All).await.unwrap();
    let of = |c: Id<CalendarRow>| ListEvents { from: at("2026-01-01"), until: at("2026-02-01"), calendars: vec![c] };
    assert_eq!((asha.call(of(a.id)).await.unwrap().len(), asha.call(of(b.id)).await.unwrap().iter().map(|o| o.event.title.clone()).collect::<Vec<_>>().join(" ")), (0, "Chess Special Chess".into()));
    asha.call(DeleteCalendar { id: a.id }).await.unwrap();
    t.work().await;
    assert_eq!(t.count("engage__event").await, 2);
}

#[tokio::test]
async fn an_app_that_was_offline() {
    let t = T::start().await;
    let asha = t.asha();
    let mut phone = t.k.device::<engage_api::Contract>("asha").await;
    phone.sync().await;
    // A calendar with its first event, made without a connection.
    let c = new_calendar("asha", "Phone");
    let work = t.k.space("work").await;
    phone.insert(&c, &[work]);
    phone.insert(&CalendarMemberRow { calendar_id: c.id, user_id: user("asha"), color: None, shown: true, reminders: Json(vec![10]) }, &[]);
    let s = EventRow { uid: "u1@phone".into(), ..daily(c.id, 5) };
    phone.insert(&s, &[]);
    let day = at("2026-01-06 09:00");
    let one = EventRow { id: EventRow::occurrence_id(s.id, day), title: "Moved".into(), series_id: Some(s.id), instead_of: Some(day), starts_at: day + HOUR, ends_at: day + 2 * HOUR, repeats: None, ..s.clone() };
    phone.insert(&one, &[]);
    let r = phone.sync().await;
    assert!(r.refused.is_empty(), "{:?}", r.refused);
    // The server fills in what the app does not know.
    assert_eq!(shown(&asha, "2026-01-05", "2026-01-07").await, ["Chess 01-05 09:00", "Moved 01-06 10:00"]);
    phone.sync().await;
    assert_eq!(phone.get(&format!("SELECT over_at FROM engage__event WHERE id = '{}'", s.id)), at("2026-01-09 10:00").to_string());

    // The whole series later, and the changed day away: both follow as with the methods.
    phone.run(&format!("UPDATE engage__event SET starts_at = starts_at + {HOUR}, ends_at = ends_at + {HOUR} WHERE id = '{}'", s.id));
    assert!(phone.sync().await.refused.is_empty());
    phone.sync().await;
    assert_eq!(shown(&asha, "2026-01-05", "2026-01-07").await, ["Chess 01-05 10:00", "Moved 01-06 10:00"]);
    phone.run("DELETE FROM engage__event WHERE title = 'Moved'");
    assert!(phone.sync().await.refused.is_empty());
    assert_eq!(shown(&asha, "2026-01-05", "2026-01-08").await, ["Chess 01-05 10:00", "Chess 01-07 10:00"]);

    // What an app must not do.
    let mut no = async |sql: String| {
        phone.sync().await;
        phone.run(&sql);
        let r = phone.sync().await.refused;
        assert!(!r.is_empty() && !phone.has_unsent(), "{sql}");
        r[0].code.clone()
    };
    let wrong = "engage.invalid";
    for sql in [
        "UPDATE engage__event SET ends_at = starts_at - 1", "UPDATE engage__event SET repeats = 'FREQ=NEVER'", "UPDATE engage__event SET state = 'x'", "UPDATE engage__event SET time_zone = 'Mars'", "UPDATE engage__event SET uid = ''",
        "UPDATE engage__event SET starts_at = 0 - 90000000000000", "UPDATE engage__event SET link = 'a b'", "UPDATE engage__event SET guests = '[{\"person\":{\"name\":\"\",\"address\":\"nobody\"},\"answer\":\"Yes\",\"optional\":false}]'",
        "UPDATE engage__event SET reminders = '[50000]'", "UPDATE engage__event SET series_id = id, instead_of = 1", "UPDATE engage__event SET all_day = 1", "UPDATE engage__calendar SET time_zone = 'Mars'", "UPDATE engage__calendar SET color = 'red'",
        "UPDATE engage__calendar_member SET reminders = '[1,1,1,1,1,1,1,1,1,1,1]'",
    ] {
        assert_eq!(no(sql.into()).await, wrong, "{sql}");
    }
    for sql in ["UPDATE engage__calendar SET from_link = 1", "UPDATE engage__calendar SET read_only = 1", "UPDATE engage__calendar SET problem = 'x'"] {
        assert_eq!(no(sql.into()).await, "engage.server_only", "{sql}");
    }
    // An occurrence with a made-up id would be there twice.
    phone.insert(&EventRow { id: Id::new(), ..one.clone() }, &[]);
    assert_eq!(phone.sync().await.refused[0].code, wrong);
    // Into a calendar of somebody else, also with the id guessed.
    let theirs = calendar(&t.bob(), "Theirs", "bob").await;
    phone.insert(&EventRow { calendar_id: theirs.id, id: Id::new(), ..s.clone() }, &[]);
    assert!(!phone.sync().await.refused.is_empty());
    phone.insert(&CalendarMemberRow { calendar_id: theirs.id, user_id: user("asha"), color: None, shown: true, reminders: Json(vec![]) }, &[]);
    assert!(!phone.sync().await.refused.is_empty());
    assert_eq!((shown(&asha, "2026-01-05", "2026-01-06").await.len(), t.count(&format!("engage__calendar_member WHERE calendar_id = '{}'", theirs.id)).await), (1, 1));
    // The calendar goes offline, with everything.
    phone.run("DELETE FROM engage__calendar");
    phone.sync().await;
    t.work().await;
    assert_eq!(t.count("engage__event").await, 0);
}

#[tokio::test]
async fn reminders() {
    let t = T::start().await;
    let (asha, bob) = (t.asha(), t.bob());
    let zone = |z: &str| PreferenceRow {
        id: Id::new(), owner_id: user("asha"), default_account: None, default_calendar: None, undo_seconds: 10, time_zone: z.into(), week_starts: "monday".into(), swipe_left: String::new(), swipe_right: String::new(),
    };
    let c = calendar(&asha, "C", "asha").await;
    bob.call(Start {}).await.unwrap();
    asha.call(ShareCalendar { id: c.id, everybody: false, with: vec![user("bob")] }).await.unwrap();
    asha.call(ViewCalendar { view: CalendarMemberRow { calendar_id: c.id, user_id: user("asha"), color: None, shown: true, reminders: Json(vec![10, 30]) } }).await.unwrap();
    t.work().await;
    let start = now() + 20 * MINUTE;
    let soon = |title: &str, minutes: i64| EventRow { starts_at: start + minutes * MINUTE, ends_at: start + (minutes + 60) * MINUTE, ..event(c.id, title, "2026-01-05 09:00") };
    let usual = save(&asha, soon("Usual", 0), Which::All).await.unwrap();
    let own = save(&asha, EventRow { reminders: Json(Some(vec![19])), ..soon("Own", 0) }, Which::All).await.unwrap();
    save(&asha, EventRow { reminders: Json(Some(vec![])), ..soon("Quiet", 0) }, Which::All).await.unwrap();
    save(&asha, EventRow { state: "cancelled".into(), ..soon("Cancelled", 0) }, Which::All).await.unwrap();
    let list = async |who: &Caller<'_>, after: i64| who.call(ListReminders { after }).await.unwrap().into_iter().map(|r| format!("{} {}", r.event.title, (r.starts_at - r.at) / MINUTE)).collect::<Vec<_>>();
    assert_eq!(list(&asha, now() - HOUR).await, ["Usual 30"], "it was due before it was made");
    assert_eq!(list(&asha, now()).await, Vec::<String>::new());
    // Time passes in the rows instead of the clock.
    let pass = async |m: i64| t.sql(&format!("UPDATE engage__event SET starts_at = starts_at - {ms}, ends_at = ends_at - {ms}, over_at = over_at - {ms}", ms = m * MINUTE)).await;
    t.later(MINUTE).await;
    let told = async || t.k.emitted::<EventSoon>().await.into_iter().map(|e| e.event).collect::<Vec<_>>();
    let before = told().await.len();
    pass(2).await;
    t.later(2 * MINUTE).await;
    assert_eq!(told().await[before..], [own.id], "once, although two people have the calendar");
    pass(9).await;
    t.later(9 * MINUTE).await;
    assert_eq!(told().await[before..], [own.id, usual.id]);
    t.later(MINUTE).await;
    assert_eq!(told().await.len(), before + 2, "not again");
    // Each one's browsers hear of what they have themselves.
    let pushed: Vec<_> = t.k.kernel().pushed().into_iter().map(|p| (p.user, p.body)).collect();
    let titles = |u: UserId| pushed.iter().filter(|p| p.0 == u).map(|p| p.1["title"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert!(titles(user("asha")).ends_with(&["Own".into(), "Usual".into()]) && titles(user("bob")) == ["Own"], "{pushed:?}");
    let last = &pushed.last().unwrap().1;
    assert!(last["event"] == usual.id.to_string() && last["body"].as_str().unwrap().ends_with("(UTC)") && last["workspace"].is_string() && last["day"].as_str().unwrap().starts_with("20"), "{last}");
    // Bob has no reminders of his own, but the event does. Hidden calendars are quiet.
    assert_eq!((list(&asha, 0).await, list(&bob, 0).await), (vec!["Usual 30".into(), "Own 19".into(), "Usual 10".into()], vec!["Own 19".to_string()]));
    bob.call(ViewCalendar { view: CalendarMemberRow { calendar_id: c.id, user_id: user("bob"), color: None, shown: false, reminders: Json(vec![10]) } }).await.unwrap();
    assert_eq!(list(&bob, 0).await, Vec::<String>::new());
    // Who lost the calendar after the reminder was planned gets none.
    let bobs = || t.k.kernel().pushed().into_iter().filter(|p| p.user == user("bob")).count();
    let again = format!("UPDATE _kernel_job SET state = 0 WHERE name = 'engage.remind' AND payload LIKE '%{}%'", user("bob"));
    let had = bobs();
    t.sql(&again).await;
    t.work().await;
    assert_eq!(bobs(), had + 1, "planned again");
    asha.call(ShareCalendar { id: c.id, everybody: false, with: vec![] }).await.unwrap();
    t.sql(&again).await;
    t.work().await;
    assert_eq!(bobs(), had + 1);
    // Nor does one hear of what one has said no to.
    let me = crate::address("asha");
    t.account(&asha, &me).await;
    let asked = save(&asha, EventRow { guests: Json(vec![guest(&me)]), ..soon("Asked", 0) }, Which::All).await.unwrap();
    assert!(list(&asha, 0).await.contains(&"Asked 30".to_string()));
    t.sql(&format!("UPDATE engage__event SET guests = replace(guests, '\"Waiting\"', '\"No\"') WHERE title = '{}'", asked.title)).await;
    assert!(!list(&asha, 0).await.iter().any(|r| r.starts_with("Asked")));

    // Whole days begin where the user is. Midnight in Kiritimati is 14 hours earlier than in UTC.
    let day = (now() / DAY) * DAY;
    let whole = EventRow { all_day: true, starts_at: day, ends_at: day + DAY, reminders: Json(Some(vec![0])), ..event(c.id, "Day", "2026-01-05 00:00") };
    save(&asha, whole, Which::All).await.unwrap();
    asha.call(SavePreference { preference: zone("Pacific/Kiritimati") }).await.unwrap();
    let at = asha.call(ListReminders { after: 0 }).await.unwrap().into_iter().find(|r| r.event.title == "Day").map(|r| r.at);
    assert_eq!(at, Some(day - 14 * HOUR).filter(|a| *a > now() - DAY));
    refused(asha.call(SavePreference { preference: PreferenceRow { default_calendar: Some(Id::new()), ..zone("UTC") } }).await, "engage.invalid");
}
