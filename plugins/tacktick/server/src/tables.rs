//! What stays on the server.
use tacktick_api::*;
use twodb_sdk::prelude::*;

/// The last number of a board. It stays until all tickets of a deleted board are gone.
#[table(visible = "server")]
pub struct CounterRow {
    pub id: Id<BoardRow>,
    pub last: i64,
}
/// A ticket that was moved to another board is still found by its old name.
#[table(visible = "server")]
pub struct OldNameRow {
    /// `Id::derived` from the name.
    pub id: Id<OldNameRow>,
    #[index]
    pub ticket_id: Id<TicketRow>,
}
/// A new ticket whose status or type was not there when it arrived. An app sends tickets first, so those that were made offline
/// too are only a moment later.
#[table(visible = "server")]
pub struct WantedRow {
    pub id: Id<TicketRow>,
    #[index]
    pub status_id: Option<Id<StatusRow>>,
    #[index]
    pub type_id: Option<Id<TicketTypeRow>>,
}
/// The last day for which a user got the notice in the morning, or did not need one.
#[table(visible = "server")]
pub struct ToldRow {
    /// The same as that of the settings.
    pub id: Id<PreferenceRow>,
    pub day: String,
}
