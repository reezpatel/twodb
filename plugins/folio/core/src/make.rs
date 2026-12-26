//! Turns calculated columns into SQL: formulas and rollups, also in each other and over other databases.
//!
//! **No text of a user becomes part of the SQL.** Where a value belongs, there is a mark: `\u{1}<number>;` for one of [`Pool`], and
//! `t`, `n`, `z`, `p`, `d` instead of a number for today, now, the time zone, the names of people, and when it has to be done. [`Sql`](crate::query::Sql) binds them.
use crate::{day::{self, UNITS}, formula::{self, Is, Mistake, Node, Type, read}, query::{self, At, Links, table}};
use folio_api::{Column, ColumnKind as K, Database};
use std::{cell::RefCell, collections::BTreeMap, rc::Rc};
use twodb_contract::{Value, prelude::*};

/// Calculated columns that use each other.
const STEPS: usize = 10;
/// The SQL of one column.
pub const BYTES: usize = 100_000;
/// SQLite takes 1,000. The rest is for the statement around it.
const HIGHEST: usize = 900;
/// Values that a rollup puts together. Even with one letter each, these are more than a text can have, so none is missing unseen.
const PUT_TOGETHER: usize = 10_000;

pub const PEOPLE: &str = "\u{1}p;";
const TODAY: &str = "\u{1}t;";
const NOW: &str = "\u{1}n;";
const ZONE: &str = "\u{1}z;";
const DONE_BY: &str = "\u{1}d;";

/// A column that a formula or rollup can use.
#[derive(Debug, Clone)]
pub struct Known {
    pub id: Id<Column>,
    pub name: String,
    pub kind: K,
    pub at: At,
}
/// A database with its columns.
#[derive(Debug, Clone)]
pub struct Base {
    pub number: i64,
    pub columns: Vec<Known>,
    /// Names of those that were deleted, for telling what is missing.
    pub deleted: Vec<(Id<Column>, String)>,
}
/// Finds databases of the space. None if it is gone.
pub trait Bases {
    fn base(&self, id: Id<Database>) -> Result<Option<Rc<Base>>>;
    /// Only for own SQL, which may not read the tables with choices and files of all spaces: the first and the last row of
    /// [`CHOICES`](crate::own::CHOICES) with the choices of this column.
    fn choices(&self, _: Id<Column>) -> Option<(usize, usize)> {
        None
    }
    fn is_own_sql(&self) -> bool {
        false
    }
}

/// The values of all calculated columns of a query.
pub type Pool = Rc<Vec<Value>>;
/// A calculated column. `Err` is why it has no result, for the user.
#[derive(Debug, Clone)]
pub struct Calc {
    pub sql: std::result::Result<String, String>,
    pub gives: Option<Type>,
    pub pool: Pool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum What {
    Mistake,
    /// Columns that need each other.
    Circle,
    Limit,
}
/// Why there is no SQL.
#[derive(Debug, Clone, PartialEq)]
pub struct Why {
    pub what: What,
    pub at: usize,
    pub text: String,
}
#[derive(Debug)]
pub enum Stop {
    Why(Why),
    Error(Error),
}
impl From<Error> for Stop {
    fn from(e: Error) -> Self {
        Stop::Error(e)
    }
}
impl From<Mistake> for Stop {
    fn from(m: Mistake) -> Self {
        Stop::Why(Why { what: What::Mistake, at: m.at, text: m.text })
    }
}
type Out<T> = std::result::Result<T, Stop>;
fn stop<T>(what: What, at: usize, text: impl Into<String>) -> Out<T> {
    Err(Stop::Why(Why { what, at, text: text.into() }))
}
fn wrong<T>(at: usize, text: impl Into<String>) -> Out<T> {
    stop(What::Mistake, at, text)
}

/// A piece of SQL that can stand anywhere without brackets.
#[derive(Debug, Clone)]
struct Made {
    sql: String,
    /// None: always empty, which fits every type.
    gives: Option<Type>,
    /// Steps in each other.
    height: usize,
    /// Calculated columns in a row that it needs.
    steps: usize,
}
fn made(gives: Type, sql: String, height: usize) -> Made {
    Made { sql, gives: Some(gives), height, steps: 0 }
}

/// The row that a calculation is about. 0 is the one of the list, the others are linked rows in rollups.
fn row(deep: usize) -> String {
    if deep == 0 { "r".into() } else { format!("r{deep}") }
}
fn a(t: Type) -> &'static str {
    match t {
        Type::Text => "a text",
        Type::Number => "a number",
        Type::Checkbox => "a checkbox",
        Type::Day => "a day",
        Type::Time => "a time",
    }
}

/// What a rollup gives, by what the column looks like. None if this does not fit.
pub fn rollup_gives(like: &K, how: &str) -> Option<Type> {
    if how == "all" {
        return Some(Type::Text);
    }
    if !query::total_fits(like, how) {
        return None;
    }
    Some(match (how, like) {
        ("smallest" | "largest", K::Day) => Type::Day,
        ("smallest" | "largest", K::Time | K::CreatedAt | K::EditedAt) => Type::Time,
        _ => Type::Number,
    })
}

pub struct Maker<'a> {
    bases: &'a dyn Bases,
    pool: RefCell<Vec<Value>>,
    known: RefCell<BTreeMap<(Id<Column>, usize), Made>>,
    /// The calculated columns that are being made now, each for the one before, with the most steps that any part of it has needed.
    path: RefCell<Vec<(Id<Column>, String, usize)>>,
}

impl<'a> Maker<'a> {
    pub fn new(bases: &'a dyn Bases) -> Self {
        Maker { bases, pool: RefCell::default(), known: RefCell::default(), path: RefCell::default() }
    }

    /// The calculated ones of these columns. They share their values.
    pub fn all(&self, base: &Base) -> Result<BTreeMap<Id<Column>, Calc>> {
        let mut all = BTreeMap::new();
        for c in base.columns.iter().filter(|c| c.at == At::Calc) {
            let calc = match self.column(base, c, 0, 0) {
                Ok(m) => (Ok(m.sql), Some(m.gives.unwrap_or(Type::Text))),
                Err(Stop::Why(w)) => (Err(w.text), None),
                Err(Stop::Error(e)) => return Err(e),
            };
            all.insert(c.id, calc);
        }
        let pool = Rc::new(self.pool.borrow().clone());
        Ok(all.into_iter().map(|(id, (sql, gives))| (id, Calc { sql, gives, pool: pool.clone() })).collect())
    }
    /// Whether a column can be saved like this, and the type of its results. Not in a circle, as `c` is what it will be.
    pub fn check(&self, base: &Base, c: &Known) -> Out<Type> {
        self.column(base, c, 0, 0).map(|m| m.gives.unwrap_or(Type::Text))
    }
    /// The SQL of any column as own SQL shows it, with names instead of ids. `Err` is why there is none.
    pub fn shown(&self, base: &Base, c: &Known) -> Result<std::result::Result<String, String>> {
        match self.column(base, c, 0, 0) {
            Ok(m) if m.gives == Some(Type::Time) => Ok(Ok(as_text(&m))),
            Ok(m) => Ok(Ok(m.sql)),
            Err(Stop::Why(w)) => Ok(Err(w.text)),
            Err(Stop::Error(e)) => Err(e),
        }
    }
    /// The values for the numbered marks in what was made so far.
    pub fn pool(&self) -> Vec<Value> {
        self.pool.borrow().clone()
    }
    /// The type of a formula that is no column yet.
    pub fn check_text(&self, base: &Base, text: &str) -> Out<Type> {
        self.formula(base, text, 0).map(|m| m.gives.unwrap_or(Type::Text))
    }

    fn value(&self, v: Value) -> String {
        let mut pool = self.pool.borrow_mut();
        let n = pool.iter().position(|p| *p == v).unwrap_or_else(|| {
            pool.push(v);
            pool.len() - 1
        });
        format!("\u{1}{n};")
    }
    fn text(&self, t: &str) -> String {
        self.value(Value::Text(t.into()))
    }

    //== Columns
    /// A column of row `deep`. `at` is where it stands in the formula that uses it.
    fn column(&self, base: &Base, c: &Known, deep: usize, at: usize) -> Out<Made> {
        if c.at != At::Calc {
            if self.bases.is_own_sql() && matches!(c.kind, K::Files) {
                return wrong(at, format!("\"{}\" has files, and those are not there in own SQL.", c.name));
            }
            return Ok(self.plain(c, deep));
        }
        if let Some(m) = self.known.borrow().get(&(c.id, deep)) {
            self.used(m.steps, at)?;
            return Ok(m.clone());
        }
        {
            let mut path = self.path.borrow_mut();
            if let Some(from) = path.iter().position(|p| p.0 == c.id) {
                let names: Vec<_> = path[from..].iter().map(|p| &*p.1).chain([&*c.name]).collect();
                return stop(What::Circle, at, format!("These need each other: {}.", names.join(", then ")));
            }
            if path.len() == STEPS {
                return too_many(at);
            }
            path.push((c.id, c.name.clone(), 0));
        }
        let new = match &c.kind {
            K::Formula { text } => self.formula(base, text, deep),
            K::Rollup { relation, column, how } => self.rollup(base, *relation, *column, how, deep),
            k => Err(Error::internal(format!("{k:?} is not calculated")).into()),
        };
        let below = self.path.borrow_mut().pop().map_or(0, |p| p.2);
        let new = Made { steps: below + 1, ..new? };
        self.used(new.steps, at)?;
        self.known.borrow_mut().insert((c.id, deep), new.clone());
        Ok(new)
    }
    fn used(&self, steps: usize, at: usize) -> Out<()> {
        if let Some(p) = self.path.borrow_mut().last_mut() {
            p.2 = p.2.max(steps);
            if p.2 >= STEPS {
                return too_many(at);
            }
        }
        Ok(())
    }
    /// One that has values. Choices, people, files and linked rows are their names.
    fn plain(&self, c: &Known, deep: usize) -> Made {
        let r = row(deep);
        let x = match c.at {
            At::Number(n) => format!("{r}.c_{n}"),
            At::Fixed(name) => format!("{r}.{name}"),
            At::Pairs(_) | At::Links(_) | At::Calc => String::new(),
        };
        let name = |from: &str| format!("folio_cut((SELECT group_concat(n.name, ', ' ORDER BY {from})");
        match (&c.kind, c.at) {
            (K::Number { .. }, _) => made(Type::Number, x, 1),
            (K::Checkbox, _) => made(Type::Checkbox, format!("coalesce({x} <> 0, 0)"), 3),
            (K::Day, _) => made(Type::Day, x, 1),
            (K::Time | K::CreatedAt | K::EditedAt, _) => made(Type::Time, x, 1),
            (K::Choice, _) => made(Type::Text, self.choice(c.id, &x), 4),
            (K::CreatedBy | K::EditedBy, _) => made(Type::Text, format!("folio_people({x}, {PEOPLE})"), 3),
            (K::People, At::Pairs(p)) => made(Type::Text, format!("folio_people((SELECT group_concat(p.value, ' ') FROM {} p WHERE p.row = {r}.id), {PEOPLE})", table(p)), 6),
            (K::Files, At::Pairs(p)) => made(Type::Text, format!("{} FROM {} p JOIN folio__file n ON n.id = p.value WHERE p.row = {r}.id))", name("n.name, n.id"), table(p)), 6),
            (_, At::Pairs(p)) => {
                let (from, order, also) = self.names(c.id);
                made(Type::Text, format!("{} FROM {} p JOIN {from} n ON n.id = p.value WHERE p.row = {r}.id{also}))", name(order), table(p)), 6)
            }
            (_, At::Links(l)) => made(Type::Text, titles(&l, &r), 8),
            _ => made(Type::Text, x, 1),
        }
    }
    /// The table `n` with the names of the choices of a column, their order, and one more condition.
    fn names(&self, column: Id<Column>) -> (&'static str, &'static str, String) {
        match self.bases.choices(column) {
            Some((from, to)) => (crate::own::CHOICES, "n.rowid", format!(" AND n.rowid BETWEEN {from} AND {to}")),
            None => ("folio__choice", "n.place, n.id", String::new()),
        }
    }
    /// The name of a choice, from SQL that gives its id.
    pub fn choice(&self, column: Id<Column>, id: &str) -> String {
        let (from, _, also) = self.names(column);
        format!("(SELECT n.name FROM {from} n WHERE n.id = {id}{also})")
    }
    fn missing<T>(&self, base: &Base, id: Id<Column>, at: usize) -> Out<T> {
        match base.deleted.iter().find(|d| d.0 == id) {
            Some((_, name)) => wrong(at, format!("The column \"{name}\" was deleted.")),
            None => wrong(at, "A column that is used here does not exist any more."),
        }
    }

    //== Rollups
    fn rollup(&self, base: &Base, relation: Id<Column>, column: Id<Column>, how: &str, deep: usize) -> Out<Made> {
        let Some(l) = base.columns.iter().find(|c| c.id == relation) else { return self.missing(base, relation, 0) };
        let (K::Relation { database, .. }, At::Links(links)) = (&l.kind, l.at) else { return wrong(0, format!("\"{}\" is no relation.", l.name)) };
        let Some(there) = self.bases.base(*database)? else { return wrong(0, format!("The database that \"{}\" leads to was deleted.", l.name)) };
        let Some(c) = there.columns.iter().find(|c| c.id == column) else { return self.missing(&there, column, 0) };
        let (o, r) = (row(deep + 1), row(deep));
        // A rollup of rollups of rollups can be a lot of work, so it looks at the clock.
        let (tables, conditions) = links.to("l", &o, &r);
        let conditions = format!("{conditions} AND folio_in_time({o}.id, {DONE_BY})");
        let from = format!("{tables} WHERE {conditions}");
        let v = self.column(&there, c, deep + 1, 0)?;
        // An always empty formula is a text.
        let like = if c.at == At::Calc { v.gives.unwrap_or(Type::Text).like() } else { c.kind.clone() };
        let Some(gives) = rollup_gives(&like, how) else { return wrong(0, format!("\"{}\" is {}, and that does not fit this way to put values together.", c.name, a(v.gives.unwrap_or(Type::Text)))) };
        let height = v.height + 8;
        let x = &v.sql;
        // Not the names, as two choices may have the same.
        let filled = match c.at {
            At::Pairs(p) => format!("EXISTS(SELECT 1 FROM {} p WHERE p.row = {o}.id)", table(p)),
            At::Links(l) => l.any(&o),
            At::Number(n) if matches!(c.kind, K::Choice) => format!("({o}.c_{n} IS NOT NULL)"),
            _ if v.gives == Some(Type::Checkbox) => x.clone(),
            _ => format!("({x} IS NOT NULL)"),
        };
        let sql = match how {
            "count" => format!("(SELECT CAST(count(*) AS REAL) FROM {from})"),
            "filled" => format!("(SELECT CAST(coalesce(sum({filled}), 0) AS REAL) FROM {from})"),
            "empty" => format!("(SELECT CAST(count(*) - coalesce(sum({filled}), 0) AS REAL) FROM {from})"),
            "percent_checked" => format!("folio_num((SELECT 100.0 * sum({filled}) / count(*) FROM {from}))"),
            "sum" => format!("folio_num((SELECT sum({x}) FROM {from}))"),
            "average" => format!("folio_num((SELECT avg({x}) FROM {from}))"),
            "smallest" => format!("(SELECT min({x}) FROM {from})"),
            "largest" => format!("(SELECT max({x}) FROM {from})"),
            "unique" => match c.at {
                At::Pairs(p) => format!("(SELECT CAST(count(DISTINCT u.value) AS REAL) FROM {} u WHERE u.row IN (SELECT {o}.id FROM {from}))", table(p)),
                At::Links(l) => {
                    let (more, also) = l.to("u", "q", &o);
                    format!("(SELECT CAST(count(DISTINCT u.{}) AS REAL) FROM {tables} CROSS JOIN {more} WHERE {conditions} AND {also})", l.theirs())
                }
                At::Fixed(name) => format!("(SELECT CAST(count(DISTINCT {o}.{name}) AS REAL) FROM {from})"),
                At::Number(n) if matches!(c.kind, K::Choice) => format!("(SELECT CAST(count(DISTINCT {o}.c_{n}) AS REAL) FROM {from})"),
                _ if v.gives == Some(Type::Text) || v.gives.is_none() => format!("(SELECT CAST(count(DISTINCT folio_key({x})) AS REAL) FROM {from})"),
                _ => format!("(SELECT CAST(count(DISTINCT {x}) AS REAL) FROM {from})"),
            },
            _ => format!(
                "folio_cut((SELECT group_concat(x, ', ') FROM (SELECT x FROM (SELECT {} AS x, {o}.place AS y, {o}.id AS z FROM {from}) WHERE x IS NOT NULL ORDER BY y, z LIMIT {PUT_TOGETHER})))", as_text(&v)
            ),
        };
        fits(made(gives, sql, height), 0)
    }

    //== Formulas
    fn formula(&self, base: &Base, text: &str, deep: usize) -> Out<Made> {
        let node = read(text)?;
        let mut room = BYTES;
        self.node(base, &node, deep, &mut room)
    }
    /// `room` is what the parts together may still have, so a formula with a long one many times stops early.
    fn node(&self, base: &Base, n: &Node, deep: usize, room: &mut usize) -> Out<Made> {
        let m = self.inner(base, n, deep, room)?;
        if let Is::Column(_) | Is::Text(_) = n.is {
            let Some(left) = room.checked_sub(m.sql.len()) else { return too_large(n.at) };
            *room = left;
        }
        fits(m, n.at)
    }
    fn inner(&self, base: &Base, n: &Node, deep: usize, room: &mut usize) -> Out<Made> {
        let at = n.at;
        let one = |n: &Node, room: &mut usize| self.node(base, n, deep, room);
        // Of exactly this type.
        let typed = |n: &Node, t: Type, room: &mut usize| one(n, room).and_then(|m| self.typed(base, n, m, t));
        Ok(match &n.is {
            Is::Number(x) => made(Type::Number, self.value(Value::Real(*x)), 1),
            Is::Text(t) if t.is_empty() => Made { sql: "NULL".into(), gives: None, height: 1, steps: 0 },
            Is::Text(t) => made(Type::Text, self.text(t), 1),
            Is::Yes(yes) => made(Type::Checkbox, u8::from(*yes).to_string(), 1),
            Is::Column(id) => {
                let Some(c) = base.columns.iter().find(|c| c.id == *id) else { return self.missing(base, *id, at) };
                match self.column(base, c, deep, at) {
                    // The place in the other formula is of no use here.
                    Err(Stop::Why(w)) => return Err(Stop::Why(Why { at, ..w })),
                    m => m?,
                }
            }
            Is::Minus(x) => {
                let x = typed(x, Type::Number, room)?;
                made(Type::Number, format!("folio_num(- {})", x.sql), x.height + 2)
            }
            Is::Not(x) => {
                let x = typed(x, Type::Checkbox, room)?;
                made(Type::Checkbox, format!("(NOT {})", x.sql), x.height + 1)
            }
            Is::Row(all) => {
                let (mut sql, mut height) = (String::new(), 0);
                for (i, (sign, x)) in all.iter().enumerate() {
                    let x = typed(x, Type::Number, room)?;
                    if i > 0 {
                        sql.push_str(&format!(" {sign} "));
                    }
                    sql.push_str(&x.sql);
                    height = x.height.max(height) + 1;
                }
                made(Type::Number, format!("folio_num({sql})"), height + 1)
            }
            Is::And(all) | Is::Or(all) => {
                let word = if matches!(n.is, Is::And(_)) { " AND " } else { " OR " };
                let all = all.iter().map(|x| typed(x, Type::Checkbox, room)).collect::<Out<Vec<_>>>()?;
                let height = all.iter().map(|x| x.height).max().unwrap_or(0) + all.len();
                made(Type::Checkbox, format!("({})", all.into_iter().map(|x| x.sql).collect::<Vec<_>>().join(word)), height)
            }
            Is::Compare(sign, x, y) => {
                let (a, b) = (one(x, room)?, one(y, room)?);
                self.compare(base, at, sign, (x, a), (y, b))?
            }
            Is::Call(name, all) => self.call(base, at, name, all, deep, room)?,
        })
    }
    /// Says what is wrong with a value, by the name of its column if it is one.
    fn typed(&self, base: &Base, n: &Node, m: Made, wanted: Type) -> Out<Made> {
        match m.gives {
            Some(t) if t == wanted => Ok(m),
            // An empty checkbox is one that is not checked.
            None if wanted == Type::Checkbox => Ok(made(wanted, "0".into(), 1)),
            None => Ok(made(wanted, m.sql, 1)),
            // A day that was written down.
            Some(Type::Text) if wanted == Type::Day && matches!(&n.is, Is::Text(t) if day::parse(t).is_some()) => Ok(made(wanted, m.sql, 1)),
            Some(t) => {
                let what = match &n.is {
                    Is::Column(id) => base.columns.iter().find(|c| c.id == *id).map_or("This".to_string(), |c| format!("\"{}\"", c.name)),
                    _ => "This".into(),
                };
                let help = match wanted {
                    Type::Text => " Use concat(..) to make a text of it.",
                    Type::Checkbox => " A condition is a checkbox, or compares two values.",
                    Type::Day if t == Type::Text => " A day is written like \"2026-12-31\".",
                    _ => "",
                };
                wrong(n.at, format!("{what} is {}, but here has to be {}.{help}", a(t), a(wanted)))
            }
        }
    }
    /// Both of one type, if they can be.
    fn alike(&self, base: &Base, (x, a): (&Node, Made), (y, b): (&Node, Made)) -> Out<(Made, Made, Option<Type>)> {
        let t = match (a.gives, b.gives) {
            (None, None) => return Ok((a, b, None)),
            (Some(Type::Text), Some(Type::Day)) => Type::Day,
            (Some(t), _) | (None, Some(t)) => t,
        };
        Ok((self.typed(base, x, a, t)?, self.typed(base, y, b, t)?, Some(t)))
    }
    fn compare(&self, base: &Base, at: usize, sign: &str, (x, a): (&Node, Made), (y, b): (&Node, Made)) -> Out<Made> {
        // A day and a time are compared by the day where the user is.
        let day = |m: Made| made(Type::Day, format!("folio_day({}, {ZONE})", m.sql), m.height + 1);
        let time = |n: &Node, m: &Made, other: &Made| other.gives == Some(Type::Time) && (m.gives == Some(Type::Day) || matches!(&n.is, Is::Text(t) if day::parse(t).is_some()));
        let (a, b) = if time(x, &a, &b) { (a, day(b)) } else if time(y, &b, &a) { (day(a), b) } else { (a, b) };
        let (a, b, t) = self.alike(base, (x, a), (y, b))?;
        let height = a.height.max(b.height) + 3;
        let (a, b) = if t == Some(Type::Text) { (format!("folio_key({})", a.sql), format!("folio_key({})", b.sql)) } else { (a.sql, b.sql) };
        let sql = match sign {
            // Two empty ones are equal, and an empty one is different from all others. The same as in filters.
            "=" => format!("({a} IS {b})"),
            "!=" => format!("({a} IS NOT {b})"),
            _ if t == Some(Type::Checkbox) => return wrong(at, "Checkboxes can only be equal or not."),
            _ => format!("coalesce({a} {sign} {b}, 0)"),
        };
        Ok(made(Type::Checkbox, sql, height))
    }
    fn call(&self, base: &Base, at: usize, name: &str, all: &[Node], deep: usize, room: &mut usize) -> Out<Made> {
        use Type::*;
        let m = all.iter().map(|n| self.node(base, n, deep, room)).collect::<Out<Vec<_>>>()?;
        let height = m.iter().map(|m| m.height).max().unwrap_or(0) + 2;
        let typed = |i: usize, t: Type| self.typed(base, &all[i], m[i].clone(), t).map(|m| m.sql);
        // A day or a time.
        let date = |i: usize| match m[i].gives {
            None => Ok(m[i].clone()),
            Some(t) if t.is_date() => Ok(m[i].clone()),
            _ => self.typed(base, &all[i], m[i].clone(), Day),
        };
        let (gives, sql) = match name {
            "mod" => (Number, format!("folio_mod({}, {})", typed(0, Number)?, typed(1, Number)?)),
            "round" => (Number, format!("folio_round({}, {})", typed(0, Number)?, if all.len() == 2 { typed(1, Number)? } else { "0.0".into() })),
            "floor" | "ceil" => (Number, format!("folio_{name}({})", typed(0, Number)?)),
            "abs" => (Number, format!("abs({})", typed(0, Number)?)),
            "min" | "max" => {
                let first = m.iter().zip(all).find(|(m, _)| m.gives.is_some());
                let t = match first {
                    None => return Ok(m[0].clone()),
                    Some((m, n)) => match m.gives {
                        Some(t @ (Number | Day | Time)) => t,
                        Some(Text) if matches!(&n.is, Is::Text(t) if day::parse(t).is_some()) => Day,
                        _ => return self.typed(base, n, m.clone(), Number),
                    },
                };
                let parts = (0..all.len()).map(|i| typed(i, t)).collect::<Out<Vec<_>>>()?;
                (t, in_pairs(&format!("folio_{name}"), parts))
            }
            "if" => {
                let condition = typed(0, Checkbox)?;
                let empty = (Node { at, is: Is::Text(String::new()) }, Made { sql: "NULL".into(), gives: None, height: 1, steps: 0 });
                let other = if all.len() == 3 { (&all[2], m[2].clone()) } else { (&empty.0, empty.1.clone()) };
                let (a, b, t) = self.alike(base, (&all[1], m[1].clone()), other)?;
                return Ok(Made { sql: format!("(CASE WHEN {condition} THEN {} ELSE {} END)", a.sql, b.sql), gives: t, height, steps: 0 });
            }
            "empty" => (Checkbox, if m[0].gives == Some(Checkbox) { format!("(NOT {})", m[0].sql) } else { format!("({} IS NULL)", m[0].sql) }),
            "concat" => (Text, in_pairs("folio_join", m.iter().map(as_text).chain((m.len() == 1).then(|| "NULL".into())).collect())),
            "lower" | "upper" | "trim" => (Text, format!("folio_{name}({})", typed(0, Text)?)),
            "length" => (Number, format!("folio_length({})", typed(0, Text)?)),
            "contains" => (Checkbox, format!("folio_contains({}, {})", typed(0, Text)?, typed(1, Text)?)),
            "replace" => (Text, format!("folio_replace({}, {}, {})", typed(0, Text)?, typed(1, Text)?, typed(2, Text)?)),
            "left" | "right" => (Text, format!("folio_{name}({}, {})", typed(0, Text)?, typed(1, Number)?)),
            "today" => (Day, TODAY.into()),
            "now" => (Time, NOW.into()),
            "dateadd" => {
                let (d, n) = (date(0)?, typed(1, Number)?);
                let t = d.gives.unwrap_or(Day);
                (t, format!("folio_add({}, {n}, {}, {ZONE})", d.sql, self.unit(&all[2], t == Day)?))
            }
            "datebetween" => {
                let (a, b) = (date(0)?, date(1)?);
                (Number, format!("folio_between({}, {}, {}, {ZONE})", a.sql, b.sql, self.unit(&all[2], a.gives != Some(Time) && b.gives != Some(Time))?))
            }
            "year" | "month" | "day" | "weekday" => (Number, format!("folio_part({}, {}, {ZONE})", date(0)?.sql, self.text(name))),
            "formatdate" => (Text, format!("folio_format({}, {}, {ZONE})", date(0)?.sql, typed(1, Text)?)),
            _ => return Err(Error::internal(format!("{name} has no SQL")).into()),
        };
        Ok(made(gives, sql, height + all.len().ilog2_or_0()))
    }
    fn unit(&self, n: &Node, days: bool) -> Out<String> {
        let unit = if let Is::Text(t) = &n.is { t.trim().to_lowercase() } else { String::new() };
        let Some(unit) = UNITS.into_iter().find(|u| *u == unit || unit.strip_suffix('s') == Some(u)) else { return wrong(n.at, "Here has to be \"days\", \"weeks\", \"months\", \"years\", \"hours\" or \"minutes\".") };
        if days && ["hour", "minute"].contains(&unit) {
            return wrong(n.at, "A day has no hours and minutes. Use \"days\", or a time instead of a day.");
        }
        Ok(self.text(unit))
    }
}

trait Log {
    fn ilog2_or_0(self) -> usize;
}
impl Log for usize {
    fn ilog2_or_0(self) -> usize {
        self.checked_ilog2().map_or(0, |n| n as usize + 1)
    }
}
fn too_many<T>(at: usize) -> Out<T> {
    stop(What::Limit, at, format!("At most {STEPS} formulas and rollups can use each other in a row."))
}
fn too_large<T>(at: usize) -> Out<T> {
    stop(What::Limit, at, "This formula is too large, together with those that it uses. Use a long one only once, or make them simpler.")
}
fn fits(m: Made, at: usize) -> Out<Made> {
    if m.height > HIGHEST {
        return stop(What::Limit, at, "Too many steps are in each other here, e.g. a sum with more than 800 parts. Put a part of this into a formula of its own, or use fewer.");
    }
    if m.sql.len() > BYTES { too_large(at) } else { Ok(m) }
}
/// `f(f(a, b), f(c, d))`, so that many values are not many steps in each other.
fn in_pairs(f: &str, mut all: Vec<String>) -> String {
    while all.len() > 1 {
        all = all.chunks(2).map(|c| if let [a, b] = c { format!("{f}({a}, {b})") } else { c[0].clone() }).collect();
    }
    all.pop().unwrap_or("NULL".into())
}
fn as_text(m: &Made) -> String {
    match m.gives {
        Some(Type::Number | Type::Time) => format!("folio_show({}, {ZONE})", m.sql),
        Some(Type::Checkbox) => format!("folio_yes({})", m.sql),
        _ => m.sql.clone(),
    }
}
/// The titles of linked rows, in the order of their database.
pub fn titles(l: &Links, row: &str) -> String {
    let (tables, conditions) = l.to("p", "q", row);
    let c = format!("q.c_{}", l.title);
    format!("folio_cut((SELECT group_concat(x, ', ') FROM (SELECT {c} AS x FROM {tables} WHERE {conditions} AND {c} IS NOT NULL ORDER BY q.place, q.id LIMIT {PUT_TOGETHER})))")
}

/// The columns that a calculated one needs directly.
pub fn needs(kind: &K) -> Vec<Id<Column>> {
    match kind {
        K::Formula { text } => formula::columns(text),
        K::Rollup { relation, column, .. } => vec![*relation, *column],
        _ => vec![],
    }
}
