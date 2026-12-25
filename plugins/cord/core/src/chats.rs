//! Making and changing chats. The rules are in `checks`; what follows from it, such as notices, does the server.
use crate::{
    checks::{chat_of, good_group_id, own},
    info::get_chat,
    not_found, now,
    store::{Changes, save},
};
use cord_api::*;
use twodb_contract::prelude::*;

/// Nothing happens if they are there already.
fn member(s: &impl Changes, chat: Id<ChatRow>, user: UserId, admin: bool) -> Result<()> {
    if s.get::<MemberRow>(&(chat, user))?.is_some() {
        return Ok(());
    }
    s.insert(&MemberRow { chat_id: chat, user_id: user, admin, added_by: s.user()?, joined_at: now() })
}

pub fn open_direct(s: &impl Changes, r: OpenDirect) -> Result<ChatInfo> {
    let me = s.user()?;
    let id = direct_chat(me, r.user);
    if s.get::<ChatRow>(&id)?.is_none() {
        // In this order, so a wrong person leaves nothing behind.
        let (one, two) = (me.min(r.user), me.max(r.user));
        s.insert(&ChatRow { id, kind: "direct".into(), one: Some(one), two: Some(two), title: String::new(), about: String::new(), picture: None, who_writes: "all".into(), created_by: me, created_at: now() })?;
        member(s, id, me, false)?;
        member(s, id, r.user, false)?;
    }
    get_chat(s, GetChat { id })
}
pub fn create_group(s: &impl Changes, r: CreateGroup) -> Result<ChatInfo> {
    let me = s.user()?;
    // Before looking, so nobody learns whether two others have a chat.
    good_group_id(r.id)?;
    if s.get::<ChatRow>(&r.id)?.is_none() {
        s.insert(&ChatRow { id: r.id, kind: "group".into(), one: None, two: None, title: r.title.trim().into(), about: String::new(), picture: None, who_writes: "all".into(), created_by: me, created_at: now() })?;
        member(s, r.id, me, true)?;
        add_members(s, AddMembers { chat: r.id, users: r.members })?;
    }
    get_chat(s, GetChat { id: r.id })
}
pub fn save_chat(s: &impl Changes, r: SaveChat) -> Result<()> {
    chat_of(s, r.chat.id)?;
    s.edit(&r.chat.id, |c: &mut ChatRow| *c = ChatRow { title: r.chat.title.trim().into(), ..r.chat.clone() }).map(drop)
}
/// Those who are there already do no harm.
pub fn add_members(s: &impl Changes, r: AddMembers) -> Result<()> {
    chat_of(s, r.chat)?;
    for user in r.users {
        member(s, r.chat, user, false)?;
    }
    Ok(())
}
pub fn remove_member(s: &impl Changes, r: RemoveMember) -> Result<()> {
    chat_of(s, r.chat)?;
    let key = (r.chat, r.user);
    if s.get::<MemberRow>(&key)?.is_some() { s.delete::<MemberRow>(&key) } else { Ok(()) }
}
pub fn leave(s: &impl Changes, r: LeaveChat) -> Result<()> {
    remove_member(s, RemoveMember { chat: r.chat, user: s.user()? })
}
pub fn set_admin(s: &impl Changes, r: SetAdmin) -> Result<()> {
    s.get::<MemberRow>(&(r.chat, r.user))?.ok_or_else(not_found)?;
    s.edit(&(r.chat, r.user), |m: &mut MemberRow| m.admin = r.admin).map(drop)
}

/// Positions only go up, so an app that knows less does no harm.
pub fn save_mine(s: &impl Changes, r: SaveMine) -> Result<()> {
    own(s, r.mine.user_id)?;
    let old = s.get::<MyChatRow>(&r.mine.key())?;
    let (read, cleared) = old.map_or((0, 0), |o| (o.read, o.cleared));
    save(s, MyChatRow { read: r.mine.read.max(read), cleared: r.mine.cleared.max(cleared), ..r.mine })
}
/// Before somebody chose anything.
pub fn new_mine(user: UserId, chat: Id<ChatRow>, read: i64) -> MyChatRow {
    MyChatRow { user_id: user, chat_id: chat, read, cleared: 0, unread_mark: false, pinned: false, archived: false, muted_until: None, mentions: true }
}
