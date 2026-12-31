//! SMS. The phone brings them in and sends what is waiting; both by its local tables, so it also works after a day without a
//! connection. The website uses the methods. What follows from a change is in `sms_changed`, for both.
use crate::{Engage, receive::bin, tables::BinRow, upkeep::some};
use engage_api::*;
use engage_core::rules::{
    now,
    sms::{ANSWERS, WAITS},
};
use twodb_sdk::prelude::*;

type T = SmsThreadRow;
type S = SmsRow;

/// Every minute: what the phone did not send in time.
pub fn check(tx: &Tx<Engage>) -> Result<()> {
    for s in tx.all(S::query().filter(S::STATE.eq("queued")).filter(S::AT.lt(now() - WAITS)))? {
        tx.edit(&s.id, |s: &mut S| (s.state, s.problem) = ("failed".into(), Some("The phone was not connected for a day.".into())))?;
    }
    for b in tx.all(BinRow::query().filter(BinRow::WHAT.eq("sms")).filter(BinRow::SINCE.lt(now() - ANSWERS)))? {
        let id: Id<S> = b.id.parse().map_err(|_| Error::internal("a wrong id"))?;
        if tx.get::<S>(&id)?.is_some_and(|s| s.state == "sending") {
            tx.edit(&id, |s: &mut S| (s.state, s.problem) = ("unsure".into(), Some("The phone did not say whether it was sent.".into())))?;
        }
        bin(tx, "sms", id, false)?;
    }
    // Made by a phone whose only message in it was deleted before it was sent. An app sends both together, so none is on its way.
    for t in tx.all(T::query().filter(T::LAST_AT.eq(0)))? {
        if tx.count(S::query().filter(S::THREAD_ID.eq(t.id)))? == 0 {
            tx.delete::<T>(&t.id)?;
        }
    }
    Ok(())
}
/// After a conversation was deleted. Says whether there may be more.
pub fn clear_thread(tx: &Tx<Engage>, id: Id<T>) -> Result<bool> {
    if tx.get::<T>(&id)?.is_some() {
        // Something came in meanwhile.
        return Ok(false);
    }
    some(tx, SmsThreadLabelRow::query().filter(SmsThreadLabelRow::THREAD_ID.eq(id)), |tx, l| tx.delete::<SmsThreadLabelRow>(&(l.thread_id, l.label_id)))?;
    some(tx, S::query().filter(S::THREAD_ID.eq(id)), |tx, s| tx.delete::<S>(&s.id))
}
pub fn clear_line(tx: &Tx<Engage>, id: Id<SmsLineRow>) -> Result<bool> {
    if tx.get::<SmsLineRow>(&id)?.is_some() {
        return Ok(false);
    }
    let Some(t) = tx.first(T::query().filter(T::LINE_ID.eq(id)))? else { return Ok(false) };
    if !some(tx, S::query().filter(S::THREAD_ID.eq(t.id)), |tx, s| tx.delete::<S>(&s.id))? {
        tx.delete::<T>(&t.id)?;
    }
    Ok(true)
}
