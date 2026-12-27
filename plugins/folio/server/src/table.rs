//! The table of a database: its columns, and what the framework does not know about it.
//!
//! Rows are in `folio__t_<number>`. All SQL here has only numbers in it, values are bound.
use crate::{Folio, calc, here::*, links, tables::*};
use folio_api::{Attached, Choice, ChoiceInfo, Column, ColumnInfo, ColumnKind, Database, Page, PageInfo, RowInfo, View, ViewInfo, ViewKind};
use folio_core::{cell::{self, Is}, KEPT, limit, not_found, query::{self, At, Links, table}};
use std::collections::{BTreeMap, BTreeSet};
use twodb_sdk::{ColumnValue, Kind, NewTable, Reading, Runtime, Value, prelude::*};

pub const COLUMNS: usize = 200;
/// Also those that were deleted.
const EVER: i64 = 1_000;
pub const ROWS: i64 = 200_000;
pub use folio_core::own::SHOWN;

/// Reading in a transaction and beside it.
pub trait Reads {
    fn read(&self, sql: &str, values: &[Value]) -> Result<Vec<Vec<Value>>>;
}
impl Reads for Runtime<'_> {
    fn read(&self, sql: &str, values: &[Value]) -> Result<Vec<Vec<Value>>> {
        self.query(sql, values)
    }
}
impl Reads for Reading<'_, Folio> {
    fn read(&self, sql: &str, values: &[Value]) -> Result<Vec<Vec<Value>>> {
        self.query(sql, values)
    }
}

pub fn text(id: impl std::fmt::Display) -> Value {
    Value::Text(id.to_string())
}
/// `?1, ?2, ..`
pub fn marks(from: usize, count: usize) -> String {
    (from..from + count).map(|i| format!("?{i}")).collect::<Vec<_>>().join(", ")
}
/// Takes the values of a row one after the other.
pub struct Values(std::vec::IntoIter<Value>);
impl Values {
    pub fn of(row: Vec<Value>) -> Self {
        Values(row.into_iter())
    }
    pub fn next<T: ColumnValue>(&mut self) -> Result<T> {
        T::from_value(self.0.next().ok_or_else(|| Error::internal("a row has too few values"))?)
    }
    pub fn rest(self) -> impl Iterator<Item = Value> {
        self.0
    }
}

/// A column with everything about it.
#[derive(Debug, Clone)]
pub struct Col {
    pub id: Id<Column>,
    pub name: String,
    pub sql_name: String,
    pub kind: ColumnKind,
    pub at: At,
    pub place: String,
    pub list: Option<i64>,
    pub choices: Vec<ChoiceInfo>,
    pub deleted_at: Option<i64>,
    pub undo_until: Option<i64>,
    /// Of a relation: at most one row in a cell of the other side.
    pub other_one: bool,
}
impl Col {
    pub fn info(&self) -> ColumnInfo {
        ColumnInfo {
            id: self.id,
            name: self.name.clone(),
            sql_name: self.sql_name.clone(),
            settings: self.kind.clone(),
            place: self.place.clone(),
            choices: self.choices.clone(),
            undo_until: self.deleted_at.map(|d| d + KEPT).or(self.undo_until),
            gives: None,
        }
    }
    pub fn is_title(&self) -> bool {
        matches!(self.kind, ColumnKind::Title)
    }
    pub fn has_choices(&self) -> bool {
        matches!(self.kind, ColumnKind::Choice | ColumnKind::Choices)
    }
}
/// How [`ColumnRow`] keeps where the values are.
pub fn number_and_pairs(at: At) -> (Option<i64>, Option<i64>) {
    match at {
        At::Number(n) => (Some(n), None),
        At::Pairs(p) => (None, Some(p)),
        At::Links(l) => (None, Some(l.pairs)),
        At::Fixed(_) | At::Calc => (None, None),
    }
}
/// Where the values of a column are, and for relations whether the other side has at most one row in a cell.
pub fn place_of(q: &impl Reads, database: Id<Database>, id: Id<Column>, kind: &ColumnKind, number: Option<i64>, pairs: Option<i64>) -> Result<(At, bool)> {
    let ColumnKind::Relation { database: to, other, .. } = kind else { return Ok((query::at(kind, number, pairs)?, false)) };
    let pairs = pairs.ok_or_else(|| Error::internal("a relation has no table"))?;
    let mut l = Links { pairs, first: Links::is_first(id, *other), table: 0, title: 1, there: false };
    // Only in the same space, also if something went wrong before.
    let sql = "SELECT d.number, t.number, p.trashed_with IS NULL, (SELECT o.settings FROM folio__column o WHERE o.id = ?4) FROM folio__database d JOIN folio__page p ON p.id = d.page_id JOIN folio__column t ON t.id = ?2
               WHERE d.id = ?1 AND d.number IS NOT NULL AND p.home_id = (SELECT p.home_id FROM folio__database d JOIN folio__page p ON p.id = d.page_id WHERE d.id = ?3)";
    let Some(row) = q.read(sql, &[text(to), text(title_id(*to)), text(database), text(other)])?.pop() else { return Ok((At::Links(l), false)) };
    let mut v = Values::of(row);
    (l.table, l.title, l.there) = (v.next()?, v.next()?, v.next()?);
    let other = v.next::<Option<String>>()?.map(|s| kind_of(&s)).transpose()?;
    Ok((At::Links(l), matches!(other, Some(ColumnKind::Relation { one: true, .. }))))
}

/// A database with its columns.
#[derive(Debug, Clone)]
pub struct Table {
    pub id: Id<Database>,
    pub page: Id<Page>,
    pub number: i64,
    pub sql_name: String,
    /// "All pages": each of its rows is a page.
    pub is_home: bool,
    /// The title first, then in their order.
    pub columns: Vec<Col>,
    pub deleted: Vec<Col>,
}
impl Table {
    /// Only if it is in this space and not in the trash. The same check as [`Here::in_space`], for reading beside the transaction.
    pub fn in_space(q: &impl Reads, home: Id<HomeRow>, id: Id<Database>) -> Result<Table> {
        let there = q.read("SELECT 1 FROM folio__database d JOIN folio__page p ON p.id = d.page_id WHERE d.id = ?1 AND p.home_id = ?2 AND p.trashed_with IS NULL", &[text(id), text(home)])?;
        if there.is_empty() { Err(not_found()) } else { Table::load(q, id) }
    }
    /// No matter in which space it is.
    pub fn load(q: &impl Reads, id: Id<Database>) -> Result<Table> {
        let sql = "SELECT d.page_id, d.number, d.sql_name, p.kind = 'home' FROM folio__database d JOIN folio__page p ON p.id = d.page_id WHERE d.id = ?1 AND d.number IS NOT NULL";
        let mut d = Values::of(q.read(sql, &[text(id)])?.pop().ok_or_else(not_found)?);
        let mut t = Table { id, page: d.next()?, number: d.next()?, sql_name: d.next()?, is_home: d.next()?, columns: vec![], deleted: vec![] };
        let sql = "SELECT c.id, c.name, c.sql_name, c.settings, c.number, c.pairs, c.place, c.list, c.deleted_at, (SELECT max(o.until) FROM folio__old_column o WHERE o.column_id = c.id)
                   FROM folio__column c WHERE c.database_id = ?1 ORDER BY c.place, c.id";
        let mut choices: BTreeMap<Id<Column>, Vec<ChoiceInfo>> = BTreeMap::new();
        let of = "SELECT c.column_id, c.id, c.name, c.color, c.place FROM folio__choice c JOIN folio__column k ON k.id = c.column_id AND k.list = c.list WHERE k.database_id = ?1 ORDER BY c.place, c.id";
        for row in q.read(of, &[text(id)])? {
            let mut v = Values::of(row);
            choices.entry(v.next()?).or_default().push(ChoiceInfo { id: v.next()?, name: v.next()?, color: v.next()?, place: v.next()? });
        }
        for row in q.read(sql, &[text(id)])? {
            let mut v = Values::of(row);
            let (id, name, sql_name, kind) = (v.next()?, v.next()?, v.next()?, kind_of(&v.next::<String>()?)?);
            let (at, other_one) = place_of(q, t.id, id, &kind, v.next()?, v.next()?)?;
            let c = Col { id, name, sql_name, kind, at, other_one, place: v.next()?, list: v.next()?, choices: choices.remove(&id).unwrap_or_default(), deleted_at: v.next()?, undo_until: v.next()? };
            if c.deleted_at.is_some() { t.deleted.push(c) } else { t.columns.push(c) }
        }
        t.columns.sort_by_key(|c| !c.is_title());
        Ok(t)
    }

    pub fn name(&self) -> String {
        table(self.number)
    }
    pub fn column(&self, id: Id<Column>) -> Result<&Col> {
        self.columns.iter().find(|c| c.id == id).ok_or_else(not_found)
    }
    pub fn title(&self) -> Result<&Col> {
        self.columns.first().filter(|c| c.is_title()).ok_or_else(|| Error::internal("a database has no title"))
    }
    /// Also what the calculated ones give.
    pub fn infos(&self, q: &impl Reads, home: Id<HomeRow>) -> Result<Vec<ColumnInfo>> {
        let all = calc::of(q, home, self)?;
        Ok(self.columns.iter().map(|c| ColumnInfo { gives: all.get(&c.id).and_then(|c| c.gives).map(|g| g.name().into()), ..c.info() }).collect())
    }
    /// The databases that its relations lead to.
    pub fn linked(&self) -> Vec<Id<Database>> {
        self.columns.iter().filter_map(|c| links::side(&c.kind)).map(|s| s.0).collect()
    }
    /// The title of its page.
    pub fn shown_name(&self, h: &Here) -> Result<String> {
        Ok(h.tx.get::<PageRow>(&self.page)?.map(|p| p.title).filter(|t| !t.trim().is_empty()).unwrap_or("Untitled".into()))
    }
    /// Names in SQL that its columns have.
    pub fn sql_names(&self) -> BTreeSet<String> {
        self.columns.iter().chain(&self.deleted).map(|c| c.sql_name.clone()).collect()
    }
    pub fn is_calculated(&self) -> bool {
        self.columns.iter().any(|c| c.at == At::Calc)
    }
    /// For the SQL that `folio-core` builds. `people` are the ids of all members, sorted by name.
    pub fn query(&self, q: &impl Reads, home: Id<HomeRow>, people: &str) -> Result<Vec<query::Column>> {
        let mut calcs = calc::of(q, home, self)?;
        Ok(self.columns.iter().map(|c| {
            let calc = calcs.remove(&c.id);
            // Like a column that has such values.
            let kind = calc.as_ref().and_then(|c| c.gives).map_or(c.kind.clone(), |g| g.like());
            query::Column { id: c.id, kind, at: c.at, order: self.order(c, people), calc }
        }).collect())
    }
    /// The same without the calculated ones.
    fn stored(&self) -> Vec<query::Column> {
        self.columns.iter().filter(|c| c.at != At::Calc).map(|c| query::Column { id: c.id, kind: c.kind.clone(), at: c.at, order: self.order(c, ""), calc: None }).collect()
    }
    fn order(&self, c: &Col, people: &str) -> String {
        match c.kind {
            ColumnKind::Choice | ColumnKind::Choices => c.choices.iter().map(|c| c.id.to_string()).collect(),
            ColumnKind::People | ColumnKind::CreatedBy | ColumnKind::EditedBy => people.to_string(),
            _ => String::new(),
        }
    }

    pub fn views(&self, q: &impl Reads) -> Result<Vec<ViewInfo>> {
        let mut all = vec![];
        for row in q.read("SELECT settings FROM folio__view WHERE database_id = ?1", &[text(self.id)])? {
            let v: ViewInfo = serde_json::from_str(&Values::of(row).next::<String>()?).map_err(Error::internal)?;
            all.push(v);
        }
        all.sort_by(|a, b| (&a.place, a.id).cmp(&(&b.place, b.id)));
        Ok(all)
    }
    pub fn count(&self, q: &impl Reads) -> Result<i64> {
        Values::of(q.read(&format!("SELECT count(*) FROM {} r WHERE {SHOWN}", self.name()), &[])?.remove(0)).next()
    }

    /// Those that exist, in the order of `ids`, also from the trash. **Without calculated cells,** which can take long: see
    /// [`calc::fill_in`].
    pub fn rows(&self, q: &impl Reads, ids: &[Id<Page>]) -> Result<Vec<RowNow>> {
        if ids.is_empty() {
            return Ok(vec![]);
        }
        let columns = self.stored();
        let sql = format!(
            "SELECT r.id, r.place, r.template, r.copying, r.trashed_with, r.trashed_at, r.created_by, r.created_at, r.edited_by, r.edited_at, (SELECT p.icon FROM folio__page p WHERE p.id = r.id), (SELECT p.parent_id FROM folio__page p WHERE p.id = r.id),
               EXISTS(SELECT 1 FROM folio__block b WHERE b.page_id = r.id), (SELECT u.file_id FROM folio__file_use u CROSS JOIN folio__block b ON b.id = u.user WHERE u.page_id = r.id AND b.kind = 'image' ORDER BY b.place, b.id LIMIT 1){} FROM {} r WHERE r.id IN ({})",
            query::cells_sql(&columns), self.name(), marks(1, ids.len())
        );
        let mut all = BTreeMap::new();
        for row in q.read(&sql, &ids.iter().map(text).collect::<Vec<_>>())? {
            let mut v = Values::of(row);
            let id = v.next()?;
            all.insert(id, RowNow {
                id, place: v.next()?, template: v.next()?, copying: v.next()?, trashed_with: v.next()?, trashed_at: v.next()?, created_by: v.next()?, created_at: v.next()?,
                edited_by: v.next()?, edited_at: v.next()?, icon: v.next()?, parent: v.next::<Option<_>>()?.or((!self.is_home).then_some(self.page)), text: v.next()?, picture: v.next()?, cells: query::cells(&columns, v.rest())?.into_iter().collect(),
            });
        }
        Ok(ids.iter().filter_map(|i| all.remove(i)).collect())
    }
    pub fn row(&self, q: &impl Reads, id: Id<Page>) -> Result<Option<RowNow>> {
        Ok(self.rows(q, &[id])?.pop())
    }

    /// What the search finds in the cells.
    pub fn words(&self, cells: &Cells) -> String {
        let all = self.columns.iter().filter(|c| matches!(c.kind, ColumnKind::Text)).filter_map(|c| match cells.get(&c.id) {
            Some(Is::Text(t)) => Some(format!("{t}\n")),
            _ => None,
        });
        all.collect()
    }
    /// The names of files in these rows, and the titles of linked rows.
    pub fn titles<'a>(&self, q: &impl Reads, rows: impl IntoIterator<Item = &'a RowNow> + Clone) -> Result<BTreeMap<Id<Page>, String>> {
        let mut all = BTreeMap::new();
        for c in &self.columns {
            let sql = match c.at {
                At::Pairs(_) if matches!(c.kind, ColumnKind::Files) => "SELECT id, name FROM folio__file WHERE id IN".to_string(),
                At::Links(l) if l.there => format!("SELECT id, coalesce(c_{}, '') FROM {} WHERE id IN", l.title, table(l.table)),
                _ => continue,
            };
            let mut ids = BTreeSet::new();
            for r in rows.clone() {
                if let Some(Is::Many(some)) = r.cells.get(&c.id) {
                    ids.extend(some.iter());
                }
            }
            for some in ids.into_iter().collect::<Vec<_>>().chunks(1_000) {
                for row in q.read(&format!("{sql} ({})", marks(1, some.len())), &some.iter().map(text).collect::<Vec<_>>())? {
                    let mut v = Values::of(row);
                    all.insert(v.next()?, v.next()?);
                }
            }
        }
        Ok(all)
    }
}

pub type Cells = BTreeMap<Id<Column>, Is>;
/// A row as it is.
#[derive(Debug, Clone)]
pub struct RowNow {
    pub id: Id<Page>,
    pub place: String,
    pub template: bool,
    pub copying: bool,
    pub trashed_with: Option<Id<Page>>,
    pub trashed_at: Option<i64>,
    pub created_by: UserId,
    pub created_at: i64,
    pub edited_by: UserId,
    pub edited_at: i64,
    /// None if it is not a page yet.
    pub icon: Option<String>,
    pub parent: Option<Id<Page>>,
    pub text: bool,
    /// The first one in the text. Found over the files of the page, as these are few, and a text can have thousands of blocks.
    pub picture: Option<Id<Attached>>,
    pub cells: Cells,
}
impl RowNow {
    pub fn info(&self) -> RowInfo {
        RowInfo {
            id: self.id,
            cells: self.cells.iter().map(|(c, is)| (*c, is.cell())).collect(),
            text: self.text,
            picture: self.picture,
            icon: self.icon.clone().unwrap_or_default(),
            place: self.place.clone(),
        }
    }
    pub fn page(&self, t: &Table) -> PageInfo {
        PageInfo {
            id: self.id, kind: "page".into(), parent: self.parent, database: Some(t.id), title: self.title(t), icon: self.icon.clone().unwrap_or_default(), place: self.place.clone(), template: self.template,
            copying: self.copying, edited_by: self.edited_by, edited_at: self.edited_at,
        }
    }
    pub fn title(&self, t: &Table) -> String {
        match t.title().ok().and_then(|c| self.cells.get(&c.id)) {
            Some(Is::Text(t)) => t.clone(),
            _ => String::new(),
        }
    }
}

fn kind_of(json: &str) -> Result<ColumnKind> {
    serde_json::from_str(json).map_err(Error::internal)
}
pub fn json(v: &impl twodb_contract::serde::Serialize) -> Result<Json<serde_json::Value>> {
    serde_json::to_value(v).map(Json).map_err(Error::internal)
}

pub fn title_id(database: Id<Database>) -> Id<Column> {
    Id::derived("folio.title", &database.to_string())
}

//== Making tables
/// The number of a new table. None is ever used twice.
pub fn next_number(h: &Here) -> Result<i64> {
    let id = Id::from_bytes([1; 16]);
    if h.tx.get::<NumberRow>(&id)?.is_none() {
        let last = h.tx.runtime().tables()?.pop().unwrap_or(0);
        h.tx.insert(&NumberRow { id, next: last + 1 })?;
    }
    Ok(h.tx.edit(&id, |n: &mut NumberRow| n.next += 1)?.next - 1)
}
/// The number of a new column or list.
pub fn next_column(h: &Here, database: Id<Database>) -> Result<i64> {
    let n = h.tx.edit(&database, |d: &mut DatabaseRow| d.next_column += 1)?.next_column - 1;
    if n > EVER { Err(limit(format!("A database can have {EVER} columns in its life, also counting deleted and converted ones. Copy it to go on."))) } else { Ok(n) }
}
/// Makes the table of a database that has none, with its title and one view.
pub fn create(h: &Here, database: Id<Database>) -> Result<()> {
    let number = next_number(h)?;
    let new = NewTable::new("id")
        .needed("place", Kind::Text)
        .needed("created_at", Kind::Integer)
        .needed("created_by", Kind::Text)
        .needed("edited_at", Kind::Integer)
        .needed("edited_by", Kind::Text)
        .optional("trashed_at", Kind::Integer)
        .optional("trashed_with", Kind::Text)
        .preset("template", 0)
        .preset("copying", 0);
    h.tx.runtime().create(number, new)?;
    h.tx.runtime().add_index(number, &["place".into(), "id".into()])?;
    h.tx.runtime().add_index(number, &["trashed_at".into()])?;
    h.tx.edit(&database, |d: &mut DatabaseRow| d.number = Some(number))?;
    let at = make_place(h, database, number, &ColumnKind::Title)?;
    let (number, pairs) = number_and_pairs(at);
    h.tx.insert(&ColumnRow {
        id: title_id(database), database_id: database, name: "Name".into(), sql_name: "name".into(), number, pairs, list: None, settings: json(&ColumnKind::Title)?, place: "a0".into(), deleted_at: None,
    })
}
pub fn first_view(h: &Here, database: Id<Database>) -> Result<()> {
    let id: Id<View> = Id::derived("folio.view", &database.to_string());
    let view = ViewInfo { id, name: "Table".into(), kind: ViewKind::Table, filter: None, sort: vec![], group: None, columns: vec![], place: "a0".into() };
    h.tx.insert(&ViewRow { id, database_id: database, settings: json(&view)? })
}
/// The settings of a new type.
pub fn checked(kind: ColumnKind) -> Result<ColumnKind> {
    match cell::settings(kind)? {
        ColumnKind::Title => Err(folio_core::invalid("A database has exactly one title.")),
        kind => Ok(kind),
    }
}
/// Room for the values of a new column. Not for relations, see [`links::make`].
pub fn make_place(h: &Here, database: Id<Database>, table: i64, kind: &ColumnKind) -> Result<At> {
    // Also counts those that need no number, so that there is a limit.
    let n = next_column(h, database)?;
    if let Some(kind) = cell::stored_as(kind) {
        h.tx.runtime().add_column(table, n, kind)?;
        return Ok(At::Number(n));
    }
    if cell::has_many(kind) {
        let pairs = next_number(h)?;
        h.tx.runtime().create(pairs, NewTable::keyed(&["row", "value"]))?;
        return Ok(At::Pairs(pairs));
    }
    query::at(kind, None, None)
}

//== Choices
pub fn insert_choices(h: &Here, column: Id<Column>, list: i64, all: &[ChoiceInfo]) -> Result<()> {
    for c in all {
        h.tx.insert(&ChoiceRow { id: c.id, column_id: column, list, name: c.name.clone(), color: c.color.clone(), place: c.place.clone() })?;
    }
    Ok(())
}
/// The id of a choice that is made from a text. So the same text in the same list always gives the same one.
pub fn choice_id(column: Id<Column>, list: i64, name: &str) -> Id<Choice> {
    Id::derived("folio.choice", &format!("{column}/{list}/{name}"))
}


/// A name for own SQL that no other has: small letters, digits and `_`.
pub fn sql_name(name: &str, other: &str, taken: &BTreeSet<String>) -> String {
    let mut all = String::new();
    for c in folio_core::text::key(name).chars() {
        if c.is_ascii_alphanumeric() {
            all.push(c);
        } else if !all.is_empty() && !all.ends_with('_') {
            all.push('_');
        }
    }
    all.truncate(40);
    let all = all.trim_end_matches('_');
    let first = if all.is_empty() || all.starts_with(|c: char| c.is_ascii_digit()) { format!("{other}{}{all}", if all.is_empty() { "" } else { "_" }) } else { all.to_string() };
    let free = |n: &String| check_sql_name(n).is_ok() && !taken.contains(n);
    if free(&first) {
        return first;
    }
    (2..).map(|i| format!("{first}_{i}")).find(free).unwrap_or_default()
}
/// Words of SQL that are no names without quotes. Somebody who presses or types such a name would only get a mistake.
const WORDS: &[&str] = &[
    "add", "all", "alter", "always", "and", "as", "autoincrement", "between", "case", "cast", "check", "collate", "commit", "constraint", "create",
    "current_date", "current_time", "current_timestamp", "default", "deferrable", "delete", "distinct", "drop", "else", "escape", "except", "exists",
    "false", "filter", "foreign", "from", "generated", "group", "having", "in", "index", "insert", "intersect", "into", "is", "isnull", "join",
    "limit", "materialized", "not", "nothing", "notnull", "null", "oid", "on", "or", "order", "over", "primary", "raise", "references", "returning",
    "rowid", "select", "set", "table", "then", "to", "transaction", "true", "union", "unique", "update", "using", "values", "when", "where", "window",
];
/// One that a user has chosen.
pub fn check_sql_name(name: &str) -> Result<()> {
    let good = name.starts_with(|c: char| c.is_ascii_lowercase()) && name.len() <= 60 && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_') && !name.contains("__");
    // These are in each view and in those for several values.
    if good && !["id", "row", "other", "value"].contains(&name)&& !WORDS.contains(&name) && twodb_contract::good_foreign_name(name) {
        Ok(())
    } else {
        Err(folio_core::invalid("A name in SQL has only small letters, digits and _, starts with a letter, and is not one that SQL needs itself."))
    }
}
