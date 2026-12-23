//! The hub. `_sync_log` has one small entry per change; its key is the order of all changes.
//! `_sync_clock` has the time of the last edit per column, only for columns edited after creation.
use crate::{
    app::App,
    Error, Merge, Result, Schema, Scope, Table,
    state::{Clock, State, WHOLE_ROW, cached, id_parts, key, key_sql, scope_hash, system_clock, text},
    wire::*,
};
use rusqlite::{CachedStatement, Connection, ErrorCode, OptionalExtension, Row, params, params_from_iter};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::{Arc, atomic::Ordering::Relaxed},
};

/// Log entry kinds.
const CREATED: i64 = 0;
const EDITED: i64 = 1;
const DELETED: i64 = 2;
/// Moved to another scope; the entry holds the old one.
const LEFT: i64 = 3;

type Scopes = HashSet<String>;
type RowRef = (usize, i64);
type IdRef = (usize, String);

struct CachedScopes {
    version: i64,
    labels: Vec<String>,
    visible: Scopes,
    hash: u64,
}

pub struct Hub {
    conn: Connection,
    schema: Schema,
    state: Arc<State>,
    cache: HashMap<i64, CachedScopes>,
    /// By user and device, so nobody can disturb the entry of somebody else.
    apps: HashMap<(String, Vec<u8>), Arc<App>>,
    max_request: usize,
}

struct Edit<'a> {
    column: usize,
    time: i64,
    base: i64,
    value: V<'a>,
}
enum Change<'a> {
    New { time: i64, columns: &'a [usize], values: Vec<V<'a>> },
    Edits(Vec<Edit<'a>>),
}
enum Applied {
    /// The device already shows the right values.
    AsSent(i64),
    /// Something newer won; the device needs the hub's row.
    Changed,
    Refused,
}

struct Request<'a> {
    device: &'a [u8],
    epoch: i64,
    cursor: i64,
    scope_hash: u64,
    batch: i64,
    now: i64,
    labels: Vec<String>,
    scopes: Option<Scopes>,
    /// The app's tables that need all their rows.
    missing: Vec<usize>,
    body: Reader<'a>,
}

enum Answer {
    Reply(Vec<u8>),
    /// The user's scopes changed and the device must say which ones it has.
    NeedScopes,
    /// The hub does not know this app's schema (any more).
    NeedSchema,
}

/// What a device needs besides the normal changes since its last sync.
#[derive(Default)]
struct Followup {
    /// The app's tables whose edits were left out. The device keeps those.
    skipped: Vec<String>,
    refused: Vec<IdRef>,
    accepted: Vec<RowRef>,
    /// Send the row again.
    resend: Vec<IdRef>,
    /// Send the row and all its children again.
    resend_family: Vec<IdRef>,
}

fn triggers(s: &Schema, i: usize) -> String {
    let t = &s.tables[i];
    let n = &t.name;
    let mut q = t.guard_sql();
    for (_, child, column) in s.children(n) {
        q += &format!("CREATE TRIGGER _sync_{n}_cascade_{0} BEFORE DELETE ON {n} WHEN _sync_on() BEGIN DELETE FROM {0} WHERE {column}=OLD.{1}; END;", child.name, t.id[0]);
    }
    q += &format!("CREATE TRIGGER _sync_{n}_i AFTER INSERT ON {n} WHEN _sync_on() BEGIN INSERT INTO _sync_log(t,row,op,sender) VALUES({i},NEW._id,{CREATED},_sync_sender()); END;");
    q += &format!(
        "CREATE TRIGGER _sync_{n}_d AFTER DELETE ON {n} WHEN _sync_on() BEGIN
           INSERT INTO _sync_log(t,row,op,sender,id,scope) VALUES({i},OLD._id,{DELETED},_sync_sender(),{},{});
           DELETE FROM _sync_clock WHERE k BETWEEN {} AND {}; END;",
        t.id_sql("OLD"),
        s.scope_sql(t, "OLD"),
        key_sql(i, "OLD", 0),
        key_sql(i, "OLD", WHOLE_ROW)
    );
    for (j, c) in t.columns.iter().enumerate() {
        if t.is_id(j) {
            continue;
        }
        let c = &c.name;
        let mut moved = String::new();
        if matches!(&t.scope, Scope::Column { column, .. } if column == c) {
            let old = s.scope_sql(t, "OLD");
            moved += &format!(
                "INSERT INTO _sync_log(t,row,op,sender,id,scope) VALUES({i},NEW._id,{LEFT},_sync_sender(),{},{old});
                 INSERT INTO _sync_log(t,row,op,sender) VALUES({i},NEW._id,{CREATED},_sync_sender());",
                t.id_sql("NEW")
            );
            for (ci, child, column) in s.children(n) {
                let from = format!("FROM {} x WHERE x.{column}=NEW.{}", child.name, t.id[0]);
                moved += &format!(
                    "INSERT INTO _sync_log(t,row,op,sender,id,scope) SELECT {ci},x._id,{LEFT},_sync_sender(),{},{old} {from};
                     INSERT INTO _sync_log(t,row,op,sender) SELECT {ci},x._id,{CREATED},_sync_sender() {from};",
                    child.id_sql("x")
                );
            }
        }
        q += &format!(
            "CREATE TRIGGER _sync_{n}_u{j} AFTER UPDATE OF {c} ON {n} WHEN _sync_on() AND NEW.{c} IS NOT OLD.{c} BEGIN {moved}
               INSERT INTO _sync_log(t,row,op,sender) VALUES({i},NEW._id,{EDITED},_sync_sender());
               INSERT INTO _sync_clock VALUES({},_sync_now(),(SELECT max(v) FROM _sync_log))
                 ON CONFLICT DO UPDATE SET time=max(excluded.time,time+1), v=excluded.v; END;",
            key_sql(i, "NEW", j)
        );
    }
    q
}

impl Hub {
    /// Creates the tables, or extends them if `schema` has grown.
    pub fn open(conn: Connection, schema: Schema) -> Result<Hub> {
        Hub::open_with_clock(conn, schema, system_clock())
    }

    pub fn open_with_clock(conn: Connection, mut schema: Schema, clock: Clock) -> Result<Hub> {
        schema.validate()?;
        let state = State::register(&conn, clock)?;
        conn.set_prepared_statement_cache_capacity(512);
        conn.execute_batch("PRAGMA recursive_triggers=ON")?;
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS _sync_log(v INTEGER PRIMARY KEY, t INTEGER, row INTEGER, op INTEGER, sender INTEGER, id TEXT, scope TEXT);
             CREATE TABLE IF NOT EXISTS _sync_clock(k INTEGER PRIMARY KEY, time INTEGER, v INTEGER);
             CREATE TABLE IF NOT EXISTS _sync_device(sender INTEGER PRIMARY KEY, user TEXT, device BLOB, batch INTEGER NOT NULL DEFAULT 0, skipped TEXT NOT NULL DEFAULT '', UNIQUE(user,device));
             CREATE TABLE IF NOT EXISTS _sync_hub(epoch INTEGER, trimmed INTEGER);
             INSERT INTO _sync_hub SELECT abs(random()>>1)+1, 0 WHERE NOT EXISTS(SELECT 1 FROM _sync_hub);",
        )?;
        schema.install(&tx, triggers)?;
        tx.commit()?;
        Ok(Hub { conn, schema, state, cache: HashMap::new(), apps: HashMap::new(), max_request: 64 << 20 })
    }

    /// For the server's own reads and writes. Changes made here are synced like any other.
    pub fn conn(&self) -> &Connection {
        &self.conn
    }
    pub fn into_conn(self) -> Connection {
        self.conn
    }
    /// Largest accepted request after unpacking. Default: 64 MiB.
    pub fn set_max_request(&mut self, bytes: usize) {
        self.max_request = bytes;
    }
    /// The number of the latest change.
    pub fn version(&self) -> Result<i64> {
        Ok(self.q("SELECT coalesce(max(v),0) FROM _sync_log")?.query_row([], |r| r.get(0))?)
    }
    /// Forgets all but the newest `keep` changes. Devices that are further behind download
    /// everything again and keep their unsent edits.
    pub fn trim(&self, keep: i64) -> Result<()> {
        let limit = self.version()? - keep.max(0);
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("UPDATE _sync_hub SET trimmed=max(trimmed,?1)", [limit])?;
        // The newest entry stays, so numbers are never used twice.
        tx.execute("DELETE FROM _sync_log WHERE v<=?1 AND v<(SELECT max(v) FROM _sync_log)", [limit])?;
        Ok(tx.commit()?)
    }
    /// Call once after restoring the hub from a backup. Devices then download everything again.
    pub fn restored(&mut self) -> Result<()> {
        self.conn.execute("UPDATE _sync_hub SET epoch=abs(random()>>1)+1", [])?;
        self.cache.clear();
        Ok(())
    }

    /// Answers one request from a device. `user` must come from the sign-in, never from the device.
    pub fn handle(&mut self, user: &str, request: &[u8]) -> Result<Vec<u8>> {
        let raw = unpack(request, self.max_request)?;
        self.conn.execute_batch("BEGIN IMMEDIATE")?;
        let result = self.answer(user, &raw);
        self.state.edit_time.store(0, Relaxed);
        self.state.sender.store(0, Relaxed);
        let ask = |kind: u8| {
            let mut w = Writer::default();
            w.byte(VERSION);
            w.byte(kind);
            Ok(w.pack())
        };
        let result = match result {
            Ok(Answer::Reply(reply)) => match self.conn.execute_batch("COMMIT") {
                Ok(()) => return Ok(reply),
                Err(e) => Err(e.into()),
            },
            // Undo everything; the device sends its edits again together with the answer.
            Ok(Answer::NeedScopes) => ask(NEED_SCOPES),
            Ok(Answer::NeedSchema) => ask(NEED_SCHEMA),
            Err(e) => Err(e),
        };
        self.cache.clear();
        if !self.conn.is_autocommit() {
            self.conn.execute_batch("ROLLBACK")?;
        }
        result
    }

    fn q(&self, sql: &str) -> Result<CachedStatement<'_>> {
        cached(&self.conn, sql)
    }

    fn read_request<'a>(&mut self, user: &str, raw: &'a [u8]) -> Result<Option<(Request<'a>, Arc<App>)>> {
        let mut r = Reader(raw);
        if r.byte()? != VERSION {
            return Err(Error::Protocol("unknown version"));
        }
        let (device, hash, has) = (r.bytes()?, r.uint()?, r.byte()?);
        let key = (user.to_string(), device.to_vec());
        if has & HAS_SCHEMA != 0 {
            if self.apps.len() >= 100_000 {
                self.apps.clear(); // devices are asked again
            }
            self.apps.insert(key.clone(), Arc::new(App::read(r.bytes()?, &self.schema)?));
        }
        let app = match self.apps.get(&key) {
            Some(app) if app.hash == hash => app.clone(),
            _ => return Ok(None),
        };
        let (epoch, cursor, scope_hash, batch, now) = (r.int()?, r.int()?, r.uint()?, r.int()?, r.int()?);
        // An unknown label only means that no rows match it. It must never count as access.
        let labels = r.strs()?.into_iter().filter(|l| self.schema.is_label(l)).map(String::from).collect();
        let missing = (0..r.uint()?).map(|_| r.index(app.tables.len())).collect::<Result<_>>()?;
        let scopes = if has & HAS_SCOPES != 0 { Some(r.strs()?.into_iter().map(String::from).collect()) } else { None };
        Ok(Some((Request { device, epoch, cursor, scope_hash, batch, now, labels, scopes, missing, body: r }, app)))
    }

    fn answer(&mut self, user: &str, raw: &[u8]) -> Result<Answer> {
        let Some((mut req, app)) = self.read_request(user, raw)? else { return Ok(Answer::NeedSchema) };
        let (sender, done, skipped) = self.device(user, req.device)?;
        let start = self.version()?;
        let mut follow = Followup::default();
        if req.batch > 0 {
            let fresh = req.batch > done;
            if !fresh {
                // What counts is what was left out when the batch was applied, not what fits now.
                follow.skipped = skipped.split(',').filter(|s| !s.is_empty()).map(String::from).collect();
            }
            self.apply_batch(user, sender, &mut req, &app, fresh, &mut follow)?;
            if fresh {
                self.q("UPDATE _sync_device SET batch=?1,skipped=?2 WHERE sender=?3")?.execute(params![req.batch, follow.skipped.join(","), sender])?;
            }
        }
        let top = self.version()?;
        self.refresh_scopes(sender, user, &req.labels, top)?;
        let cache = &self.cache[&sender];
        let visible = &cache.visible;

        let (epoch, trimmed): (i64, i64) = self.q("SELECT epoch,trimmed FROM _sync_hub")?.query_row([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        let reset = req.cursor < trimmed || req.cursor > top || (req.cursor <= 0 && top > 0) || (req.epoch != epoch && req.epoch != 0);
        let (mut lost, mut gained) = (Scopes::new(), Scopes::new());
        if reset {
            gained = visible.clone();
        } else if cache.hash != req.scope_hash {
            let Some(old) = &req.scopes else { return Ok(Answer::NeedScopes) };
            lost = old.difference(visible).cloned().collect();
            gained = visible.difference(old).cloned().collect();
        }
        // Tables that are sent completely.
        let full: HashSet<usize> = (0..self.schema.tables.len()).filter(|t| app.by_hub[*t].is_some_and(|i| reset || req.missing.contains(&i))).collect();

        let mut w = Writer::default();
        w.byte(VERSION);
        w.byte(CHANGES);
        w.int(epoch);
        w.int(top);
        w.int(req.batch);
        w.byte(reset as u8);
        w.strs(lost.iter());
        w.strs(gained.iter());
        let waiting: Vec<(usize, u8)> = app.tables.iter().enumerate().filter_map(|(i, t)| t.hub.as_ref().err().map(|e| (i, *e))).collect();
        w.uint(waiting.len() as u64);
        for (i, reason) in waiting {
            w.uint(i as u64);
            w.byte(reason);
        }
        w.strs(follow.skipped.iter());
        w.uint(full.len() as u64);
        for t in &full {
            w.uint(app.by_hub[*t].expect("filtered") as u64);
        }
        w.uint(follow.refused.len() as u64);
        for (t, id) in &follow.refused {
            w.uint(app.by_hub[*t].expect("came from the app") as u64);
            w.str(id);
        }
        self.write_changes(&mut w, &req, &app, sender, start, top, &full, visible, &lost, &gained, follow)?;
        w.byte(END);
        Ok(Answer::Reply(w.pack()))
    }

    fn device(&self, user: &str, device: &[u8]) -> Result<(i64, i64, String)> {
        let found = self.q("SELECT sender,batch,skipped FROM _sync_device WHERE user=?1 AND device=?2")?.query_row(params![user, device], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional()?;
        if let Some(x) = found {
            return Ok(x);
        }
        self.q("INSERT INTO _sync_device(user,device) VALUES(?1,?2)")?.execute(params![user, device])?;
        Ok((self.conn.last_insert_rowid(), 0, String::new()))
    }

    // ---- scopes ----

    fn granted(&self, user: &str) -> Result<Scopes> {
        let mut s = Scopes::from(["all".to_string(), format!("user:{user}")]);
        for g in &self.schema.grants {
            let mut q = self.q(&g.sql)?;
            let mut rows = q.query([user])?;
            while let Some(r) = rows.next()? {
                s.insert(format!("{}:{}", text(r.get_ref(0)?), text(r.get_ref(1)?)));
            }
        }
        Ok(s)
    }

    fn refresh_scopes(&mut self, sender: i64, user: &str, labels: &[String], top: i64) -> Result<()> {
        if let Some(c) = self.cache.get(&sender) {
            if c.labels == labels {
                let trimmed: i64 = self.q("SELECT trimmed FROM _sync_hub")?.query_row([], |r| r.get(0))?;
                let mut fresh = c.version == top || c.version >= trimmed;
                if fresh && c.version != top {
                    for t in self.schema.grants.iter().flat_map(|g| &g.tables) {
                        let changed: bool = self.q("SELECT EXISTS(SELECT 1 FROM _sync_log WHERE v>?1 AND t=?2)")?.query_row(params![c.version, self.schema.index(t) as i64], |r| r.get(0))?;
                        fresh &= !changed;
                    }
                }
                if fresh {
                    self.cache.get_mut(&sender).expect("just found").version = top;
                    return Ok(());
                }
            }
        }
        let mut visible = self.granted(user)?;
        visible.retain(|s| !self.schema.is_label(s));
        visible.extend(labels.iter().cloned());
        let hash = scope_hash(visible.iter());
        self.cache.insert(sender, CachedScopes { version: top, labels: labels.to_vec(), visible, hash });
        Ok(())
    }

    fn scope_of(&self, t: usize, row: i64) -> Result<Option<String>> {
        let t = &self.schema.tables[t];
        let mut q = self.q(&format!("SELECT {} FROM {} r WHERE _id=?1", self.schema.scope_sql(t, "r"), t.name))?;
        Ok(q.query_row([row], |r| r.get::<_, Option<String>>(0)).optional()?.flatten())
    }
    fn is_visible(&self, t: usize, row: i64, scopes: &Scopes) -> Result<bool> {
        Ok(self.scope_of(t, row)?.is_some_and(|s| scopes.contains(&s)))
    }

    // ---- changes from the device ----

    fn find(&self, t: usize, id: &str) -> Result<Option<i64>> {
        let t = &self.schema.tables[t];
        let mut q = self.q(&format!("SELECT _id FROM {} WHERE {}", t.name, t.id_where()))?;
        Ok(q.query_row(params_from_iter(id_parts(id, t.id.len())?), |r| r.get(0)).optional()?)
    }

    fn holds(&self, t: &Table, sql: &str, row: i64, user: &str) -> Result<bool> {
        let mut q = self.q(&format!("SELECT coalesce(({sql}),0)<>0 FROM {} r WHERE r._id=?2 AND ?1=?1", t.name))?;
        Ok(q.query_row(params![user, row], |r| r.get(0)).optional()?.unwrap_or(false))
    }

    fn is_hidden(&self, t: usize, row: i64, granted: &Scopes) -> Result<bool> {
        Ok(!self.scope_of(t, row)?.is_some_and(|s| granted.contains(&s) || self.schema.is_label(&s)))
    }

    /// The scope check and the table's own rule, on the row as it is now.
    fn may_change(&self, t: usize, row: i64, user: &str, granted: &Scopes, new: bool) -> Result<bool> {
        let tb = &self.schema.tables[t];
        let Some(scope) = self.scope_of(t, row)? else { return Ok(false) };
        let in_scope = match &tb.insert_if {
            Some(sql) if new => self.holds(tb, sql, row, user)?,
            _ => granted.contains(&scope) || self.schema.is_label(&scope),
        };
        Ok(in_scope && tb.rule.as_ref().map_or(Ok(true), |r| self.holds(tb, r, row, user))?)
    }

    fn apply_batch(&self, user: &str, sender: i64, req: &mut Request, app: &App, fresh: bool, f: &mut Followup) -> Result<()> {
        let hub_now = self.state.now();
        let epoch: i64 = self.q("SELECT epoch FROM _sync_hub")?.query_row([], |r| r.get(0))?;
        // After a restore, version numbers from before mean nothing. Then only the time decides.
        let known_epoch = req.epoch == epoch;
        self.state.sender.store(sender, Relaxed);
        let mut granted = self.granted(user)?;
        let grants_from = |t: usize| self.schema.grants.iter().any(|g| g.tables.contains(&self.schema.tables[t].name));
        // The hub's table, or None if these edits have to stay on the device.
        let before = f.skipped.clone();
        let fits = |i: usize, f: &mut Followup| match &app.tables[i] {
            t if !fresh && before.contains(&t.name) => None,
            t => match &t.hub {
                Ok((t, columns)) => Some((*t, columns.as_slice())),
                Err(_) => {
                    if fresh && !f.skipped.contains(&t.name) {
                        f.skipped.push(t.name.clone());
                    }
                    None
                }
            },
        };
        let r = &mut req.body;
        for _ in 0..r.uint()? {
            let i = r.index(app.tables.len())?;
            let id = r.str()?;
            let Some((t, _)) = fits(i, f) else { continue };
            let row = self.find(t, id)?;
            if !fresh {
                // Already applied, but the reply was lost: just send how things are now.
                f.resend_family.push((t, id.into()));
                continue;
            }
            let row = match row {
                Some(row) if !self.is_hidden(t, row, &granted)? => row,
                // Same answer for a hidden row as for one that does not exist. It may be visible
                // again after this batch (left and joined again), so send how things are then.
                _ => {
                    f.resend_family.push((t, id.into()));
                    continue;
                }
            };
            if self.may_change(t, row, user, &granted, false)? {
                self.q(&format!("DELETE FROM {} WHERE _id=?1", self.schema.tables[t].name))?.execute([row])?;
                if grants_from(t) {
                    granted = self.granted(user)?;
                }
            } else {
                f.refused.push((t, id.into()));
                f.resend_family.push((t, id.into()));
            }
        }
        for _ in 0..r.uint()? {
            let kind = r.byte()?;
            let i = r.index(app.tables.len())?;
            let width = app.tables[i].width;
            let fit = fits(i, f);
            // Only the age counts, so a device with a wrong clock does no harm.
            let time = |r: &mut Reader| -> Result<i64> { Ok(hub_now.saturating_sub(req.now.saturating_sub(r.int()?).max(0)).max(1)) };
            let (t, id, change) = if kind == ROW {
                let time = time(r)?;
                let values = (0..width).map(|_| r.value()).collect::<Result<Vec<_>>>()?;
                let Some((t, columns)) = fit else { continue };
                let tb = &self.schema.tables[t];
                let mut id = String::new();
                for c in &tb.id {
                    let i = columns.iter().position(|x| tb.columns[*x].name == *c).ok_or(Error::Protocol("id columns missing"))?;
                    if !id.is_empty() {
                        id.push('\x1f');
                    }
                    id += values[i].text()?;
                }
                (t, id, Change::New { time, columns, values })
            } else if kind == COLUMNS {
                let id = r.str()?.to_string();
                let mut edits = vec![];
                for _ in 0..r.uint()? {
                    let column = r.index(width)?;
                    let (time, base, value) = (time(r)?, r.int()?, r.value()?);
                    let Some((t, columns)) = fit else { continue };
                    let column = columns[column];
                    if self.schema.tables[t].is_id(column) {
                        return Err(Error::Protocol("ids cannot change"));
                    }
                    edits.push(Edit { column, time, base: if known_epoch { base } else { 0 }, value });
                }
                let Some((t, _)) = fit else { continue };
                (t, id, Change::Edits(edits))
            } else {
                return Err(Error::Protocol("unknown change"));
            };
            let tb = &self.schema.tables[t];
            let old = self.find(t, &id)?;
            if !fresh {
                f.resend_family.push((t, id));
                continue;
            }
            let is_new = matches!(change, Change::New { .. });
            let has_children = self.schema.children(&tb.name).next().is_some();
            let moved = matches!((&change, &tb.scope), (Change::Edits(e), Scope::Column { column, .. }) if e.iter().any(|e| tb.columns[e.column].name == *column));
            match self.apply(t, old, change, user, sender, &mut granted, grants_from(t))? {
                Applied::AsSent(row) if !moved => {
                    f.accepted.push((t, row));
                    // Others may already have added children to a row this device thought was new.
                    if is_new && has_children {
                        f.resend_family.push((t, id));
                    }
                }
                Applied::Changed if !moved && !is_new => f.resend.push((t, id)),
                Applied::AsSent(_) | Applied::Changed => f.resend_family.push((t, id)),
                Applied::Refused => {
                    f.refused.push((t, id.clone()));
                    f.resend_family.push((t, id));
                }
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn apply(&self, t: usize, old: Option<i64>, change: Change, user: &str, sender: i64, granted: &mut Scopes, grants: bool) -> Result<Applied> {
        match old {
            None if matches!(change, Change::Edits(_)) => return Ok(Applied::Changed), // deleted meanwhile
            Some(row) if matches!(change, Change::Edits(_)) && self.is_hidden(t, row, granted)? => return Ok(Applied::Changed),
            Some(row) if !self.may_change(t, row, user, granted, false)? => return Ok(Applied::Refused),
            _ => {}
        }
        self.conn.execute_batch("SAVEPOINT edit")?;
        match self.write(t, old, &change, sender) {
            Ok((row, as_sent)) => {
                if grants {
                    *granted = self.granted(user)?;
                }
                if self.may_change(t, row, user, granted, old.is_none())? {
                    self.conn.execute_batch("RELEASE edit")?;
                    return Ok(if as_sent { Applied::AsSent(row) } else { Applied::Changed });
                }
            }
            // The data itself is wrong. Anything else (disk full, ...) stops the whole request.
            Err(Error::Sqlite(rusqlite::Error::SqliteFailure(e, _))) if matches!(e.code, ErrorCode::ConstraintViolation | ErrorCode::TypeMismatch) => {}
            Err(e) => return Err(e),
        }
        self.conn.execute_batch("ROLLBACK TO edit; RELEASE edit")?;
        if grants {
            *granted = self.granted(user)?;
        }
        Ok(Applied::Refused)
    }

    /// Returns the row, and whether every value was taken over as sent.
    fn write(&self, t: usize, old: Option<i64>, change: &Change, sender: i64) -> Result<(i64, bool)> {
        let tb = &self.schema.tables[t];
        let raise = |column: usize, value: &V, row: i64| -> Result<bool> {
            let c = &tb.columns[column].name;
            value.int()?;
            Ok(self.q(&format!("UPDATE {} SET {c}=?1 WHERE _id=?2 AND {c}<?1", tb.name))?.execute(params![value, row])? > 0)
        };
        match (change, old) {
            (Change::New { time, columns, values }, Some(row)) => {
                self.state.edit_time.store(*time, Relaxed);
                for (c, v) in columns.iter().zip(values) {
                    if tb.columns[*c].merge == Merge::Max {
                        raise(*c, v, row)?;
                    }
                }
                Ok((row, false))
            }
            (Change::New { time, columns, values }, None) => {
                self.state.edit_time.store(*time, Relaxed);
                let marks = vec!["?"; values.len()].join(",");
                self.q(&format!("INSERT INTO {}({}) VALUES({marks})", tb.name, tb.names(columns)))?.execute(params_from_iter(values.iter()))?;
                Ok((self.conn.last_insert_rowid(), true))
            }
            (Change::Edits(edits), Some(row)) => {
                let mut as_sent = true;
                for e in edits {
                    self.state.edit_time.store(e.time, Relaxed);
                    let c = &tb.columns[e.column];
                    match c.merge {
                        Merge::Sum => {
                            e.value.int()?;
                            self.q(&format!("UPDATE {0} SET {1}={1}+?1 WHERE _id=?2", tb.name, c.name))?.execute(params![e.value, row])?;
                        }
                        Merge::Max => as_sent &= raise(e.column, &e.value, row)?,
                        Merge::Last => {
                            if self.wins(key(t, row, e.column), e, sender)? {
                                self.q(&format!("UPDATE {} SET {}=?1 WHERE _id=?2", tb.name, c.name))?.execute(params![e.value, row])?;
                            } else {
                                as_sent = false;
                            }
                        }
                    }
                }
                Ok((row, as_sent))
            }
            (Change::Edits(_), None) => unreachable!("handled by apply"),
        }
    }

    /// An edit wins if the device had seen the current value, or edited later, or wrote both.
    fn wins(&self, k: i64, e: &Edit, sender: i64) -> Result<bool> {
        let current: Option<(i64, i64)> = self.q("SELECT time,v FROM _sync_clock WHERE k=?1")?.query_row([k], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        let Some((time, v)) = current else { return Ok(true) };
        if v <= e.base || e.time > time {
            return Ok(true);
        }
        let author: Option<i64> = self.q("SELECT sender FROM _sync_log WHERE v=?1")?.query_row([v], |r| r.get(0)).optional()?;
        Ok(author == Some(sender))
    }

    // ---- changes for the device ----

    #[allow(clippy::too_many_arguments)]
    fn write_changes(&self, w: &mut Writer, req: &Request, app: &App, sender: i64, start: i64, top: i64, full: &HashSet<usize>, visible: &Scopes, lost: &Scopes, gained: &Scopes, f: Followup) -> Result<()> {
        let tables = &self.schema.tables;
        // Losing a scope may have removed the device's own new rows too, so send those again.
        let own: HashSet<RowRef> = if lost.is_empty() { f.accepted.iter().copied().collect() } else { HashSet::new() };
        let (mut whole, mut partial, mut removed) = (HashSet::<RowRef>::new(), HashSet::<RowRef>::new(), HashSet::<IdRef>::new());
        if top > req.cursor && full.len() < app.by_hub.iter().flatten().count() {
            let mut q = self.q("SELECT v,t,row,op,sender,id,scope FROM _sync_log WHERE v>?1")?;
            let mut rows = q.query([req.cursor])?;
            while let Some(r) = rows.next()? {
                let (v, t, row, op, by): (i64, i64, i64, i64, i64) = (r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?);
                let t = t as usize;
                if app.by_hub[t].is_none() || full.contains(&t) {
                    continue; // not in this app, or sent completely anyway
                }
                let mine = by == sender && v > start;
                match op {
                    CREATED | EDITED if mine && own.contains(&(t, row)) => {}
                    CREATED => _ = whole.insert((t, row)),
                    EDITED => _ = partial.insert((t, row)),
                    _ => {
                        let skip = mine && op == DELETED && tables[t].parent.is_none();
                        if !skip && visible.contains(text(r.get_ref(6)?)) {
                            removed.insert((t, text(r.get_ref(5)?).into()));
                        }
                    }
                }
            }
        }

        let mut resend = f.resend;
        let mut families: HashSet<IdRef> = HashSet::new();
        for (t, id) in f.resend_family {
            let mut has_children = false;
            let shown = match self.find(t, &id)? {
                Some(row) => self.is_visible(t, row, visible)?,
                None => false,
            };
            for (ci, child, column) in self.schema.children(&tables[t].name).filter(|c| app.by_hub[c.0].is_some()) {
                has_children = true;
                if !shown {
                    continue; // removing the row on the device removes its children too
                }
                let mut q = self.q(&format!("SELECT {} FROM {} r WHERE r.{column}=?1", child.id_sql("r"), child.name))?;
                for id in q.query_map([&id], |r| r.get::<_, String>(0))? {
                    resend.push((ci, id?));
                }
            }
            if has_children {
                families.insert((t, id.clone()));
            }
            resend.push((t, id));
        }
        for (t, row) in f.accepted {
            if !self.is_visible(t, row, visible)? {
                let tb = &tables[t];
                let id = self.q(&format!("SELECT {} FROM {} r WHERE _id=?1", tb.id_sql("r"), tb.name))?.query_row([row], |r| r.get(0)).optional()?;
                removed.extend(id.map(|id| (t, id)));
            }
        }
        for (t, id) in resend {
            match self.find(t, &id)? {
                Some(row) if self.is_visible(t, row, visible)? => _ = whole.insert((t, row)),
                _ => _ = removed.insert((t, id)),
            }
        }
        for (t, id) in removed {
            if let Some(row) = self.find(t, &id)? {
                if self.is_visible(t, row, visible)? {
                    continue;
                }
            }
            w.byte(REMOVE);
            w.uint(app.by_hub[t].expect("filtered above") as u64);
            w.str(&id);
        }
        for (t, id) in families {
            w.byte(CLEAR_CHILDREN);
            w.uint(app.by_hub[t].expect("came from the app") as u64);
            w.str(&id);
        }

        let by_table = |set: HashSet<RowRef>| {
            let mut m: BTreeMap<usize, Vec<i64>> = BTreeMap::new();
            for (t, row) in set {
                m.entry(t).or_default().push(row);
            }
            m.values_mut().for_each(|v| v.sort_unstable());
            m
        };
        partial.retain(|x| !whole.contains(x));
        let (whole, partial) = (by_table(whole), by_table(partial));
        for (t, tb) in tables.iter().enumerate() {
            let Some((number, known)) = app.table(t) else { continue };
            let count = known.len();
            let columns = tb.names(known);
            let scope = self.schema.scope_sql(tb, &tb.name);
            let put = |w: &mut Writer, r: &Row| -> Result<()> {
                w.byte(ROW);
                w.uint(number as u64);
                for i in 0..count {
                    w.value(r.get_ref(i)?);
                }
                Ok(())
            };
            let all = full.contains(&t);
            self.write_gained(w, tb, &columns, count, &scope, if all { visible } else { gained }, &put)?;
            if all {
                continue;
            }
            if let Some(rows) = whole.get(&t) {
                let mut q = self.q(&format!("SELECT {columns},{scope} FROM {} WHERE _id=?1", tb.name))?;
                for row in rows {
                    let mut found = q.query([row])?;
                    if let Some(r) = found.next()? {
                        let s = text(r.get_ref(count)?);
                        if visible.contains(s) && !gained.contains(s) {
                            put(w, r)?;
                        }
                    }
                }
            }
            if let Some(rows) = partial.get(&t) {
                let mut q = self.q(&format!("SELECT {columns},{scope},{} FROM {} WHERE _id=?1", tb.id_sql(&tb.name), tb.name))?;
                let mut edited = self.q("SELECT k&255 FROM _sync_clock WHERE k BETWEEN ?1 AND ?2 AND v>?3")?;
                for row in rows {
                    let mut found = q.query([row])?;
                    let Some(r) = found.next()? else { continue };
                    let s = text(r.get_ref(count)?);
                    if !visible.contains(s) || gained.contains(s) {
                        continue;
                    }
                    let mut changed = vec![];
                    for c in edited.query_map(params![key(t, *row, 0), key(t, *row, WHOLE_ROW), req.cursor], |r| r.get::<_, i64>(0))? {
                        let c = c? as usize;
                        changed.extend(known.iter().position(|k| *k == c));
                    }
                    if changed.is_empty() {
                        continue;
                    }
                    w.byte(COLUMNS);
                    w.uint(number as u64);
                    w.str(text(r.get_ref(count + 1)?));
                    w.uint(changed.len() as u64);
                    for c in changed {
                        w.uint(c as u64);
                        w.value(r.get_ref(c)?);
                    }
                }
            }
        }
        Ok(())
    }

    /// Everything in scopes the device did not have before.
    #[allow(clippy::too_many_arguments)]
    fn write_gained(&self, w: &mut Writer, tb: &Table, columns: &str, count: usize, scope: &str, gained: &Scopes, put: &dyn Fn(&mut Writer, &Row) -> Result<()>) -> Result<()> {
        let (kind, filter) = self.schema.scope_filter(tb);
        let keys: Vec<&str> = if kind == "all" {
            gained.get("all").iter().map(|_| "").collect()
        } else {
            gained.iter().filter_map(|s| s.split_once(':')).filter(|(k, _)| *k == kind).map(|(_, v)| v).collect()
        };
        if keys.len() <= 4 {
            for k in keys {
                let mut q = self.q(&format!("SELECT {columns} FROM {} WHERE {filter} ORDER BY _id", tb.name))?;
                let mut rows = q.query([k])?;
                while let Some(r) = rows.next()? {
                    put(w, r)?;
                }
            }
        } else {
            // Many scopes: one pass over the table is faster than one search for each.
            let mut q = self.q(&format!("SELECT {columns},{scope} FROM {} ORDER BY _id", tb.name))?;
            let mut rows = q.query([])?;
            while let Some(r) = rows.next()? {
                if gained.contains(text(r.get_ref(count)?)) {
                    put(w, r)?;
                }
            }
        }
        Ok(())
    }
}
