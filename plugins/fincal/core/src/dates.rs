//! Strict day/month arithmetic shared by every calculation and store.
use crate::invalid;
use chrono::{Datelike, Days, Months, NaiveDate};
use twodb_contract::Result;

pub fn day(text: &str) -> Result<NaiveDate> {
    let parsed = NaiveDate::parse_from_str(text, "%Y-%m-%d").map_err(|_| invalid("A day looks like 2026-12-31."))?;
    if (1900..=9999).contains(&parsed.year()) && parsed.to_string() == text {
        Ok(parsed)
    } else {
        Err(invalid("A day looks like 2026-12-31."))
    }
}
pub fn month(text: &str) -> Result<NaiveDate> {
    let parsed = NaiveDate::parse_from_str(&format!("{text}-01"), "%Y-%m-%d").map_err(|_| invalid("A month looks like 2026-12."))?;
    if (1900..=9999).contains(&parsed.year()) && text.len() == 7 { Ok(parsed) } else { Err(invalid("A month looks like 2026-12.")) }
}
pub fn add_days(day: NaiveDate, count: i64) -> Option<NaiveDate> {
    if count >= 0 { day.checked_add_days(Days::new(count as u64)) } else { day.checked_sub_days(Days::new(count.unsigned_abs())) }
}
pub fn add_months(day: NaiveDate, count: i32) -> Option<NaiveDate> {
    if count >= 0 { day.checked_add_months(Months::new(count as u32)) } else { day.checked_sub_months(Months::new(count.unsigned_abs())) }
}
pub fn days_between(first: NaiveDate, last: NaiveDate) -> i64 {
    last.signed_duration_since(first).num_days()
}
pub fn months_between(first: &str, last: &str) -> Result<i32> {
    let (a, b) = (month(first)?, month(last)?);
    Ok((b.year() - a.year()) * 12 + b.month() as i32 - a.month() as i32)
}
pub fn last_day_of_month(month: NaiveDate) -> NaiveDate {
    add_months(month.with_day(1).unwrap(), 1).and_then(|d| add_days(d, -1)).unwrap_or(month)
}
pub fn on_day(month: NaiveDate, wanted: i64) -> Option<NaiveDate> {
    if !(1..=31).contains(&wanted) {
        return None;
    }
    Some(month.with_day(1)?.with_day((wanted as u32).min(last_day_of_month(month).day()))?)
}
pub fn month_text(day: NaiveDate) -> String {
    day.format("%Y-%m").to_string()
}
pub fn day_text(day: NaiveDate) -> String {
    day.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn strict_and_calendar_aware() {
        assert!(day("2024-02-29").is_ok());
        assert!(day("2023-02-29").is_err());
        assert_eq!(on_day(day("2026-02-10").unwrap(), 31).unwrap().to_string(), "2026-02-28");
        assert_eq!(months_between("2026-12", "2027-02").unwrap(), 2);
    }
}
