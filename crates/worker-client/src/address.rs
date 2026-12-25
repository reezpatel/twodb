//! An address on this machine for the editor of one worker. A web view neither accepts the certificate of a worker nor sends keys.
use crate::Editor;
use http::{Request, Response, StatusCode, header};
use http_body_util::{Either, Full};
use hyper::{
    body::{Bytes, Incoming},
    service::service_fn,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::{convert::Infallible, sync::Arc, time::Duration};
use subtle::ConstantTimeEq;
use tokio::{net::TcpListener, time::sleep};
use tokio_util::sync::CancellationToken;
use twodb_contract::{Error, Result};

/// A port of its own, so the page of one worker is a stranger to that of another. Whoever knows the address can use the editor. It
/// ends when this is dropped.
pub struct EditorAddress {
    editor: Arc<Editor<Incoming>>,
    base: String,
    end: CancellationToken,
}
impl Drop for EditorAddress {
    fn drop(&mut self) {
        self.end.cancel();
    }
}
/// A part of an address that nobody can guess.
pub fn secret() -> Result<String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(Error::internal)?;
    Ok(bytes.map(|b| format!("{b:02x}")).concat())
}
/// What is after `/<secret>` in this path, with what is after the `?`.
pub fn after_secret<'a>(path: &'a str, secret: &str) -> Option<&'a str> {
    let (first, _) = path.strip_prefix('/')?.split_once('/')?;
    bool::from(first.as_bytes().ct_eq(secret.as_bytes())).then(|| &path[first.len() + 1..])
}

impl EditorAddress {
    pub async fn start(editor: Editor<Incoming>) -> Result<EditorAddress> {
        let listener = TcpListener::bind("127.0.0.1:0").await.map_err(Error::internal)?;
        let port = listener.local_addr().map_err(Error::internal)?.port();
        let (editor, secret, end) = (Arc::new(editor), secret()?, CancellationToken::new());
        let base = format!("http://127.0.0.1:{port}/{secret}/");
        tokio::spawn(accept(listener, editor.clone(), secret.into(), end.clone()));
        Ok(EditorAddress { editor, base, end })
    }
    /// The address of the editor with this folder.
    pub async fn open(&self, folder: &str) -> Result<String> {
        Ok(format!("{}{}", self.base, self.editor.open(folder).await?))
    }
}

async fn accept(listener: TcpListener, editor: Arc<Editor<Incoming>>, secret: Arc<str>, end: CancellationToken) {
    loop {
        let c = tokio::select! {
            c = listener.accept() => c,
            _ = end.cancelled() => return,
        };
        let Ok((c, _)) = c else {
            sleep(Duration::from_millis(200)).await;
            continue;
        };
        let _ = c.set_nodelay(true);
        let (editor, secret, end) = (editor.clone(), secret.clone(), end.clone());
        tokio::spawn(async move {
            let until = end.clone();
            let answer = service_fn(move |r| {
                let (editor, secret, end) = (editor.clone(), secret.clone(), end.clone());
                async move { Ok::<_, Infallible>(answer(&editor, &secret, r, end).await) }
            });
            let mut http = hyper::server::conn::http1::Builder::new();
            http.timer(TokioTimer::new());
            tokio::select! {
                _ = http.serve_connection(TokioIo::new(c), answer).with_upgrades() => {}
                _ = until.cancelled() => {}
            }
        });
    }
}
type Reply = Response<Either<Incoming, Full<Bytes>>>;
async fn answer(editor: &Editor<Incoming>, secret: &str, r: Request<Incoming>, end: CancellationToken) -> Reply {
    let say = |status, text: String| {
        let mut r = Response::new(Either::Right(Full::from(text)));
        *r.status_mut() = status;
        r.headers_mut().insert(header::CONTENT_TYPE, http::HeaderValue::from_static("text/plain; charset=utf-8"));
        r
    };
    let path = r.uri().path_and_query().map(|p| p.as_str().to_owned()).unwrap_or_default();
    let Some(path) = after_secret(&path, secret) else { return say(StatusCode::NOT_FOUND, "There is nothing at this address.".into()) };
    match editor.pass(r, path, &format!("/{secret}/"), end.cancelled_owned()).await {
        Ok(r) => r.map(Either::Left),
        Err(e) => say(StatusCode::BAD_GATEWAY, e.message.into_owned()),
    }
}

#[cfg(test)]
#[test]
fn only_with_the_secret() {
    assert_eq!(after_secret("/abc/x/y?z=/abc/", "abc"), Some("/x/y?z=/abc/"));
    assert_eq!(after_secret("/abc/?folder=/x", "abc"), Some("/?folder=/x"));
    for wrong in ["", "/", "/abc", "/abd/x", "/ab/c", "//abc/x", "abc/x", "/abc?x/"] {
        assert_eq!(after_secret(wrong, "abc"), None, "{wrong}");
    }
}
