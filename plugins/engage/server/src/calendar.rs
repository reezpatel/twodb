//! What becomes of calendars when an account, or somebody in the workspace, comes or goes.
use engage_api::*;
use crate::{Cx, Engage, links, outbox, store::Store, tables::{PushRow, RemoteEventRow, SourceRow}, upkeep::{clear_job, some}};
use engage_core::rules::calendars::{gone, join};
use twodb_sdk::{kernel::{MemberAdded, MemberRemoved}, prelude::*};

/// Where it came from.
pub fn forget(tx: &Tx<Engage>, id: Id<CalendarRow>) -> Result<()> {
    if tx.get::<SourceRow>(&id)?.is_some() {
        tx.delete::<SourceRow>(&id)?;
    }
    tx.encrypted_kv().delete(&links::place(id))?;
    tx.enqueue(clear_job("calendar", id))
}
/// With all rows. Nothing changes at a provider.
pub fn remove(tx: &Tx<Engage>, id: Id<CalendarRow>) -> Result<()> {
    if tx.get::<CalendarRow>(&id)?.is_some() {
        tx.delete::<CalendarRow>(&id)?;
    }
    gone(&Store(tx), id)
}
pub fn remove_all_of(tx: &Tx<Engage>, account: Id<AccountRow>) -> Result<()> {
    tx.all(SourceRow::query().filter(SourceRow::ACCOUNT_ID.eq(account)))?.into_iter().try_for_each(|s| remove(tx, s.id))
}
/// What is left of a calendar. Says whether there may be more.
pub fn clear(tx: &Tx<Engage>, id: Id<CalendarRow>) -> Result<bool> {
    if tx.get::<CalendarRow>(&id)?.is_some() {
        return Ok(false);
    }
    Ok(some(tx, EventRow::query().filter(EventRow::CALENDAR_ID.eq(id)), |tx, e| {
        outbox::drop_row(tx, outbox::EVENT, e.id)?;
        tx.delete::<EventRow>(&e.id)
    })? || some(tx, RemoteEventRow::query().filter(RemoteEventRow::CALENDAR_ID.eq(id)), |tx, r| tx.delete::<RemoteEventRow>(&(r.calendar_id, r.remote_id)))?
        || some(tx, PushRow::query().filter(PushRow::CALENDAR_ID.eq(id)), |tx, p| tx.delete::<PushRow>(&(p.what, p.id)))?)
}

/// Calendars for everybody are also for those who come later.
pub async fn joined(cx: Cx, e: MemberAdded) -> Result<()> {
    cx.db()
        .unfiltered("somebody came into the workspace")
        .tx(move |tx| {
            if !tx.is_member(e.user)? {
                return Ok(());
            }
            tx.all(CalendarRow::query().filter(CalendarRow::FOR_EVERYBODY.eq(true)))?.into_iter().try_for_each(|c| join(&Store(tx), c.id, e.user))
        })
        .await
}
/// Those who left keep their own, but not the ones of others.
pub async fn left(cx: Cx, e: MemberRemoved) -> Result<()> {
    cx.db()
        .unfiltered("somebody left the workspace")
        .tx(move |tx| {
            if tx.is_member(e.user)? {
                return Ok(());
            }
            for m in tx.all(CalendarMemberRow::query().filter(CalendarMemberRow::USER_ID.eq(e.user)))? {
                if tx.get::<CalendarRow>(&m.calendar_id)?.is_none_or(|c| c.owner_id != e.user) {
                    tx.delete::<CalendarMemberRow>(&(m.calendar_id, m.user_id))?;
                }
            }
            Ok(())
        })
        .await
}
