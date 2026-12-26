//! What events are at their providers. All else about them is in `engage-core`.
use crate::{Engage, tables::RemoteEventRow};
use engage_api::*;
use twodb_sdk::prelude::*;

/// Of the content. When it was edited is not part of it.
pub fn hash(e: &EventRow) -> String {
    let e = EventRow { edited_at: 0, over_at: 0, ..e.clone() };
    text_hash(&e)
}
pub fn text_hash(of: &impl serde::Serialize) -> String {
    Id::<EventRow>::derived("engage.hash", &serde_json::to_string(of).unwrap_or_default()).to_string()
}

/// What is known about it at the provider. `outbox` has what is still to be done there.
pub fn forget(tx: &Tx<Engage>, e: &EventRow) -> Result<()> {
    let known = RemoteEventRow::query().filter(RemoteEventRow::EVENT_ID.eq(e.id)).filter(RemoteEventRow::CALENDAR_ID.eq(e.calendar_id));
    tx.all(known)?.into_iter().try_for_each(|r| tx.delete::<RemoteEventRow>(&(r.calendar_id, r.remote_id)))
}
