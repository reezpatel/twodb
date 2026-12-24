//! Reading and changing rows from Rust. Like `cx.db()` of a plugin, but every row that is here may be seen.
use crate::{
    files::{NewFile, note_file},
    search::index_name,
    tables::{Table, Tables, row_values, to_sql},
};
use rusqlite::{Connection, ErrorCode, OptionalExtension, params_from_iter};
use std::ops::Deref;
use twodb_contract::{Column, Error, Filter, Key, Query, Result, Row, SpaceId, Synced, TableInfo, UserId, Value, search_words};

/// Everything read from it belongs to the same moment.
pub struct Rows<'a> {
    pub(crate) db: &'a Connection,
    pub(crate) tables: &'a Tables,
    pub(crate) spaces: &'a [SpaceId],
    pub(crate) user: UserId,
}

/// Somebody in the workspace.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Member {
    pub user: UserId,
    /// Empty until the server was asked once.
    pub name: String,
    /// In milliseconds since 1970.
    pub joined: i64,
    pub is_owner: bool,
    pub disabled: bool,
}

/// An open transaction. If it ends with an error, nothing is saved.
pub struct Tx<'a> {
    pub(crate) rows: Rows<'a>,
    pub(crate) all_sent: bool,
}

/// Where a row is: the full name of its table, e.g. `example__item`, and its id.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct RowAt {
    pub table: String,
    /// Several texts if the id has several columns.
    pub key: Vec<String>,
}
impl RowAt {
    pub fn of<R: Row>(row: &R) -> RowAt {
        let text = |v| if let Value::Text(s) = v { s } else { String::new() };
        RowAt { table: R::info().full_name(), key: row.key().values().into_iter().map(text).collect() }
    }
}

pub(crate) fn not_found() -> Error {
    Error::new("not_found", "There is no such entry.")
}

/// A condition, and what the `?` in it stand for.
pub(crate) type Condition<'a> = (&'a str, &'a [Value]);

/// Which rows to read, no matter who asks.
#[derive(Default)]
pub(crate) struct Selection<'a> {
    pub condition: Option<Condition<'a>>,
    pub order: Vec<String>,
    pub limit: Option<(u32, u32)>,
    /// Instead of the selected ones.
    pub spaces: Option<&'a [SpaceId]>,
    pub all_spaces: bool,
    pub search: Option<&'a str>,
}
fn selection<R>(q: &Query<R>) -> Selection<'_> {
    let (filter, order, limit, all_spaces) = q.parts();
    Selection { condition: filter.map(Filter::sql), order: order.to_vec(), limit, spaces: q.given_spaces(), all_spaces, search: q.searched() }
}

impl Rows<'_> {
    /// The user this copy belongs to.
    pub fn user(&self) -> UserId {
        self.user
    }
    /// The selected spaces. None means all.
    pub fn selected_spaces(&self) -> &[SpaceId] {
        self.spaces
    }

    /// The same moment with other spaces selected. None means all.
    pub fn in_spaces<'b>(&'b self, spaces: &'b [SpaceId]) -> Rows<'b> {
        Rows { spaces, ..*self }
    }
    /// Everybody in the workspace, those who joined first at the top. Their names are from the last sync that was an hour or more
    /// after the one before, or that brought somebody new.
    pub fn members(&self) -> Result<Vec<Member>> {
        let owner = self.workspace()?.map(|w| w.1);
        let sql = "SELECT m.user, coalesce(p.name, ''), m.joined, coalesce(p.disabled, 0) FROM kernel__member m LEFT JOIN _client_person p ON p.user = m.user ORDER BY m.joined, m.user";
        let mut q = self.db.prepare_cached(sql).map_err(Error::internal)?;
        let all = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).map_err(Error::internal)?;
        let member = |(user, name, joined, disabled): (String, _, _, _)| {
            let user = user.parse().map_err(Error::internal)?;
            Ok(Member { user, name, joined, is_owner: owner == Some(user), disabled })
        };
        all.map(|m| m.map_err(Error::internal).and_then(member)).collect()
    }
    pub fn is_member(&self, user: UserId) -> Result<bool> {
        Ok(self.one("SELECT 1 FROM kernel__member WHERE user = ?", &[Value::Text(user.to_string())], |_| Ok(()))?.is_some())
    }
    /// See [`Tx::set_note`].
    pub fn note(&self, name: &str) -> Result<Option<String>> {
        self.one("SELECT value FROM _client_note WHERE name = ?", &[Value::Text(format!("app.{name}"))], |r| r.get(0))
    }

    /// The spaces of the workspace with their names, sorted by name.
    pub fn spaces(&self) -> Result<Vec<(SpaceId, String)>> {
        let mut q = self.db.prepare_cached("SELECT id, name FROM kernel__space ORDER BY name, id").map_err(Error::internal)?;
        let all = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get(1)?))).map_err(Error::internal)?;
        all.map(|s| s.map_err(Error::internal).and_then(|(id, name)| Ok((id.parse().map_err(Error::internal)?, name)))).collect()
    }
    /// The name and the owner of the workspace. None before the first sync.
    pub fn workspace(&self) -> Result<Option<(String, UserId)>> {
        let found = self.one("SELECT name, owner FROM kernel__workspace", &[], |r| Ok((r.get(0)?, r.get::<_, String>(1)?)))?;
        found.map(|(name, owner)| Ok((name, owner.parse().map_err(Error::internal)?))).transpose()
    }

    /// The row with this id, in any space.
    pub fn get<R: Row + Synced>(&self, key: &R::Key) -> Result<Option<R>> {
        self.get_values(self.table::<R>()?, &key.values())?.map(R::from_values).transpose()
    }
    /// The rows in the selected spaces. Sorted by id if the query does not say.
    pub fn all<R: Row + Synced>(&self, q: Query<R>) -> Result<Vec<R>> {
        self.all_values(self.table::<R>()?, selection(&q))?.into_iter().map(R::from_values).collect()
    }
    pub fn first<R: Row + Synced>(&self, q: Query<R>) -> Result<Option<R>> {
        Ok(self.all(q.limit(1))?.pop())
    }
    /// How many rows there are. The limit of the query is ignored.
    pub fn count<R: Row + Synced>(&self, q: Query<R>) -> Result<u64> {
        self.count_values(self.table::<R>()?, selection(&q))
    }
    /// The spaces a row is in.
    pub fn spaces_of<R: Row + Synced>(&self, key: &R::Key) -> Result<Vec<SpaceId>> {
        self.spaces_of_row(self.table::<R>()?, &key.values())
    }

    fn table<R: Row>(&self) -> Result<&Table> {
        self.info_table(&R::info())
    }
    fn info_table(&self, t: &TableInfo) -> Result<&Table> {
        self.tables.get(&t.full_name())
    }
    pub(crate) fn one<T>(&self, sql: &str, values: &[Value], f: impl FnOnce(&rusqlite::Row) -> rusqlite::Result<T>) -> Result<Option<T>> {
        let mut q = self.db.prepare_cached(sql).map_err(Error::internal)?;
        q.query_row(params_from_iter(values.iter().map(to_sql)), f).optional().map_err(Error::internal)
    }
    fn where_sql(&self, t: &Table, s: &Selection, sql: &mut String, values: &mut Vec<Value>) -> Result<()> {
        sql.push_str(" WHERE 1");
        let spaces = s.spaces.unwrap_or(if s.all_spaces { &[] } else { self.spaces });
        if let Some((links, item)) = &t.links
            && (!spaces.is_empty() || s.spaces.is_some())
        {
            let marks = vec!["?"; spaces.len()].join(",");
            sql.push_str(&format!(" AND EXISTS(SELECT 1 FROM {links} l WHERE l.item = r.{item} AND l.space IN ({marks}))"));
            values.extend(spaces.iter().map(|s| Value::Text(s.to_string())));
        }
        if let Some((condition, v)) = s.condition {
            sql.push_str(&format!(" AND ({condition})"));
            values.extend_from_slice(v);
        }
        if let Some(text) = s.search {
            if !self.tables.has_search(&t.name) {
                return Err(Error::new("search.not_here", format!("This app has no search for {}.", t.name)));
            }
            match search_words(text) {
                Some(words) => {
                    let index = index_name(&t.name);
                    sql.push_str(&format!(" AND r._id IN (SELECT rowid FROM {index} WHERE {index} MATCH ?)"));
                    values.push(Value::Text(words));
                }
                None => sql.push_str(" AND 0"),
            }
        }
        Ok(())
    }
    pub(crate) fn all_values(&self, t: &Table, s: Selection) -> Result<Vec<Vec<Value>>> {
        let (mut sql, mut values) = (format!("SELECT {} FROM {} r", t.columns_sql(), t.name), vec![]);
        self.where_sql(t, &s, &mut sql, &mut values)?;
        // The id decides between equal rows, so pages do not overlap.
        let order: Vec<_> = s.order.into_iter().chain(t.ids().map(|c| format!("r.{}", c.name))).collect();
        sql.push_str(&format!(" ORDER BY {}", order.join(", ")));
        if let Some((rows, skip)) = s.limit {
            sql.push_str(" LIMIT ? OFFSET ?");
            values.extend([Value::Integer(rows.into()), Value::Integer(skip.into())]);
        }
        let mut q = self.db.prepare_cached(&sql).map_err(Error::internal)?;
        let rows = q.query_map(params_from_iter(values.iter().map(to_sql)), |r| row_values(r, t.columns.len())).map_err(Error::internal)?;
        rows.collect::<rusqlite::Result<_>>().map_err(Error::internal)
    }
    pub(crate) fn count_values(&self, t: &Table, s: Selection) -> Result<u64> {
        let (mut sql, mut values) = (format!("SELECT count(*) FROM {} r", t.name), vec![]);
        self.where_sql(t, &s, &mut sql, &mut values)?;
        Ok(self.one(&sql, &values, |r| r.get::<_, i64>(0))?.unwrap_or(0) as u64)
    }
    pub(crate) fn get_values(&self, t: &Table, key: &[Value]) -> Result<Option<Vec<Value>>> {
        self.one(&format!("SELECT {} FROM {} r WHERE {}", t.columns_sql(), t.name, t.ids_sql("r.")), key, |r| row_values(r, t.columns.len()))
    }
    pub(crate) fn spaces_of_row(&self, t: &Table, key: &[Value]) -> Result<Vec<SpaceId>> {
        need_spaces(t)?;
        self.get_values(t, key)?.ok_or_else(not_found)?;
        let mut q = self.db.prepare_cached(&format!("SELECT space FROM {}__space WHERE item = ? ORDER BY space", t.name)).map_err(Error::internal)?;
        let found = q.query_map([to_sql(&key[0])], |r| r.get::<_, String>(0)).map_err(Error::internal)?;
        found.map(|s| s.map_err(Error::internal)?.parse().map_err(Error::internal)).collect()
    }
    /// Whether this row still has this file.
    pub(crate) fn has_file(&self, at: &RowAt, file: &str) -> Result<bool> {
        let Ok(t) = self.tables.get(&at.table) else { return Ok(false) };
        let Some((files, count)) = t.file_sql() else { return Ok(false) };
        let values: Vec<_> = t.key(&at.key)?.into_iter().chain(std::iter::repeat_n(Value::Text(file.into()), count)).collect();
        Ok(self.one(&format!("SELECT 1 FROM {} r WHERE {} AND {files}", t.name, t.ids_sql("r.")), &values, |_| Ok(()))?.is_some())
    }
}

fn need_spaces(t: &Table) -> Result<()> {
    if t.spaces { Ok(()) } else { Err(Error::new("table.no_spaces", format!("{} has no spaces.", t.name))) }
}

impl<'a> Deref for Tx<'a> {
    type Target = Rows<'a>;
    fn deref(&self) -> &Rows<'a> {
        &self.rows
    }
}
impl Tx<'_> {
    /// The same transaction with other spaces selected. None means all, but then new rows need `insert_in`.
    pub fn in_spaces<'b>(&'b self, spaces: &'b [SpaceId]) -> Tx<'b> {
        Tx { rows: self.rows.in_spaces(spaces), all_sent: self.all_sent }
    }
    /// Whether the server had everything when this transaction began. If not, it gets the edits of both together: first
    /// everything that was deleted, then the rest table by table.
    pub fn all_sent(&self) -> bool {
        self.all_sent
    }
    /// Something the app wants to remember on this device, in the same transaction. It is not synced. `None` forgets it.
    pub fn set_note(&self, name: &str, value: Option<&str>) -> Result<()> {
        let name = Value::Text(format!("app.{name}"));
        match value {
            Some(v) => self.run("INSERT OR REPLACE INTO _client_note VALUES(?, ?)", &[name, Value::Text(v.into())]),
            None => self.run("DELETE FROM _client_note WHERE name = ?", &[name]),
        }
        .map(drop)
    }
    /// Adds a row, in the selected spaces if the table has spaces.
    pub fn insert<R: Row + Synced>(&self, row: &R) -> Result<()> {
        self.insert_in(row, self.spaces)
    }
    /// Adds a row in these spaces instead of the selected ones.
    pub fn insert_in<R: Row + Synced>(&self, row: &R, spaces: &[SpaceId]) -> Result<()> {
        self.insert_values(self.table::<R>()?, &row.values(), spaces)
    }
    /// Reads the row, changes it and saves it. Only columns that are different afterwards are sent. A `sum`
    /// column is sent as what was added. Ids cannot change.
    pub fn edit<R: Row + Synced>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R> {
        let (t, id) = (self.table::<R>()?, key.values());
        let old = self.get_values(t, &id)?.ok_or_else(not_found)?;
        let mut row = R::from_values(old.clone())?;
        f(&mut row);
        self.update_values(t, &id, &old, &row.values())?;
        Ok(row)
    }
    /// Adds to a `sum` column.
    pub fn add<R: Row + Synced>(&self, key: &R::Key, column: Column<R, i64>, n: i64) -> Result<()> {
        self.add_to(self.table::<R>()?, &key.values(), column.name(), n)
    }
    /// Deletes the row and the rows that have it as `parent`.
    pub fn delete<R: Row + Synced>(&self, key: &R::Key) -> Result<()> {
        self.delete_row(self.table::<R>()?, &key.values())
    }
    /// Puts a row in these spaces and no others.
    pub fn set_spaces<R: Row + Synced>(&self, key: &R::Key, spaces: &[SpaceId]) -> Result<()> {
        self.set_spaces_of(self.table::<R>()?, &key.values(), spaces)
    }
    /// Sends the file as soon as the server has the row. The row must be there already, with the id of the file.
    pub fn send_file<R: Row + Synced>(&self, file: &NewFile, row: &R) -> Result<()> {
        note_file(self, file, &RowAt::of(row))
    }

    pub(crate) fn run(&self, sql: &str, values: &[Value]) -> Result<usize> {
        let mut q = self.db.prepare_cached(sql).map_err(Error::internal)?;
        q.execute(params_from_iter(values.iter().map(to_sql))).map_err(|e| match e.sqlite_error() {
            Some(s) if s.code == ErrorCode::ConstraintViolation && [1555, 2067].contains(&s.extended_code.get()) => {
                Error::new("already_exists", "There is already an entry with this id.")
            }
            _ => Error::internal(e),
        })
    }
    /// Undoes the change if `f` fails, so that the app may go on in the same transaction.
    fn or_undo(&self, f: impl FnOnce() -> Result<()>) -> Result<()> {
        let run = |sql| self.db.execute_batch(sql).map_err(Error::internal);
        run("SAVEPOINT change")?;
        let result = f();
        run(if result.is_ok() { "RELEASE change" } else { "ROLLBACK TO change; RELEASE change" })?;
        result
    }
    pub(crate) fn insert_values(&self, t: &Table, row: &[Value], spaces: &[SpaceId]) -> Result<()> {
        self.tables.to_write(&t.name)?;
        let key: Vec<_> = t.columns.iter().zip(row).filter(|(c, _)| c.id).map(|(_, v)| v.clone()).collect();
        t.check_key(&key)?;
        self.or_undo(|| {
            let names: Vec<_> = t.columns.iter().map(|c| c.name).collect();
            self.run(&format!("INSERT INTO {}({}) VALUES({})", t.name, names.join(", "), vec!["?"; row.len()].join(", ")), row)?;
            if t.spaces { self.link(t, &key, spaces) } else { Ok(()) }
        })
    }
    pub(crate) fn update_values(&self, t: &Table, key: &[Value], old: &[Value], new: &[Value]) -> Result<()> {
        self.tables.to_write(&t.name)?;
        let changed: Vec<_> = (0..new.len()).filter(|i| old[*i] != new[*i]).collect();
        if changed.iter().any(|i| t.columns[*i].id) {
            return Err(Error::new("invalid_id", "The id of an entry cannot change."));
        }
        if changed.is_empty() {
            return Ok(());
        }
        // Only what changed, so that edits of other columns by others are kept.
        let set: Vec<_> = changed.iter().map(|i| format!("{} = ?", t.columns[*i].name)).collect();
        let values: Vec<_> = changed.iter().map(|i| new[*i].clone()).chain(key.iter().cloned()).collect();
        self.run(&format!("UPDATE {} SET {} WHERE {}", t.name, set.join(", "), t.ids_sql("")), &values).map(|_| ())
    }
    pub(crate) fn add_to(&self, t: &Table, key: &[Value], column: &str, n: i64) -> Result<()> {
        self.tables.to_write(&t.name)?;
        if t.column(column)?.merge != twodb_contract::Merge::Sum {
            return Err(Error::new("column.not_a_sum", format!("{column} can only be set, not added to.")));
        }
        let values: Vec<_> = [Value::Integer(n)].into_iter().chain(key.iter().cloned()).collect();
        match self.run(&format!("UPDATE {} SET {column} = {column} + ? WHERE {}", t.name, t.ids_sql("")), &values)? {
            0 => Err(not_found()),
            _ => Ok(()),
        }
    }
    pub(crate) fn delete_row(&self, t: &Table, key: &[Value]) -> Result<()> {
        self.tables.to_write(&t.name)?;
        match self.run(&format!("DELETE FROM {} WHERE {}", t.name, t.ids_sql("")), key)? {
            0 => Err(not_found()),
            _ => Ok(()),
        }
    }
    pub(crate) fn set_spaces_of(&self, t: &Table, key: &[Value], spaces: &[SpaceId]) -> Result<()> {
        self.tables.to_write(&t.name)?;
        let old = self.spaces_of_row(t, key)?;
        self.or_undo(|| {
            for space in old.iter().filter(|s| !spaces.contains(s)) {
                self.run(&format!("DELETE FROM {}__space WHERE item = ? AND space = ?", t.name), &[key[0].clone(), Value::Text(space.to_string())])?;
            }
            self.link(t, key, spaces)
        })
    }
    fn link(&self, t: &Table, key: &[Value], spaces: &[SpaceId]) -> Result<()> {
        if spaces.is_empty() {
            return Err(Error::new("scope.space_required", "Select a space first."));
        }
        for space in spaces {
            let space = Value::Text(space.to_string());
            if self.one("SELECT 1 FROM kernel__space WHERE id = ?", std::slice::from_ref(&space), |_| Ok(()))?.is_none() {
                return Err(Error::new("scope.space_not_found", "There is no such space."));
            }
            self.run(&format!("INSERT INTO {}__space(item, space) VALUES(?, ?) ON CONFLICT DO NOTHING", t.name), &[key[0].clone(), space])?;
        }
        Ok(())
    }
}
