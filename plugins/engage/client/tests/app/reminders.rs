//! What a phone tells its user at a certain time.
use crate::common::*;
use engage_api::*;

const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;

#[tokio::test(flavor = "multi_thread")]
async fn the_next_reminders() {
    let s = start().await;
    let ben = s.member("Ben Cho").await;
    let (home, work) = (s.space("Home").await, s.space("Work").await);
    let d = Device::new(&s, &s.asha).await;
    d.workspace().select_spaces(&[home]).unwrap();
    s.net.set(Mode::Off);
    let (mine, elsewhere) = (calendar(s.asha.id, "Mine"), calendar(s.asha.id, "Work"));
    d.save_calendar(SaveCalendar { calendar: mine.clone() }).await.unwrap();
    d.call_json_in("engage.calendar.save", serde_json::json!({ "calendar": elsewhere }), &[work]).await.unwrap();
    let usual = |c: &CalendarRow, minutes: Vec<u32>, shown| ViewCalendar { view: CalendarMemberRow { calendar_id: c.id, user_id: s.asha.id, color: None, shown, reminders: Json_(minutes) } };
    d.view_calendar(usual(&mine, vec![10], true)).await.unwrap();
    d.view_calendar(usual(&elsewhere, vec![5], true)).await.unwrap();
    // Midnight UTC in some days.
    let day = now() - now().rem_euclid(DAY) + 10 * DAY;
    let save = async |e: EventRow| d.save_event(SaveEvent { event: e, which: Which::All, tell_guests: false }).await.unwrap();
    let own = |m: Vec<u32>| Json_(Some(m));
    save(event(mine.id, "Usual", day + 9 * HOUR)).await;
    save(EventRow { reminders: own(vec![60, 0, 60]), ..event(mine.id, "Two", day + 12 * HOUR) }).await;
    save(EventRow { reminders: own(vec![]), ..event(mine.id, "None", day + 12 * HOUR) }).await;
    save(EventRow { state: "cancelled".into(), ..event(mine.id, "Off", day + 12 * HOUR) }).await;
    save(event(elsewhere.id, "At work", day + 13 * HOUR)).await;
    save(EventRow { all_day: true, starts_at: day + DAY, ends_at: day + 2 * DAY, reminders: own(vec![0]), ..event(mine.id, "Whole day", 0) }).await;
    let next = |after: i64, count: usize, zone: &str| -> Vec<String> {
        d.reminders(after, count, zone).unwrap().iter().map(|r| format!("{} {} {}", (r.at - day) / MINUTE, r.event.title, (r.starts_at - day) / HOUR)).collect()
    };
    // In all spaces, whatever is selected. The day begins at midnight where the user is.
    assert_eq!(next(day, 9, "UTC"), ["530 Usual 9", "660 Two 12", "720 Two 12", "775 At work 13", "1440 Whole day 24"]);
    assert_eq!(next(day, 9, "Asia/Kolkata")[4], "1110 Whole day 24");
    assert_eq!((next(day, 2, "UTC").len(), next(day, 0, "UTC").len()), (2, 0));
    // One that was just told does not come again.
    assert_eq!(next(day + 530 * MINUTE, 1, "UTC"), ["660 Two 12"]);
    assert_eq!(next(day + 530 * MINUTE - 1, 1, "UTC"), ["530 Usual 9"]);
    // The settings of the user beat the zone of the device.
    d.save_preference(SavePreference { preference: PreferenceRow { time_zone: "Asia/Kolkata".into(), ..preference(s.asha.id) } }).await.unwrap();
    assert_eq!(next(day, 9, "UTC")[4], "1110 Whole day 24");
    // A hidden calendar does not remind.
    d.view_calendar(usual(&elsewhere, vec![5], false)).await.unwrap();
    assert!(!next(day, 9, "UTC").iter().any(|r| r.contains("At work")));

    // Each day of a series, but not those that are left out, and one at another time.
    let series = save(EventRow { repeats: Some("FREQ=DAILY".into()), uid: "s1".into(), ..event(mine.id, "Run", day + 2 * DAY + 6 * HOUR) }).await;
    let at = |n: i64| series.starts_at + n * DAY;
    d.delete_event(DeleteEvent { id: series.id, which: Which::OnlyThis { starts_at: at(1) }, tell_guests: false }).await.unwrap();
    let late = EventRow { starts_at: at(2) + HOUR, ends_at: at(2) + 2 * HOUR, title: "Late run".into(), ..series.clone() };
    d.save_event(SaveEvent { event: late, which: Which::OnlyThis { starts_at: at(2) }, tell_guests: false }).await.unwrap();
    let run = |n: i64| format!("{} Run {}", (at(n) - day) / MINUTE - 10, (at(n) - day) / HOUR);
    let late = format!("{} Late run {}", (at(2) - day) / MINUTE + 50, (at(2) - day) / HOUR + 1);
    assert_eq!(next(day + 2 * DAY, 3, "UTC"), [run(0), late.clone(), run(3)]);
    // It looks 60 days ahead.
    assert_eq!(next(day + 2 * DAY, 999, "UTC").len(), 60 - 1);

    // The same after the server has it, and on another device. Another user hears nothing.
    s.net.set(Mode::Works);
    d.sync().await;
    assert_eq!(d.refused().unwrap(), []);
    assert_eq!(next(day + 2 * DAY, 3, "UTC"), [run(0), late, run(3)]);
    let other = Device::new(&s, &s.asha).await;
    assert_eq!(other.reminders(day, 999, "UTC").unwrap(), d.reminders(day, 999, "UTC").unwrap());
    let bens = Device::new(&s, &ben).await;
    assert_eq!(bens.reminders(day, 9, "UTC").unwrap(), []);
    // Until Asha shares it, without her reminders.
    d.share_calendar(ShareCalendar { id: mine.id, everybody: false, with: vec![ben.id] }).await.unwrap();
    d.sync().await;
    bens.sync().await;
    assert_eq!(bens.reminders(day, 9, "UTC").unwrap().iter().map(|r| &*r.event.title).collect::<Vec<_>>(), ["Two", "Two", "Whole day"]);
}
