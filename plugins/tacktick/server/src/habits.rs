//! Habits, check-ins and streaks.
use crate::{Cx, Tacktick, Tx, boards::put, ours, now, read_day};
use chrono::{Days, NaiveDate};
use std::collections::{BTreeMap, HashMap};
use tacktick_api::*;
use tacktick_core::{day, habit::Habit};
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Tacktick>) {
    r.method(list);
    r.method(save);
    r.method(delete);
    r.method(check);
}

async fn list(cx: Cx, r: ListHabits) -> Result<Vec<HabitInfo>> {
    let today = read_day(&r.today)?;
    let first = today.checked_sub_days(Days::new(r.days.min(3660).into())).unwrap_or(today);
    cx.db()
        .tx(move |tx| {
            let habits = tx.all(HabitRow::query().order(HabitRow::PLACE.asc()))?;
            let mut checks: HashMap<_, BTreeMap<NaiveDate, i64>> = HashMap::new();
            for c in tx.all(HabitCheckRow::query().filter(HabitCheckRow::HABIT_ID.is_in(habits.iter().map(|h| h.id))))? {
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
        })
        .await
}
async fn save(cx: Cx, r: SaveHabit) -> Result<()> {
    let new = HabitRow { owner_id: cx.user()?, name: r.habit.name.trim().into(), ..r.habit };
    cx.db().tx(move |tx| put(tx, new)).await
}
async fn delete(cx: Cx, r: DeleteHabit) -> Result<()> {
    cx.db().delete::<HabitRow>(r.id).await.map_err(ours)
}
async fn check(cx: Cx, r: CheckHabit) -> Result<DayCount> {
    read_day(&r.day)?;
    cx.db()
        .tx(move |tx| {
            tx.get::<HabitRow>(&r.id)?.ok_or_else(crate::gone)?;
            let of_day = |tx: &Tx| tx.all(HabitCheckRow::query().filter(HabitCheckRow::HABIT_ID.eq(r.id)).filter(HabitCheckRow::DAY.eq(r.day.clone())).order(HabitCheckRow::AT.asc()));
            match of_day(tx)?.pop() {
                Some(last) if r.undo => tx.delete::<HabitCheckRow>(&(r.id, last.id))?,
                None if r.undo => {}
                _ => tx.insert(&HabitCheckRow { habit_id: r.id, id: Id::new(), day: r.day.clone(), at: now() })?,
            }
            Ok(DayCount { count: of_day(tx)?.len() as u32, day: r.day.clone() })
        })
        .await
}
