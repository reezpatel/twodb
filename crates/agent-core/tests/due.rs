use agent_core::{Poke, When, due::{after_given, new_poke}};
use chrono::DateTime;

const DAY: i64 = 86_400_000;
fn at(t: &str) -> i64 {
    DateTime::parse_from_rfc3339(t).unwrap().timestamp_millis()
}
fn poke(when: When, times: u32, now: i64) -> Result<Poke, String> {
    new_poke("p1".into(), "Go on.".into(), when, times, now).map_err(|e| {
        assert_eq!(e.code, "poke.wrong");
        e.message
    })
}
fn cron(cron: &str, zone: &str) -> When {
    When::Cron { cron: cron.into(), zone: zone.into() }
}
/// The next `count` times, each given at once.
fn times(c: &str, zone: &str, from: &str, count: usize) -> Vec<String> {
    let mut next = Some(poke(cron(c, zone), 1000, at(from)).unwrap());
    let mut all = vec![];
    while let Some(p) = next.take().filter(|_| all.len() < count) {
        let t = p.next.unwrap();
        all.push(DateTime::from_timestamp_millis(t).unwrap().with_timezone(&zone.parse::<chrono_tz::Tz>().unwrap()).to_rfc3339());
        next = after_given(&p, t);
    }
    all
}

#[test]
fn each_kind_has_its_first_time() {
    let next = |w| poke(w, 1, 5000).unwrap().next;
    assert_eq!(next(When::Now), Some(5000));
    assert_eq!(next(When::After { ms: 60_000 }), Some(65_000));
    assert_eq!(next(When::Job { job: "j1".into() }), None);
    assert_eq!(next(When::Command { command: "true".into(), every: 5000, until: 5001 }), Some(5000));
    let p = poke(cron("0 9 * * *", "Asia/Kolkata"), 3, at("2026-03-01T03:30:00Z")).unwrap();
    // 9:00 is right now, so it is tomorrow.
    assert_eq!(p.next, Some(at("2026-03-02T09:00:00+05:30")));
    assert_eq!((p.done, p.times, p.paused, p.created, p.due), (0, 3, false, at("2026-03-01T03:30:00Z"), None));
}

#[test]
fn wrong_ones_are_refused_with_a_reason() {
    let command = |command: &str, every, until| When::Command { command: command.into(), every, until };
    for (when, times, why) in [
        (When::Now, 0, "from 1 to 1000"),
        (cron("0 9 * * *", "UTC"), 1001, "from 1 to 1000"),
        (When::Now, 2, "Only a poke with `cron`"),
        (When::After { ms: 1 }, 2, "Only a poke with `cron`"),
        (When::Job { job: "j".into() }, 2, "Only a poke with `cron`"),
        (command("true", 5000, 9000), 2, "Only a poke with `cron`"),
        (When::After { ms: -1 }, 1, "0 to 366 days"),
        (When::After { ms: 366 * DAY + 1 }, 1, "0 to 366 days"),
        (When::After { ms: i64::MAX }, 1, "0 to 366 days"),
        (When::Job { job: " ".into() }, 1, "`job` is empty"),
        (command("", 5000, 9000), 1, "`command` is empty"),
        (command("true", 4999, 9000), 1, "at least 5 seconds"),
        (command("true", 5000, 1000), 1, "in the future"),
        (command("true", 5000, 367 * DAY), 1, "366 days away"),
        (cron("0 9 * * *", "Mars/Base"), 1, "no time zone `Mars/Base`"),
        (cron("0 9 * * * *", "UTC"), 1, "5 fields"),
        (cron("0 9 * *", "UTC"), 1, "5 fields"),
        (cron("@daily", "UTC"), 1, "5 fields"),
        (cron("61 9 * * *", "UTC"), 1, "5 fields"),
        (cron("0 0 30 2 *", "UTC"), 1, "never happens"),
    ] {
        let shown = format!("{when:?}");
        let e = poke(when, times, 1000).expect_err(&shown);
        assert!(e.contains(why), "{shown}: {e}");
    }
    let prompt = |p: String| new_poke("p".into(), p, When::Now, 1, 0).map_err(|e| e.message);
    assert!(prompt(" \n".into()).unwrap_err().contains("is empty"));
    assert!(prompt("ä".repeat(20_000)).is_ok());
    assert!(prompt("a".repeat(20_001)).unwrap_err().contains("20000 characters"));
}

#[test]
fn the_limits_themselves_are_fine() {
    assert!(poke(When::After { ms: 366 * DAY }, 1, 7).is_ok());
    assert!(poke(When::After { ms: 0 }, 1, 7).is_ok());
    assert!(poke(cron("* * * * *", "UTC"), 1000, 7).is_ok());
    assert!(poke(When::Command { command: "x".into(), every: 5000, until: 7 + 366 * DAY }, 1, 7).is_ok());
}

#[test]
fn comes_as_often_as_told_and_then_never_again() {
    let mut p = poke(cron("0 9 * * *", "UTC"), 5, at("2026-01-01T00:00:00Z")).unwrap();
    let mut given = 1;
    while let Some(next) = after_given(&p, p.next.unwrap()) {
        assert_eq!(next.next.unwrap() - p.next.unwrap(), DAY);
        assert_eq!(next.done, given);
        p = next;
        given += 1;
    }
    assert_eq!(given, 5);
    assert_eq!(after_given(&poke(When::After { ms: 5 }, 1, 0).unwrap(), 5), None);
}

#[test]
fn missed_times_are_left_out_and_do_not_count() {
    let mut p = poke(cron("0 * * * *", "UTC"), 5, at("2026-01-01T00:30:00Z")).unwrap();
    p.due = Some("late".into());
    // Off for a day.
    let next = after_given(&p, at("2026-01-02T00:30:00Z")).unwrap();
    assert_eq!((next.next, next.done, next.due), (Some(at("2026-01-02T01:00:00Z")), 1, None));
}

#[test]
fn a_clock_set_back_does_not_give_it_twice() {
    let p = poke(cron("0 9 * * *", "UTC"), 5, at("2026-01-01T00:00:00Z")).unwrap();
    assert_eq!(after_given(&p, at("2026-01-01T08:00:00Z")).unwrap().next, Some(at("2026-01-02T09:00:00Z")));
}

#[test]
fn keeps_the_hour_when_summer_time_begins_and_ends() {
    let berlin = |c, from, n| times(c, "Europe/Berlin", from, n);
    assert_eq!(berlin("0 9 * * *", "2026-03-28T00:00:00Z", 3), ["2026-03-28T09:00:00+01:00", "2026-03-29T09:00:00+02:00", "2026-03-30T09:00:00+02:00"]);
    assert_eq!(berlin("0 9 * * *", "2026-10-24T00:00:00Z", 3), ["2026-10-24T09:00:00+02:00", "2026-10-25T09:00:00+01:00", "2026-10-26T09:00:00+01:00"]);
    // 2:30 does not exist on 29 March, and is there twice on 25 October. It comes once on each day.
    let day = |t: &String| t[..10].to_string();
    let spring = berlin("30 2 * * *", "2026-03-28T00:00:00Z", 3);
    assert_eq!(spring.iter().map(day).collect::<Vec<_>>(), ["2026-03-28", "2026-03-29", "2026-03-30"], "{spring:?}");
    let autumn = berlin("30 2 * * *", "2026-10-24T00:00:00Z", 3);
    assert_eq!(autumn.iter().map(day).collect::<Vec<_>>(), ["2026-10-24", "2026-10-25", "2026-10-26"], "{autumn:?}");
}
