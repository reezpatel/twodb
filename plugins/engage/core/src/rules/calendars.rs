//! Calendars: whose they are, who has them, and how each one sees them. What is in them is in `events`.
use super::{checks::{color, name, server_only}, error, invalid, not_found, ours, read_only, store::{Also, Changes, Rows, delete as remove}};
use crate::calendar::zone;
use engage_api::*;
use twodb_contract::prelude::*;

/// Four weeks before. Google takes no more either.
pub const EARLIEST: u32 = 40_320;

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
pub fn all(s: &impl Rows) -> Result<(Vec<CalendarRow>, Vec<CalendarMemberRow>)> {
    let user = s.user()?;
    let calendars = s.all(CalendarRow::query())?;
    let mut views = vec![];
    for c in &calendars {
        if c.owner_id == user && !c.for_everybody {
            views.extend(s.all(CalendarMemberRow::query().filter(CalendarMemberRow::CALENDAR_ID.eq(c.id)))?);
        } else {
            views.extend(s.get::<CalendarMemberRow>(&(c.id, user))?);
        }
    }
    Ok((calendars, views))
}

pub fn save(s: &impl Changes, r: SaveCalendar) -> Result<CalendarRow> {
    let user = s.user()?;
    let new = CalendarRow { name: r.calendar.name.trim().into(), ..r.calendar };
    if s.get::<CalendarRow>(&new.id)?.is_some() {
        return s.edit(&new.id.clone(), |c: &mut CalendarRow| {
            // The rest is not for the caller to say.
            (c.name, c.color, c.time_zone, c.for_everybody) = (new.name, new.color, new.time_zone, new.for_everybody);
        });
    }
    let new = CalendarRow { owner_id: user, ..new };
    s.insert(&new)?;
    s.insert(&new_member(new.id, user))?;
    Ok(new)
}
pub fn delete(s: &impl Changes, r: DeleteCalendar) -> Result<()> {
    remove::<CalendarRow>(s, r.id)
}
pub fn share(s: &impl Changes, r: ShareCalendar) -> Result<()> {
    let user = s.user()?;
    let c: CalendarRow = s.get(&r.id)?.ok_or_else(not_found)?;
    if c.owner_id != user {
        return Err(not_yours());
    }
    s.edit(&r.id, |c: &mut CalendarRow| c.for_everybody = r.everybody)?;
    let now = s.all(CalendarMemberRow::query().filter(CalendarMemberRow::CALENDAR_ID.eq(r.id)))?;
    for m in now.iter().filter(|m| !r.everybody && m.user_id != user && !r.with.contains(&m.user_id)) {
        s.delete::<CalendarMemberRow>(&(r.id, m.user_id))?;
    }
    for new in r.with {
        if s.get::<CalendarMemberRow>(&(r.id, new))?.is_none() {
            s.insert(&new_member(r.id, new))?;
        }
    }
    Ok(())
}
pub fn view(s: &impl Changes, r: ViewCalendar) -> Result<()> {
    let key = (r.view.calendar_id, s.user()?);
    s.edit(&key, |m: &mut CalendarMemberRow| (m.color, m.shown, m.reminders) = (r.view.color, r.view.shown, r.view.reminders)).map(drop).map_err(ours)
}

// ---- What a user may change ----

pub fn reminders(all: &[u32]) -> Result<()> {
    if all.len() > 10 || all.iter().any(|m| *m > EARLIEST) {
        return Err(invalid("There can be up to 10 reminders, and up to 4 weeks before."));
    }
    Ok(())
}
pub fn check(s: &impl Rows, old: Option<&CalendarRow>, new: Option<&CalendarRow>) -> Result<()> {
    let user = s.user()?;
    if let Some(c) = old.or(new)
        && c.owner_id != user
    {
        return Err(not_yours());
    }
    if old.or(new).is_some_and(|c| c.account_id.is_some()) {
        return Err(error("engage.read_only", "This calendar belongs to an account. Change it at the provider."));
    }
    let Some(new) = new else { return Ok(()) };
    let server = |c: &CalendarRow| (c.owner_id, c.account_id, c.read_only, c.from_link, c.checked_at, c.problem.clone());
    if server(new) != old.map_or((new.owner_id, None, false, false, None, None), server) {
        return Err(server_only());
    }
    name(&new.name, "The name")?;
    color(&new.color)?;
    if zone(&new.time_zone).is_none() { Err(invalid("There is no such time zone.")) } else { Ok(()) }
}
pub fn check_member(s: &impl Rows, old: Option<&CalendarMemberRow>, new: Option<&CalendarMemberRow>) -> Result<()> {
    let user = s.user()?;
    let Some(row) = new.or(old) else { return Ok(()) };
    let calendar: Option<CalendarRow> = s.get(&row.calendar_id)?;
    match (old, new) {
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
                if !s.is_member(new.user_id)? {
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
pub fn writable(s: &impl Rows, id: Id<CalendarRow>) -> Result<CalendarRow> {
    let c: CalendarRow = s.get(&id)?.ok_or_else(not_found)?;
    if c.read_only { Err(read_only()) } else { Ok(c) }
}

// ---- What follows ----

/// With all rows, after a change by the user.
pub fn changed<S: Changes>(s: &S, old: Option<&CalendarRow>, new: Option<&CalendarRow>) -> Result<()> {
    match (old, new) {
        (Some(old), None) => gone(s, old.id),
        // A device may know somebody who has left meanwhile, and the server would refuse that row. It adds them all itself.
        // Of a new one, the owner has to be there before all others: else its other rows from an app would be refused.
        (old, Some(new)) if !S::ON_DEVICE && new.for_everybody && old.as_ref().is_none_or(|o| !o.for_everybody) => match s.get::<CalendarMemberRow>(&(new.id, new.owner_id))? {
            Some(_) => join_all(s, new),
            None => Ok(()),
        },
        _ => Ok(()),
    }
}
pub fn member_changed<S: Changes>(s: &S, old: Option<&CalendarMemberRow>, new: Option<&CalendarMemberRow>) -> Result<()> {
    let (None, Some(new), false) = (old, new, S::ON_DEVICE) else { return Ok(()) };
    match s.get::<CalendarRow>(&new.calendar_id)? {
        Some(c) if c.for_everybody && c.owner_id == new.user_id => join_all(s, &c),
        _ => Ok(()),
    }
}
fn join_all(s: &impl Changes, c: &CalendarRow) -> Result<()> {
    for m in s.members()? {
        join(s, c.id, m)?;
    }
    Ok(())
}
pub fn join(s: &impl Changes, calendar: Id<CalendarRow>, user: UserId) -> Result<()> {
    if s.get::<CalendarMemberRow>(&(calendar, user))?.is_some() { Ok(()) } else { s.insert(&new_member(calendar, user)) }
}
/// Nobody sees it any more, and a job deletes the rest.
pub fn gone(s: &impl Changes, id: Id<CalendarRow>) -> Result<()> {
    for m in s.all(CalendarMemberRow::query().filter(CalendarMemberRow::CALENDAR_ID.eq(id)))? {
        s.delete::<CalendarMemberRow>(&(id, m.user_id))?;
    }
    s.also(Also::CalendarGone(id))
}
