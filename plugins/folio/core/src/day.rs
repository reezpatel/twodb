//! Days and times. A day has no time zone, a time is a moment.
use crate::invalid;
use chrono::{DateTime, Datelike, Days, Months, NaiveDate, NaiveDateTime, NaiveTime, TimeDelta, TimeZone, Utc};
use chrono_tz::Tz;
use twodb_contract::prelude::*;

pub const PERIODS: [&str; 4] = ["day", "week", "month", "year"];

/// The first and the last day that a cell can have.
fn first() -> NaiveDate {
    NaiveDate::from_ymd_opt(1, 1, 1).unwrap_or_default()
}
fn last() -> NaiveDate {
    NaiveDate::from_ymd_opt(9999, 12, 31).unwrap_or_default()
}

/// Where the user is: the day, and the time zone if the caller knows it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Today {
    pub day: NaiveDate,
    pub zone: Tz,
}
impl Today {
    /// `2026-12-31`, or `2026-12-31 Asia/Kolkata`. Without a zone, times count as UTC.
    pub fn new(text: &str) -> Result<Today> {
        let (day, zone) = text.split_once(' ').unwrap_or((text, "UTC"));
        match (parse(day), zone.parse()) {
            (Some(day), Ok(zone)) => Ok(Today { day, zone }),
            _ => Err(invalid("\"today\" is a day like 2026-12-31, and may be followed by a time zone like Asia/Kolkata.")),
        }
    }
    /// So many days after today.
    pub fn plus(&self, days: i32) -> NaiveDate {
        self.day.checked_add_signed(TimeDelta::days(days.into())).unwrap_or(if days < 0 { first() } else { last() }).clamp(first(), last())
    }
}

/// Only `2026-12-31`, and only if there is such a day.
pub fn parse(text: &str) -> Option<NaiveDate> {
    let d = NaiveDate::parse_from_str(text, "%Y-%m-%d").ok()?;
    (text == show(d) && (first()..=last()).contains(&d)).then_some(d)
}
pub fn show(day: NaiveDate) -> String {
    day.format("%Y-%m-%d").to_string()
}

/// The moment at which a day begins.
pub fn start(day: NaiveDate, zone: Tz) -> i64 {
    let mut t = day.and_time(NaiveTime::MIN);
    // If clocks are put forward at midnight, the day begins later. Samoa once left out a whole day.
    for _ in 0..=48 {
        if let Some(t) = zone.from_local_datetime(&t).earliest() {
            return t.timestamp_millis();
        }
        t += TimeDelta::minutes(30);
    }
    t.and_utc().timestamp_millis()
}
/// Times of the years 1 to 9999.
pub fn is_time(ms: i64) -> bool {
    (start(first(), Tz::UTC)..start(last(), Tz::UTC) + crate::DAY).contains(&ms)
}
/// The day of a moment.
pub fn of(ms: i64, zone: Tz) -> Option<NaiveDate> {
    let day = DateTime::<Utc>::from_timestamp_millis(ms)?.with_timezone(&zone).date_naive();
    Some(day.clamp(first(), last()))
}

/// The period with this day in it: its first day, and the first day after it. Weeks begin on Monday.
pub fn period(day: NaiveDate, by: &str) -> (NaiveDate, NaiveDate) {
    let (from, to) = match by {
        "week" => {
            let monday = day - Days::new(day.weekday().num_days_from_monday().into());
            (monday, monday + Days::new(7))
        }
        "month" => {
            let from = day.with_day(1).unwrap_or(day);
            (from, from + Months::new(1))
        }
        "year" => {
            let from = NaiveDate::from_ymd_opt(day.year(), 1, 1).unwrap_or(day);
            (from, from + Months::new(12))
        }
        _ => (day, day + Days::new(1)),
    };
    (from, to)
}

/// `2026-12-31 14:30 UTC`. Seconds only if there are some.
pub fn show_time(ms: i64) -> String {
    let Some(t) = DateTime::<Utc>::from_timestamp_millis(ms) else { return String::new() };
    let format = if ms % 1000 != 0 { "%Y-%m-%d %H:%M:%S%.3f UTC" } else if ms % 60_000 != 0 { "%Y-%m-%d %H:%M:%S UTC" } else { "%Y-%m-%d %H:%M UTC" };
    t.format(format).to_string()
}
/// `2026-12-31`, `2026-12-31 14:30` or `2026-12-31T14:30:05.123`, and behind it nothing, `Z`, `UTC` or `+05:30`. Without a zone it is UTC.
pub fn parse_time(text: &str) -> Option<i64> {
    if let Some(day) = parse(text) {
        return Some(start(day, Tz::UTC));
    }
    let (day, rest) = (text.get(..10)?, text.get(10..)?);
    parse(day)?;
    let time = rest.strip_prefix(' ').or(rest.strip_prefix('T'))?;
    let (time, minutes) = if let Some(t) = time.strip_suffix(" UTC").or(time.strip_suffix('Z')) {
        (t, 0)
    } else if let Some(at) = time.rfind(['+', '-']) {
        let (h, m) = time[at + 1..].split_once(':')?;
        let two = |t: &str| t.parse::<i64>().ok().filter(|_| t.len() == 2 && t.bytes().all(|c| c.is_ascii_digit()));
        let (h, m) = (two(h).filter(|h| *h < 15)?, two(m).filter(|m| *m < 60)?);
        (&time[..at], if time.as_bytes()[at] == b'+' { h * 60 + m } else { -h * 60 - m })
    } else {
        (time, 0)
    };
    if !time.bytes().all(|c| c.is_ascii_digit() || c == b':' || c == b'.') {
        return None;
    }
    let format = match time.len() {
        5 => "%H:%M",
        8 => "%H:%M:%S",
        10..=12 => "%H:%M:%S%.f",
        _ => return None,
    };
    let time = NaiveTime::parse_from_str(time, format).ok()?;
    let ms = NaiveDateTime::new(parse(day)?, time).and_utc().timestamp_millis() - minutes * crate::MINUTE;
    is_time(ms).then_some(ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn days() {
        for good in ["2026-12-31", "2024-02-29", "0001-01-01", "9999-12-31"] { assert_eq!(parse(good).map(show).as_deref(), Some(good)); }
        for bad in ["", "2026-02-29", "2026-1-2", "2026-13-01", "26-01-01", "+2026-01-01", "0000-01-01", "10000-01-01", " 2026-01-01", "2026-01-01 ", "03/04/2026"] { assert_eq!(parse(bad), None, "{bad}"); }
    }

    #[test]
    fn where_the_user_is() {
        let t = Today::new("2026-03-29 Europe/Berlin").unwrap();
        // This day has 23 hours.
        assert_eq!(start(t.plus(1), t.zone) - start(t.day, t.zone), 23 * 60 * crate::MINUTE);
        let ms = parse_time("2026-03-28 23:30 UTC").unwrap();
        assert_eq!((of(ms, t.zone).map(show), of(ms, Tz::UTC).map(show)), (Some("2026-03-29".into()), Some("2026-03-28".into())));
        assert_eq!((show(t.plus(-90)), show(t.plus(i32::MAX)), show(t.plus(i32::MIN))), ("2025-12-29".into(), "9999-12-31".into(), "0001-01-01".into()));
        // In Beirut the clocks go forward at midnight. In Samoa there was no 30 December 2011.
        let beirut: Tz = "Asia/Beirut".parse().unwrap();
        assert_eq!(show_time(start(parse("2024-03-31").unwrap(), beirut)), "2024-03-30 22:00 UTC");
        let apia: Tz = "Pacific/Apia".parse().unwrap();
        assert_eq!(start(parse("2011-12-30").unwrap(), apia), start(parse("2011-12-31").unwrap(), apia));
        for bad in ["", "today", "2026-12-31 Mars", "2026-12-31  UTC", "2026-12-32"] { assert!(Today::new(bad).is_err(), "{bad}"); }
    }

    #[test]
    fn periods() {
        let p = |day: &str, by| { let (a, b) = period(parse(day).unwrap(), by); (show(a), show(b)) };
        let of = |a: &str, b: &str| (a.to_string(), b.to_string());
        assert_eq!(p("2026-12-31", "week"), of("2026-12-28", "2027-01-04"));
        assert_eq!(p("2026-12-28", "week"), of("2026-12-28", "2027-01-04"));
        assert_eq!(p("2026-12-27", "week"), of("2026-12-21", "2026-12-28"));
        assert_eq!(p("2024-02-29", "month"), of("2024-02-01", "2024-03-01"));
        assert_eq!(p("2024-02-29", "year"), of("2024-01-01", "2025-01-01"));
        assert_eq!(p("2024-02-29", "day"), of("2024-02-29", "2024-03-01"));
    }

    #[test]
    fn times() {
        let utc = |t| parse_time(t).map(show_time);
        for same in ["2026-12-31 14:30 UTC", "2026-12-31 14:30:05 UTC", "2026-12-31 14:30:05.120 UTC", "0001-01-01 00:00 UTC", "9999-12-31 23:59 UTC"] { assert_eq!(utc(same).as_deref(), Some(same)); }
        for (text, wanted) in [("2026-12-31", "2026-12-31 00:00 UTC"), ("2026-12-31T14:30", "2026-12-31 14:30 UTC"), ("2026-12-31T14:30:00Z", "2026-12-31 14:30 UTC"), ("2026-12-31 01:30+05:30", "2026-12-30 20:00 UTC"), ("2026-12-31T14:30:05.123-01:00", "2026-12-31 15:30:05.123 UTC")] {
            assert_eq!(utc(text).as_deref(), Some(wanted), "{text}");
        }
        for bad in ["", "2026-12-31 ", "2026-12-31 25:00", "2026-12-31 14", "2026-12-31 14:30 CET", "2026-12-31 14:30+5", "2026-12-31 14:30+ab:cd", "2026-12-31é14:30", "2026-02-30 14:30", "14:30", "2026-12-31 14:30:61", "0001-01-01 00:00+01:00", "31.12.2026 14:30"] {
            assert_eq!(utc(bad), None, "{bad}");
        }
    }
}

