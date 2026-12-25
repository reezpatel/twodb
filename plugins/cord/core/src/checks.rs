//! What a user may change. Runs for methods and for edits that an app made offline.
use crate::{
    LARGEST_FILE, MESSAGES_A_MINUTE, MINUTE, MOST_FILES, MOST_MEMBERS, MOST_PINS, MOST_REACTIONS, REACTIONS_A_MINUTE, always_two, error, invalid, not_admin, not_found, not_yours, now,
    store::{Rows, Table},
    text::is_emoji,
    too_fast, too_many,
};
use chrono::NaiveTime;
use cord_api::*;
use twodb_contract::prelude::*;

const LONGEST_TEXT: usize = 40_000;

struct Change<'a, R> {
    old: Option<&'a R>,
    new: Option<&'a R>,
}
macro_rules! tables {
    ($($row:ty: $check:ident;)*) => {$(
        impl Table for $row {
            fn check(s: &impl Rows, old: Option<&Self>, new: Option<&Self>) -> Result<()> {
                $check(s, Change { old, new })
            }
        }
    )*};
}
tables! {
    PersonRow: person;
    ChatRow: chat;
    MemberRow: member;
    MessageRow: message;
    ReactionRow: reaction;
    AttachmentRow: attachment;
    PinRow: pin;
    ReceiptRow: receipt;
    MyChatRow: my_chat;
    MyThreadRow: my_thread;
    StarRow: star;
    PreferenceRow: preference;
    CallRow: call;
}

fn server_only() -> Error {
    error("cord.server_only", "This can only be changed by the server.")
}
fn never(why: &'static str) -> Error {
    error("cord.never", why)
}
fn line(text: &str, most: usize, what: &str) -> Result<()> {
    if text.chars().count() > most || text.contains(|c: char| c.is_control()) {
        return Err(invalid(format!("{what} is too long, or has more than one line.")));
    }
    Ok(())
}
fn one_of(value: &str, all: &[&str], what: &str) -> Result<()> {
    if all.contains(&value) { Ok(()) } else { Err(invalid(format!("{what} is one of: {}.", all.join(", ")))) }
}

pub fn chat_of(s: &impl Rows, id: Id<ChatRow>) -> Result<ChatRow> {
    s.get(&id)?.ok_or_else(not_found)
}
pub fn message_of(s: &impl Rows, id: Id<MessageRow>) -> Result<MessageRow> {
    s.get(&id)?.ok_or_else(not_found)
}
/// Of a group. Nobody is one in a direct chat.
pub fn is_admin(s: &impl Rows, chat: Id<ChatRow>) -> Result<bool> {
    Ok(s.get::<MemberRow>(&(chat, s.user()?))?.is_some_and(|m| m.admin))
}
/// Whether the user may write there, and pin.
pub fn may_write(s: &impl Rows, chat: Id<ChatRow>) -> Result<()> {
    if chat_of(s, chat)?.who_writes == "admins" && !is_admin(s, chat)? {
        return Err(error("cord.only_admins_write", "Only the admins write in this group."));
    }
    Ok(())
}
/// The message a row belongs to. It has to be in the same chat, and still there.
fn on(s: &impl Rows, message: Id<MessageRow>, chat: Id<ChatRow>) -> Result<MessageRow> {
    let m = s.get::<MessageRow>(&message)?.filter(|m| m.chat_id == chat).ok_or_else(not_found)?;
    if m.deleted_at.is_some() {
        return Err(error("cord.deleted", "The message was deleted."));
    }
    if m.kind == "notice" { Err(invalid("This is not a message of a person.")) } else { Ok(m) }
}
pub fn own(s: &impl Rows, user: UserId) -> Result<()> {
    if user == s.user()? { Ok(()) } else { Err(not_yours()) }
}

fn person(s: &impl Rows, c: Change<PersonRow>) -> Result<()> {
    let (Some(old), Some(new)) = (c.old, c.new) else { return Err(server_only()) };
    own(s, old.id)?;
    if (PersonRow { about: new.about.clone(), picture: new.picture, ..old.clone() }) != *new {
        return Err(server_only());
    }
    line(&new.about, 200, "The line about you")
}

fn chat(s: &impl Rows, c: Change<ChatRow>) -> Result<()> {
    // Deleting needs its method, as it cannot be undone.
    let Some(new) = c.new else { return Err(server_only()) };
    if new.kind == "direct" {
        if c.old.is_some() {
            return Err(always_two());
        }
        let (Some(one), Some(two)) = (new.one, new.two) else { return Err(invalid("A direct chat needs two people.")) };
        if one >= two || new.id != direct_chat(one, two) || new.created_by != s.user()? || ![one, two].contains(&new.created_by) {
            return Err(invalid("This is not a direct chat of yours."));
        }
        let plain = new.title.is_empty() && new.about.is_empty() && new.picture.is_none() && new.who_writes == "all";
        return if plain { Ok(()) } else { Err(invalid("A direct chat has no title, text, picture or rules.")) };
    }
    one_of(&new.kind, &["direct", "group"], "The kind of a chat")?;
    one_of(&new.who_writes, &["all", "admins"], "Who may write")?;
    if new.title.trim().is_empty() {
        return Err(invalid("The title is missing."));
    }
    line(&new.title, 100, "The title")?;
    if new.about.chars().count() > 2000 {
        return Err(invalid("The text about the group is too long."));
    }
    match c.old {
        None => {
            own(s, new.created_by)?;
            good_group_id(new.id)?;
            if new.one.is_some() || new.two.is_some() {
                return Err(invalid("Only a direct chat has two people."));
            }
            // What was written there would come back.
            if s.is_gone(new.id)? { Err(not_found()) } else { Ok(()) }
        }
        Some(old) => {
            let fixed = |c: &ChatRow| (c.kind.clone(), c.one, c.two, c.created_by, c.created_at);
            if fixed(old) != fixed(new) {
                return Err(never("This never changes."));
            }
            if is_admin(s, new.id)? { Ok(()) } else { Err(not_admin()) }
        }
    }
}

/// Without a time, it could be the id of a direct chat of two others, who then could not begin it any more.
pub fn good_group_id(id: Id<ChatRow>) -> Result<()> {
    if id.to_bytes()[..6] == [0; 6] { Err(invalid("This cannot be the id of a group.")) } else { Ok(()) }
}
fn admins(s: &impl Rows, chat: Id<ChatRow>) -> Result<u64> {
    s.count(MemberRow::query().filter(MemberRow::CHAT_ID.eq(chat)).filter(MemberRow::ADMIN.eq(true)))
}
fn member(s: &impl Rows, c: Change<MemberRow>) -> Result<()> {
    let me = s.user()?;
    let Some(row) = c.new.or(c.old) else { return Ok(()) };
    // Without this, somebody could put themselves into the direct chat of two others before it begins, as its id is known.
    let chat = chat_of(s, row.chat_id)?;
    match (c.old, c.new) {
        (None, Some(new)) => {
            own(s, new.added_by)?;
            if s.get::<PersonRow>(&new.user_id)?.is_none_or(|p| !p.active) {
                return Err(error("cord.not_found", "This person is not in the workspace."));
            }
            if chat.kind == "direct" {
                return if [chat.one, chat.two].contains(&Some(new.user_id)) && !new.admin { Ok(()) } else { Err(always_two()) };
            }
            match s.count(MemberRow::query().filter(MemberRow::CHAT_ID.eq(chat.id)))? {
                1 if new.user_id == me && new.admin && chat.created_by == me => Ok(()),
                1 => Err(invalid("Whoever makes a group is its first member and an admin.")),
                n if n > MOST_MEMBERS => Err(too_many(format!("A group has at most {MOST_MEMBERS} members."))),
                _ if is_admin(s, chat.id)? && new.user_id != me => Ok(()),
                // Every member adds others, but no admins. The new row is there already, so nobody can add themselves with it.
                _ if new.user_id != me && !new.admin && s.get::<MemberRow>(&(chat.id, me))?.is_some() => Ok(()),
                _ => Err(not_admin()),
            }
        }
        _ if chat.kind == "direct" => Err(always_two()),
        (Some(old), None) if old.user_id == me => Ok(()),
        (Some(_), None) => if is_admin(s, chat.id)? { Ok(()) } else { Err(not_admin()) },
        (Some(old), Some(new)) => {
            if (MemberRow { admin: new.admin, ..old.clone() }) != *new {
                return Err(never("This never changes."));
            }
            // One's own row is changed already.
            if !(if old.user_id == me { old.admin } else { is_admin(s, chat.id)? }) {
                return Err(not_admin());
            }
            if admins(s, chat.id)? == 0 { Err(invalid("A group needs an admin.")) } else { Ok(()) }
        }
        (None, None) => Ok(()),
    }
}

fn message(s: &impl Rows, c: Change<MessageRow>) -> Result<()> {
    let Some(new) = c.new else { return Err(never("A message stays, without its text.")) };
    if new.text.len() > LONGEST_TEXT {
        return Err(invalid("The text is too long."));
    }
    let Some(old) = c.old else { return new_message(s, new) };
    if (MessageRow { text: new.text.clone(), edited_at: new.edited_at, deleted_at: new.deleted_at, ..old.clone() }) != *new {
        return Err(never("Only the text of a message can be changed."));
    }
    if ["notice", "call"].contains(&&*old.kind) {
        return Err(server_only());
    }
    if old.deleted_at.is_some() {
        return Err(error("cord.deleted", "The message was deleted."));
    }
    let mine = old.sender_id == s.user()?;
    if new.deleted_at.is_some() {
        return if mine || is_admin(s, old.chat_id)? { Ok(()) } else { Err(not_yours()) };
    }
    if !mine {
        return Err(not_yours());
    }
    if new.text.trim().is_empty() && s.count(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(new.id)))? == 0 {
        return Err(invalid("The text is missing."));
    }
    Ok(())
}
fn new_message(s: &impl Rows, m: &MessageRow) -> Result<()> {
    own(s, m.sender_id)?;
    let server = m.number.is_some() || m.call_id.is_some() || m.notice.0.is_some() || m.via.is_some() || m.edited_at.is_some() || m.deleted_at.is_some();
    if server || ["call", "notice"].contains(&&*m.kind) {
        return Err(server_only());
    }
    one_of(&m.kind, &["text", "voice"], "The kind of a message")?;
    may_write(s, m.chat_id)?;
    let same_chat = |id: Id<MessageRow>| s.get::<MessageRow>(&id).map(|o| o.filter(|o| o.chat_id == m.chat_id && o.id != m.id));
    if let Some(id) = m.thread_id {
        let top = same_chat(id)?.ok_or_else(not_found)?;
        if top.thread_id.is_some() {
            return Err(error("cord.one_level", "A thread cannot be in a thread."));
        }
        if top.kind == "notice" {
            return Err(invalid("This is not a message of a person."));
        }
    } else if m.also_in_chat {
        return Err(invalid("Only a reply in a thread can be in the chat too."));
    }
    if let Some(id) = m.quote_id && same_chat(id)?.is_none_or(|q| q.kind == "notice") {
        return Err(not_found());
    }
    // By the time of the device, so whoever was offline for a day can send everything. The minute before and the one after, or
    // sending the newest first would get around it. In a strange order, twice as many are possible.
    let at = m.sent_at.min(now());
    let others = || MessageRow::query().filter(MessageRow::SENDER_ID.eq(m.sender_id)).filter(MessageRow::ID.ne(m.id)).filter(MessageRow::KIND.is_in(["text".to_string(), "voice".into()]));
    let before = others().filter(MessageRow::SENT_AT.gt(at.saturating_sub(MINUTE)).and(MessageRow::SENT_AT.le(at)));
    let after = others().filter(MessageRow::SENT_AT.ge(at).and(MessageRow::SENT_AT.lt(at.saturating_add(MINUTE))));
    if s.count(before)? >= MESSAGES_A_MINUTE || s.count(after)? >= MESSAGES_A_MINUTE { Err(too_fast()) } else { Ok(()) }
}

fn reaction(s: &impl Rows, c: Change<ReactionRow>) -> Result<()> {
    for r in [c.old, c.new].into_iter().flatten() {
        own(s, r.user_id)?;
    }
    let Some(r) = c.new else { return Ok(()) };
    if c.old.is_some() {
        return Err(never("A reaction never changes."));
    }
    on(s, r.message_id, r.chat_id)?;
    if !is_emoji(&r.emoji) {
        return Err(invalid("A reaction is one emoji."));
    }
    if s.count(ReactionRow::query().filter(ReactionRow::MESSAGE_ID.eq(r.message_id)).filter(ReactionRow::USER_ID.eq(r.user_id)))? > MOST_REACTIONS {
        return Err(too_many(format!("One person can give at most {MOST_REACTIONS} reactions to a message.")));
    }
    let at = r.at.min(now());
    let others = || ReactionRow::query().filter(ReactionRow::USER_ID.eq(r.user_id)).filter(ReactionRow::MESSAGE_ID.ne(r.message_id).or(ReactionRow::EMOJI.ne(&*r.emoji)));
    let before = others().filter(ReactionRow::AT.gt(at.saturating_sub(MINUTE)).and(ReactionRow::AT.le(at)));
    let after = others().filter(ReactionRow::AT.ge(at).and(ReactionRow::AT.lt(at.saturating_add(MINUTE))));
    if s.count(before)? >= REACTIONS_A_MINUTE || s.count(after)? >= REACTIONS_A_MINUTE { Err(too_fast()) } else { Ok(()) }
}

fn attachment(s: &impl Rows, c: Change<AttachmentRow>) -> Result<()> {
    let Some(row) = c.new else {
        let Some(old) = c.old else { return Ok(()) };
        let m = message_of(s, old.message_id)?;
        return if m.sender_id == s.user()? || is_admin(s, m.chat_id)? { Ok(()) } else { Err(not_yours()) };
    };
    own(s, on(s, row.message_id, row.chat_id)?.sender_id)?;
    if let Some(old) = c.old {
        return if old == row { Ok(()) } else { Err(server_only()) };
    }
    if row.arrived {
        return Err(server_only());
    }
    if row.file.is_none() {
        return Err(invalid("The file is missing."));
    }
    line(&row.name, 255, "The name of the file")?;
    if row.name.trim().is_empty() {
        return Err(invalid("The name of the file is missing."));
    }
    if !is_kind(&row.kind) {
        return Err(invalid("The kind of a file looks like image/png."));
    }
    if !(1..=LARGEST_FILE).contains(&row.size) {
        return Err(too_many(format!("A file has 1 byte to {} MB.", LARGEST_FILE >> 20)));
    }
    if [row.width, row.height, row.millis].into_iter().flatten().any(|n| !(0..=1 << 40).contains(&n)) {
        return Err(invalid("The width, height or length is wrong."));
    }
    line(&row.preview, 200, "The preview")?;
    line(&row.place, 100, "The place")?;
    if s.count(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(row.message_id)))? > MOST_FILES {
        return Err(too_many(format!("A message has at most {MOST_FILES} files.")));
    }
    Ok(())
}
fn is_kind(kind: &str) -> bool {
    let word = |w: &str| !w.is_empty() && w.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"!#$&^_.+-".contains(&b));
    kind.len() <= 100 && kind.split_once('/').is_some_and(|(a, b)| word(a) && word(b))
}

fn pin(s: &impl Rows, c: Change<PinRow>) -> Result<()> {
    let Some(row) = c.new.or(c.old) else { return Ok(()) };
    may_write(s, row.chat_id)?;
    let Some(new) = c.new else { return Ok(()) };
    if c.old.is_some() {
        return Err(never("A pin never changes."));
    }
    own(s, new.by)?;
    on(s, new.message_id, new.chat_id)?;
    if s.count(PinRow::query().filter(PinRow::CHAT_ID.eq(new.chat_id)))? > MOST_PINS {
        return Err(too_many(format!("At most {MOST_PINS} messages are pinned in a chat.")));
    }
    Ok(())
}

/// How far somebody is, and what only they see. All of it stays as long as they are in the chat.
fn stays<'a, R>(s: &impl Rows, c: &Change<'a, R>, user: impl Fn(&R) -> UserId) -> Result<&'a R> {
    for r in [c.old, c.new].into_iter().flatten() {
        own(s, user(r))?;
    }
    c.new.ok_or_else(|| never("This stays until you leave the chat."))
}
fn receipt(s: &impl Rows, c: Change<ReceiptRow>) -> Result<()> {
    let r = stays(s, &c, |r| r.user_id)?;
    chat_of(s, r.chat_id).map(drop)
}
fn my_chat(s: &impl Rows, c: Change<MyChatRow>) -> Result<()> {
    let r = stays(s, &c, |r| r.user_id)?;
    chat_of(s, r.chat_id).map(drop)
}
fn my_thread(s: &impl Rows, c: Change<MyThreadRow>) -> Result<()> {
    let r = stays(s, &c, |r| r.user_id)?;
    let top = s.get::<MessageRow>(&r.message_id)?.filter(|m| m.chat_id == r.chat_id && m.kind != "notice").ok_or_else(not_found)?;
    if top.thread_id.is_some() { Err(error("cord.one_level", "A thread cannot be in a thread.")) } else { Ok(()) }
}
fn star(s: &impl Rows, c: Change<StarRow>) -> Result<()> {
    for r in [c.old, c.new].into_iter().flatten() {
        own(s, r.user_id)?;
    }
    let Some(new) = c.new else { return Ok(()) };
    if c.old.is_some() {
        return Err(never("A star never changes."));
    }
    on(s, new.message_id, new.chat_id).map(drop)
}
fn preference(s: &impl Rows, c: Change<PreferenceRow>) -> Result<()> {
    for p in [c.old, c.new].into_iter().flatten() {
        own(s, p.user_id)?;
    }
    let Some(new) = c.new else { return Err(never("Settings are not deleted.")) };
    if new.id != preference_id(new.user_id) {
        return Err(invalid("This is not the id of your settings."));
    }
    one_of(&new.preview, &["all", "name", "nothing"], "What a notification shows")?;
    let time = |t: &Option<String>| t.as_ref().is_none_or(|t| t.len() == 5 && NaiveTime::parse_from_str(t, "%H:%M").is_ok());
    if new.quiet_from.is_some() != new.quiet_to.is_some() || !time(&new.quiet_from) || !time(&new.quiet_to) {
        return Err(invalid("Quiet hours have two times such as 22:00."));
    }
    if new.time_zone.parse::<chrono_tz::Tz>().is_err() { Err(invalid("This time zone is not known.")) } else { Ok(()) }
}
fn call(_: &impl Rows, _: Change<CallRow>) -> Result<()> {
    Err(server_only())
}

#[cfg(test)]
mod tests {
    #[test]
    fn kinds_of_files() {
        for yes in ["image/png", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "image/svg+xml", "audio/x-m4a"] {
            assert!(super::is_kind(yes), "{yes}");
        }
        for no in ["", "image", "/png", "image/", "Image/png", "image/png; x", "a/b/c", "image/\n"] {
            assert!(!super::is_kind(no), "{no}");
        }
    }
}
