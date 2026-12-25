//! What a user may change. Runs for methods and for edits that an app made offline. What follows from a change is here too.
use crate::{Engage, accounts, error, invalid, is_address, order::{self, preference_id}, plain, receive::sender_id, send, threads};
use engage_api::*;
use engage_core::{calendar::zone, provider::google::Scope};
use twodb_sdk::prelude::*;

/// All files of a mail together. In the mail they need a third more, and providers take about 35 MB.
pub const MOST_BYTES: i64 = 25_000_000;
const MOST_HTML: usize = 5_000_000;
const MOST_PEOPLE: usize = 500;

pub fn register(r: &mut Registrar<Engage>) {
    r.check(account);
    r.check(identity);
    r.check(label);
    r.check(thread);
    r.check(thread_label);
    r.check(message);
    r.check(|_, _: &Change<MessageBodyRow>| Err(server_only()));
    r.check(|_, _: &Change<AttachmentRow>| Err(server_only()));
    r.check(draft);
    r.check(draft_file);
    r.check(rule);
    r.check(sender);
    r.check(preference);

    r.on_change(accounts::changed);
    r.on_change(|tx, c: &Change<LabelRow>| match c {
        Change { old: Some(old), new: None } => order::label_deleted(tx, old),
        _ => Ok(()),
    });
    r.on_change(|tx, c: &Change<ThreadRow>| match c {
        Change { old: Some(old), new: Some(new) } => threads::thread_changed(tx, old, new),
        _ => Ok(()),
    });
    r.on_change(|tx, c: &Change<MessageRow>| match c {
        Change { old: Some(old), new: Some(new) } if old.trashed != new.trashed => threads::message_changed(tx, new),
        _ => Ok(()),
    });
    r.on_change(|tx, c: &Change<DraftRow>| send::draft_changed(tx, c));
}

pub fn server_only() -> Error {
    error("engage.server_only", "This can only be changed by the server.")
}
fn already_sent() -> Error {
    error("engage.already_sent", "This mail is on its way already.")
}
/// Not empty, one line, and not too long.
pub fn name(text: &str, what: &str) -> Result<()> {
    if text.trim().is_empty() {
        return Err(invalid(format!("{what} is missing.")));
    }
    line(text, what)
}
pub fn line(text: &str, what: &str) -> Result<()> {
    if text.chars().count() > 200 || text.contains(|c: char| c.is_control()) {
        return Err(invalid(format!("{what} is too long, or has more than one line.")));
    }
    Ok(())
}
pub fn color(text: &str) -> Result<()> {
    let ok = text.len() == 7 && text.starts_with('#') && text[1..].bytes().all(|b| b.is_ascii_hexdigit());
    if ok { Ok(()) } else { Err(invalid("A color looks like #4f63ad.")) }
}
fn html(text: &str) -> Result<()> {
    if text.len() > MOST_HTML { Err(error("engage.too_large", "The text is too long.")) } else { Ok(()) }
}

fn account(tx: &Tx<Engage>, c: &Change<AccountRow>) -> Result<()> {
    let (Some(old), Some(new)) = (&c.old, &c.new) else { return Err(server_only()) };
    // Then only its spaces change.
    if old == new {
        return Err(invalid("An account stays in its space."));
    }
    let theirs = AccountRow {
        name: old.name.clone(), color: old.color.clone(), signature: old.signature.clone(), calendars: old.calendars, contacts: old.contacts, notify: old.notify.clone(), ..new.clone()
    };
    if theirs != *old || old.state == "removing" {
        return Err(server_only());
    }
    if !["all", "important", "none"].contains(&&*new.notify) {
        return Err(invalid("Notifications can be all, important or none."));
    }
    if new.calendars && !old.calendars {
        accounts::may(tx, new, Scope::Calendars)?;
    }
    if new.contacts && !old.contacts {
        accounts::may(tx, new, Scope::Contacts)?;
    }
    name(&new.name, "The name")?;
    color(&new.color)?;
    html(&new.signature)
}
fn identity(_: &Tx<Engage>, c: &Change<IdentityRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    if !is_address(&new.address) {
        return Err(invalid("This is not a mail address."));
    }
    line(&new.name, "The name")?;
    html(new.signature.as_deref().unwrap_or_default())
}

fn label(tx: &Tx<Engage>, c: &Change<LabelRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    name(&new.name, "The name")?;
    color(&new.color)?;
    let mut above = new.inside;
    for _ in 0..50 {
        let Some(id) = above else { return Ok(()) };
        if id == new.id {
            break;
        }
        above = tx.get::<LabelRow>(&id)?.ok_or_else(|| invalid("The label around it does not exist."))?.inside;
    }
    Err(invalid("A label cannot be inside itself."))
}
fn thread(_: &Tx<Engage>, c: &Change<ThreadRow>) -> Result<()> {
    let (Some(old), Some(new)) = (&c.old, &c.new) else { return Err(server_only()) };
    let theirs = ThreadRow {
        place: old.place.clone(), placed_for: old.placed_for, seen_at: old.seen_at, starred: old.starred, muted: old.muted, snoozed_until: old.snoozed_until, ..new.clone()
    };
    if theirs != *old {
        return Err(server_only());
    }
    if !threads::PLACES.contains(&&*new.place) {
        return Err(invalid("A conversation is in the inbox, archive, spam or trash."));
    }
    if new.snoozed_until.is_some_and(|t| t <= 0) {
        return Err(invalid("The time to come back is wrong."));
    }
    Ok(())
}
fn thread_label(tx: &Tx<Engage>, c: &Change<ThreadLabelRow>) -> Result<()> {
    match &c.new {
        Some(new) if tx.get::<LabelRow>(&new.label_id)?.is_none() => Err(crate::not_found()),
        _ => Ok(()),
    }
}
fn message(_: &Tx<Engage>, c: &Change<MessageRow>) -> Result<()> {
    match (&c.old, &c.new) {
        // The same: somebody wants to upload its file.
        (Some(old), Some(new)) if old != new && MessageRow { trashed: old.trashed, ..new.clone() } == *old => Ok(()),
        _ => Err(server_only()),
    }
}

/// Whether a mail can go to these people.
pub fn has_people(d: &DraftRow) -> Result<()> {
    let mut all = d.recipients.0.iter().chain(&d.cc.0).chain(&d.bcc.0).peekable();
    if all.peek().is_none() {
        return Err(invalid("Add somebody who gets it."));
    }
    match all.find(|p| !is_address(&p.address)) {
        Some(p) => Err(invalid(format!("\"{}\" is not a mail address.", p.address.chars().take(100).collect::<String>()))),
        None => Ok(()),
    }
}
fn draft(tx: &Tx<Engage>, c: &Change<DraftRow>) -> Result<()> {
    let state = c.old.as_ref().map(|o| &*o.state);
    let Some(new) = &c.new else { return if state == Some("sending") { Err(already_sent()) } else { Ok(()) } };
    if state.is_some_and(|s| s == "sending" || s == "sent") {
        return Err(already_sent());
    }
    if state != Some(&*new.state) && new.state != "draft" && new.state != "queued" {
        return Err(server_only());
    }
    if new.problem.is_some() && c.old.as_ref().is_none_or(|o| o.problem != new.problem) {
        return Err(server_only());
    }
    if !["new", "reply", "forward"].contains(&&*new.kind) {
        return Err(invalid("A draft is new, reply or forward."));
    }
    if tx.get(&new.account_id)?.is_none_or(|a: AccountRow| a.state == "removing") {
        return Err(invalid("The account does not exist."));
    }
    if let Some(i) = new.identity_id
        && c.old.as_ref().is_none_or(|o| (o.identity_id, o.account_id) != (new.identity_id, new.account_id))
        && tx.get::<IdentityRow>(&(new.account_id, i))?.is_none()
    {
        return Err(invalid("The address to send from does not belong to this account."));
    }
    if new.recipients.0.len() + new.cc.0.len() + new.bcc.0.len() > MOST_PEOPLE {
        return Err(invalid(format!("At most {MOST_PEOPLE} people can get one mail.")));
    }
    if new.subject.len() > 4000 {
        return Err(invalid("The subject is too long."));
    }
    html(&new.html)?;
    if new.state == "queued" {
        has_people(new)?;
    }
    Ok(())
}
fn draft_file(tx: &Tx<Engage>, c: &Change<DraftFileRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    let Some(d) = tx.get::<DraftRow>(&row.draft_id)? else { return Ok(()) };
    if d.state == "sending" || d.state == "sent" {
        return Err(already_sent());
    }
    let Some(new) = &c.new else { return Ok(()) };
    name(&new.name, "The name of the file")?;
    let all = tx.all(DraftFileRow::query().filter(DraftFileRow::DRAFT_ID.eq(new.draft_id)))?;
    if new.size < 0 || all.iter().map(|f| f.size.max(0)).fold(0, i64::saturating_add) > MOST_BYTES {
        return Err(error("engage.too_large", "The files of a mail can have at most 25 MB together."));
    }
    if let Some(of) = new.copy_of
        && c.old.as_ref().is_none_or(|o| o.copy_of != new.copy_of)
        && attachment(tx, d.about, of)?.is_none()
    {
        return Err(crate::not_found());
    }
    Ok(())
}
/// Usually it belongs to the mail that the draft is about. There is no index for finding it otherwise.
pub fn attachment(tx: &Tx<Engage>, about: Option<Id<MessageRow>>, id: Id<AttachmentRow>) -> Result<Option<AttachmentRow>> {
    if let Some(m) = about
        && let Some(a) = tx.get(&(m, id))?
    {
        return Ok(Some(a));
    }
    tx.first(AttachmentRow::query().filter(AttachmentRow::ID.eq(id)))
}

fn rule(tx: &Tx<Engage>, c: &Change<RuleRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    name(&new.name, "The name")?;
    let (conditions, actions) = (&new.conditions.0, &new.actions.0);
    if conditions.is_empty() || actions.is_empty() || conditions.len() > 50 || actions.len() > 50 {
        return Err(invalid("A rule needs a condition and an action."));
    }
    if conditions.iter().any(|c| c.has.len() > 1000 || (c.has.trim().is_empty() && !matches!(c.field, Field::HasFile))) {
        return Err(invalid("A condition of the rule is empty."));
    }
    // Labels and accounts may be deleted later. Then this part does nothing, and the rule can still be changed.
    let was = |a: &Action| c.old.as_ref().is_some_and(|o| o.actions.0.contains(a));
    for a in actions.iter().filter(|a| !was(a)) {
        if let Action::Label { label } = a
            && tx.get::<LabelRow>(label)?.is_none()
        {
            return Err(invalid("The label does not exist."));
        }
    }
    match new.account_id {
        Some(a) if c.old.as_ref().is_none_or(|o| o.account_id != Some(a)) && tx.get::<AccountRow>(&a)?.is_none() => Err(invalid("The account does not exist.")),
        _ => Ok(()),
    }
}
fn sender(_: &Tx<Engage>, c: &Change<SenderRow>) -> Result<()> {
    let Some(new) = &c.new else { return Err(server_only()) };
    let empty = SenderRow { name: String::new(), written: 0, last_at: 0, ..new.clone() };
    let old = c.old.as_ref().unwrap_or(&empty);
    if (SenderRow { show_images: old.show_images, blocked: old.blocked, ..new.clone() }) != *old {
        return Err(server_only());
    }
    if new.address != plain(&new.address) || new.id != sender_id(new.owner_id, &new.address) {
        return Err(invalid("The address of a sender is written in small letters, and the id is made from it."));
    }
    Ok(())
}
fn preference(tx: &Tx<Engage>, c: &Change<PreferenceRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    if new.id != preference_id(new.owner_id) {
        return Err(invalid("The id of the settings is made from the user."));
    }
    if !(0..=600).contains(&new.undo_seconds) {
        return Err(invalid("Sending can be undone for up to 600 seconds."));
    }
    if zone(&new.time_zone).is_none() {
        return Err(invalid("There is no such time zone."));
    }
    if !["monday", "sunday", "saturday"].contains(&&*new.week_starts) {
        return Err(invalid("A week starts on monday, sunday or saturday."));
    }
    line(&new.swipe_left, "What swiping does")?;
    line(&new.swipe_right, "What swiping does")?;
    if let Some(c2) = new.default_calendar
        && c.old.as_ref().is_none_or(|o| o.default_calendar != Some(c2))
        && tx.get::<CalendarRow>(&c2)?.is_none()
    {
        return Err(invalid("The calendar does not exist."));
    }
    match new.default_account {
        Some(a) if c.old.as_ref().is_none_or(|o| o.default_account != Some(a)) && tx.get::<AccountRow>(&a)?.is_none() => Err(invalid("The account does not exist.")),
        _ => Ok(()),
    }
}
