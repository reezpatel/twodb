//! Days and times. A day has no time zone, a time is a moment.
use crate::invalid;
use chrono::{DateTime, Datelike, Days, Months, NaiveDate, NaiveDateTime, NaiveTime, TimeDelta, TimeZone, Utc};
use chrono_tz::Tz;
use twodb_contract::{Value, prelude::*};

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

//== For formulas
/// A day, or a moment with the zone in which its day is looked for.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum When {
    Day(NaiveDate),
    Time(i64, Tz),
}
/// For `dateadd` and `datebetween`, also with an `s` at the end. A day has no hours.
pub const UNITS: [&str; 6] = ["year", "month", "week", "day", "hour", "minute"];

impl When {
    /// A day is a text in SQL, and a time a whole number. None if it is empty.
    pub fn of(v: &Value, zone: &str) -> Result<Option<When>> {
        match v {
            Value::Null => Ok(None),
            Value::Text(t) => Ok(parse(t).map(When::Day)),
            Value::Integer(ms) => Ok(Some(When::Time(*ms, zone.parse().map_err(Error::internal)?)).filter(|_| is_time(*ms))),
            _ => Err(Error::internal(format!("{v:?} is no day"))),
        }
    }
    pub fn value(self) -> Value {
        match self {
            When::Day(d) => Value::Text(show(d)),
            When::Time(ms, _) => Value::Integer(ms),
        }
    }
    pub fn day(self) -> NaiveDate {
        match self {
            When::Day(d) => d,
            When::Time(ms, zone) => of(ms, zone).unwrap_or(first()),
        }
    }
    /// What a clock there shows. A day begins at midnight.
    fn clock(self) -> NaiveDateTime {
        match self {
            When::Day(d) => d.and_time(NaiveTime::MIN),
            When::Time(ms, zone) => DateTime::<Utc>::from_timestamp_millis(ms).unwrap_or_default().with_timezone(&zone).naive_local(),
        }
    }
    /// So many whole units later. The end of a month stays in the month: 31 January and a month is 28 February. A day later the clock
    /// shows the same, also if the day had 23 hours. None if this is before year 1 or after year 9999.
    pub fn plus(self, n: f64, unit: &str) -> Option<When> {
        let n = n.trunc();
        // Far more than fits, and still exact.
        if !(-1e12..=1e12).contains(&n) {
            return None;
        }
        let n = n as i64;
        if let (When::Time(ms, zone), "hour" | "minute") = (self, unit) {
            let ms = ms.checked_add(n.checked_mul(if unit == "hour" { 60 * crate::MINUTE } else { crate::MINUTE })?)?;
            return is_time(ms).then_some(When::Time(ms, zone));
        }
        let day = self.clock().date();
        let months = |n: i64| {
            let by = Months::new(u32::try_from(n.unsigned_abs()).ok()?);
            if n < 0 { day.checked_sub_months(by) } else { day.checked_add_months(by) }
        };
        let new = match unit {
            "year" => months(n.checked_mul(12)?)?,
            "month" => months(n)?,
            "week" => day.checked_add_signed(TimeDelta::try_days(n.checked_mul(7)?)?)?,
            "day" => day.checked_add_signed(TimeDelta::try_days(n)?)?,
            _ => return None,
        };
        if !(first()..=last()).contains(&new) {
            return None;
        }
        let When::Time(ms, zone) = self else { return Some(When::Day(new)) };
        if new == day {
            return Some(self);
        }
        // Where the clock jumps over this time, it is as much later as it jumped.
        let wanted = new.and_time(self.clock().time());
        let new = match zone.from_local_datetime(&wanted) {
            chrono::LocalResult::Single(t) | chrono::LocalResult::Ambiguous(t, _) => t.timestamp_millis(),
            chrono::LocalResult::None => {
                let before = zone.from_local_datetime(&(wanted - TimeDelta::days(1))).earliest().map_or(ms, |t| t.timestamp_millis());
                before + crate::DAY
            }
        };
        is_time(new).then_some(When::Time(new, zone))
    }
    /// Whole units from `from` to this, negative if it is earlier. If one of them is a day, a time counts as its day, except for hours and
    /// minutes. So nothing is ever half: from 31 January to 28 February it is a month.
    pub fn since(self, from: When, unit: &str) -> f64 {
        if let "hour" | "minute" = unit {
            let zone = |w: When| if let When::Time(_, z) = w { Some(z) } else { None };
            let z = zone(self).or(zone(from)).unwrap_or(Tz::UTC);
            let ms = |w: When| match w { When::Day(d) => start(d, z), When::Time(ms, _) => ms };
            return ((ms(self) - ms(from)) / if unit == "hour" { 60 * crate::MINUTE } else { crate::MINUTE }) as f64;
        }
        let days = matches!(self, When::Day(_)) || matches!(from, When::Day(_));
        let clock = |w: When| if days { w.day().and_time(NaiveTime::MIN) } else { w.clock() };
        let (a, b) = (clock(from), clock(self));
        let (a, b, sign) = if a <= b { (a, b, 1.0) } else { (b, a, -1.0) };
        let whole = match unit {
            "week" => (b - a).num_days() / 7,
            "day" => (b - a).num_days(),
            _ => {
                let all = (i64::from(b.year()) - i64::from(a.year())) * 12 + i64::from(b.month()) - i64::from(a.month());
                let there = u32::try_from(all).ok().and_then(|m| a.checked_add_months(Months::new(m)));
                let all = all - i64::from(there.is_none_or(|t| t > b));
                if unit == "year" { all / 12 } else { all }
            }
        };
        // Not -0.
        whole as f64 * sign + 0.0
    }
    /// A number that belongs to its day. Monday is 1.
    pub fn part(self, part: &str) -> f64 {
        let d = self.day();
        match part {
            "year" => f64::from(d.year()),
            "month" => f64::from(d.month()),
            "weekday" => f64::from(d.weekday().number_from_monday()),
            _ => f64::from(d.day()),
        }
    }
    /// `YYYY`, `YY`, `MMMM` (December), `MMM` (Dec), `MM`, `M`, `DD`, `D`, `dddd` (Thursday), `ddd` (Thu), `HH`, `H`, `mm`, `ss`. Everything
    /// else stays, and so does what is in `[` and `]`.
    pub fn format(self, pattern: &str) -> String {
        const PARTS: [(&str, &str); 14] = [
            ("YYYY", "%Y"), ("YY", "%y"), ("MMMM", "%B"), ("MMM", "%b"), ("MM", "%m"), ("M", "%-m"), ("DD", "%d"), ("D", "%-d"), ("dddd", "%A"), ("ddd", "%a"), ("HH", "%H"), ("H", "%-H"),
            ("mm", "%M"), ("ss", "%S"),
        ];
        let (t, mut out, mut rest) = (self.clock(), String::new(), pattern);
        while let Some(c) = rest.chars().next() {
            if let Some((inside, after)) = rest.strip_prefix('[').and_then(|r| r.split_once(']')) {
                out.push_str(inside);
                rest = after;
            } else if let Some((name, format)) = PARTS.iter().find(|p| rest.starts_with(p.0)) {
                out.push_str(&t.format(format).to_string());
                rest = &rest[name.len()..];
            } else {
                out.push(c);
                rest = &rest[c.len_utf8()..];
            }
        }
        out
    }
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

    #[test]
    fn adding() {
        let zone: Tz = "Europe/Berlin".parse().unwrap();
        let d = |t: &str| When::Day(parse(t).unwrap());
        for (from, n, unit, wanted) in [
            ("2026-01-31", 1.0, "month", Some("2026-02-28")), ("2024-01-31", 1.0, "month", Some("2024-02-29")), ("2026-03-31", -1.0, "month", Some("2026-02-28")), ("2024-02-29", 1.0, "year", Some("2025-02-28")),
            ("2026-12-31", 1.0, "day", Some("2027-01-01")), ("2026-12-31", 2.9, "week", Some("2027-01-14")), ("2026-01-01", -1.0, "day", Some("2025-12-31")), ("9999-12-31", 1.0, "day", None),
            ("0001-01-01", -1.0, "month", None), ("2026-01-01", 1e300, "day", None), ("2026-01-01", -1e11, "year", None), ("2026-01-01", 1.0, "hour", None), ("2026-01-01", f64::NAN, "day", None),
        ] {
            assert_eq!(d(from).plus(n, unit), wanted.map(d), "{from} {n} {unit}");
        }
        let t = |t: &str| When::Time(parse_time(t).unwrap(), zone);
        // The clocks go forward on 29 March at 2 and back on 25 October at 3.
        assert_eq!(t("2026-03-28 11:00").plus(1.0, "day"), Some(t("2026-03-29 10:00")));
        assert_eq!(t("2026-03-28 11:00").plus(24.0, "hour"), Some(t("2026-03-29 11:00")));
        assert_eq!(t("2026-03-28 01:30").plus(1.0, "day"), Some(t("2026-03-29 01:30")), "02:30 does not exist, so it is 03:30");
        assert_eq!(t("2026-10-24 22:30").plus(1.0, "day"), Some(t("2026-10-25 23:30")));
        assert_eq!(t("2026-12-31 23:30").plus(0.0, "month"), Some(t("2026-12-31 23:30")));
    }

    #[test]
    fn between() {
        let zone: Tz = "Asia/Kolkata".parse().unwrap();
        let d = |t: &str| if t.len() == 10 { When::Day(parse(t).unwrap()) } else { When::Time(parse_time(t).unwrap(), zone) };
        for (a, b, unit, wanted) in [
            ("2026-12-31", "2027-01-01", "day", 1.0), ("2026-12-31", "2027-01-01", "month", 0.0), ("2026-12-31", "2027-01-31", "month", 1.0), ("2026-01-31", "2026-02-28", "month", 1.0), ("2026-01-31", "2026-02-27", "month", 0.0),
            ("2024-02-29", "2025-02-28", "year", 1.0), ("2024-02-29", "2025-02-27", "year", 0.0), ("2026-01-01", "2026-01-15", "week", 2.0), ("0001-01-01", "9999-12-31", "year", 9998.0),
            ("2026-01-01", "2026-01-02", "hour", 24.0), ("2026-01-01 10:00", "2026-01-02 09:59", "day", 0.0), ("2026-01-01 10:00", "2026-01-02 09:59", "minute", 1439.0),
            // In Kolkata it is the next day already.
            ("2026-12-31", "2026-12-31 19:00", "day", 1.0), ("2027-01-01", "2026-12-31 19:30", "hour", 1.0),
        ] {
            assert_eq!(d(b).since(d(a), unit), wanted, "{a} {b} {unit}");
            assert_eq!(d(a).since(d(b), unit), -wanted, "{b} {a} {unit}");
        }
    }

    #[test]
    fn formats() {
        let t = When::Time(parse_time("2026-12-31 19:05:09").unwrap(), "Asia/Kolkata".parse().unwrap());
        assert_eq!(t.format("YYYY-MM-DD HH:mm:ss"), "2027-01-01 00:35:09");
        assert_eq!(t.format("dddd, D MMMM YY [at] H % é ["), "Friday, 1 January 27 at 0 % é [");
        assert_eq!(["year", "month", "day", "weekday"].map(|p| t.part(p)), [2027.0, 1.0, 1.0, 5.0]);
        assert_eq!(When::Day(parse("0007-03-01").unwrap()).format("YYYY M ddd MMM"), "0007 3 Thu Mar");
    }
}
