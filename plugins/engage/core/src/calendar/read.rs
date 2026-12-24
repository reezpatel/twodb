//! Calendar files and invitations.
//!
//! The file is taken apart here, line by line and event by event, and `calcard` reads each event. So one
//! that is broken does no harm to the others.
use super::{Answer, Event, Guest, over_at_within, rule::{Budget, Rule}, zone::{self, Change, YEARS, instant}};
use crate::mail::Person;
use calcard::{Entry, Parser, common::PartialDateTime, icalendar::*};
use chrono::{NaiveDate, NaiveDateTime, NaiveTime};
use chrono_tz::Tz;
use mail_parser::Charset;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, fmt, mem};

const MAX_FILE: usize = 50_000_000;
const MAX_EVENTS: usize = 50_000;
const MAX_EVENT: usize = 300_000;
const MAX_LINE: usize = 100_000;
const MAX_LIST: usize = 5000;
const DAY: i64 = 86_400_000;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Method {
    /// Also if the file says nothing.
    #[default]
    Publish,
    Request,
    Reply,
    Cancel,
    Other,
}
/// `id` of an event is its `uid`. A changed or additional occurrence has `uid/time` and the `uid` as `series_id`.
/// `calendar_id` is empty.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Calendar {
    pub name: String,
    pub time_zone: Option<String>,
    pub method: Method,
    pub events: Vec<Event>,
    /// Too large. There are more events than these.
    pub cut: bool,
    /// Events without a date, and the like.
    pub unreadable: usize,
}
#[derive(Debug, Clone, PartialEq)]
pub struct Invitation {
    pub method: Method,
    /// The first one is the invitation itself. Others are changed occurrences of it.
    pub events: Vec<Event>,
    /// For the answer.
    pub sequence: u32,
    /// What somebody wrote with an answer or when calling it off.
    pub note: String,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NotACalendar;
impl fmt::Display for NotACalendar {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "This is not a calendar.")
    }
}
impl std::error::Error for NotACalendar {}

/// `zone` is for times that do not say theirs, if the file does not say it either.
pub fn read(bytes: &[u8], zone: &str) -> Result<Calendar, NotACalendar> {
    read_all(bytes, zone).map(|(c, _)| c)
}
/// The part of a mail with the kind `text/calendar`. `None` if there is no event in it.
pub fn invitation(bytes: &[u8], zone: &str) -> Option<Invitation> {
    let (mut c, more) = read_all(&bytes[..bytes.len().min(2_000_000)], zone).ok()?;
    let first = c.events.iter().position(|e| e.series_id.is_none()).unwrap_or(0);
    if c.events.is_empty() {
        return None;
    }
    let uid = c.events[first].uid.clone();
    c.events.swap(0, first);
    c.events.retain(|e| e.uid == uid);
    let (sequence, note) = more.get(&c.events[0].id).cloned().unwrap_or_default();
    Some(Invitation { method: c.method, events: c.events, sequence, note })
}

/// Sequence and note of each event.
type More = HashMap<String, (u32, String)>;
fn read_all(bytes: &[u8], default: &str) -> Result<(Calendar, More), NotACalendar> {
    let mut out = Calendar { cut: bytes.len() > MAX_FILE, ..Calendar::default() };
    let bytes = &bytes[..bytes.len().min(MAX_FILE)];
    let utf16 = match bytes {
        [0xff, 0xfe, ..] | [0xfe, 0xff, ..] => Charset::from_label(b"utf-16").map(|c| c.decode(bytes).into_owned()),
        _ => None,
    };
    let bytes = utf16.as_ref().map_or(bytes, |s| s.as_bytes());

    let mut zones = Zones::default();
    // The event that is being read, and how deep inside it we are.
    let mut events: Vec<String> = vec![];
    let mut now = String::new();
    let mut inside: Option<(bool, u32)> = None;
    let mut seen = false;
    for line in Lines::new(bytes) {
        let (name, value) = line.split_at(line.find([':', ';']).unwrap_or(line.len()));
        let name = name.to_ascii_uppercase();
        let what = value.get(1..).unwrap_or_default().trim();
        if name == "BEGIN" || name == "END" {
            let what = what.to_ascii_uppercase();
            let (event, zone) = (what == "VEVENT", what == "VTIMEZONE");
            // A new event while another one is open: its end is missing.
            let unclosed = name == "BEGIN" && event && inside.is_some();
            let ends = match (&mut inside, name == "BEGIN") {
                (Some(_), true) if unclosed => true,
                (Some((_, depth)), true) => {
                    *depth += 1;
                    false
                }
                (Some((is_event, depth)), false) => {
                    *depth = depth.saturating_sub(1);
                    *depth == 0 || (if *is_event { event } else { zone })
                }
                (None, begin) => {
                    seen |= begin && what == "VCALENDAR";
                    if begin && (event || zone) {
                        inside = Some((event, 1));
                        now = format!("BEGIN:{what}\r\n");
                    }
                    continue;
                }
            };
            if !ends {
                now += &format!("{name}:{what}\r\n");
                continue;
            }
            let (is_event, depth) = inside.take().unwrap_or_default();
            if is_event && events.len() >= MAX_EVENTS {
                out.cut = true;
            } else if is_event {
                (0..depth).for_each(|_| now += "END:VALARM\r\n");
                now += "END:VEVENT\r\n";
                events.push(mem::take(&mut now));
            } else {
                now += "END:VTIMEZONE\r\n";
                zones.add(&now);
            }
            if unclosed {
                inside = Some((true, 1));
                now = "BEGIN:VEVENT\r\n".into();
            }
            continue;
        }
        if inside.is_some() {
            if now.len() + line.len() < MAX_EVENT && !matches!(name.as_str(), "ATTACH" | "IMAGE" | "X-ALT-DESC") {
                now += super::write::folded(&line).as_str();
            }
            continue;
        }
        match name.as_str() {
            "X-WR-CALNAME" | "NAME" if out.name.is_empty() => out.name = crate::mail::line(&unescaped(what), 200),
            "X-WR-TIMEZONE" => out.time_zone = zone::zone(what).map(String::from),
            "METHOD" => {
                out.method = match what.to_ascii_uppercase().as_str() {
                    "PUBLISH" => Method::Publish,
                    "REQUEST" => Method::Request,
                    "REPLY" => Method::Reply,
                    "CANCEL" => Method::Cancel,
                    _ => Method::Other,
                }
            }
            _ => {}
        }
    }
    if inside.is_some_and(|(is_event, _)| is_event) {
        events.push(now + "END:VEVENT\r\n");
    }
    if !seen {
        return Err(NotACalendar);
    }

    let floating = out.time_zone.as_deref().and_then(zone::find).unwrap_or_else(|| zone::or_utc(default));
    let mut found: Vec<Found> = vec![];
    let mut at: HashMap<(String, Option<i64>), usize> = HashMap::new();
    for text in events {
        let Some(f) = Found::read(&text, &mut zones, floating) else {
            out.unreadable += 1;
            continue;
        };
        // There twice: the newer one.
        match at.get(&(f.event.uid.clone(), f.event.instead_of)) {
            Some(i) if found[*i].sequence <= f.sequence => found[*i] = f,
            Some(_) => {}
            None => {
                at.insert((f.event.uid.clone(), f.event.instead_of), found.len());
                found.push(f);
            }
        }
    }
    let more = finish(&mut out, found);
    Ok((out, more))
}

/// Whole lines. Those that were broken by a careless program are put together again.
struct Lines<'a> {
    rest: std::iter::Peekable<Box<dyn Iterator<Item = &'a [u8]> + 'a>>,
}
impl<'a> Lines<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
        // Old programs have only `\r`.
        let end = if bytes.contains(&b'\n') { b'\n' } else { b'\r' };
        let lines = bytes.split(move |b| *b == end).map(|l| l.strip_suffix(b"\r").unwrap_or(l)).filter(|l| !l.is_empty());
        Lines { rest: (Box::new(lines) as Box<dyn Iterator<Item = &[u8]>>).peekable() }
    }
}
impl Iterator for Lines<'_> {
    type Item = String;
    fn next(&mut self) -> Option<String> {
        let mut line = self.rest.next()?.to_vec();
        while let Some(next) = self.rest.peek() {
            let (join, more) = match next {
                [b' ' | b'\t', more @ ..] => (&b""[..], more),
                l if is_property(l) => break,
                // A line break that should have been written as `\n`.
                l => (&b"\\n"[..], *l),
            };
            if line.len() + more.len() < MAX_LINE {
                line.extend_from_slice(join);
                line.extend_from_slice(more);
            }
            self.rest.next();
        }
        // Only now, as a character may be on two lines.
        let text = match String::from_utf8(line) {
            Ok(s) => s,
            Err(e) => Charset::from_label(b"windows-1252").unwrap_or_default().decode(e.as_bytes()).into_owned(),
        };
        Some(text.replace(|c: char| c.is_control() && c != '\t', " "))
    }
}
const SMALL: &[&str] = &["begin", "end", "uid", "dtstart", "dtend", "dtstamp", "duration", "summary", "description", "location", "rrule", "exdate", "rdate", "recurrence-id",
    "status", "transp", "organizer", "attendee", "sequence", "tzid", "tzoffsetfrom", "tzoffsetto", "trigger", "method", "version"];
fn is_property(line: &[u8]) -> bool {
    let end = line.iter().take(80).position(|b| matches!(b, b':' | b';'));
    let Some(name) = end.map(|i| &line[..i]).filter(|n| !n.is_empty()) else { return false };
    // Small letters are allowed too, but they are more often a part of a text.
    name.iter().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || *b == b'-') || SMALL.iter().any(|s| name.eq_ignore_ascii_case(s.as_bytes()))
}
fn unescaped(s: &str) -> String {
    s.replace("\\n", " ").replace("\\N", " ").replace("\\,", ",").replace("\\;", ";").replace("\\\\", "\\")
}
fn component(text: &str) -> Option<ICalendar> {
    match Parser::new(text).entry() {
        Entry::ICalendar(c) if !c.components.is_empty() => Some(c),
        _ => None,
    }
}

/// Zones by the names the file gives them.
struct Zones {
    known: HashMap<String, Option<Tz>>,
    own: HashMap<String, Tz>,
    guessing: Budget,
}
impl Default for Zones {
    fn default() -> Self {
        Zones { known: HashMap::new(), own: HashMap::new(), guessing: Budget(10_000_000) }
    }
}
impl Zones {
    fn add(&mut self, text: &str) {
        let Some(c) = component(text) else { return };
        let Some(name) = c.components[0].property(&ICalendarProperty::Tzid).and_then(|e| e.values.first()?.as_text()) else { return };
        // The name is better than the rules, which are often old or only for one year.
        let known = zone::find(name).or_else(|| match c.components[0].timezone() {
            Some((_, calcard::common::timezone::Tz::Tz(tz))) => Some(tz),
            _ => None,
        });
        if let Some(tz) = known.or_else(|| like(&c, &mut self.guessing)) {
            self.own.insert(name.to_string(), tz);
        }
    }
    fn get(&mut self, name: &str) -> Option<Tz> {
        if let Some(tz) = self.own.get(name) {
            return Some(*tz);
        }
        if self.known.len() > 1000 {
            return None;
        }
        *self.known.entry(name.to_string()).or_insert_with(|| zone::find(name))
    }
}
fn like(c: &ICalendar, budget: &mut Budget) -> Option<Tz> {
    let mut changes = vec![];
    for o in c.components.iter().skip(1).take(100) {
        let to = o.property(&ICalendarProperty::Tzoffsetto).and_then(|e| e.values.first()?.as_partial_date_time());
        let start = o.property(&ICalendarProperty::Dtstart).and_then(|e| e.values.first()?.as_partial_date_time()).and_then(naive);
        let (Some(to), Some((start, _))) = (to, start) else { continue };
        let seconds = i32::from(to.tz_hour?) * 3600 + i32::from(to.tz_minute.unwrap_or(0)) * 60;
        let rule = o.property(&ICalendarProperty::Rrule).and_then(rule_of);
        changes.push(Change { start, offset: if to.tz_minus { -seconds } else { seconds }, rule });
    }
    zone::like(&changes, budget)
}
fn rule_of(e: &ICalendarEntry) -> Option<Rule> {
    match e.values.first()? {
        ICalendarValue::RecurrenceRule(r) => Rule::parse(&r.to_string()).ok(),
        ICalendarValue::Text(t) => Rule::parse(t).ok(),
        _ => None,
    }
}

/// And whether it is only a day.
fn naive(p: &PartialDateTime) -> Option<(NaiveDateTime, bool)> {
    let day = NaiveDate::from_ymd_opt(p.year?.into(), p.month?.into(), p.day?.into())?;
    match p.hour {
        None => Some((day.and_time(NaiveTime::MIN), true)),
        Some(h) => Some((day.and_hms_opt(h.into(), p.minute.unwrap_or(0).into(), p.second.unwrap_or(0).min(59).into())?, false)),
    }
}
#[derive(Clone, Copy)]
struct When {
    wall: NaiveDateTime,
    day: bool,
    /// `None`: it says nothing.
    tz: Option<Tz>,
}
impl When {
    fn of(e: &ICalendarEntry, p: &PartialDateTime, zones: &mut Zones) -> Option<When> {
        let (mut wall, day) = naive(p)?;
        let mut tz = e.tz_id().and_then(|name| zones.get(name));
        if let (Some(h), false) = (p.tz_hour, day) {
            let minutes = i64::from(h) * 60 + i64::from(p.tz_minute.unwrap_or(0));
            wall = wall.checked_sub_signed(chrono::Duration::minutes(if p.tz_minus { -minutes } else { minutes }))?;
            tz = Some(chrono_tz::UTC);
        }
        YEARS.contains(&wall.and_utc().timestamp_millis()).then_some(When { wall, day, tz })
    }
    fn first(c: &ICalendarComponent, name: ICalendarProperty, zones: &mut Zones) -> Option<When> {
        let e = c.property(&name)?;
        When::of(e, e.values.first()?.as_partial_date_time()?, zones)
    }
    fn all(c: &ICalendarComponent, name: ICalendarProperty, zones: &mut Zones) -> Vec<When> {
        let mut out = vec![];
        for e in c.properties(&name) {
            for v in e.values.iter().take(MAX_LIST.saturating_sub(out.len())) {
                let p = match v {
                    ICalendarValue::PartialDateTime(p) => p,
                    ICalendarValue::Period(ICalendarPeriod::Range { start, .. } | ICalendarPeriod::Duration { start, .. }) => start,
                    _ => continue,
                };
                out.extend(When::of(e, p, zones));
            }
        }
        out
    }
}

struct Found {
    event: Event,
    sequence: u32,
    note: String,
    /// More occurrences besides those of the rule.
    more: Vec<i64>,
    /// `instead_of` is only a day. The time is the one of the series.
    only_day: Option<NaiveDate>,
    start: When,
    tz: Tz,
}
impl Found {
    fn read(text: &str, zones: &mut Zones, floating: Tz) -> Option<Found> {
        let file = component(text)?;
        let c = &file.components[0];
        let string = |name: ICalendarProperty, max: usize| -> String {
            let text = c.property(&name).and_then(|e| e.values.first()?.as_text()).unwrap_or_default();
            text.chars().filter(|c| !c.is_control() || matches!(c, '\n' | '\t')).take(max).collect::<String>().trim().to_string()
        };
        let other = |wanted: &str| {
            let is = |e: &&ICalendarEntry| matches!(&e.name, ICalendarProperty::Other(n) if n.eq_ignore_ascii_case(wanted));
            c.entries.iter().find(is).and_then(|e| e.values.first()?.as_text()).unwrap_or_default().to_string()
        };

        let start = When::first(c, ICalendarProperty::Dtstart, zones)?;
        let end = When::first(c, ICalendarProperty::Dtend, zones);
        // Outlook writes whole days as times.
        let midnight = |w: &When| w.wall.time() == NaiveTime::MIN;
        let all_day = start.day || (other("X-MICROSOFT-CDO-ALLDAYEVENT").eq_ignore_ascii_case("true") && midnight(&start) && end.as_ref().is_none_or(midnight));
        let tz = if all_day { chrono_tz::UTC } else { start.tz.unwrap_or(floating) };
        let at = |w: When| match (all_day, w.day) {
            (true, _) => w.wall.date().and_time(NaiveTime::MIN).and_utc().timestamp_millis(),
            // Only a day, where the event has a time: the one of the event.
            (false, true) => instant(w.wall.date().and_time(start.wall.time()), tz),
            _ => instant(w.wall, w.tz.unwrap_or(tz)),
        };
        let starts_at = at(start);
        let ends_at = match (end, c.property(&ICalendarProperty::Duration).and_then(|e| e.values.first())) {
            (Some(e), _) if e.day && !all_day => instant(e.wall, tz),
            (Some(e), _) => at(e),
            (None, Some(ICalendarValue::Duration(d))) => starts_at.saturating_add(milliseconds(d)),
            _ => starts_at,
        };
        let ends_at = ends_at.clamp(starts_at + if all_day { DAY } else { 0 }, starts_at + 3660 * DAY);
        let ends_at = if all_day { starts_at + (ends_at - starts_at + DAY - 1) / DAY * DAY } else { ends_at };

        let instead_of = When::first(c, ICalendarProperty::RecurrenceId, zones);
        let repeats = c.property(&ICalendarProperty::Rrule).filter(|_| instead_of.is_none()).and_then(rule_of).map(|r| r.to_string());
        let mut skipped: Vec<i64> = if instead_of.is_none() { When::all(c, ICalendarProperty::Exdate, zones).into_iter().map(at).collect() } else { vec![] };
        skipped.sort_unstable();
        skipped.dedup();
        let mut more: Vec<i64> = if instead_of.is_none() { When::all(c, ICalendarProperty::Rdate, zones).into_iter().map(at).filter(|t| *t != starts_at).collect() } else { vec![] };
        more.sort_unstable();
        more.dedup();

        let mut uid = string(ICalendarProperty::Uid, 1000).replace('\n', "");
        if uid.is_empty() {
            uid = Sha256::digest(format!("{starts_at}\0{ends_at}\0{}", string(ICalendarProperty::Summary, 1000)))[..16].iter().map(|b| format!("{b:02x}")).collect();
        }
        let last_change = [ICalendarProperty::LastModified, ICalendarProperty::Created].into_iter().find_map(|p| When::first(c, p, zones));
        let status = c.status();
        let free = matches!(c.transparency(), Some(ICalendarTransparency::Transparent)) || other("X-MICROSOFT-CDO-BUSYSTATUS").eq_ignore_ascii_case("free");
        let event = Event {
            id: String::new(),
            calendar_id: String::new(),
            title: crate::mail::line(&string(ICalendarProperty::Summary, 2000), 1000),
            description: string(ICalendarProperty::Description, MAX_LINE),
            location: crate::mail::line(&string(ICalendarProperty::Location, 2000), 1000),
            link: link(c, &other("X-GOOGLE-CONFERENCE"), &other("X-MICROSOFT-SKYPETEAMSMEETINGURL")),
            all_day,
            starts_at,
            ends_at,
            time_zone: zone::plain_name(tz).into(),
            repeats,
            skipped,
            over_at: ends_at,
            series_id: instead_of.is_some().then(|| uid.clone()),
            instead_of: instead_of.map(at),
            state: match status {
                Some(ICalendarStatus::Cancelled) => "cancelled",
                Some(ICalendarStatus::Tentative) => "tentative",
                _ => "confirmed",
            }
            .into(),
            busy: !free,
            organizer: c.property(&ICalendarProperty::Organizer).and_then(person),
            guests: c.properties(&ICalendarProperty::Attendee).take(MAX_LIST).filter_map(guest).collect(),
            reminders: reminders(&file, starts_at, ends_at, zones),
            edited_at: last_change.map_or(0, |w| instant(w.wall, w.tz.unwrap_or(chrono_tz::UTC))),
            uid,
        };
        let sequence = c.property(&ICalendarProperty::Sequence).and_then(|e| e.values.first()?.as_integer()).and_then(|n| u32::try_from(n).ok()).unwrap_or(0);
        let only_day = instead_of.filter(|w| w.day && !all_day).map(|w| w.wall.date());
        Some(Found { event, sequence, note: string(ICalendarProperty::Comment, 2000), more, only_day, start, tz })
    }
}

/// Ids, additional occurrences, and the end of each.
fn finish(out: &mut Calendar, found: Vec<Found>) -> More {
    let mut more = More::new();
    let mut all = 20_000_000;
    // The time of day of each series, for changes that only say the day.
    let times: HashMap<String, (NaiveTime, Tz)> =
        found.iter().filter(|f| f.event.series_id.is_none()).map(|f| (f.event.uid.clone(), (f.start.wall.time(), f.tz))).collect();
    let mut copied = 0;
    for f in found {
        let mut e = f.event;
        if let (Some(day), Some((time, tz))) = (f.only_day, times.get(&e.uid)) {
            e.instead_of = Some(instant(day.and_time(*time), *tz));
        }
        let id = |uid: &str, at: i64| format!("{uid}/{at}");
        e.id = e.instead_of.map_or_else(|| e.uid.clone(), |at| id(&e.uid, at));
        // Normal ones need less than the smaller number, also when others have used up all.
        let mut budget = Budget(all.clamp(20_000, 500_000));
        let before = budget.0;
        e.over_at = over_at_within(&e, &mut budget);
        all = all.saturating_sub(before - budget.0);
        for start in f.more {
            copied += e.description.len() + e.guests.len() * 100 + 500;
            if out.events.len() >= MAX_EVENTS || copied > MAX_FILE {
                out.cut = true;
                break;
            }
            let ends_at = start + e.duration();
            out.events.push(Event {
                id: id(&e.uid, start),
                series_id: Some(e.uid.clone()),
                instead_of: Some(start),
                starts_at: start,
                ends_at,
                over_at: ends_at,
                repeats: None,
                skipped: vec![],
                ..e.clone()
            });
        }
        more.insert(e.id.clone(), (f.sequence, f.note));
        out.events.push(e);
    }
    // A changed one wins over an additional one at the same time.
    let mut seen = std::collections::HashSet::new();
    out.events.reverse();
    out.events.retain(|e| seen.insert(e.id.clone()));
    out.events.reverse();
    more
}

fn milliseconds(d: &ICalendarDuration) -> i64 {
    let seconds = i64::from(d.weeks) * 604_800 + i64::from(d.days) * 86_400 + i64::from(d.hours) * 3600 + i64::from(d.minutes) * 60 + i64::from(d.seconds);
    seconds * if d.neg { -1000 } else { 1000 }
}
fn person(e: &ICalendarEntry) -> Option<Person> {
    let mail = |s: &str| {
        let s = strip_mailto(s.trim());
        (s.contains('@') && !s.contains(char::is_whitespace)).then(|| crate::mail::line(s, 320))
    };
    let address = e.parameter(&ICalendarParameterName::Email).and_then(|v| mail(v.as_text()?)).or_else(|| mail(e.values.first()?.as_text()?))?;
    let name = e.parameter(&ICalendarParameterName::Cn).and_then(|v| v.as_text()).map(|n| crate::mail::line(n, 200)).unwrap_or_default();
    // Google writes the address as name if there is none.
    Some(Person { name: if name.eq_ignore_ascii_case(&address) { String::new() } else { name }, address })
}
fn strip_mailto(s: &str) -> &str {
    s.get(..7).filter(|p| p.eq_ignore_ascii_case("mailto:")).map_or(s, |_| &s[7..])
}
fn guest(e: &ICalendarEntry) -> Option<Guest> {
    let answer = match e.parameter(&ICalendarParameterName::Partstat) {
        Some(ICalendarParameterValue::Partstat(ICalendarParticipationStatus::Accepted)) => Answer::Yes,
        Some(ICalendarParameterValue::Partstat(ICalendarParticipationStatus::Declined)) => Answer::No,
        Some(ICalendarParameterValue::Partstat(ICalendarParticipationStatus::Tentative)) => Answer::Maybe,
        _ => Answer::Waiting,
    };
    use ICalendarParticipationRole::{NonParticipant, OptParticipant};
    let optional = matches!(e.parameter(&ICalendarParameterName::Role), Some(ICalendarParameterValue::Role(OptParticipant | NonParticipant)));
    Some(Guest { person: person(e)?, answer, optional })
}
/// Where the meeting is, if it is on the internet. Otherwise the page of the event.
fn link(c: &ICalendarComponent, google: &str, teams: &str) -> Option<String> {
    let value = |name: ICalendarProperty| c.property(&name).and_then(|e| e.values.first()?.as_text()).unwrap_or_default().to_string();
    let all = [value(ICalendarProperty::Conference), google.into(), teams.into(), value(ICalendarProperty::Url)];
    all.into_iter().find_map(|u| crate::mail::web_link(&u))
}
fn reminders(file: &ICalendar, starts_at: i64, ends_at: i64, zones: &mut Zones) -> Option<Vec<u32>> {
    let mut out = vec![];
    for a in file.components.iter().skip(1).filter(|c| c.component_type.is_alarm()).take(20) {
        let Some(e) = a.property(&ICalendarProperty::Trigger) else { continue };
        let at = match e.values.first() {
            Some(ICalendarValue::Duration(d)) => {
                let end = matches!(e.parameter(&ICalendarParameterName::Related), Some(ICalendarParameterValue::Related(ICalendarRelated::End)));
                if end { ends_at } else { starts_at }.saturating_add(milliseconds(d))
            }
            Some(ICalendarValue::PartialDateTime(p)) => match When::of(e, p, zones) {
                Some(w) => instant(w.wall, w.tz.unwrap_or(chrono_tz::UTC)),
                None => continue,
            },
            _ => continue,
        };
        let minutes = u32::try_from((starts_at - at).max(0) / 60_000).unwrap_or(u32::MAX);
        // Google and Apple write alarms in the year 1976 for "none".
        if minutes <= 60 * 24 * 366 && !out.contains(&minutes) {
            out.push(minutes);
        }
    }
    (!out.is_empty()).then_some(out)
}
