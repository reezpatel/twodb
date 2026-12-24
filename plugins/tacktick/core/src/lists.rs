//! Lists of tickets, one page at a time.
use crate::{KINDS, PRIORITIES, SIZES, due_days, find::{self, Named, missing, same}, info::{Closed, infos}, invalid, local_time, page, preference_id, read_day, store::Rows, wrong_after};
use chrono::{NaiveDate, Weekday};
use std::collections::HashSet;
use tacktick_api::*;
use twodb_contract::{Column, ColumnValue, Filter as Condition, Query, prelude::*};

const LISTS: [&str; 7] = ["today", "tomorrow", "week", "month", "open", "mine", "closed"];
/// A search looks no further. Nobody reads so many.
const MOST_FOUND: u32 = 5000;

type Where = Condition<TicketRow>;
fn all_of(conditions: Vec<Where>) -> Query<TicketRow> {
    conditions.into_iter().fold(TicketRow::query(), |q, c| q.filter(c))
}

#[derive(Clone, Copy, PartialEq)]
enum Sort {
    Place,
    Due,
    Priority,
    Size,
    Created,
    Edited,
    Closed,
}

/// Rows are read in parts, one after the other, e.g. those with the priority "urgent" first. Inside of a part, the database
/// sorts.
struct Pages {
    sort: Sort,
    /// Tickets that were closed here may have no time yet. They come first.
    on_device: bool,
    boards: Vec<Id<BoardRow>>,
}
/// Where a page ended: the part, and what the last row is sorted by. Not the row itself, as it can change.
type Token = (usize, Option<String>, Option<String>, String, String);

impl Pages {
    fn parts(&self) -> usize {
        match self.sort {
            Sort::Place => self.boards.len(),
            Sort::Due => 2,
            Sort::Priority => PRIORITIES.len() + 1,
            Sort::Size => SIZES.len() + 1,
            Sort::Closed if self.on_device => 2,
            Sort::Created | Sort::Edited | Sort::Closed => 1,
        }
    }
    fn part(&self, n: usize) -> Option<Where> {
        match self.sort {
            // Places are only comparable within a board.
            Sort::Place => self.boards.get(n).map(|b| TicketRow::BOARD_ID.eq(*b)),
            Sort::Due if n == 0 => Some(TicketRow::DUE_ON.is_not_null()),
            Sort::Due => Some(TicketRow::DUE_ON.is_null()),
            Sort::Priority => Some(TicketRow::PRIORITY.eq(PRIORITIES.iter().rev().nth(n).map(|p| p.to_string()))),
            Sort::Size => Some(TicketRow::SIZE.eq(SIZES.get(n).map(|s| s.to_string()))),
            Sort::Closed if self.on_device && n == 0 => Some(TicketRow::CLOSED_AT.is_null()),
            Sort::Closed if self.on_device => Some(TicketRow::CLOSED_AT.is_not_null()),
            Sort::Created | Sort::Edited | Sort::Closed => None,
        }
    }
    /// The part in a token. Those without a time have another number, so that all others have the same token everywhere.
    fn number(&self, part: usize) -> usize {
        if self.sort == Sort::Closed && self.on_device && part < 2 { 1 - part } else { part }
    }
    fn token(&self, part: usize, t: &TicketRow) -> Token {
        let (a, b) = match self.sort {
            Sort::Due => (t.due_on.clone(), t.due_time.clone()),
            Sort::Created => (Some(t.created_at.to_string()), None),
            Sort::Edited => (Some(t.edited_at.to_string()), None),
            Sort::Closed => (Some(t.closed_at.unwrap_or(t.edited_at).to_string()), None),
            Sort::Place | Sort::Priority | Sort::Size => (None, None),
        };
        (self.number(part), a, b, t.place.clone(), t.id.to_string())
    }
    /// Rows behind this one: the first column that is different decides.
    fn behind(&self, (part, a, b, place, id): &Token) -> Result<Where> {
        let id: Id<TicketRow> = id.parse().map_err(|_| wrong_after())?;
        let time = || a.as_ref().and_then(|a| a.parse::<i64>().ok()).ok_or_else(wrong_after);
        let last = TicketRow::PLACE.gt(place.clone()).or(TicketRow::PLACE.eq(place.clone()).and(TicketRow::ID.gt(id)));
        Ok(match self.sort {
            Sort::Place | Sort::Priority | Sort::Size => last,
            Sort::Due => {
                let later_time = if b.is_some() { TicketRow::DUE_TIME.gt(b.clone()) } else { TicketRow::DUE_TIME.is_not_null() };
                let same_day = later_time.or(TicketRow::DUE_TIME.eq(b.clone()).and(last));
                let same_day = TicketRow::DUE_ON.eq(a.clone()).and(same_day);
                if a.is_some() { TicketRow::DUE_ON.gt(a.clone()).or(same_day) } else { same_day }
            }
            Sort::Created => time().map(|t| TicketRow::CREATED_AT.lt(t).or(TicketRow::CREATED_AT.eq(t).and(TicketRow::ID.gt(id))))?,
            Sort::Edited => time().map(|t| TicketRow::EDITED_AT.lt(t).or(TicketRow::EDITED_AT.eq(t).and(TicketRow::ID.gt(id))))?,
            Sort::Closed if self.number(*part) == 0 && self.on_device => time().map(|t| TicketRow::EDITED_AT.lt(t).or(TicketRow::EDITED_AT.eq(t).and(TicketRow::ID.gt(id))))?,
            Sort::Closed => time().map(|t| TicketRow::CLOSED_AT.lt(t).or(TicketRow::CLOSED_AT.eq(t).and(TicketRow::ID.gt(id))))?,
        })
    }
    fn ordered(&self, part: usize, q: Query<TicketRow>) -> Query<TicketRow> {
        match self.sort {
            Sort::Place | Sort::Priority | Sort::Size => q.order(TicketRow::PLACE.asc()),
            Sort::Due => q.order(TicketRow::DUE_ON.asc()).order(TicketRow::DUE_TIME.asc()).order(TicketRow::PLACE.asc()),
            Sort::Created => q.order(TicketRow::CREATED_AT.desc()),
            Sort::Edited => q.order(TicketRow::EDITED_AT.desc()),
            Sort::Closed if self.on_device && part == 0 => q.order(TicketRow::EDITED_AT.desc()),
            Sort::Closed => q.order(TicketRow::CLOSED_AT.desc()),
        }
    }
    fn read<S: Rows>(&self, s: &S, conditions: impl Fn() -> Vec<Where>, after: Option<&str>, count: u32) -> Result<TicketPage> {
        let mut after: Option<Token> = after.map(|a| serde_json::from_str(a).map_err(|_| wrong_after())).transpose()?;
        let first = after.as_ref().map_or(0, |a| self.number(a.0));
        let (most, mut rows) = (page(count) as usize, vec![]);
        for n in first..self.parts() {
            let mut q = self.part(n).into_iter().fold(all_of(conditions()), |q, c| q.filter(c));
            if let Some(a) = after.take() {
                q = q.filter(self.behind(&a)?);
            }
            // One more, to know whether there are others.
            let wanted = most + 1 - rows.len();
            rows.extend(s.all(self.ordered(n, q).limit(wanted as u32))?.into_iter().map(|t| (n, t)));
            if rows.len() > most {
                break;
            }
        }
        let more = rows.len() > most;
        rows.truncate(most);
        let next = rows.last().filter(|_| more).map(|(n, t)| serde_json::to_string(&self.token(*n, t)).map_err(Error::internal)).transpose()?;
        Ok(TicketPage { tickets: infos(s, rows.into_iter().map(|r| r.1).collect())?, next })
    }
}

/// The board that was named, also an archived one, or those in the selected spaces.
fn boards(s: &impl Rows, name: Option<&str>) -> Result<Vec<BoardRow>> {
    match name {
        Some(name) => Ok(vec![find::board(s, name)?]),
        None => s.all(BoardRow::query().filter(BoardRow::ARCHIVED.eq(false)).order(BoardRow::PLACE.asc())),
    }
}
/// Everything on these boards that has one of these names. Unlike for a change, several are fine.
fn named<T: Named>(what: &str, names: &[String], all: &[T]) -> Result<Vec<String>> {
    let mut found = vec![];
    for name in names {
        let before = found.len();
        found.extend(all.iter().filter(|x| x.id().eq_ignore_ascii_case(name.trim()) || same(x.name(), name)).map(|x| x.id()));
        if found.len() == before {
            let mut possible: Vec<_> = all.iter().map(|x| x.name().to_string()).collect();
            possible.sort();
            possible.dedup();
            return Err(missing(what, name, possible));
        }
    }
    Ok(found)
}
fn ids<T: 'static>(texts: &[String]) -> Vec<Id<T>> {
    texts.iter().filter_map(|t| t.parse().ok()).collect()
}
/// `none` finds those without a value.
fn or_none<T: ColumnValue>(column: Column<TicketRow, Option<T>>, names: &[String], read: impl Fn(&str) -> Result<T>) -> Result<Where> {
    let (none, some): (Vec<_>, Vec<_>) = names.iter().partition(|n| same(n, "none"));
    let wanted = some.into_iter().map(|n| read(n).map(Some)).collect::<Result<Vec<_>>>()?;
    let found = column.is_in(wanted);
    Ok(if none.is_empty() { found } else { found.or(column.is_null()) })
}
fn known(what: &'static str, all: &'static [&'static str]) -> impl Fn(&str) -> Result<String> {
    move |n| all.iter().find(|x| same(x, n)).map(|x| x.to_string()).ok_or_else(|| missing(what, n, all.iter().chain(&["none"]).map(|x| x.to_string()).collect()))
}

pub fn list<S: Rows>(s: &S, r: ListTickets) -> Result<TicketPage> {
    let sort = match &*r.sort {
        "" | "place" => Sort::Place,
        "due" => Sort::Due,
        "priority" => Sort::Priority,
        "size" => Sort::Size,
        "created" => Sort::Created,
        "edited" => Sort::Edited,
        _ => return Err(invalid("Sort by one of: place, due, priority, size, created, edited.")),
    };
    let boards = boards(s, r.board.as_deref())?;
    let board_ids: Vec<_> = boards.iter().map(|b| b.id).collect();
    let conditions = Conditions::read(s, &r.filter, &board_ids)?;
    Pages { sort, on_device: S::ON_DEVICE, boards: board_ids }.read(s, || conditions.all(), r.after.as_deref(), r.count)
}

/// A filter whose names are looked up.
#[derive(Default)]
struct Conditions<'a> {
    boards: Vec<Id<BoardRow>>,
    archived: bool,
    statuses: Option<Vec<Id<StatusRow>>>,
    types: Option<Vec<Id<TicketTypeRow>>>,
    tickets: Vec<HashSet<Id<TicketRow>>>,
    assignees: Option<Vec<Option<UserId>>>,
    parent: Option<Id<TicketRow>>,
    due: (Option<String>, Option<String>),
    more: Vec<Box<dyn Fn() -> Where + 'a>>,
}
impl<'a> Conditions<'a> {
    fn read(s: &impl Rows, f: &'a Filter, boards: &[Id<BoardRow>]) -> Result<Conditions<'a>> {
        let mut c = Conditions { boards: boards.to_vec(), archived: f.archived, ..Default::default() };
        if !f.status.is_empty() || !f.kinds.is_empty() {
            let mut all = s.all(StatusRow::query().all_spaces().filter(StatusRow::BOARD_ID.is_in(boards.iter().copied())).order(StatusRow::PLACE.asc()))?;
            for k in &f.kinds {
                if !KINDS.contains(&&**k) {
                    return Err(missing("kind of status", k, KINDS.map(Into::into).into()));
                }
            }
            if !f.status.is_empty() {
                let wanted = named("status", &f.status, &all)?;
                all.retain(|s| wanted.contains(&s.id.to_string()));
            }
            c.statuses = Some(all.iter().filter(|s| f.kinds.is_empty() || f.kinds.contains(&s.kind)).map(|s| s.id).collect());
        }
        if !f.types.is_empty() {
            let all = s.all(TicketTypeRow::query().all_spaces().filter(TicketTypeRow::BOARD_ID.is_in(boards.iter().copied())).order(TicketTypeRow::PLACE.asc()))?;
            c.types = Some(ids(&named("type", &f.types, &all)?));
        }
        if !f.labels.is_empty() {
            let all = s.all(LabelRow::query().all_spaces().filter(LabelRow::BOARD_ID.is_in(boards.iter().copied())))?;
            let wanted = ids(&named("label", &f.labels, &all)?);
            c.tickets.push(s.all(TicketLabelRow::query().filter(TicketLabelRow::LABEL_ID.is_in(wanted)))?.into_iter().map(|l| l.ticket_id).collect());
        }
        if !f.assignee.is_empty() {
            let person = |n: &String| if same(n, "none") { Ok(None) } else { find::person(s, n).map(Some) };
            c.assignees = Some(f.assignee.iter().map(person).collect::<Result<_>>()?);
        }
        for (names, what, all) in [(&f.priority, "priority", &PRIORITIES[..]), (&f.sizes, "size", &SIZES[..])] {
            if !names.is_empty() {
                let column = if what == "size" { TicketRow::SIZE } else { TicketRow::PRIORITY };
                // Wrong names are found here, so it cannot fail later.
                or_none(column, names, known(what, all))?;
                c.more.push(Box::new(move || or_none(column, names, known(what, all)).unwrap_or_else(|_| column.is_null())));
            }
        }
        if let Some(p) = &f.parent {
            c.parent = Some(find::ticket(s, p)?.0.id);
        }
        for d in [&f.due_first, &f.due_last].into_iter().flatten() {
            read_day(d)?;
        }
        c.due = (f.due_first.clone(), f.due_last.clone());
        if let Some(text) = f.text.as_ref().filter(|t| !t.trim().is_empty()) {
            c.tickets.push(search(s, text, boards)?);
        }
        Ok(c)
    }
    fn all(&self) -> Vec<Where> {
        let mut all = vec![TicketRow::BOARD_ID.is_in(self.boards.iter().copied()), TicketRow::ARCHIVED.eq(self.archived)];
        all.extend(self.statuses.iter().map(|s| TicketRow::STATUS_ID.is_in(s.iter().copied())));
        all.extend(self.types.iter().map(|t| TicketRow::TYPE_ID.is_in(t.iter().copied().map(Some))));
        all.extend(self.tickets.iter().map(|t| TicketRow::ID.is_in(t.iter().copied())));
        all.extend(self.assignees.iter().map(|a| {
            let found = TicketRow::ASSIGNEE_ID.is_in(a.iter().copied().filter(Option::is_some));
            if a.contains(&None) { found.or(TicketRow::ASSIGNEE_ID.is_null()) } else { found }
        }));
        all.extend(self.parent.map(|p| TicketRow::PARENT_ID.eq(p)));
        all.extend(self.due.0.iter().map(|d| TicketRow::DUE_ON.ge(d.clone())));
        all.extend(self.due.1.iter().map(|d| TicketRow::DUE_ON.le(d.clone())));
        all.extend(self.more.iter().map(|m| m()));
        all
    }
}
/// All words are in the title and description, or all in one comment. Or it is the name of a ticket.
fn search(s: &impl Rows, text: &str, boards: &[Id<BoardRow>]) -> Result<HashSet<Id<TicketRow>>> {
    let here = TicketRow::query().filter(TicketRow::BOARD_ID.is_in(boards.iter().copied()));
    let mut found: HashSet<_> = s.all(here.search(text).order(TicketRow::EDITED_AT.desc()).limit(MOST_FOUND))?.into_iter().map(|t| t.id).collect();
    found.extend(s.all(CommentRow::query().search(text).order(CommentRow::CREATED_AT.desc()).limit(MOST_FOUND))?.into_iter().map(|c| c.ticket_id));
    if let Ok((t, _)) = find::ticket(s, text) {
        found.insert(t.id);
    }
    Ok(found)
}

pub fn week_start(p: Option<&PreferenceRow>) -> Weekday {
    if p.is_some_and(|p| p.week_starts == "sunday") { Weekday::Sun } else { Weekday::Mon }
}
fn in_list(list: &str, closed: &Closed, boards: &[Id<BoardRow>], days: Option<(Option<NaiveDate>, NaiveDate)>, user: UserId) -> Vec<Where> {
    let mut all = vec![TicketRow::BOARD_ID.is_in(boards.iter().copied()), TicketRow::ARCHIVED.eq(false)];
    all.push(closed.filter(list == "closed"));
    if let Some((first, last)) = days {
        all.push(TicketRow::DUE_ON.le(last.to_string()));
        all.extend(first.map(|f| TicketRow::DUE_ON.ge(f.to_string())));
    }
    if list == "mine" {
        all.push(TicketRow::ASSIGNEE_ID.eq(user));
    }
    all
}
/// How many each smart list has, for the day where the user is.
pub fn counts(s: &impl Rows, p: Option<&PreferenceRow>, user: UserId) -> Result<Vec<ListCount>> {
    let today = local_time(p).date_naive();
    let boards: Vec<_> = boards(s, None)?.iter().map(|b| b.id).collect();
    let closed = Closed::of(s)?;
    let count = |list: &&str| {
        let count = s.count(all_of(in_list(list, &closed, &boards, due_days(list, today, week_start(p)), user)))?;
        Ok(ListCount { list: list.to_string(), count: count as u32 })
    };
    LISTS.iter().map(count).collect()
}
pub fn smart<S: Rows>(s: &S, r: SmartList) -> Result<TicketPage> {
    let (user, today) = (s.user()?, read_day(&r.today)?);
    if !LISTS.contains(&&*r.list) {
        return Err(invalid(format!("The list is one of: {}.", LISTS.join(", "))));
    }
    let p = s.get(&preference_id(user))?;
    let closed = Closed::of(s)?;
    let days = due_days(&r.list, today, week_start(p.as_ref()));
    let boards: Vec<_> = boards(s, None)?.iter().map(|b| b.id).collect();
    let sort = if r.list == "closed" { Sort::Closed } else { Sort::Due };
    Pages { sort, on_device: S::ON_DEVICE, boards: vec![] }.read(s, || in_list(&r.list, &closed, &boards, days, user), r.after.as_deref(), r.count)
}
pub fn between(s: &impl Rows, r: TicketsBetween) -> Result<Vec<TicketInfo>> {
    let (first, last) = (read_day(&r.first)?, read_day(&r.last)?);
    if last < first || (last - first).num_days() > 400 {
        return Err(invalid("Ask for 1 to 400 days."));
    }
    let boards: Vec<_> = boards(s, r.board.as_deref())?.iter().map(|b| b.id).collect();
    let within = |c: Column<TicketRow, Option<String>>| c.ge(r.first.clone()).and(c.le(r.last.clone()));
    let around = TicketRow::STARTS_ON.lt(r.first.clone()).and(TicketRow::DUE_ON.gt(r.last.clone()));
    let touches = within(TicketRow::DUE_ON).or(within(TicketRow::STARTS_ON)).or(around);
    let q = all_of(vec![TicketRow::BOARD_ID.is_in(boards), TicketRow::ARCHIVED.eq(false), touches]);
    infos(s, s.all(q.order(TicketRow::DUE_ON.asc()).order(TicketRow::DUE_TIME.asc()).order(TicketRow::PLACE.asc()))?)
}
