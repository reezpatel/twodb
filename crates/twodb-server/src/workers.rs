//! `/api/decode/ws`: the website of Decode talks to workers through the server, as a browser accepts neither their certificates nor
//! reaches the private network. What is said is passed on as it is, and neither kept nor logged.
use crate::{Server, http::{caller_of, refuse}, rpc::{Request, Who}};
use axum::{
    extract::{
        ConnectInfo, Query, State, WebSocketUpgrade,
        ws::{CloseFrame, Message, WebSocket},
    },
    http::{HeaderMap, StatusCode},
    response::Response,
};
use decode_api::{CreateTicket, Overview, Start, Ticket, WorkerRow};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::{collections::HashSet, net::SocketAddr, sync::{Arc, Mutex, PoisonError}, time::Duration};
use tokio::{sync::Semaphore, time::{Instant, timeout}};
use twodb_contract::{Error, Id, Method, Result, WorkspaceId};
use worker_client::{Place, Tickets, Visitor};

/// As the worker takes it: a file of 20 MB as Base64.
const LARGEST: usize = 28 << 20;
const PING_EVERY: Duration = Duration::from_secs(30);
const SILENCE: Duration = Duration::from_secs(90);
const SEND_LIMIT: Duration = Duration::from_secs(30);

pub(crate) struct Workers {
    places: Arc<Semaphore>,
    /// Browser sessions in which somebody has just shown that it is them. They lead to a shell on other machines.
    confirmed: Mutex<HashSet<String>>,
}
impl Default for Workers {
    fn default() -> Self {
        Workers { places: Arc::new(Semaphore::new(500)), confirmed: Mutex::default() }
    }
}

#[derive(Deserialize)]
pub(crate) struct Wanted {
    pub workspace: WorkspaceId,
    pub worker: Id<WorkerRow>,
}

pub(crate) async fn ws(State(s): State<Server>, ConnectInfo(peer): ConnectInfo<SocketAddr>, headers: HeaderMap, Query(q): Query<Wanted>, ws: WebSocketUpgrade) -> Response {
    let who = match caller_of(&s, peer, &headers) {
        Ok(who @ Who::Browser(_)) => who,
        Ok(_) => return refuse(StatusCode::FORBIDDEN, Error::new("forbidden", "Only for the website. Apps connect to workers themselves.")),
        Err(r) => return r,
    };
    let Ok(place) = s.0.workers.places.clone().try_acquire_owned() else {
        return refuse(StatusCode::TOO_MANY_REQUESTS, Error::new("too_many_requests", "There are too many connections."));
    };
    ws.max_message_size(LARGEST).max_frame_size(LARGEST).on_upgrade(move |socket| async move {
        let _place = place;
        pass_on(s, who, q, socket).await;
    })
}

/// The hub, on behalf of the user in this browser.
pub(crate) struct Hub {
    pub s: Server,
    pub who: Who,
    pub q: Wanted,
}
impl Hub {
    async fn call<M: Method>(&self, q: M) -> Result<M::Output>
    where
        M::Output: DeserializeOwned,
    {
        let r = Request { id: None, method: M::NAME.into(), params: serde_json::to_value(q).map_err(Error::internal)?, workspace: Some(self.q.workspace), spaces: vec![], session: None };
        serde_json::from_value(self.s.call(&self.who, r).await?).map_err(Error::internal)
    }
    async fn confirmed(&self) -> Result<()> {
        let Who::Browser(token) = &self.who else { return Err(Error::new("forbidden", "Only for the website.")) };
        let all = || self.s.0.workers.confirmed.lock().unwrap_or_else(PoisonError::into_inner);
        if all().contains(token) {
            return self.s.0.identity.browser(token).await.map(drop);
        }
        self.s.0.identity.fresh_browser(token).await?;
        let mut all = all();
        // Sessions end after hours. Being asked again now and then is better than keeping them all.
        if all.len() >= 10_000 {
            all.clear();
        }
        all.insert(token.clone());
        Ok(())
    }
}
#[async_trait::async_trait]
impl Tickets for Hub {
    async fn ticket(&self) -> Result<String> {
        let t: Ticket = self.call(CreateTicket { worker: self.q.worker }).await?;
        Ok(t.ticket)
    }
}

/// Only if it is a worker of this user, and it is them.
pub(crate) async fn place_of(hub: &Hub) -> Result<Place> {
    let all: Overview = hub.call(Start {}).await?;
    let w = all.workers.into_iter().find(|w| w.id == hub.q.worker).ok_or_else(|| Error::new("not_found", "This worker is not in the list any more."))?;
    // Only after it is clear that there is something to connect to.
    hub.confirmed().await?;
    let (Some(address), Some(fingerprint)) = (w.address, w.fingerprint) else {
        return Err(Error::new("worker.unreachable", "This worker can only be reached from its own machine."));
    };
    Ok(Place::There { address, fingerprint })
}
async fn open(hub: Arc<Hub>) -> Result<worker_client::Connection> {
    let place = place_of(&hub).await?;
    Ok(worker_client::open(&place, Some(Visitor { tickets: hub, key: None, keep: false }), "Browser").await?.0)
}

async fn pass_on(s: Server, who: Who, q: Wanted, socket: WebSocket) {
    let workspace = q.workspace;
    let (mut sink, mut incoming) = socket.split();
    let mut send = async |m: Message| matches!(timeout(SEND_LIMIT, sink.send(m)).await, Ok(Ok(())));
    let say = |method: &str, params: Value| Message::Text(json!({ "jsonrpc": "2.0", "method": method, "params": params }).to_string().into());
    let mut worker = match open(Arc::new(Hub { s: s.clone(), who: who.clone(), q })).await {
        Ok(w) => w,
        Err(e) => {
            if let Some(detail) = &e.detail {
                tracing::debug!(code = %e.code, detail, "a worker was not reached");
            }
            // The page does not see why a WebSocket is refused, so it is told in here.
            send(say("decode.failed", json!({ "code": e.code, "message": e.message }))).await;
            send(Message::Close(None)).await;
            return;
        }
    };
    if !send(say("decode.connected", json!({}))).await {
        return;
    }
    let to = worker.sender();
    let mut ping = tokio::time::interval(PING_EVERY);
    let heard = Mutex::new(Instant::now());
    // Each way on its own: a slow browser must not keep its messages from the worker.
    let up = async {
        while let Some(Ok(m)) = incoming.next().await {
            *heard.lock().unwrap_or_else(PoisonError::into_inner) = Instant::now();
            match m {
                Message::Text(t) => {
                    if !to.send(t.as_str().to_owned()).await {
                        break;
                    }
                }
                Message::Ping(_) | Message::Pong(_) => {}
                Message::Binary(_) | Message::Close(_) => break,
            }
        }
    };
    let ends = s.access_ends(&who, Some(workspace));
    let down = async {
        tokio::pin!(ends);
        loop {
            tokio::select! {
                m = worker.next() => match m {
                    Some(m) => if !send(Message::Text(m.into())).await { return },
                    None => break,
                },
                _ = ping.tick() => {
                    let silent = heard.lock().unwrap_or_else(PoisonError::into_inner).elapsed();
                    if silent > SILENCE || !send(Message::Ping(Default::default())).await {
                        return;
                    }
                }
                e = &mut ends => {
                    let code = if e.code == "server.stopping" { 1001 } else { 4401 };
                    send(Message::Close(Some(CloseFrame { code, reason: e.code.into_owned().into() }))).await;
                    return;
                }
            }
        }
        send(Message::Close(None)).await;
    };
    tokio::select! {
        _ = up => {}
        _ = down => {}
    }
}
