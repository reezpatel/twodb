//! Reading, writing and finding messages.
use crate::{
    MINUTE,
    checks::{chat_of, message_of},
    chats::new_mine,
    info::{above, cleared, in_chat, message_infos, not_cleared, not_sent},
    invalid, not_found, now, page, people, read_token,
    store::{Changes, Rows, save, switch},
    text::has_link,
    token,
};
use cord_api::*;
use std::collections::HashMap;
use twodb_contract::{Query, prelude::*};

/// Rows that are looked through at once.
const SOME: u32 = 200;
/// So far back a search looks first.
const NEWEST: i64 = 30 * 24 * 60 * MINUTE;

pub fn list(s: &impl Rows, r: ListMessages) -> Result<MessagePage> {
    chat_of(s, r.chat)?;
    let hidden = cleared(s, r.chat)?;
    if let Some(top) = r.thread && message_of(s, top)?.chat_id != r.chat {
        return Err(not_found());
    }
    let all = || match r.thread {
        // The first message is always shown, or nobody knows what the replies are about.
        Some(top) => MessageRow::query().filter(MessageRow::THREAD_ID.eq(top).and(MessageRow::NUMBER.gt(hidden)).or(MessageRow::ID.eq(top))),
        None => MessageRow::query().filter(MessageRow::CHAT_ID.eq(r.chat)).filter(MessageRow::NUMBER.gt(hidden)).filter(in_chat()),
    };
    let older = |than: i64, count: usize| s.all(all().filter(MessageRow::NUMBER.lt(than)).order(MessageRow::NUMBER.desc()).limit(count as u32));
    let newer = |than: i64, count: usize| s.all(all().filter(MessageRow::NUMBER.gt(than)).order(MessageRow::NUMBER.asc()).limit(count as u32));
    let count = page(r.count);
    let mut found = match (r.around, r.after, r.before) {
        (Some(id), ..) => {
            let m = s.get::<MessageRow>(&id)?.filter(|m| m.chat_id == r.chat).ok_or_else(not_found)?;
            // What was not sent yet is at the end.
            let at = m.number.or(s.on_device().then_some(i64::MAX - 1)).ok_or_else(not_found)?;
            let mut found = newer(at, count / 2)?;
            found.reverse();
            found.extend(older(at + 1, count - count / 2)?);
            found
        }
        (None, Some(after), before) => {
            let mut found = newer(after, count)?;
            found.retain(|m| before.is_none_or(|b| m.number < Some(b)));
            found.reverse();
            found
        }
        (None, None, before) => older(before.unwrap_or(i64::MAX), count)?,
    };
    found.dedup_by_key(|m| m.id);
    let number = |m: Option<&MessageRow>, or: i64| m.and_then(|m| m.number).unwrap_or(or);
    // If there are none, it is about the place where they would be.
    let newest = number(found.first(), r.after.or(r.before.map(|b| b.saturating_sub(1))).unwrap_or(i64::MAX));
    let oldest = number(found.last(), r.after.map(|a| a.saturating_add(1)).or(r.before).unwrap_or(0));
    let (more_before, more_after) = (!older(oldest, 1)?.is_empty(), !newer(newest, 1)?.is_empty());
    if !more_after && r.before.is_none() {
        let here = match r.thread {
            Some(top) => MessageRow::THREAD_ID.eq(top).or(MessageRow::ID.eq(top)),
            None => MessageRow::CHAT_ID.eq(r.chat).and(in_chat()),
        };
        found.splice(0..0, not_sent(s, here)?);
    }
    Ok(MessagePage { messages: message_infos(s, found)?, more_before, more_after, next: None })
}

pub fn send(s: &impl Changes, r: SendMessage) -> Result<MessageInfo> {
    chat_of(s, r.message.chat_id)?;
    let me = s.user()?;
    if s.get::<MessageRow>(&r.message.id)?.is_none_or(|m| m.sender_id != me) {
        if r.message.text.trim().is_empty() && r.attachments.is_empty() {
            return Err(invalid("The message is empty."));
        }
        if r.message.kind == "voice" && r.attachments.len() != 1 {
            return Err(invalid("A voice message has one recording."));
        }
        // It is sent now, whatever the clock of the device says.
        s.insert(&MessageRow { sent_at: now(), ..r.message.clone() })?;
        for a in &r.attachments {
            if a.message_id != r.message.id {
                return Err(invalid("The file belongs to another message."));
            }
            s.insert(a)?;
        }
    }
    info(s, r.message.id)
}
pub fn info(s: &impl Rows, id: Id<MessageRow>) -> Result<MessageInfo> {
    Ok(message_infos(s, vec![message_of(s, id)?])?.remove(0))
}
pub fn edit(s: &impl Changes, r: EditMessage) -> Result<()> {
    if message_of(s, r.id)?.text == r.text {
        return Ok(());
    }
    // A new message has no such time. If the server has it already, it sets the time by itself.
    s.edit(&r.id, |m: &mut MessageRow| (m.text, m.edited_at) = (r.text, m.number.map(|_| now()))).map(drop)
}
pub fn delete(s: &impl Changes, r: DeleteMessage) -> Result<()> {
    if message_of(s, r.id)?.deleted_at.is_some() {
        return Ok(());
    }
    s.edit(&r.id, |m: &mut MessageRow| (m.text, m.deleted_at) = (String::new(), Some(now()))).map(drop)
}

pub fn react(s: &impl Changes, r: React) -> Result<()> {
    let m = message_of(s, r.message)?;
    switch(s, r.on, ReactionRow { message_id: m.id, user_id: s.user()?, emoji: r.emoji, chat_id: m.chat_id, at: now() })
}
pub fn star(s: &impl Changes, r: Star) -> Result<()> {
    let m = message_of(s, r.message)?;
    switch(s, r.on, StarRow { user_id: s.user()?, message_id: m.id, chat_id: m.chat_id, at: now() })
}
pub fn pin(s: &impl Changes, r: Pin) -> Result<()> {
    let m = message_of(s, r.message)?;
    switch(s, r.on, PinRow { chat_id: m.chat_id, message_id: m.id, by: s.user()?, at: now() })
}

fn last_number(s: &impl Rows, chat: Id<ChatRow>) -> Result<i64> {
    Ok(s.first(MessageRow::query().filter(MessageRow::CHAT_ID.eq(chat)).order(MessageRow::NUMBER.desc()))?.and_then(|m| m.number).unwrap_or(0))
}
fn come_to(s: &impl Changes, chat: Id<ChatRow>, delivered: i64, read: i64) -> Result<()> {
    let me = s.user()?;
    let old = s.get::<ReceiptRow>(&(chat, me))?.unwrap_or(ReceiptRow { chat_id: chat, user_id: me, delivered: 0, read: 0 });
    let new = ReceiptRow { delivered: old.delivered.max(delivered), read: old.read.max(read), ..old };
    if new == old { Ok(()) } else { save(s, new) }
}
pub fn mark_read(s: &impl Changes, r: MarkRead) -> Result<()> {
    chat_of(s, r.chat)?;
    let me = s.user()?;
    // What comes later was not read yet.
    let number = r.number.min(last_number(s, r.chat)?);
    if let Some(top) = r.thread {
        if message_of(s, top)?.chat_id != r.chat {
            return Err(not_found());
        }
        // Without this row nothing of the thread is new for the user.
        if s.get::<MyThreadRow>(&(me, top))?.is_some_and(|t| t.read < number) {
            s.edit(&(me, top), |t: &mut MyThreadRow| t.read = number)?;
        }
        return Ok(());
    }
    match s.get::<MyChatRow>(&(me, r.chat))? {
        Some(m) if m.read >= number && !m.unread_mark => {}
        Some(m) => s.edit(&(me, r.chat), |c: &mut MyChatRow| (c.read, c.unread_mark) = (m.read.max(number), false)).map(drop)?,
        None => s.insert(&new_mine(me, r.chat, number))?,
    }
    come_to(s, r.chat, number, if people::shows_receipts(s)? { number } else { 0 })
}
/// Chats the user is not in any more are left out.
pub fn mark_arrived(s: &impl Changes, r: MarkArrived) -> Result<()> {
    for a in r.chats {
        if s.get::<ChatRow>(&a.chat)?.is_some() {
            come_to(s, a.chat, a.number.min(last_number(s, a.chat)?), 0)?;
        }
    }
    Ok(())
}

/// Messages of people, not deleted.
fn written() -> Query<MessageRow> {
    MessageRow::query().filter(MessageRow::KIND.is_in(["text".to_string(), "voice".into()])).filter(MessageRow::DELETED_AT.is_null())
}
fn read_number(text: &str) -> Result<i64> {
    text.parse().map_err(|_| invalid("`after` is not from the last reply."))
}
fn pages(s: &impl Rows, messages: Vec<MessageRow>, next: Option<String>) -> Result<MessagePage> {
    Ok(MessagePage { messages: message_infos(s, messages)?, more_before: next.is_some(), more_after: false, next })
}

pub fn media(s: &impl Rows, r: ListMedia) -> Result<MessagePage> {
    chat_of(s, r.chat)?;
    let (hidden, count) = (cleared(s, r.chat)?, page(r.count));
    match &*r.kind {
        "links" => links(s, &r, hidden, count),
        "pictures" | "files" => files(s, &r, hidden, count),
        _ => Err(invalid("The kind is one of: pictures, files, links.")),
    }
}
fn links(s: &impl Rows, r: &ListMedia, hidden: i64, count: usize) -> Result<MessagePage> {
    let mut before = r.after.as_deref().map_or(Ok(i64::MAX), read_number)?;
    let mut found: Vec<MessageRow> = vec![];
    loop {
        let q = written().search("http*").filter(MessageRow::CHAT_ID.eq(r.chat)).filter(MessageRow::NUMBER.gt(hidden)).filter(MessageRow::NUMBER.lt(before));
        let some = s.all(q.order(MessageRow::NUMBER.desc()).limit(SOME))?;
        before = some.last().and_then(|m| m.number).unwrap_or(0);
        let last = some.len() < SOME as usize;
        found.extend(some.into_iter().filter(|m| has_link(&m.text)));
        if last || found.len() > count {
            break;
        }
    }
    let next = (found.len() > count).then(|| found[count - 1].number.unwrap_or(0).to_string());
    found.truncate(count);
    if r.after.is_none() {
        let new = not_sent(s, MessageRow::CHAT_ID.eq(r.chat))?;
        found.splice(0..0, new.into_iter().filter(|m| m.deleted_at.is_none() && has_link(&m.text)));
    }
    pages(s, found, next)
}
fn files(s: &impl Rows, r: &ListMedia, hidden: i64, count: usize) -> Result<MessagePage> {
    let wanted = |a: &AttachmentRow| ["image/", "video/"].iter().any(|k| a.kind.starts_with(k)) == (r.kind == "pictures");
    let mut before: Option<Id<AttachmentRow>> = r.after.as_deref().map(|a| a.parse().map_err(|_| invalid("`after` is not from the last reply."))).transpose()?;
    let mut found: Vec<(Id<AttachmentRow>, MessageRow)> = vec![];
    loop {
        let q = AttachmentRow::query().filter(AttachmentRow::CHAT_ID.eq(r.chat)).order(AttachmentRow::ID.desc()).limit(SOME);
        let some = s.all(match before {
            Some(id) => q.filter(AttachmentRow::ID.lt(id)),
            None => q,
        })?;
        before = some.last().map(|a| a.id);
        let ids = || some.iter().map(|a| a.message_id).collect::<Vec<_>>();
        // A message with several is there once, at the place of its newest one.
        let mut newest = HashMap::new();
        for a in s.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.is_in(ids())))?.into_iter().filter(wanted) {
            let id = newest.entry(a.message_id).or_insert(a.id);
            *id = a.id.max(*id);
        }
        let messages: HashMap<_, _> = s.all(MessageRow::query().filter(MessageRow::ID.is_in(ids())))?.into_iter().map(|m| (m.id, m)).collect();
        for a in some.iter().filter(|a| newest.get(&a.message_id) == Some(&a.id)) {
            // Recordings are neither.
            if let Some(m) = messages.get(&a.message_id).filter(|m| m.number.map_or(s.on_device(), |n| n > hidden) && m.kind != "voice" && m.deleted_at.is_none()) {
                found.push((a.id, m.clone()));
            }
        }
        if some.len() < SOME as usize || found.len() > count {
            break;
        }
    }
    let next = (found.len() > count).then(|| found[count - 1].0.to_string());
    found.truncate(count);
    pages(s, found.into_iter().map(|f| f.1).collect(), next)
}

pub fn starred(s: &impl Rows, r: ListStarred) -> Result<MessagePage> {
    let count = page(r.count);
    let mut q = StarRow::query().filter(StarRow::USER_ID.eq(s.user()?)).order(StarRow::AT.desc()).order(StarRow::MESSAGE_ID.desc());
    if let Some(after) = &r.after {
        let (at, id) = read_token::<MessageRow>(after)?;
        q = q.filter(StarRow::AT.lt(at).or(StarRow::AT.eq(at).and(StarRow::MESSAGE_ID.lt(id))));
    }
    let mut stars = s.all(q.limit(count as u32 + 1))?;
    let next = (stars.len() > count).then(|| token(stars[count - 1].at, stars[count - 1].message_id));
    stars.truncate(count);
    let mut messages = vec![];
    for star in stars {
        messages.extend(s.get::<MessageRow>(&star.message_id)?);
    }
    pages(s, messages, next)
}

pub fn search(s: &impl Rows, r: Search) -> Result<MessagePage> {
    if let Some(chat) = r.chat {
        chat_of(s, chat)?;
    }
    let text = r.text.trim();
    if text.is_empty() && r.sender.is_none() {
        return Err(invalid("What to look for is missing."));
    }
    let after = r.after.as_deref().map(read_token::<MessageRow>).transpose()?;
    // All but the words, the newest first.
    let all = || {
        let mut q = written().order(MessageRow::SENT_AT.desc()).order(MessageRow::ID.desc());
        if let Some(sender) = r.sender {
            q = q.filter(MessageRow::SENDER_ID.eq(sender));
        }
        match r.chat {
            Some(chat) => q = q.filter(MessageRow::CHAT_ID.eq(chat)).filter(above(s, cleared(s, chat)?)),
            None => {
                if let Some(f) = not_cleared(s)? {
                    q = q.filter(f);
                }
            }
        }
        if let Some((at, id)) = after {
            q = q.filter(MessageRow::SENT_AT.lt(at).or(MessageRow::SENT_AT.eq(at).and(MessageRow::ID.lt(id))));
        }
        Ok::<_, Error>(q)
    };
    let count = page(r.count);
    let find = |since: i64| {
        let q = all()?.filter(MessageRow::SENT_AT.ge(since)).limit(count as u32 + 1);
        s.all(if text.is_empty() { q } else { q.search(text) })
    };
    // A word that is nearly everywhere has so many results that sorting them takes long. Then the newest are enough.
    let mut found = find(after.map_or_else(now, |a| a.0).saturating_sub(NEWEST))?;
    if found.len() <= count {
        found = find(i64::MIN)?;
    }
    let next = (found.len() > count).then(|| token(found[count - 1].sent_at, found[count - 1].id));
    found.truncate(count);
    pages(s, found, next)
}

/// The newest first. `missed`: only those of others that the user did not take.
pub fn calls(s: &impl Rows, r: ListCalls) -> Result<CallPage> {
    let count = page(r.count);
    let mut q = CallRow::query().order(CallRow::STARTED_AT.desc()).order(CallRow::ID.desc());
    if r.missed {
        q = q.filter(CallRow::BY.ne(s.user()?)).filter(CallRow::STATE.is_in(["missed", "cancelled", "busy"].map(String::from)));
    }
    if let Some(after) = &r.after {
        let (at, id) = read_token::<CallRow>(after)?;
        q = q.filter(CallRow::STARTED_AT.lt(at).or(CallRow::STARTED_AT.eq(at).and(CallRow::ID.lt(id))));
    }
    let mut calls = s.all(q.limit(count as u32 + 1))?;
    let next = (calls.len() > count).then(|| token(calls[count - 1].started_at, calls[count - 1].id));
    calls.truncate(count);
    Ok(CallPage { calls, next })
}
