#![doc = include_str!("../README.md")]
mod files;
mod methods;
mod refused;
mod store;

pub use chrono_tz::Tz;
pub use refused::Refused;
pub use tacktick_api as api;
pub use tacktick_core::reminders::{About, Reminder};
pub use twodb_client::{Search, Settings, Workspace};

use serde_json::Value as Json;
use tacktick_api::*;
use twodb_contract::prelude::*;

/// Adds the tables of Tacktick and their search.
pub fn settings(s: Settings) -> Settings {
    let tickets = Search::<TicketRow>::new().text(TicketRow::TITLE).text(TicketRow::DESCRIPTION);
    s.contract::<Contract>().search(tickets).search(Search::<CommentRow>::new().text(CommentRow::TEXT))
}

/// Tacktick in one workspace on this device. Clones are the same one.
#[derive(Clone)]
pub struct Tacktick {
    w: Workspace,
}
impl Tacktick {
    /// The workspace must come from a client that was opened with [`settings`].
    pub fn new(w: Workspace) -> Tacktick {
        Tacktick { w }
    }
    /// For everything that is not about tickets: sync, its state, watching tables, selected spaces.
    pub fn workspace(&self) -> &Workspace {
        &self.w
    }

    /// For screens: answers a method of the contract in the selected spaces. `kernel.members` is answered here too. All others
    /// go to the server.
    pub async fn call_json(&self, method: &str, params: Json) -> Result<Json> {
        self.call_json_in(method, params, &self.w.selected_spaces()).await
    }
    /// The next reminders after this moment (milliseconds since 1970), the first at the top. As if nothing changes until then:
    /// ask again after every change of a ticket, board, status, habit, check-in or the settings, and when the last one has
    /// come. At most 60 days ahead for habits and the morning. `zone` is that of the device, for a user without settings.
    pub fn reminders(&self, after: i64, count: usize, zone: Tz) -> Result<Vec<Reminder>> {
        self.w.read(|r| tacktick_core::reminders::next(&store::Copy(&r.in_spaces(&[])), after, count, zone))
    }
}
