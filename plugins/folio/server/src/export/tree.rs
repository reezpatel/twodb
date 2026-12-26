//! Which pages are in an export, and where in it.
use crate::{here::*, table::*, tables::HomeRow};
use folio_api::{Database, Page};
use folio_core::{names::Paths, not_found};
use std::collections::BTreeMap;
use twodb_sdk::{Value, prelude::*};

#[derive(Debug, Clone)]
pub struct Node {
    pub id: Id<Page>,
    pub title: String,
    pub icon: String,
    /// The database that is this page, and the one that has its properties.
    pub is: Option<Id<Database>>,
    pub of: Option<Id<Database>>,
    pub text: bool,
    /// Without an ending. It is also the folder for what is below it.
    pub path: String,
}
impl Node {
    /// What others link to.
    pub fn file(&self) -> String {
        format!("{}.{}", self.path, if self.is.is_some() { "csv" } else { "md" })
    }
}

/// The page, and with `below` all under it, in the order of the tree. Not what is in the trash, still copied, or a template of a database.
///
/// Rows of a database are only here if something is written on them or under them. Their values are in the CSV.
pub fn nodes(q: &impl Reads, space: SpaceId, home: Id<HomeRow>, top: Id<Page>, below: bool, paths: &mut Paths) -> Result<Vec<Node>> {
    let whole = top == all_pages_page(space);
    let pages = all_pages(space);
    const READ: &str = "p.id, p.parent_id, p.title, p.icon, p.database_id, (SELECT d.id FROM folio__database d WHERE d.page_id = p.id), EXISTS(SELECT 1 FROM folio__block b WHERE b.page_id = p.id)";
    const THERE: &str = "+p.trashed_with IS NULL AND +p.copying IS NULL";
    let node = |row: Vec<Value>| {
        let mut v = Values::of(row);
        let (id, parent) = (v.next()?, v.next::<Option<Id<Page>>>()?);
        Ok::<_, Error>((parent, Node { id, title: v.next()?, icon: v.next()?, of: v.next()?, is: v.next()?, text: v.next()?, path: String::new() }))
    };
    let first = q.read(&format!("SELECT {READ} FROM folio__page p WHERE p.id = ?1 AND p.home_id = ?2 AND {THERE}"), &[text(top), text(home)])?.pop().ok_or_else(not_found)?;
    let (_, mut first) = node(first)?;
    first.path = paths.page("", &first.title);
    if !below {
        return Ok(vec![first]);
    }
    let start = if whole { "SELECT p.id FROM folio__page p WHERE p.home_id = ?2 AND p.parent_id IS NULL AND p.id <> ?1" } else { "SELECT p.id FROM folio__page p WHERE p.parent_id = ?1" };
    let shown = format!("{THERE} AND NOT (p.template AND coalesce(p.database_id, ?3) <> ?3)");
    let sql = format!(
        "WITH RECURSIVE x(id) AS ({start} AND {shown} UNION SELECT p.id FROM folio__page p JOIN x ON p.parent_id = x.id WHERE {shown})
         SELECT {READ} FROM folio__page p WHERE p.id IN x AND p.home_id = ?2 ORDER BY p.place DESC, p.id DESC"
    );
    let mut under: BTreeMap<Id<Page>, Vec<Node>> = BTreeMap::new();
    for row in q.read(&sql, &[text(top), text(home), text(pages)])? {
        let (parent, n) = node(row)?;
        under.entry(parent.unwrap_or(top)).or_default().push(n);
    }
    // Pages at the top of the space are not in a folder "All pages".
    let folder = if whole { String::new() } else { first.path.clone() };
    let mut next: Vec<_> = under.remove(&first.id).unwrap_or_default().into_iter().map(|n| (folder.clone(), n)).collect();
    let mut all = vec![first];
    while let Some((folder, mut n)) = next.pop() {
        let below = under.remove(&n.id).unwrap_or_default();
        if n.is.is_none() && n.of != Some(pages) && !n.text && below.is_empty() {
            continue;
        }
        n.path = paths.page(&folder, &n.title);
        next.extend(below.into_iter().map(|b| (n.path.clone(), b)));
        all.push(n);
    }
    Ok(all)
}
