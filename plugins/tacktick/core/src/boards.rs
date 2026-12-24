//! Boards, what can be chosen in them, and what menus need.
use crate::{find::{self, Choices, pick}, gone, info::Closed, invalid, lists, now, order::spread, ours, place, preference, store::{Changes, Rows, save}};
use tacktick_api::*;
use twodb_contract::prelude::*;

const COLORS: [&str; 8] = ["#64748b", "#4f63ad", "#0e7490", "#15803d", "#a16207", "#c2410c", "#be185d", "#7e22ce"];
/// Always the same for a name.
pub fn color_for(name: &str) -> String {
    let sum = name.to_lowercase().bytes().fold(0usize, |a, b| a.wrapping_mul(31).wrapping_add(b.into()));
    COLORS[sum % COLORS.len()].into()
}

pub fn start(s: &impl Rows, _: Start) -> Result<Overview> {
    let user = s.user()?;
    let mut boards = vec![];
    for b in s.all(BoardRow::query().order(BoardRow::PLACE.asc()))? {
        boards.push(setup(s, b)?);
    }
    let preference = preference(s, user)?;
    let unseen = s.count(NoticeRow::query().filter(NoticeRow::SEEN.eq(false)))? as u32;
    Ok(Overview { counts: lists::counts(s, preference.as_ref(), user)?, boards, preference, unseen })
}
fn setup(s: &impl Rows, b: BoardRow) -> Result<BoardSetup> {
    let id = b.id;
    let open = s.count(TicketRow::query().filter(TicketRow::BOARD_ID.eq(id)).filter(TicketRow::ARCHIVED.eq(false)).filter(Closed::of(s)?.filter(false)))?;
    let space = s.spaces_of::<BoardRow>(&id)?.into_iter().next().ok_or_else(|| Error::internal("a board in no space"))?;
    let c = Choices::of(s, b)?;
    Ok(BoardSetup { board: c.board, space, statuses: c.statuses, labels: c.labels, types: c.types, fields: c.fields, options: c.options, open: open as u32 })
}

pub fn create_board(s: &impl Changes, r: CreateBoard) -> Result<BoardSetup> {
    let user = s.user()?;
    let prefix = r.prefix.trim().to_uppercase();
    if s.first(BoardRow::query().all_spaces().filter(BoardRow::PREFIX.eq(prefix.clone())))?.is_some() {
        return Err(crate::error("tacktick.prefix_taken", "Another board has this short name."));
    }
    let is_task = r.mode == "task";
    let name = r.name.trim().to_string();
    let mut b = BoardRow {
        id: Id::new(), mode: r.mode, prefix, color: color_for(&name), name, description: String::new(), points: false, times: false, sizes: false, place: String::new(), archived: false,
        created_by: user, created_at: now(),
    };
    place::at_the_end(s, &mut b)?;
    s.insert(&b)?;
    let statuses: &[_] = if is_task {
        &[("Backlog", "#64748b", "backlog"), ("Todo", "#4f63ad", "todo"), ("In progress", "#a16207", "doing"), ("Done", "#15803d", "done"), ("Cancelled", "#94a3b8", "cancelled")]
    } else {
        &[("Todo", "#4f63ad", "todo"), ("Done", "#15803d", "done")]
    };
    for ((name, color, kind), place) in statuses.iter().zip(spread(statuses.len())) {
        s.insert(&StatusRow { board_id: b.id, id: Id::new(), name: name.to_string(), color: color.to_string(), kind: kind.to_string(), place })?;
    }
    // Icons are names in Lucide, which the websites use.
    let types: &[_] = if is_task { &[("Task", "square-check", "#4f63ad"), ("Bug", "bug", "#c2410c"), ("Feature", "sparkles", "#7e22ce")] } else { &[] };
    for ((name, icon, color), place) in types.iter().zip(spread(types.len())) {
        s.insert(&TicketTypeRow { board_id: b.id, id: Id::new(), name: name.to_string(), icon: icon.to_string(), color: color.to_string(), place })?;
    }
    let b = s.get(&b.id)?.ok_or_else(gone)?;
    setup(s, b)
}
pub fn save_board(s: &impl Changes, r: SaveBoard) -> Result<()> {
    s.edit(&r.board.id, |b: &mut BoardRow| {
        let place = std::mem::take(&mut b.place);
        *b = BoardRow { name: r.board.name.trim().into(), ..r.board.clone() };
        if b.place.is_empty() {
            b.place = place;
        }
    })
    .map(drop)
    .map_err(ours)
}
pub fn move_board(s: &impl Changes, r: MoveBoard) -> Result<()> {
    s.set_spaces::<BoardRow>(&r.id, &[r.space]).map_err(ours)
}
pub fn delete_board(s: &impl Changes, r: DeleteBoard) -> Result<()> {
    s.delete::<BoardRow>(&r.id).map_err(ours)
}

/// Adds the row, or changes the one with this id.
pub fn put<R: place::Placed>(s: &impl Changes, mut row: R) -> Result<()> {
    match s.get::<R>(&row.key())? {
        Some(mut old) => {
            if row.place().is_empty() {
                *row.place() = old.place().clone();
            }
            s.edit(&row.key(), |r: &mut R| *r = row).map(drop)
        }
        None => {
            place::at_the_end(s, &mut row)?;
            s.insert(&row)
        }
    }
}
pub fn save_part(s: &impl Changes, r: SavePart) -> Result<()> {
    let of = |id| s.get::<BoardRow>(&id)?.map(drop).ok_or_else(gone);
    match r.part {
    Part::Status { row } => of(row.board_id).and_then(|_| put(s, StatusRow { name: row.name.trim().into(), ..row })),
    Part::Type { row } => of(row.board_id).and_then(|_| put(s, TicketTypeRow { name: row.name.trim().into(), ..row })),
    Part::Field { row } => of(row.board_id).and_then(|_| put(s, FieldRow { name: row.name.trim().into(), ..row })),
    Part::Option { row } => of(row.board_id).and_then(|_| put(s, FieldOptionRow { name: row.name.trim().into(), ..row })),
    Part::Label { row } => {
        of(row.board_id)?;
        let row = LabelRow { name: row.name.trim().into(), ..row };
        save(s, row)
    }
    }
}
pub fn delete_part(s: &impl Changes, r: DeletePart) -> Result<()> {
    let c = Choices::of(s, s.get::<BoardRow>(&r.board)?.ok_or_else(gone)?)?;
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
                for t in s.all(with_old())? {
                    s.edit(&t.id, |t: &mut TicketRow| t.status_id = new)?;
                }
                // If that closed repeating ones, the next of them may have begun with the old status.
                let others: Vec<_> = c.statuses.iter().filter(|s| s.id != old.id).cloned().collect();
                if let Some(first) = find::first_status(&others) {
                    for t in s.all(with_old())? {
                        s.edit(&t.id, |t: &mut TicketRow| t.status_id = first.id)?;
                    }
                }
            }
            s.delete::<StatusRow>(&(r.board, old.id))
        }
        "label" => s.delete::<LabelRow>(&(r.board, c.label(&r.id)?.id)),
        "type" => s.delete::<TicketTypeRow>(&(r.board, c.a_type(&r.id)?.id)),
        "field" => s.delete::<FieldRow>(&(r.board, c.field(&r.id)?.id)),
        "option" => s.delete::<FieldOptionRow>(&(r.board, pick("choice", &r.id, &c.options)?.id)),
        _ => Err(invalid("The kind is one of: status, label, type, field, option.")),
    }
}
/// For quick-add: the first with this name, or a new one.
pub fn label_named<S: Changes>(s: &S, board: Id<BoardRow>, name: &str) -> Result<LabelRow> {
    let all = s.all(LabelRow::query().all_spaces().filter(LabelRow::BOARD_ID.eq(board)).order(LabelRow::ID.asc()))?;
    if let Some(l) = all.into_iter().find(|l| find::same(&l.name, name)) {
        return Ok(l);
    }
    // Two devices that are offline make the same one.
    let id = Id::derived("tacktick.label", &format!("{board}/{}", name.trim().to_lowercase()));
    let id = if !S::ON_DEVICE || s.get::<LabelRow>(&(board, id))?.is_some() { Id::new() } else { id };
    let l = LabelRow { board_id: board, id, name: name.into(), color: color_for(name) };
    s.insert(&l).map(|_| l)
}
