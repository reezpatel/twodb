//! Boards, what can be chosen in them, and what menus need.
use crate::{Cx, Tacktick, Tx, find::{self, Choices, pick}, gone, invalid, lists, now, ours, place, preference_id};
use tacktick_api::*;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Tacktick>) {
    r.method(start);
    r.method(create_board);
    r.method(save_board);
    r.method(move_board);
    r.method(delete_board);
    r.method(save_part);
    r.method(delete_part);
}

const COLORS: [&str; 8] = ["#64748b", "#4f63ad", "#0e7490", "#15803d", "#a16207", "#c2410c", "#be185d", "#7e22ce"];
/// Always the same for a name.
pub fn color_for(name: &str) -> String {
    let sum = name.to_lowercase().bytes().fold(0usize, |a, b| a.wrapping_mul(31).wrapping_add(b.into()));
    COLORS[sum % COLORS.len()].into()
}

async fn start(cx: Cx, _: Start) -> Result<Overview> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let mut boards = vec![];
            for b in tx.all(BoardRow::query().order(BoardRow::PLACE.asc()))? {
                boards.push(setup(tx, b)?);
            }
            let preference = tx.get(&preference_id(user))?;
            let unseen = tx.count(NoticeRow::query().filter(NoticeRow::SEEN.eq(false)))? as u32;
            Ok(Overview { counts: lists::counts(tx, preference.as_ref(), user)?, boards, preference, unseen })
        })
        .await
}
fn setup(tx: &Tx, b: BoardRow) -> Result<BoardSetup> {
    let id = b.id;
    let open = tx.count(TicketRow::query().filter(TicketRow::BOARD_ID.eq(id)).filter(TicketRow::ARCHIVED.eq(false)).filter(TicketRow::CLOSED_AT.is_null()))?;
    let space = tx.spaces_of::<BoardRow>(&id)?.into_iter().next().ok_or_else(|| Error::internal("a board in no space"))?;
    let c = Choices::of(tx, b)?;
    Ok(BoardSetup { board: c.board, space, statuses: c.statuses, labels: c.labels, types: c.types, fields: c.fields, options: c.options, open: open as u32 })
}

async fn create_board(cx: Cx, r: CreateBoard) -> Result<BoardSetup> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let prefix = r.prefix.trim().to_uppercase();
            if tx.first(BoardRow::query().all_spaces().filter(BoardRow::PREFIX.eq(prefix.clone())))?.is_some() {
                return Err(crate::error("tacktick.prefix_taken", "Another board has this short name."));
            }
            let is_task = r.mode == "task";
            let name = r.name.trim().to_string();
            let mut b = BoardRow {
                id: Id::new(), mode: r.mode, prefix, color: color_for(&name), name, description: String::new(), points: false, times: false, sizes: false, place: String::new(), archived: false,
                created_by: user, created_at: now(),
            };
            place::at_the_end(tx, &mut b)?;
            tx.insert(&b)?;
            let statuses: &[_] = if is_task {
                &[("Backlog", "#64748b", "backlog"), ("Todo", "#4f63ad", "todo"), ("In progress", "#a16207", "doing"), ("Done", "#15803d", "done"), ("Cancelled", "#94a3b8", "cancelled")]
            } else {
                &[("Todo", "#4f63ad", "todo"), ("Done", "#15803d", "done")]
            };
            for ((name, color, kind), place) in statuses.iter().zip(tacktick_core::order::spread(statuses.len())) {
                tx.insert(&StatusRow { board_id: b.id, id: Id::new(), name: name.to_string(), color: color.to_string(), kind: kind.to_string(), place })?;
            }
            // Icons are names in Lucide, which the websites use.
            let types: &[_] = if is_task { &[("Task", "square-check", "#4f63ad"), ("Bug", "bug", "#c2410c"), ("Feature", "sparkles", "#7e22ce")] } else { &[] };
            for ((name, icon, color), place) in types.iter().zip(tacktick_core::order::spread(types.len())) {
                tx.insert(&TicketTypeRow { board_id: b.id, id: Id::new(), name: name.to_string(), icon: icon.to_string(), color: color.to_string(), place })?;
            }
            let b = tx.get(&b.id)?.ok_or_else(gone)?;
            setup(tx, b)
        })
        .await
}
async fn save_board(cx: Cx, r: SaveBoard) -> Result<()> {
    cx.db()
        .tx(move |tx| {
            tx.edit(&r.board.id, |b: &mut BoardRow| {
                let place = std::mem::take(&mut b.place);
                *b = BoardRow { name: r.board.name.trim().into(), ..r.board.clone() };
                if b.place.is_empty() {
                    b.place = place;
                }
            })
            .map(drop)
            .map_err(ours)
        })
        .await
}
async fn move_board(cx: Cx, r: MoveBoard) -> Result<()> {
    cx.db().tx(move |tx| tx.set_spaces::<BoardRow>(&r.id, &[r.space]).map_err(ours)).await
}
async fn delete_board(cx: Cx, r: DeleteBoard) -> Result<()> {
    cx.db().delete::<BoardRow>(r.id).await.map_err(ours)
}

/// Adds the row, or changes the one with this id.
pub fn put<R: place::Placed>(tx: &Tx, mut row: R) -> Result<()> {
    match tx.get::<R>(&row.key())? {
        Some(mut old) => {
            if row.place().is_empty() {
                *row.place() = old.place().clone();
            }
            tx.edit(&row.key(), |r: &mut R| *r = row).map(drop)
        }
        None => {
            place::at_the_end(tx, &mut row)?;
            tx.insert(&row)
        }
    }
}
async fn save_part(cx: Cx, r: SavePart) -> Result<()> {
    let of = |tx: &Tx, id| tx.get::<BoardRow>(&id)?.map(drop).ok_or_else(gone);
    cx.db()
        .tx(move |tx| match r.part {
            Part::Status { row } => of(tx, row.board_id).and_then(|_| put(tx, StatusRow { name: row.name.trim().into(), ..row })),
            Part::Type { row } => of(tx, row.board_id).and_then(|_| put(tx, TicketTypeRow { name: row.name.trim().into(), ..row })),
            Part::Field { row } => of(tx, row.board_id).and_then(|_| put(tx, FieldRow { name: row.name.trim().into(), ..row })),
            Part::Option { row } => of(tx, row.board_id).and_then(|_| put(tx, FieldOptionRow { name: row.name.trim().into(), ..row })),
            Part::Label { row } => {
                of(tx, row.board_id)?;
                let row = LabelRow { name: row.name.trim().into(), ..row };
                match tx.get::<LabelRow>(&row.key())? {
                    Some(_) => tx.edit(&row.key(), |l: &mut LabelRow| *l = row).map(drop),
                    None => tx.insert(&row),
                }
            }
        })
        .await
}
async fn delete_part(cx: Cx, r: DeletePart) -> Result<()> {
    cx.db()
        .tx(move |tx| {
            let c = Choices::of(tx, tx.get::<BoardRow>(&r.board)?.ok_or_else(gone)?)?;
            if r.instead.is_some() && r.kind != "status" {
                return Err(invalid("Only for a status, another one can be given instead."));
            }
            match &*r.kind {
                "status" => {
                    let old = c.status(&r.id)?.clone();
                    if let Some(instead) = &r.instead {
                        let new = c.status(instead)?.id;
                        if new == old.id {
                            return Err(invalid("The tickets need another status."));
                        }
                        let with_old = || TicketRow::query().filter(TicketRow::STATUS_ID.eq(old.id));
                        for t in tx.all(with_old())? {
                            tx.edit(&t.id, |t: &mut TicketRow| t.status_id = new)?;
                        }
                        // If that closed repeating ones, the next of them may have begun with the old status.
                        let others: Vec<_> = c.statuses.iter().filter(|s| s.id != old.id).cloned().collect();
                        if let Some(first) = find::first_status(&others) {
                            for t in tx.all(with_old())? {
                                tx.edit(&t.id, |t: &mut TicketRow| t.status_id = first.id)?;
                            }
                        }
                    }
                    tx.delete::<StatusRow>(&(r.board, old.id))
                }
                "label" => tx.delete::<LabelRow>(&(r.board, c.label(&r.id)?.id)),
                "type" => tx.delete::<TicketTypeRow>(&(r.board, c.a_type(&r.id)?.id)),
                "field" => tx.delete::<FieldRow>(&(r.board, c.field(&r.id)?.id)),
                "option" => tx.delete::<FieldOptionRow>(&(r.board, pick("choice", &r.id, &c.options)?.id)),
                _ => Err(invalid("The kind is one of: status, label, type, field, option.")),
            }
        })
        .await
}
/// For quick-add: the first with this name, or a new one.
pub fn label_named(tx: &Tx, board: Id<BoardRow>, name: &str) -> Result<LabelRow> {
    let all = tx.all(LabelRow::query().all_spaces().filter(LabelRow::BOARD_ID.eq(board)).order(LabelRow::ID.asc()))?;
    if let Some(l) = all.into_iter().find(|l| find::same(&l.name, name)) {
        return Ok(l);
    }
    let l = LabelRow { board_id: board, id: Id::new(), name: name.into(), color: color_for(name) };
    tx.insert(&l).map(|_| l)
}
