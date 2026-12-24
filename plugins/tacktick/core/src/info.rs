//! Tickets as lists and columns show them.
use crate::{find::{self, is_closed, name_of}, store::Rows};
use std::collections::{HashMap, HashSet};
use tacktick_api::*;
use twodb_contract::{Filter, prelude::*};

/// Which tickets are closed. The server says it in `closed_at`. A device knows it before, from what the status means.
pub struct Closed(Option<(HashSet<Id<StatusRow>>, Vec<Id<StatusRow>>)>);
impl Closed {
    pub fn of<S: Rows>(s: &S) -> Result<Closed> {
        if !S::ON_DEVICE {
            return Ok(Closed(None));
        }
        let (closed, open): (Vec<_>, Vec<_>) = s.all(StatusRow::query().all_spaces())?.into_iter().partition(|s| is_closed(&s.kind));
        Ok(Closed(Some((closed.into_iter().map(|s| s.id).collect(), open.into_iter().map(|s| s.id).collect()))))
    }
    pub fn has(&self, t: &TicketRow) -> bool {
        self.0.as_ref().map_or(t.closed_at.is_some(), |(closed, _)| closed.contains(&t.status_id))
    }
    pub fn filter(&self, closed: bool) -> Filter<TicketRow> {
        match &self.0 {
            None if closed => TicketRow::CLOSED_AT.is_not_null(),
            None => TicketRow::CLOSED_AT.is_null(),
            Some(all) if closed => TicketRow::STATUS_ID.is_in(all.0.iter().copied()),
            Some(all) => TicketRow::STATUS_ID.is_in(all.1.iter().copied()),
        }
    }
    /// As it will be once the server has it.
    pub fn show(&self, mut t: TicketRow) -> TicketRow {
        t.closed_at = if self.has(&t) { t.closed_at.or(Some(t.edited_at)) } else { None };
        t
    }
}

/// Reads for all of them together what a list needs. The order stays.
pub fn infos<S: Rows>(s: &S, mut tickets: Vec<TicketRow>) -> Result<Vec<TicketInfo>> {
    // There are few boards, and only those that exist count.
    let boards: HashMap<_, _> = find::boards(s)?.into_iter().map(|b| (b.id, b)).collect();
    let shown: HashSet<_> = tickets.iter().map(|t| t.board_id).collect();
    let statuses: HashMap<_, _> = s.all(StatusRow::query().all_spaces().filter(StatusRow::BOARD_ID.is_in(shown.iter().copied())))?.into_iter().map(|s| (s.id, s)).collect();
    let closed = Closed::of(s)?;
    let ids: Vec<_> = tickets.iter().map(|t| t.id).collect();

    let mut labels: HashMap<_, Vec<_>> = HashMap::new();
    for l in s.all(TicketLabelRow::query().filter(TicketLabelRow::TICKET_ID.is_in(ids.clone())))? {
        labels.entry(l.ticket_id).or_default().push(l.label_id);
    }
    let mut fields: HashMap<_, Vec<_>> = HashMap::new();
    for f in s.all(TicketFieldRow::query().filter(TicketFieldRow::TICKET_ID.is_in(ids.clone())))? {
        if f.value.0.is_some() {
            fields.entry(f.ticket_id).or_default().push(f);
        }
    }
    // It may have been deleted while an app that was offline made one below it.
    let above: HashSet<_> = tickets.iter().filter_map(|t| t.parent_id).collect();
    if !above.is_empty() {
        let there: HashSet<_> = s.all(TicketRow::query().filter(TicketRow::ID.is_in(above)))?.into_iter().map(|t| t.id).collect();
        tickets.iter_mut().for_each(|t| t.parent_id = t.parent_id.filter(|p| there.contains(p)));
    }
    if S::ON_DEVICE {
        hide_gone(s, &shown, &mut tickets, &mut labels, &mut fields)?;
    }
    let count = |all: &mut HashMap<Id<TicketRow>, (u32, u32)>, id, done| {
        let n = all.entry(id).or_default();
        *n = (n.0 + 1, n.1 + u32::from(done));
    };
    let (mut below, mut items) = (HashMap::new(), HashMap::new());
    for t in s.all(TicketRow::query().filter(TicketRow::PARENT_ID.is_in(ids.iter().copied().map(Some))))? {
        if let Some(parent) = t.parent_id {
            count(&mut below, parent, closed.has(&t));
        }
    }
    for i in s.all(ChecklistItemRow::query().filter(ChecklistItemRow::TICKET_ID.is_in(ids.clone())))? {
        count(&mut items, i.ticket_id, i.done);
    }
    let links = s.all(TicketLinkRow::query().filter(TicketLinkRow::OTHER_ID.is_in(ids)).filter(TicketLinkRow::KIND.eq("blocks")))?;
    let open: HashSet<_> = match links.is_empty() {
        true => HashSet::new(),
        false => {
            let blocking: HashSet<_> = links.iter().map(|l| l.ticket_id).collect();
            let all = s.all(TicketRow::query().filter(TicketRow::ID.is_in(blocking)).filter(closed.filter(false)))?;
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
            comments: s.count(CommentRow::query().filter(CommentRow::TICKET_ID.eq(t.id)))? as u32,
            files: s.count(TicketFileRow::query().filter(TicketFileRow::TICKET_ID.eq(t.id)))? as u32,
            blocked: blocked.contains(&t.id),
            ticket: closed.show(t),
        });
    }
    Ok(all)
}
/// Takes out what was deleted on this device. The server removes it from the tickets when it learns of it.
fn hide_gone(s: &impl Rows, boards: &HashSet<Id<BoardRow>>, tickets: &mut [TicketRow], labels: &mut HashMap<Id<TicketRow>, Vec<Id<LabelRow>>>, values: &mut HashMap<Id<TicketRow>, Vec<TicketFieldRow>>) -> Result<()> {
    macro_rules! there {
        ($row:ident) => {
            s.all($row::query().all_spaces().filter($row::BOARD_ID.is_in(boards.iter().copied())))?.into_iter().map(|r| r.id).collect::<HashSet<_>>()
        };
    }
    let (types, known, fields, options) = (there!(TicketTypeRow), there!(LabelRow), there!(FieldRow), there!(FieldOptionRow));
    labels.values_mut().for_each(|all| all.retain(|l| known.contains(l)));
    for all in values.values_mut() {
        all.retain(|v| fields.contains(&v.field_id) && !matches!(&v.value.0, Some(FieldValue::Choice { option }) if !options.contains(option)));
    }
    tickets.iter_mut().for_each(|t| t.type_id = t.type_id.filter(|x| types.contains(x)));
    Ok(())
}
/// One that was just made or changed.
pub fn info(s: &impl Rows, id: Id<TicketRow>) -> Result<TicketInfo> {
    let t = s.get::<TicketRow>(&id)?.ok_or_else(crate::gone)?;
    infos(s, vec![t])?.pop().ok_or_else(crate::gone)
}
