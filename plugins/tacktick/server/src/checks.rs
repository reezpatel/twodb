//! What a user may change. Runs for methods and for edits that an app made offline.
use crate::{DAY, Tacktick, Tx, activity::is_automatic, error, find::statuses, gone, invalid, now, preference_id};
use chrono::DateTime;
use tacktick_api::*;
use tacktick_core::{KINDS, PRIORITIES, SIZES, day, habit, is_time, order::is_place, repeat::Rule};
use twodb_sdk::prelude::*;

const LONGEST_TEXT: usize = 200_000;
const LONGEST_PLACE: usize = 10_000;
const FIELD_KINDS: [&str; 6] = ["text", "number", "day", "choice", "checkbox", "link"];
pub const LINK_KINDS: [&str; 3] = ["blocks", "relates", "duplicates"];

pub fn register(r: &mut Registrar<Tacktick>) {
    r.check(board);
    r.check(status);
    r.check(label);
    r.check(ticket_type);
    r.check(field);
    r.check(field_option);
    r.check(ticket);
    r.check(ticket_label);
    r.check(ticket_field);
    r.check(ticket_link);
    r.check(checklist_item);
    r.check(ticket_file);
    r.check(ticket_url);
    r.check(ticket_watcher);
    r.check(comment);
    r.check(|_, _: &Change<ActivityRow>| Err(server_only()));
    r.check(habit);
    r.check(habit_check);
    r.check(notice);
    r.check(preference);
}

fn server_only() -> Error {
    error("tacktick.server_only", "This can only be changed by the server.")
}
fn not_yours() -> Error {
    error("tacktick.not_yours", "This belongs to somebody else.")
}
fn never(what: &str) -> Error {
    invalid(format!("{what} never changes."))
}
fn name(text: &str, what: &str) -> Result<()> {
    if text.trim().is_empty() {
        return Err(invalid(format!("{what} is missing.")));
    }
    line(text, what)
}
fn line(text: &str, what: &str) -> Result<()> {
    if text.chars().count() > 500 || text.contains(|c: char| c.is_control()) {
        return Err(invalid(format!("{what} is too long, or has more than one line.")));
    }
    Ok(())
}
fn long(text: &str, what: &str) -> Result<()> {
    if text.len() > LONGEST_TEXT { Err(invalid(format!("{what} is too long."))) } else { Ok(()) }
}
fn color(text: &str) -> Result<()> {
    let ok = text.len() == 7 && text.starts_with('#') && text[1..].bytes().all(|b| b.is_ascii_hexdigit());
    if ok { Ok(()) } else { Err(invalid("A color looks like #4f63ad.")) }
}
fn place(text: &str) -> Result<()> {
    if is_place(text) && text.len() <= LONGEST_PLACE { Ok(()) } else { Err(invalid("The place in the list is wrong.")) }
}
fn one_of(value: &str, all: &[&str], what: &str) -> Result<()> {
    if all.contains(&value) { Ok(()) } else { Err(invalid(format!("{what} is one of: {}.", all.join(", ")))) }
}
fn a_day(text: Option<&str>) -> Result<()> {
    text.map_or(Ok(()), |t| crate::read_day(t).map(drop))
}
fn a_time(text: Option<&str>) -> Result<()> {
    if text.is_none_or(is_time) { Ok(()) } else { Err(invalid("A time looks like 17:30.")) }
}
fn web_address(text: &str) -> Result<()> {
    let rest = ["https://", "http://"].iter().find_map(|s| text.get(..s.len()).filter(|a| a.eq_ignore_ascii_case(s)).map(|_| &text[s.len()..]));
    let ok = rest.is_some_and(|r| !r.is_empty() && !r.starts_with('/')) && text.len() <= 2000 && !text.contains(|c: char| c.is_whitespace() || c.is_control());
    if ok { Ok(()) } else { Err(invalid("An address begins with https:// or http://.")) }
}

/// Something on a board changes: the board has to be there, and not archived.
pub fn on_board(tx: &Tx, id: Id<BoardRow>) -> Result<()> {
    match tx.get::<BoardRow>(&id)? {
        Some(b) if b.archived => Err(error("tacktick.board_archived", "The board is archived, so nothing on it can be changed.")),
        Some(_) => Ok(()),
        None => Err(gone()),
    }
}
fn on_ticket(tx: &Tx, id: Id<TicketRow>) -> Result<TicketRow> {
    let t = tx.get::<TicketRow>(&id)?.ok_or_else(gone)?;
    on_board(tx, t.board_id)?;
    Ok(t)
}
fn one_space(spaces: usize) -> Result<()> {
    if spaces > 1 { Err(invalid("It can only be in one space.")) } else { Ok(()) }
}

fn board(tx: &Tx, c: &Change<BoardRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    one_space(tx.spaces_of::<BoardRow>(&new.id)?.len())?;
    match &c.old {
        Some(old) if old == new => return Ok(()),
        Some(old) if old.prefix != new.prefix => return Err(never("The short name of a board")),
        Some(old) if old.mode != new.mode => return Err(never("The kind of a board")),
        Some(old) if (old.created_by, old.created_at) != (new.created_by, new.created_at) => return Err(server_only()),
        Some(_) => {}
        None if new.created_by != tx.user()? => return Err(not_yours()),
        None => {
            one_of(&new.mode, &["task", "todo"], "The kind of a board")?;
            if !(2..=5).contains(&new.prefix.len()) || !new.prefix.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit()) {
                return Err(invalid("The short name of a board has 2 to 5 letters or digits."));
            }
        }
    }
    name(&new.name, "The name")?;
    long(&new.description, "The description")?;
    color(&new.color)?;
    place(&new.place)
}
pub fn status(tx: &Tx, c: &Change<StatusRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    on_board(tx, row.board_id)?;
    if c.new.is_none() {
        // Not the last one, and tickets need one that is there.
        if statuses(tx, row.board_id)?.iter().all(|s| s.id == row.id) {
            return Err(invalid("A board needs at least one status."));
        }
        return if tx.first(TicketRow::query().filter(TicketRow::STATUS_ID.eq(row.id)))?.is_some() {
            Err(error("tacktick.status_in_use", "Tickets have this status. Give them another one first."))
        } else {
            Ok(())
        };
    }
    name(&row.name, "The name")?;
    color(&row.color)?;
    one_of(&row.kind, &KINDS, "What a status means")?;
    place(&row.place)
}
fn label(tx: &Tx, c: &Change<LabelRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    on_board(tx, row.board_id)?;
    name(&row.name, "The name")?;
    color(&row.color)
}
fn ticket_type(tx: &Tx, c: &Change<TicketTypeRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    on_board(tx, row.board_id)?;
    name(&row.name, "The name")?;
    line(&row.icon, "The icon")?;
    color(&row.color)?;
    place(&row.place)
}
fn field(tx: &Tx, c: &Change<FieldRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    on_board(tx, row.board_id)?;
    if c.old.as_ref().is_some_and(|o| o.kind != row.kind) {
        return Err(never("The kind of a field"));
    }
    name(&row.name, "The name")?;
    one_of(&row.kind, &FIELD_KINDS, "The kind of a field")?;
    place(&row.place)
}
fn field_option(tx: &Tx, c: &Change<FieldOptionRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    on_board(tx, row.board_id)?;
    if c.new.is_none() {
        return Ok(());
    }
    if c.old.as_ref().is_some_and(|o| o.field_id != row.field_id) {
        return Err(never("The field of a choice"));
    }
    if tx.get::<FieldRow>(&(row.board_id, row.field_id))?.ok_or_else(gone)?.kind != "choice" {
        return Err(invalid("Only a field of the kind choice has something to choose."));
    }
    name(&row.name, "The name")?;
    color(&row.color)?;
    place(&row.place)
}

/// Only what is new is looked at. Something else may have become wrong without this user, e.g. if the assignee has left.
fn ticket(tx: &Tx, c: &Change<TicketRow>) -> Result<()> {
    let Some(new) = &c.new else {
        // A board that is gone takes its tickets with it.
        return c.old.as_ref().map_or(Ok(()), |t| if tx.get::<BoardRow>(&t.board_id)?.is_none() { Ok(()) } else { on_board(tx, t.board_id) });
    };
    let old = c.old.as_ref();
    match old {
        Some(old) if (old.number, old.closed_at, old.created_by, old.created_at) != (new.number, new.closed_at, new.created_by, new.created_at) => return Err(server_only()),
        Some(old) if old.board_id != new.board_id => return Err(invalid("Use tacktick.ticket.to_board to move a ticket to another board.")),
        None if new.number.is_some() || new.closed_at.is_some() => return Err(server_only()),
        None if new.created_by != tx.user()? => return Err(not_yours()),
        _ => {}
    }
    on_board(tx, new.board_id)?;
    macro_rules! changed {
        ($field:ident) => {
            old.is_none_or(|o| o.$field != new.$field)
        };
    }
    if changed!(title) {
        name(&new.title, "The title")?;
    }
    if changed!(description) {
        long(&new.description, "The description")?;
    }
    // A new ticket must not get lost because somebody deleted its status, type or parent meanwhile. `follow` repairs it.
    let missing = |what: &str| if old.is_none() { Ok(()) } else { Err(error("tacktick.no_such_value", format!("The {what} does not exist any more."))) };
    if changed!(status_id) {
        if tx.get::<StatusRow>(&(new.board_id, new.status_id))?.is_none() {
            if tx.first(StatusRow::query().all_spaces().filter(StatusRow::ID.eq(new.status_id)))?.is_some() {
                return Err(invalid("The status belongs to another board."));
            }
            missing("status")?;
        }
    }
    if changed!(type_id) && let Some(id) = new.type_id {
        if tx.get::<TicketTypeRow>(&(new.board_id, id))?.is_none() {
            if tx.first(TicketTypeRow::query().all_spaces().filter(TicketTypeRow::ID.eq(id)))?.is_some() {
                return Err(invalid("The type belongs to another board."));
            }
            missing("type")?;
        }
    }
    if changed!(parent_id) && let Some(id) = new.parent_id {
        let one_level = || error("tacktick.one_level", "A sub-ticket cannot have sub-tickets.");
        if id == new.id || tx.first(TicketRow::query().filter(TicketRow::PARENT_ID.eq(new.id)))?.is_some() {
            return Err(one_level());
        }
        match tx.get::<TicketRow>(&id)? {
            Some(p) if p.parent_id.is_some() => return Err(one_level()),
            Some(p) if p.board_id != new.board_id => return Err(invalid("The ticket above it is on another board.")),
            Some(_) => {}
            None => missing("ticket above it")?,
        }
    }
    if changed!(assignee_id) && let Some(user) = new.assignee_id && !tx.is_member(user)? {
        missing("person")?;
    }
    if let Some(p) = &new.priority {
        one_of(p, &PRIORITIES, "The priority")?;
    }
    if let Some(s) = &new.size {
        one_of(s, &SIZES, "The size")?;
    }
    if new.points.is_some_and(|p| !(0.0..=100_000.0).contains(&p)) || new.minutes.is_some_and(|m| !(0..=10_000_000).contains(&m)) {
        return Err(invalid("The estimate is too large, or below 0."));
    }
    a_day(new.starts_on.as_deref())?;
    a_day(new.due_on.as_deref())?;
    a_time(new.due_time.as_deref())?;
    if new.repeats.as_ref().is_some_and(|r| Rule::parse(r).is_none()) {
        return Err(invalid("This is no rule for repeating. One looks like FREQ=WEEKLY;BYDAY=MO."));
    }
    one_of(&new.repeats_from, &["due", "done"], "What repeating counts from")?;
    place(&new.place)
}

fn ticket_label(tx: &Tx, c: &Change<TicketLabelRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    let t = on_ticket(tx, row.ticket_id)?;
    if c.new.is_some() && tx.get::<LabelRow>(&(t.board_id, row.label_id))?.is_none() {
        return Err(error("tacktick.no_such_value", "There is no such label on this board."));
    }
    Ok(())
}
fn ticket_field(tx: &Tx, c: &Change<TicketFieldRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    let t = on_ticket(tx, row.ticket_id)?;
    let Some(value) = c.new.as_ref().and_then(|n| n.value.0.as_ref()) else { return Ok(()) };
    let f = tx.get::<FieldRow>(&(t.board_id, row.field_id))?.ok_or_else(|| error("tacktick.no_such_value", "There is no such field on this board."))?;
    let wrong = || invalid(format!("The field \"{}\" is of the kind {}.", f.name, f.kind));
    let kind = match value {
        FieldValue::Text { text } => long(text, "The text").map(|_| "text")?,
        FieldValue::Number { number } if !number.is_finite() => return Err(wrong()),
        FieldValue::Number { .. } => "number",
        FieldValue::Day { day } => a_day(Some(day)).map(|_| "day")?,
        FieldValue::Choice { option } => match tx.get::<FieldOptionRow>(&(t.board_id, *option))? {
            Some(o) if o.field_id == f.id => "choice",
            _ => return Err(error("tacktick.no_such_value", format!("The field \"{}\" has no such choice.", f.name))),
        },
        FieldValue::Checkbox { .. } => "checkbox",
        FieldValue::Link { url } => web_address(url).map(|_| "link")?,
    };
    if kind == f.kind { Ok(()) } else { Err(wrong()) }
}
fn ticket_link(tx: &Tx, c: &Change<TicketLinkRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    on_ticket(tx, row.ticket_id)?;
    if c.new.is_none() {
        return Ok(());
    }
    one_of(&row.kind, &LINK_KINDS, "The kind of a relation")?;
    if row.ticket_id == row.other_id {
        return Err(invalid("A ticket cannot have a relation with itself."));
    }
    tx.get::<TicketRow>(&row.other_id)?.ok_or_else(gone)?;
    if row.kind != "blocks" {
        return Ok(());
    }
    // Does the other one block this one, maybe through more of them?
    let (mut seen, mut open) = (std::collections::HashSet::from([row.other_id]), vec![row.other_id]);
    while let Some(id) = open.pop() {
        if id == row.ticket_id {
            return Err(invalid("These tickets would block each other."));
        }
        let blocks = TicketLinkRow::query().filter(TicketLinkRow::TICKET_ID.eq(id)).filter(TicketLinkRow::KIND.eq("blocks"));
        open.extend(tx.all(blocks)?.into_iter().map(|l| l.other_id).filter(|o| seen.insert(*o)));
    }
    Ok(())
}
fn checklist_item(tx: &Tx, c: &Change<ChecklistItemRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    on_ticket(tx, row.ticket_id)?;
    name(&row.text, "The text")?;
    place(&row.place)
}
fn ticket_file(tx: &Tx, c: &Change<TicketFileRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    on_ticket(tx, row.ticket_id)?;
    match (&c.old, &c.new) {
        (None, Some(new)) if new.added_by != tx.user()? => return Err(not_yours()),
        (Some(old), Some(new)) if (old.added_by, old.added_at) != (new.added_by, new.added_at) => return Err(server_only()),
        _ => {}
    }
    name(&row.name, "The name")?;
    line(&row.kind, "The kind")?;
    if row.size < 0 { Err(invalid("The size is wrong.")) } else { Ok(()) }
}
fn ticket_url(tx: &Tx, c: &Change<TicketUrlRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    on_ticket(tx, row.ticket_id)?;
    if c.new.is_none() {
        return Ok(());
    }
    web_address(&row.url)?;
    line(&row.title, "The title")
}
/// Also on an archived board, so that everybody can stop being told.
fn ticket_watcher(tx: &Tx, c: &Change<TicketWatcherRow>) -> Result<()> {
    match &c.new {
        Some(new) if !tx.is_member(new.user_id)? => Err(error("tacktick.no_such_value", "This person is not a member.")),
        _ => Ok(()),
    }
}
fn comment(tx: &Tx, c: &Change<CommentRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    if row.author_id != tx.user()? || c.old.as_ref().is_some_and(|o| o.author_id != row.author_id) {
        return Err(not_yours());
    }
    on_ticket(tx, row.ticket_id)?;
    match (&c.old, &c.new) {
        (Some(old), Some(new)) if (old.automatic, old.created_at) != (new.automatic, new.created_at) => return Err(server_only()),
        (None, Some(new)) if new.automatic != is_automatic(tx.caller()) => return Err(server_only()),
        _ => {}
    }
    if row.text.trim().is_empty() {
        return Err(invalid("The comment is empty."));
    }
    long(&row.text, "The comment")
}

fn habit(tx: &Tx, c: &Change<HabitRow>) -> Result<()> {
    let user = tx.user()?;
    if [&c.old, &c.new].into_iter().flatten().any(|h| h.owner_id != user) {
        return Err(not_yours());
    }
    let Some(new) = &c.new else { return Ok(()) };
    one_space(tx.spaces_of::<HabitRow>(&new.id)?.len())?;
    name(&new.name, "The name")?;
    color(&new.color)?;
    if !habit::is_valid(&new.schedule.0) {
        return Err(invalid("This schedule is not possible."));
    }
    if !(1..=1000).contains(&new.target) || new.goal_streak.is_some_and(|g| !(1..=100_000).contains(&g)) {
        return Err(invalid("The goal is too large, or below 1."));
    }
    a_time(new.remind_at.as_deref())?;
    a_day(Some(&new.starts_on))?;
    place(&new.place)
}
fn habit_check(tx: &Tx, c: &Change<HabitCheckRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    if tx.get::<HabitRow>(&row.habit_id)?.ok_or_else(gone)?.owner_id != tx.user()? {
        return Err(not_yours());
    }
    a_day(Some(&row.day))?;
    // Somewhere, tomorrow has begun already.
    let tomorrow = DateTime::from_timestamp_millis(now() + DAY).map(|t| t.date_naive());
    if c.new.is_some() && day(&row.day) > tomorrow { Err(invalid("This day is still to come.")) } else { Ok(()) }
}
fn notice(_: &Tx, c: &Change<NoticeRow>) -> Result<()> {
    match (&c.old, &c.new) {
        (Some(old), Some(new)) if NoticeRow { seen: new.seen, ..old.clone() } == *new => Ok(()),
        _ => Err(server_only()),
    }
}
fn preference(tx: &Tx, c: &Change<PreferenceRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    if new.id != preference_id(new.owner_id) {
        return Err(invalid("The id of the settings is wrong."));
    }
    if new.time_zone.parse::<chrono_tz::Tz>().is_err() {
        return Err(invalid("There is no such time zone. One looks like Asia/Kolkata."));
    }
    one_of(&new.week_starts, &["monday", "sunday"], "The start of the week")?;
    a_time(new.morning.as_deref())?;
    match new.default_board {
        Some(b) if c.old.as_ref().is_none_or(|o| o.default_board != Some(b)) && tx.get::<BoardRow>(&b)?.is_none() => Err(gone()),
        _ => Ok(()),
    }
}
