use crate::*;

macro_rules! nothing { ($($t:ident),*) => { $(impl Returns for $t { type Output = (); type Error = Error; })* } }

//== Start
/// The start screen in one call: all people of the workspace, all chats of the user with their last message and how many are
/// unread, and the user's settings. Good for finding the id of a person or a chat.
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
/// Gives the direct chat with this person, and makes it if there is none. The ids of people come from `cord.start`.
#[method("cord.chat.direct", public)]
pub struct OpenDirect { pub user: UserId }
impl Returns for OpenDirect { type Output = ChatInfo; type Error = Error; }
/// Creates a group with the user as its admin. The caller chooses the id, so sending it again is safe.
#[method("cord.chat.group", public)]
pub struct CreateGroup { pub id: Id<ChatRow>, pub title: String, pub members: Vec<UserId> }
impl Returns for CreateGroup { type Output = ChatInfo; type Error = Error; }
/// One chat of the user: its members, pinned messages, the last message and how many are unread.
#[method("cord.chat.get", public, tool = "read")]
pub struct GetChat { pub id: Id<ChatRow> }
impl Returns for GetChat { type Output = ChatInfo; type Error = Error; }
/// Changes the title, text, picture and who may write of a group. Only its admins can. Get the chat with `cord.chat.get` and send
/// the whole row back.
#[method("cord.chat.save", public)]
pub struct SaveChat { pub chat: ChatRow }
/// Adds people to a group. Every member can do this. Those who are in it already stay as they are.
#[method("cord.chat.add", public)]
pub struct AddMembers { pub chat: Id<ChatRow>, pub users: Vec<UserId> }
/// Takes somebody out of a group. Only its admins can.
#[method("cord.chat.remove", public)]
pub struct RemoveMember { pub chat: Id<ChatRow>, pub user: UserId }
/// Makes a member of a group an admin, or takes that away. Only admins can, and one admin has to be left.
#[method("cord.chat.set_admin", public)]
pub struct SetAdmin { pub chat: Id<ChatRow>, pub user: UserId, pub admin: bool }
/// The user leaves a group. It then disappears from their devices.
#[method("cord.chat.leave", public)]
pub struct LeaveChat { pub chat: Id<ChatRow> }
/// Deletes a group with all its messages for everybody. Cannot be undone. Admins only.
#[method("cord.chat.delete", public, interactive_only)]
pub struct DeleteChat { pub chat: Id<ChatRow> }
/// Saves the user's own settings of a chat: pinned, archived, muted, marked as unread, and up to which message it is read or
/// cleared. Nobody else sees them. Send the whole row: `mine` of `cord.chat.get`.
#[method("cord.chat.save_mine", public)]
pub struct SaveMine { pub mine: MyChatRow }
/// Messages of a chat with pictures (also videos), with files, or with links, the newest first.
#[method("cord.chat.media", public, tool = "read")]
pub struct ListMedia { pub chat: Id<ChatRow>, /** pictures, files, links */ pub kind: String, /** `next` of the last page */ pub after: Option<String>, /** At most 200. 0: 50 */ pub count: u32 }
impl Returns for ListMedia { type Output = MessagePage; type Error = Error; }

//== Messages
/// Messages of a chat or of one thread, the newest first. With `around`, this message is in the middle, e.g. after a search. The
/// oldest message of a thread is the one it hangs on.
#[method("cord.message.list", public, tool = "read")]
pub struct ListMessages {
    pub chat: Id<ChatRow>,
    /// The message the thread hangs on.
    pub thread: Option<Id<MessageRow>>,
    /// Only those with a smaller `number`.
    pub before: Option<i64>,
    /// Only those with a larger `number`, beginning with the next ones.
    pub after: Option<i64>,
    pub around: Option<Id<MessageRow>>,
    /// At most 200. 0: 50.
    pub count: u32,
}
impl Returns for ListMessages { type Output = MessagePage; type Error = Error; }
#[data]
pub struct MessagePage { pub messages: Vec<MessageInfo>, pub more_before: bool, pub more_after: bool, pub next: Option<String> }
/// Sends a message. The caller chooses the ids, so sending it again is safe. `sender_id` is the user and `kind` is `text`; leave
/// `number`, `call_id`, `notice`, `via`, `edited_at` and `deleted_at` empty. Files follow with `kernel.file.upload_link`.
#[method("cord.message.send", public)]
pub struct SendMessage { pub message: MessageRow, pub attachments: Vec<AttachmentRow> }
impl Returns for SendMessage { type Output = MessageInfo; type Error = Error; }
/// For apps, after the file of an attachment was sent and `kernel.file.finish` has worked: the others are told that it is there.
#[method("cord.message.uploaded", public, tool = false)]
pub struct Uploaded { pub attachment: Id<AttachmentRow> }
/// Changes the text of a message of the user. Others see that it was edited.
#[method("cord.message.edit", public)]
pub struct EditMessage { pub id: Id<MessageRow>, pub text: String }
/// Deletes a message for everybody: its text and files are gone, and this cannot be undone. The user's own, or any as an admin of
/// the group.
#[method("cord.message.delete", public)]
pub struct DeleteMessage { pub id: Id<MessageRow> }
/// Gives a message a reaction of the user, one emoji, or takes it back with `on: false`.
#[method("cord.message.react", public)]
pub struct React { pub message: Id<MessageRow>, pub emoji: String, pub on: bool }
/// Puts a message on the user's own list of starred ones, or takes it off. Nobody else sees it.
#[method("cord.message.star", public)]
pub struct Star { pub message: Id<MessageRow>, pub on: bool }
/// Pins a message for everybody in the chat, or takes the pin away. At most 50 in a chat.
#[method("cord.message.pin", public)]
pub struct Pin { pub message: Id<MessageRow>, pub on: bool }
/// Sends copies of messages, with their files, into other chats of the user. At most 30 messages into 30 chats at once. The caller
/// chooses the `key`: the same one again does nothing.
#[method("cord.message.forward", public)]
pub struct Forward { pub key: String, pub messages: Vec<Id<MessageRow>>, pub to: Vec<Id<ChatRow>> }
/// Who got and who read one of the user's own messages. Of a reply that is only in a thread, `read` is always 0: it is not known.
#[method("cord.message.receipts", public, tool = "read")]
pub struct GetReceipts { pub message: Id<MessageRow> }
impl Returns for GetReceipts { type Output = Vec<ReceiptRow>; type Error = Error; }
/// The messages the user has starred, the last starred first.
#[method("cord.message.starred", public, tool = "read")]
pub struct ListStarred { /** `next` of the last page */ pub after: Option<String>, /** At most 200. 0: 50 */ pub count: u32 }
impl Returns for ListStarred { type Output = MessagePage; type Error = Error; }
/// Marks everything up to this message as read by the user. With `thread`, it counts for the thread only. Others can see it.
#[method("cord.message.read", public)]
pub struct MarkRead { pub chat: Id<ChatRow>, pub thread: Option<Id<MessageRow>>, /** `number` of the message */ pub number: i64 }
/// For apps: these chats are on this device up to here. Those who wrote it see two ticks.
#[method("cord.message.arrived", public, tool = false)]
pub struct MarkArrived { pub chats: Vec<Arrived> }
#[data]
pub struct Arrived { pub chat: Id<ChatRow>, pub number: i64 }
/// Finds messages in the chats of the user by their words, the newest first. `text` may be empty if there is a `sender`.
#[method("cord.search", public, tool = "read")]
pub struct Search { pub text: String, pub chat: Option<Id<ChatRow>>, pub sender: Option<UserId>, /** `next` of the last page */ pub after: Option<String>, /** At most 200. 0: 50 */ pub count: u32 }
impl Returns for Search { type Output = MessagePage; type Error = Error; }

//== Threads
/// The messages whose threads the user follows, the thread with the latest reply first.
#[method("cord.thread.list", public, tool = "read")]
pub struct ListThreads { /** Only those with something new */ pub unread: bool, /** `next` of the last page */ pub after: Option<String>, /** At most 200. 0: 50 */ pub count: u32 }
impl Returns for ListThreads { type Output = MessagePage; type Error = Error; }
/// Follows a thread, so the user hears of new replies, or stops following it. `message` is the one the thread hangs on.
#[method("cord.thread.follow", public)]
pub struct FollowThread { pub message: Id<MessageRow>, pub on: bool }

//== People
/// Saves the line about the user and their picture, which everybody sees. Replaces both: without a picture, the old one is taken
/// away.
#[method("cord.person.save", public)]
pub struct SavePerson { pub about: String, pub picture: Option<FileId> }
/// Saves the user's own settings for all chats: receipts, presence and notifications. Send the whole row; the old one is in
/// `cord.start`.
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
/// For apps: which chat and which thread the user sees on this device, so there is no notification for them. Lasts until the next
/// one, or until `cord.live` of this device ends. While it is `hidden`, e.g. behind another tab, the user does not count as online
/// because of it.
#[method("cord.live.looking", public, tool = false)]
pub struct Looking { pub device: String, pub chat: Option<Id<ChatRow>>, pub thread: Option<Id<MessageRow>>, #[serde(default)] pub hidden: bool }
/// For apps, while the user types. What comes within 3 seconds after the last one is left out.
#[method("cord.live.typing", public, tool = false)]
pub struct Typing { pub chat: Id<ChatRow>, pub thread: Option<Id<MessageRow>> }

//== Calls
/// Calls the other person of a direct chat. If they are calling at this moment, it takes their call.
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
/// The calls of the user, the newest first. They happened in direct chats; it only lists them.
#[method("cord.call.list", public, tool = "read")]
pub struct ListCalls { /** Only those of others that the user did not take */ pub missed: bool, /** `next` of the last page */ pub after: Option<String>, /** At most 200. 0: 50 */ pub count: u32 }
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
