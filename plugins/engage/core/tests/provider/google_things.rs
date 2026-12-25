//! The calendars and contacts of a made-up Google. The tests of the plugin use it too.
use axum::{http::{HeaderMap, Method, StatusCode}, response::{IntoResponse, Response}};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};

#[derive(Default)]
pub struct Things {
    /// Of the account, which is also the name of its first calendar.
    pub address: String,
    /// The list of calendars and of groups. Without any, there are some to look at.
    pub calendars: Vec<Value>,
    pub groups: Vec<Value>,
    pub events: BTreeMap<String, Value>,
    /// The events of the other calendars.
    pub others: BTreeMap<String, Things>,
    pub people: BTreeMap<String, Value>,
    /// Ids, in the order they were changed.
    pub changed: Vec<String>,
    /// Cursors before this one are not known any more.
    pub forgotten: usize,
    /// Does what was asked, but the answer gets lost.
    pub loses: &'static str,
    pub count: u32,
    /// Milliseconds since 1970.
    pub clock: Option<fn() -> i64>,
}
impl Things {
    fn address(&self) -> &str {
        if self.address.is_empty() { "me@gmail.com" } else { &self.address }
    }
    pub fn time(&self) -> String {
        Things::stamp(self.clock.map_or(1_704_067_201_000, |c| c()))
    }
    pub fn stamp(ms: i64) -> String {
        // Days since 1970 as a date, without another library.
        let (days, rest) = (ms.div_euclid(86_400_000) + 719_468, ms.rem_euclid(86_400_000));
        let era = days.div_euclid(146_097);
        let of_era = days.rem_euclid(146_097);
        let year = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
        let of_year = of_era - (365 * year + year / 4 - year / 100);
        let m = (5 * of_year + 2) / 153;
        let (day, month) = (of_year - (153 * m + 2) / 5 + 1, if m < 10 { m + 3 } else { m - 9 });
        let year = year + era * 400 + i64::from(month <= 2);
        format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z", rest / 3_600_000, rest / 60_000 % 60, rest / 1000 % 60, rest % 1000)
    }
    /// Somebody changes an event in the calendar itself.
    #[allow(dead_code)]
    pub fn change(&mut self, id: &str, new: Value) {
        self.count += 1;
        let (etag, time) = (format!("\"{}\"", self.count), self.time());
        let v = self.events.entry(id.into()).or_insert_with(|| json!({ "id": id, "iCalUID": format!("{id}@google.com"), "status": "confirmed" }));
        merge(v, &new);
        (v["etag"], v["updated"]) = (etag.into(), time.into());
        self.changed.push(id.into());
    }
}

pub fn no(status: u16, reason: &str) -> Response {
    (StatusCode::from_u16(status).unwrap(), json!({ "error": { "code": status, "message": format!("about {reason}"), "errors": [{ "reason": reason }] } }).to_string()).into_response()
}
pub fn ok(v: Value) -> Response {
    v.to_string().into_response()
}
/// Two at a time.
pub fn page<T: Clone>(all: &[T], q: &HashMap<String, String>) -> (Vec<T>, Option<String>) {
    let from: usize = q.get("pageToken").map_or(0, |p| p.strip_prefix("page").unwrap().parse().unwrap());
    let most = ["maxResults", "pageSize"].iter().find_map(|n| q.get(*n)).map_or(100, |n| n.parse().unwrap()).min(2);
    (all.iter().skip(from).take(most).cloned().collect(), (from + most < all.len()).then(|| format!("page{}", from + most)))
}

pub fn broken() -> Response {
    axum::body::Body::from_stream(futures_util::stream::iter([Err::<Vec<u8>, _>(std::io::Error::other("cut"))])).into_response()
}

fn merge(old: &mut Value, new: &Value) {
    if let (Some(o), Some(n)) = (old.as_object_mut(), new.as_object()) {
        for (k, v) in n {
            match v {
                Value::Null => { o.remove(k); }
                Value::Object(_) if o.get(k).is_some_and(Value::is_object) => merge(&mut o[k], v),
                _ => { o.insert(k.clone(), v.clone()); }
            }
        }
    }
}
pub fn calendar(w: &mut Things, method: &Method, path: &str, q: &HashMap<String, String>, h: &HeaderMap, body: Value) -> Response {
    if path == "/users/me/calendarList" {
        let all = if !w.calendars.is_empty() { w.calendars.clone() } else { vec![
            json!({ "id": "me@gmail.com", "summary": "Me", "primary": true, "accessRole": "owner", "backgroundColor": "#112233", "timeZone": "Europe/Berlin", "defaultReminders": [{ "method": "popup", "minutes": 30 }, { "method": "email", "minutes": 5 }] }),
            json!({ "id": "de#holiday@group", "summary": "Holidays", "summaryOverride": "Free", "accessRole": "reader", "backgroundColor": "#000000", "timeZone": "UTC" }),
            json!({ "id": "x", "deleted": true }),
        ] };
        let (some, next) = page(&all, q);
        return ok(json!({ "items": some, "nextPageToken": next }));
    }
    let (name, rest) = path.strip_prefix("/calendars/").unwrap().split_once("/events").unwrap();
    if name != w.address() {
        // Each calendar has its own events.
        let (address, clock, loses) = (name.to_string(), w.clock, w.loses);
        let one = w.others.entry(address.clone()).or_default();
        (one.address, one.clock, one.loses) = (address, clock, loses);
        return calendar(one, method, path, q, h, body);
    }
    let id = rest.trim_start_matches('/').to_string();
    let save = |w: &mut Things, id: &str, mut v: Value| {
        w.count += 1;
        for t in ["start", "end"] {
            if let Some(o) = v[t].as_object_mut() { o.retain(|_, v| !v.is_null()) }
        }
        v["etag"] = format!("\"{}\"", w.count).into();
        v["updated"] = w.time().into();
        w.events.insert(id.into(), v.clone());
        w.changed.push(id.into());
        ok(v)
    };
    let etag_ok = |v: &Value| h.get("if-match").is_none_or(|e| v["etag"] == e.to_str().unwrap());
    if let Some(series) = id.strip_suffix("/instances") {
        let stamp = q["originalStart"].replace(['-', ':'], "");
        let id = format!("{series}_{stamp}");
        let v = w.events.get(&id).cloned().unwrap_or_else(|| {
            let mut v = w.events[series].clone();
            v.as_object_mut().unwrap().remove("recurrence");
            v["id"] = id.clone().into();
            v["recurringEventId"] = series.into();
            v["originalStartTime"] = json!({ "dateTime": q["originalStart"], "timeZone": "Europe/Berlin" });
            v["start"] = v["originalStartTime"].clone();
            v["etag"] = "\"0\"".into();
            v
        });
        let there = !stamp.starts_with("1999");
        if there { w.events.insert(id, v.clone()); }
        return ok(json!({ "items": if there { vec![v] } else { vec![] } }));
    }
    match *method {
        Method::GET if id.is_empty() => {
            let from = match q.get("syncToken") {
                Some(t) => t.strip_prefix("sync").unwrap().parse().unwrap(),
                None => 0,
            };
            if q.contains_key("syncToken") && from < w.forgotten {
                return no(410, "fullSyncRequired");
            }
            let mut ids = w.changed[from..].to_vec();
            ids.sort();
            ids.dedup();
            let (some, next) = page(&ids, q);
            let mut v = json!({ "timeZone": "Europe/Berlin", "items": some.iter().map(|i| w.events[i].clone()).collect::<Vec<_>>() });
            match next { Some(n) => v["nextPageToken"] = n.into(), None => v["nextSyncToken"] = format!("sync{}", w.changed.len()).into() }
            ok(v)
        }
        Method::GET => w.events.get(&id).map_or_else(|| no(404, "notFound"), |v| ok(v.clone())),
        Method::POST => {
            let id = body["id"].as_str().unwrap().to_string();
            assert!(id.len() >= 5 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'v').contains(&b)));
            if w.events.contains_key(&id) {
                return no(409, "duplicate");
            }
            let mut v = body;
            v["iCalUID"] = format!("{id}@google.com").into();
            v["organizer"] = json!({ "email": w.address(), "self": true });
            let r = save(w, &id, v);
            if w.loses == "insert" { w.loses = ""; broken() } else { r }
        }
        Method::PATCH => {
            let mut v = w.events[&id].clone();
            if w.loses == "race" { v["etag"] = "\"other\"".into() }
            if !etag_ok(&v) { return no(412, "conditionNotMet") }
            merge(&mut v, &body);
            save(w, &id, v)
        }
        _ => match w.events.get(&id).cloned() {
            None => no(404, "notFound"),
            Some(v) if v["status"] == "cancelled" => no(410, "deleted"),
            Some(v) if !etag_ok(&v) => no(412, "conditionNotMet"),
            Some(v) => {
                let mut gone = json!({ "id": id, "status": "cancelled" });
                if !v["recurringEventId"].is_null() {
                    (gone["recurringEventId"], gone["originalStartTime"]) = (v["recurringEventId"].clone(), v["originalStartTime"].clone());
                }
                save(w, &id, gone);
                StatusCode::NO_CONTENT.into_response()
            }
        },
    }
}

pub fn people(w: &mut Things, method: &Method, path: &str, q: &HashMap<String, String>, body: Value) -> Response {
    let save = |w: &mut Things, id: &str, mut v: Value| {
        w.count += 1;
        v["resourceName"] = id.into();
        // Google makes this one itself out of the others.
        if let Some(n) = v.get_mut("names").and_then(|n| n.get_mut(0)).and_then(Value::as_object_mut) {
            let part = |k: &str| n.get(k).and_then(Value::as_str).unwrap_or_default().trim().to_string();
            let all = [part("givenName"), part("familyName")].join(" ").trim().to_string();
            let all = if all.is_empty() { part("unstructuredName") } else { all };
            n.insert("displayName".into(), all.into());
        }
        v["etag"] = format!("e{}", w.count).into();
        v["metadata"] = json!({ "sources": [{ "type": "CONTACT", "etag": format!("#{}", w.count), "updateTime": w.time() }] });
        w.people.insert(id.into(), v.clone());
        w.changed.push(id.into());
        ok(v)
    };
    if path == "/contactGroups" {
        let all = if !w.groups.is_empty() { w.groups.clone() } else { vec![json!({ "resourceName": "contactGroups/starred", "groupType": "SYSTEM_CONTACT_GROUP", "name": "starred" }), json!({ "resourceName": "contactGroups/7", "groupType": "USER_CONTACT_GROUP", "name": "Chess" }), json!({ "resourceName": "contactGroups/8", "groupType": "USER_CONTACT_GROUP", "name": "Work" })] };
        let (some, next) = page(&all, q);
        return ok(json!({ "contactGroups": some, "nextPageToken": next }));
    }
    if path == "/people/me/connections" {
        assert!(q["requestSyncToken"] == "true" && q["sources"] == "READ_SOURCE_TYPE_CONTACT" && q["personFields"].contains("names"));
        let from = q.get("syncToken").map_or(0, |t| t.strip_prefix("sync").unwrap().parse().unwrap());
        if q.contains_key("syncToken") && from < w.forgotten {
            return (StatusCode::BAD_REQUEST, json!({ "error": { "code": 400, "message": "Sync token is expired.", "status": "FAILED_PRECONDITION", "details": [{ "reason": "EXPIRED_SYNC_TOKEN" }] } }).to_string()).into_response();
        }
        let mut ids = w.changed[from..].to_vec();
        ids.sort();
        ids.dedup();
        let (some, next) = page(&ids, q);
        let mut v = json!({ "connections": some.iter().map(|i| w.people[i].clone()).collect::<Vec<_>>() });
        match next { Some(n) => v["nextPageToken"] = n.into(), None => v["nextSyncToken"] = format!("sync{}", w.changed.len()).into() }
        return ok(v);
    }
    if path == "/people:createContact" {
        w.count += 1;
        let id = format!("people/c{}", w.count);
        let r = save(w, &id, body);
        return if w.loses == "insert" { broken() } else { r };
    }
    let (id, what) = path[1..].split_once(':').unwrap_or((&path[1..], ""));
    let Some(mut v) = w.people.get(id).cloned() else { return no(404, "notFound") };
    match (method, what) {
        (&Method::GET, "") => ok(v),
        (&Method::PATCH, "updateContact") => {
            if body["metadata"]["sources"][0]["etag"] != v["metadata"]["sources"][0]["etag"] || w.loses == "race" {
                return (StatusCode::BAD_REQUEST, json!({ "error": { "code": 400, "message": "changed", "status": "FAILED_PRECONDITION" } }).to_string()).into_response();
            }
            for f in q["updatePersonFields"].split(',') {
                v[f] = body[f].clone();
            }
            save(w, id, v)
        }
        (&Method::DELETE, "deleteContact") => { save(w, id, json!({})); w.people.get_mut(id).unwrap()["metadata"]["deleted"] = true.into(); ok(json!({})) }
        _ => panic!("{method} {path}"),
    }
}
