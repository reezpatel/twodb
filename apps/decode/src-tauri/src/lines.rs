//! Open connections to workers. The screens name them; messages are passed on as they are.
use crate::state::lock;
use decode_client::{Connection, Sender};
use std::{collections::HashMap, sync::{Arc, Mutex}};
use tauri::{async_runtime::spawn, ipc::Channel};
use tokio::sync::oneshot;

#[derive(Clone, Default)]
pub struct Lines(Arc<Mutex<HashMap<String, (Sender, oneshot::Sender<()>)>>>);

impl Lines {
    /// `null` on the channel is the end.
    pub fn add(&self, id: String, mut c: Connection, tell: Channel<Option<String>>) {
        let (stop, mut stopped) = oneshot::channel();
        lock(&self.0).insert(id.clone(), (c.sender(), stop));
        let all = self.clone();
        spawn(async move {
            loop {
                let m = tokio::select! { m = c.next() => m, _ = &mut stopped => None };
                let over = m.is_none();
                // The window may be gone.
                if tell.send(m).is_err() || over {
                    break;
                }
            }
            all.close(&id);
        });
    }
    pub async fn send(&self, id: &str, messages: Vec<String>) {
        let Some(to) = lock(&self.0).get(id).map(|l| l.0.clone()) else { return };
        for m in messages {
            if !to.send(m).await {
                return;
            }
        }
    }
    pub fn close(&self, id: &str) {
        lock(&self.0).remove(id);
    }
    /// Those of a page that was loaded again.
    pub fn close_all(&self) {
        lock(&self.0).clear();
    }
}
