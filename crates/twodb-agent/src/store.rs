//! Where `agent-core` keeps a conversation: in the tables of the plugin. Every save changes the row of the chat in the same transaction, so what is
//! waiting, asked and shown always fits to the conversation, whenever the server stops.
use crate::{ChatAgent, Cx, fold::{Fold, ended, text_id, thinking_id}, live::{self, Room}, missing, now, rows::{ChatRow, EntryRow, Now}};
use agent_api::{Chat, ContextUse, Status};
use agent_core::{Change, Entry, Item, Poke, Session};
use async_trait::async_trait;
use serde_json::{Map, Value};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, atomic::{AtomicU64, Ordering::SeqCst}};
use twodb_sdk::{Error, Id, Result, Row};

pub struct Kept<P: ChatAgent> {
    cx: Cx<P>,
    chat: Id<Chat>,
    room: Arc<Room>,
    list: Arc<Room>,
    fold: Mutex<Fold>,
    /// The number of the next entry.
    next: AtomicU64,
    /// Messages of the queue that become the next prompt.
    pub taken: Mutex<Vec<String>>,
    /// Tokens that fit into the model.
    pub size: Option<u64>,
}
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}
fn store(e: Error) -> agent_core::Error {
    if e.code == "chat.missing" {
        return agent_core::Error::new("session.missing", e.message);
    }
    tracing::error!(detail = e.detail, "a chat is not saved: {}", e.message);
    agent_core::Error::store(e.message)
}

impl<P: ChatAgent> Kept<P> {
    pub async fn open(cx: &Cx<P>, chat: Id<Chat>, room: Arc<Room>, size: Option<u64>) -> Result<Self> {
        let user = cx.user()?;
        let list = live::list(cx.scope().workspace, P::MANIFEST.id, user);
        let mut fold = Fold::default();
        for e in &all(cx, chat, 0).await? {
            fold.add(e);
        }
        Ok(Kept { cx: cx.clone(), chat, room, list, next: AtomicU64::new(fold.read + 1), fold: Mutex::new(fold), taken: Mutex::default(), size })
    }
    pub fn next(&self) -> u64 {
        self.next.load(SeqCst)
    }
    pub async fn row(&self) -> Result<Option<ChatRow<P::Contract>>> {
        self.cx.db().get::<ChatRow<P::Contract>>(self.chat).await
    }
    /// Changes the row alone.
    pub async fn change(&self, f: impl FnOnce(&mut ChatRow<P::Contract>) + Send + 'static) -> Result<()> {
        let id = self.chat;
        crate::testing::step();
        self.cx.db().tx(move |tx| {
            if tx.get::<ChatRow<P::Contract>>(&id)?.is_some() {
                tx.edit(&id, f)?;
            }
            Ok::<_, Error>(())
        })
        .await?;
        crate::testing::step();
        self.list.saved();
        Ok(())
    }
    async fn add(&self, at: i64, items: Vec<Item>) -> Result<Vec<Entry>> {
        let (chat, first, size) = (self.chat, self.next(), self.size);
        let new: Vec<Entry> = items.into_iter().zip(first..).map(|(item, n)| Entry { n, at, item }).collect();
        let mut fold = lock(&self.fold).clone();
        new.iter().for_each(|e| drop(fold.add(e)));
        crate::testing::step();
        let (last, taken, entries) = (fold.last as i64, std::mem::take(&mut *lock(&self.taken)), new.clone());
        self.cx
            .db()
            .tx(move |tx| {
                if tx.get::<ChatRow<P::Contract>>(&chat)?.is_none() {
                    return Err(missing());
                }
                for e in &entries {
                    tx.insert(&EntryRow::<P::Contract>::new(chat, e)?)?;
                }
                tx.edit(&chat, |c: &mut ChatRow<P::Contract>| {
                    (c.last, c.used) = (last, now());
                    entries.iter().for_each(|e| apply(&mut c.now.0, &e.item, &taken, size));
                })?;
                Ok(())
            })
            .await?;
        crate::testing::step();
        *lock(&self.fold) = fold;
        self.next.store(first + new.len() as u64, SeqCst);
        let of = |e: &Entry| match &e.item {
            Item::Result { call, .. } => vec![call.clone()],
            Item::Reply(_) => vec![text_id(e.n), thinking_id(e.n)],
            _ => vec![],
        };
        self.room.done(&new.iter().flat_map(of).collect::<Vec<_>>());
        if new.iter().any(|e| matches!(e.item, Item::End { .. })) {
            // A reply that was broken off by a stop is not saved, so nobody may go on showing it.
            self.room.void();
        }
        self.room.saved();
        self.list.saved();
        Ok(new)
    }
    fn session(&self) -> Session {
        Session { id: self.chat.to_string(), parent: None, parent_call: None, agent: None, title: String::new(), created: 0, about: Map::new() }
    }
}
/// What a new entry means for the row.
fn apply(n: &mut Now, item: &Item, taken: &[String], size: Option<u64>) {
    match item {
        Item::User { .. } => {
            n.queue.retain(|q| !taken.contains(&q.id));
            (n.status, n.about, n.question, n.answer) = (Some(Status::Working), None, None, None);
        }
        Item::Reply(r) => {
            let used = r.usage.input.unwrap_or(0) + r.usage.output.unwrap_or(0);
            if let Some(size) = size.filter(|_| used > 0) {
                n.context = Some(ContextUse { used, size, cost: None });
            }
        }
        Item::Result { call, .. } => {
            n.question.take_if(|q| q.question == *call);
            n.answer.take_if(|a| a.0 == *call);
        }
        Item::End { end } => {
            (n.stop, n.question, n.answer) = (false, None, None);
            let (status, why) = if n.sends() { (Status::Working, None) } else { ended(end) };
            (n.status, n.about) = (Some(status), why);
        }
        _ => {}
    }
}
/// Those after `after`, in their order. The user must be allowed to see the chat.
pub async fn all<P: ChatAgent>(cx: &Cx<P>, chat: Id<Chat>, after: u64) -> Result<Vec<Entry>> {
    let q = EntryRow::<P::Contract>::query().filter(EntryRow::<P::Contract>::CHAT.eq(chat)).filter(EntryRow::<P::Contract>::N.gt(after as i64)).order(EntryRow::<P::Contract>::N.asc());
    cx.db().all(q).await?.iter().map(|e| e.entry()).collect()
}

/// There is only this one session. Sub-agents and pokes are not offered to the model.
#[async_trait]
impl<P: ChatAgent> agent_core::Store for Kept<P> {
    async fn create(&self, _: &Session) -> agent_core::Result<()> {
        Err(agent_core::Error::store("a chat has no other sessions"))
    }
    async fn session(&self, id: &str) -> agent_core::Result<Option<Session>> {
        Ok((id == self.chat.to_string()).then(|| self.session()))
    }
    async fn sessions(&self) -> agent_core::Result<Vec<(Session, Option<i64>)>> {
        Ok(vec![(self.session(), None)])
    }
    async fn set_about(&self, _: &str, _: &Map<String, Value>) -> agent_core::Result<()> {
        Ok(())
    }
    async fn children(&self, _: &str) -> agent_core::Result<Vec<Session>> {
        Ok(vec![])
    }
    async fn delete(&self, _: &str) -> agent_core::Result<()> {
        Err(agent_core::Error::store("a chat is deleted with its row"))
    }
    async fn entries(&self, _: &str, after: u64) -> agent_core::Result<Vec<Entry>> {
        all(&self.cx, self.chat, after).await.map_err(store)
    }
    async fn pokes(&self, _: &str) -> agent_core::Result<Vec<Poke>> {
        Ok(vec![])
    }
    async fn save(&self, _: &str, at: i64, change: Change) -> agent_core::Result<Vec<Entry>> {
        if change.items.is_empty() {
            return Ok(vec![]);
        }
        self.add(at, change.items).await.map_err(store)
    }
}
