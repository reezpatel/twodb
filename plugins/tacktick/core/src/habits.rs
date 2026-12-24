//! Habits, check-ins and streaks.
use crate::{boards::put, day, habit::Habit, now, ours, read_day, store::{Changes, Rows}};
use chrono::{Days, NaiveDate};
use std::collections::{BTreeMap, HashMap};
use tacktick_api::*;
use twodb_contract::prelude::*;

pub fn list(s: &impl Rows, r: ListHabits) -> Result<Vec<HabitInfo>> {
    let today = read_day(&r.today)?;
    let first = today.checked_sub_days(Days::new(r.days.min(3660).into())).unwrap_or(today);
    let habits = s.all(HabitRow::query().order(HabitRow::PLACE.asc()))?;
    let mut checks: HashMap<_, BTreeMap<NaiveDate, i64>> = HashMap::new();
    for c in s.all(HabitCheckRow::query().filter(HabitCheckRow::HABIT_ID.is_in(habits.iter().map(|h| h.id))))? {
        if let Some(d) = day(&c.day) {
            *checks.entry(c.habit_id).or_default().entry(d).or_default() += 1;
        }
    }
    let info = |h: HabitRow| {
        let checks = checks.remove(&h.id).unwrap_or_default();
        let start = day(&h.starts_on).unwrap_or(today);
        let s = Habit { schedule: &h.schedule.0, target: h.target, starts_on: start }.streak(&checks, today);
        // `days` counts today as well.
        let days = checks.iter().filter(|(d, _)| **d > first && **d <= today).map(|(d, n)| DayCount { day: d.to_string(), count: *n as u32 }).collect();
        HabitInfo { days, due_today: s.due_today && !h.archived, streak: s.now, best_streak: s.best, total: checks.values().sum(), habit: h }
    };
    Ok(habits.into_iter().map(info).collect())
}
pub fn save(s: &impl Changes, r: SaveHabit) -> Result<()> {
    let new = HabitRow { owner_id: s.user()?, name: r.habit.name.trim().into(), ..r.habit };
    put(s, new)
}
pub fn delete(s: &impl Changes, r: DeleteHabit) -> Result<()> {
    s.delete::<HabitRow>(&r.id).map_err(ours)
}
pub fn check(s: &impl Changes, r: CheckHabit) -> Result<DayCount> {
    read_day(&r.day)?;
    s.get::<HabitRow>(&r.id)?.ok_or_else(crate::gone)?;
    let of_day = || s.all(HabitCheckRow::query().filter(HabitCheckRow::HABIT_ID.eq(r.id)).filter(HabitCheckRow::DAY.eq(r.day.clone())).order(HabitCheckRow::AT.asc()));
    match of_day()?.pop() {
        Some(last) if r.undo => s.delete::<HabitCheckRow>(&(r.id, last.id))?,
        None if r.undo => {}
        _ => s.insert(&HabitCheckRow { habit_id: r.id, id: Id::new(), day: r.day.clone(), at: now() })?,
    }
    Ok(DayCount { count: of_day()?.len() as u32, day: r.day.clone() })
}
