//! Repeating tickets. Closing one makes the next.
use crate::{in_month, monday, plus};
use chrono::{Datelike, Months, NaiveDate};
use std::fmt;

const DAYS: [&str; 7] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

/// The part of RRULE that a ticket can use: `FREQ=DAILY|WEEKLY|MONTHLY|YEARLY`, `INTERVAL`, `BYDAY` with weeks,
/// `BYMONTHDAY` with months and years, and `COUNT` or `UNTIL`.
///
/// Different from RRULE: in a shorter month, `BYMONTHDAY=31` is its last day.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rule {
    pub every: Unit,
    /// 1 to 999
    pub interval: u32,
    /// 0 is Monday. Only with weeks.
    pub days: Vec<u32>,
    pub month_day: Option<u32>,
    /// So many tickets, this one is the first.
    pub count: Option<u32>,
    pub until: Option<NaiveDate>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Unit {
    Day,
    Week,
    Month,
    Year,
}

impl Rule {
    pub fn new(every: Unit, interval: u32) -> Rule {
        Rule { every, interval, days: vec![], month_day: None, count: None, until: None }
    }
    /// `None` if it is wrong, or has parts that a ticket cannot use.
    pub fn parse(text: &str) -> Option<Rule> {
        let (mut rule, mut every, mut seen) = (Rule::new(Unit::Day, 1), None, vec![]);
        for part in text.split(';') {
            let (name, value) = part.split_once('=')?;
            if seen.contains(&name) {
                return None;
            }
            seen.push(name);
            let number = |most: u32| value.parse::<u32>().ok().filter(|n| (1..=most).contains(n) && value.bytes().all(|c| c.is_ascii_digit()));
            match name {
                "FREQ" => {
                    every = Some(match value {
                        "DAILY" => Unit::Day,
                        "WEEKLY" => Unit::Week,
                        "MONTHLY" => Unit::Month,
                        "YEARLY" => Unit::Year,
                        _ => return None,
                    })
                }
                "INTERVAL" => rule.interval = number(999)?,
                "COUNT" => rule.count = Some(number(9999)?),
                "BYMONTHDAY" => rule.month_day = Some(number(31)?),
                "BYDAY" => rule.days = value.split(',').map(|d| DAYS.iter().position(|x| *x == d).map(|d| d as u32)).collect::<Option<_>>()?,
                "UNTIL" => rule.until = Some(NaiveDate::parse_from_str(value.get(..8)?, "%Y%m%d").ok().filter(|_| value.len() == 8 && value.bytes().all(|c| c.is_ascii_digit()))?),
                _ => return None,
            }
        }
        rule.every = every?;
        rule.days.sort();
        rule.days.dedup();
        let fits = (rule.days.is_empty() || rule.every == Unit::Week) && (rule.month_day.is_none() || matches!(rule.every, Unit::Month | Unit::Year));
        (fits && !(rule.count.is_some() && rule.until.is_some())).then_some(rule)
    }

    /// The first day on or after this one, if the rule names days and the user gave none.
    pub fn first(&self, today: NaiveDate) -> Option<NaiveDate> {
        match self.days.is_empty() {
            true => Some(today),
            false => (0..7).filter_map(|n| plus(today, n)).find(|d| self.days.contains(&d.weekday().num_days_from_monday())),
        }
    }

    /// All days after `anchor`, one after the other.
    fn after(&self, anchor: NaiveDate) -> impl Iterator<Item = NaiveDate> + '_ {
        let days = if self.days.is_empty() { vec![anchor.weekday().num_days_from_monday()] } else { self.days.clone() };
        let month_day = self.month_day.unwrap_or(anchor.day());
        let months = self.interval * if self.every == Unit::Year { 12 } else { 1 };
        let step = move |n: u32| -> Option<Vec<NaiveDate>> {
            Some(match self.every {
                Unit::Day => vec![plus(anchor, u64::from(n) * u64::from(self.interval))?],
                Unit::Week => {
                    let start = plus(monday(anchor), 7 * u64::from(n) * u64::from(self.interval))?;
                    days.iter().filter_map(|d| plus(start, u64::from(*d))).collect()
                }
                Unit::Month | Unit::Year => {
                    let first = anchor.with_day(1)?.checked_add_months(Months::new(n.checked_mul(months)?)).filter(|d| d.year() <= 9999)?;
                    vec![in_month(first, month_day)]
                }
            })
        };
        (0..).map_while(step).flatten().filter(move |d| *d > anchor)
    }
}
impl fmt::Display for Rule {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(match self.every {
            Unit::Day => "FREQ=DAILY",
            Unit::Week => "FREQ=WEEKLY",
            Unit::Month => "FREQ=MONTHLY",
            Unit::Year => "FREQ=YEARLY",
        })?;
        if self.interval > 1 {
            write!(f, ";INTERVAL={}", self.interval)?;
        }
        if !self.days.is_empty() {
            write!(f, ";BYDAY={}", self.days.iter().map(|d| DAYS[*d as usize % 7]).collect::<Vec<_>>().join(","))?;
        }
        if let Some(d) = self.month_day {
            write!(f, ";BYMONTHDAY={d}")?;
        }
        if let Some(c) = self.count {
            write!(f, ";COUNT={c}")?;
        }
        if let Some(u) = self.until {
            write!(f, ";UNTIL={}", u.format("%Y%m%d"))?;
        }
        Ok(())
    }
}

/// The due day of the next ticket, and its rule. `None` if this was the last one.
///
/// `from_due`: counted from the day it was due, and days before `done` are left out. Otherwise from the day it was
/// done. Without a due day that is the same.
pub fn next(rule: &Rule, due: Option<NaiveDate>, done: NaiveDate, from_due: bool) -> Option<(NaiveDate, Rule)> {
    if rule.count == Some(1) {
        return None;
    }
    let anchor = due.filter(|_| from_due).unwrap_or(done);
    let mut new = rule.clone();
    new.count = rule.count.map(|c| c - 1);
    if from_due && matches!(rule.every, Unit::Month | Unit::Year) {
        // The 31st becomes the 28th in February, and the 31st again in March.
        new.month_day = Some(rule.month_day.unwrap_or(anchor.day()));
    }
    // From the day it was done, "every month" has nothing to do with a day of the month from before.
    let day = new.after(anchor).find(|d| *d >= done)?;
    new.until.is_none_or(|u| day <= u).then_some((day, new))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::day;

    fn d(s: &str) -> NaiveDate {
        day(s).unwrap()
    }
    /// Closed on the day it was due, again and again.
    fn chain(rule: &str, start: &str, n: usize) -> String {
        let (mut rule, mut at, mut out) = (Rule::parse(rule).unwrap(), d(start), vec![]);
        for _ in 0..n {
            let Some((day, next_rule)) = next(&rule, Some(at), at, true) else { break };
            // It is saved as text in between.
            (at, rule) = (day, Rule::parse(&next_rule.to_string()).unwrap());
            out.push(day.to_string());
        }
        out.join(" ")
    }

    #[test]
    fn day_after_day() {
        assert_eq!(chain("FREQ=DAILY", "2026-12-30", 3), "2026-12-31 2027-01-01 2027-01-02");
        assert_eq!(chain("FREQ=DAILY;INTERVAL=3", "2028-02-27", 2), "2028-03-01 2028-03-04");
        assert_eq!(chain("FREQ=WEEKLY", "2026-12-24", 2), "2026-12-31 2027-01-07");
        assert_eq!(chain("FREQ=WEEKLY;BYDAY=WE,MO", "2026-01-05", 3), "2026-01-07 2026-01-12 2026-01-14");
        assert_eq!(chain("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE", "2026-01-05", 4), "2026-01-07 2026-01-19 2026-01-21 2026-02-02");
        assert_eq!(chain("FREQ=WEEKLY;BYDAY=SU", "2026-01-05", 2), "2026-01-11 2026-01-18", "due on a day that is not in the rule");
    }
    #[test]
    fn the_last_day_of_a_month_comes_back() {
        assert_eq!(chain("FREQ=MONTHLY", "2026-01-31", 4), "2026-02-28 2026-03-31 2026-04-30 2026-05-31");
        assert_eq!(chain("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15", "2026-11-15", 2), "2027-01-15 2027-03-15");
        assert_eq!(chain("FREQ=YEARLY", "2028-02-29", 4), "2029-02-28 2030-02-28 2031-02-28 2032-02-29");
        assert_eq!(chain("FREQ=MONTHLY;BYMONTHDAY=20", "2026-01-05", 2), "2026-01-20 2026-02-20");
    }
    #[test]
    fn it_ends() {
        assert_eq!(chain("FREQ=DAILY;COUNT=3", "2026-01-01", 9), "2026-01-02 2026-01-03");
        assert_eq!(chain("FREQ=DAILY;UNTIL=20260103", "2026-01-01", 9), "2026-01-02 2026-01-03");
        assert_eq!(chain("FREQ=YEARLY;INTERVAL=999", "9000-01-01", 9), "9999-01-01");
    }
    #[test]
    fn closed_at_another_day() {
        let at = |rule, due: Option<&str>, done, from_due| next(&Rule::parse(rule).unwrap(), due.map(d), d(done), from_due).unwrap().0.to_string();
        let week = "FREQ=WEEKLY;BYDAY=MO";
        assert_eq!(at(week, Some("2026-01-05"), "2026-01-07", true), "2026-01-12");
        assert_eq!(at(week, Some("2026-01-05"), "2026-01-28", true), "2026-02-02", "Mondays that have passed are left out");
        assert_eq!(at(week, Some("2026-01-05"), "2026-01-02", true), "2026-01-12", "early");
        assert_eq!(at("FREQ=DAILY", Some("2026-01-05"), "2026-01-06", true), "2026-01-06", "that of yesterday; the one of today is still to do");
        assert_eq!(at("FREQ=DAILY;INTERVAL=3", Some("2026-01-05"), "2026-01-07", true), "2026-01-08");
        assert_eq!(at("FREQ=DAILY;INTERVAL=3", Some("2026-01-05"), "2026-01-07", false), "2026-01-10");
        assert_eq!(at("FREQ=MONTHLY", Some("2026-01-05"), "2026-01-20", false), "2026-02-20");
        assert_eq!(at("FREQ=MONTHLY", None, "2026-01-31", true), "2026-02-28");
        assert_eq!(at("FREQ=DAILY", Some("1900-01-01"), "2026-01-20", true), "2026-01-20");
    }
    #[test]
    fn from_done_does_not_keep_a_day_of_the_month() {
        let r = Rule::parse("FREQ=MONTHLY").unwrap();
        let (day, rule) = next(&r, Some(d("2026-01-05")), d("2026-01-20"), false).unwrap();
        assert_eq!((day.to_string(), rule.to_string()), ("2026-02-20".into(), "FREQ=MONTHLY".into()));
    }
    #[test]
    fn the_first_day() {
        let first = |rule, today| Rule::parse(rule).unwrap().first(d(today)).unwrap().to_string();
        assert_eq!(first("FREQ=WEEKLY;BYDAY=MO,WE", "2026-01-06"), "2026-01-07");
        assert_eq!(first("FREQ=WEEKLY;BYDAY=TU", "2026-01-06"), "2026-01-06");
        assert_eq!(first("FREQ=MONTHLY", "2026-01-06"), "2026-01-06");
    }
    #[test]
    fn rules_that_are_wrong() {
        for wrong in ["", "DAILY", "FREQ=HOURLY", "INTERVAL=2", "FREQ=DAILY;INTERVAL=0", "FREQ=DAILY;INTERVAL=+2", "FREQ=DAILY;INTERVAL=1000", "FREQ=DAILY;BYDAY=MO", "FREQ=WEEKLY;BYDAY=", "FREQ=MONTHLY;BYDAY=1MO",
            "FREQ=WEEKLY;BYMONTHDAY=3", "FREQ=MONTHLY;BYMONTHDAY=32", "FREQ=MONTHLY;BYMONTHDAY=-1", "FREQ=DAILY;COUNT=2;UNTIL=20260101", "FREQ=DAILY;UNTIL=20260231", "FREQ=DAILY;UNTIL=20260101T0", "FREQ=DAILY;UNTIL=2026é01", "FREQ=DAILY;FREQ=DAILY", "FREQ=DAILY;"] {
            assert_eq!(Rule::parse(wrong), None, "{wrong}");
        }
        let all = "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;COUNT=5";
        assert_eq!(Rule::parse(all).unwrap().to_string(), all);
        assert_eq!(Rule::parse("BYDAY=SU,MO,SU;FREQ=WEEKLY;INTERVAL=1").unwrap().to_string(), "FREQ=WEEKLY;BYDAY=MO,SU");
    }
}
