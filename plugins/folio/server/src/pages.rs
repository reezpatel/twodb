//! The tree of pages.
use crate::{Cx, Folio, here::*, live::Told, tables::*, write::page_text};
use folio_api::*;
use folio_core::{block, now, text};
use std::collections::{BTreeMap, BTreeSet};
use twodb_sdk::{ColumnValue, Value, prelude::*};

/// So many pages are shown under "Linked from".
const LINKED: usize = 200;

pub fn register(r: &mut Registrar<Folio>) {
    r.method(start);
    r.method(async |cx: Cx, r: CreatePage| run(&cx, move |h| create(h, r)).await);
    r.method(async |cx: Cx, r: ChangePage| run(&cx, move |h| change(h, r)).await);
    r.method(async |cx: Cx, r: PreviewMove| run(&cx, move |h| Ok(MovePreview { lost: may_move(h, r.id, r.parent)?.2 })).await);
    r.method(async |cx: Cx, r: MovePage| run(&cx, move |h| move_page(h, r)).await);
    r.method(async |cx: Cx, r: GetPage| run(&cx, move |h| page_text(h, h.page(r.id)?)).await);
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
    // Not the rows of databases that were opened as pages. The columns are those of `PageInfo`.
    let sql = "SELECT id, kind, parent_id, database_id, title, icon, place, template, copying IS NOT NULL, edited_by, edited_at FROM folio__page
               WHERE home_id = ?1 AND +trashed_with IS NULL AND (kind = 'database' OR +database_id = ?2) ORDER BY id";
    let values = [home_of(space).to_value(), home.to_value()];
    let pages = cx.read(move |r| r.query(sql, &values)).await?.into_iter().map(listed).collect::<Result<Vec<_>>>()?;
    let known: BTreeSet<_> = pages.iter().map(|p| p.id).chain([all_pages_page(space)]).collect();
    let favorites = favorites.into_iter().filter(|f| known.contains(&f.page_id)).map(|f| Favorite { page: f.page_id, place: f.place }).collect();
    Ok(Overview { home, pages, favorites })
}
fn listed(row: Vec<Value>) -> Result<PageInfo> {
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
    h.open()?;
    let database_id = Some(h.under(r.parent)?);
    let page = PageRow { parent_id: r.parent, database_id, title, icon, place: r.place, ..new_page(r.id, h.home, h.me, now()) };
    h.tx.insert(&page)?;
    insert_text(h.tx, &page, String::new())?;
    h.tell(News::Tree)?;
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
    h.tx.edit(&text_id(old.id), |t: &mut TextRow| (t.title, t.edited_at) = (title.clone(), now))?;
    let new = h.tx.edit(&old.id, |p: &mut PageRow| (p.title, p.icon, p.template, p.edited_by, p.edited_at) = (title, icon, template, me, now))?;
    h.tell(News::Tree)?;
    Ok(info(&new))
}

/// The page, the database that will have its properties, and which of them that one does not have.
fn may_move(h: &Here, id: Id<Page>, parent: Option<Id<Page>>) -> Result<(PageRow, Id<Database>, Vec<LostProperty>)> {
    let page = h.own_page(id)?;
    let database = h.under(parent)?;
    if let Some(parent) = parent {
        let parent = h.page(parent)?;
        if parent.id == id || h.path(&parent)?.iter().any(|p| p.id == id) {
            return Err(Error::new("folio.into_itself", "A page cannot be moved under itself."));
        }
    }
    // So far there is only "All pages", so nothing can be lost.
    Ok((page, database, vec![]))
}
fn move_page(h: &Here, r: MovePage) -> Result<()> {
    folio_core::place(&r.place)?;
    let (page, database, lost) = may_move(h, r.id, r.parent)?;
    if lost.iter().map(|l| l.pages).sum::<u64>() > r.agreed {
        return Err(Error::new("folio.more_lost", "More would be lost now than you agreed to."));
    }
    if (page.parent_id, &page.place) == (r.parent, &r.place) {
        return Ok(());
    }
    h.tx.edit(&r.id, |p: &mut PageRow| {
        (p.parent_id, p.place) = (r.parent, r.place);
        p.database_id = p.database_id.map(|_| database);
    })?;
    h.tell(News::Tree)
}

fn favorite(h: &Here, r: SetFavorite) -> Result<()> {
    let page = h.page(r.page)?;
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
    let q = PageRow::query().filter(PageRow::ID.is_in(pages)).filter(PageRow::HOME_ID.eq(h.home)).filter(PageRow::TRASHED_WITH.is_null());
    Ok(h.tx.all(q)?.into_iter().map(|p| (p.id, p.title)).collect())
}

fn backlinks(h: &Here, id: Id<Page>) -> Result<Vec<Backlink>> {
    h.page(id)?;
    let mut by_page: BTreeMap<_, BTreeSet<_>> = BTreeMap::new();
    for l in h.tx.all(PageLinkRow::query().filter(PageLinkRow::TO_PAGE.eq(id)))? {
        if l.from_page != id {
            by_page.entry(l.from_page).or_default().insert(l.block);
        }
    }
    let shown = PageRow::query().filter(PageRow::ID.is_in(by_page.keys().copied())).filter(PageRow::HOME_ID.eq(h.home)).filter(PageRow::TRASHED_WITH.is_null());
    let mut all = vec![];
    for page in h.tx.all(shown.order(PageRow::EDITED_AT.desc()).limit(LINKED as u32))? {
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

/// What a page has as a row of "All pages". It has no columns yet.
pub fn row(p: &PageRow, text: bool) -> Option<RowInfo> {
    (p.kind == "page").then(|| RowInfo { id: p.id, cells: BTreeMap::new(), text, icon: p.icon.clone(), place: p.place.clone() })
}
