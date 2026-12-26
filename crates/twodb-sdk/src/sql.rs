//! SQL that a plugin builds itself: tables it makes while the server runs, and reading beside the open transaction.
use crate::{
    Cx, Error, ForeignReply, ForeignSql, Has, Kind, PluginInfo, Result, Tx, Value, capability,
    db::{changed_nothing, row_values, to_sql},
    runtime_table, sql_words,
};
use rusqlite::{Connection, ErrorCode, params_from_iter};
use std::{
    marker::PhantomData,
    sync::{Arc, Mutex},
};

/// A statement may only name tables of the plugin. This looks at the text, and not at what SQLite says about a statement, because
/// that leaves out tables that are only joined (`NATURAL JOIN`), and has a price for every other statement of the workspace.
fn check(plugin: &str, sql: &str) -> Result<()> {
    let own = plugin.replace('-', "_") + "__";
    if sql_words(sql).next().is_none() {
        return Err(Error::internal("this is no statement"));
    }
    for (i, word) in sql_words(sql).map(str::to_ascii_lowercase).enumerate() {
        if i == 0 && !["select", "with", "values", "insert", "update", "delete", "replace"].contains(&&*word) {
            return Err(Error::internal(format!("only SELECT, INSERT, UPDATE and DELETE are possible here: {sql}")));
        }
        let foreign = word.contains("__") && !word.starts_with(&own);
        if foreign || ["_kernel_", "_sync_", "sqlite_", "pragma_"].iter().any(|p| word.starts_with(p)) {
            return Err(Error::internal(format!("{word} does not belong to {plugin}: {sql}")));
        }
    }
    Ok(())
}

fn failed(e: rusqlite::Error) -> Error {
    match e.sqlite_error_code() {
        Some(ErrorCode::OperationInterrupted) => Error::new("timeout", "This took too long."),
        _ => changed_nothing(e),
    }
}

fn query(db: &Connection, plugin: &str, sql: &str, values: &[Value]) -> Result<Vec<Vec<Value>>> {
    check(plugin, sql)?;
    let mut q = db.prepare_cached(sql).map_err(failed)?;
    // The number of columns is only known with the first row, as `*` may have become more since the statement was prepared.
    let rows = q.query_map(params_from_iter(values.iter().map(to_sql)), |r| row_values(r, r.as_ref().column_count())).map_err(failed)?;
    rows.collect::<rusqlite::Result<_>>().map_err(failed)
}

/// A column of a run-time table: `c_<number>`, or one that the plugin gave a name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Col {
    Number(i64),
    Fixed(&'static str),
}
impl From<i64> for Col {
    fn from(n: i64) -> Self {
        Col::Number(n)
    }
}
impl From<&'static str> for Col {
    fn from(name: &'static str) -> Self {
        Col::Fixed(name)
    }
}
impl Col {
    fn sql(self) -> Result<String> {
        match self {
            Col::Number(n) => Ok(format!("c_{}", number(n)?)),
            Col::Fixed(name) => fixed(name).map(String::from),
        }
    }
}

fn number(n: i64) -> Result<i64> {
    if n > 0 { Ok(n) } else { Err(Error::internal(format!("tables and columns have numbers from 1 on, not {n}"))) }
}
fn is_number(name: &str, before: &str) -> Option<i64> {
    let n = name.strip_prefix(before)?;
    n.parse().ok().filter(|i: &i64| *i > 0 && i.to_string() == n)
}
fn fixed(name: &str) -> Result<&str> {
    let good = name.starts_with(|c: char| c.is_ascii_lowercase()) && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
    let taken = name.strip_prefix("c_").is_some_and(|n| n.chars().all(|c| c.is_ascii_digit()));
    // These already mean the number of the row.
    if !good || taken || name.contains("__") || ["rowid", "oid"].contains(&name) {
        return Err(Error::internal(format!("{name:?} cannot be the name of a column")));
    }
    Ok(name)
}

/// What a run-time table looks like at first. Its id columns are texts and never empty.
#[derive(Debug, Clone)]
pub struct NewTable {
    ids: Vec<&'static str>,
    columns: Vec<(Col, Kind, &'static str, Option<i64>)>,
}
impl NewTable {
    /// With one id.
    pub fn new(id: &'static str) -> Self {
        NewTable { ids: vec![id], columns: vec![] }
    }
    /// With two or three columns that are the id together, e.g. for pairs. Sorted by them, and without a hidden number (`WITHOUT ROWID`).
    pub fn keyed(ids: &[&'static str]) -> Self {
        NewTable { ids: ids.to_vec(), columns: vec![] }
    }
    /// A column that always has a value.
    pub fn needed(mut self, name: &'static str, kind: Kind) -> Self {
        self.columns.push((name.into(), kind, " NOT NULL", None));
        self
    }
    /// A whole number, `value` if a new row does not say.
    pub fn preset(mut self, name: &'static str, value: i64) -> Self {
        self.columns.push((name.into(), Kind::Integer, " NOT NULL DEFAULT ", Some(value)));
        self
    }
    /// A column that can be empty.
    pub fn optional(mut self, name: &'static str, kind: Kind) -> Self {
        self.columns.push((name.into(), kind, "", None));
        self
    }
    /// `c_<number>`, which can be empty, like those that [`Runtime::add_column`] adds.
    pub fn column(mut self, number: i64, kind: Kind) -> Self {
        self.columns.push((number.into(), kind, "", None));
        self
    }
}

/// A column as it is in the database.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FoundColumn {
    pub name: String,
    /// If it is `c_<number>`.
    pub number: Option<i64>,
    pub kind: Kind,
    pub id: bool,
    pub optional: bool,
}

/// Tables that the plugin makes, changes and drops while the server runs. They are called `<plugin>__t_<number>`. Everything belongs
/// to the open transaction: if it fails, the structure is as before too. See [`Tx::runtime`].
///
/// No setting says who may see them, and they are in no space: the plugin has to look after that.
pub struct Runtime<'a> {
    db: &'a Connection,
    plugin: &'static str,
}

impl<P: PluginInfo + Has<capability::DbDdl>> Tx<'_, P> {
    /// See [`Runtime`].
    pub fn runtime(&self) -> Runtime<'_> {
        Runtime { db: self.raw.db, plugin: P::MANIFEST.id }
    }
}

impl Runtime<'_> {
    fn run(&self, sql: &str) -> Result<()> {
        self.db.execute_batch(sql).map_err(|e| Error::internal(format!("{sql}: {e}")))
    }
    /// Several steps that belong together. Nothing is left of them if one fails and the plugin goes on.
    fn together(&self, f: impl FnOnce() -> Result<()>) -> Result<()> {
        self.run("SAVEPOINT structure")?;
        let result = f();
        self.run(if result.is_ok() { "RELEASE structure" } else { "ROLLBACK TO structure; RELEASE structure" })?;
        result
    }

    /// Its name, for own SQL.
    pub fn name(&self, table: i64) -> Result<String> {
        Ok(runtime_table(self.plugin, number(table)?))
    }

    /// Fails if the table exists.
    pub fn create(&self, table: i64, new: NewTable) -> Result<()> {
        let mut columns = vec![];
        for id in &new.ids {
            columns.push(format!("{} TEXT NOT NULL", fixed(id)?));
        }
        for (column, kind, more, value) in &new.columns {
            columns.push(format!("{} {}{more}{}", column.sql()?, kind.sql(), value.map(|v| v.to_string()).unwrap_or_default()));
        }
        let kind = match new.ids.len() {
            1 => "STRICT",
            2 | 3 => "STRICT, WITHOUT ROWID",
            n => return Err(Error::internal(format!("a table needs one to three id columns, not {n}"))),
        };
        self.run(&format!("CREATE TABLE {}({}, PRIMARY KEY({})) {kind}", self.name(table)?, columns.join(", "), new.ids.join(", ")))
    }
    /// It is empty in all rows.
    pub fn add_column(&self, table: i64, column: i64, kind: Kind) -> Result<()> {
        self.run(&format!("ALTER TABLE {} ADD COLUMN {} {}", self.name(table)?, Col::Number(column).sql()?, kind.sql()))
    }
    /// For good, with every index that uses it. This writes all rows again.
    pub fn drop_column(&self, table: i64, column: i64) -> Result<()> {
        let (name, column) = (self.name(table)?, Col::Number(column).sql()?);
        self.together(|| {
            for (index, columns) in self.found_indexes(&name)? {
                if columns.contains(&column) {
                    self.run(&format!("DROP INDEX {index}"))?;
                }
            }
            self.run(&format!("ALTER TABLE {name} DROP COLUMN {column}"))
        })
    }
    fn index(&self, table: i64, columns: &[Col]) -> Result<(String, Vec<String>)> {
        let columns = columns.iter().map(|c| c.sql()).collect::<Result<Vec<_>>>()?;
        // No column has a `$` in its name.
        Ok((format!("{}__by_{}", self.name(table)?, columns.join("$")), columns))
    }
    /// An index over these columns, in this order. Nothing happens if there is one.
    pub fn add_index(&self, table: i64, columns: &[Col]) -> Result<()> {
        let (index, columns) = self.index(table, columns)?;
        self.run(&format!("CREATE INDEX IF NOT EXISTS {index} ON {}({})", self.name(table)?, columns.join(", ")))
    }
    /// The one over exactly these columns. Nothing happens if there is none.
    pub fn drop_index(&self, table: i64, columns: &[Col]) -> Result<()> {
        self.run(&format!("DROP INDEX IF EXISTS {}", self.index(table, columns)?.0))
    }
    /// The table with all its rows. Nothing happens if there is none.
    pub fn drop(&self, table: i64) -> Result<()> {
        self.run(&format!("DROP TABLE IF EXISTS {}", self.name(table)?))
    }

    fn list<T>(&self, sql: &str, value: &str, f: impl FnMut(&rusqlite::Row) -> rusqlite::Result<T>) -> Result<Vec<T>> {
        let mut q = self.db.prepare_cached(sql).map_err(Error::internal)?;
        q.query_map([value], f).and_then(|r| r.collect()).map_err(Error::internal)
    }
    /// The numbers of all tables, smallest first.
    pub fn tables(&self) -> Result<Vec<i64>> {
        let start = format!("{}__t_", self.plugin.replace('-', "_"));
        let names = self.list("SELECT name FROM sqlite_schema WHERE type = 'table' AND substr(name, 1, length(?1)) = ?1", &start, |r| r.get::<_, String>(0))?;
        let mut found: Vec<_> = names.iter().filter_map(|n| is_number(n, &start)).collect();
        found.sort();
        Ok(found)
    }
    /// Empty if there is no such table.
    pub fn columns(&self, table: i64) -> Result<Vec<FoundColumn>> {
        let kind = |k: String| match &*k {
            "INTEGER" => Kind::Integer,
            "REAL" => Kind::Real,
            "BLOB" => Kind::Blob,
            _ => Kind::Text,
        };
        self.list("SELECT name, type, pk > 0, \"notnull\" = 0 FROM pragma_table_info(?1)", &self.name(table)?, |r| {
            let name: String = r.get(0)?;
            Ok(FoundColumn { number: is_number(&name, "c_"), name, kind: kind(r.get(1)?), id: r.get(2)?, optional: r.get(3)? })
        })
    }
    /// The columns of each index that [`add_index`](Self::add_index) made.
    pub fn indexes(&self, table: i64) -> Result<Vec<Vec<String>>> {
        Ok(self.found_indexes(&self.name(table)?)?.into_iter().map(|i| i.1).collect())
    }
    fn found_indexes(&self, table: &str) -> Result<Vec<(String, Vec<String>)>> {
        let names = self.list("SELECT name FROM pragma_index_list(?1) WHERE origin = 'c' ORDER BY name", table, |r| r.get::<_, String>(0))?;
        names.into_iter().map(|n| Ok((n.clone(), self.list("SELECT name FROM pragma_index_info(?1) ORDER BY seqno", &n, |r| r.get(0))?))).collect()
    }

    /// Changes rows with SQL that the plugin built: `INSERT`, `UPDATE` or `DELETE`. Gives back how many. Values belong into `values`, for
    /// `?1`, `?2`, .., and never into the text.
    ///
    /// It reaches run-time tables and all others of this plugin, but none of other plugins. **No check, `on_change` or `visible` is
    /// asked.** Files, search and sync follow.
    pub fn execute(&self, sql: &str, values: &[Value]) -> Result<usize> {
        check(self.plugin, sql)?;
        self.db.prepare_cached(sql).and_then(|mut q| q.execute(params_from_iter(values.iter().map(to_sql)))).map_err(failed)
    }
    /// Reads rows in the same way, as they are in this transaction.
    pub fn query(&self, sql: &str, values: &[Value]) -> Result<Vec<Vec<Value>>> {
        query(self.db, self.plugin, sql, values)
    }
}

/// See [`Cx::read`].
pub struct Reading<'a, P> {
    db: &'a Connection,
    plugin: PhantomData<P>,
}
impl<P: PluginInfo> Reading<'_, P> {
    /// Reads with SQL that the plugin built, from all its tables, no matter who may see a row. Values belong into `values`, for
    /// `?1`, `?2`, .., and never into the text.
    pub fn query(&self, sql: &str, values: &[Value]) -> Result<Vec<Vec<Value>>> {
        // The connection cannot write anyway. This only gives the same clear error with every version of SQLite.
        if sql_words(sql).next().is_some_and(|w| ["insert", "update", "delete", "replace"].iter().any(|x| w.eq_ignore_ascii_case(x))) {
            return Err(Error::internal(format!("cx.read can only read: {sql}")));
        }
        query(self.db, P::MANIFEST.id, sql, values)
    }
}

impl<P: PluginInfo> Cx<P> {
    /// Reads on a connection of its own, so that a slow query holds up nobody who writes. It sees everything that was saved before it
    /// began, and all of `f` sees the same state. After 30 seconds, queries end with `timeout`.
    pub async fn read<T, E, F>(&self, f: F) -> Result<T, E>
    where
        P: Has<capability::Db>,
        T: Send + 'static,
        E: From<Error> + Send + 'static,
        F: FnOnce(&Reading<P>) -> Result<T, E> + Send + 'static,
    {
        let result = Arc::new(Mutex::new(None));
        let to = result.clone();
        let work = Box::new(move |db: &Connection| {
            *to.lock().expect("not used elsewhere") = Some(f(&Reading { db, plugin: PhantomData }));
        });
        let done = self.context.host.read(self.context.scope.workspace, work).await;
        let result = result.lock().expect("not used elsewhere").take();
        match (result, done) {
            (Some(r), Ok(())) => r,
            (_, Err(e)) => Err(e.into()),
            (None, Ok(())) => Err(Error::internal("nothing was read").into()),
        }
    }

    /// Runs one `SELECT` that a user wrote, and that nobody has checked. It can only read the views and rows given here, and has limits.
    ///
    /// | Error | |
    /// |---|---|
    /// | `sql.mistake` | With the message of SQLite, and in `data.at` the place in the text if it is known |
    /// | `sql.forbidden` | It wants something that it may not have |
    /// | `sql.too_slow` | |
    /// | `sql.too_large` | The text, a value, or what it needs in memory |
    /// | `sql.busy` | Too many others are running |
    pub async fn foreign_sql(&self, query: ForeignSql) -> Result<ForeignReply>
    where
        P: Has<capability::DbDdl>,
    {
        self.context.host.foreign_sql(self.context.scope.workspace, P::MANIFEST.id, query).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_own_names() {
        for good in [
            "SELECT * FROM folio__t_1", "with x as (select 1) select * from x, FOLIO__PAGE", "INSERT INTO folio__t_1 VALUES(?1)", "update folio__page set a = 1", "DELETE FROM folio__t_2",
            "SELECT folio_key(c_1) FROM folio__t_1", "VALUES(1)",
        ] {
            assert_eq!(check("folio", good), Ok(()), "{good}");
        }
        for bad in [
            "SELECT * FROM cord__message", "SELECT 1 FROM folio__t_1 NATURAL JOIN CORD__MESSAGE", "SELECT * FROM \"cord__message\"", "SELECT * FROM [cord__message]", "SELECT * FROM'cord__message'",
            "SELECT * FROM main.cord__message", "SELECT 1/**/FROM/**/cord__message", "SELECT * FROM kernel__member", "SELECT * FROM _kernel_kv", "UPDATE _Sync_log SET v = 1", "SELECT * FROM sqlite_schema",
            "SELECT * FROM pragma_table_info('x')", "PRAGMA foreign_keys = 0", "DROP TABLE folio__t_1", "ATTACH 'x' AS y", "COMMIT", "", "SELECT * FROM my_folio__t_1", "SELECT * FROM é, cord__x",
        ] {
            assert_eq!(check("folio", bad).unwrap_err().code, "internal", "{bad}");
        }
        assert_eq!(check("my-notes", "SELECT * FROM my_notes__t_1"), Ok(()));
    }

    #[test]
    fn names_of_columns() {
        for bad in ["", "A", "a b", "a\"", "c_1", "c_", "rowid", "1a", "_a", "a__b", "é"] {
            assert!(fixed(bad).is_err(), "{bad}");
        }
        assert!([fixed("place"), fixed("c_x"), fixed("t2")].iter().all(Result::is_ok));
        assert!(Col::Number(0).sql().is_err() && Col::Number(-1).sql().is_err());
        assert_eq!((is_number("c_12", "c_"), is_number("c_012", "c_"), is_number("c_+1", "c_"), is_number("c_x", "c_")), (Some(12), None, None, None));
    }
}

