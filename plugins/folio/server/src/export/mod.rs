//! Export: a page as Markdown, a database as CSV, or everything below too as a ZIP.
//!
//! It always is a job. Everything goes into a file on the disk first, piece by piece, and from there into the storage. A try that was
//! interrupted leaves nothing behind, and the next one starts again from the beginning.
mod content;
mod out;
mod tree;

use crate::{Contract, Cx, Folio, Tx, calc, here::*, tables::*};
use folio_api::{Export, ExportState, GetExport, StartExport};
use folio_core::{DAY, MINUTE, day::Today, names::safe, not_found, now};
use std::time::{Duration, Instant};
use twodb_sdk::{ListedJob, prelude::*};

/// Bytes of an export.
const LARGEST: u64 = 2 << 30;
/// Exports of one person at the same time.
const AT_ONCE: u64 = 3;
const TRIES: i64 = 3;
/// One that does not get on for so long never will.
const SILENT: i64 = 15 * MINUTE;
/// How often it says how far it is.
const PAUSE: Duration = Duration::from_secs(2);
/// More names than this are only counted.
const NAMED: usize = 1_000;

#[twodb_contract::job("folio.export", minutes = 60)]
pub struct WriteExport {
    pub id: Id<Export>,
}
impl ListedJob for WriteExport {}

pub fn register(r: &mut Registrar<Folio>) {
    r.method(async |cx: Cx, r: StartExport| run(&cx, move |h| start(h, r)).await);
    r.method(get);
    r.job(write);
}

fn start(h: &Here, r: StartExport) -> Result<()> {
    Today::new(&r.today)?;
    let page = h.opened(r.page)?;
    if page.copying.is_some() {
        return Err(folio_core::busy());
    }
    if let Some(v) = r.view && h.in_space::<ViewRow>(v)?.database_id != h.database_on(page.id)?.id {
        return Err(not_found());
    }
    if let Some(old) = h.tx.get::<ExportRow>(&r.id)? {
        // Sent again, because the reply was lost.
        return if old.user_id == h.me && (old.page_id, old.below, old.view) == (r.page, r.below, r.view) { Ok(()) } else { Err(not_found()) };
    }
    let running = ExportRow::query().filter(ExportRow::USER_ID.eq(h.me)).filter(ExportRow::STATE.eq("working")).filter(ExportRow::TOUCHED.gt(now() - SILENT));
    if h.tx.count(running)? >= AT_ONCE {
        return Err(Error::new("folio.busy", format!("You already have {AT_ONCE} exports running. Wait until one of them is ready.")));
    }
    let ending = if r.below { "zip" } else if page.kind == "page" { "md" } else { "csv" };
    h.tx.insert(&ExportRow {
        id: r.id, page_id: page.id, user_id: h.me, at: now(), touched: now(), below: r.below, view: r.view, today: r.today, state: "working".into(), pages: 0, tries: 0, left_out: Json(vec![]), file: None,
        name: format!("{}.{ending}", safe(&page.title)), message: String::new(),
    })?;
    h.tx.enqueue(WriteExport { id: r.id }.key(format!("export/{}", r.id)))
}

/// Only for who asked. The page may be in the trash by now, as many export something before they delete it.
async fn get(cx: Cx, r: GetExport) -> Result<ExportState> {
    let e = run(&cx, move |h| {
        let e = h.in_space::<ExportRow>(r.id)?;
        if e.user_id == h.me && e.at > now() - DAY { Ok(e) } else { Err(not_found()) }
    }).await?;
    Ok(match (&*e.state, e.file) {
        ("ready", Some(file)) => ExportState::Ready { link: cx.files().download_link(&e, file, &e.name).await?, left_out: e.left_out.0 },
        ("working", _) if e.touched > now() - SILENT => ExportState::Working { pages: e.pages as u32 },
        ("working", _) => ExportState::Failed { message: "The export was interrupted. Try it again.".into() },
        _ => ExportState::Failed { message: e.message },
    })
}

/// For the nightly clean-up. The files go with their rows.
pub fn old(tx: &Tx, some: u32) -> Result<bool> {
    let old = tx.all(ExportRow::query().filter(ExportRow::AT.lt(now() - DAY)).limit(some))?;
    for e in &old {
        tx.delete::<ExportRow>(&e.id)?;
    }
    Ok(old.len() == some as usize)
}

/// Says from time to time how far it is, and stops if nobody waits for it any more.
struct Progress {
    cx: Cx,
    id: Id<Export>,
    pages: i64,
    told: Instant,
}
impl Progress {
    async fn tell(&mut self) -> Result<()> {
        if self.told.elapsed() < PAUSE {
            return Ok(());
        }
        self.told = Instant::now();
        let (id, pages) = (self.id, self.pages);
        change(&self.cx, id, move |e| (e.pages, e.touched) = (pages, now())).await.map(drop)
    }
}
async fn change(cx: &Cx, id: Id<Export>, f: impl FnOnce(&mut ExportRow) + Send + 'static) -> Result<ExportRow> {
    run(cx, move |h| {
        h.tx.get::<ExportRow>(&id)?.ok_or_else(gone)?;
        h.tx.edit(&id, f)
    }).await
}
/// The page was deleted for good, and the export with it.
fn gone() -> Error {
    Error::new("folio.export_gone", "This export does not exist any more.")
}

async fn write(cx: Cx, job: WriteExport) -> Result<()> {
    // The space was deleted meanwhile.
    if cx.scope().spaces.is_empty() {
        return Ok(());
    }
    let id = job.id;
    let begun = run(&cx, move |h| {
        let Some(e) = h.tx.get::<ExportRow>(&id)?.filter(|e| e.state == "working") else { return Ok(None) };
        if e.tries >= TRIES {
            h.tx.edit(&id, |e: &mut ExportRow| (e.state, e.message) = ("failed".into(), "The export was interrupted several times. Try to export a smaller part.".into()))?;
            return Ok(None);
        }
        h.tx.edit(&id, |e: &mut ExportRow| (e.tries, e.touched, e.pages) = (e.tries + 1, now(), 0)).map(Some)
    }).await?;
    let Some(e) = begun else { return Ok(()) };
    let mut most = LARGEST;
    loop {
        let why = match try_it(&cx, &e, most).await {
            Ok(()) => return Ok(()),
            Err(why) if why.code == "folio.export_gone" => return Ok(()),
            Err(why) => why,
        };
        // This server takes only smaller files. Now it is known how large they may be.
        let allowed = why.data.as_ref().and_then(|d| d["most"].as_u64());
        if let ("file.too_large", Some(n)) = (&*why.code, allowed) && n < most {
            most = n;
            continue;
        }
        let final_ = why.code.starts_with("folio.") || ["storage_full", "file.too_large", "file.no_storage"].contains(&&*why.code);
        if !final_ && e.tries < TRIES {
            return Err(why);
        }
        if !final_ {
            error!(detail = ?why.detail, "an export failed: {why}");
        }
        let message = if final_ { why.message.to_string() } else { "Something went wrong. Try it again later.".into() };
        return match change(&cx, id, move |e| (e.state, e.message, e.file) = ("failed".into(), message, None)).await {
            Err(e) if e.code == "folio.export_gone" => Ok(()),
            r => r.map(drop),
        };
    }
}
async fn try_it(cx: &Cx, e: &ExportRow, most: u64) -> Result<()> {
    let today = Today::new(&e.today)?;
    let people = run(cx, calc::members).await?;
    let progress = Progress { cx: cx.clone(), id: e.id, pages: 0, told: Instant::now() };
    let (file, size, mut left_out) = content::write(cx, e, today, people, most, progress).await?;
    if left_out.len() > NAMED {
        let more = left_out.len() - NAMED;
        left_out.truncate(NAMED);
        left_out.push(format!("and {more} more"));
    }
    // A new id each time. The file of an earlier try goes, if there is one.
    let id = FileId::new();
    let row = change(cx, e.id, move |e| (e.file, e.touched) = (Some(id), now())).await?;
    let kind = match e.name.rsplit('.').next() {
        Some("zip") => "application/zip",
        Some("csv") => "text/csv",
        _ => "text/markdown",
    };
    cx.files().save_stream(&row, id, kind, size, out::stream(file)).await?;
    change(cx, e.id, move |e| (e.state, e.left_out) = ("ready".into(), Json(left_out))).await.map(drop)
}
