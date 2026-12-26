//! SQL that is not made with `Query`: functions of a plugin, and queries that a user writes.
use crate::{Result, Value};
use std::{fmt, sync::Arc, time::Duration};

/// A function that a plugin adds to SQL. See `Registrar::sql_function`.
#[derive(Clone)]
pub struct SqlFunction {
    pub plugin: &'static str,
    pub name: &'static str,
    pub args: usize,
    #[allow(clippy::type_complexity)]
    pub run: Arc<dyn Fn(&[Value]) -> Result<Value> + Send + Sync>,
}
impl fmt::Debug for SqlFunction {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{}/{}", self.name, self.args)
    }
}

/// One `SELECT` that a user wrote. Everything else in here is made by the plugin.
#[derive(Debug, Clone, Default)]
pub struct ForeignSql {
    pub sql: String,
    /// Without the `:`, e.g. `("today", ..)` for `:today`. More than the query uses is fine.
    pub params: Vec<(String, Value)>,
    /// The numbers of the run-time tables that the views read. **Nothing in them may be private:** see the README.
    pub tables: Vec<i64>,
    /// What the user sees: a name, see [`good_foreign_name`], and the `SELECT` behind it.
    pub views: Vec<(String, String)>,
    /// Small tables that exist only for this query, e.g. with the names of people. The user sees them too.
    pub rows: Vec<NamedRows>,
    pub limits: ForeignLimits,
}

/// A table that exists only for one query.
#[derive(Debug, Clone, Default)]
pub struct NamedRows {
    pub name: String,
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Value>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ForeignLimits {
    pub time: Duration,
    pub rows: usize,
    /// Of one value, in bytes. A query with very many functions gets less.
    pub value: usize,
    /// Of what the user wrote, in bytes.
    pub sql: usize,
    /// Of all values together, in bytes. What comes after it is left out, like rows after the last one.
    pub reply: usize,
}
impl Default for ForeignLimits {
    fn default() -> Self {
        ForeignLimits { time: Duration::from_secs(2), rows: 1_000, value: 5_000_000, sql: 50_000, reply: 10_000_000 }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ForeignReply {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Value>>,
    /// There were more rows than the limits allow.
    pub more: bool,
}

/// Whether a view or table for a [`ForeignSql`] can have this name: letters, digits and `_`, but not `__`, and nothing that SQLite
/// knows itself. Columns can have any of these characters.
pub fn good_foreign_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    !name.is_empty()
        && name.chars().count() <= 100
        && name.chars().all(|c| c.is_alphanumeric() || c == '_')
        && !name.contains("__")
        && !["sqlite_", "pragma_", "_kernel_", "_sync_"].iter().any(|s| lower.starts_with(s))
        && !SQLITE_TABLES.contains(&&*lower)
}
/// They can be used in a query although no file has them.
#[doc(hidden)]
pub const SQLITE_TABLES: &[&str] =
    &["dbstat", "fts3", "fts3tokenize", "fts4", "fts4aux", "fts5", "fts5vocab", "geopoly", "json_each", "json_tree", "jsonb_each", "jsonb_tree", "rtree", "rtree_i32"];

/// The name of a table that is made while the server runs.
pub fn runtime_table(plugin: &str, number: i64) -> String {
    format!("{}__t_{number}", plugin.replace('-', "_"))
}

/// Every name in some SQL, and also keywords, numbers and words in texts. The names of our tables have only letters, digits
/// and `_`, and SQLite has no other way to write them. So a statement can only use a table directly if its name is one of these,
/// with small or capital letters. U+FEFF is a space for SQLite.
pub fn sql_words(sql: &str) -> impl Iterator<Item = &str> {
    sql.split(|c: char| c == '\u{feff}' || c.is_ascii() && !c.is_ascii_alphanumeric() && c != '_' && c != '$').filter(|w| !w.is_empty())
}
