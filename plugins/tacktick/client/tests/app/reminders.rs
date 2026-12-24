//! What a phone tells its user at a certain time.
use crate::common::*;
use tacktick_api::*;
use tacktick_client::{About, Reminder, Tz};

fn at(text: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(text).unwrap().timestamp_millis()
}
fn show(all: Vec<Reminder>) -> Vec<String> {
    let kind = |r: &Reminder| match r.about { About::Ticket(_) => "ticket", About::Habit(_) => "habit", About::Morning(_) => "morning" };
    all.iter().map(|r| format!("{} {} {}", chrono::DateTime::from_timestamp_millis(r.at).unwrap().format("%m-%d %H:%M"), kind(r), r.text)).collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn the_next_reminders() {
    let s = start().await;
    let ben = s.member("Ben Cho").await;
    let home = s.space("Home").await;
    let old = s.board(home, "OLD").await;
    s.board(home, "AA").await;
    let d = Device::new(&s, &s.asha).await;
    let timed = |board: &str, title: &str, day: &str, time: Option<&str>| CreateTicket { values: Values { due_on: Some(day.into()), due_time: time.map(Into::into), ..Default::default() }, ..create(board, title) };
    let add = |t: CreateTicket| d.create_ticket(t);
    d.workspace().select_spaces(&[home]).unwrap();
    s.net.set(Mode::Off);
    add(timed("AA", "Call", "2030-03-01", Some("17:30"))).await.unwrap();
    add(timed("AA", "No time", "2030-03-02", None)).await.unwrap();
    add(timed("AA", "Too late", "2030-03-01", Some("09:00"))).await.unwrap();
    let mut of_ben = timed("AA", "Of Ben", "2030-03-01", Some("18:00"));
    of_ben.values.assignee = Some("Ben Cho".into());
    add(of_ben).await.unwrap();
    let mut done = timed("AA", "Done", "2030-03-01", Some("18:00"));
    done.values.status = Some("Done".into());
    add(done).await.unwrap();
    add(timed("OLD", "Archived board", "2030-03-01", Some("18:00"))).await.unwrap();
    s.net.set(Mode::Works);
    d.save_board(SaveBoard { board: BoardRow { archived: true, ..old.board } }).await.unwrap();
    let archived = add(timed("AA", "Archived", "2030-03-01", Some("18:00"))).await.unwrap().ticket.id;
    d.change_tickets(ChangeTickets { archived: Some(true), ..change(&archived.to_string(), Values::default()) }).await.unwrap();
    let from = at("2030-03-01T04:30:00Z");
    let next = |n: usize, zone: &str| show(d.reminders(from, n, zone.parse::<Tz>().unwrap()).unwrap());
    // Without settings, the zone of the device counts: it is 10:00 there.
    assert_eq!(next(9, "Asia/Kolkata"), ["03-01 12:00 ticket Call"]);
    assert_eq!(next(9, "UTC"), ["03-01 09:00 ticket Too late", "03-01 17:30 ticket Call"]);

    // With settings, theirs.
    let mut p = PreferenceRow { time_zone: "Asia/Kolkata".into(), morning: Some("08:00".into()), ..preference(s.asha.id) };
    d.save_preference(SavePreference { preference: p.clone() }).await.unwrap();
    let morning = "1 due today, 2 overdue: No time, Too late, Call";
    assert_eq!(next(3, "UTC"), ["03-01 12:00 ticket Call".to_string(), format!("03-02 02:30 morning {morning}"), "03-03 02:30 morning 3 overdue: No time, Too late, Call".into()]);
    p.morning = None;
    d.save_preference(SavePreference { preference: p }).await.unwrap();

    let run = HabitRow { remind_at: Some("07:00".into()), schedule: Json_(Schedule::Weekdays { days: vec![5, 6] }), starts_on: "2030-02-01".into(), ..habit(s.asha.id, "Run") };
    d.save_habit(SaveHabit { habit: run.clone() }).await.unwrap();
    let read = HabitRow { remind_at: Some("21:00".into()), starts_on: "2030-02-01".into(), ..habit(s.asha.id, "Read") };
    d.save_habit(SaveHabit { habit: read.clone() }).await.unwrap();
    d.save_habit(SaveHabit { habit: habit(s.asha.id, "No reminder") }).await.unwrap();
    // The 1st of March 2030 is a Friday, and 7:00 is over.
    assert_eq!(next(5, "UTC"), ["03-01 12:00 ticket Call", "03-01 15:30 habit Read", "03-02 01:30 habit Run", "03-02 15:30 habit Read", "03-03 15:30 habit Read"]);
    d.save_habit(SaveHabit { habit: HabitRow { archived: true, ..read } }).await.unwrap();
    assert_eq!(next(4, "UTC")[1..], ["03-02 01:30 habit Run", "03-08 01:30 habit Run", "03-09 01:30 habit Run"]);
    assert_eq!(d.reminders(from, 0, Tz::UTC).unwrap(), []);

    // The other user has their own, and Ben gets his ticket.
    d.sync().await;
    let bens = Device::new(&s, &ben).await;
    assert_eq!(show(bens.reminders(from, 9, Tz::UTC).unwrap()), ["03-01 18:00 ticket Of Ben"]);
    // The clock goes from 2:00 to 3:00 there.
    let ny: Tz = "America/New_York".parse().unwrap();
    bens.create_ticket(timed("AA", "At night", "2030-03-10", Some("02:30"))).await.unwrap();
    assert_eq!(show(bens.reminders(at("2030-03-09T12:00:00Z"), 9, ny).unwrap()), ["03-10 07:30 ticket At night"]);
}

/// A habit that was done today does not remind any more.
#[tokio::test(flavor = "multi_thread")]
async fn a_habit_that_is_done() {
    let s = start().await;
    let home = s.space("Home").await;
    let d = Device::new(&s, &s.asha).await;
    d.workspace().select_spaces(&[home]).unwrap();
    let today = chrono::Utc::now().date_naive();
    let read = HabitRow { remind_at: Some("21:00".into()), target: 2, ..habit(s.asha.id, "Read") };
    d.save_habit(SaveHabit { habit: read.clone() }).await.unwrap();
    let midnight = today.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp_millis();
    let first = || (d.reminders(midnight, 1, Tz::UTC).unwrap()[0].at - midnight) / 3_600_000;
    let check = || d.check_habit(CheckHabit { id: read.id, day: today.to_string(), undo: false });
    check().await.unwrap();
    assert_eq!(first(), 21, "once is not enough");
    check().await.unwrap();
    assert_eq!(first(), 24 + 21);
}

/// The text and the id are those of the notice that the server makes, so the user is not told twice.
#[tokio::test(flavor = "multi_thread")]
async fn the_morning_is_that_of_the_server() {
    let s = start().await;
    let home = s.space("Home").await;
    s.board(home, "AA").await;
    let d = Device::new(&s, &s.asha).await;
    let today = chrono::Utc::now().date_naive();
    for n in 0..5 {
        let due = (today - chrono::Duration::days(n / 2)).to_string();
        d.create_ticket(CreateTicket { values: Values { due_on: Some(due), ..Default::default() }, ..create("AA", &format!("t{n}")) }).await.unwrap();
    }
    d.save_preference(SavePreference { preference: PreferenceRow { morning: Some("00:00".into()), ..preference(s.asha.id) } }).await.unwrap();
    let midnight = today.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp_millis();
    let mine = d.reminders(midnight - 1, 1, Tz::UTC).unwrap().remove(0);
    d.sync().await;
    // A schedule counts from the time it was first seen.
    s.work().await;
    // As if they had this setting since yesterday.
    s.sql("DELETE FROM tacktick__told".into()).await;
    s.server.kernel().move_time(std::time::Duration::from_secs(301));
    s.work().await;
    d.sync().await;
    let notice = d.rows::<NoticeRow>().into_iter().find(|n| n.kind == "due").expect("no notice");
    assert_eq!((mine.about, mine.text, mine.at), (About::Morning(notice.id), notice.text, midnight));
}
