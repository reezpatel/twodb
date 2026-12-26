//! Values of cells: their only form, how they are stored, and what they become in a column of another type.
use crate::{block::{clean, link}, day, invalid, limit};
use folio_api::{Cell, ColumnKind};
use std::collections::BTreeSet;
use twodb_contract::{Kind, Value, prelude::*};

/// Letters in a cell.
const TEXT: usize = 20_000;
/// People or files in a cell.
const MANY: usize = 500;
/// Linked rows that are saved in one cell. From the other side there can be more.
pub const LINKED: usize = 5_000;
const UNIT: usize = 20;
/// Letters in the name of a choice, and of a column.
const NAME: usize = 200;

/// The value of a cell in its only form, so two equal ones can be compared. An empty cell is `None`, also a checkbox that is not checked.
#[derive(Debug, Clone, PartialEq)]
pub enum Is {
    /// Also a day, a link, or the id of a choice.
    Text(String),
    Number(f64),
    Yes,
    Time(i64),
    /// Ids.
    Many(BTreeSet<String>),
    /// A calculated cell without a result, and why.
    Problem(String),
}
impl Is {
    pub fn cell(&self) -> Cell {
        match self {
            Is::Text(t) => Cell::Text(t.clone()),
            Is::Number(n) => Cell::Number(*n),
            Is::Yes => Cell::Yes(true),
            Is::Time(t) => Cell::Time(*t),
            Is::Many(ids) => Cell::Many(ids.iter().cloned().collect()),
            Is::Problem(why) => Cell::Problem(why.clone()),
        }
    }
    /// What a column in the table of the database has. Several ids are in a table of their own.
    pub fn value(&self) -> Value {
        match self {
            Is::Text(t) => Value::Text(t.clone()),
            Is::Number(n) => Value::Real(*n),
            Is::Yes => Value::Integer(1),
            Is::Time(t) => Value::Integer(*t),
            Is::Many(_) | Is::Problem(_) => Value::Null,
        }
    }
}

pub fn same_type(a: &ColumnKind, b: &ColumnKind) -> bool {
    std::mem::discriminant(a) == std::mem::discriminant(b)
}
/// The server calculates it whenever it is read.
pub fn is_calculated(kind: &ColumnKind) -> bool {
    matches!(kind, ColumnKind::Rollup { .. } | ColumnKind::Formula { .. })
}
pub fn is_relation(kind: &ColumnKind) -> bool {
    matches!(kind, ColumnKind::Relation { .. })
}
/// The server fills it in, from what each row has anyway. This is where.
pub fn filled_in(kind: &ColumnKind) -> Option<&'static str> {
    match kind {
        ColumnKind::CreatedAt => Some("created_at"),
        ColumnKind::CreatedBy => Some("created_by"),
        ColumnKind::EditedAt => Some("edited_at"),
        ColumnKind::EditedBy => Some("edited_by"),
        _ => None,
    }
}
/// Several ids in a cell, so they are in a table of their own. Linked rows are too, but see [`Links`](crate::query::Links).
pub fn has_many(kind: &ColumnKind) -> bool {
    matches!(kind, ColumnKind::Choices | ColumnKind::People | ColumnKind::Files)
}
/// What its column in the table has. None if there is no such column.
pub fn stored_as(kind: &ColumnKind) -> Option<Kind> {
    match kind {
        ColumnKind::Title | ColumnKind::Text | ColumnKind::Day | ColumnKind::Choice | ColumnKind::Link => Some(Kind::Text),
        ColumnKind::Number { .. } => Some(Kind::Real),
        ColumnKind::Checkbox | ColumnKind::Time => Some(Kind::Integer),
        _ => None,
    }
}

/// The ways of a rollup.
pub const ROLLUPS: [&str; 10] = ["count", "filled", "empty", "unique", "sum", "average", "smallest", "largest", "percent_checked", "all"];

/// Settings of a column in their only form.
pub fn settings(kind: ColumnKind) -> Result<ColumnKind> {
    match kind {
        ColumnKind::Number { decimals, unit } => {
            let unit = crate::line(&unit).trim().to_string();
            if decimals > 6 || unit.chars().count() > UNIT {
                return Err(invalid(format!("A number has at most 6 decimals, and its unit {UNIT} letters.")));
            }
            Ok(ColumnKind::Number { decimals, unit })
        }
        ColumnKind::Rollup { ref how, .. } if !ROLLUPS.contains(&&**how) => Err(invalid(format!("A rollup is one of these: {}.", ROLLUPS.join(", ")))),
        kind => Ok(kind),
    }
}
/// The name of a column, choice or view.
pub fn name(text: &str) -> Result<String> {
    let t = crate::line(text).trim().to_string();
    match t.chars().count() {
        0 => Err(invalid("A name is missing.")),
        n if n > NAME => Err(limit(format!("A name has at most {NAME} letters."))),
        _ => Ok(t),
    }
}

/// 15 digits, as more are not exact. So a number is the same after its way through JSON.
pub fn number(n: f64) -> Option<f64> {
    let n: f64 = format!("{n:.14e}").parse().ok()?;
    // Without -0.
    n.is_finite().then_some(n + 0.0)
}
fn id<T>(text: &str) -> Result<String> {
    text.parse::<Id<T>>().map(|i| i.to_string()).map_err(|_| invalid("This is no id."))
}

/// The value in its only form. Whether what its ids stand for exists is for the caller to find out.
pub fn read(kind: &ColumnKind, cell: &Cell) -> Result<Option<Is>> {
    let is = match (kind, cell) {
        (ColumnKind::Title, Cell::Text(t)) => {
            let t = crate::title(t)?;
            (!t.is_empty()).then_some(Is::Text(t))
        }
        (_, Cell::Text(t)) if t.is_empty() && !matches!(kind, ColumnKind::Number { .. } | ColumnKind::Checkbox | ColumnKind::Time) && !has_many(kind) && !is_relation(kind) && !is_calculated(kind) => None,
        (ColumnKind::Text, Cell::Text(t)) => {
            if t.chars().count() > TEXT {
                return Err(limit(format!("A cell has at most {TEXT} letters.")));
            }
            let t = clean(t);
            (!t.trim().is_empty()).then_some(Is::Text(t))
        }
        (ColumnKind::Link, Cell::Text(t)) => Some(Is::Text(link(t).map_err(|e| if e.code == "folio.limit" { e } else { invalid(e.message) })?)),
        (ColumnKind::Day, Cell::Text(t)) => Some(Is::Text(day::parse(t).map(day::show).ok_or_else(|| invalid("A day is written like 2026-12-31."))?)),
        (ColumnKind::Choice, Cell::Text(t)) => Some(Is::Text(id::<folio_api::Choice>(t)?)),
        (ColumnKind::Number { .. }, Cell::Number(n)) => Some(Is::Number(number(*n).ok_or_else(|| invalid("This number is too large."))?)),
        (ColumnKind::Checkbox, Cell::Yes(yes)) => yes.then_some(Is::Yes),
        (ColumnKind::Time, Cell::Time(t)) if day::is_time(*t) => Some(Is::Time(*t)),
        (_, Cell::Many(ids)) if has_many(kind) || is_relation(kind) => {
            let ids = ids.iter().map(|i| id::<()>(i)).collect::<Result<BTreeSet<_>>>()?;
            let most = if is_relation(kind) { LINKED } else { MANY };
            if ids.len() > most {
                return Err(limit(format!("A cell has at most {most} entries.")));
            }
            if matches!(kind, ColumnKind::Relation { one: true, .. }) && ids.len() > 1 {
                return Err(invalid("Only one row can be linked here."));
            }
            (!ids.is_empty()).then_some(Is::Many(ids))
        }
        _ if filled_in(kind).is_some() || is_calculated(kind) => return Err(invalid("The server fills in this column.")),
        _ => return Err(invalid("This value does not fit the type of the column.")),
    };
    Ok(is)
}
/// From a column of the table. Several ids are read elsewhere.
pub fn from_value(kind: &ColumnKind, v: Value) -> Result<Option<Is>> {
    Ok(Some(match (kind, v) {
        (_, Value::Null) => return Ok(None),
        (ColumnKind::CreatedBy | ColumnKind::EditedBy, Value::Text(t)) => Is::Many([t].into()),
        (ColumnKind::Checkbox, Value::Integer(n)) => {
            if n == 0 {
                return Ok(None);
            }
            Is::Yes
        }
        (_, Value::Text(t)) => Is::Text(t),
        (_, Value::Real(n)) => Is::Number(n),
        (_, Value::Integer(n)) => Is::Time(n),
        (_, Value::Blob(_)) => return Err(Error::internal("a cell has bytes")),
    }))
}

/// What a value becomes in a column of another type.
#[derive(Debug, Clone, PartialEq)]
pub struct Became {
    pub is: Option<New>,
    /// It is not there any more, or not all of it.
    pub lost: bool,
}
#[derive(Debug, Clone, PartialEq)]
pub enum New {
    Is(Is),
    /// Names of choices. The caller finds or makes them.
    Choices(Vec<String>),
}

/// Finds the name of a choice, person or file, and which one comes first.
pub type Names<'a> = &'a dyn Fn(&str) -> Option<(usize, String)>;

/// How a value is shown as text, and whether that is all of it.
pub fn shown(kind: &ColumnKind, is: &Is, name: Names) -> (String, bool) {
    let names = |ids: Vec<&String>| {
        let mut names: Vec<_> = ids.iter().filter_map(|i| name(i)).collect();
        names.sort();
        let all = names.len() == ids.len();
        (names.into_iter().map(|n| n.1).collect::<Vec<_>>().join(", "), all)
    };
    match (kind, is) {
        (ColumnKind::Choice, Is::Text(id)) => names(vec![id]),
        (_, Is::Text(t)) => (t.clone(), true),
        (_, Is::Number(n)) => (n.to_string(), true),
        (_, Is::Yes) => ("yes".into(), true),
        (_, Is::Time(t)) => (day::show_time(*t), true),
        (_, Is::Many(ids)) => names(ids.iter().collect()),
        (_, Is::Problem(_)) => (String::new(), false),
    }
}

/// `1200.5`, `-3`, `1,200.50`, `1,200,000`. Not `1,200`, as for many people that is a bit more than one, and nothing that has more than
/// 15 digits.
fn read_number(text: &str) -> Option<f64> {
    let t = text.trim();
    let (sign, t) = t.strip_prefix('-').map_or((1.0, t.strip_prefix('+').unwrap_or(t)), |t| (-1.0, t));
    let (whole, part) = t.split_once('.').map_or((t, None), |(w, p)| (w, Some(p)));
    let digits = |t: &str| !t.is_empty() && t.bytes().all(|c| c.is_ascii_digit());
    let groups: Vec<_> = whole.split(',').collect();
    let grouped = groups.len() > 1;
    if grouped && (groups[0].len() > 3 || groups[1..].iter().any(|g| g.len() != 3) || groups.len() == 2 && part.is_none()) {
        return None;
    }
    if !groups.iter().all(|g| digits(g)) || part.is_some_and(|p| !digits(p)) {
        return None;
    }
    let (whole, part) = (whole.replace(',', ""), part.unwrap_or_default().trim_end_matches('0'));
    let all = format!("{whole}{part}");
    if all.trim_start_matches('0').len() > 15 && !(part.is_empty() && all.trim_matches('0').len() <= 15) {
        return None;
    }
    number(sign * format!("{whole}.{part}0").parse::<f64>().ok()?)
}
fn read_checkbox(text: &str) -> Option<bool> {
    match &*text.trim().to_ascii_lowercase() {
        "yes" | "true" | "1" | "x" => Some(true),
        "no" | "false" | "0" => Some(false),
        _ => None,
    }
}

/// The only place that converts values, for the preview and for the change itself.
pub fn convert(from: &ColumnKind, to: &ColumnKind, is: &Is, name: Names) -> Became {
    use ColumnKind as K;
    let kept = |is| Became { is: Some(New::Is(is)), lost: false };
    let gone = Became { is: None, lost: true };
    let text = match is { Is::Text(t) => t.as_str(), _ => "" };
    match (from, to) {
        (from, to) if same_type(from, to) => kept(is.clone()),
        (_, K::Text) => {
            let (t, all) = shown(from, is, name);
            Became { is: (!t.trim().is_empty()).then_some(New::Is(Is::Text(t))), lost: !all }
        }
        (K::Text, K::Number { .. }) => read_number(text).map_or(gone, |n| kept(Is::Number(n))),
        (K::Text, K::Day) => day::parse(text.trim()).map_or(gone, |d| kept(Is::Text(day::show(d)))),
        (K::Text, K::Time) => day::parse_time(text.trim()).map_or(gone, |t| kept(Is::Time(t))),
        (K::Text, K::Link) => link(text).map_or(gone, |l| kept(Is::Text(l))),
        // Not checked and empty are the same.
        (K::Text, K::Checkbox) => read_checkbox(text).map_or(gone, |yes| Became { is: yes.then_some(New::Is(Is::Yes)), lost: false }),
        (K::Text, K::Choice) => self::name(text).map_or(gone, |n| Became { is: Some(New::Choices(vec![n])), lost: false }),
        (K::Text, K::Choices) => {
            let (mut all, mut lost) = (vec![], false);
            for part in text.split([',', '\n']).filter(|p| !p.trim().is_empty()) {
                match self::name(part) {
                    Ok(n) if all.contains(&n) => {}
                    Ok(n) => all.push(n),
                    Err(_) => lost = true,
                }
            }
            Became { is: (!all.is_empty()).then_some(New::Choices(all)), lost }
        }
        // Only the first one stays.
        (K::Choices, K::Choice) => {
            let Is::Many(ids) = is else { return gone };
            let first = ids.iter().min_by_key(|i| (name(i).map_or(usize::MAX, |n| n.0), i.as_str()));
            Became { is: first.map(|i| New::Is(Is::Text(i.clone()))), lost: ids.len() != 1 }
        }
        (K::Choice, K::Choices) => kept(Is::Many([text.to_string()].into())),
        (K::Number { .. }, K::Checkbox) => Became { is: (*is != Is::Number(0.0)).then_some(New::Is(Is::Yes)), lost: false },
        (K::Day, K::Time) => day::parse(text).map_or(gone, |d| kept(Is::Time(day::start(d, chrono_tz::Tz::UTC)))),
        (K::Time | K::CreatedAt | K::EditedAt, K::Day) => {
            let Is::Time(t) = is else { return gone };
            day::of(*t, chrono_tz::Tz::UTC).map_or(gone, |d| Became { is: Some(New::Is(Is::Text(day::show(d)))), lost: day::start(d, chrono_tz::Tz::UTC) != *t })
        }
        (K::CreatedAt | K::EditedAt, K::Time) | (K::CreatedBy | K::EditedBy, K::People) => kept(is.clone()),
        _ => gone,
    }
}
