#![doc = include_str!("../README.md")]
mod methods;
mod tables;
pub use methods::*;
pub use tables::*;
use twodb_contract::prelude::*;
contract!("cord",
 methods = [Start, OpenDirect, CreateGroup, GetChat, SaveChat, AddMembers, RemoveMember, SetAdmin, LeaveChat, DeleteChat, SaveMine, ListMedia, ListMessages, SendMessage, EditMessage, DeleteMessage, React, Star, Pin, Forward, GetReceipts, ListStarred, MarkRead, Search, ListThreads, FollowThread, SavePerson, SavePreference, Live, Typing, StartCall, AnswerCall, EndCall, ListCalls, Post],
 jobs = [Notify, WatchCall, Clear], events = [MessageSent, CallEnded],
 tables = [PersonRow, ChatRow, MemberRow, MessageRow, ReactionRow, AttachmentRow, PinRow, ReceiptRow, MyChatRow, MyThreadRow, StarRow, PreferenceRow, CallRow]);

/// The id of the chat of these two, in any order.
pub fn direct_chat(a: UserId, b: UserId) -> Id<ChatRow> {
    Id::derived("cord.direct", &format!("{}{}", a.min(b), a.max(b)))
}
/// Of the settings of a user.
pub fn preference_id(user: UserId) -> Id<PreferenceRow> {
    Id::derived("cord.preference", &user.to_string())
}
