//! The only place that writes rows. What belongs together is in several tables: the row, pairs of several ids, uses of files, the page with
//! the same id, and what the search finds.
use crate::{here::*, links, table::*, tables::*};
use folio_api::{Attached, Column, News, Page};
use folio_core::{cell::Is, limit, not_found, query::{self, At}, write::Blocks};
use std::collections::BTreeSet;
use twodb_sdk::{ColumnValue, Value, prelude::*};

/// More changed rows than this are told as "the database changed".
const TOLD: usize = 50;
/// Values that go to SQLite in one statement.
const AT_ONCE: usize = 1_000;

/// Fills cells from pairs of a row and its value.
fn insert_pairs(h: &Here, pairs: i64, all: &[(String, String)]) -> Result<()> {
    for some in all.chunks(AT_ONCE / 2) {
        let rows: Vec<_> = (0..some.len()).map(|i| format!("(?{}, ?{})", 2 * i + 1, 2 * i + 2)).collect();
        let values: Vec<_> = some.iter().flat_map(|(r, v)| [Value::Text(r.clone()), Value::Text(v.clone())]).collect();
        h.tx.runtime().execute(&format!("INSERT INTO {}(row, value) VALUES {}", query::table(pairs), rows.join(", ")), &values)?;
    }
    Ok(())
}
/// Who uses a file of a cell, see [`FileUseRow`].
pub fn user_of(pairs: i64, row: impl std::fmt::Display) -> String {
    format!("{pairs}/{row}")
}
fn use_files(h: &Here, t: &Table, pairs: i64, all: &[(String, String)]) -> Result<()> {
    for (row, file) in all {
        h.tx.insert(&FileUseRow { page_id: t.page, user: user_of(pairs, row), file_id: file.parse().map_err(Error::internal)? })?;
    }
    Ok(())
}
/// Writes one value into each of these rows, which have none there yet.
pub fn fill(h: &Here, t: &Table, at: At, files: bool, all: Vec<(Id<Page>, Is)>) -> Result<()> {
    match at {
        At::Fixed(_) | At::Calc => {}
        At::Links(l) => links::fill(h, l, all)?,
        At::Number(n) => {
            for some in all.chunks(AT_ONCE / 2) {
                let rows: Vec<_> = (0..some.len()).map(|i| format!("(?{}, ?{})", 2 * i + 1, 2 * i + 2)).collect();
                let sql = format!("WITH v(id, x) AS (VALUES {}) UPDATE {} AS r SET c_{n} = v.x FROM v WHERE r.id = v.id", rows.join(", "), t.name());
                let values: Vec<_> = some.iter().flat_map(|(r, is)| [text(r), is.value()]).collect();
                h.tx.runtime().execute(&sql, &values)?;
            }
        }
        At::Pairs(p) => {
            let mut pairs = vec![];
            for (row, is) in all {
                if let Is::Many(ids) = is {
                    pairs.extend(ids.into_iter().map(|i| (row.to_string(), i)));
                }
            }
            insert_pairs(h, p, &pairs)?;
            if files {
                use_files(h, t, p, &pairs)?;
            }
        }
    }
    Ok(())
}

fn is_files(c: &Col) -> bool {
    matches!(c.kind, folio_api::ColumnKind::Files)
}

/// Whether so many new rows fit.
pub fn room(h: &Here, t: &Table, new: usize) -> Result<()> {
    if new == 0 {
        return Ok(());
    }
    let count: i64 = Values::of(h.tx.runtime().query(&format!("SELECT count(*) FROM {}", t.name()), &[])?.remove(0)).next()?;
    if count + new as i64 > ROWS { Err(limit(format!("A database has at most {ROWS} rows, also counting those in the trash."))) } else { Ok(()) }
}
/// A new row. Its text for the search is the caller's, see [`index`].
pub fn insert(h: &Here, t: &Table, r: &RowNow) -> Result<()> {
    let mut names = "id, place, created_at, created_by, edited_at, edited_by, trashed_at, trashed_with, template, copying".to_string();
    let mut values = vec![
        text(r.id), text(&r.place), r.created_at.to_value(), text(r.created_by), r.edited_at.to_value(), text(r.edited_by), r.trashed_at.to_value(), r.trashed_with.to_value(), r.template.to_value(),
        r.copying.to_value(),
    ];
    for (id, is) in &r.cells {
        match t.column(*id)?.at {
            At::Number(n) => {
                names.push_str(&format!(", c_{n}"));
                values.push(is.value());
            }
            at => fill_later(h, t, *id, at, r.id, is)?,
        }
    }
    h.tx.runtime().execute(&format!("INSERT INTO {}({names}) VALUES({})", t.name(), marks(1, values.len())), &values).map(drop)
}
fn fill_later(h: &Here, t: &Table, column: Id<Column>, at: At, row: Id<Page>, is: &Is) -> Result<()> {
    fill(h, t, at, is_files(t.column(column)?), vec![(row, is.clone())])
}

/// Changes cells of a row, and says who did it. The title also goes to the page and the search.
pub fn change(h: &Here, t: &Table, r: &mut RowNow, cells: Vec<(Id<Column>, Option<Is>)>, now: i64) -> Result<()> {
    let (mut set, mut values) = ("edited_at = ?2, edited_by = ?3".to_string(), vec![text(r.id), Value::Integer(now), text(h.me)]);
    let words = t.words(&r.cells);
    let title = r.title(t);
    for (id, is) in cells {
        let c = t.column(id)?;
        match c.at {
            At::Number(n) => {
                values.push(is.as_ref().map_or(Value::Null, Is::value));
                set.push_str(&format!(", c_{n} = ?{}", values.len()));
            }
            At::Pairs(p) => {
                h.tx.runtime().execute(&format!("DELETE FROM {} WHERE row = ?1", query::table(p)), &[text(r.id)])?;
                forget_files(h, t.page, p, r.id)?;
                if let Some(is) = &is {
                    fill_later(h, t, id, c.at, r.id, is)?;
                }
            }
            At::Links(_) => links::put(h, c, r.id, r.cells.get(&id), is.as_ref())?,
            At::Fixed(_) | At::Calc => return Err(Error::internal("the server fills in this column")),
        }
        match is {
            Some(is) => r.cells.insert(id, is),
            None => r.cells.remove(&id),
        };
    }
    h.tx.runtime().execute(&format!("UPDATE {} SET {set} WHERE id = ?1", t.name()), &values)?;
    (r.edited_at, r.edited_by) = (now, h.me);
    if let Some(p) = h.tx.get::<PageRow>(&r.id)? {
        let title = r.title(t);
        h.tx.edit(&p.id, |p: &mut PageRow| (p.title, p.edited_by, p.edited_at) = (title, h.me, now))?;
    }
    if words != t.words(&r.cells) || title != r.title(t) {
        index(h, t, r, None)?;
    } else if h.tx.get::<TextRow>(&text_id(r.id))?.is_some() {
        h.tx.edit(&text_id(r.id), |x: &mut TextRow| x.edited_at = now)?;
    }
    Ok(())
}
fn forget_files(h: &Here, page: Id<Page>, pairs: i64, row: Id<Page>) -> Result<()> {
    h.tx.runtime().execute("DELETE FROM folio__file_use WHERE page_id = ?1 AND user = ?2", &[text(page), Value::Text(user_of(pairs, row))]).map(drop)
}
/// Another place in the own order. That of a page in the tree is something else, but in a database there is only one.
pub fn put(h: &Here, t: &Table, r: &mut RowNow, place: String) -> Result<()> {
    folio_core::place(&place)?;
    if r.place != place {
        h.tx.runtime().execute(&format!("UPDATE {} SET place = ?2 WHERE id = ?1", t.name()), &[text(r.id), text(&place)])?;
        if !t.is_home && h.tx.get::<PageRow>(&r.id)?.is_some() {
            h.tx.edit(&r.id, |p: &mut PageRow| p.place = place.clone())?;
        }
        r.place = place;
    }
    Ok(())
}
pub fn set_template(h: &Here, t: &Table, id: Id<Page>, template: bool) -> Result<()> {
    if !template {
        links::not_a_template(h, t, id)?;
    }
    h.tx.runtime().execute(&format!("UPDATE {} SET template = ?2 WHERE id = ?1", t.name()), &[text(id), template.to_value()]).map(drop)
}
/// What is written on its page counts as a change of the row.
pub fn edited(h: &Here, t: &Table, id: Id<Page>, now: i64) -> Result<()> {
    h.tx.runtime().execute(&format!("UPDATE {} SET edited_at = ?2, edited_by = ?3 WHERE id = ?1", t.name()), &[text(id), Value::Integer(now), text(h.me)]).map(drop)
}
/// The row is gone, but not its page.
pub fn remove(h: &Here, t: &Table, id: Id<Page>) -> Result<()> {
    remove_row(h.tx, t.id, t.page, t.number, id)
}
pub fn remove_row(tx: &crate::Tx, database: Id<folio_api::Database>, page: Id<Page>, number: i64, id: Id<Page>) -> Result<()> {
    for (p, side) in links::all_links(tx, database)? {
        tx.runtime().execute(&format!("DELETE FROM {} WHERE {side} = ?1", query::table(p)), &[text(id)])?;
    }
    for p in all_pairs(tx, database)? {
        tx.runtime().execute(&format!("DELETE FROM {} WHERE row = ?1", query::table(p)), &[text(id)])?;
        tx.runtime().execute("DELETE FROM folio__file_use WHERE page_id = ?1 AND user = ?2", &[text(page), Value::Text(user_of(p, id))])?;
    }
    tx.runtime().execute(&format!("DELETE FROM {} WHERE id = ?1", query::table(number)), &[text(id)]).map(drop)
}
/// The numbers of all tables with pairs but those of relations, also those of what can be undone, and of what the next night removes.
pub fn all_pairs(tx: &crate::Tx, database: Id<folio_api::Database>) -> Result<BTreeSet<i64>> {
    let links: BTreeSet<_> = links::all_links(tx, database)?.into_iter().map(|l| l.0).collect();
    let sql = "SELECT pairs FROM folio__column WHERE database_id = ?1 AND pairs IS NOT NULL
               UNION SELECT o.pairs FROM folio__old_column o JOIN folio__column c ON c.id = o.column_id WHERE c.database_id = ?1 AND o.pairs IS NOT NULL
               UNION SELECT pairs FROM folio__spare WHERE database_id = ?1 AND pairs IS NOT NULL";
    let all = tx.runtime().query(sql, &[text(database)])?.into_iter().flatten().map(i64::from_value).collect::<Result<BTreeSet<_>>>()?;
    Ok(all.difference(&links).copied().collect())
}

/// Writes what the search finds of a row: its title and texts, and what is on its page. `on`: if the caller has that already.
pub fn index(h: &Here, t: &Table, r: &RowNow, on: Option<&Blocks>) -> Result<()> {
    let page = h.tx.get::<PageRow>(&r.id)?;
    let written = match (on, &page) {
        (Some(on), _) => on.text(),
        (None, Some(_)) => crate::write::blocks(h, r.id)?.text(),
        _ => String::new(),
    };
    let id = text_id(r.id);
    let hidden = r.trashed_with.is_some() || r.copying || page.is_some_and(|p| p.copying.is_some());
    let new = TextRow { id, home_id: h.home, database_id: t.id, title: r.title(t), edited_at: r.edited_at, hidden };
    let words = t.words(&r.cells) + &written;
    if h.tx.get::<TextRow>(&id)?.is_none() {
        h.tx.insert(&new)?;
        return h.tx.insert(&WordsRow { id, text: words });
    }
    h.tx.edit(&id, |x: &mut TextRow| *x = new)?;
    h.tx.edit(&id, |w: &mut WordsRow| w.text = words).map(drop)
}

/// The page of a row, which is made the first time.
pub fn open(h: &Here, t: &Table, r: &RowNow) -> Result<PageRow> {
    if let Some(p) = h.tx.get::<PageRow>(&r.id)? {
        return if p.home_id == h.home { Ok(p) } else { Err(not_found()) };
    }
    let page = PageRow {
        parent_id: Some(t.page), database_id: Some(t.id), title: r.title(t), place: r.place.clone(), template: r.template, edited_by: r.edited_by, edited_at: r.edited_at,
        ..new_page(r.id, h.home, r.created_by, r.created_at)
    };
    h.tx.insert(&page)?;
    Ok(page)
}

pub fn tell(h: &Here, t: &Table, ids: Vec<Id<Page>>) -> Result<()> {
    if ids.is_empty() {
        return Ok(());
    }
    h.tell(if ids.len() > TOLD { News::Database { id: t.id } } else { News::Rows { database: t.id, ids } })
}

/// The cells for a row of another database: those with the same name and type go along. Also the names of those that do not, or not
/// completely.
pub fn carried(from: &Table, to: &Table, cells: &Cells) -> (Cells, Vec<String>) {
    let (mut all, mut lost, mut taken) = (Cells::new(), vec![], BTreeSet::new());
    let leads_to = |c: &Col| links::side(&c.kind).map(|s| s.0);
    for c in &from.columns {
        let Some(is) = cells.get(&c.id).filter(|_| !matches!(c.at, At::Fixed(_))) else { continue };
        let there = to.columns.iter().find(|o| (o.is_title() && c.is_title() || o.name == c.name && folio_core::cell::same_type(&o.kind, &c.kind) && leads_to(o) == leads_to(c)) && !taken.contains(&o.id));
        let Some(there) = there else {
            lost.push(c.name.clone());
            continue;
        };
        taken.insert(there.id);
        // Choices with the same name.
        let choice = |id: &String| {
            let name = &c.choices.iter().find(|x| x.id.to_string() == *id)?.name;
            there.choices.iter().find(|x| x.name == *name).map(|x| x.id.to_string())
        };
        let new = match is {
            Is::Text(id) if c.has_choices() => choice(id).map(Is::Text),
            Is::Many(ids) if c.has_choices() => Some(ids.iter().filter_map(choice).collect::<BTreeSet<_>>()).filter(|n| !n.is_empty()).map(Is::Many),
            is => Some(is.clone()),
        };
        let whole = match (&new, is) {
            (Some(Is::Many(new)), Is::Many(old)) => new.len() == old.len(),
            (new, _) => new.is_some(),
        };
        if !whole {
            lost.push(c.name.clone());
        }
        all.extend(new.map(|n| (there.id, n)));
    }
    (all, lost)
}

/// Whether files, people and choices in a cell are there. What the cell has already is fine: somebody may have left meanwhile.
pub fn known(h: &Here, c: &Col, is: &Is, had: Option<&Is>) -> Result<()> {
    use folio_api::ColumnKind as K;
    let ids: Vec<&String> = match is {
        Is::Many(ids) => ids.iter().filter(|i| !matches!(had, Some(Is::Many(had)) if had.contains(*i))).collect(),
        Is::Text(id) if c.has_choices() => vec![id],
        _ => return Ok(()),
    };
    if let At::Links(l) = c.at {
        return if links::known(h, l, &ids)? { Ok(()) } else { Err(not_found()) };
    }
    for id in ids {
        let there = match c.kind {
            K::Choice | K::Choices => c.choices.iter().any(|x| x.id.to_string() == *id),
            K::People => h.tx.is_member(id.parse().map_err(Error::internal)?)?,
            K::Files => h.in_space::<FileRow>(id.parse::<Id<Attached>>().map_err(Error::internal)?).is_ok(),
            _ => true,
        };
        if !there {
            return Err(not_found());
        }
    }
    Ok(())
}
