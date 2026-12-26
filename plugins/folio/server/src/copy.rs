//! Copying a page with everything under it.
//!
//! First all new pages are made, in one statement, so the tree is that of one moment. They are marked with `copying`, and each says where
//! its text comes from. Then each gets its text in a transaction of its own, which takes `copy_from` away. So it can stop at any point and
//! go on. New ids are calculated from the old ones, so a second try finds what the first has made.
use crate::{Contract, Cx, Folio, calc, databases::*, here::*, links, store, table::{RowNow, Values}, tables::*, write::{block_row, blocks, link}};
use folio_api::{Attached, Block as BlockName, CopyPage, Database, News, Page, PageInfo};
use folio_core::{MINUTE, cell::Is, block::{Copies, FillIn, relink}, busy, day, not_found, now, places_of_copy, query::table, write::Blocks};
use std::{collections::BTreeMap, time::Instant};
use twodb_sdk::{ColumnValue, ListedJob, Value, prelude::*};

/// So many blocks, as many pages, and as many rows are copied at once. More is a job.
const AT_ONCE: i64 = 200;
/// Making the tables of a database takes longer than anything else here.
const DATABASES: usize = 10;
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
    if h.taken(r.id)? {
        return Err(not_found());
    }
    let today = calc::day(r.today.as_deref())?;
    let from = h.own_page(r.from)?;
    let database = if from.kind == "database" { h.under_for_database(r.parent).map(|_| None)? } else { Some(h.under(r.parent)?) };
    if let Some(d) = database {
        store::room(h, &h.own_table(d)?, 1)?;
    }
    let t = |id: Id<Page>| Value::Text(id.to_string());
    let home = all_pages(h.space);
    // The `+` is explained in `trash`. Templates belong to a database, also if its rows are not wanted.
    let below = "WITH RECURSIVE x(id) AS (SELECT ?1 UNION SELECT p.id FROM folio__page p JOIN x ON p.parent_id = x.id
                 WHERE +p.trashed_with IS NULL AND (?2 OR p.template OR p.database_id IS NULL OR p.database_id = ?3))";
    let tree = [t(from.id), r.rows.to_value(), home.to_value()];
    if !h.tx.runtime().query(&format!("{below} SELECT 1 FROM folio__page WHERE id IN x AND +copying IS NOT NULL LIMIT 1"), &tree)?.is_empty() {
        return Err(busy());
    }
    let sql = format!(
        "{below} INSERT INTO folio__page(id, home_id, parent_id, kind, database_id, title, icon, place, template, copying, copy_from,
           created_by, created_at, edited_by, edited_at, last_version, writers)
         SELECT folio_copy_id(?1, ?4, id), home_id, CASE WHEN id = ?1 THEN ?5 ELSE folio_copy_id(?1, ?4, parent_id) END, kind,
           CASE WHEN id = ?1 THEN ?6 WHEN database_id IS NULL OR database_id = ?3 THEN database_id ELSE folio_copy_id(?1, ?4, database_id) END, title, icon,
           CASE WHEN id = ?1 THEN ?7 ELSE place END, CASE WHEN id = ?1 THEN 0 ELSE template END, ?4, id, ?8, ?9, ?8, ?9, 0, '[]'
         FROM folio__page WHERE id IN x"
    );
    let at = now();
    let values = tree.into_iter().chain([t(r.id), r.parent.to_value(), database.to_value(), Value::Text(r.place), h.me.to_value(), Value::Integer(at)]).collect::<Vec<_>>();
    let pages = h.tx.runtime().execute(&sql, &values)? as i64;
    h.tx.insert(&CopyRow { id: r.id, from_page: from.id, rows: r.rows, last_row: None, today: from.template.then(|| day::show(today.day)), at })?;
    if let Some(fill) = filled(h, r.id)? {
        let sql = "SELECT id, title FROM folio__page WHERE copying = ?1 AND template = 0 AND instr(title, '{{')";
        for row in h.tx.runtime().query(sql, &[t(r.id)])? {
            let mut v = Values::of(row);
            let (id, title) = (v.next::<Id<Page>>()?, v.next::<String>()?);
            if in_template(h, id, r.id)? {
                continue;
            }
            h.tx.edit(&id, |p: &mut PageRow| p.title = fill.title(&title))?;
        }
    }

    let small = pages <= AT_ONCE && {
        let sql = "SELECT count(*), coalesce(sum(kind IN ('image', 'file')), 0) FROM
                   (SELECT kind FROM folio__block WHERE page_id IN (SELECT copy_from FROM folio__page WHERE copying = ?1) LIMIT ?2)";
        let found = h.tx.runtime().query(sql, &[t(r.id), Value::Integer(AT_ONCE + 1)])?;
        matches!(&found[0][..], [Value::Integer(blocks), Value::Integer(0)] if *blocks <= AT_ONCE)
    } && few_rows(h, r.id)?;
    if small {
        while let Some(page) = next(h, r.id)? {
            step(h, r.id, page)?;
        }
        finish(h, r.id)?;
    } else {
        h.tx.enqueue(CopyOn { id: r.id }.key(format!("copy/{}", r.id)))?;
        h.tell(News::Tree)?;
    }
    h.page(r.id).map(|p| info(&p))
}

/// What stands for `{{today}}` and `{{me}}` if this copy is made from a template. Templates in it stay templates.
fn filled(h: &Here, top: Id<Page>) -> Result<Option<FillIn>> {
    let today = h.tx.get::<CopyRow>(&top)?.and_then(|c| c.today);
    today.map(|t| h.fill_in(day::parse(&t).ok_or_else(|| Error::internal("a copy has no day"))?)).transpose()
}

/// Whether a page of a copy is a template itself, or under one.
fn in_template(h: &Here, page: Id<Page>, top: Id<Page>) -> Result<bool> {
    let mut next = Some(page);
    while let Some(id) = next.filter(|id| *id != top) {
        let Some(p) = h.tx.get::<PageRow>(&id)? else { break };
        if p.template {
            return Ok(true);
        }
        next = p.parent_id;
    }
    Ok(false)
}

/// Whether the databases in this copy have only few rows.
fn few_rows(h: &Here, top: Id<Page>) -> Result<bool> {
    let numbers = h.tx.runtime().query("SELECT number FROM folio__database WHERE number IS NOT NULL AND page_id IN (SELECT copy_from FROM folio__page WHERE copying = ?1 AND kind = 'database')", &[text_of(top)])?;
    let mut room = AT_ONCE;
    for n in numbers.iter().flatten() {
        let Value::Integer(n) = n else { continue };
        room -= Values::of(h.tx.runtime().query(&format!("SELECT count(*) FROM (SELECT 1 FROM {} LIMIT ?1)", table(*n)), &[Value::Integer(AT_ONCE + 1)])?.remove(0)).next::<i64>()?;
        if room < 0 {
            return Ok(false);
        }
    }
    Ok(numbers.len() <= DATABASES)
}
fn text_of(id: Id<Page>) -> Value {
    Value::Text(id.to_string())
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

/// The next piece of a page: some rows of a database, or its text.
fn step(h: &Here, top: Id<Page>, page: PageRow) -> Result<()> {
    let copy = h.tx.get::<CopyRow>(&top)?.ok_or_else(not_found)?;
    if page.kind == "database" && !database(h, &copy, &page)? {
        return Ok(());
    }
    text(h, &copy.from_page, top, page)
}
/// Copies a database step by step. True if all of it is there.
fn database(h: &Here, copy: &CopyRow, page: &PageRow) -> Result<bool> {
    let Some(source) = page.copy_from else { return Ok(true) };
    // The old one may be in the trash by now, but it cannot be gone.
    let from = h.any_table(h.database_on(source)?.id)?;
    let new_id = |id: Id<Page>| copy_id(copy.from_page, copy.id, id);
    let made = |id: Id<Page>| Ok(h.tx.get::<PageRow>(&id)?.is_some_and(|p| p.copying == Some(copy.id)));
    let copied = Copied { id: &new_id, made: &made };
    let id: Id<Database> = Id::from_bytes(new_id(Id::from_bytes(from.id.to_bytes())).to_bytes());
    if h.tx.get::<DatabaseRow>(&id)?.is_none() {
        copy_structure(h, &from, id, page, &copied)?;
    }
    let to = h.any_table(id)?;
    let last = copy_rows(h, &from, &to, copy.last_row, AT_ONCE as usize, copy.rows, &copied, filled(h, copy.id)?.as_ref())?;
    h.tx.edit(&copy.id, |c: &mut CopyRow| (c.last_row, c.at) = (last, now()))?;
    if last.is_none() {
        rows_for_pages(h, &to)?;
    }
    Ok(last.is_none())
}
/// Gives an ordinary page, or a row in a database that is not copied, its properties.
fn row(h: &Here, from_page: Id<Page>, copy: Id<Page>, page: &PageRow, source: Id<Page>) -> Result<()> {
    // Rows of a database that is copied come with that, before or after this.
    let Some(t) = page.database_id.map(|d| h.any_table(d)).filter(|t| t.is_ok()).transpose()? else { return Ok(()) };
    let with_it = h.tx.get::<PageRow>(&t.page)?.is_some_and(|p| p.copying == Some(copy));
    if !with_it && t.row(&h.tx.runtime(), page.id)?.is_none() {
        let mut new = RowNow { copying: true, ..row_of(&t, page)? };
        // It may have gone to another database since the copy began.
        if let Ok((from, old)) = h.row(source) {
            new.cells = if from.id == t.id { old.cells } else { store::carried(&from, &t, &old.cells).0 };
            new.cells.retain(|c, _| t.column(*c).is_ok_and(|c| !matches!(c.at, folio_core::query::At::Fixed(_))));
            set_title(&mut new.cells, &t, &page.title)?;
            // Pages that are copied together are linked with each other, and not with the old ones.
            let made = |id: Id<Page>| Ok(h.tx.get::<PageRow>(&id)?.is_some_and(|p| p.copying == Some(copy)));
            let copied = Copied { id: &|id| copy_id(from_page, copy, id), made: &made };
            for c in &t.columns {
                if let (Some((to, _)), Some(Is::Many(ids))) = (links::side(&c.kind), new.cells.get_mut(&c.id)) && to == all_pages(h.space) {
                    *ids = copied.links(h, to, ids)?;
                }
            }
            links::only_free(h, &t, &mut new.cells)?;
        }
        store::insert(h, &t, &new)?;
    }
    match t.row(&h.tx.runtime(), page.id)? {
        Some(r) => store::index(h, &t, &r, None),
        None => Ok(()),
    }
}

/// The text of one page. Links to pages, rows and databases that are copied too go to the copies.
fn text(h: &Here, from: &Id<Page>, top: Id<Page>, page: PageRow) -> Result<()> {
    let Some(source) = page.copy_from else { return Ok(()) };
    let on = blocks(h, source)?;
    let with_it = |new: Id<Page>| Ok::<_, Error>(h.tx.get::<PageRow>(&new)?.is_some_and(|p| p.copying == Some(top)));
    let mut copies = Copies { files: copied_files(h, top, &on)?, ..Copies::default() };
    let rows = h.tx.get::<CopyRow>(&top)?.is_some_and(|c| c.rows);
    for old in on.links().pages() {
        let new = copy_id(*from, top, old);
        // A row may have no page. Then it is copied if its database is.
        let is_row = || {
            let Some(t) = h.tx.get::<TextRow>(&text_id(old))?.filter(|_| rows) else { return Ok(false) };
            let Some(d) = h.tx.get::<DatabaseRow>(&t.database_id)? else { return Ok(false) };
            Ok::<_, Error>(!t.hidden && h.tx.get::<PageRow>(&old)?.is_none() && with_it(copy_id(*from, top, d.page_id))?)
        };
        if with_it(new)? || is_row()? {
            copies.pages.insert(old, new);
        }
    }
    for (old, view) in on.links().databases() {
        let Some(d) = h.tx.get::<DatabaseRow>(&old)? else { continue };
        if with_it(copy_id(*from, top, d.page_id))? {
            let new = Id::from_bytes(copy_id(*from, top, Id::from_bytes(old.to_bytes())).to_bytes());
            copies.databases.insert((old, view), (new, view.map(|v| copied_view(new, v))));
        }
    }
    let (at, mut fill) = (now(), filled(h, top)?);
    if fill.is_some() && in_template(h, page.id, top)? {
        fill = None;
    }
    let sorted = on.sorted();
    let places = places_of_copy(&sorted.iter().map(|b| &*b.place).collect::<Vec<_>>());
    for (b, place) in sorted.into_iter().zip(places) {
        let id: Id<BlockName> = Id::derived("folio.copy.block", &format!("{top}/{}", b.id));
        let mut new = folio_core::write::Block { id, place, version: 1, edited_by: h.me, edited_at: at, ..b.clone() };
        relink(&new.kind, &mut new.content, &copies);
        if let Some(f) = &fill {
            new.content = f.content(&new.kind, new.depth, &new.content);
        }
        let links = new.links();
        h.tx.insert(&block_row(new, page.id))?;
        link(h, page.id, id, &Default::default(), &links)?;
    }
    match h.tx.first(DatabaseRow::query().filter(DatabaseRow::PAGE_ID.eq(page.id)))? {
        Some(d) => insert_text(h.tx, &page, d.id, blocks(h, page.id)?.text())?,
        None => row(h, *from, top, &page, source)?,
    }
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
    // That of the top page can be in any database, all others are in "All pages".
    let page = h.tx.get::<PageRow>(&top)?.and_then(|p| p.database_id);
    for database in [Some(all_pages(h.space)), page.filter(|d| *d != all_pages(h.space))].into_iter().flatten() {
        let t = h.any_table(database)?;
        h.tx.runtime().execute(&format!("UPDATE {} SET copying = 0 WHERE copying = 1 AND id IN (SELECT id FROM folio__page WHERE copying = ?1)", t.name()), &id)?;
        if !t.is_home {
            store::tell(h, &t, vec![top])?;
        }
        links::after_copy(h, database, false)?;
    }
    let sql = "SELECT d.id FROM folio__database d JOIN folio__page p ON p.id = d.page_id WHERE p.copying = ?1";
    for d in h.tx.runtime().query(sql, &id)?.into_iter().flatten() {
        links::after_copy(h, Id::from_value(d)?, true)?;
    }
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
    // The space was deleted meanwhile.
    if cx.scope().spaces.is_empty() {
        return Ok(());
    }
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
                (Some(_), Some(p)) if p.id == page => step(h, job.id, p),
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
