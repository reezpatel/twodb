//! What happens by itself, in small steps, so that others who want to write do not wait long.
use crate::{Contract, Cx, Folio, Tx, here::home_of, live::Told, tables::*, trash::KEPT};
use folio_api::{Attached, News, Page};
use folio_core::{DAY, MINUTE, now};
use std::time::Instant;
use twodb_sdk::{ColumnValue, ListedJob, Planned, Value, kernel::SpaceDeleting, prelude::*};

/// So many rows go in one transaction.
const SOME: u32 = 200;
/// The jobs of a copy are given up long before.
const COPY: i64 = DAY;
/// A file that no block has. It may still be on its way, or come back when somebody undoes something.
const UNUSED: i64 = 7 * DAY;

#[twodb_contract::job("folio.clean")]
pub struct Clean {}
impl ListedJob for Clean {}
pub fn clean_soon() -> Planned<Clean> {
    Clean {}.once("clean").low_priority()
}

pub fn register(r: &mut Registrar<Folio>) {
    r.cron("clean", "17 3 * * *", clean);
    r.job(async |cx: Cx, _: Clean| gone(&cx).await);
    r.on(space_deleting);
}

/// Runs `f` again and again, as long as it says that there is more.
async fn steps(cx: &Cx, reason: &'static str, f: impl Fn(&Tx) -> Result<bool> + Send + Sync + Clone + 'static) -> Result<()> {
    let db = cx.db().unfiltered(reason);
    loop {
        let f = f.clone();
        if !db.tx(move |tx| f(tx)).await? {
            return Ok(());
        }
        tokio::task::yield_now().await;
    }
}

async fn clean(cx: Cx) -> Result<()> {
    steps(&cx, "what is in the trash for 30 days, and copies that were given up", ended).await?;
    // It may take longer than a schedule can.
    cx.enqueue(clean_soon()).await?;
    steps(&cx, "old versions", old_versions).await?;
    unused_files(&cx).await?;
    cx.db().unfiltered("tables that belong to no database").tx(lost_tables).await
}

fn ended(tx: &Tx) -> Result<bool> {
    let sql = "SELECT id FROM folio__page WHERE trashed_with = id AND trashed_at < ?1 AND NOT EXISTS(SELECT 1 FROM folio__gone g WHERE g.id = folio__page.id) LIMIT ?2";
    let old = tx.runtime().query(sql, &[Value::Integer(now() - KEPT), Value::Integer(SOME.into())])?;
    for id in old.iter().flatten() {
        tx.insert(&GoneRow { id: Id::from_value(id.clone())? })?;
    }
    let copies = tx.all(CopyRow::query().filter(CopyRow::AT.lt(now() - COPY)).limit(SOME))?;
    for c in &copies {
        warn!(copy = %c.id, "a copy that was never finished is deleted");
        // Those below it may have been deleted with a page above it.
        let id = Value::Text(c.id.to_string());
        tx.runtime().execute("UPDATE folio__page SET trashed_with = ?1, trashed_at = ?2 WHERE copying = ?1", &[id, Value::Integer(now())])?;
        tx.delete::<CopyRow>(&c.id)?;
        if let Some(p) = tx.get::<PageRow>(&c.id)? {
            for space in tx.spaces_of::<HomeRow>(&p.home_id)? {
                tx.tell(tx.members()?.into_iter().map(|m| m.user), Told::News(space, News::Tree));
            }
        }
        if tx.get::<GoneRow>(&c.id)?.is_none() {
            tx.insert(&GoneRow { id: c.id })?;
        }
    }
    Ok(old.len().max(copies.len()) == SOME as usize)
}

/// Takes apart what was deleted for good.
async fn gone(cx: &Cx) -> Result<()> {
    let began = Instant::now();
    let db = cx.db().unfiltered("pages that were deleted for good");
    let mut after = None;
    while let Some(top) = db.tx(move |tx| {
        let q = GoneRow::query();
        tx.first(if let Some(a) = after { q.filter(GoneRow::ID.gt(a)) } else { q })
    }).await? {
        after = Some(top.id);
        while db.tx(move |tx| gone_step(tx, top.id)).await? {
            if began.elapsed().as_millis() as i64 > 4 * MINUTE {
                return cx.enqueue(clean_soon()).await;
            }
            tokio::task::yield_now().await;
        }
    }
    Ok(())
}
fn gone_step(tx: &Tx, top: Id<Page>) -> Result<bool> {
    let sql = "SELECT id FROM folio__page p WHERE trashed_with = ?1 AND NOT EXISTS(SELECT 1 FROM folio__page c WHERE c.copy_from = p.id) ORDER BY id = ?1 LIMIT ?2";
    let pages = tx.runtime().query(sql, &[Value::Text(top.to_string()), Value::Integer(SOME.into())])?;
    if pages.is_empty() {
        // Something may still be copied from there: the next night.
        if tx.first(PageRow::query().filter(PageRow::TRASHED_WITH.eq(top)))?.is_none() && tx.get::<GoneRow>(&top)?.is_some() {
            tx.delete::<GoneRow>(&top)?;
        }
        return Ok(false);
    }
    let mut room = SOME as usize;
    for id in pages.into_iter().flatten() {
        take_apart(tx, Id::from_value(id)?, true, &mut room)?;
    }
    Ok(true)
}

fn some<R: Row<Contract = Contract>>(tx: &Tx, q: twodb_sdk::Query<R>, room: &mut usize) -> Result<()> {
    if *room > 0 {
        for r in tx.all(q.limit(*room as u32))? {
            tx.delete::<R>(&r.key())?;
            *room -= 1;
        }
    }
    Ok(())
}
/// Deletes a page, but at most `room` rows of it. `keep_files`: another page may use a file of this one.
fn take_apart(tx: &Tx, id: Id<Page>, keep_files: bool, room: &mut usize) -> Result<()> {
    some(tx, PageLinkRow::query().filter(PageLinkRow::FROM_PAGE.eq(id)), room)?;
    some(tx, FileUseRow::query().filter(FileUseRow::PAGE_ID.eq(id)), room)?;
    some(tx, BlockRow::query().filter(BlockRow::PAGE_ID.eq(id)), room)?;
    some(tx, VersionRow::query().filter(VersionRow::PAGE_ID.eq(id)), room)?;
    some(tx, FavoriteRow::query().filter(FavoriteRow::PAGE_ID.eq(id)), room)?;
    if *room > 0 {
        for f in tx.all(FileRow::query().filter(FileRow::PAGE_ID.eq(id)).limit(*room as u32))? {
            *room -= 1;
            match tx.first(FileUseRow::query().filter(FileUseRow::FILE_ID.eq(f.id)))? {
                Some(other) if keep_files => tx.edit(&f.id, |f: &mut FileRow| f.page_id = other.page_id).map(drop)?,
                _ => tx.delete::<FileRow>(&f.id)?,
            }
        }
    }
    if *room > 0 && tx.get::<PageRow>(&id)?.is_some() {
        *room -= 1;
        tx.delete::<PageRow>(&id)?;
    }
    Ok(())
}

fn old_versions(tx: &Tx) -> Result<bool> {
    let old = tx.all(VersionRow::query().filter(VersionRow::AT.lt(now() - KEPT)).limit(SOME))?;
    for v in &old {
        for u in tx.all(FileUseRow::query().filter(FileUseRow::PAGE_ID.eq(v.page_id)).filter(FileUseRow::USER.eq(v.id.to_string())))? {
            tx.delete::<FileUseRow>(&u.key())?;
        }
        tx.delete::<VersionRow>(&v.id)?;
    }
    Ok(old.len() == SOME as usize)
}

/// Files that no block and no version has any more.
async fn unused_files(cx: &Cx) -> Result<()> {
    let sql = "SELECT id FROM folio__file f WHERE added_at < ?1 AND NOT EXISTS(SELECT 1 FROM folio__file_use u WHERE u.file_id = f.id)";
    let old = Value::Integer(now() - UNUSED);
    let all = cx.read(move |r| r.query(sql, &[old])).await?;
    let all = all.into_iter().flatten().map(Id::from_value).collect::<Result<Vec<Id<Attached>>>>()?;
    for few in all.chunks(SOME as usize) {
        let few = few.to_vec();
        let delete = move |tx: &Tx| {
            for id in few {
                // It may be used again since.
                if tx.first(FileUseRow::query().filter(FileUseRow::FILE_ID.eq(id)))?.is_none() && tx.get::<FileRow>(&id)?.is_some() {
                    tx.delete::<FileRow>(&id)?;
                }
            }
            Ok::<_, Error>(())
        };
        cx.db().unfiltered("files that nothing uses").tx(delete).await?;
    }
    Ok(())
}

/// Tables of relations and of columns with several values also have numbers. Look for them here too, once they are built.
///
/// A table is made and dropped together with its row in `folio__database`, but the kernel does not know that when it deletes a space.
fn lost_tables(tx: &Tx) -> Result<()> {
    for n in tx.runtime().tables()? {
        if tx.first(DatabaseRow::query().filter(DatabaseRow::NUMBER.eq(n)))?.is_none() {
            tx.runtime().drop(n)?;
        }
    }
    Ok(())
}

/// The kernel would delete all of it too, but in one step.
async fn space_deleting(cx: Cx, e: SpaceDeleting) -> Result<()> {
    let space = e.space;
    cx.db().unfiltered("a space is deleted").tx(move |tx| {
        tx.tell(tx.members()?.into_iter().map(|m| m.user), Told::Gone(space));
        Ok::<_, Error>(())
    }).await?;
    steps(&cx, "the pages of a deleted space", move |tx| {
        let pages = tx.all(PageRow::query().filter(PageRow::HOME_ID.eq(home_of(space))).limit(SOME))?;
        let mut room = SOME as usize;
        for p in &pages {
            for d in tx.all(DatabaseRow::query().filter(DatabaseRow::PAGE_ID.eq(p.id)))? {
                d.number.map(|n| tx.runtime().drop(n)).transpose()?;
            }
            if tx.get::<GoneRow>(&p.id)?.is_some() {
                tx.delete::<GoneRow>(&p.id)?;
            }
            take_apart(tx, p.id, false, &mut room)?;
        }
        Ok(!pages.is_empty())
    })
    .await
}
