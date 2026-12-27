use crate::*;
use serde_json::Value;
use std::collections::BTreeMap;

macro_rules! gives { ($($t:ty => $o:ty),* $(,)?) => { $(impl Returns for $t { type Output = $o; type Error = Error; })* } }

//== Start
/// The pages of the space, without their text and without the rows of databases. Makes "All pages" if the space is new here.
#[method("folio.start", public)]
pub struct Start {}
#[data]
pub struct Overview { /** "All pages" */ pub home: Id<Database>, pub pages: Vec<PageInfo>, /** Of this user. */ pub favorites: Vec<Favorite> }
#[data]
pub struct Favorite { pub page: Id<Page>, pub place: String }
gives!(Start => Overview);

//== Pages
/// The caller chooses the id, so sending it again is safe.
#[method("folio.page.create", public)]
pub struct CreatePage { pub id: Id<Page>, pub parent: Option<Id<Page>>, pub title: String, pub icon: String, pub place: String }
#[method("folio.page.change", public)]
pub struct ChangePage { pub id: Id<Page>, pub title: Option<String>, pub icon: Option<String>, pub template: Option<bool> }
/// Into a database or out of it, a page gets other properties. Changes nothing.
#[method("folio.page.preview_move", public)]
pub struct PreviewMove { pub id: Id<Page>, pub parent: Option<Id<Page>> }
#[data]
pub struct MovePreview {
    /// Properties with the same name and type go along. These have none there.
    pub lost: Vec<LostProperty>,
}
#[data]
pub struct LostProperty { pub name: String, pub pages: u64 }
/// `agreed`: how many values may be lost.
#[method("folio.page.move", public)]
pub struct MovePage { pub id: Id<Page>, pub parent: Option<Id<Page>>, pub place: String, pub agreed: u64 }
/// A page with what is under it. Also makes a page from a template: then `{{today}}` and `{{me}}` in titles and text are replaced. `rows`: with
/// the rows of its databases.
#[method("folio.page.copy", public)]
pub struct CopyPage { pub from: Id<Page>, pub id: Id<Page>, pub parent: Option<Id<Page>>, pub place: String, pub rows: bool, /** For `{{today}}`. Without it, the day in UTC */ pub today: Option<String> }
#[method("folio.page.get", public)]
pub struct GetPage { pub id: Id<Page>, /** For `today()` in its properties. Without it, the day in UTC */ pub today: Option<String> }
#[data]
pub struct PageText { pub page: PageInfo, pub path: Vec<PageInfo>, pub blocks: Vec<BlockInfo>, /** Its properties. None for databases. */ pub row: Option<RowInfo>, /** Of its properties. */ pub columns: Vec<ColumnInfo>, /** Of all pages and rows that the text and the properties link to. One that is missing is gone or in the trash. */ pub titles: BTreeMap<Id<Page>, String> }
/// Each group is saved completely or not at all, so a block that was split is never saved by half. Groups do not wait for each other.
#[method("folio.page.write", public)]
pub struct WriteBlocks { pub page: Id<Page>, pub groups: Vec<Vec<BlockChange>> }
#[data]
pub enum BlockChange {
    Add { block: BlockInfo },
    /// `version` is the one that was edited.
    Edit { id: Id<Block>, version: i64, kind: String, depth: u32, content: Value },
    Move { id: Id<Block>, place: String },
    Delete { id: Id<Block>, version: i64 },
}
#[data]
pub enum Written {
    Saved { versions: Vec<(Id<Block>, i64)> },
    /// Somebody else was faster. These are the blocks as they are now; one that is missing was deleted.
    Conflict { now: Vec<BlockInfo> },
    Refused { code: String, message: String },
}
#[method("folio.page.trash", public)]
pub struct TrashPages { pub ids: Vec<Id<Page>> }
#[method("folio.page.restore", public)]
pub struct RestorePages { pub ids: Vec<Id<Page>> }
#[method("folio.trash.list", public)]
pub struct ListTrash {}
#[data]
pub struct Trashed { pub page: PageInfo, pub under_it: u32, pub rows: u64, pub until: i64 }
/// For good, only from the trash.
#[method("folio.page.delete", public, interactive_only)]
pub struct DeletePage { pub id: Id<Page> }
#[method("folio.favorite.set", public)]
pub struct SetFavorite { pub page: Id<Page>, /** None: not any more */ pub place: Option<String> }
/// Pages with a link to this one.
#[method("folio.page.backlinks", public)]
pub struct Backlinks { pub id: Id<Page> }
#[data]
pub struct Backlink { pub page: PageInfo, pub part: String }

//== Versions and export
#[method("folio.version.list", public)]
pub struct ListVersions { pub page: Id<Page> }
#[data]
pub struct VersionInfo { pub id: Id<PageVersion>, pub at: i64, /** Who wrote since the version before. */ pub by: Vec<UserId>, pub title: String }
#[method("folio.version.get", public)]
pub struct GetVersion { pub id: Id<PageVersion> }
#[data]
pub struct OldText { pub version: VersionInfo, pub blocks: Vec<BlockInfo> }
/// What is on the page now becomes a version first, so this can be undone too.
#[method("folio.version.restore", public)]
pub struct RestoreVersion { pub id: Id<PageVersion> }
/// One page as Markdown, one database as CSV, or everything below too, as ZIP.
#[method("folio.export.start", public)]
pub struct StartExport { pub id: Id<Export>, pub page: Id<Page>, pub below: bool, /** For a CSV: only what this view shows */ pub view: Option<Id<View>>, pub today: String }
#[method("folio.export.get", public)]
pub struct GetExport { pub id: Id<Export> }
#[data]
pub enum ExportState { Working { pages: u32 }, Ready { link: String, /** Files that did not fit */ left_out: Vec<String> }, Failed { message: String } }
gives!(SetFavorite => (), Backlinks => Vec<Backlink>, ListVersions => Vec<VersionInfo>, GetVersion => OldText, RestoreVersion => PageText, StartExport => (), GetExport => ExportState);
gives!(CreatePage => PageInfo, ChangePage => PageInfo, PreviewMove => MovePreview, MovePage => (), CopyPage => PageInfo, GetPage => PageText, WriteBlocks => Vec<Written>, TrashPages => (), RestorePages => (), ListTrash => Vec<Trashed>, DeletePage => ());

//== Databases
/// Makes a page with a database that has the columns "Name" and those given here.
/// Both have the same id. Only "All pages" has another one than its page.
#[method("folio.database.create", public)]
pub struct CreateDatabase { pub id: Id<Database>, pub page: CreatePage, pub columns: Vec<NewColumn> }
#[data]
pub struct NewColumn { pub id: Id<Column>, pub name: String, pub settings: ColumnKind, pub place: String }
#[method("folio.database.get", public)]
pub struct GetDatabase { pub id: Id<Database> }
#[data]
pub struct DatabaseInfo { pub id: Id<Database>, pub page: PageInfo, pub sql_name: String, pub columns: Vec<ColumnInfo>, /** Can still be brought back. */ pub deleted: Vec<ColumnInfo>, pub views: Vec<ViewInfo>, pub templates: Vec<PageInfo>, pub rows: u64 }
/// The name of a database in own SQL. Queries that use the old one have to be changed.
///
/// In the first day it follows the title by itself, until somebody sets it or a query on a page uses it.
#[method("folio.database.change", public)]
pub struct ChangeDatabase { pub id: Id<Database>, pub sql_name: String }
#[method("folio.column.add", public)]
pub struct AddColumn { pub database: Id<Database>, pub column: NewColumn }
/// Never touches a value. For another type there is `folio.column.convert`.
#[method("folio.column.change", public)]
pub struct ChangeColumn { pub id: Id<Column>, pub name: Option<String>, pub sql_name: Option<String>, pub place: Option<String>, pub settings: Option<ColumnKind> }
/// What would be lost. Changes nothing.
#[method("folio.column.preview", public)]
pub struct PreviewColumn { pub id: Id<Column>, pub step: ColumnStep }
#[data]
pub enum ColumnStep { Convert(ColumnKind), Delete, /** Loses what was typed since the change. */ Undo }
#[data]
pub struct ColumnPreview {
    pub filled: u64,
    pub lost: u64,
    /// Up to 5 values that would be lost.
    pub examples: Vec<String>,
    /// Views, formulas and rollups that use it, by name. If one is in another database, that is behind it in brackets.
    pub used_by: Vec<String>,
    /// The other side of a relation, which goes too.
    pub other_side: Option<OtherSide>,
}
#[data]
pub struct OtherSide { pub database: String, pub column: String }
/// Refused with `folio.more_lost` if more would be lost than the user agreed to.
#[method("folio.column.convert", public)]
pub struct ConvertColumn { pub id: Id<Column>, pub to: ColumnKind, pub agreed: u64 }
#[method("folio.column.delete", public)]
pub struct DeleteColumn { pub id: Id<Column>, pub agreed: u64 }
/// Brings a deleted column back, or the old type with the old values. Both sides of a relation come and go together.
#[method("folio.column.undo", public)]
pub struct UndoColumn { pub id: Id<Column>, pub agreed: u64 }
/// All choices of the column. One that is missing is taken out of the cells.
#[method("folio.column.choices", public)]
pub struct SaveChoices { pub column: Id<Column>, pub choices: Vec<ChoiceInfo> }
#[method("folio.view.save", public)]
pub struct SaveView { pub database: Id<Database>, pub view: ViewInfo }
#[method("folio.view.delete", public)]
pub struct DeleteView { pub id: Id<View> }
gives!(CreateDatabase => DatabaseInfo, GetDatabase => DatabaseInfo, ChangeDatabase => (), AddColumn => ColumnInfo, ChangeColumn => ColumnInfo, PreviewColumn => ColumnPreview, ConvertColumn => ColumnInfo, DeleteColumn => (), UndoColumn => ColumnInfo, SaveChoices => ColumnInfo, SaveView => (), DeleteView => ());

//== Rows
#[method("folio.row.list", public)]
pub struct ListRows {
    pub database: Id<Database>,
    pub filter: Option<Filter>,
    pub sort: Vec<Sort>,
    /// Only one group, by what `folio.row.groups` gave.
    pub group: Option<(Group, Option<Cell>)>,
    /// Only rows whose title has these words, for choosing one in a relation.
    pub typed: Option<String>,
    /// Only those in the trash.
    pub trashed: bool,
    /// The day where the user is, for `today()`.
    pub today: String,
    pub after: Option<String>,
    pub count: u32,
}
#[data]
pub struct RowPage {
    pub rows: Vec<RowInfo>,
    /// Titles of the rows that are linked here, and names of files. Those of rows in the trash are missing, as these are not linked now.
    pub titles: BTreeMap<Id<Page>, String>,
    pub next: Option<String>,
}
/// Groups with numbers and totals. Without `group`, one group with everything.
#[method("folio.row.groups", public)]
pub struct GroupRows { pub database: Id<Database>, pub filter: Option<Filter>, pub group: Option<Group>, pub totals: Vec<ShownColumn>, pub today: String }
#[data]
pub struct RowGroup { /** None: rows without a value */ pub value: Option<Cell>, pub rows: u64, pub totals: BTreeMap<Id<Column>, Cell> }
/// All or none. Cells that are not named stay.
#[method("folio.row.save", public)]
pub struct SaveRows { pub database: Id<Database>, pub add: Vec<NewRow>, pub edit: Vec<RowEdit>, pub today: String }
#[data]
pub struct NewRow { pub id: Id<Page>, pub place: String, pub cells: BTreeMap<Id<Column>, Cell>, /** The page of a row or template: its text and values are copied. If a template becomes a row, `{{today}}` and `{{me}}` in its title and text are replaced. */ pub from: Option<Id<Page>>, /** Makes a template instead of a row. */ pub template: bool }
#[data]
pub struct RowEdit { pub id: Id<Page>, /** Dragged to another place. */ pub place: Option<String>, pub cells: BTreeMap<Id<Column>, CellEdit> }
/// None: an empty cell.
#[data]
pub struct CellEdit {
    /// What the user saw before. If the cell has another value by now, nothing is saved.
    pub from: Option<Cell>,
    pub to: Option<Cell>,
}
#[data]
pub enum SavedRows {
    Saved { rows: Vec<RowInfo> },
    /// Somebody else was faster. These are the rows as they are now; one that is missing is in the trash.
    Conflict { now: Vec<RowInfo> },
}
#[method("folio.row.trash", public)]
pub struct TrashRows { pub database: Id<Database>, pub ids: Vec<Id<Page>> }
#[method("folio.row.restore", public)]
pub struct RestoreRows { pub database: Id<Database>, pub ids: Vec<Id<Page>> }
/// A row as a page. What a page needs is made the first time.
#[method("folio.row.open", public)]
pub struct OpenRow { pub database: Id<Database>, pub id: Id<Page>, pub today: String }
#[data]
pub struct OpenedRow { pub row: RowInfo, pub text: PageText }
#[method("folio.formula.check", public)]
pub struct CheckFormula { pub database: Id<Database>, /** If it is there already, to find circles */ pub column: Option<Id<Column>>, pub text: String, pub today: String }
/// Either `gives` with `examples`, or `problem` with `at`, the place in the text as JavaScript counts.
#[data]
pub struct FormulaCheck { /** text, number, checkbox, day, time */ pub gives: Option<String>, pub problem: Option<String>, pub at: Option<u32>, /** The results for the first three rows. None: empty */ pub examples: Vec<Option<Cell>> }
/// One SELECT over the databases of the space, 2 seconds and 1,000 rows at most.
#[method("folio.sql.run", public)]
pub struct RunSql { pub sql: String, /** Can be used as `:today` */ pub today: String }
#[data]
pub struct SqlResult { pub columns: Vec<String>, pub rows: Vec<Vec<Option<Cell>>>, pub more: bool }
gives!(ListRows => RowPage, GroupRows => Vec<RowGroup>, SaveRows => SavedRows, TrashRows => (), RestoreRows => (), OpenRow => OpenedRow, CheckFormula => FormulaCheck, RunSql => SqlResult);

//== Search, files, live
#[method("folio.search", public)]
pub struct Search { pub typed: String, pub count: u32 }
#[data]
pub struct Found { pub id: Id<Page>, pub title: String, pub icon: String, /** The titles above it. */ pub path: Vec<String>, pub part: String }
/// Of a block, or of a cell if `cell` is given. Then the app sends it to the link.
#[method("folio.file.add", public)]
pub struct AddFile { pub id: Id<Attached>, pub page: Id<Page>, pub cell: Option<(Id<Column>, Id<Page>)>, pub name: String, pub size: u64, pub kind: String }
#[method("folio.file.finish", public)]
pub struct FinishFile { pub id: Id<Attached> }
#[method("folio.file.link", public)]
pub struct FileLink { pub id: Id<Attached>, /** small, large; for images only */ pub image: Option<String> }
/// What others change in this space, for one open window.
#[method("folio.live", public, stream)]
pub struct Live {}
#[data]
pub enum News {
    Ready,
    /// Pages, favorites.
    Tree,
    Page { id: Id<Page>, blocks: Vec<Id<Block>> },
    Database { id: Id<Database> },
    Rows { database: Id<Database>, ids: Vec<Id<Page>> },
    LoadAgain,
    StillHere,
}
gives!(Search => Vec<Found>, AddFile => UploadLink, FinishFile => (), FileLink => String);
impl Streams for Live { type Item = News; type Error = Error; }
