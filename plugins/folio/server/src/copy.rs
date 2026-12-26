//! Copying a page with everything under it.
//!
//! First all new pages are made, in one statement, so the tree is that of one moment. They are marked with `copying`, and each says where
//! its text comes from. Then each gets its text in a transaction of its own, which takes `copy_from` away. So it can stop at any point and
//! go on. New ids are calculated from the old ones, so a second try finds what the first has made.
use crate::{Contract, Cx, Folio, here::*, tables::*, write::{block_row, blocks, link}};
use folio_api::{Attached, Block as BlockName, CopyPage, News, Page, PageInfo};
use folio_core::{MINUTE, block::relink, busy, not_found, now, places_of_copy, write::Blocks};
use std::{collections::BTreeMap, time::Instant};
use twodb_sdk::{ColumnValue, ListedJob, Value, prelude::*};

/// So many blocks, and as many pages, are copied at once. More is a job.
const AT_ONCE: i64 = 200;
/// The framework reads no larger file into memory. Of a larger one there is no copy: both pages use the same.
const LARGEST_FILE: i64 = 64 << 20;

/// Goes on with a copy. It has the id of the new page at the top.
#[twodb_contract::job("folio.copy")]
pub struct CopyOn {
    pub id: Id<Page>,
}
impl ListedJob for CopyOn {}

pub fn register(r: &mut Registrar<Folio>) {
    r.sql_function("folio_copy_id", 3, |v| match v {
        [Value::Text(from), Value::Text(top), Value::Text(old)] => {
            let id = |t: &str| t.parse::<Id<Page>>().map_err(Error::internal);
            Ok(copy_id(id(from)?, id(top)?, id(old)?).to_value())
        }
        _ => Err(Error::internal("folio_copy_id takes three ids")),
    });
    r.method(async |cx: Cx, r: CopyPage| run(&cx, move |h| copy(h, r)).await);
    r.job(copy_on);
}

/// The id of the copy of a page. `from` and `top` are the pages at the top, the old and the new one.
fn copy_id(from: Id<Page>, top: Id<Page>, old: Id<Page>) -> Id<Page> {
    if old == from { top } else { Id::derived("folio.copy.page", &format!("{top}/{old}")) }
}

fn copy(h: &Here, r: CopyPage) -> Result<PageInfo> {
    folio_core::place(&r.place)?;
    // Sent again, because the reply was lost.
    if h.tx.get::<PageRow>(&r.id)?.is_some() {
        return h.page(r.id).map(|p| info(&p));
    }
    let from = h.own_page(r.from)?;
    let database = h.under(r.parent)?;
    let t = |id: Id<Page>| Value::Text(id.to_string());
    // The `+` is explained in `trash`.
    let below = "WITH RECURSIVE x(id) AS (SELECT ?1 UNION SELECT p.id FROM folio__page p JOIN x ON p.parent_id = x.id WHERE +p.trashed_with IS NULL)";
    if !h.tx.runtime().query(&format!("{below} SELECT 1 FROM folio__page WHERE id IN x AND +copying IS NOT NULL LIMIT 1"), &[t(from.id)])?.is_empty() {
        return Err(busy());
    }
    let sql = format!(
        "{below} INSERT INTO folio__page(id, home_id, parent_id, kind, database_id, title, icon, place, template, copying, copy_from,
           created_by, created_at, edited_by, edited_at, last_version, writers)
         SELECT folio_copy_id(?1, ?2, id), home_id, CASE WHEN id = ?1 THEN ?3 ELSE folio_copy_id(?1, ?2, parent_id) END, kind,
           CASE WHEN id = ?1 THEN ?4 ELSE database_id END, title, icon, CASE WHEN id = ?1 THEN ?5 ELSE place END,
           CASE WHEN id = ?1 THEN 0 ELSE template END, ?2, id, ?6, ?7, ?6, ?7, 0, '[]'
         FROM folio__page WHERE id IN x"
    );
    let at = now();
    let values = [t(from.id), t(r.id), r.parent.to_value(), database.to_value(), Value::Text(r.place), h.me.to_value(), Value::Integer(at)];
    let pages = h.tx.runtime().execute(&sql, &values)? as i64;
    h.tx.insert(&CopyRow { id: r.id, from_page: from.id, at })?;

    let small = pages <= AT_ONCE && {
        let sql = "SELECT count(*), coalesce(sum(kind IN ('image', 'file')), 0) FROM
                   (SELECT kind FROM folio__block WHERE page_id IN (SELECT copy_from FROM folio__page WHERE copying = ?1) LIMIT ?2)";
        let found = h.tx.runtime().query(sql, &[t(r.id), Value::Integer(AT_ONCE + 1)])?;
        matches!(&found[0][..], [Value::Integer(blocks), Value::Integer(0)] if *blocks <= AT_ONCE)
    };
    if small {
        while let Some(page) = next(h, r.id)? {
            text(h, &from.id, r.id, page)?;
        }
        finish(h, r.id)?;
    } else {
        h.tx.enqueue(CopyOn { id: r.id }.key(format!("copy/{}", r.id)))?;
        h.tell(News::Tree)?;
    }
    h.page(r.id).map(|p| info(&p))
}

/// A page that has no text yet. None if there is no more, or the copy was given up.
fn next(h: &Here, top: Id<Page>) -> Result<Option<PageRow>> {
    if !goes_on(h, top)? {
        return Ok(None);
    }
    // `gt` and this order find it in the index. Otherwise each step would read all pages of the copy.
    let any = Id::from_bytes([0; 16]);
    h.tx.first(PageRow::query().filter(PageRow::COPYING.eq(top)).filter(PageRow::COPY_FROM.gt(any)).order(PageRow::COPY_FROM.asc()))
}
/// Not if it was deleted for good, alone or with a page above it.
fn goes_on(h: &Here, top: Id<Page>) -> Result<bool> {
    let (copy, page) = (h.tx.get::<CopyRow>(&top)?, h.tx.get::<PageRow>(&top)?);
    let Some(page) = page.filter(|_| copy.is_some()) else { return Ok(false) };
    Ok(page.trashed_with.map(|w| h.tx.get::<GoneRow>(&w)).transpose()?.flatten().is_none())
}

/// The copies of files that this copy has made so far.
fn copied_files(h: &Here, top: Id<Page>, on: &Blocks) -> Result<BTreeMap<Id<Attached>, Id<Attached>>> {
    let mut all = BTreeMap::new();
    for old in on.links().files() {
        let new = file_id(top, old);
        if h.tx.get::<FileRow>(&new)?.is_some() {
            all.insert(old, new);
        }
    }
    Ok(all)
}
fn file_id(top: Id<Page>, old: Id<Attached>) -> Id<Attached> {
    Id::derived("folio.copy.file", &format!("{top}/{old}"))
}

/// The text of one page. Links to pages that are copied too go to the copies.
fn text(h: &Here, from: &Id<Page>, top: Id<Page>, page: PageRow) -> Result<()> {
    let Some(source) = page.copy_from else { return Ok(()) };
    let on = blocks(h, source)?;
    let mut pages = BTreeMap::new();
    for old in on.links().pages() {
        let new = copy_id(*from, top, old);
        if h.tx.get::<PageRow>(&new)?.is_some_and(|p| p.copying == Some(top)) {
            pages.insert(old, new);
        }
    }
    let (files, at) = (copied_files(h, top, &on)?, now());
    let sorted = on.sorted();
    let places = places_of_copy(&sorted.iter().map(|b| &*b.place).collect::<Vec<_>>());
    for (b, place) in sorted.into_iter().zip(places) {
        let id: Id<BlockName> = Id::derived("folio.copy.block", &format!("{top}/{}", b.id));
        let mut new = folio_core::write::Block { id, place, version: 1, edited_by: h.me, edited_at: at, ..b.clone() };
        relink(&new.kind, &mut new.content, &pages, &files);
        let links = new.links();
        h.tx.insert(&block_row(new, page.id))?;
        link(h, page.id, id, &Default::default(), &links)?;
    }
    insert_text(h.tx, &page, on.text())?;
    let me = h.me;
    h.tx.edit(&page.id, |p: &mut PageRow| {
        (p.copy_from, p.last_version) = (None, 1);
        p.writers = Json(if on.is_empty() { vec![] } else { vec![me] });
    })?;
    h.tx.edit(&top, |c: &mut CopyRow| c.at = at).map(drop)
}

/// All pages have their text. Now it can be edited and found.
fn finish(h: &Here, top: Id<Page>) -> Result<()> {
    if !goes_on(h, top)? {
        return Ok(());
    }
    let id = [Value::Text(top.to_string())];
    // It may have been deleted meanwhile.
    h.tx.runtime().execute("UPDATE folio__text SET hidden = 0 WHERE id IN (SELECT id FROM folio__page WHERE copying = ?1 AND +trashed_with IS NULL)", &id)?;
    h.tx.runtime().execute("UPDATE folio__page SET copying = NULL WHERE copying = ?1", &id)?;
    h.tx.delete::<CopyRow>(&top)?;
    h.tell(News::Tree)
}

/// A job may only take 10 minutes.
fn late(began: Instant) -> bool {
    began.elapsed().as_millis() as i64 > 4 * MINUTE
}
async fn go_on(cx: &Cx, id: Id<Page>) -> Result<()> {
    cx.enqueue(CopyOn { id }.key(format!("copy/{id}"))).await
}

async fn copy_on(cx: Cx, job: CopyOn) -> Result<()> {
    let began = Instant::now();
    loop {
        // The next page, and those of its files that have no copy yet.
        let page = run(&cx, move |h| {
            let Some(page) = next(h, job.id)? else { return Ok(None) };
            let mut files = vec![];
            for old in page.copy_from.map(|s| blocks(h, s)).transpose()?.iter().flat_map(|on| on.links().files()) {
                files.extend(h.tx.get::<FileRow>(&old)?.filter(|f| f.size <= LARGEST_FILE));
            }
            Ok(Some((page.id, files)))
        });
        let Some((page, files)) = page.await? else {
            return run(&cx, move |h| finish(h, job.id)).await;
        };
        for f in files {
            copy_file(&cx, job.id, page, f).await?;
            if late(began) {
                return go_on(&cx, job.id).await;
            }
        }
        run(&cx, move |h| {
            match (h.tx.get::<CopyRow>(&job.id)?, next(h, job.id)?) {
                (Some(c), Some(p)) if p.id == page => text(h, &c.from_page, job.id, p),
                // Another try of the same job was faster, or it was given up.
                _ => Ok(()),
            }
        })
        .await?;
        if late(began) {
            return go_on(&cx, job.id).await;
        }
        // Others want to write too.
        tokio::task::yield_now().await;
    }
}

/// If a file cannot be copied, both pages use the same one. It stays as long as one of them does.
async fn copy_file(cx: &Cx, top: Id<Page>, page: Id<Page>, old: FileRow) -> Result<()> {
    let source = old.clone();
    let new = run(cx, move |h| {
        let id = file_id(top, old.id);
        if let Some(f) = h.tx.get::<FileRow>(&id)? {
            return Ok(f);
        }
        // The page is gone, or has its text already.
        h.tx.get::<PageRow>(&page)?.filter(|p| p.copy_from.is_some()).ok_or_else(not_found)?;
        let new = FileRow { id, page_id: page, file: FileId::new(), added_by: h.me, added_at: now(), ..old };
        h.tx.insert(&new)?;
        Ok(new)
    });
    let new = match new.await {
        Err(e) if e.code == "folio.not_found" => return Ok(()),
        r => r?,
    };
    let files = cx.files();
    // From an earlier try.
    if files.finish(&new, new.file).await.is_ok() {
        return Ok(());
    }
    let done = match files.read(&source, source.file).await {
        Ok(bytes) => files.save(&new, new.file, &source.kind, bytes).await,
        Err(e) => Err(e),
    };
    match done {
        Err(e) if ["storage_full", "file.too_large", "file.not_uploaded", "file.no_storage", "not_found"].contains(&&*e.code) => {
            info!(code = %e.code, "a file was not copied, so both pages use the same");
            cx.db().tx(move |tx| if tx.get::<FileRow>(&new.id)?.is_some() { tx.delete::<FileRow>(&new.id) } else { Ok(()) }).await
        }
        r => r,
    }
}
