use chrono::{DateTime, NaiveDateTime, TimeZone};
use engage_core::{calendar::*, mail::Person};
use std::time::{Duration, Instant};

/// Time this thread worked, as others may use the computer too.
struct Work(Instant, Option<u64>);
impl Work {
    fn start() -> Work {
        Work(Instant::now(), Self::now())
    }
    fn now() -> Option<u64> {
        std::fs::read_to_string("/proc/thread-self/schedstat").ok()?.split(' ').next()?.parse().ok()
    }
    fn took(&self) -> Duration {
        self.1.zip(Self::now()).map_or(self.0.elapsed(), |(a, b)| Duration::from_nanos(b - a))
    }
}
const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;

/// `2026-03-29 02:30` in a zone. Of two equal times the first.
fn at(s: &str, zone: &str) -> i64 {
    let tz: chrono_tz::Tz = zone.parse().unwrap();
    tz.from_local_datetime(&NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M").unwrap()).earliest().expect("this time exists").timestamp_millis()
}
fn show(t: i64, zone: &str) -> String {
    DateTime::from_timestamp_millis(t).unwrap().with_timezone(&zone.parse::<chrono_tz::Tz>().unwrap()).format("%m-%d %H:%M").to_string()
}
fn event(start: &str, zone: &str, rule: &str) -> Event {
    let starts_at = at(start, zone);
    let mut e = Event {
        id: "e".into(),
        uid: "e@x".into(),
        title: "Event".into(),
        starts_at,
        ends_at: starts_at + HOUR,
        time_zone: zone.into(),
        repeats: (!rule.is_empty()).then(|| rule.into()),
        state: "confirmed".into(),
        busy: true,
        ..Event::default()
    };
    e.over_at = over_at(&e);
    e
}
fn days(start: &str, end: &str, rule: &str) -> Event {
    let mut e = event(&format!("{start} 00:00"), "UTC", rule);
    e.all_day = true;
    e.time_zone = "Asia/Kolkata".into();
    e.ends_at = at(&format!("{end} 00:00"), "UTC");
    e.over_at = over_at(&e);
    e
}
fn starts(e: &Event, from: &str, until: &str) -> Vec<String> {
    let zone = if e.all_day { "UTC" } else { &e.time_zone };
    occurrences(std::slice::from_ref(e), at(from, "UTC"), at(until, "UTC")).iter().map(|o| show(o.starts_at, zone)).collect()
}
const YEAR_2026: (&str, &str) = ("2026-01-01 00:00", "2027-01-01 00:00");

#[test]
fn one_event() {
    let e = event("2026-01-05 10:00", "UTC", "");
    let n = |from: &str, until: &str| occurrences(std::slice::from_ref(&e), at(from, "UTC"), at(until, "UTC")).len();
    assert_eq!((n("2026-01-05 10:59", "2026-01-06 00:00"), n("2026-01-05 11:00", "2026-01-06 00:00")), (1, 0), "until its end");
    assert_eq!((n("2026-01-01 00:00", "2026-01-05 10:01"), n("2026-01-01 00:00", "2026-01-05 10:00")), (1, 0));
    assert_eq!(e.over_at, e.ends_at);
    let mut point = e.clone();
    point.ends_at = point.starts_at;
    assert_eq!(occurrences(&[point.clone()], point.starts_at, point.starts_at + 1).len(), 1, "without a length");
}

#[test]
fn changes_of_the_clocks() {
    let berlin = event("2026-03-27 02:30", "Europe/Berlin", "FREQ=DAILY;COUNT=5");
    assert_eq!(starts(&berlin, YEAR_2026.0, YEAR_2026.1), ["03-27 02:30", "03-28 02:30", "03-29 03:30", "03-30 02:30", "03-31 02:30"]);
    // 02:30 is there twice.
    let autumn = event("2026-10-24 02:30", "Europe/Berlin", "FREQ=DAILY;COUNT=3");
    let all: Vec<_> = occurrences(std::slice::from_ref(&autumn), 0, i64::MAX).iter().map(|o| o.starts_at).collect();
    assert_eq!((all[1] - all[0], all[2] - all[1]), (24 * HOUR, 25 * HOUR));
    // There is no midnight on this day. `rrule` leaves it out.
    let santiago = event("2026-09-04 00:15", "America/Santiago", "FREQ=DAILY;COUNT=4");
    assert_eq!(starts(&santiago, YEAR_2026.0, YEAR_2026.1), ["09-04 00:15", "09-05 00:15", "09-06 01:15", "09-07 00:15"]);
    // Half an hour, in the south.
    let lord_howe = event("2026-10-03 02:10", "Australia/Lord_Howe", "FREQ=DAILY;COUNT=3");
    assert_eq!(starts(&lord_howe, YEAR_2026.0, YEAR_2026.1), ["10-03 02:10", "10-04 02:40", "10-05 02:10"]);
    // The same hour here is another hour for others.
    let weekly = event("2026-03-23 09:00", "Europe/London", "FREQ=WEEKLY;COUNT=2");
    let utc: Vec<_> = occurrences(std::slice::from_ref(&weekly), 0, i64::MAX).iter().map(|o| show(o.starts_at, "UTC")).collect();
    assert_eq!(utc, ["03-23 09:00", "03-30 08:00"]);
    let hourly = event("2026-03-29 00:30", "Europe/Berlin", "FREQ=HOURLY;COUNT=4");
    assert_eq!(starts(&hourly, YEAR_2026.0, YEAR_2026.1), ["03-29 00:30", "03-29 01:30", "03-29 03:30", "03-29 04:30"]);
    // A series that begins at the second 02:30.
    let mut second = autumn.clone();
    second.starts_at = at("2026-10-25 01:30", "UTC");
    second.ends_at = second.starts_at + HOUR;
    assert_eq!(occurrences(&[second.clone()], 0, i64::MAX).iter().map(|o| show(o.starts_at, "UTC")).collect::<Vec<_>>(), ["10-25 01:30", "10-26 01:30", "10-27 01:30"]);
}

#[test]
fn days_that_do_not_exist() {
    assert_eq!(starts(&event("2026-01-31 10:00", "UTC", "FREQ=MONTHLY"), YEAR_2026.0, YEAR_2026.1).len(), 7, "only months with a 31st");
    assert_eq!(starts(&event("2026-01-31 10:00", "UTC", "FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3"), YEAR_2026.0, YEAR_2026.1), ["01-31 10:00", "02-28 10:00", "03-31 10:00"]);
    let leap = event("2024-02-29 10:00", "UTC", "FREQ=YEARLY;COUNT=3");
    assert_eq!(leap.over_at, at("2032-02-29 11:00", "UTC"));
    assert_eq!(event("2096-02-29 10:00", "UTC", "FREQ=YEARLY;COUNT=2").over_at, at("2104-02-29 11:00", "UTC"), "2100 has no 29 February");
    assert_eq!(starts(&event("2024-09-18 05:00", "UTC", "FREQ=WEEKLY;BYDAY=TU,TH;BYSETPOS=2;COUNT=3"), "2024-01-01 00:00", "2025-01-01 00:00"), ["09-18 05:00", "09-19 05:00", "09-26 05:00"]);
    // Never. Only the start itself is left.
    for never in ["FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30", "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=31", "FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=30;BYHOUR=3;COUNT=9"] {
        let start = Work::start();
        assert_eq!(starts(&event("2026-01-01 10:00", "UTC", never), YEAR_2026.0, "2199-01-01 00:00"), ["01-01 10:00"], "{never}");
        assert!(start.took() < Duration::from_secs(2));
    }
}

/// Then the last one is known, also if there is only the start. Only what takes too long to find out is `FOREVER`.
#[test]
fn the_end_of_a_series() {
    for never in ["FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30;COUNT=5", "FREQ=MONTHLY;BYMONTH=2;BYMONTHDAY=30;COUNT=5", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30;UNTIL=20990101"] {
        let e = event("2026-01-01 10:00", "UTC", never);
        assert_eq!(e.over_at, e.ends_at, "{never}");
    }
    let few = event("2190-01-01 10:00", "UTC", "FREQ=YEARLY;COUNT=50");
    assert_eq!(few.over_at, at("2199-01-01 11:00", "UTC"), "nothing repeats after 2200");
    assert_eq!(event("1900-01-01 10:00", "UTC", "FREQ=HOURLY;COUNT=4000000000").over_at, FOREVER);
    // Numbers from an app, larger than any time.
    let odd = Event { starts_at: 0, ends_at: i64::MAX, repeats: None, ..few };
    assert_eq!(over_at(&odd), FOREVER);
    assert_eq!((day_start(chrono::NaiveDate::MAX, "UTC"), day_start(chrono::NaiveDate::MIN, "Asia/Kolkata")), (None, None));
}

#[test]
fn whole_days() {
    let e = days("2026-01-30", "2026-02-01", "FREQ=WEEKLY;COUNT=3");
    let all = occurrences(std::slice::from_ref(&e), 0, i64::MAX);
    assert_eq!(all.iter().map(|o| (show(o.starts_at, "UTC"), (o.ends_at - o.starts_at) / DAY)).collect::<Vec<_>>(), [("01-30 00:00".into(), 2), ("02-06 00:00".into(), 2), ("02-13 00:00".into(), 2)]);
    assert_eq!(days("2026-01-30", "2026-01-31", "FREQ=DAILY;UNTIL=20260202").over_at, at("2026-02-03 00:00", "UTC"));
    assert_eq!(starts(&days("2026-12-25", "2026-12-26", "FREQ=YEARLY"), "2030-01-01 00:00", "2032-01-01 00:00").len(), 2);
}

#[test]
fn left_out_and_changed() {
    let mut e = event("2026-01-05 10:00", "Europe/Berlin", "FREQ=WEEKLY;COUNT=5");
    let t = |s: &str| at(s, "Europe/Berlin");
    e.skipped = vec![t("2026-01-12 10:00")];
    let changed = |instead: &str, start: &str, state: &str| Event {
        id: format!("c{instead}"),
        series_id: Some("e".into()),
        instead_of: Some(t(instead)),
        starts_at: t(start),
        ends_at: t(start) + HOUR,
        state: state.into(),
        repeats: None,
        ..e.clone()
    };
    let all = [e.clone(), changed("2026-01-19 10:00", "2026-01-20 15:00", "confirmed"), changed("2026-01-26 10:00", "2026-01-26 10:00", "cancelled"), changed("2026-03-01 10:00", "2026-03-01 10:00", "confirmed")];
    let list: Vec<_> = occurrences(&all, 0, i64::MAX).iter().map(|o| (show(o.starts_at, "Europe/Berlin"), show(o.original, "Europe/Berlin"))).collect();
    let pair = |a: &str, b: &str| (a.to_string(), b.to_string());
    assert_eq!(list, [pair("01-05 10:00", "01-05 10:00"), pair("01-20 15:00", "01-19 10:00"), pair("02-02 10:00", "02-02 10:00"), pair("03-01 10:00", "03-01 10:00")]);
    // In the week it was moved away from, there is nothing.
    assert!(occurrences(&all, t("2026-01-19 00:00"), t("2026-01-20 00:00")).is_empty());
    // The end does not count those that are left out.
    e.skipped = vec![t("2026-01-26 10:00"), t("2026-02-02 10:00")];
    assert_eq!(over_at(&e), t("2026-01-19 11:00"));
    e.repeats = Some("FREQ=WEEKLY;UNTIL=20260202T235959Z".into());
    assert_eq!(over_at(&e), t("2026-01-19 11:00"));
    e.repeats = Some("FREQ=WEEKLY".into());
    assert_eq!(over_at(&e), FOREVER);
    // Outlook: an occurrence at the time of the start that is left out as well.
    e.skipped = vec![e.starts_at];
    assert_eq!(occurrences(&[e.clone()], 0, t("2026-01-13 00:00")).len(), 1);
}

#[test]
fn all_from_here() {
    for (rule, zone) in [
        ("FREQ=DAILY;COUNT=30", "Europe/Berlin"), ("FREQ=DAILY;UNTIL=20260501T000000Z", "Europe/Berlin"), ("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=20", "America/New_York"),
        ("FREQ=MONTHLY;BYDAY=-1FR", "Asia/Kolkata"), ("FREQ=DAILY", "America/Santiago"), ("FREQ=HOURLY;INTERVAL=7;COUNT=60", "Europe/Berlin"), ("FREQ=DAILY;INTERVAL=3;BYHOUR=2,9", "Europe/Berlin"),
    ] {
        let mut e = event("2026-03-02 02:30", zone, rule);
        let until = at("2027-03-01 00:00", "UTC");
        let list = |e: &[Event]| occurrences(e, 0, until).iter().map(|o| (o.starts_at, o.ends_at)).collect::<Vec<_>>();
        let whole = list(&[e.clone()]);
        e.skipped = vec![whole[2].0, whole[whole.len() - 2].0];
        let all = list(&[e.clone()]);
        for (i, (start, _)) in all.iter().enumerate().skip(1) {
            let (mut before, mut after) = split(&e, *start).unwrap_or_else(|| panic!("{rule} at {i}"));
            assert_eq!((&before.id[..], &after.id[..]), ("e", ""));
            assert_ne!(before.uid, after.uid);
            after.id = "new".into();
            assert_eq!(before.over_at, all[i - 1].1, "{rule} at {i}");
            assert_eq!(after.over_at.min(until), e.over_at.min(until), "{rule} at {i}: {:?}", after.repeats);
            assert_eq!(list(&[before.clone(), after.clone()]), all, "{rule} at {i}: {:?} {:?}", before.repeats, after.repeats);
            // Through a file, nothing changes either.
            (before.edited_at, after.edited_at) = (0, 0);
            let file = read(write(&[before, after], &Head::default()).as_bytes(), "UTC").unwrap();
            assert_eq!(list(&file.events), all, "{rule} at {i}");
        }
        assert_eq!((split(&e, e.starts_at), split(&e, all[1].0 + 1)), (None, None));
    }
    assert_eq!(split(&event("2026-03-02 02:30", "UTC", ""), at("2026-03-02 02:30", "UTC")), None);
    let e = days("2026-01-01", "2026-01-02", "FREQ=DAILY");
    let (before, after) = split(&e, at("2026-01-10 00:00", "UTC")).unwrap();
    assert_eq!((before.repeats.as_deref(), after.repeats.as_deref()), (Some("FREQ=DAILY;UNTIL=20260109"), Some("FREQ=DAILY")));
}

#[test]
fn absurd_rules() {
    for bad in ["", "WEEKLY", "FREQ=", "FREQ=SOMETIMES", "FREQ=DAILY;BYDAY=XX", "FREQ=DAILY;BYMONTH=13", "FREQ=DAILY;BYMONTHDAY=0", "FREQ=DAILY;COUNT=-1", "FREQ=DAILY;UNTIL=tomorrow", "FREQ=WEEKLY;BYDAY=99MO", "FREQ=DAILY;BYDAY=ä", "FREQ=DAILY;BYDAY=aä", "FREQ=DAILY;BYDAY=»MO", "FREQ=DAILY;UNTIL=2026010»T1", "RSCALE=HEBREW;FREQ=YEARLY"] {
        assert!(matches!(check_rule(bad), Err(RuleError::Wrong { .. })), "{bad}");
    }
    for often in ["FREQ=SECONDLY", "FREQ=MINUTELY;COUNT=2", "FREQ=DAILY;BYHOUR=0,1,2,3,4,5;BYMINUTE=0,1,2,3,4,5;BYSECOND=0,1,2,3,4,5", "FREQ=HOURLY;BYMINUTE=0,10,20,30,40"] {
        assert_eq!(check_rule(often), Err(RuleError::TooOften), "{often}");
    }
    assert_eq!(check_rule(" rrule:freq=weekly;byday=mo,1mo,mo;interval=0;wkst=su;x-y=1; ").unwrap(), "FREQ=WEEKLY;BYDAY=MO,1MO;WKST=SU");
    // One that cannot be understood happens once.
    assert_eq!(starts(&event("2026-01-05 10:00", "UTC", "FREQ=SECONDLY"), YEAR_2026.0, YEAR_2026.1).len(), 1);
    let long = |n: i32| (1..=n).flat_map(|i| [i.to_string(), format!("-{i}")]).collect::<Vec<_>>().join(",");
    let absurd = [
        format!("FREQ=YEARLY;INTERVAL=1;BYMONTHDAY={};BYYEARDAY={};BYSETPOS=-366", long(31), long(366)),
        "FREQ=HOURLY;COUNT=4000000000".into(),
        "FREQ=HOURLY".into(),
        "FREQ=DAILY;INTERVAL=4294967295".into(),
        "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30;COUNT=4294967295".into(),
        "FREQ=DAILY;BYYEARDAY=366;BYDAY=MO;BYMONTH=2".into(),
    ];
    for rule in &absurd {
        let start = Work::start();
        let many: Vec<_> = (0..50).map(|i| Event { id: i.to_string(), ..event("1900-01-01 10:00", "Europe/Berlin", rule) }).collect();
        assert!(start.took() < Duration::from_secs(8), "{rule}: over_at took {:?}", start.took());
        let start = Work::start();
        assert!(occurrences(&many, at(YEAR_2026.0, "UTC"), at(YEAR_2026.1, "UTC")).len() <= 50 * 20_000);
        assert!(start.took() < Duration::from_secs(8), "{rule} took {:?}", start.took());
    }
    // The other events are still there.
    let mut all: Vec<_> = (0..300).map(|i| Event { id: i.to_string(), ..event("1900-01-01 10:00", "UTC", &absurd[4]) }).collect();
    all.push(Event { id: "good".into(), ..event("2020-01-01 10:00", "UTC", "FREQ=DAILY") });
    assert_eq!(occurrences(&all, at("2026-05-01 00:00", "UTC"), at("2026-05-08 00:00", "UTC")).len(), 7);
    for t in [at("2250-01-01 00:00", "UTC"), i64::MIN, i64::MAX, -1 << 60, 1 << 60] {
        let e = Event { starts_at: t, ends_at: t, ..event("2026-01-01 10:00", "UTC", "FREQ=DAILY") };
        occurrences(&[e.clone()], i64::MIN, i64::MAX);
        over_at(&e);
        split(&e, t);
    }
}

/// Simple numbers that look random, the same each time.
struct Random(u64);
impl Random {
    fn below(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
    fn some(&mut self, chance: u64) -> bool {
        self.below(chance) == 0
    }
    fn list(&mut self, from: i64, to: i64) -> String {
        let n = self.below(3) + 1;
        (0..n).map(|_| from + self.below((to - from + 1) as u64) as i64).map(|i| if i == 0 { 1 } else { i }.to_string()).collect::<Vec<_>>().join(",")
    }
}
/// Compares thousands of made-up rules with another implementation. In UTC, as that one leaves out times
/// when the clocks change.
#[test]
fn the_same_as_rrule() {
    let mut r = Random(42);
    let (mut compared, mut events) = (0, 0);
    let mut seen = [0; 5];
    while compared < 4000 {
        let every = r.below(5) as usize;
        let mut rule = format!("FREQ={}", ["YEARLY", "MONTHLY", "WEEKLY", "DAILY", "HOURLY"][every]);
        if r.some(2) {
            rule += &format!(";INTERVAL={}", r.below(5) + 1);
        }
        let counted = r.some(2);
        if counted {
            rule += &format!(";COUNT={}", r.below(40) + 1);
        } else if r.some(2) {
            rule += &format!(";UNTIL={}{:02}{:02}T100000Z", 2024 + r.below(4), r.below(12) + 1, r.below(28) + 1);
        }
        if r.some(3) {
            rule += &format!(";BYMONTH={}", r.list(1, 12));
        }
        if r.some(3) && every != 2 {
            rule += &format!(";BYMONTHDAY={}", r.list(-31, 31));
        }
        if r.some(8) && every == 0 {
            rule += &format!(";BYYEARDAY={}", r.list(-366, 366));
        }
        let week = r.some(8) && every == 0;
        if week {
            // Weeks at the turn of the year are wrong there. See `numbers_of_weeks`.
            rule += &format!(";BYWEEKNO={}", r.list(2, 50));
        }
        // Without a day, they take the whole week. We take the day of the start.
        if week || r.some(2) {
            let n = r.below(3) + 1;
            let numbered = every <= 1 && !week && r.some(2);
            let days: Vec<_> = (0..n).map(|_| format!("{}{}", if numbered { r.list(-5, 5).split(',').next().unwrap().to_string() } else { String::new() }, ["MO", "TU", "WE", "TH", "FR", "SA", "SU"][r.below(7) as usize])).collect();
            rule += &format!(";BYDAY={}", days.join(","));
        }
        if r.some(5) && every != 4 {
            rule += &format!(";BYHOUR={}", r.list(1, 23));
        }
        if r.some(5) {
            rule += ";WKST=SU";
        }
        // For weeks they look only at the days after the start in the first one, which is not what RFC 5545 says.
        if r.some(6) && rule.contains(";BY") && every != 4 && every != 2 {
            rule += &format!(";BYSETPOS={}", r.list(-4, 4));
        }
        let start = format!("{}-{:02}-{:02} {:02}:00", 2020 + r.below(5), r.below(12) + 1, r.below(28) + 1, r.below(24));
        let line = format!("DTSTART:{}00Z\nRRULE:{rule}", start.replace(['-', ':'], "").replace(' ', "T"));
        let Ok(set) = line.parse::<rrule::RRuleSet>() else { continue };
        let e = event(&start, "UTC", &rule);
        let end = at("2029-01-01 00:00", "UTC");
        let mut theirs: Vec<i64> = set.into_iter().take_while(|t| t.timestamp_millis() < end).take(2000).map(|t| t.timestamp_millis()).collect();
        // They leave out a start that does not fit its rule, and count without it.
        if theirs.first() != Some(&e.starts_at) {
            theirs.insert(0, e.starts_at);
            if rule.contains(";COUNT=") && theirs.len() as u32 > rule.split(";COUNT=").nth(1).unwrap().split(';').next().unwrap().parse::<u32>().unwrap() {
                theirs.pop();
            }
        }
        let ours: Vec<i64> = occurrences(std::slice::from_ref(&e), 0, end).iter().map(|o| o.starts_at).take(theirs.len().max(2000)).collect();
        let print = |l: &[i64]| l.iter().take(8).map(|t| DateTime::from_timestamp_millis(*t).unwrap().to_string()).collect::<Vec<_>>();
        let n = ours.len().min(2000).min(theirs.len());
        assert!(ours[..n] == theirs[..n] && (n == 2000 || ours.len() == theirs.len()), "{line}\nours   {} {:?}\ntheirs {} {:?}", ours.len(), print(&ours), theirs.len(), print(&theirs));
        // A window in the middle has the same ones.
        let (from, until) = (at("2025-06-10 00:00", "UTC"), at("2025-09-20 00:00", "UTC"));
        let part: Vec<i64> = occurrences(std::slice::from_ref(&e), from, until).iter().map(|o| o.starts_at).collect();
        let all: Vec<i64> = occurrences(std::slice::from_ref(&e), 0, until).iter().map(|o| o.starts_at).collect();
        // One question gives at most 20,000.
        assert!(all.len() == 20_000 || part == all.into_iter().filter(|s| s + HOUR > from).collect::<Vec<_>>(), "{line}");
        if rule.contains("UNTIL") || counted {
            let all = occurrences(std::slice::from_ref(&e), 0, i64::MAX);
            assert!(all.len() == 20_000 || e.over_at == all.last().unwrap().ends_at, "{line}");
        }
        compared += 1;
        events += ours.len();
        seen[every] += 1;
    }
    println!("{compared} rules, {events} occurrences, by kind {seen:?}");
}

/// The first week is the one with 4 January in it.
#[test]
fn numbers_of_weeks() {
    use chrono::{Datelike, NaiveDate, Weekday};
    let first = event("1990-01-01 10:00", "UTC", "").starts_at;
    let end = at("2060-01-01 00:00", "UTC");
    for (name, begin) in [("MO", Weekday::Mon), ("SU", Weekday::Sun), ("WE", Weekday::Wed)] {
        let week_of = |d: NaiveDate| d - chrono::Duration::days(d.weekday().days_since(begin).into());
        let first_of = |year: i32| week_of(NaiveDate::from_ymd_opt(year, 1, 4).unwrap());
        // The number from the front and from behind, of each day.
        let days: Vec<(i64, i64, i64)> = (1..25_567)
            .map(|d| {
                let t = first + d * DAY;
                let day = DateTime::from_timestamp_millis(t).unwrap().date_naive();
                let year = (day.year() - 1..=day.year() + 1).rfind(|y| first_of(*y) <= day).unwrap();
                ((day - first_of(year)).num_days() / 7 + 1, (day - first_of(year + 1)).num_days().div_euclid(7), t)
            })
            .collect();
        for n in (-53..=53).filter(|n| *n != 0) {
            let e = event("1990-01-01 10:00", "UTC", &format!("FREQ=YEARLY;WKST={name};BYWEEKNO={n};BYDAY=MO,TU,WE,TH,FR,SA,SU"));
            let ours: Vec<i64> = occurrences(&[e], first, end).iter().map(|o| o.starts_at).filter(|t| *t > first).collect();
            let wanted: Vec<i64> = days.iter().filter(|(a, b, t)| (*a == n || *b == n) && *t < end).map(|d| d.2).collect();
            assert_eq!(ours, wanted, "{n} {name}");
        }
    }
}

const FILE: &str = "\u{feff}BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Team\\, all\r\nX-WR-TIMEZONE:Europe/Berlin\r\n\
BEGIN:VTIMEZONE\r\nTZID:Our office\r\nBEGIN:STANDARD\r\nDTSTART:16010101T030000\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nRRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10\r\nEND:STANDARD\r\n\
BEGIN:DAYLIGHT\r\nDTSTART:16010101T020000\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\nRRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r\n\
BEGIN:VEVENT\r\nUID:w\r\nDTSTART;TZID=W. Europe Standard Time:20260105T100000\r\nDTEND;TZID=India Standard Time:20260105T153000\r\nSUMMARY:Weekly\r\nRRULE:FREQ=WEEKLY;UNTIL=20260201;\r\nEXDATE;VALUE=DATE:20260112\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:w\r\nRECURRENCE-ID;VALUE=DATE:20260119\r\nDTSTART;TZID=Our office:20260720T100000\r\nDURATION:PT30M\r\nSUMMARY:Weekly\\; moved\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:floating\r\nDTSTART:20260701T100000\r\nSUMMARY:No zone\r\nDESCRIPTION:one\r\ntwo\\nthree: four\r\n  five \u{c3}\r\n \u{a4}\r\nTRANSP:TRANSPARENT\r\nBEGIN:VALARM\r\nTRIGGER:-P1D\r\nDESCRIPTION:not of the event\r\nEND:VALARM\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:day\r\nDTSTART;VALUE=DATE:20260501\r\nSUMMARY:Holiday\r\nRDATE;VALUE=DATE:20260503,20260505\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:broken\r\nDTSTART:not a date\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:unclosed\r\nDTSTART:20260601T100000Z\r\nDTEND:20260531T100000Z\r\nSUMMARY:No end\r\n\
BEGIN:VEVENT\r\nDTSTART:20260602T100000Z\r\nSUMMARY:No id\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

#[test]
fn a_careless_file() {
    // A character over two lines, as bytes.
    let bytes: Vec<u8> = FILE.chars().flat_map(|c| if c as u32 >= 0x80 && c as u32 <= 0xff { vec![c as u8] } else { c.to_string().into_bytes() }).collect();
    let c = read(&bytes, "Asia/Kolkata").unwrap();
    assert_eq!((&c.name[..], c.time_zone.as_deref(), c.unreadable, c.cut), ("Team, all", Some("Europe/Berlin"), 1, false));
    let get = |id: &str| c.events.iter().find(|e| e.id == id).unwrap_or_else(|| panic!("{id} in {:?}", c.events.iter().map(|e| &e.id).collect::<Vec<_>>()));
    let berlin = |s| at(s, "Europe/Berlin");
    let w = get("w");
    assert_eq!((w.starts_at, w.ends_at, &w.time_zone[..]), (berlin("2026-01-05 10:00"), berlin("2026-01-05 11:00"), "Europe/Berlin"));
    assert_eq!((&w.skipped[..], w.over_at), (&[berlin("2026-01-12 10:00")][..], berlin("2026-01-26 11:00")));
    let moved = c.events.iter().find(|e| e.instead_of.is_some() && e.uid == "w").unwrap();
    assert_eq!((moved.instead_of, moved.starts_at, moved.ends_at, moved.series_id.as_deref()), (Some(berlin("2026-01-19 10:00")), berlin("2026-07-20 10:00"), berlin("2026-07-20 10:30"), Some("w")));
    assert_eq!(moved.title, "Weekly; moved");
    let f = get("floating");
    assert_eq!((f.starts_at, f.busy, f.reminders.as_deref()), (berlin("2026-07-01 10:00"), false, Some(&[1440][..])), "the zone of the file");
    assert_eq!(f.description, "one\ntwo\nthree: four five ä");
    assert!(get("day").all_day && get("day").ends_at - get("day").starts_at == DAY);
    assert_eq!(occurrences(&c.events, at("2026-05-01 00:00", "UTC"), at("2026-05-09 00:00", "UTC")).len(), 3, "RDATE");
    assert_eq!((get("unclosed").ends_at, &get("unclosed").title[..]), (get("unclosed").starts_at, "No end"));
    assert!(c.events.iter().any(|e| e.title == "No id" && e.uid.len() == 32));
    assert_eq!(read(&bytes, "UTC").unwrap(), c, "the same ids each time");
}
#[test]
fn not_calendars() {
    for bad in [&b""[..], b"<html>Sign in</html>", b"BEGIN:VCARD\r\nEND:VCARD", &[0xff; 100], b"BEGIN:VEVENT\r\nDTSTART:20260101\r\nEND:VEVENT"] {
        assert_eq!(read(bad, "UTC"), Err(NotACalendar));
    }
    assert_eq!(read(b"BEGIN:VCALENDAR\nEND:VCALENDAR", "UTC").unwrap().events, []);
    assert_eq!(invitation(b"BEGIN:VCALENDAR\nEND:VCALENDAR", "UTC"), None);
    let utf16: Vec<u8> = [0xff, 0xfe].into_iter().chain("BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20260101\nSUMMARY:ä\nEND:VEVENT".encode_utf16().flat_map(u16::to_le_bytes)).collect();
    assert_eq!(read(&utf16, "UTC").unwrap().events[0].title, "ä");
    assert_eq!(read(b"BEGIN:VCALENDAR\rBEGIN:VEVENT\rDTSTART:20260101\rSUMMARY:old Mac\rEND:VEVENT\rEND:VCALENDAR", "UTC").unwrap().events[0].title, "old Mac");
}
#[test]
fn names_of_zones() {
    for (name, wanted) in [
        ("Europe/Berlin", "Europe/Berlin"), ("europe/berlin", "Europe/Berlin"), ("Asia/Calcutta", "Asia/Kolkata"), ("India Standard Time", "Asia/Kolkata"), ("Pacific Standard Time", "America/Los_Angeles"),
        ("(UTC+01:00) Amsterdam, Berlin, Bern, Rome, Stockholm, Vienna", "Europe/Berlin"), ("/freeassociation.sourceforge.net/Tzfile/Europe/Berlin", "Europe/Berlin"),
        ("GMT+0530", "Asia/Kolkata"), ("UTC", "UTC"), ("Etc/UTC", "UTC"), ("GMT", "UTC"), ("+00:00", "UTC"),
    ] {
        assert_eq!(zone(name), Some(wanted), "{name}");
    }
    for bad in ["", "Nowhere", "Customized Time Zone", "+99:00", "UTC+", "GMT+123456"] {
        assert_eq!(zone(bad), None, "{bad}");
    }
    assert_eq!(day_start("2026-09-06".parse().unwrap(), "America/Santiago"), Some(at("2026-09-06 01:00", "America/Santiago")));
}

#[test]
fn files_and_back() {
    let asha = Person::new("Asha \"A\" Rao; x, y", "asha@example.org");
    let mut e = event("2026-03-02 09:30", "America/New_York", "FREQ=WEEKLY;BYDAY=MO,FR;WKST=SU");
    e.title = "Plan, review; \\ and ä 会議 ".repeat(8).trim().into();
    e.description = "line one\n\nEND:VEVENT\nline: three\\n".into();
    e.location = "Room 5".into();
    e.link = Some("https://meet.example.org/a?b=1;c=2".into());
    e.skipped = vec![at("2026-03-06 09:30", "America/New_York"), at("2026-03-09 09:30", "America/New_York")];
    e.organizer = Some(asha.clone());
    e.guests = [Answer::Waiting, Answer::Yes, Answer::No, Answer::Maybe].into_iter().enumerate().map(|(i, answer)| Guest { person: Person::new("", format!("g{i}@x.org")), answer, optional: i == 2 }).collect();
    e.reminders = Some(vec![10, 1440]);
    (e.state, e.busy, e.edited_at) = ("tentative".into(), false, 1_767_604_500_000);
    let day = Event { id: "d".into(), uid: "d".into(), ..days("2026-05-01", "2026-05-04", "FREQ=YEARLY;UNTIL=20300101") };
    let changed = Event { series_id: Some("e".into()), instead_of: Some(at("2026-03-13 09:30", "America/New_York")), repeats: None, skipped: vec![], starts_at: e.starts_at + 12 * DAY, ends_at: e.ends_at + 12 * DAY, ..e.clone() };
    let all = [e.clone(), day, changed];
    let text = write(&all, &Head { name: "A, b".into(), at: 1_767_604_500_000, ..Head::default() });
    assert!(text.split("\r\n").all(|l| l.len() <= 75) && !text.replace("\r\n", "").contains(['\r', '\n']), "{text}");
    let back = read(text.as_bytes(), "UTC").unwrap();
    assert_eq!((back.events.len(), &back.name[..], back.unreadable), (3, "A, b", 0), "{text}");
    for (a, b) in all.iter().zip(&back.events) {
        let mut b = b.clone();
        assert_eq!(b.series_id.is_some(), a.series_id.is_some());
        (b.id, b.series_id, b.over_at) = (a.id.clone(), a.series_id.clone(), a.over_at);
        if a.all_day {
            b.time_zone = a.time_zone.clone();
        }
        b.organizer = b.organizer.map(|o| Person { name: o.name.replace('\'', "\""), ..o });
        assert_eq!(&b, a);
    }
    // Outlook needs the rules of the zone.
    assert!(text.contains("BEGIN:VTIMEZONE\r\nTZID:America/New_York\r\n") && text.contains("TZOFFSETTO:-0400"), "{text}");
    let kolkata = write(&[event("2026-03-02 09:30", "Asia/Calcutta", "")], &Head::default());
    assert!(kolkata.contains("TZID:Asia/Kolkata\r\n") && kolkata.contains("DTSTART;TZID=Asia/Kolkata:20260302T093000"), "{kolkata}");
    // The second of two equal times.
    let mut second = event("2026-10-25 02:30", "Europe/Berlin", "");
    second.starts_at += HOUR;
    second.ends_at += HOUR;
    let text = write(&[second.clone()], &Head::default());
    assert_eq!(read(text.as_bytes(), "UTC").unwrap().events[0].starts_at, second.starts_at, "{text}");
}
#[test]
fn invitations_and_answers() {
    let ben = Person::new("Ben", "ben@example.com");
    let mut e = event("2026-03-02 09:30", "Europe/Berlin", "");
    e.organizer = Some(Person::new("Asha", "asha@example.org"));
    e.guests = vec![Guest { person: ben.clone(), ..Guest::default() }];
    e.reminders = Some(vec![10]);
    let send = |method| invitation(write(&[e.clone()], &Head { method, sequence: 3, at: 0, ..Head::default() }).as_bytes(), "UTC").unwrap();
    let request = send(Method::Request);
    assert_eq!((request.method, request.sequence, &request.events[0].reminders), (Method::Request, 3, &None), "reminders are private");
    let cancel = send(Method::Cancel);
    assert_eq!((cancel.method, &cancel.events[0].state[..]), (Method::Cancel, "cancelled"));
    // One occurrence of a series.
    let one = Event { series_id: Some("e".into()), instead_of: Some(e.starts_at), ..e.clone() };
    let answer = invitation(reply(&one, &ben, Answer::No, Some("Sorry\r\nATTENDEE:mailto:x@y.z"), 3, 0).as_bytes(), "UTC").unwrap();
    assert_eq!((answer.method, answer.events[0].instead_of, answer.events[0].guests.len()), (Method::Reply, Some(e.starts_at), 1));
    assert_eq!((answer.events[0].guests[0].answer, &answer.note[..]), (Answer::No, "Sorry\nATTENDEE:mailto:x@y.z"));
    assert!(sequence(1_767_604_500_000) < sequence(1_767_604_560_000) && sequence(0) == 0);
    let two = "BEGIN:VCALENDAR\nMETHOD:REQUEST\nBEGIN:VEVENT\nUID:a\nRECURRENCE-ID:20260108T100000Z\nDTSTART:20260108T120000Z\nEND:VEVENT\nBEGIN:VEVENT\nUID:a\nDTSTART:20260101T100000Z\nRRULE:FREQ=WEEKLY\nSEQUENCE:7\nEND:VEVENT\nBEGIN:VEVENT\nUID:other\nDTSTART:20260101\nEND:VEVENT\nEND:VCALENDAR";
    let i = invitation(two.as_bytes(), "UTC").unwrap();
    assert_eq!((i.events.len(), i.events[0].repeats.is_some(), i.sequence), (2, true, 7));
}
#[test]
fn nothing_can_be_smuggled_into_a_file() {
    let evil = "x\r\nATTENDEE:mailto:spy@evil.org\r\nEND:VEVENT\";:,\u{2028}\0";
    let mut e = event("2026-03-02 09:30", "Europe/Berlin", "FREQ=DAILY\r\nX:Y");
    (e.uid, e.title, e.description, e.location, e.link, e.time_zone) = (evil.into(), evil.into(), evil.into(), evil.into(), Some(evil.into()), evil.into());
    e.organizer = Some(Person::new(evil, evil));
    e.guests = vec![Guest { person: Person::new(evil, format!("a@b.org{evil}")), ..Guest::default() }];
    let text = write(&[e], &Head { method: Method::Request, name: evil.into(), ..Head::default() });
    assert_eq!(text.lines().filter(|l| l.starts_with("ATTENDEE")).count(), 1, "{text}");
    assert_eq!((text.matches("\r\nEND:VEVENT").count(), text.lines().filter(|l| l.starts_with("X")).count()), (1, 1), "{text}");
}
#[test]
fn large_files() {
    let mut text = String::from("BEGIN:VCALENDAR\r\n");
    for i in 0..60_000 {
        text += &format!("BEGIN:VEVENT\r\nUID:{i}\r\nDTSTART;TZID=Europe/Berlin:20{:02}0105T100000\r\nDURATION:PT1H\r\nSUMMARY:Event {i}\r\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=100\r\nEND:VEVENT\r\n", i % 90);
    }
    let start = Work::start();
    let c = read(text.as_bytes(), "UTC").unwrap();
    println!("{} MB, {} events in {:?}", text.len() / 1_000_000, c.events.len(), start.took());
    assert_eq!((c.events.len(), c.cut), (50_000, true));
    let start = Work::start();
    assert!(!occurrences(&c.events, at("2026-01-01 00:00", "UTC"), at("2027-01-01 00:00", "UTC")).is_empty());
    println!("a year of them in {:?}", start.took());
    // Input that makes careless readers slow.
    let event = |inside: &str| format!("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART:20260101T100000Z\r\n{inside}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
    let zone = |i: usize| format!("BEGIN:VTIMEZONE\r\nTZID:own {i}\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:+0111\r\nTZOFFSETTO:+0{}11\r\nRRULE:FREQ=YEARLY;BYDAY=1SU\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n", i % 9);
    for (name, text) in [
        ("continued lines", event(&"DESCRIPTION:x\r\n ".repeat(300_000))),
        ("broken lines", event(&"some text\r\n".repeat(500_000))),
        ("many days", event(&format!("RDATE:{}", "20260102T100000Z,".repeat(300_000)))),
        ("guests", event(&"ATTENDEE;CN=a:mailto:a@b.org\r\n".repeat(200_000))),
        ("deep", event(&"BEGIN:VALARM\r\n".repeat(200_000))),
        ("unclosed", "BEGIN:VCALENDAR\r\n".to_string() + &"BEGIN:VEVENT\r\nDTSTART:20260101\r\n".repeat(200_000)),
        ("own zones", "BEGIN:VCALENDAR\r\n".to_string() + &(0..20_000).map(zone).collect::<String>()),
        ("copies", "BEGIN:VCALENDAR\r\n".to_string() + &(0..100).map(|i| format!("BEGIN:VEVENT\r\nUID:{i}\r\nDTSTART:20260101T100000Z\r\nDESCRIPTION:{}\r\nRDATE:{}\r\nEND:VEVENT\r\n", "x".repeat(90_000), (0..4000).map(|m| format!("2026{:02}{:02}T{:02}{:02}00Z,", m % 12 + 1, m % 28 + 1, m % 24, m % 60)).collect::<String>())).collect::<String>()),
        ("absurd rules", "BEGIN:VCALENDAR\r\n".to_string() + &(0..5000).map(|i| format!("BEGIN:VEVENT\r\nUID:{i}\r\nDTSTART:20260101T100000Z\r\nRRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30;COUNT=9\r\nEND:VEVENT\r\n")).collect::<String>()),
    ] {
        let start = Work::start();
        read(text.as_bytes(), "UTC").unwrap();
        assert!(start.took() < Duration::from_secs(8), "{name} took {:?}", start.took());
        println!("{name}: {:?}", start.took());
    }
}

/// A file with these lines in it.
fn file(lines: &str) -> Calendar {
    read(format!("BEGIN:VCALENDAR\r\n{lines}\r\nEND:VCALENDAR\r\n").replace("\r\n", "\n").replace('\n', "\r\n").as_bytes(), "UTC").unwrap()
}
#[test]
fn what_stands_before_the_events() {
    for (text, method) in [("PUBLISH", Method::Publish), ("request", Method::Request), ("REPLY", Method::Reply), ("CANCEL", Method::Cancel), ("COUNTER", Method::Other)] {
        assert_eq!(file(&format!("METHOD:{text}")).method, method);
        assert!(method == Method::Other || method.as_str().eq_ignore_ascii_case(text));
    }
    assert_eq!(file("METHOD:COUNTER\nMETHOD:PUBLISH").method, Method::Publish);
    let c = file("X-WR-CALNAME:First\\, one\nNAME:Second\nX-WR-TIMEZONE:Nowhere");
    assert_eq!((&c.name[..], c.time_zone, c.method), ("First, one", None, Method::Publish));
    assert_eq!(NotACalendar.to_string(), "This is not a calendar.");
    assert!(RuleError::TooOften.to_string().contains("often") && check_rule("FREQ=x\ny").unwrap_err().to_string().ends_with(": FREQ=XY"));
}
#[test]
fn the_same_event_twice() {
    let one = |sequence: &str, title: &str| format!("BEGIN:VEVENT\nUID:a\nDTSTART:20260101T100000Z\n{sequence}\nSUMMARY:{title}\nEND:VEVENT\n");
    for (a, b, wanted) in [("SEQUENCE:2", "SEQUENCE:1", "first"), ("SEQUENCE:1", "SEQUENCE:2", "second"), ("SEQUENCE:1", "SEQUENCE:1", "second"), ("X-A:b", "X-A:b", "second")] {
        let c = file(&(one(a, "first") + &one(b, "second")));
        assert_eq!((c.events.len(), &c.events[0].title[..]), (1, wanted), "{a} {b}");
    }
}
#[test]
fn how_long_and_what_kind() {
    let event = |lines: &str| file(&format!("BEGIN:VEVENT\nUID:a\n{lines}\nEND:VEVENT")).events.remove(0);
    let length = |lines: &str| { let e = event(lines); (e.all_day, e.ends_at - e.starts_at) };
    const MINUTE: i64 = 60_000;
    for (lines, wanted) in [
        ("DTSTART:20260101T100000Z\nDURATION:P1W2DT3H4M5S", (false, 9 * DAY + 3 * HOUR + 4 * MINUTE + 5000)),
        ("DTSTART:20260101T100000Z\nDURATION:-PT1H", (false, 0)),
        ("DTSTART:20260101T100000Z", (false, 0)),
        ("DTSTART:20260101T100000Z\nDTEND;VALUE=DATE:20260103", (false, 38 * HOUR)),
        ("DTSTART:20260101T100000Z\nDTEND:22991231T100000Z", (false, 3660 * DAY)),
        ("DTSTART:20260101T100000+0200\nDTEND:20260101T100000-0130", (false, 3 * HOUR + 30 * MINUTE)),
        ("DTSTART;VALUE=DATE:20260101\nDTEND;VALUE=DATE:20260101", (true, DAY)),
        ("DTSTART;VALUE=DATE:20260101\nDTEND:20260102T120000Z", (true, DAY)),
        ("DTSTART;VALUE=DATE:20260101\nDURATION:PT36H", (true, 2 * DAY)),
        ("DTSTART:20260101T000000Z\nDTEND:20260103T000000Z\nX-MICROSOFT-CDO-ALLDAYEVENT:TRUE", (true, 2 * DAY)),
        ("DTSTART:20260101T000000Z\nDTEND:20260103T000000Z", (false, 2 * DAY)),
        ("DTSTART:20260101T000000Z\nDTEND:20260103T010000Z\nX-MICROSOFT-CDO-ALLDAYEVENT:TRUE", (false, 49 * HOUR)),
        ("DTSTART:20260101T010000Z\nX-MICROSOFT-CDO-ALLDAYEVENT:TRUE", (false, 0)),
        ("DTSTART:20260101T000000Z\nX-MICROSOFT-CDO-ALLDAYEVENT:TRUE", (true, DAY)),
    ] {
        assert_eq!(length(lines), wanted, "{lines}");
    }
    let start = "DTSTART:20260101T100000Z\n";
    let get = |lines: &str| event(&format!("{start}{lines}"));
    assert_eq!(["CONFIRMED", "TENTATIVE", "CANCELLED", "NEEDS-ACTION"].map(|s| get(&format!("STATUS:{s}")).state), ["confirmed", "tentative", "cancelled", "confirmed"]);
    assert_eq!(["TRANSP:OPAQUE", "TRANSP:TRANSPARENT", "X-MICROSOFT-CDO-BUSYSTATUS:FREE", "X-MICROSOFT-CDO-BUSYSTATUS:BUSY"].map(|s| get(s).busy), [true, false, false, true]);
    assert_eq!((get("CREATED:20250101T000000Z").edited_at, get("CREATED:20250101T000000Z\nLAST-MODIFIED:20250102T000000Z").edited_at), (at("2025-01-01 00:00", "UTC"), at("2025-01-02 00:00", "UTC")));
    // The place of the meeting before the page of the event, and only links of the web.
    for (lines, wanted) in [
        ("URL:https://x.org/page\nCONFERENCE;VALUE=URI:https://meet.x.org/1", Some("https://meet.x.org/1")), ("URL:https://x.org/page\nX-GOOGLE-CONFERENCE:https://meet.google.com/1", Some("https://meet.google.com/1")),
        ("URL:https://x.org/page\nX-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.x.org/1", Some("https://teams.x.org/1")), ("URL:https://x.org/page", Some("https://x.org/page")), ("URL:javascript:alert(1)", None), ("URL:file:///etc/passwd", None),
    ] {
        assert_eq!(get(lines).link.as_deref(), wanted, "{lines}");
    }
    let alarm = |t: &str| get(&format!("DTEND:20260101T110000Z\nBEGIN:VALARM\n{t}\nEND:VALARM")).reminders;
    for (t, wanted) in [
        ("TRIGGER:-PT15M", Some(vec![15])), ("TRIGGER:PT15M", Some(vec![0])), ("TRIGGER;RELATED=END:-PT70M", Some(vec![10])), ("TRIGGER;VALUE=DATE-TIME:20260101T090000Z", Some(vec![60])), ("TRIGGER;VALUE=DATE-TIME:19760401T005545Z", None), ("TRIGGER:-P366D", Some(vec![527_040])),
        ("TRIGGER:-P367D", None), ("ACTION:DISPLAY", None), ("TRIGGER:-PT5M\nEND:VALARM\nBEGIN:VALARM\nTRIGGER:-PT5M\nEND:VALARM\nBEGIN:VALARM\nTRIGGER:-PT1M", Some(vec![5, 1])),
    ] {
        assert_eq!(alarm(t), wanted, "{t}");
    }
}
#[test]
fn guests_and_organizer() {
    let e = file("BEGIN:VEVENT\nUID:a\nDTSTART:20260101T100000Z\nORGANIZER;CN=Asha;EMAIL=asha@x.org:urn:uuid:1\nATTENDEE;CN=\"Rao, B\";PARTSTAT=ACCEPTED;ROLE=OPT-PARTICIPANT:MAILTO:b@x.org\nATTENDEE;CN=c@X.org;PARTSTAT=DECLINED;ROLE=REQ-PARTICIPANT:mailto:c@x.org\n\
        ATTENDEE;PARTSTAT=TENTATIVE;ROLE=NON-PARTICIPANT:mailto:d@x.org\nATTENDEE;PARTSTAT=DELEGATED:e@x.org\nATTENDEE;CN=Room:urn:uuid:2\nATTENDEE:mailto:not an address@x.org\nEND:VEVENT").events.remove(0);
    assert_eq!(e.organizer, Some(Person::new("Asha", "asha@x.org")));
    let list: Vec<_> = e.guests.iter().map(|g| (&g.person.name[..], &g.person.address[..], g.answer, g.optional)).collect();
    assert_eq!(list, [("Rao, B", "b@x.org", Answer::Yes, true), ("", "c@x.org", Answer::No, false), ("", "d@x.org", Answer::Maybe, true), ("", "e@x.org", Answer::Waiting, false)]);
}
#[test]
fn limits() {
    // One question for one event.
    let hourly = event("2020-01-01 00:00", "UTC", "FREQ=HOURLY");
    assert_eq!(occurrences(std::slice::from_ref(&hourly), 0, i64::MAX).len(), 20_000);
    let head = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART:20260101T100000Z\r\nEND:VEVENT\r\n";
    let with = |bytes: usize| read(format!("{head}{}", "X-A:bcdef\r\n".repeat(bytes / 11 + 1)).get(..bytes).unwrap().as_bytes(), "UTC").unwrap();
    assert_eq!((with(50_000_000).cut, with(50_000_001).cut, with(50_000_001).events.len()), (false, true, 1));
    // Of an event that is too large, the lines that do not fit are left out.
    let large = file(&format!("BEGIN:VEVENT\nUID:a\nDTSTART:20260101T100000Z\n{}DESCRIPTION:{}\nSUMMARY:late\nEND:VEVENT", format!("X-A:{}\n", "b".repeat(10_000)).repeat(40), "c".repeat(20_000)));
    assert_eq!((large.events.len(), &large.events[0].description[..], &large.events[0].title[..]), (1, "", "late"));
    let long = file(&format!("BEGIN:VEVENT\nUID:a\nDTSTART:20260101T100000Z\nDESCRIPTION:{}\n more\nEND:VEVENT", "ä".repeat(49_000)));
    assert_eq!(long.events[0].description.chars().count(), 49_004);
    // Pictures inside of a file.
    let picture = file(&format!("BEGIN:VEVENT\nUID:a\nDTSTART:20260101T100000Z\n{}DESCRIPTION:late\nEND:VEVENT", ["ATTACH", "IMAGE", "X-ALT-DESC"].map(|n| format!("{n};X=y:{}\n", "A".repeat(99_000)).repeat(4)).concat()));
    assert_eq!(picture.events[0].description, "late");
    assert_ne!(new_uid(), new_uid());
    assert!(new_uid().ends_with("@engage.twodb") && new_uid().len() == 45);
}

/// Not the zone of the file, nor the one that was asked for.
#[test]
fn zones_only_the_file_knows() {
    let read = |zone: &str| file(&format!("BEGIN:VTIMEZONE\nTZID:Ours\n{zone}\nEND:VTIMEZONE\nBEGIN:VEVENT\nUID:a\nDTSTART;TZID=Ours:20260720T100000\nEND:VEVENT")).events.remove(0).time_zone;
    let part = |kind: &str, start: &str, offset: &str, rule: &str| format!("BEGIN:{kind}\nDTSTART:{start}\nTZOFFSETFROM:+0000\nTZOFFSETTO:{offset}\n{rule}\nEND:{kind}");
    // By its rules.
    let new_york = part("STANDARD", "16010101T020000", "-0500", "RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11") + "\n" + &part("DAYLIGHT", "16010101T020000", "-0400", "RRULE:FREQ=YEARLY;BYDAY=2SU;BYMONTH=3");
    assert_eq!(read(&new_york), "America/New_York");
    // Without rules, with minutes.
    assert_eq!(read(&part("STANDARD", "19700101T000000", "+0530", "")), "Asia/Kolkata");
    assert_eq!(read(&part("STANDARD", "19700101T000000", "+0545", "")), "Asia/Kathmandu");
    assert_eq!(read(&part("STANDARD", "19700101T000000", "+0900", "")), "Asia/Tokyo");
    // By what the program says about it, although the rules are of another one.
    assert_eq!(read(&format!("X-LIC-LOCATION:Australia/Sydney\n{}", part("STANDARD", "19700101T000000", "+0900", ""))), "Australia/Sydney");
    // What only begins later does not count yet.
    let later = part("STANDARD", "19700101T000000", "+0900", "") + "\n" + &part("STANDARD", "20900101T000000", "+0530", "RRULE:FREQ=YEARLY") + "\n" + &part("STANDARD", "20900101T000000", "+0100", "");
    assert_eq!(read(&later), "Asia/Tokyo");
    // Nobody knows it.
    assert_eq!(read(&part("STANDARD", "19700101T000000", "+0111", "")), "UTC");
}
#[test]
fn more_occurrences_and_changed_days() {
    let c = file("BEGIN:VEVENT\nUID:a\nDTSTART:20260105T100000Z\nDURATION:PT1H\nRRULE:FREQ=WEEKLY;COUNT=3\nEXDATE:20260112T100000Z\nRDATE;VALUE=PERIOD:20260107T080000Z/PT1H,20260108T080000Z/20260108T090000Z\nEND:VEVENT");
    let more: Vec<_> = c.events.iter().filter(|e| e.id != "a").collect();
    let t = |s: &str| at(s, "UTC");
    assert_eq!(more.iter().map(|e| e.starts_at).collect::<Vec<_>>(), [t("2026-01-07 08:00"), t("2026-01-08 08:00")]);
    for e in more {
        assert_eq!((e.series_id.as_deref(), e.instead_of, e.over_at, e.ends_at - e.starts_at), (Some("a"), Some(e.starts_at), e.ends_at, HOUR));
        assert_eq!((&e.repeats, &e.skipped[..], &e.id[..]), (&None, &[][..], &format!("a/{}", e.starts_at)[..]));
    }
    // Only the day is said, and it was moved to another hour. Then with a time, which is another day here than in UTC.
    let instead = |id: &str| {
        let c = file(&format!("BEGIN:VEVENT\nUID:a\nDTSTART;TZID=Asia/Kolkata:20260105T043000\nRRULE:FREQ=DAILY\nEND:VEVENT\nBEGIN:VEVENT\nUID:a\nRECURRENCE-ID{id}\nDTSTART;TZID=Asia/Kolkata:20260109T150000\nEND:VEVENT"));
        show(c.events[1].instead_of.unwrap(), "Asia/Kolkata")
    };
    assert_eq!((instead(";VALUE=DATE:20260109"), instead(":20260108T230000Z")), ("01-09 04:30".into(), "01-09 04:30".into()));
    // A part of an event that never ends does not take the lines after the event.
    let c = file("BEGIN:VEVENT\nUID:a\nDTSTART:20260101T100000Z\nBEGIN:VALARM\nTRIGGER:-PT5M\nEND:VEVENT\nMETHOD:CANCEL");
    assert_eq!((c.method, &c.events[0].reminders), (Method::Cancel, &Some(vec![5])));
    assert_eq!(file("BEGIN:VEVENT\nDTSTART:20260101\nDESCRIPTION:a\tb\u{7}c\nEND:VEVENT").events[0].description, "a\tb c");
    // Left out, and the first of the new ones.
    let mut e = event("2026-01-05 10:00", "UTC", "FREQ=DAILY");
    e.skipped = vec![t("2026-01-06 10:00"), t("2026-01-08 10:00"), t("2026-01-10 10:00")];
    let (before, after) = split(&e, e.skipped[1]).unwrap();
    assert_eq!((&before.skipped[..], &after.skipped[..]), (&e.skipped[..1], &e.skipped[1..]));
}
/// Long ones do not take away from each other, as only absurd ones are cut short.
#[test]
fn long_series() {
    let all: Vec<_> = (0..200).map(|i| Event { id: i.to_string(), ..event("2020-01-01 10:00", "UTC", "FREQ=DAILY") }).collect();
    assert_eq!(occurrences(&all, at("2026-01-01 00:00", "UTC"), at("2036-01-01 00:00", "UTC")).len(), 200 * 3652);
    let c = file(&(0..80).map(|i| format!("BEGIN:VEVENT\nUID:{i}\nDTSTART:20260101T100000Z\nRRULE:FREQ=DAILY;COUNT=30000\nEND:VEVENT\n")).collect::<String>());
    assert!(c.events.iter().all(|e| e.over_at == e.starts_at + 29_999 * DAY), "{:?}", c.events.iter().position(|e| e.over_at == FOREVER));
    // Absurd ones are.
    let start = Work::start();
    let c = file(&(0..3000).map(|i| format!("BEGIN:VEVENT\nUID:{i}\nDTSTART:20260101T100000Z\nRRULE:FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=30;COUNT=9\nEND:VEVENT\n")).collect::<String>());
    assert!(c.events.len() == 3000 && start.took() < Duration::from_secs(8), "{:?}", start.took());
}
/// An event that is there many times takes the space of all its copies.
#[test]
fn copies_have_a_limit() {
    let days: String = (0..700).map(|m| format!("2027{:02}{:02}T{:02}0000Z,", m / 28 / 12 % 12 + 1, m % 28 + 1, m / 28 % 24)).collect();
    let guests = "ATTENDEE:mailto:a@b.org\n".repeat(10);
    let c = file(&(0..3).map(|i| format!("BEGIN:VEVENT\nUID:{i}\nDTSTART:20260101T100000Z\nDESCRIPTION:{}\n{guests}RDATE:{days}\nEND:VEVENT\n", "x".repeat(90_000))).collect::<String>());
    // 50 MB, each with 90,000 + 10 * 100 + 500.
    assert_eq!((c.events.len(), c.cut), (546 + 3, true));
}
#[test]
fn what_a_rule_may_say() {
    let ok = |r: &str| check_rule(r).ok();
    let minutes = |n: i32| (0..n).map(|i| i.to_string()).collect::<Vec<_>>().join(",");
    assert_eq!(ok("RSCALE=GREGORIAN;SKIP=OMIT;FREQ=DAILY;BYSECOND=30,5;BYMINUTE=59,0,;BYHOUR=23,0;BYDAY=-53SU,53MO").as_deref(), Some("FREQ=DAILY;BYHOUR=0,23;BYMINUTE=0,59;BYSECOND=5,30;BYDAY=-53SU,53MO"));
    assert_eq!(ok("FREQ=YEARLY;BYMONTH=12,1;BYWEEKNO=53,-53;BYYEARDAY=366,-366;BYMONTHDAY=31,-31;BYSETPOS=366,-366").as_deref(),
        Some("FREQ=YEARLY;BYMONTH=1,12;BYWEEKNO=-53,53;BYYEARDAY=-366,366;BYMONTHDAY=-31,31;BYSETPOS=-366,366"));
    for bad in ["FREQ=YEARLY;SKIP=BACKWARD", "FREQ=DAILY;RSCALE=CHINESE", "FREQ=DAILY;BYHOUR=24", "FREQ=DAILY;BYHOUR=-1", "FREQ=DAILY;BYMINUTE=60", "FREQ=DAILY;BYSECOND=60", "FREQ=DAILY;BYMONTH=0", "FREQ=DAILY;BYMONTH=-1", "FREQ=DAILY;BYMONTHDAY=32", "FREQ=DAILY;BYMONTHDAY=-32",
        "FREQ=DAILY;BYYEARDAY=367", "FREQ=DAILY;BYWEEKNO=54", "FREQ=DAILY;BYWEEKNO=0", "FREQ=DAILY;BYSETPOS=0", "FREQ=DAILY;BYDAY=54MO", "FREQ=DAILY;WKST=XX", "FREQ=DAILY;UNTIL=20260101T1000", "FREQ=DAILY;UNTIL=20260101T100000X", "FREQ=DAILY;UNTIL=17991231", "FREQ=DAILY;UNTIL=23000101"] {
        assert!(matches!(check_rule(bad), Err(RuleError::Wrong { .. })), "{bad}");
    }
    // 100 times a day, and not once more.
    for (rule, fits) in [
        (format!("FREQ=DAILY;BYHOUR=1,2;BYMINUTE={}", minutes(50)), true), (format!("FREQ=DAILY;BYHOUR=1,2;BYMINUTE={}", minutes(51)), false), (format!("FREQ=DAILY;BYMINUTE=1,2;BYSECOND={}", minutes(50)), true),
        (format!("FREQ=DAILY;BYMINUTE=1,2;BYSECOND={}", minutes(51)), false), (format!("FREQ=HOURLY;BYMINUTE={}", minutes(4)), true), (format!("FREQ=HOURLY;BYSECOND={}", minutes(5)), false),
    ] {
        assert_eq!(check_rule(&rule).is_ok(), fits, "{rule}");
        assert!(fits || check_rule(&rule) == Err(RuleError::TooOften));
    }
    for (length, fits) in [(4000, true), (4001, false)] {
        assert_eq!(ok(&format!("FREQ=DAILY;X={}", "x".repeat(length - 13))).is_some(), fits);
    }
    assert_eq!((check_rule("FREQ=MINUTELY"), check_rule("FREQ=SECONDLY")), (Err(RuleError::TooOften), Err(RuleError::TooOften)));
}
#[test]
fn the_last_one() {
    let last = |start: &str, rule: &str| { let e = event(start, "UTC", rule); if e.over_at == FOREVER { "never".into() } else { show(e.over_at - HOUR, "UTC") } };
    // On the clock of the event.
    assert_eq!(check_rule("FREQ=DAILY;UNTIL=20260110T100000").as_deref(), Ok("FREQ=DAILY;UNTIL=20260110T100000"));
    let berlin = event("2026-01-05 10:00", "Europe/Berlin", "FREQ=DAILY;UNTIL=20260110T100000");
    assert_eq!(berlin.over_at, at("2026-01-10 11:00", "Europe/Berlin"));
    // In the hour after the one that began last.
    assert_eq!(last("2026-01-01 09:50", "FREQ=HOURLY;BYMINUTE=20,50;UNTIL=20260101T103000Z"), "01-01 10:20");
    // The search ends at the end, and not only when it took too long.
    assert_eq!(last("2026-01-01 10:00", "FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=30;COUNT=3;UNTIL=20270101"), "01-01 10:00");
    assert_eq!(last("1900-01-01 10:00", "FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=30;UNTIL=21990101"), "never", "it took too long");
    assert_eq!(last("2026-01-01 10:00", "FREQ=DAILY;UNTIL=20251231"), "01-01 10:00", "the end is before the start");
}
#[test]
fn every_hour() {
    let e = event("2026-01-01 09:50", "Asia/Kolkata", "FREQ=HOURLY;INTERVAL=12;BYMINUTE=10,50;BYSECOND=0,30;COUNT=6");
    let all: Vec<_> = occurrences(std::slice::from_ref(&e), 0, i64::MAX).iter().map(|o| (o.starts_at - e.starts_at) / 1000).collect();
    let half = 12 * 3600;
    assert_eq!(all, [0, 30, half - 2400, half - 2370, half, half + 30]);
    assert_eq!(starts(&event("2026-01-01 09:50", "UTC", "FREQ=HOURLY;BYMINUTE=5,50;BYSETPOS=-1;COUNT=2"), YEAR_2026.0, YEAR_2026.1), ["01-01 09:50", "01-01 10:50"]);
    // The question ends inside of an hour that has one before that.
    let e = event("2026-01-01 09:50", "UTC", "FREQ=HOURLY;BYMINUTE=5,50");
    assert_eq!(starts(&e, "2026-01-01 09:00", "2026-01-01 11:06").len(), 4);
    assert_eq!(starts(&event("1960-01-01 09:50", "UTC", "FREQ=HOURLY;INTERVAL=5;COUNT=3"), "1960-01-01 00:00", "1961-01-01 00:00"), ["01-01 09:50", "01-01 14:50", "01-01 19:50"]);
    // With numbers of weeks, a number before the day means nothing.
    assert_eq!(starts(&event("2026-01-05 10:00", "UTC", "FREQ=YEARLY;BYWEEKNO=20;BYDAY=2MO;COUNT=2"), YEAR_2026.0, YEAR_2026.1), ["01-05 10:00", "05-11 10:00"]);
}
#[test]
fn what_is_written() {
    let mut e = event("2026-07-01 09:30", "America/New_York", "");
    let text = |e: &Event, method| write(std::slice::from_ref(e), &Head { method, at: 1_767_604_500_000, ..Head::default() });
    assert!(!text(&e, Method::Publish).contains("LAST-MODIFIED"), "it is not known");
    e.guests = [Answer::Waiting, Answer::Yes].map(|answer| Guest { person: Person::new("", "a @b\u{7}.org"), answer, optional: false }).into();
    let asked = |method| text(&e, method).replace("\r\n ", "").lines().filter(|l| l.starts_with("ATTENDEE")).map(|l| (l.contains(";RSVP=TRUE"), l.ends_with(":mailto:a@b.org"))).collect::<Vec<_>>();
    assert_eq!((asked(Method::Request), asked(Method::Cancel)), (vec![(true, true), (false, true)], vec![(false, true); 2]));
    // Exactly 75 bytes need no second line.
    let line = |n: usize| { let e = Event { title: "x".repeat(n), ..e.clone() }; text(&e, Method::Publish).lines().skip_while(|l| !l.starts_with("SUMMARY")).take(2).map(str::len).collect::<Vec<_>>() };
    assert_eq!((line(67)[0], line(67)[1] > 40, &line(68)[..]), (75, false, &[75, 2][..]));
    // The rules of a zone are those of the years the event is in: these are of 1990, and then of now.
    let zone = |start: &str| { let t = text(&event(start, "America/New_York", "FREQ=DAILY"), Method::Publish); t[t.find("BEGIN:VTIMEZONE").unwrap()..t.find("END:VTIMEZONE").unwrap()].to_string() };
    for (start, years) in [("1990-07-01 09:30", 1989..=2027), ("2026-07-01 09:30", 2025..=2027)] {
        let found: Vec<i32> = zone(start).lines().filter_map(|l| l.strip_prefix("DTSTART:")?.get(..4)?.parse().ok()).collect();
        println!("{start}: {found:?}\n{}", zone(start));
        assert!(!found.is_empty() && found.iter().all(|y| years.contains(y)), "{start}: {found:?}");
    }
}
#[test]
fn zones_as_a_distance() {
    for (name, wanted) in [("+5:30", Some("Asia/Kolkata")), ("UTC+9", Some("Asia/Tokyo")), ("+09", Some("Asia/Tokyo")), ("UTC-0700", Some("America/Phoenix")), ("−07:00", Some("America/Phoenix")), ("+0545", Some("Asia/Kathmandu")), ("+545", Some("Asia/Kathmandu")),
        ("+1500", None), ("+0060", None), ("+0099", None), ("+5x", None), ("5", None)] {
        assert_eq!(zone(name), wanted, "{name}");
    }
}
#[test]
fn small_things_in_files() {
    // A rule that says it is only text, and a zone that has changed a week ago.
    assert_eq!(file("BEGIN:VEVENT\nUID:a\nDTSTART:20260101T100000Z\nRRULE;VALUE=TEXT:FREQ=DAILY;COUNT=2\nEND:VEVENT").events[0].repeats.as_deref(), Some("FREQ=DAILY;COUNT=2"));
    let changed = (chrono::Utc::now() - chrono::Duration::days(7)).format("%Y%m%dT000000");
    let part = |start: &str, offset: &str| format!("BEGIN:STANDARD\nDTSTART:{start}\nTZOFFSETTO:{offset}\nEND:STANDARD\n");
    let c = file(&format!("BEGIN:VTIMEZONE\nTZID:Ours\n{}{}END:VTIMEZONE\nBEGIN:VEVENT\nUID:a\nDTSTART;TZID=Ours:20260720T100000\nEND:VEVENT", part("19700101T000000", "+0900"), part(&changed.to_string(), "+0530")));
    assert_eq!(c.events[0].time_zone, "Asia/Kolkata");
    // Not on a full minute.
    let mut e = event("2026-01-01 09:50", "UTC", "FREQ=HOURLY;COUNT=3");
    e.starts_at += 20_000;
    assert_eq!(occurrences(&[e.clone()], 0, i64::MAX).iter().map(|o| (o.starts_at - e.starts_at) / 1000).collect::<Vec<_>>(), [0, 3600, 7200]);
    // Rules of a zone for at most 50 years. 2007 has other ones, which come too late for this event.
    let old = write(&[event("1950-07-01 09:30", "America/New_York", "")], &Head { at: 1_767_604_500_000, ..Head::default() });
    assert!(old.contains("DTSTART:1987") && !old.contains("DTSTART:2007"), "{old}");
}
