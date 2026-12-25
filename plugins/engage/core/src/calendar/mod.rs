//! Events that repeat, invitations and calendar files.
mod read;
mod rule;
mod write;
mod zone;

pub use read::{Calendar, Invitation, Method, NotACalendar, invitation, read};
pub use rule::RuleError;
pub use write::{Head, day, reply, sequence, when, write};
pub use zone::{day_start, local_start, zone};

use crate::mail::Person;
use rule::{Budget, Rule, Series, Until};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// `over_at` of what never ends: the end of the year 9999.
pub const FOREVER: i64 = 253_402_300_799_000;
/// Of one event in one question. Twice as many as there are hours in 400 days.
const MAX_TIMES: usize = 20_000;

/// The same fields as `EventRow`. Times are milliseconds since 1970.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Event {
    pub id: String,
    pub calendar_id: String,
    pub uid: String,
    pub title: String,
    pub description: String,
    pub location: String,
    pub link: Option<String>,
    /// Then the times are midnight UTC of the first day, and of the day after the last one.
    pub all_day: bool,
    pub starts_at: i64,
    pub ends_at: i64,
    pub time_zone: String,
    /// RRULE without its name. See [`check_rule`].
    pub repeats: Option<String>,
    pub skipped: Vec<i64>,
    pub over_at: i64,
    /// The event this one is a changed occurrence of, and when it should have started. With a time at
    /// which the series has nothing, it is an additional occurrence.
    pub series_id: Option<String>,
    pub instead_of: Option<i64>,
    /// confirmed, tentative, cancelled
    pub state: String,
    pub busy: bool,
    pub organizer: Option<Person>,
    pub guests: Vec<Guest>,
    /// Minutes before.
    pub reminders: Option<Vec<u32>>,
    pub edited_at: i64,
}
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Guest {
    pub person: Person,
    pub answer: Answer,
    pub optional: bool,
}
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum Answer {
    #[default]
    Waiting,
    Yes,
    No,
    Maybe,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Occurrence<'a> {
    pub event: &'a Event,
    pub starts_at: i64,
    pub ends_at: i64,
    /// Names this occurrence in its series, also if it was moved.
    pub original: i64,
}

/// Checks a rule and gives it back in its usual form.
pub fn check_rule(rule: &str) -> Result<String, RuleError> {
    Rule::parse(rule).map(|r| r.to_string())
}

impl Event {
    fn duration(&self) -> i64 {
        self.ends_at.saturating_sub(self.starts_at).max(0)
    }
    /// A rule that cannot be understood is the same as none.
    fn series(&self) -> Option<Series> {
        let rule = Rule::parse(self.repeats.as_deref()?).ok()?;
        let tz = if self.all_day { chrono_tz::UTC } else { zone::or_utc(&self.time_zone) };
        Series::new(rule, self.starts_at, tz)
    }
}

/// All that happens between two times, the earliest first. An event that began before and is not over is
/// part of it. `events` has to contain the changed occurrences (`series_id`) of each series, also those that
/// were moved to another time.
pub fn occurrences(events: &[Event], from: i64, until: i64) -> Vec<Occurrence<'_>> {
    let mut changed: HashMap<&str, HashSet<i64>> = HashMap::new();
    for e in events {
        if let (Some(series), Some(at)) = (&e.series_id, e.instead_of) {
            changed.entry(series).or_default().insert(at);
        }
    }
    let mut all = 50_000_000;
    let mut out = vec![];
    for event in events {
        if event.series_id.is_some() && event.state == "cancelled" {
            continue;
        }
        let duration = event.duration();
        let inside = |start: i64| start < until && (start.saturating_add(duration) > from || start >= from);
        let mut add = |start: i64, original: i64| out.push(Occurrence { event, starts_at: start, ends_at: start.saturating_add(duration), original });
        let changed = changed.get(event.id.as_str()).filter(|_| event.series_id.is_none());
        let gone = |start: i64| event.skipped.contains(&start) || changed.is_some_and(|c| c.contains(&start));
        match event.series().filter(|_| event.series_id.is_none()) {
            Some(series) => {
                // One absurd rule does not hide the other events. A normal one needs about as many as there are days.
                let mut budget = Budget(all.clamp(3000, 500_000));
                let before = budget.0;
                let mut n = 0;
                series.each(from.saturating_sub(duration), until, &mut budget, |start| {
                    if inside(start) && !gone(start) {
                        add(start, start);
                        n += 1;
                    }
                    n < MAX_TIMES
                });
                all = all.saturating_sub(before - budget.0);
            }
            None if inside(event.starts_at) && !gone(event.starts_at) => add(event.starts_at, event.instead_of.unwrap_or(event.starts_at)),
            None => {}
        }
    }
    out.sort_by_key(|o| (o.starts_at, o.ends_at));
    out
}

/// For the column `over_at`: when the last occurrence ends, or [`FOREVER`], also if it takes too long to find
/// out. Changed ones have their own.
pub fn over_at(event: &Event) -> i64 {
    over_at_within(event, &mut Budget(1_000_000))
}
fn over_at_within(event: &Event, budget: &mut Budget) -> i64 {
    let end = match event.series().filter(|_| event.series_id.is_none()) {
        Some(s) => s.last(&event.skipped, budget).map_or(FOREVER, |last| last.saturating_add(event.duration())),
        None => event.ends_at.max(event.starts_at),
    };
    end.min(FOREVER)
}

/// For "all from here": the event until before `at`, and a new one from `at` on, without `id` and with a new
/// `uid`. `at` is [`Occurrence::original`]. `None` if nothing is before it, or if it is not in the series.
///
/// Changed occurrences with `instead_of >= at` belong to the new event: give them its `id` and `uid`.
pub fn split(event: &Event, at: i64) -> Option<(Event, Event)> {
    let series = event.series()?;
    let index = series.index(at, &mut Budget(5_000_000)).filter(|i| *i > 0)?;
    let (mut before, mut after) = (event.clone(), event.clone());

    let mut rule = series.rule().clone();
    rule.count = None;
    let end = at - 1000;
    rule.until = Some(if event.all_day { Until::Day(zone::wall(end, chrono_tz::UTC)?.date()) } else { Until::Instant(end) });
    before.repeats = Some(rule.to_string());
    before.skipped.retain(|s| *s < at);

    let mut rule = series.rule().clone();
    rule.count = rule.count.map(|c| c - index as u32);
    // At a change of the clocks this one may start at another hour than all the others.
    series.keep_time(&mut rule, at);
    after.repeats = (rule.count != Some(1)).then(|| rule.to_string());
    after.starts_at = at;
    after.ends_at = at.saturating_add(event.duration());
    after.skipped.retain(|s| *s >= at);
    after.id = String::new();
    after.uid = new_uid();

    before.over_at = over_at(&before);
    after.over_at = over_at(&after);
    Some((before, after))
}

/// Whether the series has something at this time, also if that is left out.
pub fn is_in_series(event: &Event, at: i64) -> bool {
    event.series().is_some_and(|s| s.index(at, &mut Budget(5_000_000)).is_some())
}
/// Where one occurrence is after all of them were changed, e.g. to another hour. `at` is [`Occurrence::original`].
/// `None` if the new series has nothing there.
pub fn moved(old: &Event, new: &Event, at: i64) -> Option<i64> {
    let zone = |e: &Event| if e.all_day { chrono_tz::UTC } else { zone::or_utc(&e.time_zone) };
    if !is_in_series(old, at) {
        return None;
    }
    let by = zone::wall(new.starts_at, zone(new))? - zone::wall(old.starts_at, zone(old))?;
    let to = zone::instant(zone::wall(at, zone(old))?.checked_add_signed(by)?, zone(new));
    is_in_series(new, to).then_some(to)
}

/// For an event made here.
pub fn new_uid() -> String {
    crate::mail::new_header_id("").replace("@localhost", "@engage.twodb")
}
