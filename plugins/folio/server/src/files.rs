//! Files of blocks and cells.
use crate::{Cx, Folio, here::*, tables::*};
use folio_api::*;
use folio_core::{invalid, limit, not_found, now};
use twodb_sdk::prelude::*;

/// Files on one page, also those that no block has yet.
const MOST: u64 = 10_000;
/// Those of all cells of a database.
const MOST_IN_CELLS: u64 = 100_000;

pub fn register(r: &mut Registrar<Folio>) {
    r.method(add);
    r.method(finish);
    r.method(link);
}

async fn add(cx: Cx, r: AddFile) -> Result<UploadLink> {
    let name = folio_core::file_name(&r.name)?;
    let size = i64::try_from(r.size).map_err(|_| Error::new("file.too_large", "This file is too large."))?;
    let kind = r.kind.clone();
    let (file, fresh) = run(&cx, move |h| {
        let (page, most) = match r.cell {
            None => (h.own_page(r.page)?.id, MOST),
            Some((column, row)) => (of_cell(h, r.page, column, row)?, MOST_IN_CELLS),
        };
        if h.tx.get::<FileRow>(&r.id)?.is_some() {
            // The link was lost or has ended.
            let old = h.in_space::<FileRow>(r.id)?;
            return if (old.page_id, old.size, &old.kind) == (page, size, &r.kind) { Ok((old, false)) } else { Err(invalid("There is another file with this id.")) };
        }
        if h.tx.count(FileRow::query().filter(FileRow::PAGE_ID.eq(page)))? >= most {
            return Err(limit(format!("A page has at most {MOST} files, and a database {MOST_IN_CELLS}.")));
        }
        let file = FileRow { id: r.id, page_id: page, file: FileId::new(), name, size, kind: r.kind, added_by: h.me, added_at: now() };
        h.tx.insert(&file)?;
        Ok((file, true))
    })
    .await?;
    let link = cx.files().upload_link(&file, file.file, size as u64, &kind).await;
    if link.is_err() && fresh {
        // E.g. too large, or there is no room left.
        let _ = cx.db().delete::<FileRow>(file.id).await;
    }
    link
}

/// The file then belongs to the page of the database, as not every row has a page. It is in the cell when `folio.row.save` puts it there.
/// `page` is that of the database or of the row.
fn of_cell(h: &Here, page: Id<Page>, column: Id<Column>, row: Id<Page>) -> Result<Id<Page>> {
    let t = h.own_table(h.in_space::<ColumnRow>(column)?.database_id)?;
    let there = t.row(&h.tx.runtime(), row)?.is_some_and(|r| r.trashed_with.is_none());
    if !there || page != row && page != t.page {
        return Err(not_found());
    }
    if matches!(t.column(column)?.kind, ColumnKind::Files) { Ok(t.page) } else { Err(invalid("This column has no files.")) }
}

async fn finish(cx: Cx, r: FinishFile) -> Result<()> {
    let file = open(&cx, r.id).await?;
    cx.files().finish(&file, file.file).await
}
async fn link(cx: Cx, r: FileLink) -> Result<String> {
    let size = match r.image.as_deref() {
        None => None,
        Some("small") => Some(ImageSize::Small),
        Some("large") => Some(ImageSize::Large),
        Some(_) => return Err(invalid("An image is small or large.")),
    };
    let file = open(&cx, r.id).await?;
    match size {
        None => cx.files().download_link(&file, file.file, &file.name).await,
        Some(size) => cx.files().image_link(&file, file.file, size).await,
    }
}
/// A file of a page that can be opened. That is the page it was sent to, or another one with a block or version that has it.
async fn open(cx: &Cx, id: Id<Attached>) -> Result<FileRow> {
    run(cx, move |h| {
        let file = h.in_space::<FileRow>(id)?;
        if h.page(file.page_id).is_ok() {
            return Ok(file);
        }
        for u in h.tx.all(FileUseRow::query().filter(FileUseRow::FILE_ID.eq(id)))? {
            if h.page(u.page_id).is_ok() {
                return Ok(file);
            }
        }
        Err(not_found())
    })
    .await
}
