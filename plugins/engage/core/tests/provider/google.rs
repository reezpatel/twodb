//! A made-up Google that counts units, forgets, ends tokens, and gives everything in pages.
use axum::{Router, body::Bytes, extract::{RawQuery, State}, http::{HeaderMap, Method, StatusCode, Uri}, response::{IntoResponse, Response}};
use base64::{Engine, engine::general_purpose::URL_SAFE};
use engage_core::{Http, provider::{
    Answer, Calendars, Change, Contact, ContactValue, Contacts, Event, EventState, Guest, Mail, Outgoing, PageSize, Person, Place, ProviderError, Remote, Sent, ValueKind,
    google::{Access, Gmail, GoogleCalendars, GoogleContacts, Scope, Service, Setup, Tokens},
}};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::{BTreeMap, HashMap, VecDeque}, sync::{Arc, Mutex}, time::{Duration, Instant}};
use twodb_http::reqwest::Url;

#[derive(Default)]
struct World {
    tokens: u32,
    /// Ended by Google. `access` tokens before this number are not taken.
    valid_from: u32,
    refresh_ended: bool,
    scope: String,
    ends_in: Option<i64>,
    challenge: String,
    /// In the order they arrived: id, labels, mail.
    mails: Vec<(String, Vec<String>, Vec<u8>)>,
    history: Vec<String>,
    forgotten: usize,
    /// Google gives sent mail another id.
    replaces_ids: bool,
    used: VecDeque<(Instant, u32)>,
    limit: u32,
    most: u32,
    events: BTreeMap<String, Value>,
    changed: Vec<String>,
    people: BTreeMap<String, Value>,
    /// Answers to give first, for a path that contains this: status, reason, seconds to wait. `0` closes the connection.
    says: Vec<(&'static str, u16, &'static str, Option<u32>)>,
    /// Does what was asked, but the answer gets lost.
    loses: &'static str,
    asked: Vec<(String, String, Value)>,
    count: u32,
}
type Google = Arc<Mutex<World>>;

fn no(status: u16, reason: &str) -> Response {
    (StatusCode::from_u16(status).unwrap(), json!({ "error": { "code": status, "message": format!("about {reason}"), "errors": [{ "reason": reason }] } }).to_string()).into_response()
}
fn ok(v: Value) -> Response {
    v.to_string().into_response()
}
fn header(mail: &[u8], name: &str) -> Option<String> {
    let text = String::from_utf8_lossy(mail).to_string();
    let head = text.split("\r\n\r\n").next()?.to_string();
    head.replace("\r\n ", " ").lines().find_map(|l| l.strip_prefix(&format!("{name}: ")).map(String::from))
}
/// Two at a time.
fn page<T: Clone>(all: &[T], q: &HashMap<String, String>) -> (Vec<T>, Option<String>) {
    let from: usize = q.get("pageToken").map_or(0, |p| p.strip_prefix("page").unwrap().parse().unwrap());
    let most = ["maxResults", "pageSize"].iter().find_map(|n| q.get(*n)).map_or(100, |n| n.parse().unwrap()).min(2);
    (all.iter().skip(from).take(most).cloned().collect(), (from + most < all.len()).then(|| format!("page{}", from + most)))
}

async fn answer(State(g): State<Google>, method: Method, uri: Uri, RawQuery(q): RawQuery, h: HeaderMap, body: Bytes) -> Response {
    let q: HashMap<String, String> = Url::parse(&format!("http://x/?{}", q.unwrap_or_default())).unwrap().query_pairs().into_owned().collect();
    let path = uri.path().replace("%40", "@").replace("%23", "#");
    let mut w = g.lock().unwrap();
    let sent: Value = serde_json::from_slice(&body).unwrap_or_else(|_| String::from_utf8_lossy(&body).to_string().into());
    w.asked.push((format!("{method} {path}"), serde_json::to_string(&q).unwrap(), sent.clone()));
    if let Some(i) = w.says.iter().position(|s| path.contains(s.0)) {
        let (_, status, reason, wait) = w.says.remove(i);
        match status {
            0 => return broken(),
            1 => return vec![b' '; 151 << 20].into_response(),
            _ => {}
        }
        let mut r = no(status, reason);
        if let Some(s) = wait {
            r.headers_mut().insert("retry-after", s.into());
        }
        return r;
    }
    let form = || Url::parse(&format!("http://x/?{}", String::from_utf8_lossy(&body))).unwrap().query_pairs().into_owned().collect::<HashMap<String, String>>();
    if path == "/token" {
        let f = form();
        if (f["client_id"].as_str(), f["client_secret"].as_str()) != ("id", "secret") {
            return (StatusCode::UNAUTHORIZED, json!({ "error": "invalid_client", "error_description": "The OAuth client was not found." }).to_string()).into_response();
        }
        let challenge = |v: &str| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(v));
        let good = match &*f["grant_type"] {
            "authorization_code" => f["code"] == "code" && f["redirect_uri"] == "https://hub/back" && challenge(&f["code_verifier"]) == w.challenge,
            _ => f["refresh_token"] == "refresh" && !w.refresh_ended,
        };
        if !good {
            return (StatusCode::BAD_REQUEST, json!({ "error": "invalid_grant", "error_description": "Bad Request" }).to_string()).into_response();
        }
        w.tokens += 1;
        let mut v = json!({ "access_token": format!("access{}", w.tokens), "expires_in": 3599, "scope": w.scope, "token_type": "Bearer" });
        if f["grant_type"] == "authorization_code" {
            v["refresh_token"] = "refresh".into();
            v["refresh_token_expires_in"] = w.ends_in.into();
        }
        return ok(v);
    }
    if path == "/revoke" {
        let known = form()["token"] == "refresh" && !w.refresh_ended;
        w.refresh_ended = true;
        return if known { ok(json!({})) } else { (StatusCode::BAD_REQUEST, json!({ "error": "invalid_token" }).to_string()).into_response() };
    }
    let token = h.get("authorization").and_then(|v| v.to_str().ok()?.strip_prefix("Bearer access")?.parse::<u32>().ok()).unwrap_or(0);
    if token < w.valid_from.max(1) {
        return no(401, "authError");
    }
    if path == "/user" {
        return ok(json!({ "email": "me@gmail.com" }));
    }
    if let Some(rest) = path.strip_prefix("/gmail/v1/users/me/").or(path.strip_prefix("/upload/gmail/v1/users/me/")) {
        return gmail(&mut w, rest, &q, &body, path.starts_with("/upload"));
    }
    if let Some(rest) = path.strip_prefix("/calendar") {
        return calendar(&mut w, &method, rest, &q, &h, sent);
    }
    people(&mut w, &method, path.strip_prefix("/people/v1").unwrap(), &q, sent)
}
fn broken() -> Response {
    axum::body::Body::from_stream(futures_util::stream::iter([Err::<Vec<u8>, _>(std::io::Error::other("cut"))])).into_response()
}

fn gmail(w: &mut World, path: &str, q: &HashMap<String, String>, body: &Bytes, upload: bool) -> Response {
    let units = match path {
        "profile" => 1,
        "history" => 2,
        "messages" => 5,
        "messages/send" => 100,
        _ if q["format"] == "raw" => 60,
        _ => 20,
    };
    let now = Instant::now();
    while w.used.front().is_some_and(|u| u.0 + Duration::from_secs(1) < now) {
        w.used.pop_front();
    }
    w.used.push_back((now, units));
    w.most = w.most.max(w.used.iter().map(|u| u.1).sum());
    if w.most > w.limit {
        return no(403, "rateLimitExceeded");
    }
    match path {
        "profile" => ok(json!({ "emailAddress": "me@gmail.com", "messagesTotal": w.mails.len(), "historyId": (1000 + w.history.len()).to_string() })),
        "history" => {
            let from = q["startHistoryId"].parse::<usize>().unwrap() - 1000;
            if from < w.forgotten {
                return no(404, "notFound");
            }
            assert_eq!(q["historyTypes"], "messageAdded");
            // The pages show what there was when the first one was asked for, but the id is that of now.
            let (token, end) = q.get("pageToken").and_then(|t| t.split_once('-')).map_or((None, w.history.len()), |(t, e)| (Some(t), e.parse().unwrap()));
            let q = token.map(|t| ("pageToken".to_string(), t.to_string())).into_iter().collect();
            let (some, next) = page(&w.history[from.min(end)..end], &q);
            let some = &some[..some.len().min(2)];
            let next = next.map(|_| format!("page{}-{end}", token.map_or(0, |t| t[4..].parse::<usize>().unwrap()) + 2));
            let mut v = json!({ "historyId": (1000 + w.history.len()).to_string(), "nextPageToken": next });
            // Google leaves it out if there is none, and tells some mails twice.
            if !some.is_empty() {
                v["history"] = some.iter().map(|id| json!({ "id": "1", "messages": [{ "id": id }], "messagesAdded": [{ "message": { "id": id } }, { "message": { "id": id } }] })).collect();
            }
            ok(v)
        }
        "messages" => {
            let query = &q["q"];
            assert_eq!(q["includeSpamTrash"], "true");
            let hit = |m: &&(String, Vec<String>, Vec<u8>)| {
                let has = |l: &str| m.1.iter().any(|x| x == l);
                if let Some(id) = query.strip_prefix("rfc822msgid:") {
                    return header(&m.2, "Message-ID").is_some_and(|h| h.trim_matches(['<', '>']) == id);
                }
                if query.starts_with("in:sent") { has("SENT") } else { assert_eq!(query, "-in:drafts -in:chats"); !has("DRAFT") }
            };
            let ids: Vec<Value> = w.mails.iter().rev().filter(hit).map(|m| json!({ "id": m.0, "threadId": "t" })).collect();
            let (some, next) = page(&ids, q);
            ok(json!({ "messages": some, "nextPageToken": next, "resultSizeEstimate": 1 }))
        }
        "messages/send" => {
            assert!(upload && q["uploadType"] == "media");
            let text = String::from_utf8(body.to_vec()).unwrap();
            let text = if w.replaces_ids {
                text.lines().map(|l| if l.starts_with("Message-ID: ") { "Message-ID: <new@mail.gmail.com>\r\n".into() } else { format!("{l}\r\n") }).collect()
            } else { text };
            w.count += 1;
            let id = format!("s{}", w.count);
            w.mails.push((id.clone(), vec!["SENT".into()], text.into_bytes()));
            w.history.push(id.clone());
            if w.loses == "send" { broken() } else { ok(json!({ "id": id, "labelIds": ["SENT"] })) }
        }
        _ => {
            let id = path.strip_prefix("messages/").unwrap();
            let Some((n, m)) = w.mails.iter().enumerate().find(|m| m.1.0 == id) else { return no(404, "notFound") };
            if q["format"] == "metadata" {
                let name = &q["metadataHeaders"];
                return ok(json!({ "id": id, "payload": { "headers": header(&m.2, name).map(|v| json!({ "name": name.to_uppercase(), "value": v })).into_iter().collect::<Vec<_>>() } }));
            }
            ok(json!({ "id": id, "labelIds": m.1, "internalDate": (n * 1000).to_string(), "raw": URL_SAFE.encode(&m.2) }))
        }
    }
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
fn calendar(w: &mut World, method: &Method, path: &str, q: &HashMap<String, String>, h: &HeaderMap, body: Value) -> Response {
    if path == "/users/me/calendarList" {
        let all = [
            json!({ "id": "me@gmail.com", "summary": "Me", "primary": true, "accessRole": "owner", "backgroundColor": "#112233", "timeZone": "Europe/Berlin", "defaultReminders": [{ "method": "popup", "minutes": 30 }, { "method": "email", "minutes": 5 }] }),
            json!({ "id": "de#holiday@group", "summary": "Holidays", "summaryOverride": "Free", "accessRole": "reader", "backgroundColor": "#000000", "timeZone": "UTC" }),
            json!({ "id": "x", "deleted": true }),
        ];
        let (some, next) = page(&all, q);
        return ok(json!({ "items": some, "nextPageToken": next }));
    }
    let rest = path.strip_prefix("/calendars/me@gmail.com/events").unwrap();
    let id = rest.trim_start_matches('/').to_string();
    let save = |w: &mut World, id: &str, mut v: Value| {
        w.count += 1;
        for t in ["start", "end"] {
            if let Some(o) = v[t].as_object_mut() { o.retain(|_, v| !v.is_null()) }
        }
        v["etag"] = format!("\"{}\"", w.count).into();
        v["updated"] = "2024-01-01T00:00:00.000Z".into();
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
            v["organizer"] = json!({ "email": "me@gmail.com", "self": true });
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
            Some(_) => { save(w, &id, json!({ "id": id, "status": "cancelled" })); StatusCode::NO_CONTENT.into_response() }
        },
    }
}

fn people(w: &mut World, method: &Method, path: &str, q: &HashMap<String, String>, body: Value) -> Response {
    let save = |w: &mut World, id: &str, mut v: Value| {
        w.count += 1;
        v["resourceName"] = id.into();
        v["etag"] = format!("e{}", w.count).into();
        v["metadata"] = json!({ "sources": [{ "type": "CONTACT", "etag": format!("#{}", w.count), "updateTime": "2024-01-01T00:00:01Z" }] });
        w.people.insert(id.into(), v.clone());
        w.changed.push(id.into());
        ok(v)
    };
    if path == "/contactGroups" {
        let all = [json!({ "resourceName": "contactGroups/starred", "groupType": "SYSTEM_CONTACT_GROUP", "name": "starred" }), json!({ "resourceName": "contactGroups/7", "groupType": "USER_CONTACT_GROUP", "name": "Chess" }), json!({ "resourceName": "contactGroups/8", "groupType": "USER_CONTACT_GROUP", "name": "Work" })];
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

const ALL: &str = "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/contacts openid https://www.googleapis.com/auth/userinfo.email";

async fn start() -> (Google, Http, Setup) {
    let g: Google = Arc::new(Mutex::new(World { scope: ALL.into(), limit: 6000, tokens: 1, ..World::default() }));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let at = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
    tokio::spawn(axum::serve(l, Router::new().fallback(answer).with_state(g.clone())).into_future());
    let service = Service {
        token: format!("{at}/token"), revoke: format!("{at}/revoke"), user: format!("{at}/user"), gmail: at.clone(), calendar: format!("{at}/calendar"), people: format!("{at}/people/v1"),
        minute: Duration::from_millis(1200), pause: Duration::from_millis(5), ..Service::default()
    };
    (g, Http::new(&["127.0.0.1".into()]).unwrap(), Setup { client_id: "id".into(), client_secret: "secret".into(), back: "https://hub/back".into(), service })
}
fn tokens() -> Tokens {
    Tokens { access: "access1".into(), refresh: "refresh".into(), expires: i64::MAX / 2, ends: Some(5) }
}
async fn access() -> (Google, Access) {
    let (g, http, setup) = start().await;
    (g, Access::new(http, setup, tokens()))
}
fn arrive(g: &Google, id: &str, labels: &[&str]) {
    let mut w = g.lock().unwrap();
    w.mails.push((id.into(), labels.iter().map(|l| l.to_string()).collect(), format!("Message-ID: <{id}@x>\r\n\r\n{id} ü\r\n").into_bytes()));
    w.history.push(id.into());
}
fn asked(g: &Google, what: &str) -> usize {
    g.lock().unwrap().asked.iter().filter(|a| a.0.contains(what)).count()
}
fn ids(b: &engage_core::provider::Batch) -> Vec<&str> {
    b.mails.iter().map(|m| &*m.remote_id).collect()
}
fn refused<T: std::fmt::Debug>(r: Result<T, ProviderError>, says: &str) {
    assert!(matches!(&r, Err(ProviderError::Refused { why }) if why.contains(says)), "{r:?} does not say {says}");
}

#[tokio::test]
async fn signing_in() {
    let (g, http, setup) = start().await;
    let s = setup.start(&[Scope::Mail, Scope::Calendars], Some("me@gmail.com")).unwrap();
    let url = Url::parse(&s.url).unwrap();
    let q: HashMap<_, _> = url.query_pairs().into_owned().collect();
    assert_eq!(url.host_str(), Some("accounts.google.com"));
    for (k, v) in [("access_type", "offline"), ("prompt", "consent"), ("include_granted_scopes", "true"), ("code_challenge_method", "S256"), ("redirect_uri", "https://hub/back"), ("login_hint", "me@gmail.com"), ("response_type", "code"), ("state", &s.state)] {
        assert_eq!(q[k], v, "{k}");
    }
    assert!(q["scope"].contains("gmail.send") && q["scope"].contains("calendar.events") && !q["scope"].contains("contacts") && q["scope"].ends_with("userinfo.email"));
    assert!(!s.url.contains(&s.verifier));
    g.lock().unwrap().challenge = q["code_challenge"].clone();

    refused(setup.finish(&http, &s, "other", "code").await, "another sign-in");
    refused(setup.finish(&http, &s, &s.state, "old").await, "too old");
    let grant = setup.finish(&http, &s, &s.state, "code").await.unwrap();
    assert_eq!((&*grant.address, &*grant.tokens.access, &*grant.tokens.refresh, grant.tokens.ends), ("me@gmail.com", "access2", "refresh", None));
    assert_eq!(grant.scopes, [Scope::Mail, Scope::Calendars]);
    assert!(grant.tokens.is_fresh());
    g.lock().unwrap().ends_in = Some(604_799);
    let grant = setup.finish(&http, &s, &s.state, "code").await.unwrap();
    let days = (grant.tokens.ends.unwrap() - chrono::Utc::now().timestamp_millis()) as f64 / 86_400_000.0;
    assert!((6.9..7.0).contains(&days));
    let renewed = setup.renew(&http, &grant.tokens).await.unwrap();
    assert_eq!((renewed.ends, &*renewed.refresh), (grant.tokens.ends, "refresh"), "renewing does not make it longer");

    // Boxes the user did not tick.
    g.lock().unwrap().scope = ALL.replace("https://www.googleapis.com/auth/calendar.events ", "");
    assert_eq!(setup.finish(&http, &s, &s.state, "code").await.unwrap().scopes, [Scope::Mail]);
    g.lock().unwrap().scope = ALL.replace("https://www.googleapis.com/auth/gmail.send ", "");
    refused(setup.finish(&http, &s, &s.state, "code").await, "mail was not allowed");

    // Google repeats what it did not like.
    g.lock().unwrap().says = vec![("/token", 400, "invalid 4/very-secret-code", None)];
    let e = setup.finish(&http, &s, &s.state, "4/very-secret-code").await.unwrap_err();
    assert!(!format!("{e:?} {e}").contains("very"), "{e:?}");
    let printed = format!("{s:?} {grant:?} {setup:?} {:?}", Access::new(http.clone(), setup.clone(), grant.tokens.clone()));
    for secret in ["access3", "\"refresh\"", "\"secret\"", &*s.verifier, &*s.state] {
        assert!(!printed.contains(secret), "{secret}: {printed}");
    }
    setup.revoke(&http, &grant.tokens).await.unwrap();
    setup.revoke(&http, &grant.tokens).await.unwrap();
    assert_eq!(setup.renew(&http, &grant.tokens).await, Err(ProviderError::SignIn));
    let wrong = Setup { client_secret: "x".into(), ..setup };
    refused(wrong.renew(&http, &grant.tokens).await, "Its admin has to check");
}

#[tokio::test]
async fn tokens_end() {
    let (g, a) = access().await;
    let m = Gmail::new(a.clone());
    g.lock().unwrap().valid_from = 2;
    let all = futures_util::future::join_all((0..8).map(|_| m.new(None))).await;
    assert!(all.iter().all(|r| r.is_ok()), "{all:?}");
    assert_eq!(asked(&g, "/token"), 1, "renewed only once");
    assert_eq!((a.tokens().await.access.as_str(), a.tokens().await.ends), ("access2", Some(5)));
    // Google does not take the new one either.
    g.lock().unwrap().valid_from = 99;
    assert_eq!(m.new(None).await.unwrap_err(), ProviderError::SignIn);
    g.lock().unwrap().refresh_ended = true;
    assert_eq!(m.new(None).await.unwrap_err(), ProviderError::SignIn);

    let (g, http, setup) = start().await;
    let old = Access::new(http, setup, Tokens { expires: 0, ..tokens() });
    Gmail::new(old).new(None).await.unwrap();
    assert_eq!(asked(&g, "/profile"), 1, "one that is too old is not tried");
}

#[tokio::test]
async fn new_mail() {
    let (g, a) = access().await;
    arrive(&g, "before", &["INBOX"]);
    let m = Gmail::new(a).pages(PageSize { mails: 3, bytes: 1 << 20 });
    let first = m.new(None).await.unwrap();
    assert!(first.mails.is_empty() && first.next.is_none());
    for (id, labels) in [("a", &["INBOX", "UNREAD"][..]), ("d", &["DRAFT"]), ("b", &["SENT", "INBOX"]), ("c", &["SPAM", "UNREAD"]), ("e", &["TRASH", "INBOX"]), ("f", &["Label_1"]), ("gone", &[]), ("g", &["SENT"])] {
        arrive(&g, id, labels);
    }
    g.lock().unwrap().mails.retain(|m| m.0 != "gone");
    let (mut cursor, mut found, mut rounds) = (first.cursor, vec![], 0);
    loop {
        let b = m.new(cursor.as_deref()).await.unwrap();
        assert!(b.mails.len() <= 3);
        assert_eq!(ids(&m.new(cursor.as_deref()).await.unwrap()), ids(&b), "the same again after a crash");
        found.extend(b.mails.iter().map(|m| (m.remote_id.clone(), m.place, m.read)));
        cursor = b.cursor;
        rounds += 1;
        if b.next.is_none() { break }
        assert!(rounds < 20);
    }
    let want = [("a", Place::Inbox, false), ("b", Place::Inbox, true), ("c", Place::Spam, false), ("e", Place::Trash, true), ("f", Place::Archive, true), ("g", Place::Sent, true)];
    assert_eq!(found, want.map(|(i, p, r)| (i.to_string(), p, r)));
    let b = m.new(cursor.as_deref()).await.unwrap();
    assert!(b.mails.is_empty() && b.next.is_none());

    g.lock().unwrap().forgotten = 9999;
    assert_eq!(m.new(cursor.as_deref()).await.unwrap_err(), ProviderError::CursorGone);
    assert_eq!(m.new(Some("odd")).await.unwrap_err(), ProviderError::CursorGone);
    assert!(!m.wait().await.unwrap());
}

#[tokio::test]
async fn old_mail_and_ids() {
    let (g, a) = access().await;
    for n in 0..9 {
        arrive(&g, &format!("m{n}"), if n == 4 { &["DRAFT"] } else { &["INBOX"] });
    }
    for size in [PageSize { mails: 3, bytes: 1 << 20 }, PageSize { mails: 50, bytes: 1 }, PageSize { mails: 1, bytes: 1 }] {
        let m = Gmail::new(a.clone()).pages(size);
        let (mut page, mut found) = (None, vec![]);
        loop {
            let b = m.old(page.as_deref()).await.unwrap();
            assert_eq!(b.total, Some(9));
            assert!(size.bytes > 1 || b.mails.len() == 1);
            found.extend(ids(&b).iter().map(|i| i.to_string()));
            page = b.next;
            if page.is_none() { break }
        }
        assert_eq!(found, ["m8", "m7", "m6", "m5", "m3", "m2", "m1", "m0"]);
    }
    let m = Gmail::new(a);
    let (mut page, mut all) = (None, vec![]);
    loop {
        let (some, next) = m.ids(page.as_deref()).await.unwrap();
        all.extend(some);
        page = next;
        if page.is_none() { break }
    }
    assert_eq!(all.len(), 8);
    let one = m.get("m3").await.unwrap().unwrap();
    assert_eq!((&one.bytes[..], one.at), ("Message-ID: <m3@x>\r\n\r\nm3 ü\r\n".as_bytes(), 3000));
    assert!(m.get("nothing").await.unwrap().is_none());
    assert!(m.get("../../x?y").await.unwrap().is_none());
}

#[tokio::test]
async fn the_quota_is_kept() {
    let (g, a) = access().await;
    for n in 0..150 {
        arrive(&g, &format!("m{n}"), &["INBOX"]);
    }
    let m = Gmail::new(a).pages(PageSize { mails: 30, bytes: 1 << 20 });
    let old = tokio::spawn({
        let m = m.clone();
        async move {
            let mut page = None;
            loop {
                page = m.old(page.as_deref()).await.unwrap().next;
                if page.is_none() { return }
            }
        }
    });
    tokio::time::sleep(Duration::from_millis(400)).await;
    // Old mail has used its two thirds by now. What the user wants does not wait.
    let start = Instant::now();
    for _ in 0..10 {
        m.get("m5").await.unwrap().unwrap();
    }
    assert!(start.elapsed() < Duration::from_millis(400), "{:?}", start.elapsed());
    assert!(!old.is_finished());
    old.await.unwrap();
    let w = g.lock().unwrap();
    assert!((4000..=6000).contains(&w.most), "{}", w.most);
}

#[tokio::test]
async fn google_is_busy() {
    let (g, a) = access().await;
    arrive(&g, "a", &["INBOX"]);
    let m = Gmail::new(a);
    let say = |s: &[(&'static str, u16, &'static str, Option<u32>)]| {
        let mut w = g.lock().unwrap();
        w.says = s.to_vec();
        w.asked.clear();
    };
    say(&[("messages/a", 429, "rateLimitExceeded", Some(1)), ("messages/a", 403, "userRateLimitExceeded", None), ("messages/a", 0, "", None)]);
    let start = Instant::now();
    m.get("a").await.unwrap().unwrap();
    assert!(start.elapsed() > Duration::from_secs(1));
    say(&[("messages/a", 429, "x", Some(900))]);
    assert_eq!(m.get("a").await.unwrap_err(), ProviderError::Later { seconds: 900 });
    say(&[("messages/a", 403, "rateLimitExceeded", None); 9]);
    assert_eq!(m.get("a").await.unwrap_err(), ProviderError::Later { seconds: 60 });
    assert_eq!(asked(&g, "messages/a"), 4);
    say(&[("messages/a", 403, "dailyLimitExceeded", None)]);
    assert_eq!(m.get("a").await.unwrap_err(), ProviderError::Later { seconds: 3600 });
    say(&[("messages/a", 503, "backendError", None); 9]);
    assert!(matches!(m.get("a").await.unwrap_err(), ProviderError::Connection { .. }));
    say(&[("messages/a", 1, "", None); 4]);
    assert_eq!(m.get("a").await.unwrap_err(), ProviderError::Connection { why: "Google sent too much".into() });
    // Gmail writes the time into the text.
    say(&[("messages/a", 429, "it. Retry after 2100-01-01T00:00:00.000Z", None)]);
    assert_eq!(m.get("a").await.unwrap_err(), ProviderError::Later { seconds: 86_400 });
    say(&[("messages/a", 400, "Bearer access1 of", None)]);
    let e = m.get("a").await.unwrap_err();
    assert!(!format!("{e:?} {e}").contains("access1"), "{e:?}");
    say(&[("messages/a", 403, "insufficientPermissions", None)]);
    assert_eq!(m.get("a").await.unwrap_err(), ProviderError::SignIn);
    say(&[("messages/a", 403, "accessNotConfigured", None)]);
    refused(m.get("a").await, "about accessNotConfigured");
}

fn draft(to: &[&str], head: &str) -> Outgoing {
    Outgoing { header_id: "<our@id>".into(), sender: "me@gmail.com".into(), recipients: to.iter().map(|t| t.to_string()).collect(), bytes: format!("Message-ID: <our@id>\r\n{head}\r\n\r\nHi\r\n").into() }
}
#[tokio::test]
async fn sending() {
    let (g, a) = access().await;
    let m = Gmail::new(a);
    let mail = draft(&["b@x", "C@x", "hidden@x"], "To: B <b@x>\r\nCc: c@x");
    assert_eq!(m.send(&mail).await.unwrap(), Sent::Yes { remote_id: Some("s1".into()), header_id: None });
    let sent = String::from_utf8(g.lock().unwrap().mails[0].2.clone()).unwrap();
    assert_eq!(sent, format!("X-Engage-ID: our@id\r\nBcc: hidden@x\r\n{}", String::from_utf8_lossy(&mail.bytes)));
    assert_eq!(m.was_sent("<our@id>").await.unwrap(), Some(true));
    assert_eq!(m.was_sent("<no@id>").await.unwrap(), Some(false));

    g.lock().unwrap().replaces_ids = true;
    g.lock().unwrap().mails.clear();
    assert_eq!(m.send(&mail).await.unwrap(), Sent::Yes { remote_id: Some("s2".into()), header_id: Some("<new@mail.gmail.com>".into()) });
    assert_eq!(m.was_sent("<our@id>").await.unwrap(), Some(true), "also with another id");

    g.lock().unwrap().mails.clear();
    g.lock().unwrap().loses = "send";
    g.lock().unwrap().asked.clear();
    assert_eq!(m.send(&mail).await.unwrap(), Sent::Unsure);
    assert_eq!(asked(&g, "/send"), 1, "never twice");
    assert_eq!(m.was_sent("<our@id>").await.unwrap(), Some(true));
    g.lock().unwrap().says = vec![("/send", 500, "", None)];
    g.lock().unwrap().asked.clear();
    assert_eq!(m.send(&mail).await.unwrap(), Sent::Unsure);
    assert_eq!(asked(&g, "/send"), 1, "never twice");
    // Google is only busy, or the token has ended: it was not taken.
    g.lock().unwrap().loses = "";
    g.lock().unwrap().mails.clear();
    g.lock().unwrap().says = vec![("/send", 429, "", None), ("/send", 401, "", None)];
    assert!(matches!(m.send(&mail).await.unwrap(), Sent::Yes { .. }));
    assert_eq!(g.lock().unwrap().mails.len(), 1);

    g.lock().unwrap().says = vec![("/send", 400, "invalidArgument", None)];
    refused(m.send(&mail).await, "about invalidArgument");
    g.lock().unwrap().asked.clear();
    refused(m.send(&draft(&[], "To: b@x")).await, "no recipients");
    refused(m.send(&draft(&["x@y>\r\nX: y"], "")).await, "not a mail address");
    refused(m.send(&draft(&["b@x"], "To: b@x, more@x")).await, "more@x");
    assert_eq!(asked(&g, "/send"), 0);
}
#[tokio::test]
async fn too_many_sent_mails_to_be_sure() {
    let (g, a) = access().await;
    for n in 0..5 {
        arrive(&g, &format!("m{n}"), &["SENT"]);
    }
    assert_eq!(Gmail::new(a).was_sent("<our@id>").await.unwrap(), None, "there are more pages");
}

fn at(t: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(t).unwrap().timestamp_millis()
}
fn event() -> Event {
    Event {
        uid: "ours@twodb".into(), title: "Chess".into(), description: "d".into(), location: "Club".into(), link: Some("https://meet.example/1".into()),
        starts_at: at("2024-07-01T07:00:00Z"), ends_at: at("2024-07-01T08:00:00Z"), time_zone: "Europe/Berlin".into(),
        repeats: Some("FREQ=WEEKLY;BYDAY=MO".into()), skipped: vec![at("2024-07-08T07:00:00Z")], busy: true,
        guests: vec![Guest { person: Person { name: "B".into(), address: "b@x".into() }, answer: Answer::Waiting, optional: true }], reminders: Some(vec![10, 0]), ..Event::default()
    }
}
async fn all_events(c: &GoogleCalendars, cursor: Option<&str>) -> (Vec<Change<Remote<Event>>>, String) {
    let (mut cursor, mut all) = (cursor.map(String::from), vec![]);
    loop {
        let r = c.changes("me@gmail.com", cursor.as_deref()).await.unwrap();
        all.extend(r.items);
        if !r.more { return (all, r.cursor) }
        cursor = Some(r.cursor);
    }
}
const ME: &str = "me@gmail.com";

#[tokio::test]
async fn events_both_ways() {
    let (g, a) = access().await;
    let c = GoogleCalendars::new(a);
    let all = c.calendars().await.unwrap();
    assert_eq!(all.iter().map(|c| (&*c.id, &*c.name, c.read_only, c.main, c.reminders.clone())).collect::<Vec<_>>(), [(ME, "Me", false, true, vec![30]), ("de#holiday@group", "Free", true, false, vec![])]);

    let e = event();
    g.lock().unwrap().loses = "insert";
    let saved = c.insert(ME, &e, true).await.unwrap();
    assert_eq!(g.lock().unwrap().events.len(), 1, "tried again, but there is only one");
    let same = Event { uid: saved.item.uid.clone(), organizer: saved.item.organizer.clone(), edited_at: saved.item.edited_at, ..e.clone() };
    assert_eq!(saved.item, same);
    let raw = g.lock().unwrap().events[&saved.id].clone();
    assert_eq!((&raw["start"], &raw["recurrence"]), (&json!({ "dateTime": "2024-07-01T07:00:00Z", "timeZone": "Europe/Berlin" }), &json!(["RRULE:FREQ=WEEKLY;BYDAY=MO", "EXDATE;TZID=Europe/Berlin:20240708T090000"])));
    assert!(g.lock().unwrap().asked.iter().any(|a| a.0.starts_with("POST") && a.1.contains("\"sendUpdates\":\"all\"")));

    let (first, cursor) = all_events(&c, None).await;
    assert_eq!(first, [Change::Saved(saved.clone())]);
    // Google knows more than we do, and keeps it.
    g.lock().unwrap().events.get_mut(&saved.id).unwrap()["colorId"] = "5".into();
    let mut moved = saved.item.clone();
    (moved.title, moved.all_day, moved.starts_at, moved.ends_at) = ("New".into(), true, at("2024-07-02T00:00:00Z"), at("2024-07-04T00:00:00Z"));
    (moved.skipped, moved.reminders, moved.link) = (vec![at("2024-07-09T00:00:00Z")], None, None);
    let changed = c.change(ME, &saved.id, Some(&saved.etag), &moved, false).await.unwrap();
    let raw = g.lock().unwrap().events[&saved.id].clone();
    assert_eq!((&raw["colorId"], &raw["start"], &raw["end"]), (&json!("5"), &json!({ "date": "2024-07-02" }), &json!({ "date": "2024-07-04" })));
    assert_eq!(raw["recurrence"][1], "EXDATE;VALUE=DATE:20240709");
    assert_eq!((&changed.item.title, changed.item.all_day, changed.item.starts_at, &changed.item.reminders, &changed.item.link, &changed.item.skipped), (&moved.title, true, moved.starts_at, &None, &None, &moved.skipped));
    assert_eq!(c.change(ME, &saved.id, Some(&saved.etag), &moved, false).await.unwrap_err(), ProviderError::Changed, "we knew an old one");
    g.lock().unwrap().loses = "race";
    let later = Event { title: "Later".into(), ..changed.item.clone() };
    assert_eq!(c.change(ME, &saved.id, Some(&changed.etag), &later, false).await.unwrap_err(), ProviderError::Changed, "between reading and writing");
    g.lock().unwrap().loses = "";
    assert_eq!(c.delete(ME, &saved.id, Some(&saved.etag), false).await.unwrap_err(), ProviderError::Changed);
    // Nothing to write.
    g.lock().unwrap().asked.clear();
    c.change(ME, &saved.id, Some(&changed.etag), &changed.item, false).await.unwrap();
    assert_eq!(asked(&g, "PATCH"), 0);

    let (second, cursor) = all_events(&c, Some(&cursor)).await;
    assert_eq!(second, [Change::Saved(changed.clone())]);
    c.delete(ME, &saved.id, Some(&changed.etag), false).await.unwrap();
    c.delete(ME, &saved.id, None, false).await.unwrap();
    c.delete(ME, "nothing", None, false).await.unwrap();
    assert_eq!(all_events(&c, Some(&cursor)).await.0, [Change::Gone(saved.id.clone())]);
    // The user takes the deletion back.
    assert_eq!(c.insert(ME, &e, false).await.unwrap().item.state, EventState::Confirmed);

    g.lock().unwrap().forgotten = 99;
    assert_eq!(c.changes(ME, Some(&cursor)).await.unwrap_err(), ProviderError::CursorGone);
    assert_eq!(c.changes(ME, Some("odd")).await.unwrap_err(), ProviderError::CursorGone);
}

#[tokio::test]
async fn one_day_of_a_series() {
    let (g, a) = access().await;
    let c = GoogleCalendars::new(a);
    let series = c.insert(ME, &event(), false).await.unwrap();
    let (_, cursor) = all_events(&c, None).await;
    let day = at("2024-07-15T07:00:00Z");
    let one = Event {
        title: "Later".into(), starts_at: day + 3_600_000, ends_at: day + 7_200_000, series: Some(series.id.clone()), instead_of: Some(day), repeats: None, skipped: vec![], ..event()
    };
    let saved = c.insert(ME, &one, false).await.unwrap();
    assert_eq!(saved.id, format!("{}_20240715T070000Z", series.id));
    assert_eq!((saved.item.series.as_ref(), saved.item.instead_of, saved.item.starts_at, &*saved.item.title), (Some(&series.id), Some(day), day + 3_600_000, "Later"));
    // Leaving out a day.
    c.insert(ME, &Event { instead_of: Some(day + 7 * 86_400_000), state: EventState::Cancelled, ..one.clone() }, false).await.unwrap();
    let (changed, _) = all_events(&c, Some(&cursor)).await;
    let states: Vec<_> = changed.iter().map(|x| if let Change::Saved(r) = x { (r.item.instead_of, r.item.state) } else { panic!() }).collect();
    assert_eq!(states, [(Some(day), EventState::Confirmed), (Some(day + 7 * 86_400_000), EventState::Cancelled)]);
    // As Google sends it in a list: only id, series and day.
    let id = format!("{}_20240729T070000Z", series.id);
    g.lock().unwrap().events.insert(id.clone(), json!({ "id": id, "status": "cancelled", "recurringEventId": series.id, "originalStartTime": { "dateTime": "2024-07-29T09:00:00+02:00" } }));
    g.lock().unwrap().changed.push(id.clone());
    let (all, _) = all_events(&c, None).await;
    assert!(all.iter().any(|x| matches!(x, Change::Saved(r) if r.id == id && r.item.instead_of == Some(at("2024-07-29T07:00:00Z")) && r.item.state == EventState::Cancelled && r.item.time_zone == "Europe/Berlin")));
    refused(c.insert(ME, &Event { instead_of: Some(at("1999-01-01T00:00:00Z")), ..one.clone() }, false).await, "does not take place");
    refused(c.insert(ME, &Event { instead_of: None, ..one }, false).await, "which day");
}

#[tokio::test]
async fn contacts_both_ways() {
    let (g, a) = access().await;
    let c = GoogleContacts::new(a);
    assert_eq!(c.groups().await.unwrap().iter().map(|g| &*g.name).collect::<Vec<_>>(), ["Chess", "Work"]);
    let mut ada = Contact {
        name: "Ada Lovelace".into(), first_name: "Ada".into(), last_name: "Lovelace".into(), company: "Engines".into(), birthday: Some("--12-10".into()), starred: true, groups: vec!["contactGroups/7".into()],
        values: vec![ContactValue { kind: ValueKind::Email, label: "home".into(), value: "ada@x".into() }, ContactValue { kind: ValueKind::Phone, label: "mobile".into(), value: "+1 2".into() }], ..Contact::default()
    };
    let saved = c.insert(&ada).await.unwrap();
    // Google makes this one.
    ada.name = String::new();
    ada.edited_at = at("2024-01-01T00:00:01Z");
    assert_eq!(saved.item, ada);
    for n in 0..3 {
        c.insert(&Contact { name: format!("N{n}"), ..Contact::default() }).await.unwrap();
    }
    let all = async |mut cursor: Option<String>| {
        let mut items = vec![];
        loop {
            let r = c.changes(cursor.as_deref()).await.unwrap();
            items.extend(r.items);
            cursor = Some(r.cursor);
            if !r.more { return (items, cursor) }
        }
    };
    let (first, cursor) = all(None).await;
    assert_eq!(first.len(), 4);
    assert_eq!(first[0], Change::Saved(saved.clone()));

    // Something we do not know.
    g.lock().unwrap().people.get_mut(&saved.id).unwrap()["names"][0]["honorificPrefix"] = "Dr.".into();
    let king = Contact { last_name: "King".into(), birthday: None, values: vec![], ..saved.item.clone() };
    let changed = c.change(&saved.id, Some(&saved.etag), &king).await.unwrap();
    assert_eq!((&*changed.item.last_name, &changed.item.birthday, changed.item.values.len(), changed.item.starred), ("King", &None, 0, true));
    assert_eq!(g.lock().unwrap().people[&saved.id]["names"][0]["honorificPrefix"], "Dr.");
    assert_eq!(c.change(&saved.id, Some(&saved.etag), &king).await.unwrap_err(), ProviderError::Changed);
    g.lock().unwrap().loses = "race";
    assert_eq!(c.change(&saved.id, None, &ada).await.unwrap_err(), ProviderError::Changed, "between reading and writing");
    g.lock().unwrap().loses = "";
    c.delete(&saved.id).await.unwrap();
    c.delete("people/c999").await.unwrap();
    refused(c.delete("../x").await, "not a contact");
    assert_eq!(all(cursor.clone()).await.0, [Change::Gone(saved.id.clone())]);
    g.lock().unwrap().forgotten = 99;
    assert_eq!(c.changes(cursor.as_deref()).await.unwrap_err(), ProviderError::CursorGone);

    g.lock().unwrap().loses = "insert";
    g.lock().unwrap().asked.clear();
    assert!(matches!(c.insert(&ada).await.unwrap_err(), ProviderError::Connection { .. }));
    assert_eq!(asked(&g, "createContact"), 1, "it would be there twice");
}

#[tokio::test]
async fn mail_that_arrives_between_two_pages() {
    let (g, a) = access().await;
    let m = Gmail::new(a);
    let mut cursor = m.new(None).await.unwrap().cursor;
    for n in 0..5 {
        arrive(&g, &format!("m{n}"), &["INBOX"]);
    }
    let (mut found, mut late) = (vec![], false);
    loop {
        let b = m.new(cursor.as_deref()).await.unwrap();
        found.extend(ids(&b).into_iter().map(String::from));
        cursor = b.cursor;
        if !late {
            arrive(&g, "late", &["INBOX"]);
            late = true;
        } else if b.next.is_none() {
            break;
        }
    }
    found.extend(ids(&m.new(cursor.as_deref()).await.unwrap()).into_iter().map(String::from));
    // Some twice is fine, as the plugin knows the ids. One too few is not.
    found.sort();
    found.dedup();
    assert_eq!(found, ["late", "m0", "m1", "m2", "m3", "m4"]);
}

#[tokio::test]
async fn google_stops_at_every_step() {
    for (status, wait) in [(0, None), (503, None), (408, None), (429, Some(900))] {
        for path in ["/profile", "/messages", "messages/m4", "messages/m3", "messages/m2", "messages/m0"] {
            let (g, a) = access().await;
            for n in 0..5 {
                arrive(&g, &format!("m{n}"), &["INBOX"]);
            }
            // As long as it is tried in one go.
            g.lock().unwrap().says = vec![(path, status, "backendError", wait); if wait.is_some() { 1 } else { 4 }];
            let m = Gmail::new(a);
            let (mut page, mut found, mut errors) = (None, vec![], 0);
            loop {
                match m.old(page.as_deref()).await {
                    Ok(b) => {
                        found.extend(ids(&b).into_iter().map(String::from));
                        page = b.next;
                        if page.is_none() { break }
                    }
                    Err(e) => {
                        errors += 1;
                        assert!(if wait.is_some() { e == ProviderError::Later { seconds: 900 } } else { matches!(e, ProviderError::Connection { .. }) }, "{e:?}");
                    }
                }
            }
            assert_eq!(found, ["m4", "m3", "m2", "m1", "m0"], "{path} {status}");
            assert!(errors <= 1, "{errors}");
            assert_eq!(asked(&g, "messages/m1"), 1, "what we have is not read again");
        }
    }
}

#[tokio::test]
async fn access_that_was_withdrawn() {
    let (g, a) = access().await;
    { let mut w = g.lock().unwrap(); w.valid_from = 99; w.refresh_ended = true; }
    let (m, c, p) = (Gmail::new(a.clone()), GoogleCalendars::new(a.clone()), GoogleContacts::new(a));
    let all = [
        m.new(Some(r#"{"history":"1000"}"#)).await.map(|_| ()), m.old(None).await.map(|_| ()), m.ids(None).await.map(|_| ()), m.get("a").await.map(|_| ()),
        m.send(&draft(&["b@x"], "To: b@x")).await.map(|_| ()), m.was_sent("<a@b>").await.map(|_| ()),
        c.calendars().await.map(|_| ()), c.changes(ME, None).await.map(|_| ()), c.insert(ME, &event(), true).await.map(|_| ()), c.delete(ME, "x", None, true).await,
        p.groups().await.map(|_| ()), p.changes(None).await.map(|_| ()), p.insert(&Contact::default()).await.map(|_| ()), p.delete("people/c1").await,
    ];
    assert!(all.iter().all(|r| *r == Err(ProviderError::SignIn)), "{all:?}");
    assert!(g.lock().unwrap().mails.is_empty());
}

/// Without skipping it, neither new nor old mail would ever get past it.
#[tokio::test]
async fn a_single_mail_that_google_cannot_read() {
    let setting = async |skip_after| {
        let (g, http, mut setup) = start().await;
        setup.service.skip_after = skip_after;
        let m = Gmail::new(Access::new(http, setup, tokens()));
        let cursor = m.new(None).await.unwrap().cursor.unwrap();
        (0..5).for_each(|n| arrive(&g, &format!("m{n}"), &["INBOX"]));
        (g, m, cursor)
    };
    let read = async |m: &Gmail, cursor: Option<&str>| {
        let (mut at, mut found) = (cursor.map(String::from), vec![]);
        for _ in 0..20 {
            let b = if cursor.is_some() { m.new(at.as_deref()).await } else { m.old(at.as_deref()).await };
            let b = match b { Ok(b) => b, Err(e) => return (found, Some(e)) };
            found.extend(ids(&b).into_iter().map(String::from));
            at = b.next;
            if at.is_none() { return (found, None) }
        }
        panic!("without an end")
    };
    for (status, reason) in [(500, "backendError"), (400, "failedPrecondition")] {
        let broken = |g: &Google| g.lock().unwrap().says = vec![("messages/m2", status, reason, None); 100];
        for new in [true, false] {
            // It may work later, so it is not left out at once.
            let (g, m, cursor) = setting(Duration::from_secs(1800)).await;
            broken(&g);
            let (found, e) = read(&m, new.then_some(&*cursor)).await;
            assert_eq!((found, e.is_some()), (if new { vec!["m0", "m1"] } else { vec!["m4", "m3"] }.into_iter().map(String::from).collect(), true));

            let (g, m, cursor) = setting(Duration::ZERO).await;
            broken(&g);
            let (mut found, e) = read(&m, new.then_some(&*cursor)).await;
            found.sort();
            assert_eq!((found, e), (["m0", "m1", "m3", "m4"].map(String::from).to_vec(), None), "{status} {new}");
        }
        // If Google reads none at all, it is not the mail.
        let (g, m, cursor) = setting(Duration::ZERO).await;
        g.lock().unwrap().says = vec![("messages/", status, reason, None); 200];
        let (found, e) = read(&m, Some(&cursor)).await;
        assert!(found.is_empty() && e.is_some());
    }
    // No connection, or no access, says nothing about the mail.
    let (g, m, cursor) = setting(Duration::ZERO).await;
    for (status, reason) in [(0, ""), (403, "insufficientPermissions"), (429, "x")] {
        g.lock().unwrap().says = vec![("messages/m0", status, reason, None); 4];
        assert!(m.new(Some(&cursor)).await.is_err(), "{status}");
    }
    g.lock().unwrap().says.clear();
    assert_eq!(read(&m, Some(&cursor)).await.0.len(), 5);
}

#[tokio::test]
async fn since_when_a_mail_cannot_be_read() {
    let time = Duration::from_millis(400);
    let (g, http, mut setup) = start().await;
    setup.service.skip_after = time;
    let m = Gmail::new(Access::new(http, setup, tokens()));
    let first = m.new(None).await.unwrap().cursor;
    (0..2).for_each(|n| arrive(&g, &format!("m{n}"), &["INBOX"]));
    let refuse = || g.lock().unwrap().says = vec![("messages/m0", 400, "x", None)];
    refuse();
    assert!(m.new(first.as_deref()).await.is_err());
    assert_eq!(m.new(first.as_deref()).await.unwrap().mails.len(), 2);
    tokio::time::sleep(time * 5 / 4).await;
    refuse();
    assert!(m.new(first.as_deref()).await.is_err(), "it worked in between, so the time starts again");
}
