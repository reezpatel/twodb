#![doc = include_str!("../README.md")]
mod background;
mod device;
mod files;
mod methods;
mod refused;
mod store;

pub use cord_api as api;
pub use device::{AskNews, Line, News};
pub use files::FileToSend;
pub use refused::Refused;
pub use twodb_client::{Search, Settings, Workspace};

use cord_api::*;
use serde_json::Value as Json;
use std::time::Duration;
use twodb_contract::prelude::*;

/// Adds the tables of Cord and their search. `cord.live` says when there is something new, so nobody asks for it every few
/// seconds.
pub fn settings(s: Settings) -> Settings {
    let mut s = s
        .contract::<Contract>()
        .retired_table(cord_core::migration::RETIRED_FOLLOWING_TABLE)
        .migration("cord", cord_core::migration::REMOVE_THREADS_ON_DEVICE)
        .search(Search::<MessageRow>::new().text(MessageRow::TEXT));
    s.timing.waits.in_front = Duration::from_secs(3600);
    s
}

/// Cord in one workspace on this device. Clones are the same one.
#[derive(Clone)]
pub struct Cord {
    w: Workspace,
}
impl Cord {
    /// The workspace must come from a client that was opened with [`settings`]. It needs a Tokio runtime. Make it once for each
    /// workspace: until that is closed, it works in the background.
    pub fn new(w: Workspace) -> Cord {
        let c = Cord { w };
        c.start_background();
        c
    }
    /// For everything that is not about chats: sync, its state, watching tables.
    pub fn workspace(&self) -> &Workspace {
        &self.w
    }
    /// For screens: answers a method of the contract. `kernel.members` is answered here too. All others go to the server.
    pub async fn call_json(&self, method: &str, params: Json) -> Result<Json> {
        self.call_json_in(method, params, &[]).await
    }
}
