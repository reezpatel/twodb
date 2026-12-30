//! The tables. They belong to the plugin that has the chat, so they are made for its contract `C`.
use agent_api::{Chat, ContextUse, QuestionCard, Queued, RunsAgents, Status};
use agent_core::{Answer, Item};
use serde::{Deserialize, Serialize};
use std::marker::PhantomData;
use twodb_contract::{Column, ColumnInfo, ColumnValue, Merge, Result, Row, ServerOnly, TableInfo, Value, Visible};
use twodb_sdk::{Error, Id, Json, UserId};

pub struct ChatRow<C> {
    pub id: Id<Chat>,
    pub user: UserId,
    pub title: String,
    pub created: i64,
    pub used: i64,
    /// Of the log, see `fold.rs`.
    pub last: i64,
    pub seen: i64,
    pub now: Json<Now>,
    of: PhantomData<fn() -> C>,
}
/// What the methods want from the job, and what the job tells. The conversation itself is only changed by the job.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Now {
    pub status: Option<Status>,
    pub about: Option<String>,
    pub queue: Vec<Queued>,
    /// From the program, not from the user: id and text. They become a turn like messages.
    pub notes: Vec<(String, String)>,
    /// Ids of messages that were in the queue lately. An app may send one again.
    pub known: Vec<String>,
    /// What waits is not sent by itself.
    pub hold: bool,
    pub stop: bool,
    pub question: Option<QuestionCard>,
    /// For the call that asked.
    pub answer: Option<(String, Vec<Answer>)>,
    pub context: Option<ContextUse>,
}
impl Now {
    pub fn sends(&self) -> bool {
        !self.hold && !(self.queue.is_empty() && self.notes.is_empty())
    }
}
impl<C> ChatRow<C> {
    pub fn new(id: Id<Chat>, user: UserId, now: i64) -> Self {
        ChatRow { id, user, title: String::new(), created: now, used: now, last: 0, seen: 0, now: Json(Now::default()), of: PhantomData }
    }
    pub fn info(self) -> agent_api::ChatInfo {
        let n = self.now.0;
        agent_api::ChatInfo {
            id: self.id,
            title: self.title,
            status: n.status.unwrap_or(Status::New),
            about: n.about,
            created: self.created,
            used: self.used,
            last: self.last as u64,
            seen: self.seen as u64,
            queue: n.queue,
            context: n.context,
        }
    }
}
impl<C> Clone for ChatRow<C> {
    fn clone(&self) -> Self {
        ChatRow { title: self.title.clone(), now: self.now.clone(), ..*self }
    }
}

/// One entry of the conversation, as `agent-core` keeps it.
pub struct EntryRow<C> {
    /// Follows from the chat and the number, so no number can be there twice.
    pub id: Id<Entry>,
    pub chat: Id<Chat>,
    pub n: i64,
    pub at: i64,
    pub item: String,
    /// Of the item, so that a long conversation need not be read from its start.
    pub kind: String,
    /// The last number of the log after this entry.
    pub log: i64,
    of: PhantomData<fn() -> C>,
}
/// Only a name for the ids.
pub struct Entry;
impl<C> EntryRow<C> {
    pub fn new(chat: Id<Chat>, e: &agent_core::Entry, log: u64) -> Result<Self> {
        let item = serde_json::to_string(&e.item).map_err(Error::internal)?;
        let kind = match &e.item {
            Item::User { .. } => "user",
            Item::Reply(_) => "reply",
            Item::Summary { .. } => "summary",
            Item::End { .. } => "end",
            _ => "",
        };
        Ok(EntryRow {
            id: Id::derived("agent.entry", &format!("{chat}/{}", e.n)),
            chat,
            n: e.n as i64,
            at: e.at,
            item,
            kind: kind.into(),
            log: log as i64,
            of: PhantomData,
        })
    }
    pub fn entry(&self) -> Result<agent_core::Entry> {
        let item: Item = serde_json::from_str(&self.item).map_err(Error::internal)?;
        Ok(agent_core::Entry { n: self.n as u64, at: self.at, item })
    }
}
impl<C> Clone for EntryRow<C> {
    fn clone(&self) -> Self {
        EntryRow { item: self.item.clone(), kind: self.kind.clone(), ..*self }
    }
}

const fn column<T: ColumnValue>(name: &'static str, id: bool, index: bool) -> ColumnInfo {
    ColumnInfo { name, kind: T::KIND, nullable: T::NULLABLE, id, merge: Merge::Last, index, file: false }
}
/// By hand what `#[table]` writes, as that knows no table that is made for a contract.
macro_rules! row {
    ($row:ident, $key:ty, $name:literal, $visible:expr, $owner:expr, $indexes:expr, $($constant:ident $field:ident: $ty:ty, $index:literal;)*) => {
        #[allow(dead_code)]
        impl<C> $row<C> {
            $(pub const $constant: Column<Self, $ty> = Column::new(stringify!($field));)*
        }
        impl<C: RunsAgents> Row for $row<C> {
            type Contract = C;
            type Key = $key;
            fn info() -> TableInfo {
                const COLUMNS: &[ColumnInfo] = &[$(column::<$ty>(stringify!($field), is_id(stringify!($field)), $index)),*];
                TableInfo {
                    plugin: C::ID, name: $name, columns: COLUMNS, visible: $visible, owner: $owner, spaces: false, sync: false, window: None, indexes: $indexes, storage: &[], schema: |g| g.subschema_for::<()>(),
                }
            }
            fn key(&self) -> Self::Key {
                self.id.clone()
            }
            fn values(&self) -> Vec<Value> {
                vec![$(self.$field.to_value()),*]
            }
            fn from_values(values: Vec<Value>) -> Result<Self> {
                let mut all = values.into_iter();
                $(let $field = <$ty>::from_value(all.next().ok_or_else(|| Error::internal("wrong number of columns"))?)?;)*
                Ok($row { $($field,)* of: PhantomData })
            }
        }
        impl<C: RunsAgents> ServerOnly for $row<C> {}
    };
}
const fn is_id(name: &str) -> bool {
    matches!(name.as_bytes(), b"id")
}
row!(ChatRow, Id<Chat>, "agent_chat", if C::SHARED { Visible::Server } else { Visible::Owner }, if C::SHARED { None } else { Some("user") }, &[], ID id: Id<Chat>, false; USER user: UserId, true; TITLE title: String, false; CREATED created: i64, false; USED used: i64, false; LAST last: i64, false; SEEN seen: i64, false; NOW now: Json<Now>, false;);
row!(EntryRow, Id<Entry>, "agent_entry", Visible::Server, None, &[&["chat", "n"], &["chat", "kind", "n"]], ID id: Id<Entry>, false; CHAT chat: Id<Chat>, false; N n: i64, false; AT at: i64, false; ITEM item: String, false; KIND kind: String, false; LOG log: i64, false;);
