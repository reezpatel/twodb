//! What is only in memory: who waits for a change, and which workers are connected. There is one server.
use decode_api::WorkerRow;
use dispatch_api::Load;
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex, MutexGuard, PoisonError},
};
use tokio::sync::watch;
use twodb_sdk::prelude::*;

/// A job or a worker of a workspace.
type Place = (WorkspaceId, String);
#[derive(Default)]
struct All {
    bells: HashMap<Place, watch::Sender<()>>,
    /// The number of the connection.
    workers: HashMap<Place, u64>,
    /// It may come before the connection is known here.
    loads: HashMap<Place, Load>,
    last: u64,
}
static ALL: LazyLock<Mutex<All>> = LazyLock::new(Mutex::default);
fn all() -> MutexGuard<'static, All> {
    ALL.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Rings after each change of it, also one that came between two looks.
pub fn bell(workspace: WorkspaceId, what: impl ToString) -> watch::Receiver<()> {
    let mut a = all();
    // Those that nobody listens to any more.
    a.bells.retain(|_, b| b.receiver_count() > 0);
    a.bells.entry((workspace, what.to_string())).or_insert_with(|| watch::Sender::new(())).subscribe()
}
/// Only after the change is saved.
pub fn ring(workspace: WorkspaceId, what: impl ToString) {
    if let Some(b) = all().bells.get(&(workspace, what.to_string())) {
        b.send_replace(());
    }
}

/// As long as it exists, the worker is online.
pub struct Online {
    place: Place,
    number: u64,
}
impl Online {
    /// Takes the place of an older connection, which may be broken without knowing it.
    pub fn new(workspace: WorkspaceId, worker: Id<WorkerRow>) -> Online {
        let place = (workspace, worker.to_string());
        let mut a = all();
        a.last += 1;
        let number = a.last;
        a.workers.insert(place.clone(), number);
        drop(a);
        ring(workspace, worker);
        Online { place, number }
    }
    pub fn is_newest(&self) -> bool {
        all().workers.get(&self.place) == Some(&self.number)
    }
}
impl Drop for Online {
    fn drop(&mut self) {
        let mut a = all();
        if a.workers.get(&self.place) == Some(&self.number) {
            a.workers.remove(&self.place);
            a.loads.remove(&self.place);
        }
    }
}
/// `None`: it is not connected.
pub fn online(workspace: WorkspaceId, worker: Id<WorkerRow>) -> Option<Option<Load>> {
    let (a, place) = (all(), (workspace, worker.to_string()));
    a.workers.contains_key(&place).then(|| a.loads.get(&place).cloned())
}
pub fn set_load(workspace: WorkspaceId, worker: Id<WorkerRow>, load: Load) {
    all().loads.insert((workspace, worker.to_string()), load);
}
