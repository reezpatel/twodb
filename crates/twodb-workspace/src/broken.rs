//! Keeps an incompatible synced plugin from preventing every other plugin from opening.
//!
//! db-sync deliberately refuses a stored table or column that is absent from the current schema.
//! Quarantine only the plugin that owns it: all of its stored sync tables are paused, its data
//! stays on disk, and its calls report `plugin.schema`. Other plugins and workspaces are unaffected.

use crate::Tables;
use db_sync::Schema;
use rusqlite::Connection;
use std::collections::BTreeSet;
use twodb_contract::Error;

/// A plugin whose stored schema cannot be opened by the current contract.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Broken {
    pub(crate) plugin: String,
    pub(crate) why: String,
    /// Every stored sync table of the plugin, including tables absent from its current contract.
    pub(crate) tables: BTreeSet<String>,
}

/// Only db-sync's explicit stored-table incompatibilities, not unrelated I/O or migration failures.
fn incompatible(error: &db_sync::Error) -> Option<&str> {
    let db_sync::Error::Schema(why) = error else { return None };
    let removed = (why.starts_with("table ") || why.starts_with("column ")) && why.ends_with(" is in the database but not in the schema");
    let changed = why.starts_with("table ") && why.contains(r#" cannot change from ""#) && why.ends_with(r#""; add a new one instead"#);
    (removed || changed).then_some(why.as_str())
}

/// The full table name in either form of db-sync's removal error.
fn table_name(why: &str) -> Option<&str> {
    if let Some(name) = why.strip_prefix("column ") { name.split('.').next() } else { why.strip_prefix("table ")?.split(' ').next() }
}

/// The plugin that owns the table named by db-sync's removal error. A completely removed table
/// has no current TableInfo, but its stored name still begins with the registered plugin id.
fn owner(tables: &Tables, name: &str) -> Option<String> {
    if let Some(owner) = tables.tables.iter().find(|t| t.sync && t.full_name() == name).map(|t| t.plugin.to_string()) {
        return Some(owner);
    }
    let plugin = name.split("__").next()?.replace('_', "-");
    let known = tables.tables.iter().any(|t| t.plugin == plugin) || tables.migrations.iter().any(|(p, _)| *p == plugin);
    known.then_some(plugin)
}

impl Tables {
    /// A schema without the synced tables and historical declarations of quarantined plugins.
    pub(crate) fn schema_without(&self, broken: &[Broken]) -> Schema {
        let mut kept = self.clone();
        kept.tables.retain(|t| !t.sync || !broken.iter().any(|b| b.plugin == t.plugin));
        let excluded = |name: &str| {
            let plugin = name.split("__").next().unwrap_or_default().replace('_', "-");
            broken.iter().any(|b| b.plugin == plugin)
        };
        kept.retired.retain(|name| !excluded(name));
        kept.shared.retain(|(name, _)| !excluded(name));
        kept.schema()
    }

    /// Identify one explicit stored-table incompatibility and collect all of that plugin's stored
    /// tables in one pass. Discovering tables one at a time would make retries depend on table order.
    pub(crate) fn broken_from(&self, conn: &Connection, error: &db_sync::Error) -> Result<Option<Broken>, Error> {
        let Some(why) = incompatible(error) else { return Ok(None) };
        let Some(name) = table_name(why) else { return Ok(None) };
        let Some(plugin) = owner(self, name) else { return Ok(None) };
        let prefix = format!("{}__", plugin.replace('-', "_"));
        let mut query = conn.prepare("SELECT name FROM _sync_schema WHERE c = 0 ORDER BY t").map_err(Error::internal)?;
        let names = query.query_map([], |r| r.get::<_, String>(0)).map_err(Error::internal)?;
        let tables = names
            .filter_map(|name| match name {
                Ok(name) if name.starts_with(&prefix) => Some(Ok(name)),
                Ok(_) => None,
                Err(e) => Some(Err(e)),
            })
            .collect::<std::result::Result<BTreeSet<_>, _>>()
            .map_err(Error::internal)?;
        Ok(Some(Broken { plugin, why: why.into(), tables }))
    }
}

pub(crate) fn error(broken: &Broken) -> Error {
    let mut error = Error::new("plugin.schema", format!("{} needs a schema migration before it can be used.", broken.plugin));
    error.detail = Some(broken.why.clone());
    error
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_explicit_stored_table_incompatibilities_are_quarantined() {
        let tables = Tables { tables: vec![test_table()], ..Default::default() };
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE _sync_schema(t INTEGER, c INTEGER, name TEXT); INSERT INTO _sync_schema VALUES(0, 0, 'example__item')",
        )
        .unwrap();
        let old = db_sync::Error::Schema("column example__item.retired is in the database but not in the schema".into());
        let broken = tables.broken_from(&db, &old).unwrap().unwrap();
        assert_eq!(broken.plugin, "example");
        assert_eq!(broken.tables, BTreeSet::from(["example__item".into()]));
        let changed =
            db_sync::Error::Schema("table example__item cannot change from \"id user:owner\" to \"id all\"; add a new one instead".into());
        assert_eq!(tables.broken_from(&db, &changed).unwrap().unwrap().plugin, "example");
        let unexpected = db_sync::Error::Schema("migration of example: failed".into());
        assert!(tables.broken_from(&db, &unexpected).unwrap().is_none());
        let other = db_sync::Error::Sqlite(rusqlite::Error::InvalidQuery);
        assert!(tables.broken_from(&db, &other).unwrap().is_none());
    }

    fn test_table() -> twodb_contract::TableInfo {
        use twodb_contract::prelude::*;
        mod example {
            use twodb_contract::prelude::*;
            contract!("example", tables = [ItemRow]);
            #[table(sync, visible = "workspace")]
            pub struct ItemRow {
                pub id: Id<ItemRow>,
            }
        }
        example::ItemRow::info()
    }
}
