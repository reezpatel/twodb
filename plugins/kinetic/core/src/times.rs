//! Schedules and times.
use chrono::{DateTime, Utc};
use chrono_tz::Tz;
use croner::{Cron, parser::CronParser};
use serde_json::Value;

fn read(cron: &str, zone: &str) -> Result<(Cron, Tz), String> {
    let zone = zone.parse().map_err(|_| format!("There is no time zone \"{zone}\"."))?;
    if cron.split_whitespace().count() != 5 {
        return Err("A schedule has five parts: minute, hour, day, month, day of the week.".into());
    }
    let cron = CronParser::new().parse(cron).map_err(|e| format!("This schedule cannot be read: {e}"))?;
    Ok((cron, zone))
}
/// The next time after `after`, in milliseconds since 1970.
pub fn next(cron: &str, zone: &str, after: i64) -> Result<i64, String> {
    let (cron, zone) = read(cron, zone)?;
    let after = DateTime::from_timestamp_millis(after).ok_or("This time is too far away.")?.with_timezone(&zone);
    cron.find_next_occurrence(&after, false).map(|t| t.timestamp_millis()).map_err(|_| "This schedule never happens.".into())
}
pub fn several(cron: &str, zone: &str, after: i64, count: usize) -> Result<Vec<i64>, String> {
    let mut all = vec![];
    let mut at = after;
    for _ in 0..count {
        match next(cron, zone, at) {
            Ok(t) => (at, _) = (t, all.push(t)),
            Err(_) if !all.is_empty() => break,
            Err(e) => return Err(e),
        }
    }
    Ok(all)
}

/// Milliseconds since 1970, or a text like `2026-12-31T18:00:00+05:30`.
pub fn read_time(v: &Value) -> Result<i64, String> {
    let found = match v {
        Value::Number(n) => n.as_i64().or(n.as_f64().map(|f| f as i64)),
        Value::String(s) => s.trim().parse().ok().or_else(|| DateTime::parse_from_rfc3339(s.trim()).ok().map(|t| t.with_timezone(&Utc).timestamp_millis())),
        _ => None,
    };
    found.filter(|t| DateTime::from_timestamp_millis(*t).is_some()).ok_or_else(|| "This is no time. Write it like 2026-12-31T18:00:00+05:30, or in milliseconds since 1970.".into())
}
pub fn write_time(at: i64, format: &str, zone: &str) -> Result<String, String> {
    use std::fmt::Write;
    let zone: Tz = zone.parse().map_err(|_| format!("There is no time zone \"{zone}\"."))?;
    let at = DateTime::from_timestamp_millis(at).ok_or("This time is too far away.")?.with_timezone(&zone);
    let mut out = String::new();
    // Instead of `to_string`, which crashes if the format is wrong.
    write!(out, "{}", at.format(format)).map_err(|_| format!("The format \"{format}\" is wrong. Write it like %Y-%m-%d %H:%M."))?;
    Ok(out)
}
