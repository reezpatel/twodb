//! What apps see: the sessions, their logs and what is being written right now. A slow app holds up nobody: if too much waits for it,
//! it goes on from the log.
use super::{kept::Kept, store::Store};
use std::{
    collections::{BTreeSet, HashMap, VecDeque},
    mem::take,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};
use tokio::sync::Notify;
use worker_api::*;

/// So many bytes may wait for one app.
const MOST: usize = 2_000_000;

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Default)]
pub struct View(Mutex<All>);
#[derive(Default)]
struct All {
    sessions: HashMap<String, Arc<Kept>>,
    jobs: HashMap<String, u32>,
    /// Of each session, what is not in the log yet.
    live: HashMap<String, Vec<Live>>,
    ids: u64,
    viewers: HashMap<u64, Viewer>,
    watchers: HashMap<u64, Watcher>,
}
#[derive(Clone)]
struct Live {
    of: String,
    thinking: bool,
    text: String,
}
struct Viewer {
    session: String,
    queue: VecDeque<OpenPiece>,
    size: usize,
    /// It reads from the log. Nothing is put into its queue.
    behind: bool,
    gone: bool,
    wake: Arc<Notify>,
}
struct Watcher {
    changed: BTreeSet<String>,
    wake: Arc<Notify>,
}
impl Viewer {
    fn push(&mut self, p: OpenPiece) {
        if self.behind {
            return;
        }
        let size = weight(&p);
        if self.size + size > MOST && !self.queue.is_empty() {
            self.behind = true;
            self.queue.clear();
            self.size = 0;
        } else {
            self.size += size;
            // Many small pieces of the same text.
            match (self.queue.back_mut(), p) {
                (Some(OpenPiece::Live { of, thinking, text }), OpenPiece::Live { of: o, thinking: t, text: more }) if *of == o && *thinking == t => text.push_str(&more),
                (_, p) => self.queue.push_back(p),
            }
        }
        self.wake.notify_one();
    }
}
fn weight(p: &OpenPiece) -> usize {
    100 + match p {
        OpenPiece::Log { entries, .. } => serde_json::to_vec(entries).map_or(0, |v| v.len()),
        OpenPiece::Live { text, .. } => text.len(),
        OpenPiece::Void { of } => of.iter().map(String::len).sum(),
        OpenPiece::Ready => 0,
    }
}
/// The entry takes the place of what was shown live for this.
fn replaces(i: &LogItem) -> Option<&str> {
    match i {
        LogItem::Text { of, .. } | LogItem::Thinking { of, .. } => Some(of),
        LogItem::Tool(t) => Some(&t.call),
        _ => None,
    }
}

impl View {
    pub fn fill(&self, all: Vec<Kept>) {
        lock(&self.0).sessions = all.into_iter().map(|k| (k.id.clone(), Arc::new(k))).collect();
    }
    pub fn kept(&self, id: &str) -> Option<Arc<Kept>> {
        lock(&self.0).sessions.get(id).cloned()
    }
    pub fn all(&self) -> Vec<Arc<Kept>> {
        lock(&self.0).sessions.values().cloned().collect()
    }
    /// The last used one first.
    pub fn list(&self, archived: bool) -> Vec<SessionInfo> {
        let a = lock(&self.0);
        let mut all: Vec<_> = a.sessions.values().filter(|k| archived || !k.archived).map(|k| a.info(k)).collect();
        all.sort_by(|a, b| (b.used, &b.id).cmp(&(a.used, &a.id)));
        all
    }
    pub fn info(&self, id: &str) -> Option<SessionInfo> {
        let a = lock(&self.0);
        a.sessions.get(id).map(|k| a.info(k))
    }
    pub fn set_jobs(&self, id: &str, n: u32) {
        let mut a = lock(&self.0);
        let old = if n == 0 { a.jobs.remove(id) } else { a.jobs.insert(id.into(), n) };
        if old.unwrap_or(0) != n {
            a.news([id]);
        }
    }

    /// After it was saved.
    pub fn publish(&self, sessions: HashMap<String, Option<Kept>>, log: Vec<(String, LogEntry)>) {
        let mut a = lock(&self.0);
        let a = &mut *a;
        a.news(sessions.keys().map(String::as_str));
        for (id, k) in sessions {
            match k {
                Some(k) => drop(a.sessions.insert(id, Arc::new(k))),
                None => {
                    a.sessions.remove(&id);
                    a.live.remove(&id);
                    a.jobs.remove(&id);
                    for v in a.viewers.values_mut().filter(|v| v.session == id) {
                        v.gone = true;
                        v.wake.notify_one();
                    }
                }
            }
        }
        for (id, e) in log {
            if let (Some(of), Some(live)) = (replaces(&e.item), a.live.get_mut(&id)) {
                live.retain(|l| l.of != of);
            }
            for v in a.viewers.values_mut().filter(|v| v.session == id) {
                v.push(OpenPiece::Log { first: e.n, entries: vec![e.clone()] });
            }
        }
    }
    pub fn live(&self, id: &str, of: &str, thinking: bool, text: &str) {
        if text.is_empty() {
            return;
        }
        let mut a = lock(&self.0);
        let live = a.live.entry(id.into()).or_default();
        match live.iter_mut().find(|l| l.of == of) {
            Some(l) => l.text.push_str(text),
            None => live.push(Live { of: of.into(), thinking, text: text.into() }),
        }
        for v in a.viewers.values_mut().filter(|v| v.session == id) {
            v.push(OpenPiece::Live { of: of.into(), thinking, text: text.into() });
        }
    }
    pub fn void(&self, id: &str, of: &[String]) {
        let mut a = lock(&self.0);
        let Some(live) = a.live.get_mut(id) else { return };
        let of: Vec<String> = live.extract_if(.., |l| of.contains(&l.of)).map(|l| l.of).collect();
        if !of.is_empty() {
            a.viewers.values_mut().filter(|v| v.session == id).for_each(|v| v.push(OpenPiece::Void { of: of.clone() }));
        }
    }
    /// Nothing is written any more.
    pub fn void_all(&self, id: &str) {
        let of: Vec<_> = lock(&self.0).live.get(id).into_iter().flatten().map(|l| l.of.clone()).collect();
        self.void(id, &of);
    }
}
impl All {
    fn info(&self, k: &Kept) -> SessionInfo {
        k.info(self.jobs.get(&k.id).copied().unwrap_or(0))
    }
    fn news<'a>(&mut self, ids: impl IntoIterator<Item = &'a str> + Clone) {
        for w in self.watchers.values_mut() {
            w.changed.extend(ids.clone().into_iter().map(str::to_owned));
            w.wake.notify_one();
        }
    }
    fn id(&mut self) -> u64 {
        self.ids += 1;
        self.ids
    }
}

/// All sessions, then each that changes.
pub struct Watch {
    view: Arc<View>,
    id: u64,
    begun: bool,
    wake: Arc<Notify>,
}
impl Watch {
    pub(super) fn new(view: Arc<View>) -> Self {
        let wake = Arc::<Notify>::default();
        let mut a = lock(&view.0);
        let id = a.id();
        a.watchers.insert(id, Watcher { changed: BTreeSet::new(), wake: wake.clone() });
        drop(a);
        Watch { view, id, begun: false, wake }
    }
    /// Can be dropped at any time without losing something.
    pub async fn next(&mut self) -> Option<SessionNews> {
        if !self.begun {
            self.begun = true;
            return Some(SessionNews::All { sessions: self.view.list(false) });
        }
        loop {
            {
                let mut a = lock(&self.view.0);
                if let Some(id) = a.watchers.get_mut(&self.id)?.changed.pop_first() {
                    return Some(match a.sessions.get(&id) {
                        Some(k) => SessionNews::Changed { session: a.info(k) },
                        None => SessionNews::Deleted { id },
                    });
                }
            }
            self.wake.notified().await;
        }
    }
}
impl Drop for Watch {
    fn drop(&mut self) {
        lock(&self.view.0).watchers.remove(&self.id);
    }
}

/// What one app sees of a session.
pub struct Opened {
    view: Arc<View>,
    store: Store,
    id: u64,
    session: String,
    /// The last entry that it got.
    n: u64,
    ready: bool,
    /// What it was shown live and is not in the log yet.
    shown: BTreeSet<String>,
    out: VecDeque<OpenPiece>,
    wake: Arc<Notify>,
}
impl Opened {
    pub(super) fn new(view: Arc<View>, store: Store, q: &OpenSession) -> Option<Self> {
        let wake = Arc::<Notify>::default();
        let mut a = lock(&view.0);
        let last = a.sessions.get(&q.session)?.last;
        // More than there is: from another life of this session.
        let after = if q.after > last { 0 } else { q.after };
        let n = q.most.map_or(after, |m| after.max(last.saturating_sub(m.into())));
        let id = a.id();
        let v = Viewer { session: q.session.clone(), queue: VecDeque::new(), size: 0, behind: true, gone: false, wake: wake.clone() };
        a.viewers.insert(id, v);
        drop(a);
        Some(Opened { view, store, id, session: q.session.clone(), n, ready: false, shown: BTreeSet::new(), out: VecDeque::new(), wake })
    }
    /// `None`: the session was deleted. Can be dropped at any time without losing something.
    pub async fn next(&mut self) -> Option<Result<OpenPiece, WorkerError>> {
        loop {
            if let Some(p) = self.out.pop_front() {
                return Some(Ok(p));
            }
            let behind = {
                let view = self.view.clone();
                let mut a = lock(&view.0);
                let v = a.viewers.get_mut(&self.id).filter(|v| !v.gone)?;
                if !v.behind {
                    v.size = 0;
                    let news = take(&mut v.queue);
                    news.into_iter().for_each(|p| self.take(p));
                }
                v.behind
            };
            if behind {
                let entries = match self.store.entries(&self.session, self.n).await {
                    Ok(e) => e,
                    Err(e) => return Some(Err(e)),
                };
                if let (Some(first), Some(last)) = (entries.first().map(|e| e.n), entries.last().map(|e| e.n)) {
                    self.n = last;
                    entries.iter().filter_map(|e| replaces(&e.item)).for_each(|of| _ = self.shown.remove(of));
                    return Some(Ok(OpenPiece::Log { first, entries }));
                }
                self.caught_up()?;
            } else if self.out.is_empty() {
                self.wake.notified().await;
            }
        }
    }
    fn take(&mut self, p: OpenPiece) {
        match p {
            OpenPiece::Log { mut entries, .. } => {
                entries.retain(|e| e.n > self.n);
                let Some(last) = entries.last().map(|e| e.n) else { return };
                self.n = last;
                entries.iter().filter_map(|e| replaces(&e.item)).for_each(|of| _ = self.shown.remove(of));
                match self.out.back_mut() {
                    Some(OpenPiece::Log { entries: before, .. }) => before.extend(entries),
                    _ => self.out.push_back(OpenPiece::Log { first: entries[0].n, entries }),
                }
            }
            OpenPiece::Live { ref of, .. } => {
                self.shown.insert(of.clone());
                self.out.push_back(p);
            }
            OpenPiece::Void { ref of } => {
                of.iter().for_each(|o| _ = self.shown.remove(o));
                self.out.push_back(p);
            }
            OpenPiece::Ready => self.out.push_back(p),
        }
    }
    /// Goes on live, if nothing was saved since the log was read.
    fn caught_up(&mut self) -> Option<()> {
        let mut a = lock(&self.view.0);
        let a = &mut *a;
        if a.sessions.get(&self.session)?.last > self.n {
            return Some(());
        }
        a.viewers.get_mut(&self.id)?.behind = false;
        // Some pieces may have been missed, so all of it comes again.
        let old: Vec<String> = take(&mut self.shown).into_iter().collect();
        if !old.is_empty() {
            self.out.push_back(OpenPiece::Void { of: old });
        }
        if !self.ready {
            self.ready = true;
            self.out.push_back(OpenPiece::Ready);
        }
        for l in a.live.get(&self.session).into_iter().flatten().cloned() {
            self.shown.insert(l.of.clone());
            self.out.push_back(OpenPiece::Live { of: l.of, thinking: l.thinking, text: l.text });
        }
        Some(())
    }
}
impl Drop for Opened {
    fn drop(&mut self) {
        lock(&self.view.0).viewers.remove(&self.id);
    }
}
