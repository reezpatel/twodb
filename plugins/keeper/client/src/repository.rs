//! Portable durable repository.
//!
//! One SQLite database can hold multiple workspaces. Every row is namespaced by workspace and
//! user, and all normal reads are owner/membership-scoped through `keeper-core`. Raw credentials
//! are held only in memory; a domain-separated verifier digest protects reopened local files.
use keeper_api::*;
use keeper_core::store::{Changes, Rows, Table};
use rusqlite::{Connection, OptionalExtension, params, params_from_iter};

use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};
use twodb_contract::{Error, Query, Result, Row, UserId, Value, WorkspaceId};

#[derive(Clone)]
pub struct SessionBinding {
    workspace: WorkspaceId,
    user: UserId,
    credential_digest: [u8; 32],
}
impl SessionBinding {
    /// The caller supplies its already-authenticated user id and credential. The credential is
    /// immediately reduced to a domain-separated digest; raw tokens never enter this repository.
    pub fn new(workspace: WorkspaceId, user: UserId, credential: &str) -> Result<Self> {
        if credential.is_empty() {
            return Err(unauthenticated());
        }
        let mut hash = Sha256::new();
        hash.update(b"twodb.keeper.client.session.v1\0");
        hash.update(workspace.to_string().as_bytes());
        hash.update([0]);
        hash.update(user.to_string().as_bytes());
        hash.update([0]);
        hash.update(credential.as_bytes());
        Ok(Self { workspace, user, credential_digest: hash.finalize().into() })
    }
    pub fn workspace(&self) -> WorkspaceId {
        self.workspace
    }
    pub fn user(&self) -> UserId {
        self.user
    }
    fn matches(&self, other: &SessionBinding) -> bool {
        self.workspace == other.workspace
            && self.user == other.user
            && self.credential_digest.iter().zip(other.credential_digest).fold(0u8, |d, (a, b)| d | (a ^ b)) == 0
    }
}

fn unauthenticated() -> Error {
    Error::new("keeper.unauthenticated", "Bind an authenticated workspace session before opening Keeper.")
}
fn unsupported() -> Error {
    Error::new(
        "keeper.sync_unsupported",
        "This portable repository has no remote transport. Use Keeper::new(twodb_client::Workspace) for real sync.",
    )
}
fn sql_error(error: rusqlite::Error) -> Error {
    Error::internal(format!("Keeper local database: {error}"))
}
fn values_json(values: Vec<Value>) -> Result<String> {
    serde_json::to_string(&values.into_iter().map(json_value).collect::<Vec<_>>()).map_err(Error::internal)
}
fn json_value(value: Value) -> serde_json::Value {
    match value {
        Value::Null => serde_json::Value::Null,
        Value::Integer(n) => n.into(),
        Value::Real(n) => serde_json::Number::from_f64(n).map(serde_json::Value::Number).unwrap_or(serde_json::Value::Null),
        Value::Text(s) => s.into(),
        Value::Blob(b) => serde_json::Value::Array(b.into_iter().map(|n| n.into()).collect()),
    }
}
fn plain_value(value: serde_json::Value, kind: twodb_contract::Kind) -> Result<Value> {
    match (value, kind) {
        (serde_json::Value::Null, _) => Ok(Value::Null),
        (serde_json::Value::Number(n), twodb_contract::Kind::Integer) => {
            n.as_i64().map(Value::Integer).ok_or_else(|| Error::internal("invalid stored integer"))
        }
        (serde_json::Value::Number(n), twodb_contract::Kind::Real) => {
            n.as_f64().map(Value::Real).ok_or_else(|| Error::internal("invalid stored real"))
        }
        (serde_json::Value::String(s), _) => Ok(Value::Text(s)),
        (serde_json::Value::Array(a), twodb_contract::Kind::Blob) => Ok(Value::Blob(
            a.into_iter()
                .map(|v| v.as_u64().and_then(|n| u8::try_from(n).ok()).ok_or_else(|| Error::internal("invalid stored byte")))
                .collect::<Result<Vec<_>>>()?,
        )),
        _ => Err(Error::internal("invalid stored Keeper value")),
    }
}
fn key_text(key: &impl twodb_contract::Key) -> String {
    key.values()
        .into_iter()
        .map(|v| match v {
            Value::Text(s) => format!("{}:{s}", s.len()),
            Value::Integer(n) => format!("i:{n}"),
            Value::Real(n) => format!("r:{n}"),
            Value::Null => "n:".into(),
            Value::Blob(b) => format!("b:{}", hex(&b)),
        })
        .collect::<Vec<_>>()
        .join("|")
}
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// A workspace-scoped, durable, synchronous offline store.
pub struct Repository {
    db: Mutex<Connection>,
    binding: SessionBinding,
}
impl Repository {
    /// Opens or creates the single-file store. Directory permissions are restricted on Unix;
    /// use the `twodb-client` facade when encrypted-at-rest application storage is required.
    pub fn open(path: impl AsRef<Path>, binding: SessionBinding) -> Result<Self> {
        let path = path.as_ref();
        if path.as_os_str().is_empty() {
            return Err(Error::new("keeper.invalid", "A database path is required."));
        }
        if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
            fs::create_dir_all(parent).map_err(Error::internal)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(parent, fs::Permissions::from_mode(0o700)).map_err(Error::internal)?;
            }
        }
        let db = Connection::open(path).map_err(sql_error)?;
        db.busy_timeout(std::time::Duration::from_secs(5)).map_err(sql_error)?;
        db.execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;").map_err(sql_error)?;
        #[cfg(unix)]
        if path.exists() {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(path, fs::Permissions::from_mode(0o600)).map_err(Error::internal)?;
        }
        let repository = Self { db: Mutex::new(db), binding };
        repository.migrate()?;
        repository.verify_binding()?;
        Ok(repository)
    }

    pub fn in_memory(binding: SessionBinding) -> Result<Self> {
        let db = Connection::open_in_memory().map_err(sql_error)?;
        let repository = Self { db: Mutex::new(db), binding };
        repository.migrate()?;
        repository.verify_binding()?;
        Ok(repository)
    }

    pub fn workspace(&self) -> WorkspaceId {
        self.binding.workspace
    }
    pub fn user(&self) -> UserId {
        self.binding.user
    }

    /// Returns an explicit error: a SQLite file alone cannot authenticate or synchronize.
    pub fn sync(&self) -> Result<SyncStatus> {
        Err(unsupported())
    }

    /// Re-checks a caller-provided binding without storing its credential.
    pub fn authenticate(&self, binding: &SessionBinding) -> Result<()> {
        if self.binding.matches(binding) { Ok(()) } else { Err(unauthenticated()) }
    }

    fn migrate(&self) -> Result<()> {
        lock(&self.db)
            .execute_batch(
                "
            CREATE TABLE IF NOT EXISTS keeper_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS keeper_member(workspace TEXT NOT NULL, user TEXT NOT NULL, PRIMARY KEY(workspace,user));
            CREATE TABLE IF NOT EXISTS keeper_row(
                workspace TEXT NOT NULL, owner TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL,
                value TEXT NOT NULL, updated_at INTEGER NOT NULL,
                PRIMARY KEY(workspace,kind,key)
            ) WITHOUT ROWID;
            CREATE INDEX IF NOT EXISTS keeper_row_owner ON keeper_row(workspace,owner,kind);
            CREATE TABLE IF NOT EXISTS keeper_outbox(
                workspace TEXT NOT NULL, sequence INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL, key TEXT NOT NULL, value TEXT
            );
            INSERT OR IGNORE INTO keeper_meta VALUES('schema','1');
        ",
            )
            .map_err(sql_error)
    }

    fn verify_binding(&self) -> Result<()> {
        let db = lock(&self.db);
        let workspace = self.workspace().to_string();
        let user = self.user().to_string();
        let digest = hex(&self.binding.credential_digest);
        db.execute("INSERT OR IGNORE INTO keeper_member(workspace,user) VALUES(?1,?2)", params![workspace, user]).map_err(sql_error)?;
        let key = format!("session:{workspace}:{user}");
        let found: Option<String> =
            db.query_row("SELECT value FROM keeper_meta WHERE key=?1", [&key], |r| r.get(0)).optional().map_err(sql_error)?;
        match found {
            Some(found) if found != digest => return Err(unauthenticated()),
            None => {
                db.execute("INSERT INTO keeper_meta(key,value) VALUES(?1,?2)", [&key, &digest]).map_err(sql_error)?;
            }
            _ => {}
        }
        Ok(())
    }

    pub fn read<T>(&self, f: impl FnOnce(&LocalRows<'_>) -> Result<T>) -> Result<T> {
        let db = lock(&self.db);
        f(&LocalRows { db: &db, binding: &self.binding })
    }

    /// All mutations are transactional and checked by core before durable insertion. A failed
    /// operation cannot leave half-replaced tags or half-archived trees behind.
    pub fn write<T>(&self, f: impl FnOnce(&LocalEdit<'_>) -> Result<T>) -> Result<T> {
        let mut db = lock(&self.db);
        let tx = db.transaction().map_err(sql_error)?;
        let result = f(&LocalEdit { rows: LocalRows { db: &tx, binding: &self.binding } })?;
        tx.commit().map_err(sql_error)?;
        Ok(result)
    }

    pub fn set_workspace_members(&self, members: &[UserId]) -> Result<()> {
        let db = lock(&self.db);
        let mut statement = db.prepare("INSERT OR IGNORE INTO keeper_member(workspace,user) VALUES(?1,?2)").map_err(sql_error)?;
        for member in members {
            statement.execute(params![self.workspace().to_string(), member.to_string()]).map_err(sql_error)?;
        }
        Ok(())
    }

    pub fn pending_changes(&self) -> Result<u64> {
        self.read(|rows| {
            let n: i64 = rows
                .db
                .query_row("SELECT count(*) FROM keeper_outbox WHERE workspace=?1", [rows.binding.workspace.to_string()], |r| r.get(0))
                .map_err(sql_error)?;
            Ok(n as u64)
        })
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct SyncStatus {
    pub state: String,
    pub pending: u64,
}

pub struct LocalRows<'a> {
    db: &'a Connection,
    binding: &'a SessionBinding,
}
pub struct LocalEdit<'a> {
    rows: LocalRows<'a>,
}

impl LocalRows<'_> {
    fn select<R: Table>(&self, query: Query<R>) -> Result<Vec<R>> {
        let table = R::info().full_name();
        let mut sql = format!("SELECT value AS v FROM keeper_row WHERE workspace=? AND kind='{table}'");
        let mut values = vec![Value::Text(self.binding.workspace.to_string())];
        if let Some((filter, filter_values)) = query.parts().0.map(|f| f.sql()) {
            let mut filter = filter.to_string();
            for column in R::info().columns {
                let path = format!("$[{}]", R::info().columns.iter().position(|c| c.name == column.name).unwrap_or(0));
                let cast = match column.kind {
                    twodb_contract::Kind::Integer => "INTEGER",
                    twodb_contract::Kind::Real => "REAL",
                    _ => "TEXT",
                };
                filter = filter.replace(&format!("r.{}", column.name), &format!("CAST(json_extract(value,'{path}') AS {cast})"));
            }
            sql.push_str(" AND (");
            sql.push_str(&filter);
            sql.push(')');
            values.extend_from_slice(filter_values);
        }
        if !query.parts().1.is_empty() {
            sql.push_str(" ORDER BY ");
            for (index, order) in query.parts().1.iter().enumerate() {
                if index > 0 {
                    sql.push(',');
                }
                let mut order = order.clone();
                for column in R::info().columns {
                    let path = format!("$[{}]", R::info().columns.iter().position(|c| c.name == column.name).unwrap_or(0));
                    order = order.replace(&format!("r.{}", column.name), &format!("json_extract(value,'{path}')"));
                }
                sql.push_str(&order);
            }
        } else {
            sql.push_str(" ORDER BY key");
        }
        let mut statement = self.db.prepare(&sql).map_err(sql_error)?;
        let params: Vec<rusqlite::types::Value> = values.into_iter().map(to_sql).collect();
        let rows = statement.query_map(params_from_iter(params), |r| r.get::<_, String>(0)).map_err(sql_error)?;
        rows.map(|r| r.map_err(sql_error).and_then(|value| decode_row::<R>(&value))).collect()
    }

    fn write_first(&self, board: &BoardRow, owner: &BoardMemberRow) -> Result<()> {
        // Both rows are present before their cross-row checks run. Any failure rolls back the
        // enclosing Repository::write transaction, including both rows and their outbox entries.
        self.write_row(board)?;
        self.write_row(owner)?;
        BoardRow::check(self, None, Some(board))?;
        BoardMemberRow::check(self, None, Some(owner))
    }
    fn write_row<R: Table>(&self, row: &R) -> Result<()> {
        let table = R::info().full_name();
        let key = key_text(&row.key());
        let value = values_json(row.values())?;
        self.db.execute("INSERT INTO keeper_row(workspace,owner,kind,key,value,updated_at) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(workspace,kind,key) DO UPDATE SET owner=excluded.owner,value=excluded.value,updated_at=excluded.updated_at", params![self.binding.workspace.to_string(),self.binding.user.to_string(),table,key,value,keeper_core::now()]).map_err(sql_error)?;
        self.db
            .execute(
                "INSERT INTO keeper_outbox(workspace,kind,key,value) VALUES(?1,?2,?3,?4)",
                params![self.binding.workspace.to_string(), table, key, values_json(row.values())?],
            )
            .map_err(sql_error)?;
        Ok(())
    }

    fn write<R: Table>(&self, old: Option<R>, new: Option<R>) -> Result<()> {
        R::check(self, old.as_ref(), new.as_ref())?;
        let row = new.as_ref().or(old.as_ref()).ok_or_else(keeper_core::not_found)?;
        let table = R::info().full_name();
        let key = key_text(&row.key());
        if let Some(ref new) = new {
            self.db.execute("INSERT INTO keeper_row(workspace,owner,kind,key,value,updated_at) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(workspace,kind,key) DO UPDATE SET owner=excluded.owner,value=excluded.value,updated_at=excluded.updated_at", params![self.binding.workspace.to_string(),self.binding.user.to_string(),table,key,values_json(new.values())?,keeper_core::now()]).map_err(sql_error)?;
        } else {
            self.db
                .execute(
                    "DELETE FROM keeper_row WHERE workspace=?1 AND kind=?2 AND key=?3",
                    params![self.binding.workspace.to_string(), table, key],
                )
                .map_err(sql_error)?;
        }
        let payload = new.as_ref().map(|row| row.values()).map(values_json).transpose()?;
        self.db
            .execute(
                "INSERT INTO keeper_outbox(workspace,kind,key,value) VALUES(?1,?2,?3,?4)",
                params![self.binding.workspace.to_string(), table, key, payload],
            )
            .map_err(sql_error)?;
        Ok(())
    }
}

impl Rows for LocalRows<'_> {
    const ON_DEVICE: bool = true;
    fn user(&self) -> Result<UserId> {
        Ok(self.binding.user)
    }
    fn is_member(&self, user: UserId) -> Result<bool> {
        member_of(self.db, self.binding, user)
    }
    fn get<R: Table>(&self, key: &R::Key) -> Result<Option<R>> {
        get_local(self, key)
    }
    fn all<R: Table>(&self, query: Query<R>) -> Result<Vec<R>> {
        all_local(self, query)
    }
    fn count<R: Table>(&self, query: Query<R>) -> Result<u64> {
        Ok(self.all(query)?.len() as u64)
    }
}
impl Rows for LocalEdit<'_> {
    const ON_DEVICE: bool = true;
    fn user(&self) -> Result<UserId> {
        Ok(self.rows.binding.user)
    }
    fn is_member(&self, user: UserId) -> Result<bool> {
        member_of(self.rows.db, self.rows.binding, user)
    }
    fn get<R: Table>(&self, key: &R::Key) -> Result<Option<R>> {
        get_local(&self.rows, key)
    }
    fn all<R: Table>(&self, query: Query<R>) -> Result<Vec<R>> {
        all_local(&self.rows, query)
    }
    fn count<R: Table>(&self, query: Query<R>) -> Result<u64> {
        Ok(self.all(query)?.len() as u64)
    }
}
fn member_of(db: &Connection, binding: &SessionBinding, user: UserId) -> Result<bool> {
    let found: Option<i64> = db
        .query_row(
            "SELECT 1 FROM keeper_member WHERE workspace=?1 AND user=?2",
            params![binding.workspace.to_string(), user.to_string()],
            |r| r.get(0),
        )
        .optional()
        .map_err(sql_error)?;
    Ok(found.is_some())
}
fn get_local<R: Table>(rows: &LocalRows<'_>, key: &R::Key) -> Result<Option<R>> {
    let table = R::info().full_name();
    let key = key_text(key);
    let value: Option<String> = rows
        .db
        .query_row(
            "SELECT value FROM keeper_row WHERE workspace=?1 AND kind=?2 AND key=?3",
            params![rows.binding.workspace.to_string(), table, key],
            |r| r.get(0),
        )
        .optional()
        .map_err(sql_error)?;
    match value.map(|v| decode_row::<R>(&v)).transpose()? {
        Some(row) if visible(rows, &row)? => Ok(Some(row)),
        _ => Ok(None),
    }
}
fn all_local<R: Table>(rows: &LocalRows<'_>, query: Query<R>) -> Result<Vec<R>> {
    let window = query.parts().2;
    let found = rows.select(query)?;
    let rows = found
        .into_iter()
        .filter_map(|row| match visible(rows, &row) {
            Ok(true) => Some(Ok(row)),
            Ok(false) => None,
            Err(e) => Some(Err(e)),
        })
        .collect::<Result<Vec<_>>>()?;
    if let Some((limit, offset)) = window { Ok(rows.into_iter().skip(offset as usize).take(limit as usize).collect()) } else { Ok(rows) }
}

impl Changes for LocalEdit<'_> {
    fn insert_first_board(&self, board: &BoardRow, owner: &BoardMemberRow) -> Result<()> {
        if self.user()? != owner.user_id
            || board.owner_id != owner.user_id
            || board.created_by != owner.user_id
            || board.id != owner.board_id
            || owner.added_by != owner.user_id
            || owner.added_at <= 0
        {
            return Err(keeper_core::error("keeper.not_member", "Only the creator can add the first owner membership."));
        }
        // Both rows are checked as a pair. Ordinary writes still use visibility-filtered reads.
        self.rows.write_first(board, owner)
    }
    fn insert<R: Table>(&self, row: &R) -> Result<()> {
        if self.rows.get::<R>(&row.key())?.is_some() {
            return Err(keeper_core::error("keeper.id_conflict", "This Keeper id is already used."));
        }
        self.rows.write(None, Some(row.clone()))
    }
    fn edit<R: Table>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R> {
        let old = self.rows.get::<R>(key)?.ok_or_else(keeper_core::not_found)?;
        let mut new = old.clone();
        f(&mut new);
        self.rows.write(Some(old), Some(new.clone()))?;
        Ok(new)
    }
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()> {
        let old = self.rows.get::<R>(key)?.ok_or_else(keeper_core::not_found)?;
        self.rows.write(Some(old), None)
    }
}

fn visible<R: Table>(s: &LocalRows<'_>, row: &R) -> Result<bool> {
    use std::any::Any;
    let value = row as &dyn Any;
    let user = s.binding.user;
    macro_rules! is {
        ($ty:ty, $f:expr) => {
            if let Some(row) = value.downcast_ref::<$ty>() {
                return $f(row);
            }
        };
    }
    is!(BoardRow, |b: &BoardRow| board_visible(s, &b.id.to_string()));
    is!(BoardMemberRow, |m: &BoardMemberRow| Ok(m.user_id == user || board_visible(s, &m.board_id.to_string())?));
    is!(BoardSectionRow, |r: &BoardSectionRow| board_visible(s, &r.board_id.to_string()));
    is!(BoardTagRow, |r: &BoardTagRow| board_visible(s, &r.board_id.to_string()));
    is!(PinRow, |r: &PinRow| board_visible(s, &r.board_id.to_string()));
    is!(PinTagRow, |r: &PinTagRow| board_visible(s, &r.board_id.to_string()));
    is!(BookmarkFolderRow, |r: &BookmarkFolderRow| Ok(r.owner_id == user));
    is!(BookmarkRow, |r: &BookmarkRow| Ok(r.owner_id == user));
    is!(BookmarkTagRow, |r: &BookmarkTagRow| Ok(r.owner_id == user));
    is!(BookmarkTagLinkRow, |r: &BookmarkTagLinkRow| Ok(r.owner_id == user));
    is!(BrowserProfileRow, |r: &BrowserProfileRow| Ok(r.owner_id == user));
    is!(BrowserRootRow, |r: &BrowserRootRow| Ok(r.owner_id == user));
    is!(BrowserNodeRow, |r: &BrowserNodeRow| Ok(r.owner_id == user));
    is!(BrowserIssueRow, |r: &BrowserIssueRow| Ok(r.owner_id == user));
    is!(PreferenceRow, |r: &PreferenceRow| Ok(r.owner_id == user));
    Ok(false)
}

fn board_visible(s: &LocalRows<'_>, board: &str) -> Result<bool> {
    let columns = BoardMemberRow::info().columns;
    let board_at = columns.iter().position(|c| c.name == "board_id").ok_or_else(|| Error::internal("Keeper board id column is missing"))?;
    let user_at =
        columns.iter().position(|c| c.name == "user_id").ok_or_else(|| Error::internal("Keeper member user column is missing"))?;
    Ok(s.db.query_row(
        &format!("SELECT 1 FROM keeper_row WHERE workspace=?1 AND kind='keeper__board_member' AND json_extract(value,'$[{board_at}]')=?2 AND json_extract(value,'$[{user_at}]')=?3"),
        params![s.binding.workspace.to_string(), board, s.binding.user.to_string()], |_| Ok(()),
    ).optional().map_err(sql_error)?.is_some())
}

fn to_sql(value: Value) -> rusqlite::types::Value {
    match value {
        Value::Null => rusqlite::types::Value::Null,
        Value::Integer(n) => rusqlite::types::Value::Integer(n),
        Value::Real(n) => rusqlite::types::Value::Real(n),
        Value::Text(s) => rusqlite::types::Value::Text(s),
        Value::Blob(b) => rusqlite::types::Value::Blob(b),
    }
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Creates all durable paths below an app-selected root without accepting arbitrary SQL or paths
/// from individual JSON calls.
pub fn database_path(root: impl AsRef<Path>, workspace: WorkspaceId) -> PathBuf {
    root.as_ref().join("keeper").join(format!("{workspace}.sqlite3"))
}

fn decode_row<R: Row>(text: &str) -> Result<R> {
    let raw: Vec<serde_json::Value> = serde_json::from_str(text).map_err(Error::internal)?;
    let columns = R::info().columns;
    if raw.len() != columns.len() {
        return Err(Error::internal("stored Keeper row has the wrong column count"));
    }
    let values = raw.into_iter().zip(columns).map(|(v, c)| plain_value(v, c.kind)).collect::<Result<Vec<_>>>()?;
    R::from_values(values)
}
