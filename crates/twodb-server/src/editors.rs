//! The editor (code-server) of a worker for the website of Decode. It has an address of its own (`TWODB_EDITOR_URL`), so a page or an
//! extension in it is a stranger to the hub: it gets no cookie of it. Instead, each has an address that nobody can guess, which counts
//! as long as the browser that asked for it is signed in and uses it.
use crate::{
    Server,
    http::{caller_of, refuse},
    rpc::Who,
    workers::{Hub, Wanted, place_of},
};
use axum::{
    Json,
    body::Body,
    extract::{ConnectInfo, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, Uri, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicUsize, Ordering::SeqCst},
    },
    time::Duration,
};
use tokio::time::{Instant, sleep};
use twodb_contract::{Error, Result, WorkspaceId};
use worker_client::{Editor, Visitor, open as connect, secret};

/// Without any page that has it open.
const IDLE: Duration = Duration::from_secs(10 * 60);
const LOOK: Duration = Duration::from_secs(20);
const AT_MOST: usize = 200;

pub(crate) struct Editors {
    /// Such as `https://decode-editor.example.com`.
    pub address: String,
    host: String,
    open: Mutex<HashMap<String, Arc<One>>>,
}
struct One {
    editor: Editor<Body>,
    who: Who,
    workspace: WorkspaceId,
    used: Mutex<Instant>,
    /// Open WebSockets.
    sockets: AtomicUsize,
}
impl One {
    fn touch(&self) {
        *self.used.lock().unwrap_or_else(PoisonError::into_inner) = Instant::now();
    }
    fn idle(&self) -> bool {
        self.sockets.load(SeqCst) == 0 && self.used.lock().unwrap_or_else(PoisonError::into_inner).elapsed() > IDLE
    }
}
struct Counted(Arc<One>);
impl Counted {
    fn new(one: &Arc<One>) -> Self {
        one.sockets.fetch_add(1, SeqCst);
        Counted(one.clone())
    }
}
impl Drop for Counted {
    fn drop(&mut self) {
        self.0.touch();
        self.0.sockets.fetch_sub(1, SeqCst);
    }
}

impl Editors {
    /// `address` must not be that of the hub: pages in the editor could act as whoever is signed in there.
    pub fn new(address: &str, hub: &str) -> std::result::Result<Self, String> {
        let wrong = |why: &str| format!("TWODB_EDITOR_URL {why}");
        let uri: Uri = address.trim_end_matches('/').parse().map_err(|_| wrong("is not an address"))?;
        let (Some(scheme @ ("http" | "https")), Some(host)) = (uri.scheme_str(), uri.authority()) else { return Err(wrong("must be like https://decode-editor.example.com")) };
        let name = |a: &str| a.parse::<Uri>().ok().and_then(|u| u.host().map(str::to_ascii_lowercase));
        if uri.path().trim_matches('/') != "" || uri.query().is_some() || host.as_str().contains('@') {
            return Err(wrong("must be only a name, without a path"));
        }
        if name(address) == name(hub) {
            return Err(wrong("needs another name than TWODB_PUBLIC_URL, not only another port: cookies count for all ports"));
        }
        let host = host.as_str().to_ascii_lowercase();
        Ok(Editors { address: format!("{scheme}://{host}"), host, open: Mutex::default() })
    }
    fn all(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<One>>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[derive(Deserialize)]
pub(crate) struct Open {
    #[serde(flatten)]
    wanted: Wanted,
    folder: String,
}
/// `POST /api/decode/editor` of the website: gives the address.
pub(crate) async fn open(State(s): State<Server>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, Json(q): Json<Open>) -> Response {
    let who = match caller_of(&s, peer, &headers) {
        Ok(who @ Who::Browser(_)) => who,
        Ok(_) => return refuse(StatusCode::FORBIDDEN, Error::new("forbidden", "Only for the website. Apps connect to workers themselves.")),
        Err(r) => return r,
    };
    match opened(&s, who, q).await {
        Ok(address) => Json(json!({ "address": address })).into_response(),
        Err(e) => refuse(StatusCode::BAD_REQUEST, e),
    }
}
async fn opened(s: &Server, who: Who, q: Open) -> Result<String> {
    let all = s.0.editors.as_ref().ok_or_else(|| Error::new("editor.not_set_up", "The editor needs an address of its own on this server: TWODB_EDITOR_URL."))?;
    let workspace = q.wanted.workspace;
    let hub = Arc::new(Hub { s: s.clone(), who: who.clone(), q: q.wanted });
    // Also asks whether it is the user, and whether the worker is theirs.
    place_of(&hub).await?;
    let editor = Editor::new(Box::new(move || {
        let hub = hub.clone();
        Box::pin(async move {
            let place = place_of(&hub).await?;
            Ok((connect(&place, Some(Visitor { tickets: hub, key: None, keep: false }), "Browser").await?.0, place))
        })
    }));
    let query = editor.open(&q.folder).await?;
    let name = secret()?;
    let one = Arc::new(One { editor, who, workspace, used: Mutex::new(Instant::now()), sockets: AtomicUsize::new(0) });
    {
        let mut open = all.all();
        if open.len() >= AT_MOST {
            return Err(Error::new("too_many_requests", "There are too many open editors."));
        }
        open.insert(name.clone(), one.clone());
    }
    let (server, key) = (s.clone(), name.clone());
    tokio::spawn(async move {
        let ends = async {
            while !one.idle() {
                sleep(LOOK).await;
            }
        };
        tokio::select! {
            _ = server.access_ends(&one.who, Some(one.workspace)) => {}
            _ = ends => {}
        }
        if let Some(all) = &server.0.editors {
            all.all().remove(&key);
        }
    });
    Ok(format!("{}/{name}/{query}", all.address))
}

/// Everything at the address of the editors, and nothing else is there.
pub(crate) async fn at_its_address(State(s): State<Server>, r: Request, next: Next) -> Response {
    let host = r.headers().get(header::HOST).and_then(|h| h.to_str().ok()).map(str::to_ascii_lowercase);
    let Some(all) = s.0.editors.as_ref().filter(|e| host.as_deref() == Some(&e.host)) else { return next.run(r).await };
    let path = r.uri().path_and_query().map(|p| p.as_str().to_owned()).unwrap_or_default();
    let nothing = || (StatusCode::NOT_FOUND, "This editor is not open any more. Open it again in Decode.").into_response();
    let Some((name, _)) = path.strip_prefix('/').and_then(|p| p.split_once('/')) else { return nothing() };
    let Some(one) = all.all().get(name).cloned() else { return nothing() };
    if s.access(&one.who, Some(one.workspace)).await.is_err() {
        return nothing();
    }
    one.touch();
    let until = {
        let (s, counted) = (s.clone(), Counted::new(&one));
        async move { drop(s.access_ends(&counted.0.who, Some(counted.0.workspace)).await) }
    };
    match one.editor.pass(r, &path[name.len() + 1..], &format!("/{name}/"), until).await {
        Ok(reply) => {
            let mut reply = reply.map(Body::new);
            // Besides its own rules: only the website shows it in a frame.
            if let Ok(rule) = HeaderValue::from_str(&format!("frame-ancestors {}", s.0.public_url)) {
                reply.headers_mut().append(header::CONTENT_SECURITY_POLICY, rule);
            }
            reply
        }
        Err(e) => (StatusCode::BAD_GATEWAY, e.message.into_owned()).into_response(),
    }
}

#[cfg(test)]
#[test]
fn needs_a_name_of_its_own() {
    let new = |a: &str| Editors::new(a, "https://app.example.com").map(|e| (e.address, e.host));
    assert_eq!(new("https://Editor.example.com/").unwrap(), ("https://editor.example.com".into(), "editor.example.com".into()));
    assert_eq!(Editors::new("http://127.0.0.1:4000", "http://localhost:4000").unwrap().host, "127.0.0.1:4000");
    for wrong in ["https://app.example.com", "https://APP.example.com:8443", "editor.example.com", "ftp://e.example.com", "https://e.example.com/x", "https://a@e.example.com", "x y"] {
        assert!(new(wrong).is_err(), "{wrong}");
    }
}
