//! The HTTP routes of a plugin, for programs that expect a certain API.
use crate::{Error, Has, Plugin, Registrar, Result, Cx, capability, runtime::HttpHandler};
use bytes::{Bytes, BytesMut};
use futures_util::{Stream, StreamExt, stream::{self, BoxStream}};
use http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use serde::{Serialize, de::DeserializeOwned};
use std::future::Future;

pub type Body = BoxStream<'static, Result<Bytes>>;

/// A request with an API key or device key of the workspace, which was checked already.
pub struct HttpRequest {
    pub method: Method,
    /// Without the part that leads to the plugin, e.g. `/v1/models`.
    pub path: String,
    /// What follows the `?`.
    pub query: String,
    /// Without the key.
    pub headers: HeaderMap,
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

impl<P: Plugin + Has<capability::HttpPublic>> Registrar<P> {
    /// Serves an anonymous website selected by canonical Host. No cookie, API key or user is supplied.
    pub fn website<F, R>(&mut self, f: F)
    where
        F: Fn(Cx<P>, HttpRequest) -> R + Send + Sync + 'static,
        R: Future<Output = HttpReply> + Send + 'static,
    {
        self.offer.websites.push(HttpHandler { run: Box::new(move |context, request| Box::pin(f(Cx::new(context), request))) });
    }
}
