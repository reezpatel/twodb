//! The text of a page: reading, writing, and how it was before.
use crate::{Cx, Folio, calc, here::*, pages::titles, store, table::RowNow, tables::*};
use folio_api::{Block as BlockName, *};
use folio_core::{BLOCKS, MINUTE, block::Links, limit, not_found, now, pack::{pack, unpack}, write::{self, Around, Block, Blocks, Stamp, Step}};
use std::collections::BTreeSet;
use twodb_sdk::prelude::*;

/// A version is made at most this often.
const PAUSE: i64 = 10 * MINUTE;
/// More changed blocks than this are told as "load again".
const TOLD: usize = 1_000;

pub fn register(r: &mut Registrar<Folio>) {
    r.method(async |cx: Cx, r: WriteBlocks| run(&cx, move |h| write(h, r)).await);
    r.method(async |cx: Cx, r: ListVersions| run(&cx, move |h| versions(h, r.page)).await);
    r.method(async |cx: Cx, r: GetVersion| run(&cx, move |h| version(h, r.id)).await);
    r.method(async |cx: Cx, r: RestoreVersion| {
        let text = run(&cx, move |h| restore(h, r.id)).await?;
        calc::complete_page(&cx, calc::day(None)?, text).await
    });
}

fn block(b: BlockRow) -> Block {
    Block { id: b.id, kind: b.kind, depth: b.depth, place: b.place, content: b.content.0, version: b.version, edited_by: b.edited_by, edited_at: b.edited_at }
}
pub fn block_row(b: Block, page_id: Id<Page>) -> BlockRow {
    BlockRow { id: b.id, page_id, kind: b.kind, depth: b.depth, place: b.place, content: Json(b.content), version: b.version, edited_by: b.edited_by, edited_at: b.edited_at }
}
pub fn blocks(h: &Here, page: Id<Page>) -> Result<Blocks> {
    Ok(h.tx.all(BlockRow::query().filter(BlockRow::PAGE_ID.eq(page)))?.into_iter().map(block).collect())
}

/// Everything that is shown of a page, but no calculated cells: see [`calc::complete_page`].
pub fn page_text(h: &Here, page: PageRow) -> Result<PageText> {
    let path = h.path(&page)?.iter().map(info).collect();
    let on = blocks(h, page.id)?;
    let mut titles = titles(h, on.links().pages())?;
    let (mut row, mut columns) = (None, vec![]);
    // A page that is still copied may have no row yet.
    if page.kind == "page" && let Ok((t, r)) = h.row(page.id) {
        titles.extend(t.titles(&h.tx.runtime(), [&r])?);
        (row, columns) = (Some(RowNow::info(&r)), t.infos(&h.tx.runtime(), h.home)?);
    }
    Ok(PageText { page: info(&page), path, blocks: on.sorted().into_iter().map(Block::info).collect(), row, columns, titles })
}

/// The rest of the space, for the rules in `folio-core`.
struct Space<'a, 'b, 'c>(&'a Here<'b, 'c>);
impl Around for Space<'_, '_, '_> {
    fn elsewhere(&self, id: Id<BlockName>) -> Result<bool> {
        Ok(self.0.tx.get::<BlockRow>(&id)?.is_some())
    }
    /// Pages and rows may be in the trash, as they can come back. A file may be on another page, e.g. if the block was pasted.
    fn known(&self, links: &Links) -> Result<()> {
        for page in &links.pages {
            self.0.is_here(*page)?;
        }
        if let Some(file) = links.file {
            self.0.in_space::<FileRow>(file)?;
        }
        if let Some((database, view)) = links.database {
            self.0.in_space::<DatabaseRow>(database)?;
            if let Some(view) = view && self.0.in_space::<ViewRow>(view)?.database_id != database {
                return Err(not_found());
            }
        }
        Ok(())
    }
}

fn write(h: &Here, r: WriteBlocks) -> Result<Vec<Written>> {
    let mut page = h.own_page(r.page)?;
    if r.groups.iter().map(Vec::len).sum::<usize>() > 2 * BLOCKS || r.groups.len() > 2 * BLOCKS {
        return Err(limit("These are too many changes at once."));
    }
    let mut on = blocks(h, page.id)?;
    let (at, mut changed, mut all) = (now(), BTreeSet::new(), Vec::with_capacity(r.groups.len()));
    for group in r.groups {
        let stamp = Stamp { by: h.me, at, version: page.last_version + 1 };
        let (written, steps) = write::group(&on, group, stamp, &Space(h))?;
        if !steps.is_empty() {
            if changed.is_empty() {
                keep(h, &mut page, &on, at, false)?;
            }
            save(h, &mut page, &mut on, &steps)?;
            changed.extend(steps.iter().map(Step::id));
        }
        all.push(written);
    }
    written(h, page, &on, at, changed)?;
    Ok(all)
}

/// What is on the page now becomes a version, if the newest is old enough or `always`.
fn keep(h: &Here, page: &mut PageRow, on: &Blocks, at: i64, always: bool) -> Result<()> {
    let newest = h.tx.first(VersionRow::query().filter(VersionRow::PAGE_ID.eq(page.id)).order(VersionRow::AT.desc()))?;
    if !always && newest.is_some_and(|v| v.at > at - PAUSE) {
        return Ok(());
    }
    let id = Id::new();
    h.tx.insert(&VersionRow { id, page_id: page.id, at, by: Json(std::mem::take(&mut page.writers.0)), title: page.title.clone() })?;
    h.tx.insert(&VersionTextRow { id, blocks: pack(&on.sorted())? })?;
    for file_id in on.links().files() {
        h.tx.insert(&FileUseRow { page_id: page.id, user: id.to_string(), file_id })?;
    }
    Ok(())
}

/// Writes the blocks, and what they link to.
fn save(h: &Here, page: &mut PageRow, on: &mut Blocks, steps: &[Step]) -> Result<()> {
    for s in steps {
        let old = on.get(s.id()).map(Block::links).unwrap_or_default();
        match s {
            Step::Add(b) => {
                h.tx.insert(&block_row(b.clone(), page.id))?;
                link(h, page.id, b.id, &old, &b.links())?;
            }
            Step::Change(b) => {
                let new = block_row(b.clone(), page.id);
                h.tx.edit(&b.id, |row: &mut BlockRow| *row = new)?;
                link(h, page.id, b.id, &old, &b.links())?;
            }
            Step::Remove(id) => {
                h.tx.delete::<BlockRow>(id)?;
                link(h, page.id, *id, &old, &Links::default())?;
            }
        }
    }
    on.apply(steps);
    page.last_version += 1;
    Ok(())
}
/// Only what is different.
pub fn link(h: &Here, page: Id<Page>, block: Id<BlockName>, old: &Links, new: &Links) -> Result<()> {
    for to in old.pages.difference(&new.pages) {
        h.tx.delete::<PageLinkRow>(&(page, block, *to))?;
    }
    for to in new.pages.difference(&old.pages) {
        h.tx.insert(&PageLinkRow { from_page: page, block, to_page: *to })?;
    }
    if old.file != new.file {
        if let Some(f) = old.file {
            h.tx.delete::<FileUseRow>(&(page, block.to_string(), f))?;
        }
        if let Some(f) = new.file {
            h.tx.insert(&FileUseRow { page_id: page, user: block.to_string(), file_id: f })?;
        }
    }
    Ok(())
}
/// What follows once for all changes of a call.
fn written(h: &Here, page: PageRow, on: &Blocks, at: i64, changed: BTreeSet<Id<BlockName>>) -> Result<()> {
    if changed.is_empty() {
        return Ok(());
    }
    let me = h.me;
    h.tx.edit(&page.id, |p: &mut PageRow| {
        (p.last_version, p.writers, p.edited_by, p.edited_at) = (page.last_version, page.writers, me, at);
        if !p.writers.0.contains(&me) {
            p.writers.0.push(me);
        }
    })?;
    if page.kind == "page" {
        store::edited(h, &h.any_table(page.database_id.ok_or_else(not_found)?)?, page.id, at)?;
        let (t, row) = h.row(page.id)?;
        store::index(h, &t, &row, Some(on))?;
        if !t.is_home {
            store::tell(h, &t, vec![page.id])?;
        } else {
            h.tell_linked(t.id, false)?;
        }
    } else {
        let (id, text) = (text_id(page.id), on.text());
        h.tx.edit(&id, |t: &mut TextRow| t.edited_at = at)?;
        h.tx.edit(&id, |w: &mut WordsRow| w.text = text)?;
    }
    h.tell(if changed.len() > TOLD { News::LoadAgain } else { News::Page { id: page.id, blocks: changed.into_iter().collect() } })
}

fn version_info(v: VersionRow) -> VersionInfo {
    VersionInfo { id: v.id, at: v.at, by: v.by.0, title: v.title }
}
/// The newest first.
fn versions(h: &Here, page: Id<Page>) -> Result<Vec<VersionInfo>> {
    let page = h.page(page)?;
    let all = h.tx.all(VersionRow::query().filter(VersionRow::PAGE_ID.eq(page.id)).order(VersionRow::AT.desc()).order(VersionRow::ID.desc()))?;
    Ok(all.into_iter().map(version_info).collect())
}
fn old_blocks(h: &Here, v: &VersionRow) -> Result<Vec<Block>> {
    unpack(&h.tx.get::<VersionTextRow>(&v.id)?.ok_or_else(not_found)?.blocks)
}
fn version(h: &Here, id: Id<PageVersion>) -> Result<OldText> {
    let v = h.in_space::<VersionRow>(id)?;
    h.page(v.page_id)?;
    Ok(OldText { blocks: old_blocks(h, &v)?.iter().map(Block::info).collect(), version: version_info(v) })
}
fn restore(h: &Here, id: Id<PageVersion>) -> Result<PageText> {
    let v = h.in_space::<VersionRow>(id)?;
    let mut page = h.own_page(v.page_id)?;
    let (mut on, old, at) = (blocks(h, page.id)?, old_blocks(h, &v)?, now());
    let mut taken = BTreeSet::new();
    for b in old.iter().filter(|b| on.get(b.id).is_none()) {
        if h.tx.get::<BlockRow>(&b.id)?.is_some() {
            taken.insert(b.id);
        }
    }
    let steps = write::restore(&on, old, &taken, Stamp { by: h.me, at, version: page.last_version + 1 });
    // Nothing to do if it was sent again, and then no version either.
    if !steps.is_empty() {
        keep(h, &mut page, &on, at, true)?;
        save(h, &mut page, &mut on, &steps)?;
        written(h, page, &on, at, steps.iter().map(Step::id).collect())?;
    }
    page_text(h, h.page(v.page_id)?)
}
