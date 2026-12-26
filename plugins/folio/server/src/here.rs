//! One space, and the only way to anything in it.
use crate::{Contract, Cx, Tx, links, live::Told, store, table::{self, RowNow, Table}, tables::*};
use folio_api::{Database, News, Page, PageInfo};
use folio_core::{block::FillIn, busy, invalid, not_found, now, order};
use twodb_sdk::prelude::*;

/// What a method works with: a transaction, and the one space that is selected.
///
/// `tx.get` finds rows of every space. So ids that come from outside, also those inside of a request, are only looked up with
/// [`in_space`](Here::in_space).
pub struct Here<'a, 'b> {
    pub tx: &'a Tx<'b>,
    pub space: SpaceId,
    pub home: Id<HomeRow>,
    pub me: UserId,
}

pub fn home_of(space: SpaceId) -> Id<HomeRow> {
    Id::derived("folio.home", &space.to_string())
}
/// The database "All pages".
pub fn all_pages(space: SpaceId) -> Id<Database> {
    Id::derived("folio.all_pages", &space.to_string())
}
pub fn all_pages_page(space: SpaceId) -> Id<Page> {
    Id::derived("folio.all_pages.page", &space.to_string())
}

pub async fn run<T: Send + 'static>(cx: &Cx, f: impl FnOnce(&Here) -> Result<T> + Send + 'static) -> Result<T> {
    let (space, me) = (space(cx)?, cx.user()?);
    cx.db().tx(move |tx| {
        let h = Here { tx, space, home: home_of(space), me };
        h.upgrade()?;
        f(&h)
    }).await
}
/// Before a database is read beside the transaction. "All pages" of an older space has no table yet.
pub async fn has_table(cx: &Cx, id: Id<Database>) -> Result<()> {
    if id != all_pages(space(cx)?) {
        return Ok(());
    }
    let there = cx.read(move |q| q.query("SELECT 1 FROM folio__database WHERE id = ?1 AND number IS NOT NULL", &[table::text(id)])).await?;
    if there.is_empty() { run(cx, |_| Ok(())).await } else { Ok(()) }
}
/// The framework lets only calls with exactly one space through.
pub fn space(cx: &Cx) -> Result<SpaceId> {
    match cx.scope().spaces[..] {
        [one] => Ok(one),
        _ => Err(Error::new("scope.single_space_only", "Select exactly one space.")),
    }
}

/// A row below a [`HomeRow`].
pub trait Inside: Row<Contract = Contract> {
    fn home(&self, tx: &Tx) -> Result<Option<Id<HomeRow>>>;
}
impl Inside for PageRow {
    fn home(&self, _: &Tx) -> Result<Option<Id<HomeRow>>> {
        Ok(Some(self.home_id))
    }
}
macro_rules! on_page {
    ($($row:ty)*) => { $(impl Inside for $row {
        fn home(&self, tx: &Tx) -> Result<Option<Id<HomeRow>>> {
            Ok(tx.get::<PageRow>(&self.page_id)?.map(|p| p.home_id))
        }
    })* };
}
on_page!(BlockRow DatabaseRow FileRow VersionRow ExportRow);
impl Inside for ColumnRow {
    fn home(&self, tx: &Tx) -> Result<Option<Id<HomeRow>>> {
        tx.get::<DatabaseRow>(&self.database_id)?.map_or(Ok(None), |d| d.home(tx))
    }
}
impl Inside for ViewRow {
    fn home(&self, tx: &Tx) -> Result<Option<Id<HomeRow>>> {
        tx.get::<DatabaseRow>(&self.database_id)?.map_or(Ok(None), |d| d.home(tx))
    }
}

impl Here<'_, '_> {
    /// The row, if it is in this space. One of another space gives the same error as one that does not exist.
    pub fn in_space<R: Inside>(&self, id: R::Key) -> Result<R> {
        let row = self.tx.get::<R>(&id)?.ok_or_else(not_found)?;
        if row.home(self.tx)? == Some(self.home) { Ok(row) } else { Err(not_found()) }
    }
    /// A page that is not in the trash.
    pub fn page(&self, id: Id<Page>) -> Result<PageRow> {
        let p = self.in_space::<PageRow>(id)?;
        if p.trashed_with.is_some() { Err(not_found()) } else { Ok(p) }
    }
    /// A page that is complete and may be changed.
    pub fn own_page(&self, id: Id<Page>) -> Result<PageRow> {
        let p = self.opened(id)?;
        if p.copying.is_some() {
            return Err(busy());
        }
        if p.kind == "home" { Err(fixed()) } else { Ok(p) }
    }
    /// Checks the page under which something goes, and gives the database that then has its properties: under a database it is one of its
    /// rows.
    pub fn under(&self, parent: Option<Id<Page>>) -> Result<Id<Database>> {
        if let Some(id) = parent && self.own_page(id)?.kind == "database" {
            return Ok(self.database_on(id)?.id);
        }
        Ok(all_pages(self.space))
    }
    pub fn under_for_database(&self, parent: Option<Id<Page>>) -> Result<()> {
        match parent {
            Some(id) if self.own_page(id)?.kind == "database" => Err(invalid("A database cannot be a row of another one. Put it on the page of a row.")),
            _ => Ok(()),
        }
    }
    /// The database that is this page.
    pub fn database_on(&self, page: Id<Page>) -> Result<DatabaseRow> {
        self.tx.first(DatabaseRow::query().filter(DatabaseRow::PAGE_ID.eq(page)))?.ok_or_else(not_found)
    }

    /// A database of this space that is not in the trash.
    pub fn table(&self, id: Id<Database>) -> Result<Table> {
        Table::in_space(&self.tx.runtime(), self.home, id)
    }
    /// One that is complete and may be changed.
    pub fn own_table(&self, id: Id<Database>) -> Result<Table> {
        let t = self.table(id)?;
        if self.page(t.page)?.copying.is_some() { Err(busy()) } else { Ok(t) }
    }
    /// No matter where it is. Only for ids that are not from outside.
    pub fn any_table(&self, id: Id<Database>) -> Result<Table> {
        Table::load(&self.tx.runtime(), id)
    }
    /// Whether there is a page or row with this id, in any space.
    pub fn taken(&self, id: Id<Page>) -> Result<bool> {
        Ok(self.tx.get::<PageRow>(&id)?.is_some() || self.tx.get::<TextRow>(&text_id(id))?.is_some())
    }
    /// A row of this space with its database, also if one of them is in the trash. All ordinary pages are rows too.
    pub fn row(&self, id: Id<Page>) -> Result<(Table, RowNow)> {
        let database = match self.tx.get::<PageRow>(&id)? {
            Some(p) if p.home_id == self.home => p.database_id,
            Some(_) => None,
            None => self.tx.get::<TextRow>(&text_id(id))?.filter(|t| t.home_id == self.home).map(|t| t.database_id),
        };
        let t = self.any_table(database.ok_or_else(not_found)?)?;
        let r = t.row(&self.tx.runtime(), id)?.ok_or_else(not_found)?;
        Ok((t, r))
    }
    /// Whether a page or row is in this space, also in the trash.
    pub fn is_here(&self, id: Id<Page>) -> Result<()> {
        if self.tx.get::<PageRow>(&id)?.is_some() { self.in_space::<PageRow>(id).map(drop) } else { self.row(id).map(drop) }
    }
    /// A page that is not in the trash. A row gets its page here if it has none yet.
    pub fn opened(&self, id: Id<Page>) -> Result<PageRow> {
        if self.tx.get::<PageRow>(&id)?.is_some() {
            return self.page(id);
        }
        let (t, r) = self.row(id)?;
        self.own_table(t.id)?;
        if r.trashed_with.is_some() { Err(not_found()) } else { store::open(self, &t, &r) }
    }

    /// Pages above it, the top one first.
    pub fn path(&self, page: &PageRow) -> Result<Vec<PageRow>> {
        let (mut all, mut next): (Vec<PageRow>, _) = (vec![], page.parent_id);
        while let Some(id) = next {
            // One that is gone, which only happens in the trash.
            let Some(p) = self.tx.get::<PageRow>(&id)? else { break };
            next = p.parent_id;
            all.push(p);
        }
        all.reverse();
        Ok(all)
    }
    /// For what this user makes from a template.
    pub fn fill_in(&self, today: chrono::NaiveDate) -> Result<FillIn> {
        let name = self.tx.members()?.into_iter().find(|m| m.user == self.me).map(|m| m.name).unwrap_or_default();
        Ok(FillIn::new(today, &name))
    }

    /// A place after all others at the top.
    pub fn end_of_top(&self) -> Result<String> {
        let top = PageRow::query().filter(PageRow::HOME_ID.eq(self.home)).filter(PageRow::PARENT_ID.is_null());
        let last = self.tx.first(top.order(PageRow::PLACE.desc()))?;
        order::between(last.as_ref().map(|p| &*p.place), None).ok_or_else(|| invalid("There is no place after the last page."))
    }

    /// Makes what a space needs, the first time.
    pub fn open(&self) -> Result<()> {
        if self.tx.get::<HomeRow>(&self.home)?.is_some() {
            return Ok(());
        }
        let (now, me, id) = (now(), self.me, all_pages_page(self.space));
        self.tx.insert_in(&HomeRow { id: self.home, created_at: now }, &[self.space])?;
        self.tx.insert(&PageRow { kind: "home".into(), title: "All pages".into(), place: "a0".into(), ..new_page(id, self.home, me, now) })?;
        self.tx.insert(&DatabaseRow { id: all_pages(self.space), page_id: id, number: None, sql_name: "all_pages".into(), next_column: 1 })?;
        table::create(self, all_pages(self.space))?;
        table::first_view(self, all_pages(self.space))
    }
    /// A space from before there were databases: its pages get their rows in "All pages".
    fn upgrade(&self) -> Result<()> {
        let home = all_pages(self.space);
        if self.tx.get::<DatabaseRow>(&home)?.is_none_or(|d| d.number.is_some()) {
            return Ok(());
        }
        table::create(self, home)?;
        table::first_view(self, home)?;
        let t = self.any_table(home)?;
        let folio_core::query::At::Number(title) = t.title()?.at else { return Err(Error::internal("the title has no column")) };
        // Those that are still copied get theirs with their text.
        let sql = format!(
            "INSERT INTO {}(id, place, created_at, created_by, edited_at, edited_by, trashed_at, trashed_with, template, copying, c_{title})
             SELECT id, place, created_at, created_by, edited_at, edited_by, trashed_at, trashed_with, template, copying IS NOT NULL, nullif(title, '')
             FROM folio__page WHERE home_id = ?1 AND kind = 'page' AND copy_from IS NULL", t.name()
        );
        self.tx.runtime().execute(&sql, &[table::text(self.home)]).map(drop)
    }

    /// Tells every open window of this space, once it is saved. What changes in a database can also be seen in those that are linked with it.
    pub fn tell(&self, news: News) -> Result<()> {
        let linked = match &news {
            News::Database { id } | News::Rows { database: id, .. } => Some(*id),
            // Titles of pages.
            News::Tree => Some(all_pages(self.space)),
            _ => None,
        };
        let whole = matches!(news, News::Database { .. });
        self.say(news)?;
        if let Some(d) = linked { self.tell_linked(d, whole) } else { Ok(()) }
    }
    /// `whole`: windows with this database load it again anyway.
    pub fn tell_linked(&self, database: Id<Database>, whole: bool) -> Result<()> {
        links::linked(self, database)?.into_iter().filter(|d| !whole || *d != database).try_for_each(|id| self.say(News::Database { id }))
    }
    fn say(&self, news: News) -> Result<()> {
        let all = self.tx.members()?.into_iter().map(|m| m.user);
        self.tx.tell(all, Told::News(self.space, news));
        Ok(())
    }
}

pub fn fixed() -> Error {
    Error::new("folio.fixed", "\"All pages\" cannot be changed, moved or deleted.")
}

pub fn new_page(id: Id<Page>, home: Id<HomeRow>, me: UserId, now: i64) -> PageRow {
    PageRow {
        id,
        home_id: home,
        parent_id: None,
        kind: "page".into(),
        database_id: None,
        title: String::new(),
        icon: String::new(),
        place: String::new(),
        template: false,
        copying: None,
        copy_from: None,
        created_by: me,
        created_at: now,
        edited_by: me,
        edited_at: now,
        last_version: 0,
        writers: Json(vec![]),
        trashed_at: None,
        trashed_with: None,
    }
}
pub fn text_id(page: Id<Page>) -> Id<TextRow> {
    Id::from_bytes(page.to_bytes())
}
/// Makes what the search needs of a new database. That of rows and other pages is made by [`store::index`].
pub fn insert_text(tx: &Tx, p: &PageRow, database_id: Id<Database>, text: String) -> Result<()> {
    let id = text_id(p.id);
    tx.insert(&TextRow { id, home_id: p.home_id, database_id, title: p.title.clone(), edited_at: p.edited_at, hidden: p.copying.is_some() || p.trashed_with.is_some() })?;
    tx.insert(&WordsRow { id, text })
}
pub fn info(p: &PageRow) -> PageInfo {
    PageInfo {
        id: p.id,
        kind: p.kind.clone(),
        parent: p.parent_id,
        database: p.database_id,
        title: p.title.clone(),
        icon: p.icon.clone(),
        place: p.place.clone(),
        template: p.template,
        copying: p.copying.is_some(),
        edited_by: p.edited_by,
        edited_at: p.edited_at,
    }
}
