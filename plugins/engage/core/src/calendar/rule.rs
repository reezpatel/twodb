//! Rules for repeating (RFC 5545, RRULE).
//!
//! Rules come from strangers. So each period (a year, a month, a week, a day, an hour) is worked out by
//! itself, one can begin at any of them, and a budget ends the search for days that do not exist.
use super::zone::{YEARS, instant, wall};
use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, Timelike, Weekday};
use chrono_tz::Tz;
use std::fmt;

/// After this, nothing repeats: the year 2200.
const END: i64 = 7_258_118_400_000;
/// Times on one day. More is no calendar.
const MAX_A_DAY: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RuleError {
    /// Which part, and what is in it.
    Wrong { part: String },
    /// Every minute or second, or more than 100 times a day.
    TooOften,
}
impl fmt::Display for RuleError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Self::Wrong { part } => write!(f, "This rule for repeating cannot be understood: {part}"),
            Self::TooOften => write!(f, "An event cannot repeat this often."),
        }
    }
}
impl std::error::Error for RuleError {}

/// Days that may still be looked at. An hour is more work than a day.
pub(super) struct Budget(pub u64);
impl Budget {
    fn take(&mut self, n: u64) -> bool {
        self.0 = self.0.saturating_sub(n);
        self.0 > 0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Every {
    Hour,
    Day,
    Week,
    Month,
    Year,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Until {
    /// With all of this day.
    Day(NaiveDate),
    /// On the clock of the event.
    Wall(NaiveDateTime),
    Instant(i64),
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Rule {
    every: Every,
    interval: u32,
    pub count: Option<u32>,
    pub until: Option<Until>,
    months: Vec<i32>,
    weeks: Vec<i32>,
    year_days: Vec<i32>,
    month_days: Vec<i32>,
    /// `(-1, Friday)` is the last Friday, `(0, Friday)` every one.
    days: Vec<(i32, Weekday)>,
    hours: Vec<i32>,
    minutes: Vec<i32>,
    seconds: Vec<i32>,
    positions: Vec<i32>,
    week_start: Weekday,
}

const DAYS: [(&str, Weekday); 7] =
    [("MO", Weekday::Mon), ("TU", Weekday::Tue), ("WE", Weekday::Wed), ("TH", Weekday::Thu), ("FR", Weekday::Fri), ("SA", Weekday::Sat), ("SU", Weekday::Sun)];
fn weekday(s: &str) -> Option<Weekday> {
    DAYS.iter().find(|(n, _)| *n == s).map(|(_, d)| *d)
}

impl Rule {
    pub fn parse(s: &str) -> Result<Rule, RuleError> {
        let wrong = |part: &str| RuleError::Wrong { part: part.chars().filter(|c| !c.is_control()).take(60).collect() };
        let upper = s.trim().to_ascii_uppercase();
        if upper.len() > 4000 {
            return Err(wrong("it is too long"));
        }
        let mut every = None;
        let mut r = Rule {
            every: Every::Day,
            interval: 1,
            count: None,
            until: None,
            months: vec![],
            weeks: vec![],
            year_days: vec![],
            month_days: vec![],
            days: vec![],
            hours: vec![],
            minutes: vec![],
            seconds: vec![],
            positions: vec![],
            week_start: Weekday::Mon,
        };
        for part in upper.trim_start_matches("RRULE:").split(';').map(str::trim).filter(|p| !p.is_empty()) {
            let (name, value) = part.split_once('=').ok_or_else(|| wrong(part))?;
            let value = value.trim();
            // 0 only where it means something.
            let numbers = |least: i32, most: i32| -> Result<Vec<i32>, RuleError> {
                let mut all = vec![];
                for n in value.split(',').map(str::trim).filter(|n| !n.is_empty()) {
                    let n: i32 = n.parse().map_err(|_| wrong(part))?;
                    if n < least || n > most || (least != 0 && n == 0) {
                        return Err(wrong(part));
                    }
                    all.push(n);
                }
                all.sort_unstable();
                all.dedup();
                Ok(all)
            };
            match name.trim() {
                "FREQ" => {
                    every = Some(match value {
                        "HOURLY" => Every::Hour,
                        "DAILY" => Every::Day,
                        "WEEKLY" => Every::Week,
                        "MONTHLY" => Every::Month,
                        "YEARLY" => Every::Year,
                        "MINUTELY" | "SECONDLY" => return Err(RuleError::TooOften),
                        _ => return Err(wrong(part)),
                    })
                }
                "INTERVAL" => r.interval = value.parse::<u32>().map_err(|_| wrong(part))?.clamp(1, 100_000),
                "COUNT" => r.count = Some(value.parse::<u32>().map_err(|_| wrong(part))?.max(1)),
                "UNTIL" => r.until = Some(until(value).ok_or_else(|| wrong(part))?),
                "WKST" => r.week_start = weekday(value).ok_or_else(|| wrong(part))?,
                "BYMONTH" => r.months = numbers(1, 12)?,
                "BYWEEKNO" => r.weeks = numbers(-53, 53)?,
                "BYYEARDAY" => r.year_days = numbers(-366, 366)?,
                "BYMONTHDAY" => r.month_days = numbers(-31, 31)?,
                "BYHOUR" => r.hours = numbers(0, 23)?,
                "BYMINUTE" => r.minutes = numbers(0, 59)?,
                "BYSECOND" => r.seconds = numbers(0, 59)?,
                "BYSETPOS" => r.positions = numbers(-366, 366)?,
                "BYDAY" => {
                    for day in value.split(',').map(str::trim).filter(|d| !d.is_empty()) {
                        let (n, name) = day.split_at(day.floor_char_boundary(day.len().saturating_sub(2)));
                        let n = if n.is_empty() { 0 } else { n.parse().ok().filter(|n| (-53..=53).contains(n)).ok_or_else(|| wrong(part))? };
                        let d = (n, weekday(name).ok_or_else(|| wrong(part))?);
                        if !r.days.contains(&d) {
                            r.days.push(d);
                        }
                    }
                }
                "RSCALE" if value != "GREGORIAN" => return Err(wrong(part)),
                "SKIP" if value != "OMIT" => return Err(wrong(part)),
                _ => {}
            }
        }
        r.every = every.ok_or_else(|| wrong("FREQ is missing"))?;
        let times = r.minutes.len().max(1) * r.seconds.len().max(1) * if r.every == Every::Hour { 24 } else { r.hours.len().max(1) };
        if times > MAX_A_DAY {
            return Err(RuleError::TooOften);
        }
        Ok(r)
    }
}
fn until(s: &str) -> Option<Until> {
    let day = NaiveDate::parse_from_str(s.get(..8)?, "%Y%m%d").ok().filter(|d| (1800..2300).contains(&d.year()))?;
    if s.len() == 8 {
        return Some(Until::Day(day));
    }
    let time = chrono::NaiveTime::parse_from_str(s.get(8..15)?, "T%H%M%S").ok()?;
    match &s[15..] {
        "" => Some(Until::Wall(day.and_time(time))),
        "Z" => Some(Until::Instant(day.and_time(time).and_utc().timestamp_millis())),
        _ => None,
    }
}
impl fmt::Display for Rule {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        let every = match self.every {
            Every::Hour => "HOURLY",
            Every::Day => "DAILY",
            Every::Week => "WEEKLY",
            Every::Month => "MONTHLY",
            Every::Year => "YEARLY",
        };
        write!(f, "FREQ={every}")?;
        match &self.until {
            Some(Until::Day(d)) => write!(f, ";UNTIL={}", d.format("%Y%m%d"))?,
            Some(Until::Wall(t)) => write!(f, ";UNTIL={}", t.format("%Y%m%dT%H%M%S"))?,
            Some(Until::Instant(t)) => write!(f, ";UNTIL={}", wall(*t, chrono_tz::UTC).ok_or(fmt::Error)?.format("%Y%m%dT%H%M%SZ"))?,
            None => {}
        }
        if let Some(n) = self.count {
            write!(f, ";COUNT={n}")?;
        }
        if self.interval > 1 {
            write!(f, ";INTERVAL={}", self.interval)?;
        }
        let lists = [
            ("BYMONTH", &self.months),
            ("BYWEEKNO", &self.weeks),
            ("BYYEARDAY", &self.year_days),
            ("BYMONTHDAY", &self.month_days),
            ("BYHOUR", &self.hours),
            ("BYMINUTE", &self.minutes),
            ("BYSECOND", &self.seconds),
            ("BYSETPOS", &self.positions),
        ];
        for (name, list) in lists.into_iter().filter(|(_, l)| !l.is_empty()) {
            write!(f, ";{name}={}", list.iter().map(i32::to_string).collect::<Vec<_>>().join(","))?;
        }
        if !self.days.is_empty() {
            let name = |d: Weekday| DAYS[d.num_days_from_monday() as usize].0;
            let one = |(n, d): &(i32, Weekday)| if *n == 0 { name(*d).to_string() } else { format!("{n}{}", name(*d)) };
            write!(f, ";BYDAY={}", self.days.iter().map(one).collect::<Vec<_>>().join(","))?;
        }
        if self.week_start != Weekday::Mon {
            write!(f, ";WKST={}", DAYS[self.week_start.num_days_from_monday() as usize].0)?;
        }
        Ok(())
    }
}

/// A rule with its start.
pub(super) struct Series {
    given: Rule,
    /// With all that the start says: "every month" on the 5th at 9:30.
    rule: Rule,
    start: i64,
    wall: NaiveDateTime,
    tz: Tz,
    until: i64,
    /// What looking at one day costs.
    cost: u64,
}
impl Series {
    /// `None` if the start is no time at which something repeats.
    pub fn new(rule: Rule, start: i64, tz: Tz) -> Option<Series> {
        let begin = wall(start, tz).filter(|_| start < END)?;
        let until = match &rule.until {
            None => END,
            Some(Until::Day(d)) => instant(d.and_hms_opt(23, 59, 59)?, tz),
            Some(Until::Wall(t)) => instant(*t, tz),
            Some(Until::Instant(t)) => *t,
        };
        let given = rule.clone();
        let mut rule = rule;
        let (day, month) = (vec![begin.day() as i32], vec![begin.month() as i32]);
        let no_day = rule.days.is_empty() && rule.month_days.is_empty() && rule.year_days.is_empty();
        if no_day {
            match rule.every {
                Every::Year if !rule.weeks.is_empty() => rule.days = vec![(0, begin.weekday())],
                Every::Year => {
                    if rule.months.is_empty() {
                        rule.months = month;
                    }
                    rule.month_days = day;
                }
                Every::Month => rule.month_days = day,
                Every::Week => rule.days = vec![(0, begin.weekday())],
                Every::Day | Every::Hour => {}
            }
        }
        let or = |list: &mut Vec<i32>, n: u32| if list.is_empty() { *list = vec![n as i32] };
        if rule.every != Every::Hour {
            or(&mut rule.hours, begin.hour());
        }
        or(&mut rule.minutes, begin.minute());
        or(&mut rule.seconds, begin.second());
        let numbers = rule.months.len() + rule.weeks.len() + rule.year_days.len() + rule.month_days.len() + rule.days.len();
        Some(Series { given, rule, start, wall: begin, tz, until: until.min(END), cost: 1 + numbers as u64 / 40 })
    }
    /// As it was given.
    pub fn rule(&self) -> &Rule {
        &self.given
    }

    /// Calls `f` for each time from about `from` on and before `until`, in order, until it says no. The start is
    /// always the first one, also if the rule does not fit it. That is what other calendars do.
    pub fn each(&self, from: i64, until: i64, budget: &mut Budget, mut f: impl FnMut(i64) -> bool) {
        // Those that are counted have to be counted from the start.
        let mut period = if self.rule.count.is_some() { 0 } else { (self.period_of(from) - 1).max(0) };
        let mut left = self.rule.count.unwrap_or(u32::MAX);
        if self.start >= until || (period == 0 && !f(self.start)) {
            return;
        }
        left -= 1;
        let mut last = self.start;
        while let Some(times) = self.period(period, budget) {
            for at in times {
                if at <= last {
                    continue;
                }
                if left == 0 || at > self.until || at >= until || !f(at) {
                    return;
                }
                last = at;
                left -= 1;
            }
            if left == 0 || self.begin_of(period).is_none_or(|b| b > until.min(self.until)) {
                return;
            }
            period += 1;
        }
    }
    /// The last one that is not left out. `None` if there is no last one, or if it could not be found.
    pub fn last(&self, skipped: &[i64], budget: &mut Budget) -> Option<i64> {
        if self.rule.count.is_some() {
            let mut last = self.start;
            self.each(self.start, i64::MAX, budget, |at| {
                if !skipped.contains(&at) {
                    last = at;
                }
                true
            });
            return (budget.0 > 0).then_some(last);
        }
        self.rule.until.as_ref()?;
        let last = self.last_until(self.until, skipped, budget).unwrap_or(self.start);
        (budget.0 > 0).then_some(last)
    }
    /// Goes back from `until`. Does not look at the number of times.
    pub fn last_until(&self, until: i64, skipped: &[i64], budget: &mut Budget) -> Option<i64> {
        let until = until.min(self.until);
        let mut period = self.period_of(until) + 1;
        while period >= 0 && budget.0 > 0 {
            if let Some(times) = self.period(period, budget)
                && let Some(at) = times.into_iter().rev().find(|t| *t <= until && *t >= self.start && !skipped.contains(t))
            {
                return Some(at);
            }
            period -= 1;
        }
        (self.start <= until).then_some(self.start)
    }
    /// Which one this is, from 0 on.
    pub fn index(&self, at: i64, budget: &mut Budget) -> Option<usize> {
        let (mut n, mut found) = (0, None);
        // Only their number matters for those that are counted.
        if self.rule.count.is_none() {
            self.each(at, at.saturating_add(1), budget, |t| {
                found = (t == at).then_some(usize::from(t != self.start));
                found.is_none()
            });
            return found;
        }
        self.each(self.start, at.saturating_add(1), budget, |t| {
            found = (t == at).then_some(n);
            n += 1;
            found.is_none()
        });
        found
    }
    /// Writes the time of day into the rule, if the one at `at` was moved by a change of the clocks.
    pub fn keep_time(&self, rule: &mut Rule, at: i64) {
        let moved = wall(at, self.tz).is_some_and(|w| !self.rule.hours.contains(&(w.hour() as i32)) || !self.rule.minutes.contains(&(w.minute() as i32)));
        if moved && rule.every != Every::Hour {
            (rule.hours, rule.minutes, rule.seconds) = (self.rule.hours.clone(), self.rule.minutes.clone(), self.rule.seconds.clone());
        }
    }

    fn step(&self, period: i64) -> i64 {
        period.saturating_mul(self.rule.interval.into())
    }
    fn month_index(&self) -> i64 {
        i64::from(self.wall.year()) * 12 + i64::from(self.wall.month0())
    }
    fn week_of(&self, day: NaiveDate) -> NaiveDate {
        day - Duration::days(day.weekday().days_since(self.rule.week_start).into())
    }
    /// The first day of a period.
    fn first_day(&self, period: i64) -> Option<NaiveDate> {
        let step = self.step(period);
        let later = |day: NaiveDate, days: i64| day.checked_add_signed(Duration::try_days(days)?);
        let day = match self.rule.every {
            Every::Year => NaiveDate::from_ymd_opt(i32::try_from(i64::from(self.wall.year()).checked_add(step)?).ok()?, 1, 1),
            Every::Month => {
                let m = self.month_index().checked_add(step)?;
                NaiveDate::from_ymd_opt(i32::try_from(m.div_euclid(12)).ok()?, m.rem_euclid(12) as u32 + 1, 1)
            }
            Every::Week => later(self.week_of(self.wall.date()), step.checked_mul(7)?),
            Every::Day => later(self.wall.date(), step),
            Every::Hour => self.hour(period).and_then(|at| Some(wall(at, self.tz)?.date())),
        };
        day.filter(|d| (1800..2201).contains(&d.year()))
    }
    fn hour(&self, period: i64) -> Option<i64> {
        self.start.checked_add(self.step(period).checked_mul(3_600_000)?).filter(|t| YEARS.contains(t))
    }
    /// Not later than any time in the period.
    fn begin_of(&self, period: i64) -> Option<i64> {
        match self.rule.every {
            Every::Hour => self.hour(period).map(|t| t - 3_600_000),
            _ => self.first_day(period).map(|d| instant(d.and_time(chrono::NaiveTime::MIN), self.tz)),
        }
    }
    /// The period this moment is in, or the one before.
    fn period_of(&self, at: i64) -> i64 {
        let at = at.clamp(self.start, END);
        let Some(w) = wall(at, self.tz) else { return 0 };
        let steps = match self.rule.every {
            Every::Year => i64::from(w.year()) - i64::from(self.wall.year()),
            Every::Month => i64::from(w.year()) * 12 + i64::from(w.month0()) - self.month_index(),
            Every::Week => (self.week_of(w.date()) - self.week_of(self.wall.date())).num_days() / 7,
            Every::Day => (w.date() - self.wall.date()).num_days(),
            Every::Hour => (at - self.start) / 3_600_000,
        };
        steps.div_euclid(self.rule.interval.into())
    }

    /// All times in a period, in order. `None` after the end, or if the budget is used up.
    fn period(&self, period: i64, budget: &mut Budget) -> Option<Vec<i64>> {
        let r = &self.rule;
        if r.every == Every::Hour {
            return self.period_of_hour(period, budget);
        }
        let first = self.first_day(period)?;
        let days = match r.every {
            Every::Year => year_length(first.year()),
            Every::Month => month_length(first),
            Every::Week => 7,
            _ => 1,
        };
        if !budget.take(u64::from(days) * self.cost) {
            return None;
        }
        let mut walls = vec![];
        for day in first.iter_days().take(days as usize).filter(|d| self.fits(*d)) {
            for h in &r.hours {
                for m in &r.minutes {
                    walls.extend(r.seconds.iter().filter_map(|s| day.and_hms_opt(*h as u32, *m as u32, *s as u32)));
                }
            }
        }
        budget.take(walls.len() as u64);
        let walls = pick(walls, &r.positions);
        // The start may be the second of two equal times.
        let mut all: Vec<i64> = walls.into_iter().map(|w| if w == self.wall { self.start } else { instant(w, self.tz) }).collect();
        // Clocks that were moved may change the order.
        all.sort_unstable();
        all.dedup();
        Some(all)
    }
    /// By the length of an hour, not by the clock.
    fn period_of_hour(&self, period: i64, budget: &mut Budget) -> Option<Vec<i64>> {
        let r = &self.rule;
        let at = self.hour(period).filter(|_| budget.take(4 * self.cost))?;
        let w = wall(at, self.tz)?;
        if !self.fits(w.date()) || !(r.hours.is_empty() || r.hours.contains(&(w.hour() as i32))) {
            return Some(vec![]);
        }
        let second = i64::from(w.minute() * 60 + w.second());
        let all = r.minutes.iter().flat_map(|m| r.seconds.iter().map(move |s| at + (i64::from(m * 60 + s) - second) * 1000)).collect();
        Some(pick(all, &r.positions))
    }
    fn fits(&self, day: NaiveDate) -> bool {
        let r = &self.rule;
        // From the front or from the back.
        let either = |list: &[i32], n: u32, of: u32| list.is_empty() || list.contains(&(n as i32)) || list.contains(&(n as i32 - of as i32 - 1));
        if !(r.months.is_empty() || r.months.contains(&(day.month() as i32)))
            || !either(&r.month_days, day.day(), month_length(day))
            || !either(&r.year_days, day.ordinal(), year_length(day.year()))
        {
            return false;
        }
        if !r.weeks.is_empty() {
            let (n, of) = self.week_number(day);
            if !either(&r.weeks, n, of) {
                return false;
            }
        }
        r.days.is_empty()
            || r.days.iter().any(|(n, d)| {
                let (at, of) = match r.every {
                    Every::Month => (day.day(), month_length(day)),
                    Every::Year if !r.months.is_empty() => (day.day(), month_length(day)),
                    Every::Year if r.weeks.is_empty() => (day.ordinal(), year_length(day.year())),
                    // "The second Monday of a day" means nothing.
                    _ => return day.weekday() == *d,
                };
                day.weekday() == *d && (*n == 0 || *n == ((at - 1) / 7 + 1) as i32 || *n == -(((of - at) / 7 + 1) as i32))
            })
    }
    /// The first week has at least four days of the year. Also gives how many weeks that year has.
    fn week_number(&self, day: NaiveDate) -> (u32, u32) {
        // The fourth day decides to which year a week belongs.
        let middle = self.week_of(day) + Duration::days(3);
        let after = middle + Duration::days(((year_length(middle.year()) - middle.ordinal()) / 7 * 7).into());
        (middle.ordinal0() / 7 + 1, after.ordinal0() / 7 + 1)
    }
}
fn pick<T: Copy>(all: Vec<T>, positions: &[i32]) -> Vec<T> {
    if positions.is_empty() {
        return all;
    }
    let n = all.len() as i32;
    let mut at: Vec<i32> = positions.iter().map(|p| if *p > 0 { p - 1 } else { n + p }).filter(|i| (0..n).contains(i)).collect();
    at.sort_unstable();
    at.dedup();
    at.into_iter().map(|i| all[i as usize]).collect()
}
fn year_length(year: i32) -> u32 {
    if NaiveDate::from_ymd_opt(year, 2, 29).is_some() { 366 } else { 365 }
}
fn month_length(day: NaiveDate) -> u32 {
    match day.month() {
        2 => year_length(day.year()) - 337,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}
