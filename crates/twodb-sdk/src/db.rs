//! Reads and writes the plugin's tables. Who may see and change a row is decided here, by the
//! table's `visible` setting.
use crate::{
    Error, Filter, Has, PluginInfo, Principal, Query, Result, Row, SpaceId, TableInfo, UserId, Value, Visible, WorkspaceId, capability,
    kv::{TxEncryptedKv, TxKv},
    runtime::Context,
};
use rusqlite::{Connection, ErrorCode, OptionalExtension, params_from_iter, types};
use std::{
    marker::PhantomData,
    sync::{Arc, Mutex},
};

/// The tables of plugin `P`. Each function is a transaction of its own; use [`Db::tx`] if several
/// belong together.
pub struct Db<P> {
    context: Context,
    unfiltered: bool,
    plugin: PhantomData<P>,
}

impl<P: PluginInfo> Db<P> {
    pub(crate) fn new(context: Context) -> Self {
        Db { context, unfiltered: false, plugin: PhantomData }
    }

    /// All rows of the plugin's tables, no matter who may see them and in which space they are.
    /// Checks do not run either. For the server's own work, such as storing new mail. The reason
    /// goes to the log.
    pub fn unfiltered(mut self, reason: &'static str) -> Self {
        tracing::info!(plugin = P::MANIFEST.id, reason, "all rows are used");
        self.unfiltered = true;
        self
    }

    /// Runs `f` in one transaction: if it returns an error, nothing is saved. Only one runs at a
    /// time per workspace, so do nothing slow in it.
    pub async fn tx<T, E, F>(&self, f: F) -> Result<T, E>
    where
        T: Send + 'static,
        E: From<Error> + Send + 'static,
        F: FnOnce(&Tx<P>) -> Result<T, E> + Send + 'static,
    {
        raw_tx(&self.context, self.unfiltered, move |raw| f(&Tx::new(raw))).await
    }

    /// See [`Tx::get`].
    pub async fn get<R: Row<Contract = P::Contract>>(&self, key: R::Key) -> Result<Option<R>> {
        self.tx(move |tx| tx.get(&key)).await
    }
    /// See [`Tx::all`].
    pub async fn all<R: Row<Contract = P::Contract>>(&self, q: Query<R>) -> Result<Vec<R>> {
        self.tx(move |tx| tx.all(q)).await
    }
    /// See [`Tx::first`].
    pub async fn first<R: Row<Contract = P::Contract>>(&self, q: Query<R>) -> Result<Option<R>> {
        self.tx(move |tx| tx.first(q)).await
    }
    /// See [`Tx::count`].
    pub async fn count<R: Row<Contract = P::Contract>>(&self, q: Query<R>) -> Result<u64> {
        self.tx(move |tx| tx.count(q)).await
    }
    /// See [`Tx::insert`].
    pub async fn insert<R: Row<Contract = P::Contract>>(&self, row: &R) -> Result<()> {
        let row = row.clone();
        self.tx(move |tx| tx.insert(&row)).await
    }
    /// See [`Tx::edit`].
    pub async fn edit<R: Row<Contract = P::Contract>>(&self, key: R::Key, f: impl FnOnce(&mut R) + Send + 'static) -> Result<R> {
        self.tx(move |tx| tx.edit(&key, f)).await
    }
    /// See [`Tx::delete`].
    pub async fn delete<R: Row<Contract = P::Contract>>(&self, key: R::Key) -> Result<()> {
        self.tx(move |tx| tx.delete::<R>(&key)).await
    }
}

/// Runs `f` in one transaction, which is saved if it gives no error.
pub(crate) async fn raw_tx<T, E, F>(context: &Context, unfiltered: bool, f: F) -> Result<T, E>
where
    T: Send + 'static,
    E: From<Error> + Send + 'static,
    F: FnOnce(&RawTx) -> Result<T, E> + Send + 'static,
{
    let result = Arc::new(Mutex::new(None));
    let news = crate::runtime::Untold::default();
    let (to, own) = (result.clone(), Context { news: news.clone(), ..context.clone() });
    let work = Box::new(move |c: &Connection| {
        let r = f(&RawTx { db: c, context: own, unfiltered });
        let save = r.is_ok();
        *to.lock().expect("not used elsewhere") = Some(r);
        save
    });
    let saved = context.host.transaction(context.scope.workspace, work, news).await;
    let result = result.lock().expect("not used elsewhere").take();
    match (result, saved) {
        (Some(Err(e)), _) => Err(e),
        (_, Err(e)) => Err(e.into()),
        (Some(ok), _) => ok,
        (None, Ok(())) => Err(Error::internal("the transaction did not run").into()),
    }
}

/// What a check looks at. A new row has no `old`, a deleted one no `new`. If only the spaces of a row
/// changed, both are the same.
#[derive(Debug, Clone)]
pub struct Change<R> {
    pub old: Option<R>,
    pub new: Option<R>,
}

/// Somebody in the workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Member {
    pub user: UserId,
    pub name: String,
}

/// An open transaction.
pub struct Tx<'a, P> {
    pub(crate) raw: &'a RawTx<'a>,
    plugin: PhantomData<P>,
}

pub struct RawTx<'a> {
    pub(crate) db: &'a Connection,
    pub(crate) context: Context,
    pub(crate) unfiltered: bool,
}

pub(crate) fn not_found() -> Error {
    Error::new("not_found", "There is no such entry.")
}

impl<'a, P: PluginInfo> Tx<'a, P> {
    pub(crate) fn new(raw: &'a RawTx<'a>) -> Self {
        Tx { raw, plugin: PhantomData }
    }
    /// The user this is done for.
    pub fn user(&self) -> Result<UserId> {
        self.raw.user()
    }
    /// The host clock, shared by jobs and request handlers.
    pub fn now(&self) -> i64 {
        self.raw.context.host.now()
    }
    pub fn workspace_id(&self) -> WorkspaceId {
        self.raw.context.scope.workspace
    }
    /// Who made the call, as [`Cx::caller`](crate::Cx::caller). An app that was offline counts as its user. In a check or
    /// `on_change`, it tells a person from a script.
    pub fn caller(&self) -> &Principal {
        &self.raw.context.caller
    }
    /// Everybody in the workspace, those who joined first at the top. Users who were disabled are still members.
    pub fn members(&self) -> Result<Vec<Member>> {
        let mut q = self.raw.db.prepare_cached("SELECT user FROM kernel__member ORDER BY joined, user").map_err(Error::internal)?;
        let users = q.query_map([], |r| r.get::<_, String>(0)).map_err(Error::internal)?;
        let member = |user: rusqlite::Result<String>| {
            let user = user.map_err(Error::internal)?.parse().map_err(Error::internal)?;
            Ok(Member { user, name: self.raw.context.host.user_name(user).unwrap_or_default() })
        };
        users.map(member).collect()
    }
    /// All spaces of the workspace, with their names.
    pub fn spaces(&self) -> Result<Vec<(SpaceId, String)>> {
        let mut q = self.raw.db.prepare_cached("SELECT id, name FROM kernel__space ORDER BY id").map_err(Error::internal)?;
        let all = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(Error::internal)?;
        all.map(|s| s.map_err(Error::internal).and_then(|(id, name)| Ok((id.parse().map_err(Error::internal)?, name)))).collect()
    }
    /// Whether this user is in the workspace. Ask before giving something to a user that a request names.
    pub fn is_member(&self, user: UserId) -> Result<bool> {
        is_member(self.raw.db, user)
    }

    /// See [`Cx::kv`](crate::Cx::kv).
    pub fn kv(&self) -> TxKv<'_, 'a, P>
    where
        P: Has<capability::Kv>,
    {
        TxKv(self)
    }
    /// See [`Cx::encrypted_kv`](crate::Cx::encrypted_kv).
    pub fn encrypted_kv(&self) -> TxEncryptedKv<'_, 'a, P>
    where
        P: Has<capability::KvEncrypted>,
    {
        TxEncryptedKv(self)
    }
    pub(crate) fn kv_unchecked(&self) -> TxKv<'_, 'a, P> {
        TxKv(self)
    }
    pub(crate) fn encrypted_kv_unchecked(&self) -> TxEncryptedKv<'_, 'a, P> {
        TxEncryptedKv(self)
    }

    /// The row with this id, in any space. `None` if the user may not see it.
    pub fn get<R: Row<Contract = P::Contract>>(&self, key: &R::Key) -> Result<Option<R>> {
        self.raw.get(&R::info(), &crate::Key::values(key))?.map(R::from_values).transpose()
    }

    /// The rows the user may see, in the selected spaces. Sorted by id if the query does not say.
    pub fn all<R: Row<Contract = P::Contract>>(&self, q: Query<R>) -> Result<Vec<R>> {
        self.raw.all(&R::info(), &q)?.into_iter().map(R::from_values).collect()
    }
    /// The first of these rows.
    pub fn first<R: Row<Contract = P::Contract>>(&self, q: Query<R>) -> Result<Option<R>> {
        Ok(self.all(q.limit(1))?.pop())
    }
    /// How many rows there are. The limit of the query is ignored.
    pub fn count<R: Row<Contract = P::Contract>>(&self, q: Query<R>) -> Result<u64> {
        let (mut sql, mut values) = (String::new(), vec![]);
        self.raw.where_sql(&R::info(), &q, &mut sql, &mut values)?;
        let n: i64 = self.raw.one(&format!("SELECT count(*) FROM {} r{sql}", R::info().full_name()), &values, |r| r.get(0))?.unwrap_or(0);
        Ok(n as u64)
    }

    /// Adds a row, in the selected spaces if the table has spaces.
    pub fn insert<R: Row<Contract = P::Contract>>(&self, row: &R) -> Result<()> {
        let spaces = self.raw.selected();
        self.raw.insert(&R::info(), &row.key(), row.values(), spaces)
    }
    /// Adds a row in these spaces instead of the selected ones.
    pub fn insert_in<R: Row<Contract = P::Contract>>(&self, row: &R, spaces: &[SpaceId]) -> Result<()> {
        self.raw.insert(&R::info(), &row.key(), row.values(), spaces)
    }

    /// Reads the row, changes it and saves it. Gives back the row as it is afterwards. Ids cannot change. `not_found` if the user may not
    /// see it.
    pub fn edit<R: Row<Contract = P::Contract>>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R> {
        let (info, id) = (R::info(), crate::Key::values(key));
        let old = self.raw.get(&info, &id)?.ok_or_else(not_found)?;
        let mut row = R::from_values(old.clone())?;
        f(&mut row);
        self.raw.update(&info, &id, old, row.values())?;
        if self.raw.unfiltered || self.raw.context.host.changes(&info.full_name()).is_empty() {
            return Ok(row);
        }
        self.raw.get(&info, &id)?.ok_or_else(not_found).and_then(R::from_values)
    }

    /// Deletes the row and the rows that have it as `parent`. `not_found` if the user may not see it.
    pub fn delete<R: Row<Contract = P::Contract>>(&self, key: &R::Key) -> Result<()> {
        self.raw.delete(&R::info(), &crate::Key::values(key))
    }

    /// The spaces a row is in.
    pub fn spaces_of<R: Row<Contract = P::Contract>>(&self, key: &R::Key) -> Result<Vec<SpaceId>> {
        self.raw.spaces_of(&R::info(), &crate::Key::values(key))
    }
    /// Puts a row in these spaces and no others.
    pub fn set_spaces<R: Row<Contract = P::Contract>>(&self, key: &R::Key, spaces: &[SpaceId]) -> Result<()> {
        self.raw.set_spaces(&R::info(), &crate::Key::values(key), spaces)
    }
}

pub(crate) fn is_member(db: &Connection, user: UserId) -> Result<bool> {
    Ok(one(db, "SELECT 1 FROM kernel__member WHERE user = ?1", [user.to_string()], |_| Ok(()))?.is_some())
}
pub(crate) fn one<T>(
    db: &Connection,
    sql: &str,
    values: impl rusqlite::Params,
    f: impl FnOnce(&rusqlite::Row) -> rusqlite::Result<T>,
) -> Result<Option<T>> {
    let mut q = db.prepare_cached(sql).map_err(Error::internal)?;
    q.query_row(values, f).optional().map_err(Error::internal)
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
pub(crate) fn changed_nothing(e: rusqlite::Error) -> Error {
    match e.sqlite_error() {
        Some(s) if s.code == ErrorCode::ConstraintViolation && [1555, 2067].contains(&s.extended_code.get()) => {
            Error::new("already_exists", "There is already an entry with this id.")
        }
        _ => Error::internal(e),
    }
}
pub(crate) fn row_values(r: &rusqlite::Row, count: usize) -> rusqlite::Result<Vec<Value>> {
    (0..count)
        .map(|i| {
            Ok(match r.get(i)? {
                types::Value::Null => Value::Null,
                types::Value::Integer(n) => Value::Integer(n),
                types::Value::Real(n) => Value::Real(n),
                types::Value::Text(s) => Value::Text(s),
                types::Value::Blob(b) => Value::Blob(b),
            })
        })
        .collect()
}
fn columns(t: &TableInfo) -> String {
    t.columns.iter().map(|c| format!("r.{}", c.name)).collect::<Vec<_>>().join(", ")
}
fn ids(t: &TableInfo, row: &str) -> String {
    t.id_columns().map(|c| format!("{row}{c} = ?")).collect::<Vec<_>>().join(" AND ")
}

impl<'a> RawTx<'a> {
    /// For changes that did not come through [`Tx`].
    pub fn new(db: &'a Connection, context: Context) -> Self {
        RawTx { db, context, unfiltered: false }
    }
}
impl RawTx<'_> {
    fn user(&self) -> Result<UserId> {
        self.context.scope.user.ok_or_else(|| Error::new("user_required", "This needs a signed-in user."))
    }
    fn selected(&self) -> &[SpaceId] {
        if self.context.ignore_spaces || self.unfiltered { &[] } else { &self.context.scope.spaces }
    }
    fn one<T>(&self, sql: &str, values: &[Value], f: impl FnOnce(&rusqlite::Row) -> rusqlite::Result<T>) -> Result<Option<T>> {
        one(self.db, sql, params_from_iter(values.iter().map(to_sql)), f)
    }
    fn run(&self, sql: &str, values: &[Value]) -> Result<usize> {
        let mut q = self.db.prepare_cached(sql).map_err(Error::internal)?;
        q.execute(params_from_iter(values.iter().map(to_sql))).map_err(|e| {
            // SQLite identifies the columns of a unique index, not its name. Only the TwoDrive
            // display-name invariants become a user-facing conflict; ids and operation keys keep
            // the ordinary `already_exists` behavior of every other plugin.
            if matches!(self.context.caller, Principal::Plugin("twodrive") | Principal::Agent { plugin: "twodrive", .. })
                && e.sqlite_error().is_some_and(|s| s.code == ErrorCode::ConstraintViolation && s.extended_code.get() == 2067)
            {
                let message = e.to_string();
                if message.contains("twodrive__drive.name_key") || message.contains("twodrive__node.drive_id, twodrive__node.parent_id, twodrive__node.name_key") {
                    return Error::new("twodrive.name_conflict", "Another item with this name is already in this folder.");
                }
            }
            changed_nothing(e)
        })
    }

    /// Adds a condition that has the user as `?1`. The other values are numbered by their order.
    fn for_user(&self, condition: &str, sql: &mut String, values: &mut Vec<Value>) -> Result<()> {
        for (i, part) in condition.split("?1").enumerate() {
            if i > 0 {
                values.push(Value::Text(self.user()?.to_string()));
                sql.push('?');
            }
            sql.push_str(part);
        }
        Ok(())
    }
    fn visible(&self, t: &TableInfo, sql: &mut String, values: &mut Vec<Value>) -> Result<()> {
        if self.unfiltered { Ok(sql.push('1')) } else { self.for_user(&t.visible_sql("r"), sql, values) }
    }

    fn where_sql<R>(&self, t: &TableInfo, q: &Query<R>, sql: &mut String, values: &mut Vec<Value>) -> Result<()> {
        let (filter, _, _, all_spaces) = q.parts();
        sql.push_str(" WHERE ");
        self.visible(t, sql, values)?;
        // A child is in the spaces of its parent.
        let links = match t.visible {
            _ if t.spaces => Some((t.space_table(), "id")),
            Visible::Parent { parent, own } if parent().spaces => Some((parent().space_table(), own)),
            _ => None,
        };
        let spaces = q.given_spaces().unwrap_or(if all_spaces { &[] } else { self.selected() });
        if let Some((links, item)) = links
            && (!spaces.is_empty() || q.given_spaces().is_some())
        {
            let marks = vec!["?"; spaces.len()].join(",");
            sql.push_str(&format!(" AND EXISTS(SELECT 1 FROM {links} l WHERE l.item = r.{item} AND l.space IN ({marks}))"));
            values.extend(spaces.iter().map(|s| Value::Text(s.to_string())));
        }
        if let Some(text) = q.searched() {
            let name = t.full_name();
            let search =
                self.context.host.search(&name).ok_or_else(|| Error::internal(format!("{name} has no search; add r.search::<..>()")))?;
            match crate::search_words(text) {
                Some(words) => {
                    let index = search.index_name();
                    sql.push_str(&format!(" AND r.{} IN (SELECT rowid FROM {index} WHERE {index} MATCH ?)", t.row_number()));
                    values.push(Value::Text(words));
                }
                None => sql.push_str(" AND 0"),
            }
        }
        if let Some((f, v)) = filter.map(Filter::sql) {
            sql.push_str(&format!(" AND ({f})"));
            values.extend_from_slice(v);
        }
        Ok(())
    }

    fn all<R>(&self, t: &TableInfo, q: &Query<R>) -> Result<Vec<Vec<Value>>> {
        let (mut sql, mut values) = (format!("SELECT {} FROM {} r", columns(t), t.full_name()), vec![]);
        self.where_sql(t, q, &mut sql, &mut values)?;
        let (_, order, limit, _) = q.parts();
        // The id decides between equal rows, so pages do not overlap.
        let order: Vec<_> = order.iter().cloned().chain(t.id_columns().map(|c| format!("r.{c}"))).collect();
        sql.push_str(&format!(" ORDER BY {}", order.join(", ")));
        if let Some((rows, skip)) = limit {
            sql.push_str(" LIMIT ? OFFSET ?");
            values.extend([Value::Integer(rows.into()), Value::Integer(skip.into())]);
        }
        let mut q = self.db.prepare_cached(&sql).map_err(Error::internal)?;
        let rows = q.query_map(params_from_iter(values.iter().map(to_sql)), |r| row_values(r, t.columns.len())).map_err(Error::internal)?;
        rows.collect::<rusqlite::Result<_>>().map_err(Error::internal)
    }

    pub(crate) fn get(&self, t: &TableInfo, id: &[Value]) -> Result<Option<Vec<Value>>> {
        let (mut sql, mut values) = (format!("SELECT {} FROM {} r WHERE {} AND ", columns(t), t.full_name(), ids(t, "r.")), id.to_vec());
        self.visible(t, &mut sql, &mut values)?;
        self.one(&sql, &values, |r| row_values(r, t.columns.len()))
    }

    /// Undoes the change if `f` fails, so that a plugin may go on after a refused one.
    fn or_undo(&self, f: impl FnOnce() -> Result<()>) -> Result<()> {
        let run = |sql| self.db.execute_batch(sql).map_err(Error::internal);
        run("SAVEPOINT change")?;
        let result = f();
        run(if result.is_ok() { "RELEASE change" } else { "ROLLBACK TO change; RELEASE change" })?;
        result
    }

    /// After a change is allowed and made.
    pub fn changed(&self, t: &TableInfo, old: Option<&Vec<Value>>, new: Option<&Vec<Value>>) -> Result<()> {
        if !self.unfiltered {
            let tx = RawTx { db: self.db, context: self.context.clone(), unfiltered: true };
            for change in self.context.host.changes(&t.full_name()) {
                change(&tx, old.cloned(), new.cloned())?;
            }
        }
        Ok(())
    }
    pub fn check(&self, t: &TableInfo, old: Option<&Vec<Value>>, new: Option<&Vec<Value>>) -> Result<()> {
        if !self.unfiltered {
            for check in self.context.host.checks(&t.full_name()) {
                check(self, old.cloned(), new.cloned())?;
            }
        }
        Ok(())
    }

    fn insert(&self, t: &TableInfo, key: &impl crate::Key, row: Vec<Value>, spaces: &[SpaceId]) -> Result<()> {
        let id = key.values();
        if id.iter().any(|v| matches!(v, Value::Text(s) if s.is_empty() || s.contains('\u{1f}'))) {
            return Err(Error::new("invalid_id", "This is not a valid id."));
        }
        let name = t.full_name();
        self.or_undo(|| {
            let names: Vec<_> = t.columns.iter().map(|c| c.name).collect();
            self.run(&format!("INSERT INTO {name}({}) VALUES({})", names.join(", "), vec!["?"; row.len()].join(", ")), &row)?;
            self.check_files(t, &id)?;
            if !self.unfiltered {
                let (mut sql, mut values) = (format!("SELECT 1 FROM {name} r WHERE {} AND ", ids(t, "r.")), id.clone());
                self.for_user(&t.first_member_sql().unwrap_or_else(|| t.visible_sql("r")), &mut sql, &mut values)?;
                if self.one(&sql, &values, |_| Ok(()))?.is_none() {
                    return Err(Error::new("forbidden", "You may not add this entry."));
                }
            }
            if t.spaces {
                self.link(t, &id, spaces)?;
            }
            self.check(t, None, Some(&row))?;
            self.changed(t, None, Some(&row))
        })
    }

    fn update(&self, t: &TableInfo, id: &[Value], old: Vec<Value>, new: Vec<Value>) -> Result<()> {
        let changed: Vec<_> = (0..new.len()).filter(|i| old[*i] != new[*i]).collect();
        if changed.iter().any(|i| t.columns[*i].id) {
            return Err(Error::internal(format!("{}: an id cannot change", t.full_name())));
        }
        if changed.is_empty() {
            return Ok(());
        }
        self.or_undo(|| {
            // Only what changed, so that offline edits of other columns are kept.
            let set: Vec<_> = changed.iter().map(|i| format!("{} = ?", t.columns[*i].name)).collect();
            let values: Vec<_> = changed.iter().map(|i| new[*i].clone()).chain(id.iter().cloned()).collect();
            self.run(&format!("UPDATE {} SET {} WHERE {}", t.full_name(), set.join(", "), ids(t, "")), &values)?;
            self.check_files(t, id)?;
            // Nobody can give a row away.
            if self.get(t, id)?.is_none() {
                return Err(Error::new("forbidden", "You may not change this entry like this."));
            }
            self.check(t, Some(&old), Some(&new))?;
            self.changed(t, Some(&old), Some(&new))
        })
    }

    fn delete(&self, t: &TableInfo, id: &[Value]) -> Result<()> {
        let old = self.get(t, id)?.ok_or_else(not_found)?;
        self.or_undo(|| {
            // Before the delete, so that a check still finds the parent and children.
            self.check(t, Some(&old), None)?;
            self.run(&format!("DELETE FROM {} WHERE {}", t.full_name(), ids(t, "")), id)?;
            self.changed(t, Some(&old), None)
        })
    }

    fn need_spaces(&self, t: &TableInfo) -> Result<()> {
        if t.spaces { Ok(()) } else { Err(Error::internal(format!("{} has no `spaces`", t.full_name()))) }
    }
    fn spaces_of(&self, t: &TableInfo, id: &[Value]) -> Result<Vec<SpaceId>> {
        self.need_spaces(t)?;
        self.get(t, id)?.ok_or_else(not_found)?;
        let mut q = self
            .db
            .prepare_cached(&format!("SELECT space FROM {} WHERE item = ? ORDER BY space", t.space_table()))
            .map_err(Error::internal)?;
        let found = q.query_map(params_from_iter(id.iter().map(to_sql)), |r| r.get::<_, String>(0)).map_err(Error::internal)?;
        found.map(|s| s.map_err(Error::internal)?.parse().map_err(Error::internal)).collect()
    }
    fn set_spaces(&self, t: &TableInfo, id: &[Value], spaces: &[SpaceId]) -> Result<()> {
        let old = self.spaces_of(t, id)?;
        self.or_undo(|| {
            // Those that stay are not touched.
            for space in old.iter().filter(|s| !spaces.contains(s)) {
                let values = [id[0].clone(), Value::Text(space.to_string())];
                self.run(&format!("DELETE FROM {} WHERE item = ? AND space = ?", t.space_table()), &values)?;
            }
            self.link(t, id, spaces)?;
            let row = self.get(t, id)?;
            self.check(t, row.as_ref(), row.as_ref())?;
            self.changed(t, row.as_ref(), row.as_ref())
        })
    }
    fn link(&self, t: &TableInfo, id: &[Value], spaces: &[SpaceId]) -> Result<()> {
        if spaces.is_empty() {
            return Err(Error::new("scope.space_required", "Select a space first."));
        }
        for space in spaces {
            let space = Value::Text(space.to_string());
            if self.one("SELECT 1 FROM kernel__space WHERE id = ?", std::slice::from_ref(&space), |_| Ok(()))?.is_none() {
                return Err(Error::new("scope.space_not_found", "There is no such space."));
            }
            self.run(
                &format!("INSERT INTO {}(item, space) VALUES(?, ?) ON CONFLICT DO NOTHING", t.space_table()),
                &[id[0].clone(), space],
            )?;
        }
        Ok(())
    }
}
