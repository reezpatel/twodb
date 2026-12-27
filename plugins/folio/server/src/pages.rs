//! The tree of pages.
use crate::{Cx, Folio, calc, databases::row_of, here::*, links, live::Told, rows, store, table::{Cells, RowNow, Table}, tables::*, write::page_text};
use folio_api::*;
use folio_core::{block, not_found, now, text};
use std::collections::{BTreeMap, BTreeSet};
use twodb_sdk::{ColumnValue, Value, prelude::*};

/// So many pages are shown under "Linked from".
const LINKED: usize = 200;

pub fn register(r: &mut Registrar<Folio>) {
    r.method(start);
    r.method(async |cx: Cx, r: CreatePage| run(&cx, move |h| create(h, r)).await);
    r.method(async |cx: Cx, r: ChangePage| run(&cx, move |h| change(h, r)).await);
    r.method(async |cx: Cx, r: PreviewMove| run(&cx, move |h| Ok(MovePreview { lost: may_move(h, r.id, r.parent)?.lost })).await);
    r.method(async |cx: Cx, r: MovePage| run(&cx, move |h| move_page(h, r)).await);
    r.method(async |cx: Cx, r: GetPage| {
        let today = calc::day(r.today.as_deref())?;
        let text = run(&cx, move |h| page_text(h, h.opened(r.id)?)).await?;
        calc::complete_page(&cx, today, text).await
    });
    r.method(async |cx: Cx, r: SetFavorite| run(&cx, move |h| favorite(h, r)).await);
    r.method(async |cx: Cx, r: Backlinks| run(&cx, move |h| backlinks(h, r.id)).await);
}

/// The pages are read on the second connection, so nobody who writes has to wait for a long list.
async fn start(cx: Cx, _: Start) -> Result<Overview> {
    let (space, favorites) = (space(&cx)?, run(&cx, |h| {
        h.open()?;
        h.tx.all(FavoriteRow::query().order(FavoriteRow::PLACE.asc()))
    }).await?);
    let home = all_pages(space);
    // Rows of databases that were opened as pages only if they are favorites or have pages under them.
    let sql = format!("SELECT {LISTED} FROM folio__page p
               WHERE home_id = ?1 AND +trashed_with IS NULL AND (kind = 'database' OR +database_id = ?2 OR kind = 'page' AND (
                 EXISTS(SELECT 1 FROM folio__favorite f WHERE f.user_id = ?3 AND f.page_id = p.id)
                 OR EXISTS(SELECT 1 FROM folio__page c WHERE c.parent_id = p.id AND +c.trashed_with IS NULL))) ORDER BY id");
    let values = [home_of(space).to_value(), home.to_value(), cx.user()?.to_value()];
    let pages = cx.read(move |r| r.query(&sql, &values)).await?.into_iter().map(listed).collect::<Result<Vec<_>>>()?;
    let known: BTreeSet<_> = pages.iter().map(|p| p.id).chain([all_pages_page(space)]).collect();
    let favorites = favorites.into_iter().filter(|f| known.contains(&f.page_id)).map(|f| Favorite { page: f.page_id, place: f.place }).collect();
    Ok(Overview { home, pages, favorites })
}
/// The columns of `PageInfo`.
pub const LISTED: &str = "id, kind, parent_id, database_id, title, icon, place, template, copying IS NOT NULL, edited_by, edited_at";
pub fn listed(row: Vec<Value>) -> Result<PageInfo> {
    let row: [Value; 11] = row.try_into().map_err(|_| Error::internal("a page has other columns"))?;
    let [id, kind, parent, database, title, icon, place, template, copying, edited_by, edited_at] = row;
    Ok(PageInfo {
        id: Id::from_value(id)?,
        kind: String::from_value(kind)?,
        parent: Option::from_value(parent)?,
        database: Option::from_value(database)?,
        title: String::from_value(title)?,
        icon: String::from_value(icon)?,
        place: String::from_value(place)?,
        template: bool::from_value(template)?,
        copying: bool::from_value(copying)?,
        edited_by: Id::from_value(edited_by)?,
        edited_at: i64::from_value(edited_at)?,
    })
}

fn create(h: &Here, r: CreatePage) -> Result<PageInfo> {
    let (title, icon) = (folio_core::title(&r.title)?, folio_core::icon(&r.icon)?);
    folio_core::place(&r.place)?;
    // Sent again, because the reply was lost.
    if h.tx.get::<PageRow>(&r.id)?.is_some() {
        return h.page(r.id).map(|p| info(&p));
    }
    if h.taken(r.id)? {
        return Err(not_found());
    }
    h.open()?;
    let database = h.under(r.parent)?;
    let t = h.own_table(database)?;
    let page = PageRow { parent_id: r.parent, database_id: Some(database), title, icon, place: r.place, ..new_page(r.id, h.home, h.me, now()) };
    h.tx.insert(&page)?;
    let row = row_of(&t, &page)?;
    store::room(h, &t, 1)?;
    store::insert(h, &t, &row)?;
    store::index(h, &t, &row, None)?;
    tell(h, &t, page.id)?;
    Ok(info(&page))
}

fn change(h: &Here, r: ChangePage) -> Result<PageInfo> {
    let old = h.own_page(r.id)?;
    let title = r.title.map(|t| folio_core::title(&t)).transpose()?.unwrap_or(old.title.clone());
    let icon = r.icon.map(|t| folio_core::icon(&t)).transpose()?.unwrap_or(old.icon.clone());
    let template = r.template.unwrap_or(old.template);
    if (&title, &icon, template) == (&old.title, &old.icon, old.template) {
        return Ok(info(&old));
    }
    let (me, now) = (h.me, now());
    if old.kind == "page" {
        rows::rename(h, old.id, &title, now)?;
    } else {
        h.tx.edit(&text_id(old.id), |t: &mut TextRow| (t.title, t.edited_at) = (title.clone(), now))?;
    }
    let new = h.tx.edit(&old.id, |p: &mut PageRow| (p.title, p.icon, p.template, p.edited_by, p.edited_at) = (title, icon, template, me, now))?;
    let Some(database) = old.database_id else {
        let d = h.database_on(old.id)?;
        crate::databases::follow_title(h, &d, &old, &new.title)?;
        h.tell(News::Tree)?;
        // Its page is also in `DatabaseInfo`.
        h.tell(News::Database { id: d.id })?;
        return Ok(info(&new));
    };
    let t = h.any_table(database)?;
    if template != old.template {
        store::set_template(h, &t, old.id, template)?;
        // Templates are in `DatabaseInfo`.
        if !t.is_home {
            h.tell(News::Database { id: t.id })?;
        }
    }
    tell(h, &t, old.id)?;
    Ok(info(&new))
}
/// A page was made or changed. The tree also has pages of rows, if there are others under them.
fn tell(h: &Here, t: &Table, id: Id<Page>) -> Result<()> {
    if !t.is_home {
        store::tell(h, t, vec![id])?;
    }
    h.tell(News::Tree)
}

struct Moving {
    /// Where its properties are now, and where they will be. None for databases.
    from: Option<(Table, RowNow)>,
    to: Option<Table>,
    cells: Cells,
    lost: Vec<LostProperty>,
}
fn may_move(h: &Here, id: Id<Page>, parent: Option<Id<Page>>) -> Result<Moving> {
    let page = h.own_page(id)?;
    if let Some(parent) = parent {
        let parent = h.own_page(parent)?;
        if parent.id == id || h.path(&parent)?.iter().any(|p| p.id == id) {
            return Err(Error::new("folio.into_itself", "A page cannot be moved under itself."));
        }
    }
    if page.kind == "database" {
        h.under_for_database(parent)?;
        return Ok(Moving { from: None, to: None, cells: Cells::new(), lost: vec![] });
    }
    let (from, row) = h.row(id)?;
    let to = h.under(parent)?;
    if to == from.id {
        return Ok(Moving { from: Some((from, row)), to: None, cells: Cells::new(), lost: vec![] });
    }
    let to = h.own_table(to)?;
    let (mut cells, mut lost) = store::carried(&from, &to, &row.cells);
    let whole = cells.clone();
    links::only_free(h, &to, &mut cells)?;
    lost.extend(whole.iter().filter(|(c, is)| cells.get(c) != Some(is)).filter_map(|(c, _)| to.column(*c).ok()).map(|c| c.name.clone()));
    let lost = lost.into_iter().map(|name| LostProperty { name, pages: 1 }).collect();
    Ok(Moving { from: Some((from, row)), to: Some(to), cells, lost })
}
fn move_page(h: &Here, r: MovePage) -> Result<()> {
    folio_core::place(&r.place)?;
    let Moving { from, to, cells, lost } = may_move(h, r.id, r.parent)?;
    let lost = lost.iter().map(|l| l.pages).sum::<u64>();
    if lost > r.agreed {
        return Err(crate::columns::more_lost(lost));
    }
    let page = h.tx.get::<PageRow>(&r.id)?.ok_or_else(not_found)?;
    if (page.parent_id, &page.place) == (r.parent, &r.place) {
        return Ok(());
    }
    let page = h.tx.edit(&r.id, |p: &mut PageRow| (p.parent_id, p.place) = (r.parent, r.place))?;
    if let Some((from, mut row)) = from {
        match to {
            // In a database there is only one order.
            None if !from.is_home => {
                store::put(h, &from, &mut row, page.place)?;
                store::tell(h, &from, vec![r.id])?;
            }
            None => {}
            Some(to) => {
                store::remove(h, &from, r.id)?;
                store::room(h, &to, 1)?;
                let row = RowNow { cells, place: page.place, ..row };
                store::insert(h, &to, &row)?;
                h.tx.edit(&r.id, |p: &mut PageRow| p.database_id = Some(to.id))?;
                store::index(h, &to, &row, None)?;
                for t in [&from, &to].into_iter().filter(|t| !t.is_home) {
                    store::tell(h, t, vec![r.id])?;
                }
            }
        }
    }
    h.tell(News::Tree)
}

fn favorite(h: &Here, r: SetFavorite) -> Result<()> {
    let page = h.opened(r.page)?;
    let key = (h.me, page.id);
    let old = h.tx.get::<FavoriteRow>(&key)?;
    match (r.place, old) {
        (None, None) => return Ok(()),
        (None, Some(_)) => h.tx.delete::<FavoriteRow>(&key)?,
        (Some(place), old) => {
            folio_core::place(&place)?;
            match old {
                Some(_) => h.tx.edit(&key, |f: &mut FavoriteRow| f.place = place).map(drop)?,
                None => h.tx.insert(&FavoriteRow { user_id: h.me, page_id: page.id, place })?,
            }
        }
    }
    // Only this person has them.
    h.tx.tell([h.me], Told::News(h.space, News::Tree));
    Ok(())
}

/// The titles of those pages that can be opened.
pub fn titles(h: &Here, pages: impl IntoIterator<Item = Id<Page>>) -> Result<BTreeMap<Id<Page>, String>> {
    let pages: BTreeSet<_> = pages.into_iter().collect();
    if pages.is_empty() {
        return Ok(BTreeMap::new());
    }
    let q = PageRow::query().filter(PageRow::ID.is_in(pages.iter().copied())).filter(PageRow::HOME_ID.eq(h.home)).filter(PageRow::TRASHED_WITH.is_null());
    let mut all: BTreeMap<_, _> = h.tx.all(q)?.into_iter().map(|p| (p.id, p.title)).collect();
    // Rows that are no pages yet.
    for id in pages {
        let Some(t) = h.tx.get::<TextRow>(&text_id(id))?.filter(|t| t.home_id == h.home && !t.hidden && !all.contains_key(&id)) else { continue };
        if h.tx.get::<PageRow>(&id)?.is_none() && h.table(t.database_id).is_ok() {
            all.insert(id, t.title);
        }
    }
    Ok(all)
}

fn backlinks(h: &Here, id: Id<Page>) -> Result<Vec<Backlink>> {
    if h.tx.get::<PageRow>(&id)?.is_some() { drop(h.page(id)?) } else { h.is_here(id)? }
    let mut by_page: BTreeMap<_, BTreeSet<_>> = BTreeMap::new();
    for l in h.tx.all(PageLinkRow::query().filter(PageLinkRow::TO_PAGE.eq(id)))? {
        if l.from_page != id {
            by_page.entry(l.from_page).or_default().insert(l.block);
        }
    }
    let shown = PageRow::query().filter(PageRow::ID.is_in(by_page.keys().copied())).filter(PageRow::HOME_ID.eq(h.home)).filter(PageRow::TRASHED_WITH.is_null());
    let mut all = vec![];
    for page in h.tx.all(shown.order(PageRow::EDITED_AT.desc()).order(PageRow::ID.desc()).limit(LINKED as u32))? {
        // The first one on the page.
        let block = BlockRow::query().filter(BlockRow::ID.is_in(by_page[&page.id].iter().copied())).order(BlockRow::PLACE.asc());
        let Some(b) = h.tx.first(block)? else { continue };
        let names = titles(h, block::links(&b.kind, &b.content.0).pages)?;
        let line = block::text(&b.kind, &b.content.0, &|p| names.get(&p).cloned());
        let around = names.get(&id).map_or("", |t| t.split_whitespace().next().unwrap_or_default());
        all.push(Backlink { page: info(&page), part: text::Wanted::new(around).part(&line) });
    }
    Ok(all)
}
