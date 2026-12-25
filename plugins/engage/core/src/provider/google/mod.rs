//! Gmail, Google Calendar and Google contacts.
use super::{ProviderError, Result, from_reqwest, from_twodb, hide, retry_after, short};
use bytes::{Bytes, BytesMut};
use serde_json::Value;
use std::{collections::HashMap, fmt, sync::Arc, time::Duration};
use tokio::{sync::Mutex, time::Instant};
use twodb_http::{Http, reqwest::{Method, Response, Url, header::{CONTENT_TYPE, IF_MATCH, RETRY_AFTER}}};

mod calendar;
mod contacts;
mod gmail;
mod quota;
mod signin;
pub use calendar::GoogleCalendars;
pub use contacts::GoogleContacts;
pub use gmail::Gmail;
pub use signin::{Grant, Scope, Setup, Started, Tokens};
use quota::{Kind, Quota};

/// Where Google is, and its limits. Only tests change them.
#[derive(Debug, Clone)]
pub struct Service {
    pub sign_in: String,
    pub token: String,
    pub revoke: String,
    pub user: String,
    pub gmail: String,
    pub calendar: String,
    pub people: String,
    /// What one user may use in Gmail in a minute.
    pub units: u32,
    pub minute: Duration,
    /// The first pause before trying again. It doubles each time.
    pub pause: Duration,
    /// How long a mail is tried again that Google does not give, before the others go on without it.
    pub skip_after: Duration,
}
impl Default for Service {
    fn default() -> Self {
        Service {
            sign_in: "https://accounts.google.com/o/oauth2/v2/auth".into(),
            token: "https://oauth2.googleapis.com/token".into(),
            revoke: "https://oauth2.googleapis.com/revoke".into(),
            user: "https://openidconnect.googleapis.com/v1/userinfo".into(),
            gmail: "https://gmail.googleapis.com".into(),
            calendar: "https://www.googleapis.com/calendar/v3".into(),
            people: "https://people.googleapis.com/v1".into(),
            units: 6000,
            minute: Duration::from_secs(60),
            pause: Duration::from_secs(1),
            skip_after: Duration::from_secs(30 * 60),
        }
    }
}

/// The access to one account. Keep one for each account and use copies of it: they share the tokens, what is left of the quota,
/// and since when a mail cannot be read.
#[derive(Clone)]
pub struct Access(Arc<Inner>);
struct Inner {
    http: Http,
    setup: Setup,
    tokens: Mutex<Tokens>,
    quota: Quota,
    /// Mails that Google did not give us, and since when.
    broken: std::sync::Mutex<HashMap<String, Instant>>,
}
impl fmt::Debug for Access {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.debug_struct("Access").finish_non_exhaustive()
    }
}

/// Asked once, or again if Google is busy.
struct Call<'a> {
    method: Method,
    url: String,
    query: Vec<(&'a str, String)>,
    body: Body,
    etag: Option<&'a str>,
    /// Doing it twice does no harm.
    again: bool,
}
enum Body {
    None,
    Json(Value),
    Mail(Bytes),
}
impl<'a> Call<'a> {
    fn new(method: Method, url: String) -> Call<'a> {
        Call { method, url, query: vec![], body: Body::None, etag: None, again: true }
    }
    fn get(url: String) -> Call<'a> {
        Call::new(Method::GET, url)
    }
    fn with(mut self, name: &'a str, value: impl ToString) -> Call<'a> {
        self.query.push((name, value.to_string()));
        self
    }
    fn maybe(self, name: &'a str, value: Option<&str>) -> Call<'a> {
        if let Some(v) = value { self.with(name, v) } else { self }
    }
    fn json(self, v: Value) -> Call<'a> {
        Call { body: Body::Json(v), ..self }
    }
}
#[derive(Debug)]
enum Wrong {
    /// Google said no.
    Status { status: u16, reason: String, message: String },
    /// The connection broke, or Google has a problem. It may have been done.
    /// `answered`: Google was there, so it is about this request.
    Unclear { error: ProviderError, answered: bool },
    Other(ProviderError),
}
impl From<ProviderError> for Wrong {
    fn from(e: ProviderError) -> Self {
        Wrong::Other(e)
    }
}
impl From<Wrong> for ProviderError {
    fn from(w: Wrong) -> Self {
        match w {
            Wrong::Status { status: 412, .. } => Self::Changed,
            Wrong::Status { status, message, .. } => Self::Refused { why: if message.is_empty() { format!("Google said {status}.") } else { message } },
            Wrong::Unclear { error: e, .. } | Wrong::Other(e) => e,
        }
    }
}
impl Wrong {
    fn is(&self, code: u16) -> bool {
        matches!(self, Wrong::Status { status, .. } if *status == code)
    }
}

const TRIES: u32 = 4;
/// The largest mail that Gmail takes has 50 MB, and a third more in the way it is written here.
const LARGEST: usize = 150 << 20;

impl Access {
    pub fn new(http: Http, setup: Setup, tokens: Tokens) -> Access {
        let quota = Quota::new(setup.service.units, setup.service.minute);
        Access(Arc::new(Inner { http, setup, tokens: Mutex::new(tokens), quota, broken: Default::default() }))
    }
    /// As they are now. Save them if `refresh` or `ends` changed.
    pub async fn tokens(&self) -> Tokens {
        self.0.tokens.lock().await.clone()
    }
    fn service(&self) -> &Service {
        &self.0.setup.service
    }

    /// `refused` is a token that Google did not take, although it looked good.
    async fn token(&self, refused: Option<&str>) -> Result<String> {
        // Others wait, so it is renewed only once.
        let mut t = self.0.tokens.lock().await;
        if !t.is_fresh() || refused == Some(&t.access) {
            *t = self.0.setup.renew(&self.0.http, &t).await?;
        }
        Ok(t.access.clone())
    }

    async fn ask(&self, call: Call<'_>) -> std::result::Result<Value, Wrong> {
        let url = Url::parse_with_params(&call.url, &call.query).map_err(|_| ProviderError::Refused { why: "This is not an address.".into() })?;
        let mut refused: Option<String> = None;
        let mut tries = 0;
        loop {
            let token = self.token(refused.as_deref()).await?;
            let mut r = self.0.http.request(call.method.clone(), url.as_str()).map_err(from_twodb)?.bearer_auth(&token).timeout(Duration::from_secs(300));
            if let Some(e) = call.etag {
                r = r.header(IF_MATCH, e);
            }
            r = match &call.body {
                Body::None => r,
                Body::Json(v) => r.json(v),
                Body::Mail(m) => r.header(CONTENT_TYPE, "message/rfc822").body(m.clone()),
            };
            let (status, wait, body) = match answer(r.send().await).await {
                Ok(a) => a,
                Err((e, sent)) => {
                    if !sent && !call.again {
                        return Err(Wrong::Other(e));
                    }
                    if matches!(e, ProviderError::Refused { .. }) {
                        return Err(e.into());
                    }
                    tries += 1;
                    if !call.again || tries >= TRIES {
                        return Err(Wrong::Unclear { error: e, answered: false });
                    }
                    self.pause(tries).await;
                    continue;
                }
            };
            if (200..300).contains(&status) {
                if body.is_empty() {
                    return Ok(Value::Null);
                }
                return serde_json::from_slice(&body).map_err(|_| Wrong::Unclear { error: ProviderError::Connection { why: "Google sent something odd".into() }, answered: true });
            }
            let (reason, mut message) = reason(&body);
            hide(&mut message, &[&token]);
            // Gmail writes the time into the text.
            let wait = wait.or_else(|| retry_after(message.split_once("Retry after ")?.1.split(' ').next()?.trim_end_matches('.')));
            match status {
                401 if refused.is_none() => refused = Some(token),
                401 => return Err(ProviderError::SignIn.into()),
                403 if ["insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT"].contains(&&*reason) => {
                    // Without its mail, an account is of no use. Calendars and contacts can be left out.
                    let more = [&self.service().calendar, &self.service().people].iter().any(|s| call.url.starts_with(&***s));
                    return Err(if more { ProviderError::NotAllowed } else { ProviderError::SignIn }.into());
                }
                _ if status == 429 || (status == 403 && ["rateLimitExceeded", "userRateLimitExceeded", "RATE_LIMIT_EXCEEDED"].contains(&&*reason)) => {
                    tries += 1;
                    if tries >= TRIES || wait.is_some_and(|w| w > 60) {
                        return Err(ProviderError::Later { seconds: wait.unwrap_or(60) }.into());
                    }
                    match wait {
                        Some(w) => tokio::time::sleep(Duration::from_secs(w)).await,
                        None => self.pause(tries).await,
                    }
                }
                403 if ["dailyLimitExceeded", "quotaExceeded"].contains(&&*reason) => return Err(ProviderError::Later { seconds: wait.unwrap_or(3600) }.into()),
                408 | 500.. => {
                    tries += 1;
                    if !call.again || tries >= TRIES {
                        return Err(Wrong::Unclear { error: ProviderError::Connection { why: format!("Google has a problem ({status})") }, answered: true });
                    }
                    self.pause(tries).await;
                }
                _ => return Err(Wrong::Status { status, reason, message }),
            }
        }
    }
    async fn pause(&self, tries: u32) {
        // Not all accounts at the same moment.
        let more = u32::from(super::random::<1>()[0]);
        let first = self.service().pause;
        tokio::time::sleep(first * 2u32.pow(tries - 1) + first * more / 512).await;
    }
}

/// Status, seconds to wait, and body. Or an error, and whether the request may have arrived.
async fn answer(r: twodb_http::reqwest::Result<Response>) -> std::result::Result<(u16, Option<u64>, Bytes), (ProviderError, bool)> {
    let mut r = r.map_err(|e| { let sent = !e.is_connect(); (from_reqwest(e), sent) })?;
    let wait = r.headers().get(RETRY_AFTER).and_then(|v| retry_after(v.to_str().ok()?));
    let status = r.status().as_u16();
    let mut all = BytesMut::new();
    while let Some(part) = r.chunk().await.map_err(|e| (from_reqwest(e), true))? {
        if all.len() + part.len() > LARGEST {
            return Err((ProviderError::Connection { why: "Google sent too much".into() }, true));
        }
        all.extend_from_slice(&part);
    }
    Ok((status, wait, all.freeze()))
}
/// The errors of Google look different in each service.
fn reason(body: &[u8]) -> (String, String) {
    let v: Value = serde_json::from_slice(body).unwrap_or_default();
    let e = &v["error"];
    let info = e["details"].as_array().into_iter().flatten().find_map(|d| d["reason"].as_str());
    let reason = info.or(e["errors"][0]["reason"].as_str()).or(e["status"].as_str()).or(e.as_str()).unwrap_or_default();
    (reason.into(), short(e["message"].as_str().or(v["error_description"].as_str()).unwrap_or_default()))
}

/// Where we were in a list. Google wants the same questions for all pages.
#[derive(Default, serde::Serialize, serde::Deserialize)]
struct Place {
    sync: Option<String>,
    page: Option<String>,
}
impl Place {
    fn read(cursor: Option<&str>) -> Result<Place> {
        cursor.map_or(Ok(Place::default()), |c| serde_json::from_str(c).map_err(|_| ProviderError::CursorGone))
    }
    /// The next cursor, and whether more follows.
    fn next(self, v: &Value) -> Result<(String, bool)> {
        let text = |name: &str| v[name].as_str().filter(|t| !t.is_empty()).map(String::from);
        let next = match text("nextPageToken") {
            Some(p) => Place { page: Some(p), ..self },
            None => Place { sync: Some(text("nextSyncToken").ok_or_else(|| ProviderError::Connection { why: "Google sent no cursor".into() })?), page: None },
        };
        Ok((serde_json::to_string(&next).expect("plain values"), next.page.is_some()))
    }
}
/// With a cursor, Google may have forgotten what it means.
fn forgotten(w: Wrong, had_cursor: bool) -> ProviderError {
    match w {
        Wrong::Status { status: 400 | 404 | 410, .. } if had_cursor => ProviderError::CursorGone,
        w => w.into(),
    }
}
/// Ids stand in the path of an address.
fn escaped(id: &str) -> String {
    id.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}
fn text(v: &Value) -> String {
    v.as_str().unwrap_or_default().into()
}
