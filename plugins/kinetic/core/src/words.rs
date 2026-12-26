//! `{{ .. }}`
use crate::times;
use minijinja::{Environment, Error, ErrorKind, UndefinedBehavior, Value as Word, value::{Serde, ValueKind}};
use serde_json::{Map, Value};
use std::sync::LazyLock;

/// So much work may one expression do.
const FUEL: u64 = 200_000;
const DEEP: usize = 100;
const LONGEST: usize = 4000;

static WORLD: LazyLock<Environment<'static>> = LazyLock::new(|| {
    let mut e = Environment::new();
    e.set_undefined_behavior(UndefinedBehavior::Strict);
    e.set_fuel(Some(FUEL));
    e.set_recursion_limit(50);
    let wrong = |m: String| Error::new(ErrorKind::InvalidOperation, m);
    e.add_filter("json", move |v: Word| -> Result<String, Error> { Ok(json(&v).map_err(wrong)?.to_string()) });
    e.add_filter("from_json", move |s: String| -> Result<Word, Error> {
        let v: Value = serde_json::from_str(&s).map_err(|e| wrong(format!("this is no JSON: {e}")))?;
        Ok(Word::from(Serde(v)))
    });
    e.add_filter("time", move |v: Word| -> Result<i64, Error> { times::read_time(&json(&v).map_err(wrong)?).map_err(wrong) });
    e.add_filter("format_time", move |v: Word, format: String, zone: Option<String>| -> Result<String, Error> {
        let at = times::read_time(&json(&v).map_err(wrong)?).map_err(wrong)?;
        times::write_time(at, &format, zone.as_deref().unwrap_or("UTC")).map_err(wrong)
    });
    e
});

/// What expressions can use.
#[derive(Clone, Debug)]
pub struct Around(Word);
impl Around {
    pub fn new(all: Map<String, Value>) -> Self {
        Around(Word::from(Serde(Value::Object(all))))
    }
}

/// Text, or an expression without its braces.
#[derive(Debug, PartialEq, Eq)]
pub enum Piece<'a> {
    Text(&'a str),
    Expression(&'a str),
}
pub fn pieces(text: &str) -> Result<Vec<Piece<'_>>, String> {
    let (mut out, mut rest) = (vec![], text);
    while let Some(start) = rest.find("{{") {
        if start > 0 {
            out.push(Piece::Text(&rest[..start]));
        }
        let inside = &rest[start + 2..];
        let end = end(inside).ok_or("A {{ has no }}.")?;
        out.push(Piece::Expression(inside[..end].trim()));
        rest = &inside[end + 2..];
    }
    if !rest.is_empty() {
        out.push(Piece::Text(rest));
    }
    Ok(out)
}
/// Where its `}}` is. Those of objects and in texts do not count.
fn end(s: &str) -> Option<usize> {
    let (mut open, mut quote, mut skip) = (0, None, false);
    for (i, c) in s.char_indices() {
        match (quote, c) {
            _ if skip => skip = false,
            (Some(_), '\\') => skip = true,
            (Some(q), _) if c == q => quote = None,
            (Some(_), _) => {}
            (None, '"' | '\'') => quote = Some(c),
            (None, '{') => open += 1,
            (None, '}') if open > 0 => open -= 1,
            (None, '}') => return s[i..].starts_with("}}").then_some(i),
            _ => {}
        }
    }
    None
}

fn explain(e: Error) -> String {
    let what = match e.detail() {
        Some(d) => d.to_string(),
        None => e.kind().to_string(),
    };
    match e.kind() {
        ErrorKind::OutOfFuel => "This expression is too much work.".into(),
        _ => what,
    }
}
/// Reading, running and dropping an expression all go as deep as it is nested, which could end the whole server. So it is
/// short, and has a stack of its own.
fn safely<T>(expression: &str, f: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    if expression.len() > LONGEST {
        return Err(format!("An expression can have {LONGEST} characters. For more, use a step with code."));
    }
    stacker::grow(64 << 20, f)
}
/// The value of an expression.
pub fn value(expression: &str, around: &Around) -> Result<Value, String> {
    safely(expression, || value_of(expression, around))
}
fn value_of(expression: &str, around: &Around) -> Result<Value, String> {
    let about = |e: String| format!("{{{{ {} }}}}: {e}", expression.chars().take(100).collect::<String>());
    let e = WORLD.compile_expression(expression).map_err(|e| about(explain(e)))?;
    let v = e.eval(around.0.clone()).map_err(|e| about(explain(e)))?;
    json(&v).map_err(about)
}
/// Whether an expression is true. It may have braces around it.
pub fn is_true(text: &str, around: &Around) -> Result<bool, String> {
    let v = match &*pieces(text)? {
        [Piece::Text(t)] => value(t.trim(), around)?,
        _ => fill(text, around)?,
    };
    match v {
        Value::Bool(b) => Ok(b),
        other => Err(format!("{text}: this must be true or false, but is {}.", short(&other))),
    }
}
/// A text with its expressions replaced. Only one expression, and nothing else, keeps its type.
pub fn fill(text: &str, around: &Around) -> Result<Value, String> {
    let all = pieces(text)?;
    if let [Piece::Expression(e)] = &*all {
        return value(e, around);
    }
    let mut out = String::new();
    for p in all {
        match p {
            Piece::Text(t) => out.push_str(t),
            Piece::Expression(e) => match value(e, around)? {
                Value::String(s) => out.push_str(&s),
                Value::Null => {}
                v => out.push_str(&v.to_string()),
            },
        }
        if out.len() > crate::MOST_VALUE {
            return Err("This text gets too long.".into());
        }
    }
    Ok(Value::String(out))
}
/// The same as [`fill`], always as text.
pub fn text(text: &str, around: &Around) -> Result<String, String> {
    Ok(match fill(text, around)? {
        Value::String(s) => s,
        Value::Null => String::new(),
        v => v.to_string(),
    })
}
/// All texts in a value. Names of fields stay.
pub fn fill_all(v: &Value, around: &Around) -> Result<Value, String> {
    Ok(match v {
        Value::String(s) => fill(s, around)?,
        Value::Array(all) => Value::Array(all.iter().map(|v| fill_all(v, around)).collect::<Result<_, _>>()?),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| Ok((k.clone(), fill_all(v, around).map_err(|e| format!("{k}: {e}"))?))).collect::<Result<_, String>>()?),
        v => v.clone(),
    })
}

/// Whether it can be read at all, and the paths it uses, such as `steps.read.title`. Those with brackets end there.
pub fn uses(expression: &str) -> Result<Vec<String>, String> {
    safely(expression, || {
        let e = WORLD.compile_expression(expression).map_err(explain)?;
        let mut all: Vec<_> = e.undeclared_variables(true).into_iter().collect();
        all.sort();
        Ok(all)
    })
}

fn json(v: &Word) -> Result<Value, String> {
    let mut left = crate::MOST_VALUE;
    to_json(v, 0, &mut left)
}
/// By hand, as something missing would quietly become `null`.
fn to_json(v: &Word, deep: usize, left: &mut usize) -> Result<Value, String> {
    if deep > DEEP {
        return Err("This is nested too deeply.".into());
    }
    let size = v.as_str().map_or(1, str::len);
    *left = left.checked_sub(size).ok_or("This value is too large.")?;
    Ok(match v.kind() {
        ValueKind::Undefined => return Err("There is no such value. If it can be missing, write | default(..) behind it.".into()),
        ValueKind::None => Value::Null,
        ValueKind::Bool => Value::Bool(v.is_true()),
        ValueKind::String => Value::String(v.as_str().unwrap_or_default().into()),
        ValueKind::Number => serde_json::to_value(v).map_err(|e| e.to_string())?,
        ValueKind::Seq | ValueKind::Iterable => {
            let all = v.try_iter().map_err(explain)?;
            Value::Array(all.map(|v| to_json(&v, deep + 1, left)).collect::<Result<_, _>>()?)
        }
        ValueKind::Map => {
            let mut out = Map::new();
            for k in v.try_iter().map_err(explain)? {
                let name = k.as_str().map_or_else(|| k.to_string(), str::to_owned);
                *left = left.checked_sub(name.len()).ok_or("This value is too large.")?;
                out.insert(name, to_json(&v.get_item(&k).map_err(explain)?, deep + 1, left)?);
            }
            Value::Object(out)
        }
        _ => return Err("This is no value that can be passed on.".into()),
    })
}
fn short(v: &Value) -> String {
    let s = v.to_string();
    if s.chars().count() > 60 { s.chars().take(60).chain(['…']).collect() } else { s }
}
