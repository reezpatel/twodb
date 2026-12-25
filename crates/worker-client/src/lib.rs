#![doc = include_str!("../README.md")]
mod address;
mod editor;
mod pass;
mod tls;

pub use address::{EditorAddress, after_secret, secret};
pub use editor::{Connect, Editor};
pub use pass::{Io, Passage};

use async_trait::async_trait;
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    net::TcpStream,
    sync::mpsc,
    time::{sleep, timeout},
};
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_tungstenite::{
    WebSocketStream, client_async_with_config,
    tungstenite::{Message, client::IntoClientRequest, protocol::WebSocketConfig},
};
use twodb_contract::{Error, Method, Request, Result};
use worker_api::{SignIn, SignedIn};

/// The worker gives up a little later.
const PATIENCE: Duration = Duration::from_secs(15);
/// A new ticket, long before the worker needs it.
const TICKET_EVERY: Duration = Duration::from_secs(4 * 60);
const TICKET_AGAIN: Duration = Duration::from_secs(30);
/// The worker says something every 30 seconds.
const SILENCE: Duration = Duration::from_secs(90);
/// As the worker takes it.
const LARGEST: usize = 28 << 20;
/// Nobody else may use this as the id of a request.
const OURS: &str = "worker-client";

/// The hub does not know the certificate, or the address belongs to another machine now.
pub const UNREACHABLE: &str = "worker.unreachable";

/// Where a worker is.
#[derive(Debug, Clone, PartialEq)]
pub enum Place {
    /// On this machine, with its own key.
    Here { address: String, key: String },
    /// As the list of the hub says.
    There { address: String, fingerprint: String },
}
/// Asks the hub for a ticket for this one worker, with `decode.ticket.create`.
#[async_trait]
pub trait Tickets: Send + Sync {
    async fn ticket(&self) -> Result<String>;
}
/// Who comes in from another machine.
pub struct Visitor {
    pub tickets: Arc<dyn Tickets>,
    /// From the last time.
    pub key: Option<String>,
    /// Whether to give a key for the next time.
    pub keep: bool,
}

/// An open connection. It ends when this is dropped.
pub struct Connection {
    to: mpsc::Sender<String>,
    from: mpsc::Receiver<String>,
}
/// Only for sending. A copy is cheap.
#[derive(Clone)]
pub struct Sender(mpsc::Sender<String>);
impl Sender {
    /// `false`: the connection is over.
    pub async fn send(&self, message: String) -> bool {
        self.0.send(message).await.is_ok()
    }
}
impl Connection {
    pub fn sender(&self) -> Sender {
        Sender(self.to.clone())
    }
    /// Asks one thing. Only while nothing else is asked: any other message that comes before the answer is lost.
    pub async fn ask<M: Method>(&mut self, q: M) -> Result<M::Output> {
        let gone = || Error::new(UNREACHABLE, "The worker has ended the connection.");
        let m = json!({ "jsonrpc": "2.0", "id": 1, "method": M::NAME, "params": serde_json::to_value(q).map_err(Error::internal)? });
        self.to.send(m.to_string()).await.map_err(|_| gone())?;
        loop {
            let mut reply: Value = serde_json::from_str(&self.next().await.ok_or_else(gone)?).map_err(Error::internal)?;
            if reply["id"] != 1 {
                continue;
            }
            return if reply["error"].is_object() { Err(problem(&reply["error"])) } else { serde_json::from_value(reply["result"].take()).map_err(Error::internal) };
        }
    }
    pub fn is_open(&self) -> bool {
        !self.to.is_closed()
    }
    /// The next message of the worker. `None`: the connection is over.
    pub async fn next(&mut self) -> Option<String> {
        self.from.recv().await
    }
}

/// Connects and signs in. `visitor` is only for a worker on another machine.
pub async fn open(place: &Place, visitor: Option<Visitor>, device: &str) -> Result<(Connection, SignedIn)> {
    let work = async {
        match place {
            Place::Here { address, key } => {
                let sign_in = SignIn { key: Some(key.clone()), ticket: None, keep: false, device: Some(device.into()) };
                start(plain(address).await?, address, sign_in, None).await
            }
            Place::There { address, fingerprint } => {
                let v = visitor.ok_or_else(|| Error::new("worker.ticket_required", "The hub has to say who this is."))?;
                let stream = plain(address).await?;
                let tls = tls::connector(fingerprint).map_err(Error::internal)?;
                // Only the certificate counts. This name is in it.
                let name = ServerName::try_from("twodb-worker").map_err(Error::internal)?;
                let stream = tls.connect(name, stream).await.map_err(|e| unreachable(address, e))?;
                let ticket = match v.tickets.ticket().await {
                    Ok(t) => Some(t),
                    // Without a way to the hub, the key can be enough.
                    Err(e) if v.key.is_some() && e.code.starts_with("server.") => None,
                    Err(e) => return Err(e),
                };
                let sign_in = SignIn { key: v.key, ticket, keep: v.keep, device: Some(device.into()) };
                start(stream, address, sign_in, Some(v.tickets)).await
            }
        }
    };
    let address = match place { Place::Here { address, .. } | Place::There { address, .. } => address };
    timeout(PATIENCE, work).await.unwrap_or_else(|_| Err(unreachable(address, "too slow")))
}
fn unreachable(address: &str, why: impl std::fmt::Display) -> Error {
    Error { detail: Some(format!("{address}: {why}")), ..Error::new(UNREACHABLE, "The worker cannot be reached.") }
}
async fn plain(address: &str) -> Result<TcpStream> {
    let c = TcpStream::connect(address).await.map_err(|e| unreachable(address, e))?;
    let _ = c.set_nodelay(true);
    Ok(c)
}
fn problem(e: &Value) -> Error {
    let text = |v: &Value| v.as_str().unwrap_or_default().to_owned();
    Error { data: Some(e["data"]["data"].clone()).filter(|d| !d.is_null()), ..Error::new(text(&e["data"]["code"]), text(&e["message"])) }
}
fn asks(s: &SignIn) -> String {
    json!({ "jsonrpc": "2.0", "id": OURS, "method": SignIn::NAME, "params": s }).to_string()
}

async fn start<S: AsyncRead + AsyncWrite + Unpin + Send + 'static>(stream: S, address: &str, sign_in: SignIn, tickets: Option<Arc<dyn Tickets>>) -> Result<(Connection, SignedIn)> {
    let config = WebSocketConfig::default().max_message_size(Some(LARGEST)).max_frame_size(Some(LARGEST));
    let request = format!("ws://{address}/api/ws").into_client_request().map_err(|e| unreachable(address, e))?;
    let (mut ws, _) = client_async_with_config(request, stream, Some(config)).await.map_err(|e| unreachable(address, e))?;
    ws.send(Message::text(asks(&sign_in))).await.map_err(|e| unreachable(address, e))?;
    let reply = loop {
        match ws.next().await {
            Some(Ok(Message::Text(t))) => break t,
            Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
            Some(Ok(_)) | None => return Err(unreachable(address, "it closed the connection")),
            Some(Err(e)) => return Err(unreachable(address, e)),
        }
    };
    let mut reply: Value = serde_json::from_str(&reply).map_err(|e| unreachable(address, e))?;
    if let Some(e) = reply.get("error") {
        return Err(problem(e));
    }
    let signed: SignedIn = serde_json::from_value(reply["result"].take()).map_err(|e| unreachable(address, e))?;
    let (to, out) = mpsc::channel(16);
    let (tell, from) = mpsc::channel(16);
    tokio::spawn(pass(ws, out, tell, tickets, sign_in.device));
    Ok((Connection { to, from }, signed))
}

/// Until one of both ends it.
async fn pass<S: AsyncRead + AsyncWrite + Unpin>(ws: WebSocketStream<S>, mut out: mpsc::Receiver<String>, tell: mpsc::Sender<String>, tickets: Option<Arc<dyn Tickets>>, device: Option<String>) {
    let (mut sink, mut stream) = ws.split();
    let (more, mut fresh) = mpsc::channel(1);
    let renew = async {
        let Some(tickets) = tickets else { return std::future::pending().await };
        let mut wait = TICKET_EVERY;
        loop {
            sleep(wait).await;
            wait = match tickets.ticket().await {
                Ok(t) => {
                    let _ = more.send(asks(&SignIn { key: None, ticket: Some(t), keep: false, device: device.clone() })).await;
                    TICKET_EVERY
                }
                Err(e) => {
                    tracing::debug!(code = %e.code, "no new ticket for a worker: {e}");
                    TICKET_AGAIN
                }
            };
        }
    };
    let read = async {
        while let Ok(Some(Ok(m))) = timeout(SILENCE, stream.next()).await {
            match m {
                // The reply to a ticket. If it was not good, the worker ends the connection itself.
                Message::Text(t) if is_ours(&t) => {}
                Message::Text(t) => {
                    if tell.send(t.as_str().to_owned()).await.is_err() {
                        break;
                    }
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
    };
    let write = async {
        loop {
            let m = tokio::select! {
                m = out.recv() => m,
                m = fresh.recv() => m,
            };
            let Some(m) = m else { break };
            if sink.send(Message::text(m)).await.is_err() {
                break;
            }
        }
        let _ = timeout(Duration::from_secs(1), sink.close()).await;
    };
    // Whoever waits for messages sees the end when `tell` is dropped, and whoever sends when `out` is.
    let gone = tell.closed();
    tokio::select! {
        _ = read => {}
        _ = write => {}
        _ = renew => {}
        _ = gone => {}
    }
}
/// Without reading all of it: replies can be long.
fn is_ours(message: &str) -> bool {
    message.len() < 4096 && serde_json::from_str::<Value>(message).is_ok_and(|v| v["id"] == OURS)
}
