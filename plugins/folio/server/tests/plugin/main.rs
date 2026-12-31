//! The whole plugin, with people in two spaces.
mod background;
mod columns;
mod copying;
mod conversion;
mod databases;
mod export;
mod files;
mod formulas;
mod lists;
mod live;
mod pages;
mod random;
mod relations;
mod rows;
mod spaces;
mod speed;
mod sql;
mod trash;
mod writing;

use folio::Folio;
use folio_api::*;
use serde_json::{Value, json};
use std::{collections::BTreeMap, time::Duration};
use twodb_sdk::{Error, Id, Result, runtime::Connection};
use twodb_sdk_test::{Caller, TestKernel, user};

const MINUTE: i64 = 60_000;
const DAY: i64 = 24 * 60 * MINUTE;
type P = Id<Page>;
type B = Id<Block>;

#[track_caller]
fn refused<X>(r: Result<X>, code: &str) {
    match r {
        Err(e) if e.code == code => {}
        Err(e) => panic!("{} instead of {code}: {e} {:?}", e.code, e.detail),
        Ok(_) => panic!("it worked instead of {code}"),
    }
}
fn line(text: &str) -> Value {
    json!({ "text": if text.is_empty() { json!([]) } else { json!([{ "text": text }]) } })
}
fn block(kind: &str, place: &str, content: Value) -> BlockInfo {
    BlockInfo { id: Id::new(), kind: kind.into(), depth: 0, place: place.into(), content, version: 0, edited_by: user("nobody") }
}
fn add(b: &BlockInfo) -> BlockChange {
    BlockChange::Add { block: b.clone() }
}
fn edit(id: B, version: i64, text: &str) -> BlockChange {
    BlockChange::Edit { id, version, kind: "text".into(), depth: 0, content: line(text) }
}
#[track_caller]
fn versions(w: &Written) -> BTreeMap<B, i64> {
    match w {
        Written::Saved { versions } => versions.iter().copied().collect(),
        w => panic!("{w:?}"),
    }
}
/// What is on a page, as text.
fn shown(p: &PageText) -> Vec<String> {
    p.blocks.iter().map(|b| folio_core::block::text(&b.kind, &b.content, &|id| Some(format!("[{}]", p.titles.get(&id).map_or("gone", |t| t))))).collect()
}

struct T {
    k: TestKernel,
}
impl T {
    async fn start() -> T {
        T { k: TestKernel::start(|k| k.plugin::<Folio>()).await }
    }
    fn who(&self, name: &str) -> Caller<'_> {
        self.k.as_user(name).in_space("work")
    }
    fn asha(&self) -> Caller<'_> {
        self.who("asha")
    }
    fn bob(&self) -> Caller<'_> {
        self.who("bob")
    }
    fn at_home(&self) -> Caller<'_> {
        self.k.as_user("asha").in_space("home")
    }
    async fn page(&self, title: &str, parent: Option<P>) -> P {
        self.page_in(&self.asha(), title, parent).await
    }
    async fn page_in(&self, who: &Caller<'_>, title: &str, parent: Option<P>) -> P {
        let id = Id::new();
        who.call(CreatePage { id, parent, title: title.into(), icon: "".into(), place: "a0".into() }).await.unwrap();
        id
    }
    async fn get(&self, id: P) -> PageText {
        self.asha().call(GetPage { id, today: None }).await.unwrap()
    }
    async fn write(&self, page: P, changes: Vec<BlockChange>) -> Written {
        self.asha().call(WriteBlocks { page, groups: vec![changes] }).await.unwrap().remove(0)
    }
    /// A paragraph after all others.
    async fn say(&self, page: P, text: &str) -> B {
        self.put(page, "text", line(text)).await
    }
    async fn put(&self, page: P, kind: &str, content: Value) -> B {
        let last = self.get(page).await.blocks.last().map(|b| b.place.clone());
        let b = block(kind, &folio_core::order::between(last.as_deref(), None).unwrap(), content);
        versions(&self.write(page, vec![add(&b)]).await);
        b.id
    }
    /// Uploads a file that no block has yet.
    async fn file(&self, page: P, name: &str, bytes: &[u8]) -> Id<Attached> {
        let id = Id::new();
        let link = self.asha().call(AddFile { id, page, cell: None, name: name.into(), size: bytes.len() as u64, kind: "text/plain".into() }).await.unwrap();
        self.k.files().upload(&link, bytes).unwrap();
        self.asha().call(FinishFile { id }).await.unwrap();
        id
    }
    async fn open(&self, id: Id<Attached>) -> Vec<u8> {
        self.k.files().download(&self.asha().call(FileLink { id, image: None }).await.unwrap())
    }
    async fn titles(&self) -> Vec<String> {
        let mut all: Vec<_> = self.asha().call(Start {}).await.unwrap().pages.into_iter().map(|p| p.title).collect();
        all.sort();
        all
    }
    async fn found(&self, typed: &str) -> Vec<String> {
        self.asha().call(Search { typed: typed.into(), count: 50 }).await.unwrap().into_iter().map(|f| f.title).collect()
    }
    async fn sql(&self, sql: &str) {
        let text = sql.to_string();
        self.k.workspace().transaction(move |c| c.execute_batch(&text).map_err(Error::internal)).await.unwrap_or_else(|e| panic!("{sql}: {:?}", e.detail));
    }
    /// The first column of each row, as text.
    async fn rows(&self, sql: &str) -> Vec<String> {
        let text = sql.to_string();
        self.k.workspace().transaction(move |c| rows(c, &text)).await.unwrap_or_else(|e| panic!("{sql}: {:?}", e.detail))
    }
    async fn count(&self, from: &str) -> usize {
        self.rows(&format!("SELECT CAST(count(*) AS TEXT) FROM folio__{from}")).await[0].parse().unwrap()
    }
    /// Everything in the tables of the plugin, and what the kernel keeps for it.
    async fn everything(&self) -> Vec<String> {
        self.k.workspace().transaction(|c| {
            let mut all = vec![];
            for t in rows(c, "SELECT name FROM sqlite_schema WHERE type = 'table' AND (name GLOB 'folio__*' OR name IN ('_kernel_file', '_kernel_job')) ORDER BY name")? {
                let columns = rows(c, &format!("SELECT group_concat('quote(' || name || ')', '||'',''||') FROM pragma_table_info('{t}')"))?;
                all.extend(rows(c, &format!("SELECT '{t} ' || {} FROM {t} ORDER BY 1", columns[0]))?);
            }
            Ok::<_, Error>(all)
        }).await.unwrap()
    }
    /// Everything that has a time becomes older.
    async fn pass(&self, ms: i64) {
        let all = [("page", "trashed_at"), ("version", "at"), ("file", "added_at"), ("copy", "at"), ("text", "edited_at"), ("page", "edited_at")];
        self.sql(&all.map(|(t, c)| format!("UPDATE folio__{t} SET {c} = {c} - {ms}")).join(";")).await;
    }
    /// Does all work that is due. None may fail.
    async fn work(&self) -> Vec<String> {
        let done = self.k.run_jobs().await;
        for (name, e) in &done { assert_eq!(*e, None, "{name}"); }
        done.into_iter().map(|d| d.0).collect()
    }
    async fn night(&self) {
        // A schedule counts from the time it was first seen.
        self.work().await;
        self.k.wait(Duration::from_secs(86_400));
        assert!(self.work().await.contains(&"clean".to_string()));
    }
    /// What must always be true, no matter what happened.
    async fn fits(&self) {
        for (what, wrong) in [
            ("a page under nothing", "SELECT id FROM folio__page p WHERE parent_id IS NOT NULL AND trashed_with IS NULL AND NOT EXISTS(SELECT 1 FROM folio__page o WHERE o.id = p.parent_id AND o.trashed_with IS NULL)"),
            ("a page in another space than the one above it", "SELECT p.id FROM folio__page p JOIN folio__page o ON o.id = p.parent_id WHERE o.home_id <> p.home_id"),
            ("half of a mark", "SELECT id FROM folio__page WHERE (trashed_with IS NULL) <> (trashed_at IS NULL)"),
            ("a page without text", "SELECT id FROM folio__page p WHERE kind = 'page' AND copy_from IS NULL AND NOT EXISTS(SELECT 1 FROM folio__text t JOIN folio__words w ON w.id = t.id WHERE t.id = p.id AND t.database_id = p.database_id AND t.title = p.title AND t.home_id = p.home_id)"),
            ("the search finds something else", "SELECT p.id FROM folio__page p JOIN folio__text t ON t.id = p.id WHERE t.hidden <> (p.trashed_with IS NOT NULL OR p.copying IS NOT NULL)"),
            ("a file of a block or version is gone", "SELECT user FROM folio__file_use u WHERE NOT EXISTS(SELECT 1 FROM folio__file f JOIN _kernel_file k ON k.id = f.file AND k.deleted IS NULL WHERE f.id = u.file_id)"),
            ("a use by nothing", "SELECT user FROM folio__file_use u WHERE instr(user, '/') = 0 AND NOT EXISTS(SELECT 1 FROM folio__block b WHERE b.id = u.user AND b.page_id = u.page_id) AND NOT EXISTS(SELECT 1 FROM folio__version v WHERE v.id = u.user AND v.page_id = u.page_id)"),
            ("a file that is not known", "SELECT b.id FROM folio__block b WHERE kind IN ('image', 'file') AND NOT EXISTS(SELECT 1 FROM folio__file_use u WHERE u.user = b.id AND u.file_id = json_extract(content, '$.file'))"),
            ("a link by nothing", "SELECT block FROM folio__page_link l WHERE NOT EXISTS(SELECT 1 FROM folio__block b WHERE b.id = l.block AND b.page_id = l.from_page AND instr(b.content, l.to_page))"),
            ("a link that is not known", "SELECT b.id FROM folio__block b, json_tree(b.content) j WHERE j.key = 'page' AND NOT EXISTS(SELECT 1 FROM folio__page_link l WHERE l.block = b.id AND l.to_page = j.value)"),
            ("a version is too high", "SELECT b.id FROM folio__block b JOIN folio__page p ON p.id = b.page_id WHERE b.version > p.last_version"),
        ] {
            assert_eq!(self.rows(wrong).await, Vec::<String>::new(), "{what}");
        }
    }
}
fn rows(c: &Connection, sql: &str) -> Result<Vec<String>> {
    let mut q = c.prepare(sql).map_err(Error::internal)?;
    let mut all = q.query([]).map_err(Error::internal)?;
    let mut out = vec![];
    while let Some(r) = all.next().map_err(Error::internal)? {
        out.push(r.get::<_, Option<String>>(0).map_err(Error::internal)?.unwrap_or("null".into()));
    }
    Ok(out)
}
