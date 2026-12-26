//! Own SQL: one `SELECT` over the databases of the space.
//!
//! The framework runs it, on a connection of its own that can only read, and with all locks. Here is what the user sees: a view for each
//! database, and one for each column that can have several values. **Only tables of this space are given to it,** and none that has
//! something of others: names of choices and people are in tables that exist only for this query.
use crate::{Cx, Folio, calc::{self, Around}, here::*, table::*, tables::HomeRow};
use folio_api::{Cell, Column, Database, RunSql, SqlResult};
use folio_core::{day::{self, Today}, functions::TOO_LARGE, limit, make::{Base, Bases, Maker}, now, own::{self, Asked, CHOICES, Given, VALUES, View, forbidden}, query::LONGEST};
use std::{cell::{Cell as Flag, RefCell}, collections::{BTreeMap, BTreeSet}, rc::Rc};
use twodb_sdk::{ForeignLimits, ForeignReply, ForeignSql, NamedRows, Value, prelude::*};

/// Databases that are listed when one does not exist.
const LISTED: usize = 20;

pub fn register(r: &mut Registrar<Folio>) {
    r.method(run_sql);
}

async fn run_sql(cx: Cx, r: RunSql) -> Result<SqlResult> {
    if std::env::var("TWODB_FOLIO_SQL").is_ok_and(|v| v.eq_ignore_ascii_case("off")) {
        return Err(forbidden("Own SQL is switched off on this server."));
    }
    let today = Today::new(&r.today)?;
    if r.sql.len() > ForeignLimits::default().sql {
        return Err(limit("This query is too long."));
    }
    let asked = Asked::of(&r.sql)?;
    all_pages_is_there(&cx).await?;
    let mut again = true;
    loop {
        let made = make(&cx, &asked, today).await?;
        let query = ForeignSql { sql: r.sql.clone(), params: vec![("today".into(), Value::Text(day::show(today.day)))], tables: made.tables, views: made.views, rows: made.rows, limits: ForeignLimits::default() };
        match cx.foreign_sql(query).await {
            Ok(reply) => return result(reply),
            // Somebody changed the structure between reading it and running the query.
            Err(e) if e.code == "internal" && again => again = false,
            Err(e) => return Err(explain(e, &made.names, &made.missing)),
        }
    }
}

/// A space that nobody has opened yet has nothing, and an older one no table for "All pages".
async fn all_pages_is_there(cx: &Cx) -> Result<()> {
    let id = all_pages(space(cx)?);
    let there = cx.read(move |q| q.query("SELECT 1 FROM folio__database WHERE id = ?1 AND number IS NOT NULL", &[text(id)])).await?;
    if there.is_empty() { run(cx, |h| h.open()).await } else { Ok(()) }
}

/// What the framework gets besides the query.
#[derive(Default)]
struct Made {
    tables: Vec<i64>,
    views: Vec<(String, String)>,
    rows: Vec<NamedRows>,
    /// Of all databases, for telling what there is.
    names: Vec<String>,
    /// Columns without values, and why.
    missing: Vec<(String, String)>,
}
async fn make(cx: &Cx, asked: &Asked, today: Today) -> Result<Made> {
    let home = home_of(space(cx)?);
    let (first, later) = (asked.clone(), asked.clone());
    // The names of people cost a transaction, and are rarely needed.
    if let Some(made) = cx.read(move |q| views(q, home, &first, today, None)).await? {
        return Ok(made);
    }
    let people = run(cx, calc::members).await?.names;
    cx.read(move |q| views(q, home, &later, today, Some(&people))).await?.ok_or_else(|| Error::internal("the names of people were not enough"))
}

/// Finds what formulas need, with the names of choices in a table of this query.
struct Own<'a, Q> {
    q: &'a Q,
    around: Around<'a, Q>,
    ranges: RefCell<BTreeMap<Id<Column>, (usize, usize)>>,
    choices: RefCell<Vec<Vec<Value>>>,
    failed: RefCell<Option<Error>>,
}
impl<Q: Reads> Bases for Own<'_, Q> {
    fn base(&self, id: Id<Database>) -> Result<Option<Rc<Base>>> {
        self.around.base(id)
    }
    /// Only asked for columns of a [`Base`], so of this space.
    fn choices(&self, column: Id<Column>) -> Option<(usize, usize)> {
        if let Some(r) = self.ranges.borrow().get(&column) {
            return Some(*r);
        }
        let sql = "SELECT c.id, c.name FROM folio__choice c JOIN folio__column k ON k.id = c.column_id AND k.list = c.list WHERE c.column_id = ?1 ORDER BY c.place, c.id";
        let mut all = self.choices.borrow_mut();
        let from = all.len() + 1;
        match self.q.read(sql, &[text(column)]) {
            Ok(some) => all.extend(some),
            Err(e) => drop(self.failed.borrow_mut().replace(e)),
        }
        self.ranges.borrow_mut().insert(column, (from, all.len()));
        Some((from, all.len()))
    }
    fn is_own_sql(&self) -> bool {
        true
    }
}

/// Makes only what the query names. None if it needs the names of people and they are not there.
fn views(q: &impl Reads, home: Id<HomeRow>, asked: &Asked, today: Today, people: Option<&str>) -> Result<Option<Made>> {
    let sql = "SELECT d.id, d.sql_name, p.trashed_with IS NULL AND p.copying IS NULL AND d.number IS NOT NULL FROM folio__database d JOIN folio__page p ON p.id = d.page_id WHERE p.home_id = ?1 ORDER BY d.sql_name";
    // One in the trash keeps its name, so a query does not suddenly mean something else.
    let (mut made, mut taken, mut databases) = (Made::default(), BTreeSet::new(), vec![]);
    for row in q.read(sql, &[text(home)])? {
        let mut v = Values::of(row);
        let (id, name, there) = (v.next::<Id<Database>>()?, v.next::<String>()?, v.next::<bool>()?);
        if there {
            made.names.push(name.clone());
            databases.push((id, name.clone()));
        }
        taken.insert(name);
    }
    let own = Own { q, around: Around::new(q, home), ranges: RefCell::default(), choices: RefCell::default(), failed: RefCell::default() };
    let (maker, mut given, no_people) = (Maker::new(&own), Given::default(), Flag::new(false));
    let now = now();
    let fill = |mark: &str| Some(match mark {
        "t" => Value::Text(day::show(today.day)),
        "z" => Value::Text(today.zone.name().into()),
        "n" => Value::Integer(now),
        "d" => Value::Integer(now + LONGEST),
        "p" => {
            no_people.set(people.is_none());
            Value::Text(people.unwrap_or_default().into())
        }
        _ => return None,
    });
    let mut all: Vec<View> = vec![];
    let mut known = taken.clone();
    for (id, name) in &databases {
        let named = asked.names(name);
        if !named && !asked.any_like(&format!("{}_", name.trim_end_matches('_'))) {
            continue;
        }
        let t = Table::in_space(q, home, *id)?;
        let (base, names) = (calc::base(&t), t.columns.iter().map(|c| c.sql_name.clone()).collect::<Vec<_>>());
        if named {
            known.extend(names.iter().cloned());
            all.push(own::rows(asked, name, &base, &names, &maker, &mut given, &fill)?);
        }
        for (c, column) in base.columns.iter().zip(&names).filter(|(c, _)| own::has_pairs(c)) {
            let pairs = own::pairs_name(name, column, &taken);
            taken.insert(pairs.clone());
            known.insert(pairs.clone());
            if asked.names(&pairs) {
                all.push(own::pairs(&pairs, &base, c, &maker, &mut given, &fill)?);
            }
        }
        if no_people.get() {
            return Ok(None);
        }
    }
    asked.no_functions(&known)?;
    if let Some(e) = own.failed.take() {
        return Err(e);
    }
    let mut tables = BTreeSet::new();
    for v in all {
        tables.extend(twodb_contract::sql_words(&v.sql).filter_map(|w| w.strip_prefix("folio__t_")?.parse::<i64>().ok()));
        made.missing.extend(v.missing);
        made.views.push((v.name, v.sql));
    }
    made.tables = tables.into_iter().collect();
    let named = |name: &str, columns: &[&str], rows| NamedRows { name: name.into(), columns: columns.iter().map(|c| c.to_string()).collect(), rows };
    made.rows = vec![named(VALUES, &["value"], given.rows()), named(CHOICES, &["id", "name"], own.choices.take())];
    Ok(Some(made))
}

fn result(r: ForeignReply) -> Result<SqlResult> {
    let cell = |v| Some(match v {
        Value::Null => return None,
        Value::Text(t) => Cell::Text(t),
        // More than this is not exact in JavaScript.
        Value::Integer(n) if n.unsigned_abs() > 1 << 53 => Cell::Text(n.to_string()),
        Value::Integer(n) => Cell::Number(n as f64),
        Value::Real(n) if n.abs() < TOO_LARGE => Cell::Number(n),
        Value::Real(_) => Cell::Problem("This number is too large.".into()),
        Value::Blob(b) => Cell::Problem(own::why(&b).unwrap_or("This is no text and no number.".into())),
    });
    Ok(SqlResult { columns: r.columns, rows: r.rows.into_iter().map(|r| r.into_iter().map(cell).collect()).collect(), more: r.more })
}

/// In the words of the user, who knows nothing of what is behind the views.
fn explain(e: Error, names: &[String], missing: &[(String, String)]) -> Error {
    let code = match &*e.code {
        "sql.mistake" => "folio.sql",
        "sql.forbidden" => "folio.sql_forbidden",
        "sql.too_slow" => "folio.sql_slow",
        "sql.too_large" => "folio.limit",
        "sql.busy" => "folio.busy",
        _ => return e,
    };
    // `t.price` or `main.tasks`.
    let last = |t: &str| t.rsplit('.').next().unwrap_or_default().trim_matches('"').to_string();
    let message = if let Some(t) = e.message.strip_prefix("no such table: ") {
        let more = if names.len() > LISTED { ", .." } else { "" };
        format!("There is no database \"{}\" in this space. There are: {}{more}.", last(t), names[..names.len().min(LISTED)].join(", "))
    } else if let Some((name, why)) = e.message.strip_prefix("no such column: ").map(last).and_then(|c| missing.iter().find(|m| m.0.eq_ignore_ascii_case(&c))) {
        format!("The column \"{name}\" has no values. {why}")
    } else if e.message.contains("folio_in_time") {
        return Error::new("folio.sql_slow", "The query takes too long.");
    } else if e.message.contains("folio__") || e.message.contains("folio_") && e.message.contains(": ") && !names.iter().any(|n| n.starts_with("folio_")) {
        "A value in this query cannot be calculated.".to_string()
    } else {
        e.message.to_string()
    };
    Error { code: code.into(), message: message.into(), ..e }
}
