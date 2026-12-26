//! What was changed here and still has to go to the provider. Only changes by the user get in, never what came from there. So
//! nothing goes in circles.
use crate::{Engage, google_calendar, google_contacts, tables::{PushRow, RemoteContactRow, RemoteEventRow, SourceRow}};
use engage_core::rules::{HOUR, MINUTE, now};
use engage_api::*;
use twodb_sdk::prelude::*;

pub const EVENT: &str = "event";
pub const NO_EVENT: &str = "no_event";
pub const CONTACT: &str = "contact";
pub const NO_CONTACT: &str = "no_contact";
/// So often a single one is tried, if the others work.
pub const PATIENCE: i64 = 8;

fn empty(what: &str, id: String, account_id: Id<AccountRow>) -> PushRow {
    PushRow { what: what.into(), id, account_id, calendar_id: None, event_id: None, remote_id: String::new(), at: 0, turn: 0, tell: false, began: false, failures: 0, next_at: 0 }
}
/// Changes the row, or adds it. Then it is sent soon.
fn add(tx: &Tx<Engage>, new: PushRow) -> Result<()> {
    let key = (new.what.clone(), new.id.clone());
    if tx.get::<PushRow>(&key)?.is_some() {
        tx.edit(&key, |p: &mut PushRow| {
            let (turn, tell, began) = (p.turn + 1, p.tell, p.began);
            // Of a contact that was handed over, it says what was in it.
            let remote_id = if began { p.remote_id.clone() } else { new.remote_id };
            *p = PushRow { turn, tell, began, remote_id, ..new };
        })?;
        return Ok(());
    }
    tx.insert(&new)
}
pub fn drop_row(tx: &Tx<Engage>, what: &str, id: impl std::fmt::Display) -> Result<()> {
    let key = (what.to_string(), id.to_string());
    if tx.get::<PushRow>(&key)?.is_some() { tx.delete::<PushRow>(&key) } else { Ok(()) }
}
/// Sent, unless it was changed meanwhile.
pub fn sent(tx: &Tx<Engage>, p: &PushRow) -> Result<bool> {
    let key = (p.what.clone(), p.id.clone());
    match tx.get::<PushRow>(&key)? {
        Some(now) if now.turn == p.turn => tx.delete::<PushRow>(&key).map(|_| true),
        Some(_) => tx.edit(&key, |p: &mut PushRow| {
            (p.tell, p.began) = (false, false);
            if p.what == CONTACT {
                p.remote_id = String::new();
            }
        }).map(|_| false),
        None => Ok(true),
    }
}
/// It is tried again later.
pub fn wait(tx: &Tx<Engage>, p: &PushRow) -> Result<()> {
    let key = (p.what.clone(), p.id.clone());
    if tx.get::<PushRow>(&key)?.is_some() {
        tx.edit(&key, |p: &mut PushRow| {
            p.failures += 1;
            p.next_at = now() + (MINUTE << (p.failures - 1).min(6)).min(HOUR);
        })?;
    }
    Ok(())
}
/// All that is due for an account, the oldest first.
pub fn due(tx: &Tx<Engage>, account: Id<AccountRow>, what: &str) -> Result<Vec<PushRow>> {
    tx.all(PushRow::query().filter(PushRow::ACCOUNT_ID.eq(account)).filter(PushRow::WHAT.eq(what)).filter(PushRow::NEXT_AT.le(now())).order(PushRow::AT.asc()))
}

/// Whether there is something to send. `part` is calendars or contacts.
pub fn waits(tx: &Tx<Engage>, account: Id<AccountRow>, part: &str) -> Result<bool> {
    let what = if part == "contacts" { [CONTACT, NO_CONTACT] } else { [EVENT, NO_EVENT] }.map(String::from);
    Ok(tx.first(PushRow::query().filter(PushRow::ACCOUNT_ID.eq(account)).filter(PushRow::WHAT.is_in(what)).filter(PushRow::NEXT_AT.le(now())))?.is_some())
}

/// The account of a calendar at a provider.
pub fn account_of(tx: &Tx<Engage>, calendar: Id<CalendarRow>) -> Result<Option<Id<AccountRow>>> {
    Ok(tx.get::<SourceRow>(&calendar)?.and_then(|s| s.account_id))
}
pub fn event_saved(tx: &Tx<Engage>, e: &EventRow) -> Result<()> {
    let Some(account) = account_of(tx, e.calendar_id)? else { return Ok(()) };
    add(tx, PushRow { calendar_id: Some(e.calendar_id), event_id: Some(e.id), at: e.edited_at, ..empty(EVENT, e.id.to_string(), account) })?;
    tx.enqueue(google_calendar::job(account))
}
/// Deleted, or moved to another calendar.
pub fn event_gone(tx: &Tx<Engage>, e: &EventRow) -> Result<()> {
    drop_row(tx, EVENT, e.id)?;
    let Some(account) = account_of(tx, e.calendar_id)? else { return Ok(()) };
    for r in tx.all(RemoteEventRow::query().filter(RemoteEventRow::EVENT_ID.eq(e.id)).filter(RemoteEventRow::CALENDAR_ID.eq(e.calendar_id)))? {
        let id = format!("{}/{}", e.calendar_id, r.remote_id);
        add(tx, PushRow { calendar_id: Some(e.calendar_id), event_id: Some(e.id), remote_id: r.remote_id, at: now(), ..empty(NO_EVENT, id, account) })?;
        tx.enqueue(google_calendar::job(account))?;
    }
    Ok(())
}
/// It was deleted here while it was being made there.
pub fn event_left(tx: &Tx<Engage>, account: Id<AccountRow>, e: &EventRow, remote_id: &str) -> Result<()> {
    let id = format!("{}/{remote_id}", e.calendar_id);
    add(tx, PushRow { calendar_id: Some(e.calendar_id), event_id: Some(e.id), remote_id: remote_id.into(), at: now(), ..empty(NO_EVENT, id, account) })?;
    tx.enqueue(google_calendar::job(account))
}
/// The guests of this event get a mail from the provider with the next change. If a day was left out, that is a change of its
/// series.
pub fn tell(tx: &Tx<Engage>, e: &EventRow) -> Result<()> {
    let all = tx.all(PushRow::query().filter(PushRow::EVENT_ID.is_in([Some(e.id), e.series_id.or(Some(e.id))])))?;
    all.into_iter().try_for_each(|p| tx.edit(&(p.what, p.id), |p: &mut PushRow| p.tell = true).map(drop))
}

pub fn contact_saved(tx: &Tx<Engage>, c: &ContactRow) -> Result<()> {
    let Some(account) = c.account_id else { return Ok(()) };
    add(tx, PushRow { at: c.edited_at, ..empty(CONTACT, c.id.to_string(), account) })?;
    tx.enqueue(google_contacts::job(account))
}
pub fn contact_gone(tx: &Tx<Engage>, c: &ContactRow) -> Result<()> {
    drop_row(tx, CONTACT, c.id)?;
    let Some(account) = c.account_id else { return Ok(()) };
    for r in tx.all(RemoteContactRow::query().filter(RemoteContactRow::CONTACT_ID.eq(c.id)))? {
        contact_left(tx, account, &r.remote_id)?;
    }
    Ok(())
}
/// It is there, but not here any more.
pub fn contact_left(tx: &Tx<Engage>, account: Id<AccountRow>, remote_id: &str) -> Result<()> {
    add(tx, PushRow { remote_id: remote_id.into(), at: now(), ..empty(NO_CONTACT, format!("{account}/{remote_id}"), account) })?;
    tx.enqueue(google_contacts::job(account))
}
/// At the provider, one contact is another one from now on.
pub fn take_place(tx: &Tx<Engage>, from: Id<ContactRow>, to: Id<ContactRow>) -> Result<()> {
    for r in tx.all(RemoteContactRow::query().filter(RemoteContactRow::CONTACT_ID.eq(from)))? {
        tx.edit(&(r.account_id, r.remote_id), |r: &mut RemoteContactRow| r.contact_id = to)?;
    }
    if let Some(p) = tx.get::<PushRow>(&(CONTACT.to_string(), from.to_string()))? {
        tx.delete::<PushRow>(&(p.what.clone(), p.id.clone()))?;
        tx.insert(&PushRow { id: to.to_string(), ..p })?;
    }
    Ok(())
}
