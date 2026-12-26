//! The SQL for filters, sorting, pages, groups and totals. **Nothing that a user wrote becomes part of it:** names are numbers, and values
//! are bound. Until [`Sql::finish`] there are marks for them, as in [`make`].
//!
//! `r` is a row of the database. An empty cell is NULL, or there is no pair of it.
use crate::{cell::{self, Is}, day::{self, PERIODS, Today}, functions::TOO_LARGE, invalid, limit, make::{self, Calc}, not_found, text};
use folio_api::{Cell, ColumnKind as K, Filter, FilterValue, Group, ShownColumn, Sort};
use std::collections::{BTreeMap, BTreeSet};
use twodb_contract::{Value, prelude::*};

const CONDITIONS: usize = 100;
const DEEPEST: usize = 4;
const SORTS: usize = 5;
/// More groups than this are of no use to anybody, e.g. of all titles.
pub const GROUPS: usize = 1_000;
const CURSOR: usize = 1_000_000;
/// The length of an id as text.
const ID: usize = 26;
/// SQLite takes no statement over 1,000,000.
const BYTES: usize = 900_000;
/// And 32,766 values.
const VALUES: usize = 30_000;
/// Lists that take longer than this are given up, in milliseconds.
pub const LONGEST: i64 = 10_000;

/// Where the values of a column are.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum At {
    /// `c_<number>`
    Number(i64),
    Fixed(&'static str),
    /// `folio__t_<number>(row, value)`
    Pairs(i64),
    Links(Links),
    /// Calculated, see [`Calc`].
    Calc,
}
/// The rows that a relation links to. Both sides of it have the same table of pairs, `folio__t_<number>(row, other)`, so they are always
/// equal.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Links {
    pub pairs: i64,
    /// Whether the rows of this database are in `row`, and not in `other`.
    pub first: bool,
    /// The number of the other database, and of its title.
    pub table: i64,
    pub title: i64,
    /// Not if the other database is in the trash.
    pub there: bool,
}
impl Links {
    /// The side of a column: that with the smaller id has its rows in `row`.
    pub fn is_first(id: Id<folio_api::Column>, other: Id<folio_api::Column>) -> bool {
        id < other
    }
    /// The name of the column with the ids of this database, and of the other one.
    pub fn mine(&self) -> &'static str {
        if self.first { "row" } else { "other" }
    }
    pub fn theirs(&self) -> &'static str {
        if self.first { "other" } else { "row" }
    }
    /// Tables and conditions for the rows `q` that are linked with `row`, by the pairs `p`. Those in the trash and templates are not shown,
    /// but keep their links. `CROSS` keeps SQLite from beginning with all rows of the other database.
    pub fn to(&self, p: &str, q: &str, row: &str) -> (String, String) {
        let pairs = table(self.pairs);
        if !self.there {
            return (format!("{pairs} {p} CROSS JOIN (SELECT '' AS id, '' AS place, NULL AS c_{}) {q}", self.title), "0".into());
        }
        let conditions = format!("{p}.{} = {row}.id AND {q}.id = {p}.{} AND +{q}.trashed_at IS NULL AND {q}.template = 0 AND {q}.copying = 0", self.mine(), self.theirs());
        (format!("{pairs} {p} CROSS JOIN {} {q}", table(self.table)), conditions)
    }
    /// SQL that is 1 if `row` is linked with any.
    pub fn any(&self, row: &str) -> String {
        let (tables, conditions) = self.to("p", "q", row);
        format!("EXISTS(SELECT 1 FROM {tables} WHERE {conditions})")
    }
}
/// A column that a query can use.
#[derive(Debug, Clone)]
pub struct Column {
    pub id: Id<folio_api::Column>,
    /// If it is calculated, that of a column which looks the same.
    pub kind: K,
    pub at: At,
    /// The ids of its choices in their order, one after the other. For people, those of all members sorted by name. For a relation, those of
    /// the rows that conditions may name.
    pub order: String,
    pub calc: Option<Calc>,
}
pub fn table(number: i64) -> String {
    format!("folio__t_{number}")
}

impl Column {
    /// The value, or the id if there can be several. Then `p` is one of the pairs.
    fn value(&self) -> String {
        match self.at {
            At::Number(n) => format!("r.c_{n}"),
            At::Fixed(name) => format!("r.{name}"),
            At::Pairs(_) => "p.value".into(),
            At::Links(l) => make::titles(&l, "r"),
            At::Calc => self.calc.as_ref().and_then(|c| c.sql.clone().ok()).unwrap_or("NULL".into()),
        }
    }
    /// Not if it is calculated and has a problem.
    fn works(&self) -> Result<()> {
        match &self.calc {
            Some(Calc { sql: Err(why), .. }) => Err(invalid(format!("This column has no values. {why}"))),
            _ => Ok(()),
        }
    }
    /// Several in a cell, which are counted in a statement of their own.
    pub fn is_apart(&self) -> bool {
        matches!(self.at, At::Pairs(_) | At::Links(_))
    }
    fn is_text(&self) -> bool {
        matches!(self.kind, K::Title | K::Text | K::Link)
    }
    fn is_day(&self) -> bool {
        self.kind.is_day()
    }
    fn has_ids(&self) -> bool {
        self.has_choices() || self.has_people() || self.is_relation()
    }
    fn is_relation(&self) -> bool {
        matches!(self.at, At::Links(_))
    }
    fn has_choices(&self) -> bool {
        matches!(self.kind, K::Choice | K::Choices)
    }
    fn has_people(&self) -> bool {
        matches!(self.kind, K::People | K::CreatedBy | K::EditedBy)
    }
    fn knows(&self, id: &str) -> bool {
        self.order.as_bytes().chunks(ID).any(|c| c == id.as_bytes())
    }
    /// The ids in `order`.
    fn ordered(&self) -> impl Iterator<Item = &str> {
        (0..self.order.len() / ID).map(|i| &self.order[i * ID..(i + 1) * ID])
    }
    /// SQL that is 1 if the cell has a value, else 0.
    pub fn filled(&self) -> String {
        match (self.at, &self.kind) {
            (At::Pairs(t), _) => format!("EXISTS(SELECT 1 FROM {} p WHERE p.row = r.id)", table(t)),
            (At::Links(l), _) => l.any("r"),
            // Also 0, which would come from an older version.
            (_, K::Checkbox) => format!("coalesce({} <> 0, 0)", self.value()),
            _ => format!("({} IS NOT NULL)", self.value()),
        }
    }
}
trait IsDay {
    fn is_day(&self) -> bool;
}
impl IsDay for K {
    fn is_day(&self) -> bool {
        matches!(self, K::Day | K::Time | K::CreatedAt | K::EditedAt)
    }
}

/// Names of members for calculations: a line for each with the id, a space, and the name, sorted by name.
pub fn people(all: &[(String, String)]) -> String {
    all.iter().map(|(id, name)| format!("{id} {}\n", crate::line(name))).collect()
}
/// SQL as SQLite takes it, with exactly the values that it has.
#[derive(Debug, Clone)]
pub struct Statement {
    pub sql: String,
    pub values: Vec<Value>,
}

/// What the parts of a statement have in common: its values, and who asks when.
pub struct Sql<'a> {
    pub columns: &'a [Column],
    values: Vec<Value>,
    pub today: Today,
    pub me: UserId,
    /// See [`people`]. Only needed if a calculated column [says so](needs_people).
    pub people: String,
    now: i64,
}
/// Whether a calculated column shows names of people.
pub fn needs_people(columns: &[Column]) -> bool {
    columns.iter().any(|c| matches!(&c.calc, Some(Calc { sql: Ok(sql), .. }) if sql.contains(make::PEOPLE)))
}
impl<'a> Sql<'a> {
    pub fn new(columns: &'a [Column], today: Today, me: UserId) -> Self {
        Sql { columns, values: vec![], today, me, people: String::new(), now: crate::now() }
    }
    pub fn bind(&mut self, v: Value) -> String {
        self.values.push(v);
        format!("\u{1}b{};", self.values.len() - 1)
    }
    /// Numbers the values in the order in which they stand there.
    pub fn finish(&self, sql: &str) -> Result<Statement> {
        let pool = self.columns.iter().find_map(|c| c.calc.as_ref()).map(|c| c.pool.clone()).unwrap_or_default();
        let wrong = |mark: &str| Error::internal(format!("there is no value for the mark {mark}"));
        let (mut known, mut values, mut parts) = (BTreeMap::new(), vec![], sql.split('\u{1}'));
        let mut out = parts.next().unwrap_or_default().to_string();
        for part in parts {
            let (mark, rest) = part.split_once(';').ok_or_else(|| wrong(part))?;
            let n = match known.get(mark) {
                Some(n) => *n,
                None => {
                    values.push(match mark {
                        "t" => Value::Text(day::show(self.today.day)),
                        "z" => Value::Text(self.today.zone.name().into()),
                        "n" => Value::Integer(self.now),
                        "d" => Value::Integer(self.now + LONGEST),
                        "p" => Value::Text(self.people.clone()),
                        _ => {
                            let (from, n) = mark.strip_prefix('b').map_or((&*pool, mark), |n| (&self.values, n));
                            n.parse().ok().and_then(|n: usize| from.get(n)).cloned().ok_or_else(|| wrong(mark))?
                        }
                    });
                    known.insert(mark, values.len());
                    values.len()
                }
            };
            out.push_str(&format!("?{n}"));
            out.push_str(rest);
        }
        if out.len() > BYTES || values.len() > VALUES { Err(limit("These formulas are too large together. Use fewer of them at once for filters, sorting and totals.")) } else { Ok(Statement { sql: out, values }) }
    }
    fn text(&mut self, t: impl Into<String>) -> String {
        self.bind(Value::Text(t.into()))
    }
    pub fn column(&self, id: Id<folio_api::Column>) -> Result<&'a Column> {
        self.columns.iter().find(|c| c.id == id).ok_or_else(not_found)
    }

    //== Filters
    pub fn filter(&mut self, f: &Filter) -> Result<String> {
        let mut count = 0;
        self.part(f, 0, &mut count)
    }
    fn part(&mut self, f: &Filter, depth: usize, count: &mut usize) -> Result<String> {
        *count += 1;
        if depth > DEEPEST || *count > CONDITIONS {
            return Err(limit(format!("A filter has at most {CONDITIONS} conditions.")));
        }
        let (all, word) = match f {
            Filter::All(all) => (all, " AND "),
            Filter::Any(all) => (all, " OR "),
            Filter::One { column, how, value } => return self.one(self.column(*column)?, how, value.as_ref()),
        };
        let all = all.iter().map(|f| self.part(f, depth + 1, count)).collect::<Result<Vec<_>>>()?;
        // A group without conditions is one that somebody has just started.
        Ok(if all.is_empty() { "1".into() } else { format!("({})", all.join(word)) })
    }

    /// Always 0 or 1, never NULL. "Not" also has the rows with an empty cell.
    fn one(&mut self, c: &Column, how: &str, value: Option<&FilterValue>) -> Result<String> {
        c.works()?;
        match how {
            "empty" => return Ok(format!("(NOT {})", c.filled())),
            "not_empty" => return Ok(c.filled()),
            "is_not" => return Ok(format!("(NOT {})", self.one(c, "is", value)?)),
            "contains_not" => return Ok(format!("(NOT {})", self.one(c, "contains", value)?)),
            "none_of" => return Ok(format!("(NOT {})", self.one(c, "any_of", value)?)),
            _ => {}
        }
        let wrong = || invalid(format!("The condition \"{}\" does not fit this column, or its value is missing.", how.chars().take(20).collect::<String>()));
        let value = value.ok_or_else(wrong)?;
        let x = c.value();
        if c.has_ids() {
            return self.ids(c, how, value).and_then(|sql| sql.ok_or_else(wrong));
        }
        if c.is_day() {
            return self.days(c, how, value)?.ok_or_else(wrong);
        }
        let FilterValue::Fixed(value) = value else { return Err(wrong()) };
        let sql = match (&c.kind, how, value) {
            (_, "is" | "contains" | "starts_with", Cell::Text(t)) if c.is_text() => {
                let t = text::key(t);
                if t.is_empty() {
                    return Err(wrong());
                }
                let t = self.text(t);
                match how {
                    "is" => format!("folio_key({x}) = {t}"),
                    "contains" => format!("instr(folio_key({x}), {t}) > 0"),
                    _ => format!("substr(folio_key({x}), 1, length({t})) = {t}"),
                }
            }
            (K::Number { .. }, _, Cell::Number(n)) => {
                let sign = comparison(how).ok_or_else(wrong)?;
                let n = self.bind(Value::Real(cell::number(*n).ok_or_else(wrong)?));
                format!("{x} {sign} {n}")
            }
            (K::Checkbox, "is", Cell::Yes(yes)) => return Ok(if *yes { c.filled() } else { format!("(NOT {})", c.filled()) }),
            _ => return Err(wrong()),
        };
        Ok(format!("coalesce({sql}, 0)"))
    }
    /// Choices and people: `contains` and `any_of` one of these, `all_of` all of these, `is` exactly these.
    fn ids(&mut self, c: &Column, how: &str, value: &FilterValue) -> Result<Option<String>> {
        let ids: BTreeSet<String> = match value {
            FilterValue::Fixed(Cell::Text(id)) => [id.clone()].into(),
            FilterValue::Fixed(Cell::Many(ids)) => ids.iter().cloned().collect(),
            FilterValue::Me if c.has_people() => [self.me.to_string()].into(),
            _ => return Ok(None),
        };
        let ids = ids.iter().map(|i| i.parse::<Id<()>>().map(|i| i.to_string()).map_err(|_| invalid("This is no id."))).collect::<Result<BTreeSet<_>>>()?;
        if ids.len() > CONDITIONS || ids.is_empty() {
            return Ok(None);
        }
        // Choices belong to one column. People are the same in all spaces, and one who has left may still be in a cell.
        if (c.has_choices() || c.is_relation()) && !ids.iter().all(|i| c.knows(i)) {
            return Err(not_found());
        }
        let count = ids.len();
        if !c.is_apart() && count > 1 && matches!(how, "all_of" | "is") {
            // One value is never two.
            return Ok(Some("0".into()));
        }
        let marks = ids.into_iter().map(|i| self.text(i)).collect::<Vec<_>>().join(", ");
        Ok(Some(match (c.at, how) {
            (At::Pairs(t), "contains" | "any_of") => format!("EXISTS(SELECT 1 FROM {} p WHERE p.row = r.id AND p.value IN ({marks}))", table(t)),
            (At::Pairs(t), "all_of") => format!("((SELECT count(*) FROM {} p WHERE p.row = r.id AND p.value IN ({marks})) = {count})", table(t)),
            (At::Pairs(t), "is") => format!("((SELECT sum(CASE WHEN p.value IN ({marks}) THEN 1 ELSE 1000000 END) FROM {} p WHERE p.row = r.id) IS {count})", table(t)),
            (At::Links(l), "contains" | "any_of" | "all_of" | "is") => {
                let ((tables, conditions), theirs) = (l.to("p", "q", "r"), l.theirs());
                let named = format!("p.{theirs} IN ({marks})");
                match how {
                    "all_of" => format!("((SELECT count(*) FROM {tables} WHERE {conditions} AND {named}) = {count})"),
                    "is" => format!("((SELECT sum(CASE WHEN {named} THEN 1 ELSE 1000000 END) FROM {tables} WHERE {conditions}) IS {count})"),
                    _ => format!("EXISTS(SELECT 1 FROM {tables} WHERE {conditions} AND {named})"),
                }
            }
            (At::Pairs(_), _) => return Ok(None),
            (_, "contains" | "any_of" | "all_of" | "is") => format!("coalesce({} IN ({marks}), 0)", c.value()),
            _ => return Ok(None),
        }))
    }
    /// For a time, a day means all of this day where the user is.
    fn days(&mut self, c: &Column, how: &str, value: &FilterValue) -> Result<Option<String>> {
        let x = c.value();
        let Some(sign) = comparison(how) else { return Ok(None) };
        let d = match value {
            FilterValue::FromToday(n) => self.today.plus(*n),
            FilterValue::Fixed(Cell::Text(t)) => day::parse(t).ok_or_else(|| invalid("A day is written like 2026-12-31."))?,
            FilterValue::Fixed(Cell::Time(t)) if !matches!(c.kind, K::Day) => {
                let t = self.bind(Value::Integer(*t));
                return Ok(Some(format!("coalesce({x} {sign} {t}, 0)")));
            }
            _ => return Ok(None),
        };
        if matches!(c.kind, K::Day) {
            let d = self.text(day::show(d));
            return Ok(Some(format!("coalesce({x} {sign} {d}, 0)")));
        }
        let mut at = |d| self.bind(Value::Integer(day::start(d, self.today.zone)));
        let next = d + chrono::Days::new(1);
        Ok(Some(match how {
            "less" => format!("coalesce({x} < {}, 0)", at(d)),
            "from" => format!("coalesce({x} >= {}, 0)", at(d)),
            "more" => format!("coalesce({x} >= {}, 0)", at(next)),
            "to" => format!("coalesce({x} < {}, 0)", at(next)),
            _ => format!("coalesce({x} >= {} AND {x} < {}, 0)", at(d), at(next)),
        }))
    }
    /// All words that somebody typed are in the title.
    pub fn typed(&mut self, typed: &str) -> Result<String> {
        let c = self.columns.iter().find(|c| matches!(c.kind, K::Title)).ok_or_else(not_found)?;
        let t = self.text(text::still_typing(typed));
        Ok(format!("folio_in_title(coalesce({}, ''), {t})", c.value()))
    }

    //== Sorting
    /// What it is sorted by. NULL for empty cells, which always come last.
    fn key(&mut self, c: &Column) -> Result<String> {
        c.works()?;
        let x = c.value();
        Ok(match c.at {
            // By the titles of all of them.
            At::Links(_) => format!("folio_key({x})"),
            At::Pairs(_) if !c.has_ids() => return Err(invalid("This column cannot be sorted.")),
            At::Pairs(t) => {
                // The first of them counts.
                let order = self.text(c.order.clone());
                format!("(SELECT min(nullif(instr({order}, p.value), 0)) FROM {} p WHERE p.row = r.id)", table(t))
            }
            _ if c.has_ids() => {
                let order = self.text(c.order.clone());
                format!("nullif(instr({order}, {x}), 0)")
            }
            _ if c.is_text() => format!("folio_key({x})"),
            _ if matches!(c.kind, K::Checkbox) => c.filled(),
            _ => x,
        })
    }
    /// The keys of a list. At the end the own order counts, and then the id, so there never are two equal rows.
    pub fn keys(&mut self, sort: &[Sort]) -> Result<Keys> {
        let (mut keys, mut seen) = (Keys(vec![]), BTreeSet::new());
        for s in sort {
            if seen.insert(s.column) {
                keys.0.push((self.key(self.column(s.column)?)?, s.down));
            }
        }
        if keys.0.len() > SORTS {
            return Err(limit(format!("Sort by at most {SORTS} columns.")));
        }
        keys.0.extend([("r.place".into(), false), ("r.id".into(), false)]);
        Ok(keys)
    }
    /// The statement for one page of a list. It gives the id and the [`Keys`], from which [`cursor`] makes the start of the next page.
    pub fn page(&mut self, number: i64, conditions: &[String], keys: &Keys, after: Option<&str>, count: u32) -> Result<Statement> {
        let t = table(number);
        let conditions = if conditions.is_empty() { "1".into() } else { conditions.join(" AND ") };
        if keys.0.len() == 2 {
            // The own order is an index, so this stops as soon as there are enough rows.
            let mut start = "1".to_string();
            if let Some(a) = after {
                let last: (String, String) = serde_json::from_str(a).map_err(|_| wrong_cursor())?;
                start = format!("(r.place, r.id) > ({}, {})", self.text(last.0), self.text(last.1));
            }
            let count = self.bind(Value::Integer(count.into()));
            return self.finish(&format!("SELECT r.id, r.place, r.id FROM {t} r WHERE {conditions} AND {start} ORDER BY r.place, r.id LIMIT {count}"));
        }
        let names: Vec<_> = keys.0.iter().enumerate().map(|(i, k)| format!("{} AS k{i}", k.0)).collect();
        let after = match after {
            None => "1".into(),
            Some(a) => self.after(keys, a)?,
        };
        let order: Vec<_> = keys.0.iter().enumerate().map(|(i, k)| format!("k{i}{} NULLS LAST", if k.1 { " DESC" } else { "" })).collect();
        let count = self.bind(Value::Integer(count.into()));
        let shown: Vec<_> = (0..names.len()).map(|i| format!("k{i}")).collect();
        // Materialized, or each key would be calculated again wherever it is used.
        self.finish(&format!(
            "WITH x AS MATERIALIZED (SELECT r.id, {} FROM {t} r WHERE {conditions}) SELECT id, {} FROM x WHERE {after} ORDER BY {} LIMIT {count}",
            names.join(", "), shown.join(", "), order.join(", ")
        ))
    }
    /// Rows that come after the values of the last one.
    fn after(&mut self, keys: &Keys, cursor: &str) -> Result<String> {
        let wrong = wrong_cursor;
        if cursor.len() > CURSOR {
            return Err(wrong());
        }
        let last: Vec<serde_json::Value> = serde_json::from_str(cursor).map_err(|_| wrong())?;
        if last.len() != keys.0.len() {
            return Err(wrong());
        }
        let mut sql = "0".to_string();
        for (i, (v, (_, down))) in last.into_iter().zip(&keys.0).enumerate().rev() {
            let v = match v {
                serde_json::Value::Null => Value::Null,
                serde_json::Value::String(s) => Value::Text(s),
                serde_json::Value::Number(n) => match n.as_i64() {
                    Some(n) => Value::Integer(n),
                    // On its way through JSON it may have lost the last bit.
                    None => Value::Real(n.as_f64().and_then(cell::number).ok_or_else(wrong)?),
                },
                _ => return Err(wrong()),
            };
            let empty = v == Value::Null;
            let v = self.bind(v);
            let further = if empty { "0".into() } else { format!("k{i} {} {v} OR k{i} IS NULL", if *down { "<" } else { ">" }) };
            sql = format!("({further} OR (k{i} IS {v} AND {sql}))");
        }
        Ok(sql)
    }

    //== Groups
    /// What a row is grouped by, and the table that is needed for it. With several values in a cell, the row is in several groups.
    pub fn group(&mut self, g: &Group) -> Result<Grouped> {
        let c = self.column(g.column)?;
        c.works()?;
        let by = match (g.by.as_deref(), c.is_day()) {
            (None, true) => "day",
            (None, false) => "",
            (Some(by), true) => PERIODS.into_iter().find(|p| *p == by).ok_or_else(|| invalid("Group by day, week, month or year."))?,
            (Some(_), false) => return Err(invalid("Only days and times are grouped by day, week, month or year.")),
        };
        let x = c.value();
        let (sql, join) = match c.at {
            At::Links(_) => return Err(invalid("This column cannot be grouped. A formula with it can, which has the titles of the linked rows.")),
            At::Pairs(_) if !c.has_ids() => return Err(invalid("This column cannot be grouped.")),
            At::Pairs(t) => (x, format!("LEFT JOIN {} p ON p.row = r.id", table(t))),
            _ if c.is_day() => {
                let (by, zone) = (self.text(by), self.text(self.today.zone.name()));
                (format!("folio_period({x}, {by}, {zone})"), String::new())
            }
            _ if c.is_text() => (format!("folio_key({x})"), String::new()),
            _ if matches!(c.kind, K::Checkbox) => (c.filled(), String::new()),
            _ => (x, String::new()),
        };
        Ok(Grouped { sql, join })
    }
    /// Rows of one group, by the value that [`groups`] gave.
    pub fn in_group(&mut self, g: &Group, value: Option<&Cell>) -> Result<String> {
        let c = self.column(g.column)?;
        c.works()?;
        let Some(value) = value else { return Ok(format!("(NOT {})", c.filled())) };
        let grouped = self.group(g)?;
        let wrong = || invalid("There is no such group.");
        let v = match (value, &c.kind) {
            (Cell::Yes(yes), K::Checkbox) => Value::Integer((*yes).into()),
            (Cell::Number(n), K::Number { .. }) => Value::Real(cell::number(*n).ok_or_else(wrong)?),
            (Cell::Text(t), _) if c.is_text() => Value::Text(text::key(t)),
            (Cell::Text(t), _) if c.is_day() => Value::Text(day::parse(t).map(day::show).ok_or_else(wrong)?),
            (v, _) if c.has_ids() => {
                let one = match v {
                    Cell::Many(ids) if ids.len() == 1 => Cell::Text(ids[0].clone()),
                    v @ Cell::Text(_) => v.clone(),
                    _ => return Err(wrong()),
                };
                return self.ids(c, "contains", &FilterValue::Fixed(one))?.ok_or_else(wrong);
            }
            _ => return Err(wrong()),
        };
        let v = self.bind(v);
        Ok(format!("coalesce({} = {v}, 0)", grouped.sql))
    }
    /// The statement for all groups: what it is grouped by, a text as it is written, the number of rows, and the totals.
    pub fn groups(&mut self, number: i64, conditions: &[String], group: Option<&Group>, totals: &[ShownColumn]) -> Result<Vec<Statement>> {
        let t = table(number);
        let text = match group {
            Some(g) if self.column(g.column)?.is_text() => format!("min({})", self.column(g.column)?.value()),
            _ => "NULL".into(),
        };
        let grouped = group.map(|g| self.group(g)).transpose()?.unwrap_or(Grouped { sql: "NULL".into(), join: String::new() });
        let conditions = if conditions.is_empty() { "1".into() } else { conditions.join(" AND ") };
        let (mut parts, mut more) = (vec![], vec![]);
        let end = if group.is_some() { format!("GROUP BY 1 LIMIT {}", GROUPS + 1) } else { String::new() };
        for s in totals {
            let c = self.column(s.column)?;
            let how = s.total.as_deref().unwrap_or_default();
            if !total_fits(&c.kind, how) {
                return Err(invalid("This total does not fit the type of the column."));
            }
            let x = c.value();
            parts.push(match how {
                "count" => "count(*)".into(),
                "filled" => format!("coalesce(sum({}), 0)", c.filled()),
                "empty" => format!("count(*) - coalesce(sum({}), 0)", c.filled()),
                "percent_checked" => format!("100.0 * sum({}) / count(*)", c.filled()),
                "sum" => format!("sum({x})"),
                "average" => format!("avg({x})"),
                "smallest" => format!("min({x})"),
                "largest" => format!("max({x})"),
                _ if c.is_text() => format!("count(DISTINCT folio_key({x}))"),
                _ => match c.at {
                    At::Pairs(p) => {
                        // Joined to the rest it would count rows more than once.
                        more.push(format!("SELECT {}, NULL, count(DISTINCT u.value) FROM {t} r {} JOIN {} u ON u.row = r.id WHERE {conditions} {end}", grouped.sql, grouped.join, table(p)));
                        "0".into()
                    }
                    At::Links(l) => {
                        let (tables, linked) = l.to("u", "q", "r");
                        more.push(format!("SELECT {}, NULL, count(DISTINCT u.{}) FROM {t} r {} CROSS JOIN {tables} WHERE {conditions} AND {linked} {end}", grouped.sql, l.theirs(), grouped.join));
                        "0".into()
                    }
                    _ => format!("count(DISTINCT {x})"),
                },
            });
        }
        let parts: String = parts.iter().map(|p| format!(", {p}")).collect();
        let first = format!("SELECT {}, {text}, count(*){parts} FROM {t} r {} WHERE {conditions} {end}", grouped.sql, grouped.join);
        [first].iter().chain(&more).map(|sql| self.finish(sql)).collect()
    }
}

fn comparison(how: &str) -> Option<&'static str> {
    Some(match how {
        "is" => "=",
        "less" => "<",
        "more" => ">",
        "from" => ">=",
        "to" => "<=",
        _ => return None,
    })
}

fn wrong_cursor() -> Error {
    invalid("This place in the list is not valid. Load the list from the start.")
}

/// SQL for each key, and whether the largest comes first.
pub struct Keys(Vec<(String, bool)>);
impl Keys {
    /// Puts what was deleted last at the top.
    pub fn newest_deleted_first(&mut self) {
        self.0.insert(0, ("r.trashed_at".into(), true));
    }
}
pub struct Grouped {
    sql: String,
    join: String,
}

/// Where the next page starts: the keys of the last row.
pub fn cursor(keys: &[Value]) -> Result<String> {
    let all = keys.iter().map(|k| Ok(match k {
        Value::Null => serde_json::Value::Null,
        Value::Integer(n) => (*n).into(),
        Value::Real(n) => (*n).into(),
        Value::Text(t) => t.as_str().into(),
        Value::Blob(_) => return Err(Error::internal("a key has bytes")),
    }));
    Ok(serde_json::Value::Array(all.collect::<Result<_>>()?).to_string())
}

/// Whether this can stand below a column.
pub fn total_fits(kind: &K, how: &str) -> bool {
    match how {
        // It has a problem, or it would look like another column here.
        _ if cell::is_calculated(kind) => how == "count",
        "count" | "filled" | "empty" => true,
        "unique" => !matches!(kind, K::Checkbox | K::Files),
        "sum" | "average" => matches!(kind, K::Number { .. }),
        "smallest" | "largest" => kind.is_day() || matches!(kind, K::Number { .. }),
        "percent_checked" => matches!(kind, K::Checkbox),
        _ => false,
    }
}
/// A total as the caller gets it. None if there is nothing to calculate it from.
pub fn total(kind: &K, how: &str, v: Value) -> Result<Option<Cell>> {
    Ok(match v {
        Value::Null => None,
        Value::Integer(n) if matches!(how, "smallest" | "largest") && kind.is_day() => Some(Cell::Time(n)),
        Value::Integer(n) => Some(Cell::Number(n as f64)),
        Value::Real(n) => Some(cell::number(n).filter(|n| n.abs() < TOO_LARGE).map_or(Cell::Problem("These numbers are too large.".into()), Cell::Number)),
        Value::Text(t) => Some(Cell::Text(t)),
        Value::Blob(_) => return Err(Error::internal("a total has bytes")),
    })
}
/// The value of a group. `text` is one of the texts in it, as somebody wrote it.
pub fn group_value(kind: &K, v: Value, text: Value) -> Result<Option<Cell>> {
    Ok(match (v, text) {
        (Value::Null, _) => None,
        (_, Value::Text(t)) | (Value::Text(t), _) => Some(Cell::Text(t)),
        (Value::Integer(n), _) if matches!(kind, K::Checkbox) => Some(Cell::Yes(n != 0)),
        (Value::Real(n), _) => Some(Cell::Number(n)),
        (v, _) => return Err(Error::internal(format!("{v:?} is no group"))),
    })
}
/// Groups in their order: choices in theirs, people by name, everything else by value. Rows without a value come last. Without `hide_empty`,
/// choices that no row has are there too.
pub fn sort_groups<T: Default>(c: &Column, hide_empty: bool, mut all: Vec<(Option<Cell>, T)>) -> Vec<(Option<Cell>, T)> {
    if !hide_empty {
        let mut wanted: Vec<Option<Cell>> = match c.kind {
            K::Choice | K::Choices => c.ordered().map(|i| Some(Cell::Text(i.into()))).chain([None]).collect(),
            K::Checkbox => vec![Some(Cell::Yes(false)), Some(Cell::Yes(true))],
            _ => vec![],
        };
        wanted.retain(|w| !all.iter().any(|(g, _)| same(g, w)));
        all.extend(wanted.into_iter().map(|w| (w, T::default())));
    }
    let rank = |g: &Option<Cell>| match g {
        Some(Cell::Text(t)) if c.has_ids() => c.ordered().position(|i| i == t).unwrap_or(usize::MAX - 1),
        None => usize::MAX,
        _ => 0,
    };
    let by_value = |a: &Option<Cell>, b: &Option<Cell>| match (a, b) {
        (Some(Cell::Text(a)), Some(Cell::Text(b))) => (text::key(a), a).cmp(&(text::key(b), b)),
        (Some(Cell::Number(a)), Some(Cell::Number(b))) => a.total_cmp(b),
        (Some(Cell::Yes(a)), Some(Cell::Yes(b))) => a.cmp(b),
        _ => std::cmp::Ordering::Equal,
    };
    all.sort_by(|(a, _), (b, _)| rank(a).cmp(&rank(b)).then_with(|| by_value(a, b)));
    all
}
fn same(a: &Option<Cell>, b: &Option<Cell>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(Cell::Text(a)), Some(Cell::Text(b))) => a == b,
        (Some(Cell::Yes(a)), Some(Cell::Yes(b))) => a == b,
        _ => false,
    }
}

//== Functions for SQL
/// `folio_key(text)`: see [`text::key`].
pub fn sql_key(v: &[Value]) -> Result<Value> {
    match v {
        [Value::Text(t)] => Ok(Value::Text(text::key(t))),
        [Value::Null] => Ok(Value::Null),
        _ => Err(Error::internal("folio_key takes a text")),
    }
}
/// `folio_period(day or time, by, zone)`: the first day of the period that it is in.
pub fn sql_period(v: &[Value]) -> Result<Value> {
    let wrong = || Error::internal(format!("folio_period cannot take {v:?}"));
    let [at, Value::Text(by), Value::Text(zone)] = v else { return Err(wrong()) };
    let day = match at {
        Value::Null => return Ok(Value::Null),
        Value::Text(t) => day::parse(t),
        Value::Integer(t) => day::of(*t, zone.parse().map_err(Error::internal)?),
        _ => None,
    };
    Ok(Value::Text(day::show(day::period(day.ok_or_else(wrong)?, by).0)))
}

//== Reading rows
/// Columns and ids for reading cells of rows of `folio__t_<number>`: see [`cells`]. If one is calculated, [`Sql::finish`] is needed.
pub fn cells_sql(columns: &[Column]) -> String {
    let all = columns.iter().map(|c| match c.at {
        At::Links(l) => {
            let (tables, conditions) = l.to("p", "q", "r");
            format!(", (SELECT group_concat(p.{}, ' ') FROM {tables} WHERE {conditions})", l.theirs())
        }
        At::Pairs(t) => format!(", (SELECT group_concat(p.value, ' ') FROM {} p WHERE p.row = r.id)", table(t)),
        _ => format!(", {}", c.value()),
    });
    all.collect()
}
/// The cells that are not empty, from the values that [`cells_sql`] gave.
pub fn cells(columns: &[Column], values: impl IntoIterator<Item = Value>) -> Result<Vec<(Id<folio_api::Column>, Is)>> {
    let mut all = vec![];
    for (c, v) in columns.iter().zip(values) {
        let is = match (c.at, v) {
            (At::Calc, _) if let Some(Calc { sql: Err(why), .. }) = &c.calc => Some(Is::Problem(why.clone())),
            (At::Calc, Value::Real(n)) if n.abs() >= TOO_LARGE => Some(Is::Problem("This number is too large.".into())),
            (At::Pairs(_) | At::Links(_), Value::Text(ids)) => Some(Is::Many(ids.split(' ').map(String::from).collect())),
            (_, v) => cell::from_value(&c.kind, v)?,
        };
        all.extend(is.map(|is| (c.id, is)));
    }
    Ok(all)
}
/// Where a kind of column keeps its values. `number` and `pairs` are those of the column. Not for relations: see [`Links`].
pub fn at(kind: &K, number: Option<i64>, pairs: Option<i64>) -> Result<At> {
    match (cell::filled_in(kind), number, pairs) {
        (Some(name), ..) => Ok(At::Fixed(name)),
        (_, None, None) if cell::is_calculated(kind) => Ok(At::Calc),
        (_, Some(n), None) if cell::stored_as(kind).is_some() => Ok(At::Number(n)),
        (_, None, Some(p)) if cell::has_many(kind) => Ok(At::Pairs(p)),
        _ => Err(Error::internal(format!("a column of kind {kind:?} has no place for its values"))),
    }
}

