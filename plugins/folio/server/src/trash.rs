//! Deleting pages and bringing them back.
use crate::{Cx, Folio, here::*, links, store, table::{RowNow, Table, Values, text}, tables::*};
use folio_api::*;
use folio_core::{KEPT, busy, limit, not_found, now, query::table};
use std::collections::{BTreeMap, BTreeSet};
use twodb_sdk::{Value, prelude::*};

const AT_ONCE: usize = 500;

pub fn register(r: &mut Registrar<Folio>) {
    r.method(async |cx: Cx, r: TrashPages| run(&cx, move |h| trash(h, r.ids)).await);
    r.method(async |cx: Cx, r: RestorePages| run(&cx, move |h| restore(h, r.ids)).await);
    r.method(list);
    r.method(async |cx: Cx, r: DeletePage| run(&cx, move |h| delete(h, r.id)).await);
}

fn few(ids: &[Id<Page>]) -> Result<()> {
    if ids.len() > AT_ONCE { Err(limit(format!("Choose at most {AT_ONCE} pages at once."))) } else { Ok(()) }
}
/// A page in the trash that was deleted itself, not with one above it.
fn deleted(h: &Here, id: Id<Page>) -> Result<PageRow> {
    let p = h.in_space::<PageRow>(id)?;
    if p.trashed_with != Some(id) || h.tx.get::<GoneRow>(&id)?.is_some() { Err(not_found()) } else { Ok(p) }
}

/// A row that is no page yet gets one, so that the rest is the same for both. Not in the trash: see [`restore`].
fn page_of(h: &Here, id: Id<Page>) -> Result<PageRow> {
    match h.in_space::<PageRow>(id) {
        Err(e) if h.tx.get::<PageRow>(&id)?.is_some() => Err(e),
        Err(_) => h.opened(id),
        page => page,
    }
}
/// Those higher up first. So a page that is given together with one above it goes and comes back with that.
fn from_the_top(h: &Here, ids: Vec<Id<Page>>) -> Result<Vec<Id<Page>>> {
    few(&ids)?;
    let mut all = vec![];
    for id in ids {
        all.push((h.path(&page_of(h, id)?)?.len(), id));
    }
    all.sort();
    Ok(all.into_iter().map(|a| a.1).collect())
}

fn trash(h: &Here, ids: Vec<Id<Page>>) -> Result<()> {
    let mut changed = Changed::default();
    for id in from_the_top(h, ids)? {
        let page = h.in_space::<PageRow>(id)?;
        if page.kind == "home" {
            return Err(fixed());
        }
        // It is there already, maybe with one of these. Or it was sent again.
        if let Some(with) = page.trashed_with {
            if h.tx.get::<GoneRow>(&with)?.is_some() {
                return Err(not_found());
            }
            continue;
        }
        // A copy still gets text. Its top page can go, as then the whole copy goes.
        if page.copying.is_some_and(|top| top != id) {
            return Err(busy());
        }
        mark(h, id)?;
        changed.databases.extend(links::trashed_with(h, id)?);
        changed.add(&page);
    }
    changed.tell(h)
}
/// What windows have to load again.
#[derive(Default)]
struct Changed {
    any: bool,
    /// Went or came with them. What is linked with these looks different now.
    databases: BTreeSet<Id<Database>>,
    rows: BTreeMap<Id<Database>, Vec<Id<Page>>>,
}
impl Changed {
    fn add(&mut self, p: &PageRow) {
        self.any = true;
        if let Some(d) = p.database_id {
            self.rows.entry(d).or_default().push(p.id);
        }
    }
    fn tell(self, h: &Here) -> Result<()> {
        for (database, ids) in self.rows.into_iter().filter(|r| r.0 != all_pages(h.space)) {
            store::tell(h, &h.any_table(database)?, ids)?;
        }
        self.databases.into_iter().try_for_each(|d| h.tell_linked(d, true))?;
        if self.any { h.tell(News::Tree) } else { Ok(()) }
    }
}
/// The page and everything below it that is not in the trash already.
///
/// The `+` keeps SQLite from using the index of `trashed_with`, in which nearly all pages are the same: 700 ms instead of 7 for 5,000.
fn mark(h: &Here, top: Id<Page>) -> Result<()> {
    let sql = "WITH RECURSIVE x(id) AS (SELECT ?1 UNION SELECT p.id FROM folio__page p JOIN x ON p.parent_id = x.id WHERE +p.trashed_with IS NULL)
               UPDATE folio__page SET trashed_with = ?1, trashed_at = ?2 WHERE id IN x";
    h.tx.runtime().execute(sql, &[text(top), Value::Integer(now())])?;
    h.tx.runtime().execute("UPDATE folio__text SET hidden = 1 WHERE id IN (SELECT id FROM folio__page WHERE trashed_with = ?1)", &[text(top)])?;
    // Rows have the same mark as their pages. Those that are no pages go with their database, and need none.
    for (database, number) in databases_of(h, top)? {
        let sql = format!("UPDATE {} SET trashed_with = ?1, trashed_at = ?2 WHERE id IN (SELECT id FROM folio__page WHERE trashed_with = ?1 AND +database_id = ?3)", table(number));
        h.tx.runtime().execute(&sql, &[text(top), Value::Integer(now()), text(database)])?;
    }
    Ok(())
}
/// Where the rows of these pages are.
fn databases_of(h: &Here, top: Id<Page>) -> Result<Vec<(Id<Database>, i64)>> {
    let sql = "SELECT d.id, d.number FROM folio__database d WHERE d.number IS NOT NULL AND d.id IN (SELECT database_id FROM folio__page WHERE trashed_with = ?1)";
    h.tx.runtime().query(sql, &[text(top)])?.into_iter().map(|r| { let mut v = Values::of(r); Ok((v.next()?, v.next()?)) }).collect()
}

fn restore(h: &Here, ids: Vec<Id<Page>>) -> Result<()> {
    few(&ids)?;
    let (mut pages, mut rows) = (vec![], BTreeMap::<_, Vec<_>>::new());
    for id in ids {
        // A row that was never opened is no page.
        if h.tx.get::<PageRow>(&id)?.is_some() { pages.push(id) } else { rows.entry(h.row(id)?.0.id).or_default().push(id) }
    }
    restore_pages(h, pages)?;
    // After the pages, as their database can be one of these.
    rows.into_iter().try_for_each(|(database, ids)| restore_rows(h, database, ids))
}
fn restore_pages(h: &Here, ids: Vec<Id<Page>>) -> Result<()> {
    let mut changed = Changed::default();
    for id in from_the_top(h, ids)? {
        let page = h.in_space::<PageRow>(id)?;
        // Sent again, or it came back with another one.
        if page.trashed_with.is_none() {
            continue;
        }
        let page = deleted(h, id)?;
        // The one above it was deleted too.
        let lost = match page.parent_id {
            None => false,
            Some(p) => h.tx.get::<PageRow>(&p)?.is_none_or(|p| p.trashed_with.is_some()),
        };
        if lost {
            // A row without its database would lose its values. First the database has to come back.
            if page.database_id.is_some_and(|d| d != all_pages(h.space)) {
                return Err(not_found());
            }
            let place = h.end_of_top()?;
            h.tx.edit(&id, |p: &mut PageRow| (p.parent_id, p.place) = (None, place))?;
        }
        for (_, number) in databases_of(h, id)? {
            unmark(h, number, id)?;
        }
        changed.databases.extend(links::trashed_with(h, id)?);
        // What is still being copied is shown to the search when it is complete.
        h.tx.runtime().execute("UPDATE folio__text SET hidden = 0 WHERE id IN (SELECT id FROM folio__page WHERE trashed_with = ?1 AND +copying IS NULL)", &[text(id)])?;
        h.tx.runtime().execute("UPDATE folio__page SET trashed_with = NULL, trashed_at = NULL WHERE trashed_with = ?1", &[text(id)])?;
        changed.add(&page);
    }
    changed.tell(h)
}
fn unmark(h: &Here, number: i64, top: Id<Page>) -> Result<()> {
    // The time is in an index.
    h.tx.runtime().execute(&format!("UPDATE {} SET trashed_with = NULL, trashed_at = NULL WHERE trashed_at IS NOT NULL AND trashed_with = ?1", table(number)), &[text(top)]).map(drop)
}

/// Rows of one database. One that is a page goes with everything under it.
fn rows_of(h: &Here, database: Id<Database>, ids: Vec<Id<Page>>) -> Result<(Table, Vec<RowNow>)> {
    few(&ids)?;
    let (t, ids) = (h.own_table(database)?, ids.into_iter().collect::<BTreeSet<_>>().into_iter().collect::<Vec<_>>());
    let rows = t.rows(&h.tx.runtime(), &ids)?;
    if rows.len() < ids.len() { Err(not_found()) } else { Ok((t, rows)) }
}
pub fn rows(h: &Here, database: Id<Database>, ids: Vec<Id<Page>>) -> Result<()> {
    let (t, rows) = rows_of(h, database, ids)?;
    let (pages, others): (Vec<_>, Vec<_>) = rows.into_iter().partition(|r| r.icon.is_some());
    trash(h, pages.iter().map(|r| r.id).collect())?;
    let mut changed = vec![];
    for r in others {
        if r.copying {
            return Err(busy());
        }
        if r.trashed_with.is_some() {
            if h.tx.get::<GoneRow>(&r.id)?.is_some() {
                return Err(not_found());
            }
            continue;
        }
        h.tx.runtime().execute(&format!("UPDATE {} SET trashed_with = ?1, trashed_at = ?2 WHERE id = ?1", t.name()), &[text(r.id), Value::Integer(now())])?;
        h.tx.edit(&text_id(r.id), |x: &mut TextRow| x.hidden = true)?;
        changed.push(r.id);
    }
    store::tell(h, &t, changed)
}
pub fn restore_rows(h: &Here, database: Id<Database>, ids: Vec<Id<Page>>) -> Result<()> {
    let (t, rows) = rows_of(h, database, ids)?;
    let (pages, others): (Vec<_>, Vec<_>) = rows.into_iter().partition(|r| r.icon.is_some());
    restore_pages(h, pages.iter().map(|r| r.id).collect())?;
    let mut changed = vec![];
    for r in others.into_iter().filter(|r| r.trashed_with.is_some()) {
        if h.tx.get::<GoneRow>(&r.id)?.is_some() {
            return Err(not_found());
        }
        unmark(h, t.number, r.id)?;
        h.tx.edit(&text_id(r.id), |x: &mut TextRow| x.hidden = false)?;
        changed.push(r.id);
    }
    store::tell(h, &t, changed)
}

/// What was deleted last comes first. Rows are in the trash of their database, see `folio.row.list`.
async fn list(cx: Cx, _: ListTrash) -> Result<Vec<Trashed>> {
    let mut all = run(&cx, tops).await?;
    // Counting many rows takes a moment, so nobody who writes waits for that.
    cx.read(move |q| {
        for t in &mut all {
            let sql = "SELECT d.number FROM folio__database d JOIN folio__page p ON p.id = d.page_id WHERE p.trashed_with = ?1 AND d.number IS NOT NULL";
            for number in q.query(sql, &[text(t.page.id)])? {
                let sql = format!("SELECT count(*) FROM {} WHERE template = 0 AND (trashed_with IS NULL OR trashed_with = ?1)", table(Values::of(number).next()?));
                t.rows += Values::of(q.query(&sql, &[text(t.page.id)])?.remove(0)).next::<i64>()? as u64;
            }
        }
        Ok(all)
    })
    .await
}
fn tops(h: &Here) -> Result<Vec<Trashed>> {
    let home = all_pages(h.space);
    let mut under: BTreeMap<Id<Page>, i64> = BTreeMap::new();
    let sql = "SELECT trashed_with, sum(id <> trashed_with AND (database_id IS NULL OR database_id = ?2)) FROM folio__page WHERE home_id = ?1 AND trashed_with IS NOT NULL GROUP BY trashed_with";
    for row in h.tx.runtime().query(sql, &[text(h.home), text(home)])? {
        let mut v = Values::of(row);
        under.insert(v.next()?, v.next()?);
    }
    let mut all = vec![];
    let tops = PageRow::query().filter(PageRow::ID.is_in(under.keys().copied()));
    for p in h.tx.all(tops.order(PageRow::TRASHED_AT.desc()))? {
        let is_row = p.database_id.is_some_and(|d| d != home);
        if !is_row && h.tx.get::<GoneRow>(&p.id)?.is_none() {
            all.push(Trashed { under_it: under[&p.id] as u32, rows: 0, until: p.trashed_at.unwrap_or(0) + KEPT, page: info(&p) });
        }
    }
    Ok(all)
}

/// Gone at once for everybody. The clean-up takes it apart in small steps.
fn delete(h: &Here, id: Id<Page>) -> Result<()> {
    // Sent again.
    let page = h.tx.get::<PageRow>(&id)?;
    let (row, database) = match &page {
        Some(_) => (None, h.in_space::<PageRow>(id)?.database_id),
        None => { let (t, r) = h.row(id)?; (Some(r), Some(t.id)) }
    };
    if h.tx.get::<GoneRow>(&id)?.is_some() {
        return Ok(());
    }
    match row {
        Some(r) if r.trashed_with != Some(id) => return Err(not_found()),
        Some(_) => {}
        None => drop(deleted(h, id)?),
    }
    h.tx.insert(&GoneRow { id })?;
    h.tell(News::Tree)?;
    if let Some(d) = database.filter(|d| *d != all_pages(h.space)) {
        store::tell(h, &h.any_table(d)?, vec![id])?;
    }
    h.tx.enqueue(crate::upkeep::clean_soon())
}
