//! Functions that Folio adds to SQL. An empty value is NULL. **An empty text never comes out,** so there is only one kind of empty.
use crate::{cell, day, query, text};
use std::cmp::Ordering;
use twodb_contract::{Value, prelude::*};

/// Letters in a calculated text.
const TEXT: usize = 20_000;
/// A calculated number of this size or larger is a problem. It still can be sorted and compared.
pub const TOO_LARGE: f64 = 1e308;

type Function = fn(&[Value]) -> Result<Value>;
/// Name, number of values, and what it does. All of them give the same for the same values, or fail.
pub const FUNCTIONS: [(&str, usize, Function); 28] = [
    ("folio_key", 1, query::sql_key),
    ("folio_period", 3, query::sql_period),
    ("folio_num", 1, |v| number(v, |n| n)),
    ("folio_mod", 2, |v| numbers(v, |a, b| if b == 0.0 { f64::NAN } else { a - b * (a / b).floor() })),
    ("folio_round", 2, |v| numbers(v, round)),
    ("folio_floor", 1, |v| number(v, |n| exact(n).floor())),
    ("folio_ceil", 1, |v| number(v, |n| exact(n).ceil())),
    ("folio_min", 2, |v| one_of(v, Ordering::is_le)),
    ("folio_max", 2, |v| one_of(v, Ordering::is_ge)),
    ("folio_join", 2, |v| Ok(out(format!("{}{}", words(v, 0)?, words(v, 1)?)))),
    ("folio_lower", 1, |v| Ok(out(words(v, 0)?.to_lowercase()))),
    ("folio_upper", 1, |v| Ok(out(words(v, 0)?.to_uppercase()))),
    ("folio_trim", 1, |v| Ok(out(words(v, 0)?.trim().into()))),
    ("folio_cut", 1, |v| Ok(out(words(v, 0)?.into()))),
    ("folio_length", 1, |v| Ok(Value::Real(words(v, 0)?.chars().count() as f64))),
    ("folio_contains", 2, |v| {
        // Nothing contains an empty text, or an empty cell would fit everywhere.
        let wanted = text::key(words(v, 1)?);
        Ok(Value::Integer((!wanted.is_empty() && text::key(words(v, 0)?).contains(&wanted)).into()))
    }),
    ("folio_replace", 3, replace),
    ("folio_left", 2, |v| Ok(count(v)?.map_or(Value::Null, |n| part(v, n, false)))),
    ("folio_right", 2, |v| Ok(count(v)?.map_or(Value::Null, |n| part(v, n, true)))),
    ("folio_show", 2, show),
    ("folio_people", 2, people),
    ("folio_day", 2, |v| Ok(day::When::of(&v[0], words(v, 1)?)?.map_or(Value::Null, |w| Value::Text(day::show(w.day()))))),
    ("folio_add", 4, |v| {
        let (Some(at), Value::Real(n)) = (day::When::of(&v[0], words(v, 3)?)?, &v[1]) else { return Ok(Value::Null) };
        Ok(at.plus(*n, words(v, 2)?).map_or(Value::Null, day::When::value))
    }),
    ("folio_between", 4, |v| {
        let zone = words(v, 3)?;
        let (Some(a), Some(b)) = (day::When::of(&v[0], zone)?, day::When::of(&v[1], zone)?) else { return Ok(Value::Null) };
        Ok(Value::Real(a.since(b, words(v, 2)?)))
    }),
    ("folio_part", 3, |v| Ok(day::When::of(&v[0], words(v, 2)?)?.map_or(Value::Null, |w| Value::Real(w.part(v_text(&v[1])))))),
    ("folio_format", 3, |v| Ok(day::When::of(&v[0], words(v, 2)?)?.map_or(Value::Null, |w| out(w.format(v_text(&v[1])))))),
    ("folio_in_time", 2, |v| match v {
        // `v[0]` is only there so that it is asked for each row.
        [_, Value::Integer(end)] if crate::now() <= *end => Ok(Value::Integer(1)),
        _ => Err(Error::internal("this took too long")),
    }),
    ("folio_yes", 1, |v| Ok(Value::Text(if v[0] == Value::Integer(1) { "yes" } else { "no" }.into()))),
];

fn wrong(v: &[Value]) -> Error {
    Error::internal(format!("a function of Folio cannot take {v:?}"))
}
fn v_text(v: &Value) -> &str {
    if let Value::Text(t) = v { t } else { "" }
}
/// An empty one is a text without letters.
fn words(v: &[Value], i: usize) -> Result<&str> {
    match &v[i] {
        Value::Text(t) => Ok(t),
        Value::Null => Ok(""),
        _ => Err(wrong(v)),
    }
}
fn out(mut t: String) -> Value {
    if t.is_empty() {
        return Value::Null;
    }
    if t.len() > TEXT && let Some((at, _)) = t.char_indices().nth(TEXT) {
        t.truncate(at);
        t.push('…');
    }
    Value::Text(t)
}
fn exact(n: f64) -> f64 {
    // The quick way for whole numbers.
    if n.fract() == 0.0 && n.abs() < 1e15 { n + 0.0 } else { cell::number(n).unwrap_or(n) }
}
/// In 15 digits, so that 0.1 + 0.2 is 0.3. NaN is what SQLite makes NULL of too.
fn real(n: f64) -> Value {
    if n.is_nan() { Value::Null } else { Value::Real(exact(n.clamp(-TOO_LARGE, TOO_LARGE))) }
}
fn number(v: &[Value], f: fn(f64) -> f64) -> Result<Value> {
    match v {
        [Value::Real(n)] => Ok(real(f(*n))),
        [Value::Integer(n)] => Ok(real(f(*n as f64))),
        [Value::Null] => Ok(Value::Null),
        _ => Err(wrong(v)),
    }
}
fn numbers(v: &[Value], f: fn(f64, f64) -> f64) -> Result<Value> {
    match v {
        [Value::Real(a), Value::Real(b)] => Ok(real(f(*a, *b))),
        [Value::Null, _] | [_, Value::Null] => Ok(Value::Null),
        _ => Err(wrong(v)),
    }
}
/// Half goes away from zero, and as it is written: 1.005 is 1.01.
fn round(n: f64, digits: f64) -> f64 {
    let by = 10f64.powi(digits.clamp(-20.0, 20.0) as i32);
    let shifted = n * by;
    // So large that there is nothing behind the point.
    if !shifted.is_finite() || shifted.abs() >= 1e15 { n } else { exact(shifted).round() / by }
}
/// The first or the second of two numbers, days or times. Empty ones do not count.
fn one_of(v: &[Value], first: fn(Ordering) -> bool) -> Result<Value> {
    let order = match v {
        [Value::Null, x] | [x, Value::Null] => return Ok(x.clone()),
        [Value::Real(a), Value::Real(b)] => a.total_cmp(b),
        [Value::Integer(a), Value::Integer(b)] => a.cmp(b),
        [Value::Text(a), Value::Text(b)] => a.cmp(b),
        _ => return Err(wrong(v)),
    };
    Ok(v[usize::from(!first(order))].clone())
}
fn count(v: &[Value]) -> Result<Option<usize>> {
    match v[1] {
        Value::Real(n) => Ok(Some(n.clamp(0.0, 1e9) as usize)),
        Value::Null => Ok(None),
        _ => Err(wrong(v)),
    }
}
fn part(v: &[Value], n: usize, end: bool) -> Value {
    let t = v_text(&v[0]);
    let skip = if end { t.chars().count().saturating_sub(n) } else { 0 };
    out(t.chars().skip(skip).take(n).collect())
}
fn replace(v: &[Value]) -> Result<Value> {
    let (t, from, to) = (words(v, 0)?, words(v, 1)?, words(v, 2)?);
    if from.is_empty() {
        return Ok(out(t.into()));
    }
    let mut all = String::new();
    for (i, piece) in t.split(from).enumerate() {
        if i > 0 {
            all.push_str(to);
        }
        all.push_str(piece);
        // It could become as large as both together.
        if all.len() > 4 * TEXT + 4 {
            break;
        }
    }
    Ok(out(all))
}
/// A number, day or time as text. `v[1]` is the zone.
fn show(v: &[Value]) -> Result<Value> {
    Ok(match &v[0] {
        Value::Null => Value::Null,
        Value::Real(n) => out(exact(*n).to_string()),
        Value::Text(t) => out(t.clone()),
        Value::Integer(_) => day::When::of(&v[0], words(v, 1)?)?.map_or(Value::Null, |w| out(w.format("YYYY-MM-DD HH:mm"))),
        Value::Blob(_) => return Err(wrong(v)),
    })
}
/// Names for ids with a space between them. `v[1]` has a line for each member: the id, a space, the name. They are sorted by name.
fn people(v: &[Value]) -> Result<Value> {
    let (ids, all) = (words(v, 0)?, words(v, 1)?);
    if ids.is_empty() {
        return Ok(Value::Null);
    }
    let known = all.lines().filter_map(|l| l.split_once(' ')).filter(|(id, _)| ids.split(' ').any(|i| i == *id));
    let names: Vec<_> = known.map(|(_, name)| name).collect();
    let left = ids.split(' ').count() - names.len().min(ids.split(' ').count());
    // Never nothing for somebody who has left.
    let gone = std::iter::repeat_n("somebody who left", left.min(1));
    Ok(out(names.into_iter().chain(gone).collect::<Vec<_>>().join(", ")))
}
