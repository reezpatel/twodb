//! All of it stays on the server. Everything hangs below one row of [`HomeRow`] for each space.
use crate::Contract;
use folio_api::{Attached, Block, Choice, Column, Database, Export, Page, PageVersion, View};
use serde_json::Value;
use twodb_sdk::prelude::*;

/// Of one space. Its id comes from that of the space, and all of this goes with it.
#[table(spaces, visible = "workspace")]
pub struct HomeRow {
    pub id: Id<HomeRow>,
    pub created_at: i64,
}

/// A page or a database.
#[table(visible = "parent(HomeRow, home_id)", index = "copying, copy_from")]
pub struct PageRow {
    pub id: Id<Page>,
    pub home_id: Id<HomeRow>,
    #[index]
    pub parent_id: Option<Id<Page>>,
    /// page, database, or home: the hidden "All pages" of the space
    pub kind: String,
    /// The database that has its properties. None for databases.
    #[index]
    pub database_id: Option<Id<Database>>,
    pub title: String,
    pub icon: String,
    pub place: String,
    pub template: bool,
    /// The top page of the copy it is a part of, until that is complete.
    pub copying: Option<Id<Page>>,
    /// Its text still has to be copied from there.
    #[index]
    pub copy_from: Option<Id<Page>>,
    pub created_by: UserId,
    pub created_at: i64,
    pub edited_by: UserId,
    pub edited_at: i64,
    /// The highest version any of its blocks ever had.
    pub last_version: i64,
    /// Who wrote since the newest version of the page.
    pub writers: Json<Vec<UserId>>,
    pub trashed_at: Option<i64>,
    /// The page that was deleted, on itself and on all below. So what was deleted earlier stays in the trash when it comes back.
    #[index]
    pub trashed_with: Option<Id<Page>>,
}

#[table(visible = "parent(PageRow, page_id)")]
pub struct BlockRow {
    pub id: Id<Block>,
    pub page_id: Id<Page>,
    pub kind: String,
    pub depth: u32,
    pub place: String,
    pub content: Json<Value>,
    pub version: i64,
    pub edited_by: UserId,
    pub edited_at: i64,
}

#[table(visible = "parent(PageRow, page_id)")]
pub struct DatabaseRow {
    pub id: Id<Database>,
    pub page_id: Id<Page>,
    /// Its rows are in `folio__t_<number>`. None only in "All pages" of a space that was made before there were such tables.
    #[index]
    pub number: Option<i64>,
    /// Its name in own SQL, unique in the space.
    pub sql_name: String,
    /// The number of the next column in that table, or of the next list of choices. Never used twice.
    pub next_column: i64,
}

/// The next number of a table. There is one row.
#[table(visible = "server")]
pub struct NumberRow {
    pub id: Id<NumberRow>,
    pub next: i64,
}

#[table(visible = "parent(DatabaseRow, database_id)")]
pub struct ColumnRow {
    pub id: Id<Column>,
    pub database_id: Id<Database>,
    pub name: String,
    pub sql_name: String,
    /// Its values are in `c_<number>` of the table. None if they are elsewhere.
    pub number: Option<i64>,
    /// `folio__t_<number>(row, value)`, for several choices, people or files.
    pub pairs: Option<i64>,
    /// Which [`ChoiceRow`]s are its choices.
    pub list: Option<i64>,
    /// A `ColumnKind`.
    pub settings: Json<Value>,
    pub place: String,
    pub deleted_at: Option<i64>,
}
/// What a column was before its type changed. Its values stay where they were until then. The newest is the one that comes back first.
#[table(visible = "parent(ColumnRow, column_id)")]
pub struct OldColumnRow {
    pub id: Id<OldColumnRow>,
    pub column_id: Id<Column>,
    pub number: Option<i64>,
    pub pairs: Option<i64>,
    pub list: Option<i64>,
    pub settings: Json<Value>,
    pub changed_by: UserId,
    #[index]
    pub until: i64,
}
/// Where values were that nobody can bring back. The next night removes it, as that writes the whole table again.
#[table(visible = "parent(DatabaseRow, database_id)")]
pub struct SpareRow {
    pub id: Id<SpareRow>,
    pub database_id: Id<Database>,
    pub number: Option<i64>,
    pub pairs: Option<i64>,
}
#[table(visible = "parent(ColumnRow, column_id)")]
pub struct ChoiceRow {
    pub id: Id<Choice>,
    pub column_id: Id<Column>,
    /// A column that became a choice twice has two lists, and an old one can come back.
    pub list: i64,
    pub name: String,
    pub color: String,
    pub place: String,
}
#[table(visible = "parent(DatabaseRow, database_id)")]
pub struct ViewRow {
    pub id: Id<View>,
    pub database_id: Id<Database>,
    /// A `ViewInfo`.
    pub settings: Json<Value>,
}

/// A file of a block or of a cell. That of a cell belongs to the page of the database. It stays as long as a [`FileUseRow`] has it, also if that is on another page.
#[table(visible = "parent(PageRow, page_id)")]
pub struct FileRow {
    pub id: Id<Attached>,
    pub page_id: Id<Page>,
    pub file: FileId,
    pub name: String,
    pub size: i64,
    pub kind: String,
    pub added_by: UserId,
    #[index]
    pub added_at: i64,
}
/// A block or a version of the page has this file, or a cell of the database.
#[table(visible = "parent(PageRow, page_id)")]
pub struct FileUseRow {
    #[id]
    pub page_id: Id<Page>,
    /// The id of the block or version. For a cell: the number of its table with pairs, `/`, and the row.
    #[id]
    pub user: String,
    #[id]
    #[index]
    pub file_id: Id<Attached>,
}

/// What can be found: one for each page and each row, and with the same id. So this also says where a row is.
#[table(visible = "parent(HomeRow, home_id)")]
pub struct TextRow {
    pub id: Id<TextRow>,
    pub home_id: Id<HomeRow>,
    /// Where its properties are. A database has its own id here.
    #[index]
    pub database_id: Id<Database>,
    pub title: String,
    pub edited_at: i64,
    /// In the trash, or not copied completely. Rows of a database that is in the trash do not have this mark.
    pub hidden: bool,
}
/// Apart from the rest, so that sorting what was found does not have to read it.
#[table(visible = "parent(TextRow, id)")]
pub struct WordsRow {
    pub id: Id<TextRow>,
    pub text: String,
}

/// Page `from_page` has a link to `to_page`.
#[table(visible = "parent(PageRow, from_page)")]
pub struct PageLinkRow {
    #[id]
    pub from_page: Id<Page>,
    #[id]
    pub block: Id<Block>,
    #[id]
    #[index]
    pub to_page: Id<Page>,
}

/// The text of a page as it was until `at`.
#[table(visible = "parent(PageRow, page_id)", index = "page_id, at")]
pub struct VersionRow {
    pub id: Id<PageVersion>,
    pub page_id: Id<Page>,
    #[index]
    pub at: i64,
    pub by: Json<Vec<UserId>>,
    pub title: String,
}
/// Apart from the rest, so that a list does not have to read it.
#[table(visible = "parent(VersionRow, id)")]
pub struct VersionTextRow {
    pub id: Id<PageVersion>,
    /// All blocks, compressed.
    pub blocks: Vec<u8>,
}

#[table(visible = "owner", owner = "user_id")]
pub struct FavoriteRow {
    #[id]
    pub user_id: UserId,
    #[id]
    #[index]
    pub page_id: Id<Page>,
    pub place: String,
}

/// A page at the top of something that was deleted for good. It is hidden at once, and the clean-up takes it apart.
#[table(visible = "server")]
pub struct GoneRow {
    pub id: Id<Page>,
}

/// A copy that is not complete. Its id is that of the new page at the top.
#[table(visible = "parent(PageRow, id)")]
pub struct CopyRow {
    pub id: Id<Page>,
    pub from_page: Id<Page>,
    /// Also the rows of databases.
    pub rows: bool,
    /// The last row that was copied of the database that it is at.
    pub last_row: Option<Id<Page>>,
    /// Only if it is made from a template: the day where the user is.
    pub today: Option<String>,
    /// When it last got on.
    #[index]
    pub at: i64,
}

/// What somebody has exported, for a day.
#[table(visible = "parent(PageRow, page_id)")]
pub struct ExportRow {
    pub id: Id<Export>,
    pub page_id: Id<Page>,
    /// Only for this person.
    #[index]
    pub user_id: UserId,
    #[index]
    pub at: i64,
    /// When it last got on.
    pub touched: i64,
    pub below: bool,
    pub view: Option<Id<View>>,
    pub today: String,
    /// working, ready, failed
    pub state: String,
    pub pages: i64,
    pub tries: i64,
    /// Names of files that did not fit.
    pub left_out: Json<Vec<String>>,
    /// Another one in each try.
    pub file: Option<FileId>,
    pub name: String,
    /// Why it failed, for the user.
    pub message: String,
}

pub fn register(r: &mut Registrar<crate::Folio>) {
    // From before databases: the texts belonged to a page each.
    r.migration(
        "ALTER TABLE folio__text ADD COLUMN database_id TEXT NOT NULL DEFAULT '';
         UPDATE folio__text SET database_id = coalesce((SELECT p.database_id FROM folio__page p WHERE p.id = folio__text.id), '');
         ALTER TABLE folio__text DROP COLUMN page_id;",
    );
    r.table::<HomeRow>();
    r.table::<PageRow>();
    r.table::<BlockRow>();
    r.table::<DatabaseRow>();
    r.table::<NumberRow>();
    r.table::<ColumnRow>();
    r.table::<OldColumnRow>();
    r.table::<SpareRow>();
    r.table::<ChoiceRow>();
    r.table::<ViewRow>();
    r.table::<FileRow>();
    r.table::<FileUseRow>();
    r.table::<TextRow>();
    r.table::<WordsRow>();
    r.table::<PageLinkRow>();
    r.table::<VersionRow>();
    r.table::<VersionTextRow>();
    r.table::<FavoriteRow>();
    r.table::<CopyRow>();
    r.table::<GoneRow>();
    r.table::<ExportRow>();
}
