#[allow(unused_imports)]
use twodb_contract::prelude::*;

//== People
/// Everybody who can be in a chat: people, and later agents. The server keeps it up to date. Who left the
/// workspace stays, so old messages have a name.
#[table(sync, visible = "workspace")]
pub struct PersonRow {
    /// Of the user. An agent gets an id of its own, which no user has.
    pub id: UserId,
    /// person, agent
    pub kind: String,
    pub name: String,
    /// One line, chosen by the person.
    pub about: String,
    pub picture: Option<FileId>,
    /// False after leaving the workspace, or once an agent is switched off.
    pub active: bool,
    /// Who made the agent.
    pub made_by: Option<UserId>,
}

//== Chats
#[table(sync, visible = "members(MemberRow, chat_id)")]
pub struct ChatRow {
    /// A direct chat: `Id::derived` from both people, so there is only one, also if both begin it offline.
    pub id: Id<ChatRow>,
    /// direct, group. Never changes.
    pub kind: String,
    /// Direct chats only: both people, the smaller id first. Never changes.
    pub one: Option<UserId>,
    pub two: Option<UserId>,
    /// Groups only.
    pub title: String,
    pub about: String,
    pub picture: Option<FileId>,
    /// all, admins
    pub who_writes: String,
    pub created_by: UserId,
    pub created_at: i64,
}

/// Who is in a chat. Only they get its rows.
#[table(sync, visible = "members(MemberRow, chat_id)", owner = "user_id")]
pub struct MemberRow {
    #[id]
    pub chat_id: Id<ChatRow>,
    /// A person or an agent.
    #[id]
    pub user_id: UserId,
    /// Groups only.
    pub admin: bool,
    pub added_by: UserId,
    pub joined_at: i64,
}

//== Messages
/// Never deleted while the chat exists. A deleted message keeps its row, without text and files.
#[table(sync, visible = "members(MemberRow, chat_id)", index = "chat_id, number", index = "thread_id, number", index = "sender_id, sent_at")]
pub struct MessageRow {
    pub id: Id<MessageRow>,
    pub chat_id: Id<ChatRow>,
    /// The order in the chat, threads included. Server: a message that was not sent yet has none.
    pub number: Option<i64>,
    /// The message this thread hangs on. It cannot be in a thread itself.
    pub thread_id: Option<Id<MessageRow>>,
    /// A reply in a thread that is shown in the chat too.
    pub also_in_chat: bool,
    /// Shown above the text. From the same chat.
    pub quote_id: Option<Id<MessageRow>>,
    pub sender_id: UserId,
    /// text, voice, call, notice. The last two are written by the server.
    pub kind: String,
    /// Markdown, only bold, italic, strike, code, lists and links. A mention is `<@01K8..>`, or `<@all>`.
    pub text: String,
    pub call_id: Option<Id<CallRow>>,
    pub notice: Json<Option<Notice>>,
    pub forwarded: bool,
    /// The plugin that wrote it for the sender, e.g. `tacktick`. Only the server sets it.
    pub via: Option<String>,
    /// By the clock of the device. Only for showing it.
    #[index]
    pub sent_at: i64,
    pub edited_at: Option<i64>,
    pub deleted_at: Option<i64>,
}
/// What happened in the chat.
#[data]
pub enum Notice {
    Created,
    Added { user: UserId },
    Removed { user: UserId },
    Left,
    Titled { title: String },
    Pictured,
    MadeAdmin { user: UserId },
    Pinned { message: Id<MessageRow> },
}

/// One person can give several.
#[table(sync, visible = "members(MemberRow, chat_id)", index = "user_id, at")]
pub struct ReactionRow {
    #[id]
    pub message_id: Id<MessageRow>,
    #[id]
    pub user_id: UserId,
    #[id]
    pub emoji: String,
    /// Of the message.
    pub chat_id: Id<ChatRow>,
    pub at: i64,
}

/// A picture, video, document or recording of a message.
#[table(sync, visible = "members(MemberRow, chat_id)", index = "chat_id, id")]
pub struct AttachmentRow {
    pub id: Id<AttachmentRow>,
    pub chat_id: Id<ChatRow>,
    #[index]
    pub message_id: Id<MessageRow>,
    pub file: Option<FileId>,
    pub name: String,
    pub kind: String,
    pub size: i64,
    pub width: Option<i64>,
    pub height: Option<i64>,
    /// Of a video or recording.
    pub millis: Option<i64>,
    /// 30 to 100 characters: a blurred picture (ThumbHash), or the loudness of a recording.
    pub preview: String,
    /// The order in the message, as text.
    pub place: String,
    /// Server: the file is in the storage, so others can open it.
    pub arrived: bool,
}

/// Pinned for everybody in the chat.
#[table(sync, visible = "members(MemberRow, chat_id)")]
pub struct PinRow {
    #[id]
    pub chat_id: Id<ChatRow>,
    #[id]
    pub message_id: Id<MessageRow>,
    pub by: UserId,
    pub at: i64,
}

/// How far somebody is. One row for each person and chat, not for each message.
#[table(sync, visible = "members(MemberRow, chat_id)")]
pub struct ReceiptRow {
    #[id]
    pub chat_id: Id<ChatRow>,
    #[id]
    pub user_id: UserId,
    /// `number` of the last message that is on one of their devices.
    #[merge(max)]
    pub delivered: i64,
    /// In the chat, not in threads. Stays 0 for somebody who does not want others to know, see `PreferenceRow::receipts`. An app
    /// of such a person does not show those of others either.
    #[merge(max)]
    pub read: i64,
}

//== Only for oneself
#[table(sync, visible = "owner", owner = "user_id")]
pub struct MyChatRow {
    #[id]
    pub user_id: UserId,
    #[id]
    #[index]
    pub chat_id: Id<ChatRow>,
    /// `number` of the last message seen in the chat, threads not included.
    #[merge(max)]
    pub read: i64,
    /// Everything up to here is hidden: "Clear chat".
    #[merge(max)]
    pub cleared: i64,
    pub unread_mark: bool,
    pub pinned: bool,
    pub archived: bool,
    /// Far in the future: always.
    pub muted_until: Option<i64>,
    /// While it is muted, mentions still give a notification.
    pub mentions: bool,
}

/// A thread somebody follows: started it, wrote in it, was mentioned in it, or chose to.
#[table(sync, visible = "owner", owner = "user_id")]
pub struct MyThreadRow {
    #[id]
    pub user_id: UserId,
    #[id]
    #[index]
    pub message_id: Id<MessageRow>,
    pub chat_id: Id<ChatRow>,
    pub follows: bool,
    #[merge(max)]
    pub read: i64,
}

#[table(sync, visible = "owner", owner = "user_id")]
pub struct StarRow {
    #[id]
    pub user_id: UserId,
    #[id]
    #[index]
    pub message_id: Id<MessageRow>,
    pub chat_id: Id<ChatRow>,
    pub at: i64,
}

#[table(sync, visible = "owner", owner = "user_id")]
pub struct PreferenceRow {
    /// `Id::derived` from the user.
    pub id: Id<PreferenceRow>,
    pub user_id: UserId,
    /// Off: nobody sees whether one has read something, and one does not see it of others.
    pub receipts: bool,
    /// The same for "is typing", "online" and "last seen".
    pub presence: bool,
    /// all, name, nothing: what a notification shows.
    pub preview: String,
    /// `22:00` to `07:00`: messages without a sound. Calls ring.
    pub quiet_from: Option<String>,
    pub quiet_to: Option<String>,
    pub time_zone: String,
}

//== Calls
/// Only the server writes it.
#[table(sync, visible = "members(MemberRow, chat_id)")]
pub struct CallRow {
    pub id: Id<CallRow>,
    pub chat_id: Id<ChatRow>,
    pub by: UserId,
    pub video: bool,
    #[index]
    /// ringing, running, ended, missed, declined, busy, cancelled, failed
    pub state: String,
    pub started_at: i64,
    pub answered_at: Option<i64>,
    pub ended_at: Option<i64>,
}
