//! When a habit is due, and how long its streak is.
//!
//! Each schedule cuts time into periods with a number: a day, some days, a week, a month. A streak is a run of
//! periods in which enough was done. The one that is not over yet can add to it, but not break it.
use crate::{monday, plus};
use chrono::{Datelike, NaiveDate};
use std::collections::{BTreeMap, BTreeSet};
use tacktick_api::Schedule;

pub struct Habit<'a> {
    pub schedule: &'a Schedule,
    /// So often on a day, before that day counts.
    pub target: i64,
    /// Nothing before it counts.
    pub starts_on: NaiveDate,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Streak {
    /// Something is still to do today.
    pub due_today: bool,
    /// In periods: days, weeks for "so many times a week", months for "monthly".
    pub now: u32,
    pub best: u32,
}

pub fn is_valid(s: &Schedule) -> bool {
    match s {
        Schedule::Daily => true,
        Schedule::Weekdays { days } => !days.is_empty() && days.len() <= 7 && days.iter().all(|d| (1..=7).contains(d)) && days.iter().collect::<BTreeSet<_>>().len() == days.len(),
        Schedule::TimesAWeek { times } => (1..=7).contains(times),
        Schedule::Every { days } => (1..=365).contains(days),
        Schedule::Monthly { day } => (1..=31).contains(day),
    }
}

impl Habit<'_> {
    /// The period this day is in, or the last one before it. True if the day itself is in it.
    fn period(&self, d: NaiveDate) -> (i64, bool) {
        let from_start = d.signed_duration_since(self.starts_on).num_days();
        match self.schedule {
            Schedule::Daily => (from_start, true),
            Schedule::Weekdays { days } => {
                let week = monday(d).signed_duration_since(monday(self.starts_on)).num_days() / 7;
                let today = d.weekday().number_from_monday();
                let so_far = days.iter().filter(|x| **x <= today).count() as i64;
                (week * days.len() as i64 + so_far - 1, days.contains(&today))
            }
            Schedule::TimesAWeek { .. } => (monday(d).signed_duration_since(monday(self.starts_on)).num_days() / 7, true),
            Schedule::Every { days } => (from_start.div_euclid(i64::from((*days).max(1))), true),
            Schedule::Monthly { .. } => (i64::from(d.year()) * 12 + i64::from(d.month0()), true),
        }
    }

    /// `checks` has how often it was done on each day.
    pub fn streak(&self, checks: &BTreeMap<NaiveDate, i64>, today: NaiveDate) -> Streak {
        if today < self.starts_on || !is_valid(self.schedule) {
            return Streak { due_today: false, now: 0, best: 0 };
        }
        let done = |d: &NaiveDate| checks.get(d).is_some_and(|n| *n >= self.target.max(1));
        let mut days: BTreeMap<i64, u32> = BTreeMap::new();
        for d in checks.range(self.starts_on..=today).map(|c| c.0).filter(|d| done(d)) {
            if let (n, true) = self.period(*d) {
                *days.entry(n).or_default() += 1;
            }
        }
        let needed = if let Schedule::TimesAWeek { times } = self.schedule { *times } else { 1 };
        let (mut run, mut last, mut best) = (0, None, 0);
        for n in days.iter().filter(|(_, days)| **days >= needed).map(|(n, _)| *n) {
            run = if last == Some(n - 1) { run + 1 } else { 1 };
            (last, best) = (Some(n), best.max(run));
        }
        let (current, open) = self.period(today);
        let met = last == Some(current);
        let now = if met || (open && last == Some(current - 1)) { run } else { 0 };
        let its_day = match self.schedule {
            // Late is better than never.
            Schedule::Monthly { day } => today.day() >= *day || plus(today, 1).is_some_and(|t| t.month() != today.month()),
            _ => open,
        };
        Streak { due_today: its_day && !met && !done(&today), now, best }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::day;

    /// `days` are those of January 2026, which began on a Thursday. Gives "now best", and "!" if it is due.
    fn look(schedule: &Schedule, days: &[u32], today: &str) -> String {
        let checks = days.iter().map(|d| (NaiveDate::from_ymd_opt(2026, 1, *d).unwrap(), 1)).collect();
        show(schedule, 1, &checks, today)
    }
    fn show(schedule: &Schedule, target: i64, checks: &BTreeMap<NaiveDate, i64>, today: &str) -> String {
        assert!(is_valid(schedule));
        let s = Habit { schedule, target, starts_on: day("2026-01-01").unwrap() }.streak(checks, day(today).unwrap());
        format!("{} {}{}", s.now, s.best, if s.due_today { "!" } else { "" })
    }

    #[test]
    fn every_day() {
        let s = Schedule::Daily;
        assert_eq!(look(&s, &[], "2026-01-01"), "0 0!");
        assert_eq!(look(&s, &[1, 2, 3], "2026-01-03"), "3 3");
        assert_eq!(look(&s, &[1, 2, 3], "2026-01-04"), "3 3!", "today is not over");
        assert_eq!(look(&s, &[1, 2, 3], "2026-01-05"), "0 3!");
        assert_eq!(look(&s, &[1, 2, 3, 5], "2026-01-05"), "1 3");
        assert_eq!(look(&s, &[1, 2, 3], "2025-12-31"), "0 0", "it has not begun");
        assert_eq!(look(&s, &[2, 3, 9], "2026-01-03"), "2 2", "a day in the future does not count");
    }
    #[test]
    fn several_times_a_day() {
        let at = |n| [(day("2026-01-01").unwrap(), 8), (day("2026-01-02").unwrap(), n)].into();
        assert_eq!(show(&Schedule::Daily, 8, &at(7), "2026-01-02"), "1 1!");
        assert_eq!(show(&Schedule::Daily, 8, &at(9), "2026-01-02"), "2 2");
    }
    #[test]
    fn on_some_weekdays() {
        let s = Schedule::Weekdays { days: vec![5, 1, 3] }; // the 2nd is a Friday
        assert_eq!(look(&s, &[2, 5, 7], "2026-01-08"), "3 3", "nothing to do on a Thursday");
        assert_eq!(look(&s, &[2, 5, 7], "2026-01-09"), "3 3!");
        assert_eq!(look(&s, &[2, 5, 7], "2026-01-10"), "0 3", "Friday was missed, and Saturday is too late");
        assert_eq!(look(&s, &[2, 6, 7], "2026-01-07"), "1 1", "Tuesday does not count for Monday");
        assert_eq!(look(&s, &[2, 5, 7, 9, 12], "2026-01-13"), "5 5");
    }
    #[test]
    fn so_many_times_a_week() {
        let s = Schedule::TimesAWeek { times: 2 };
        assert_eq!(look(&s, &[2, 3, 5, 11], "2026-01-11"), "2 2");
        assert_eq!(look(&s, &[2, 3, 5, 11], "2026-01-12"), "2 2!");
        assert_eq!(look(&s, &[2, 3, 5, 11, 13], "2026-01-13"), "2 2", "once today is enough, but the week is not done");
        assert_eq!(look(&s, &[2, 3, 5, 11, 13], "2026-01-14"), "2 2!");
        assert_eq!(look(&s, &[2, 3, 5, 11, 13], "2026-01-19"), "0 2!");
    }
    #[test]
    fn every_few_days() {
        let s = Schedule::Every { days: 3 }; // 1-3, 4-6, 7-9, ..
        assert_eq!(look(&s, &[1, 6, 7], "2026-01-09"), "3 3");
        assert_eq!(look(&s, &[1, 6, 7], "2026-01-10"), "3 3!");
        assert_eq!(look(&s, &[1, 6, 7], "2026-01-13"), "0 3!");
    }
    #[test]
    fn every_month() {
        let s = Schedule::Monthly { day: 31 };
        assert_eq!(look(&s, &[20], "2026-01-31"), "1 1", "early is fine");
        assert_eq!(look(&s, &[31], "2026-02-27"), "1 1");
        assert_eq!(look(&s, &[31], "2026-02-28"), "1 1!", "the last day of a short month");
        assert_eq!(look(&s, &[31], "2026-03-01"), "0 1");
        let checks = [("2026-11-30", 1), ("2026-12-31", 1), ("2027-01-31", 1)].map(|(d, n)| (day(d).unwrap(), n)).into();
        assert_eq!(show(&s, 1, &checks, "2027-01-31"), "3 3");
    }
    #[test]
    fn schedules_that_make_no_sense() {
        for wrong in [Schedule::Weekdays { days: vec![] }, Schedule::Weekdays { days: vec![0] }, Schedule::Weekdays { days: vec![1, 1] }, Schedule::Weekdays { days: vec![8] }, Schedule::TimesAWeek { times: 0 }, Schedule::TimesAWeek { times: 8 }, Schedule::Every { days: 0 }, Schedule::Monthly { day: 32 }] {
            assert!(!is_valid(&wrong), "{wrong:?}");
            let h = Habit { schedule: &wrong, target: 1, starts_on: day("2026-01-01").unwrap() };
            assert_eq!(h.streak(&BTreeMap::new(), day("2026-01-09").unwrap()).best, 0);
        }
    }
}
