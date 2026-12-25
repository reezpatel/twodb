use super::{Answer, Event, Method, rule::Rule, zone};
use crate::mail::Person;
use calcard::icalendar::{ICalendar, ICalendarComponent, ICalendarComponentType};
use chrono_tz::Tz;
use std::collections::BTreeMap;

#[derive(Debug, Clone, Default)]
pub struct Head {
    pub method: Method,
    /// Of the calendar.
    pub name: String,
    /// Higher with each change that guests are told of. See [`sequence`].
    pub sequence: u32,
    /// Now.
    pub at: i64,
}
/// A `SEQUENCE` that grows with each edit, for events that do not have one.
pub fn sequence(edited_at: i64) -> u32 {
    // Minutes since 2020. Some programs only take 31 bits.
    u32::try_from((edited_at / 60_000 - 26_297_280).clamp(0, i32::MAX.into())).unwrap_or(0)
}

/// Events as a file, or as an invitation. Changed occurrences need the `uid` of their series.
/// Reminders are only in files, as they are nobody else's business.
pub fn write(events: &[Event], head: &Head) -> String {
    let mut out = begin(head.method, &head.name);
    out += &zones(events, head.at);
    for e in events {
        one(&mut out, e, head);
    }
    out + "END:VCALENDAR\r\n"
}
/// The answer to an invitation, to be sent to `event.organizer` with [`Method::Reply`].
/// `sequence` is the one of the [`Invitation`](super::Invitation).
pub fn reply(event: &Event, me: &Person, answer: Answer, note: Option<&str>, sequence: u32, at: i64) -> String {
    let mut out = begin(Method::Reply, "");
    out += &zones(std::slice::from_ref(event), at);
    out += "BEGIN:VEVENT\r\n";
    put(&mut out, "UID", &event.uid);
    put(&mut out, "DTSTAMP", &utc(at));
    put(&mut out, "SEQUENCE", &sequence.to_string());
    times(&mut out, event);
    text(&mut out, "SUMMARY", &event.title);
    if let Some(o) = &event.organizer {
        put(&mut out, &format!("ORGANIZER{}", cn(o)), &format!("mailto:{}", address(o)));
    }
    put(&mut out, &format!("ATTENDEE;PARTSTAT={}{}", partstat(answer), cn(me)), &format!("mailto:{}", address(me)));
    if let Some(n) = note.filter(|n| !n.trim().is_empty()) {
        text(&mut out, "COMMENT", n);
    }
    out + "END:VEVENT\r\nEND:VCALENDAR\r\n"
}
/// When an event is, for people: `Mon 5 Jan 2026, 09:00 - 10:00 (Europe/Berlin)`.
pub fn when(e: &Event) -> String {
    let tz = if e.all_day { chrono_tz::UTC } else { zone::or_utc(&e.time_zone) };
    // The end of whole days is the day after.
    let last = if e.all_day { (e.ends_at - 1).max(e.starts_at) } else { e.ends_at };
    let (Some(from), Some(to)) = (zone::wall(e.starts_at, tz), zone::wall(last, tz)) else { return String::new() };
    let (day, time) = ("%a %-d %b %Y", "%H:%M");
    match (e.all_day, from.date() == to.date()) {
        (true, true) => from.format(day).to_string(),
        (true, false) => format!("{} - {}", from.format(day), to.format(day)),
        (false, true) => format!("{}, {} - {} ({})", from.format(day), from.format(time), to.format(time), zone::plain_name(tz)),
        (false, false) => format!("{}, {} - {}, {} ({})", from.format(day), from.format(time), to.format(day), to.format(time), zone::plain_name(tz)),
    }
}
/// The day of a time in a time zone, such as `2026-01-05`.
pub fn day(at: i64, tz: &str) -> String {
    zone::wall(at, zone::or_utc(tz)).map(|t| t.format("%Y-%m-%d").to_string()).unwrap_or_default()
}
impl Method {
    /// For `method=` in the mail as well.
    pub fn as_str(self) -> &'static str {
        match self {
            Method::Request => "REQUEST",
            Method::Reply => "REPLY",
            Method::Cancel => "CANCEL",
            Method::Publish | Method::Other => "PUBLISH",
        }
    }
}

fn begin(method: Method, name: &str) -> String {
    let mut out = String::from("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//TwoDB//Engage//EN\r\nCALSCALE:GREGORIAN\r\n");
    put(&mut out, "METHOD", method.as_str());
    if !name.is_empty() {
        text(&mut out, "X-WR-CALNAME", name);
    }
    out
}
fn one(out: &mut String, e: &Event, head: &Head) {
    *out += "BEGIN:VEVENT\r\n";
    put(out, "UID", &e.uid);
    put(out, "DTSTAMP", &utc(head.at));
    put(out, "SEQUENCE", &head.sequence.to_string());
    if e.edited_at > 0 {
        put(out, "LAST-MODIFIED", &utc(e.edited_at));
    }
    times(out, e);
    if e.instead_of.is_none() {
        if let Some(rule) = e.repeats.as_deref().and_then(|r| Rule::parse(r).ok()) {
            put(out, "RRULE", &rule.to_string());
        }
        for s in &e.skipped {
            time(out, "EXDATE", *s, e);
        }
    }
    text(out, "SUMMARY", &e.title);
    for (name, value) in [("DESCRIPTION", &e.description), ("LOCATION", &e.location)] {
        if !value.is_empty() {
            text(out, name, value);
        }
    }
    if let Some(url) = &e.link {
        put(out, "URL", url);
    }
    let cancelled = head.method == Method::Cancel || e.state == "cancelled";
    put(out, "STATUS", if cancelled { "CANCELLED" } else if e.state == "tentative" { "TENTATIVE" } else { "CONFIRMED" });
    put(out, "TRANSP", if e.busy { "OPAQUE" } else { "TRANSPARENT" });
    if let Some(o) = &e.organizer {
        put(out, &format!("ORGANIZER{}", cn(o)), &format!("mailto:{}", address(o)));
    }
    for g in &e.guests {
        let role = if g.optional { "OPT-PARTICIPANT" } else { "REQ-PARTICIPANT" };
        let ask = if head.method == Method::Request && g.answer == Answer::Waiting { ";RSVP=TRUE" } else { "" };
        put(out, &format!("ATTENDEE;ROLE={role};PARTSTAT={}{ask}{}", partstat(g.answer), cn(&g.person)), &format!("mailto:{}", address(&g.person)));
    }
    if head.method == Method::Publish {
        for minutes in e.reminders.iter().flatten() {
            *out += &format!("BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT{minutes}M\r\n");
            text(out, "DESCRIPTION", &e.title);
            *out += "END:VALARM\r\n";
        }
    }
    *out += "END:VEVENT\r\n";
}
fn times(out: &mut String, e: &Event) {
    if let Some(at) = e.instead_of {
        time(out, "RECURRENCE-ID", at, e);
    }
    time(out, "DTSTART", e.starts_at, e);
    time(out, "DTEND", e.ends_at, e);
}
fn time(out: &mut String, name: &str, at: i64, e: &Event) {
    let tz = zone::or_utc(&e.time_zone);
    match (e.all_day, zone::wall(at, tz)) {
        (true, _) => {
            if let Some(day) = zone::wall(at, chrono_tz::UTC) {
                put(out, &format!("{name};VALUE=DATE"), &day.format("%Y%m%d").to_string());
            }
        }
        // The second of two equal times can only be said in UTC.
        (false, Some(w)) if tz != chrono_tz::UTC && zone::instant(w, tz) == at => {
            put(out, &format!("{name};TZID={}", zone::plain_name(tz)), &w.format("%Y%m%dT%H%M%S").to_string());
        }
        _ => put(out, name, &utc(at)),
    }
}
fn utc(at: i64) -> String {
    zone::wall(at, chrono_tz::UTC).map(|t| t.format("%Y%m%dT%H%M%SZ").to_string()).unwrap_or_else(|| "19700101T000000Z".into())
}
/// Outlook does not understand names of zones without their rules.
fn zones(events: &[Event], now: i64) -> String {
    let mut all: BTreeMap<&str, (Tz, i64, i64)> = BTreeMap::new();
    for e in events.iter().filter(|e| !e.all_day) {
        let tz = zone::or_utc(&e.time_zone);
        let z = all.entry(zone::plain_name(tz)).or_insert((tz, e.starts_at, e.starts_at.max(now)));
        (z.1, z.2) = (z.1.min(e.starts_at), z.2.max(e.ends_at));
    }
    let mut out = String::new();
    for (name, (tz, from, to)) in all.into_iter().filter(|(_, z)| z.0 != chrono_tz::UTC) {
        let mut c = ICalendar { components: vec![ICalendarComponent::new(ICalendarComponentType::VCalendar)] };
        const YEAR: i64 = 366 * 86_400;
        let (from, to) = (from / 1000 - YEAR, (to / 1000).min(from / 1000 + 50 * YEAR) + 2 * YEAR);
        if c.add_timezone(tz.name(), from, to).is_some() {
            let text = c.to_string().replace(&format!("TZID:{}\r\n", tz.name()), &format!("TZID:{name}\r\n"));
            let inside = text.split_once("BEGIN:VTIMEZONE").and_then(|(_, t)| t.rsplit_once("END:VTIMEZONE"));
            if let Some((inside, _)) = inside {
                out.extend(["BEGIN:VTIMEZONE", inside, "END:VTIMEZONE\r\n"]);
            }
        }
    }
    out
}

fn partstat(a: Answer) -> &'static str {
    match a {
        Answer::Waiting => "NEEDS-ACTION",
        Answer::Yes => "ACCEPTED",
        Answer::No => "DECLINED",
        Answer::Maybe => "TENTATIVE",
    }
}
fn address(p: &Person) -> String {
    p.address.chars().filter(|c| !c.is_whitespace() && !c.is_control()).collect()
}
/// There is no way to write a `"` that all programs understand.
fn cn(p: &Person) -> String {
    let name = crate::mail::line(&p.name, 200).replace('"', "'");
    if name.is_empty() { name } else { format!(";CN=\"{name}\"") }
}
fn text(out: &mut String, name: &str, value: &str) {
    let value = value.replace("\r\n", "\n").replace('\r', "\n");
    put(out, name, &value.replace('\\', "\\\\").replace(';', "\\;").replace(',', "\\,").replace('\n', "\\n"));
}
fn put(out: &mut String, name: &str, value: &str) {
    *out += &folded(&format!("{name}:{value}"));
}
/// At most 75 bytes in a line. Nothing in it can begin a new one.
pub(super) fn folded(line: &str) -> String {
    let line = line.replace(|c: char| c.is_control() && c != '\t', "");
    let mut rest = line.as_str();
    let mut out = String::with_capacity(line.len() + line.len() / 30 + 2);
    let mut max = 75;
    while rest.len() > max {
        let (now, later) = rest.split_at(rest.floor_char_boundary(max));
        out.extend([now, "\r\n "]);
        rest = later;
        max = 74;
    }
    out.extend([rest, "\r\n"]);
    out
}
