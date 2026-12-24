//! Tickets as lists and columns show them.
use crate::{Tx, find::{self, name_of}};
use std::collections::{HashMap, HashSet};
use tacktick_api::*;
use twodb_sdk::prelude::*;

/// Reads for all of them together what a list needs. The order stays.
pub fn infos(tx: &Tx, tickets: Vec<TicketRow>) -> Result<Vec<TicketInfo>> {
    // There are few boards, and only those that exist count.
    let boards: HashMap<_, _> = find::boards(tx)?.into_iter().map(|b| (b.id, b)).collect();
    let shown: HashSet<_> = tickets.iter().map(|t| t.board_id).collect();
    let statuses: HashMap<_, _> = tx.all(StatusRow::query().all_spaces().filter(StatusRow::BOARD_ID.is_in(shown)))?.into_iter().map(|s| (s.id, s)).collect();
    let ids: Vec<_> = tickets.iter().map(|t| t.id).collect();

    let mut labels: HashMap<_, Vec<_>> = HashMap::new();
    for l in tx.all(TicketLabelRow::query().filter(TicketLabelRow::TICKET_ID.is_in(ids.clone())))? {
        labels.entry(l.ticket_id).or_default().push(l.label_id);
    }
    let mut fields: HashMap<_, Vec<_>> = HashMap::new();
    for f in tx.all(TicketFieldRow::query().filter(TicketFieldRow::TICKET_ID.is_in(ids.clone())))? {
        if f.value.0.is_some() {
            fields.entry(f.ticket_id).or_default().push(f);
        }
    }
    let count = |all: &mut HashMap<Id<TicketRow>, (u32, u32)>, id, done| {
        let n = all.entry(id).or_default();
        *n = (n.0 + 1, n.1 + u32::from(done));
    };
    let (mut below, mut items) = (HashMap::new(), HashMap::new());
    for t in tx.all(TicketRow::query().filter(TicketRow::PARENT_ID.is_in(ids.iter().copied().map(Some))))? {
        if let Some(parent) = t.parent_id {
            count(&mut below, parent, t.closed_at.is_some());
        }
    }
    for i in tx.all(ChecklistItemRow::query().filter(ChecklistItemRow::TICKET_ID.is_in(ids.clone())))? {
        count(&mut items, i.ticket_id, i.done);
    }
    let links = tx.all(TicketLinkRow::query().filter(TicketLinkRow::OTHER_ID.is_in(ids)).filter(TicketLinkRow::KIND.eq("blocks")))?;
    let open: HashSet<_> = match links.is_empty() {
        true => HashSet::new(),
        false => {
            let blocking: HashSet<_> = links.iter().map(|l| l.ticket_id).collect();
            let all = tx.all(TicketRow::query().filter(TicketRow::ID.is_in(blocking)).filter(TicketRow::CLOSED_AT.is_null()))?;
            all.into_iter().filter(|t| boards.contains_key(&t.board_id)).map(|t| t.id).collect()
        }
    };
    let blocked: HashSet<_> = links.into_iter().filter(|l| open.contains(&l.ticket_id)).map(|l| l.other_id).collect();

    let mut all = vec![];
    for t in tickets {
        // Its board is being deleted.
        let Some(board) = boards.get(&t.board_id) else { continue };
        let status = statuses.get(&t.status_id);
        let (subtickets, subtickets_done) = below.get(&t.id).copied().unwrap_or_default();
        let (items, items_done) = items.get(&t.id).copied().unwrap_or_default();
        all.push(TicketInfo {
            name: name_of(&t, board),
            board: board.prefix.clone(),
            status: status.map(|s| s.name.clone()).unwrap_or_default(),
            kind: status.map(|s| s.kind.clone()).unwrap_or_default(),
            labels: labels.remove(&t.id).unwrap_or_default(),
            fields: fields.remove(&t.id).unwrap_or_default(),
            subtickets,
            subtickets_done,
            items,
            items_done,
            comments: tx.count(CommentRow::query().filter(CommentRow::TICKET_ID.eq(t.id)))? as u32,
            files: tx.count(TicketFileRow::query().filter(TicketFileRow::TICKET_ID.eq(t.id)))? as u32,
            blocked: blocked.contains(&t.id),
            ticket: t,
        });
    }
    Ok(all)
}
/// One that was just made or changed.
pub fn info(tx: &Tx, id: Id<TicketRow>) -> Result<TicketInfo> {
    let t = tx.get::<TicketRow>(&id)?.ok_or_else(crate::gone)?;
    infos(tx, vec![t])?.pop().ok_or_else(crate::gone)
}
