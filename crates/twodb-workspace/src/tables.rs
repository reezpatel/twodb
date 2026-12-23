//! Creates the tables of the kernel and of all plugins, and changes them when they have grown.
use db_sync::{Schema, Table, Type};
use rusqlite::{Connection, OptionalExtension};
use std::collections::HashSet;
use twodb_contract::{ColumnInfo, Kind, Merge, TableInfo, Visible};

/// `0` is never true, so every edit from a device is refused.
const SERVER_ONLY: &str = "0";

type Fail = Box<dyn std::error::Error + Send + Sync>;

/// Everything the plugins store.
#[derive(Clone, Default)]
pub struct Tables {
    pub tables: Vec<TableInfo>,
    /// Plugin id, and its SQL in the order it was written. See `Registrar::migration`.
    pub migrations: Vec<(&'static str, Vec<&'static str>)>,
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
            for c in t.columns.iter().filter(|c| !c.id) {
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
                        schema = schema.grant(&[&from], &format!("SELECT '{kind}', {theirs} FROM {from} WHERE {user} = ?1"));
                    }
                    let table = table.scope(&kind, own);
                    match t.first_member_sql() {
                        Some(sql) => table.insert_if(&sql),
                        None => table,
                    }
                }
            };
            schema = schema.table(table);
            if t.spaces {
                schema = schema.table(Table::new(&t.space_table(), &["item", "space"]).parent(&name, "item").rule("EXISTS(SELECT 1 FROM kernel__space s WHERE s.id = r.space)"));
            }
        }
        schema
    }

    /// Everything else. Runs each time a file is opened, after the synced tables were created.
    pub(crate) fn install(&self, c: &Connection) -> Result<(), Fail> {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS _kernel_migration(plugin TEXT PRIMARY KEY, done INTEGER NOT NULL) STRICT;
             CREATE TABLE IF NOT EXISTS _kernel_kv(plugin TEXT, secret INTEGER, key TEXT, value BLOB NOT NULL, PRIMARY KEY(plugin, secret, key)) STRICT, WITHOUT ROWID;")?;
        drop_extras(&tx, "trigger")?;
        for (plugin, steps) in &self.migrations {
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
            for sql in &steps[done..] {
                tx.execute_batch(sql).map_err(|e| format!("migration of {plugin}: {sql}: {e}"))?;
            }
            tx.execute("INSERT OR REPLACE INTO _kernel_migration VALUES(?1, ?2)", (plugin, steps.len() as i64))?;
        }
        for t in self.tables.iter().filter(|t| !t.sync) {
            create_or_extend(&tx, t)?;
            if t.spaces {
                tx.execute_batch(&format!("CREATE TABLE IF NOT EXISTS {}(item TEXT, space TEXT, PRIMARY KEY(item, space)) STRICT, WITHOUT ROWID", t.space_table()))?;
            }
        }
        for t in &self.tables {
            extras(&tx, t)?;
        }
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

fn kind_sql(k: Kind) -> &'static str {
    match k {
        Kind::Text => "TEXT",
        Kind::Integer => "INTEGER",
        Kind::Real => "REAL",
        Kind::Blob => "BLOB",
    }
}

fn column_sql(c: &ColumnInfo) -> String {
    let rest = match c.kind {
        _ if c.nullable => "",
        Kind::Text => " NOT NULL DEFAULT ''",
        _ => " NOT NULL DEFAULT 0",
    };
    format!("{} {}{rest}", c.name, kind_sql(c.kind))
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
            Some(c) if kind_sql(c.kind) != kind || c.nullable == *not_null || c.id != *id => {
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

/// Indexes, and the clean-up that db-sync does not do itself.
fn extras(c: &Connection, t: &TableInfo) -> Result<(), Fail> {
    let name = t.full_name();
    let cascade = |parent: &str, child: &str, column: &str| {
        c.execute_batch(&format!("CREATE TRIGGER _kernel_{child}_cascade AFTER DELETE ON {parent} BEGIN DELETE FROM {child} WHERE {column} = OLD.id; END"))
    };
    let mut indexed: Vec<_> = t.columns.iter().filter(|c| c.index).map(|c| c.name).collect();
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
    for column in indexed.into_iter().filter(|c| Some(*c) != first_id) {
        c.execute_batch(&format!("CREATE INDEX IF NOT EXISTS _kernel_{name}_by_{column} ON {name}({column})"))?;
    }
    if t.spaces {
        let links = t.space_table();
        c.execute_batch(&format!("CREATE INDEX IF NOT EXISTS _kernel_{links}_by_space ON {links}(space)"))?;
        if !t.sync {
            cascade(&name, &links, "item")?;
        }
    }
    Ok(())
}
