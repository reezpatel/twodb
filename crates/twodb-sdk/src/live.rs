//! Tells apps that are open now what happened. Nothing of this is saved.
use crate::{Cx, Has, PluginInfo, Result, Tx, UserId, WorkspaceId, capability, runtime::News};
use std::{
    any::Any,
    collections::{BTreeSet, HashMap},
    marker::PhantomData,
    sync::{
        Arc, Mutex, MutexGuard, PoisonError, Weak,
        atomic::{AtomicBool, Ordering::SeqCst},
    },
};
use tokio::sync::mpsc;

/// So much waits for a slow listener. What comes then is left out.
const WAITING: usize = 256;

type Anything = Arc<dyn Any + Send + Sync>;
type Place = (WorkspaceId, &'static str);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

struct Ear {
    number: u64,
    user: UserId,
    to: mpsc::Sender<Anything>,
    missed: Arc<AtomicBool>,
}
#[derive(Default)]
struct Ears {
    last: u64,
    by_place: HashMap<Place, Vec<Ear>>,
}
/// Everybody who listens, in all workspaces. The kernel has one.
#[derive(Clone, Default)]
pub struct Live(Arc<Mutex<Ears>>);

impl Live {
    /// Never waits.
    pub fn tell(&self, workspace: WorkspaceId, n: &News) {
        for e in lock(&self.0).by_place.get(&(workspace, n.plugin)).into_iter().flatten().filter(|e| n.to.contains(&e.user)) {
            if let Err(mpsc::error::TrySendError::Full(_)) = e.to.try_send(n.what.clone()) {
                e.missed.store(true, SeqCst);
            }
        }
    }
    fn listen<T>(&self, place: Place, user: UserId) -> Listener<T> {
        let (to, from) = mpsc::channel(WAITING);
        let missed = Arc::new(AtomicBool::new(false));
        let mut ears = lock(&self.0);
        ears.last += 1;
        let number = ears.last;
        ears.by_place.entry(place).or_default().push(Ear { number, user, to, missed: missed.clone() });
        Listener { from, missed, left: Leave { all: Arc::downgrade(&self.0), place, number }, what: PhantomData }
    }
    fn users(&self, place: &Place) -> BTreeSet<UserId> {
        lock(&self.0).by_place.get(place).into_iter().flatten().map(|e| e.user).collect()
    }
}

struct Leave {
    all: Weak<Mutex<Ears>>,
    place: Place,
    number: u64,
}
impl Drop for Leave {
    fn drop(&mut self) {
        let Some(all) = self.all.upgrade() else { return };
        let mut all = lock(&all);
        if let Some(ears) = all.by_place.get_mut(&self.place) {
            ears.retain(|e| e.number != self.number);
            if ears.is_empty() {
                all.by_place.remove(&self.place);
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Heard<T> {
    News(T),
    /// This listener was too slow, and something was left out. Load everything again.
    Missed,
}

/// What a user is told, see [`Cx::listen`]. It ends when this is dropped.
pub struct Listener<T> {
    from: mpsc::Receiver<Anything>,
    missed: Arc<AtomicBool>,
    left: Leave,
    what: PhantomData<fn() -> T>,
}
impl<T: Clone + Send + Sync + 'static> Listener<T> {
    /// Waits for the next one. It can be used in `tokio::select!`: nothing gets lost if another branch is faster.
    pub async fn next(&mut self) -> Heard<T> {
        loop {
            // Only set while the queue is full, so nobody waits below when it happens.
            if self.missed.swap(false, SeqCst) {
                return Heard::Missed;
            }
            match self.from.recv().await {
                Some(what) => {
                    if let Some(what) = what.downcast_ref::<T>() {
                        return Heard::News(what.clone());
                    }
                }
                // Only if the kernel is gone.
                None => {
                    let _ = &self.left;
                    return std::future::pending().await;
                }
            }
        }
    }
}

fn news<P: PluginInfo>(to: impl IntoIterator<Item = UserId>, what: impl Send + Sync + 'static) -> News {
    News { plugin: P::MANIFEST.id, to: to.into_iter().collect(), what: Arc::new(what) }
}

impl<P: PluginInfo> Tx<'_, P> {
    /// Tells these users once the change is saved, wherever they [listen](Cx::listen) in this workspace. Also in
    /// `on_change`, for changes of an app that was offline.
    ///
    /// The plugin chooses who hears it, so only name users who may know. If one edit of several is undone, its news can
    /// come anyway: say what to load again, not what is in it.
    pub fn tell<T: Clone + Send + Sync + 'static>(&self, to: impl IntoIterator<Item = UserId>, what: T)
    where
        P: Has<capability::Realtime>,
    {
        lock(&self.raw.context.news).push(news::<P>(to, what));
    }
}

impl<P: PluginInfo> Cx<P> {
    /// Tells these users now. For what is not saved, such as "is typing". In a transaction use [`Tx::tell`].
    pub fn tell<T: Clone + Send + Sync + 'static>(&self, to: impl IntoIterator<Item = UserId>, what: T)
    where
        P: Has<capability::Realtime>,
    {
        self.context.host.live().tell(self.context.scope.workspace, &news::<P>(to, what));
    }
    /// Everything of the type `T` that this plugin tells the user of this call from now on, in this workspace. For methods with
    /// `stream`. First listen, then read what there is, so nothing in between is missed.
    pub fn listen<T: Clone + Send + Sync + 'static>(&self) -> Result<Listener<T>>
    where
        P: Has<capability::Realtime>,
    {
        Ok(self.context.host.live().listen((self.context.scope.workspace, P::MANIFEST.id), self.user()?))
    }
    /// Who listens to this plugin at the moment, in this workspace.
    pub fn listening(&self) -> BTreeSet<UserId>
    where
        P: Has<capability::Realtime>,
    {
        self.context.host.live().users(&(self.context.scope.workspace, P::MANIFEST.id))
    }
}
