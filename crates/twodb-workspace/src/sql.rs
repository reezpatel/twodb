//! Values, and the functions that plugins add to SQL.
use rusqlite::{
    Connection, Error,
    functions::{Context, FunctionFlags},
    types::{self, ValueRef},
};
use std::panic::{AssertUnwindSafe, catch_unwind};
use twodb_contract::{SqlFunction, Value};

pub(crate) const PURE: FunctionFlags = FunctionFlags::SQLITE_UTF8.union(FunctionFlags::SQLITE_DETERMINISTIC).union(FunctionFlags::SQLITE_INNOCUOUS);

pub(crate) fn to_sql(v: Value) -> types::Value {
    match v {
        Value::Null => types::Value::Null,
        Value::Integer(n) => types::Value::Integer(n),
        Value::Real(n) => types::Value::Real(n),
        Value::Text(s) => types::Value::Text(s),
        Value::Blob(b) => types::Value::Blob(b),
    }
}
/// A text in SQLite can have any bytes. What is not UTF-8 is replaced, as `CAST(x'ff' AS TEXT)` must not be an error.
pub(crate) fn from_sql(v: ValueRef) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(n) => Value::Integer(n),
        ValueRef::Real(n) => Value::Real(n),
        ValueRef::Text(t) => Value::Text(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => Value::Blob(b.to_vec()),
    }
}

pub(crate) fn failed(message: String) -> Error {
    Error::UserFunctionError(message.into())
}

pub(crate) fn add_functions(c: &Connection, all: &[SqlFunction]) -> rusqlite::Result<()> {
    for f in all.iter().cloned() {
        c.create_scalar_function(f.name, f.args as i32, PURE, move |x: &mut Context| {
            let values: Vec<_> = (0..x.len()).map(|i| from_sql(x.get_raw(i))).collect();
            match catch_unwind(AssertUnwindSafe(|| (f.run)(&values))) {
                Ok(Ok(v)) => Ok(to_sql(v)),
                Ok(Err(e)) => {
                    if let Some(detail) = &e.detail {
                        tracing::error!(function = f.name, detail, "a function in SQL failed");
                    }
                    Err(failed(format!("{}: {}", f.name, e.message)))
                }
                Err(_) => Err(failed(format!("{} crashed", f.name))),
            }
        })?;
    }
    Ok(())
}

