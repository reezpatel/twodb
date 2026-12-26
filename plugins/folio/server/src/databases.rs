//! Databases and their views.
use crate::{Cx, Folio, here::*, store, table::*, tables::*};
use folio_api::*;
use folio_core::{cell, invalid, limit, not_found, now, view};
use std::collections::BTreeSet;
use twodb_sdk::prelude::*;

const VIEWS: usize = 100;
/// So many templates are listed.
const TEMPLATES: usize = 200;

pub fn register(r: &mut Registrar<Folio>) {
    r.method(async |cx: Cx, r: CreateDatabase| run(&cx, move |h| create(h, r)).await);
    // Counting the rows of a large one takes a moment, so nobody who writes waits for that.
    r.method(async |cx: Cx, r: GetDatabase| {
        has_table(&cx, r.id).await?;
        let home = home_of(space(&cx)?);
        cx.read(move |q| get(q, home, r.id)).await
    });
    r.method(async |cx: Cx, r: SaveView| run(&cx, move |h| save_view(h, r)).await);
    r.method(async |cx: Cx, r: DeleteView| run(&cx, move |h| delete_view(h, r.id)).await);
}

pub fn get(q: &impl Reads, home: Id<HomeRow>, id: Id<Database>) -> Result<DatabaseInfo> {
    let t = Table::in_space(q, home, id)?;
    let page = q.read(&format!("SELECT {} FROM folio__page WHERE id = ?1", crate::pages::LISTED), &[text(t.page)])?.pop().ok_or_else(not_found)?;
    let columns = t.query("");
    let views = t.views(q)?.into_iter().map(|v| view::shown(v, &columns)).collect();
    let sql = format!("SELECT r.id FROM {} r WHERE r.template = 1 AND r.trashed_at IS NULL AND r.copying = 0 ORDER BY r.place, r.id LIMIT {TEMPLATES}", t.name());
    let ids = q.read(&sql, &[])?.into_iter().map(|r| Values::of(r).next()).collect::<Result<Vec<_>>>()?;
    let templates = t.rows(q, &ids)?.iter().map(|r| r.page(&t)).collect();
    Ok(DatabaseInfo {
        id, page: crate::pages::listed(page)?, sql_name: t.sql_name.clone(), columns: t.infos(), deleted: t.deleted.iter().map(Col::info).collect(), views, templates, rows: t.count(q)? as u64,
    })
}

/// Names of databases for own SQL are unique in a space.
pub fn free_sql_name(h: &Here, name: &str) -> Result<String> {
    let all = h.tx.runtime().query("SELECT d.sql_name FROM folio__database d JOIN folio__page p ON p.id = d.page_id WHERE p.home_id = ?1", &[text(h.home)])?;
    let taken = all.into_iter().map(|r| Values::of(r).next()).collect::<Result<BTreeSet<String>>>()?;
    Ok(sql_name(name, "database", &taken))
}

fn create(h: &Here, r: CreateDatabase) -> Result<DatabaseInfo> {
    let (title, icon) = (folio_core::title(&r.page.title)?, folio_core::icon(&r.page.icon)?);
    folio_core::place(&r.page.place)?;
    let q = h.tx.runtime();
    // Sent again, because the reply was lost.
    if let Some(d) = h.tx.get::<DatabaseRow>(&r.id)? {
        return if d.page_id == r.page.id { get(&q, h.home, r.id) } else { Err(not_found()) };
    }
    if h.taken(r.page.id)? {
        return Err(not_found());
    }
    // So whoever knows the page knows the database.
    if r.id.to_bytes() != r.page.id.to_bytes() {
        return Err(invalid("A database has the same id as its page."));
    }
    h.open()?;
    h.under_for_database(r.page.parent)?;
    let page = PageRow { parent_id: r.page.parent, kind: "database".into(), title, icon, place: r.page.place, ..new_page(r.page.id, h.home, h.me, now()) };
    h.tx.insert(&page)?;
    h.tx.insert(&DatabaseRow { id: r.id, page_id: page.id, number: None, sql_name: free_sql_name(h, &page.title)?, next_column: 1 })?;
    crate::table::create(h, r.id)?;
    first_view(h, r.id)?;
    insert_text(h.tx, &page, r.id, String::new())?;
    for c in r.columns {
        crate::columns::insert(h, &h.table(r.id)?, c)?;
    }
    h.tell(News::Tree)?;
    get(&q, h.home, r.id)
}

fn save_view(h: &Here, r: SaveView) -> Result<()> {
    let t = h.own_table(r.database)?;
    let view = view::check(r.view, &t.query(""))?;
    let settings = json(&view)?;
    match h.tx.get::<ViewRow>(&view.id)? {
        Some(old) if old.database_id != t.id => return Err(not_found()),
        Some(old) if old.settings == settings => return Ok(()),
        Some(_) => h.tx.edit(&view.id, |v: &mut ViewRow| v.settings = settings).map(drop)?,
        None => {
            if h.tx.count(ViewRow::query().filter(ViewRow::DATABASE_ID.eq(t.id)))? >= VIEWS as u64 {
                return Err(limit(format!("A database has at most {VIEWS} views.")));
            }
            h.tx.insert(&ViewRow { id: view.id, database_id: t.id, settings })?;
        }
    }
    h.tell(News::Database { id: t.id })
}
fn delete_view(h: &Here, id: Id<View>) -> Result<()> {
    let v = h.in_space::<ViewRow>(id)?;
    h.own_table(v.database_id)?;
    if h.tx.count(ViewRow::query().filter(ViewRow::DATABASE_ID.eq(v.database_id)))? == 1 {
        return Err(invalid("A database needs at least one view."));
    }
    h.tx.delete::<ViewRow>(&id)?;
    h.tell(News::Database { id: v.database_id })
}

/// The structure and templates of a copied database, without its rows. Those come with [`copy_rows`].
pub fn copy_structure(h: &Here, from: &Table, id: Id<Database>, page: &PageRow) -> Result<()> {
    h.tx.insert(&DatabaseRow { id, page_id: page.id, number: None, sql_name: free_sql_name(h, &page.title)?, next_column: 1 })?;
    crate::table::create(h, id)?;
    let new = h.any_table(id)?;
    let places = folio_core::places_of_copy(&from.columns.iter().filter(|c| !c.is_title()).map(|c| &*c.place).collect::<Vec<_>>());
    let mut places = places.into_iter();
    for c in &from.columns {
        let column = copied_column(from.id, id, c.id);
        if c.is_title() {
            let (name, sql_name) = (c.name.clone(), c.sql_name.clone());
            h.tx.edit(&column, |r: &mut ColumnRow| (r.name, r.sql_name) = (name, sql_name))?;
            continue;
        }
        let (number, pairs) = number_and_pairs(make_place(h, id, new.number, &c.kind)?);
        let list = c.list.map(|_| next_column(h, id)).transpose()?;
        h.tx.insert(&ColumnRow {
            id: column, database_id: id, name: c.name.clone(), sql_name: c.sql_name.clone(), number, pairs, list, settings: json(&c.kind)?, place: places.next().unwrap_or_default(), deleted_at: None,
        })?;
        if let Some(list) = list {
            let places = folio_core::places_of_copy(&c.choices.iter().map(|x| &*x.place).collect::<Vec<_>>());
            let choices: Vec<_> = c.choices.iter().zip(places).map(|(x, place)| ChoiceInfo { id: copied_choice(id, x.id), place, ..x.clone() }).collect();
            insert_choices(h, column, list, &choices)?;
        }
    }
    let views = from.views(&h.tx.runtime())?;
    let places = folio_core::places_of_copy(&views.iter().map(|v| &*v.place).collect::<Vec<_>>());
    let known: BTreeSet<_> = from.columns.iter().flat_map(|c| &c.choices).map(|c| c.id.to_string()).collect();
    for (v, place) in views.into_iter().zip(places) {
        // What does not fit is not copied, as nobody can bring it back there.
        let v = view::shown(v, &from.query(""));
        let choice = |c: &str| known.contains(c).then(|| c.parse().map(|c| copied_choice(id, c).to_string()).ok()).flatten();
        let mut v = view::copied(v, &|c| copied_column(from.id, id, c), &choice);
        (v.id, v.place) = (copied_view(id, v.id), place);
        h.tx.insert(&ViewRow { id: v.id, database_id: id, settings: json(&v)? })?;
    }
    Ok(())
}
fn copied_column(from: Id<Database>, to: Id<Database>, old: Id<Column>) -> Id<Column> {
    if old == title_id(from) { title_id(to) } else { Id::derived("folio.copy.column", &format!("{to}/{old}")) }
}
fn copied_choice(to: Id<Database>, old: Id<Choice>) -> Id<Choice> {
    Id::derived("folio.copy.choice", &format!("{to}/{old}"))
}
pub fn copied_view(to: Id<Database>, old: Id<View>) -> Id<View> {
    Id::derived("folio.copy.view", &format!("{to}/{old}"))
}

/// Copies the next rows, and gives the last one. `rows`: not only templates. `new_id` is the id of the copy.
///
/// Pages of rows were copied at the beginning. So if a row was deleted since then, it is copied when it has such a page.
pub fn copy_rows(h: &Here, from: &Table, to: &Table, after: Option<Id<Page>>, count: usize, rows: bool, new_id: &dyn Fn(Id<Page>) -> Id<Page>) -> Result<Option<Id<Page>>> {
    let sql = format!("SELECT r.id FROM {} r WHERE r.id > ?1 AND r.copying = 0 AND (?2 OR r.template = 1) ORDER BY r.id LIMIT {count}", from.name());
    let ids = h.tx.runtime().query(&sql, &[after.map_or(twodb_sdk::Value::Text(String::new()), text), twodb_sdk::Value::Integer(rows.into())])?;
    let ids = ids.into_iter().map(|r| Values::of(r).next()).collect::<Result<Vec<Id<Page>>>>()?;
    for r in from.rows(&h.tx.runtime(), &ids)? {
        let id = new_id(r.id);
        let page = h.tx.get::<PageRow>(&id)?;
        if r.trashed_with.is_some() && page.is_none() || to.row(&h.tx.runtime(), id)?.is_some() {
            continue;
        }
        let mut cells = Cells::new();
        for (c, is) in r.cells {
            let c = from.column(c)?;
            let new = copied_column(from.id, to.id, c.id);
            if matches!(c.at, folio_core::query::At::Fixed(_)) || to.column(new).is_err() {
                continue;
            }
            let choice = |i: &String| i.parse().map(|i| copied_choice(to.id, i).to_string()).map_err(Error::internal);
            cells.insert(new, match is {
                cell::Is::Text(i) if c.has_choices() => cell::Is::Text(choice(&i)?),
                cell::Is::Many(ids) if c.has_choices() => cell::Is::Many(ids.iter().map(choice).collect::<Result<_>>()?),
                is => is,
            });
        }
        // The page has its title from the beginning, and both must be the same.
        if let Some(p) = &page {
            set_title(&mut cells, to, &p.title)?;
        }
        let at = now();
        let r = RowNow { id, cells, trashed_with: None, trashed_at: None, created_by: h.me, created_at: at, edited_by: h.me, edited_at: at, copying: false, ..r };
        store::insert(h, to, &r)?;
        // That of a page comes with its text.
        if page.is_none_or(|p| p.copy_from.is_none()) {
            store::index(h, to, &r, None)?;
        }
    }
    Ok((ids.len() == count).then(|| ids[count - 1]))
}
/// Pages that were copied, but whose rows went away before they could be.
pub fn rows_for_pages(h: &Here, t: &Table) -> Result<()> {
    let sql = format!("SELECT id FROM folio__page p WHERE database_id = ?1 AND NOT EXISTS(SELECT 1 FROM {} r WHERE r.id = p.id)", t.name());
    for row in h.tx.runtime().query(&sql, &[text(t.id)])? {
        let p = h.tx.get::<PageRow>(&Values::of(row).next()?)?.ok_or_else(not_found)?;
        store::insert(h, t, &row_of(t, &p)?)?;
        if p.copy_from.is_none() {
            store::index(h, t, &row_of(t, &p)?, None)?;
        }
    }
    Ok(())
}
pub fn set_title(cells: &mut Cells, t: &Table, title: &str) -> Result<()> {
    let id = t.title()?.id;
    if title.is_empty() { cells.remove(&id) } else { cells.insert(id, cell::Is::Text(title.into())) };
    Ok(())
}
/// The row of a page that has nothing but its title.
pub fn row_of(t: &Table, p: &PageRow) -> Result<RowNow> {
    let mut cells = Cells::new();
    set_title(&mut cells, t, &p.title)?;
    Ok(RowNow {
        id: p.id, place: p.place.clone(), template: p.template, copying: t.is_home && p.copying.is_some(), trashed_with: p.trashed_with, trashed_at: p.trashed_at, created_by: p.created_by, created_at: p.created_at,
        edited_by: p.edited_by, edited_at: p.edited_at, icon: Some(p.icon.clone()), parent: p.parent_id, text: false, cells,
    })
}
