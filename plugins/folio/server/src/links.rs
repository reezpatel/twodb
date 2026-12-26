//! Relations. The two sides are two columns, and share one table with the pairs of linked rows, so they are always equal.
//!
//! - **Rows in the trash and templates keep their links,** but are not shown to others. Where only one row can be linked, a new one takes
//!   the place of one in the trash.
//! - Both columns come and go together. If one is converted, the other counts as deleted until that is undone.
use crate::{Tx, here::*, live::Told, table::*, tables::*};
use folio_api::{Column, ColumnKind, Database, News, Page};
use folio_core::{cell::{self, Is}, invalid, limit, not_found, query::{At, Links, table}, text::key};
use std::collections::{BTreeMap, BTreeSet};
use twodb_sdk::{ColumnValue, NewTable, Value, prelude::*};

const AT_ONCE: usize = 500;

/// The other database and column, if this is a relation.
pub fn side(kind: &ColumnKind) -> Option<(Id<Database>, Id<Column>)> {
    if let ColumnKind::Relation { database, other, .. } = kind { Some((*database, *other)) } else { None }
}
fn kind_of(c: &ColumnRow) -> Result<ColumnKind> {
    serde_json::from_value(c.settings.0.clone()).map_err(Error::internal)
}
fn is_side_of(kind: &ColumnKind, column: Id<Column>) -> bool {
    side(kind).is_some_and(|s| s.1 == column)
}

//== Both columns
/// Makes the table with the pairs, and the column on the other side. Gives the number of the table. The caller writes its own column.
pub fn make(h: &Here, t: &Table, id: Id<Column>, name: &str, kind: &ColumnKind) -> Result<i64> {
    let (to, other) = side(kind).ok_or_else(|| Error::internal("this is no relation"))?;
    let there = h.own_table(to)?;
    if other == id {
        return Err(invalid("The other side of a relation is a column of its own, with another id."));
    }
    if h.tx.get::<ColumnRow>(&other)?.is_some() {
        return Err(not_found());
    }
    let own = usize::from(there.id == t.id);
    if there.columns.len() + own >= COLUMNS {
        return Err(limit(format!("A database has at most {COLUMNS} columns, and a relation is also one in the other database.")));
    }
    let pairs = new_pairs(h)?;
    let title = if own == 1 { format!("Linked in {name}") } else { t.shown_name(h)? };
    let title = cell::name(&title.chars().take(150).collect::<String>()).unwrap_or("Linked rows".into());
    let mut taken = there.sql_names();
    if own == 1 {
        taken.insert(sql_name(name, "column", &taken));
    }
    next_column(h, there.id)?;
    let place = there.columns.iter().filter(|c| !c.is_title()).map(|c| &*c.place).max();
    let place = folio_core::order::between(place, None).unwrap_or("a0".into());
    h.tx.insert(&ColumnRow {
        id: other, database_id: there.id, sql_name: sql_name(&title, "column", &taken), name: title, number: None, pairs: Some(pairs), list: None, settings: json(&ColumnKind::Relation { database: t.id, other: id, one: false })?, place,
        deleted_at: None,
    })?;
    h.tell(News::Database { id: there.id })?;
    Ok(pairs)
}
pub fn new_pairs(h: &Here) -> Result<i64> {
    let pairs = next_number(h)?;
    h.tx.runtime().create(pairs, NewTable::keyed(&["row", "other"]))?;
    h.tx.runtime().add_index(pairs, &["other".into()])?;
    Ok(pairs)
}
/// The column on the other side with its database, also if one of them is deleted. Not if it was converted since.
pub fn other_side(h: &Here, c: &Col) -> Result<Option<(Table, Col)>> {
    let Some((_, other)) = side(&c.kind) else { return Ok(None) };
    let Some(row) = h.tx.get::<ColumnRow>(&other)? else { return Ok(None) };
    if !is_side_of(&kind_of(&row)?, c.id) {
        return Ok(None);
    }
    let t = h.any_table(row.database_id)?;
    let o = t.columns.iter().chain(&t.deleted).find(|o| o.id == other).cloned();
    Ok(o.map(|o| (t, o)))
}
/// Shows or hides the other side.
pub fn set_deleted(h: &Here, c: &Col, at: Option<i64>) -> Result<()> {
    let Some((t, o)) = other_side(h, c)? else { return Ok(()) };
    if at.is_none() && o.deleted_at.is_some() && t.columns.len() >= COLUMNS {
        return Err(limit(format!("A database has at most {COLUMNS} columns, and the other side of this relation would be one more.")));
    }
    h.tx.edit(&o.id, |c: &mut ColumnRow| c.deleted_at = at)?;
    h.tell(News::Database { id: t.id })
}

/// Another setting of a relation: only `one` can change.
pub fn set_one(h: &Here, c: &Col, new: &ColumnKind) -> Result<()> {
    if side(new) != side(&c.kind) {
        if let Some((database, other)) = side(new) {
            h.own_table(database)?;
            h.in_space::<ColumnRow>(other)?;
        }
        return Err(invalid("A relation always leads to the same database. Make a new one for another."));
    }
    let (ColumnKind::Relation { one: true, .. }, At::Links(l)) = (new, c.at) else { return Ok(()) };
    if matches!(c.kind, ColumnKind::Relation { one: true, .. }) {
        return Ok(());
    }
    let (mine, theirs, q) = (l.mine(), l.theirs(), h.tx.runtime());
    let (tables, seen) = if l.there { (format!("{} p JOIN {} q ON q.id = p.{theirs}", table(l.pairs), table(l.table)), "q.trashed_at IS NULL AND q.template = 0") } else { (format!("{} p", table(l.pairs)), "1") };
    let several = q.query(&format!("SELECT count(*) FROM (SELECT 1 FROM {tables} WHERE {seen} GROUP BY p.{mine} HAVING count(*) > 1)"), &[])?;
    let several: i64 = Values::of(several.into_iter().next().unwrap_or_default()).next()?;
    if several > 0 {
        return Err(invalid(format!("{several} {} linked with several rows. First leave only one in each.", if several == 1 { "row is" } else { "rows are" })));
    }
    // Those in the trash go where there is another one.
    if l.there {
        let hidden = format!("p.{theirs} NOT IN (SELECT id FROM {} WHERE trashed_at IS NULL AND template = 0)", table(l.table));
        q.execute(&format!("DELETE FROM {0} AS p WHERE {hidden} AND EXISTS(SELECT 1 FROM {0} o JOIN {1} q ON q.id = o.{theirs} WHERE o.{mine} = p.{mine} AND q.trashed_at IS NULL AND q.template = 0)", table(l.pairs), table(l.table)), &[])?;
    }
    only_one(h, l)
}
/// Leaves the first pair of each row.
fn only_one(h: &Here, l: Links) -> Result<()> {
    let sql = format!("DELETE FROM {0} AS p WHERE EXISTS(SELECT 1 FROM {0} o WHERE o.{1} = p.{1} AND o.{2} < p.{2})", table(l.pairs), l.mine(), l.theirs());
    h.tx.runtime().execute(&sql, &[]).map(drop)
}

//== Pairs
fn insert_pairs(h: &Here, l: Links, all: &[(String, String)]) -> Result<()> {
    for some in all.chunks(AT_ONCE) {
        let rows: Vec<_> = (0..some.len()).map(|i| format!("(?{}, ?{})", 2 * i + 1, 2 * i + 2)).collect();
        let values: Vec<_> = some.iter().flat_map(|(a, b)| [Value::Text(a.clone()), Value::Text(b.clone())]).collect();
        h.tx.runtime().execute(&format!("INSERT INTO {}({}, {}) VALUES {} ON CONFLICT DO NOTHING", table(l.pairs), l.mine(), l.theirs(), rows.join(", ")), &values)?;
    }
    Ok(())
}
/// Links rows that have none here yet.
pub fn fill(h: &Here, l: Links, all: Vec<(Id<Page>, Is)>) -> Result<()> {
    let mut pairs = vec![];
    for (row, is) in all {
        if let Is::Many(ids) = is {
            pairs.extend(ids.into_iter().map(|i| (row.to_string(), i)));
        }
    }
    insert_pairs(h, l, &pairs)
}
/// The cell had `old`, which is what is shown of it, and now has `new`.
pub fn put(h: &Here, c: &Col, row: Id<Page>, old: Option<&Is>, new: Option<&Is>) -> Result<()> {
    let At::Links(l) = c.at else { return Err(Error::internal("this is no relation")) };
    let ids = |is: Option<&Is>| match is { Some(Is::Many(ids)) => ids.clone(), _ => BTreeSet::new() };
    let (old, new) = (ids(old), ids(new));
    let q = h.tx.runtime();
    if matches!(c.kind, ColumnKind::Relation { one: true, .. }) && !new.is_empty() {
        // Also those that are not shown.
        q.execute(&format!("DELETE FROM {} WHERE {} = ?1", table(l.pairs), l.mine()), &[text(row)])?;
        return insert_pairs(h, l, &new.into_iter().map(|i| (row.to_string(), i)).collect::<Vec<_>>());
    }
    for some in old.difference(&new).collect::<Vec<_>>().chunks(AT_ONCE) {
        let values: Vec<_> = [text(row)].into_iter().chain(some.iter().map(text)).collect();
        q.execute(&format!("DELETE FROM {} WHERE {} = ?1 AND {} IN ({})", table(l.pairs), l.mine(), l.theirs(), marks(2, some.len())), &values)?;
    }
    insert_pairs(h, l, &new.difference(&old).map(|i| (row.to_string(), i.clone())).collect::<Vec<_>>())
}
/// Whether all of these can be linked: they are in the other database, and neither in the trash nor templates.
pub fn known(h: &Here, l: Links, ids: &[&String]) -> Result<bool> {
    if !l.there {
        return Ok(ids.is_empty());
    }
    let mut found = 0;
    for some in ids.chunks(AT_ONCE) {
        let sql = format!("SELECT count(*) FROM {} r WHERE id IN ({}) AND {SHOWN}", table(l.table), marks(1, some.len()));
        found += Values::of(h.tx.runtime().query(&sql, &some.iter().map(text).collect::<Vec<_>>())?.remove(0)).next::<i64>()?;
    }
    Ok(found == ids.len() as i64)
}
/// After cells of these rows have changed: where a row of the other side can only be linked once, that is so. Only checked at the end, so
/// that two rows can swap. Gives the row for which it is not.
pub fn settle(h: &Here, t: &Table, c: &Col, rows: &[Id<Page>]) -> Result<Option<Id<Page>>> {
    let (At::Links(l), true) = (c.at, c.other_one) else { return Ok(None) };
    let (q, pairs, mine, theirs) = (h.tx.runtime(), table(l.pairs), l.mine(), l.theirs());
    for some in rows.chunks(AT_ONCE) {
        // `n` are the new ones, `o` are others with the same row.
        let from = format!("{pairs} n JOIN {pairs} o ON o.{theirs} = n.{theirs} AND o.{mine} <> n.{mine} JOIN {0} a ON a.id = n.{mine} JOIN {0} r ON r.id = o.{mine} WHERE n.{mine} IN ({1}) AND a.template = 0 AND a.trashed_at IS NULL", t.name(), marks(1, some.len()));
        let values: Vec<_> = some.iter().map(text).collect();
        if let Some(row) = q.query(&format!("SELECT n.{mine} FROM {from} AND {SHOWN} LIMIT 1"), &values)?.pop() {
            return Values::of(row).next().map(Some);
        }
        for row in q.query(&format!("SELECT o.{mine}, o.{theirs} FROM {from} AND r.template = 0 AND r.trashed_at IS NOT NULL"), &values)? {
            q.execute(&format!("DELETE FROM {pairs} WHERE {mine} = ?1 AND {theirs} = ?2"), &row)?;
        }
    }
    Ok(None)
}
/// Of a copied row: only those that no other row has, where it can be only one.
pub fn only_free(h: &Here, t: &Table, cells: &mut Cells) -> Result<()> {
    for c in t.columns.iter().filter(|c| c.other_one) {
        let (At::Links(l), Some(Is::Many(ids))) = (c.at, cells.get_mut(&c.id)) else { continue };
        let all: Vec<_> = ids.iter().cloned().collect();
        for some in all.chunks(AT_ONCE) {
            let sql = format!("SELECT p.{0} FROM {1} p JOIN {2} r ON r.id = p.{3} WHERE p.{0} IN ({4}) AND {SHOWN}", l.theirs(), table(l.pairs), t.name(), l.mine(), marks(1, some.len()));
            for taken in h.tx.runtime().query(&sql, &some.iter().map(text).collect::<Vec<_>>())?.into_iter().flatten() {
                ids.remove(&String::from_value(taken)?);
            }
        }
        if ids.is_empty() {
            cells.remove(&c.id);
        }
    }
    Ok(())
}
/// A template became a row that others see: it does not take away what is linked already.
pub fn not_a_template(h: &Here, t: &Table, row: Id<Page>) -> Result<()> {
    for c in t.columns.iter().filter(|c| c.other_one) {
        let At::Links(l) = c.at else { continue };
        let (pairs, mine, theirs) = (table(l.pairs), l.mine(), l.theirs());
        let sql = format!("DELETE FROM {pairs} WHERE {mine} = ?1 AND EXISTS(SELECT 1 FROM {pairs} o JOIN {} r ON r.id = o.{mine} WHERE o.{theirs} = {pairs}.{theirs} AND o.{mine} <> ?1 AND r.template = 0)", t.name());
        h.tx.runtime().execute(&sql, &[text(row)])?;
    }
    Ok(())
}
/// The titles of all rows that are linked in a column, for showing what would be lost, and for making a text of them.
pub fn names(h: &Here, l: Links) -> Result<BTreeMap<String, (usize, String)>> {
    if !l.there {
        return Ok(BTreeMap::new());
    }
    let sql = format!("SELECT r.id, coalesce(r.c_{}, 'Untitled') FROM {} r WHERE {SHOWN} AND r.id IN (SELECT {} FROM {}) ORDER BY r.place, r.id", l.title, table(l.table), l.theirs(), table(l.pairs));
    let all = h.tx.runtime().query(&sql, &[])?.into_iter().enumerate();
    all.map(|(i, row)| { let mut v = Values::of(row); Ok((v.next()?, (i, v.next()?))) }).collect()
}
/// Finds rows of a database by title, the first of several with the same.
pub struct Titles(BTreeMap<String, Id<Page>>);
impl Titles {
    pub fn of(h: &Here, database: Id<Database>) -> Result<Titles> {
        let t = h.own_table(database)?;
        let At::Number(n) = t.title()?.at else { return Err(Error::internal("the title has no column")) };
        let mut all = BTreeMap::new();
        for row in h.tx.runtime().query(&format!("SELECT r.c_{n}, r.id FROM {} r WHERE {SHOWN} AND r.c_{n} IS NOT NULL ORDER BY r.place, r.id", t.name()), &[])? {
            let mut v = Values::of(row);
            all.entry(key(v.next::<String>()?.trim())).or_insert(v.next()?);
        }
        Ok(Titles(all))
    }
    /// The rows with these titles: one with the whole text, or several with commas between them. Also whether nothing is lost.
    pub fn find(&self, text: &str, one: bool) -> (BTreeSet<String>, bool) {
        let one_row = |t: &str| self.0.get(&key(t.trim())).map(Id::to_string);
        if let Some(id) = one_row(text) {
            return ([id].into(), true);
        }
        let parts: Vec<_> = text.split([',', '\n']).filter(|p| !p.trim().is_empty()).map(one_row).collect();
        let all = parts.iter().all(Option::is_some);
        let found: Vec<_> = parts.into_iter().flatten().collect();
        let most = if one { 1 } else { cell::LINKED };
        let ids: BTreeSet<_> = found.iter().take(most).cloned().collect();
        let whole = all && found.iter().all(|f| ids.contains(f));
        (ids, whole)
    }
}

//== For good
/// Where a column has or had its values: now, and before each change that can be undone.
fn states(tx: &Tx, c: &ColumnRow) -> Result<Vec<(ColumnKind, Option<i64>, Option<i64>)>> {
    let mut all = vec![(kind_of(c)?, c.number, c.pairs)];
    for o in tx.all(OldColumnRow::query().filter(OldColumnRow::COLUMN_ID.eq(c.id)))? {
        all.push((serde_json::from_value(o.settings.0).map_err(Error::internal)?, o.number, o.pairs));
    }
    Ok(all)
}
/// Values that nobody can bring back. The clean-up removes them.
pub fn spare(tx: &Tx, database: Id<Database>, number: Option<i64>, pairs: Option<i64>) -> Result<()> {
    if number.is_none() && pairs.is_none() {
        return Ok(());
    }
    // Both sides of a relation have the same.
    if let Some(p) = pairs && tx.first(SpareRow::query().filter(SpareRow::PAIRS.eq(p)))?.is_some() {
        return Ok(());
    }
    tx.insert(&SpareRow { id: Id::new(), database_id: database, number, pairs })
}
/// Removes a column, everything it was before, and the other sides of these. Gives the databases that lost one.
pub fn forget(tx: &Tx, column: Id<Column>) -> Result<BTreeSet<Id<Database>>> {
    let mut all = BTreeSet::new();
    let Some(c) = tx.get::<ColumnRow>(&column)? else { return Ok(all) };
    let states = states(tx, &c)?;
    tx.delete::<ColumnRow>(&c.id)?;
    all.insert(c.database_id);
    for (kind, number, pairs) in states {
        spare(tx, c.database_id, number, pairs)?;
        all.extend(forget_other(tx, &kind, c.id)?);
    }
    Ok(all)
}
/// The other side of a relation that `column` is not any more.
pub fn forget_other(tx: &Tx, kind: &ColumnKind, column: Id<Column>) -> Result<BTreeSet<Id<Database>>> {
    let Some((_, other)) = side(kind) else { return Ok(BTreeSet::new()) };
    let Some(o) = tx.get::<ColumnRow>(&other)? else { return Ok(BTreeSet::new()) };
    if is_side_of(&kind_of(&o)?, column) {
        return forget(tx, other);
    }
    // It was converted since, and now this cannot be undone any more.
    for old in tx.all(OldColumnRow::query().filter(OldColumnRow::COLUMN_ID.eq(other)))? {
        if is_side_of(&serde_json::from_value(old.settings.0.clone()).map_err(Error::internal)?, column) {
            spare(tx, o.database_id, old.number, old.pairs)?;
            tx.delete::<OldColumnRow>(&old.id)?;
        }
    }
    Ok(BTreeSet::new())
}
/// All relations that a database has or had: the table, and which side of it is this database.
pub fn all_links(tx: &Tx, database: Id<Database>) -> Result<BTreeSet<(i64, &'static str)>> {
    let sql = "SELECT id, settings, pairs FROM folio__column WHERE database_id = ?1 AND pairs IS NOT NULL
               UNION ALL SELECT c.id, o.settings, o.pairs FROM folio__old_column o JOIN folio__column c ON c.id = o.column_id WHERE c.database_id = ?1 AND o.pairs IS NOT NULL";
    let mut all = BTreeSet::new();
    for row in tx.runtime().query(sql, &[text(database)])? {
        let mut v = Values::of(row);
        let (id, kind): (Id<Column>, ColumnKind) = (v.next()?, serde_json::from_str(&v.next::<String>()?).map_err(Error::internal)?);
        if let Some((_, other)) = side(&kind) {
            all.insert((v.next()?, Links { pairs: 0, first: Links::is_first(id, other), table: 0, title: 0, there: false }.mine()));
        }
    }
    Ok(all)
}

/// When a copy is complete: pairs with rows that were not copied go, and so do relations whose other side was not.
///
/// `new`: the database itself is a copy.
pub fn after_copy(h: &Here, database: Id<Database>, new: bool) -> Result<()> {
    let t = h.any_table(database)?;
    for c in &t.columns {
        let At::Links(l) = c.at else { continue };
        if other_side(h, c)?.is_none() {
            forget(h.tx, c.id)?;
            continue;
        }
        let (pairs, q) = (table(l.pairs), h.tx.runtime());
        q.execute(&format!("DELETE FROM {pairs} WHERE {} NOT IN (SELECT id FROM {})", l.mine(), t.name()), &[])?;
        if l.table > 0 {
            q.execute(&format!("DELETE FROM {pairs} WHERE {} NOT IN (SELECT id FROM {})", l.theirs(), table(l.table)), &[])?;
        }
        if !new {
            continue;
        }
        // Rows may have changed while they were copied.
        if matches!(c.kind, ColumnKind::Relation { one: true, .. }) {
            only_one(h, l)?;
        }
        if c.other_one {
            // Templates do not count.
            let row = format!("(SELECT id FROM {} WHERE template = 0)", t.name());
            let (mine, theirs) = (l.mine(), l.theirs());
            q.execute(&format!("DELETE FROM {pairs} AS p WHERE {mine} IN {row} AND EXISTS(SELECT 1 FROM {pairs} o WHERE o.{theirs} = p.{theirs} AND o.{mine} < p.{mine} AND o.{mine} IN {row})"), &[])?;
        }
    }
    Ok(())
}

//== News
/// The columns of a database that are not deleted.
fn kinds(h: &Here, database: Id<Database>) -> Result<Vec<(Id<Column>, ColumnKind)>> {
    let all = h.tx.runtime().query("SELECT id, settings FROM folio__column WHERE database_id = ?1 AND deleted_at IS NULL", &[text(database)])?;
    all.into_iter().map(|row| { let mut v = Values::of(row); Ok((v.next()?, serde_json::from_str(&v.next::<String>()?).map_err(Error::internal)?)) }).collect()
}
/// The databases that show something of this one: those linked with it, and further on where a rollup is over something calculated. Each is
/// looked at once, so circles do no harm. Also this one, if it is linked with itself or comes back over others.
pub fn linked(h: &Here, database: Id<Database>) -> Result<BTreeSet<Id<Database>>> {
    let (mut found, mut done, mut next) = (BTreeSet::new(), BTreeSet::new(), vec![database]);
    while let Some(d) = next.pop() {
        if !done.insert(d) {
            continue;
        }
        let own = kinds(h, d)?;
        let calculated: BTreeSet<_> = own.iter().filter(|c| cell::is_calculated(&c.1)).map(|c| c.0).collect();
        for to in own.iter().filter_map(|c| side(&c.1)).map(|s| s.0).collect::<BTreeSet<_>>() {
            let shows = || Ok::<_, Error>(kinds(h, to)?.iter().any(|c| matches!(&c.1, ColumnKind::Rollup { column, .. } if calculated.contains(column))));
            if d == database || shows()? {
                found.insert(to);
                next.push(to);
            }
        }
    }
    Ok(found)
}
/// For the clean-up, which works without a user.
pub fn tell_gone(tx: &Tx, databases: BTreeSet<Id<Database>>) -> Result<()> {
    for d in databases {
        let Some(page) = tx.get::<DatabaseRow>(&d)?.map(|d| tx.get::<PageRow>(&d.page_id)).transpose()?.flatten() else { continue };
        for space in tx.spaces_of::<HomeRow>(&page.home_id)? {
            tx.tell(tx.members()?.into_iter().map(|m| m.user), Told::News(space, News::Database { id: d }));
        }
    }
    Ok(())
}
/// Databases that went into the trash with a page, or are there with it.
pub fn trashed_with(h: &Here, top: Id<Page>) -> Result<Vec<Id<Database>>> {
    let sql = "SELECT d.id FROM folio__database d JOIN folio__page p ON p.id = d.page_id WHERE p.trashed_with = ?1";
    h.tx.runtime().query(sql, &[text(top)])?.into_iter().flatten().map(Id::from_value).collect()
}
