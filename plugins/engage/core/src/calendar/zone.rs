//! Time zones and their many names, and the way from the clock on the wall to a moment and back.
use super::rule::{Budget, Rule, Series};
use chrono::{DateTime, Datelike, Duration, LocalResult, NaiveDate, NaiveDateTime, NaiveTime, Offset, TimeZone};
use chrono_tz::{TZ_VARIANTS, Tz};
use std::str::FromStr;

/// Milliseconds of the years from 1800 to 2300. Nothing else is a real event.
pub(super) const YEARS: std::ops::Range<i64> = -5_364_662_400_000..10_413_792_000_000;

/// The zone in the database of time zones. Also understands the names of Windows and Outlook, and `+05:30`.
pub fn zone(name: &str) -> Option<&'static str> {
    find(name).map(plain_name)
}
pub(super) fn find(name: &str) -> Option<Tz> {
    let name = name.trim().trim_matches('"');
    if name.is_empty() || name.len() > 200 {
        return None;
    }
    if let Some(tz) = Tz::from_str(name).ok().or_else(|| TZ_VARIANTS.iter().copied().find(|t| t.name().eq_ignore_ascii_case(name))) {
        return Some(tz);
    }
    if let Ok(calcard::common::timezone::Tz::Tz(tz)) = calcard::common::timezone::Tz::from_str(name) {
        return Some(tz);
    }
    offset(name).and_then(|seconds| like(&[Change { start: NaiveDateTime::MIN, offset: seconds, rule: None }], &mut Budget(1)))
}
pub(super) fn or_utc(name: &str) -> Tz {
    find(name).unwrap_or(chrono_tz::UTC)
}
/// Browsers and people know the new names.
pub(super) fn plain_name(tz: Tz) -> &'static str {
    match tz.name() {
        "Asia/Calcutta" => "Asia/Kolkata",
        "Asia/Katmandu" => "Asia/Kathmandu",
        "Asia/Rangoon" => "Asia/Yangon",
        "Asia/Saigon" => "Asia/Ho_Chi_Minh",
        "America/Buenos_Aires" => "America/Argentina/Buenos_Aires",
        "Europe/Kiev" => "Europe/Kyiv",
        "Etc/UTC" | "Etc/GMT" | "GMT" | "Zulu" | "UCT" => "UTC",
        name => name,
    }
}
/// `+0530`, `UTC+05:30`, `GMT-3`
fn offset(name: &str) -> Option<i32> {
    let upper = name.to_ascii_uppercase();
    let s = upper.trim_start_matches("UTC").trim_start_matches("GMT").trim();
    let (sign, s) = s.strip_prefix('+').map(|s| (1, s)).or_else(|| s.strip_prefix(['-', '−']).map(|s| (-1, s)))?;
    let digits = s.replace(':', "");
    if !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let (h, m): (i32, i32) = match digits.len() {
        1 | 2 => (digits.parse().ok()?, 0),
        3 | 4 => (digits[..digits.len() - 2].parse().ok()?, digits[digits.len() - 2..].parse().ok()?),
        _ => return None,
    };
    (h <= 14 && m < 60).then_some(sign * (h * 3600 + m * 60))
}

pub(super) fn wall(at: i64, tz: Tz) -> Option<NaiveDateTime> {
    YEARS.contains(&at).then(|| DateTime::from_timestamp_millis(at)).flatten().map(|t| t.with_timezone(&tz).naive_local())
}
/// A time that comes twice is the first one. One that is left out is as much later as the clock was moved.
pub(super) fn instant(wall: NaiveDateTime, tz: Tz) -> i64 {
    match tz.from_local_datetime(&wall) {
        LocalResult::Single(t) | LocalResult::Ambiguous(t, _) => t.timestamp_millis(),
        LocalResult::None => {
            let before = tz.offset_from_utc_datetime(&(wall - Duration::days(1))).fix().local_minus_utc();
            wall.and_utc().timestamp_millis() - i64::from(before) * 1000
        }
    }
}
/// When a day begins. In a few zones this is not always at midnight.
pub fn day_start(day: NaiveDate, zone: &str) -> Option<i64> {
    if !(1799..2301).contains(&day.year()) {
        return None;
    }
    let at = instant(day.and_time(NaiveTime::MIN), or_utc(zone));
    YEARS.contains(&at).then_some(at)
}

/// From when on a clock shows which time, as in `VTIMEZONE`.
pub(super) struct Change {
    pub start: NaiveDateTime,
    /// Seconds before UTC.
    pub offset: i32,
    pub rule: Option<Rule>,
}
/// These are looked at first, as people know them.
const COMMON: &[&str] = &[
    "UTC", "Europe/London", "Europe/Berlin", "Europe/Athens", "Europe/Moscow", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles",
    "America/Phoenix", "America/Halifax", "America/Sao_Paulo", "Asia/Kolkata", "Asia/Dubai", "Asia/Karachi", "Asia/Dhaka", "Asia/Bangkok", "Asia/Shanghai",
    "Asia/Tokyo", "Asia/Kathmandu", "Australia/Sydney", "Australia/Adelaide", "Pacific/Auckland", "Africa/Lagos", "Africa/Johannesburg",
];
/// A real zone in which the clocks show the same, for a zone that only its author knows.
pub(super) fn like(changes: &[Change], budget: &mut Budget) -> Option<Tz> {
    // Two years from now on, one time each week.
    let from = chrono::Utc::now().timestamp() / 86400 * 86400;
    let mut same = |tz: &Tz| {
        budget.0 > 0 && (0..104).all(|week| {
            let Some(utc) = DateTime::from_timestamp(from + week * 604_800, 0) else { return false };
            let offset = tz.offset_from_utc_datetime(&utc.naive_utc()).fix().local_minus_utc();
            offset_at(changes, utc.naive_utc() + Duration::seconds(offset.into()), budget) == Some(offset)
        })
    };
    COMMON.iter().filter_map(|n| Tz::from_str(n).ok()).find(&mut same).or_else(|| TZ_VARIANTS.iter().copied().find(&mut same))
}
fn offset_at(changes: &[Change], wall: NaiveDateTime, budget: &mut Budget) -> Option<i32> {
    let mut latest = |c: &Change| match &c.rule {
        None => (c.start <= wall).then_some(c.start.and_utc().timestamp_millis()),
        Some(rule) => {
            // Outlook begins in 1601, which is no date for us.
            let start = if c.start.year() < 1970 { c.start.with_year(1970)? } else { c.start }.and_utc().timestamp_millis();
            Series::new(rule.clone(), start, chrono_tz::UTC)?.last_until(wall.and_utc().timestamp_millis(), &[], budget)
        }
    };
    changes.iter().filter_map(|c| Some((latest(c)?, c.offset))).max_by_key(|(at, _)| *at).map(|(_, o)| o)
}
/// When a whole day begins for somebody in this zone. `day` is its midnight in UTC, as in an event.
pub fn local_start(day: i64, zone: &str) -> i64 {
    wall(day, chrono_tz::UTC).map_or(day, |w| instant(w, or_utc(zone)))
}
