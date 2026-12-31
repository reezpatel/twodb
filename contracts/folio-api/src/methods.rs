use crate::*;
use serde_json::Value;
use std::collections::BTreeMap;

macro_rules! gives { ($($t:ty => $o:ty),* $(,)?) => { $(impl Returns for $t { type Output = $o; type Error = Error; })* } }

//== Start
/// All pages and databases of the space, without their text and without the rows of databases, and the user's favorites. Makes
/// "All pages" if the space is new here.
#[method("folio.start", public)]
pub struct Start {}
#[data]
pub struct Overview { /** "All pages" */ pub home: Id<Database>, pub pages: Vec<PageInfo>, /** Of this user. */ pub favorites: Vec<Favorite> }
#[data]
pub struct Favorite { pub page: Id<Page>, pub place: String }
gives!(Start => Overview);

//== Pages
/// Creates an empty page. Under a database, it is a new row of it. The caller chooses the id, so sending it again is safe. The
/// text follows with `folio.page.write`.
#[method("folio.page.create", public)]
pub struct CreatePage { pub id: Id<Page>, /** The page or database it goes under. Empty: at the top of the space. */ pub parent: Option<Id<Page>>, pub title: String, /** An emoji, or empty. */ pub icon: String, /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */ pub place: String }
/// Changes the title or icon of a page, or makes it a template or not. Empty fields stay as they are.
#[method("folio.page.change", public)]
pub struct ChangePage { pub id: Id<Page>, pub title: Option<String>, pub icon: Option<String>, pub template: Option<bool> }
/// Tells which values of its properties a page would lose if it is moved, e.g. into a database or out of it. Moves nothing.
#[method("folio.page.preview_move", public)]
pub struct PreviewMove { pub id: Id<Page>, pub parent: Option<Id<Page>> }
#[data]
pub struct MovePreview {
    /// Properties with the same name and type go along. These have none there.
    pub lost: Vec<LostProperty>,
}
#[data]
pub struct LostProperty { pub name: String, pub pages: u64 }
/// Moves a page with everything under it to another page, or to another place in its list.
#[method("folio.page.move", public)]
pub struct MovePage { pub id: Id<Page>, /** Empty: to the top of the space. */ pub parent: Option<Id<Page>>, /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */ pub place: String, /** How many values of properties may be lost, see `folio.page.preview_move`. If it would be more, nothing is done. */ pub agreed: u64 }
/// Copies a page with everything under it. Also makes a page from a template: then `{{today}}` and `{{me}}` in titles and text
/// are replaced. A large copy goes on in the background; until then `copying` is true.
#[method("folio.page.copy", public)]
pub struct CopyPage { /** The page that is copied. */ pub from: Id<Page>, /** Of the new page. The caller chooses it. */ pub id: Id<Page>, /** Empty: at the top of the space. */ pub parent: Option<Id<Page>>, /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */ pub place: String, /** Also the rows of its databases. */ pub rows: bool, /** For `{{today}}`. Without it, the day in UTC */ pub today: Option<String> }
/// One page with its text, as blocks, and its properties. The ids come from `folio.start`, `folio.search` or `folio.row.list`:
/// a row of a database is a page too.
#[method("folio.page.get", public)]
pub struct GetPage { pub id: Id<Page>, /** For `today()` in its properties. Without it, the day in UTC */ pub today: Option<String> }
#[data]
pub struct PageText { pub page: PageInfo, pub path: Vec<PageInfo>, pub blocks: Vec<BlockInfo>, /** Its properties. None for databases. */ pub row: Option<RowInfo>, /** Of its properties. */ pub columns: Vec<ColumnInfo>, /** Of all pages and rows that the text and the properties link to. One that is missing is gone or in the trash. */ pub titles: BTreeMap<Id<Page>, String> }
/// Changes the text of a page: adds, edits, moves or deletes blocks. Read it first with `folio.page.get`. Each group is saved
/// completely or not at all, and the reply says for each whether it was saved, or refused because somebody else changed the
/// block.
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
/// Puts pages with everything under them into the trash, up to 500 at once. They can be brought back for 30 days.
#[method("folio.page.trash", public)]
pub struct TrashPages { pub ids: Vec<Id<Page>> }
/// Brings pages back from the trash, with everything that went there with them. The ids come from `folio.trash.list`.
#[method("folio.page.restore", public)]
pub struct RestorePages { pub ids: Vec<Id<Page>> }
/// Lists the pages in the trash of the space, the last deleted first. Deleted rows of a database are in `folio.row.list` with
/// `trashed`.
#[method("folio.trash.list", public, tool = "read")]
pub struct ListTrash {}
#[data]
pub struct Trashed { pub page: PageInfo, pub under_it: u32, pub rows: u64, pub until: i64 }
/// For good, only from the trash.
#[method("folio.page.delete", public, interactive_only)]
pub struct DeletePage { pub id: Id<Page> }
/// Makes a page a favorite of the user, or takes that away. Nobody else sees it.
#[method("folio.favorite.set", public)]
pub struct SetFavorite { pub page: Id<Page>, /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. None: not a favorite any more. */ pub place: Option<String> }
/// Lists the pages with a link to this one, and the text around the link.
#[method("folio.page.backlinks", public, tool = "read")]
pub struct Backlinks { pub id: Id<Page> }
#[data]
pub struct Backlink { pub page: PageInfo, pub part: String }

//== Versions and export
/// Lists older versions of the text of a page, the newest first. Their text comes from `folio.version.get`.
#[method("folio.version.list", public, tool = "read")]
pub struct ListVersions { pub page: Id<Page> }
#[data]
pub struct VersionInfo { pub id: Id<PageVersion>, pub at: i64, /** Who wrote since the version before. */ pub by: Vec<UserId>, pub title: String }
/// The text of one older version of a page.
#[method("folio.version.get", public, tool = "read")]
pub struct GetVersion { pub id: Id<PageVersion> }
#[data]
pub struct OldText { pub version: VersionInfo, pub blocks: Vec<BlockInfo> }
/// Puts an older version of the text back on the page. What is on it now becomes a version first, so this can be undone too.
#[method("folio.version.restore", public)]
pub struct RestoreVersion { pub id: Id<PageVersion> }
/// Starts to write a page as Markdown or a database as CSV, or with everything below it as ZIP. Then ask `folio.export.get`
/// every few seconds until it is ready.
#[method("folio.export.start", public)]
pub struct StartExport { /** The caller chooses it. */ pub id: Id<Export>, /** For a database: its page. */ pub page: Id<Page>, /** Everything under it too, as ZIP. */ pub below: bool, /** For a CSV: only what this view shows */ pub view: Option<Id<View>>, /** The day where the user is, `2026-12-31`. */ pub today: String }
/// How far an export is. When it is ready, it gives a link to download the file. The export is kept for a day, only for the
/// user who started it.
#[method("folio.export.get", public, tool = "read")]
pub struct GetExport { pub id: Id<Export> }
#[data]
pub enum ExportState { Working { pages: u32 }, Ready { link: String, /** Files that did not fit */ left_out: Vec<String> }, Failed { message: String } }
gives!(SetFavorite => (), Backlinks => Vec<Backlink>, ListVersions => Vec<VersionInfo>, GetVersion => OldText, RestoreVersion => PageText, StartExport => (), GetExport => ExportState);
gives!(CreatePage => PageInfo, ChangePage => PageInfo, PreviewMove => MovePreview, MovePage => (), CopyPage => PageInfo, GetPage => PageText, WriteBlocks => Vec<Written>, TrashPages => (), RestorePages => (), ListTrash => Vec<Trashed>, DeletePage => ());

//== Databases
/// Creates a page with a database on it. It has a column "Name" and those given here. The database gets the same id as its
/// page: `id` and `page.id` have to be equal. Rows are added with `folio.row.save`.
#[method("folio.database.create", public)]
pub struct CreateDatabase { pub id: Id<Database>, pub page: CreatePage, pub columns: Vec<NewColumn> }
/// Permanently makes an ordinary page a database, with its title, icon, place, parent and incoming links unchanged. Its text, files,
/// history and safely transferable "All pages" properties move into the first row. `first_row` is the id of that new page; `columns` are
/// added after "Name". A database or a row of another database cannot be converted, and there is no way back.
#[method("folio.database.convert", public)]
pub struct ConvertDatabase { pub id: Id<Page>, pub first_row: Id<Page>, pub columns: Vec<NewColumn> }
#[data]
pub struct NewColumn { /** The caller chooses it. */ pub id: Id<Column>, pub name: String, pub settings: ColumnKind, /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */ pub place: String }
/// A database without its rows: columns with their types and choices, views, templates and the number of rows. Needed before
/// reading or writing rows, as cells are named by the id of the column.
#[method("folio.database.get", public, tool = "read")]
pub struct GetDatabase { pub id: Id<Database> }
#[data]
pub struct DatabaseInfo { pub id: Id<Database>, pub page: PageInfo, pub sql_name: String, pub columns: Vec<ColumnInfo>, /** Can still be brought back. */ pub deleted: Vec<ColumnInfo>, pub views: Vec<ViewInfo>, pub templates: Vec<PageInfo>, pub rows: u64 }
/// Changes the name of a database for `folio.sql.run`. Queries that use the old one have to be changed. The title is changed
/// with `folio.page.change`.
#[method("folio.database.change", public)]
pub struct ChangeDatabase { pub id: Id<Database>, pub sql_name: String }
/// Adds a column to a database. A relation also gets its column in the other database.
#[method("folio.column.add", public)]
pub struct AddColumn { pub database: Id<Database>, pub column: NewColumn }
/// Changes the name, place or settings of a column. The values stay. Empty fields stay as they are. For another type there is
/// `folio.column.convert`.
#[method("folio.column.change", public)]
pub struct ChangeColumn { pub id: Id<Column>, pub name: Option<String>, /** The name for `folio.sql.run`. */ pub sql_name: Option<String>, /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */ pub place: Option<String>, pub settings: Option<ColumnKind> }
/// Tells how many values would be lost if a column gets another type, is deleted, or if that is undone, and what uses the
/// column. Changes nothing.
#[method("folio.column.preview", public, tool = "read")]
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
/// Gives a column another type and converts its values. Can be undone for 30 days with `folio.column.undo`.
#[method("folio.column.convert", public)]
pub struct ConvertColumn { pub id: Id<Column>, pub to: ColumnKind, /** How many values may be lost. If it would be more, nothing is done and the error is `folio.more_lost`. See `folio.column.preview`. */ pub agreed: u64 }
/// Deletes a column with its values; of a relation, also the column on the other side. Can be undone for 30 days with
/// `folio.column.undo`.
#[method("folio.column.delete", public)]
pub struct DeleteColumn { pub id: Id<Column>, /** How many values may be lost. If it would be more, nothing is done and the error is `folio.more_lost`. See `folio.column.preview`. */ pub agreed: u64 }
/// Brings a deleted column back, or the type that a column had before with the old values. What was typed since the change of
/// type is lost.
#[method("folio.column.undo", public)]
pub struct UndoColumn { pub id: Id<Column>, /** How many values may be lost. If it would be more, nothing is done and the error is `folio.more_lost`. See `folio.column.preview`. */ pub agreed: u64 }
/// Saves the choices of a column of the type choice or choices. Send all of them, with their ids: one that is missing is also
/// taken out of the cells.
#[method("folio.column.choices", public)]
pub struct SaveChoices { pub column: Id<Column>, pub choices: Vec<ChoiceInfo> }
/// Creates a view of a database, or replaces it: a table, board, list, gallery or calendar with its filter, order and columns.
/// The caller chooses the id of a new one.
#[method("folio.view.save", public)]
pub struct SaveView { pub database: Id<Database>, pub view: ViewInfo }
/// Deletes a view of a database. The rows stay. The last view cannot be deleted.
#[method("folio.view.delete", public)]
pub struct DeleteView { pub id: Id<View> }
gives!(CreateDatabase => DatabaseInfo, ConvertDatabase => DatabaseInfo, GetDatabase => DatabaseInfo, ChangeDatabase => (), AddColumn => ColumnInfo, ChangeColumn => ColumnInfo, PreviewColumn => ColumnPreview, ConvertColumn => ColumnInfo, DeleteColumn => (), UndoColumn => ColumnInfo, SaveChoices => ColumnInfo, SaveView => (), DeleteView => ());

//== Rows
/// Lists rows of a database with their cells, filtered and sorted. The columns are explained by `folio.database.get`.
#[method("folio.row.list", public, tool = "read")]
pub struct ListRows {
    pub database: Id<Database>,
    pub filter: Option<Filter>,
    /// Empty: the order the users have made by dragging.
    pub sort: Vec<Sort>,
    /// Only one group, by what `folio.row.groups` gave.
    pub group: Option<(Group, Option<Cell>)>,
    /// Only rows whose title has these words, for choosing one in a relation.
    pub typed: Option<String>,
    /// Only those in the trash.
    pub trashed: bool,
    /// The day where the user is, `2026-12-31`.
    pub today: String,
    /// `next` of the last page.
    pub after: Option<String>,
    /// 1 to 200.
    pub count: u32,
}
#[data]
pub struct RowPage {
    pub rows: Vec<RowInfo>,
    /// Titles of the rows that are linked here, and names of files. Those of rows in the trash are missing, as these are not linked now.
    pub titles: BTreeMap<Id<Page>, String>,
    pub next: Option<String>,
}
/// Counts the rows of a database in groups, with totals of columns. Without `group`, there is one group with everything.
#[method("folio.row.groups", public, tool = "read")]
pub struct GroupRows { pub database: Id<Database>, pub filter: Option<Filter>, pub group: Option<Group>, /** Which columns, and how each is totalled. The `width` does not matter. */ pub totals: Vec<ShownColumn>, /** The day where the user is, `2026-12-31`. */ pub today: String }
#[data]
pub struct RowGroup { /** None: rows without a value */ pub value: Option<Cell>, pub rows: u64, pub totals: BTreeMap<Id<Column>, Cell> }
/// Adds rows to a database and changes cells of others. Cells that are not named stay. Either everything is saved or nothing:
/// if a cell has another value than `from` by now, the reply is `Conflict` with the present rows.
#[method("folio.row.save", public)]
pub struct SaveRows { pub database: Id<Database>, pub add: Vec<NewRow>, pub edit: Vec<RowEdit>, /** The day where the user is, `2026-12-31`. */ pub today: String }
#[data]
pub struct NewRow { /** The caller chooses it. It is also the id of its page. */ pub id: Id<Page>, /** Where it is in its list. Sorted as text: `a0`, then `a1`, and `a0V` is between them. */ pub place: String, pub cells: BTreeMap<Id<Column>, Cell>, /** The page of a row or template: its text and values are copied. If a template becomes a row, `{{today}}` and `{{me}}` in its title and text are replaced. */ pub from: Option<Id<Page>>, /** Makes a template instead of a row. */ pub template: bool }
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
/// Puts rows of a database into the trash. They can be brought back for 30 days.
#[method("folio.row.trash", public)]
pub struct TrashRows { pub database: Id<Database>, pub ids: Vec<Id<Page>> }
/// Brings rows of a database back from the trash. They are listed by `folio.row.list` with `trashed`.
#[method("folio.row.restore", public)]
pub struct RestoreRows { pub database: Id<Database>, pub ids: Vec<Id<Page>> }
/// A row of a database with its cells and the text on its page.
#[method("folio.row.open", public)]
pub struct OpenRow { pub database: Id<Database>, pub id: Id<Page>, /** The day where the user is, `2026-12-31`. */ pub today: String }
#[data]
pub struct OpenedRow { pub row: RowInfo, pub text: PageText }
/// Checks the text of a formula for a column. Gives its type and the results for the first three rows, or what is wrong and
/// where. Saves nothing.
#[method("folio.formula.check", public, tool = "read")]
pub struct CheckFormula { pub database: Id<Database>, /** If it is there already, to find circles */ pub column: Option<Id<Column>>, /** Columns are written as `{id}`, e.g. `if({id} > 10, "many", "few")`. */ pub text: String, /** The day where the user is, `2026-12-31`. */ pub today: String }
/// Either `gives` with `examples`, or `problem` with `at`, the place in the text as JavaScript counts.
#[data]
pub struct FormulaCheck { /** text, number, checkbox, day, time */ pub gives: Option<String>, pub problem: Option<String>, pub at: Option<u32>, /** The results for the first three rows. None: empty */ pub examples: Vec<Option<Cell>> }
/// Runs one SELECT over the databases of the space and gives its rows, at most 1,000 within 2 seconds. Tables and columns have
/// the `sql_name` of `folio.database.get`; every table also has `id` and `name`. "All pages" is `all_pages`. It cannot change
/// anything.
#[method("folio.sql.run", public)]
pub struct RunSql { pub sql: String, /** The day where the user is, `2026-12-31`. Can be used as `:today`. */ pub today: String }
#[data]
pub struct SqlResult { pub columns: Vec<String>, pub rows: Vec<Vec<Option<Cell>>>, pub more: bool }
gives!(ListRows => RowPage, GroupRows => Vec<RowGroup>, SaveRows => SavedRows, TrashRows => (), RestoreRows => (), OpenRow => OpenedRow, CheckFormula => FormulaCheck, RunSql => SqlResult);

//== Search, files, live
/// Finds pages and rows of databases by the words in their title or text. Those with the words in the title come first.
#[method("folio.search", public, tool = "read")]
pub struct Search { /** Words. A page has to have all of them; the last one may be only the beginning of a word. */ pub typed: String, /** 1 to 100. */ pub count: u32 }
#[data]
pub struct Found { pub id: Id<Page>, pub title: String, pub icon: String, /** The titles above it. */ pub path: Vec<String>, pub part: String }
/// For apps: a link to send a file of a block, or of a cell if `cell` is given.
#[method("folio.file.add", public, tool = false)]
pub struct AddFile { pub id: Id<Attached>, pub page: Id<Page>, pub cell: Option<(Id<Column>, Id<Page>)>, pub name: String, pub size: u64, pub kind: String }
/// For apps, after a file was sent to the link of `folio.file.add`.
#[method("folio.file.finish", public, tool = false)]
pub struct FinishFile { pub id: Id<Attached> }
/// Gives a link to download a file or picture of a page or cell. It works for 5 minutes. The ids come from the blocks and
/// cells.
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
