//! What follows from a change, by a method or by an app that was offline, in the same transaction. It sees all rows, and what it
//! writes is neither checked nor followed.
use crate::{Cord, Tx, live::Told, methods::text_of, tables::{GoneRow, MentionRow}, upkeep};
use cord_api::*;
use cord_core::{ALL_BY_ANYBODY, chats::new_mine, now, people, text::{mentions, mentions_all}};
use std::collections::BTreeSet;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Cord>) {
    r.on_change(|tx, _: &Change<PersonRow>| tell_all(tx));
    r.on_change(chat);
    r.on_change(|tx, c: &Change<MemberRow>| match c {
        Change { old: None, new: Some(new) } => member_added(tx, new),
        Change { old: Some(old), new: None } => member_gone(tx, old, tx.user()?),
        Change { old: Some(old), new: Some(new) } if new.admin && !old.admin => notice(tx, new.chat_id, tx.user()?, Notice::MadeAdmin { user: new.user_id }),
        Change { new: Some(new), .. } => changed(tx, new.chat_id, None),
        _ => Ok(()),
    });
    r.on_change(|tx, c: &Change<MessageRow>| match c {
        Change { old: None, new: Some(new) } => message_added(tx, new.clone()),
        Change { old: Some(old), new: Some(new) } => message_changed(tx, old, new),
        _ => Ok(()),
    });
    r.on_change(reaction);
    r.on_change(|tx, c: &Change<AttachmentRow>| match c {
        Change { old: Some(old), new: None } => file_gone(tx, old),
        Change { new: Some(new), .. } => changed(tx, new.chat_id, Some(new.message_id)),
        _ => Ok(()),
    });
    r.on_change(pin);
    r.on_change(receipt);
    r.on_change(my_chat);
    r.on_change(my_thread);
    r.on_change(star);
    r.on_change(preference);
}

/// In `MentionRow`, for `<@all>`.
pub fn everybody() -> UserId {
    Id::derived("cord.everybody", "")
}
/// Nothing from a device is later than now.
fn past(at: i64) -> i64 {
    at.min(now())
}

//== Who hears of it
pub fn members(tx: &Tx, chat: Id<ChatRow>) -> Result<Vec<MemberRow>> {
    tx.all(MemberRow::query().filter(MemberRow::CHAT_ID.eq(chat)).order(MemberRow::JOINED_AT.asc()))
}
fn users(tx: &Tx, chat: Id<ChatRow>) -> Result<Vec<UserId>> {
    Ok(members(tx, chat)?.into_iter().map(|m| m.user_id).collect())
}
pub fn changed(tx: &Tx, chat: Id<ChatRow>, message: Option<Id<MessageRow>>) -> Result<()> {
    tx.tell(users(tx, chat)?, Told::News(Happened::Changed { chat, message }));
    Ok(())
}
fn tell_me(tx: &Tx, chat: Id<ChatRow>, message: Option<Id<MessageRow>>) -> Result<()> {
    tx.tell([tx.user()?], Told::News(Happened::Changed { chat, message }));
    Ok(())
}
pub fn tell_all(tx: &Tx) -> Result<()> {
    tx.tell(tx.members()?.into_iter().map(|m| m.user), Told::News(Happened::ChangedElsewhere));
    Ok(())
}

//== Chats
fn chat(tx: &Tx, c: &Change<ChatRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    let Some(old) = &c.old else {
        return tx.edit(&new.id, |c: &mut ChatRow| c.created_at = past(c.created_at)).map(drop);
    };
    if old.title != new.title {
        notice(tx, new.id, tx.user()?, Notice::Titled { title: new.title.clone() })?;
    }
    if old.picture != new.picture {
        notice(tx, new.id, tx.user()?, Notice::Pictured)?;
    }
    changed(tx, new.id, None)
}

fn is_active(tx: &Tx, user: UserId) -> Result<bool> {
    Ok(tx.get::<PersonRow>(&user)?.is_some_and(|p| p.active))
}
fn member_added(tx: &Tx, new: &MemberRow) -> Result<()> {
    let Some(chat) = tx.get::<ChatRow>(&new.chat_id)? else { return Ok(()) };
    if past(new.joined_at) != new.joined_at {
        tx.edit(&new.key(), |m: &mut MemberRow| m.joined_at = now())?;
    }
    let all = members(tx, chat.id)?;
    if chat.kind == "direct" {
        // So nobody writes to somebody who does not get it.
        for user in [chat.one, chat.two].into_iter().flatten() {
            if all.iter().all(|m| m.user_id != user) && is_active(tx, user)? {
                tx.insert(&MemberRow { user_id: user, ..new.clone() })?;
            }
        }
    } else if all.len() == 1 {
        notice(tx, chat.id, new.user_id, Notice::Created)?;
    } else {
        if new.user_id != new.added_by {
            begin_reading(tx, new)?;
        }
        notice(tx, chat.id, new.added_by, Notice::Added { user: new.user_id })?;
    }
    changed(tx, chat.id, None)?;
    // They see each other now.
    tx.tell(users(tx, chat.id)?, Told::Presence);
    Ok(())
}
/// What was written before somebody was added is not new for them.
fn begin_reading(tx: &Tx, new: &MemberRow) -> Result<()> {
    if tx.get::<MyChatRow>(&(new.user_id, new.chat_id))?.is_some() {
        return Ok(());
    }
    // An app that was offline may send the first messages before the members.
    let since = MessageRow::query().filter(MessageRow::CHAT_ID.eq(new.chat_id)).filter(MessageRow::SENDER_ID.eq(new.added_by)).filter(MessageRow::KIND.ne("notice"));
    let first = tx.first(since.filter(MessageRow::SENT_AT.ge(new.joined_at)).order(MessageRow::NUMBER.asc()))?;
    let read = first.and_then(|m| m.number).map_or_else(|| last_number(tx, new.chat_id), |n| Ok(n - 1))?;
    tx.insert(&new_mine(new.user_id, new.chat_id, read))
}

/// Somebody left or was removed by `by`. The row is gone already.
pub fn member_gone(tx: &Tx, old: &MemberRow, by: UserId) -> Result<()> {
    let (chat, user) = (old.chat_id, old.user_id);
    forget(tx, chat, user)?;
    // Their devices take the chat away.
    tx.tell([user], Told::News(Happened::Changed { chat, message: None }));
    tx.tell(users(tx, chat)?.into_iter().chain([user]), Told::Presence);
    if tx.get::<ChatRow>(&chat)?.is_none_or(|c| c.kind == "direct") {
        return changed(tx, chat, None);
    }
    let mut left = members(tx, chat)?;
    let mut people = vec![];
    for m in left.drain(..) {
        if tx.get::<PersonRow>(&m.user_id)?.is_some_and(|p| p.kind == "person") {
            people.push(m);
        }
    }
    let Some(oldest) = people.first() else { return delete_group(tx, chat) };
    notice(tx, chat, by, if by == user { Notice::Left } else { Notice::Removed { user } })?;
    if people.iter().all(|m| !m.admin) {
        tx.edit(&oldest.key(), |m: &mut MemberRow| m.admin = true)?;
        notice(tx, chat, by, Notice::MadeAdmin { user: oldest.user_id })?;
    }
    changed(tx, chat, None)
}
/// What somebody had for themselves in a chat.
fn forget(tx: &Tx, chat: Id<ChatRow>, user: UserId) -> Result<()> {
    if tx.get::<MyChatRow>(&(user, chat))?.is_some() {
        tx.delete::<MyChatRow>(&(user, chat))?;
    }
    if tx.get::<ReceiptRow>(&(chat, user))?.is_some() {
        tx.delete::<ReceiptRow>(&(chat, user))?;
    }
    for t in tx.all(MyThreadRow::query().filter(MyThreadRow::USER_ID.eq(user)).filter(MyThreadRow::CHAT_ID.eq(chat)))? {
        tx.delete::<MyThreadRow>(&t.key())?;
    }
    for s in tx.all(StarRow::query().filter(StarRow::USER_ID.eq(user)).filter(StarRow::CHAT_ID.eq(chat)))? {
        tx.delete::<StarRow>(&s.key())?;
    }
    Ok(())
}
/// It is gone for everybody at once. The messages go in steps.
pub fn delete_group(tx: &Tx, chat: Id<ChatRow>) -> Result<()> {
    changed(tx, chat, None)?;
    tx.tell(users(tx, chat)?, Told::Presence);
    for m in members(tx, chat)? {
        tx.delete::<MemberRow>(&m.key())?;
    }
    if tx.get::<ChatRow>(&chat)?.is_some() {
        tx.delete::<ChatRow>(&chat)?;
    }
    if tx.get::<GoneRow>(&chat)?.is_none() {
        tx.insert(&GoneRow { id: chat })?;
    }
    tx.enqueue(upkeep::clear_job(chat))
}

//== Messages
pub fn last_number(tx: &Tx, chat: Id<ChatRow>) -> Result<i64> {
    Ok(tx.first(MessageRow::query().filter(MessageRow::CHAT_ID.eq(chat)).order(MessageRow::NUMBER.desc()))?.and_then(|m| m.number).unwrap_or(0))
}
/// Something the server writes: it gets a number, and nobody is notified.
pub fn write(tx: &Tx, m: MessageRow) -> Result<()> {
    let number = last_number(tx, m.chat_id)? + 1;
    tx.insert(&MessageRow { number: Some(number), ..m })?;
    changed(tx, m.chat_id, Some(m.id))
}
fn notice(tx: &Tx, chat: Id<ChatRow>, by: UserId, what: Notice) -> Result<()> {
    write(tx, MessageRow { kind: "notice".into(), notice: Json(Some(what)), ..text_of(Id::new(), chat, by, String::new()) })
}

fn message_added(tx: &Tx, m: MessageRow) -> Result<()> {
    let via = match tx.caller() {
        Principal::Plugin(id) | Principal::Agent { plugin: id, .. } => Some(id.to_string()),
        _ => None,
    };
    let number = last_number(tx, m.chat_id)? + 1;
    let m = tx.edit(&m.id, |m: &mut MessageRow| (m.number, m.via, m.sent_at) = (Some(number), via, past(m.sent_at)))?;
    changed(tx, m.chat_id, Some(m.id))?;
    if let Some(top) = m.thread_id && let Some(top) = tx.get::<MessageRow>(&top)? {
        // Not again for somebody who switched it off.
        if tx.get::<MemberRow>(&(m.chat_id, top.sender_id))?.is_some() && tx.get::<MyThreadRow>(&(top.sender_id, top.id))?.is_none() {
            follow(tx, top.sender_id, &top, 0)?;
        }
        follow(tx, m.sender_id, &top, number)?;
        changed(tx, m.chat_id, Some(top.id))?;
    }
    named(tx, &m)?;
    tx.enqueue(Notify { message: m.id })?;
    tx.emit_about(MessageSent { message: m.id, chat: m.chat_id, sender: m.sender_id }, &m)
}
fn message_changed(tx: &Tx, old: &MessageRow, new: &MessageRow) -> Result<()> {
    let m = if new.deleted_at.is_some() {
        empty(tx, new.id)?;
        tx.edit(&new.id, |m: &mut MessageRow| (m.text, m.edited_at, m.deleted_at) = (String::new(), None, Some(now())))?
    } else if old.text != new.text {
        tx.edit(&new.id, |m: &mut MessageRow| m.edited_at = Some(now()))?
    } else {
        tx.edit(&new.id, |m: &mut MessageRow| m.edited_at = old.edited_at)?
    };
    named(tx, &m)?;
    changed(tx, m.chat_id, Some(m.id))?;
    m.thread_id.map_or(Ok(()), |top| changed(tx, m.chat_id, Some(top)))
}
/// Everything that belongs to a message goes with it. Its thread stays.
fn empty(tx: &Tx, id: Id<MessageRow>) -> Result<()> {
    for a in tx.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(id)))? {
        tx.delete::<AttachmentRow>(&a.id)?;
    }
    for r in tx.all(ReactionRow::query().filter(ReactionRow::MESSAGE_ID.eq(id)))? {
        tx.delete::<ReactionRow>(&r.key())?;
    }
    for s in tx.all(StarRow::query().filter(StarRow::MESSAGE_ID.eq(id)))? {
        tx.delete::<StarRow>(&s.key())?;
    }
    if let Some(m) = tx.get::<MessageRow>(&id)? && tx.get::<PinRow>(&(m.chat_id, id))?.is_some() {
        tx.delete::<PinRow>(&(m.chat_id, id))?;
    }
    Ok(())
}
/// Whether `<@all>` in it counts.
pub fn is_for_all(tx: &Tx, m: &MessageRow) -> Result<bool> {
    if m.forwarded || !mentions_all(&m.text) || tx.get::<ChatRow>(&m.chat_id)?.is_none_or(|c| c.kind != "group") {
        return Ok(false);
    }
    let all = members(tx, m.chat_id)?;
    Ok(all.len() <= ALL_BY_ANYBODY || all.iter().any(|a| a.user_id == m.sender_id && a.admin))
}
/// Remembers who is named in the message. In a thread, they follow it from now on.
fn named(tx: &Tx, m: &MessageRow) -> Result<()> {
    let old = tx.all(MentionRow::query().filter(MentionRow::MESSAGE_ID.eq(m.id)))?;
    for r in &old {
        tx.delete::<MentionRow>(&r.key())?;
    }
    if m.forwarded {
        return Ok(());
    }
    let (all, number) = (is_for_all(tx, m)?, m.number.unwrap_or(0));
    let there = users(tx, m.chat_id)?;
    let named: BTreeSet<_> = if all { there.into_iter().collect() } else { mentions(&m.text).into_iter().filter(|u| there.contains(u)).collect() };
    if let Some(top) = m.thread_id && let Some(top) = tx.get::<MessageRow>(&top)? {
        for user in named.iter().filter(|u| **u != m.sender_id) {
            follow(tx, *user, &top, number - 1)?;
        }
        if !m.also_in_chat {
            return Ok(());
        }
    }
    for user in if all { [everybody()].into() } else { named } {
        tx.insert(&MentionRow { message_id: m.id, user_id: user, chat_id: m.chat_id, number, sender_id: m.sender_id })?;
    }
    Ok(())
}
/// `read`: what was there before is not new for them.
fn follow(tx: &Tx, user: UserId, top: &MessageRow, read: i64) -> Result<()> {
    match tx.get::<MyThreadRow>(&(user, top.id))? {
        Some(t) if t.follows => Ok(()),
        Some(t) => tx.edit(&t.key(), |t: &mut MyThreadRow| (t.follows, t.read) = (true, t.read.max(read))).map(drop),
        None => tx.insert(&MyThreadRow { user_id: user, message_id: top.id, chat_id: top.chat_id, follows: true, read }),
    }
}

fn reaction(tx: &Tx, c: &Change<ReactionRow>) -> Result<()> {
    if let Some(r) = c.new.as_ref().filter(|r| r.at != past(r.at)) {
        tx.edit(&r.key(), |r: &mut ReactionRow| r.at = now())?;
    }
    c.new.as_ref().or(c.old.as_ref()).map_or(Ok(()), |r| changed(tx, r.chat_id, Some(r.message_id)))
}
pub fn arrived(tx: &Tx, id: Id<AttachmentRow>) -> Result<()> {
    let Some(a) = tx.get::<AttachmentRow>(&id)?.filter(|a| !a.arrived) else { return Ok(()) };
    tx.edit(&id, |a: &mut AttachmentRow| a.arrived = true)?;
    changed(tx, a.chat_id, Some(a.message_id))
}
/// A message with nothing in it counts as deleted.
pub fn file_gone(tx: &Tx, a: &AttachmentRow) -> Result<()> {
    let others = tx.count(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(a.message_id)))?;
    if others == 0 && tx.get::<MessageRow>(&a.message_id)?.is_some_and(|m| m.text.trim().is_empty() && m.deleted_at.is_none()) {
        empty(tx, a.message_id)?;
        tx.edit(&a.message_id, |m: &mut MessageRow| (m.text, m.deleted_at) = (String::new(), Some(now())))?;
    }
    changed(tx, a.chat_id, Some(a.message_id))
}
fn pin(tx: &Tx, c: &Change<PinRow>) -> Result<()> {
    if let Some(p) = &c.new {
        tx.edit(&p.key(), |p: &mut PinRow| p.at = past(p.at))?;
        notice(tx, p.chat_id, p.by, Notice::Pinned { message: p.message_id })?;
    }
    c.new.as_ref().or(c.old.as_ref()).map_or(Ok(()), |p| changed(tx, p.chat_id, None))
}

//== How far somebody is, and settings
fn preference_of(tx: &Tx, user: UserId) -> Result<PreferenceRow> {
    Ok(tx.get(&preference_id(user))?.unwrap_or_else(|| people::standard(user)))
}
/// Whether this user shows and sees "is typing", "online" and "last seen".
pub fn shows_presence(tx: &Tx, user: UserId) -> Result<bool> {
    Ok(preference_of(tx, user)?.presence)
}
fn receipt(tx: &Tx, c: &Change<ReceiptRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    let (last, shown) = (last_number(tx, new.chat_id)?, preference_of(tx, new.user_id)?.receipts);
    let row = tx.edit(&new.key(), |r: &mut ReceiptRow| (r.delivered, r.read) = (r.delivered.clamp(0, last), if shown { r.read.clamp(0, last) } else { 0 }))?;
    if c.old.as_ref() == Some(&row) { Ok(()) } else { tell_receipt(tx, row) }
}
/// Those who do not show how far they are do not see it of others.
fn tell_receipt(tx: &Tx, row: ReceiptRow) -> Result<()> {
    for user in users(tx, row.chat_id)? {
        let read = if user == row.user_id || preference_of(tx, user)?.receipts { row.read } else { 0 };
        tx.tell([user], Told::News(Happened::Receipt { receipt: ReceiptRow { read, ..row.clone() } }));
    }
    Ok(())
}
fn my_chat(tx: &Tx, c: &Change<MyChatRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    let last = last_number(tx, new.chat_id)?;
    let m = tx.edit(&new.key(), |m: &mut MyChatRow| (m.read, m.cleared) = (m.read.clamp(0, last), m.cleared.clamp(0, last)))?;
    if m.cleared > c.old.as_ref().map_or(0, |o| o.cleared) {
        // What is not shown any more is not new either.
        let threads = MyThreadRow::query().filter(MyThreadRow::USER_ID.eq(m.user_id)).filter(MyThreadRow::CHAT_ID.eq(m.chat_id));
        for t in tx.all(threads.filter(MyThreadRow::READ.lt(m.cleared)))? {
            tx.edit(&t.key(), |t: &mut MyThreadRow| t.read = m.cleared)?;
        }
    }
    tell_me(tx, new.chat_id, None)
}
fn my_thread(tx: &Tx, c: &Change<MyThreadRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    let last = last_number(tx, new.chat_id)?;
    tx.edit(&new.key(), |t: &mut MyThreadRow| t.read = t.read.clamp(0, last))?;
    tell_me(tx, new.chat_id, Some(new.message_id))
}
fn star(tx: &Tx, c: &Change<StarRow>) -> Result<()> {
    if let Some(s) = &c.new {
        tx.edit(&s.key(), |s: &mut StarRow| s.at = past(s.at))?;
    }
    c.new.as_ref().or(c.old.as_ref()).map_or(Ok(()), |s| tell_me(tx, s.chat_id, Some(s.message_id)))
}
fn preference(tx: &Tx, c: &Change<PreferenceRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    let me = new.user_id;
    if !new.receipts {
        for r in tx.all(ReceiptRow::query().filter(ReceiptRow::USER_ID.eq(me)).filter(ReceiptRow::READ.gt(0)))? {
            let row = tx.edit(&r.key(), |r: &mut ReceiptRow| r.read = 0)?;
            tell_receipt(tx, row)?;
        }
    }
    if new.presence != c.old.as_ref().is_none_or(|o| o.presence) {
        tx.tell(contacts(tx, me)?.into_iter().chain([me]), Told::Presence);
    }
    tx.tell([me], Told::News(Happened::ChangedElsewhere));
    Ok(())
}
/// Everybody with whom this user has a chat.
pub fn contacts(tx: &Tx, user: UserId) -> Result<BTreeSet<UserId>> {
    let chats: Vec<_> = tx.all(MemberRow::query().filter(MemberRow::USER_ID.eq(user)))?.into_iter().map(|m| m.chat_id).collect();
    let mut all: BTreeSet<_> = tx.all(MemberRow::query().filter(MemberRow::CHAT_ID.is_in(chats)))?.into_iter().map(|m| m.user_id).collect();
    all.remove(&user);
    Ok(all)
}
