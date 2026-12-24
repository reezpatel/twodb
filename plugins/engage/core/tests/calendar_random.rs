//! Whatever is in a file or a row: no panic and no endless work.
//! `ROUNDS=100000 cargo test -p engage-core --test calendar_random` looks longer.
use engage_core::{calendar::*, mail::Person};
use std::time::{Duration, Instant};

/// Simple numbers that look random, the same each time.
struct Random(u64);
impl Random {
    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % n.max(1) as u64) as usize
    }
    fn of<T: Copy>(&mut self, all: &[T]) -> T {
        all[self.below(all.len())]
    }
}
fn rounds(normal: usize) -> usize {
    std::env::var("ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(normal)
}
const NAMES: &[&str] = &[
    "BEGIN", "END", "DTSTART", "DTEND", "DURATION", "RRULE", "EXDATE", "RDATE", "RECURRENCE-ID", "UID", "SUMMARY", "DESCRIPTION", "SEQUENCE", "STATUS", "TRANSP", "ORGANIZER", "ATTENDEE", "TRIGGER", "TZID", "TZOFFSETTO", "TZOFFSETFROM", "METHOD", "X-WR-TIMEZONE", "X-WR-CALNAME",
    "LAST-MODIFIED", "URL", "CONFERENCE", "COMMENT", "X-MICROSOFT-CDO-ALLDAYEVENT", "", "ä",
];
const PARAMETERS: &[&str] = &[
    "", "", "", ";VALUE=DATE", ";VALUE=PERIOD", ";TZID=Europe/Berlin", ";TZID=\"own\"", ";TZID=", ";TZID=\"", ";CN=\"a;b:c", ";PARTSTAT=ACCEPTED", ";RELATED=END", ";ROLE=OPT-PARTICIPANT", ";=", ";ENCODING=BASE64;VALUE=BINARY", ";RANGE=THISANDFUTURE",
];
const VALUES: &[&str] = &[
    "VEVENT", "VCALENDAR", "VTIMEZONE", "STANDARD", "DAYLIGHT", "VALARM", "20260329T023000", "20260329T023000Z", "20260229", "00000000", "99991231T235960Z", "18000101T000000", "22991231T235959", "16010101T000000", "20260101T100000/PT1H", "20260101,20260102T100000,x", "P1D", "-P9999999999W",
    "-PT4294967295H", "PT", "FREQ=DAILY", "FREQ=DAILY;COUNT=3", "FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10", "FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=30", "FREQ=WEEKLY;UNTIL=22991231T235959Z;WKST=SU", "FREQ=YEARLY;BYWEEKNO=-53,53;INTERVAL=100000", "FREQ=MONTHLY;BYSETPOS=-366", "+0100", "-9999",
    "+999999", "-000000", "mailto:a@b.org", "mailto:", "a", "one", "one", "-1", "99999999999999999999", "REQUEST", "REPLY", "CANCELLED", "TRUE", "own", "Europe/Berlin", "\\n\\,\\;\\\\", "\\", "\u{feff}", "ä😀", "https://x.org/\"", "",
];

fn use_all(events: &[Event], r: &mut Random) {
    const T: &[i64] = &[i64::MIN, -5_364_662_400_000, 0, 1_767_225_600_000, 1_774_749_600_000, 7_258_118_400_000, 253_402_300_799_000, i64::MAX];
    let (from, until) = (r.of(T), r.of(T));
    let all = occurrences(events, from, until);
    assert!(all.windows(2).all(|w| w[0].starts_at <= w[1].starts_at));
    assert!(all.iter().all(|o| o.starts_at < until && o.starts_at <= o.ends_at));
    let found: Vec<(usize, i64)> = all.iter().take(3).map(|o| (events.iter().position(|e| std::ptr::eq(e, o.event)).unwrap(), o.original)).collect();
    for (i, at) in found {
        if let Some((a, b)) = split(&events[i], at) {
            assert!(a.over_at <= over_at(&events[i]) && b.starts_at == at, "{at} of {:?}\n{a:?}\n{b:?}", events[i]);
        }
    }
    for e in events {
        over_at(e);
        split(e, r.of(T));
        sequence(e.edited_at);
    }
    let head = Head { method: r.of(&[Method::Publish, Method::Request, Method::Cancel]), name: "x".into(), sequence: 1, at: r.of(T) };
    let text = write(events, &head);
    // What we write, we can read.
    assert!(read(text.as_bytes(), "UTC").is_ok());
    if let Some(e) = events.first() {
        invitation(reply(e, &Person::new("a", "a@b.org"), Answer::Yes, Some("x"), 1, head.at).as_bytes(), "UTC");
    }
}

#[test]
fn any_file() {
    let mut r = Random(0x1234_5678_9abc_def1);
    let mut events = 0;
    for i in 0..rounds(20_000) {
        let mut text = String::from(if i % 50 == 0 { "" } else { "BEGIN:VCALENDAR\r\n" });
        for _ in 0..r.below(4) + 1 {
            text += if r.below(5) == 0 { "BEGIN:VTIMEZONE\r\nTZID:own\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\n" } else { "BEGIN:VEVENT\r\nUID:one\r\nDTSTART:20260329T013000Z\r\n" };
            for _ in 0..r.below(12) {
                text += &format!("{}{}{}{}{}", r.of(NAMES), r.of(PARAMETERS), if r.below(20) == 0 { "" } else { ":" }, r.of(VALUES), r.of(&["\r\n", "\r\n", "\r\n", "\n", "\r", "\r\n ", ""]));
            }
        }
        let mut bytes = text.into_bytes();
        for _ in 0..r.below(3) {
            let at = r.below(bytes.len() + 1);
            bytes.insert(at, r.below(256) as u8);
        }
        let start = Instant::now();
        let zone = r.of(&["UTC", "America/Santiago", "", "nowhere"]);
        if let Ok(c) = read(&bytes, zone) {
            assert!(c.events.iter().all(|e| e.starts_at <= e.ends_at && !e.uid.is_empty() && !e.id.is_empty()));
            let ids: std::collections::HashSet<_> = c.events.iter().map(|e| &e.id).collect();
            assert_eq!(ids.len(), c.events.len());
            assert_eq!(c, read(&bytes, zone).unwrap());
            events += c.events.len();
            use_all(&c.events, &mut r);
        }
        invitation(&bytes, zone);
        assert!(start.elapsed() < Duration::from_secs(5), "{}", String::from_utf8_lossy(&bytes));
        // And nothing but noise.
        let noise: Vec<u8> = (0..r.below(200)).map(|_| r.below(256) as u8).collect();
        let _ = read(&noise, zone);
    }
    assert!(events > rounds(20_000) / 2, "only {events} events, so little was tested");
}

/// Apps write rows too, with whatever numbers.
#[test]
fn any_row() {
    let mut r = Random(99);
    let times = [i64::MIN, i64::MIN + 1, -5_364_662_400_001, -5_364_662_400_000, -1, 0, 1_774_749_600_000, 1_774_749_600_001, 7_258_118_399_999, 7_258_118_400_000, 10_413_792_000_000, 253_402_300_799_000, i64::MAX - 1, i64::MAX];
    let rules = VALUES.iter().filter(|v| v.starts_with("FREQ")).copied().chain(["", "x"]).collect::<Vec<_>>();
    for _ in 0..rounds(20_000) {
        let events: Vec<_> = (0..r.below(4)).map(|i| Event {
            id: i.to_string(),
            uid: "u".into(),
            all_day: r.below(2) == 0,
            starts_at: r.of(&times),
            ends_at: r.of(&times),
            time_zone: r.of(&["UTC", "Europe/Berlin", "Asia/Kolkata", "", "x"]).into(),
            repeats: (r.below(4) > 0).then(|| r.of(&rules).into()),
            skipped: (0..r.below(3)).map(|_| r.of(&times)).collect(),
            over_at: r.of(&times),
            series_id: (r.below(3) == 0).then(|| "0".into()),
            instead_of: (r.below(3) == 0).then(|| r.of(&times)),
            reminders: Some(vec![u32::MAX]),
            edited_at: r.of(&times),
            ..Event::default()
        }).collect();
        for e in &events {
            day_start(chrono::NaiveDate::MAX, &e.time_zone);
            day_start(chrono::NaiveDate::MIN, &e.time_zone);
        }
        use_all(&events, &mut r);
    }
}
