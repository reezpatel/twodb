//! All of it stays on the server. Everything hangs below one row of [`HomeRow`] for each space.
use crate::Contract;
use folio_api::{Attached, Block, Database, Page, PageVersion};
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
    /// Its rows are in `folio__t_<number>`. None as long as there is no such table.
    #[index]
    pub number: Option<i64>,
    pub sql_name: String,
    /// The number of the next column in that table. Never used twice.
    pub next_column: i64,
}

/// A file of a block. It stays as long as a [`FileUseRow`] has it, also if that is on another page.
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
/// A block or a version of the page has this file.
#[table(visible = "parent(PageRow, page_id)")]
pub struct FileUseRow {
    #[id]
    pub page_id: Id<Page>,
    /// The id of the block or version.
    #[id]
    pub user: String,
    #[id]
    #[index]
    pub file_id: Id<Attached>,
}

/// What can be found: one for each page. It has the id of the page.
#[table(visible = "parent(PageRow, page_id)")]
pub struct TextRow {
    pub id: Id<TextRow>,
    #[index]
    pub page_id: Id<Page>,
    /// So that a search only gives what is in this space.
    #[index]
    pub home_id: Id<HomeRow>,
    pub title: String,
    pub edited_at: i64,
    /// In the trash, or not copied completely.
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
    /// When it last got on.
    #[index]
    pub at: i64,
}

pub fn register(r: &mut Registrar<crate::Folio>) {
    r.table::<HomeRow>();
    r.table::<PageRow>();
    r.table::<BlockRow>();
    r.table::<DatabaseRow>();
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
}
