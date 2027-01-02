use crate::{Error, Result};

/// How two devices' changes to the same column are combined.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Merge {
    /// The latest edit wins.
    Last,
    /// The highest value wins, e.g. a read position.
    Max,
    /// All additions and subtractions count, e.g. a stock quantity.
    Sum,
}

/// Which group of users a row belongs to.
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Scope {
    /// Everyone.
    All,
    /// `kind:<value of column>`, e.g. `conv:c1`. Kind `user` is built in.
    Column { kind: String, column: String },
    /// The same as the parent row.
    Parent,
}

#[derive(Clone, Debug)]
pub struct Column {
    pub(crate) name: String,
    decl: String,
    pub(crate) merge: Merge,
}

#[derive(Clone, Debug)]
pub struct Parent {
    pub(crate) table: String,
    pub(crate) column: String,
}

/// Tables changed by opening a stored schema.
pub(crate) struct Installed {
    /// New tables or tables with new columns.
    pub(crate) grown: Vec<usize>,
    /// Tables whose exact old owner-only kind was explicitly widened now.
    pub(crate) shared: Vec<usize>,
}

#[derive(Clone, Debug)]
pub struct Table {
    pub(crate) name: String,
    pub(crate) columns: Vec<Column>,
    pub(crate) id: Vec<String>,
    pub(crate) scope: Scope,
    pub(crate) parent: Option<Parent>,
    pub(crate) rule: Option<String>,
    pub(crate) insert_if: Option<String>,
    /// Column and milliseconds.
    pub(crate) window: Option<(String, i64)>,
    version: u64,
    minimum: u64,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Type {
    Text,
    Integer,
    Real,
    Blob,
}

impl Column {
    /// What must be the same on hub and device.
    pub(crate) fn kind(&self) -> String {
        let merge = match self.merge {
            Merge::Last => "last",
            Merge::Max => "max",
            Merge::Sum => "sum",
        };
        format!("{} {merge}", self.decl)
    }
}

impl Table {
    /// What must be the same on hub and device: the id and who gets the rows.
    pub(crate) fn kind(&self) -> String {
        let scope = match (&self.scope, &self.parent) {
            (Scope::Column { kind, column }, _) => format!("{kind}:{column}"),
            (Scope::Parent, Some(p)) => format!("parent {}.{}", p.table, p.column),
            _ => "all".into(),
        };
        format!("{} {scope}", self.id.join(","))
    }

    /// `id` lists the id columns. They must be text and cannot change later.
    pub fn new(name: &str, id: &[&str]) -> Self {
        let mut t = Table {
            name: name.into(),
            columns: vec![],
            id: id.iter().map(|s| s.to_string()).collect(),
            scope: Scope::All,
            parent: None,
            rule: None,
            insert_if: None,
            window: None,
            version: 0,
            minimum: 0,
        };
        for c in id {
            t = t.text(c);
        }
        t
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    fn column(mut self, name: &str, decl: &str, merge: Merge) -> Self {
        self.columns.push(Column { name: name.into(), decl: decl.into(), merge });
        self
    }
    pub fn text(self, name: &str) -> Self {
        self.column(name, "TEXT NOT NULL DEFAULT ''", Merge::Last)
    }
    pub fn integer(self, name: &str) -> Self {
        self.column(name, "INTEGER NOT NULL DEFAULT 0", Merge::Last)
    }
    pub fn real(self, name: &str) -> Self {
        self.column(name, "REAL NOT NULL DEFAULT 0", Merge::Last)
    }
    pub fn nullable(self, name: &str, ty: Type) -> Self {
        let decl = match ty {
            Type::Text => "TEXT",
            Type::Integer => "INTEGER",
            Type::Real => "REAL",
            Type::Blob => "BLOB",
        };
        self.column(name, decl, Merge::Last)
    }
    /// An integer where the highest value wins.
    pub fn max(self, name: &str) -> Self {
        self.column(name, "INTEGER NOT NULL DEFAULT 0", Merge::Max)
    }
    /// An integer where every change is added up.
    pub fn sum(self, name: &str) -> Self {
        self.column(name, "INTEGER NOT NULL DEFAULT 0", Merge::Sum)
    }

    /// Only users with the scope `kind:<value of column>` get the row.
    pub fn scope(mut self, kind: &str, column: &str) -> Self {
        self.scope = Scope::Column { kind: kind.into(), column: column.into() };
        self
    }
    /// The row belongs to a parent: same scope, and deleted with it. One level only.
    pub fn parent(mut self, table: &str, column: &str) -> Self {
        self.scope = Scope::Parent;
        self.parent = Some(Parent { table: table.into(), column: column.into() });
        self
    }
    /// Extra condition for changes from devices. `r` is the row, `?1` the user. It must hold
    /// before and after the change. Users can never change rows outside their scopes.
    pub fn rule(mut self, sql: &str) -> Self {
        self.rule = Some(sql.into());
        self
    }
    /// Replaces the scope check for *new* rows, for rows that create their own scope (a new
    /// conversation and its members). Checked after the row was added; `r` and `?1` as above.
    pub fn insert_if(mut self, sql: &str) -> Self {
        self.insert_if = Some(sql.into());
        self
    }

    /// Devices only keep rows whose `column` (milliseconds since 1970) is not older than this. The hub
    /// keeps all. Users may still change older rows. Children follow their parent. Set it on the hub.
    pub fn window(mut self, column: &str, time: std::time::Duration) -> Self {
        self.window = Some((column.into(), time.as_millis().min(i64::MAX as u128 / 4) as i64));
        self
    }
    /// The version of the app's definition. Only compared with `minimum`.
    pub fn version(mut self, n: u64) -> Self {
        self.version = n;
        self
    }
    /// On the hub: for apps with an older `version`, this table waits (`Reason::AppOutdated`).
    pub fn minimum(mut self, version: u64) -> Self {
        self.minimum = version;
        self
    }
    pub(crate) fn versions(&self) -> (u64, u64) {
        (self.version, self.minimum)
    }

    pub(crate) fn is_id(&self, column: usize) -> bool {
        self.id.contains(&self.columns[column].name)
    }
    pub(crate) fn names(&self, columns: &[usize]) -> String {
        let v: Vec<_> = columns.iter().map(|c| self.columns[*c].name.as_str()).collect();
        v.join(",")
    }
    pub(crate) fn all(&self) -> Vec<usize> {
        (0..self.columns.len()).collect()
    }
    /// SQL for the row's id as one text value.
    pub(crate) fn id_sql(&self, row: &str) -> String {
        let v: Vec<_> = self.id.iter().map(|c| format!("{row}.{c}")).collect();
        v.join("||char(31)||")
    }
    pub(crate) fn id_where(&self) -> String {
        let v: Vec<_> = self.id.iter().enumerate().map(|(i, c)| format!("{c}=?{}", i + 1)).collect();
        v.join(" AND ")
    }
    fn create_sql(&self) -> String {
        let cols: Vec<_> = self.columns.iter().map(|c| format!("{} {}", c.name, c.decl)).collect();
        // An explicit integer key, because VACUUM may renumber an implicit one.
        format!("CREATE TABLE {}({}, _id INTEGER PRIMARY KEY, UNIQUE({})) STRICT;", self.name, cols.join(", "), self.id.join(","))
    }
    /// Ids cannot change, and cannot be empty or contain the separator.
    pub(crate) fn guard_sql(&self) -> String {
        let n = &self.name;
        let changed: Vec<_> = self.id.iter().map(|c| format!("NEW.{c} IS NOT OLD.{c}")).collect();
        let bad: Vec<_> = self.id.iter().map(|c| format!("NEW.{c}='' OR instr(NEW.{c},char(31))")).collect();
        format!(
            "CREATE TRIGGER _sync_{n}_id BEFORE UPDATE OF {} ON {n} WHEN {} BEGIN SELECT RAISE(ABORT,'ids cannot change'); END;
             CREATE TRIGGER _sync_{n}_new BEFORE INSERT ON {n} WHEN {} BEGIN SELECT RAISE(ABORT,'invalid id'); END;",
            self.id.join(","),
            changed.join(" OR "),
            bad.join(" OR ")
        )
    }
}

/// Which scopes a user has. `sql` returns `(kind, key)` for user `?1` and is run again when one
/// of the `tables` it reads has changed.
#[derive(Clone, Debug)]
pub struct Grant {
    /// The only kind it gives, if known.
    pub(crate) kind: Option<String>,
    pub(crate) sql: String,
    pub(crate) tables: Vec<String>,
}

/// All synced tables. Later versions may add tables and columns, but never remove, rename or change
/// them. `Hub::open` and `Device::open` check this. The order does not matter, except that a parent
/// comes before its children. Hub and devices match tables and columns by name, so an app may leave
/// out what it does not need.
#[derive(Clone, Debug, Default)]
pub struct Schema {
    pub(crate) tables: Vec<Table>,
    /// Stored tables intentionally removed by a plugin migration. Their stable sync slots stay
    /// reserved, but no physical table or trigger is created for them.
    pub(crate) retired: std::collections::HashSet<String>,
    /// Tables explicitly widened from one owner's rows to the workspace, with their exact old kind.
    pub(crate) shared: std::collections::HashMap<String, String>,
    pub(crate) grants: Vec<Grant>,
    pub(crate) labels: Vec<String>,
}

impl Schema {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn table(mut self, t: Table) -> Self {
        self.tables.push(t);
        self
    }
    /// Declares a table that a once-only plugin migration intentionally removes. It must no longer
    /// be a live table. The stored sync id stays reserved so unrelated table ids never change.
    pub fn retired(mut self, name: &str) -> Self {
        self.retired.insert(name.into());
        self
    }
    /// Declares a deliberate owner-to-workspace visibility change. `old` is the exact stored table
    /// kind, for example `id user:owner_id`; the current table must have the same ids and scope `all`.
    /// Existing rows are replayed by a hub and completely reloaded by devices, which keep unsent edits.
    /// This is a schema declaration, not an SQL migration: do not edit `_sync_schema` directly.
    pub fn share(mut self, table: &str, old: &str) -> Self {
        self.shared.insert(table.into(), old.into());
        self
    }
    pub fn grant(mut self, tables: &[&str], sql: &str) -> Self {
        self.grants.push(Grant { kind: None, sql: sql.into(), tables: tables.iter().map(|s| s.to_string()).collect() });
        self
    }
    /// The same for a query that gives only scopes of this kind. If one of its tables has to wait,
    /// tables with other kinds do not wait with it.
    pub fn grant_of(mut self, kind: &str, tables: &[&str], sql: &str) -> Self {
        self = self.grant(tables, sql);
        self.grants.last_mut().expect("just added").kind = Some(kind.into());
        self
    }
    /// A scope kind that only filters and never protects, such as `space`. Every user may use
    /// all its values; each device picks the ones it wants with `Device::select`.
    pub fn label(mut self, kind: &str) -> Self {
        self.labels.push(kind.into());
        self
    }

    pub(crate) fn index(&self, table: &str) -> usize {
        self.tables.iter().position(|t| t.name == table).expect("checked by validate")
    }
    pub(crate) fn children<'a>(&'a self, table: &'a str) -> impl Iterator<Item = (usize, &'a Table, &'a str)> {
        self.tables.iter().enumerate().filter_map(move |(i, t)| match &t.parent {
            Some(p) if p.table == table => Some((i, t, p.column.as_str())),
            _ => None,
        })
    }
    pub(crate) fn parent_of<'a>(&'a self, t: &'a Table) -> Option<(usize, &'a Table, &'a str)> {
        t.parent.as_ref().map(|p| {
            let i = self.index(&p.table);
            (i, &self.tables[i], p.column.as_str())
        })
    }
    pub(crate) fn is_label(&self, scope: &str) -> bool {
        scope.split_once(':').is_some_and(|(k, _)| self.labels.iter().any(|l| l == k))
    }
    /// SQL for the row's scope; NULL if its parent is missing.
    pub(crate) fn scope_sql(&self, t: &Table, row: &str) -> String {
        match &t.scope {
            Scope::All => "'all'".into(),
            Scope::Column { kind, column } => format!("'{kind}:'||{row}.{column}"),
            Scope::Parent => {
                let (_, p, column) = self.parent_of(t).expect("checked by validate");
                format!("(SELECT {} FROM {} p WHERE p.{}={row}.{column})", self.scope_sql(p, "p"), p.name, p.id[0])
            }
        }
    }
    /// Whether a row is new enough for devices. Decides what is sent, not what is allowed.
    pub(crate) fn window_sql(&self, t: &Table, row: &str) -> Option<String> {
        let new_enough = |t: &Table, row: &str| t.window.as_ref().map(|(c, ms)| format!("{row}.{c}>=_sync_since({ms})"));
        match self.parent_of(t) {
            Some((_, p, column)) => {
                new_enough(p, "p").map(|w| format!("EXISTS(SELECT 1 FROM {} p WHERE p.{}={row}.{column} AND {w})", p.name, p.id[0]))
            }
            None => new_enough(t, row),
        }
    }
    /// The row's scope, or NULL if the row is too old for devices.
    pub(crate) fn shown_sql(&self, t: &Table, row: &str) -> String {
        let scope = self.scope_sql(t, row);
        match self.window_sql(t, row) {
            Some(ok) => format!("CASE WHEN {ok} THEN {scope} END"),
            None => scope,
        }
    }
    /// Whether changing this column can take the row to or from devices.
    pub(crate) fn moves(&self, t: &Table, column: &str) -> bool {
        matches!(&t.scope, Scope::Column { column: c, .. } if c == column) || t.window.as_ref().is_some_and(|(c, _)| c == column)
    }
    pub(crate) fn grants_from(&self, table: usize) -> bool {
        self.grants.iter().any(|g| g.tables.contains(&self.tables[table].name))
    }
    /// The kind of scope a table's rows have, and a condition for one key (`?1`).
    pub(crate) fn scope_filter(&self, t: &Table) -> (String, String) {
        match &t.scope {
            Scope::All => ("all".into(), "?1=?1".into()),
            Scope::Column { kind, column } => (kind.clone(), format!("{column}=?1")),
            Scope::Parent => {
                let (_, p, column) = self.parent_of(t).expect("checked by validate");
                let (kind, w) = self.scope_filter(p);
                (kind, format!("{column} IN(SELECT {} FROM {} WHERE {w})", p.id[0], p.name))
            }
        }
    }

    pub(crate) fn validate(&self) -> Result<()> {
        let err = |m: String| Err(Error::Schema(m));
        let ok = |s: &str| {
            s.starts_with(|c: char| c.is_ascii_lowercase()) && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
        };
        if self.tables.len() > 255 {
            return err("more than 255 tables".into());
        }
        for (name, old) in &self.shared {
            let Some(t) = self.tables.iter().find(|t| t.name == *name) else {
                return err(format!("share reads unknown table {name}"));
            };
            let new = t.kind();
            let Some((old_id, old_scope)) = old.rsplit_once(' ') else {
                return err(format!("cannot share {name} from {old:?}"));
            };
            if old_scope.strip_prefix("user:").is_none_or(str::is_empty) || new != format!("{old_id} all") {
                return err(format!("table {name} can only be shared from its exact owner kind to the same ids with scope all"));
            }
        }
        for name in &self.retired {
            if !ok(name) {
                return err(format!("bad retired table name {name:?}"));
            }
        }
        for (i, t) in self.tables.iter().enumerate() {
            let n = &t.name;
            if self.retired.contains(n) {
                if !ok(n) {
                    return err(format!("bad retired table name {n:?}"));
                }
                continue;
            }
            if !ok(n) || self.tables[..i].iter().any(|o| o.name == *n) || self.retired.contains(n) {
                return err(format!("bad or repeated table name {n:?}"));
            }
            if t.id.is_empty() || t.columns.len() > 250 {
                return err(format!("{n} needs an id and at most 250 columns"));
            }
            for (j, c) in t.columns.iter().enumerate() {
                if !ok(&c.name) || t.columns[..j].iter().any(|o| o.name == c.name) {
                    return err(format!("bad or repeated column {n}.{:?}", c.name));
                }
            }
            if let Scope::Column { kind, column } = &t.scope {
                if !ok(kind) || kind == "all" || !t.columns.iter().any(|c| c.name == *column) {
                    return err(format!("{n}: bad scope {kind}:{column}"));
                }
            }
            if let Some((column, _)) = &t.window {
                if t.parent.is_some()
                    || !t
                        .columns
                        .iter()
                        .enumerate()
                        .any(|(i, c)| c.name == *column && c.decl.starts_with("INTEGER NOT NULL") && !t.is_id(i))
                {
                    return err(format!("{n}: a window needs a column of its own made with `integer`"));
                }
            }
            if let Some(p) = &t.parent {
                let Some(pt) = self.tables[..i].iter().find(|x| x.name == p.table) else {
                    return err(format!("{n}: parent {} must come before it", p.table));
                };
                if pt.parent.is_some() || pt.id.len() != 1 || !t.id.contains(&p.column) {
                    return err(format!("{n}: a parent needs a single id and no parent itself, and {} must be part of the id", p.column));
                }
            }
        }
        for t in self.grants.iter().flat_map(|g| &g.tables) {
            if !self.tables.iter().any(|x| x.name == *t) {
                return err(format!("grant reads unknown table {t}"));
            }
        }
        if self.labels.iter().any(|l| !ok(l) || l == "user" || l == "all") {
            return err("bad label".into());
        }
        Ok(())
    }

    /// Creates or extends the tables. Returns those that are new or got new columns.
    ///
    /// Tables and columns get a number when they are first seen, which is stored and never changes.
    /// This puts `self` in that order, so everywhere else the position is the number.
    pub(crate) fn install(&mut self, c: &rusqlite::Connection, triggers: impl Fn(&Schema, usize) -> String) -> Result<Installed> {
        self.install_except(c, triggers, &std::collections::HashSet::new())
    }

    /// Creates or extends tables. Stored tables in `retired` may be absent from the live schema;
    /// their rows and schema history remain untouched, and no new sync triggers are made for them.
    pub(crate) fn install_except(
        &mut self,
        c: &rusqlite::Connection,
        triggers: impl Fn(&Schema, usize) -> String,
        retired: &std::collections::HashSet<String>,
    ) -> Result<Installed> {
        c.execute_batch("CREATE TABLE IF NOT EXISTS _sync_schema(t INTEGER, c INTEGER, name TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY(t,c)) WITHOUT ROWID;")?;
        let mut stored: Vec<Vec<(String, String)>> = vec![];
        {
            let mut s = c.prepare("SELECT c,name,kind FROM _sync_schema ORDER BY t,c")?;
            let mut rows = s.query([])?;
            while let Some(r) = rows.next()? {
                if r.get::<_, i64>(0)? == 0 {
                    stored.push(vec![]);
                }
                stored.last_mut().ok_or(Error::Schema("damaged".into()))?.push((r.get(1)?, r.get(2)?));
            }
        }
        let same = |what: String, old: &str, new: String| match old == new {
            true => Ok(()),
            false => Err(Error::Schema(format!("{what} cannot change from \"{old}\" to \"{new}\"; add a new one instead"))),
        };
        let gone = |what: String| Error::Schema(format!("{what} is in the database but not in the schema"));
        let mut given = std::mem::take(&mut self.tables);
        let mut changed: Vec<String> = vec![];
        let mut shared: Vec<String> = vec![];
        for old in &stored {
            let (name, kind) = &old[0];
            if retired.contains(name) || self.retired.contains(name) {
                // A quarantined table stays physically on disk; an explicitly retired table has
                // already been removed by its migration. Both keep their old sync slot.
                continue;
            }
            let p = given.iter().position(|t| t.name == *name).ok_or_else(|| gone(format!("table {name}")))?;
            let mut t = given.remove(p);
            if self.shared.get(name).is_some_and(|before| before == kind) {
                shared.push(name.clone());
            } else {
                same(format!("table {name}"), kind, t.kind())?;
            }
            let mut columns = std::mem::take(&mut t.columns);
            for (cname, ckind) in &old[1..] {
                let p = columns.iter().position(|c| c.name == *cname).ok_or_else(|| gone(format!("column {name}.{cname}")))?;
                same(format!("column {name}.{cname}"), ckind, columns[p].kind())?;
                t.columns.push(columns.remove(p));
            }
            for col in columns {
                c.execute_batch(&format!("ALTER TABLE {name} ADD COLUMN {} {}", col.name, col.decl))?;
                t.columns.push(col);
            }
            if t.columns.len() + 1 > old.len() {
                changed.push(name.clone());
            }
            self.tables.push(t);
        }
        for t in given {
            c.execute_batch(&t.create_sql())?;
            changed.push(t.name.clone());
            self.tables.push(t);
        }
        // Retired and quarantined stored tables occupy their former slots only. They are not
        // live tables: the hub pauses them, and their rows are not read or written by db-sync.
        let mut placed = Vec::with_capacity(self.tables.len());
        let mut live = std::mem::take(&mut self.tables).into_iter();
        for old in &stored {
            let name = &old[0].0;
            if retired.contains(name) || self.retired.contains(name) {
                placed.push(Table::new(name, &["id"]));
            } else if let Some(t) = live.next() {
                placed.push(t);
            }
        }
        placed.extend(live);
        self.tables = placed;
        let shared: Vec<usize> = self.tables.iter().enumerate().filter(|(_, t)| shared.contains(&t.name)).map(|(i, _)| i).collect();
        let changed: Vec<usize> = self.tables.iter().enumerate().filter(|(_, t)| changed.contains(&t.name)).map(|(i, _)| i).collect();
        self.validate()?;
        for i in &changed {
            let t = &self.tables[*i];
            let rows = std::iter::once((&t.name, t.kind())).chain(t.columns.iter().map(|c| (&c.name, c.kind())));
            for (j, (name, kind)) in rows.enumerate() {
                c.execute("INSERT OR IGNORE INTO _sync_schema VALUES(?1,?2,?3,?4)", rusqlite::params![*i as i64, j as i64, name, kind])?;
            }
        }
        for i in &shared {
            c.execute("UPDATE _sync_schema SET kind=?1 WHERE t=?2 AND c=0", rusqlite::params![self.tables[*i].kind(), *i as i64])?;
        }
        let old: Vec<String> = {
            let mut s = c.prepare("SELECT name FROM sqlite_schema WHERE type='trigger' AND name GLOB '_sync_*'")?;
            s.query_map([], |r| r.get(0))?.collect::<std::result::Result<_, _>>()?
        };
        for n in old {
            c.execute_batch(&format!("DROP TRIGGER {n}"))?;
        }
        for i in 0..self.tables.len() {
            if self.retired.contains(&self.tables[i].name) {
                continue;
            }
            c.execute_batch(&triggers(self, i))?;
        }
        Ok(Installed { grown: changed, shared })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_quarantined_table_keeps_the_slots_of_healthy_tables() {
        let old = Schema::new()
            .table(Table::new("example__before", &["id"]).text("text"))
            .table(Table::new("example__broken", &["id"]).text("text"))
            .table(Table::new("example__after", &["id"]).text("text"));
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        let tx = conn.unchecked_transaction().unwrap();
        old.clone().install(&tx, |_, _| String::new()).unwrap();
        tx.execute("INSERT INTO example__broken(id) VALUES('kept')", []).unwrap();
        tx.commit().unwrap();
        let filtered = Schema::new()
            .table(Table::new("example__before", &["id"]).text("text"))
            .table(Table::new("example__after", &["id"]).text("text"));
        let retired = std::collections::HashSet::from(["example__broken".to_string()]);
        let tx = conn.unchecked_transaction().unwrap();
        let mut schema = filtered;
        schema.install_except(&tx, |_, _| String::new(), &retired).unwrap();
        assert_eq!(
            schema.tables.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(),
            ["example__before", "example__broken", "example__after"]
        );
        assert_eq!(tx.query_row("SELECT id FROM example__broken", [], |r| r.get::<_, String>(0)).unwrap(), "kept");
        assert_eq!(
            tx.query_row("SELECT t FROM _sync_schema WHERE c = 0 AND name = 'example__after'", [], |r| r.get::<_, i64>(0)).unwrap(),
            2
        );
    }

    #[test]
    fn an_explicitly_retired_table_keeps_its_stable_slot_without_a_live_table() {
        let old = Schema::new()
            .table(Table::new("example__before", &["id"]).text("text"))
            .table(Table::new("example__retired", &["id"]).text("text"))
            .table(Table::new("example__after", &["id"]).text("text"));
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA recursive_triggers=ON").unwrap();
        let tx = conn.unchecked_transaction().unwrap();
        old.clone().install(&tx, |_, _| String::new()).unwrap();
        tx.execute_batch(
            "INSERT INTO example__before(id, text) VALUES('before', 'keep'); INSERT INTO example__after(id, text) VALUES('after', 'keep')",
        )
        .unwrap();
        tx.commit().unwrap();
        let new = Schema::new()
            .table(Table::new("example__before", &["id"]).text("text"))
            .retired("example__retired")
            .table(Table::new("example__after", &["id"]).text("text"))
            .table(Table::new("example__new", &["id"]));
        let tx = conn.unchecked_transaction().unwrap();
        let mut installed = new.clone();
        installed.install(&tx, |_, _| String::new()).unwrap();
        tx.execute_batch("DROP TABLE example__retired").unwrap();
        let slots = |conn: &rusqlite::Connection| {
            let mut q = conn.prepare("SELECT t, name FROM _sync_schema WHERE c = 0 ORDER BY t").unwrap();
            q.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))).unwrap().collect::<Result<Vec<_>, _>>().unwrap()
        };
        let before = slots(&tx);
        assert_eq!(
            before.iter().map(|(_, name)| name.as_str()).collect::<Vec<_>>(),
            ["example__before", "example__retired", "example__after", "example__new"]
        );
        assert_eq!(
            installed.tables.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(),
            ["example__before", "example__retired", "example__after", "example__new"]
        );
        tx.commit().unwrap();

        // Reopening after the physical migration succeeds too; no retired table or trigger is made.
        let tx = conn.unchecked_transaction().unwrap();
        let mut again = new;
        again.install(&tx, |_, _| String::new()).unwrap();
        assert_eq!(slots(&tx), before);
        assert_eq!(tx.query_row("SELECT count(*) FROM example__after", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        assert!(
            tx.query_row("SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = 'example__retired'", [], |r| r
                .get::<_, i64>(0))
                .unwrap()
                == 0
        );
    }

    #[test]
    fn a_schema_uses_all_eight_table_bits() {
        let schema = |n| (0..n).fold(Schema::new(), |s, i| s.table(Table::new(&format!("table_{i}"), &["id"])));
        schema(255).validate().unwrap();
        assert_eq!(schema(256).validate().unwrap_err().to_string(), "schema: more than 255 tables");
    }
}
