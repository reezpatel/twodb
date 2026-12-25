use super::{Access, Call, Place, Wrong, escaped, forgotten, text};
use crate::provider::{Answer, Calendar, Calendars, Change, Changes, Event, EventState, Guest, Person, ProviderError, Remote, Result};
use async_trait::async_trait;
use chrono::{DateTime, NaiveDate, NaiveDateTime, SecondsFormat, TimeZone, Utc};
use chrono_tz::Tz;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use twodb_http::reqwest::Method;

/// Google has a link only for its own meetings. Ours is kept here.
const LINK: &str = "twodb-link";

/// The calendars of a Google account.
#[derive(Debug, Clone)]
pub struct GoogleCalendars {
    access: Access,
}
impl GoogleCalendars {
    pub fn new(access: Access) -> GoogleCalendars {
        GoogleCalendars { access }
    }
    fn url(&self, calendar: &str, more: &str) -> String {
        format!("{}/calendars/{}/events{more}", self.access.service().calendar, escaped(calendar))
    }
    async fn read(&self, calendar: &str, id: &str) -> std::result::Result<Value, Wrong> {
        self.access.ask(Call::get(self.url(calendar, &format!("/{}", escaped(id))))).await
    }

    /// Sends only what is different, so nothing is lost that we do not know.
    async fn patch(&self, calendar: &str, now: &Value, etag: Option<&str>, event: &Event, tell: bool) -> Result<Remote<Event>> {
        if etag.is_some_and(|e| now["etag"] != e) {
            return Err(ProviderError::Changed);
        }
        let changes = changes(now, event);
        if changes.is_empty() {
            return remote(now, &event.time_zone).ok_or_else(odd);
        }
        let call = Call { etag, ..Call::new(Method::PATCH, self.url(calendar, &format!("/{}", escaped(&text(&now["id"]))))) };
        let v = self.access.ask(call.with("sendUpdates", tells(tell)).json(changes.into())).await?;
        remote(&v, &event.time_zone).ok_or_else(odd)
    }

    async fn occurrence(&self, calendar: &str, series: &str, start: i64, all_day: bool) -> Result<Value> {
        let when = if all_day { day(start) } else { moment(start) };
        let found = self.access.ask(Call::get(self.url(calendar, &format!("/{}/instances", escaped(series)))).with("originalStart", &when).with("showDeleted", true)).await;
        let is_it = |v: &Value| time(&v["originalStartTime"]).is_some_and(|t| t.0 == start);
        match found {
            Ok(v) => if let Some(v) = v["items"].as_array().into_iter().flatten().find(|v| is_it(v)) { return Ok(v.clone()) },
            Err(Wrong::Status { .. }) => {}
            Err(w) => return Err(w.into()),
        }
        // This is how Google makes their ids.
        let id = format!("{series}_{}", when.replace(['-', ':'], ""));
        match self.read(calendar, &id).await {
            Ok(v) if is_it(&v) => Ok(v),
            Ok(_) | Err(Wrong::Status { .. }) => Err(ProviderError::Refused { why: "This event does not take place on that day any more.".into() }),
            Err(w) => Err(w.into()),
        }
    }
}
fn tells(tell: bool) -> &'static str {
    if tell { "all" } else { "none" }
}
fn id_for(uid: &str) -> String {
    Sha256::digest(uid).iter().take(16).map(|b| format!("{b:02x}")).collect()
}
fn odd() -> ProviderError {
    ProviderError::Connection { why: "Google sent an event that cannot be read".into() }
}

#[async_trait]
impl Calendars for GoogleCalendars {
    async fn calendars(&self) -> Result<Vec<Calendar>> {
        let (mut all, mut page) = (vec![], None);
        loop {
            let call = Call::get(format!("{}/users/me/calendarList", self.access.service().calendar)).with("maxResults", 250).maybe("pageToken", page.as_deref());
            let v = self.access.ask(call).await?;
            all.extend(v["items"].as_array().into_iter().flatten().filter(|c| c["deleted"] != true).map(|c| Calendar {
                id: text(&c["id"]),
                name: c["summaryOverride"].as_str().map_or_else(|| text(&c["summary"]), String::from),
                color: text(&c["backgroundColor"]),
                time_zone: text(&c["timeZone"]),
                read_only: !["owner", "writer"].iter().any(|r| c["accessRole"] == *r),
                main: c["primary"] == true,
                reminders: popups(&c["defaultReminders"]),
            }));
            page = v["nextPageToken"].as_str().map(String::from);
            if page.is_none() {
                return Ok(all);
            }
        }
    }

    async fn changes(&self, calendar: &str, cursor: Option<&str>) -> Result<Changes<Remote<Event>>> {
        let at = Place::read(cursor)?;
        let call = Call::get(self.url(calendar, "")).with("maxResults", 250).maybe("syncToken", at.sync.as_deref()).maybe("pageToken", at.page.as_deref());
        let v = self.access.ask(call).await.map_err(|w| forgotten(w, cursor.is_some()))?;
        let zone = text(&v["timeZone"]);
        let items = v["items"].as_array().into_iter().flatten().filter(|e| e["eventType"] != "workingLocation").filter_map(|e| {
            if e["status"] == "cancelled" && e["recurringEventId"].is_null() {
                return Some(Change::Gone(text(&e["id"])));
            }
            let read = remote(e, &zone).map(Change::Saved);
            if read.is_none() {
                tracing::warn!("an event of Google was skipped, as it has no time");
            }
            read
        }).collect();
        let (cursor, more) = at.next(&v)?;
        Ok(Changes { items, cursor, more })
    }

    async fn get(&self, calendar: &str, id: &str) -> Result<Option<Remote<Event>>> {
        match self.read(calendar, id).await {
            // A day that is left out is still something.
            Ok(v) if v["status"] == "cancelled" && v["recurringEventId"].is_null() => Ok(None),
            Ok(v) => remote(&v, "UTC").map(Some).ok_or_else(odd),
            Err(w) if w.is(404) || w.is(410) => Ok(None),
            Err(w) => Err(w.into()),
        }
    }
    fn new_id(&self, uid: &str) -> Option<String> {
        Some(id_for(uid))
    }
    async fn insert(&self, calendar: &str, event: &Event, tell: bool) -> Result<Remote<Event>> {
        if let Some(series) = &event.series {
            let start = event.instead_of.ok_or_else(|| ProviderError::Refused { why: "It is not known which day this is about.".into() })?;
            let all_day = time(&self.read(calendar, series).await?["start"]).is_some_and(|t| t.1);
            let now = self.occurrence(calendar, series, start, all_day).await?;
            return self.patch(calendar, &now, None, event, tell).await;
        }
        // The same id each time, so that trying again does not make a second one.
        let id = id_for(&event.uid);
        let mut body = changes(&Value::Null, event);
        body.retain(|_, v| !v.is_null());
        body.insert("id".into(), id.as_str().into());
        match self.access.ask(Call::new(Method::POST, self.url(calendar, "")).with("sendUpdates", tells(tell)).json(body.into())).await {
            Ok(v) => remote(&v, &event.time_zone).ok_or_else(odd),
            // It is there already, or was deleted: then it comes back.
            Err(w) if w.is(409) => {
                let now = self.read(calendar, &id).await?;
                self.patch(calendar, &now, None, event, tell).await
            }
            Err(w) => Err(w.into()),
        }
    }

    async fn change(&self, calendar: &str, id: &str, etag: Option<&str>, event: &Event, tell: bool) -> Result<Remote<Event>> {
        let now = self.read(calendar, id).await?;
        self.patch(calendar, &now, etag, event, tell).await
    }

    async fn delete(&self, calendar: &str, id: &str, etag: Option<&str>, tell: bool) -> Result<()> {
        let call = Call { etag, ..Call::new(Method::DELETE, self.url(calendar, &format!("/{}", escaped(id)))) };
        match self.access.ask(call.with("sendUpdates", tells(tell))).await {
            Err(w) if !w.is(404) && !w.is(410) => Err(w.into()),
            _ => Ok(()),
        }
    }
}

/// `zone` is for whole days, which have none at Google: that of the calendar, or the one we sent.
fn remote(v: &Value, zone: &str) -> Option<Remote<Event>> {
    Some(Remote { id: v["id"].as_str()?.into(), etag: text(&v["etag"]), item: read(v, zone)? })
}
fn read(v: &Value, zone: &str) -> Option<Event> {
    let instead = time(&v["originalStartTime"]);
    let state = match v["status"].as_str() {
        Some("cancelled") => EventState::Cancelled,
        Some("tentative") => EventState::Tentative,
        _ => EventState::Confirmed,
    };
    // A day that is left out has only the time when it would have been.
    let start = time(&v["start"]).or(instead.filter(|_| state == EventState::Cancelled))?;
    let end = time(&v["end"]).map_or(start.0, |e| e.0);
    let zone = v["start"]["timeZone"].as_str().or(v["originalStartTime"]["timeZone"].as_str()).unwrap_or(zone).to_string();
    let (repeats, skipped) = recurrence(&v["recurrence"], &zone);
    let video = v["conferenceData"]["entryPoints"].as_array().into_iter().flatten().find(|e| e["entryPointType"] == "video");
    let link = v["hangoutLink"].as_str().or(video.and_then(|e| e["uri"].as_str())).or(v["extendedProperties"]["private"][LINK].as_str());
    Some(Event {
        uid: text(&v["iCalUID"]),
        title: text(&v["summary"]),
        description: text(&v["description"]),
        location: text(&v["location"]),
        link: link.map(String::from),
        all_day: start.1,
        starts_at: start.0,
        ends_at: end,
        time_zone: zone,
        repeats,
        skipped,
        series: v["recurringEventId"].as_str().map(String::from),
        instead_of: instead.map(|t| t.0),
        state,
        busy: v["transparency"] != "transparent",
        organizer: v["organizer"].is_object().then(|| person(&v["organizer"])),
        guests: v["attendees"].as_array().into_iter().flatten().map(guest).collect(),
        reminders: (v["reminders"]["useDefault"] == false).then(|| popups(&v["reminders"]["overrides"])),
        edited_at: v["updated"].as_str().and_then(instant).unwrap_or(0),
    })
}
fn person(v: &Value) -> Person {
    Person { name: text(&v["displayName"]), address: text(&v["email"]) }
}
fn guest(v: &Value) -> Guest {
    let answer = match v["responseStatus"].as_str() {
        Some("accepted") => Answer::Yes,
        Some("declined") => Answer::No,
        Some("tentative") => Answer::Maybe,
        _ => Answer::Waiting,
    };
    Guest { person: person(v), answer, optional: v["optional"] == true }
}
fn popups(v: &Value) -> Vec<u32> {
    v.as_array().into_iter().flatten().filter(|r| r["method"] == "popup").filter_map(|r| r["minutes"].as_u64()?.try_into().ok()).collect()
}
fn instant(t: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(t).ok().map(|t| t.timestamp_millis())
}
/// Milliseconds, and whether it is a whole day.
fn time(v: &Value) -> Option<(i64, bool)> {
    if let Some(d) = v["date"].as_str() {
        return Some((d.parse::<NaiveDate>().ok()?.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis(), true));
    }
    Some((instant(v["dateTime"].as_str()?)?, false))
}
fn utc(ms: i64) -> DateTime<Utc> {
    DateTime::from_timestamp_millis(ms).unwrap_or_default()
}
fn day(ms: i64) -> String {
    utc(ms).format("%Y-%m-%d").to_string()
}
fn moment(ms: i64) -> String {
    utc(ms).to_rfc3339_opts(SecondsFormat::Secs, true)
}

/// The first rule, and the days that are left out. Google can also have single days that are added, which we do not know.
fn recurrence(v: &Value, zone: &str) -> (Option<String>, Vec<i64>) {
    let (mut rule, mut skipped) = (None, vec![]);
    for line in v.as_array().into_iter().flatten().filter_map(Value::as_str) {
        let Some((name, value)) = line.split_once(':') else { continue };
        let mut parts = name.split(';');
        match parts.next().unwrap_or_default().to_uppercase().as_str() {
            "RRULE" if rule.is_none() => rule = Some(value.to_string()),
            "EXDATE" => {
                let zone = parts.find_map(|p| p.strip_prefix("TZID=")).unwrap_or(zone);
                skipped.extend(value.split(',').filter_map(|d| left_out(d.trim(), zone)));
            }
            _ => {}
        }
    }
    skipped.sort();
    skipped.dedup();
    (rule, skipped)
}
fn left_out(d: &str, zone: &str) -> Option<i64> {
    if let Ok(day) = NaiveDate::parse_from_str(d, "%Y%m%d") {
        return Some(day.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis());
    }
    let t = NaiveDateTime::parse_from_str(d.trim_end_matches('Z'), "%Y%m%dT%H%M%S").ok()?;
    if d.ends_with('Z') {
        return Some(t.and_utc().timestamp_millis());
    }
    Some(zone.parse::<Tz>().ok()?.from_local_datetime(&t).earliest()?.timestamp_millis())
}

/// What has to be written so that `now` becomes `e`. `null` removes something.
fn changes(now: &Value, e: &Event) -> Map<String, Value> {
    // Of a deleted event, Google may keep nothing but the id.
    let is = read(now, "");
    let new = is.is_none();
    let is = is.unwrap_or_default();
    let mut out = Map::new();
    let mut set = |name: &str, v: Value| { out.insert(name.into(), v); };
    for (name, is, wanted) in [("summary", &is.title, &e.title), ("description", &is.description, &e.description), ("location", &is.location, &e.location)] {
        if is != wanted {
            set(name, wanted.as_str().into());
        }
    }
    let zone = if e.time_zone.is_empty() { "UTC" } else { &e.time_zone };
    if new || (is.all_day, is.starts_at, is.ends_at) != (e.all_day, e.starts_at, e.ends_at) || (!e.time_zone.is_empty() && !e.all_day && is.time_zone != e.time_zone) {
        for (name, at) in [("start", e.starts_at), ("end", e.ends_at)] {
            set(name, if e.all_day { json!({ "date": day(at), "dateTime": null, "timeZone": null }) } else { json!({ "date": null, "dateTime": moment(at), "timeZone": zone }) });
        }
    }
    let mut left: Vec<i64> = e.skipped.clone();
    left.sort();
    left.dedup();
    if is.repeats != e.repeats || is.skipped != left {
        // Lines we do not know stay.
        let line = |l: &&Value| l.as_str().is_some_and(|l| !["RRULE", "EXDATE"].iter().any(|n| l.to_uppercase().starts_with(n)));
        let mut lines: Vec<Value> = e.repeats.iter().map(|r| format!("RRULE:{}", r.trim_start_matches("RRULE:")).into()).collect();
        if e.repeats.is_some() {
            lines.extend(now["recurrence"].as_array().into_iter().flatten().filter(line).cloned());
            lines.extend(left.iter().map(|t| Value::from(if e.all_day {
                format!("EXDATE;VALUE=DATE:{}", utc(*t).format("%Y%m%d"))
            } else if let Ok(tz) = zone.parse::<Tz>() {
                format!("EXDATE;TZID={zone}:{}", utc(*t).with_timezone(&tz).format("%Y%m%dT%H%M%S"))
            } else {
                format!("EXDATE:{}", utc(*t).format("%Y%m%dT%H%M%SZ"))
            })));
        }
        if new || is.repeats.is_some() || e.repeats.is_some() {
            set("recurrence", if lines.is_empty() { Value::Null } else { lines.into() });
        }
    }
    if new || is.state != e.state {
        set("status", match e.state { EventState::Confirmed => "confirmed", EventState::Tentative => "tentative", EventState::Cancelled => "cancelled" }.into());
    }
    if new || is.busy != e.busy {
        set("transparency", if e.busy { "opaque" } else { "transparent" }.into());
    }
    if is.guests != e.guests {
        let old = now["attendees"].as_array();
        set("attendees", e.guests.iter().map(|g| {
            let same = |a: &&Value| a["email"].as_str().is_some_and(|m| m.eq_ignore_ascii_case(&g.person.address));
            let mut a = old.and_then(|o| o.iter().find(same)).cloned().unwrap_or_else(|| json!({ "email": g.person.address }));
            if !g.person.name.is_empty() {
                a["displayName"] = g.person.name.as_str().into();
            }
            a["optional"] = g.optional.into();
            a["responseStatus"] = match g.answer { Answer::Yes => "accepted", Answer::No => "declined", Answer::Maybe => "tentative", Answer::Waiting => "needsAction" }.into();
            a
        }).collect());
    }
    if new || is.reminders != e.reminders {
        set("reminders", match &e.reminders {
            None => json!({ "useDefault": true, "overrides": null }),
            Some(minutes) => {
                let mails = now["reminders"]["overrides"].as_array().into_iter().flatten().filter(|r| r["method"] != "popup").cloned();
                // Google takes five, and at most four weeks before.
                let all = minutes.iter().map(|m| json!({ "method": "popup", "minutes": (*m).min(40320) })).chain(mails).take(5);
                json!({ "useDefault": false, "overrides": all.collect::<Vec<_>>() })
            }
        });
    }
    // Links of meetings made by Google cannot be changed.
    if is.link != e.link && now["hangoutLink"].is_null() && now["conferenceData"].is_null() {
        set("extendedProperties", json!({ "private": { LINK: e.link } }));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeating() {
        let v = json!(["RRULE:FREQ=DAILY", "EXDATE;TZID=Europe/Berlin:20240701T090000,20240102T090000", "EXDATE:20240103T080000Z", "EXDATE;VALUE=DATE:20240104", "RDATE:20250101T000000Z", "odd"]);
        let at = |t| instant(t).unwrap();
        assert_eq!(recurrence(&v, "UTC"), (Some("FREQ=DAILY".into()), vec![at("2024-01-02T08:00:00Z"), at("2024-01-03T08:00:00Z"), at("2024-01-04T00:00:00Z"), at("2024-07-01T07:00:00Z")]));
        assert_eq!(left_out("20240701T090000", "America/New_York"), Some(at("2024-07-01T13:00:00Z")));
        assert_eq!(left_out("20240701T090000", "Nowhere"), None);
    }
    #[test]
    fn nothing_changed_writes_nothing() {
        let v = json!({
            "id": "a", "iCalUID": "a@google.com", "summary": "S", "status": "tentative", "transparency": "transparent",
            "start": { "dateTime": "2024-07-01T09:00:00+02:00", "timeZone": "Europe/Berlin" }, "end": { "dateTime": "2024-07-01T10:00:00+02:00", "timeZone": "Europe/Berlin" },
            "recurrence": ["RRULE:FREQ=DAILY", "RDATE:20250101T000000Z", "EXDATE;TZID=Europe/Berlin:20240703T090000"],
            "attendees": [{ "email": "a@b.c", "responseStatus": "accepted", "comment": "late" }, { "email": "b@b.c", "responseStatus": "needsAction" }],
            "reminders": { "useDefault": false, "overrides": [{ "method": "email", "minutes": 9 }, { "method": "popup", "minutes": 10 }] },
        });
        let mut e = read(&v, "").unwrap();
        assert_eq!(changes(&v, &e), Map::new());
        // What we do not know stays.
        e.skipped.push(instant("2024-07-04T07:00:00Z").unwrap());
        e.guests[1].answer = Answer::No;
        e.reminders = Some(vec![5]);
        assert_eq!(Value::from(changes(&v, &e)), json!({
            "recurrence": ["RRULE:FREQ=DAILY", "RDATE:20250101T000000Z", "EXDATE;TZID=Europe/Berlin:20240703T090000", "EXDATE;TZID=Europe/Berlin:20240704T090000"],
            "attendees": [{ "email": "a@b.c", "responseStatus": "accepted", "comment": "late", "optional": false }, { "email": "b@b.c", "responseStatus": "declined", "optional": false }],
            "reminders": { "useDefault": false, "overrides": [{ "method": "popup", "minutes": 5 }, { "method": "email", "minutes": 9 }] },
        }));
    }
}
