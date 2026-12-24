//! Contacts. Only what the web app needs to run without them; step 2 does the rest.
use crate::{Cx, Engage, not_found, not_yet};
use engage_api::*;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(async |_: Cx, _: ListContacts| Ok(ContactPage { contacts: vec![], next: None }));
    r.method(async |_: Cx, _: GetContact| Err(not_found()));
    r.method(async |_: Cx, _: SaveContact| Err(not_yet()));
    r.method(async |_: Cx, _: DeleteContact| Err(not_yet()));
    r.method(async |_: Cx, _: MergeContacts| Err(not_yet()));
    r.method(async |_: Cx, _: SaveGroup| Err(not_yet()));
    r.method(async |_: Cx, _: DeleteGroup| Err(not_yet()));
    r.job(async |_: Cx, _: PushContact| Ok::<_, Error>(()));
    // Nobody can write into these before there are proper checks.
    r.check(|_, _: &Change<ContactRow>| Err(not_yet()));
    r.check(|_, _: &Change<ContactValueRow>| Err(not_yet()));
    r.check(|_, _: &Change<ContactGroupRow>| Err(not_yet()));
    r.check(|_, _: &Change<ContactInGroupRow>| Err(not_yet()));
}
/// For `engage.start`.
pub fn groups(tx: &Tx<Engage>) -> Result<Vec<ContactGroupRow>> {
    tx.all(ContactGroupRow::query())
}
/// Those whose name or address starts with this, for suggestions.
pub fn suggest(_: &Tx<Engage>, _: &str) -> Result<Vec<Person>> {
    Ok(vec![])
}
pub fn search(_: &Tx<Engage>, _: &str, _: u32) -> Result<Vec<ContactRow>> {
    Ok(vec![])
}
