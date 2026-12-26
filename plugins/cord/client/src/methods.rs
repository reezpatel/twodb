//! Which methods are answered here, and how.
use crate::{Cord, store::{Copy, Edit}};
use cord_api::*;
use cord_core::{chats, checks::message_of, error, info, invalid, messages, not_found, now, people, store::{Changes, Rows}, threads, too_many};
use serde_json::{Map, Value as Json};
use twodb_contract::{Json as Json_, Method, Request, prelude::*};

/// Another edit may come in while the first is sent.
const TRIES: usize = 3;
/// At most so many messages into so many chats, as on the server.
const MOST_FORWARDED: usize = 30;
/// Everything has to be sent first, then it can be tried again. [`Cord::change`] does that by itself.
const SEND_FIRST: &str = "cord.send_first";

/// As on the server: a request without fields may be `{}`, `null` or nothing.
pub(crate) fn read<M: Request>(v: Json) -> Result<M> {
    read_plain(v)
}
pub(crate) fn read_plain<M: serde::de::DeserializeOwned>(v: Json) -> Result<M> {
    let v = if v.is_null() { Json::Object(Map::new()) } else { v };
    serde_json::from_value(v).map_err(|e| Error::new("invalid_params", e.to_string()))
}
/// The codes of the framework mean the same as ours, as on the server.
pub(crate) fn ours(e: Error) -> Error {
    match &*e.code {
        "not_found" | "forbidden" => not_found(),
        "already_exists" => invalid("This id is taken."),
        _ => e,
    }
}
/// The disk may be slow, and others wait.
pub(crate) async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.unwrap_or_else(|e| Err(Error::internal(e)))
}

impl Cord {
    async fn read<M: Method, T: Send + 'static>(&self, r: M, f: impl FnOnce(&Copy, M) -> Result<T> + Send + 'static) -> Result<T> {
        let w = self.w.clone();
        blocking(move || w.read(|rows| f(&Copy(rows), r)).map_err(ours)).await
    }
    async fn change<M: Method + Clone>(&self, r: M, f: fn(&Edit, M) -> Result<M::Output>) -> Result<M::Output> {
        for n in 1.. {
            let (w, r) = (self.w.clone(), r.clone());
            match blocking(move || w.edit(|tx| f(&Edit(tx), r)).map_err(ours)).await {
                Err(e) if e.code == SEND_FIRST && n < TRIES => self.w.sync_now().await?,
                done => return done,
            }
        }
        unreachable!("the last try returns")
    }
    /// Only the server can do it. It has to know everything first, and what it did comes back at once.
    async fn on_server<M: Method>(&self, r: M) -> Result<M::Output> {
        self.w.sync_now().await?;
        let done = self.w.call_in(r, &[]).await?;
        // It is done, whether that can be seen here at once or not.
        let _ = self.w.sync_now().await;
        Ok(done)
    }
}

macro_rules! methods {
    ($($(#[$doc:meta])* $how:ident $name:ident: $request:ident $(=> $f:path)?;)*) => {
        impl Cord {
            $($(#[$doc])*
            pub async fn $name(&self, r: $request) -> Result<<$request as Returns>::Output> {
                self.$how(r $(, |s, r| $f(s, r))?).await
            })*

            /// Cord has no spaces, so they only matter for the methods of others, which go to the server.
            pub async fn call_json_in(&self, method: &str, params: Json, spaces: &[SpaceId]) -> Result<Json> {
                match method {
                    $(<$request as Request>::NAME => {
                        let done = self.$name(read::<$request>(params)?).await?;
                        serde_json::to_value(done).map_err(Error::internal)
                    })*
                    "kernel.members" => {
                        let w = self.w.clone();
                        blocking(move || w.read(|r| serde_json::to_value(r.members()?).map_err(Error::internal))).await
                    }
                    _ if method.starts_with("cord.device.") => match self.call_device(method, params).await {
                        Some(done) => done,
                        None => Err(Error::new("method.unknown", "There is no such method.")),
                    },
                    _ => self.w.call_json_in(method, params, spaces).await,
                }
            }
        }
    };
}
methods! {
    /// `calls` is always false: whether the server can do them, only it knows.
    read start: Start => start;
    read get_chat: GetChat => info::get_chat;
    change open_direct: OpenDirect => chats::open_direct;
    change create_group: CreateGroup => chats::create_group;
    change save_chat: SaveChat => chats::save_chat;
    change add_members: AddMembers => chats::add_members;
    /// Oneself: the same as leaving.
    remove_or_leave remove_member: RemoveMember => chats::remove_member;
    /// Needs the network to take it from oneself, or the server would refuse what was done as an admin before.
    admin_or_ask set_admin: SetAdmin => chats::set_admin;
    /// Needs the network. The server gets what was deleted first, and would refuse all messages that wait.
    on_server leave: LeaveChat;
    /// Needs the network.
    on_server delete_chat: DeleteChat;
    change save_mine: SaveMine => save_mine;
    read media: ListMedia => messages::media;
    read list_messages: ListMessages => messages::list;
    /// With files, use [`send_with_files`](Cord::send_with_files).
    change send: SendMessage => send;
    /// Needs the network. It is called by itself for files that were sent here.
    on_server uploaded: Uploaded;
    change edit_message: EditMessage => messages::edit;
    /// Needs the network if the message was not sent yet and already has replies.
    change delete_message: DeleteMessage => delete_message;
    change react: React => messages::react;
    change star: Star => messages::star;
    change pin: Pin => messages::pin;
    /// Needs the network if a message has files: the server copies them.
    forward_or_ask forward: Forward => forward;
    read receipts: GetReceipts => info::receipts;
    read starred: ListStarred => messages::starred;
    change mark_read: MarkRead => messages::mark_read;
    /// It is called by itself after each sync.
    change mark_arrived: MarkArrived => messages::mark_arrived;
    read search: Search => messages::search;
    read list_threads: ListThreads => threads::list;
    /// Not to follow it needs the network if one's own answer in it was not sent yet.
    change follow_thread: FollowThread => follow;
    change save_person: SavePerson => people::save_person;
    change save_preference: SavePreference => people::save_preference;
    read list_calls: ListCalls => messages::calls;
}

fn start(s: &Copy, _: Start) -> Result<Overview> {
    info::start(s, false)
}

impl Cord {
    async fn remove_or_leave(&self, r: RemoveMember, f: fn(&Edit, RemoveMember) -> Result<()>) -> Result<()> {
        if r.user == self.w.home().user { self.on_server(r).await } else { self.change(r, f).await }
    }
    async fn admin_or_ask(&self, r: SetAdmin, f: fn(&Edit, SetAdmin) -> Result<()>) -> Result<()> {
        if r.user == self.w.home().user && !r.admin { self.on_server(r).await } else { self.change(r, f).await }
    }
    async fn forward_or_ask(&self, r: Forward, f: fn(&Edit, Forward) -> Result<()>) -> Result<()> {
        let has_files = |s: &Copy, r: Forward| Ok(s.count(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.is_in(r.messages)))? > 0);
        if self.read(r.clone(), has_files).await? { self.on_server(r).await } else { self.change(r, f).await }
    }
}

/// Whoever answers follows the thread again, as on the server.
pub(crate) fn send(s: &Edit, r: SendMessage) -> Result<MessageInfo> {
    let (top, info) = (r.message.thread_id, messages::send(s, r)?);
    if let Some(top) = top && s.get::<MyThreadRow>(&(info.message.sender_id, top))?.is_some_and(|t| !t.follows) {
        s.edit(&(info.message.sender_id, top), |t: &mut MyThreadRow| t.follows = true)?;
    }
    Ok(info)
}
/// The server gets the answer first and then follows the thread, whatever the device says.
fn follow(s: &Edit, r: FollowThread) -> Result<()> {
    let mine = MessageRow::THREAD_ID.eq(r.message).and(MessageRow::SENDER_ID.eq(s.user()?));
    if !r.on && !info::not_sent(s, mine)?.is_empty() {
        return Err(error(SEND_FIRST, "Your answer has to be sent first. Try it again when there is a network."));
    }
    threads::follow(s, r)
}
/// What the server does as well when it arrives: nothing is beyond the last message, and threads of a cleared chat have nothing new.
fn save_mine(s: &Edit, r: SaveMine) -> Result<()> {
    let chat = r.mine.chat_id;
    let last = s.first(MessageRow::query().filter(MessageRow::CHAT_ID.eq(chat)).order(MessageRow::NUMBER.desc()))?.and_then(|m| m.number).unwrap_or(0);
    let (read, cleared) = (r.mine.read.clamp(0, last), r.mine.cleared.clamp(0, last));
    chats::save_mine(s, SaveMine { mine: MyChatRow { read, cleared, ..r.mine } })?;
    if cleared > 0 {
        for t in s.all(MyThreadRow::query().filter(MyThreadRow::USER_ID.eq(s.user()?)).filter(MyThreadRow::CHAT_ID.eq(chat)).filter(MyThreadRow::READ.lt(cleared)))? {
            s.edit(&t.key(), |t: &mut MyThreadRow| t.read = cleared)?;
        }
    }
    Ok(())
}

/// One that the server does not have yet goes away completely. If the server has it after all, because only its reply was lost,
/// it refuses that, and `background` deletes the message as usual.
fn delete_message(s: &Edit, r: DeleteMessage) -> Result<()> {
    let m = message_of(s, r.id)?;
    let me = s.user()?;
    // They would arrive after it was deleted, and be refused.
    for x in s.all(ReactionRow::query().filter(ReactionRow::MESSAGE_ID.eq(m.id)).filter(ReactionRow::USER_ID.eq(me)))? {
        s.delete::<ReactionRow>(&x.key())?;
    }
    if s.get::<StarRow>(&(me, m.id))?.is_some() {
        s.delete::<StarRow>(&(me, m.id))?;
    }
    if s.get::<PinRow>(&(m.chat_id, m.id))?.is_some() && cord_core::checks::may_write(s, m.chat_id).is_ok() {
        s.delete::<PinRow>(&(m.chat_id, m.id))?;
    }
    if m.number.is_some() {
        return messages::delete(s, r);
    }
    if s.first(MessageRow::query().filter(MessageRow::THREAD_ID.eq(m.id).or(MessageRow::QUOTE_ID.eq(m.id))))?.is_some() {
        return Err(error(SEND_FIRST, "This message has to be sent before it can be deleted. Try it again when there is a network."));
    }
    // The rules say that a message is never deleted. This one was never there.
    s.0.delete::<MessageRow>(&m.id)?;
    if s.get::<MyThreadRow>(&(me, m.id))?.is_some() {
        s.0.delete::<MyThreadRow>(&(me, m.id))?;
    }
    for a in s.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(m.id)))? {
        s.0.delete::<AttachmentRow>(&a.id)?;
    }
    Ok(())
}

/// Only text. The ids come from the key, so doing it twice makes one.
fn forward(s: &Edit, r: Forward) -> Result<()> {
    let me = s.user()?;
    if r.key.is_empty() || r.key.len() > 100 {
        return Err(invalid("The key has 1 to 100 letters."));
    }
    if r.messages.len() > MOST_FORWARDED || r.to.len() > MOST_FORWARDED {
        return Err(too_many(format!("At most {MOST_FORWARDED} messages into {MOST_FORWARDED} chats at once.")));
    }
    let mut all = r.messages.iter().map(|id| message_of(s, *id)).collect::<Result<Vec<_>>>()?;
    all.sort_by_key(|m| (m.number.unwrap_or(i64::MAX), m.sent_at));
    let began = now() - (all.len() * r.to.len()) as i64;
    let mut n = 0;
    for chat in r.to {
        cord_core::checks::chat_of(s, chat)?;
        for m in &all {
            if m.deleted_at.is_some() {
                return Err(error("cord.deleted", "The message was deleted."));
            }
            let id = Id::derived("cord.forwarded", &format!("{me}{}{chat}{}", r.key, m.id));
            if s.get::<MessageRow>(&id)?.is_some() {
                continue;
            }
            // So they stay in order until the server has numbered them.
            n += 1;
            s.insert(&MessageRow {
                id, chat_id: chat, number: None, thread_id: None, also_in_chat: false, quote_id: None, sender_id: me, kind: m.kind.clone(), text: m.text.clone(), call_id: None, notice: Json_(None),
                forwarded: true, via: None, sent_at: began + n, edited_at: None, deleted_at: None,
            })?;
        }
    }
    Ok(())
}
