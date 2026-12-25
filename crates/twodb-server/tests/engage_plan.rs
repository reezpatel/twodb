//! Calendar, contacts and SMS of Engage in a real browser, with the real plugin. Google and the phone are made up, so nothing leaves
//! this computer. Needs Node.js, `CHROMIUM` and `RUSTFS`, and built `webapp/twodb-hub` and `webapp/engage`. With `PICTURES`, it writes pictures of
//! the screens there.
mod common;
#[path = "../../../plugins/engage/core/tests/provider/google_things.rs"]
mod google_things;
mod rustfs;
use axum::{body::Bytes, extract::{Path, RawQuery}, http::{HeaderMap, Method, StatusCode, Uri}, response::{Html, IntoResponse, Response}, routing::post};
use engage::Providers;
use engage_api::*;
use engage_core::provider::google::Service;
use google_things::Things;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::{Arc, Mutex}};
use tokio::net::TcpListener;
use twodb_contract::{ContractInfo, Id};
use twodb_server::Server;
use twodb_workspace::sync::{Device, Outcome};

const ME: &str = "root@gmail.example";
const DAY: i64 = 24 * 3_600_000;

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}
#[derive(Default)]
struct Google {
    calendar: Things,
    people: Things,
    /// The scopes of the last sign-in. The user can leave some out.
    asked: String,
    allows_all: bool,
}
type World = Arc<Mutex<Google>>;
struct MadeUp(String);
impl Providers for MadeUp {
    fn google(&self) -> Service {
        let url = &self.0;
        Service {
            sign_in: format!("{url}/auth"), token: format!("{url}/token"), revoke: format!("{url}/revoke"), user: format!("{url}/user"), gmail: url.clone(), calendar: format!("{url}/calendar"),
            people: format!("{url}/people"), ..Service::default()
        }
    }
}
fn parts(text: &str) -> HashMap<String, String> {
    reqwest::Url::parse(&format!("http://x/?{text}")).unwrap().query_pairs().into_owned().collect()
}
async fn google(w: World, method: Method, uri: Uri, RawQuery(q): RawQuery, h: HeaderMap, body: Bytes) -> Response {
    let (path, q) = (uri.path(), parts(&q.unwrap_or_default()));
    let ok = |v: Value| v.to_string().into_response();
    let mut w = w.lock().unwrap();
    match path {
        "/auth" => {
            w.asked = q["scope"].clone();
            let back = format!("{}?state={}&code=good", q["redirect_uri"], q["state"]);
            return Html(format!("<link rel=icon href='data:,'><title>Google</title><main><a id=ok href='{back}'>Allow</a></main>")).into_response();
        }
        "/token" => {
            let scope = if w.allows_all { w.asked.clone() } else { w.asked.split(' ').filter(|s| !s.contains("calendar") && !s.contains("contacts")).collect::<Vec<_>>().join(" ") };
            return ok(json!({ "access_token": "access", "refresh_token": "refresh", "expires_in": 3599, "scope": scope, "token_type": "Bearer" }));
        }
        "/user" => return ok(json!({ "email": ME, "email_verified": true })),
        "/revoke" => return ok(json!({})),
        "/team.ics" => {
            let day = Things::stamp(now()).replace('-', "")[..8].to_string();
            return format!("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Team days\r\nBEGIN:VEVENT\r\nUID:x@else\r\nSUMMARY:Open house\r\nDTSTART;VALUE=DATE:{day}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n").into_response();
        }
        _ => {}
    }
    let sent: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    let plain = path.replace("%40", "@");
    if let Some(rest) = plain.strip_prefix("/calendar/") {
        return google_things::calendar(&mut w.calendar, &method, &format!("/{rest}"), &q, &h, sent);
    }
    if let Some(rest) = plain.strip_prefix("/people/") {
        return google_things::people(&mut w.people, &method, &format!("/{rest}"), &q, sent);
    }
    // Gmail without any mail.
    match path {
        "/gmail/v1/users/me/profile" => ok(json!({ "emailAddress": ME, "messagesTotal": 0, "historyId": "1" })),
        "/gmail/v1/users/me/history" => ok(json!({ "historyId": "1" })),
        "/gmail/v1/users/me/messages" => ok(json!({})),
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

/// The Android app, as far as the server knows it.
struct Phone {
    device: Device,
    url: String,
    key: String,
    line: Id<SmsLineRow>,
    owner: String,
    space: String,
}
impl Phone {
    async fn sync(&mut self) {
        loop {
            let r = reqwest::Client::new().post(format!("{}/api/sync", self.url)).header("authorization", format!("Bearer {}", self.key)).body(self.device.request().unwrap()).send().await.unwrap();
            assert_eq!(r.status(), 200);
            match self.device.receive(&r.bytes().await.unwrap()).unwrap() {
                Outcome::Done(r) => return assert!(r.refused.is_empty(), "{:?}", r.refused),
                Outcome::More(r) => assert!(r.refused.is_empty(), "{:?}", r.refused),
                Outcome::Repeat => {}
            }
        }
    }
    fn run(&self, sql: &str) {
        self.device.conn().execute_batch(sql).unwrap_or_else(|e| panic!("{sql}: {e}"));
    }
    fn receive(&self, number: &str, body: &str) {
        let (at, owner, line) = (now(), &self.owner, self.line);
        let thread = SmsThreadRow::id_of(line, &[number.into()]);
        let id = SmsRow::id_of(line, "in", number, at, body);
        self.run(&format!(
            "INSERT OR IGNORE INTO engage__sms_thread(id, owner_id, line_id, numbers, snippet, last_at, last_in_at, place, placed_for, seen_at, starred, muted) VALUES('{thread}', '{owner}', '{line}', '[\"{number}\"]', '{body}', {at}, {at}, 'inbox', 0, 0, 0, 0);
             INSERT INTO engage__sms(id, owner_id, line_id, thread_id, direction, number, body, at, state, problem, code) VALUES('{id}', '{owner}', '{line}', '{thread}', 'in', '{number}', '{body}', {at}, 'received', NULL, NULL)"
        ));
    }
    /// It is new, or was used again.
    fn connect(&self) {
        let (line, at) = (self.line, now());
        if self.device.conn().execute("UPDATE engage__sms_line SET seen_at = ?1", [at]).unwrap() == 0 {
            self.run(&format!("INSERT INTO engage__sms_line(id, owner_id, device, phone, sim, number, color, seen_at) VALUES('{line}', '{}', 'phone', 'Pixel', 'SIM 1', '+919876543210', '#4f63ad', {at});
                INSERT INTO engage__sms_line__space(item, space) VALUES('{line}', '{}')", self.owner, self.space));
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn from_google_and_a_phone_to_the_screens() {
    let (true, Ok(program)) = (std::env::var_os("CHROMIUM").is_some(), std::env::var("RUSTFS")) else { return eprintln!("skipped: CHROMIUM or RUSTFS is not set") };
    let world: World = Arc::default();
    {
        let mut w = world.lock().unwrap();
        w.calendar.address = ME.into();
        (w.calendar.clock, w.people.clock) = (Some(now as fn() -> i64), Some(now as fn() -> i64));
        w.calendar.calendars = vec![json!({ "id": ME, "summary": "Work at Google", "primary": true, "accessRole": "owner", "backgroundColor": "#2f8f9d", "timeZone": "Asia/Kolkata", "defaultReminders": [] })];
        w.people.groups = vec![json!({ "resourceName": "contactGroups/7", "groupType": "USER_CONTACT_GROUP", "name": "Chess" })];
        // Today at 9 in India, every day.
        let nine = (now() + 19_800_000) / DAY * DAY + 9 * 3_600_000 - 19_800_000;
        let time = |t: i64| json!({ "dateTime": Things::stamp(t), "timeZone": "Asia/Kolkata" });
        w.calendar.change("abcde1", json!({ "summary": "Stand-up", "start": time(nine), "end": time(nine + 1_800_000), "recurrence": ["RRULE:FREQ=DAILY;COUNT=5"] }));
        google_things::people(&mut w.people, &Method::POST, "/people:createContact", &HashMap::new(), json!({ "names": [{ "givenName": "Bruno", "familyName": "Silva" }], "emailAddresses": [{ "value": "bruno@else.example" }], "phoneNumbers": [{ "value": "+49 170 1234567" }] }));
    }
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let there = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
    let w = world.clone();
    tokio::spawn(async move { axum::serve(l, axum::Router::new().fallback(move |m, u, q, h, b| google(w.clone(), m, u, q, h, b))).await });
    engage::use_providers(MadeUp(there.clone()));

    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let url = format!("http://localhost:{port}");
    let (_storage, files) = rustfs::storage(&program, &url).await;
    let more = [
        ("TWODB_S3_ENDPOINT", &*files), ("TWODB_S3_BUCKET", "files"), ("TWODB_S3_ACCESS_KEY", "test-access"), ("TWODB_S3_SECRET_KEY", "test-secret-key"), ("TWODB_PRIVATE_HOSTS", "127.0.0.1"), ("GOOGLE_CLIENT_ID", "id"),
        ("GOOGLE_CLIENT_SECRET", "secret"),
    ];
    let server = Server::new(common::settings(folder.path(), port, &more), twodb_server::plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    let (s, code) = (server.clone(), server.identity().setup_code().await.unwrap().unwrap());
    let running = tokio::spawn(async move { s.run(listener, std::future::pending()).await });

    let control = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let control_port = control.local_addr().unwrap().port();
    let phone: Arc<tokio::sync::Mutex<Option<Phone>>> = Arc::default();
    let (world, i, site) = (world.clone(), server.identity().clone(), url.clone());
    let act = async move |Path(what): Path<String>, body: String| {
        let events = || world.lock().unwrap().calendar.events.values().filter(|e| e["status"] != "cancelled").cloned().collect::<Vec<_>>();
        match &*what {
            "allow-all" => world.lock().unwrap().allows_all = true,
            "events" => return json!(events()).to_string(),
            "people" => return json!(world.lock().unwrap().people.people.values().collect::<Vec<_>>()).to_string(),
            "from-google" => {
                let mut w = world.lock().unwrap();
                w.calendar.change("abcde1", json!({ "summary": "Morning round" }));
            }
            // It belongs to the user of the browser.
            "phone" => {
                let who: Value = serde_json::from_str(&body).unwrap();
                let account = i.browser(who["cookie"].as_str().unwrap()).await.unwrap();
                let workspace = serde_json::from_value(who["workspace"].clone()).unwrap();
                let key = i.add_device(&account, None, "Pixel", &[workspace]).await.unwrap().remove(0).key;
                let device = Device::open(rusqlite::Connection::open_in_memory().unwrap(), twodb_workspace::app_schema(&[("0.1.0", engage_api::Contract::TABLES)])).unwrap();
                let mut p = Phone { device, url: site.clone(), key, line: Id::new(), owner: who["user"].as_str().unwrap().into(), space: who["space"].as_str().unwrap().into() };
                p.sync().await;
                p.connect();
                p.receive("+491701234567", "Are you coming?");
                p.receive("BANK", "482913 is your code");
                p.sync().await;
                *phone.lock().await = Some(p);
            }
            "phone-sends" => {
                let mut p = phone.lock().await;
                let p = p.as_mut().unwrap();
                p.sync().await;
                p.connect();
                p.run("UPDATE engage__sms SET state = 'sending' WHERE state = 'queued'");
                p.sync().await;
                p.run("UPDATE engage__sms SET state = 'delivered' WHERE state = 'sending'");
                p.sync().await;
            }
            _ => panic!("{what}"),
        }
        String::new()
    };
    tokio::spawn(async move { axum::serve(control, axum::Router::new().route("/{what}", post(act))).await });

    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/engage_plan.mjs"))
        .env("URL_START", &url)
        .env("CONTROL", format!("http://127.0.0.1:{control_port}/"))
        .env("FOLDER", profile.path())
        .env("GOOGLE", &there)
        .env("SETUP", code);
    assert!(test.status().await.unwrap().success());
    running.abort();
}
