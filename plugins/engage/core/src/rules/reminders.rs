//! What to remind of, and when.
use super::{DAY, MINUTE, addresses_of, calendars::EARLIEST, events::{between, declined, occurrences}, now, preference_id, store::Rows};
use crate::calendar::local_start;
use engage_api::*;
use std::collections::BTreeSet;
use twodb_contract::prelude::*;

/// Nobody wants to hear of what is over.
pub const LATE: i64 = DAY;
/// Whole days begin at another time in each time zone.
const ZONES: i64 = 15 * 60 * MINUTE;
/// How far [`next`] looks ahead.
const AHEAD: i64 = 60 * DAY;

/// What one user sees between two times.
pub struct Seen {
    rows: Vec<EventRow>,
    views: Vec<CalendarMemberRow>,
    zone: String,
    mine: Vec<String>,
}
pub fn seen(s: &impl Rows, user: UserId, from: i64, until: i64) -> Result<Seen> {
    let views: Vec<_> = s.all(CalendarMemberRow::query().filter(CalendarMemberRow::USER_ID.eq(user)))?.into_iter().filter(|v| v.shown).collect();
    let calendars: Vec<_> = views.iter().map(|v| v.calendar_id).collect();
    let rows = between(s, &calendars, from - ZONES, until + i64::from(EARLIEST) * MINUTE + ZONES)?;
    let zone = s.get(&preference_id(user))?.map_or("UTC".into(), |p: PreferenceRow| p.time_zone);
    Ok(Seen { rows, views, zone, mine: addresses_of(s, user)? })
}
/// What is due after `from`, up to and with `until`. The earliest first.
pub fn due(s: &Seen, from: i64, until: i64) -> Vec<Reminder> {
    let mut all = vec![];
    // An event that has begun is still reminded of if its time was in this window.
    for (i, starts_at, _) in occurrences(&s.rows, from - ZONES, until + i64::from(EARLIEST) * MINUTE + ZONES) {
        let e = &s.rows[i];
        if e.state == "cancelled" || declined(e, &s.mine) {
            continue;
        }
        let begins = if e.all_day { local_start(starts_at, &s.zone) } else { starts_at };
        let usual = s.views.iter().find(|v| v.calendar_id == e.calendar_id).map(|v| &v.reminders.0);
        let minutes: BTreeSet<u32> = e.reminders.0.as_ref().or(usual).into_iter().flatten().copied().collect();
        for m in minutes {
            let at = begins - i64::from(m) * MINUTE;
            if at > from && at <= until {
                all.push(Reminder { event: e.clone(), starts_at, at });
            }
        }
    }
    all.sort_by_key(|r| (r.at, r.starts_at, r.event.id));
    all
}
/// The time that [`ListReminders`] asks for.
pub fn window(r: &ListReminders) -> (i64, i64) {
    let until = now();
    (r.after.clamp(until - LATE, until), until)
}
pub fn list(s: &impl Rows, r: ListReminders) -> Result<Vec<Reminder>> {
    let (from, until) = window(&r);
    Ok(due(&seen(s, s.user()?, from, until)?, from, until))
}
/// The next ones after this moment, as if nothing changes until then. `zone` is for a user without settings.
pub fn next(s: &impl Rows, after: i64, count: usize, zone: &str) -> Result<Vec<Reminder>> {
    let (user, until) = (s.user()?, after.saturating_add(AHEAD));
    let mut seen = seen(s, user, after, until)?;
    if s.get::<PreferenceRow>(&preference_id(user))?.is_none() {
        seen.zone = zone.into();
    }
    let mut all = due(&seen, after, until);
    all.truncate(count);
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::{super::events::tests::event, *};

    #[test]
    fn windows_meet_without_a_gap() {
        let e = EventRow { reminders: Json(Some(vec![10])), ..event() };
        let at = e.starts_at - 10 * MINUTE;
        let s = Seen { rows: vec![e], views: vec![], zone: "UTC".into(), mine: vec![] };
        assert_eq!((due(&s, at - MINUTE, at).len(), due(&s, at, at + MINUTE).len(), due(&s, at - MINUTE, at - 1).len()), (1, 0, 0));
    }
}
