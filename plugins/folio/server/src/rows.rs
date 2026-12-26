//! Rows of a database: lists, groups, saving, trash.
//!
//! Lists and groups are read beside the transaction, so a slow one holds up nobody who writes.
use crate::{Cx, Folio, databases::{row_of, set_title}, here::*, store, table::*, tables::*, trash, write::{block_row, blocks, link, page_text}};
use folio_api::{Block as BlockName, *};
use folio_core::{BLOCKS, block::relink, busy, cell::{self, Is}, day::Today, invalid, limit, not_found, now, query::{self, Sql}, write};
use std::collections::{BTreeMap, BTreeSet};
use twodb_sdk::{Value, prelude::*};

const PAGE: u32 = 200;
/// Rows in one save.
pub const AT_ONCE: usize = 500;

pub fn register(r: &mut Registrar<Folio>) {
    r.sql_function("folio_key", 1, query::sql_key);
    r.sql_function("folio_period", 3, query::sql_period);
    r.method(list);
    r.method(groups);
    r.method(async |cx: Cx, r: SaveRows| run(&cx, move |h| save(h, r)).await);
    r.method(async |cx: Cx, r: TrashRows| run(&cx, move |h| trash::rows(h, r.database, r.ids)).await);
    r.method(async |cx: Cx, r: RestoreRows| run(&cx, move |h| trash::restore_rows(h, r.database, r.ids)).await);
    r.method(async |cx: Cx, r: OpenRow| run(&cx, move |h| open(h, r)).await);
}

/// All members sorted by name, if one of these columns has people. Their names are not in the file of the workspace.
async fn people(cx: &Cx, database: Id<Database>, columns: Vec<Id<Column>>) -> Result<String> {
    if columns.is_empty() {
        return Ok(String::new());
    }
    let home = home_of(space(cx)?);
    let there = move |t: &Table| columns.iter().any(|c| t.column(*c).is_ok_and(|c| matches!(c.kind, ColumnKind::People | ColumnKind::CreatedBy | ColumnKind::EditedBy)));
    if !cx.read(move |q| Table::in_space(q, home, database).map(|t| there(&t))).await? {
        return Ok(String::new());
    }
    run(cx, |h| {
        let mut all: Vec<_> = h.tx.members()?.into_iter().map(|m| (folio_core::text::key(&m.name), m.user)).collect();
        all.sort();
        Ok(all.into_iter().map(|m| m.1.to_string()).collect())
    })
    .await
}

async fn list(cx: Cx, r: ListRows) -> Result<RowPage> {
    has_table(&cx, r.database).await?;
    let (home, me, today) = (home_of(space(&cx)?), cx.user()?, Today::new(&r.today)?);
    let people = people(&cx, r.database, r.sort.iter().map(|s| s.column).collect()).await?;
    cx.read(move |q| {
        let t = Table::in_space(q, home, r.database)?;
        let columns = t.query(&people);
        let mut sql = Sql::new(&columns, today, me);
        let mut conditions = if r.trashed {
            // Those that were deleted themselves, so they can come back alone.
            vec!["r.trashed_with = r.id".to_string(), "NOT EXISTS(SELECT 1 FROM folio__gone g WHERE g.id = r.id)".into()]
        } else {
            vec![SHOWN.to_string()]
        };
        if let Some(f) = &r.filter {
            conditions.push(sql.filter(f)?);
        }
        if let Some((g, value)) = &r.group {
            conditions.push(sql.in_group(g, value.as_ref())?);
        }
        if let Some(typed) = r.typed.as_deref().filter(|t| !t.trim().is_empty()) {
            conditions.push(sql.typed(typed)?);
        }
        let mut keys = sql.keys(&r.sort)?;
        if r.trashed && r.sort.is_empty() {
            keys.newest_deleted_first();
        }
        let count = r.count.clamp(1, PAGE);
        let statement = sql.page(t.number, &conditions, &keys, r.after.as_deref(), count + 1)?;
        let mut found = q.query(&statement, &sql.values)?;
        let more = found.len() > count as usize;
        found.truncate(count as usize);
        let next = found.last().filter(|_| more).map(|l| query::cursor(&l[1..])).transpose()?;
        let ids = found.into_iter().map(|r| Values::of(r).next()).collect::<Result<Vec<_>>>()?;
        let rows = t.rows(q, &ids)?;
        Ok(RowPage { titles: t.file_names(q, &rows)?, rows: rows.iter().map(RowNow::info).collect(), next })
    })
    .await
}

async fn groups(cx: Cx, r: GroupRows) -> Result<Vec<RowGroup>> {
    has_table(&cx, r.database).await?;
    let (home, me, today) = (home_of(space(&cx)?), cx.user()?, Today::new(&r.today)?);
    let people = people(&cx, r.database, r.group.iter().map(|g| g.column).collect()).await?;
    cx.read(move |q| {
        let t = Table::in_space(q, home, r.database)?;
        let columns = t.query(&people);
        let mut sql = Sql::new(&columns, today, me);
        let mut conditions = vec![SHOWN.to_string()];
        if let Some(f) = &r.filter {
            conditions.push(sql.filter(f)?);
        }
        let totals: Vec<_> = r.totals.into_iter().filter(|t| t.total.is_some()).collect();
        if totals.iter().map(|t| t.column).collect::<BTreeSet<_>>().len() != totals.len() {
            return Err(invalid("There is one total for each column."));
        }
        let grouped = r.group.as_ref().map(|g| sql.column(g.column)).transpose()?;
        let title = columns.first().ok_or_else(not_found)?;
        let mut statements = sql.groups(t.number, &conditions, r.group.as_ref(), &totals)?.into_iter();
        let kinds: Vec<_> = totals.iter().map(|s| sql.column(s.column).map(|c| (c.id, c, s.total.as_deref().unwrap_or_default()))).collect::<Result<_>>()?;
        // The values of a group to look it up, as they are in the database.
        let mut all: Vec<(Value, Option<Cell>, RowGroup)> = vec![];
        for row in q.query(&statements.next().ok_or_else(|| Error::internal("no statement"))?, &sql.values)? {
            let mut v = row.into_iter();
            let (Some(key), Some(text), Some(Value::Integer(rows))) = (v.next(), v.next(), v.next()) else { return Err(Error::internal("a group has too few values")) };
            let value = query::group_value(&grouped.unwrap_or(title).kind, key.clone(), text)?;
            let mut totals = BTreeMap::new();
            for ((id, c, how), v) in kinds.iter().zip(v) {
                totals.extend(query::total(&c.kind, how, v)?.map(|v| (*id, v)));
            }
            all.push((key, value.clone(), RowGroup { value, rows: rows as u64, totals }));
        }
        if all.len() > query::GROUPS {
            return Err(limit(format!("These are more than {} groups. Choose another column, or a longer time.", query::GROUPS)));
        }
        // Different people in a column with several are counted apart, in the order of the totals.
        let apart = kinds.iter().filter(|(_, c, how)| *how == "unique" && matches!(c.at, query::At::Pairs(_)));
        for ((id, ..), statement) in apart.zip(statements) {
            for row in q.query(&statement, &sql.values)? {
                if let [key, _, Value::Integer(n)] = &row[..] && let Some(g) = all.iter_mut().find(|g| g.0 == *key) {
                    g.2.totals.insert(*id, Cell::Number(*n as f64));
                }
            }
        }
        let Some(c) = grouped else { return Ok(all.into_iter().map(|g| g.2).collect()) };
        let hide = r.group.as_ref().is_some_and(|g| g.hide_empty);
        let empty = |value: Option<Cell>| {
            let totals = kinds.iter().filter(|(_, _, how)| matches!(*how, "count" | "filled" | "empty" | "unique")).map(|(id, ..)| (*id, Cell::Number(0.0)));
            RowGroup { value, rows: 0, totals: totals.collect() }
        };
        let sorted = query::sort_groups(c, hide, all.into_iter().map(|(_, value, g)| (value, Some(g))).collect());
        Ok(sorted.into_iter().map(|(value, g)| g.unwrap_or_else(|| empty(value))).collect())
    })
    .await
}

/// Says in which cell the wrong value is.
fn at(e: Error, column: Id<Column>, row: Id<Page>) -> Error {
    Error { data: Some(serde_json::json!({ "column": column, "row": row })), ..e }
}
/// A cell from a request, checked.
fn wanted(h: &Here, t: &Table, row: Id<Page>, column: Id<Column>, cell: Option<&Cell>, had: Option<&Is>) -> Result<Option<Is>> {
    let c = t.column(column)?;
    if cell::filled_in(&c.kind).is_some() {
        return Err(at(invalid("The server fills in this column."), column, row));
    }
    let is = cell.map(|v| cell::read(&c.kind, v)).transpose().map_err(|e| at(e, column, row))?.flatten();
    if let Some(is) = &is {
        store::known(h, c, is, had).map_err(|e| at(e, column, row))?;
    }
    Ok(is)
}

/// All or none.
fn save(h: &Here, r: SaveRows) -> Result<SavedRows> {
    let t = h.own_table(r.database)?;
    Today::new(&r.today)?;
    if r.add.len() + r.edit.len() > AT_ONCE {
        return Err(limit(format!("Save at most {AT_ONCE} rows at once.")));
    }
    let named: BTreeSet<_> = r.add.iter().map(|a| a.id).chain(r.edit.iter().map(|e| e.id)).collect();
    if named.len() != r.add.len() + r.edit.len() {
        return Err(invalid("A row is in here twice."));
    }
    let q = h.tx.runtime();
    let ids: Vec<_> = r.edit.iter().map(|e| e.id).collect();
    let mut rows: BTreeMap<_, _> = t.rows(&q, &ids)?.into_iter().map(|r| (r.id, r)).collect();
    if !ids.iter().all(|i| rows.contains_key(i)) {
        return Err(not_found());
    }
    if rows.values().any(|r| r.copying) {
        return Err(busy());
    }
    // Somebody deleted one of them.
    let mut conflict = rows.values().any(|r| r.trashed_with.is_some());
    let mut edits = vec![];
    for e in r.edit {
        let row = &rows[&e.id];
        let mut cells = vec![];
        for (column, edit) in e.cells {
            let now = row.cells.get(&column);
            let to = wanted(h, &t, e.id, column, edit.to.as_ref(), now)?;
            // Sent again, or somebody else had the same idea.
            if to.as_ref() == now {
                continue;
            }
            // What the user saw may be something that cannot be here any more, e.g. after another type.
            let seen = edit.from.map(|f| cell::read(&t.column(column)?.kind, &f)).transpose();
            conflict |= seen.map_or(true, |s| s.flatten().as_ref() != now);
            cells.push((column, to));
        }
        edits.push((e.id, e.place, cells));
    }
    if conflict {
        return Ok(SavedRows::Conflict { now: ids.iter().map(|i| &rows[i]).filter(|r| r.trashed_with.is_none()).map(RowNow::info).collect() });
    }

    let (at, mut changed, mut tree, mut copied) = (now(), vec![], false, 0);
    // Those that are there already were sent before, and the reply was lost.
    let before: BTreeSet<_> = t.rows(&q, &r.add.iter().map(|a| a.id).collect::<Vec<_>>())?.into_iter().map(|r| r.id).collect();
    let new: Vec<_> = r.add.iter().filter(|a| !before.contains(&a.id)).collect();
    store::room(h, &t, new.len())?;
    for a in new {
        if h.taken(a.id)? {
            return Err(not_found());
        }
        folio_core::place(&a.place)?;
        let (mut cells, mut source) = (Cells::new(), None);
        if let Some(from) = a.from {
            let (other, row) = h.row(from)?;
            h.own_table(other.id)?;
            if row.trashed_with.is_some() {
                return Err(not_found());
            }
            if row.copying {
                return Err(busy());
            }
            cells = if other.id == t.id { row.cells.clone() } else { store::carried(&other, &t, &row.cells).0 };
            cells.retain(|c, _| t.column(*c).is_ok_and(|c| cell::filled_in(&c.kind).is_none()));
            source = Some(row);
        }
        for (column, value) in &a.cells {
            match wanted(h, &t, a.id, *column, Some(value), None)? {
                Some(is) => cells.insert(*column, is),
                None => cells.remove(column),
            };
        }
        let title = match cells.get(&t.title()?.id) { Some(Is::Text(t)) => t.clone(), _ => String::new() };
        let page = PageRow { title, place: a.place.clone(), template: a.template, parent_id: (!t.is_home).then_some(t.page), database_id: Some(t.id), ..new_page(a.id, h.home, h.me, at) };
        let mut row = RowNow { cells, icon: None, ..row_of(&t, &page)? };
        store::insert(h, &t, &row)?;
        let text = source.as_ref().filter(|s| s.text || s.icon.as_ref().is_some_and(|i| !i.is_empty()));
        // In "All pages" each row is a page. It is at the top of the tree, after all others.
        if t.is_home || text.is_some() {
            let icon = source.as_ref().and_then(|s| s.icon.clone()).unwrap_or_default();
            let place = if t.is_home { h.end_of_top()? } else { page.place.clone() };
            h.tx.insert(&PageRow { icon: icon.clone(), place, ..page })?;
            row.icon = Some(icon);
            tree |= t.is_home;
        }
        if let Some(s) = text.filter(|s| s.text) {
            copied += copy_text(h, s.id, a.id, at)?;
            if copied > BLOCKS {
                return Err(limit(format!("At most {BLOCKS} blocks are copied into new rows at once. Add fewer rows.")));
            }
        }
        store::index(h, &t, &row, None)?;
        changed.push(a.id);
    }
    for (id, place, cells) in edits {
        let row = rows.get_mut(&id).ok_or_else(not_found)?;
        let moved = place.as_ref().is_some_and(|p| *p != row.place);
        if let Some(place) = place {
            store::put(h, &t, row, place)?;
        }
        tree |= t.is_home && cells.iter().any(|c| t.title().is_ok_and(|t| t.id == c.0));
        if !cells.is_empty() {
            store::change(h, &t, row, cells, at)?;
        }
        if moved || row.edited_at == at {
            changed.push(id);
        }
    }
    store::tell(h, &t, changed)?;
    if tree {
        h.tell(News::Tree)?;
    }
    let ids: Vec<_> = r.add.iter().map(|a| a.id).chain(ids).collect();
    Ok(SavedRows::Saved { rows: t.rows(&q, &ids)?.iter().filter(|r| r.trashed_with.is_none()).map(RowNow::info).collect() })
}

/// The text of a template, or of another row. Both use the same files. Gives the number of blocks.
fn copy_text(h: &Here, from: Id<Page>, to: Id<Page>, at: i64) -> Result<usize> {
    let on = blocks(h, from)?;
    let sorted = on.sorted();
    let places = folio_core::places_of_copy(&sorted.iter().map(|b| &*b.place).collect::<Vec<_>>());
    // Links to itself go to the copy.
    let copies = folio_core::block::Copies { pages: [(from, to)].into(), ..Default::default() };
    for (b, place) in sorted.into_iter().zip(places) {
        let id: Id<BlockName> = Id::derived("folio.copy.block", &format!("{to}/{}", b.id));
        let mut new = write::Block { id, place, version: 1, edited_by: h.me, edited_at: at, ..b.clone() };
        relink(&new.kind, &mut new.content, &copies);
        let links = new.links();
        h.tx.insert(&block_row(new, to))?;
        link(h, to, id, &Default::default(), &links)?;
    }
    h.tx.edit(&to, |p: &mut PageRow| (p.last_version, p.writers) = (1, Json(vec![h.me])))?;
    Ok(on.len())
}

fn open(h: &Here, r: OpenRow) -> Result<OpenedRow> {
    let t = h.own_table(r.database)?;
    Today::new(&r.today)?;
    let row = t.row(&h.tx.runtime(), r.id)?.ok_or_else(not_found)?;
    if row.trashed_with.is_some() {
        return Err(not_found());
    }
    let page = store::open(h, &t, &row)?;
    let text = page_text(h, page)?;
    let row = text.row.clone().ok_or_else(not_found)?;
    Ok(OpenedRow { row, text })
}

/// The title of a row that is a page, for [`change`](crate::pages).
pub fn rename(h: &Here, id: Id<Page>, title: &str, at: i64) -> Result<()> {
    let (t, mut row) = h.row(id)?;
    let mut cells = Cells::new();
    set_title(&mut cells, &t, title)?;
    let title = t.title()?.id;
    store::change(h, &t, &mut row, vec![(title, cells.remove(&title))], at)
}
