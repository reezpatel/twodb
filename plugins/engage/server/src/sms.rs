//! SMS. Only what the web app needs to run without them; step 2 does the rest.
use crate::{Cx, Engage, not_found, not_yet};
use engage_api::*;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(async |_: Cx, _: ListSmsThreads| Ok(SmsThreadPage { threads: vec![], next: None }));
    r.method(async |_: Cx, _: ListSms| Err(not_found()));
    r.method(async |_: Cx, _: SendSms| Err(not_yet()));
    r.method(async |_: Cx, _: ChangeSmsThreads| Err(not_yet()));
    r.method(async |_: Cx, _: DeleteSms| Err(not_yet()));
    r.method(async |_: Cx, _: SaveLine| Err(not_yet()));
    // Nobody can write into these before there are proper checks.
    r.check(|_, _: &Change<SmsLineRow>| Err(not_yet()));
    r.check(|_, _: &Change<SmsThreadRow>| Err(not_yet()));
    r.check(|_, _: &Change<SmsRow>| Err(not_yet()));
    r.check(|_, _: &Change<SmsFileRow>| Err(not_yet()));
}
/// For `engage.start`: the lines, and how many conversations are unread in each.
pub fn lines(tx: &Tx<Engage>) -> Result<(Vec<SmsLineRow>, Vec<Unread>)> {
    Ok((tx.all(SmsLineRow::query())?, vec![]))
}
pub fn search(_: &Tx<Engage>, _: &str, _: u32) -> Result<Vec<SmsRow>> {
    Ok(vec![])
}
