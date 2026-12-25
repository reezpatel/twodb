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
