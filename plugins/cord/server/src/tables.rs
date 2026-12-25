//! What stays on the server.
use cord_api::*;
use twodb_sdk::prelude::*;

/// A group that was deleted. Its id is never used again, or whoever makes a new group with it would see the old messages.
#[table(visible = "server")]
pub struct GoneRow {
    pub id: Id<ChatRow>,
}
/// Who is named in a message that is shown in the chat, so a list of chats need not read all new messages.
#[table(visible = "server", index = "chat_id, number")]
pub struct MentionRow {
    #[id]
    pub message_id: Id<MessageRow>,
    /// Or `follow::everybody()`.
    #[id]
    pub user_id: UserId,
    pub chat_id: Id<ChatRow>,
    pub number: i64,
    pub sender_id: UserId,
}
/// When somebody closed their last app.
#[table(visible = "server")]
pub struct SeenRow {
    pub id: UserId,
    pub at: i64,
}
/// The device with which somebody is in a call that is not over.
#[table(visible = "server")]
pub struct CallSideRow {
    #[id]
    pub call_id: Id<CallRow>,
    #[id]
    pub user_id: UserId,
    pub device: String,
    /// Since when LiveKit does not know it any more.
    pub away_since: Option<i64>,
}
/// Forwarding that was done, so sending it again does nothing.
#[table(visible = "server")]
pub struct ForwardedRow {
    /// `Id::derived` from the user and the key.
    pub id: Id<ForwardedRow>,
    pub at: i64,
}
