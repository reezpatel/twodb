//! Views of a database: what is allowed in one, and what is left of it when columns change.
use crate::{cell, day::Today, invalid, limit, query::{Column, Sql, total_fits}};
use folio_api::{Cell, ColumnKind as K, Filter, FilterValue, Group, ViewInfo, ViewKind};
use std::collections::BTreeSet;
use twodb_contract::prelude::*;

const COLUMNS: usize = 400;
const WIDEST: u32 = 4_000;
const LARGEST: usize = 100_000;

/// Any day does: only what does not fit is of interest here.
fn sql(columns: &[Column]) -> Sql<'_> {
    Sql::new(columns, Today { day: Default::default(), zone: chrono_tz::Tz::UTC }, Id::from_bytes([0; 16]))
}
fn is_day(kind: &K) -> bool {
    matches!(kind, K::Day | K::Time | K::CreatedAt | K::EditedAt)
}

/// Refuses a view that has unknown columns, or conditions and totals that do not fit them.
pub fn check(mut v: ViewInfo, columns: &[Column]) -> Result<ViewInfo> {
    v.name = cell::name(&v.name)?;
    crate::place(&v.place)?;
    if serde_json::to_string(&v).map_err(Error::internal)?.len() > LARGEST {
        return Err(limit("This view is too large."));
    }
    let mut q = sql(columns);
    if let Some(f) = &v.filter {
        q.filter(f)?;
    }
    q.keys(&v.sort)?;
    if let Some(g) = &v.group {
        q.group(g)?;
    }
    let mut seen = BTreeSet::new();
    for s in &v.columns {
        let c = q.column(s.column)?;
        if !seen.insert(s.column) || s.width > WIDEST {
            return Err(invalid("A column is shown twice, or it is too wide."));
        }
        if s.total.as_ref().is_some_and(|t| !total_fits(&c.kind, t)) {
            return Err(invalid("This total does not fit the type of the column."));
        }
    }
    if v.columns.len() > COLUMNS {
        return Err(limit("These are too many columns."));
    }
    match &v.kind {
        ViewKind::Table | ViewKind::List => {}
        ViewKind::Board if v.group.is_none() => return Err(invalid("A board needs a column to group by.")),
        ViewKind::Board => {}
        ViewKind::Gallery { picture } => {
            if let Some(p) = picture && !matches!(q.column(*p)?.kind, K::Files) {
                return Err(invalid("The picture of a gallery comes from a column with files."));
            }
        }
        ViewKind::Calendar { from, to } => {
            for c in [Some(*from), *to].into_iter().flatten() {
                if !is_day(&q.column(c)?.kind) {
                    return Err(invalid("A calendar needs days or times."));
                }
            }
        }
    }
    Ok(v)
}

/// Without everything that does not fit the columns any more, because one was deleted or has another type. What is saved keeps it, so it
/// is there again when that is undone. Only the days of a calendar stay as they are, as there is no calendar without.
pub fn shown(mut v: ViewInfo, columns: &[Column]) -> ViewInfo {
    let there = |id| columns.iter().find(|c| c.id == id);
    v.filter = v.filter.and_then(|f| fits(f, columns));
    v.sort.retain(|s| sql(columns).keys(std::slice::from_ref(s)).is_ok());
    v.group = v.group.and_then(|g| {
        let c = there(g.column)?;
        // A text that became a day has no period yet, and the other way round.
        let g = if is_day(&c.kind) { g } else { Group { by: None, ..g } };
        sql(columns).group(&g).is_ok().then_some(g)
    });
    v.columns.retain(|s| there(s.column).is_some());
    for s in &mut v.columns {
        s.total = s.total.take().filter(|t| there(s.column).is_some_and(|c| total_fits(&c.kind, t)));
    }
    if let ViewKind::Gallery { picture } = &mut v.kind {
        *picture = picture.filter(|p| there(*p).is_some_and(|c| matches!(c.kind, K::Files)));
    }
    v
}
fn fits(f: Filter, columns: &[Column]) -> Option<Filter> {
    match f {
        Filter::All(all) => Some(all.into_iter().filter_map(|f| fits(f, columns)).collect::<Vec<_>>()).filter(|a| !a.is_empty()).map(Filter::All),
        Filter::Any(all) => Some(all.into_iter().filter_map(|f| fits(f, columns)).collect::<Vec<_>>()).filter(|a| !a.is_empty()).map(Filter::Any),
        Filter::One { column, how, mut value } => {
            let c = columns.iter().find(|c| c.id == column)?;
            // Of several choices or linked rows, those that are left still count.
            if let (K::Choice | K::Choices | K::Relation { .. }, Some(FilterValue::Fixed(Cell::Many(ids)))) = (&c.kind, &mut value) {
                ids.retain(|i| c.order.as_bytes().chunks(26).any(|o| o == i.as_bytes()));
            }
            let f = Filter::One { column, how, value };
            sql(columns).filter(&f).is_ok().then_some(f)
        }
    }
}

/// Whether the view needs this column for more than showing it.
pub fn uses(v: &ViewInfo, column: Id<folio_api::Column>) -> bool {
    fn in_filter(f: &Filter, id: Id<folio_api::Column>) -> bool {
        match f {
            Filter::All(all) | Filter::Any(all) => all.iter().any(|f| in_filter(f, id)),
            Filter::One { column, .. } => *column == id,
        }
    }
    v.filter.as_ref().is_some_and(|f| in_filter(f, column))
        || v.sort.iter().any(|s| s.column == column)
        || v.group.as_ref().is_some_and(|g| g.column == column)
        || v.columns.iter().any(|s| s.column == column && s.total.is_some())
        || match &v.kind {
            ViewKind::Gallery { picture } => *picture == Some(column),
            ViewKind::Calendar { from, to } => *from == column || *to == Some(column),
            _ => false,
        }
}
/// The view of a copied database.
pub fn copied(mut v: ViewInfo, columns: &dyn Fn(Id<folio_api::Column>) -> Id<folio_api::Column>, choices: &dyn Fn(&str) -> Option<String>) -> ViewInfo {
    fn filter(f: &mut Filter, columns: &dyn Fn(Id<folio_api::Column>) -> Id<folio_api::Column>, choices: &dyn Fn(&str) -> Option<String>) {
        match f {
            Filter::All(all) | Filter::Any(all) => all.iter_mut().for_each(|f| filter(f, columns, choices)),
            Filter::One { column, value, .. } => {
                *column = columns(*column);
                let new = |id: &mut String| if let Some(n) = choices(id) { *id = n };
                match value {
                    Some(FilterValue::Fixed(Cell::Text(id))) => new(id),
                    Some(FilterValue::Fixed(Cell::Many(ids))) => ids.iter_mut().for_each(new),
                    _ => {}
                }
            }
        }
    }
    if let Some(f) = &mut v.filter {
        filter(f, columns, choices);
    }
    v.sort.iter_mut().for_each(|s| s.column = columns(s.column));
    if let Some(g) = &mut v.group {
        g.column = columns(g.column);
    }
    v.columns.iter_mut().for_each(|s| s.column = columns(s.column));
    match &mut v.kind {
        ViewKind::Gallery { picture } => *picture = picture.map(columns),
        ViewKind::Calendar { from, to } => (*from, *to) = (columns(*from), to.map(columns)),
        _ => {}
    }
    v
}

