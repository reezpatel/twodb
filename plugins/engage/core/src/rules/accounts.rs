//! What the menus need, and the settings of accounts. Signing in is only on the server.
use super::{calendars, contacts, not_found, ours, preference_id, sms, store::{Also, Changes, Rows, delete, save as put}, threads};
use engage_api::*;
use twodb_contract::prelude::*;

/// Which providers there are is for the caller to say.
pub fn start(s: &impl Rows, providers: Vec<ProviderInfo>) -> Result<Overview> {
    let accounts = s.all(AccountRow::query().order(AccountRow::CREATED_AT.asc()))?;
    let mut identities = vec![];
    for a in &accounts {
        identities.extend(s.all(IdentityRow::query().filter(IdentityRow::ACCOUNT_ID.eq(a.id)))?);
    }
    let mut unread = threads::unread(s, &accounts)?;
    let (calendars, calendar_views) = calendars::all(s)?;
    let (lines, more) = sms::lines(s)?;
    unread.extend(more);
    Ok(Overview {
        identities,
        labels: s.all(LabelRow::query().order(LabelRow::POSITION.asc()))?,
        calendars,
        calendar_views,
        lines,
        groups: contacts::groups(s)?,
        preference: s.get(&preference_id(s.user()?))?,
        unread,
        providers,
        accounts,
    })
}
pub fn save(s: &impl Changes, r: SaveAccount) -> Result<AccountRow> {
    s.edit(&r.id, |a: &mut AccountRow| {
        a.name = r.name.unwrap_or(std::mem::take(&mut a.name)).trim().into();
        a.color = r.color.unwrap_or(std::mem::take(&mut a.color));
        a.signature = r.signature.unwrap_or(std::mem::take(&mut a.signature));
        a.notify = r.notify.unwrap_or(std::mem::take(&mut a.notify));
        a.calendars = r.calendars.unwrap_or(a.calendars);
        a.contacts = r.contacts.unwrap_or(a.contacts);
    })
    .map_err(ours)
}
pub fn save_identity(s: &impl Changes, r: SaveIdentity) -> Result<()> {
    let mut new = r.identity;
    (new.address, new.name) = (new.address.trim().into(), new.name.trim().into());
    s.get(&new.account_id)?.filter(|a: &AccountRow| a.state != "removing").ok_or_else(not_found)?;
    put(s, new)
}
pub fn delete_identity(s: &impl Changes, r: DeleteIdentity) -> Result<()> {
    delete::<IdentityRow>(s, (r.account, r.id))
}

/// With all rows, after a change by the user.
pub fn changed(s: &impl Changes, old: Option<&AccountRow>, new: Option<&AccountRow>) -> Result<()> {
    let (Some(old), Some(new)) = (old, new) else { return Ok(()) };
    if (new.calendars && !old.calendars && new.calendars_problem.is_some()) || (new.contacts && !old.contacts && new.contacts_problem.is_some()) {
        s.edit(&new.id, |a: &mut AccountRow| {
            a.calendars_problem = a.calendars_problem.take().filter(|_| old.calendars);
            a.contacts_problem = a.contacts_problem.take().filter(|_| old.contacts);
        })?;
    }
    s.also(Also::AccountChanged { old, new })
}
