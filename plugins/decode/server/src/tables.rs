//! What stays on the server.
use decode_api::*;
use twodb_sdk::prelude::*;

#[table(visible = "server")]
pub struct TicketRow {
    pub id: Id<TicketRow>,
    #[index]
    pub hash: Vec<u8>,
    pub worker_id: Id<WorkerRow>,
    pub user_id: UserId,
    pub expires: i64,
}
/// A worker that was removed cannot come back with the same key.
#[table(visible = "server")]
pub struct RemovedRow {
    /// `Id::derived` from the key.
    pub id: Id<RemovedRow>,
    pub at: i64,
}

/// What a user has for an agent that is theirs alone. Never synced.
#[table(visible = "owner", owner = "user_id", index = "user_id, agent")]
pub struct OwnRow {
    pub id: Id<OwnRow>,
    pub user_id: UserId,
    /// The id of its plugin.
    pub agent: String,
    pub name: String,
    pub revision: i64,
    /// An `OwnItem`.
    pub item: Json<serde_json::Value>,
}
/// Something shared that a user does not want for such an agent.
#[table(visible = "owner", owner = "user_id", index = "user_id, agent")]
pub struct NotUsedRow {
    /// Made from the rest.
    pub id: Id<NotUsedRow>,
    pub user_id: UserId,
    pub agent: String,
    /// Id of the skill or server.
    pub item: String,
}
