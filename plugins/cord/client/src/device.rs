//! What only an app needs, and no server knows: which notifications to show, and what was begun to write. The methods begin with
//! `cord.device`, and are not in the contract.
use crate::{Cord, methods::{blocking, read_plain}, store::Copy};
use cord_api::*;
use cord_core::{notify::{self, Kind, New, Reader}, now, store::Rows, text::mentions_all};
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use std::collections::BTreeMap;
use twodb_contract::prelude::*;

/// Up to which number each chat was told.
const TOLD: &str = "cord.told";
const DRAFTS: &str = "cord.drafts";
/// So many messages of one place are in a notification.
const MOST_LINES: usize = 8;
/// Older ones are only counted.
const MOST_READ: u32 = 200;

type Told = BTreeMap<Id<ChatRow>, i64>;

/// Where the user is looking now. Nothing is told about it.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct AskNews { #[serde(default)] pub chat: Option<Id<ChatRow>>, #[serde(default)] pub thread: Option<Id<MessageRow>> }
/// A notification that should be there now. Those of other places should go away.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct News {
    pub chat: Id<ChatRow>,
    /// The messages are only in this thread.
    pub thread: Option<Id<MessageRow>>,
    pub title: String,
    pub group: bool,
    /// Something is new since [`Cord::told`]. Otherwise it is there already, and must not make a sound again.
    pub fresh: bool,
    /// These are the quiet hours.
    pub silent: bool,
    pub mentioned: bool,
    /// Whether it may show who wrote and what. If not, `lines` says so too.
    pub open: bool,
    /// From old to new.
    pub lines: Vec<Line>,
    /// For `cord.message.read` and [`Cord::told`].
    pub number: i64,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Line { pub sender: UserId, pub name: String, pub text: String, pub at: i64 }

fn json(v: impl Serialize) -> Result<Json> {
    serde_json::to_value(v).map_err(Error::internal)
}
fn told(note: Option<String>) -> Option<Told> {
    note.and_then(|n| serde_json::from_str(&n).ok())
}

impl Cord {
    /// What the notifications of this device should be now, by the rules of the server. The first time, everything counts as told: after
    /// signing in, nobody wants to hear of old messages.
    pub fn news(&self, looking: &AskNews) -> Result<Vec<News>> {
        if self.workspace().read(|r| r.note(TOLD))?.is_none() {
            self.told(None)?;
        }
        self.workspace().read(|rows| {
            let s = Copy(rows);
            let told = told(rows.note(TOLD)?).unwrap_or_default();
            let me = s.user()?;
            let people: BTreeMap<_, _> = s.all(PersonRow::query())?.into_iter().map(|p| (p.id, p.name)).collect();
            let preference = s.get::<PreferenceRow>(&preference_id(me))?;
            let mut all = vec![];
            for chat in s.all(ChatRow::query())? {
                let mine = s.get::<MyChatRow>(&(me, chat.id))?;
                let hidden = mine.as_ref().map_or(0, |m| m.cleared);
                let known = told.get(&chat.id).copied().unwrap_or(0);
                // Threads have their own number, so what was read in the chat does not count here.
                let q = MessageRow::query().filter(MessageRow::CHAT_ID.eq(chat.id)).filter(MessageRow::NUMBER.gt(hidden)).filter(MessageRow::SENDER_ID.ne(me)).filter(MessageRow::DELETED_AT.is_null());
                let mut some = s.all(q.order(MessageRow::NUMBER.desc()).limit(MOST_READ))?;
                some.reverse();
                let members = s.all(MemberRow::query().filter(MemberRow::CHAT_ID.eq(chat.id)))?;
                let by_all = |m: &MessageRow| mentions_all(&m.text) && chat.kind == "group" && (members.len() <= cord_core::ALL_BY_ANYBODY || members.iter().any(|x| x.user_id == m.sender_id && x.admin));
                let mut places: BTreeMap<Option<Id<MessageRow>>, News> = BTreeMap::new();
                for m in &some {
                    let only_in = m.thread_id.filter(|_| !m.also_in_chat);
                    let looks = looking.chat == Some(chat.id) && looking.thread == only_in;
                    let thread = m.thread_id.map_or(Ok(None), |t| s.get::<MyThreadRow>(&(me, t)))?;
                    let reader = Reader { user: me, preference: preference.clone(), mine: mine.clone(), thread, looking: looks };
                    let files: Vec<_> = s.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(m.id)))?.into_iter().map(|a| (a.kind, a.name)).collect();
                    let new = New { message: m, chat: &chat, files: &files, all: by_all(m) };
                    let Some(n) = notify::message(&new, &[reader], now(), |u| people.get(&u).cloned()).pop() else { continue };
                    let name = people.get(&m.sender_id).cloned().unwrap_or_else(|| "Somebody".into());
                    let open = preference.as_ref().is_none_or(|p| p.preview == "all");
                    let number = m.number.unwrap_or(0);
                    let place = places.entry(n.thread).or_insert_with(|| News { chat: chat.id, thread: n.thread, title: n.title.clone(), group: chat.kind == "group", fresh: false, silent: true, mentioned: false, open, lines: vec![], number });
                    if number > known {
                        place.silent = n.silent;
                        place.fresh = true;
                    }
                    place.mentioned |= n.kind == Kind::Mention;
                    place.number = number;
                    let text = n.text.strip_prefix(&format!("{name}: ")).unwrap_or(&n.text).to_string();
                    place.lines.push(Line { sender: m.sender_id, name, text, at: m.sent_at });
                }
                all.extend(places.into_values().map(|mut p| {
                    p.lines.drain(..p.lines.len().saturating_sub(MOST_LINES));
                    p
                }));
            }
            Ok(all)
        })
    }
    /// The notifications are shown up to these numbers. None: everything that is on the device. A number never goes back.
    pub fn told(&self, up_to: Option<Told>) -> Result<()> {
        self.workspace().edit(|tx| {
            let mut all = told(tx.note(TOLD)?).unwrap_or_default();
            let new = match up_to {
                Some(new) => new,
                None => tx.all(ChatRow::query())?.into_iter().map(|c| {
                    let last = tx.first(MessageRow::query().filter(MessageRow::CHAT_ID.eq(c.id)).filter(MessageRow::NUMBER.gt(0)).order(MessageRow::NUMBER.desc()))?;
                    Ok::<_, Error>((c.id, last.and_then(|m| m.number).unwrap_or(0)))
                }).collect::<Result<_>>()?,
            };
            for (chat, number) in new {
                let old = all.entry(chat).or_insert(0);
                *old = number.max(*old);
            }
            tx.set_note(TOLD, Some(&serde_json::to_string(&all).map_err(Error::internal)?))
        })
    }
    /// By the chat, or `chat/thread`. Encrypted like the messages.
    pub fn drafts(&self) -> Result<BTreeMap<String, String>> {
        self.workspace().read(|r| Ok(r.note(DRAFTS)?.and_then(|n| serde_json::from_str(&n).ok()).unwrap_or_default()))
    }
    /// Nothing: the draft is gone.
    pub fn save_draft(&self, place: &str, text: &str) -> Result<()> {
        self.workspace().edit(|tx| {
            let mut all: BTreeMap<String, String> = tx.note(DRAFTS)?.and_then(|n| serde_json::from_str(&n).ok()).unwrap_or_default();
            if text.trim().is_empty() { all.remove(place); } else { all.insert(place.into(), text.into()); }
            let all = serde_json::to_string(&all).map_err(Error::internal)?;
            tx.set_note(DRAFTS, Some(&*all).filter(|a| *a != "{}"))
        })
    }

    /// The methods for screens. None if it is not one of them.
    pub(crate) async fn call_device(&self, method: &str, params: Json) -> Option<Result<Json>> {
        #[derive(Deserialize)]
        struct UpTo { chats: Told }
        #[derive(Deserialize)]
        struct Draft { place: String, text: String }
        let me = self.clone();
        Some(match method {
            "cord.device.news" => match read_plain::<AskNews>(params) { Ok(a) => blocking(move || json(me.news(&a)?)).await, Err(e) => Err(e) },
            "cord.device.told" => match read_plain::<UpTo>(params) { Ok(u) => blocking(move || json(me.told(Some(u.chats))?)).await, Err(e) => Err(e) },
            "cord.device.drafts" => blocking(move || json(me.drafts()?)).await,
            "cord.device.save_draft" => match read_plain::<Draft>(params) { Ok(d) => blocking(move || json(me.save_draft(&d.place, &d.text)?)).await, Err(e) => Err(e) },
            _ => return None,
        })
    }
}
