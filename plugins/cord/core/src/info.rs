//! Puts together what screens show. Everything is read for many at once, so a long list needs few queries.
use crate::{
    checks::{chat_of, message_of},
    not_yours,
    people::{preference, shows_receipts},
    store::Rows,
    text::excerpt,
};
use cord_api::*;
use std::collections::{BTreeMap, HashMap};
use twodb_contract::{Filter, Query, prelude::*};

/// Not what is only in a thread.
pub fn in_chat() -> Filter<MessageRow> {
    MessageRow::THREAD_ID.is_null().or(MessageRow::ALSO_IN_CHAT.eq(true))
}
/// What somebody else wrote. Notices, calls and deleted messages are never unread.
fn news(user: UserId, above: i64) -> Query<MessageRow> {
    MessageRow::query()
        .filter(MessageRow::NUMBER.gt(above))
        .filter(MessageRow::SENDER_ID.ne(user))
        .filter(MessageRow::KIND.is_in(["text".to_string(), "voice".into()]))
        .filter(MessageRow::DELETED_AT.is_null())
}
pub fn unread_in_chat(s: &impl Rows, chat: Id<ChatRow>, above: i64) -> Result<u32> {
    Ok(s.count(news(s.user()?, above).filter(MessageRow::CHAT_ID.eq(chat)).filter(in_chat()))? as u32)
}
pub fn unread_in_thread(s: &impl Rows, thread: Id<MessageRow>, above: i64) -> Result<u32> {
    Ok(s.count(news(s.user()?, above).filter(MessageRow::THREAD_ID.eq(thread)))? as u32)
}

/// Messages that the server does not have yet, the newest first. They come after all others. None on the server.
pub fn not_sent(s: &impl Rows, of: Filter<MessageRow>) -> Result<Vec<MessageRow>> {
    if !s.on_device() {
        return Ok(vec![]);
    }
    s.all(MessageRow::query().filter(of).filter(MessageRow::NUMBER.is_null()).order(MessageRow::SENT_AT.desc()).order(MessageRow::ID.desc()))
}
/// What the user did not clear. What was not sent yet is always newer.
pub fn above(s: &impl Rows, number: i64) -> Filter<MessageRow> {
    let numbered = MessageRow::NUMBER.gt(number);
    if s.on_device() { numbered.or(MessageRow::NUMBER.is_null()) } else { numbered }
}

/// The settings of the user for all their chats.
pub fn mine(s: &impl Rows) -> Result<HashMap<Id<ChatRow>, MyChatRow>> {
    Ok(s.all(MyChatRow::query())?.into_iter().map(|m| (m.chat_id, m)).collect())
}
pub fn cleared(s: &impl Rows, chat: Id<ChatRow>) -> Result<i64> {
    Ok(s.get::<MyChatRow>(&(s.user()?, chat))?.map_or(0, |m| m.cleared))
}
/// Leaves out what the user cleared, in all chats.
pub fn not_cleared(s: &impl Rows) -> Result<Option<Filter<MessageRow>>> {
    let mut all: Vec<_> = mine(s)?.into_values().filter(|m| m.cleared > 0).map(|m| MessageRow::CHAT_ID.ne(m.chat_id).or(above(s, m.cleared))).collect();
    // As a tree: SQLite does not take a long chain.
    while all.len() > 1 {
        let mut pairs = all.into_iter();
        all = std::iter::from_fn(|| pairs.next().map(|a| (a, pairs.next()))).map(|(a, b)| if let Some(b) = b { a.and(b) } else { a }).collect();
    }
    Ok(all.pop())
}

pub fn start(s: &impl Rows, calls: bool) -> Result<Overview> {
    let mut chats = chat_infos(s, s.all(ChatRow::query())?)?;
    let at = |c: &ChatInfo| c.last.as_ref().map_or(c.chat.created_at, |m| m.message.sent_at);
    chats.sort_by_key(|c| (std::cmp::Reverse(at(c)), c.chat.id));
    Ok(Overview { people: s.all(PersonRow::query())?, chats, preference: preference(s)?, threads: crate::threads::with_news(s)?, calls })
}
pub fn get_chat(s: &impl Rows, r: GetChat) -> Result<ChatInfo> {
    let chat = chat_of(s, r.id)?;
    Ok(chat_infos(s, vec![chat])?.remove(0))
}

fn by<K: Ord, R>(rows: Vec<R>, key: impl Fn(&R) -> K) -> BTreeMap<K, Vec<R>> {
    let mut all: BTreeMap<K, Vec<R>> = BTreeMap::new();
    for r in rows {
        all.entry(key(&r)).or_default().push(r);
    }
    all
}
fn chat_infos(s: &impl Rows, chats: Vec<ChatRow>) -> Result<Vec<ChatInfo>> {
    let me = s.user()?;
    let shown = shows_receipts(s)?;
    let ids = || chats.iter().map(|c| c.id).collect::<Vec<_>>();
    let mut members = by(s.all(MemberRow::query().filter(MemberRow::CHAT_ID.is_in(ids())).order(MemberRow::JOINED_AT.asc()))?, |m| m.chat_id);
    let mut receipts = by(s.all(ReceiptRow::query().filter(ReceiptRow::CHAT_ID.is_in(ids())).filter(ReceiptRow::USER_ID.ne(me)))?, |r| r.chat_id);
    let mut mine = mine(s)?;
    let pins = s.all(PinRow::query().filter(PinRow::CHAT_ID.is_in(ids())).order(PinRow::AT.desc()))?;
    let pinned = quotes(s, pins.iter().map(|p| p.message_id).collect())?;
    let mut pins = by(pins, |p| p.chat_id);
    let hidden = |mine: &HashMap<_, MyChatRow>, id| mine.get(&id).map_or(0, |m: &MyChatRow| m.cleared);

    let mut last = vec![];
    for c in &chats {
        let q = MessageRow::query().filter(MessageRow::CHAT_ID.eq(c.id)).filter(MessageRow::NUMBER.gt(hidden(&mine, c.id))).filter(in_chat());
        let new = not_sent(s, MessageRow::CHAT_ID.eq(c.id).and(in_chat()))?.into_iter().next();
        last.extend(new.map_or_else(|| s.first(q.order(MessageRow::NUMBER.desc())), |m| Ok(Some(m)))?);
    }
    let mut last: HashMap<_, _> = message_infos(s, last)?.into_iter().map(|m| (m.message.chat_id, m)).collect();
    let mut unread = HashMap::new();
    for c in &chats {
        let read = mine.get(&c.id).map_or(0, |m| m.read.max(m.cleared));
        // Most chats have nothing new, and then the last message says so. One's own that was not sent yet says nothing.
        let new = last.get(&c.id).is_some_and(|m| m.message.number.is_none_or(|n| n > read));
        unread.insert(c.id, (read, if new { unread_in_chat(s, c.id, read)? } else { 0 }));
    }
    chats
        .into_iter()
        .map(|chat| {
            let id = chat.id;
            let (read, unread) = unread[&id];
            let mut receipts = receipts.remove(&id).unwrap_or_default();
            if !shown {
                receipts.iter_mut().for_each(|r| r.read = 0);
            }
            Ok(ChatInfo {
                members: members.remove(&id).unwrap_or_default(),
                receipts,
                pins: pins.remove(&id).unwrap_or_default().iter().filter_map(|p| pinned.get(&p.message_id).filter(|q| !q.deleted).cloned()).collect(),
                mine: mine.remove(&id),
                last: last.remove(&id),
                unread,
                mentioned: unread > 0 && s.is_mentioned(id, read)?,
                chat,
            })
        })
        .collect()
}

fn quotes(s: &impl Rows, ids: Vec<Id<MessageRow>>) -> Result<HashMap<Id<MessageRow>, Quote>> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let quote = |m: MessageRow| (m.id, Quote { id: m.id, sender: m.sender_id, text: excerpt(&m.text, 300), kind: m.kind, deleted: m.deleted_at.is_some() });
    Ok(s.all(MessageRow::query().filter(MessageRow::ID.is_in(ids)))?.into_iter().map(quote).collect())
}
/// With everything that belongs to them, in the same order.
pub fn message_infos(s: &impl Rows, messages: Vec<MessageRow>) -> Result<Vec<MessageInfo>> {
    if messages.is_empty() {
        return Ok(vec![]);
    }
    let me = s.user()?;
    let ids = || messages.iter().map(|m| m.id).collect::<Vec<_>>();
    let mut files = by(s.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.is_in(ids())).order(AttachmentRow::PLACE.asc()))?, |a| a.message_id);
    let mut reactions = by(s.all(ReactionRow::query().filter(ReactionRow::MESSAGE_ID.is_in(ids())).order(ReactionRow::AT.asc()))?, |r| r.message_id);
    let quoted = quotes(s, messages.iter().filter_map(|m| m.quote_id).collect())?;
    let calls: Vec<_> = messages.iter().filter_map(|m| m.call_id).collect();
    let calls: HashMap<_, _> = if calls.is_empty() { vec![] } else { s.all(CallRow::query().filter(CallRow::ID.is_in(calls)))? }.into_iter().map(|c| (c.id, c)).collect();
    let stars: Vec<_> = s.all(StarRow::query().filter(StarRow::USER_ID.eq(me)).filter(StarRow::MESSAGE_ID.is_in(ids())))?.into_iter().map(|r| r.message_id).collect();
    let follows: HashMap<_, _> = s.all(MyThreadRow::query().filter(MyThreadRow::USER_ID.eq(me)).filter(MyThreadRow::MESSAGE_ID.is_in(ids())))?.into_iter().map(|t| (t.message_id, t)).collect();
    messages
        .into_iter()
        .map(|m| {
            // The server takes everything off a deleted message. A device shows it like that at once.
            let there = m.deleted_at.is_none();
            Ok(MessageInfo {
                attachments: files.remove(&m.id).filter(|_| there).unwrap_or_default(),
                reactions: reactions.remove(&m.id).filter(|_| there).unwrap_or_default(),
                quote: m.quote_id.and_then(|q| quoted.get(&q).cloned()),
                thread: if m.thread_id.is_none() && m.kind != "notice" { thread_info(s, m.id, follows.get(&m.id))? } else { None },
                call: m.call_id.and_then(|c| calls.get(&c).cloned()),
                starred: there && stars.contains(&m.id),
                message: m,
            })
        })
        .collect()
}
/// None if nobody has answered, and the user does not follow it.
fn thread_info(s: &impl Rows, top: Id<MessageRow>, mine: Option<&MyThreadRow>) -> Result<Option<ThreadInfo>> {
    let replies = || MessageRow::query().filter(MessageRow::THREAD_ID.eq(top));
    let mine = mine.filter(|t| t.follows);
    let new = not_sent(s, MessageRow::THREAD_ID.eq(top))?.into_iter().next();
    let Some(last) = new.map_or_else(|| s.first(replies().order(MessageRow::NUMBER.desc())), |m| Ok(Some(m)))? else {
        return Ok(mine.map(|_| ThreadInfo { replies: 0, last_at: 0, people: vec![], follows: true, unread: 0 }));
    };
    let mut people = vec![last.sender_id];
    // Each time the latest one of somebody else.
    while people.len() < 3 {
        let other = people.iter().fold(replies().filter(MessageRow::DELETED_AT.is_null()), |q, p| q.filter(MessageRow::SENDER_ID.ne(*p)));
        let Some(m) = s.first(other.order(MessageRow::NUMBER.desc()))? else { break };
        people.push(m.sender_id);
    }
    let unread = mine.map_or(Ok(0), |t| unread_in_thread(s, top, t.read))?;
    Ok(Some(ThreadInfo { replies: s.count(replies().filter(MessageRow::DELETED_AT.is_null()))? as u32, last_at: last.sent_at, people, follows: mine.is_some(), unread }))
}

pub fn receipts(s: &impl Rows, r: GetReceipts) -> Result<Vec<ReceiptRow>> {
    let (me, m) = (s.user()?, message_of(s, r.message)?);
    if m.sender_id != me {
        return Err(not_yours());
    }
    let shown = shows_receipts(s)? && (m.thread_id.is_none() || m.also_in_chat);
    let mut all = s.all(ReceiptRow::query().filter(ReceiptRow::CHAT_ID.eq(m.chat_id)).filter(ReceiptRow::USER_ID.ne(me)))?;
    if !shown {
        all.iter_mut().for_each(|r| r.read = 0);
    }
    Ok(all)
}
