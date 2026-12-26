//! What Kotlin waits for. Each ends with `stop`, or when Kotlin forgets it.
use crate::{Result, runtime::run};
use serde_json::Value as Json;
use std::sync::Arc;
use tokio::sync::{Mutex, watch};
use twodb_client::{Pieces, State, Watch};
use twodb_contract::Error;

/// A thing that is asked again and again, until it is stopped.
struct Following<T> {
    from: Arc<Mutex<Option<T>>>,
    open: watch::Sender<bool>,
}
impl<T> Following<T> {
    fn new(from: T) -> Self {
        Following { from: Arc::new(Mutex::new(Some(from))), open: watch::Sender::new(true) }
    }
    fn close(&self) {
        self.open.send_replace(false);
        // Whoever waits lets go of it, and forgets it then.
        if let Ok(mut from) = self.from.try_lock() {
            from.take();
        }
    }
}
macro_rules! next {
    ($me:ident, $from:ident => $next:expr) => {{
        let (all, mut open) = ($me.0.from.clone(), $me.0.open.subscribe());
        run(async move {
            let mut all = all.lock().await;
            let Some($from) = all.as_mut() else { return Ok(None) };
            let next = tokio::select! {
                biased;
                _ = open.wait_for(|open| !open) => None,
                n = $next => n,
            };
            if next.is_none() {
                all.take();
            }
            next.transpose()
        })
        .await
    }};
}

/// Pieces of a stream from the server.
#[derive(uniffi::Object)]
pub struct LiveStream(Following<Pieces<Json>>);
impl LiveStream {
    pub(crate) fn new(p: Pieces<Json>) -> Self {
        LiveStream(Following::new(p))
    }
}
#[uniffi::export]
impl LiveStream {
    /// The next one, as JSON. Nothing at the end. An error if the connection broke.
    pub async fn next(&self) -> Result<Option<String>> {
        next!(self, from => async { from.next().await.map(|p| Ok(p?.to_string())) })
    }
    /// Ends the connection to the server at once.
    pub fn stop(&self) {
        self.0.close();
    }
}

#[derive(uniffi::Object)]
pub struct TableWatch(Following<Watch>);
impl TableWatch {
    pub(crate) fn new(w: Watch) -> Self {
        TableWatch(Following::new(w))
    }
}
#[uniffi::export]
impl TableWatch {
    /// Which tables have changed. What changes while nobody waits is collected. Nothing once the workspace is gone.
    pub async fn next(&self) -> Result<Option<Vec<String>>> {
        next!(self, from => async { from.next().await.map(|t| Ok(t.into_iter().collect())) })
    }
    pub fn stop(&self) {
        self.0.close();
    }
}

#[derive(uniffi::Object)]
pub struct StateWatch(Following<watch::Receiver<State>>);
impl StateWatch {
    pub(crate) fn new(mut s: watch::Receiver<State>) -> Self {
        // The first answer is what is now.
        s.mark_changed();
        StateWatch(Following::new(s))
    }
}
#[uniffi::export]
impl StateWatch {
    /// The first time at once, then when it is another one. JSON, as `PhoneWorkspace.state`.
    pub async fn next(&self) -> Result<Option<String>> {
        next!(self, from => async {
            from.changed().await.ok()?;
            let state = from.borrow_and_update().clone();
            Some(serde_json::to_string(&state).map_err(|e| Error::internal(e).into()))
        })
    }
    pub fn stop(&self) {
        self.0.close();
    }
}
