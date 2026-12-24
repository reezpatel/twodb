//! Places in lists. A list whose places got too long is numbered again.
use crate::Tx;
use tacktick_api::*;
use tacktick_core::order::{LONG, between, spread};
use twodb_sdk::{Query, prelude::*};

pub trait Placed: Row<Contract = Contract> {
    fn place(&mut self) -> &mut String;
    /// The list this row is in, sorted.
    fn list(&self) -> Query<Self>;
}
macro_rules! placed {
    ($($row:ident: $q:ident, $me:ident => $list:expr;)*) => {$(
        impl Placed for $row {
            fn place(&mut self) -> &mut String {
                &mut self.place
            }
            fn list(&self) -> Query<Self> {
                let ($q, $me) = ($row::query().order($row::PLACE.asc()), self);
                $list
            }
        }
    )*};
}
placed! {
    BoardRow: q, _me => q.all_spaces();
    StatusRow: q, me => q.all_spaces().filter(StatusRow::BOARD_ID.eq(me.board_id));
    TicketTypeRow: q, me => q.all_spaces().filter(TicketTypeRow::BOARD_ID.eq(me.board_id));
    FieldRow: q, me => q.all_spaces().filter(FieldRow::BOARD_ID.eq(me.board_id));
    FieldOptionRow: q, me => q.all_spaces().filter(FieldOptionRow::BOARD_ID.eq(me.board_id));
    // One order for the whole board. A column shows those with its status.
    TicketRow: q, me => q.filter(TicketRow::BOARD_ID.eq(me.board_id));
    ChecklistItemRow: q, me => q.filter(ChecklistItemRow::TICKET_ID.eq(me.ticket_id));
    HabitRow: q, me => q.all_spaces().filter(HabitRow::OWNER_ID.eq(me.owner_id));
}

/// After the last one of the list, for a row that was made without a place.
pub fn at_the_end<R: Placed>(tx: &Tx, row: &mut R) -> Result<()> {
    if row.place().is_empty() {
        *row.place() = after_last(tx.all(row.list())?.last_mut().map(|l| l.place().clone()));
    }
    Ok(())
}
fn after_last(last: Option<String>) -> String {
    between(last.as_deref(), None).unwrap_or_else(|| "a0".into())
}
/// The same for tickets, of which there are many.
pub fn end_of_board(tx: &Tx, board: Id<BoardRow>) -> Result<String> {
    let last = tx.first(TicketRow::query().filter(TicketRow::BOARD_ID.eq(board)).order(TicketRow::PLACE.desc()))?;
    Ok(after_last(last.map(|t| t.place)))
}

/// Numbers the list again if the place of this row is too long. The order stays.
pub fn shorten<R: Placed>(tx: &Tx, row: &R) -> Result<()> {
    if row.clone().place().len() > LONG { renumber(tx, row) } else { Ok(()) }
}
pub fn renumber<R: Placed>(tx: &Tx, row: &R) -> Result<()> {
    let mut all = tx.all(row.list())?;
    info!(rows = all.len(), "a list is numbered again");
    let places = spread(all.len());
    for (r, new) in all.iter_mut().zip(places) {
        if *r.place() != new {
            tx.edit(&r.key(), |r: &mut R| *r.place() = new)?;
        }
    }
    Ok(())
}
