//! Tickets and what belongs to them.
use crate::{boards::{label_named, put}, checks, error, find::{self, Choices, short_list}, gone, info::{Closed, info, infos}, invalid, now, order, ours, page, place, preference, quick, read_day, read_token, repeat::Rule, store::{Changes, Rows, save, take_away}, token};
use std::collections::HashSet;
use tacktick_api::*;
use twodb_contract::prelude::*;

/// More at once would keep others waiting.
const MOST: usize = 200;

pub fn get(s: &impl Rows, r: GetTicket) -> Result<TicketDetails> {
    let (t, _) = find::ticket(s, &r.ticket)?;
    let id = t.id;
    let one = |id| s.get::<TicketRow>(&id).map(|t| t.into_iter().collect::<Vec<_>>());
    let parent = match t.parent_id {
        Some(p) => infos(s, one(p)?)?.pop(),
        None => None,
    };
    let below = s.all(TicketRow::query().filter(TicketRow::PARENT_ID.eq(id)).order(TicketRow::PLACE.asc()))?;
    let mut links = vec![];
    for l in s.all(TicketLinkRow::query().filter(TicketLinkRow::TICKET_ID.eq(id)))? {
        links.extend(infos(s, one(l.other_id)?)?.pop().map(|ticket| LinkInfo { kind: l.kind, ticket }));
    }
    for l in s.all(TicketLinkRow::query().filter(TicketLinkRow::OTHER_ID.eq(id)))? {
        let kind = match &*l.kind {
            "blocks" => "blocked_by",
            "duplicates" => "duplicated_by",
            _ => "relates",
        };
        // Both may have related them to each other.
        if !links.iter().any(|x| x.kind == kind && x.ticket.ticket.id == l.ticket_id) {
            links.extend(infos(s, one(l.ticket_id)?)?.pop().map(|ticket| LinkInfo { kind: kind.into(), ticket }));
        }
    }
    Ok(TicketDetails {
        info: info(s, id)?,
        parent,
        subtickets: infos(s, below)?,
        links,
        items: s.all(ChecklistItemRow::query().filter(ChecklistItemRow::TICKET_ID.eq(id)).order(ChecklistItemRow::PLACE.asc()))?,
        files: s.all(TicketFileRow::query().filter(TicketFileRow::TICKET_ID.eq(id)).order(TicketFileRow::ADDED_AT.asc()))?,
        urls: s.all(TicketUrlRow::query().filter(TicketUrlRow::TICKET_ID.eq(id)))?,
        watchers: watchers(s, id)?,
        comments: s.all(CommentRow::query().filter(CommentRow::TICKET_ID.eq(id)).order(CommentRow::CREATED_AT.desc()).order(CommentRow::ID.desc()).limit(50))?,
        activity: s.all(ActivityRow::query().filter(ActivityRow::TICKET_ID.eq(id)).order(ActivityRow::AT.desc()).order(ActivityRow::ID.desc()).limit(50))?,
    })
}

fn rule(text: &str) -> Result<String> {
    Rule::parse(text.trim()).map(|r| r.to_string()).ok_or_else(|| invalid("This is no rule for repeating. One looks like FREQ=WEEKLY;BYDAY=MO."))
}
/// Changes the columns of the ticket. `add_parts` does the rest.
fn apply(s: &impl Rows, c: &Choices, t: &mut TicketRow, v: &Values) -> Result<()> {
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
        t.parent_id = Some(find::ticket(s, p)?.0.id);
    }
    if let Some(a) = &v.assignee {
        t.assignee_id = Some(find::person(s, a)?);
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
fn add_parts(s: &impl Changes, c: &Choices, id: Id<TicketRow>, v: &Values) -> Result<()> {
    let removed: HashSet<_> = v.remove_labels.iter().map(|l| c.label(l).map(|l| l.id)).collect::<Result<_>>()?;
    let all = v.clear.iter().any(|c| c == "labels");
    if all || !removed.is_empty() {
        for l in s.all(TicketLabelRow::query().filter(TicketLabelRow::TICKET_ID.eq(id)))? {
            if all || removed.contains(&l.label_id) {
                s.delete::<TicketLabelRow>(&(id, l.label_id))?;
            }
        }
    }
    for name in &v.add_labels {
        add_label(s, id, c.label(name)?.id)?;
    }
    for name in v.clear.iter().filter_map(|n| n.strip_prefix("fields.")) {
        let field = c.field(name)?.id;
        if s.get::<TicketFieldRow>(&(id, field))?.is_some() {
            s.delete::<TicketFieldRow>(&(id, field))?;
        }
    }
    for f in &v.fields {
        let field = c.field(&f.field)?;
        let row = TicketFieldRow { ticket_id: id, field_id: field.id, value: Json(Some(f.value.clone())) };
        save(s, row)?;
    }
    Ok(())
}
pub fn add_label(s: &impl Changes, ticket: Id<TicketRow>, label: Id<LabelRow>) -> Result<()> {
    if s.get::<TicketLabelRow>(&(ticket, label))?.is_some() { Ok(()) } else { s.insert(&TicketLabelRow { ticket_id: ticket, label_id: label }) }
}

/// The ticket that was made with this id before.
fn made_before(s: &impl Rows, id: Option<Id<TicketRow>>) -> Result<Option<TicketInfo>> {
    match id {
        Some(id) if s.get::<TicketRow>(&id)?.is_some() => info(s, id).map(Some),
        _ => Ok(None),
    }
}
fn make(s: &impl Changes, id: Option<Id<TicketRow>>, board: BoardRow, title: &str, v: &Values, items: &[String]) -> Result<TicketInfo> {
    let c = Choices::of(s, board)?;
    checks::on_board(s, c.board.id)?;
    let status = find::first_status(&c.statuses).or(c.statuses.first()).ok_or_else(|| error("tacktick.no_such_value", "This board has no status."))?;
    let now = now();
    let mut t = TicketRow {
        id: id.unwrap_or_else(Id::new), board_id: c.board.id, number: None, title: title.trim().into(), description: String::new(), status_id: status.id, type_id: None, parent_id: None,
        assignee_id: None, priority: None, points: None, minutes: None, size: None, starts_on: None, due_on: None, due_time: None, repeats: None, repeats_from: "due".into(),
        place: place::end_of_board(s, c.board.id)?, archived: false, closed_at: None, created_by: s.user()?, created_at: now, edited_at: now,
    };
    apply(s, &c, &mut t, v)?;
    s.insert(&t)?;
    add_parts(s, &c, t.id, v)?;
    for (text, place) in items.iter().zip(order::spread(items.len())) {
        s.insert(&ChecklistItemRow { ticket_id: t.id, id: Id::new(), text: text.trim().into(), done: false, place })?;
    }
    info(s, t.id)
}
pub fn create(s: &impl Changes, r: CreateTicket) -> Result<TicketInfo> {
    match made_before(s, r.id)? {
        Some(t) => Ok(t),
        None => make(s, r.id, find::board(s, &r.board)?, &r.title, &r.values, &r.items),
    }
}
pub fn quick_add(s: &impl Changes, r: QuickAdd) -> Result<TicketInfo> {
    let (user, today) = (s.user()?, read_day(&r.today)?);
    let plain: Vec<_> = r.plain.iter().map(|p| *p as usize).collect();
    let line = quick::read(&r.text, today, &plain);
    if let Some(t) = made_before(s, r.id)? {
        return Ok(t);
    }
    let board = match line.board.as_ref().or(r.board.as_ref()) {
        Some(name) => find::board(s, name)?,
        None => match preference(s, user)?.and_then(|p| p.default_board) {
            Some(id) => s.get(&id)?.ok_or_else(gone)?,
            None => return Err(no_board(s)?),
        },
    };
    let id = board.id;
    let v = Values {
        assignee: line.assignee, priority: line.priority.map(Into::into), due_on: line.due_on.map(|d| d.to_string()), due_time: line.due_time, repeats: line.repeats, ..Default::default()
    };
    let t = make(s, r.id, board, &line.title, &v, &[])?;
    for name in &line.labels {
        add_label(s, t.ticket.id, label_named(s, id, name)?.id)?;
    }
    info(s, t.ticket.id)
}
fn no_board(s: &impl Rows) -> Result<Error> {
    let all: Vec<_> = find::boards(s)?.into_iter().filter(|b| !b.archived).map(|b| format!("/{}", b.prefix)).collect();
    Ok(invalid(format!("Say on which board, e.g. with a word such as /TT, or choose a default one.{}", short_list(&all))))
}

fn all_named(s: &impl Rows, names: &[String]) -> Result<Vec<(TicketRow, BoardRow)>> {
    if names.is_empty() || names.len() > MOST {
        return Err(invalid(format!("Give 1 to {MOST} tickets.")));
    }
    let mut seen = HashSet::new();
    let all = names.iter().map(|n| find::ticket(s, n)).collect::<Result<Vec<_>>>()?;
    Ok(all.into_iter().filter(|(t, _)| seen.insert(t.id)).collect())
}
pub fn change_tickets(s: &impl Changes, r: ChangeTickets) -> Result<Vec<TicketInfo>> {
    let all = all_named(s, &r.tickets)?;
    if r.title.is_some() && all.len() > 1 {
        return Err(invalid("Several tickets cannot get the same title."));
    }
    let mut boards: Vec<Choices> = vec![];
    for (t, board) in &all {
        if !boards.iter().any(|c| c.board.id == t.board_id) {
            boards.push(Choices::of(s, board.clone())?);
        }
        let c = boards.iter().find(|c| c.board.id == t.board_id).ok_or_else(gone)?;
        // Again from the table: one before may have changed it.
        let mut new = s.get::<TicketRow>(&t.id)?.ok_or_else(gone)?;
        apply(s, c, &mut new, &r.values)?;
        if let Some(title) = &r.title {
            new.title = title.trim().into();
        }
        new.archived = r.archived.unwrap_or(new.archived);
        s.edit(&t.id, |t: &mut TicketRow| *t = new)?;
        add_parts(s, c, t.id, &r.values)?;
    }
    let rows = all.iter().map(|(t, _)| s.get::<TicketRow>(&t.id)?.ok_or_else(gone)).collect::<Result<_>>()?;
    infos(s, rows)
}

/// A place right behind this ticket, or before all others.
fn place_behind(s: &impl Changes, me: &TicketRow, behind: Option<&TicketRow>) -> Result<String> {
    let others = || TicketRow::query().filter(TicketRow::BOARD_ID.eq(me.board_id)).filter(TicketRow::ID.ne(me.id)).order(TicketRow::PLACE.asc());
    for _ in 0..2 {
        let found = match behind {
            None => order::between(None, s.first(others())?.as_ref().map(|t| &*t.place)),
            Some(b) => {
                let at = s.get::<TicketRow>(&b.id)?.ok_or_else(gone)?.place;
                let next = s.first(others().filter(TicketRow::PLACE.gt(at.clone())))?.map(|t| t.place);
                let mut new = order::between(Some(&at), next.as_deref());
                // Two devices gave the same place. Those that are shown after it move behind the new one.
                let mut last = new.clone();
                for t in s.all(others().filter(TicketRow::PLACE.eq(at)).filter(TicketRow::ID.gt(b.id)))? {
                    let Some(p) = last.as_deref().and_then(|l| order::between(Some(l), next.as_deref())) else {
                        new = None;
                        break;
                    };
                    s.edit(&t.id, |t: &mut TicketRow| t.place = p.clone())?;
                    last = Some(p);
                }
                new
            }
        };
        match found {
            Some(p) => return Ok(p),
            None => place::renumber(s, me)?,
        }
    }
    Err(Error::internal("there is no place in this list"))
}
pub fn place_ticket(s: &impl Changes, r: PlaceTicket) -> Result<TicketRow> {
    let (t, board) = find::ticket(s, &r.ticket)?;
    checks::on_board(s, board.id)?;
    let status = match &r.status {
        Some(name) => find::pick("status", name, &find::statuses(s, board.id)?)?.id,
        None => t.status_id,
    };
    let behind = r.behind.as_ref().map(|b| find::ticket(s, b)).transpose()?.map(|b| b.0);
    if behind.as_ref().is_some_and(|b| b.board_id != t.board_id) {
        return Err(invalid("Both tickets have to be on the same board."));
    }
    let place = match &behind {
        Some(b) if b.id == t.id => t.place.clone(),
        b => place_behind(s, &t, b.as_ref())?,
    };
    let t = s.edit(&t.id, |t: &mut TicketRow| (t.status_id, t.place) = (status, place))?;
    Ok(Closed::of(s)?.show(t))
}

pub fn delete(s: &impl Changes, r: DeleteTickets) -> Result<()> {
    all_named(s, &r.tickets)?.iter().try_for_each(|(t, _)| s.delete::<TicketRow>(&t.id))
}

pub fn link(s: &impl Changes, r: LinkTickets) -> Result<()> {
    let (a, b) = (find::ticket(s, &r.ticket)?.0.id, find::ticket(s, &r.other)?.0.id);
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
        if s.get::<TicketLinkRow>(&k)?.is_some() {
            found = true;
            if r.remove {
                s.delete::<TicketLinkRow>(&k)?;
            }
        }
    }
    if found || r.remove { Ok(()) } else { s.insert(&TicketLinkRow { ticket_id: key.0, other_id: key.1, kind: key.2 }) }
}
pub fn watch(s: &impl Changes, r: WatchTicket) -> Result<()> {
    let user = s.user()?;
    let key = (find::ticket(s, &r.ticket)?.0.id, user);
    match (s.get::<TicketWatcherRow>(&key)?.is_some(), r.on) {
        (false, true) => s.insert(&TicketWatcherRow { ticket_id: key.0, user_id: user }),
        (true, false) => s.delete::<TicketWatcherRow>(&key),
        _ => Ok(()),
    }
}

pub fn save_item(s: &impl Changes, r: SaveItem) -> Result<()> {
    find::ticket(s, &r.item.ticket_id.to_string())?;
    if r.remove { take_away::<ChecklistItemRow>(s, r.item.key()) } else { put(s, ChecklistItemRow { text: r.item.text.trim().into(), ..r.item }) }
}
pub fn save_url(s: &impl Changes, r: SaveUrl) -> Result<()> {
    find::ticket(s, &r.url.ticket_id.to_string())?;
    let row = TicketUrlRow { url: r.url.url.trim().into(), title: r.url.title.trim().into(), ..r.url };
    match s.get::<TicketUrlRow>(&row.key())? {
        Some(_) if r.remove => s.delete::<TicketUrlRow>(&row.key()),
        Some(_) => s.edit(&row.key(), |u: &mut TicketUrlRow| *u = row).map(drop),
        None if r.remove => Ok(()),
        None => s.insert(&row),
    }
}
pub fn attach(s: &impl Changes, r: Attach) -> Result<()> {
    let user = s.user()?;
    find::ticket(s, &r.file.ticket_id.to_string())?;
    let row = TicketFileRow { name: r.file.name.trim().into(), file: r.file.file.or_else(|| Some(FileId::new())), added_by: user, added_at: now(), ..r.file };
    match s.get::<TicketFileRow>(&row.key())? {
        Some(_) if r.remove => s.delete::<TicketFileRow>(&row.key()),
        // Only its name. For another file, there is another row.
        Some(_) => s.edit(&row.key(), |f: &mut TicketFileRow| f.name = row.name).map(drop),
        None if r.remove => Ok(()),
        None => s.insert(&row),
    }
}

pub fn comment(s: &impl Changes, r: Comment) -> Result<CommentRow> {
    let (user, automatic) = (s.user()?, s.automatic());
    let (t, _) = find::ticket(s, &r.ticket)?;
    let text = r.text.trim().to_string();
    if let Some(id) = r.id {
        let old = s.get::<CommentRow>(&(t.id, id))?.ok_or_else(gone)?;
        return if old.text == text { Ok(old) } else { s.edit(&(t.id, id), |c: &mut CommentRow| (c.text, c.edited_at) = (text, Some(now()))) };
    }
    let id = r.new_id.unwrap_or_else(Id::new);
    if let Some(old) = s.get::<CommentRow>(&(t.id, id))? {
        return Ok(old);
    }
    let c = CommentRow { ticket_id: t.id, id, author_id: user, automatic, text, created_at: now(), edited_at: None };
    s.insert(&c).map(|_| c)
}
pub fn delete_comment(s: &impl Changes, r: DeleteComment) -> Result<()> {
    s.delete::<CommentRow>(&(find::ticket(s, &r.ticket)?.0.id, r.id)).map_err(ours)
}

/// Comments and activity are pages of one list, the newest first.
pub fn history(s: &impl Rows, r: TicketHistory) -> Result<HistoryPage> {
    let after = r.after.as_deref().map(read_token::<()>).transpose()?;
    let most = page(r.count);
    let id = find::ticket(s, &r.ticket)?.0.id;
    let mut comments = CommentRow::query().filter(CommentRow::TICKET_ID.eq(id));
    let mut activity = ActivityRow::query().filter(ActivityRow::TICKET_ID.eq(id));
    if let Some((at, last)) = after {
        let (c, a) = (Id::from_bytes(last.to_bytes()), Id::from_bytes(last.to_bytes()));
        comments = comments.filter(CommentRow::CREATED_AT.lt(at).or(CommentRow::CREATED_AT.eq(at).and(CommentRow::ID.lt(c))));
        activity = activity.filter(ActivityRow::AT.lt(at).or(ActivityRow::AT.eq(at).and(ActivityRow::ID.lt(a))));
    }
    let mut comments = s.all(comments.order(CommentRow::CREATED_AT.desc()).order(CommentRow::ID.desc()).limit(most + 1))?;
    let mut activity = s.all(activity.order(ActivityRow::AT.desc()).order(ActivityRow::ID.desc()).limit(most + 1))?;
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
}

pub fn watchers(s: &impl Rows, ticket: Id<TicketRow>) -> Result<Vec<UserId>> {
    Ok(s.all(TicketWatcherRow::query().filter(TicketWatcherRow::TICKET_ID.eq(ticket)))?.into_iter().map(|w| w.user_id).collect())
}
