use crate::*;

macro_rules! nothing { ($($t:ident),*) => { $(impl Returns for $t { type Output = (); type Error = Error; })* } }

//== Start
/// Everything the list of chats needs, in one call.
#[method("cord.start", public)]
pub struct Start {}
impl Returns for Start { type Output = Overview; type Error = Error; }
#[data]
pub struct Overview {
    pub people: Vec<PersonRow>,
    pub chats: Vec<ChatInfo>,
    pub preference: Option<PreferenceRow>,
    /// Threads the user follows with something new.
    pub threads: u32,
    /// Whether this server can do calls.
    pub calls: bool,
}
#[data]
pub struct ChatInfo {
    pub chat: ChatRow,
    pub members: Vec<MemberRow>,
    /// How far the others are. `read` is 0 if they or the user do not want it to be seen.
    pub receipts: Vec<ReceiptRow>,
    /// The pinned messages, the latest pin first.
    pub pins: Vec<Quote>,
    pub mine: Option<MyChatRow>,
    pub last: Option<MessageInfo>,
    pub unread: u32,
    /// One of the unread ones mentions the user.
    pub mentioned: bool,
}
#[data]
pub struct MessageInfo {
    pub message: MessageRow,
    pub attachments: Vec<AttachmentRow>,
    pub reactions: Vec<ReactionRow>,
    pub quote: Option<Quote>,
    pub thread: Option<ThreadInfo>,
    pub call: Option<CallRow>,
    pub starred: bool,
}
/// Enough to show it, without loading the message.
#[data]
pub struct Quote { pub id: Id<MessageRow>, pub sender: UserId, pub kind: String, pub text: String, pub deleted: bool }
#[data]
pub struct ThreadInfo {
    pub replies: u32,
    pub last_at: i64,
    /// Up to 3 who wrote in it, the latest first.
    pub people: Vec<UserId>,
    /// Whether the user follows it. `unread` is 0 if not.
    pub follows: bool,
    pub unread: u32,
}

//== Chats
/// Gives the chat with this person, and makes it if there is none.
#[method("cord.chat.direct", public)]
pub struct OpenDirect { pub user: UserId }
impl Returns for OpenDirect { type Output = ChatInfo; type Error = Error; }
/// The caller chooses the id, so sending it again is safe.
#[method("cord.chat.group", public)]
pub struct CreateGroup { pub id: Id<ChatRow>, pub title: String, pub members: Vec<UserId> }
impl Returns for CreateGroup { type Output = ChatInfo; type Error = Error; }
#[method("cord.chat.get", public)]
pub struct GetChat { pub id: Id<ChatRow> }
impl Returns for GetChat { type Output = ChatInfo; type Error = Error; }
/// Title, text, picture and who may write.
#[method("cord.chat.save", public)]
pub struct SaveChat { pub chat: ChatRow }
#[method("cord.chat.add", public)]
pub struct AddMembers { pub chat: Id<ChatRow>, pub users: Vec<UserId> }
#[method("cord.chat.remove", public)]
pub struct RemoveMember { pub chat: Id<ChatRow>, pub user: UserId }
#[method("cord.chat.set_admin", public)]
pub struct SetAdmin { pub chat: Id<ChatRow>, pub user: UserId, pub admin: bool }
/// The chat then disappears from the user's devices.
#[method("cord.chat.leave", public)]
pub struct LeaveChat { pub chat: Id<ChatRow> }
/// Deletes a group for everybody. Admins only.
#[method("cord.chat.delete", public, interactive_only)]
pub struct DeleteChat { pub chat: Id<ChatRow> }
/// Pinned, archived, muted, marked as unread, cleared.
#[method("cord.chat.save_mine", public)]
pub struct SaveMine { pub mine: MyChatRow }
/// Pictures, documents or links of a chat, the newest first.
#[method("cord.chat.media", public)]
pub struct ListMedia { pub chat: Id<ChatRow>, /** pictures, files, links */ pub kind: String, pub after: Option<String>, pub count: u32 }
impl Returns for ListMedia { type Output = MessagePage; type Error = Error; }

//== Messages
/// The newest first. With `around`, this message is in the middle, e.g. after a search. The oldest message of a thread is the one it
/// hangs on.
#[method("cord.message.list", public)]
pub struct ListMessages { pub chat: Id<ChatRow>, pub thread: Option<Id<MessageRow>>, pub before: Option<i64>, pub after: Option<i64>, pub around: Option<Id<MessageRow>>, pub count: u32 }
impl Returns for ListMessages { type Output = MessagePage; type Error = Error; }
#[data]
pub struct MessagePage { pub messages: Vec<MessageInfo>, pub more_before: bool, pub more_after: bool, pub next: Option<String> }
/// The caller chooses the ids, so sending it again is safe. Files follow with `kernel.file.upload_link`.
#[method("cord.message.send", public)]
pub struct SendMessage { pub message: MessageRow, pub attachments: Vec<AttachmentRow> }
impl Returns for SendMessage { type Output = MessageInfo; type Error = Error; }
/// After the file of an attachment was sent and `kernel.file.finish` has worked: the others are told that it is there.
#[method("cord.message.uploaded", public)]
pub struct Uploaded { pub attachment: Id<AttachmentRow> }
/// Only one's own.
#[method("cord.message.edit", public)]
pub struct EditMessage { pub id: Id<MessageRow>, pub text: String }
/// For everybody. One's own, or any as an admin of the group.
#[method("cord.message.delete", public)]
pub struct DeleteMessage { pub id: Id<MessageRow> }
#[method("cord.message.react", public)]
pub struct React { pub message: Id<MessageRow>, pub emoji: String, pub on: bool }
#[method("cord.message.star", public)]
pub struct Star { pub message: Id<MessageRow>, pub on: bool }
#[method("cord.message.pin", public)]
pub struct Pin { pub message: Id<MessageRow>, pub on: bool }
/// The caller chooses the `key`: the same one again does nothing.
#[method("cord.message.forward", public)]
pub struct Forward { pub key: String, pub messages: Vec<Id<MessageRow>>, pub to: Vec<Id<ChatRow>> }
/// Who got and who read one of one's own messages. Of a reply that is only in a thread, `read` is always 0: it is not known.
#[method("cord.message.receipts", public)]
pub struct GetReceipts { pub message: Id<MessageRow> }
impl Returns for GetReceipts { type Output = Vec<ReceiptRow>; type Error = Error; }
#[method("cord.message.starred", public)]
pub struct ListStarred { pub after: Option<String>, pub count: u32 }
impl Returns for ListStarred { type Output = MessagePage; type Error = Error; }
/// Everything up to this message was seen. In a thread, it counts for the thread only.
#[method("cord.message.read", public)]
pub struct MarkRead { pub chat: Id<ChatRow>, pub thread: Option<Id<MessageRow>>, pub number: i64 }
/// These chats are on this device up to here: two ticks for those who wrote it.
#[method("cord.message.arrived", public)]
pub struct MarkArrived { pub chats: Vec<Arrived> }
#[data]
pub struct Arrived { pub chat: Id<ChatRow>, pub number: i64 }
/// The newest first. `text` may be empty if there is a `sender`.
#[method("cord.search", public)]
pub struct Search { pub text: String, pub chat: Option<Id<ChatRow>>, pub sender: Option<UserId>, pub after: Option<String>, pub count: u32 }
impl Returns for Search { type Output = MessagePage; type Error = Error; }

//== Threads
/// The threads the user follows, the latest first.
#[method("cord.thread.list", public)]
pub struct ListThreads { pub unread: bool, pub after: Option<String>, pub count: u32 }
impl Returns for ListThreads { type Output = MessagePage; type Error = Error; }
#[method("cord.thread.follow", public)]
pub struct FollowThread { pub message: Id<MessageRow>, pub on: bool }

//== People
/// One's own line and picture.
#[method("cord.person.save", public)]
pub struct SavePerson { pub about: String, pub picture: Option<FileId> }
#[method("cord.preference.save", public)]
pub struct SavePreference { pub preference: PreferenceRow }

//== Live
/// What happens now. An app has it open while it runs, and says with `Looking` when nobody sees it. The first piece is `Still`: from then on nothing is missed, so
/// load what there is after it. `device` is any text that this app always gives.
#[method("cord.live", public, stream)]
pub struct Live { pub device: String }
impl Streams for Live { type Item = Happened; type Error = Error; }
#[data]
pub enum Happened {
    /// Something in this chat changed: load what is new, or sync. With `message`, only this one did. If the user is not in the chat
    /// any more, it is gone.
    Changed { chat: Id<ChatRow>, message: Option<Id<MessageRow>> },
    /// How far somebody is.
    Receipt { receipt: ReceiptRow },
    /// Something else changed: people, one's own settings.
    ChangedElsewhere,
    Typing { chat: Id<ChatRow>, thread: Option<Id<MessageRow>>, user: UserId },
    /// Only of people one has a chat with. Somebody who does not want it to be seen is never online and has no `last_seen`.
    Presence { user: UserId, online: bool, last_seen: Option<i64> },
    Ringing { call: CallRow },
    CallChanged { call: CallRow },
    /// Something was left out because the app was too slow. Load everything again.
    Missed,
    /// Every 30 seconds, so a broken connection is noticed.
    Still,
}
/// Which chat and which thread the user sees on this device, so there is no notification for them. Lasts until the next one, or until
/// `cord.live` of this device ends. While it is `hidden`, e.g. behind another tab, the user does not count as online because of it.
#[method("cord.live.looking", public)]
pub struct Looking { pub device: String, pub chat: Option<Id<ChatRow>>, pub thread: Option<Id<MessageRow>>, #[serde(default)] pub hidden: bool }
/// While typing. What comes within 3 seconds after the last one is left out.
#[method("cord.live.typing", public)]
pub struct Typing { pub chat: Id<ChatRow>, pub thread: Option<Id<MessageRow>> }

//== Calls
/// If the other person is calling at this moment, it takes their call.
#[method("cord.call.start", public, interactive_only)]
pub struct StartCall { pub chat: Id<ChatRow>, pub video: bool, pub device: String }
impl Returns for StartCall { type Output = CallTicket; type Error = Error; }
/// Takes the call on this device. It stops ringing on the others.
#[method("cord.call.answer", public, interactive_only)]
pub struct AnswerCall { pub id: Id<CallRow>, pub device: String }
impl Returns for AnswerCall { type Output = CallTicket; type Error = Error; }
/// Lets one device into one call.
#[data]
pub struct CallTicket { pub call: CallRow, /** Of LiveKit */ pub address: String, pub token: String }
/// Declines while it rings, otherwise ends it.
#[method("cord.call.end", public, interactive_only)]
pub struct EndCall { pub id: Id<CallRow>, /** ended, declined, busy, failed */ pub why: String }
/// The newest first.
#[method("cord.call.list", public)]
pub struct ListCalls { pub missed: bool, pub after: Option<String>, pub count: u32 }
impl Returns for ListCalls { type Output = CallPage; type Error = Error; }
#[data]
pub struct CallPage { pub calls: Vec<CallRow>, pub next: Option<String> }

nothing!(Uploaded, MarkArrived, Looking, SaveChat, AddMembers, RemoveMember, SetAdmin, LeaveChat, DeleteChat, SaveMine, EditMessage, DeleteMessage, React, Star, Pin, Forward, MarkRead, FollowThread, SavePerson, SavePreference, Typing, EndCall);

//== For other plugins
/// Writes into a chat the user is in, e.g. "Ticket TT-42 is done". Shown as from the user, by this plugin.
#[method("cord.post", spaces = "none")]
pub struct Post { pub chat: Id<ChatRow>, pub text: String, /** The same one again does nothing */ pub id: Option<Id<MessageRow>> }
impl Returns for Post { type Output = Id<MessageRow>; type Error = Error; }

//== Events. Without the text: whoever needs it asks for it.
/// For plugins that react to `MessageSent`.
#[method("cord.message.get", spaces = "none")]
pub struct GetMessage { pub id: Id<MessageRow> }
impl Returns for GetMessage { type Output = MessageInfo; type Error = Error; }
#[event("cord.message_sent")]
pub struct MessageSent { pub message: Id<MessageRow>, pub chat: Id<ChatRow>, pub sender: UserId }
#[event("cord.call_ended")]
pub struct CallEnded { pub call: Id<CallRow>, pub chat: Id<ChatRow> }

//== Jobs
#[job("cord.notify", minutes = 2)]
pub struct Notify { pub message: Id<MessageRow> }
/// Tells the devices of the other person that somebody is calling, also the closed ones.
#[job("cord.ring", minutes = 1)]
pub struct Ring { pub call: Id<CallRow> }
/// The file of a forwarded message gets a copy of its own, so it stays if the first message is deleted.
#[job("cord.copy_file", minutes = 10)]
pub struct CopyFile { pub from: Id<AttachmentRow>, pub to: Id<AttachmentRow> }
/// Ends a call that nobody answers, or that was left without saying so.
#[job("cord.watch_call", minutes = 2)]
pub struct WatchCall { pub call: Id<CallRow> }
/// The rows of a deleted group, a page at a time.
#[job("cord.clear", minutes = 10)]
pub struct Clear { pub chat: Id<ChatRow> }
