//! Finds things by the names that people and scripts use.
use crate::{Tx, error, short, tables::OldNameRow};
use tacktick_api::*;
use twodb_sdk::{Member, prelude::*};

/// Errors name at most so many possible ones.
const SHOWN: usize = 30;

pub trait Named {
    fn id(&self) -> String;
    fn name(&self) -> &str;
}
macro_rules! named {
    ($($row:ty: $id:ident),*) => {$(
        impl Named for $row {
            fn id(&self) -> String {
                self.$id.to_string()
            }
            fn name(&self) -> &str {
                &self.name
            }
        }
    )*};
}
named!(StatusRow: id, LabelRow: id, TicketTypeRow: id, FieldRow: id, FieldOptionRow: id, Member: user);

pub fn same(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}
pub fn short_list(possible: &[String]) -> String {
    if possible.is_empty() { String::new() } else { format!(" Possible are: {}.", possible[..possible.len().min(SHOWN)].join(", ")) }
}
fn with_list(code: &'static str, message: String, what: &str, name: &str, mut possible: Vec<String>) -> Error {
    possible.truncate(SHOWN);
    let list = short_list(&possible);
    let data = serde_json::json!({ "what": what, "name": short(name), "possible": possible });
    Error { data: Some(data), ..error(code, message + &list) }
}
pub fn missing(what: &str, name: &str, possible: Vec<String>) -> Error {
    let code = if ["board", "ticket"].contains(&what) { "tacktick.not_found" } else { "tacktick.no_such_value" };
    with_list(code, format!("There is no {what} \"{}\".", short(name)), what, name, possible)
}

/// The one with this id or name. Capitals make no difference.
pub fn pick<'a, T: Named>(what: &str, name: &str, all: &'a [T]) -> Result<&'a T> {
    if let Some(found) = all.iter().find(|x| x.id().eq_ignore_ascii_case(name.trim())) {
        return Ok(found);
    }
    let found: Vec<_> = all.iter().filter(|x| same(x.name(), name)).collect();
    one(what, name, found, all)
}
fn one<'a, T: Named>(what: &str, name: &str, found: Vec<&'a T>, all: &'a [T]) -> Result<&'a T> {
    match &found[..] {
        [one] => Ok(one),
        [] => Err(missing(what, name, all.iter().map(|x| x.name().to_string()).collect())),
        several => {
            let ids = several.iter().map(|x| format!("{} ({})", x.id(), x.name())).collect();
            Err(with_list("tacktick.several", format!("The name \"{}\" fits several. Give the id of the {what}.", short(name)), what, name, ids))
        }
    }
}
/// `me`, an id, the name, or one word of it: `@asha` for Asha Rao.
pub fn person(tx: &Tx, name: &str) -> Result<UserId> {
    if same(name, "me") {
        return tx.user();
    }
    let all = tx.members()?;
    if let Some(m) = all.iter().find(|m| m.user.to_string().eq_ignore_ascii_case(name.trim())) {
        return Ok(m.user);
    }
    let whole: Vec<_> = all.iter().filter(|m| same(&m.name, name)).collect();
    let word = || all.iter().filter(|m| m.name.split_whitespace().any(|w| same(w, name))).collect();
    Ok(one("member", name, if whole.is_empty() { word() } else { whole }, &all)?.user)
}

pub fn boards(tx: &Tx) -> Result<Vec<BoardRow>> {
    tx.all(BoardRow::query().all_spaces().order(BoardRow::PLACE.asc()))
}
pub fn board(tx: &Tx, name: &str) -> Result<BoardRow> {
    let name = name.trim();
    if let Ok(id) = name.parse()
        && let Some(b) = tx.get::<BoardRow>(&id)?
    {
        return Ok(b);
    }
    let found = tx.first(BoardRow::query().all_spaces().filter(BoardRow::PREFIX.eq(name.to_uppercase())))?;
    found.map(Ok).unwrap_or_else(|| Err(missing("board", name, boards(tx)?.into_iter().filter(|b| !b.archived).map(|b| b.prefix).collect())))
}

fn old_name(name: &str) -> Id<OldNameRow> {
    Id::derived("tacktick.old_name", name)
}
pub fn remember_name(tx: &Tx, name: &str, ticket: Id<TicketRow>) -> Result<()> {
    let row = OldNameRow { id: old_name(name), ticket_id: ticket };
    if tx.get::<OldNameRow>(&row.id)?.is_some() { tx.edit(&row.id.clone(), |o: &mut OldNameRow| *o = row).map(drop) } else { tx.insert(&row) }
}
/// The ticket and its board. `TT-42`, also the name it had on another board, or an id.
pub fn ticket(tx: &Tx, name: &str) -> Result<(TicketRow, BoardRow)> {
    // One whose board is being deleted is not there any more.
    match look_for(tx, name.trim())? {
        Some(t) => match tx.get::<BoardRow>(&t.board_id)? {
            Some(b) => Ok((t, b)),
            None => Err(missing("ticket", name, vec![])),
        },
        None => Err(missing("ticket", name, vec![])),
    }
}
fn look_for(tx: &Tx, name: &str) -> Result<Option<TicketRow>> {
    if let Ok(id) = name.parse::<Id<TicketRow>>() {
        return tx.get(&id);
    }
    let name = name.to_uppercase();
    let Some((prefix, number)) = name.rsplit_once('-') else { return Ok(None) };
    let Ok(number) = number.parse::<i64>() else { return Ok(None) };
    if let Some(b) = tx.first(BoardRow::query().all_spaces().filter(BoardRow::PREFIX.eq(prefix)))? {
        let found = tx.first(TicketRow::query().filter(TicketRow::BOARD_ID.eq(b.id)).filter(TicketRow::NUMBER.eq(number)))?;
        if found.is_some() {
            return Ok(found);
        }
    }
    // Written as `TT-042`, it is still the same.
    match tx.get::<OldNameRow>(&old_name(&format!("{prefix}-{number}")))? {
        Some(o) => tx.get(&o.ticket_id),
        None => Ok(None),
    }
}
/// `TT-42`, if it has a number.
pub fn name_of(t: &TicketRow, b: &BoardRow) -> Option<String> {
    t.number.map(|n| format!("{}-{n}", b.prefix))
}
/// For texts about a ticket.
pub fn name_or_id(tx: &Tx, id: Id<TicketRow>) -> Result<String> {
    let Some(t) = tx.get::<TicketRow>(&id)? else { return Ok(id.to_string()) };
    let name = tx.get::<BoardRow>(&t.board_id)?.and_then(|b| name_of(&t, &b));
    Ok(name.unwrap_or_else(|| id.to_string()))
}

/// What can be chosen on a board.
pub struct Choices {
    pub board: BoardRow,
    pub statuses: Vec<StatusRow>,
    pub labels: Vec<LabelRow>,
    pub types: Vec<TicketTypeRow>,
    pub fields: Vec<FieldRow>,
    pub options: Vec<FieldOptionRow>,
}
impl Choices {
    pub fn of(tx: &Tx, board: BoardRow) -> Result<Choices> {
        let id = board.id;
        Ok(Choices {
            board,
            statuses: statuses(tx, id)?,
            labels: tx.all(LabelRow::query().all_spaces().filter(LabelRow::BOARD_ID.eq(id)).order(LabelRow::NAME.asc()))?,
            types: tx.all(TicketTypeRow::query().all_spaces().filter(TicketTypeRow::BOARD_ID.eq(id)).order(TicketTypeRow::PLACE.asc()))?,
            fields: tx.all(FieldRow::query().all_spaces().filter(FieldRow::BOARD_ID.eq(id)).order(FieldRow::PLACE.asc()))?,
            options: tx.all(FieldOptionRow::query().all_spaces().filter(FieldOptionRow::BOARD_ID.eq(id)).order(FieldOptionRow::PLACE.asc()))?,
        })
    }
    pub fn status(&self, name: &str) -> Result<&StatusRow> {
        pick("status", name, &self.statuses)
    }
    pub fn label(&self, name: &str) -> Result<&LabelRow> {
        pick("label", name, &self.labels)
    }
    pub fn a_type(&self, name: &str) -> Result<&TicketTypeRow> {
        pick("type", name, &self.types)
    }
    pub fn field(&self, name: &str) -> Result<&FieldRow> {
        pick("field", name, &self.fields)
    }
}
pub fn statuses(tx: &Tx, board: Id<BoardRow>) -> Result<Vec<StatusRow>> {
    tx.all(StatusRow::query().all_spaces().filter(StatusRow::BOARD_ID.eq(board)).order(StatusRow::PLACE.asc()))
}
pub fn is_closed(kind: &str) -> bool {
    ["done", "cancelled"].contains(&kind)
}
/// Where new tickets begin: the first status that means "to do", or else the first open one.
pub fn first_status(all: &[StatusRow]) -> Option<&StatusRow> {
    all.iter().find(|s| s.kind == "todo").or_else(|| all.iter().find(|s| !is_closed(&s.kind)))
}
