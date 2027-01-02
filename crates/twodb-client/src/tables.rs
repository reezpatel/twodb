//! What the app knows about its tables. Every name that comes from outside is looked up here.
use db_sync::Schema;
use rusqlite::{Connection, types};
use schemars::{SchemaGenerator, generate::SchemaSettings};
use serde_json::Value as Json;
use std::collections::{BTreeSet, HashMap};
use twodb_contract::{Error, Id, Kind, Merge, Result, SearchInfo, TableInfo, Value, Visible};
use twodb_workspace::app_schema;

pub(crate) type Contract = (&'static str, &'static [fn() -> TableInfo]);

pub(crate) struct Tables {
    all: HashMap<String, Table>,
    contracts: Vec<Contract>,
    pub retired: Vec<&'static str>,
    pub shared: Vec<(&'static str, &'static str)>,
    pub searches: Vec<SearchInfo>,
}
pub(crate) struct Table {
    pub name: String,
    pub columns: Vec<Column>,
    pub storage: Vec<Column>,
    /// Which table says in which spaces a row is, and by which column.
    pub links: Option<(String, &'static str)>,
    pub spaces: bool,
    pub owner: Option<&'static str>,
    /// The tables of the server itself can only be read.
    pub writable: bool,
}
pub(crate) struct Column {
    pub name: &'static str,
    pub nullable: bool,
    pub id: bool,
    pub merge: Merge,
    pub file: bool,
    shape: Shape,
    /// For rows from before the column existed.
    empty: Json,
}
/// How a value looks as JSON: the same as when the row itself is turned into JSON.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Shape {
    Bool,
    /// The lowest and highest one that fits.
    Integer(i64, i64),
    Real,
    Text,
    Id,
    /// JSON in a text.
    Json,
    Bytes,
}

pub(crate) fn unknown_table(name: &str) -> Error {
    Error::new("table.unknown", format!("This app has no table {name:?}."))
}
fn unknown_column(t: &Table, name: &str) -> Error {
    Error::new("column.unknown", format!("{} has no column {name:?}.", t.name))
}

impl Tables {
    pub fn new(
        contracts: Vec<Contract>,
        searches: Vec<SearchInfo>,
        retired: Vec<&'static str>,
        shared: Vec<(&'static str, &'static str)>,
    ) -> Result<Tables> {
        let mut all = HashMap::new();
        for (name, columns) in [("workspace", &["id", "name", "owner"][..]), ("member", &["user", "joined"]), ("space", &["id", "name"])] {
            let column = |c: &&'static str| Column {
                name: c,
                nullable: false,
                id: *c == columns[0],
                merge: Merge::Last,
                file: false,
                shape: if *c == "joined" { Shape::Integer(i64::MIN, i64::MAX) } else { Shape::Text },
                empty: Json::Null,
            };
            let name = format!("kernel__{name}");
            all.insert(
                name.clone(),
                Table {
                    name,
                    columns: columns.iter().map(column).collect(),
                    storage: vec![],
                    links: None,
                    spaces: false,
                    owner: None,
                    writable: false,
                },
            );
        }
        for t in contracts.iter().flat_map(|c| c.1).map(|t| t()) {
            if t.plugin == "kernel" {
                return Err(Error::internal("the tables of the kernel are there already"));
            }
            let mut g = SchemaGenerator::new(SchemaSettings::draft2020_12().for_serialize());
            let schema = (t.schema)(&mut g);
            let definitions = Json::Object(g.take_definitions(true));
            let name = schema.get("$ref").and_then(Json::as_str).and_then(|r| r.rsplit('/').next()).unwrap_or_default();
            let row = if name.is_empty() { schema.as_value() } else { &definitions[name] };
            let column = |c: &twodb_contract::ColumnInfo| {
                let retired = t.storage.iter().any(|old| old.name == c.name);
                let schema = if retired { &Json::Null } else { &row["properties"][c.name] };
                let empty = if schema["type"] == "array" { Json::Array(vec![]) } else { Json::Null };
                Column { name: c.name, nullable: c.nullable, id: c.id, merge: c.merge, file: c.file, shape: shape(c.kind, schema), empty }
            };
            let (public, storage): (Vec<_>, Vec<_>) =
                Self::all_columns(&t).map(column).partition(|column| !t.storage.iter().any(|old| old.name == column.name));
            let links = match t.visible {
                _ if t.spaces => Some((t.space_table(), "id")),
                Visible::Parent { parent, own } if parent().spaces => Some((parent().space_table(), own)),
                _ => None,
            };
            all.insert(
                t.full_name(),
                Table { name: t.full_name(), columns: public, storage, links, spaces: t.spaces, owner: t.owner, writable: true },
            );
        }
        if let Some(s) = searches.iter().find(|s| s.columns.is_empty() || !all.contains_key(&s.table.full_name())) {
            return Err(Error::internal(format!("the search of {} has no columns, or its contract is missing", s.table.full_name())));
        }
        Ok(Tables { all, contracts, searches, retired, shared })
    }
    pub fn schema(&self) -> Schema {
        let mut schema = app_schema(&self.contracts);
        for name in &self.retired {
            schema = schema.retired(name);
        }
        for (name, old) in &self.shared {
            schema = schema.share(name, old);
        }
        schema
    }
    fn all_columns(t: &TableInfo) -> impl Iterator<Item = &twodb_contract::ColumnInfo> {
        t.columns.iter().chain(t.storage)
    }
    pub fn get(&self, name: &str) -> Result<&Table> {
        self.all.get(name).ok_or_else(|| unknown_table(name))
    }
    pub fn to_write(&self, name: &str) -> Result<&Table> {
        let t = self.get(name)?;
        if t.writable { Ok(t) } else { Err(Error::new("table.read_only", "Only the server can change this.")) }
    }
    /// A changed table as the screens know it. Rows of a parent and of its children are in other spaces when
    /// the table with the spaces changes.
    pub fn shown(&self, changed: &str) -> Vec<String> {
        match changed.strip_suffix("__space").filter(|_| !self.all.contains_key(changed)) {
            Some(_) => self.all.values().filter(|t| t.links.as_ref().is_some_and(|l| l.0 == changed)).map(|t| t.name.clone()).collect(),
            None => vec![changed.into()],
        }
    }

    pub fn has_search(&self, name: &str) -> bool {
        self.searches.iter().any(|s| s.table.full_name() == name)
    }
    pub fn has_files(&self, name: &str) -> bool {
        self.all.get(name).is_some_and(|t| t.columns.iter().any(|c| c.file))
    }

    /// The same as on the server, without those for its own work.
    pub fn indexes(&self, c: &Connection) -> rusqlite::Result<()> {
        let mut wanted = BTreeSet::new();
        let mut index = |table: &str, columns: &[&str]| {
            let index = format!("_client_{table}_by_{}", columns.join("$"));
            c.execute_batch(&format!("CREATE INDEX IF NOT EXISTS {index} ON {table}({})", columns.join(", ")))?;
            wanted.insert(index);
            Ok::<_, rusqlite::Error>(())
        };
        for t in self.contracts.iter().flat_map(|c| c.1).map(|t| t()) {
            let name = t.full_name();
            let own = match t.visible {
                Visible::Members { own, .. } | Visible::Parent { own, .. } => Some(own),
                _ => None,
            };
            let first = t.id_columns().next();
            let indexed = t.columns.iter().filter(|c| c.index).map(|c| c.name).chain(own);
            for column in indexed.filter(|c| Some(*c) != first) {
                index(&name, &[column])?;
            }
            for columns in t.indexes {
                index(&name, columns)?;
            }
            if t.spaces {
                index(&t.space_table(), &["space", "item"])?;
            }
        }
        let old: Vec<String> = c
            .prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND name GLOB '_client_*'")?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        for name in old.iter().filter(|n| !wanted.contains(*n)) {
            c.execute_batch(&format!("DROP INDEX {name}"))?;
        }
        Ok(())
    }
}

/// From the JSON schema of a column.
fn shape(kind: Kind, schema: &Json) -> Shape {
    let is = |name: &str| match &schema["type"] {
        Json::String(t) => t == name,
        Json::Array(all) => all.iter().any(|t| t == name),
        _ => false,
    };
    match kind {
        Kind::Integer if is("boolean") => Shape::Bool,
        Kind::Integer => match schema["format"].as_str() {
            Some("int32") => Shape::Integer(i32::MIN.into(), i32::MAX.into()),
            Some("uint32") => Shape::Integer(0, u32::MAX.into()),
            _ => Shape::Integer(i64::MIN, i64::MAX),
        },
        Kind::Real => Shape::Real,
        Kind::Blob => Shape::Bytes,
        Kind::Text if is("string") && schema["format"] == "ulid" => Shape::Id,
        Kind::Text if is("string") && schema.get("enum").is_none() => Shape::Text,
        Kind::Text => Shape::Json,
    }
}

impl Table {
    pub fn column(&self, name: &str) -> Result<&Column> {
        self.columns.iter().chain(&self.storage).find(|c| c.name == name).ok_or_else(|| unknown_column(self, name))
    }
    pub fn is_storage(&self, name: &str) -> bool {
        self.storage.iter().any(|c| c.name == name)
    }
    pub fn ids(&self) -> impl Iterator<Item = &Column> {
        self.columns.iter().filter(|c| c.id)
    }
    /// `id = ? AND ..`
    pub fn ids_sql(&self, row: &str) -> String {
        self.ids().map(|c| format!("{row}{} = ?", c.name)).collect::<Vec<_>>().join(" AND ")
    }
    pub fn columns_sql(&self) -> String {
        self.columns.iter().map(|c| format!("r.{}", c.name)).collect::<Vec<_>>().join(", ")
    }
    /// True if row `r` has this file, with one `?` for each column that can have one.
    pub fn file_sql(&self) -> Option<(String, usize)> {
        let all: Vec<_> = self.columns.iter().filter(|c| c.file).map(|c| format!("r.{} = ?", c.name)).collect();
        (!all.is_empty()).then(|| (format!("({})", all.join(" OR ")), all.len()))
    }
    pub fn file_columns(&self) -> Vec<&'static str> {
        self.columns.iter().filter(|c| c.file).map(|c| c.name).collect()
    }
    pub fn key(&self, key: &[String]) -> Result<Vec<Value>> {
        let key: Vec<_> = key.iter().cloned().map(Value::Text).collect();
        self.check_key(&key).map(|_| key)
    }
    pub fn check_key(&self, key: &[Value]) -> Result<()> {
        let good = |v: &Value| matches!(v, Value::Text(s) if !s.is_empty() && !s.contains('\u{1f}'));
        if key.len() == self.ids().count() && key.iter().all(good) {
            Ok(())
        } else {
            Err(Error::new("invalid_id", "This is not a valid id."))
        }
    }
}

impl Column {
    /// Whether a screen can compare it.
    pub fn is_plain(&self) -> bool {
        !matches!(self.shape, Shape::Json | Shape::Bytes)
    }
    pub fn to_json(&self, v: Value) -> Result<Json> {
        Ok(match (v, self.shape) {
            (Value::Null, Shape::Bytes) => Json::Array(vec![]),
            (Value::Null, _) => Json::Null,
            (Value::Integer(n), Shape::Bool) => Json::Bool(n != 0),
            (Value::Integer(n), _) => n.into(),
            (Value::Real(n), _) => n.into(),
            (Value::Text(s), Shape::Json) if s.is_empty() => self.empty.clone(),
            (Value::Text(s), Shape::Json) => serde_json::from_str(&s).map_err(Error::internal)?,
            (Value::Text(s), _) => s.into(),
            (Value::Blob(b), _) => b.into(),
        })
    }
    pub fn from_json(&self, v: &Json) -> Result<Value> {
        let wrong = || Error::new("column.wrong_type", format!("{:?} does not fit into the column {}.", shorten(v), self.name));
        if v.is_null() && (self.nullable || self.shape != Shape::Json) {
            return if self.nullable { Ok(Value::Null) } else { Err(wrong()) };
        }
        let found = match self.shape {
            Shape::Bool => v.as_bool().map(|b| Value::Integer(b.into())),
            Shape::Integer(least, most) => v.as_i64().filter(|n| (least..=most).contains(n)).map(Value::Integer),
            Shape::Real => v.as_f64().map(Value::Real),
            Shape::Text => v.as_str().map(|s| Value::Text(s.into())),
            // Any other text could not be read any more, here or on the server.
            Shape::Id => v.as_str().and_then(|s| s.parse::<Id<()>>().ok()).map(|id| Value::Text(id.to_string())),
            Shape::Json => Some(Value::Text(v.to_string())),
            Shape::Bytes => serde_json::from_value(v.clone()).ok().map(Value::Blob),
        };
        found.ok_or_else(wrong)
    }
}
fn shorten(v: &Json) -> String {
    v.to_string().chars().take(50).collect()
}

pub(crate) fn to_sql(v: &Value) -> types::Value {
    match v {
        Value::Null => types::Value::Null,
        Value::Integer(n) => types::Value::Integer(*n),
        Value::Real(n) => types::Value::Real(*n),
        Value::Text(s) => types::Value::Text(s.clone()),
        Value::Blob(b) => types::Value::Blob(b.clone()),
    }
}
pub(crate) fn row_values(r: &rusqlite::Row, count: usize) -> rusqlite::Result<Vec<Value>> {
    let one = |i| {
        Ok(match r.get(i)? {
            types::Value::Null => Value::Null,
            types::Value::Integer(n) => Value::Integer(n),
            types::Value::Real(n) => Value::Real(n),
            types::Value::Text(s) => Value::Text(s),
            types::Value::Blob(b) => Value::Blob(b),
        })
    };
    (0..count).map(one).collect()
}
