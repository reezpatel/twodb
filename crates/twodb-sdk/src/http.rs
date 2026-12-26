//! The HTTP routes of a plugin, for programs that expect a certain API.
use crate::{Cx, Error, Has, Plugin, Registrar, Result, capability, runtime::HttpHandler};
use bytes::{Bytes, BytesMut};
use futures_util::{
    Stream, StreamExt,
    stream::{self, BoxStream},
};
use http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use serde::{Serialize, de::DeserializeOwned};
use std::future::Future;

pub type Body = BoxStream<'static, Result<Bytes>>;

/// A credential established by the server edge for an anonymous browser request.
/// It is deliberately separate from headers and the query so it cannot appear in access logs.
#[derive(Clone)]
pub enum BrowserCredential {
    Public { workspace: crate::WorkspaceId, link_id: String, secret: String },
}
impl std::fmt::Debug for BrowserCredential {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Public { workspace, link_id, .. } => {
                f.debug_struct("Public").field("workspace", workspace).field("link_id", link_id).field("secret", &"[redacted]").finish()
            }
        }
    }
}

/// A request with an API key or device key of the workspace, which was checked already.
pub struct HttpRequest {
    pub method: Method,
    /// Without the part that leads to the plugin, e.g. `/v1/models`.
    pub path: String,
    /// What follows the `?`.
    pub query: String,
    /// Without the key.
    pub headers: HeaderMap,
    /// An anonymous grant checked at the edge. Never put its secret in `query` or `headers`.
    pub browser_credential: Option<BrowserCredential>,
    pub body: Body,
}
impl HttpRequest {
    /// The whole body, if it has at most `most` bytes.
    pub async fn bytes(mut self, most: usize) -> Result<Bytes> {
        let mut all = BytesMut::new();
        while let Some(piece) = self.body.next().await {
            let piece = piece?;
            if all.len() + piece.len() > most {
                return Err(Error::new("body.too_large", format!("Send at most {} MB.", most >> 20)));
            }
            all.extend_from_slice(&piece);
        }
        Ok(all.freeze())
    }
    pub async fn json<T: DeserializeOwned>(self, most: usize) -> Result<T> {
        serde_json::from_slice(&self.bytes(most).await?).map_err(|e| Error::new("invalid_json", e.to_string()))
    }
}

pub struct HttpReply {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: Body,
}
impl HttpReply {
    pub fn new(status: StatusCode, kind: &str, body: impl Into<Bytes>) -> Self {
        let body = body.into();
        Self::stream(status, kind, stream::once(async { Ok(body) }))
    }
    pub fn json(status: StatusCode, v: &impl Serialize) -> Self {
        match serde_json::to_vec(v) {
            Ok(v) => Self::new(status, "application/json", v),
            Err(_) => Self::new(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", "The reply cannot be written."),
        }
    }
    /// Sends the pieces as they come. It is dropped when the caller goes away. An error cuts it off.
    pub fn stream(status: StatusCode, kind: &str, body: impl Stream<Item = Result<Bytes>> + Send + 'static) -> Self {
        let kind = HeaderValue::from_str(kind).unwrap_or(HeaderValue::from_static("application/octet-stream"));
        let headers = [(header::CONTENT_TYPE, kind), (header::CACHE_CONTROL, HeaderValue::from_static("no-store"))];
        HttpReply { status, headers: headers.into_iter().collect(), body: body.boxed() }
    }
}

impl<P: Plugin + Has<capability::HttpApi>> Registrar<P> {
    /// Answers all requests below `/api/x/<plugin>/`. They need a key of the workspace. Use it only for
    /// programs that expect a certain API; everybody else calls methods. There is no time limit.
    pub fn http_api<F, R>(&mut self, f: F)
    where
        F: Fn(Cx<P>, HttpRequest) -> R + Send + Sync + 'static,
        R: Future<Output = HttpReply> + Send + 'static,
    {
        self.offer.http.push(HttpHandler { run: Box::new(move |context, request| Box::pin(f(Cx::new(context), request))) });
    }
}

impl<P: Plugin + Has<capability::HttpInbound>> Registrar<P> {
    /// Answers requests of other services at `/api/hooks/<plugin>/<workspace>/..`. **Nobody has signed in**, so there is no
    /// user, and everything in the request can be made up: the plugin has to know a secret part of the path or a
    /// signature. `path` begins after the workspace. Cookies and `Authorization` are not passed on.
    ///
    /// For everything that is not right, answer `404` without a reason. Such answers use up the limit of the sender. There
    /// are 30 seconds, so save it and do the work in a job.
    pub fn webhook<F, R>(&mut self, f: F)
    where
        F: Fn(Cx<P>, HttpRequest) -> R + Send + Sync + 'static,
        R: Future<Output = HttpReply> + Send + 'static,
    {
        self.offer.webhooks.push(HttpHandler { run: Box::new(move |context, request| Box::pin(f(Cx::new(context), request))) });
    }
}

impl<P: Plugin + Has<capability::HttpPublic>> Registrar<P> {
    /// Serves anonymous websites selected by canonical Host. The handler must resolve its own host
    /// claims and workspace; no cookie, API key, user, or space selection is supplied.
    pub fn website<F, R>(&mut self, f: F)
    where
        F: Fn(Cx<P>, HttpRequest) -> R + Send + Sync + 'static,
        R: Future<Output = HttpReply> + Send + 'static,
    {
        self.offer.websites.push(HttpHandler { run: Box::new(move |context, request| Box::pin(f(Cx::new(context), request))) });
    }
}

impl<P: Plugin + Has<capability::HttpBrowser>> Registrar<P> {
    /// Streams browser files below `/api/b/<plugin>/`. The server checks the TwoDB origin and hub cookie;
    /// a public request instead carries a plugin-issued, narrowly scoped public ticket and no user identity.
    /// The handler must validate the requested operation/ticket itself. There is no default body limit beyond
    /// the ticket's announced byte limit, so handlers must count streamed bytes.
    pub fn http_browser<F, R>(&mut self, f: F)
    where
        F: Fn(Cx<P>, HttpRequest) -> R + Send + Sync + 'static,
        R: Future<Output = HttpReply> + Send + 'static,
    {
        self.offer.http_browser.push(HttpHandler { run: Box::new(move |context, request| Box::pin(f(Cx::new(context), request))) });
    }
}
