//! What several methods use.
use serde_json::Value;
use std::collections::BTreeMap;
use twodb_contract::prelude::*;

//== Ids and shared types
/// Only names for ids. The tables themselves stay on the server.
pub struct Page;
pub struct Block;
pub struct Database;
pub struct Column;
pub struct Choice;
pub struct View;
/// A file of a block or cell.
pub struct Attached;
pub struct PageVersion;
pub struct Export;

#[data]
pub struct PageInfo {
    pub id: Id<Page>,
    /// page, database, or home: the hidden database "All pages" of the space.
    pub kind: String,
    /// The page it is under. For a row: the page of its database.
    pub parent: Option<Id<Page>>,
    /// Where its properties are: the database it is a row of, else "All pages". None for databases.
    pub database: Option<Id<Database>>,
    pub title: String,
    pub icon: String,
    /// Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them.
    pub place: String,
    pub template: bool,
    /// Not complete yet, and cannot be edited.
    pub copying: bool,
    pub edited_by: UserId,
    pub edited_at: i64,
}
#[data]
pub struct BlockInfo {
    pub id: Id<Block>,
    /// text, heading, bullet, number, todo, toggle, quote, callout, code, divider, image, file, page, database, sql
    pub kind: String,
    /// How far it is moved in, 0 to 8. Lists are not nested, so two people can edit two points of one list.
    pub depth: u32,
    /// Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them.
    pub place: String,
    /// Depends on `kind`. Most have `{"text": [{"text": "Hello", "marks": ["bold"]}]}`, where `marks` may be missing; a heading
    /// also has `"level"` 1 to 3, a todo `"done"`, a callout `"icon"`. code: `{"code", "language"}`, divider: `{}`, page:
    /// `{"page": id}`, database: `{"database": id, "view": id}`, sql: `{"sql", "title"}`, image and file: `{"file": id,
    /// "name"}`. Other fields are refused.
    pub content: Value,
    /// Of a new block: 0.
    pub version: i64,
    pub edited_by: UserId,
}
#[data]
pub struct ColumnInfo {
    pub id: Id<Column>,
    pub name: String,
    /// The name in own SQL. Stays when the column is renamed.
    pub sql_name: String,
    pub settings: ColumnKind,
    pub place: String,
    pub choices: Vec<ChoiceInfo>,
    /// Until when the last change of type can be undone.
    pub undo_until: Option<i64>,
    /// Only of rollups and formulas: text, number, checkbox, day or time. So it has the filters, groups and totals of such a column. None
    /// if it has no result, then each of its cells is a `Problem` with the reason.
    pub gives: Option<String>,
}
#[data]
pub enum ColumnKind {
    Title,
    Text,
    Number { decimals: u32, unit: String },
    Checkbox,
    /// `2026-12-31`
    Day,
    /// Milliseconds since 1970.
    Time,
    Choice,
    Choices,
    People,
    Link,
    Files,
    /// `other` is the column in the other database that shows the same links. For a new relation it is a new id, and that column is made too.
    /// Only `one` can be changed later.
    Relation { database: Id<Database>, other: Id<Column>, /** At most one row in a cell of this column. */ one: bool },
    /// count, filled, empty, unique, sum, average, smallest, largest, percent_checked, all (every value, as text)
    Rollup { relation: Id<Column>, column: Id<Column>, how: String },
    /// Columns are written as `{id}`, so renaming one changes nothing. See the README for the language.
    Formula { text: String },
    CreatedAt,
    CreatedBy,
    EditedAt,
    EditedBy,
}
#[data]
pub struct ChoiceInfo { pub id: Id<Choice>, pub name: String, pub color: String, /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */ pub place: String }
/// The value of a cell. Empty cells are left out.
#[data]
pub enum Cell { Text(String), Number(f64), Yes(bool), Time(i64), Many(Vec<String>), Problem(String) }
#[data]
pub enum Filter {
    All(Vec<Filter>),
    Any(Vec<Filter>),
    /// is, is_not, contains, contains_not, starts_with, less, more, from, to, any_of, all_of, none_of, empty, not_empty
    One { column: Id<Column>, how: String, value: Option<FilterValue> },
}
#[data]
pub enum FilterValue {
    Fixed(Cell),
    /// So many days after today, or before it if negative. "Due this week" stays right tomorrow.
    FromToday(i32),
    /// Whoever looks at it.
    Me,
}
#[data]
pub struct Sort { pub column: Id<Column>, pub down: bool }
#[data]
pub struct ShownColumn { pub column: Id<Column>, pub width: u32, /** Below the column: like the `how` of a rollup. */ pub total: Option<String> }
#[data]
pub struct ViewInfo {
    pub id: Id<View>,
    pub name: String,
    pub kind: ViewKind,
    pub filter: Option<Filter>,
    /// Empty: the order the users have made by dragging.
    pub sort: Vec<Sort>,
    pub group: Option<Group>,
    pub columns: Vec<ShownColumn>,
    /// Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them.
    pub place: String,
}
#[data]
pub enum ViewKind {
    Table,
    /// Needs `group`.
    Board,
    List,
    /// The picture is the first of this column, or the first in the text.
    Gallery { picture: Option<Id<Column>> },
    /// `from` and `to` are days or times.
    Calendar { from: Id<Column>, to: Option<Id<Column>> },
}
#[data]
pub struct Group { pub column: Id<Column>, /** day, week, month, year; only for days and times */ pub by: Option<String>, pub hide_empty: bool }
#[data]
pub struct RowInfo {
    pub id: Id<Page>,
    pub cells: BTreeMap<Id<Column>, Cell>,
    /// The row is also a page. This says whether something is written on it.
    pub text: bool,
    /// The first picture in this text, for `folio.file.link`. A gallery without a column for its picture shows it.
    pub picture: Option<Id<Attached>>,
    pub icon: String,
    pub place: String,
}
