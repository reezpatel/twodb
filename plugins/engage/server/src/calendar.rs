//! Calendars: whose they are, who has them, and how each one sees them. What is in them is in `events`.
use crate::{Cx, Engage, checks::{color, name}, error, invalid, not_found, ours, outbox::{self}, read_only, tables::{PushRow, RemoteEventRow, SourceRow}, upkeep::{clear_job, some}};
use engage_api::*;
use engage_core::calendar::zone;
use twodb_sdk::{kernel::{MemberAdded, MemberRemoved}, prelude::*};

/// Four weeks before. Google takes no more either.
pub const EARLIEST: u32 = 40_320;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(save);
    r.method(delete);
    r.method(share);
    r.method(view);
    r.check(calendar);
    r.check(member);
    r.on_change(changed);
}

pub fn not_yours() -> Error {
    error("engage.not_your_calendar", "Only the owner of this calendar can do this.")
}
pub fn new_member(calendar_id: Id<CalendarRow>, user_id: UserId) -> CalendarMemberRow {
    CalendarMemberRow { calendar_id, user_id, color: None, shown: true, reminders: Json(vec![]) }
}
/// One of an account, or that comes from elsewhere, before it is saved.
pub fn account_calendar(a: &AccountRow, name: String, color: String, time_zone: String) -> CalendarRow {
    CalendarRow { id: Id::new(), owner_id: a.owner_id, account_id: Some(a.id), name, color, time_zone, for_everybody: false, read_only: true, from_link: false, checked_at: None, problem: None }
}
/// For `engage.start`. Of others, only those are needed who share a calendar of the user.
pub fn all(tx: &Tx<Engage>) -> Result<(Vec<CalendarRow>, Vec<CalendarMemberRow>)> {
    let user = tx.user()?;
    let calendars = tx.all(CalendarRow::query())?;
    let mut views = vec![];
    for c in &calendars {
        if c.owner_id == user && !c.for_everybody {
            views.extend(tx.all(CalendarMemberRow::query().filter(CalendarMemberRow::CALENDAR_ID.eq(c.id)))?);
        } else {
            views.extend(tx.get::<CalendarMemberRow>(&(c.id, user))?);
        }
    }
    Ok((calendars, views))
}

async fn save(cx: Cx, r: SaveCalendar) -> Result<CalendarRow> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let new = CalendarRow { name: r.calendar.name.trim().into(), ..r.calendar };
            if tx.get::<CalendarRow>(&new.id)?.is_some() {
                return tx.edit(&new.id.clone(), |c: &mut CalendarRow| {
                    // The rest is not for the caller to say.
                    (c.name, c.color, c.time_zone, c.for_everybody) = (new.name, new.color, new.time_zone, new.for_everybody);
                });
            }
            let new = CalendarRow { owner_id: user, ..new };
            tx.insert(&new)?;
            tx.insert(&new_member(new.id, user))?;
            Ok(new)
        })
        .await
}
async fn delete(cx: Cx, r: DeleteCalendar) -> Result<()> {
    cx.db().delete::<CalendarRow>(r.id).await.map_err(ours)
}
async fn share(cx: Cx, r: ShareCalendar) -> Result<()> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let c: CalendarRow = tx.get(&r.id)?.ok_or_else(not_found)?;
            if c.owner_id != user {
                return Err(not_yours());
            }
            tx.edit(&r.id, |c: &mut CalendarRow| c.for_everybody = r.everybody)?;
            let now = tx.all(CalendarMemberRow::query().filter(CalendarMemberRow::CALENDAR_ID.eq(r.id)))?;
            for m in now.iter().filter(|m| !r.everybody && m.user_id != user && !r.with.contains(&m.user_id)) {
                tx.delete::<CalendarMemberRow>(&(r.id, m.user_id))?;
            }
            for new in r.with {
                if tx.get::<CalendarMemberRow>(&(r.id, new))?.is_none() {
                    tx.insert(&new_member(r.id, new))?;
                }
            }
            Ok(())
        })
        .await
}
async fn view(cx: Cx, r: ViewCalendar) -> Result<()> {
    let key = (r.view.calendar_id, cx.user()?);
    cx.db().edit(key, move |m: &mut CalendarMemberRow| (m.color, m.shown, m.reminders) = (r.view.color, r.view.shown, r.view.reminders)).await.map(drop).map_err(ours)
}

// ---- What a user may change ----

pub fn reminders(all: &[u32]) -> Result<()> {
    if all.len() > 10 || all.iter().any(|m| *m > EARLIEST) {
        return Err(invalid("There can be up to 10 reminders, and up to 4 weeks before."));
    }
    Ok(())
}
fn calendar(tx: &Tx<Engage>, c: &Change<CalendarRow>) -> Result<()> {
    let user = tx.user()?;
    if let Some(c) = c.old.as_ref().or(c.new.as_ref())
        && c.owner_id != user
    {
        return Err(not_yours());
    }
    if c.old.as_ref().or(c.new.as_ref()).is_some_and(|c| c.account_id.is_some()) {
        return Err(error("engage.read_only", "This calendar belongs to an account. Change it at the provider."));
    }
    let Some(new) = &c.new else { return Ok(()) };
    let server = |c: &CalendarRow| (c.owner_id, c.account_id, c.read_only, c.from_link, c.checked_at, c.problem.clone());
    if server(new) != c.old.as_ref().map_or((new.owner_id, None, false, false, None, None), server) {
        return Err(crate::checks::server_only());
    }
    name(&new.name, "The name")?;
    color(&new.color)?;
    if zone(&new.time_zone).is_none() { Err(invalid("There is no such time zone.")) } else { Ok(()) }
}
fn member(tx: &Tx<Engage>, c: &Change<CalendarMemberRow>) -> Result<()> {
    let user = tx.user()?;
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    let calendar: Option<CalendarRow> = tx.get(&row.calendar_id)?;
    match (&c.old, &c.new) {
        (Some(old), None) => match calendar {
            // The calendar was deleted just before.
            None => Ok(()),
            Some(c) if c.owner_id == old.user_id && c.owner_id == user => Err(invalid("The owner cannot leave a calendar. Delete it instead.")),
            Some(c) if c.owner_id == user || old.user_id == user => Ok(()),
            Some(_) => Err(not_yours()),
        },
        (old, Some(new)) => {
            let calendar = calendar.ok_or_else(not_found)?;
            if old.is_none() {
                if calendar.owner_id != user {
                    return Err(not_yours());
                }
                if calendar.account_id.is_some() {
                    return Err(invalid("A calendar of an account cannot be shared."));
                }
                if !tx.is_member(new.user_id)? {
                    return Err(invalid("This person is not in the workspace."));
                }
            } else if new.user_id != user {
                return Err(not_yours());
            }
            if let Some(c) = &new.color {
                color(c)?;
            }
            reminders(&new.reminders.0)
        }
        _ => Ok(()),
    }
}
/// The calendar, if this user may write into it.
pub fn writable(tx: &Tx<Engage>, id: Id<CalendarRow>) -> Result<CalendarRow> {
    let c: CalendarRow = tx.get(&id)?.ok_or_else(not_found)?;
    if c.read_only { Err(read_only()) } else { Ok(c) }
}

// ---- What follows ----

/// With all rows, after a change by the user.
fn changed(tx: &Tx<Engage>, c: &Change<CalendarRow>) -> Result<()> {
    match (&c.old, &c.new) {
        (Some(old), None) => gone(tx, old.id),
        (old, Some(new)) if new.for_everybody && old.as_ref().is_none_or(|o| !o.for_everybody) => {
            for m in tx.members()? {
                // The owner comes with the calendar, also from an app.
                if m.user != new.owner_id {
                    join(tx, new.id, m.user)?;
                }
            }
            Ok(())
        }
        _ => Ok(()),
    }
}
fn join(tx: &Tx<Engage>, calendar: Id<CalendarRow>, user: UserId) -> Result<()> {
    if tx.get::<CalendarMemberRow>(&(calendar, user))?.is_some() { Ok(()) } else { tx.insert(&new_member(calendar, user)) }
}
/// Nobody sees it any more, and a job deletes the rest.
fn gone(tx: &Tx<Engage>, id: Id<CalendarRow>) -> Result<()> {
    for m in tx.all(CalendarMemberRow::query().filter(CalendarMemberRow::CALENDAR_ID.eq(id)))? {
        tx.delete::<CalendarMemberRow>(&(id, m.user_id))?;
    }
    if tx.get::<SourceRow>(&id)?.is_some() {
        tx.delete::<SourceRow>(&id)?;
    }
    tx.encrypted_kv().delete(&crate::links::place(id))?;
    tx.enqueue(clear_job("calendar", id))
}
/// With all rows. Nothing changes at a provider.
pub fn remove(tx: &Tx<Engage>, id: Id<CalendarRow>) -> Result<()> {
    if tx.get::<CalendarRow>(&id)?.is_some() {
        tx.delete::<CalendarRow>(&id)?;
    }
    gone(tx, id)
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
            tx.all(CalendarRow::query().filter(CalendarRow::FOR_EVERYBODY.eq(true)))?.into_iter().try_for_each(|c| join(tx, c.id, e.user))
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
