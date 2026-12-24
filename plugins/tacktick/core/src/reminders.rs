//! What a phone tells its user at a certain time, also without a network.
use crate::{DAY, day, habit::Habit, info::Closed, is_time, notices::{due, notice_id, theirs}, preference_id, store::Rows};
use chrono::{DateTime, Days, LocalResult, NaiveDate, NaiveTime, TimeDelta, TimeZone};
use chrono_tz::Tz;
use std::collections::{BTreeMap, HashMap};
use tacktick_api::*;
use twodb_contract::prelude::*;

/// Further ahead, the app asks again before.
const DAYS: u64 = 60;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum About {
    /// It is due now.
    Ticket(Id<TicketRow>),
    Habit(Id<HabitRow>),
    /// What is due on this day and before. The server makes a notice with this id for it, so show only one of them.
    Morning(Id<NoticeRow>),
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reminder {
    /// In milliseconds since 1970.
    pub at: i64,
    pub about: About,
    pub text: String,
}

/// The moment of this time on this day. If the clock is put forward over it, an hour later; if it is there twice, the first.
fn moment(zone: Tz, d: NaiveDate, time: &str) -> Option<i64> {
    let there = d.and_time(NaiveTime::parse_from_str(time, "%H:%M").ok()?);
    let at = match zone.from_local_datetime(&there) {
        LocalResult::Single(t) | LocalResult::Ambiguous(t, _) => t,
        LocalResult::None => zone.from_local_datetime(&(there + TimeDelta::hours(1))).earliest()?,
    };
    Some(at.timestamp_millis())
}

/// The next ones after this moment, in all spaces. As if nothing changes until then, so ask again after every change.
/// `zone` is that of the device, for a user without settings.
pub fn next(s: &impl Rows, after: i64, count: usize, zone: Tz) -> Result<Vec<Reminder>> {
    let user = s.user()?;
    let p = s.get::<PreferenceRow>(&preference_id(user))?;
    let zone = p.as_ref().and_then(|p| p.time_zone.parse().ok()).unwrap_or(zone);
    let Some(first) = DateTime::from_timestamp_millis(after).map(|t| t.with_timezone(&zone).date_naive()) else { return Ok(vec![]) };
    let days: Vec<_> = (0..DAYS).filter_map(|n| first.checked_add_days(Days::new(n))).collect();
    let mut all = vec![];

    let boards: Vec<_> = s.all(BoardRow::query().all_spaces().filter(BoardRow::ARCHIVED.eq(false)))?.into_iter().map(|b| b.id).collect();
    let timed = TicketRow::query().filter(TicketRow::BOARD_ID.is_in(boards)).filter(TicketRow::ARCHIVED.eq(false)).filter(Closed::of(s)?.filter(false));
    let timed = timed.filter(TicketRow::DUE_ON.ge(first.to_string())).filter(TicketRow::DUE_TIME.is_not_null()).filter(theirs(user));
    for t in s.all(timed)? {
        let at = t.due_on.as_deref().and_then(day).zip(t.due_time.as_deref()).and_then(|(d, time)| moment(zone, d, time));
        all.extend(at.map(|at| Reminder { at, about: About::Ticket(t.id), text: t.title }));
    }

    let habits: Vec<_> = s.all(HabitRow::query().all_spaces().filter(HabitRow::OWNER_ID.eq(user)).filter(HabitRow::ARCHIVED.eq(false)))?;
    let habits: Vec<_> = habits.into_iter().filter(|h| h.remind_at.as_deref().is_some_and(is_time)).collect();
    let mut checks: HashMap<_, BTreeMap<NaiveDate, i64>> = HashMap::new();
    for c in s.all(HabitCheckRow::query().filter(HabitCheckRow::HABIT_ID.is_in(habits.iter().map(|h| h.id))))? {
        if let Some(d) = day(&c.day) {
            *checks.entry(c.habit_id).or_default().entry(d).or_default() += 1;
        }
    }
    for h in habits {
        let (Some(starts_on), Some(time)) = (day(&h.starts_on), &h.remind_at) else { continue };
        let done = checks.remove(&h.id).unwrap_or_default();
        let habit = Habit { schedule: &h.schedule.0, target: h.target, starts_on };
        for d in days.iter().filter(|d| habit.streak(&done, **d).due_today) {
            all.extend(moment(zone, *d, time).map(|at| Reminder { at, about: About::Habit(h.id), text: h.name.clone() }));
        }
    }

    if let Some(time) = p.and_then(|p| p.morning) {
        // Texts take longer than the rest, so only for as many as may be needed.
        for d in days.iter().filter(|d| moment(zone, **d, &time).is_some_and(|at| at > after)).take(count) {
            let (at, today) = (moment(zone, *d, &time).unwrap_or(after + DAY), d.to_string());
            all.extend(due(s, user, &today)?.map(|text| Reminder { at, about: About::Morning(notice_id(user, "due", &today)), text }));
        }
    }
    all.retain(|r| r.at > after);
    all.sort_by(|a, b| (a.at, &a.text).cmp(&(b.at, &b.text)));
    all.truncate(count);
    Ok(all)
}
