//! `/api/rpc`, `/api/ws` and `/api/sync`.
use crate::{
    Server, limits,
    methods::may_call,
    rpc::{Request, Who, piece, reply},
};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{
        ConnectInfo, DefaultBodyLimit, Path, State, WebSocketUpgrade,
        ws::{CloseFrame, Message, WebSocket},
    },
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{
        IntoResponse, Response,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{any, get, post},
};
use futures_util::{SinkExt, StreamExt, future::join_all};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    convert::Infallible,
    net::{IpAddr, SocketAddr},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering::SeqCst},
    },
    time::Duration,
};
use tokio::{
    sync::mpsc,
    task::{AbortHandle, JoinSet},
    time::Instant,
};
use tokio_stream::wrappers::ReceiverStream;
use twodb_contract::{Error, Result};
use twodb_identity::KeyKind;
use twodb_kernel::SyncLimits;
use twodb_sdk::HttpRequest;

const LARGEST: usize = 1024 * 1024;
/// Otherwise nginx collects the pieces of a reply before it passes them on.
const NOT_KEPT_BACK: (&str, &str) = ("x-accel-buffering", "no");
/// The same as `db_sync` accepts after unpacking.
const LARGEST_SYNC: usize = 64 << 20;
const LARGEST_BATCH: usize = 50;
/// Per WebSocket.
const AT_ONCE: usize = 64;
const PING_EVERY: Duration = Duration::from_secs(30);
/// A connection that says nothing for so long is gone.
const SILENCE: Duration = Duration::from_secs(90);
const SEND_LIMIT: Duration = Duration::from_secs(30);

/// Replies can contain mail and other private things, so no browser or proxy may keep them.
async fn not_kept(mut r: Response) -> Response {
    r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    r
}

/// Everything is below `/api`, except the websites.
pub(crate) fn router(server: Server, sign_in: Router) -> Router {
    let limit = middleware::from_fn_with_state(server.clone(), sign_in_limit);
    let api = Router::new()
        .route("/rpc", post(rpc).layer(middleware::map_response(not_kept)))
        .route("/ws", get(ws))
        .layer(DefaultBodyLimit::max(LARGEST))
        .route("/sync", post(sync))
        .route("/decode/ws", get(crate::workers::ws))
        .route("/decode/editor", post(crate::editors::open).layer(middleware::map_response(not_kept)))
        .route("/x/{plugin}/{*path}", any(plugin))
        .route("/b/{plugin}/{*path}", any(plugin_browser))
        .route("/hooks/{plugin}/{workspace}/{*path}", any(webhook))
        .route("/health", get(health))
        .fallback(async || nothing());
    let editors = middleware::from_fn_with_state(server.clone(), crate::editors::at_its_address);
    let all = Router::new().nest("/api", api).route("/api/", any(async || nothing())).merge(crate::sites::router()).fallback(crate::hub::file).with_state(server.clone()).merge(sign_in.layer(limit));
    // Outside of everything: also signing in is not at that address.
    Router::new().fallback_service(all).layer(editors).layer(middleware::from_fn_with_state(server, public_host))
}

fn nothing() -> Response {
    refuse(StatusCode::NOT_FOUND, Error::new("address.not_found", "There is nothing at this address."))
}

/// Hosts claimed by Publish are a different plane. The management host and local/IP hosts never
/// enter it, even when a stale claim exists.
async fn public_host(State(s): State<Server>, request: axum::extract::Request, next: Next) -> Response {
    let Some(host) = request.headers().get(header::HOST).and_then(|h| h.to_str().ok()).and_then(canonical_host) else { return next.run(request).await };
    let reserved = s.0.public_url.split("://").nth(1).and_then(canonical_host) == Some(host.clone())
        || host.parse::<std::net::IpAddr>().is_ok() || !host.contains('.') || ["localhost", "localhost.localdomain"].contains(&host.as_str());
    if reserved { return next.run(request).await }
    let found = s.0.kernel.workspaces().shared({
        let host = host.clone();
        move |db| {
            use rusqlite::OptionalExtension;
            db.query_row("SELECT workspace FROM _kernel_claim WHERE plugin = 'publish' AND name = ?1", [&host], |r| r.get::<_, String>(0)).optional().map_err(Error::internal)
        }
    }).await;
    let workspace = match found {
        Ok(Some(id)) => match id.parse() { Ok(id) => id, Err(_) => return public_error(StatusCode::NOT_FOUND, "Nothing is published here.") },
        Ok(None) => return next.run(request).await,
        Err(_) => return public_error(StatusCode::SERVICE_UNAVAILABLE, "This website is temporarily unavailable."),
    };
    let (mut head, body) = request.into_parts();
    head.headers.remove(header::COOKIE);
    head.headers.remove(header::AUTHORIZATION);
    let body = body.into_data_stream().map(|p| p.map_err(|e| Error::new("body.broken", e.to_string()))).boxed();
    let public = HttpRequest { method: head.method, path: head.uri.path().into(), query: head.uri.query().unwrap_or_default().into(), headers: head.headers, browser_credential: None, body };
    match s.0.kernel.website_from_outside(workspace, public).await {
        Ok(reply) => {
            let mut response = Response::new(axum::body::Body::from_stream(reply.body));
            (*response.status_mut(), *response.headers_mut()) = (reply.status, reply.headers);
            response
        }
        Err(e) if e.code == "address.not_found" => public_error(StatusCode::NOT_FOUND, "Nothing is published here."),
        Err(_) => public_error(StatusCode::BAD_GATEWAY, "This website is temporarily unavailable."),
    }
}

fn canonical_host(value: &str) -> Option<String> {
    let value = value.trim().trim_end_matches('.').to_ascii_lowercase();
    let host = value.strip_prefix('[').and_then(|v| v.split_once(']')).map(|v| v.0).unwrap_or_else(|| value.split(':').next().unwrap_or(&value));
    (!host.is_empty() && host.len() <= 253 && host.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b))).then(|| host.to_string())
}
fn public_error(status: StatusCode, message: &'static str) -> Response {
    (status, [(header::CONTENT_TYPE, "text/plain; charset=utf-8"), (header::CACHE_CONTROL, "no-store"), (header::X_CONTENT_TYPE_OPTIONS, "nosniff")], message).into_response()
}

async fn health(State(s): State<Server>) -> StatusCode {
    let works = s.0.kernel.workspaces().shared(|_| Ok(())).await.is_ok() && s.0.identity.setup_code().await.is_ok();
    if works { StatusCode::OK } else { StatusCode::SERVICE_UNAVAILABLE }
}

fn caller(s: &Server, peer: SocketAddr, headers: &HeaderMap) -> IpAddr {
    // Only the last one was added by our own proxy; the others can be made up.
    let last = || headers.get_all("x-forwarded-for").iter().next_back()?.to_str().ok()?.rsplit(',').next()?.trim().parse().ok();
    limits::network(s.0.behind_proxy.then(last).flatten().unwrap_or(peer.ip()))
}
fn too_many(wait: Duration) -> Error {
    let seconds = wait.as_secs() + 1;
    Error { data: Some(json!({ "seconds": seconds })), ..Error::new("too_many_requests", "Too many requests. Wait a little.") }
}
pub(crate) fn refuse(status: StatusCode, e: Error) -> Response {
    let wait = e.data.as_ref().and_then(|d| d["seconds"].as_u64()).filter(|_| status == StatusCode::TOO_MANY_REQUESTS);
    let mut r = (status, Json(reply(&Value::Null, Err(Error { detail: None, ..e })))).into_response();
    if let Some(wait) = wait {
        r.headers_mut().insert(header::RETRY_AFTER, wait.into());
    }
    r
}

async fn sign_in_limit(State(s): State<Server>, ConnectInfo(peer): ConnectInfo<SocketAddr>, r: axum::extract::Request, next: Next) -> Response {
    match s.0.sign_in_limit.take(caller(&s, peer, r.headers()), 1) {
        Ok(()) => next.run(r).await,
        // As the page expects its errors.
        Err(wait) => (StatusCode::TOO_MANY_REQUESTS, [(header::RETRY_AFTER, wait.as_secs() + 1)], Json(too_many(wait))).into_response(),
    }
}

/// Who it is, if the request may go on.
pub(crate) fn caller_of(s: &Server, peer: SocketAddr, headers: &HeaderMap) -> Result<Who, Response> {
    s.0.address_limit.take(caller(s, peer, headers), 1).map_err(|w| refuse(StatusCode::TOO_MANY_REQUESTS, too_many(w)))?;
    if let Some(origin) = headers.get(header::ORIGIN) {
        // Browsers send this. Apps use their Rust side, so it can only be the hub.
        return match s.0.page.hub_token(headers) {
            Some(token) if !headers.contains_key(header::AUTHORIZATION) => Ok(Who::Browser(token)),
            _ if s.0.page.is_from_hub(headers) => Err(refuse(StatusCode::UNAUTHORIZED, Error::new("session.ended", "Please sign in again."))),
            _ => {
                tracing::debug!(?origin, "refused");
                Err(refuse(StatusCode::FORBIDDEN, Error::new("wrong_origin", "Other web pages cannot use this.")))
            }
        };
    }
    let key = headers.get(header::AUTHORIZATION).map(|v| v.to_str().ok()?.strip_prefix("Bearer ").map(|k| k.trim().to_string()));
    match key {
        None => Ok(Who::Nobody),
        Some(Some(key)) => Ok(Who::Key(key)),
        Some(None) => Err(refuse(StatusCode::UNAUTHORIZED, Error::new("key.invalid", "Use \"Authorization: Bearer tdb_..\"."))),
    }
}
/// For what the hub does not use. Gives back the key.
fn enter_app(s: &Server, peer: SocketAddr, headers: &HeaderMap) -> Result<String, Response> {
    match caller_of(s, peer, headers)? {
        Who::Key(key) => Ok(key),
        Who::Nobody => Err(refuse(StatusCode::UNAUTHORIZED, Error::new("key.required", "Send a key: \"Authorization: Bearer tdb_..\"."))),
        Who::Browser(_) => Err(refuse(StatusCode::FORBIDDEN, Error::new("wrong_origin", "Only for apps."))),
    }
}

async fn rpc(State(s): State<Server>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, body: Bytes) -> Response {
    let who = match caller_of(&s, peer, &headers) {
        Ok(who) => who,
        Err(r) => return r,
    };
    let Ok(v) = serde_json::from_slice(&body) else {
        return refuse(StatusCode::BAD_REQUEST, Error::new("invalid_json", "This is not JSON."));
    };
    let counted = match &who {
        Who::Key(secret) | Who::Browser(secret) => secret.clone(),
        Who::Nobody => caller(&s, peer, &headers).to_string(),
    };
    let all = match v {
        Value::Array(all) if (1..=LARGEST_BATCH).contains(&all.len()) => all,
        Value::Array(_) => return refuse(StatusCode::BAD_REQUEST, Error::new("invalid_request", format!("Send 1 to {LARGEST_BATCH} requests at once."))),
        one => {
            if let Err(wait) = s.0.call_limit.take(counted, 1) {
                return refuse(StatusCode::TOO_MANY_REQUESTS, too_many(wait));
            }
            return match Request::read(one) {
                Ok(r) if s.streams(&r.method) => events(s, who, r),
                Ok(r) => one_reply(&s, &who, r).await.map_or(StatusCode::NO_CONTENT.into_response(), |v| Json(v).into_response()),
                Err(e) => (StatusCode::BAD_REQUEST, Json(e)).into_response(),
            };
        }
    };
    if let Err(wait) = s.0.call_limit.take(counted, all.len()) {
        return refuse(StatusCode::TOO_MANY_REQUESTS, too_many(wait));
    }
    let work = all.into_iter().map(|v| async {
        match Request::read(v) {
            Ok(r) => one_reply(&s, &who, r).await,
            Err(e) => Some(e),
        }
    });
    let replies: Vec<_> = join_all(work).await.into_iter().flatten().collect();
    if replies.is_empty() { StatusCode::NO_CONTENT.into_response() } else { Json(replies).into_response() }
}

/// One request of `db_sync::Device`, as bytes. The body is read only after the key was checked.
async fn sync(State(s): State<Server>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, body: axum::body::Body) -> Response {
    let key = match enter_app(&s, peer, &headers) {
        Ok(key) => key,
        Err(r) => return r,
    };
    let access = match s.access(&Who::Key(key.clone()), None).await {
        Ok(a) => a,
        Err(e) => return refuse(StatusCode::UNAUTHORIZED, e),
    };
    let limits = access.limits().filter(|_| matches!(access.kind(), KeyKind::Device(_)));
    let limits = limits.map(|l| SyncLimits { reads: l.reads.clone(), changes: l.changes.clone() });
    let user = match access.person() {
        Ok(user) => user,
        Err(_) if limits.is_some() => access.user(),
        Err(e) => return refuse(StatusCode::FORBIDDEN, e),
    };
    if let Err(wait) = s.0.call_limit.take(key, 1) {
        return refuse(StatusCode::TOO_MANY_REQUESTS, too_many(wait));
    }
    let Ok(body) = axum::body::to_bytes(body, LARGEST_SYNC).await else {
        return refuse(StatusCode::PAYLOAD_TOO_LARGE, Error::new("sync.too_large", "This is too much for one sync."));
    };
    let done = match limits {
        None => s.0.kernel.sync(user, access.workspace(), body.to_vec()).await,
        Some(l) => s.0.kernel.sync_limited(access.key(), user, access.workspace(), body.to_vec(), l).await,
    };
    match done {
        Ok(reply) => ([(header::CONTENT_TYPE, "application/octet-stream")], reply).into_response(),
        Err(e) => refuse(if e.code == "internal" { StatusCode::INTERNAL_SERVER_ERROR } else { StatusCode::BAD_REQUEST }, e),
    }
}

/// The routes of a plugin. Programs with an OpenAI client send the key in one of two headers, and expect
/// errors that look like this.
async fn plugin(State(s): State<Server>, ConnectInfo(peer): ConnectInfo<SocketAddr>, Path((plugin, path)): Path<(String, String)>, r: axum::extract::Request) -> Response {
    let fail = |status: StatusCode, e: Error| {
        let wait = e.data.as_ref().and_then(|d| d["seconds"].as_u64());
        let kind = if status.is_server_error() { "server_error" } else { "invalid_request_error" };
        let mut r = (status, Json(json!({ "error": { "message": e.message, "type": kind, "code": e.code } }))).into_response();
        if let Some(wait) = wait {
            r.headers_mut().insert(header::RETRY_AFTER, wait.into());
        }
        r
    };
    let (mut head, body) = r.into_parts();
    if let Some(key) = head.headers.remove("x-api-key")
        && !head.headers.contains_key(header::AUTHORIZATION)
        && let Ok(v) = [b"Bearer ", key.as_bytes()].concat().try_into()
    {
        head.headers.insert(header::AUTHORIZATION, v);
    }
    if let Err(wait) = s.0.address_limit.take(caller(&s, peer, &head.headers), 1) {
        return fail(StatusCode::TOO_MANY_REQUESTS, too_many(wait));
    }
    if head.headers.contains_key(header::ORIGIN) {
        return fail(StatusCode::FORBIDDEN, Error::new("wrong_origin", "Web pages cannot use this."));
    }
    let key = head.headers.remove(header::AUTHORIZATION);
    let key = key.as_ref().and_then(|v| v.to_str().ok()?.strip_prefix("Bearer ")).map(|k| k.trim().to_string());
    let Some(key) = key else {
        return fail(StatusCode::UNAUTHORIZED, Error::new("key.required", "Send a key: \"Authorization: Bearer tdb_..\"."));
    };
    let who = Who::Key(key.clone());
    let (signed_in, access) = match s.sign(&who, None, None).await {
        Ok(found) => found,
        Err(e) => return fail(if e.code == "internal" { StatusCode::INTERNAL_SERVER_ERROR } else { StatusCode::UNAUTHORIZED }, e),
    };
    if let Err(e) = may_call(&access, &plugin) {
        return fail(StatusCode::FORBIDDEN, e);
    }
    if let Err(wait) = s.0.call_limit.take(key, 1) {
        return fail(StatusCode::TOO_MANY_REQUESTS, too_many(wait));
    }
    // Not for the plugin.
    head.headers.remove(header::COOKIE);
    let body = body.into_data_stream().map(|p| p.map_err(|e| Error::new("body.broken", e.to_string()))).boxed();
    let request = HttpRequest { method: head.method, path: format!("/{path}"), query: head.uri.query().unwrap_or_default().into(), headers: head.headers, browser_credential: None, body };
    match s.0.kernel.http_from_outside(&plugin, signed_in, access.workspace(), request).await {
        Ok(reply) => {
            let ends = async move { s.access_ends(&who, None).await };
            let mut r = Response::new(axum::body::Body::from_stream(reply.body.take_until(Box::pin(ends))));
            (*r.status_mut(), *r.headers_mut()) = (reply.status, reply.headers);
            ([NOT_KEPT_BACK], r).into_response()
        }
        Err(e) => {
            let status = match &*e.code {
                "address.not_found" => StatusCode::NOT_FOUND,
                "plugin_disabled" => StatusCode::SERVICE_UNAVAILABLE,
                "internal" => StatusCode::INTERNAL_SERVER_ERROR,
                _ => StatusCode::BAD_REQUEST,
            };
            fail(status, e)
        }
    }
}


/// How many requests a wrong address of a webhook counts as.
const WRONG_ADDRESS: usize = 20;
/// Requests of other services. Whether one is genuine only the plugin can tell.
async fn webhook(State(s): State<Server>, ConnectInfo(peer): ConnectInfo<SocketAddr>, Path((plugin, workspace, path)): Path<(String, String, String)>, r: axum::extract::Request) -> Response {
    let (mut head, body) = r.into_parts();
    let from = caller(&s, peer, &head.headers);
    if let Err(wait) = s.0.address_limit.take(from, 1) {
        return refuse(StatusCode::TOO_MANY_REQUESTS, too_many(wait));
    }
    head.headers.remove(header::COOKIE);
    head.headers.remove(header::AUTHORIZATION);
    let body = body.into_data_stream().map(|p| p.map_err(|e| Error::new("body.broken", e.to_string()))).boxed();
    let request = HttpRequest { method: head.method, path: format!("/{path}"), query: head.uri.query().unwrap_or_default().into(), headers: head.headers, browser_credential: None, body };
    let result = match workspace.parse() {
        Ok(workspace) => s.0.kernel.webhook_from_outside(&plugin, workspace, request).await,
        Err(_) => Err(Error::new("address.not_found", "")),
    };
    match result {
        Ok(reply) if reply.status != StatusCode::NOT_FOUND => {
            let mut r = Response::new(axum::body::Body::from_stream(reply.body));
            (*r.status_mut(), *r.headers_mut()) = (reply.status, reply.headers);
            r
        }
        Err(e) if e.code != "address.not_found" => refuse(if e.code == "timeout" { StatusCode::GATEWAY_TIMEOUT } else { StatusCode::INTERNAL_SERVER_ERROR }, e),
        // The same for all of them, so nobody learns which part was wrong.
        _ => {
            let _ = s.0.address_limit.take(from, WRONG_ADDRESS);
            nothing()
        }
    }
}

/// Signed-in and explicitly public browser file transfers. Unlike `/api/x`, this never accepts an
/// API key, never forwards ambient cookies to the plugin, and is limited to the TwoDB web origin.
/// A public plugin receives no user id and must authorize its own narrowly scoped public ticket.
async fn plugin_browser(State(s): State<Server>, ConnectInfo(peer): ConnectInfo<SocketAddr>, Path((plugin, path)): Path<(String, String)>, r: axum::extract::Request) -> Response {
    let fail = |status: StatusCode, e: Error| refuse(status, e);
    if let Err(wait) = s.0.address_limit.take(caller(&s, peer, r.headers()), 1) {
        return fail(StatusCode::TOO_MANY_REQUESTS, too_many(wait));
    }
    if r.headers().contains_key(header::ORIGIN) && !s.0.page.is_from_hub(r.headers()) {
        return fail(StatusCode::FORBIDDEN, Error::new("wrong_origin", "Other web pages cannot use this."));
    }
    if !r.method().is_safe() && !s.0.page.is_from_hub(r.headers()) {
        return fail(StatusCode::FORBIDDEN, Error::new("wrong_origin", "Only the TwoDB website can change files."));
    }
    // Fetch GET/HEAD has no Origin, unlike RPC POST and native app requests. Only this safe,
    // fixed file edge accepts that browser read; every mutation still needs a verified hub Origin.
    let hub = if r.method().is_safe() { s.0.page.browser_read_token(r.headers()) } else { s.0.page.hub_token(r.headers()) };
    // Public cookies are namespaced by link id, never the workspace hub cookie. Only the public
    // grant credential crosses the edge; ambient workspace cookies are not forwarded to the plugin.
    let public_cookie = if s.0.public_cookie_secure { "__Host-twodrive-public" } else { "twodrive-public" };
    let public = cookie(r.headers(), public_cookie);
    let (mut head, body) = r.into_parts();
    head.headers.remove(header::COOKIE);
    head.headers.remove(header::AUTHORIZATION);
    let body = body.into_data_stream().map(|p| p.map_err(|e| Error::new("body.broken", e.to_string()))).boxed();
    let mut request = HttpRequest { method: head.method, path: format!("/{path}"), query: head.uri.query().unwrap_or_default().into(), headers: head.headers, browser_credential: None, body };
    // Only the fixed public session exchange is available before any cookie exists. Its body
    // carries the fragment secret; the query has just the non-secret workspace selector.
    // The plugin revalidates both before issuing the narrow public cookie below.
    if plugin == "twodrive" && request.path == "/public/session" && request.method == Method::POST {
        let Some(workspace) = request.query.split('&').find_map(|p| p.strip_prefix("workspace=")).and_then(|id| id.parse().ok()) else {
            return fail(StatusCode::BAD_REQUEST, Error::new("workspace.required", "Select a workspace first."));
        };
        return browser_reply(&s, s.0.kernel.http_browser(&plugin, None, workspace, request).await);
    }
    if let Some(grant) = public {
        let Some((workspace, link_id, secret)) = grant.split_once(':').and_then(|(w, rest)| {
            let (link, secret) = rest.split_once(':')?;
            Some((w.parse().ok()?, link.to_string(), secret.to_string()))
        }) else {
            return fail(StatusCode::BAD_REQUEST, Error::new("public_link_invalid", "This public link is not valid."));
        };
        if link_id.parse::<twodb_contract::Id<()>>().is_err() || secret.len() != 43 || !secret.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b)) {
            return fail(StatusCode::BAD_REQUEST, Error::new("public_link_invalid", "This public link is not valid."));
        }
        request.browser_credential = Some(twodb_sdk::BrowserCredential::Public { workspace, link_id, secret });
        return browser_reply(&s, s.0.kernel.http_browser(&plugin, None, workspace, request).await);
    }
    let who = match hub {
        Some(token) => Who::Browser(token),
        None => return fail(StatusCode::UNAUTHORIZED, Error::new("session.ended", "Please sign in again.")),
    };
    let Some(workspace) = head.uri.query().unwrap_or_default().split('&').find_map(|p| p.strip_prefix("workspace=")).and_then(|id| id.parse().ok()) else {
        return fail(StatusCode::BAD_REQUEST, Error::new("workspace.required", "Select a workspace first."));
    };
    let (signed_in, access) = match s.sign(&who, Some(workspace), None).await {
        Ok(found) => found,
        Err(e) => return fail(StatusCode::UNAUTHORIZED, e),
    };
    if let Err(e) = may_call(&access, &plugin) {
        return fail(StatusCode::FORBIDDEN, e);
    }
    browser_reply(&s, s.0.kernel.http_browser(&plugin, Some(signed_in), access.workspace(), request).await)
}

fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers.get_all(header::COOKIE).iter().filter_map(|c| c.to_str().ok()).flat_map(|c| c.split(';')).filter_map(|p| p.trim().split_once('='))
        .find(|(key, _)| *key == name).map(|(_, value)| value.to_string())
}

fn browser_reply(s: &Server, result: Result<twodb_sdk::HttpReply, Error>) -> Response {
    match result {
        Ok(reply) => {
            let mut r = Response::new(axum::body::Body::from_stream(reply.body));
            (*r.status_mut(), *r.headers_mut()) = (reply.status, reply.headers);
            if let Some(raw) = r.headers_mut().remove("x-twodb-public-cookie") {
                if !r.status().is_success() { return refuse(StatusCode::BAD_REQUEST, Error::new("public_link_invalid", "This public link is not valid.")); }
                let mut cookie = raw.to_str().unwrap_or_default().to_owned();
                if s.0.public_cookie_secure {
                    cookie = cookie.replacen("twodrive-public=", "__Host-twodrive-public=", 1);
                    cookie.push_str("; Secure");
                }
                let Ok(value) = HeaderValue::from_str(&cookie) else { return refuse(StatusCode::BAD_REQUEST, Error::new("public_link_invalid", "This public link is not valid.")); };
                r.headers_mut().insert(header::SET_COOKIE, value);
            }
            ([NOT_KEPT_BACK], r).into_response()
        }
        Err(e) => {
            let status = match &*e.code {
                "address.not_found" | "not_found" => StatusCode::NOT_FOUND,
                "plugin_disabled" => StatusCode::SERVICE_UNAVAILABLE,
                "internal" | "crashed" => StatusCode::INTERNAL_SERVER_ERROR,
                _ => StatusCode::BAD_REQUEST,
            };
            refuse(status, e)
        }
    }
}

async fn one_reply(s: &Server, who: &Who, r: Request) -> Option<Value> {
    let id = r.id.clone();
    let result = s.call(who, r).await;
    id.map(|id| reply(&id, result))
}

/// A method that streams, over HTTP: each event is one message, the last one is the reply.
fn events(s: Server, who: Who, r: Request) -> Response {
    let (to, from) = mpsc::channel::<Value>(1);
    // Ends when the caller goes away, because then nobody takes the messages.
    tokio::spawn(async move {
        let send = |v| async { to.send(v).await.map_err(|_| ()) };
        tokio::select! {
            _ = run_stream(&s, &who, r, send) => {}
            _ = to.closed() => {}
        }
    });
    let events = ReceiverStream::new(from).map(|v| Ok::<_, Infallible>(Event::default().data(v.to_string())));
    ([NOT_KEPT_BACK], Sse::new(events).keep_alive(KeepAlive::new().interval(PING_EVERY))).into_response()
}
/// Also used by the WebSocket.
async fn run_stream<R: Future<Output = Result<(), ()>>>(s: &Server, who: &Who, r: Request, send: impl Fn(Value) -> R) {
    let (id, workspace) = (r.id.clone().unwrap_or_default(), r.workspace);
    let (to, mut pieces) = mpsc::channel(1);
    let pass_on = async {
        while let Some(p) = pieces.recv().await {
            if send(piece(&id, p)).await.is_err() {
                break;
            }
        }
        drop(pieces);
    };
    let work = async { tokio::join!(s.stream(who, r, to), pass_on).0 };
    let result = tokio::select! {
        result = work => result,
        e = s.access_ends(who, workspace) => Err(e),
    };
    let _ = send(reply(&id, result.map(|_| Value::Null))).await;
}

async fn ws(State(s): State<Server>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let key = match enter_app(&s, peer, &headers) {
        Ok(key) => key,
        Err(r) => return r,
    };
    if let Err(e) = s.access(&Who::Key(key.clone()), None).await {
        return refuse(StatusCode::UNAUTHORIZED, e);
    }
    ws.max_message_size(LARGEST).max_frame_size(LARGEST).on_upgrade(move |socket| connection(s, key, socket))
}

async fn connection(s: Server, key: String, socket: WebSocket) {
    let (mut sink, mut incoming) = socket.split();
    let (out, mut waiting) = mpsc::channel::<Message>(16);
    let write = async move {
        while let Some(m) = waiting.recv().await {
            let last = matches!(m, Message::Close(_));
            if !matches!(tokio::time::timeout(SEND_LIMIT, sink.send(m)).await, Ok(Ok(()))) || last {
                break;
            }
        }
    };
    let read = async {
        // Dropping it stops everything this connection has started.
        let mut tasks: JoinSet<(String, u64)> = JoinSet::new();
        let mut running = Running::default();
        let mut ping = tokio::time::interval(PING_EVERY);
        let mut heard = Instant::now();
        let who = Who::Key(key.clone());
        let ends = s.access_ends(&who, None);
        tokio::pin!(ends);
        let close = loop {
            tokio::select! {
                m = incoming.next() => {
                    heard = Instant::now();
                    match m {
                        Some(Ok(Message::Text(text))) => message(&s, &key, &text, &out, &mut tasks, &mut running).await,
                        Some(Ok(Message::Binary(_))) => break Some((1003, "text only".into())),
                        Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                        Some(Ok(Message::Close(_)) | Err(_)) | None => break None,
                    }
                }
                Some(done) = tasks.join_next() => {
                    if let Ok((id, no)) = done
                        && running.all.get(&id).is_some_and(|r| r.no == no)
                    {
                        running.all.remove(&id);
                    }
                }
                _ = ping.tick() => {
                    if heard.elapsed() > SILENCE {
                        break None;
                    }
                    // If the queue is full, the caller hears from us anyway.
                    let _ = out.try_send(Message::Ping(Default::default()));
                }
                e = &mut ends => break Some((if e.code == "server.stopping" { 1001 } else { 4401 }, e.code.into_owned())),
            }
        };
        drop(tasks);
        if let Some((code, reason)) = close {
            let _ = out.send(Message::Close(Some(CloseFrame { code, reason: reason.into() }))).await;
            tokio::time::sleep(Duration::from_secs(5)).await; // until it is sent
        }
    };
    tokio::select! {
        _ = write => {}
        _ = read => {}
    }
}

/// The requests of one connection.
#[derive(Default)]
struct Running {
    all: HashMap<String, One>,
    last: u64,
}
struct One {
    no: u64,
    task: AbortHandle,
    /// Its reply is on the way, so the id can be used again.
    answered: Arc<AtomicBool>,
}

async fn message(s: &Server, key: &str, text: &str, out: &mpsc::Sender<Message>, tasks: &mut JoinSet<(String, u64)>, running: &mut Running) {
    let send = |v: Value| out.send(Message::Text(v.to_string().into()));
    let r = match serde_json::from_str(text) {
        Ok(v) => Request::read(v),
        Err(_) => Err(reply(&Value::Null, Err(Error::new("invalid_json", "This is not JSON.")))),
    };
    let r = match r {
        Ok(r) => r,
        Err(e) => return drop(send(e).await),
    };
    if r.method == "kernel.cancel" {
        // Its request gets no reply any more.
        if let Some(one) = running.all.remove(&r.params["id"].to_string()) {
            one.task.abort();
        }
        if let Some(id) = &r.id {
            let _ = send(reply(id, Ok(Value::Null))).await;
        }
        return;
    }
    let id = r.id.clone().unwrap_or_default();
    // Without an id, a name nobody can choose: it is not JSON.
    let name = r.id.as_ref().map_or_else(|| format!("?{}", twodb_contract::Id::<()>::new()), Value::to_string);
    let problem = if running.all.get(&name).is_some_and(|r| !r.answered.load(SeqCst)) {
        Some(Error::new("invalid_request", "A request with this id is still running."))
    } else if running.all.len() >= AT_ONCE {
        Some(Error::new("too_many_requests", format!("At most {AT_ONCE} requests can run at once.")))
    } else {
        s.0.call_limit.take(key.to_string(), 1).err().map(too_many)
    };
    if let Some(e) = problem {
        return drop(send(reply(&id, Err(e))).await);
    }
    running.last += 1;
    let (no, answered) = (running.last, Arc::new(AtomicBool::new(false)));
    let (s, who, out, done, told) = (s.clone(), Who::Key(key.to_string()), out.clone(), (name.clone(), no), answered.clone());
    let task = tasks.spawn(async move {
        let send = |v: Value| {
            // Pieces have a method, the reply has none.
            if v.get("method").is_none() {
                told.store(true, SeqCst);
            }
            let out = &out;
            async move { out.send(Message::Text(v.to_string().into())).await.map_err(|_| ()) }
        };
        if s.streams(&r.method) {
            run_stream(&s, &who, r, send).await;
        } else if let Some(v) = one_reply(&s, &who, r).await {
            let _ = send(v).await;
        }
        done
    });
    running.all.insert(name, One { no, task, answered });
}
