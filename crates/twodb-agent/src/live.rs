//! What is only in memory: the reply that is being written, who listens, and which chat is worked on. There is one server.
use agent_api::{Chat, OpenPiece};
use std::{
    collections::HashMap,
    sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError, Weak},
};
use tokio::sync::broadcast;
use twodb_sdk::{Id, UserId, WorkspaceId};

/// Who is slower than this gets all of the reply again.
const WAITING: usize = 512;

#[derive(Debug, Clone)]
pub enum News {
    Piece(OpenPiece),
    /// There is more in the tables.
    Saved,
}
pub struct Room {
    now: Mutex<Vec<(String, bool, String)>>,
    news: broadcast::Sender<News>,
    /// Held as long as an agent works on it, also if the job was given up meanwhile.
    pub work: Arc<tokio::sync::Mutex<()>>,
}
static ROOMS: LazyLock<Mutex<HashMap<(WorkspaceId, String), Weak<Room>>>> = LazyLock::new(Mutex::default);
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn at(workspace: WorkspaceId, name: String) -> Arc<Room> {
    let mut all = lock(&ROOMS);
    if let Some(r) = all.get(&(workspace, name.clone())).and_then(Weak::upgrade) {
        return r;
    }
    all.retain(|_, r| r.strong_count() > 0);
    let r = Arc::new(Room { now: Mutex::default(), news: broadcast::Sender::new(WAITING), work: Arc::default() });
    all.insert((workspace, name), Arc::downgrade(&r));
    r
}
/// As long as somebody has it, it is the same one. Ids are never the same in two plugins.
pub fn chat(workspace: WorkspaceId, chat: Id<Chat>) -> Arc<Room> {
    at(workspace, chat.to_string())
}
/// The list of chats of a user in a plugin.
pub fn list(workspace: WorkspaceId, plugin: &str, user: UserId) -> Arc<Room> {
    at(workspace, format!("{plugin}/{user}"))
}

impl Room {
    pub fn saved(&self) {
        let _ = self.news.send(News::Saved);
    }
    pub fn live(&self, of: String, thinking: bool, text: String) {
        let mut now = lock(&self.now);
        match now.iter_mut().find(|l| l.0 == of) {
            Some(l) => l.2.push_str(&text),
            None => now.push((of.clone(), thinking, text.clone())),
        }
        let _ = self.news.send(News::Piece(OpenPiece::Live { of, thinking, text }));
    }
    /// It is asked again.
    pub fn void(&self) {
        let mut now = lock(&self.now);
        let of: Vec<String> = now.drain(..).map(|l| l.0).collect();
        if !of.is_empty() {
            let _ = self.news.send(News::Piece(OpenPiece::Void { of }));
        }
    }
    /// It is in the log now, so nobody needs to be told.
    pub fn done(&self, of: &[String]) {
        lock(&self.now).retain(|l| !of.contains(&l.0));
    }
    /// Everything until now, and what comes. Nothing is missing in between.
    pub fn listen(&self) -> (Vec<OpenPiece>, broadcast::Receiver<News>) {
        let now = lock(&self.now);
        (now.iter().map(|(of, thinking, text)| OpenPiece::Live { of: of.clone(), thinking: *thinking, text: text.clone() }).collect(), self.news.subscribe())
    }
}
