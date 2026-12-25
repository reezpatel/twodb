//! Providers that are made up. Each address has a world of its own, so tests do not disturb each other.
use super::google_things::{self, Things, broken};
use async_trait::async_trait;
use axum::{Router, body::Bytes, extract::RawQuery, http::{HeaderMap, Method, StatusCode, Uri}, response::{IntoResponse, Response}};
use base64::{Engine, engine::general_purpose::URL_SAFE};
use engage::Providers;
use engage_core::provider::{Batch, Mail, Outgoing, Place, ProviderError, Raw, Result, Sent, google::Service, imap::{CheckFailed, ImapAccount, Imap}};
use serde_json::{Value, json};
use std::{collections::{BTreeMap, HashMap}, sync::{Arc, LazyLock, Mutex, MutexGuard}};
use twodb_sdk::Connector;

/// One mail: remote id, where it is, when it came, whether it was read, and the mail itself.
#[derive(Clone)]
pub struct M {
    pub id: String,
    pub place: Place,
    pub at: i64,
    pub read: bool,
    pub bytes: Vec<u8>,
}
/// What becomes of a mail that is sent.
#[derive(Clone, Copy, Default, PartialEq)]
pub enum Sending {
    #[default]
    Works,
    /// It goes out, but the answer gets lost.
    Lost,
    /// The connection breaks before the end, and nobody knows.
    Broken,
}
#[derive(Default)]
pub struct World {
    /// In the order they came.
    pub mails: Vec<M>,
    /// Cursors before this one are not known any more.
    pub forgotten: usize,
    pub renewed: u32,
    /// Answers these until they are taken away: new, old, ids, get, send, was_sent, wait, token
    pub fails: BTreeMap<&'static str, ProviderError>,
    /// The provider cannot give these.
    pub broken: Vec<String>,
    pub sending: Sending,
    pub sent: Vec<Outgoing>,
    /// A copy of what is sent is in the mailbox.
    pub keeps_copies: bool,
    /// Sent mail gets another `Message-ID`.
    pub renames: bool,
    /// It cannot tell for sure, like IMAP.
    pub unsure: bool,
    pub password: Option<String>,
    pub calls: Vec<String>,
    /// At Google: what was allowed, how many access tokens it gave, and how many it takes.
    pub scope: Option<String>,
    pub tokens: u32,
    pub ended: u32,
    pub revoked: bool,
    /// Refresh tokens up to this one do not work any more.
    pub refresh_ended: u32,
    /// Google needs a moment to tell what is new.
    pub slow: bool,
    /// The same for calls that contain this: it does what was asked, but the answer takes a while.
    pub slow_answer: Option<&'static str>,
    pub calendar: Things,
    pub people: Things,
    /// What Google says to a request that contains this, and how often: method and path, status (0 breaks the connection), reason.
    pub says: Vec<(&'static str, u16, &'static str, u32)>,
    /// A calendar behind `/ics/<address>`, or a status instead.
    pub ics: String,
    pub ics_says: Option<u16>,
}
static WORLDS: LazyLock<Mutex<HashMap<String, Arc<Mutex<World>>>>> = LazyLock::new(Mutex::default);
fn of(address: &str) -> Arc<Mutex<World>> {
    WORLDS.lock().unwrap_or_else(|e| e.into_inner()).entry(address.into()).or_default().clone()
}
/// Changes or reads the world of this address.
pub fn world<T>(address: &str, f: impl FnOnce(&mut World) -> T) -> T {
    f(&mut of(address).lock().unwrap_or_else(|e| e.into_inner()))
}
impl World {
    pub fn put(&mut self, place: Place, at: i64, read: bool, bytes: Vec<u8>) -> String {
        let id = format!("r{}", self.mails.len());
        self.mails.push(M { id: id.clone(), place, at, read, bytes });
        id
    }
    fn deliver(&mut self, mail: &Outgoing) -> String {
        self.sent.push(mail.clone());
        let mut text = String::from_utf8(mail.bytes.to_vec()).unwrap();
        if self.renames {
            text = text.replace(mail.header_id.trim_matches(['<', '>']), &format!("renamed-{}@made.up", self.sent.len()));
        }
        if self.keeps_copies { self.put(Place::Sent, now(), true, text.into_bytes()) } else { format!("s{}", self.sent.len()) }
    }
}
pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}

pub struct MadeUp;
#[async_trait]
impl Providers for MadeUp {
    fn google(&self) -> Service {
        let url = &*GOOGLE;
        Service {
            sign_in: format!("{url}/auth"), token: format!("{url}/token"), revoke: format!("{url}/revoke"), user: format!("{url}/user"), gmail: url.clone(), calendar: format!("{url}/calendar"),
            people: format!("{url}/people"), units: 1_000_000, pause: std::time::Duration::from_millis(5), ..Service::default()
        }
    }
    fn imap(&self, connector: Connector, account: ImapAccount) -> Arc<dyn Mail> {
        // Dovecot runs there.
        if account.imap.host == "127.0.0.1" { Arc::new(Imap::new(connector, account)) } else { Arc::new(Mailbox(of(&account.user), account.password)) }
    }
    async fn check(&self, connector: Connector, account: ImapAccount) -> Result<(), CheckFailed> {
        if account.imap.host == "127.0.0.1" {
            return Imap::new(connector, account).check().await;
        }
        let no = |code: &str, message: &str| CheckFailed { server: "imap", code: code.into(), message: message.into(), fingerprint: Some("f1".into()).filter(|_| code == "certificate.unknown") };
        if account.imap.host == "bridge" && account.imap.fingerprint.is_none() {
            return Err(no("certificate.unknown", "It has a certificate of its own."));
        }
        let good = world(&account.user, |w| w.password.clone().unwrap_or("pw".into()) == account.password);
        if good { Ok(()) } else { Err(no("sign_in.refused", "The server did not take the password.")) }
    }
}

struct Mailbox(Arc<Mutex<World>>, String);
impl Mailbox {
    /// Every call is a point where the plugin can be interrupted.
    async fn open(&self, call: &'static str, what: Option<&str>) -> Result<MutexGuard<'_, World>> {
        tokio::task::yield_now().await;
        let mut w = self.0.lock().unwrap_or_else(|e| e.into_inner());
        w.calls.push(format!("{call} {}", what.unwrap_or("-")));
        if w.password.as_ref().is_some_and(|p| *p != self.1) {
            return Err(ProviderError::SignIn);
        }
        match w.fails.get(call) {
            Some(e) => Err(e.clone()),
            None => Ok(w),
        }
    }
}
fn raw(m: &M) -> Raw {
    Raw { remote_id: m.id.clone(), bytes: m.bytes.clone().into(), place: m.place, at: m.at, read: m.read }
}
const PAGE: usize = 3;
#[async_trait]
impl Mail for Mailbox {
    async fn new(&self, cursor: Option<&str>) -> Result<Batch> {
        let w = self.open("new", cursor).await?;
        let place = |n: usize| Some(format!("{}/{n}", w.renewed));
        let Some(c) = cursor else { return Ok(Batch { cursor: place(w.mails.len()), ..Batch::default() }) };
        let from = c.split_once('/').filter(|c| c.0 == w.renewed.to_string()).and_then(|c| c.1.parse::<usize>().ok()).filter(|n| *n >= w.forgotten).ok_or(ProviderError::CursorGone)?;
        let end = (from + PAGE).min(w.mails.len());
        Ok(Batch { mails: w.mails[from..end].iter().map(raw).collect(), next: place(end).filter(|_| end < w.mails.len()), cursor: place(end), total: None })
    }
    async fn old(&self, page: Option<&str>) -> Result<Batch> {
        let w = self.open("old", page).await?;
        let end = page.map_or(w.mails.len(), |p| p.parse().unwrap());
        let from = end.saturating_sub(PAGE);
        Ok(Batch { mails: w.mails[from..end].iter().rev().map(raw).collect(), next: Some(from.to_string()).filter(|_| from > 0), cursor: None, total: Some(w.mails.len() as u64) })
    }
    async fn ids(&self, page: Option<&str>) -> Result<(Vec<String>, Option<String>)> {
        let w = self.open("ids", page).await?;
        let from = page.map_or(0, |p| p.parse().unwrap());
        let end = (from + PAGE).min(w.mails.len());
        Ok((w.mails[from..end].iter().map(|m| m.id.clone()).collect(), Some(end.to_string()).filter(|_| end < w.mails.len())))
    }
    async fn get(&self, remote_id: &str) -> Result<Option<Raw>> {
        let w = self.open("get", Some(remote_id)).await?;
        if w.broken.iter().any(|b| b == remote_id) {
            return Err(ProviderError::Connection { why: "it breaks here".into() });
        }
        Ok(w.mails.iter().find(|m| m.id == remote_id).map(raw))
    }
    async fn send(&self, mail: &Outgoing) -> Result<Sent> {
        let (id, new, lost) = {
            let mut w = self.open("send", Some(&mail.header_id)).await?;
            if w.sending == Sending::Broken {
                return Ok(Sent::Unsure);
            }
            let id = w.deliver(mail);
            (id, w.renames.then(|| format!("renamed-{}@made.up", w.sent.len())), w.sending == Sending::Lost)
        };
        // It has gone out, and the server may stop before it knows.
        tokio::task::yield_now().await;
        Ok(if lost { Sent::Unsure } else { Sent::Yes { remote_id: Some(id), header_id: new } })
    }
    async fn was_sent(&self, header_id: &str) -> Result<Option<bool>> {
        let w = self.open("was_sent", Some(header_id)).await?;
        let there = w.sent.iter().any(|m| m.header_id == header_id);
        Ok(if there || !w.unsure { Some(there) } else { None })
    }
    async fn wait(&self) -> Result<bool> {
        drop(self.open("wait", None).await?);
        std::future::pending().await
    }
}

/// Google with sign-in and Gmail. The code `code:<address>` signs in to this address.
static GOOGLE: LazyLock<String> = LazyLock::new(|| {
    let (to, from) = std::sync::mpsc::channel();
    // Not in the runtime of the first test, which ends with it.
    std::thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
            let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            to.send(l.local_addr().unwrap()).unwrap();
            axum::serve(l, Router::new().fallback(google)).await.unwrap();
        });
    });
    format!("http://{}", from.recv().unwrap())
});
fn parts(text: &str) -> HashMap<String, String> {
    twodb_http::reqwest::Url::parse(&format!("http://x/?{text}")).unwrap().query_pairs().into_owned().collect()
}
fn no(status: u16, reason: &str) -> Response {
    let v = json!({ "error": { "code": status, "message": reason, "errors": [{ "reason": reason }] } });
    (StatusCode::from_u16(status).unwrap(), v.to_string()).into_response()
}
async fn google(method: Method, uri: Uri, q: RawQuery, h: HeaderMap, body: Bytes) -> Response {
    let (asked, who) = (format!("{method} {}", uri.path()), h.get("authorization").and_then(|v| v.to_str().ok()?.split(':').nth(1)).map(String::from));
    let answer = answer(method, uri, q, h, body).await;
    if who.is_some_and(|w| world(&w, |w| w.slow_answer.is_some_and(|s| asked.contains(s)))) {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    }
    answer
}
async fn answer(method: Method, uri: Uri, RawQuery(q): RawQuery, h: HeaderMap, body: Bytes) -> Response {
    let (path, q) = (uri.path(), parts(&q.unwrap_or_default()));
    let ok = |v: Value| v.to_string().into_response();
    // Pictures and mailing lists on the internet.
    match path {
        "/picture.png" => return b"\x89PNG\r\n\x1a\nsmall".to_vec().into_response(),
        "/page" => return "<svg></svg>".into_response(),
        "/moved" => return (StatusCode::FOUND, [("location", "/picture.png")]).into_response(),
        "/inside" => return (StatusCode::FOUND, [("location", "http://10.0.0.1/x")]).into_response(),
        p if p.starts_with("/ics/") => {
            return world(&p[5..], |w| {
                w.calls.push(p.into());
                let etag = format!("\"{:x}\"", <sha2::Sha256 as sha2::Digest>::digest(&w.ics));
                match w.ics_says {
                    Some(0) => broken(),
                    Some(s) => StatusCode::from_u16(s).unwrap().into_response(),
                    None if h.get("if-none-match").is_some_and(|e| *e == *etag) => StatusCode::NOT_MODIFIED.into_response(),
                    None => ([("etag", etag), ("content-type", "text/calendar".into())], w.ics.clone()).into_response(),
                }
            });
        }
        "/leave" => return (if body == "List-Unsubscribe=One-Click" { StatusCode::OK } else { StatusCode::BAD_REQUEST }).into_response(),
        _ => {}
    }
    if path == "/token" || path == "/revoke" {
        let f = parts(&String::from_utf8_lossy(&body));
        let given = f.get("code").or(f.get("refresh_token")).or(f.get("token")).cloned().unwrap_or_default();
        let Some((kind, address)) = given.split_once(':') else { return no(400, "invalid_grant") };
        let (address, number) = address.split_once(':').map_or((address, u32::MAX), |(a, n)| (a, n.parse().unwrap()));
        return world(address, |w| {
            if path == "/revoke" {
                w.revoked = true;
                return ok(json!({}));
            }
            if w.revoked || number <= w.refresh_ended || f["client_secret"] != "secret" || !["code", "refresh"].contains(&kind) {
                return (StatusCode::BAD_REQUEST, json!({ "error": "invalid_grant" }).to_string()).into_response();
            }
            w.tokens += 1;
            let all = "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send";
            ok(json!({ "access_token": format!("access:{address}:{}", w.tokens), "refresh_token": format!("refresh:{address}:{}", w.tokens), "expires_in": 3599, "scope": w.scope.clone().unwrap_or(all.into()), "token_type": "Bearer" }))
        });
    }
    let token = h.get("authorization").and_then(|v| v.to_str().ok()?.strip_prefix("Bearer access:")?.rsplit_once(':')).map(|(a, n)| (a.to_string(), n.parse::<u32>().unwrap()));
    let Some((address, number)) = token else { return no(401, "authError") };
    if path.ends_with("/history") && world(&address, |w| w.slow) {
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
    }
    world(&address, |w| {
        if number <= w.ended || w.revoked {
            return no(401, "authError");
        }
        w.calls.push(path.into());
        let asked = format!("{method} {path}");
        if let Some(i) = w.says.iter().position(|s| s.3 > 0 && asked.contains(s.0)) {
            w.says[i].3 -= 1;
            return if w.says[i].1 == 0 { broken() } else { no(w.says[i].1, w.says[i].2) };
        }
        if path.starts_with("/calendar") || path.starts_with("/people") {
            let plain = path.replace("%40", "@").replace("%23", "#");
            w.calls.pop();
            w.calls.push(format!("{method} {plain}{}", q.get("sendUpdates").map(|s| format!(" {s}")).unwrap_or_default()));
            let sent: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
            let things = if path.starts_with("/calendar") { &mut w.calendar } else { &mut w.people };
            (things.address, things.clock) = (address.clone(), Some(now as fn() -> i64));
            return match plain.strip_prefix("/calendar/").map(|_| &plain[9..]) {
                Some(rest) => google_things::calendar(things, &method, rest, &q, &h, sent),
                None => google_things::people(things, &method, &plain[7..], &q, sent),
            };
        }
        let label = |p: Place| match p {
            Place::Inbox => vec!["INBOX"],
            Place::Sent => vec!["SENT"],
            Place::Spam => vec!["SPAM"],
            Place::Trash => vec!["TRASH"],
            Place::Archive => vec![],
        };
        match path.strip_prefix("/gmail/v1/users/me/").or(path.strip_prefix("/upload/gmail/v1/users/me/")) {
            None if path == "/user" => ok(json!({ "email": address, "email_verified": true })),
            Some("profile") => ok(json!({ "emailAddress": address, "messagesTotal": w.mails.len(), "historyId": w.mails.len().to_string() })),
            Some("history") => {
                let from: usize = q["startHistoryId"].parse().unwrap();
                if from < w.forgotten {
                    return no(404, "notFound");
                }
                let new: Vec<_> = w.mails[from.min(w.mails.len())..].iter().map(|m| json!({ "message": { "id": m.id } })).collect();
                ok(json!({ "historyId": w.mails.len().to_string(), "history": [{ "messagesAdded": new }] }))
            }
            Some("messages") => {
                let hit = |m: &&M| match q["q"].strip_prefix("rfc822msgid:") {
                    Some(id) => String::from_utf8_lossy(&m.bytes).contains(&format!("Message-ID: <{id}>")),
                    None => !q["q"].starts_with("in:sent") || m.place == Place::Sent,
                };
                let ids: Vec<_> = w.mails.iter().rev().filter(hit).map(|m| json!({ "id": m.id })).collect();
                ok(json!({ "messages": ids }))
            }
            Some("messages/send") => {
                let text = String::from_utf8(body.to_vec()).unwrap();
                let text = if w.renames { text.lines().map(|l| if l.starts_with("Message-ID: ") { format!("Message-ID: <renamed-{}@gmail>\r\n", w.mails.len()) } else { format!("{l}\r\n") }).collect() } else { text };
                let id = w.put(Place::Sent, now(), true, text.into_bytes());
                if w.sending == Sending::Lost { no(500, "backendError") } else { ok(json!({ "id": id, "labelIds": ["SENT"] })) }
            }
            Some(other) => {
                let Some(m) = w.mails.iter().find(|m| other.strip_prefix("messages/") == Some(&m.id)) else { return no(404, "notFound") };
                if q["format"] == "metadata" {
                    let text = String::from_utf8_lossy(&m.bytes).to_string();
                    let value = text.lines().find_map(|l| l.strip_prefix(&format!("{}: ", q["metadataHeaders"]))).unwrap_or_default();
                    return ok(json!({ "id": m.id, "payload": { "headers": [{ "name": q["metadataHeaders"], "value": value }] } }));
                }
                let labels: Vec<_> = label(m.place).into_iter().chain((!m.read).then_some("UNREAD")).collect();
                ok(json!({ "id": m.id, "labelIds": labels, "internalDate": m.at.to_string(), "raw": URL_SAFE.encode(&m.bytes) }))
            }
            None => no(404, "notFound"),
        }
    })
}
/// The address of the made-up internet.
pub fn internet() -> &'static str {
    &GOOGLE
}
