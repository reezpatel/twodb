//! Columns: adding, changing the type, deleting, and undoing that for 30 days.
//!
//! A change of type writes the new values into a new place and leaves the old ones where they are. So undoing only means to look there
//! again.
use crate::{Contract, Cx, Folio, here::*, store, table::*, tables::*};
use folio_api::{Database, *};
use folio_core::{KEPT, cell::{self, Became, Is, New, same_type}, invalid, limit, not_found, now, query::{At, table}, text::short, view};
use std::{cell::RefCell, collections::{BTreeMap, BTreeSet}};
use twodb_sdk::{ListedJob, Planned, Value, prelude::*};

/// Choices that are made from texts, and those of a column in all.
const NEW_CHOICES: usize = 200;
const CHOICES: usize = 1_000;
const EXAMPLES: usize = 5;

pub fn register(r: &mut Registrar<Folio>) {
    r.method(async |cx: Cx, r: AddColumn| run(&cx, move |h| add(h, r)).await);
    r.method(async |cx: Cx, r: ChangeColumn| run(&cx, move |h| change(h, r)).await);
    r.method(async |cx: Cx, r: PreviewColumn| run(&cx, move |h| preview(h, r)).await);
    r.method(async |cx: Cx, r: ConvertColumn| run(&cx, move |h| convert(h, r)).await);
    r.method(async |cx: Cx, r: DeleteColumn| run(&cx, move |h| delete(h, r)).await);
    r.method(async |cx: Cx, r: UndoColumn| run(&cx, move |h| undo(h, r)).await);
    r.method(async |cx: Cx, r: SaveChoices| run(&cx, move |h| save_choices(h, r)).await);
    r.job(index_again);
}

fn changed(h: &Here, database: Id<Database>, column: Id<Column>) -> Result<ColumnInfo> {
    h.tell(News::Database { id: database })?;
    h.any_table(database)?.column(column).map(Col::info)
}

pub fn insert(h: &Here, t: &Table, c: NewColumn) -> Result<()> {
    // Sent again, because the reply was lost.
    if let Some(old) = h.tx.get::<ColumnRow>(&c.id)? {
        return if old.database_id == t.id && old.deleted_at.is_none() { Ok(()) } else { Err(not_found()) };
    }
    let (kind, name) = (checked(c.settings)?, cell::name(&c.name)?);
    folio_core::place(&c.place)?;
    if t.columns.len() >= COLUMNS {
        return Err(limit(format!("A database has at most {COLUMNS} columns.")));
    }
    let (number, pairs) = number_and_pairs(make_place(h, t.id, t.number, &kind)?);
    let list = is_choice(&kind).then(|| next_column(h, t.id)).transpose()?;
    let sql_name = sql_name(&name, "column", &taken(t, None));
    h.tx.insert(&ColumnRow { id: c.id, database_id: t.id, name, sql_name, number, pairs, list, settings: json(&kind)?, place: c.place, deleted_at: None })
}
fn is_choice(kind: &ColumnKind) -> bool {
    matches!(kind, ColumnKind::Choice | ColumnKind::Choices)
}
/// Names in SQL that the others have.
fn taken(t: &Table, but: Option<Id<Column>>) -> BTreeSet<String> {
    t.columns.iter().chain(&t.deleted).filter(|c| Some(c.id) != but).map(|c| c.sql_name.clone()).collect()
}

fn add(h: &Here, r: AddColumn) -> Result<ColumnInfo> {
    let id = r.column.id;
    insert(h, &h.own_table(r.database)?, r.column)?;
    changed(h, r.database, id)
}

/// A column of this space, with its database. Also a deleted one.
fn column(h: &Here, id: Id<Column>) -> Result<(Table, Col)> {
    let row = h.in_space::<ColumnRow>(id)?;
    let t = h.own_table(row.database_id)?;
    let c = t.columns.iter().chain(&t.deleted).find(|c| c.id == id).cloned().ok_or_else(not_found)?;
    Ok((t, c))
}
fn there(h: &Here, id: Id<Column>) -> Result<(Table, Col)> {
    column(h, id).and_then(|(t, c)| if c.deleted_at.is_some() { Err(not_found()) } else { Ok((t, c)) })
}
/// Not the title.
fn free(h: &Here, id: Id<Column>) -> Result<(Table, Col)> {
    let (t, c) = there(h, id)?;
    if c.is_title() { Err(Error::new("folio.fixed", "The title cannot be deleted or converted.")) } else { Ok((t, c)) }
}

fn change(h: &Here, r: ChangeColumn) -> Result<ColumnInfo> {
    let (t, c) = there(h, r.id)?;
    let name = r.name.map(|n| cell::name(&n)).transpose()?.unwrap_or(c.name);
    let place = r.place.unwrap_or(c.place);
    folio_core::place(&place)?;
    let sql_name = r.sql_name.unwrap_or(c.sql_name);
    check_sql_name(&sql_name)?;
    if taken(&t, Some(r.id)).contains(&sql_name) {
        return Err(invalid("Another column has this name in SQL already."));
    }
    let kind = match r.settings {
        None => c.kind,
        Some(new) if !same_type(&new, &c.kind) => return Err(invalid("For another type there is folio.column.convert.")),
        Some(new) => cell::settings(new)?,
    };
    let settings = json(&kind)?;
    h.tx.edit(&r.id, |c: &mut ColumnRow| (c.name, c.sql_name, c.place, c.settings) = (name, sql_name, place, settings))?;
    changed(h, t.id, r.id)
}

//== What would be lost
type Entry = (Id<Page>, Is);
/// All values of a column, also those of rows in the trash, as these can come back.
fn values(h: &Here, t: &Table, kind: &ColumnKind, at: At) -> Result<Vec<Entry>> {
    let q = h.tx.runtime();
    let x = match at {
        At::Pairs(p) => {
            let mut all: Vec<(Id<Page>, BTreeSet<String>)> = vec![];
            for row in q.query(&format!("SELECT row, value FROM {} ORDER BY row, value", table(p)), &[])? {
                let mut v = Values::of(row);
                let (id, value) = (v.next()?, v.next()?);
                match all.last_mut() {
                    Some(last) if last.0 == id => drop(last.1.insert(value)),
                    _ => all.push((id, [value].into())),
                }
            }
            return Ok(all.into_iter().map(|(id, ids)| (id, Is::Many(ids))).collect());
        }
        At::Number(n) => format!("c_{n}"),
        At::Fixed(name) => name.to_string(),
    };
    let mut all = vec![];
    for row in q.query(&format!("SELECT id, {x} FROM {} WHERE {x} IS NOT NULL ORDER BY id", t.name()), &[])? {
        let mut v = Values::of(row);
        let id = v.next()?;
        all.extend(cell::from_value(kind, v.rest().next().unwrap_or(Value::Null))?.map(|is| (id, is)));
    }
    Ok(all)
}

/// Names of choices, people and files, with their place in the order.
struct NameOf<'a, 'b, 'c> {
    known: BTreeMap<String, (usize, String)>,
    files: Option<(&'a Here<'b, 'c>, RefCell<BTreeMap<String, Option<String>>>)>,
}
impl<'a, 'b, 'c> NameOf<'a, 'b, 'c> {
    fn new(h: &'a Here<'b, 'c>, kind: &ColumnKind, choices: &[ChoiceInfo]) -> Result<Self> {
        let known = match kind {
            ColumnKind::Choice | ColumnKind::Choices => choices.iter().enumerate().map(|(i, c)| (c.id.to_string(), (i, c.name.clone()))).collect(),
            ColumnKind::People | ColumnKind::CreatedBy | ColumnKind::EditedBy => h.tx.members()?.into_iter().map(|m| (m.user.to_string(), (0, m.name))).collect(),
            _ => BTreeMap::new(),
        };
        Ok(NameOf { known, files: matches!(kind, ColumnKind::Files).then(|| (h, RefCell::default())) })
    }
    fn get(&self, id: &str) -> Option<(usize, String)> {
        let Some((h, files)) = &self.files else { return self.known.get(id).cloned() };
        let name = files.borrow_mut().entry(id.into()).or_insert_with(|| h.tx.get::<FileRow>(&id.parse().ok()?).ok()?.map(|f| f.name)).clone();
        Some((0, name?))
    }
}

/// What a change does to the values.
#[derive(Default)]
struct Plan {
    filled: u64,
    lost: u64,
    examples: Vec<String>,
    new: Vec<Entry>,
    choices: Vec<ChoiceInfo>,
}
impl Plan {
    fn lose(&mut self, kind: &ColumnKind, is: &Is, names: &NameOf) {
        self.lost += 1;
        if self.examples.len() < EXAMPLES {
            let text = short(&cell::shown(kind, is, &|i| names.get(i)).0);
            if !self.examples.contains(&text) && !text.is_empty() {
                self.examples.push(text);
            }
        }
    }
    fn agreed(self, agreed: u64) -> Result<Self> {
        if self.lost > agreed { Err(more_lost(self.lost)) } else { Ok(self) }
    }
}
pub fn more_lost(lost: u64) -> Error {
    let mut e = Error::new("folio.more_lost", "More would be lost now than you agreed to. Look at it again.");
    e.data = Some(serde_json::json!({ "lost": lost }));
    e
}

/// The new values, for the preview and for the change itself. `list` is where new choices go.
fn converted(h: &Here, c: &Col, to: &ColumnKind, list: i64, all: Vec<Entry>) -> Result<Plan> {
    let names = NameOf::new(h, &c.kind, &c.choices)?;
    let (mut plan, mut choices) = (Plan { filled: all.len() as u64, ..Plan::default() }, BTreeMap::new());
    for (row, is) in all {
        let Became { is: new, lost } = cell::convert(&c.kind, to, &is, &|i| names.get(i));
        if lost {
            plan.lose(&c.kind, &is, &names);
        }
        plan.new.extend(match new {
            None => None,
            Some(New::Is(is)) => Some((row, is)),
            Some(New::Choices(all)) => {
                let ids: Vec<_> = all.into_iter().map(|n| { let id = choice_id(c.id, list, &n); choices.insert(n, id); id.to_string() }).collect();
                if choices.len() > NEW_CHOICES {
                    return Err(limit(format!("More than {NEW_CHOICES} choices would be made. The texts are too different for this type.")));
                }
                Some((row, if matches!(to, ColumnKind::Choice) { Is::Text(ids.into_iter().next().unwrap_or_default()) } else { Is::Many(ids.into_iter().collect()) }))
            }
        });
    }
    let mut all: Vec<_> = choices.into_iter().collect();
    all.sort_by_cached_key(|(n, _)| (folio_core::text::key(n), n.clone()));
    let places = folio_core::order::spread(all.len());
    plan.choices = all.into_iter().zip(places).map(|((name, id), place)| ChoiceInfo { id, name, color: String::new(), place }).collect();
    Ok(plan)
}
fn to_convert(h: &Here, t: &Table, c: &Col, to: &ColumnKind, list: i64) -> Result<Plan> {
    converted(h, c, to, list, values(h, t, &c.kind, c.at)?)
}
fn to_delete(h: &Here, t: &Table, c: &Col) -> Result<Plan> {
    let (all, names) = (values(h, t, &c.kind, c.at)?, NameOf::new(h, &c.kind, &c.choices)?);
    let mut plan = Plan { filled: all.len() as u64, ..Plan::default() };
    if !matches!(c.at, At::Fixed(_)) {
        all.iter().for_each(|(_, is)| plan.lose(&c.kind, is, &names));
    }
    Ok(plan)
}
fn olds(h: &Here, c: Id<Column>) -> Result<Vec<OldColumnRow>> {
    h.tx.all(OldColumnRow::query().filter(OldColumnRow::COLUMN_ID.eq(c)).order(OldColumnRow::UNTIL.desc()).order(OldColumnRow::ID.desc()))
}
/// The column as it was before the last change of its type.
fn before(h: &Here, c: &Col) -> Result<Option<(Id<OldColumnRow>, Col)>> {
    let Some(old) = olds(h, c.id)?.into_iter().next() else { return Ok(None) };
    let kind: ColumnKind = serde_json::from_value(old.settings.0).map_err(Error::internal)?;
    let mut all = vec![];
    if let Some(list) = old.list {
        for x in h.tx.all(ChoiceRow::query().filter(ChoiceRow::COLUMN_ID.eq(c.id)).filter(ChoiceRow::LIST.eq(list)).order(ChoiceRow::PLACE.asc()))? {
            all.push(ChoiceInfo { id: x.id, name: x.name, color: x.color, place: x.place });
        }
    }
    let at = folio_core::query::at(&kind, old.number, old.pairs)?;
    Ok(Some((old.id, Col { kind, at, list: old.list, choices: all, ..c.clone() })))
}
/// What was typed since the type changed: every value that is not the converted old one.
fn to_undo(h: &Here, t: &Table, c: &Col) -> Result<(Plan, Option<(Id<OldColumnRow>, Col)>)> {
    let now = values(h, t, &c.kind, c.at)?;
    let mut plan = Plan { filled: now.len() as u64, ..Plan::default() };
    if c.deleted_at.is_some() {
        return Ok((plan, None));
    }
    let Some((id, old)) = before(h, c)? else { return Err(invalid("There is nothing to undo here.")) };
    let was: BTreeMap<_, _> = to_convert(h, t, &old, &c.kind, c.list.unwrap_or(0))?.new.into_iter().collect();
    let names = NameOf::new(h, &c.kind, &c.choices)?;
    for (row, is) in now {
        if was.get(&row) != Some(&is) {
            plan.lose(&c.kind, &is, &names);
        }
    }
    Ok((plan, Some((id, old))))
}

fn preview(h: &Here, r: PreviewColumn) -> Result<ColumnPreview> {
    let (t, c) = column(h, r.id)?;
    let plan = match r.step {
        ColumnStep::Convert(to) => {
            let (_, c) = free(h, r.id)?;
            let to = checked(to)?;
            if same_type(&to, &c.kind) { Plan::default() } else { to_convert(h, &t, &c, &to, 0)? }
        }
        ColumnStep::Delete => to_delete(h, &t, &free(h, r.id)?.1)?,
        ColumnStep::Undo => to_undo(h, &t, &c)?.0,
    };
    let views = t.views(&h.tx.runtime())?;
    let used_by = views.into_iter().filter(|v| view::uses(v, r.id)).map(|v| v.name).collect();
    Ok(ColumnPreview { filled: plan.filled, lost: plan.lost, examples: plan.examples, used_by })
}

//== The changes
fn convert(h: &Here, r: ConvertColumn) -> Result<ColumnInfo> {
    let (t, c) = free(h, r.id)?;
    let to = checked(r.to)?;
    if same_type(&to, &c.kind) {
        // Sent again, or only another unit.
        let settings = json(&to)?;
        h.tx.edit(&c.id, |c: &mut ColumnRow| c.settings = settings)?;
        return changed(h, t.id, c.id);
    }
    // A choice that becomes several keeps its list, so its filters still fit.
    let list = match c.list {
        Some(l) if is_choice(&to) => Some(l),
        _ if is_choice(&to) => Some(next_column(h, t.id)?),
        _ => None,
    };
    let plan = to_convert(h, &t, &c, &to, list.unwrap_or(0))?.agreed(r.agreed)?;
    let at = make_place(h, t.id, t.number, &to)?;
    let ((number, pairs), (old_number, old_pairs)) = (number_and_pairs(at), number_and_pairs(c.at));
    let until = now() + KEPT;
    // Two within the same millisecond.
    let until = c.undo_until.map_or(until, |u| until.max(u + 1));
    h.tx.insert(&OldColumnRow { id: Id::new(), column_id: c.id, number: old_number, pairs: old_pairs, list: c.list, settings: json(&c.kind)?, changed_by: h.me, until })?;
    let settings = json(&to)?;
    h.tx.edit(&c.id, |c: &mut ColumnRow| (c.settings, c.number, c.pairs, c.list) = (settings, number, pairs, list))?;
    insert_choices(h, c.id, list.unwrap_or(0), &plan.choices)?;
    store::fill(h, &t, at, matches!(to, ColumnKind::Files), plan.new)?;
    words_changed(h, &t, [&c.kind, &to])?;
    changed(h, t.id, c.id)
}

fn delete(h: &Here, r: DeleteColumn) -> Result<()> {
    if column(h, r.id)?.1.deleted_at.is_some() {
        return Ok(());
    }
    let (t, c) = free(h, r.id)?;
    to_delete(h, &t, &c)?.agreed(r.agreed)?;
    h.tx.edit(&c.id, |c: &mut ColumnRow| c.deleted_at = Some(now()))?;
    words_changed(h, &t, [&c.kind])?;
    h.tell(News::Database { id: t.id })
}

fn undo(h: &Here, r: UndoColumn) -> Result<ColumnInfo> {
    let (t, c) = column(h, r.id)?;
    let (plan, old) = to_undo(h, &t, &c)?;
    plan.agreed(r.agreed)?;
    let Some((id, old)) = old else {
        if t.columns.len() >= COLUMNS {
            return Err(limit(format!("A database has at most {COLUMNS} columns.")));
        }
        h.tx.edit(&c.id, |c: &mut ColumnRow| c.deleted_at = None)?;
        words_changed(h, &t, [&c.kind])?;
        return changed(h, t.id, c.id);
    };
    let ((number, pairs), (spare_number, spare_pairs)) = (number_and_pairs(old.at), number_and_pairs(c.at));
    if spare_number.is_some() || spare_pairs.is_some() {
        h.tx.insert(&SpareRow { id: Id::new(), database_id: t.id, number: spare_number, pairs: spare_pairs })?;
    }
    h.tx.delete::<OldColumnRow>(&id)?;
    let (settings, list) = (json(&old.kind)?, old.list);
    h.tx.edit(&c.id, |c: &mut ColumnRow| (c.settings, c.number, c.pairs, c.list) = (settings, number, pairs, list))?;
    unused_choices(h.tx, c.id)?;
    words_changed(h, &t, [&c.kind, &old.kind])?;
    changed(h, t.id, c.id)
}
/// Choices of lists that neither the column has nor what can come back.
pub fn unused_choices(tx: &crate::Tx, column: Id<Column>) -> Result<()> {
    let sql = "DELETE FROM folio__choice WHERE column_id = ?1 AND NOT EXISTS(SELECT 1 FROM folio__column c WHERE c.id = ?1 AND c.list = folio__choice.list)
               AND NOT EXISTS(SELECT 1 FROM folio__old_column o WHERE o.column_id = ?1 AND o.list = folio__choice.list)";
    tx.runtime().execute(sql, &[text(column)]).map(drop)
}

/// All choices of the column. Cells lose those that are missing, also in what can be undone.
fn save_choices(h: &Here, r: SaveChoices) -> Result<ColumnInfo> {
    let (t, c) = there(h, r.column)?;
    let Some(list) = c.list else { return Err(invalid("This column has no choices.")) };
    if r.choices.len() > CHOICES {
        return Err(limit(format!("A column has at most {CHOICES} choices.")));
    }
    let (mut names, mut ids) = (BTreeSet::new(), BTreeSet::new());
    for x in &r.choices {
        folio_core::place(&x.place)?;
        if x.color.len() > 20 || !x.color.chars().all(|c| c.is_ascii_alphanumeric() || c == '#') {
            return Err(invalid("This is no color."));
        }
        if !names.insert(cell::name(&x.name)?) || !ids.insert(x.id) {
            return Err(invalid(format!("There are two choices \"{}\".", short(&x.name))));
        }
        match h.tx.get::<ChoiceRow>(&x.id)? {
            Some(old) if old.column_id != c.id || old.list != list => return Err(not_found()),
            Some(_) => {
                let new = (cell::name(&x.name)?, x.color.clone(), x.place.clone());
                h.tx.edit(&x.id, |c: &mut ChoiceRow| (c.name, c.color, c.place) = new)?;
            }
            None => insert_choices(h, c.id, list, &[ChoiceInfo { name: cell::name(&x.name)?, ..x.clone() }])?,
        }
    }
    let mut places = vec![c.at];
    for old in olds(h, c.id)?.into_iter().filter(|o| o.list == Some(list)) {
        places.push(old.number.map(At::Number).or(old.pairs.map(At::Pairs)).ok_or_else(|| Error::internal("choices without a place"))?);
    }
    for gone in c.choices.iter().filter(|x| !ids.contains(&x.id)) {
        for at in &places {
            let sql = match at {
                At::Number(n) => format!("UPDATE {} SET c_{n} = NULL WHERE c_{n} = ?1", t.name()),
                At::Pairs(p) => format!("DELETE FROM {} WHERE value = ?1", table(*p)),
                At::Fixed(_) => continue,
            };
            h.tx.runtime().execute(&sql, &[text(gone.id)])?;
        }
        h.tx.delete::<ChoiceRow>(&gone.id)?;
    }
    changed(h, t.id, c.id)
}

//== The search
/// Texts of cells can be found. If a whole column of them comes or goes, all rows are looked at again, which would take too long here.
#[twodb_contract::job("folio.index")]
pub struct IndexAgain {
    pub database: Id<Database>,
}
impl ListedJob for IndexAgain {}
fn plan_index(database: Id<Database>) -> Planned<IndexAgain> {
    IndexAgain { database }.once(format!("index/{database}")).low_priority()
}
fn words_changed<'a>(h: &Here, t: &Table, kinds: impl IntoIterator<Item = &'a ColumnKind>) -> Result<()> {
    if kinds.into_iter().any(|k| matches!(k, ColumnKind::Text)) { h.tx.enqueue(plan_index(t.id)) } else { Ok(()) }
}
async fn index_again(cx: Cx, job: IndexAgain) -> Result<()> {
    let mut after = String::new();
    loop {
        let from = after.clone();
        let last = run(&cx, move |h| {
            // It may be gone meanwhile.
            let Ok(t) = h.any_table(job.database) else { return Ok(None) };
            let ids = h.tx.runtime().query(&format!("SELECT id FROM {} WHERE id > ?1 ORDER BY id LIMIT 200", t.name()), &[Value::Text(from)])?;
            let ids = ids.into_iter().map(|r| Values::of(r).next()).collect::<Result<Vec<Id<Page>>>>()?;
            for r in t.rows(&h.tx.runtime(), &ids)? {
                // One that is just being copied gets its text later.
                if h.tx.get::<TextRow>(&text_id(r.id))?.is_some() {
                    store::index(h, &t, &r, None)?;
                }
            }
            Ok(ids.last().map(Id::to_string))
        });
        match last.await? {
            Some(id) => after = id,
            None => return Ok(()),
        }
        tokio::task::yield_now().await;
    }
}
