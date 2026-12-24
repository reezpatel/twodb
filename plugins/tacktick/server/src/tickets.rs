//! Tickets and what belongs to them.
use crate::{Cx, Tacktick, Tx, activity::{self, change, is_automatic}, boards::{label_named, put}, checks, error, find::{self, Choices, is_closed, same, short_list}, follow, gone, info::{info, infos}, invalid, now, page, place, preference_id, read_day, read_token, token};
use std::collections::HashSet;
use tacktick_api::*;
use tacktick_core::{order, quick, repeat::Rule};
use twodb_sdk::prelude::*;

/// More at once would keep others waiting.
const MOST: usize = 200;

pub fn register(r: &mut Registrar<Tacktick>) {
    r.method(get);
    r.method(create);
    r.method(quick_add);
    r.method(change_tickets);
    r.method(place_ticket);
    r.method(to_board);
    r.method(delete);
    r.method(link);
    r.method(watch);
    r.method(save_item);
    r.method(save_url);
    r.method(attach);
    r.method(comment);
    r.method(delete_comment);
    r.method(history);
}

async fn get(cx: Cx, r: GetTicket) -> Result<TicketDetails> {
    cx.db()
        .tx(move |tx| {
            let (t, _) = find::ticket(tx, &r.ticket)?;
            let id = t.id;
            let one = |id| tx.get::<TicketRow>(&id).map(|t| t.into_iter().collect::<Vec<_>>());
            let parent = match t.parent_id {
                Some(p) => infos(tx, one(p)?)?.pop(),
                None => None,
            };
            let below = tx.all(TicketRow::query().filter(TicketRow::PARENT_ID.eq(id)).order(TicketRow::PLACE.asc()))?;
            let mut links = vec![];
            for l in tx.all(TicketLinkRow::query().filter(TicketLinkRow::TICKET_ID.eq(id)))? {
                links.extend(infos(tx, one(l.other_id)?)?.pop().map(|ticket| LinkInfo { kind: l.kind, ticket }));
            }
            for l in tx.all(TicketLinkRow::query().filter(TicketLinkRow::OTHER_ID.eq(id)))? {
                let kind = match &*l.kind {
                    "blocks" => "blocked_by",
                    "duplicates" => "duplicated_by",
                    _ => "relates",
                };
                // Both may have related them to each other.
                if !links.iter().any(|x| x.kind == kind && x.ticket.ticket.id == l.ticket_id) {
                    links.extend(infos(tx, one(l.ticket_id)?)?.pop().map(|ticket| LinkInfo { kind: kind.into(), ticket }));
                }
            }
            Ok(TicketDetails {
                info: info(tx, id)?,
                parent,
                subtickets: infos(tx, below)?,
                links,
                items: tx.all(ChecklistItemRow::query().filter(ChecklistItemRow::TICKET_ID.eq(id)).order(ChecklistItemRow::PLACE.asc()))?,
                files: tx.all(TicketFileRow::query().filter(TicketFileRow::TICKET_ID.eq(id)).order(TicketFileRow::ADDED_AT.asc()))?,
                urls: tx.all(TicketUrlRow::query().filter(TicketUrlRow::TICKET_ID.eq(id)))?,
                watchers: activity::watchers(tx, id)?,
                comments: tx.all(CommentRow::query().filter(CommentRow::TICKET_ID.eq(id)).order(CommentRow::CREATED_AT.desc()).order(CommentRow::ID.desc()).limit(50))?,
                activity: tx.all(ActivityRow::query().filter(ActivityRow::TICKET_ID.eq(id)).order(ActivityRow::AT.desc()).order(ActivityRow::ID.desc()).limit(50))?,
            })
        })
        .await
}

fn rule(text: &str) -> Result<String> {
    Rule::parse(text.trim()).map(|r| r.to_string()).ok_or_else(|| invalid("This is no rule for repeating. One looks like FREQ=WEEKLY;BYDAY=MO."))
}
/// Changes the columns of the ticket. `add_parts` does the rest.
fn apply(tx: &Tx, c: &Choices, t: &mut TicketRow, v: &Values) -> Result<()> {
    for name in &v.clear {
        match &**name {
            "description" => t.description.clear(),
            "ticket_type" => t.type_id = None,
            "parent" => t.parent_id = None,
            "assignee" => t.assignee_id = None,
            "priority" => t.priority = None,
            "points" => t.points = None,
            "minutes" => t.minutes = None,
            "size" => t.size = None,
            "starts_on" => t.starts_on = None,
            // A time without a day means nothing.
            "due_on" => (t.due_on, t.due_time) = (None, None),
            "due_time" => t.due_time = None,
            "repeats" => t.repeats = None,
            "labels" => {}
            f if f.strip_prefix("fields.").is_some_and(|f| c.field(f).is_ok()) => {}
            _ => {
                let possible = ["description", "ticket_type", "parent", "assignee", "priority", "points", "minutes", "size", "starts_on", "due_on", "due_time", "repeats", "labels"];
                let fields = c.fields.iter().map(|f| format!("fields.{}", f.name));
                return Err(find::missing("value to clear", name, possible.iter().map(|p| p.to_string()).chain(fields).collect()));
            }
        }
    }
    if let Some(d) = &v.description {
        t.description = d.clone();
    }
    if let Some(s) = &v.status {
        t.status_id = c.status(s)?.id;
    }
    if let Some(x) = &v.ticket_type {
        t.type_id = Some(c.a_type(x)?.id);
    }
    if let Some(p) = &v.parent {
        t.parent_id = Some(find::ticket(tx, p)?.0.id);
    }
    if let Some(a) = &v.assignee {
        t.assignee_id = Some(find::person(tx, a)?);
    }
    let small = |s: &String| Some(s.trim().to_lowercase());
    t.priority = v.priority.as_ref().map_or(t.priority.take(), small);
    t.size = v.size.as_ref().map_or(t.size.take(), small);
    t.points = v.points.or(t.points);
    t.minutes = v.minutes.or(t.minutes);
    t.starts_on = v.starts_on.clone().or(t.starts_on.take());
    t.due_on = v.due_on.clone().or(t.due_on.take());
    t.due_time = v.due_time.clone().or(t.due_time.take());
    if v.due_time.is_some() && t.due_on.is_none() {
        return Err(invalid("A time needs a day: give due_on as well."));
    }
    if let Some(r) = &v.repeats {
        t.repeats = Some(rule(r)?);
    }
    if let Some(from) = &v.repeats_from {
        t.repeats_from = from.trim().to_lowercase();
    }
    Ok(())
}
/// Labels and own fields. The ticket is in the table already.
fn add_parts(tx: &Tx, c: &Choices, id: Id<TicketRow>, v: &Values) -> Result<()> {
    let removed: HashSet<_> = v.remove_labels.iter().map(|l| c.label(l).map(|l| l.id)).collect::<Result<_>>()?;
    let all = v.clear.iter().any(|c| c == "labels");
    if all || !removed.is_empty() {
        for l in tx.all(TicketLabelRow::query().filter(TicketLabelRow::TICKET_ID.eq(id)))? {
            if all || removed.contains(&l.label_id) {
                tx.delete::<TicketLabelRow>(&(id, l.label_id))?;
            }
        }
    }
    for name in &v.add_labels {
        add_label(tx, id, c.label(name)?.id)?;
    }
    for name in v.clear.iter().filter_map(|n| n.strip_prefix("fields.")) {
        let field = c.field(name)?.id;
        if tx.get::<TicketFieldRow>(&(id, field))?.is_some() {
            tx.delete::<TicketFieldRow>(&(id, field))?;
        }
    }
    for f in &v.fields {
        let field = c.field(&f.field)?;
        let row = TicketFieldRow { ticket_id: id, field_id: field.id, value: Json(Some(f.value.clone())) };
        match tx.get::<TicketFieldRow>(&row.key())? {
            Some(_) => tx.edit(&row.key(), |r: &mut TicketFieldRow| *r = row).map(drop)?,
            None => tx.insert(&row)?,
        }
    }
    Ok(())
}
fn add_label(tx: &Tx, ticket: Id<TicketRow>, label: Id<LabelRow>) -> Result<()> {
    if tx.get::<TicketLabelRow>(&(ticket, label))?.is_some() { Ok(()) } else { tx.insert(&TicketLabelRow { ticket_id: ticket, label_id: label }) }
}

/// The ticket that was made with this id before.
fn made_before(tx: &Tx, id: Option<Id<TicketRow>>) -> Result<Option<TicketInfo>> {
    match id {
        Some(id) if tx.get::<TicketRow>(&id)?.is_some() => info(tx, id).map(Some),
        _ => Ok(None),
    }
}
fn make(tx: &Tx, id: Option<Id<TicketRow>>, board: BoardRow, title: &str, v: &Values, items: &[String]) -> Result<TicketInfo> {
    let c = Choices::of(tx, board)?;
    checks::on_board(tx, c.board.id)?;
    let status = find::first_status(&c.statuses).or(c.statuses.first()).ok_or_else(|| error("tacktick.no_such_value", "This board has no status."))?;
    let now = now();
    let mut t = TicketRow {
        id: id.unwrap_or_else(Id::new), board_id: c.board.id, number: None, title: title.trim().into(), description: String::new(), status_id: status.id, type_id: None, parent_id: None,
        assignee_id: None, priority: None, points: None, minutes: None, size: None, starts_on: None, due_on: None, due_time: None, repeats: None, repeats_from: "due".into(),
        place: place::end_of_board(tx, c.board.id)?, archived: false, closed_at: None, created_by: tx.user()?, created_at: now, edited_at: now,
    };
    apply(tx, &c, &mut t, v)?;
    tx.insert(&t)?;
    add_parts(tx, &c, t.id, v)?;
    for (text, place) in items.iter().zip(order::spread(items.len())) {
        tx.insert(&ChecklistItemRow { ticket_id: t.id, id: Id::new(), text: text.trim().into(), done: false, place })?;
    }
    info(tx, t.id)
}
async fn create(cx: Cx, r: CreateTicket) -> Result<TicketInfo> {
    cx.db()
        .tx(move |tx| match made_before(tx, r.id)? {
            Some(t) => Ok(t),
            None => make(tx, r.id, find::board(tx, &r.board)?, &r.title, &r.values, &r.items),
        })
        .await
}
async fn quick_add(cx: Cx, r: QuickAdd) -> Result<TicketInfo> {
    let (user, today) = (cx.user()?, read_day(&r.today)?);
    let plain: Vec<_> = r.plain.iter().map(|p| *p as usize).collect();
    let line = quick::read(&r.text, today, &plain);
    cx.db()
        .tx(move |tx| {
            if let Some(t) = made_before(tx, r.id)? {
                return Ok(t);
            }
            let board = match line.board.as_ref().or(r.board.as_ref()) {
                Some(name) => find::board(tx, name)?,
                None => match tx.get::<PreferenceRow>(&preference_id(user))?.and_then(|p| p.default_board) {
                    Some(id) => tx.get(&id)?.ok_or_else(gone)?,
                    None => return Err(no_board(tx)?),
                },
            };
            let id = board.id;
            let v = Values {
                assignee: line.assignee, priority: line.priority.map(Into::into), due_on: line.due_on.map(|d| d.to_string()), due_time: line.due_time, repeats: line.repeats, ..Default::default()
            };
            let t = make(tx, r.id, board, &line.title, &v, &[])?;
            for name in &line.labels {
                add_label(tx, t.ticket.id, label_named(tx, id, name)?.id)?;
            }
            info(tx, t.ticket.id)
        })
        .await
}
fn no_board(tx: &Tx) -> Result<Error> {
    let all: Vec<_> = find::boards(tx)?.into_iter().filter(|b| !b.archived).map(|b| format!("/{}", b.prefix)).collect();
    Ok(invalid(format!("Say on which board, e.g. with a word such as /TT, or choose a default one.{}", short_list(&all))))
}

fn all_named(tx: &Tx, names: &[String]) -> Result<Vec<(TicketRow, BoardRow)>> {
    if names.is_empty() || names.len() > MOST {
        return Err(invalid(format!("Give 1 to {MOST} tickets.")));
    }
    let mut seen = HashSet::new();
    let all = names.iter().map(|n| find::ticket(tx, n)).collect::<Result<Vec<_>>>()?;
    Ok(all.into_iter().filter(|(t, _)| seen.insert(t.id)).collect())
}
async fn change_tickets(cx: Cx, r: ChangeTickets) -> Result<Vec<TicketInfo>> {
    cx.db()
        .tx(move |tx| {
            let all = all_named(tx, &r.tickets)?;
            if r.title.is_some() && all.len() > 1 {
                return Err(invalid("Several tickets cannot get the same title."));
            }
            let mut boards: Vec<Choices> = vec![];
            for (t, board) in &all {
                if !boards.iter().any(|c| c.board.id == t.board_id) {
                    boards.push(Choices::of(tx, board.clone())?);
                }
                let c = boards.iter().find(|c| c.board.id == t.board_id).ok_or_else(gone)?;
                // Again from the table: one before may have changed it.
                let mut new = tx.get::<TicketRow>(&t.id)?.ok_or_else(gone)?;
                apply(tx, c, &mut new, &r.values)?;
                if let Some(title) = &r.title {
                    new.title = title.trim().into();
                }
                new.archived = r.archived.unwrap_or(new.archived);
                tx.edit(&t.id, |t: &mut TicketRow| *t = new)?;
                add_parts(tx, c, t.id, &r.values)?;
            }
            let rows = all.iter().map(|(t, _)| tx.get::<TicketRow>(&t.id)?.ok_or_else(gone)).collect::<Result<_>>()?;
            infos(tx, rows)
        })
        .await
}

/// A place right behind this ticket, or before all others.
fn place_behind(tx: &Tx, me: &TicketRow, behind: Option<&TicketRow>) -> Result<String> {
    let others = || TicketRow::query().filter(TicketRow::BOARD_ID.eq(me.board_id)).filter(TicketRow::ID.ne(me.id)).order(TicketRow::PLACE.asc());
    for _ in 0..2 {
        let found = match behind {
            None => order::between(None, tx.first(others())?.as_ref().map(|t| &*t.place)),
            Some(b) => {
                let at = tx.get::<TicketRow>(&b.id)?.ok_or_else(gone)?.place;
                let next = tx.first(others().filter(TicketRow::PLACE.gt(at.clone())))?.map(|t| t.place);
                let mut new = order::between(Some(&at), next.as_deref());
                // Two devices gave the same place. Those that are shown after it move behind the new one.
                let mut last = new.clone();
                for t in tx.all(others().filter(TicketRow::PLACE.eq(at)).filter(TicketRow::ID.gt(b.id)))? {
                    let Some(p) = last.as_deref().and_then(|l| order::between(Some(l), next.as_deref())) else {
                        new = None;
                        break;
                    };
                    tx.edit(&t.id, |t: &mut TicketRow| t.place = p.clone())?;
                    last = Some(p);
                }
                new
            }
        };
        match found {
            Some(p) => return Ok(p),
            None => place::renumber(tx, me)?,
        }
    }
    Err(Error::internal("there is no place in this list"))
}
async fn place_ticket(cx: Cx, r: PlaceTicket) -> Result<TicketRow> {
    cx.db()
        .tx(move |tx| {
            let (t, board) = find::ticket(tx, &r.ticket)?;
            checks::on_board(tx, board.id)?;
            let status = match &r.status {
                Some(s) => find::pick("status", s, &find::statuses(tx, board.id)?)?.id,
                None => t.status_id,
            };
            let behind = r.behind.as_ref().map(|b| find::ticket(tx, b)).transpose()?.map(|b| b.0);
            if behind.as_ref().is_some_and(|b| b.board_id != t.board_id) {
                return Err(invalid("Both tickets have to be on the same board."));
            }
            let place = match &behind {
                Some(b) if b.id == t.id => t.place.clone(),
                b => place_behind(tx, &t, b.as_ref())?,
            };
            tx.edit(&t.id, |t: &mut TicketRow| (t.status_id, t.place) = (status, place))
        })
        .await
}

async fn to_board(cx: Cx, r: TicketToBoard) -> Result<TicketInfo> {
    // Checks do not allow this change, so what they would look at is looked at here.
    cx.db()
        .unfiltered("a ticket goes to another board")
        .tx(move |tx| {
            let (t, from) = find::ticket(tx, &r.ticket)?;
            let to = find::board(tx, &r.board)?;
            checks::on_board(tx, from.id)?;
            checks::on_board(tx, to.id)?;
            if from.id == to.id {
                return info(tx, t.id);
            }
            let (from, to) = (Choices::of(tx, from)?, Choices::of(tx, to)?);
            let below = tx.all(TicketRow::query().filter(TicketRow::PARENT_ID.eq(t.id)).order(TicketRow::PLACE.asc()))?;
            // The one above it stays, and those below it come along.
            tx.edit(&t.id, |t: &mut TicketRow| t.parent_id = None)?;
            move_one(tx, &from, &to, &t)?;
            below.iter().try_for_each(|b| move_one(tx, &from, &to, b))?;
            info(tx, t.id)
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
    let (number, place) = (follow::next_number(tx, to.board.id)?, place::end_of_board(tx, to.board.id)?);
    let closed_at = is_closed(&status.kind).then(|| t.closed_at.unwrap_or_else(now));
    let new = tx.edit(&t.id, |t: &mut TicketRow| {
        (t.board_id, t.number, t.place, t.closed_at, t.edited_at) = (to.board.id, Some(number), place, closed_at, now());
        (t.status_id, t.type_id) = (status.id, new_type.map(|x| x.id));
    })?;
    for l in labels {
        tx.delete::<TicketLabelRow>(&(t.id, l.label_id))?;
        let Some(old) = from.labels.iter().find(|x| x.id == l.label_id) else { continue };
        match to.labels.iter().find(|x| same(&x.name, &old.name)) {
            Some(new) => add_label(tx, t.id, new.id)?,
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
        find::remember_name(tx, &old, t.id)?;
        changes.insert(0, change("name", Some(old), find::name_of(&new, &to.board)));
    }
    if old.is_some_and(|o| !same(&o.name, &status.name)) {
        changes.push(change("status", old.map(|o| o.name.clone()), Some(status.name.clone())));
    }
    activity::add(tx, t.id, "moved", changes)?;
    tx.emit(TicketChanged { ticket: t.id, board: to.board.id, fields: vec!["board".into()] })
}

async fn delete(cx: Cx, r: DeleteTickets) -> Result<()> {
    cx.db().tx(move |tx| all_named(tx, &r.tickets)?.iter().try_for_each(|(t, _)| tx.delete::<TicketRow>(&t.id))).await
}

async fn link(cx: Cx, r: LinkTickets) -> Result<()> {
    cx.db()
        .tx(move |tx| {
            let (a, b) = (find::ticket(tx, &r.ticket)?.0.id, find::ticket(tx, &r.other)?.0.id);
            // As they are called in `LinkInfo`.
            let key = match &*r.kind {
                "blocked_by" => (b, a, "blocks".to_string()),
                "duplicated_by" => (b, a, "duplicates".to_string()),
                _ => (a, b, r.kind.clone()),
            };
            let mut keys = vec![key.clone()];
            if key.2 == "relates" {
                keys.push((key.1, key.0, key.2.clone()));
            }
            let mut found = false;
            for k in keys {
                if tx.get::<TicketLinkRow>(&k)?.is_some() {
                    found = true;
                    if r.remove {
                        tx.delete::<TicketLinkRow>(&k)?;
                    }
                }
            }
            if found || r.remove { Ok(()) } else { tx.insert(&TicketLinkRow { ticket_id: key.0, other_id: key.1, kind: key.2 }) }
        })
        .await
}
async fn watch(cx: Cx, r: WatchTicket) -> Result<()> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let key = (find::ticket(tx, &r.ticket)?.0.id, user);
            match (tx.get::<TicketWatcherRow>(&key)?.is_some(), r.on) {
                (false, true) => tx.insert(&TicketWatcherRow { ticket_id: key.0, user_id: user }),
                (true, false) => tx.delete::<TicketWatcherRow>(&key),
                _ => Ok(()),
            }
        })
        .await
}

/// Takes the row away. If it is gone already, that is fine.
fn take_away<R: Row<Contract = Contract>>(tx: &Tx, key: R::Key) -> Result<()> {
    if tx.get::<R>(&key)?.is_some() { tx.delete::<R>(&key) } else { Ok(()) }
}
async fn save_item(cx: Cx, r: SaveItem) -> Result<()> {
    cx.db()
        .tx(move |tx| {
            find::ticket(tx, &r.item.ticket_id.to_string())?;
            if r.remove { take_away::<ChecklistItemRow>(tx, r.item.key()) } else { put(tx, ChecklistItemRow { text: r.item.text.trim().into(), ..r.item }) }
        })
        .await
}
async fn save_url(cx: Cx, r: SaveUrl) -> Result<()> {
    cx.db()
        .tx(move |tx| {
            find::ticket(tx, &r.url.ticket_id.to_string())?;
            let row = TicketUrlRow { url: r.url.url.trim().into(), title: r.url.title.trim().into(), ..r.url };
            match tx.get::<TicketUrlRow>(&row.key())? {
                Some(_) if r.remove => tx.delete::<TicketUrlRow>(&row.key()),
                Some(_) => tx.edit(&row.key(), |u: &mut TicketUrlRow| *u = row).map(drop),
                None if r.remove => Ok(()),
                None => tx.insert(&row),
            }
        })
        .await
}
async fn attach(cx: Cx, r: Attach) -> Result<()> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            find::ticket(tx, &r.file.ticket_id.to_string())?;
            let row = TicketFileRow { name: r.file.name.trim().into(), file: r.file.file.or_else(|| Some(FileId::new())), added_by: user, added_at: now(), ..r.file };
            match tx.get::<TicketFileRow>(&row.key())? {
                Some(_) if r.remove => tx.delete::<TicketFileRow>(&row.key()),
                // Only its name. For another file, there is another row.
                Some(_) => tx.edit(&row.key(), |f: &mut TicketFileRow| f.name = row.name).map(drop),
                None if r.remove => Ok(()),
                None => tx.insert(&row),
            }
        })
        .await
}

async fn comment(cx: Cx, r: Comment) -> Result<CommentRow> {
    let (user, automatic) = (cx.user()?, is_automatic(cx.caller()));
    cx.db()
        .tx(move |tx| {
            let (t, _) = find::ticket(tx, &r.ticket)?;
            let text = r.text.trim().to_string();
            if let Some(id) = r.id {
                let old = tx.get::<CommentRow>(&(t.id, id))?.ok_or_else(gone)?;
                return if old.text == text { Ok(old) } else { tx.edit(&(t.id, id), |c: &mut CommentRow| (c.text, c.edited_at) = (text, Some(now()))) };
            }
            let c = CommentRow { ticket_id: t.id, id: Id::new(), author_id: user, automatic, text, created_at: now(), edited_at: None };
            tx.insert(&c).map(|_| c)
        })
        .await
}
async fn delete_comment(cx: Cx, r: DeleteComment) -> Result<()> {
    cx.db().tx(move |tx| tx.delete::<CommentRow>(&(find::ticket(tx, &r.ticket)?.0.id, r.id)).map_err(crate::ours)).await
}

/// Comments and activity are pages of one list, the newest first.
async fn history(cx: Cx, r: TicketHistory) -> Result<HistoryPage> {
    let after = r.after.as_deref().map(read_token::<()>).transpose()?;
    let most = page(r.count);
    cx.db()
        .tx(move |tx| {
            let id = find::ticket(tx, &r.ticket)?.0.id;
            let mut comments = CommentRow::query().filter(CommentRow::TICKET_ID.eq(id));
            let mut activity = ActivityRow::query().filter(ActivityRow::TICKET_ID.eq(id));
            if let Some((at, last)) = after {
                let (c, a) = (Id::from_bytes(last.to_bytes()), Id::from_bytes(last.to_bytes()));
                comments = comments.filter(CommentRow::CREATED_AT.lt(at).or(CommentRow::CREATED_AT.eq(at).and(CommentRow::ID.lt(c))));
                activity = activity.filter(ActivityRow::AT.lt(at).or(ActivityRow::AT.eq(at).and(ActivityRow::ID.lt(a))));
            }
            let mut comments = tx.all(comments.order(CommentRow::CREATED_AT.desc()).order(CommentRow::ID.desc()).limit(most + 1))?;
            let mut activity = tx.all(activity.order(ActivityRow::AT.desc()).order(ActivityRow::ID.desc()).limit(most + 1))?;
            let of_comment = |c: &CommentRow| (c.created_at, c.id.to_string());
            let of_activity = |a: &ActivityRow| (a.at, a.id.to_string());
            let mut all: Vec<_> = comments.iter().map(of_comment).chain(activity.iter().map(of_activity)).collect();
            all.sort_by(|a, b| b.cmp(a));
            let next = if all.len() > most as usize { all.get(most as usize - 1).cloned() } else { None };
            if let Some(last) = &next {
                comments.retain(|c| of_comment(c) >= *last);
                activity.retain(|a| of_activity(a) >= *last);
            }
            Ok(HistoryPage { comments, activity, next: next.map(|(at, id)| token(at, id)) })
        })
        .await
}
