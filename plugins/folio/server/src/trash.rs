//! Deleting pages and bringing them back.
use crate::{Cx, Folio, here::*, tables::*};
use folio_api::*;
use folio_core::{DAY, busy, limit, not_found, now};
use std::collections::BTreeMap;
use twodb_sdk::{Value, prelude::*};

pub const KEPT: i64 = 30 * DAY;
const AT_ONCE: usize = 500;

pub fn register(r: &mut Registrar<Folio>) {
    r.method(async |cx: Cx, r: TrashPages| run(&cx, move |h| trash(h, r.ids)).await);
    r.method(async |cx: Cx, r: RestorePages| run(&cx, move |h| restore(h, r.ids)).await);
    r.method(async |cx: Cx, _: ListTrash| run(&cx, list).await);
    r.method(async |cx: Cx, r: DeletePage| run(&cx, move |h| delete(h, r.id)).await);
}

fn text(id: impl std::fmt::Display) -> Value {
    Value::Text(id.to_string())
}
fn few(ids: &[Id<Page>]) -> Result<()> {
    if ids.len() > AT_ONCE { Err(limit(format!("Choose at most {AT_ONCE} pages at once."))) } else { Ok(()) }
}
/// A page in the trash that was deleted itself, not with one above it.
fn deleted(h: &Here, id: Id<Page>) -> Result<PageRow> {
    let p = h.in_space::<PageRow>(id)?;
    if p.trashed_with != Some(id) || h.tx.get::<GoneRow>(&id)?.is_some() { Err(not_found()) } else { Ok(p) }
}

/// Those higher up first. So a page that is given together with one above it goes and comes back with that.
fn from_the_top(h: &Here, ids: Vec<Id<Page>>) -> Result<Vec<Id<Page>>> {
    few(&ids)?;
    let mut all = vec![];
    for id in ids {
        all.push((h.path(&h.in_space(id)?)?.len(), id));
    }
    all.sort();
    Ok(all.into_iter().map(|a| a.1).collect())
}

fn trash(h: &Here, ids: Vec<Id<Page>>) -> Result<()> {
    let mut changed = false;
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
        changed = true;
    }
    if changed { h.tell(News::Tree) } else { Ok(()) }
}
/// The page and everything below it that is not in the trash already.
///
/// The `+` keeps SQLite from using the index of `trashed_with`, in which nearly all pages are the same: 700 ms instead of 7 for 5,000.
fn mark(h: &Here, top: Id<Page>) -> Result<()> {
    let sql = "WITH RECURSIVE x(id) AS (SELECT ?1 UNION SELECT p.id FROM folio__page p JOIN x ON p.parent_id = x.id WHERE +p.trashed_with IS NULL)
               UPDATE folio__page SET trashed_with = ?1, trashed_at = ?2 WHERE id IN x";
    h.tx.runtime().execute(sql, &[text(top), Value::Integer(now())])?;
    h.tx.runtime().execute("UPDATE folio__text SET hidden = 1 WHERE id IN (SELECT id FROM folio__page WHERE trashed_with = ?1)", &[text(top)]).map(drop)
}

fn restore(h: &Here, ids: Vec<Id<Page>>) -> Result<()> {
    let mut changed = false;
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
            let place = h.end_of_top()?;
            let home = all_pages(h.space);
            h.tx.edit(&id, |p: &mut PageRow| {
                (p.parent_id, p.place) = (None, place);
                p.database_id = p.database_id.map(|_| home);
            })?;
        }
        // What is still being copied is shown to the search when it is complete.
        h.tx.runtime().execute("UPDATE folio__text SET hidden = 0 WHERE id IN (SELECT id FROM folio__page WHERE trashed_with = ?1 AND +copying IS NULL)", &[text(id)])?;
        h.tx.runtime().execute("UPDATE folio__page SET trashed_with = NULL, trashed_at = NULL WHERE trashed_with = ?1", &[text(id)])?;
        changed = true;
    }
    if changed { h.tell(News::Tree) } else { Ok(()) }
}

/// What was deleted last comes first.
fn list(h: &Here) -> Result<Vec<Trashed>> {
    let mut under: BTreeMap<Id<Page>, i64> = BTreeMap::new();
    let sql = "SELECT trashed_with, count(*) FROM folio__page WHERE home_id = ?1 AND trashed_with IS NOT NULL GROUP BY trashed_with";
    for row in h.tx.runtime().query(sql, &[text(h.home)])? {
        if let [Value::Text(id), Value::Integer(n)] = &row[..] {
            under.insert(id.parse().map_err(Error::internal)?, *n - 1);
        }
    }
    let mut all = vec![];
    let tops = PageRow::query().filter(PageRow::ID.is_in(under.keys().copied()));
    for p in h.tx.all(tops.order(PageRow::TRASHED_AT.desc()))? {
        if h.tx.get::<GoneRow>(&p.id)?.is_none() {
            all.push(Trashed { under_it: under[&p.id] as u32, rows: 0, until: p.trashed_at.unwrap_or(0) + KEPT, page: info(&p) });
        }
    }
    Ok(all)
}

/// Gone at once for everybody. The clean-up takes it apart in small steps.
fn delete(h: &Here, id: Id<Page>) -> Result<()> {
    // Sent again.
    if h.in_space::<PageRow>(id).is_ok() && h.tx.get::<GoneRow>(&id)?.is_some() {
        return Ok(());
    }
    deleted(h, id)?;
    h.tx.insert(&GoneRow { id })?;
    h.tell(News::Tree)?;
    h.tx.enqueue(crate::upkeep::clean_soon())
}
