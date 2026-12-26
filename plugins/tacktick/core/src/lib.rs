#![doc = include_str!("../README.md")]
pub mod boards;
pub mod checks;
pub mod find;
pub mod habit;
pub mod habits;
pub mod info;
pub mod lists;
pub mod notices;
pub mod place;
pub mod quick;
pub mod reminders;
pub mod repeat;
pub mod store;
pub mod tickets;

pub use twodb_order as order;

use chrono::{DateTime, Datelike, Days, Months, NaiveDate, NaiveTime, Utc, Weekday};
use chrono_tz::Tz;
use std::{borrow::Cow, time::SystemTime};
use store::Rows;
use tacktick_api::*;
use twodb_contract::prelude::*;

const DAY: i64 = 24 * 60 * 60_000;

/// From the least to the most.
pub const PRIORITIES: [&str; 4] = ["low", "medium", "high", "urgent"];
pub const SIZES: [&str; 6] = ["xs", "s", "m", "l", "xl", "xxl"];
/// What a status can mean.
pub const KINDS: [&str; 5] = ["backlog", "todo", "doing", "done", "cancelled"];
pub const FIELD_KINDS: [&str; 6] = ["text", "number", "day", "choice", "checkbox", "link"];

pub fn now() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
pub fn error(code: &'static str, message: impl Into<Cow<'static, str>>) -> Error {
    Error::new(code, message)
}
pub fn invalid(why: impl Into<Cow<'static, str>>) -> Error {
    error("tacktick.invalid", why)
}
/// For something that was given by its id.
pub fn gone() -> Error {
    error("tacktick.not_found", "It does not exist any more.")
}
/// The codes of the framework mean the same as ours.
pub(crate) fn ours(e: Error) -> Error {
    if e.code == "not_found" { gone() } else { e }
}
/// For messages: what somebody typed can be long.
pub(crate) fn short(text: &str) -> String {
    text.chars().take(100).collect()
}

pub fn preference_id(user: UserId) -> Id<PreferenceRow> {
    Id::derived("tacktick.preference", &user.to_string())
}
/// The settings of this user.
pub fn preference<S: Rows>(s: &S, user: UserId) -> Result<Option<PreferenceRow>> {
    let mut p = s.get(&preference_id(user))?;
    if S::ON_DEVICE && let Some(PreferenceRow { default_board: board @ Some(_), .. }) = &mut p && board.map(|b| s.get::<BoardRow>(&b)).transpose()?.flatten().is_none() {
        *board = None;
    }
    Ok(p)
}
/// Which time it is where the user is. Without a setting, in UTC.
pub fn local_time(p: Option<&PreferenceRow>) -> DateTime<Tz> {
    Utc::now().with_timezone(&p.and_then(|p| p.time_zone.parse().ok()).unwrap_or(Tz::UTC))
}
pub fn today_of(s: &impl Rows, user: UserId) -> Result<NaiveDate> {
    Ok(local_time(s.get(&preference_id(user))?.as_ref()).date_naive())
}
pub(crate) fn read_day(text: &str) -> Result<NaiveDate> {
    day(text).ok_or_else(|| invalid(format!("\"{}\" is no day. One looks like 2026-12-31.", short(text))))
}

/// How many rows a page has.
fn page(count: u32) -> u32 {
    if count == 0 { 100 } else { count.min(500) }
}
/// A place in a list that is sorted by time.
fn token(at: i64, id: impl std::fmt::Display) -> String {
    format!("{at}.{id}")
}
fn wrong_after() -> Error {
    invalid("`after` is not from the last reply.")
}
fn read_token<T>(text: &str) -> Result<(i64, Id<T>)> {
    let (at, id) = text.split_once('.').ok_or_else(wrong_after)?;
    Ok((at.parse().map_err(|_| wrong_after())?, id.parse().map_err(|_| wrong_after())?))
}

/// Reads a day such as `2026-12-31`, and only in this form, as days are compared as text.
pub fn day(text: &str) -> Option<NaiveDate> {
    let d = NaiveDate::parse_from_str(text, "%Y-%m-%d").ok()?;
    ((1900..=9999).contains(&d.year()) && d.to_string() == text).then_some(d)
}
/// Whether this is a time such as `07:30`.
pub fn is_time(text: &str) -> bool {
    NaiveTime::parse_from_str(text, "%H:%M").is_ok_and(|t| t.format("%H:%M").to_string() == text)
}

pub(crate) fn plus(d: NaiveDate, days: u64) -> Option<NaiveDate> {
    d.checked_add_days(Days::new(days)).filter(|d| d.year() <= 9999)
}
pub(crate) fn monday(d: NaiveDate) -> NaiveDate {
    d.week(Weekday::Mon).first_day()
}
/// This day of the month, or its last one if the month is shorter.
pub(crate) fn in_month(first: NaiveDate, day: u32) -> NaiveDate {
    let last = last_of_month(first);
    first.with_day(day.clamp(1, last.day())).unwrap_or(last)
}
pub(crate) fn last_of_month(d: NaiveDate) -> NaiveDate {
    let first = d.with_day(1).unwrap_or(d);
    first.checked_add_months(Months::new(1)).and_then(|n| n.pred_opt()).unwrap_or(d)
}

/// The first and last due day of a smart list. Without a first one, also everything before. `None` for lists that
/// do not depend on the day.
pub fn due_days(list: &str, today: NaiveDate, week_starts: Weekday) -> Option<(Option<NaiveDate>, NaiveDate)> {
    match list {
        "today" => Some((None, today)),
        "tomorrow" => plus(today, 1).map(|t| (Some(t), t)),
        "week" => Some((Some(today.week(week_starts).first_day()), today.week(week_starts).last_day())),
        "month" => Some((today.with_day(1), last_of_month(today))),
        _ => None,
    }
}

/// The ids of the people who are mentioned in a text as `@01MAJ6C0R1KRBVVA1EQY6RVA61`, each once.
pub fn mentions(text: &str) -> Vec<&str> {
    let mut found = vec![];
    for (at, _) in text.match_indices('@') {
        let rest = &text[at + 1..];
        let end = rest.find(|c: char| !c.is_ascii_alphanumeric()).unwrap_or(rest.len());
        // `me@01..` is an address.
        let begins = !text[..at].chars().next_back().is_some_and(|c| c.is_alphanumeric());
        if end == 26 && begins && !found.contains(&&rest[..end]) {
            found.push(&rest[..end]);
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn days_and_times_have_one_form() {
        assert!(day("2026-12-31").is_some() && day("2028-02-29").is_some());
        for wrong in ["2026-02-29", "2026-1-5", "26-01-05", "2026-01-05 ", "+2026-01-05", "0001-01-01", "", "today"] {
            assert!(day(wrong).is_none(), "{wrong}");
        }
        assert!(is_time("07:30") && is_time("00:00") && is_time("23:59"));
        for wrong in ["7:30", "24:00", "07:60", "07:30:00", ""] {
            assert!(!is_time(wrong), "{wrong}");
        }
    }
    #[test]
    fn smart_lists() {
        let show = |list, today, starts| due_days(list, day(today).unwrap(), starts).map(|(a, b)| format!("{}..{b}", a.map_or(String::new(), |a| a.to_string())));
        assert_eq!(show("today", "2026-01-14", Weekday::Mon).unwrap(), "..2026-01-14");
        assert_eq!(show("tomorrow", "2026-12-31", Weekday::Mon).unwrap(), "2027-01-01..2027-01-01");
        assert_eq!(show("week", "2026-01-14", Weekday::Mon).unwrap(), "2026-01-12..2026-01-18");
        assert_eq!(show("week", "2026-01-18", Weekday::Mon).unwrap(), "2026-01-12..2026-01-18");
        assert_eq!(show("week", "2026-01-18", Weekday::Sun).unwrap(), "2026-01-18..2026-01-24");
        assert_eq!(show("month", "2028-02-10", Weekday::Mon).unwrap(), "2028-02-01..2028-02-29");
        assert_eq!(show("month", "2026-12-31", Weekday::Mon).unwrap(), "2026-12-01..2026-12-31");
        assert_eq!(show("open", "2026-12-31", Weekday::Mon), None);
    }
    #[test]
    fn who_is_mentioned() {
        let (a, b) = ("01MAJ6C0R1KRBVVA1EQY6RVA61", "01MAJ6C0R1KRBVVA1EQY6RVA62");
        assert_eq!(mentions(&format!("@{a}, look: (@{b}) @{a}")), [a, b]);
        assert_eq!(mentions(&format!("me@{a} @{a}x @asha @ é@{b}")), Vec::<&str>::new());
        assert_eq!(mentions(&format!("é @{a}é")), [a]);
    }
}
