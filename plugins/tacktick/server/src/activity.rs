//! What happened to a ticket, and who is told. All of it runs with all rows, in the transaction of the change.
use crate::{MINUTE, Tx, find::same, now, preference_id};
use tacktick_api::*;
use twodb_sdk::prelude::*;

/// Changes of the same person within this time are one entry, and nobody is told twice.
const TOGETHER: i64 = 5 * MINUTE;
/// What is added to a ticket this soon after it was made, such as labels, came in the same call or sync.
const CAME_WITH: i64 = 2_000;

/// Whether a script, an agent or another plugin did it, and not the person.
pub fn is_automatic(p: &Principal) -> bool {
    !matches!(p, Principal::User(_))
}
pub fn change(field: impl Into<String>, old: Option<String>, new: Option<String>) -> FieldChange {
    FieldChange { field: field.into(), old, new }
}

fn latest(tx: &Tx, ticket: Id<TicketRow>) -> Result<Option<ActivityRow>> {
    tx.first(ActivityRow::query().filter(ActivityRow::TICKET_ID.eq(ticket)).order(ActivityRow::AT.desc()).order(ActivityRow::ID.desc()))
}
pub fn add(tx: &Tx, ticket: Id<TicketRow>, action: &str, changes: Vec<FieldChange>) -> Result<()> {
    let user_id = tx.user().ok();
    add_as(tx, Id::new(), ticket, user_id, action, changes)
}
pub fn add_as(tx: &Tx, id: Id<ActivityRow>, ticket: Id<TicketRow>, user_id: Option<UserId>, action: &str, changes: Vec<FieldChange>) -> Result<()> {
    let automatic = user_id.is_none() || is_automatic(tx.caller());
    // Never before the last one, so the order stays right if the clock goes back.
    let at = latest(tx, ticket)?.map_or(0, |a| a.at + 1).max(now());
    tx.insert(&ActivityRow { id, ticket_id: ticket, user_id, automatic, action: action.into(), changes: Json(changes), at })
}

/// Fields of the ticket changed. What was changed back leaves nothing behind.
pub fn changed(tx: &Tx, ticket: Id<TicketRow>, changes: Vec<FieldChange>) -> Result<()> {
    if changes.is_empty() {
        return Ok(());
    }
    let (user, automatic) = (tx.user().ok(), is_automatic(tx.caller()));
    let Some(last) = latest(tx, ticket)?.filter(|a| a.action == "changed" && a.user_id == user && a.automatic == automatic && now() - a.at < TOGETHER) else {
        return add(tx, ticket, "changed", changes);
    };
    let mut all = last.changes.0;
    changes.into_iter().for_each(|c| join(&mut all, c));
    if all.is_empty() { tx.delete::<ActivityRow>(&last.id) } else { tx.edit(&last.id, |a: &mut ActivityRow| a.changes = Json(all)).map(drop) }
}
/// Labels and other things of which a ticket has several: `old` or `new` is missing.
fn is_one_of_many(c: &FieldChange) -> bool {
    MANY.contains(&&*c.field)
}
const MANY: [&str; 8] = ["label", "blocks", "relates", "duplicates", "item", "item_done", "file", "url"];

fn join(all: &mut Vec<FieldChange>, c: FieldChange) {
    let many = is_one_of_many(&c);
    // The one that this goes on from. Of many, it is the one that has the same name.
    let found = all.iter().position(|a| a.field == c.field && if many { a.new == c.old && (a.new.is_some() || a.old == c.new) } else { true });
    match found {
        Some(i) => {
            all[i].new = c.new;
            if all[i].new == all[i].old {
                all.remove(i);
            }
        }
        None => all.push(c),
    }
}

/// A label, link, file and so on was added or taken away.
pub fn part_changed(tx: &Tx, ticket: Id<TicketRow>, c: FieldChange) -> Result<()> {
    // Its ticket is being deleted.
    let Some(t) = tx.get::<TicketRow>(&ticket)? else { return Ok(()) };
    if c.old == c.new {
        return Ok(());
    }
    let user = tx.user().ok();
    let field = if is_one_of_many(&c) { c.field.clone() } else { "fields".into() };
    // What a new ticket came with is not a change.
    let fresh = latest(tx, ticket)?.is_some_and(|a| a.action == "created" && a.user_id == user && now() - a.at < CAME_WITH);
    if !fresh {
        changed(tx, ticket, vec![c])?;
    }
    tx.emit(TicketChanged { ticket, board: t.board_id, fields: vec![field] })
}

pub fn watch(tx: &Tx, ticket: Id<TicketRow>, user: UserId) -> Result<()> {
    if tx.get::<TicketWatcherRow>(&(ticket, user))?.is_some() || !tx.is_member(user)? {
        return Ok(());
    }
    tx.insert(&TicketWatcherRow { ticket_id: ticket, user_id: user })
}
pub fn watchers(tx: &Tx, ticket: Id<TicketRow>) -> Result<Vec<UserId>> {
    Ok(tx.all(TicketWatcherRow::query().filter(TicketWatcherRow::TICKET_ID.eq(ticket)))?.into_iter().map(|w| w.user_id).collect())
}

pub fn notice_id(to: UserId, kind: &str, about: &str) -> Id<NoticeRow> {
    Id::derived("tacktick.notice", &format!("{to}/{kind}/{about}"))
}
/// Tells one person about a ticket, unless they did it themselves, do not want it, or know it already. `about` is what it is
/// about: the same is never told twice.
pub fn tell(tx: &Tx, to: UserId, kind: &str, t: &TicketRow, about: &str, text: &str) -> Result<()> {
    let by = tx.user().ok();
    if by == Some(to) || !tx.is_member(to)? {
        return Ok(());
    }
    if let Some(p) = tx.get::<PreferenceRow>(&preference_id(to))?
        && ((kind == "assigned" && !p.notify_assigned) || (kind == "commented" && !p.notify_comments))
    {
        return Ok(());
    }
    let id = notice_id(to, kind, about);
    if tx.get::<NoticeRow>(&id)?.is_some() {
        return Ok(());
    }
    if ["assigned", "closed"].contains(&kind) {
        let just_now = NoticeRow::query().filter(NoticeRow::TICKET_ID.eq(t.id)).filter(NoticeRow::OWNER_ID.eq(to)).filter(NoticeRow::KIND.eq(kind)).filter(NoticeRow::AT.gt(now() - TOGETHER));
        if tx.first(just_now)?.is_some() {
            return Ok(());
        }
    }
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(200).collect();
    tx.insert(&NoticeRow { id, owner_id: to, kind: kind.into(), ticket_id: Some(t.id), habit_id: None, by_user: by, text, at: now(), seen: false })
}
/// Those who are mentioned in the text now, but were not before.
pub fn mentioned(old: &str, new: &str) -> Vec<UserId> {
    let before = tacktick_core::mentions(old);
    tacktick_core::mentions(new).into_iter().filter(|m| !before.iter().any(|b| same(b, m))).filter_map(|m| m.parse().ok()).collect()
}
