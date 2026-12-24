//! What follows from a change, by a method or by an app that was offline, in the same transaction. It sees all rows, and
//! what it writes is neither checked nor followed.
use crate::{DAY, Tacktick, Tx, activity::{self, change, changed, mentioned, part_changed, tell, watch}, store::Store, tables::{CounterRow, OldNameRow, ToldRow, WantedRow}, upkeep};
use chrono::DateTime;
use tacktick_api::*;
use tacktick_core::{day, error, find::{self, is_closed}, local_time, notices, now, order::between, place::{self, Placed}, preference_id, repeat::{self, Rule}, tickets, today_of};
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Tacktick>) {
    r.on_change(board);
    r.on_change(status);
    r.on_change(|tx, c: &Change<LabelRow>| match c {
        Change { old: Some(old), new: None } => label_deleted(tx, old),
        _ => Ok(()),
    });
    r.on_change(|tx, c: &Change<TicketTypeRow>| match c {
        Change { old: Some(old), new: None } => type_deleted(tx, old),
        Change { old: None, new: Some(new) } => type_arrived(tx, new),
        _ => keep_short(tx, c),
    });
    r.on_change(|tx, c: &Change<FieldRow>| match c {
        Change { old: Some(old), new: None } => field_deleted(tx, old),
        _ => keep_short(tx, c),
    });
    r.on_change(|tx, c: &Change<FieldOptionRow>| match c {
        Change { old: Some(old), new: None } => option_deleted(tx, old),
        _ => keep_short(tx, c),
    });
    r.on_change(|tx, c: &Change<TicketRow>| match c {
        Change { old: None, new: Some(new) } => ticket_created(tx, new.clone()),
        Change { old: Some(old), new: Some(new) } => ticket_changed(tx, old, new.clone()),
        Change { old: Some(old), new: None } => ticket_deleted(tx, old),
        _ => Ok(()),
    });
    r.on_change(ticket_label);
    r.on_change(ticket_field);
    r.on_change(ticket_link);
    r.on_change(checklist_item);
    r.on_change(ticket_file);
    r.on_change(|tx, c: &Change<TicketUrlRow>| match c.new.as_ref().or(c.old.as_ref()) {
        Some(row) => part_changed(tx, row.ticket_id, change("url", c.old.as_ref().map(|u| u.url.clone()), c.new.as_ref().map(|u| u.url.clone()))),
        None => Ok(()),
    });
    r.on_change(comment);
    r.on_change(keep_short::<HabitRow>);
    r.on_change(preference);
}

/// A place that got too long.
fn keep_short<R: Placed>(tx: &Tx, c: &Change<R>) -> Result<()> {
    c.new.as_ref().map_or(Ok(()), |new| place::shorten(&Store(tx), new))
}

fn board(tx: &Tx, c: &Change<BoardRow>) -> Result<()> {
    match (&c.old, &c.new) {
        (None, Some(new)) => {
            if tx.get::<CounterRow>(&new.id)?.is_none() {
                tx.insert(&CounterRow { id: new.id, last: 0 })?;
            }
            let prefix = free_prefix(tx, new)?;
            if prefix != new.prefix {
                tx.edit(&new.id, |b: &mut BoardRow| b.prefix = prefix)?;
            }
            place::shorten(&Store(tx), new)
        }
        (Some(old), None) => board_deleted(tx, old.id),
        _ => keep_short(tx, c),
    }
}
/// Its own, or if another board has it already, one with a digit at the end.
fn free_prefix(tx: &Tx, b: &BoardRow) -> Result<String> {
    let taken = |p: &str| Ok::<_, Error>(tx.first(BoardRow::query().filter(BoardRow::PREFIX.eq(p)).filter(BoardRow::ID.ne(b.id)))?.is_some());
    if !taken(&b.prefix)? {
        return Ok(b.prefix.clone());
    }
    for n in 2..10_000 {
        let digits = n.to_string();
        let new = format!("{}{digits}", &b.prefix[..b.prefix.len().min(5 - digits.len())]);
        if !taken(&new)? {
            return Ok(new);
        }
    }
    Err(error("tacktick.prefix_taken", "Another board has this short name."))
}
/// Its statuses, labels and so on went with it. The tickets go in steps.
pub fn board_deleted(tx: &Tx, id: Id<BoardRow>) -> Result<()> {
    for p in tx.all(PreferenceRow::query().filter(PreferenceRow::DEFAULT_BOARD.eq(id)))? {
        tx.edit(&p.id, |p: &mut PreferenceRow| p.default_board = None)?;
    }
    tx.enqueue(upkeep::clear_job(id))
}

fn status(tx: &Tx, c: &Change<StatusRow>) -> Result<()> {
    if let (Some(old), Some(new)) = (&c.old, &c.new)
        && is_closed(&old.kind) != is_closed(&new.kind)
    {
        let closed_at = is_closed(&new.kind).then(now);
        for t in tx.all(TicketRow::query().filter(TicketRow::STATUS_ID.eq(new.id)))? {
            tx.edit(&t.id, |t: &mut TicketRow| t.closed_at = closed_at)?;
        }
    }
    if let (None, Some(new)) = (&c.old, &c.new) {
        status_arrived(tx, new)?;
    }
    keep_short(tx, c)
}
fn status_arrived(tx: &Tx, new: &StatusRow) -> Result<()> {
    for w in tx.all(WantedRow::query().filter(WantedRow::STATUS_ID.eq(new.id)))? {
        let Some(mut t) = tx.get::<TicketRow>(&w.id)?.filter(|t| t.board_id == new.board_id) else { continue };
        t.status_id = new.id;
        t.closed_at = is_closed(&new.kind).then_some(t.edited_at);
        let row = t.clone();
        tx.edit(&t.id, |t: &mut TicketRow| *t = row)?;
        made_closed(tx, &t, new)?;
        tx.edit(&w.id, |w: &mut WantedRow| w.status_id = None)?;
    }
    Ok(())
}
fn type_arrived(tx: &Tx, new: &TicketTypeRow) -> Result<()> {
    for w in tx.all(WantedRow::query().filter(WantedRow::TYPE_ID.eq(new.id)))? {
        if tx.get::<TicketRow>(&w.id)?.is_some_and(|t| t.board_id == new.board_id) {
            tx.edit(&w.id, |t: &mut TicketRow| t.type_id = Some(new.id))?;
        }
    }
    place::shorten(&Store(tx), new)
}
fn label_deleted(tx: &Tx, old: &LabelRow) -> Result<()> {
    for l in tx.all(TicketLabelRow::query().filter(TicketLabelRow::LABEL_ID.eq(old.id)))? {
        tx.delete::<TicketLabelRow>(&(l.ticket_id, l.label_id))?;
    }
    Ok(())
}
fn type_deleted(tx: &Tx, old: &TicketTypeRow) -> Result<()> {
    for t in tx.all(TicketRow::query().filter(TicketRow::BOARD_ID.eq(old.board_id)).filter(TicketRow::TYPE_ID.eq(old.id)))? {
        tx.edit(&t.id, |t: &mut TicketRow| t.type_id = None)?;
    }
    Ok(())
}
fn field_deleted(tx: &Tx, old: &FieldRow) -> Result<()> {
    for v in tx.all(TicketFieldRow::query().filter(TicketFieldRow::FIELD_ID.eq(old.id)))? {
        tx.delete::<TicketFieldRow>(&(v.ticket_id, v.field_id))?;
    }
    for o in tx.all(FieldOptionRow::query().filter(FieldOptionRow::BOARD_ID.eq(old.board_id)).filter(FieldOptionRow::FIELD_ID.eq(old.id)))? {
        tx.delete::<FieldOptionRow>(&(o.board_id, o.id))?;
    }
    Ok(())
}
fn option_deleted(tx: &Tx, old: &FieldOptionRow) -> Result<()> {
    for v in tx.all(TicketFieldRow::query().filter(TicketFieldRow::FIELD_ID.eq(old.field_id)))? {
        if v.value.0 == Some(FieldValue::Choice { option: old.id }) {
            tx.delete::<TicketFieldRow>(&(v.ticket_id, v.field_id))?;
        }
    }
    Ok(())
}

/// The next number of a board. None is used twice, also not after deleting.
pub fn next_number(tx: &Tx, board: Id<BoardRow>) -> Result<i64> {
    match tx.get::<CounterRow>(&board)? {
        Some(_) => Ok(tx.edit(&board, |c: &mut CounterRow| c.last += 1)?.last),
        None => {
            tx.insert(&CounterRow { id: board, last: 1 })?;
            Ok(1)
        }
    }
}

/// What an app says about when it was, if that is possible.
fn when(said: i64, not_before: i64) -> i64 {
    let now = now();
    if said > not_before && said <= now { said } else { now }
}

fn ticket_created(tx: &Tx, mut t: TicketRow) -> Result<()> {
    let all = find::statuses(&Store(tx), t.board_id)?;
    let status = match all.iter().find(|s| s.id == t.status_id) {
        Some(s) => s,
        // It was deleted while this ticket was made offline, or it is new too.
        None => find::first_status(&all).or(all.first()).ok_or_else(|| error("tacktick.no_such_value", "This board has no status."))?,
    };
    let mut wanted = WantedRow { id: t.id, status_id: (t.status_id != status.id).then_some(t.status_id), type_id: None };
    t.status_id = status.id;
    if let Some(id) = t.type_id && tx.get::<TicketTypeRow>(&(t.board_id, id))?.is_none() {
        (wanted.type_id, t.type_id) = (t.type_id, None);
    }
    if (wanted.status_id.is_some() || wanted.type_id.is_some()) && tx.get::<WantedRow>(&t.id)?.is_none() {
        tx.insert(&wanted)?;
    }
    if let Some(user) = t.assignee_id && !tx.is_member(user)? {
        t.assignee_id = None;
    }
    (t.created_at, t.edited_at) = (when(t.created_at, 0), when(t.edited_at, 0));
    t.closed_at = is_closed(&status.kind).then_some(t.edited_at);
    let user = tx.user()?;
    added(tx, &mut t, Some(user))?;
    watch(tx, t.id, user)?;
    // An app may send a sub-ticket before the one above it.
    for below in tx.all(TicketRow::query().filter(TicketRow::PARENT_ID.eq(t.id)).filter(TicketRow::BOARD_ID.ne(t.board_id)))? {
        tx.edit(&below.id, |b: &mut TicketRow| b.parent_id = None)?;
    }
    made_closed(tx, &t, status)?;
    place::shorten(&Store(tx), &t)
}
/// It may have been made and closed while the app was offline.
fn made_closed(tx: &Tx, t: &TicketRow, status: &StatusRow) -> Result<()> {
    if t.closed_at.is_none() {
        return Ok(());
    }
    let done = status.kind == "done";
    tx.emit(TicketClosed { ticket: t.id, board: t.board_id, done })?;
    if done { repeat(tx, t) } else { Ok(()) }
}
/// Everything a new ticket needs, no matter who made it. It is in the table already.
fn added(tx: &Tx, t: &mut TicketRow, by: Option<UserId>) -> Result<()> {
    t.number = Some(next_number(tx, t.board_id)?);
    let new = t.clone();
    tx.edit(&t.id, |t: &mut TicketRow| *t = new)?;
    activity::add_as(tx, Id::new(), t.id, by, "created", vec![])?;
    if let Some(user) = t.assignee_id {
        watch(tx, t.id, user)?;
        if by.is_some() {
            tell(tx, user, "assigned", t, &t.id.to_string(), &t.title)?;
        }
    }
    if by.is_some() {
        for user in mentioned("", &t.description) {
            tell(tx, user, "mentioned", t, &t.id.to_string(), &t.title)?;
        }
    }
    tx.emit(TicketCreated { ticket: t.id, board: t.board_id })
}

fn status_name(tx: &Tx, t: &TicketRow) -> Result<Option<String>> {
    Ok(Some(tx.get::<StatusRow>(&(t.board_id, t.status_id))?.map_or_else(|| t.status_id.to_string(), |s| s.name)))
}
/// The fields that are different, by their names in `Values`, with values that people can read. People are ids, as their names
/// change.
fn differences(tx: &Tx, old: &TicketRow, new: &TicketRow) -> Result<Vec<FieldChange>> {
    let mut all = vec![];
    let mut add = |field: &str, a: Option<String>, b: Option<String>| all.push(change(field, a, b));
    macro_rules! field {
        ($field:ident, $name:literal, $show:expr) => {
            if old.$field != new.$field {
                let show = $show;
                add($name, show(old)?, show(new)?);
            }
        };
    }
    let some = |s: &str| (!s.is_empty()).then(|| s.to_string());
    field!(title, "title", |t: &TicketRow| Ok::<_, Error>(some(&t.title)));
    field!(description, "description", |t: &TicketRow| Ok::<_, Error>(some(&t.description)));
    field!(status_id, "status", |t: &TicketRow| status_name(tx, t));
    field!(type_id, "ticket_type", |t: &TicketRow| Ok::<_, Error>(match t.type_id {
        Some(id) => Some(tx.get::<TicketTypeRow>(&(t.board_id, id))?.map_or_else(|| id.to_string(), |x| x.name)),
        None => None,
    }));
    field!(parent_id, "parent", |t: &TicketRow| t.parent_id.map(|p| find::name_or_id(&Store(tx), p)).transpose());
    field!(assignee_id, "assignee", |t: &TicketRow| Ok::<_, Error>(t.assignee_id.map(|u| u.to_string())));
    field!(priority, "priority", |t: &TicketRow| Ok::<_, Error>(t.priority.clone()));
    field!(points, "points", |t: &TicketRow| Ok::<_, Error>(t.points.map(|p| p.to_string())));
    field!(minutes, "minutes", |t: &TicketRow| Ok::<_, Error>(t.minutes.map(|m| m.to_string())));
    field!(size, "size", |t: &TicketRow| Ok::<_, Error>(t.size.clone()));
    field!(starts_on, "starts_on", |t: &TicketRow| Ok::<_, Error>(t.starts_on.clone()));
    field!(due_on, "due_on", |t: &TicketRow| Ok::<_, Error>(t.due_on.clone()));
    field!(due_time, "due_time", |t: &TicketRow| Ok::<_, Error>(t.due_time.clone()));
    field!(repeats, "repeats", |t: &TicketRow| Ok::<_, Error>(t.repeats.clone()));
    field!(repeats_from, "repeats_from", |t: &TicketRow| Ok::<_, Error>(some(&t.repeats_from)));
    field!(archived, "archived", |t: &TicketRow| Ok::<_, Error>(t.archived.then(|| "yes".to_string())));
    Ok(all)
}

pub fn ticket_changed(tx: &Tx, old: &TicketRow, mut t: TicketRow) -> Result<()> {
    if old.place != t.place {
        place::shorten(&Store(tx), &t)?;
    }
    let changes = differences(tx, old, &t)?;
    if changes.is_empty() {
        // The clock of the device is wrong.
        return if t.edited_at > now() { tx.edit(&t.id, |t: &mut TicketRow| t.edited_at = now()).map(drop) } else { Ok(()) };
    }
    // What somebody chose since then counts.
    if (old.status_id, old.type_id) != (t.status_id, t.type_id) && tx.get::<WantedRow>(&t.id)?.is_some() {
        tx.delete::<WantedRow>(&t.id)?;
    }
    let before = tx.get::<StatusRow>(&(old.board_id, old.status_id))?.is_some_and(|s| is_closed(&s.kind));
    let status = tx.get::<StatusRow>(&(t.board_id, t.status_id))?;
    let closed = status.as_ref().is_some_and(|s| is_closed(&s.kind));
    let (edited_at, closed_at) = (when(t.edited_at, old.edited_at), t.closed_at);
    t.edited_at = edited_at;
    if before != closed {
        t.closed_at = closed.then_some(edited_at);
    }
    if (t.edited_at, t.closed_at) != (old.edited_at, closed_at) {
        let (e, c) = (t.edited_at, t.closed_at);
        tx.edit(&t.id, |t: &mut TicketRow| (t.edited_at, t.closed_at) = (e, c))?;
    }
    let fields: Vec<_> = changes.iter().map(|c| c.field.clone()).collect();
    changed(tx, t.id, changes)?;

    if let Some(user) = t.assignee_id && old.assignee_id != t.assignee_id {
        watch(tx, t.id, user)?;
        tell(tx, user, "assigned", &t, &format!("{}/{edited_at}", t.id), &t.title)?;
    }
    for user in mentioned(&old.description, &t.description) {
        tell(tx, user, "mentioned", &t, &t.id.to_string(), &t.title)?;
    }
    tx.emit(TicketChanged { ticket: t.id, board: t.board_id, fields })?;
    if before || !closed {
        return Ok(());
    }
    let done = status.is_some_and(|s| s.kind == "done");
    for user in tickets::watchers(&Store(tx), t.id)? {
        tell(tx, user, "closed", &t, &format!("{}/{edited_at}", t.id), &t.title)?;
    }
    tx.emit(TicketClosed { ticket: t.id, board: t.board_id, done })?;
    if done { repeat(tx, &t) } else { Ok(()) }
}

/// The one that follows a repeating ticket which is done. Its id comes from the old one, so there is only one, no matter how
/// often and on how many devices that is closed.
fn repeat(tx: &Tx, old: &TicketRow) -> Result<()> {
    let id = Id::derived("tacktick.repeat", &old.id.to_string());
    let Some(rule) = old.repeats.as_deref().and_then(Rule::parse) else { return Ok(()) };
    if tx.get::<TicketRow>(&id)?.is_some() {
        return Ok(());
    }
    // The day on which it was done, where the user is.
    let user = tx.user()?;
    let zone = local_time(tx.get(&preference_id(user))?.as_ref()).timezone();
    let done = match old.closed_at.and_then(DateTime::from_timestamp_millis) {
        Some(at) => at.with_timezone(&zone).date_naive(),
        None => today_of(&Store(tx), user)?,
    };
    let due = old.due_on.as_deref().and_then(day);
    let Some((next, rule)) = repeat::next(&rule, due, done, old.repeats_from != "done") else { return Ok(()) };
    let all = find::statuses(&Store(tx), old.board_id)?;
    // Without an open status there is nowhere to put it.
    let Some(status) = find::first_status(&all) else { return Ok(()) };
    // It begins as many days before it is due as the old one.
    let starts_on = old.starts_on.as_deref().and_then(day).map(|s| due.map_or(next, |due| next + (s - due)).to_string()).filter(|s| day(s).is_some());
    let behind = tx.first(TicketRow::query().filter(TicketRow::BOARD_ID.eq(old.board_id)).filter(TicketRow::PLACE.gt(old.place.clone())).order(TicketRow::PLACE.asc()))?;
    let place = match between(Some(&old.place), behind.as_ref().map(|b| &*b.place)) {
        Some(p) => p,
        None => place::end_of_board(&Store(tx), old.board_id)?,
    };
    let now = now();
    let mut t = TicketRow {
        id, number: None, status_id: status.id, starts_on, due_on: Some(next.to_string()), repeats: Some(rule.to_string()), place, archived: false, closed_at: None, created_at: now, edited_at: now,
        ..old.clone()
    };
    if let Some(user) = t.assignee_id && !tx.is_member(user)? {
        t.assignee_id = None;
    }
    tx.insert(&t)?;
    added(tx, &mut t, None)?;
    for w in tickets::watchers(&Store(tx), old.id)? {
        watch(tx, id, w)?;
    }
    for l in tx.all(TicketLabelRow::query().filter(TicketLabelRow::TICKET_ID.eq(old.id)))? {
        tx.insert(&TicketLabelRow { ticket_id: id, ..l })?;
    }
    for f in tx.all(TicketFieldRow::query().filter(TicketFieldRow::TICKET_ID.eq(old.id)))? {
        tx.insert(&TicketFieldRow { ticket_id: id, ..f })?;
    }
    for i in tx.all(ChecklistItemRow::query().filter(ChecklistItemRow::TICKET_ID.eq(old.id)))? {
        tx.insert(&ChecklistItemRow { ticket_id: id, id: Id::new(), done: false, ..i })?;
    }
    place::shorten(&Store(tx), &t)
}

fn ticket_deleted(tx: &Tx, old: &TicketRow) -> Result<()> {
    // Those below it become tickets of their own.
    for t in tx.all(TicketRow::query().filter(TicketRow::PARENT_ID.eq(old.id)))? {
        tx.edit(&t.id, |t: &mut TicketRow| t.parent_id = None)?;
    }
    clear_rest(tx, old.id)?;
    let name = tx.get::<BoardRow>(&old.board_id)?.and_then(|b| find::name_of(old, &b));
    activity::add(tx, old.id, "deleted", vec![change("title", Some(old.title.clone()), None), change("name", name, None)])
}
/// What belongs to a deleted ticket, but is no child of it.
pub fn clear_rest(tx: &Tx, id: Id<TicketRow>) -> Result<()> {
    for l in tx.all(TicketLinkRow::query().filter(TicketLinkRow::OTHER_ID.eq(id)))? {
        tx.delete::<TicketLinkRow>(&(l.ticket_id, l.other_id, l.kind))?;
    }
    for a in tx.all(ActivityRow::query().filter(ActivityRow::TICKET_ID.eq(id)))? {
        tx.delete::<ActivityRow>(&a.id)?;
    }
    for n in tx.all(NoticeRow::query().filter(NoticeRow::TICKET_ID.eq(id)))? {
        tx.delete::<NoticeRow>(&n.id)?;
    }
    for o in tx.all(OldNameRow::query().filter(OldNameRow::TICKET_ID.eq(id)))? {
        tx.delete::<OldNameRow>(&o.id)?;
    }
    Ok(())
}

fn ticket_label(tx: &Tx, c: &Change<TicketLabelRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    let Some(t) = tx.get::<TicketRow>(&row.ticket_id)? else { return Ok(()) };
    let name = tx.get::<LabelRow>(&(t.board_id, row.label_id))?.map_or_else(|| row.label_id.to_string(), |l| l.name);
    part_changed(tx, t.id, change("label", c.old.is_some().then(|| name.clone()), c.new.is_some().then(|| name.clone())))
}
fn ticket_field(tx: &Tx, c: &Change<TicketFieldRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    let Some(t) = tx.get::<TicketRow>(&row.ticket_id)? else { return Ok(()) };
    let show = |r: Option<&TicketFieldRow>| -> Result<Option<String>> {
        Ok(match r.and_then(|r| r.value.0.as_ref()) {
            None => None,
            Some(FieldValue::Text { text }) => Some(text.clone()),
            Some(FieldValue::Number { number }) => Some(number.to_string()),
            Some(FieldValue::Day { day }) => Some(day.clone()),
            Some(FieldValue::Choice { option }) => Some(tx.get::<FieldOptionRow>(&(t.board_id, *option))?.map_or_else(|| option.to_string(), |o| o.name)),
            Some(FieldValue::Checkbox { on }) => on.then(|| "yes".to_string()),
            Some(FieldValue::Link { url }) => Some(url.clone()),
        })
    };
    let name = tx.get::<FieldRow>(&(t.board_id, row.field_id))?.map_or_else(|| row.field_id.to_string(), |f| f.name);
    part_changed(tx, t.id, change(format!("fields.{name}"), show(c.old.as_ref())?, show(c.new.as_ref())?))
}
fn ticket_link(tx: &Tx, c: &Change<TicketLinkRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    let other = find::name_or_id(&Store(tx), row.other_id)?;
    part_changed(tx, row.ticket_id, change(row.kind.clone(), c.old.is_some().then(|| other.clone()), c.new.is_some().then(|| other.clone())))
}
fn checklist_item(tx: &Tx, c: &Change<ChecklistItemRow>) -> Result<()> {
    if let Some(new) = &c.new {
        place::shorten(&Store(tx), new)?;
    }
    match (&c.old, &c.new) {
        (Some(old), Some(new)) if old.done != new.done => {
            part_changed(tx, new.ticket_id, change("item_done", old.done.then(|| new.text.clone()), new.done.then(|| new.text.clone())))
        }
        (old, new) => {
            let Some(row) = new.as_ref().or(old.as_ref()) else { return Ok(()) };
            part_changed(tx, row.ticket_id, change("item", old.as_ref().map(|i| i.text.clone()), new.as_ref().map(|i| i.text.clone())))
        }
    }
}
fn ticket_file(tx: &Tx, c: &Change<TicketFileRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    if c.old.is_none() && (row.added_at > now() || row.added_at < now() - 90 * DAY) {
        tx.edit(&(row.ticket_id, row.id), |f: &mut TicketFileRow| f.added_at = now())?;
    }
    part_changed(tx, row.ticket_id, change("file", c.old.as_ref().map(|f| f.name.clone()), c.new.as_ref().map(|f| f.name.clone())))
}

fn commented(id: Id<CommentRow>) -> Id<ActivityRow> {
    Id::derived("tacktick.commented", &id.to_string())
}
fn comment(tx: &Tx, c: &Change<CommentRow>) -> Result<()> {
    let old_text = c.old.as_ref().map_or("", |o| &o.text);
    let Some(new) = &c.new else {
        let Some(old) = &c.old else { return Ok(()) };
        let id = commented(old.id);
        for m in tx.members()? {
            for kind in ["commented", "mentioned"] {
                let notice = notices::notice_id(m.user, kind, &old.id.to_string());
                if tx.get::<NoticeRow>(&notice)?.is_some() {
                    tx.delete::<NoticeRow>(&notice)?;
                }
            }
        }
        return if tx.get::<ActivityRow>(&id)?.is_some() { tx.delete::<ActivityRow>(&id) } else { Ok(()) };
    };
    let Some(t) = tx.get::<TicketRow>(&new.ticket_id)? else { return Ok(()) };
    let told = mentioned(old_text, &new.text);
    let about = new.id.to_string();
    if c.old.is_none() {
        let at = when(new.created_at, 0);
        if at != new.created_at {
            tx.edit(&(new.ticket_id, new.id), |c: &mut CommentRow| c.created_at = at)?;
        }
        activity::add_as(tx, commented(new.id), t.id, Some(new.author_id), "commented", vec![])?;
        watch(tx, t.id, new.author_id)?;
        for user in tickets::watchers(&Store(tx), t.id)?.into_iter().filter(|u| !told.contains(u)) {
            tell(tx, user, "commented", &t, &about, &new.text)?;
        }
        tx.emit(CommentAdded { ticket: t.id, comment: new.id })?;
    }
    told.into_iter().try_for_each(|user| tell(tx, user, "mentioned", &t, &about, &new.text))
}

/// A time that has passed already begins to count tomorrow. One that is still to come counts today; if there was a notice
/// today, its id is taken.
fn preference(tx: &Tx, c: &Change<PreferenceRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    let there = local_time(Some(new));
    let clock = there.format("%H:%M").to_string();
    let changed = c.old.as_ref().is_none_or(|o| (&o.morning, &o.time_zone) != (&new.morning, &new.time_zone));
    match &new.morning {
        Some(m) if changed && *m <= clock => mark_told(tx, new.id, &there.date_naive().to_string()),
        Some(_) if changed && tx.get::<ToldRow>(&new.id)?.is_some() => tx.delete::<ToldRow>(&new.id),
        _ => Ok(()),
    }
}
pub fn mark_told(tx: &Tx, id: Id<PreferenceRow>, day: &str) -> Result<()> {
    match tx.get::<ToldRow>(&id)? {
        Some(_) => tx.edit(&id, |t: &mut ToldRow| t.day = day.into()).map(drop),
        None => tx.insert(&ToldRow { id, day: day.into() }),
    }
}
