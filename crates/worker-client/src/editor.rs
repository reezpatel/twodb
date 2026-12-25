//! The editor of a worker for a web view: over one address, whatever happens to the connection.
use crate::{Connection, Passage, Place};
use futures_util::future::BoxFuture;
use http::{HeaderValue, Request, Response, header};
use hyper::body::{Body, Incoming};
use std::{sync::Arc, time::Duration};
use tokio::{sync::Mutex, time::Instant};
use twodb_contract::{Error, Result};
use worker_api::OpenEditor;

/// All requests of a page fail together, not one after the other.
const REST: Duration = Duration::from_secs(2);

/// Connects and signs in, see [`crate::open`].
pub type Connect = Box<dyn Fn() -> BoxFuture<'static, Result<(Connection, Place)>> + Send + Sync>;

/// Keeps a connection to the worker, as its editor can only be used by those who are connected.
pub struct Editor<B> {
    connect: Connect,
    now: Mutex<State<B>>,
}
struct State<B> {
    open: Option<(Connection, Arc<Passage<B>>)>,
    folder: String,
    failed: Option<(Instant, Error)>,
}
impl<B> Editor<B>
where
    B: Body + Send + Unpin + 'static,
    B::Data: Send,
    B::Error: Into<Box<dyn std::error::Error + Send + Sync>>,
{
    pub fn new(connect: Connect) -> Self {
        Editor { connect, now: Mutex::new(State { open: None, folder: String::new(), failed: None }) }
    }
    /// Starts the editor, if it does not run yet. Gives what comes after the address for this folder: `?folder=..`.
    pub async fn open(&self, folder: &str) -> Result<String> {
        let mut now = self.now.lock().await;
        now.folder = folder.into();
        self.start(&mut now).await
    }
    async fn start(&self, now: &mut State<B>) -> Result<String> {
        let q = OpenEditor { folder: now.folder.clone() };
        if let Some((c, _)) = now.open.as_mut().filter(|o| o.0.is_open())
            && let Ok(info) = c.ask(q.clone()).await
        {
            return Ok(info.query);
        }
        now.open = None;
        let (mut c, place) = (self.connect)().await?;
        let info = c.ask(q).await?;
        now.open = Some((c, Arc::new(Passage::editor(&place, &info.key)?)));
        now.failed = None;
        Ok(info.query)
    }
    async fn passage(&self) -> Result<Arc<Passage<B>>> {
        let mut now = self.now.lock().await;
        if let Some((c, p)) = &now.open
            && c.is_open()
        {
            return Ok(p.clone());
        }
        if let Some((_, e)) = now.failed.as_ref().filter(|f| f.0.elapsed() < REST) {
            return Err(e.clone());
        }
        if let Err(e) = self.start(&mut now).await {
            now.failed = Some((Instant::now(), e.clone()));
            return Err(e);
        }
        now.open.as_ref().map(|o| o.1.clone()).ok_or_else(|| Error::internal("no editor"))
    }
    /// `path` begins with `/`, and is at `base` for the web view, such as `/secret/`.
    pub async fn pass(&self, r: Request<B>, path: &str, base: &str, until: impl Future<Output = ()> + Send + 'static) -> Result<Response<Incoming>> {
        let mut reply = self.passage().await?.pass(r, path, until).await?;
        let h = reply.headers_mut();
        // It would ask for all of the address, where other editors are too.
        if h.contains_key("service-worker-allowed") {
            h.insert("service-worker-allowed", HeaderValue::from_str(base).map_err(Error::internal)?);
        }
        // Whoever knows the address can use the editor.
        h.insert(header::REFERRER_POLICY, HeaderValue::from_static("same-origin"));
        Ok(reply)
    }
}
