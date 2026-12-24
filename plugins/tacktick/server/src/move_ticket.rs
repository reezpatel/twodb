//! A ticket goes to another board, with those below it.
use crate::{Cx, Tx, activity::{self, change}, follow, store::{Store, remember_name}};
use tacktick_api::*;
use tacktick_core::{checks, error, find::{self, Choices, is_closed, same}, info::info, now, place, tickets::add_label};
use twodb_sdk::prelude::*;

pub async fn to_board(cx: Cx, r: TicketToBoard) -> Result<TicketInfo> {
    // Checks do not allow this change, so what they would look at is looked at here.
    cx.db()
        .unfiltered("a ticket goes to another board")
        .tx(move |tx| {
            let s = &Store(tx);
            let (t, from) = find::ticket(s, &r.ticket)?;
            let to = find::board(s, &r.board)?;
            checks::on_board(s, from.id)?;
            checks::on_board(s, to.id)?;
            if from.id == to.id {
                return info(s, t.id);
            }
            let (from, to) = (Choices::of(s, from)?, Choices::of(s, to)?);
            let below = tx.all(TicketRow::query().filter(TicketRow::PARENT_ID.eq(t.id)).order(TicketRow::PLACE.asc()))?;
            // The one above it stays, and those below it come along.
            tx.edit(&t.id, |t: &mut TicketRow| t.parent_id = None)?;
            move_one(tx, &from, &to, &t)?;
            below.iter().try_for_each(|b| move_one(tx, &from, &to, b))?;
            info(s, t.id)
        })
        .await
}
fn move_one(tx: &Tx, from: &Choices, to: &Choices, t: &TicketRow) -> Result<()> {
    let mut changes = vec![];
    let old_name = find::name_of(t, &from.board);
    let old = from.statuses.iter().find(|s| s.id == t.status_id);
    let kind = old.map_or("todo", |s| &s.kind);
    let by_name = to.statuses.iter().find(|s| old.is_some_and(|o| same(&o.name, &s.name)));
    let alike = || to.statuses.iter().find(|s| is_closed(&s.kind) == is_closed(kind));
    let status = by_name.or_else(|| to.statuses.iter().find(|s| s.kind == kind)).or_else(alike).or(to.statuses.first());
    let status = status.ok_or_else(|| error("tacktick.no_such_value", "This board has no status."))?;
    let a_type = from.types.iter().find(|x| Some(x.id) == t.type_id);
    let new_type = a_type.and_then(|a| to.types.iter().find(|x| same(&x.name, &a.name)));
    if let (Some(a), None) = (a_type, new_type) {
        changes.push(change("ticket_type", Some(a.name.clone()), None));
    }
    let labels = tx.all(TicketLabelRow::query().filter(TicketLabelRow::TICKET_ID.eq(t.id)))?;
    let fields = tx.all(TicketFieldRow::query().filter(TicketFieldRow::TICKET_ID.eq(t.id)))?;
    let (number, place) = (follow::next_number(tx, to.board.id)?, place::end_of_board(&Store(tx), to.board.id)?);
    let closed_at = is_closed(&status.kind).then(|| t.closed_at.unwrap_or_else(now));
    let new = tx.edit(&t.id, |t: &mut TicketRow| {
        (t.board_id, t.number, t.place, t.closed_at, t.edited_at) = (to.board.id, Some(number), place, closed_at, now());
        (t.status_id, t.type_id) = (status.id, new_type.map(|x| x.id));
    })?;
    for l in labels {
        tx.delete::<TicketLabelRow>(&(t.id, l.label_id))?;
        let Some(old) = from.labels.iter().find(|x| x.id == l.label_id) else { continue };
        match to.labels.iter().find(|x| same(&x.name, &old.name)) {
            Some(new) => add_label(&Store(tx), t.id, new.id)?,
            None => changes.push(change("label", Some(old.name.clone()), None)),
        }
    }
    for f in fields {
        tx.delete::<TicketFieldRow>(&(t.id, f.field_id))?;
        let (Some(old), Some(value)) = (from.fields.iter().find(|x| x.id == f.field_id), f.value.0) else { continue };
        let new = to.fields.iter().find(|x| x.kind == old.kind && same(&x.name, &old.name));
        let value = match (new, value) {
            (Some(new), FieldValue::Choice { option }) => {
                let name = from.options.iter().find(|o| o.id == option).map(|o| &*o.name);
                to.options.iter().find(|o| o.field_id == new.id && name.is_some_and(|n| same(n, &o.name))).map(|o| FieldValue::Choice { option: o.id })
            }
            (new, value) => new.map(|_| value),
        };
        match (new, value) {
            (Some(new), Some(value)) if tx.get::<TicketFieldRow>(&(t.id, new.id))?.is_none() => {
                tx.insert(&TicketFieldRow { ticket_id: t.id, field_id: new.id, value: Json(Some(value)) })?;
            }
            _ => changes.push(change(format!("fields.{}", old.name), Some(old.name.clone()), None)),
        }
    }
    changes.insert(0, change("board", Some(from.board.prefix.clone()), Some(to.board.prefix.clone())));
    if let Some(old) = old_name {
        remember_name(tx, &old, t.id)?;
        changes.insert(0, change("name", Some(old), find::name_of(&new, &to.board)));
    }
    if old.is_some_and(|o| !same(&o.name, &status.name)) {
        changes.push(change("status", old.map(|o| o.name.clone()), Some(status.name.clone())));
    }
    activity::add(tx, t.id, "moved", changes)?;
    tx.emit(TicketChanged { ticket: t.id, board: to.board.id, fields: vec!["board".into()] })
}
