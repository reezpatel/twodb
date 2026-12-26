//! What is in an export. Read in small steps, so others can write in between.
use super::{Progress, out::Out, tree::{Node, nodes}};
use crate::{Cx, calc::{self, Eye, People}, databases::shown_views, here::*, table::*, tables::*};
use folio_api::{Attached, Cell, Column, ColumnKind, Database, Page, View, ViewInfo};
use folio_core::{csv, day::{Today, When}, limit, markdown::{self, Around, Property, Shown, Target, yaml}, names::{Paths, link}, not_found, query::{self, Sql}, write::{Block, Blocks}};
use futures_util::StreamExt;
use std::{collections::{BTreeMap, BTreeSet}, fs::File, sync::Arc};
use twodb_sdk::prelude::*;

/// Rows that are read at once.
const ROWS_AT_ONCE: usize = 500;
/// Rows of a database that is a block on a page. All of them are in its CSV.
const ON_A_PAGE: u32 = 100;
/// Databases on one page with their rows. More are only links.
const TABLES: usize = 50;

/// What a cell shows.
#[derive(Debug, Clone, PartialEq)]
enum Seen {
    Text(String),
    Number(f64),
    Yes(bool),
    Many(Vec<String>),
    Files(Vec<(Id<Attached>, String)>),
}
/// Where files are in the export.
type Files = BTreeMap<Id<Attached>, String>;
impl Seen {
    /// `from`: the file that it is written in.
    fn list(&self, files: &Files, from: &str) -> Vec<String> {
        match self {
            Seen::Many(all) => all.clone(),
            Seen::Files(all) => all.iter().map(|(id, name)| files.get(id).map_or(name.clone(), |to| relative(from, to))).collect(),
            Seen::Text(t) => vec![t.clone()],
            Seen::Number(n) => vec![n.to_string()],
            Seen::Yes(yes) => vec![if *yes { "yes" } else { "no" }.into()],
        }
    }
    fn property(&self, files: &Files, from: &str) -> Property {
        match self {
            Seen::Text(t) => Property::Text(t.clone()),
            Seen::Number(n) => Property::Number(*n),
            Seen::Yes(yes) => Property::Yes(*yes),
            _ => Property::List(self.list(files, from)),
        }
    }
    /// A number stays one, all others are texts that no spreadsheet may run.
    fn csv(cell: &Option<Seen>, files: &Files, from: &str) -> String {
        match cell {
            None => String::new(),
            Some(Seen::Number(n)) => n.to_string(),
            Some(s) => csv::guard(&s.list(files, from).join(", ")),
        }
    }
}
/// To read, and not to click: without `%20`.
fn relative(from: &str, to: &str) -> String {
    let folder = from.rsplit_once('/').map_or("", |f| f.0);
    match to.strip_prefix(folder) {
        Some(rest) if folder.is_empty() || rest.starts_with('/') => rest.trim_start_matches('/').into(),
        _ => to.into(),
    }
}

/// Who asks, and what is the same for all.
#[derive(Clone)]
struct Reader {
    space: SpaceId,
    eye: Eye,
    people: Arc<BTreeMap<String, String>>,
}
/// Rows as they are shown. The columns are the same in each.
#[derive(Debug, Default)]
struct Grid {
    names: Vec<String>,
    rows: Vec<Vec<Option<Seen>>>,
}
/// The view of a database that is exported.
struct Chosen {
    t: Table,
    columns: Vec<query::Column>,
    view: Option<ViewInfo>,
}
impl Reader {
    fn chosen(&self, q: &impl Reads, database: Id<Database>, view: Option<Id<View>>) -> Result<Chosen> {
        let t = Table::in_space(q, self.eye.home, database)?;
        let mut columns = t.query(q, self.eye.home, &self.eye.people.order)?;
        let view = match view {
            None => None,
            Some(id) => Some(shown_views(q, &t, &mut columns)?.into_iter().find(|v| v.id == id).ok_or_else(not_found)?),
        };
        Ok(Chosen { t, columns, view })
    }
    /// The first `most` rows with the filter and sorting of the view, and how many there are.
    fn ids(&self, q: &impl Reads, c: &Chosen, most: u32) -> Result<(Vec<Id<Page>>, u64)> {
        let mut sql = Sql::new(&c.columns, self.eye.today, self.eye.me);
        sql.people = self.eye.people.names.clone();
        let mut conditions = vec![SHOWN.to_string()];
        if let Some(f) = c.view.as_ref().and_then(|v| v.filter.as_ref()) {
            conditions.push(sql.filter(f)?);
        }
        let keys = sql.keys(c.view.as_ref().map_or(&[], |v| &v.sort))?;
        let count = sql.finish(&format!("SELECT count(*) FROM {} r WHERE {}", c.t.name(), conditions.join(" AND ")))?;
        let page = sql.page(c.t.number, &conditions, &keys, None, most)?;
        let count: i64 = Values::of(calc::ask(q, &count)?.pop().unwrap_or_default()).next()?;
        let ids = calc::ask(q, &page)?.into_iter().map(|r| Values::of(r).next()).collect::<Result<_>>()?;
        Ok((ids, count as u64))
    }
    /// Those of these rows that are still there. `only`: that are in the list of the view, with the title first.
    fn grid(&self, q: &impl Reads, c: &Chosen, ids: &[Id<Page>], only: Option<&[usize]>) -> Result<Grid> {
        let rows: Vec<_> = c.t.rows(q, ids)?.into_iter().filter(|r| r.trashed_with.is_none() && !r.template && !r.copying).collect();
        let titles = c.t.titles(q, &rows)?;
        let mut rows: Vec<_> = rows.iter().map(RowNow::info).collect();
        calc::fill_in(q, &c.t, &c.columns, &self.eye, &mut rows)?;
        let all: Vec<_> = (0..c.t.columns.len()).collect();
        let only = only.unwrap_or(&all);
        let row = |r: &folio_api::RowInfo| only.iter().map(|i| self.seen(&c.t.columns[*i], &c.columns[*i].kind, r.cells.get(&c.t.columns[*i].id), &titles)).collect();
        Ok(Grid { names: only.iter().map(|i| c.t.columns[*i].name.clone()).collect(), rows: rows.iter().map(row).collect() })
    }
    /// `like`: what the column looks like, if it is calculated.
    fn seen(&self, c: &Col, like: &ColumnKind, cell: Option<&Cell>, titles: &BTreeMap<Id<Page>, String>) -> Option<Seen> {
        let Some(cell) = cell else { return matches!(like, ColumnKind::Checkbox).then_some(Seen::Yes(false)) };
        let choices = |ids: &[String]| c.choices.iter().filter(|x| ids.contains(&x.id.to_string())).map(|x| x.name.clone()).collect::<Vec<_>>();
        Some(match (cell, &c.kind) {
            (Cell::Text(id), ColumnKind::Choice) => Seen::Text(choices(std::slice::from_ref(id)).pop()?),
            (Cell::Text(t), _) => Seen::Text(t.clone()),
            (Cell::Number(n), _) => Seen::Number(*n),
            (Cell::Yes(yes), _) => Seen::Yes(*yes),
            (Cell::Time(ms), _) => Seen::Text(When::Time(*ms, self.eye.today.zone).format(if ms % 60_000 == 0 { "YYYY-MM-DD HH:mm" } else { "YYYY-MM-DD HH:mm:ss" })),
            (Cell::Many(ids), ColumnKind::Choices) => Seen::Many(choices(ids)),
            (Cell::Many(ids), ColumnKind::Files) => Seen::Files(ids.iter().filter_map(|i| Some((i.parse().ok()?, titles.get(&i.parse().ok()?)?.clone()))).collect()),
            (Cell::Many(ids), ColumnKind::Relation { .. }) => {
                let mut names: Vec<_> = ids.iter().filter_map(|i| titles.get(&i.parse().ok()?)).map(|t| if t.trim().is_empty() { "Untitled".into() } else { t.clone() }).collect();
                names.sort_by_key(|n| folio_core::text::key(n));
                Seen::Many(names)
            }
            (Cell::Many(ids), _) => Seen::Many(ids.iter().map(|i| self.people.get(i).cloned().unwrap_or("somebody who left".into())).collect()),
            (Cell::Problem(why), _) => Seen::Text(format!("Problem: {why}")),
        })
    }

    /// The rows of files that are in this space.
    fn files(&self, q: &impl Reads, ids: &BTreeSet<Id<Attached>>) -> Result<Vec<FileRow>> {
        let mut all = vec![];
        for some in ids.iter().collect::<Vec<_>>().chunks(500) {
            let sql = format!("SELECT f.id, f.page_id, f.file, f.name, f.size, f.kind, f.added_by, f.added_at FROM folio__file f JOIN folio__page p ON p.id = f.page_id WHERE p.home_id = ?1 AND f.id IN ({})", marks(2, some.len()));
            for row in q.read(&sql, &[text(self.eye.home)].into_iter().chain(some.iter().map(text)).collect::<Vec<_>>())? {
                let mut v = Values::of(row);
                all.push(FileRow { id: v.next()?, page_id: v.next()?, file: v.next()?, name: v.next()?, size: v.next()?, kind: v.next()?, added_by: v.next()?, added_at: v.next()? });
            }
        }
        Ok(all)
    }
    /// Titles of pages and rows of this space that are not in the trash.
    fn titles(&self, q: &impl Reads, ids: &BTreeSet<Id<Page>>) -> Result<BTreeMap<Id<Page>, String>> {
        let mut all = BTreeMap::new();
        for some in ids.iter().collect::<Vec<_>>().chunks(500) {
            let sql = format!(
                "SELECT x.id, x.title FROM folio__text x JOIN folio__database d ON d.id = x.database_id JOIN folio__page o ON o.id = d.page_id
                 WHERE x.home_id = ?1 AND NOT x.hidden AND o.trashed_with IS NULL AND x.id IN ({})", marks(2, some.len())
            );
            for row in q.read(&sql, &[text(self.eye.home)].into_iter().chain(some.iter().map(text)).collect::<Vec<_>>())? {
                let mut v = Values::of(row);
                all.insert(v.next()?, v.next()?);
            }
        }
        Ok(all)
    }
    fn page(&self, q: &impl Reads, n: &Node) -> Result<PageData> {
        let sql = "SELECT id, kind, depth, place, content, version, edited_by, edited_at FROM folio__block WHERE page_id = ?1";
        let block = |row| {
            let mut v = Values::of(row);
            Ok(Block { id: v.next()?, kind: v.next()?, depth: v.next()?, place: v.next()?, content: serde_json::from_str(&v.next::<String>()?).map_err(Error::internal)?, version: v.next()?, edited_by: v.next()?, edited_at: v.next()? })
        };
        let on: Blocks = q.read(sql, &[text(n.id)])?.into_iter().map(block).collect::<Result<_>>()?;
        let mut files: BTreeSet<_> = on.links().files().collect();
        let mut properties = vec![];
        // A page that went to another database meanwhile has no properties here.
        if let Some(d) = n.of {
            let c = self.chosen(q, d, None)?;
            let grid = self.grid(q, &c, &[n.id], None)?;
            if let Some(row) = grid.rows.into_iter().next() {
                properties = grid.names.into_iter().zip(row).skip(1).filter_map(|(n, s)| Some((n, s?))).collect();
            }
        }
        files.extend(files_in(properties.iter().map(|p| &p.1)));
        let mut databases = BTreeMap::new();
        for (id, view) in on.links().databases() {
            let c = match self.chosen(q, id, view) {
                Err(e) if e.code == "folio.not_found" => match self.chosen(q, id, None) {
                    // It is in the trash, or only the view is gone.
                    Err(e) if e.code == "folio.not_found" => continue,
                    c => c?,
                },
                c => c?,
            };
            let name: String = Values::of(q.read("SELECT title FROM folio__page WHERE id = ?1", &[text(c.t.page)])?.pop().ok_or_else(not_found)?).next()?;
            let (grid, count) = if databases.len() < TABLES {
                let (ids, count) = self.ids(q, &c, ON_A_PAGE)?;
                (self.grid(q, &c, &ids, Some(&c.shown()))?, count)
            } else {
                (Grid::default(), 0)
            };
            databases.insert((id, view), (c.t.page, name, grid, count));
        }
        Ok(PageData { files: self.files(q, &files)?, titles: self.titles(q, &on.links().pages().collect())?, on, properties, databases })
    }
}
impl Chosen {
    /// The columns of the view, as the website shows them: the title first, and all others if the view does not say which.
    fn shown(&self) -> Vec<usize> {
        let at = |id: Id<Column>| self.t.columns.iter().position(|c| c.id == id);
        match &self.view {
            Some(v) if !v.columns.is_empty() => [0].into_iter().chain(v.columns.iter().filter_map(|s| at(s.column)).filter(|i| *i > 0)).collect(),
            _ => (0..self.t.columns.len()).collect(),
        }
    }
}
fn files_in<'a>(cells: impl Iterator<Item = &'a Seen>) -> impl Iterator<Item = Id<Attached>> {
    cells.filter_map(|s| if let Seen::Files(f) = s { Some(f.iter().map(|f| f.0)) } else { None }).flatten()
}

/// Everything about a page that is read at once.
struct PageData {
    on: Blocks,
    properties: Vec<(String, Seen)>,
    files: Vec<FileRow>,
    titles: BTreeMap<Id<Page>, String>,
    #[allow(clippy::type_complexity)]
    databases: BTreeMap<(Id<Database>, Option<Id<View>>), (Id<Page>, String, Grid, u64)>,
}

struct Writer {
    cx: Cx,
    reader: Reader,
    out: Out,
    paths: Paths,
    /// Where each page is.
    at: BTreeMap<Id<Page>, String>,
    files: Files,
    /// Files that were tried and are not there.
    without: BTreeSet<Id<Attached>>,
    left_out: Vec<String>,
    /// Bytes for the whole, and those that are left for files.
    most: u64,
    room: u64,
    progress: Progress,
    zip: bool,
}

pub async fn write(cx: &Cx, e: &ExportRow, today: Today, people: People, most: u64, progress: Progress) -> Result<(File, u64, Vec<String>)> {
    use chrono::Datelike;
    let space = space(cx)?;
    let names = people.names.lines().filter_map(|l| l.split_once(' ')).map(|(id, name)| (id.to_string(), name.to_string())).collect();
    let reader = Reader { space, eye: Eye { home: home_of(space), today, me: cx.user()?, people }, people: Arc::new(names) };
    has_table(cx, all_pages(space)).await?;
    let (r, top, below) = (reader.clone(), e.page_id, e.below);
    let (paths, all) = cx.read(move |q| {
        let mut paths = Paths::default();
        let all = nodes(q, r.space, r.eye.home, top, below, &mut paths)?;
        Ok::<_, Error>((paths, all))
    }).await?;
    let day = e.below.then(|| (today.day.year(), today.day.month(), today.day.day()));
    let at = if below { all.iter().map(|n| (n.id, n.file())).collect() } else { BTreeMap::new() };
    // Text needs room too, but never much compared with files.
    let mut w = Writer { cx: cx.clone(), reader, out: Out::new(day)?, paths, at, files: Files::new(), without: BTreeSet::new(), left_out: vec![], most, room: most - most / 8, progress, zip: below };
    for n in all {
        if let Some(d) = n.is {
            w.csv(&n, d, e.view.filter(|_| n.id == top)).await?;
        }
        if n.is.is_none() || below && n.text {
            w.page(&n).await?;
        }
        w.progress.pages += 1;
        w.progress.tell().await?;
    }
    let (file, size) = w.out.finish().await?;
    Ok((file, size, w.left_out))
}

impl Writer {
    async fn put(&mut self, bytes: impl AsRef<[u8]> + Send + 'static) -> Result<()> {
        if self.out.write(bytes).await? > self.most {
            return Err(limit(format!("This export is larger than {} MB. Export a smaller part.", self.most >> 20)));
        }
        Ok(())
    }

    /// Files go into the folder of what they belong to. One that is used in several places is there once.
    async fn attach(&mut self, folder: &str, files: Vec<FileRow>) -> Result<()> {
        if !self.zip {
            return Ok(());
        }
        for f in files {
            if self.files.contains_key(&f.id) || self.without.contains(&f.id) {
                continue;
            }
            // One that does not fit is no reason to leave out smaller ones after it.
            let stream = if f.size as u64 > self.room {
                None
            } else {
                match self.cx.files().stream(&f, f.file, None).await {
                    Ok(s) => Some(s),
                    // Never sent, or taken away since.
                    Err(e) if ["file.not_uploaded", "not_found"].contains(&&*e.code) => None,
                    Err(e) => return Err(e),
                }
            };
            let Some(mut stream) = stream else {
                self.without.insert(f.id);
                self.left_out.push(f.name);
                continue;
            };
            self.room -= f.size as u64;
            let path = self.paths.file(folder, &f.name);
            let small = ["image/", "video/", "audio/", "font/woff"].iter().any(|k| f.kind.starts_with(k)) || ["zip", "gzip", "7z", "rar", "officedocument", "x-xz"].iter().any(|k| f.kind.contains(k));
            self.out.begin(path.clone(), !small).await?;
            while let Some(piece) = stream.next().await {
                self.put(piece?).await?;
                self.progress.tell().await?;
            }
            self.files.insert(f.id, path);
        }
        Ok(())
    }

    async fn csv(&mut self, n: &Node, database: Id<Database>, view: Option<Id<View>>) -> Result<()> {
        let r = self.reader.clone();
        let read = self.cx.read(move |q| {
            let c = r.chosen(q, database, view)?;
            let ids = r.ids(q, &c, ROWS as u32)?.0;
            let shown = c.shown();
            let has_files = shown.iter().any(|i| matches!(c.t.columns[*i].kind, ColumnKind::Files));
            Ok::<_, Error>((ids, has_files))
        });
        let (ids, has_files) = match read.await {
            // It went to the trash since the export began.
            Err(e) if e.code == "folio.not_found" && self.zip && view.is_none() => return Ok(()),
            r => r?,
        };
        let file = format!("{}.csv", n.path);
        // First all files, as nothing can come between the lines of the CSV. A name in it is that in the ZIP.
        if has_files && self.zip {
            for some in ids.chunks(ROWS_AT_ONCE) {
                let (r, some) = (self.reader.clone(), some.to_vec());
                let files = self.cx.read(move |q| {
                    let c = r.chosen(q, database, view)?;
                    let grid = r.grid(q, &c, &some, Some(&c.shown()))?;
                    let ids = files_in(grid.rows.iter().flatten().flatten()).collect();
                    r.files(q, &ids)
                }).await?;
                self.attach(&n.path, files).await?;
                self.progress.tell().await?;
            }
        }
        self.out.begin(file.clone(), true).await?;
        // Once for an empty database, so there are at least the names of the columns.
        let mut chunks: Vec<&[Id<Page>]> = ids.chunks(ROWS_AT_ONCE).collect();
        if chunks.is_empty() {
            chunks.push(&[]);
        }
        let mut names: Option<Vec<String>> = None;
        for some in chunks {
            let (r, some) = (self.reader.clone(), some.to_vec());
            let grid = self.cx.read(move |q| {
                let c = r.chosen(q, database, view)?;
                r.grid(q, &c, &some, Some(&c.shown()))
            }).await?;
            let mut text = String::new();
            match &names {
                None => {
                    text.push_str(csv::START);
                    text.push_str(&csv::line(&grid.names.iter().map(|n| csv::guard(n)).collect::<Vec<_>>()));
                    names = Some(grid.names.clone());
                }
                // Otherwise values would be under the wrong name.
                Some(n) if *n != grid.names => return Err(Error::internal("the columns changed during the export")),
                Some(_) => {}
            }
            for row in &grid.rows {
                text.push_str(&csv::line(&row.iter().map(|c| Seen::csv(c, &self.files, &file)).collect::<Vec<_>>()));
            }
            self.put(text).await?;
            self.progress.tell().await?;
        }
        Ok(())
    }

    async fn page(&mut self, n: &Node) -> Result<()> {
        let (r, node) = (self.reader.clone(), n.clone());
        let mut data = self.cx.read(move |q| r.page(q, &node)).await?;
        self.attach(&n.path, std::mem::take(&mut data.files)).await?;
        let file = format!("{}.md", n.path);
        let around = Links { w: self, data: &data, from: &file };
        let properties: Vec<_> = data.properties.iter().map(|(name, s)| (name.clone(), s.property(&self.files, &file))).collect();
        let text = yaml(&properties) + &markdown::page(&n.title, &n.icon, &data.on.sorted(), &around);
        self.out.begin(file, true).await?;
        self.put(text).await
    }
}

struct Links<'a> {
    w: &'a Writer,
    data: &'a PageData,
    from: &'a str,
}
impl Links<'_> {
    fn to(&self, page: Id<Page>) -> Option<String> {
        self.w.at.get(&page).map(|to| link(self.from, to))
    }
}
impl Around for Links<'_> {
    fn page(&self, id: Id<Page>) -> Option<Target> {
        self.data.titles.get(&id).map(|t| Target { name: t.clone(), link: self.to(id) })
    }
    fn file(&self, id: Id<Attached>) -> Option<String> {
        self.w.files.get(&id).map(|to| link(self.from, to))
    }
    fn database(&self, id: Id<Database>, view: Option<Id<View>>) -> Option<Shown> {
        let (page, name, grid, count) = self.data.databases.get(&(id, view))?;
        // Files only with their names. Where they are is in the CSV, which may come later than this page.
        let none = Files::new();
        let cell = |c: &Option<Seen>| c.as_ref().map_or(String::new(), |c| c.list(&none, self.from).join(", "));
        let rows = if grid.names.is_empty() { vec![] } else { [grid.names.clone()].into_iter().chain(grid.rows.iter().map(|r| r.iter().map(cell).collect())).collect() };
        Some(Shown { target: Target { name: name.clone(), link: self.to(*page) }, rows, more: (*count as usize).saturating_sub(grid.rows.len()) })
    }
}
