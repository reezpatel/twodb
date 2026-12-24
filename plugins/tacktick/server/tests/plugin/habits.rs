use crate::*;
use twodb_sdk::Json;

pub fn habit(by: &str, name: &str) -> HabitRow {
    HabitRow {
        id: Id::new(), owner_id: user(by), name: name.into(), color: "#112233".into(), schedule: Json(Schedule::Daily), target: 1, goal_streak: None, remind_at: None, starts_on: "2026-06-01".into(),
        archived: false, place: "a0".into(),
    }
}
fn check(id: Id<HabitRow>, day: &str, undo: bool) -> CheckHabit {
    CheckHabit { id, day: day.into(), undo }
}

#[tokio::test]
async fn streaks_and_days() {
    let t = T::start().await;
    let h = HabitRow { target: 2, place: String::new(), ..habit("asha", "Water") };
    t.asha().call(SaveHabit { habit: h.clone() }).await.unwrap();
    // `today` comes from the caller, so tests can be in the past.
    let days = ["2026-06-07", "2026-06-08", "2026-06-08", "2026-06-09", "2026-06-09", TODAY];
    let mut last = 0;
    for d in days { last = t.asha().call(check(h.id, d, false)).await.unwrap_or_else(|e| panic!("{e}")).count; }
    assert_eq!(last, 1);
    let one = async |who: Caller<'_>, days| who.call(ListHabits { today: TODAY.into(), days }).await.unwrap().remove(0);
    let i = one(t.bob(), 3).await;
    assert_eq!((i.streak, i.best_streak, i.due_today, i.total), (2, 2, true, 6));
    assert_eq!(i.days.iter().map(|d| (&*d.day, d.count)).collect::<Vec<_>>(), [("2026-06-08", 2), ("2026-06-09", 2), (TODAY, 1)]);
    assert_eq!(t.asha().call(check(h.id, TODAY, false)).await.unwrap().count, 2);
    assert_eq!((one(t.asha(), 0).await.streak, one(t.asha(), 0).await.days.len()), (3, 0));
    for left in [1, 0, 0] { assert_eq!(t.asha().call(check(h.id, TODAY, true)).await.unwrap().count, left); }
    t.asha().call(SaveHabit { habit: HabitRow { archived: true, ..h.clone() } }).await.unwrap();
    assert!(!one(t.asha(), 0).await.due_today);
    let other_space = t.k.as_user("asha").in_space("home").call(ListHabits { today: TODAY.into(), days: 1 }).await.unwrap();
    assert!(other_space.is_empty());
}

#[tokio::test]
async fn nobody_else_changes_it() {
    let t = T::start().await;
    let h = habit("asha", "Run");
    t.asha().call(SaveHabit { habit: h.clone() }).await.unwrap();
    t.asha().call(check(h.id, "2026-06-02", false)).await.unwrap();
    for r in [t.bob().call(SaveHabit { habit: HabitRow { name: "x".into(), ..h.clone() } }).await, t.bob().call(DeleteHabit { id: h.id }).await] {
        assert!(["forbidden", "tacktick.not_yours"].contains(&&*r.unwrap_err().code));
    }
    refused(t.bob().call(check(h.id, "2026-06-02", false)).await, "tacktick.not_yours");
    refused(t.bob().call(check(h.id, "2026-06-02", true)).await, "tacktick.not_yours");
    let mut phone = t.phone("bob").await;
    phone.run("UPDATE tacktick__habit SET name = 'y'");
    phone.insert(&HabitCheckRow { habit_id: h.id, id: Id::new(), day: "2026-06-02".into(), at: 1 }, &[]);
    assert_eq!(phone.sync().await.refused.len(), 2);
    phone.run("DELETE FROM tacktick__habit_check");
    phone.sync().await;
    phone.run("DELETE FROM tacktick__habit");
    assert_eq!(phone.sync().await.refused.len(), 1);
    assert_eq!((t.count("habit WHERE name = 'Run'").await, t.count("habit_check").await), (1, 1));
    // In the name of somebody else.
    let work = t.k.space("work").await;
    phone.insert(&habit("asha", "Hers"), &[work]);
    assert_eq!((codes(&phone.sync().await).len(), t.count("habit").await), (2, 1), "the habit, and its space");
}

#[tokio::test]
async fn what_is_not_possible() {
    let t = T::start().await;
    let h = habit("asha", "Run");
    t.asha().call(SaveHabit { habit: h.clone() }).await.unwrap();
    let wrong: [fn(&mut HabitRow); 7] = [
        |h| h.schedule = Json(Schedule::TimesAWeek { times: 8 }), |h| h.schedule = Json(Schedule::Weekdays { days: vec![] }), |h| h.target = 0, |h| h.goal_streak = Some(0),
        |h| h.remind_at = Some("7".into()), |h| h.starts_on = "2026-02-30".into(), |h| h.name = String::new(),
    ];
    for f in wrong {
        let mut new = h.clone();
        f(&mut new);
        refused(t.asha().call(SaveHabit { habit: new }).await, "tacktick.invalid");
    }
    refused(t.asha().call(check(h.id, "2999-01-01", false)).await, "tacktick.invalid");
    refused(t.asha().call(check(h.id, "x", false)).await, "tacktick.invalid");
    refused(t.asha().call(check(Id::new(), TODAY, false)).await, "tacktick.not_found");
    refused(t.asha().in_space("home").call(SaveHabit { habit: habit("asha", "Two") }).await, "tacktick.invalid");
    t.asha().call(DeleteHabit { id: h.id }).await.unwrap();
    refused(t.asha().call(DeleteHabit { id: h.id }).await, "tacktick.not_found");
    assert_eq!(t.count("habit_check").await, 0);
}

#[tokio::test]
async fn both_devices_count() {
    let t = T::start().await;
    let h = habit("asha", "Water");
    t.asha().call(SaveHabit { habit: h.clone() }).await.unwrap();
    let (mut a, mut b) = (t.phone("asha").await, t.phone("asha").await);
    for d in [&mut a, &mut b] {
        d.insert(&HabitCheckRow { habit_id: h.id, id: Id::new(), day: "2026-06-02".into(), at: 1 }, &[]);
        assert_eq!(codes(&d.sync().await), Vec::<String>::new());
    }
    assert_eq!(t.asha().call(ListHabits { today: TODAY.into(), days: 30 }).await.unwrap()[0].days[0].count, 2);
}
