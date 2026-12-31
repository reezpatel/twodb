//! The addresses under `/api/auth`.
use crate::{
    SignInPage,
    flow::{App, NewPasskey, ended},
};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequestParts, Path, Query, State, rejection::JsonRejection},
    http::{HeaderMap, HeaderValue, StatusCode, header, request::Parts},
    response::{AppendHeaders, IntoResponse, Redirect, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
use twodb_contract::{Error, Id, UserId, WorkspaceId};
use twodb_identity::{Login, PASSKEY, SignIn, Ticket};
use webauthn_rs::prelude::{PublicKeyCredential, RegisterPublicKeyCredential};

type Page = State<Arc<SignInPage>>;
type Reply = Result<Json<Value>, Problem>;

/// Add these to the routes of the server, below `/api/auth`. The pages themselves are in the hub.
pub fn routes(page: Arc<SignInPage>) -> Router {
    let routes = Router::new()
        .route("/begin", post(begin))
        .route("/providers", get(providers))
        .route("/state", get(state))
        .route("/ticket", post(ticket))
        .route("/passkey/ask", post(passkey_ask))
        .route("/passkey/check", post(passkey_check))
        .route("/passkey/create", post(passkey_create))
        .route("/passkey/created", post(passkey_created))
        .route("/provider/{id}", post(provider))
        .route("/callback/{id}", get(callback))
        .route("/recover", post(recover))
        .route("/finish", post(finish))
        .route("/enter", post(enter))
        .route("/leave", post(leave))
        .route("/token", post(token))
        .route("/pair", post(pair))
        .route("/pair/key", post(pair_key))
        .layer(DefaultBodyLimit::max(64 * 1024))
        .with_state(page);
    Router::new().nest("/api/auth", routes)
}

struct Problem(Error);
impl From<Error> for Problem {
    fn from(e: Error) -> Self {
        Problem(e)
    }
}
impl From<JsonRejection> for Problem {
    fn from(e: JsonRejection) -> Self {
        Problem(Error::new("invalid_params", e.body_text()))
    }
}
impl IntoResponse for Problem {
    fn into_response(self) -> Response {
        if let Some(detail) = &self.0.detail {
            tracing::warn!(code = %self.0.code, detail, "sign-in failed");
        }
        let status = if self.0.code == "internal" { StatusCode::INTERNAL_SERVER_ERROR } else { StatusCode::BAD_REQUEST };
        no_store((status, Json(self.0)))
    }
}
fn no_store(r: impl IntoResponse) -> Response {
    let mut r = r.into_response();
    r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    r
}
fn reply(v: Value) -> Reply {
    Ok(Json(v))
}

/// Of a browser that is signing in.
const SIGNING_IN: &str = "twodb";
/// Of a browser that is signed in to the hub.
const HUB: &str = "twodb-hub";

impl SignInPage {
    fn secure(&self) -> bool {
        self.public.scheme() == "https"
    }
    fn cookie_name(&self, name: &str) -> String {
        // With this name, no other host of the same domain can set it.
        if self.secure() { format!("__Host-{name}") } else { name.into() }
    }
    /// `seconds` 0 removes it.
    fn cookie(&self, name: &str, value: &str, same_site: &str, seconds: u32) -> HeaderValue {
        let secure = if self.secure() { "; Secure" } else { "" };
        let text = format!("{}={value}; Path=/; HttpOnly; SameSite={same_site}; Max-Age={seconds}{secure}", self.cookie_name(name));
        text.try_into().expect("only letters and digits")
    }
    fn read_cookie(&self, name: &str, h: &HeaderMap) -> Option<String> {
        let name = self.cookie_name(name);
        let all = h.get_all(header::COOKIE).iter().filter_map(|c| c.to_str().ok()).flat_map(|c| c.split(';'));
        all.filter_map(|c| c.trim().split_once('=')).find(|c| c.0 == name).map(|c| c.1.to_string())
    }
    /// Whether a page of this server sent the request. Browsers always say so when something is changed.
    pub fn is_from_hub(&self, h: &HeaderMap) -> bool {
        h.get(header::ORIGIN).and_then(|o| o.to_str().ok()) == Some(&*self.public.origin().ascii_serialization())
    }
    /// The token for [`Identity::browser`](twodb_identity::Identity::browser), if the hub sent the request.
    pub fn hub_token(&self, h: &HeaderMap) -> Option<String> {
        self.is_from_hub(h).then(|| self.read_cookie(HUB, h))?
    }
    /// The same cookie for an explicitly safe HTTP read. Ordinary same-origin GET and HEAD
    /// requests need not carry Origin; callers must not use this for mutations.
    pub fn browser_read_token(&self, h: &HeaderMap) -> Option<String> {
        self.read_cookie(HUB, h)
    }
    fn callback(&self, provider: &str) -> url::Url {
        self.public.join(&format!("api/auth/callback/{provider}")).expect("a valid path")
    }
    /// The same step for all ways to sign in: adds it to the account, if somebody is signed in already.
    async fn arrived(&self, id: &str, login: Login) -> Result<(), Error> {
        let (account, ticket) = self.with(id, |f| (f.account.clone(), f.ticket.clone()))?;
        match account {
            Some(a) => self.identity.link_login(&a, login).await,
            None => {
                let s = self.identity.sign_in(login, ticket).await?;
                self.signed_in(id, s)
            }
        }
    }
    fn signed_in(&self, id: &str, s: SignIn) -> Result<(), Error> {
        self.with(id, |f| {
            f.open = Some(s.open);
            f.account = Some(s.account);
        })
    }
}

/// The id of the page this browser has open. Changes are only taken from our own page.
struct Visitor(String);
impl FromRequestParts<Arc<SignInPage>> for Visitor {
    type Rejection = Problem;
    async fn from_request_parts(parts: &mut Parts, page: &Arc<SignInPage>) -> Result<Self, Problem> {
        if !parts.method.is_safe() {
            need_hub(page, &parts.headers)?;
        }
        page.read_cookie(SIGNING_IN, &parts.headers).map(Visitor).ok_or_else(|| ended().into())
    }
}

fn need_hub(page: &SignInPage, h: &HeaderMap) -> Result<(), Error> {
    if page.is_from_hub(h) { Ok(()) } else { Err(Error::new("wrong_origin", "This request does not come from the sign-in page.")) }
}

#[derive(Deserialize)]
struct Begin {
    app: Option<String>,
    challenge: Option<String>,
    state: Option<String>,
    name: Option<String>,
    device: Option<String>,
    /// To add a way to sign in to the account that is signed in to the hub.
    #[serde(default)]
    link: bool,
}
/// Without `app`, it signs in to the hub.
async fn begin(State(page): Page, headers: HeaderMap, body: Result<Json<Begin>, JsonRejection>) -> Result<Response, Problem> {
    need_hub(&page, &headers)?;
    let Json(q) = body?;
    let app = match q.app {
        None => None,
        Some(back) => {
            if !page.apps.contains(&back) {
                return Err(Error::new("app.unknown", "This app may not use this server.").into());
            }
            let challenge = q.challenge.filter(|c| c.len() == 43).ok_or_else(|| Error::new("invalid_params", "The challenge is missing."))?;
            let name: String = q.name.unwrap_or_default().chars().filter(|c| !c.is_control()).take(80).collect();
            let name = if name.trim().is_empty() { "this device".into() } else { name };
            let state: String = q.state.unwrap_or_default().chars().take(500).collect();
            Some(App { back, challenge, state, name, device: q.device.and_then(|d| d.parse().ok()) })
        }
    };
    let link = match (q.link, &app) {
        (false, _) => None,
        (true, None) => Some(page.identity.fresh_browser(&page.hub_token(&headers).ok_or_else(signed_out)?).await?),
        (true, Some(_)) => return Err(Error::new("invalid_params", "Not for an app.").into()),
    };
    // Lax, because the user also returns from another site.
    let cookie = page.cookie(SIGNING_IN, &page.begin(app, link), "Lax", 600);
    Ok(no_store(([(header::SET_COOKIE, cookie)], Json(json!({})))))
}
fn signed_out() -> Error {
    Error::new("session.ended", "Please sign in again.")
}

/// For somebody who wants to add one. The sign-in page shows them to everybody.
async fn providers(State(page): Page) -> Json<Value> {
    Json(page.providers.iter().map(|p| json!({ "id": p.id, "name": p.name, "issuer": p.issuer })).collect())
}

/// Everything the page shows.
async fn state(State(page): Page, Visitor(id): Visitor) -> Result<Response, Problem> {
    let (account, open, link, app, ticket, message) = page.with(&id, |f| (f.account.clone(), f.open, f.link, f.app.as_ref().map(|a| a.name.clone()), f.ticket.clone(), f.message.take()))?;
    let i = &page.identity;
    let mut out = json!({
        "app": app,
        "link": link,
        "message": message,
        "new_server": i.setup_code().await?.is_some(),
        "providers": page.providers.iter().map(|p| json!({ "id": p.id, "name": p.name })).collect::<Vec<_>>(),
    });
    if let Some(a) = account {
        let logins = i.logins(&a).await?;
        let homes = i.homes(&a).await?;
        out["user"] = json!({
            "id": a.user(),
            "name": i.user(a.user()).await?.name,
            "workspaces": homes.iter().map(|h| json!({ "id": h.id, "name": h.name, "open": Some(h.id) == open })).collect::<Vec<_>>(),
            "passkeys": logins.iter().filter(|l| l.provider == PASSKEY).count(),
            "providers": page.providers.iter().filter(|p| logins.iter().any(|l| l.provider == p.issuer)).map(|p| &p.id).collect::<Vec<_>>(),
        });
    } else if let Ticket::Invite(code) = ticket
        && let Ok(p) = i.preview_invite(&code).await
    {
        out["invite"] = json!({ "workspace": p.workspace, "by": p.by });
    }
    Ok(no_store(Json(out)))
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum NewTicket {
    Setup(String),
    Invite(String),
}
async fn ticket(State(page): Page, Visitor(id): Visitor, body: Result<Json<NewTicket>, JsonRejection>) -> Reply {
    let ticket = match body?.0 {
        NewTicket::Setup(code) => Ticket::Setup(code),
        NewTicket::Invite(code) => {
            page.identity.preview_invite(&code).await?;
            Ticket::Invite(code)
        }
    };
    page.with(&id, |f| f.ticket = ticket)?;
    reply(json!({}))
}

async fn passkey_ask(State(page): Page, Visitor(id): Visitor) -> Reply {
    let (ask, wait) = page.passkeys.ask()?;
    page.with(&id, |f| f.asked = Some(wait))?;
    reply(json!(ask))
}
async fn passkey_check(State(page): Page, Visitor(id): Visitor, body: Result<Json<PublicKeyCredential>, JsonRejection>) -> Reply {
    let wait = page.with(&id, |f| f.asked.take())?.ok_or_else(ended)?;
    let login = page.passkeys.check(&page.identity, &body?.0, wait).await?;
    let s = page.identity.sign_in(login, page.with(&id, |f| f.ticket.clone())?).await?;
    page.signed_in(&id, s)?;
    reply(json!({}))
}

#[derive(Deserialize)]
struct Name {
    #[serde(default)]
    name: String,
}
/// For a new account, or as one more passkey of whoever is signed in.
async fn passkey_create(State(page): Page, Visitor(id): Visitor, body: Result<Json<Name>, JsonRejection>) -> Reply {
    let (account, ticket) = page.with(&id, |f| (f.account.clone(), f.ticket.clone()))?;
    let (user, name, known): (UserId, _, Vec<_>) = match &account {
        Some(a) => {
            let known = page.identity.logins(a).await?.into_iter().filter(|l| l.provider == PASSKEY).map(|l| l.subject);
            (a.user(), page.identity.user(a.user()).await?.name, known.collect())
        }
        None => {
            let name: String = body?.0.name.trim().chars().filter(|c| !c.is_control()).take(60).collect();
            if name.is_empty() {
                return Err(Error::new("name_invalid", "Please enter your name.").into());
            }
            (Id::new(), name, vec![])
        }
    };
    let (ask, wait) = page.passkeys.create(user, &name, &known)?;
    if account.is_none() {
        let passkey = Some(twodb_identity::Passkey { data: String::new(), user });
        let login = Login { provider: PASSKEY.into(), subject: String::new(), name: name.clone(), verified_email: None, passkey };
        page.identity.check_sign_up(login, ticket).await?;
    }
    page.with(&id, |f| f.creating = Some(NewPasskey { user, name, wait }))?;
    reply(json!(ask))
}
async fn passkey_created(State(page): Page, Visitor(id): Visitor, body: Result<Json<RegisterPublicKeyCredential>, JsonRejection>) -> Reply {
    let new = page.with(&id, |f| f.creating.take())?.ok_or_else(ended)?;
    // Somebody may have signed in since it was started.
    if page.with(&id, |f| f.account.as_ref().is_some_and(|a| a.user() != new.user))? {
        return Err(ended().into());
    }
    let login = page.passkeys.created(new.user, &new.name, &body?.0, &new.wait)?;
    page.arrived(&id, login).await?;
    reply(json!({}))
}

async fn provider(State(page): Page, Visitor(id): Visitor, Path(name): Path<String>) -> Reply {
    let p = page.providers.iter().find(|p| p.id == name).ok_or_else(|| Error::new("provider.unknown", "There is no such login provider."))?;
    page.with(&id, |_| ())?; // before asking the provider
    let (to, away) = p.leave(&page.http, page.callback(&name)).await?;
    page.with(&id, |f| f.away = Some(away))?;
    reply(json!({ "open": to }))
}

#[derive(Deserialize)]
struct Back {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}
async fn callback(State(page): Page, Visitor(id): Visitor, Path(name): Path<String>, Query(q): Query<Back>) -> Result<Response, Problem> {
    let done = async {
        let p = page.providers.iter().find(|p| p.id == name).ok_or_else(ended)?;
        let away = page.with(&id, |f| f.away.take())?.ok_or_else(ended)?;
        // Otherwise somebody could sign the user in to another account.
        if away.provider != name || q.state.as_deref() != Some(away.state.secret()) {
            return Err(ended());
        }
        let code = match (q.code, q.error) {
            (Some(code), None) => code,
            (_, Some(e)) if e == "access_denied" => return Err(Error::new("provider.cancelled", "You cancelled the sign-in.")),
            (_, e) => return Err(Error { detail: e, ..Error::new("provider.failed", "The login provider refused.") }),
        };
        let login = p.arrive(&page.http, page.callback(&name), code, away).await?;
        page.arrived(&id, login).await
    };
    if let Err(e) = done.await {
        if let Some(detail) = &e.detail {
            tracing::warn!(provider = name, code = %e.code, detail, "sign-in failed");
        }
        page.with(&id, |f| f.message = Some(e))?;
    }
    Ok(no_store(Redirect::to("/sign-in")))
}

#[derive(Deserialize)]
struct Code {
    code: String,
}
async fn recover(State(page): Page, Visitor(id): Visitor, body: Result<Json<Code>, JsonRejection>) -> Reply {
    page.with(&id, |_| ())?; // the code works only once
    let s = page.identity.recover(&body?.0.code).await?;
    page.signed_in(&id, s)?;
    reply(json!({}))
}

#[derive(Deserialize)]
struct Finish {
    workspaces: Vec<WorkspaceId>,
}
async fn finish(State(page): Page, Visitor(id): Visitor, body: Result<Json<Finish>, JsonRejection>) -> Reply {
    reply(json!({ "open": page.finish(&id, body?.0.workspaces)? }))
}

/// Signs in to the hub.
async fn enter(State(page): Page, Visitor(id): Visitor, headers: HeaderMap) -> Result<Response, Problem> {
    let account = page.finish_here(&id)?;
    let token = page.identity.start_browser(&account).await?;
    if let Some(old) = page.hub_token(&headers) {
        page.identity.end_browser(&old).await?;
    }
    let cookies = [page.cookie(HUB, &token, "Strict", 12 * 3600), page.cookie(SIGNING_IN, "", "Lax", 0)];
    Ok(no_store((AppendHeaders(cookies.map(|c| (header::SET_COOKIE, c))), Json(json!({})))))
}
#[derive(Deserialize)]
struct Leave {
    /// Also in all other browsers.
    #[serde(default)]
    everywhere: bool,
}
async fn leave(State(page): Page, headers: HeaderMap, body: Result<Json<Leave>, JsonRejection>) -> Result<Response, Problem> {
    need_hub(&page, &headers)?;
    if let Some(token) = page.hub_token(&headers) {
        if body?.0.everywhere {
            page.identity.end_browsers(&page.identity.browser(&token).await?).await?;
        }
        page.identity.end_browser(&token).await?;
    }
    Ok(no_store(([(header::SET_COOKIE, page.cookie(HUB, "", "Strict", 0))], Json(json!({})))))
}

// From here on for apps. They send no cookie.

#[derive(Deserialize)]
struct Redeem {
    code: String,
    verifier: String,
}
async fn token(State(page): Page, body: Result<Json<Redeem>, JsonRejection>) -> Result<Response, Problem> {
    let Json(r) = body?;
    let done = page.redeem(&r.code, &r.verifier)?;
    let i = &page.identity;
    let keys = match i.add_device(&done.account, done.app.device, &done.app.name, &done.workspaces).await {
        // It was signed out, or belongs to somebody else.
        Err(e) if e.code == "device.not_found" => i.add_device(&done.account, None, &done.app.name, &done.workspaces).await?,
        keys => keys?,
    };
    let user = i.user(done.account.user()).await?;
    Ok(no_store(Json(json!({
        "user": { "id": user.id, "name": user.name, "super_admin": user.super_admin },
        "device": keys.first().and_then(|k| k.device),
        "keys": keys.iter().map(|k| json!({ "workspace": k.workspace, "key": k.key })).collect::<Vec<_>>(),
        "open": done.open,
        "session": i.start_session(&done.account),
    }))))
}

#[derive(Deserialize)]
struct NewDevice {
    #[serde(default)]
    name: String,
    /// What its key may do at most.
    limits: Option<twodb_identity::Limits>,
}
async fn pair(State(page): Page, body: Result<Json<NewDevice>, JsonRejection>) -> Reply {
    let Json(d) = body?;
    let new = page.identity.start_limited_pairing(&d.name, d.limits);
    reply(json!({ "code": new.code, "secret": new.secret, "expires": new.expires }))
}
#[derive(Deserialize)]
struct Secret {
    secret: String,
}
/// `null` while nobody has allowed it.
async fn pair_key(State(page): Page, body: Result<Json<Secret>, JsonRejection>) -> Result<Response, Problem> {
    let key = page.identity.finish_pairing(&body?.0.secret).await?;
    Ok(no_store(Json(key.map(|k| json!({ "device": k.device, "workspace": k.workspace, "key": k.key })))))
}
