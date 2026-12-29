//! Supported RFC 5545 recurrence subset, evaluated without changing rows.
use crate::dates;
use chrono::{Datelike, NaiveDate};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Frequency {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rule {
    frequency: Frequency,
    interval: u32,
    month_day: Option<u32>,
    weekdays: Vec<u32>,
    count: Option<u32>,
    until: Option<NaiveDate>,
}
impl Rule {
    pub fn parse(text: &str) -> Option<Self> {
        let mut frequency = None;
        let mut interval = 1;
        let mut month_day = None;
        let mut weekdays = vec![];
        let mut count = None;
        let mut until = None;
        let mut seen = vec![];
        for part in text.strip_prefix("RRULE:").unwrap_or(text).split(';') {
            let (key, value) = part.split_once('=')?;
            if seen.contains(&key) {
                return None;
            }
            seen.push(key);
            match key {
                "FREQ" => {
                    frequency = Some(match value {
                        "DAILY" => Frequency::Daily,
                        "WEEKLY" => Frequency::Weekly,
                        "MONTHLY" => Frequency::Monthly,
                        "YEARLY" => Frequency::Yearly,
                        _ => return None,
                    })
                }
                "INTERVAL" => interval = value.parse::<u32>().ok().filter(|n| (1..=999).contains(n))?,
                "BYMONTHDAY" => month_day = Some(value.parse::<u32>().ok().filter(|n| (1..=31).contains(n))?),
                "BYDAY" => {
                    const DAYS: [&str; 7] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
                    weekdays = value.split(',').map(|d| DAYS.iter().position(|x| x == &d).map(|n| n as u32)).collect::<Option<_>>()?;
                    weekdays.sort();
                    weekdays.dedup();
                }
                "COUNT" => count = Some(value.parse::<u32>().ok().filter(|n| (1..=10000).contains(n))?),
                "UNTIL" => until = Some(NaiveDate::parse_from_str(value, "%Y%m%d").ok().filter(|_| value.len() == 8)?),
                _ => return None,
            }
        }
        let frequency = frequency?;
        if !weekdays.is_empty() && frequency != Frequency::Weekly
            || month_day.is_some() && !matches!(frequency, Frequency::Monthly | Frequency::Yearly)
            || count.is_some() && until.is_some()
        {
            return None;
        }
        Some(Self { frequency, interval, month_day, weekdays, count, until })
    }

    /// Due days in [first, last]. `starts` is DTSTART and remains the recurrence anchor.
    pub fn between(&self, starts: NaiveDate, first: NaiveDate, last: NaiveDate, limit: usize) -> Vec<NaiveDate> {
        if last < starts || last < first {
            return vec![];
        }
        let mut result = vec![];
        let mut occurrences = 0;
        let max_n = match self.frequency {
            Frequency::Daily => dates::days_between(starts, last).max(0) / self.interval as i64 + 1,
            Frequency::Weekly => dates::days_between(starts, last).max(0) / (7 * self.interval as i64) + 2,
            Frequency::Monthly | Frequency::Yearly => {
                dates::months_between(&starts.to_string()[..7], &last.to_string()[..7]).unwrap_or(0).max(0) as i64 / self.interval as i64
                    + 2
            }
        };
        for n in 0..=max_n.min(100_000) {
            let candidates: Vec<NaiveDate> = match self.frequency {
                Frequency::Daily => dates::add_days(starts, n * self.interval as i64).into_iter().collect(),
                Frequency::Weekly => {
                    let start = dates::add_days(starts, n * self.interval as i64 * 7);
                    let monday = start.and_then(|d| dates::add_days(d, -(d.weekday().num_days_from_monday() as i64)));
                    let days = if self.weekdays.is_empty() { vec![starts.weekday().num_days_from_monday()] } else { self.weekdays.clone() };
                    monday.into_iter().flat_map(|m| days.iter().filter_map(move |d| dates::add_days(m, *d as i64))).collect()
                }
                Frequency::Monthly | Frequency::Yearly => {
                    let months = self.interval * if self.frequency == Frequency::Yearly { 12 } else { 1 };
                    let first_month = starts.with_day(1);
                    first_month
                        .and_then(|m| dates::add_months(m, (n * months as i64) as i32))
                        .and_then(|m| dates::on_day(m, self.month_day.unwrap_or(starts.day()) as i64))
                        .into_iter()
                        .collect()
                }
            };
            for day in candidates {
                if day < starts || self.until.is_some_and(|until| day > until) {
                    continue;
                }
                occurrences += 1;
                if self.count.is_some_and(|count| occurrences > count) {
                    return result;
                }
                if day >= first && day <= last {
                    result.push(day);
                    if result.len() >= limit {
                        return result;
                    }
                }
                if day > last {
                    return result;
                }
            }
        }
        result
    }
    pub fn next_after(&self, starts: NaiveDate, after: NaiveDate) -> Option<NaiveDate> {
        let end = dates::add_days(after, 3700)?;
        self.between(starts, dates::add_days(after, 1)?, end, 1).into_iter().next()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn d(s: &str) -> NaiveDate {
        dates::day(s).unwrap()
    }
    #[test]
    fn monthly_and_weekly_rules() {
        let rule = Rule::parse("FREQ=MONTHLY;BYMONTHDAY=31").unwrap();
        assert_eq!(
            rule.between(d("2026-01-31"), d("2026-01-01"), d("2026-04-30"), 10),
            [d("2026-01-31"), d("2026-02-28"), d("2026-03-31"), d("2026-04-30")]
        );
        let rule = Rule::parse("FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4").unwrap();
        assert_eq!(
            rule.between(d("2026-01-05"), d("2026-01-01"), d("2026-02-01"), 10),
            [d("2026-01-05"), d("2026-01-07"), d("2026-01-12"), d("2026-01-14")]
        );
    }
    #[test]
    fn bad_rules_are_not_executed() {
        for text in ["", "FREQ=HOURLY", "FREQ=DAILY;INTERVAL=0", "FREQ=DAILY;COUNT=2;UNTIL=20270101"] {
            assert!(Rule::parse(text).is_none());
        }
    }
}
