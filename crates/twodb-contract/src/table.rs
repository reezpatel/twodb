//! Describes tables. The SDK reads and writes them; the kernel creates them.
use crate::{ContractInfo, Error, Id, Result, SpaceId};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{fmt, marker::PhantomData};

/// A value as the database stores it.
#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Null,
    Integer(i64),
    Real(f64),
    Text(String),
    Blob(Vec<u8>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Integer,
    Real,
    Text,
    Blob,
}
impl Kind {
    #[doc(hidden)]
    pub fn sql(self) -> &'static str {
        match self {
            Kind::Integer => "INTEGER",
            Kind::Real => "REAL",
            Kind::Text => "TEXT",
            Kind::Blob => "BLOB",
        }
    }
}

/// How offline edits of the same column are combined.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Merge {
    Last,
    Max,
    Sum,
}

#[derive(Debug, Clone, Copy)]
pub struct ColumnInfo {
    pub name: &'static str,
    pub kind: Kind,
    pub nullable: bool,
    /// Part of the row's id.
    pub id: bool,
    pub merge: Merge,
    pub index: bool,
    pub file: bool,
}

/// Who may see a row.
#[derive(Debug, Clone, Copy)]
pub enum Visible {
    /// Every member of the workspace.
    Workspace,
    /// The user in the owner column.
    Owner,
    /// Users with a row in table `members` whose column `theirs` equals `own` of this row.
    Members { members: fn() -> TableInfo, theirs: &'static str, own: &'static str },
    /// Whoever sees the parent, whose id is in column `own`.
    Parent { parent: fn() -> TableInfo, own: &'static str },
    /// Only the plugin's own code.
    Server,
}

#[derive(Debug, Clone, Copy)]
pub struct TableInfo {
    pub plugin: &'static str,
    /// Without the plugin, e.g. `item`.
    pub name: &'static str,
    pub columns: &'static [ColumnInfo],
    pub visible: Visible,
    /// The column with the user a row belongs to.
    pub owner: Option<&'static str>,
    /// Rows are in one or more spaces.
    pub spaces: bool,
    /// Apps have it offline.
    pub sync: bool,
    /// Apps only keep rows whose column has a time from the last so many days.
    pub window: Option<(&'static str, u32)>,
    /// Each has several columns, in this order. Those of one column are in `columns`.
    pub indexes: &'static [&'static [&'static str]],
    /// Retired synced columns remain in the wire/storage schema, never in the Rust row or its JSON.
    /// This lets existing encrypted device databases open without a destructive migration.
    pub storage: &'static [ColumnInfo],
    /// Of a row.
    #[doc(hidden)]
    pub schema: fn(&mut schemars::SchemaGenerator) -> schemars::Schema,
}

impl TableInfo {
    /// The name in the database, e.g. `example__item`.
    pub fn full_name(&self) -> String {
        format!("{}__{}", self.plugin.replace('-', "_"), self.name)
    }
    /// The table that says in which spaces a row is. Columns: `item`, `space`.
    pub fn space_table(&self) -> String {
        self.full_name() + "__space"
    }
    /// The column with the number SQLite has for a row. That of a synced table is written out. That of others stays the same
    /// too, also after a `VACUUM`, as they have an index for their ids. There is a test for this.
    #[doc(hidden)]
    pub fn row_number(&self) -> &'static str {
        if self.sync { "_id" } else { "rowid" }
    }
    /// SQL that is true if user `?1` may see row `row`.
    #[doc(hidden)]
    pub fn visible_sql(&self, row: &str) -> String {
        match self.visible {
            Visible::Workspace | Visible::Server => "1".into(),
            Visible::Owner => format!("{row}.{} = ?1", self.owner.unwrap_or_default()),
            Visible::Members { members, theirs, own } => {
                let m = members();
                format!(
                    "EXISTS(SELECT 1 FROM {} m WHERE m.{theirs} = {row}.{own} AND m.{} = ?1)",
                    m.full_name(),
                    m.owner.unwrap_or_default()
                )
            }
            Visible::Parent { parent, own } => {
                let (p, up) = (parent(), format!("{row}p"));
                format!("EXISTS(SELECT 1 FROM {} {up} WHERE {up}.id = {row}.{own} AND {})", p.full_name(), p.visible_sql(&up))
            }
        }
    }

    /// For rows that create the access themselves: a new conversation and its members. The new
    /// row `r` does not count as proof, or everybody could add themselves to any conversation.
    #[doc(hidden)]
    pub fn first_member_sql(&self) -> Option<String> {
        let Visible::Members { members, theirs, own } = self.visible else { return None };
        let m = members();
        let (name, user) = (m.full_name(), m.owner.unwrap_or_default());
        let itself = name == self.full_name();
        if !itself && own != "id" {
            return None;
        }
        let (not_this, first) = if itself {
            let same: Vec<_> = self.id_columns().map(|c| format!("m.{c} IS r.{c}")).collect();
            (format!(" AND NOT ({})", same.join(" AND ")), format!("r.{user} = ?1 AND "))
        } else {
            Default::default()
        };
        let others = format!("SELECT 1 FROM {name} m WHERE m.{theirs} = r.{own}{not_this}");
        Some(format!("(({first}NOT EXISTS({others})) OR EXISTS({others} AND m.{user} = ?1))"))
    }

    pub fn id_columns(&self) -> impl Iterator<Item = &'static str> + use<> {
        self.columns.iter().filter(|c| c.id).map(|c| c.name)
    }
}

/// A type that can be a column.
#[diagnostic::on_unimplemented(
    message = "`{Self}` cannot be a column",
    note = "possible are String, bool, i64, i32, u32, f64, Vec<u8>, Id<..>, FileId, Option of these, and Json<..> for your own #[data] types"
)]
pub trait ColumnValue: Sized {
    const KIND: Kind;
    const NULLABLE: bool = false;
    #[doc(hidden)]
    const FILE: bool = false;
    fn to_value(&self) -> Value;
    fn from_value(v: Value) -> Result<Self>;
}

fn wrong<T>(v: impl fmt::Debug) -> Result<T> {
    Err(Error::internal(format!("the database has {v:?}, which is not a {}", std::any::type_name::<T>())))
}

impl ColumnValue for String {
    const KIND: Kind = Kind::Text;
    fn to_value(&self) -> Value {
        Value::Text(self.clone())
    }
    fn from_value(v: Value) -> Result<Self> {
        if let Value::Text(s) = v { Ok(s) } else { wrong(v) }
    }
}
impl ColumnValue for f64 {
    const KIND: Kind = Kind::Real;
    fn to_value(&self) -> Value {
        Value::Real(*self)
    }
    fn from_value(v: Value) -> Result<Self> {
        if let Value::Real(n) = v { Ok(n) } else { wrong(v) }
    }
}
impl ColumnValue for bool {
    const KIND: Kind = Kind::Integer;
    fn to_value(&self) -> Value {
        Value::Integer(*self as i64)
    }
    fn from_value(v: Value) -> Result<Self> {
        if let Value::Integer(n) = v { Ok(n != 0) } else { wrong(v) }
    }
}
macro_rules! integers {
    ($($t:ty)*) => { $(impl ColumnValue for $t {
        const KIND: Kind = Kind::Integer;
        fn to_value(&self) -> Value {
            Value::Integer((*self).into())
        }
        fn from_value(v: Value) -> Result<Self> {
            match v {
                Value::Integer(n) => n.try_into().or_else(|_| wrong(n)),
                v => wrong(v),
            }
        }
    })* };
}
integers!(i64 i32 u32);
/// Empty and null are the same.
impl ColumnValue for Vec<u8> {
    const KIND: Kind = Kind::Blob;
    const NULLABLE: bool = true;
    fn to_value(&self) -> Value {
        Value::Blob(self.clone())
    }
    fn from_value(v: Value) -> Result<Self> {
        match v {
            Value::Blob(b) => Ok(b),
            Value::Null => Ok(vec![]),
            v => wrong(v),
        }
    }
}
impl<T> ColumnValue for Id<T> {
    const KIND: Kind = Kind::Text;
    fn to_value(&self) -> Value {
        Value::Text(self.to_string())
    }
    fn from_value(v: Value) -> Result<Self> {
        match &v {
            Value::Text(s) => s.parse().or_else(|_| wrong(v)),
            _ => wrong(v),
        }
    }
}
impl<T: ColumnValue> ColumnValue for Option<T> {
    const KIND: Kind = T::KIND;
    const FILE: bool = T::FILE;
    const NULLABLE: bool = true;
    fn to_value(&self) -> Value {
        self.as_ref().map_or(Value::Null, T::to_value)
    }
    fn from_value(v: Value) -> Result<Self> {
        if v == Value::Null { Ok(None) } else { T::from_value(v).map(Some) }
    }
}

/// Stores any `#[data]` type in one column, as JSON. Two offline edits of it are not combined.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Json<T>(pub T);

impl<T: Serialize + DeserializeOwned + Default> ColumnValue for Json<T> {
    const KIND: Kind = Kind::Text;
    fn to_value(&self) -> Value {
        Value::Text(serde_json::to_string(&self.0).expect("plain data"))
    }
    /// Rows from before the column existed have an empty text.
    fn from_value(v: Value) -> Result<Self> {
        match &v {
            Value::Text(s) if s.is_empty() => Ok(Json(T::default())),
            Value::Text(s) => serde_json::from_str(s).map(Json).or_else(|_| wrong(v)),
            _ => wrong(v),
        }
    }
}

/// The id of a row: an `Id`, or several columns together.
#[diagnostic::on_unimplemented(
    message = "`{Self}` cannot be the id of a row",
    note = "use `Id<..>`; only an id of several columns may also contain `String`"
)]
pub trait Key: Send + 'static {
    fn values(&self) -> Vec<Value>;
}
#[diagnostic::on_unimplemented(message = "`{Self}` cannot be part of an id", note = "use `Id<..>` or `String`")]
pub trait KeyPart: ColumnValue + Send + 'static {}
impl<T: 'static> KeyPart for Id<T> {}
impl KeyPart for String {}

impl<T: 'static> Key for Id<T> {
    fn values(&self) -> Vec<Value> {
        vec![self.to_value()]
    }
}
impl<A: KeyPart, B: KeyPart> Key for (A, B) {
    fn values(&self) -> Vec<Value> {
        vec![self.0.to_value(), self.1.to_value()]
    }
}
impl<A: KeyPart, B: KeyPart, C: KeyPart> Key for (A, B, C) {
    fn values(&self) -> Vec<Value> {
        vec![self.0.to_value(), self.1.to_value(), self.2.to_value()]
    }
}

/// Implemented by `#[table]`.
pub trait Row: Clone + Send + 'static {
    type Contract: ContractInfo;
    type Key: Key;
    fn info() -> TableInfo;
    fn key(&self) -> Self::Key;
    /// In the order of the columns.
    fn values(&self) -> Vec<Value>;
    fn from_values(values: Vec<Value>) -> Result<Self>;

    /// All rows the caller may see. Narrow it with `filter`, `order` and `limit`.
    fn query() -> Query<Self> {
        Query { filter: None, search: None, order: vec![], limit: None, all_spaces: false, in_spaces: None, row: PhantomData }
    }
}

/// A table with `sync`.
#[diagnostic::on_unimplemented(
    message = "`{Self}` has no `sync`",
    note = "only synced tables belong in `contract!`; register others with r.table::<{Self}>()"
)]
pub trait Synced: Row {}
/// A table without `sync`.
#[diagnostic::on_unimplemented(message = "`{Self}` is synced", note = "synced tables come from `contract!`; they are not registered")]
pub trait ServerOnly: Row {}

/// The tables named in `contract!`.
#[diagnostic::on_unimplemented(
    message = "`{Self}` is not listed in `contract!`",
    note = "add it: contract!(\"..\", tables = [{Self}, ..])"
)]
pub trait ListedTable {}
#[doc(hidden)]
pub const fn listed_table<T: ListedTable>() {}
#[doc(hidden)]
pub const fn synced<T: Synced>() -> fn() -> TableInfo {
    T::info
}
/// Only compiles if both columns have the same type.
#[doc(hidden)]
pub const fn same_type<A, B, T>(_: Column<A, T>, _: Column<B, T>) {}

/// A column of table `R`, e.g. `ItemRow::TITLE`.
pub struct Column<R, T> {
    name: &'static str,
    types: PhantomData<fn() -> (R, T)>,
}
impl<R, T> Clone for Column<R, T> {
    fn clone(&self) -> Self {
        *self
    }
}
impl<R, T> Copy for Column<R, T> {}

impl<R, T> Column<R, T> {
    #[doc(hidden)]
    pub const fn new(name: &'static str) -> Self {
        Column { name, types: PhantomData }
    }
    #[doc(hidden)]
    pub fn name(self) -> &'static str {
        self.name
    }
    pub fn asc(self) -> Order<R> {
        Order { sql: format!("r.{}", self.name), row: PhantomData }
    }
    pub fn desc(self) -> Order<R> {
        Order { sql: format!("r.{} DESC", self.name), row: PhantomData }
    }
}
impl<R, T: ColumnValue> Column<R, T> {
    fn compare(self, with: &str, v: impl Into<T>) -> Filter<R> {
        Filter { sql: format!("r.{} {with} ?", self.name), values: vec![v.into().to_value()], row: PhantomData }
    }
    /// `eq(None)` finds rows without a value.
    pub fn eq(self, v: impl Into<T>) -> Filter<R> {
        self.compare("IS", v)
    }
    pub fn ne(self, v: impl Into<T>) -> Filter<R> {
        self.compare("IS NOT", v)
    }
    pub fn lt(self, v: impl Into<T>) -> Filter<R> {
        self.compare("<", v)
    }
    pub fn le(self, v: impl Into<T>) -> Filter<R> {
        self.compare("<=", v)
    }
    pub fn gt(self, v: impl Into<T>) -> Filter<R> {
        self.compare(">", v)
    }
    pub fn ge(self, v: impl Into<T>) -> Filter<R> {
        self.compare(">=", v)
    }
    /// Any number of values.
    pub fn is_in(self, all: impl IntoIterator<Item = T>) -> Filter<R> {
        let values: Vec<_> = all.into_iter().map(|v| v.to_value()).collect();
        // SQLite takes only 32,766 values one by one.
        if values.len() > 1000 {
            let one = |v: &Value| match v {
                Value::Null => Some(serde_json::Value::Null),
                Value::Integer(n) => Some((*n).into()),
                Value::Real(n) => Some((*n).into()),
                Value::Text(s) => Some(s.clone().into()),
                Value::Blob(_) => None,
            };
            if let Some(list) = values.iter().map(one).collect::<Option<Vec<_>>>() {
                let list = Value::Text(serde_json::Value::from(list).to_string());
                return Filter {
                    sql: format!("r.{} IN (SELECT value FROM json_each(?))", self.name),
                    values: vec![list],
                    row: PhantomData,
                };
            }
        }
        Filter { sql: format!("r.{} IN ({})", self.name, vec!["?"; values.len()].join(",")), values, row: PhantomData }
    }

    fn compare_column(self, with: &str, other: Self) -> Filter<R> {
        Filter { sql: format!("r.{} {with} r.{}", self.name, other.name), values: vec![], row: PhantomData }
    }
    /// Both columns have the same value, or both have none.
    pub fn eq_column(self, other: Self) -> Filter<R> {
        self.compare_column("IS", other)
    }
    pub fn ne_column(self, other: Self) -> Filter<R> {
        self.compare_column("IS NOT", other)
    }
    /// Compares two columns of the same row, e.g. `ThreadRow::LAST_AT.gt_column(ThreadRow::SEEN_AT)`. Like the
    /// next ones, never true if one of them has no value.
    pub fn gt_column(self, other: Self) -> Filter<R> {
        self.compare_column(">", other)
    }
    pub fn ge_column(self, other: Self) -> Filter<R> {
        self.compare_column(">=", other)
    }
    pub fn lt_column(self, other: Self) -> Filter<R> {
        self.compare_column("<", other)
    }
    pub fn le_column(self, other: Self) -> Filter<R> {
        self.compare_column("<=", other)
    }
}
impl<R, T: ColumnValue> Column<R, Option<T>> {
    /// The same as `eq(None)`.
    pub fn is_null(self) -> Filter<R> {
        Filter { sql: format!("r.{} IS NULL", self.name), values: vec![], row: PhantomData }
    }
    pub fn is_not_null(self) -> Filter<R> {
        Filter { sql: format!("r.{} IS NOT NULL", self.name), values: vec![], row: PhantomData }
    }
}
impl<R> Column<R, String> {
    /// Texts that start with this, also with other capitals for the letters A to Z. `%` and `_` are ordinary
    /// characters. It looks at every row that the other conditions leave over, so for long texts use a search.
    pub fn starts_with(self, text: &str) -> Filter<R> {
        starts_with(self.name, text)
    }
}
impl<R> Column<R, Option<String>> {
    /// See [`Column::starts_with`]. Rows without a value never match.
    pub fn starts_with(self, text: &str) -> Filter<R> {
        starts_with(self.name, text)
    }
}
/// Not `LIKE`, which needs escaping and refuses long texts.
fn starts_with<R>(column: &str, text: &str) -> Filter<R> {
    let values = vec![Value::Integer(text.chars().count() as i64), Value::Text(text.into())];
    Filter { sql: format!("substr(r.{column}, 1, ?) = ? COLLATE NOCASE"), values, row: PhantomData }
}

/// A condition, e.g. `ItemRow::VIEWS.gt(5).or(ItemRow::TITLE.eq("a"))`.
pub struct Filter<R> {
    sql: String,
    values: Vec<Value>,
    row: PhantomData<fn() -> R>,
}
impl<R> Filter<R> {
    fn join(mut self, word: &str, other: Self) -> Self {
        self.sql = format!("({} {word} {})", self.sql, other.sql);
        self.values.extend(other.values);
        self
    }
    pub fn and(self, other: Self) -> Self {
        self.join("AND", other)
    }
    pub fn or(self, other: Self) -> Self {
        self.join("OR", other)
    }
    #[doc(hidden)]
    pub fn sql(&self) -> (&str, &[Value]) {
        (&self.sql, &self.values)
    }
}

pub struct Order<R> {
    sql: String,
    row: PhantomData<fn() -> R>,
}

/// Which rows to read.
pub struct Query<R> {
    filter: Option<Filter<R>>,
    search: Option<String>,
    order: Vec<String>,
    limit: Option<(u32, u32)>,
    all_spaces: bool,
    in_spaces: Option<Vec<SpaceId>>,
    row: PhantomData<fn() -> R>,
}
impl<R> Query<R> {
    /// Called twice, both conditions must be true.
    pub fn filter(mut self, f: Filter<R>) -> Self {
        self.filter = Some(match self.filter {
            Some(old) => old.and(f),
            None => f,
        });
        self
    }
    /// Only rows with all these words, as a person types them: `invoice "annual report" berl*`. Upper case
    /// and accents make no difference. Nothing is found if there is no word in it. The table needs
    /// `r.search` in the plugin. For the newest first, add an `order`.
    pub fn search(mut self, text: impl Into<String>) -> Self {
        self.search = Some(text.into());
        self
    }
    /// Called twice, the second one decides between equal rows.
    pub fn order(mut self, o: Order<R>) -> Self {
        self.order.push(o.sql);
        self
    }
    pub fn limit(mut self, rows: u32) -> Self {
        self.limit = Some((rows, self.limit.map_or(0, |l| l.1)));
        self
    }
    /// Skips rows. Use it together with `limit`.
    pub fn skip(mut self, rows: u32) -> Self {
        self.limit = Some((self.limit.map_or(u32::MAX, |l| l.0), rows));
        self
    }
    /// Also rows in spaces that the user did not select.
    pub fn all_spaces(mut self) -> Self {
        self.all_spaces = true;
        self
    }
    /// Rows in any of these spaces, no matter what is selected.
    pub fn in_spaces(mut self, spaces: &[SpaceId]) -> Self {
        self.in_spaces = Some(spaces.to_vec());
        self
    }
    #[doc(hidden)]
    pub fn searched(&self) -> Option<&str> {
        self.search.as_deref()
    }
    #[doc(hidden)]
    pub fn given_spaces(&self) -> Option<&[SpaceId]> {
        self.in_spaces.as_deref()
    }
    #[doc(hidden)]
    pub fn parts(&self) -> (Option<&Filter<R>>, &[String], Option<(u32, u32)>, bool) {
        (self.filter.as_ref(), &self.order, self.limit, self.all_spaces)
    }
}
