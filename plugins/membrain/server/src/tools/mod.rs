//! What Nora and Niris can do.
pub mod chat;
pub mod commands;
pub mod glance;
pub mod niris;
pub mod plugins;

use crate::{Cx, DAY, Tx, tables::*};
use decode_api::WorkerRow;
use membrain_api::*;
use membrain_core::{tools::allowed, words::head};
use twodb_sdk::prelude::*;

/// An agent, with what it may do now. Its `cx` has the access of the user and the spaces of the agent.
#[derive(Clone)]
pub struct Who {
    pub cx: Cx,
    pub user: UserId,
    /// None: Nora.
    pub niri: Option<Id<Niri>>,
    pub closed: Vec<String>,
    pub only: Vec<String>,
    pub commands: bool,
    pub machine: Option<Id<WorkerRow>>,
    pub folder: String,
    pub seconds: u32,
}
impl Who {
    pub fn may(&self, method: &str) -> bool {
        allowed(&self.closed, &self.only, method)
    }
}

/// What was called, for the user to look at.
pub struct Called {
    pub niri: Option<Id<Niri>>,
    pub method: String,
    pub input: String,
    pub began: i64,
}
pub fn log(tx: &Tx, c: Called, done: Result<&str, &str>) -> Result<()> {
    let now = tx.now();
    // A few old ones each time, so nothing has to clean up.
    for old in tx.all(CallRow::query().filter(CallRow::AT.lt(now - 90 * DAY)).order(CallRow::AT.asc()).limit(5))? {
        tx.delete::<CallRow>(&old.id)?;
    }
    tx.insert(&CallRow {
        id: Id::new(), user_id: tx.user()?, at: c.began, niri_id: c.niri, method: c.method, input: head(&c.input, 2000).into(), output: head(done.unwrap_or_default(), 2000).into(),
        error: done.err().map(|e| head(e, 1000).into()), milliseconds: (now - c.began).max(0),
    })
}
