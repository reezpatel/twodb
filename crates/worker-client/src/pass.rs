//! Passes HTTP and WebSockets on, for the editor (code-server) of a worker.
use crate::{Place, plain, tls, unreachable};
use futures_util::future::BoxFuture;
use http::{HeaderMap, HeaderName, HeaderValue, Request, Response, StatusCode, Uri, Version, header, uri::PathAndQuery};
use hyper::{
    body::{Body, Incoming},
    rt::{Read, ReadBufCursor, Write},
};
use hyper_util::{
    client::legacy::{
        Client,
        connect::{Connected, Connection},
    },
    rt::{TokioExecutor, TokioIo},
};
use std::{
    io,
    pin::Pin,
    sync::Arc,
    task::{Context, Poll},
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncWrite, copy_bidirectional},
    sync::Semaphore,
    time::timeout,
};
use tokio_rustls::rustls::pki_types::ServerName;
use twodb_contract::{Error, Result};

/// New connections, so that a page with many files is not taken for an attack.
const AT_ONCE: usize = 16;
const CONNECT: Duration = Duration::from_secs(15);
/// Only between two machines, or made up to look like something else.
const NOT_PASSED: [&str; 12] = [
    "authorization", "forwarded", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "x-forwarded-for", "x-forwarded-host",
    "x-forwarded-proto",
];

pub trait Io: AsyncRead + AsyncWrite + Send + Unpin {}
impl<T: AsyncRead + AsyncWrite + Send + Unpin> Io for T {}
/// How to get a new connection.
#[derive(Clone)]
struct Way(Arc<dyn Fn() -> BoxFuture<'static, io::Result<Box<dyn Io>>> + Send + Sync>);
struct Link(TokioIo<Box<dyn Io>>);

impl tower_service::Service<Uri> for Way {
    type Response = Link;
    type Error = io::Error;
    type Future = BoxFuture<'static, io::Result<Link>>;
    fn poll_ready(&mut self, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
    fn call(&mut self, _: Uri) -> Self::Future {
        let new = (self.0)();
        Box::pin(async move { Ok(Link(TokioIo::new(timeout(CONNECT, new).await.map_err(|_| io::Error::from(io::ErrorKind::TimedOut))??))) })
    }
}
impl Connection for Link {
    fn connected(&self) -> Connected {
        Connected::new()
    }
}
impl Read for Link {
    fn poll_read(mut self: Pin<&mut Self>, c: &mut Context<'_>, b: ReadBufCursor<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.0).poll_read(c, b)
    }
}
impl Write for Link {
    fn poll_write(mut self: Pin<&mut Self>, c: &mut Context<'_>, b: &[u8]) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.0).poll_write(c, b)
    }
    fn poll_flush(mut self: Pin<&mut Self>, c: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.0).poll_flush(c)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, c: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.0).poll_shutdown(c)
    }
}

/// Where requests are passed on to. `B`: the body of what comes in.
pub struct Passage<B> {
    client: Client<Way, B>,
    places: Semaphore,
    /// Before the path.
    under: &'static str,
    key: Option<HeaderValue>,
}
impl<B> Passage<B>
where
    B: Body + Send + Unpin + 'static,
    B::Data: Send,
    B::Error: Into<Box<dyn std::error::Error + Send + Sync>>,
{
    /// To the editor of a worker. `key`: from `worker.editor.open`.
    pub fn editor(place: &Place, key: &str) -> Result<Self> {
        let key = format!("Bearer {key}").parse().map_err(|_| Error::new("key.invalid", "The key is wrong."))?;
        let to = place.clone();
        let tls = match place {
            Place::Here { .. } => None,
            Place::There { fingerprint, .. } => Some(tls::connector(fingerprint).map_err(Error::internal)?),
        };
        let connect = move || {
            let (to, tls) = (to.clone(), tls.clone());
            async move {
                let (Place::Here { address, .. } | Place::There { address, .. }) = &to;
                let c = plain(address).await.map_err(io::Error::other)?;
                Ok(match tls {
                    None => Box::new(c) as Box<dyn Io>,
                    // Only the certificate counts. This name is in it.
                    Some(tls) => Box::new(tls.connect(ServerName::try_from("twodb-worker").map_err(io::Error::other)?, c).await?),
                })
            }
        };
        Ok(Passage { under: "/editor", key: Some(key), ..Self::to(connect) })
    }
    /// To a program on this machine. `connect` makes a new connection to it.
    pub fn to<F: Future<Output = io::Result<Box<dyn Io>>> + Send + 'static>(connect: impl Fn() -> F + Send + Sync + 'static) -> Self {
        let way = Way(Arc::new(move || Box::pin(connect())));
        Passage { client: Client::builder(TokioExecutor::new()).build(way), places: Semaphore::new(AT_ONCE), under: "", key: None }
    }

    /// `path`: with a `/` at the start and what is after the `?`. A WebSocket ends when `until` does.
    pub async fn pass(&self, r: Request<B>, path: &str, until: impl Future<Output = ()> + Send + 'static) -> Result<Response<Incoming>> {
        let (mut parts, body) = r.into_parts();
        let ours = upgrade(&parts.headers).then(|| parts.extensions.remove::<hyper::upgrade::OnUpgrade>()).flatten();
        let to: PathAndQuery = format!("{}{path}", self.under).parse().map_err(|_| Error::new("not_found", "There is nothing at this address."))?;
        let mut on = Request::new(body);
        *on.method_mut() = parts.method;
        *on.version_mut() = Version::HTTP_11;
        *on.uri_mut() = Uri::builder().scheme("http").authority("worker").path_and_query(to).build().map_err(Error::internal)?;
        clean(&mut parts.headers, ours.is_some());
        // A browser shows all cookies of this machine to every port of it. The rest is nobody's business.
        let cookies: Vec<_> = parts.headers.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(';')).map(str::trim).filter(|c| c.starts_with("vscode-")).collect();
        let cookies = cookies.join("; ");
        parts.headers.remove(header::COOKIE);
        if let Some(v) = HeaderValue::from_str(&cookies).ok().filter(|_| !cookies.is_empty()) {
            parts.headers.insert(header::COOKIE, v);
        }
        if let Some(key) = &self.key {
            parts.headers.insert(header::AUTHORIZATION, key.clone());
        }
        *on.headers_mut() = parts.headers;
        let place = self.places.acquire().await.map_err(Error::internal)?;
        let mut reply = self.client.request(on).await.map_err(|e| unreachable("the editor", format!("{e}: {:?}", std::error::Error::source(&e))))?;
        drop(place);
        let open = reply.status() == StatusCode::SWITCHING_PROTOCOLS;
        if let Some(ours) = ours.filter(|_| open) {
            let theirs = hyper::upgrade::on(&mut reply);
            tokio::spawn(async move {
                let both = async {
                    let (Ok(a), Ok(b)) = tokio::join!(ours, theirs) else { return };
                    let _ = copy_bidirectional(&mut TokioIo::new(a), &mut TokioIo::new(b)).await;
                };
                tokio::select! {
                    _ = both => {}
                    _ = until => {}
                }
            });
        } else if open {
            return Err(unreachable("the editor", "it opened a WebSocket that nobody asked for"));
        }
        clean(reply.headers_mut(), open);
        Ok(reply)
    }
}
fn upgrade(h: &HeaderMap) -> bool {
    h.get(header::UPGRADE).is_some_and(|v| v.as_bytes().eq_ignore_ascii_case(b"websocket"))
}
fn clean(h: &mut HeaderMap, open: bool) {
    // It can name more that must not go on.
    let named: Vec<HeaderName> = h.get_all(header::CONNECTION).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(',')).filter_map(|n| n.trim().parse().ok()).collect();
    for n in named.into_iter().filter(|n| n != header::UPGRADE).chain(NOT_PASSED.map(HeaderName::from_static)) {
        h.remove(n);
    }
    h.remove(header::CONNECTION);
    if open {
        h.insert(header::CONNECTION, HeaderValue::from_static("upgrade"));
    } else {
        h.remove(header::UPGRADE);
    }
}
