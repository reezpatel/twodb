//! Connections of apps: `/api/ws`.
use super::{
    Worker,
    door::Caller,
    editor::editor,
    methods,
    rpc::{Request, piece, reply},
};
use axum::{
    Json, Router,
    extract::{
        DefaultBodyLimit, State, WebSocketUpgrade,
        ws::{CloseFrame, Message, WebSocket},
    },
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{any, get, post},
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering::SeqCst},
    },
    time::Duration,
};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore, mpsc, oneshot},
    task::{AbortHandle, JoinSet},
    time::{Instant, timeout},
};
use twodb_contract::{Error, Id, Request as _};
use worker_api::{Prompt, ResizeTerminal, SignIn, WriteRun};

/// A file of 20 MB as Base64, and a little more.
const LARGEST: usize = 28 << 20;
/// Before signing in.
const LARGEST_FIRST: usize = 8 * 1024;
const SIGN_IN_LIMIT: Duration = Duration::from_secs(10);
/// A memory has at most 20,000 characters.
const LARGEST_MCP: usize = 256 * 1024;
/// Per connection.
const AT_ONCE: usize = 64;
const PING_EVERY: Duration = Duration::from_secs(30);
/// A connection that says nothing for so long is gone.
const SILENCE: Duration = Duration::from_secs(90);
/// Whether an app on another machine may still be here.
const LOOK_AGAIN: Duration = Duration::from_secs(15);
const SEND_LIMIT: Duration = Duration::from_secs(30);

pub(super) struct Limits {
    connections: Arc<Semaphore>,
    /// Those that did not show a key yet, so they cannot shut out others.
    unknown: Arc<Semaphore>,
    /// The same, from other machines.
    strangers: Arc<Semaphore>,
    /// Calls go on after their connection, so they are counted for all together.
    calls: Arc<Semaphore>,
}
impl Default for Limits {
    fn default() -> Self {
        let new = |n| Arc::new(Semaphore::new(n));
        Limits { connections: new(100), unknown: new(20), strangers: new(20), calls: new(200) }
    }
}

pub(super) fn router(w: Worker) -> Router {
    Router::new().route("/api/ws", get(ws)).route("/mcp", post(mcp)).layer(DefaultBodyLimit::max(LARGEST_MCP)).route("/editor/{*path}", any(editor)).route("/editor/", any(editor)).route("/api/health", get(async || StatusCode::OK)).with_state(w)
}
/// For other machines. Nothing but the connection and the editor is there, and no web page can use it.
pub(super) fn remote(w: Worker) -> Router {
    Router::new().route("/api/ws", get(ws_from_elsewhere)).route("/editor/{*path}", any(editor)).route("/editor/", any(editor)).route("/api/health", get(async || StatusCode::OK)).with_state(w)
}
pub(super) fn refuse(status: StatusCode, e: Error) -> Response {
    (status, Json(json!({ "error": e }))).into_response()
}

async fn ws(State(w): State<Worker>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let door = &w.0.door;
    if let Err(e) = door.origin(&headers) {
        return refuse(StatusCode::FORBIDDEN, e);
    }
    let caller = match door.header(&headers) {
        Ok(c) => c,
        Err(e) => return refuse(StatusCode::UNAUTHORIZED, e),
    };
    let limits = &w.0.limits;
    let Ok(place) = if caller.is_some() { &limits.connections } else { &limits.unknown }.clone().try_acquire_owned() else {
        return refuse(StatusCode::TOO_MANY_REQUESTS, Error::new("too_many_requests", "There are too many connections."));
    };
    upgrade(w, caller, place, ws, false)
}
/// Keys only come in a message: the first one of all must be a ticket anyway.
async fn ws_from_elsewhere(State(w): State<Worker>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    if headers.contains_key(header::ORIGIN) {
        return refuse(StatusCode::FORBIDDEN, Error::new("wrong_origin", "Web pages cannot use this."));
    }
    let Ok(place) = w.0.limits.strangers.clone().try_acquire_owned() else {
        return refuse(StatusCode::TOO_MANY_REQUESTS, Error::new("too_many_requests", "There are too many connections."));
    };
    upgrade(w, None, place, ws, true)
}
fn upgrade(w: Worker, caller: Option<Caller>, place: OwnedSemaphorePermit, ws: WebSocketUpgrade, elsewhere: bool) -> Response {
    let ws = ws.max_message_size(LARGEST).max_frame_size(LARGEST);
    ws.on_upgrade(move |socket| async move {
        let connections = w.0.connections.clone();
        connections.track_future(connection(w, caller, place, socket, elsewhere)).await;
    })
}

/// The memory, for the agents that we started ourselves. Each has a key for its session only.
async fn mcp(State(w): State<Worker>, headers: HeaderMap, Json(m): Json<Value>) -> Response {
    let key = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()?.strip_prefix("Bearer "));
    // No web page is an agent, whatever is in the settings.
    let Some(session) = key.and_then(|k| w.0.together.session(k)).filter(|_| !headers.contains_key(header::ORIGIN)) else {
        return refuse(StatusCode::UNAUTHORIZED, Error::new("key.invalid", "This is only for agents of this worker."));
    };
    let Ok(s) = w.0.sessions.info(&session) else { return StatusCode::NOT_FOUND.into_response() };
    match w.0.together.answer(&s.agent, &session, &s.folder, &m).await {
        Some(reply) => Json(reply).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    }
}

type Out = mpsc::Sender<Message>;
fn text(v: &Value) -> Message {
    Message::Text(v.to_string().into())
}
fn closing(code: u16, reason: &'static str) -> Message {
    Message::Close(Some(CloseFrame { code, reason: reason.into() }))
}

async fn connection(w: Worker, caller: Option<Caller>, place: OwnedSemaphorePermit, socket: WebSocket, elsewhere: bool) {
    let (mut sink, mut incoming) = socket.split();
    let (out, mut waiting) = mpsc::channel::<Message>(16);
    let write = async move {
        while let Some(m) = waiting.recv().await {
            let last = matches!(m, Message::Close(_));
            if !matches!(timeout(SEND_LIMIT, sink.send(m)).await, Ok(Ok(()))) || last {
                break;
            }
        }
    };
    let read = async {
        let end = async |m: Message| {
            let _ = out.send(m).await;
            tokio::time::sleep(Duration::from_secs(5)).await; // until it is sent
        };
        let (caller, _place) = match caller {
            Some(c) => (c, place),
            None => match timeout(SIGN_IN_LIMIT, sign_in(&w, &mut incoming, &out, elsewhere)).await {
                Ok(Some(c)) => match w.0.limits.connections.clone().try_acquire_owned() {
                    Ok(place) => (c, place),
                    Err(_) => return end(closing(1013, "too_many_requests")).await,
                },
                Ok(None) => return end(closing(4401, "key.invalid")).await,
                Err(_) => return end(closing(4401, "key.required")).await,
            },
        };
        let app = caller.app.clone();
        let over = async {
            match app {
                Some(app) => while w.still_counts(&app).await {
                    tokio::time::sleep(LOOK_AGAIN).await;
                },
                None => std::future::pending().await,
            }
        };
        tokio::pin!(over);
        let mut c = Connection { w: &w, caller, out: &out, tasks: JoinSet::new(), running: HashMap::new(), last: 0, before: HashMap::new() };
        let mut heard = Instant::now();
        let mut ping = tokio::time::interval(PING_EVERY);
        let last = loop {
            tokio::select! {
                m = incoming.next() => {
                    heard = Instant::now();
                    match m {
                        Some(Ok(Message::Text(text))) => c.message(&text).await,
                        Some(Ok(Message::Binary(_))) => break Some(closing(1003, "text only")),
                        Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                        Some(Ok(Message::Close(_)) | Err(_)) | None => break None,
                    }
                }
                Some(done) = c.tasks.join_next() => {
                    if let Ok((id, no)) = done
                        && c.running.get(&id).is_some_and(|r| r.no == no)
                    {
                        c.running.remove(&id);
                    }
                    c.before.retain(|_, over| matches!(over.try_recv(), Err(oneshot::error::TryRecvError::Empty)));
                }
                _ = ping.tick() => {
                    if heard.elapsed() > SILENCE {
                        break None;
                    }
                    // If the queue is full, the app hears from us anyway.
                    let _ = out.try_send(Message::Ping(Default::default()));
                }
                _ = &mut over => break Some(closing(4401, super::door::TICKET)),
                _ = w.0.stop.cancelled() => break Some(closing(1001, "server.stopping")),
            }
        };
        // Stops everything that streams.
        drop(c);
        if let Some(last) = last {
            end(last).await;
        }
    };
    tokio::select! {
        _ = write => {}
        _ = read => {}
    }
}

/// The first message, if there was no key in the headers. `None`: it was not a good one, and this was told.
async fn sign_in(w: &Worker, incoming: &mut (impl StreamExt<Item = Result<Message, axum::Error>> + Unpin), out: &Out, elsewhere: bool) -> Option<Caller> {
    let first = loop {
        match incoming.next().await? {
            Ok(Message::Text(t)) => break t,
            Ok(Message::Ping(_) | Message::Pong(_)) => {}
            _ => return None,
        }
    };
    let required = || Error::new("key.required", "Send worker.sign_in first, or a key in the header Authorization.");
    let r = if first.len() > LARGEST_FIRST { Err(reply(&Value::Null, Err(required()))) } else { Request::read(&first) };
    let (id, done) = match r {
        Ok(r) if r.method == SignIn::NAME => {
            let done = match super::rpc::params::<SignIn>(r.params) {
                Ok(s) if elsewhere => w.from_elsewhere(s, None).await,
                Ok(s) => w.here(s),
                Err(e) => Err(e),
            };
            (r.id, done)
        }
        Ok(r) => (r.id, Err(required())),
        Err(e) => {
            let _ = out.send(text(&e)).await;
            return None;
        }
    };
    let (caller, result) = match done {
        Ok((c, s)) => (Some(c), Ok(methods::json(s))),
        Err(e) => (None, Err(e)),
    };
    let _ = out.send(text(&reply(&id.unwrap_or_default(), result))).await;
    caller
}

struct Running {
    no: u64,
    task: AbortHandle,
    /// Its reply is on the way, so the id can be used again.
    answered: Arc<AtomicBool>,
}
struct Connection<'a> {
    w: &'a Worker,
    caller: Caller,
    out: &'a Out,
    tasks: JoinSet<(String, u64)>,
    running: HashMap<String, Running>,
    /// Counts the requests.
    last: u64,
    /// Of each lane: closed when the last call in it is over.
    before: HashMap<String, oneshot::Receiver<()>>,
}
/// Calls with the same one are done in the order in which they come, e.g. what somebody types.
fn lane(r: &Request) -> Option<String> {
    let of = |field: &str| r.params[field].as_str().map(|id| format!("{field} {id}"));
    match &*r.method {
        WriteRun::NAME | ResizeTerminal::NAME => of("run"),
        Prompt::NAME => of("session"),
        _ => None,
    }
}
impl Connection<'_> {
    async fn send(&self, v: Value) {
        let _ = self.out.send(text(&v)).await;
    }
    async fn message(&mut self, m: &str) {
        let r = match Request::read(m) {
            Ok(r) => r,
            Err(e) => return self.send(e).await,
        };
        if r.method == "kernel.cancel" {
            // Its request gets no reply any more.
            if let Some(task) = self.running.remove(&r.params["id"].to_string()) {
                task.task.abort();
            }
            if let Some(id) = &r.id {
                self.send(reply(id, Ok(Value::Null))).await;
            }
            return;
        }
        let id = r.id.clone().unwrap_or_default();
        if r.method == SignIn::NAME && self.caller.app.is_none() {
            // Also after a key in the headers, to tell the name of the device.
            let done = super::rpc::params::<SignIn>(r.params).and_then(|s| self.w.here(s)).map(|(c, s)| {
                self.caller = c;
                methods::json(s)
            });
            return self.send(reply(&id, done)).await;
        }
        // Without an id, a name nobody can choose: it is not JSON.
        let name = r.id.as_ref().map_or_else(|| format!("?{}", Id::<()>::new()), Value::to_string);
        if self.running.get(&name).is_some_and(|r| !r.answered.load(SeqCst)) {
            return self.send(reply(&id, Err(Error::new("invalid_request", "A request with this id is still running.")))).await;
        }
        if self.running.len() >= AT_ONCE {
            return self.send(reply(&id, Err(Error::new("too_many_requests", format!("At most {AT_ONCE} requests can run at once."))))).await;
        }
        let turn = lane(&r).map(|l| {
            let (over, next) = oneshot::channel::<()>();
            (self.before.insert(l, next), over)
        });
        self.last += 1;
        let (no, answered) = (self.last, Arc::new(AtomicBool::new(false)));
        let (w, caller, out, done) = (self.w.clone(), self.caller.clone(), self.out.clone(), (name.clone(), no));
        let told = answered.clone();
        let task = self.tasks.spawn(async move {
            let result = if r.method == SignIn::NAME {
                // The next ticket. The hub is asked, so nothing else waits for it.
                match super::rpc::params::<SignIn>(r.params) {
                    Ok(s) => w.from_elsewhere(s, caller.app).await.map(|(_, s)| methods::json(s)),
                    Err(e) => Err(e),
                }
            } else if methods::streams(&r.method) { stream(&w, r.method, r.params, &id, &out).await } else { call(&w, caller, r.method, r.params, turn).await };
            told.store(true, SeqCst);
            if r.id.is_some() {
                let _ = out.send(text(&reply(&id, result))).await;
            }
            done
        });
        self.running.insert(name, Running { no, task, answered });
    }
}

/// A call that was started is finished, whether somebody waits for it or not. So a lost connection never stops a commit in the middle.
async fn call(w: &Worker, caller: Caller, method: String, params: Value, turn: Option<(Option<oneshot::Receiver<()>>, oneshot::Sender<()>)>) -> Result<Value, Error> {
    let Ok(place) = w.0.limits.calls.clone().try_acquire_owned() else {
        return Err(Error::new("too_many_requests", "This worker is too busy. Try again soon."));
    };
    let w = w.clone();
    let work = w.0.calls.clone().spawn(async move {
        let _place = place;
        let _over = match turn {
            Some((before, over)) => {
                if let Some(before) = before {
                    let _ = before.await;
                }
                Some(over)
            }
            None => None,
        };
        methods::call(w, caller, &method, params).await
    });
    work.await.unwrap_or_else(|e| Err(Error::internal(e)))
}
async fn stream(w: &Worker, method: String, params: Value, id: &Value, out: &Out) -> Result<Value, Error> {
    let (to, mut pieces) = mpsc::channel(1);
    let pass_on = async {
        while let Some(p) = pieces.recv().await {
            if out.send(text(&piece(id, p))).await.is_err() {
                break;
            }
        }
    };
    let (done, _) = tokio::join!(methods::stream(w.clone(), &method, params, to), pass_on);
    done.map(|_| Value::Null)
}
