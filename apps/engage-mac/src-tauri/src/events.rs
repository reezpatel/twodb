//! Tells of events that begin soon.
use crate::{Note, blocking, short};
use engage_client::{Engage, api::{ListReminders, PreferenceRow, Reminder}};
use engage_core::{calendar, rules::events::to_calendar};
use std::collections::HashSet;
use twodb_contract::{Error, Request, Result, Row};

const MINUTE: i64 = 60_000;
/// The clocks of this device and the server may differ, and an event can arrive late.
const BACK: i64 = 10 * MINUTE;

#[derive(Default)]
pub struct Soon {
    /// The last time it was asked, or 0.
    asked: i64,
    told: HashSet<(String, i64, i64)>,
}
impl Soon {
    pub async fn look(&mut self, e: &Engage, now: i64) -> Vec<Note> {
        let after = if self.asked == 0 { now } else { self.asked } - BACK;
        let read = async {
            let params = serde_json::to_value(ListReminders { after }).map_err(Error::internal)?;
            let all: Vec<Reminder> = serde_json::from_value(e.call_json_in(ListReminders::NAME, params, &[]).await?).map_err(Error::internal)?;
            let w = e.workspace().clone();
            let zone = blocking(move || w.read(|r| r.first(PreferenceRow::query().filter(PreferenceRow::OWNER_ID.eq(r.user()))))).await?.map(|p| p.time_zone);
            Ok::<_, Error>((all, zone.unwrap_or_else(|| "UTC".into())))
        };
        // Without an answer it is asked again soon, from the same time on.
        let Ok((all, zone)): Result<_> = read.await else { return vec![] };
        self.take(all, &zone, now)
    }
    fn take(&mut self, all: Vec<Reminder>, zone: &str, now: i64) -> Vec<Note> {
        let key = |r: &Reminder| (r.event.id.to_string(), r.starts_at, r.at);
        // What was due before the app was started is not news. An event that is over is none either.
        let over = |r: &Reminder| r.starts_at + (r.event.ends_at - r.event.starts_at).max(15 * MINUTE) <= now;
        let notes = all.iter().filter(|r| self.asked > 0 && !self.told.contains(&key(r)) && (r.event.all_day || !over(r))).map(|r| note(r, zone)).collect();
        self.told = all.iter().map(key).collect();
        self.asked = now;
        notes
    }
}
/// The same words as in the reminders of the website.
fn note(r: &Reminder, zone: &str) -> Note {
    let ends_at = r.starts_at + (r.event.ends_at - r.event.starts_at);
    let when = calendar::when(&calendar::Event { starts_at: r.starts_at, ends_at, time_zone: zone.into(), ..to_calendar(&r.event) });
    let title = short(&r.event.title, 120);
    let place = short(&r.event.location, 120);
    (if title.is_empty() { "Without a title".into() } else { title }, if place.is_empty() { when } else { format!("{when}\n{place}") })
}

#[cfg(test)]
mod tests {
    use super::*;
    use engage_client::api::EventRow;
    use serde_json::json;
    use twodb_contract::Id;

    /// 26 Dec 2026, 09:00 in UTC.
    const NINE: i64 = 1_798_275_600_000;
    /// An hour long, told 10 minutes before. `of` days later it is repeated.
    fn reminder(id: Id<EventRow>, starts_at: i64, of: i64, all_day: bool) -> Reminder {
        let first = starts_at - of * 1440 * MINUTE;
        let event = json!({
            "id": id, "calendar_id": id.to_string(), "uid": "x", "title": "Stand-up", "description": "", "location": "", "link": null, "all_day": all_day, "starts_at": first, "ends_at": first + 60 * MINUTE,
            "time_zone": "UTC", "repeats": null, "skipped": [], "over_at": first, "series_id": null, "instead_of": null, "state": "confirmed", "busy": true, "organizer": null, "guests": [], "reminders": null, "edited_at": 0
        });
        serde_json::from_value(json!({ "event": event, "starts_at": starts_at, "at": starts_at - 10 * MINUTE })).unwrap()
    }
    #[test]
    fn what_is_told() {
        let (a, b) = (Id::new(), Id::new());
        let at = NINE - 9 * MINUTE;
        let mut s = Soon::default();
        assert_eq!(s.take(vec![reminder(a, NINE, 0, false)], "UTC", at), [], "it was due before the app was started");
        assert_eq!(s.take(vec![reminder(a, NINE, 0, false), reminder(b, NINE, 0, false)], "UTC", at + 1).len(), 1);
        assert_eq!(s.take(vec![reminder(a, NINE, 0, false), reminder(b, NINE, 0, false)], "UTC", at + 2), []);
        // The same event on the next day is another one.
        assert_eq!(s.take(vec![reminder(a, NINE + 1440 * MINUTE, 1, false)], "UTC", at + 1440 * MINUTE).len(), 1);
    }
    #[test]
    fn not_when_it_is_over() {
        for (late, all_day, told) in [(59, false, 1), (60, false, 0), (300, true, 1)] {
            let mut s = Soon::default();
            s.take(vec![], "UTC", NINE - 1);
            assert_eq!(s.take(vec![reminder(Id::new(), NINE, 0, all_day)], "UTC", NINE + late * MINUTE).len(), told, "{late} minutes late");
        }
    }
    #[test]
    fn the_words() {
        let words = |of, zone| note(&reminder(Id::new(), NINE, of, false), zone).1;
        assert!(words(0, "UTC").contains("09:00") && words(0, "UTC").contains("10:00"), "{}", words(0, "UTC"));
        assert!(words(0, "Asia/Kolkata").contains("14:30"), "where the user is: {}", words(0, "Asia/Kolkata"));
        assert_eq!(words(7, "UTC"), words(0, "UTC"), "the day it is about, not the first one");
    }
}
