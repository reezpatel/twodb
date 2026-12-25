//! Sessions in memory, for tests and short tasks.
use crate::{Change, Entry, Error, Poke, Result, Session, Store};
use async_trait::async_trait;
use serde_json::{Map, Value};
use std::{collections::HashMap, sync::{Mutex, MutexGuard}};

/// Everything is gone when it is dropped.
#[derive(Default)]
pub struct MemoryStore(Mutex<HashMap<String, Kept>>);
struct Kept {
    session: Session,
    entries: Vec<Entry>,
    pokes: Vec<Poke>,
}
impl MemoryStore {
    pub fn new() -> Self {
        Self::default()
    }
    fn all(&self) -> MutexGuard<'_, HashMap<String, Kept>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}
pub(crate) fn missing(id: &str) -> Error {
    Error::new("session.missing", format!("There is no session `{id}`."))
}
pub(crate) fn exists(id: &str) -> Error {
    Error::new("session.exists", format!("There is already a session `{id}`."))
}

#[async_trait]
impl Store for MemoryStore {
    async fn create(&self, s: &Session) -> Result<()> {
        let mut all = self.all();
        if all.contains_key(&s.id) {
            return Err(exists(&s.id));
        }
        if let Some(p) = s.parent.as_ref().filter(|p| !all.contains_key(*p)) {
            return Err(missing(p));
        }
        all.insert(s.id.clone(), Kept { session: s.clone(), entries: vec![], pokes: vec![] });
        Ok(())
    }
    async fn session(&self, id: &str) -> Result<Option<Session>> {
        Ok(self.all().get(id).map(|k| k.session.clone()))
    }
    async fn sessions(&self) -> Result<Vec<(Session, Option<i64>)>> {
        let all = self.all();
        let top = all.values().filter(|k| k.session.parent.is_none());
        let mut found: Vec<_> = top.map(|k| (k.session.clone(), k.entries.last().map(|e| e.at))).collect();
        found.sort_by(|(a, x), (b, y)| (y.unwrap_or(b.created), &b.id).cmp(&(x.unwrap_or(a.created), &a.id)));
        Ok(found)
    }
    async fn set_about(&self, id: &str, about: &Map<String, Value>) -> Result<()> {
        self.all().get_mut(id).ok_or_else(|| missing(id))?.session.about = about.clone();
        Ok(())
    }
    async fn children(&self, id: &str) -> Result<Vec<Session>> {
        let mut found: Vec<_> = self.all().values().map(|k| &k.session).filter(|s| s.parent.as_deref() == Some(id)).cloned().collect();
        found.sort_by(|a, b| (a.created, &a.id).cmp(&(b.created, &b.id)));
        Ok(found)
    }
    async fn delete(&self, id: &str) -> Result<()> {
        let mut all = self.all();
        let mut gone = vec![id.to_string()];
        while let Some(id) = gone.pop() {
            all.remove(&id);
            gone.extend(all.values().filter(|k| k.session.parent.as_ref() == Some(&id)).map(|k| k.session.id.clone()));
        }
        Ok(())
    }
    async fn entries(&self, session: &str, after: u64) -> Result<Vec<Entry>> {
        let all = self.all();
        let kept = all.get(session).ok_or_else(|| missing(session))?;
        Ok(kept.entries.iter().skip(usize::try_from(after).unwrap_or(usize::MAX)).cloned().collect())
    }
    async fn pokes(&self, session: &str) -> Result<Vec<Poke>> {
        Ok(self.all().get(session).ok_or_else(|| missing(session))?.pokes.clone())
    }
    async fn save(&self, session: &str, at: i64, change: Change) -> Result<Vec<Entry>> {
        let mut all = self.all();
        let kept = all.get_mut(session).ok_or_else(|| missing(session))?;
        let first = kept.entries.len() as u64 + 1;
        let new: Vec<_> = (first..).zip(change.items).map(|(n, item)| Entry { n, at, item }).collect();
        kept.entries.extend(new.iter().cloned());
        if let Some(p) = change.pokes {
            kept.pokes = p;
        }
        Ok(new)
    }
}
