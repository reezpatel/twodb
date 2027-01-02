//! Creates the tables of the kernel and of all plugins, and changes them when they have grown.
use crate::{
    jobs::{self, Schedule},
    push, search,
};
use db_sync::{Schema, Table, Type};
use rusqlite::{Connection, OptionalExtension};
use std::{
    collections::{HashMap, HashSet},
    time::Duration,
};
use twodb_contract::{ColumnInfo, Kind, Merge, SearchInfo, SqlFunction, TableInfo, Visible};

/// `0` is never true, so every edit from a device is refused.
const SERVER_ONLY: &str = "0";

pub(crate) type Fail = Box<dyn std::error::Error + Send + Sync>;

/// What the plugins need in every workspace.
#[derive(Clone, Default)]
pub struct Tables {
    pub tables: Vec<TableInfo>,
    pub searches: Vec<SearchInfo>,
    pub functions: Vec<SqlFunction>,
    /// Plugin id, and its SQL in the order it was written. See `Registrar::migration`.
    pub migrations: Vec<(&'static str, Vec<&'static str>)>,
    /// Stored sync tables removed deliberately by a plugin migration.
    pub retired: Vec<&'static str>,
    /// Explicit owner-to-workspace visibility upgrades: full table name and exact old kind.
    pub shared: Vec<(&'static str, &'static str)>,
    /// By plugin, invariants of its server-private tables, run on fresh and existing workspaces.
    pub schema: Vec<(&'static str, &'static str)>,
    /// Which plugins react to an event, by its name.
    pub listeners: HashMap<&'static str, Vec<&'static str>>,
    pub schedules: Vec<Schedule>,
    /// By plugin: the version of its contract, and the oldest one that apps may have.
    pub versions: HashMap<&'static str, (u64, u64)>,
}

/// The database of an app: the version and the synced tables of each contract it has.
pub fn app_schema(contracts: &[(&str, &[fn() -> TableInfo])]) -> Schema {
    let mut all = Tables::default();
    for (version, tables) in contracts {
        for t in tables.iter().map(|t| t()) {
            all.versions.insert(t.plugin, (version_number(version), 0));
            all.tables.push(t);
        }
    }
    all.schema()
}
/// Later versions have higher numbers.
pub fn version_number(version: &str) -> u64 {
    let mut parts =
        version.split(['-', '+']).next().unwrap_or_default().split('.').map(|p| p.parse::<u64>().unwrap_or(0).min((1 << 20) - 1));
    let mut part = || parts.next().unwrap_or(0);
    part() << 40 | part() << 20 | part()
}

impl Tables {
    /// The synced part.
    pub(crate) fn schema(&self) -> Schema {
        // The kernel's own tables. Apps have them offline, but only the server changes them.
        let mut schema = Schema::new()
            // One row. The owner is a column here, so there is always exactly one.
            .table(Table::new("kernel__workspace", &["id"]).text("name").text("owner").rule(SERVER_ONLY))
            .table(Table::new("kernel__member", &["user"]).integer("joined").rule(SERVER_ONLY))
            .table(Table::new("kernel__space", &["id"]).text("name").rule(SERVER_ONLY));
        let mut grants = HashSet::new();
        // Parents first, as db-sync wants it.
        let is_child = |t: &&TableInfo| matches!(t.visible, Visible::Parent { .. });
        let synced = || self.tables.iter().filter(|t| t.sync);
        for t in synced().filter(|t| !is_child(t)).chain(synced().filter(is_child)) {
            let name = t.full_name();
            let mut table = Table::new(&name, &t.id_columns().collect::<Vec<_>>());
            for c in t.columns.iter().chain(t.storage).filter(|c| !c.id) {
                table = add(table, c);
            }
            table = match t.visible {
                Visible::Workspace | Visible::Server => table,
                Visible::Owner => table.scope("user", t.owner.unwrap_or_default()),
                Visible::Parent { parent, own } => table.parent(&parent().full_name(), own),
                Visible::Members { members, theirs, own } => {
                    let members = members();
                    let (from, user) = (members.full_name(), members.owner.unwrap_or_default());
                    let kind = format!("{from}__{theirs}");
                    if grants.insert(kind.clone()) {
                        schema = schema.grant_of(&kind, &[&from], &format!("SELECT '{kind}', {theirs} FROM {from} WHERE {user} = ?1"));
                    }
                    let table = table.scope(&kind, own);
                    match t.first_member_sql() {
                        Some(sql) => table.insert_if(&sql),
                        None => table,
                    }
                }
            };
            if let Some(files) = t.files_sql() {
                table = table.rule(&files);
            }
            if let Some((column, days)) = t.window {
                table = table.window(column, Duration::from_secs(days as u64 * 24 * 3600));
            }
            let (version, minimum) = self.versions.get(t.plugin).copied().unwrap_or_default();
            schema = schema.table(table.version(version).minimum(minimum));
            if t.spaces {
                schema = schema.table(
                    Table::new(&t.space_table(), &["item", "space"])
                        .parent(&name, "item")
                        .rule("EXISTS(SELECT 1 FROM kernel__space s WHERE s.id = r.space)"),
                );
            }
        }
        for name in &self.retired {
            schema = schema.retired(name);
        }
        for (name, old) in &self.shared {
            schema = schema.share(name, old);
        }
        schema
    }

    /// What is wrong with the searches.
    pub fn search_problems(&self) -> Vec<String> {
        let mut problems: Vec<_> = self.searches.iter().flat_map(search::problems).collect();
        for (i, s) in self.searches.iter().enumerate() {
            if self.searches[..i].iter().any(|o| o.table.full_name() == s.table.full_name()) {
                problems.push(format!("{} has two searches; use one with all columns", s.table.full_name()));
            }
        }
        problems
    }

    /// Runs pending migrations only for plugins that explicitly retire a synced table. This lets
    /// their migration remove obsolete data before db-sync checks the tombstone. Other plugins
    /// keep the historical post-open migration ordering.
    pub(crate) fn migrate_retired(&self, c: &Connection) -> Result<(), Fail> {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS _kernel_migration(plugin TEXT PRIMARY KEY, done INTEGER NOT NULL) STRICT")?;
        let existing: bool =
            tx.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = '_sync_hub')", [], |r| r.get(0))?;
        for (plugin, steps) in &self.migrations {
            let prefix = format!("{}__", plugin.replace('-', "_"));
            if !self.retired.iter().any(|name| name.starts_with(&prefix)) {
                continue;
            }
            let done: Option<i64> =
                tx.query_row("SELECT done FROM _kernel_migration WHERE plugin = ?1", [plugin], |r| r.get(0)).optional()?;
            // An existing database from before migration markers must run data migrations. A
            // fresh one has no legacy rows and starts at the newest step.
            let done = done.unwrap_or(if existing { 0 } else { steps.len() as i64 }) as usize;
            if done > steps.len() {
                return Err(format!("{plugin}: the data was last used by a newer version of the plugin").into());
            }
            if done < steps.len() {
                // They would get in the way, e.g. a column with an index cannot be removed.
                drop_extras(&tx, "index")?;
            }
            for sql in &steps[done..] {
                tx.execute_batch(sql).map_err(|e| format!("migration of {plugin}: {sql}: {e}"))?;
            }
            tx.execute("INSERT OR REPLACE INTO _kernel_migration VALUES(?1, ?2)", (plugin, steps.len() as i64))?;
        }
        Ok(tx.commit()?)
    }

    /// Everything else. Runs each time a file is opened, after the synced tables were created.
    pub(crate) fn install(&self, c: &Connection) -> Result<(), Fail> {
        self.install_except(c, &[])
    }

    /// Does not run migrations of quarantined plugins or create their private tables.
    pub(crate) fn install_except(&self, c: &Connection, excluded: &[crate::broken::Broken]) -> Result<(), Fail> {
        let skip = |plugin: &str| excluded.iter().any(|b| b.plugin == plugin);
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS _kernel_migration(plugin TEXT PRIMARY KEY, done INTEGER NOT NULL) STRICT;
             CREATE TABLE IF NOT EXISTS _kernel_kv(plugin TEXT, secret INTEGER, key TEXT, value BLOB NOT NULL, PRIMARY KEY(plugin, secret, key)) STRICT, WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS _kernel_deleting(space TEXT PRIMARY KEY) STRICT;
             -- `place` is the row and column a file belongs to, or empty if it can have none any more.
             CREATE TABLE IF NOT EXISTS _kernel_file(id TEXT PRIMARY KEY, plugin TEXT NOT NULL, place TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '',
               size INTEGER NOT NULL DEFAULT 0, stored INTEGER NOT NULL DEFAULT 0, link_until INTEGER, deleted INTEGER) STRICT;")?;
        tx.execute_batch(jobs::TABLES)?;
        tx.execute_batch(push::TABLES)?;
        let mut outdated = search::outdated(&tx, &self.searches)?;
        drop_extras(&tx, "trigger")?;
        for (plugin, steps) in &self.migrations {
            if skip(plugin) {
                continue;
            }
            let done = tx.query_row("SELECT done FROM _kernel_migration WHERE plugin = ?1", [plugin], |r| r.get(0)).optional()?;
            // A new file starts with the newest tables, so there is nothing to change.
            let done = done.unwrap_or(steps.len() as i64) as usize;
            if done > steps.len() {
                return Err(format!("{plugin}: the data was last used by a newer version of the plugin").into());
            }
            if done < steps.len() {
                // They would get in the way, e.g. a column with an index cannot be removed.
                drop_extras(&tx, "index")?;
            }
            if done < steps.len() {
                // Without triggers, the searches do not notice what it does.
                outdated
                    .extend(self.searches.iter().filter(|s| s.table.plugin == *plugin && s.uses_server_table()).map(|s| s.index_name()));
            }
            for sql in &steps[done..] {
                tx.execute_batch(sql).map_err(|e| format!("migration of {plugin}: {sql}: {e}"))?;
            }
            tx.execute("INSERT OR REPLACE INTO _kernel_migration VALUES(?1, ?2)", (plugin, steps.len() as i64))?;
        }
        for t in self.tables.iter().filter(|t| !t.sync && !skip(t.plugin)) {
            create_or_extend(&tx, t)?;
            if t.spaces {
                tx.execute_batch(&format!(
                    "CREATE TABLE IF NOT EXISTS {}(item TEXT, space TEXT, PRIMARY KEY(item, space)) STRICT, WITHOUT ROWID",
                    t.space_table()
                ))?;
            }
        }
        let mut wanted = HashSet::new();
        // Plugin migrations run before these invariants; the synced tables already exist.
        for (plugin, sql) in &self.schema {
            if skip(plugin) {
                continue;
            }
            tx.execute_batch(sql).map_err(|e| format!("schema invariant: {sql}: {e}"))?;
        }
        for t in &self.tables {
            if skip(t.plugin) {
                continue;
            }
            extras(&tx, t, &mut wanted)?;
            follow_files(&tx, t)?;
        }
        drop_unused_indexes(&tx, &wanted)?;
        search::install(&tx, &self.searches, &outdated)?;
        tx.execute_batch(
            "CREATE INDEX IF NOT EXISTS _kernel_file_deleted ON _kernel_file(deleted) WHERE deleted IS NOT NULL;
             CREATE INDEX IF NOT EXISTS _kernel_file_open ON _kernel_file(link_until) WHERE link_until IS NOT NULL;",
        )?;
        tx.execute_batch(jobs::INDEXES)?;
        Ok(tx.commit()?)
    }
}

fn add(t: Table, c: &ColumnInfo) -> Table {
    let kind = match c.kind {
        Kind::Text => Type::Text,
        Kind::Integer => Type::Integer,
        Kind::Real => Type::Real,
        Kind::Blob => Type::Blob,
    };
    match (c.merge, kind) {
        (Merge::Max, _) => t.max(c.name),
        (Merge::Sum, _) => t.sum(c.name),
        _ if c.nullable => t.nullable(c.name, kind),
        (_, Type::Text) => t.text(c.name),
        (_, Type::Integer) => t.integer(c.name),
        (_, Type::Real) => t.real(c.name),
        (_, Type::Blob) => t.nullable(c.name, kind),
    }
}

fn column_sql(c: &ColumnInfo) -> String {
    let rest = match c.kind {
        _ if c.nullable => "",
        Kind::Text => " NOT NULL DEFAULT ''",
        _ => " NOT NULL DEFAULT 0",
    };
    format!("{} {}{rest}", c.name, c.kind.sql())
}

fn create_or_extend(c: &Connection, t: &TableInfo) -> Result<(), Fail> {
    let name = t.full_name();
    let mut q = c.prepare("SELECT name, type, \"notnull\", pk > 0 FROM pragma_table_info(?1)")?;
    let found: Vec<(String, String, bool, bool)> =
        q.query_map([&name], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<Result<_, _>>()?;
    if found.is_empty() {
        let columns: Vec<_> = t.columns.iter().map(column_sql).collect();
        let ids: Vec<_> = t.id_columns().collect();
        c.execute_batch(&format!("CREATE TABLE {name}({}, PRIMARY KEY({})) STRICT", columns.join(", "), ids.join(", ")))?;
        return Ok(());
    }
    for (column, kind, not_null, id) in &found {
        match t.columns.iter().find(|c| c.name == column) {
            None => return Err(format!("{name}.{column} is in the database but not in the table; remove it with a migration").into()),
            Some(c) if c.kind.sql() != kind || c.nullable == *not_null || c.id != *id => {
                return Err(format!("{name}.{column} has another type in the database; change it with a migration").into());
            }
            Some(_) => {}
        }
    }
    for column in t.columns.iter().filter(|c| !found.iter().any(|f| f.0 == c.name)) {
        if column.id {
            return Err(format!("{name}.{} is a new part of the id; add it with a migration", column.name).into());
        }
        c.execute_batch(&format!("ALTER TABLE {name} ADD COLUMN {}", column_sql(column)))?;
    }
    Ok(())
}

/// `extras` makes them again.
fn drop_extras(c: &Connection, kind: &str) -> Result<(), Fail> {
    let mut q = c.prepare("SELECT name FROM sqlite_schema WHERE type = ?1 AND name GLOB '_kernel_*'")?;
    let names: Vec<String> = q.query_map([kind], |r| r.get(0))?.collect::<Result<_, _>>()?;
    for name in names {
        c.execute_batch(&format!("DROP {kind} {name}"))?;
    }
    Ok(())
}

/// They would make every change slower for nothing.
fn drop_unused_indexes(c: &Connection, wanted: &HashSet<String>) -> Result<(), Fail> {
    let mut q = c.prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND name GLOB '_kernel_*_by_*'")?;
    let names: Vec<String> = q.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
    for name in names.iter().filter(|n| !wanted.contains(*n)) {
        c.execute_batch(&format!("DROP INDEX {name}"))?;
    }
    Ok(())
}

/// Keeps `_kernel_file` up to date, no matter who changes a row: a plugin, a device or a cascade.
fn follow_files(c: &Connection, t: &TableInfo) -> Result<(), Fail> {
    let (name, plugin) = (t.full_name(), t.plugin);
    for f in t.file_columns() {
        let (old, new) = (t.file_place_sql("OLD", f), t.file_place_sql("NEW", f));
        // A pending file can be promoted within its own row in the same statement. Ownership
        // cannot be taken from another row or from a column which did not already own it.
        let move_within_row = t
            .file_columns()
            .map(|other| {
                let place = t.file_place_sql("OLD", other);
                format!("OLD.{other} = excluded.id AND _kernel_file.place = {place}")
            })
            .collect::<Vec<_>>()
            .join(" OR ");
        let acquire = |previous: &str| {
            format!(
                "INSERT INTO _kernel_file(id, plugin, place) SELECT NEW.{f}, '{plugin}', {new} WHERE coalesce(NEW.{f}, '') <> ''
             ON CONFLICT(id) DO UPDATE SET deleted = NULL, place = excluded.place
               WHERE place = excluded.place{previous};"
            )
        };
        let take = acquire("");
        let transfer = acquire(&format!(" OR ({move_within_row})"));
        c.execute_batch(&format!(
            "CREATE TRIGGER _kernel_{name}_{f}_new AFTER INSERT ON {name} BEGIN {take} END;
             CREATE TRIGGER _kernel_{name}_{f}_changed AFTER UPDATE OF {f} ON {name} WHEN NEW.{f} IS NOT OLD.{f} BEGIN
               UPDATE _kernel_file SET deleted = unixepoch() WHERE id = OLD.{f} AND place = {old}; {transfer} END;
             CREATE TRIGGER _kernel_{name}_{f}_gone AFTER DELETE ON {name} BEGIN
               UPDATE _kernel_file SET deleted = unixepoch(), place = '' WHERE id = OLD.{f} AND place = {old}; END;"
        ))?;
    }
    Ok(())
}

/// Indexes, and the clean-up that db-sync does not do itself. The names of the indexes go to `wanted`.
fn extras(c: &Connection, t: &TableInfo, wanted: &mut HashSet<String>) -> Result<(), Fail> {
    let name = t.full_name();
    let mut index = |table: &str, columns: &[&str]| {
        // No column has a `$` in its name.
        let index = format!("_kernel_{table}_by_{}", columns.join("$"));
        c.execute_batch(&format!("CREATE INDEX IF NOT EXISTS {index} ON {table}({})", columns.join(", ")))?;
        wanted.insert(index);
        Ok::<_, Fail>(())
    };
    let cascade = |parent: &str, child: &str, column: &str| {
        c.execute_batch(&format!(
            "CREATE TRIGGER _kernel_{child}_cascade AFTER DELETE ON {parent} BEGIN DELETE FROM {child} WHERE {column} = OLD.id; END"
        ))
    };
    // An index over several columns also serves for the first one.
    let covered = |column: &str| t.indexes.iter().any(|i| i[0] == column);
    let mut indexed: Vec<_> = t.columns.iter().filter(|c| c.index && !covered(c.name)).map(|c| c.name).collect();
    // But these are needed alone: devices get their rows in the order of `_id`, page by page.
    indexed.extend(t.owner);
    match t.visible {
        Visible::Members { own, .. } => indexed.push(own),
        Visible::Parent { parent, own } => {
            indexed.push(own);
            if !t.sync {
                cascade(&parent().full_name(), &name, own)?;
            }
        }
        _ => {}
    }
    let first_id = t.id_columns().next();
    for columns in t.indexes {
        index(&name, columns)?;
    }
    for column in indexed.into_iter().filter(|c| Some(*c) != first_id) {
        index(&name, &[column])?;
    }
    if t.spaces {
        let links = t.space_table();
        index(&links, &["space"])?;
        if !t.sync {
            cascade(&name, &links, "item")?;
        }
    }
    Ok(())
}
