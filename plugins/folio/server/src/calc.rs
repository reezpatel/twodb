//! Calculated columns: what they need from the database, and their results.
//!
//! Results are only read beside the transaction, as a rollup over many rows can take a while. In a transaction only the SQL is made.
use crate::{Cx, here::*, table::*, tables::*};
use folio_api::{Column, ColumnKind, Database, FormulaCheck, Page, PageText, RowInfo};
use folio_core::{cell, day::Today, formula, limit, make::{Base, Bases, Calc, Known, Maker, Stop, What, needs}, not_found, now, query::{self, At, LONGEST, Sql, Statement, needs_people}};
use std::{cell::RefCell, collections::{BTreeMap, BTreeSet}, rc::Rc};
use twodb_sdk::prelude::*;

/// SQL of several columns that goes into one statement.
const TOGETHER: usize = 300_000;

/// The databases of one space, each read once.
pub struct Around<'a, Q> {
    q: &'a Q,
    home: Id<HomeRow>,
    known: RefCell<BTreeMap<Id<Database>, Option<Rc<Base>>>>,
}
impl<'a, Q: Reads> Around<'a, Q> {
    pub fn new(q: &'a Q, home: Id<HomeRow>) -> Self {
        Around { q, home, known: RefCell::default() }
    }
}
impl<Q: Reads> Bases for Around<'_, Q> {
    fn base(&self, id: Id<Database>) -> Result<Option<Rc<Base>>> {
        if let Some(b) = self.known.borrow().get(&id) {
            return Ok(b.clone());
        }
        let b = match Table::in_space(self.q, self.home, id) {
            Ok(t) => Some(Rc::new(base(&t))),
            Err(e) if e.code == "folio.not_found" => None,
            Err(e) => return Err(e),
        };
        self.known.borrow_mut().insert(id, b.clone());
        Ok(b)
    }
}
pub fn base(t: &Table) -> Base {
    Base {
        number: t.number,
        columns: t.columns.iter().map(|c| Known { id: c.id, name: c.name.clone(), kind: c.kind.clone(), at: c.at }).collect(),
        deleted: t.deleted.iter().map(|c| (c.id, c.name.clone())).collect(),
    }
}

/// The SQL of all calculated columns.
pub fn of(q: &impl Reads, home: Id<HomeRow>, t: &Table) -> Result<BTreeMap<Id<Column>, Calc>> {
    if !t.is_calculated() {
        return Ok(BTreeMap::new());
    }
    Maker::new(&Around::new(q, home)).all(&base(t))
}

/// Refuses a formula or rollup, as it is in the database now, that cannot be calculated. So first it is written, then checked.
pub fn check(h: &Here, database: Id<Database>, column: Id<Column>) -> Result<()> {
    let q = h.tx.runtime();
    check_in(h, &Around::new(&q, h.home), database, column)
}
/// The same, if the column was of this kind.
pub fn check_as(h: &Here, t: &Table, column: Id<Column>, kind: &ColumnKind) -> Result<()> {
    let q = h.tx.runtime();
    let around = Around::new(&q, h.home);
    around.known.borrow_mut().insert(t.id, Some(Rc::new(base(&with(t, column, kind)))));
    check_in(h, &around, t.id, column)
}
/// A column that is calculated like this, and not what it is now.
fn with(t: &Table, column: Id<Column>, kind: &ColumnKind) -> Table {
    let mut t = t.clone();
    for c in t.columns.iter_mut().filter(|c| c.id == column) {
        (c.kind, c.at) = (kind.clone(), At::Calc);
    }
    t
}
fn check_in(h: &Here, around: &impl Bases, database: Id<Database>, column: Id<Column>) -> Result<()> {
    let b = around.base(database)?.ok_or_else(not_found)?;
    let Some(c) = b.columns.iter().find(|c| c.id == column) else { return Ok(()) };
    // Ids from outside, also those in the text.
    if let ColumnKind::Formula { .. } = &c.kind && let Some(n) = needs(&c.kind).iter().find(|n| !b.columns.iter().any(|c| c.id == **n)) && !b.deleted.iter().any(|d| d.0 == *n) {
        return Err(not_found());
    }
    if let ColumnKind::Rollup { relation, column, .. } = &c.kind {
        let Some(l) = b.columns.iter().find(|c| c.id == *relation) else { return Err(not_found()) };
        if let ColumnKind::Relation { database, .. } = &l.kind && around.base(*database)?.is_none_or(|b| !b.columns.iter().any(|c| c.id == *column)) {
            return Err(not_found());
        }
    }
    match Maker::new(around).check(&b, c) {
        Ok(_) => {}
        Err(Stop::Error(e)) => return Err(e),
        Err(Stop::Why(w)) => {
            let code = match w.what {
                What::Circle => "folio.circle",
                What::Limit => "folio.limit",
                What::Mistake if matches!(c.kind, ColumnKind::Rollup { .. }) => "folio.value",
                What::Mistake => "folio.formula",
            };
            let at = if let ColumnKind::Formula { text } = &c.kind { formula::place(text, w.at) } else { 0 };
            let mut e = Error::new(code, w.text);
            e.data = Some(serde_json::json!({ "at": at }));
            return Err(e);
        }
    }
    others_fit(h, around, database)
}
/// Those that use a changed column must not get too large by that. Other problems are shown in their cells.
fn others_fit(h: &Here, around: &impl Bases, database: Id<Database>) -> Result<()> {
    let maker = Maker::new(around);
    for d in crate::links::linked(h, database)?.into_iter().chain([database]).collect::<BTreeSet<_>>() {
        let Some(b) = around.base(d)? else { continue };
        for c in b.columns.iter().filter(|c| c.at == At::Calc) {
            match maker.check(&b, c) {
                Err(Stop::Error(e)) => return Err(e),
                Err(Stop::Why(w)) if w.what == What::Limit => return Err(limit(format!("\"{}\" uses this. {}", c.name, w.text))),
                _ => {}
            }
        }
    }
    Ok(())
}
/// Something came back as it was, and may close a circle now. If what it needs is gone, that is fine: its cells say so.
pub fn no_circle(h: &Here, database: Id<Database>) -> Result<()> {
    let q = h.tx.runtime();
    let around = Around::new(&q, h.home);
    let maker = Maker::new(&around);
    for d in crate::links::linked(h, database)?.into_iter().chain([database]).collect::<BTreeSet<_>>() {
        let Some(b) = around.base(d)? else { continue };
        for c in b.columns.iter().filter(|c| c.at == At::Calc) {
            match maker.check(&b, c) {
                Err(Stop::Error(e)) => return Err(e),
                Err(Stop::Why(w)) if w.what == What::Circle => return Err(Error::new("folio.circle", w.text)),
                _ => {}
            }
        }
    }
    Ok(())
}

/// Views, formulas and rollups that use one of these columns. What is not in `t` has its database behind it.
pub fn used_by(h: &Here, t: &Table, columns: &[(Id<Database>, Id<Column>)]) -> Result<Vec<String>> {
    let q = h.tx.runtime();
    let (mut all, mut seen) = (vec![], BTreeSet::new());
    let around: BTreeSet<_> = columns.iter().map(|c| c.0).collect();
    let mut databases: Vec<_> = [t.id].into_iter().chain(around.iter().copied()).collect();
    for d in around {
        databases.extend(h.any_table(d)?.linked());
    }
    for d in databases {
        if !seen.insert(d) {
            continue;
        }
        let Ok(o) = h.table(d) else { continue };
        let name = |n: String| Ok::<_, Error>(if d == t.id { n } else { format!("{n} ({})", o.shown_name(h)?) });
        for v in o.views(&q)?.into_iter().filter(|v| columns.iter().any(|c| folio_core::view::uses(v, c.1))) {
            all.push(name(v.name)?);
        }
        for c in o.columns.iter().filter(|c| !columns.iter().any(|x| x.1 == c.id)) {
            if needs(&c.kind).iter().any(|n| columns.iter().any(|c| c.1 == *n)) {
                all.push(name(c.name.clone())?);
            }
        }
    }
    Ok(all)
}

/// Members, for sorting by people, and for formulas with their names. They are not in the file of the workspace.
#[derive(Debug, Clone, Default)]
pub struct People {
    /// The ids, sorted by name.
    pub order: String,
    pub names: String,
}
/// Only asked if they are needed, as it takes a transaction.
pub async fn people(cx: &Cx, database: Id<Database>, sorted: Vec<Id<Column>>) -> Result<People> {
    let home = home_of(space(cx)?);
    let wanted = cx.read(move |q| {
        let t = Table::in_space(q, home, database)?;
        let is = |k: &ColumnKind| matches!(k, ColumnKind::People | ColumnKind::CreatedBy | ColumnKind::EditedBy);
        Ok::<_, Error>(sorted.iter().any(|c| t.column(*c).is_ok_and(|c| is(&c.kind))) || t.is_calculated() && needs_people(&t.query(q, home, "")?))
    });
    if wanted.await? { run(cx, members).await } else { Ok(People::default()) }
}
pub fn members(h: &Here) -> Result<People> {
    let mut all: Vec<_> = h.tx.members()?.into_iter().map(|m| (folio_core::text::key(&m.name), m.user.to_string(), m.name)).collect();
    all.sort();
    let names: Vec<_> = all.iter().map(|m| (m.1.clone(), m.2.clone())).collect();
    Ok(People { order: all.into_iter().map(|m| m.1).collect(), names: query::people(&names) })
}

/// Runs what may have rollups in it.
pub fn ask(q: &impl Reads, s: &Statement) -> Result<Vec<Vec<twodb_sdk::Value>>> {
    let began = now();
    q.read(&s.sql, &s.values).map_err(|e| {
        if now() - began < LONGEST { e } else { Error::new("folio.slow", "This takes too long. Use fewer rollups, or show fewer rows with a filter.") }
    })
}

/// Who looks at it, and when.
#[derive(Clone)]
pub struct Eye {
    pub home: Id<HomeRow>,
    pub today: Today,
    pub me: UserId,
    pub people: People,
}
/// The calculated cells of these rows.
pub fn fill_in(q: &impl Reads, t: &Table, columns: &[query::Column], eye: &Eye, rows: &mut [RowInfo]) -> Result<()> {
    let columns: Vec<_> = columns.iter().filter(|c| c.at == At::Calc).cloned().collect();
    if columns.is_empty() || rows.is_empty() {
        return Ok(());
    }
    let (mut parts, mut size) = (vec![0], 0);
    for (i, c) in columns.iter().enumerate() {
        let own = c.calc.as_ref().and_then(|c| c.sql.as_ref().ok()).map_or(0, String::len);
        if size + own > TOGETHER {
            parts.push(i);
            size = 0;
        }
        size += own;
    }
    let mut found: BTreeMap<Id<Page>, Vec<_>> = BTreeMap::new();
    for (i, from) in parts.iter().enumerate() {
        let some = &columns[*from..parts.get(i + 1).copied().unwrap_or(columns.len())];
        let mut sql = Sql::new(some, eye.today, eye.me);
        sql.people = eye.people.names.clone();
        let ids: Vec<_> = rows.iter().map(|r| sql.bind(text(r.id))).collect();
        let s = sql.finish(&format!("SELECT r.id{} FROM {} r WHERE r.id IN ({})", query::cells_sql(some), t.name(), ids.join(", ")))?;
        for row in ask(q, &s)? {
            let mut v = Values::of(row);
            found.entry(v.next()?).or_default().extend(query::cells(some, v.rest())?);
        }
    }
    for r in rows {
        r.cells.extend(found.remove(&r.id).into_iter().flatten().map(|(c, is)| (c, is.cell())));
    }
    Ok(())
}

/// The day in UTC, if the caller does not say where the user is.
pub fn day(today: Option<&str>) -> Result<Today> {
    match today {
        Some(t) => Today::new(t),
        None => Today::new(&folio_core::day::show_time(now())[..10]),
    }
}
/// The same for rows that a transaction has given. If the database is gone by now, they stay as they are.
pub async fn complete(cx: &Cx, database: Id<Database>, today: Today, mut rows: Vec<RowInfo>) -> Result<Vec<RowInfo>> {
    let (home, me, sent) = (home_of(space(cx)?), cx.user()?, rows.clone());
    let done = async {
        if rows.is_empty() || !cx.read(move |q| Table::in_space(q, home, database).map(|t| t.is_calculated())).await? {
            return Ok::<_, Error>(rows);
        }
        let eye = Eye { home, today, me, people: people(cx, database, vec![]).await? };
        cx.read(move |q| {
            let t = Table::in_space(q, home, database)?;
            fill_in(q, &t, &t.query(q, home, "")?, &eye, &mut rows)?;
            Ok(rows)
        })
        .await
    };
    match done.await {
        Err(e) if e.code == "folio.not_found" => Ok(sent),
        r => r,
    }
}
/// The properties of a page.
pub async fn complete_page(cx: &Cx, today: Today, mut text: PageText) -> Result<PageText> {
    if let (Some(row), Some(database), true) = (&text.row, text.page.database, text.columns.iter().any(|c| cell::is_calculated(&c.settings))) {
        text.row = complete(cx, database, today, vec![row.clone()]).await?.pop();
    }
    Ok(text)
}

/// Rows that are shown as an example.
const EXAMPLES: usize = 3;
/// Whether a formula can be saved, and its results for the first rows. Nothing is changed.
pub async fn check_formula(cx: Cx, r: folio_api::CheckFormula) -> Result<FormulaCheck> {
    has_table(&cx, r.database).await?;
    let (home, me, today) = (home_of(space(&cx)?), cx.user()?, Today::new(&r.today)?);
    let mut eye = Eye { home, today, me, people: People::default() };
    let ask = r.clone();
    let (check, people) = cx.read(move |q| formula_now(q, &ask, &eye)).await?;
    if !people {
        return Ok(check);
    }
    // The second time with the names.
    eye = Eye { home, today, me, people: run(&cx, members).await? };
    Ok(cx.read(move |q| formula_now(q, &r, &eye)).await?.0)
}
fn formula_now(q: &impl Reads, r: &folio_api::CheckFormula, eye: &Eye) -> Result<(FormulaCheck, bool)> {
    let mut t = Table::in_space(q, eye.home, r.database)?;
    let kind = ColumnKind::Formula { text: r.text.clone() };
    let id = match r.column {
        Some(id) => {
            if t.column(id)?.is_title() {
                return Err(not_found());
            }
            t = with(&t, id, &kind);
            id
        }
        None => {
            let c = Col { id: Id::new(), name: "This".into(), kind, at: At::Calc, ..t.title()?.clone() };
            t.columns.push(c);
            t.columns[t.columns.len() - 1].id
        }
    };
    let around = Around::new(q, eye.home);
    let b = Rc::new(base(&t));
    // Also for others that use it, or a circle over another database would not be seen.
    around.known.borrow_mut().insert(t.id, Some(b.clone()));
    let bad = |text: String, at: usize| FormulaCheck { gives: None, problem: Some(text), at: Some(formula::place(&r.text, at)), examples: vec![] };
    let Some(c) = b.columns.iter().find(|c| c.id == id) else { return Err(not_found()) };
    let maker = Maker::new(&around);
    let gives = match maker.check(&b, c) {
        Ok(g) => g,
        Err(Stop::Why(w)) => return Ok((bad(w.text, w.at), false)),
        Err(Stop::Error(e)) => return Err(e),
    };
    let calc = maker.all(&Base { columns: vec![c.clone()], ..(*b).clone() })?.remove(&id).ok_or_else(not_found)?;
    let columns = [query::Column { id, kind: gives.like(), at: At::Calc, order: String::new(), calc: Some(calc) }];
    let first = q.read(&format!("SELECT r.id FROM {} r WHERE {SHOWN} ORDER BY r.place, r.id LIMIT {EXAMPLES}", t.name()), &[])?;
    let mut rows = vec![];
    for row in first {
        rows.push(RowInfo { id: Values::of(row).next()?, cells: BTreeMap::new(), text: false, picture: None, icon: String::new(), place: String::new() });
    }
    fill_in(q, &t, &columns, eye, &mut rows)?;
    let examples = rows.into_iter().map(|mut r| r.cells.remove(&id)).collect();
    Ok((FormulaCheck { gives: Some(gives.name().into()), problem: None, at: None, examples }, eye.people.names.is_empty() && needs_people(&columns)))
}

/// Tells conditions of relations which of the rows that they name are there.
pub fn name_rows(q: &impl Reads, columns: &mut [query::Column], filter: Option<&folio_api::Filter>) -> Result<()> {
    let mut named = BTreeMap::new();
    if let Some(f) = filter {
        rows_in(f, &mut named);
    }
    for c in columns {
        let (At::Links(l), Some(ids)) = (c.at, named.remove(&c.id)) else { continue };
        if l.table == 0 {
            continue;
        }
        for some in ids.into_iter().collect::<Vec<_>>().chunks(1_000) {
            for row in q.read(&format!("SELECT id FROM {} WHERE id IN ({})", query::table(l.table), marks(1, some.len())), &some.iter().map(text).collect::<Vec<_>>())? {
                c.order.push_str(&Values::of(row).next::<String>()?);
            }
        }
    }
    Ok(())
}
/// Texts in conditions, for each column.
pub fn rows_in(f: &folio_api::Filter, out: &mut BTreeMap<Id<Column>, BTreeSet<String>>) {
    use folio_api::{Cell, Filter, FilterValue};
    match f {
        Filter::All(all) | Filter::Any(all) => all.iter().for_each(|f| rows_in(f, out)),
        Filter::One { column, value: Some(FilterValue::Fixed(v)), .. } => match v {
            Cell::Text(id) => drop(out.entry(*column).or_default().insert(id.clone())),
            Cell::Many(ids) => out.entry(*column).or_default().extend(ids.iter().cloned()),
            _ => {}
        },
        _ => {}
    }
}
