//! Databases and their views.
use crate::{Cx, Folio, calc, here::*, links, store, table::*, tables::*};
use folio_api::*;
use folio_core::{
    DAY,
    block::FillIn,
    cell::{self, Is},
    invalid, limit, not_found, now,
    query::At,
    view,
};
use std::collections::{BTreeMap, BTreeSet};
use twodb_sdk::{ColumnValue, prelude::*};

const VIEWS: usize = 100;
/// So many templates are listed.
const TEMPLATES: usize = 200;

pub fn register(r: &mut Registrar<Folio>) {
    r.method(async |cx: Cx, r: CreateDatabase| run(&cx, move |h| create(h, r)).await);
    r.method(async |cx: Cx, r: ConvertDatabase| run(&cx, move |h| convert(h, r)).await);
    // Counting the rows of a large one takes a moment, so nobody who writes waits for that.
    r.method(async |cx: Cx, r: GetDatabase| {
        has_table(&cx, r.id).await?;
        let home = home_of(space(&cx)?);
        cx.read(move |q| get(q, home, r.id)).await
    });
    r.method(async |cx: Cx, r: ChangeDatabase| run(&cx, move |h| change(h, r)).await);
    r.method(async |cx: Cx, r: SaveView| run(&cx, move |h| save_view(h, r)).await);
    r.method(async |cx: Cx, r: DeleteView| run(&cx, move |h| delete_view(h, r.id)).await);
}

pub fn get(q: &impl Reads, home: Id<HomeRow>, id: Id<Database>) -> Result<DatabaseInfo> {
    let t = Table::in_space(q, home, id)?;
    let page =
        q.read(&format!("SELECT {} FROM folio__page WHERE id = ?1", crate::pages::LISTED), &[text(t.page)])?.pop().ok_or_else(not_found)?;
    let mut columns = t.query(q, home, "")?;
    let views = shown_views(q, &t, &mut columns)?;
    let sql = format!(
        "SELECT r.id FROM {} r WHERE r.template = 1 AND r.trashed_at IS NULL AND r.copying = 0 ORDER BY r.place, r.id LIMIT {TEMPLATES}",
        t.name()
    );
    let ids = q.read(&sql, &[])?.into_iter().map(|r| Values::of(r).next()).collect::<Result<Vec<_>>>()?;
    let templates = t.rows(q, &ids)?.iter().map(|r| r.page(&t)).collect();
    Ok(DatabaseInfo {
        id,
        page: crate::pages::listed(page)?,
        sql_name: t.sql_name.clone(),
        columns: t.infos(q, home)?,
        deleted: t.deleted.iter().map(Col::info).collect(),
        views,
        templates,
        rows: t.count(q)? as u64,
    })
}

/// The views without what is gone.
pub fn shown_views(q: &impl Reads, t: &Table, columns: &mut [folio_core::query::Column]) -> Result<Vec<ViewInfo>> {
    let views = t.views(q)?;
    for v in &views {
        calc::name_rows(q, columns, v.filter.as_ref())?;
    }
    Ok(views.into_iter().map(|v| view::shown(v, columns)).collect())
}

/// Names of databases for own SQL are unique in a space.
pub fn free_sql_name(h: &Here, name: &str) -> Result<String> {
    Ok(sql_name(name, "database", &taken(h, None)?))
}
/// The names of all databases of the space, also of those in the trash.
fn taken(h: &Here, but: Option<Id<Database>>) -> Result<BTreeSet<String>> {
    let sql = "SELECT d.sql_name FROM folio__database d JOIN folio__page p ON p.id = d.page_id WHERE p.home_id = ?1 AND d.id IS NOT ?2";
    h.tx.runtime().query(sql, &[text(h.home), but.to_value()])?.into_iter().map(|r| Values::of(r).next()).collect()
}
fn change(h: &Here, r: ChangeDatabase) -> Result<()> {
    let t = h.own_table(r.id)?;
    if t.is_home {
        return Err(fixed());
    }
    check_sql_name(&r.sql_name)?;
    if taken(h, Some(t.id))?.contains(&r.sql_name) {
        return Err(invalid("Another database has this name in SQL already."));
    }
    if t.sql_name == r.sql_name {
        return Ok(());
    }
    h.tx.edit(&t.id, |d: &mut DatabaseRow| d.sql_name = r.sql_name)?;
    h.tell(News::Database { id: t.id })
}
/// A new database has no title yet, and that is saved while it is typed. So its name in SQL follows for a day, unless somebody has set it
/// or a query on a page uses it.
pub fn follow_title(h: &Here, d: &DatabaseRow, old: &PageRow, title: &str) -> Result<()> {
    if old.title == title || now() - old.created_at > DAY {
        return Ok(());
    }
    let taken = taken(h, Some(d.id))?;
    if d.sql_name != sql_name(&old.title, "database", &taken) {
        return Ok(());
    }
    let used = "SELECT 1 FROM folio__block b JOIN folio__page p ON p.id = b.page_id WHERE p.home_id = ?1 AND b.kind = 'sql' AND instr(lower(b.content), ?2) LIMIT 1";
    if !h.tx.runtime().query(used, &[text(h.home), text(&d.sql_name)])?.is_empty() {
        return Ok(());
    }
    let new = sql_name(title, "database", &taken);
    h.tx.edit(&d.id, |d: &mut DatabaseRow| d.sql_name = new).map(drop)
}

fn create(h: &Here, r: CreateDatabase) -> Result<DatabaseInfo> {
    let (title, icon) = (folio_core::title(&r.page.title)?, folio_core::icon(&r.page.icon)?);
    folio_core::place(&r.page.place)?;
    let q = h.tx.runtime();
    // Sent again, because the reply was lost.
    if let Some(d) = h.tx.get::<DatabaseRow>(&r.id)? {
        return if d.page_id == r.page.id { get(&q, h.home, r.id) } else { Err(not_found()) };
    }
    if h.taken(r.page.id)? {
        return Err(not_found());
    }
    // So whoever knows the page knows the database.
    if r.id.to_bytes() != r.page.id.to_bytes() {
        return Err(invalid("A database has the same id as its page."));
    }
    h.open()?;
    h.under_for_database(r.page.parent)?;
    let page = PageRow {
        parent_id: r.page.parent,
        kind: "database".into(),
        title,
        icon,
        place: r.page.place,
        ..new_page(r.page.id, h.home, h.me, now())
    };
    h.tx.insert(&page)?;
    h.tx.insert(&DatabaseRow { id: r.id, page_id: page.id, number: None, sql_name: free_sql_name(h, &page.title)?, next_column: 1 })?;
    crate::table::create(h, r.id)?;
    first_view(h, r.id)?;
    insert_text(h.tx, &page, r.id, String::new())?;
    let calculated: Vec<_> = r.columns.iter().filter(|c| cell::is_calculated(&c.settings)).map(|c| c.id).collect();
    for c in r.columns {
        crate::columns::insert(h, &h.table(r.id)?, c)?;
    }
    // Now that all are there: they may use each other.
    calculated.into_iter().try_for_each(|c| calc::check(h, r.id, c))?;
    h.tell(News::Tree)?;
    get(&q, h.home, r.id)
}

fn convert(h: &Here, r: ConvertDatabase) -> Result<DatabaseInfo> {
    let page = h.own_page(r.id)?;
    // The caller may not have received the reply. The same first-row id makes that retry safe.
    if page.kind == "database" {
        let database = Id::from_bytes(page.id.to_bytes());
        if h.tx.get::<PageRow>(&r.first_row)?.is_some_and(|row| row.parent_id == Some(page.id) && row.database_id == Some(database)) {
            return get(&h.tx.runtime(), h.home, database);
        }
    }
    if page.kind != "page" || page.database_id != Some(all_pages(h.space)) {
        return Err(invalid("Only an ordinary page that is not a row of a database can be converted."));
    }
    if r.first_row == page.id || h.taken(r.first_row)? {
        return Err(not_found());
    }
    let database = Id::from_bytes(page.id.to_bytes());
    if h.tx.get::<DatabaseRow>(&database)?.is_some() {
        return Err(not_found());
    }
    h.under_for_database(page.parent_id)?;
    let (home, mut row) = h.row(page.id)?;
    // Every property of "All pages" that can be copied safely gets a matching column here. Relation and calculated properties stay in
    // "All pages": copying those would change their meaning or other databases.
    let mut added = r.columns.clone();
    let mut names = BTreeSet::new();
    names.insert("Name".to_string());
    for c in &r.columns {
        if h.tx.get::<ColumnRow>(&c.id)?.is_some() || h.taken(Id::from_bytes(c.id.to_bytes()))? {
            return Err(not_found());
        }
        if let ColumnKind::Relation { database: to, other, .. } = &c.settings {
            h.own_table(*to)?;
            if h.tx.get::<ColumnRow>(other)?.is_some() || h.taken(Id::from_bytes(other.to_bytes()))? {
                return Err(not_found());
            }
        }
        names.insert(cell::name(&c.name)?);
    }
    let places = folio_core::order::spread(home.columns.len() + 1);
    let mut places = places.into_iter();
    places.next();
    for c in &home.columns {
        if c.is_title() || matches!(c.at, At::Fixed(_) | At::Calc) {
            continue;
        }
        let Some(new) = carried_column(database, c) else { continue };
        let name = unique_name(&c.name, &mut names);
        added.push(NewColumn { name, place: places.next().unwrap_or_else(|| "a0".into()), ..new });
    }
    h.tx.insert(&DatabaseRow { id: database, page_id: page.id, number: None, sql_name: free_sql_name(h, &page.title)?, next_column: 1 })?;
    crate::table::create(h, database)?;
    let calculated: Vec<_> = added.iter().filter(|c| cell::is_calculated(&c.settings)).map(|c| c.id).collect();
    for c in added {
        crate::columns::insert(h, &h.any_table(database)?, c)?;
    }
    // Now that all columns exist: their cells can be carried over.
    let t = h.any_table(database)?;
    let mut cells = carried_cells(h, &home, &t, &row.cells)?;
    set_title(&mut cells, &t, &page.title)?;
    row.id = r.first_row;
    row.parent = Some(page.id);
    row.cells = cells;
    store::room(h, &t, 1)?;
    let moved = PageRow {
        id: r.first_row,
        parent_id: Some(page.id),
        database_id: Some(database),
        title: row.title(&t),
        icon: page.icon.clone(),
        place: row.place.clone(),
        template: row.template,
        copying: page.copying,
        copy_from: page.copy_from,
        created_by: row.created_by,
        created_at: row.created_at,
        edited_by: row.edited_by,
        edited_at: row.edited_at,
        last_version: page.last_version,
        writers: page.writers.clone(),
        trashed_at: page.trashed_at,
        trashed_with: page.trashed_with,
        ..new_page(r.first_row, h.home, h.me, now())
    };
    h.tx.insert(&moved)?;
    store::insert(h, &t, &row)?;
    // The content keeps its block, version and attachment ids. Only its owning page changes. Uses by cells stay with the database page.
    for table in ["folio__block", "folio__file", "folio__version"] {
        h.tx.runtime().execute(&format!("UPDATE {table} SET page_id = ?2 WHERE page_id = ?1"), &[text(page.id), text(moved.id)])?;
    }
    h.tx.runtime()
        .execute("UPDATE folio__file_use SET page_id = ?2 WHERE page_id = ?1 AND instr(user, '/') = 0", &[text(page.id), text(moved.id)])?;
    h.tx.runtime().execute("UPDATE folio__page_link SET from_page = ?2 WHERE from_page = ?1", &[text(page.id), text(moved.id)])?;
    store::index(h, &t, &row, None)?;
    h.tx.edit(&page.id, |p: &mut PageRow| {
        p.kind = "database".into();
        p.database_id = None;
        p.last_version = 0;
        p.writers = Json(vec![]);
    })?;
    store::remove(h, &home, page.id)?;
    h.tx.edit(&text_id(page.id), |t: &mut TextRow| (t.database_id, t.title) = (database, page.title.clone()))?;
    h.tx.edit(&text_id(page.id), |w: &mut WordsRow| w.text = String::new())?;
    first_view(h, database)?;
    // Now that all columns exist, formulas and rollups may use each other.
    calculated.into_iter().try_for_each(|c| calc::check(h, database, c))?;
    h.tell(News::Tree)?;
    h.tell(News::Database { id: database })?;
    get(&h.tx.runtime(), h.home, database)
}

/// A property of "All pages" and its counterpart in the converted database.
fn carried_column(database: Id<Database>, c: &Col) -> Option<NewColumn> {
    if matches!(c.at, At::Fixed(_) | At::Calc | At::Links(_)) {
        return None;
    }
    let id = Id::derived("folio.convert.column", &format!("{database}/{}", c.id));
    Some(NewColumn { id, name: c.name.clone(), settings: c.kind.clone(), place: c.place.clone() })
}

/// The old column ids in the cells are replaced by those of their counterparts.
fn carried_cells(h: &Here, home: &Table, to: &Table, cells: &Cells) -> Result<Cells> {
    let mut out = Cells::new();
    for c in &home.columns {
        if c.is_title() || matches!(c.at, At::Fixed(_) | At::Calc) {
            continue;
        }
        let Some(wanted) = carried_column(to.id, c) else { continue };
        let target = to.column(wanted.id)?;
        let Some(is) = cells.get(&c.id) else { continue };
        if c.has_choices() {
            let list = target.list.ok_or_else(|| Error::internal("a choice has no list"))?;
            let choices: Vec<_> = c
                .choices
                .iter()
                .map(|choice| ChoiceInfo { id: crate::table::choice_id(target.id, list, &choice.name), ..choice.clone() })
                .collect();
            crate::table::insert_choices(h, target.id, list, &choices)?;
        }
        let value = match is {
            Is::Text(value) if c.has_choices() => {
                let name = c
                    .choices
                    .iter()
                    .find(|choice| choice.id.to_string() == *value)
                    .map(|choice| choice.name.clone())
                    .ok_or_else(not_found)?;
                Is::Text(crate::table::choice_id(target.id, target.list.unwrap(), &name).to_string())
            }
            Is::Many(values) if c.has_choices() => {
                let mut mapped = BTreeSet::new();
                for value in values {
                    let name = c
                        .choices
                        .iter()
                        .find(|choice| choice.id.to_string() == *value)
                        .map(|choice| choice.name.clone())
                        .ok_or_else(not_found)?;
                    mapped.insert(crate::table::choice_id(target.id, target.list.unwrap(), &name).to_string());
                }
                Is::Many(mapped)
            }
            value => value.clone(),
        };
        out.insert(target.id, value);
    }
    Ok(out)
}

fn unique_name(name: &str, taken: &mut BTreeSet<String>) -> String {
    if taken.insert(name.into()) {
        return name.into();
    }
    for n in 2.. {
        let suffix = format!(" ({n})");
        let base: String = name.chars().take(200usize.saturating_sub(suffix.chars().count())).collect();
        if taken.insert(format!("{base}{suffix}")) {
            return format!("{base}{suffix}");
        }
    }
    unreachable!()
}

fn save_view(h: &Here, r: SaveView) -> Result<()> {
    let t = h.own_table(r.database)?;
    let mut columns = t.query(&h.tx.runtime(), h.home, "")?;
    calc::name_rows(&h.tx.runtime(), &mut columns, r.view.filter.as_ref())?;
    let view = view::check(r.view, &columns)?;
    let settings = json(&view)?;
    match h.tx.get::<ViewRow>(&view.id)? {
        Some(old) if old.database_id != t.id => return Err(not_found()),
        Some(old) if old.settings == settings => return Ok(()),
        Some(_) => h.tx.edit(&view.id, |v: &mut ViewRow| v.settings = settings).map(drop)?,
        None => {
            if h.tx.count(ViewRow::query().filter(ViewRow::DATABASE_ID.eq(t.id)))? >= VIEWS as u64 {
                return Err(limit(format!("A database has at most {VIEWS} views.")));
            }
            h.tx.insert(&ViewRow { id: view.id, database_id: t.id, settings })?;
        }
    }
    h.tell(News::Database { id: t.id })
}
fn delete_view(h: &Here, id: Id<View>) -> Result<()> {
    let v = h.in_space::<ViewRow>(id)?;
    h.own_table(v.database_id)?;
    if h.tx.count(ViewRow::query().filter(ViewRow::DATABASE_ID.eq(v.database_id)))? == 1 {
        return Err(invalid("A database needs at least one view."));
    }
    h.tx.delete::<ViewRow>(&id)?;
    h.tell(News::Database { id: v.database_id })
}

/// What a copy knows about the pages that it copies.
pub struct Copied<'a> {
    /// The id of the copy of a page or row, no matter whether there is one.
    pub id: &'a dyn Fn(Id<Page>) -> Id<Page>,
    /// Whether this page is made by the copy.
    pub made: &'a dyn Fn(Id<Page>) -> Result<bool>,
}
impl Copied<'_> {
    /// The copy of a database, if it is copied too.
    fn database(&self, h: &Here, id: Id<Database>) -> Result<Option<Id<Database>>> {
        let Some(d) = h.tx.get::<DatabaseRow>(&id)? else { return Ok(None) };
        Ok((self.made)((self.id)(d.page_id))?.then(|| Id::from_bytes((self.id)(Id::from_bytes(id.to_bytes())).to_bytes())))
    }
    /// Where the copy of a row is linked: with the copies of rows and pages if there are any, else with the same.
    pub fn links(&self, h: &Here, to: Id<Database>, ids: &BTreeSet<String>) -> Result<BTreeSet<String>> {
        let whole = self.database(h, to)?.is_some();
        let mut all = BTreeSet::new();
        for i in ids {
            let new = (self.id)(i.parse().map_err(Error::internal)?);
            all.insert(if whole || to == all_pages(h.space) && (self.made)(new)? { new.to_string() } else { i.clone() });
        }
        Ok(all)
    }
}

/// The structure and templates of a copied database, without its rows. Those come with [`copy_rows`].
pub fn copy_structure(h: &Here, from: &Table, id: Id<Database>, page: &PageRow, copied: &Copied) -> Result<()> {
    h.tx.insert(&DatabaseRow { id, page_id: page.id, number: None, sql_name: free_sql_name(h, &page.title)?, next_column: 1 })?;
    crate::table::create(h, id)?;
    let new = h.any_table(id)?;
    let places = folio_core::places_of_copy(&from.columns.iter().filter(|c| !c.is_title()).map(|c| &*c.place).collect::<Vec<_>>());
    let mut places = places.into_iter();
    for c in &from.columns {
        let column = copied_column(from.id, id, c.id);
        if c.is_title() {
            let (name, sql_name) = (c.name.clone(), c.sql_name.clone());
            h.tx.edit(&column, |r: &mut ColumnRow| (r.name, r.sql_name) = (name, sql_name))?;
            continue;
        }
        let place = places.next().unwrap_or_default();
        let kind = match &c.kind {
            ColumnKind::Relation { database, other, one } => {
                let (database, other) = match copied.database(h, *database)? {
                    Some(to) => (to, copied_column(*database, to, *other)),
                    None => (*database, Id::derived("folio.copy.other", &column.to_string())),
                };
                ColumnKind::Relation { database, other, one: *one }
            }
            ColumnKind::Rollup { relation, column, how } => {
                let there = from.columns.iter().find(|c| c.id == *relation).and_then(|c| links::side(&c.kind)).map(|s| s.0);
                let to = there.map(|d| copied.database(h, d)).transpose()?.flatten();
                let column = if let (Some(d), Some(to)) = (there, to) { copied_column(d, to, *column) } else { *column };
                ColumnKind::Rollup { relation: copied_column(from.id, id, *relation), column, how: how.clone() }
            }
            ColumnKind::Formula { text } => {
                ColumnKind::Formula { text: folio_core::formula::with_columns(text, &|c| copied_column(from.id, id, c)) }
            }
            kind => kind.clone(),
        };
        let (number, pairs) = match links::side(&kind) {
            None => number_and_pairs(make_place(h, id, new.number, &kind)?),
            Some((database, other)) => {
                next_column(h, id)?;
                let there = h.tx.get::<ColumnRow>(&other)?;
                let pairs = match there {
                    // Its other side was copied before.
                    Some(o) => o.pairs,
                    None if database == id || copied.database(h, links::side(&c.kind).map_or(database, |s| s.0))?.is_some() => {
                        Some(links::new_pairs(h)?)
                    }
                    None => match links::make(h, &new, column, &c.name, &kind) {
                        Ok(pairs) => Some(pairs),
                        // The other database is in the trash, or has no room for one more column. Then the copy has no such relation.
                        Err(e) if e.code == "internal" => return Err(e),
                        Err(_) => continue,
                    },
                };
                (None, pairs)
            }
        };
        let list = c.list.map(|_| next_column(h, id)).transpose()?;
        // The other side of one of its relations with itself may have the name.
        let sql_name =
            if links::side(&kind).is_some() { sql_name(&c.sql_name, "column", &h.any_table(id)?.sql_names()) } else { c.sql_name.clone() };
        h.tx.insert(&ColumnRow {
            id: column,
            database_id: id,
            name: c.name.clone(),
            sql_name,
            number,
            pairs,
            list,
            settings: json(&kind)?,
            place,
            deleted_at: None,
        })?;
        if let Some(list) = list {
            let places = folio_core::places_of_copy(&c.choices.iter().map(|x| &*x.place).collect::<Vec<_>>());
            let choices: Vec<_> =
                c.choices.iter().zip(places).map(|(x, place)| ChoiceInfo { id: copied_choice(id, x.id), place, ..x.clone() }).collect();
            insert_choices(h, column, list, &choices)?;
        }
    }
    let mut columns = from.query(&h.tx.runtime(), h.home, "")?;
    // What does not fit is not copied, as nobody can bring it back there.
    let views = shown_views(&h.tx.runtime(), from, &mut columns)?;
    let leads: BTreeMap<_, _> = from.columns.iter().filter_map(|c| links::side(&c.kind).map(|s| (c.id, s.0))).collect();
    let places = folio_core::places_of_copy(&views.iter().map(|v| &*v.place).collect::<Vec<_>>());
    let known: BTreeSet<_> = from.columns.iter().flat_map(|c| &c.choices).map(|c| c.id.to_string()).collect();
    for (v, place) in views.into_iter().zip(places) {
        let mut other = BTreeMap::new();
        if let Some(f) = &v.filter {
            let mut named = BTreeMap::new();
            calc::rows_in(f, &mut named);
            for (c, ids) in named {
                let Some(to) = leads.get(&c) else { continue };
                for i in ids.into_iter().filter(|i| i.parse::<Id<Page>>().is_ok()) {
                    let new = copied.links(h, *to, &[i.clone()].into())?.pop_first();
                    other.extend(new.map(|n| (i, n)));
                }
            }
        }
        let choice =
            |c: &str| if known.contains(c) { c.parse().map(|c| copied_choice(id, c).to_string()).ok() } else { other.get(c).cloned() };
        let mut v = view::copied(v, &|c| copied_column(from.id, id, c), &choice);
        (v.id, v.place) = (copied_view(id, v.id), place);
        h.tx.insert(&ViewRow { id: v.id, database_id: id, settings: json(&v)? })?;
    }
    Ok(())
}
fn copied_column(from: Id<Database>, to: Id<Database>, old: Id<Column>) -> Id<Column> {
    if old == title_id(from) { title_id(to) } else { Id::derived("folio.copy.column", &format!("{to}/{old}")) }
}
fn copied_choice(to: Id<Database>, old: Id<Choice>) -> Id<Choice> {
    Id::derived("folio.copy.choice", &format!("{to}/{old}"))
}
pub fn copied_view(to: Id<Database>, old: Id<View>) -> Id<View> {
    Id::derived("folio.copy.view", &format!("{to}/{old}"))
}

/// Copies the next rows, and gives the last one. `rows`: not only templates. `fill`: they are made from a template.
///
/// Pages of rows were copied at the beginning. So if a row was deleted since then, it is copied when it has such a page.
#[allow(clippy::too_many_arguments)]
pub fn copy_rows(
    h: &Here,
    from: &Table,
    to: &Table,
    after: Option<Id<Page>>,
    count: usize,
    rows: bool,
    copied: &Copied,
    fill: Option<&FillIn>,
) -> Result<Option<Id<Page>>> {
    let sql = format!(
        "SELECT r.id FROM {} r WHERE r.id > ?1 AND r.copying = 0 AND (?2 OR r.template = 1) ORDER BY r.id LIMIT {count}",
        from.name()
    );
    let ids =
        h.tx.runtime().query(&sql, &[after.map_or(twodb_sdk::Value::Text(String::new()), text), twodb_sdk::Value::Integer(rows.into())])?;
    let ids = ids.into_iter().map(|r| Values::of(r).next()).collect::<Result<Vec<Id<Page>>>>()?;
    for r in from.rows(&h.tx.runtime(), &ids)? {
        let id = (copied.id)(r.id);
        let page = h.tx.get::<PageRow>(&id)?;
        if r.trashed_with.is_some() && page.is_none() || to.row(&h.tx.runtime(), id)?.is_some() {
            continue;
        }
        let mut cells = Cells::new();
        for (c, is) in r.cells {
            let c = from.column(c)?;
            let new = copied_column(from.id, to.id, c.id);
            if matches!(c.at, folio_core::query::At::Fixed(_)) || to.column(new).is_err() {
                continue;
            }
            let choice = |i: &String| i.parse().map(|i| copied_choice(to.id, i).to_string()).map_err(Error::internal);
            cells.insert(
                new,
                match is {
                    cell::Is::Many(ids) if let Some((to, _)) = links::side(&c.kind) => cell::Is::Many(copied.links(h, to, &ids)?),
                    cell::Is::Text(i) if c.has_choices() => cell::Is::Text(choice(&i)?),
                    cell::Is::Many(ids) if c.has_choices() => cell::Is::Many(ids.iter().map(choice).collect::<Result<_>>()?),
                    is => is,
                },
            );
        }
        // The page has its title from the beginning, and both must be the same.
        if let Some(p) = &page {
            set_title(&mut cells, to, &p.title)?;
        } else if let Some(f) = fill.filter(|_| !r.template) {
            fill_title(&mut cells, to, f)?;
        }
        let at = now();
        let r = RowNow {
            id,
            cells,
            trashed_with: None,
            trashed_at: None,
            created_by: h.me,
            created_at: at,
            edited_by: h.me,
            edited_at: at,
            copying: false,
            ..r
        };
        store::insert(h, to, &r)?;
        // That of a page comes with its text.
        if page.is_none_or(|p| p.copy_from.is_none()) {
            store::index(h, to, &r, None)?;
        }
    }
    Ok((ids.len() == count).then(|| ids[count - 1]))
}
/// Pages that were copied, but whose rows went away before they could be.
pub fn rows_for_pages(h: &Here, t: &Table) -> Result<()> {
    let sql = format!("SELECT id FROM folio__page p WHERE database_id = ?1 AND NOT EXISTS(SELECT 1 FROM {} r WHERE r.id = p.id)", t.name());
    for row in h.tx.runtime().query(&sql, &[text(t.id)])? {
        let p = h.tx.get::<PageRow>(&Values::of(row).next()?)?.ok_or_else(not_found)?;
        store::insert(h, t, &row_of(t, &p)?)?;
        if p.copy_from.is_none() {
            store::index(h, t, &row_of(t, &p)?, None)?;
        }
    }
    Ok(())
}
pub fn set_title(cells: &mut Cells, t: &Table, title: &str) -> Result<()> {
    let id = t.title()?.id;
    if title.is_empty() {
        cells.remove(&id)
    } else {
        cells.insert(id, cell::Is::Text(title.into()))
    };
    Ok(())
}
/// For a row that is made from a template.
pub fn fill_title(cells: &mut Cells, t: &Table, fill: &FillIn) -> Result<()> {
    if let Some(cell::Is::Text(title)) = cells.get_mut(&t.title()?.id) {
        *title = fill.title(title);
    }
    Ok(())
}
/// The row of a page that has nothing but its title.
pub fn row_of(t: &Table, p: &PageRow) -> Result<RowNow> {
    let mut cells = Cells::new();
    set_title(&mut cells, t, &p.title)?;
    Ok(RowNow {
        id: p.id,
        place: p.place.clone(),
        template: p.template,
        copying: t.is_home && p.copying.is_some(),
        trashed_with: p.trashed_with,
        trashed_at: p.trashed_at,
        created_by: p.created_by,
        created_at: p.created_at,
        edited_by: p.edited_by,
        edited_at: p.edited_at,
        icon: Some(p.icon.clone()),
        parent: p.parent_id,
        text: false,
        picture: None,
        cells,
    })
}
