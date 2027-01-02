//! The hub. `_sync_log` has one small entry per change; its key is the order of all changes.
//! `_sync_clock` has the time of the last edit per column, only for columns edited after creation.
use crate::{
    Error, Hook, Merge, Refused, Result, Schema, Scope, Stop, Table, Values,
    app::App,
    hook::{self, NoHook},
    state::{Clock, State, WHOLE_ROW, cached, id_parts, key, key_sql, scope_hash, system_clock, text},
    wire::*,
};
use rusqlite::{CachedStatement, Connection, ErrorCode, OptionalExtension, params, params_from_iter};
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    panic::{AssertUnwindSafe, catch_unwind, resume_unwind},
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

/// Tried again if refused, because a later edit of the same request may allow it.
const PASSES: usize = 4;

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
    /// Tables that are not synced for now.
    paused: HashSet<String>,
    max_request: usize,
    page: usize,
    /// The newest change before the request that is being answered.
    began: i64,
}

struct ColumnEdit<'a> {
    column: usize,
    time: i64,
    base: i64,
    value: V<'a>,
}
enum Change<'a> {
    New { time: i64, columns: &'a [usize], values: Vec<V<'a>> },
    Edits(Vec<ColumnEdit<'a>>),
}
enum Applied {
    /// The device already shows the right values.
    AsSent(i64),
    /// Something newer won; the device needs the hub's row.
    Changed,
    Refused(String, String),
}

/// Rows a device has not received yet. They are sent in the order of `_id`.
#[derive(Debug)]
struct Load {
    table: usize,
    /// None means all the user may see.
    scopes: Option<Vec<String>>,
    after: i64,
}
impl Load {
    fn waits(&self, table: usize, row: i64, scope: &str) -> bool {
        self.table == table && row > self.after && self.scopes.as_ref().is_none_or(|s| s.iter().any(|x| x == scope))
    }
}

struct Request<'a> {
    device: &'a [u8],
    epoch: i64,
    cursor: i64,
    scope_hash: u64,
    batch: i64,
    /// The last batch whose reply arrived.
    confirmed: i64,
    now: i64,
    labels: Vec<String>,
    scopes: Option<Scopes>,
    /// The app's tables that need all their rows.
    missing: Vec<usize>,
    /// The app's table, and the oldest time it has.
    windows: Vec<(usize, i64)>,
    loads: Vec<Load>,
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
    refused: Vec<(IdRef, String, String)>,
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
        q += &format!(
            "CREATE TRIGGER _sync_{n}_cascade_{0} BEFORE DELETE ON {n} WHEN _sync_on() BEGIN DELETE FROM {0} WHERE {column}=OLD.{1}; END;",
            child.name, t.id[0]
        );
    }
    q += &format!(
        "CREATE TRIGGER _sync_{n}_i AFTER INSERT ON {n} WHEN _sync_on() BEGIN INSERT INTO _sync_log(t,row,op,sender) VALUES({i},NEW._id,{CREATED},_sync_sender()); END;"
    );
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
        } else if let Some((_, ms)) = t.window.as_ref().filter(|(column, _)| column == c) {
            // The row was too old for devices, so they do not have it.
            let was_old = format!("OLD.{c}<_sync_since({ms}) AND NEW.{c}>OLD.{c}");
            moved += &format!("INSERT INTO _sync_log(t,row,op,sender) SELECT {i},NEW._id,{CREATED},_sync_sender() WHERE {was_old};");
            for (ci, child, column) in s.children(n) {
                moved += &format!(
                    "INSERT INTO _sync_log(t,row,op,sender) SELECT {ci},x._id,{CREATED},_sync_sender() FROM {} x WHERE x.{column}=NEW.{} AND {was_old};",
                    child.name, t.id[0]
                );
            }
        }
        q += &format!(
            "CREATE TRIGGER _sync_{n}_u{j} AFTER UPDATE OF {c} ON {n} WHEN _sync_on() AND NEW.{c} IS NOT OLD.{c} BEGIN {moved}
               INSERT INTO _sync_log(t,row,op,sender) VALUES({i},NEW._id,{EDITED},_sync_sender());
               INSERT INTO _sync_clock VALUES({},_sync_now(),(SELECT max(v) FROM _sync_log),_sync_author())
                 ON CONFLICT DO UPDATE SET time=max(excluded.time,time+1), v=excluded.v, sender=excluded.sender; END;",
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

    /// Opens a hub while retaining explicitly retired stored tables outside the live sync schema.
    pub fn open_except(conn: Connection, schema: Schema, retired: &std::collections::HashSet<String>) -> Result<Hub> {
        Hub::open_filtered(conn, schema, system_clock(), retired)
    }

    pub fn open_with_clock(conn: Connection, schema: Schema, clock: Clock) -> Result<Hub> {
        Hub::open_filtered(conn, schema, clock, &std::collections::HashSet::new())
    }

    fn open_filtered(conn: Connection, mut schema: Schema, clock: Clock, retired: &std::collections::HashSet<String>) -> Result<Hub> {
        schema.validate()?;
        let state = State::register(&conn, clock)?;
        conn.set_prepared_statement_cache_capacity(512);
        conn.execute_batch("PRAGMA recursive_triggers=ON")?;
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS _sync_log(v INTEGER PRIMARY KEY, t INTEGER, row INTEGER, op INTEGER, sender INTEGER, id TEXT, scope TEXT);
             CREATE TABLE IF NOT EXISTS _sync_clock(k INTEGER PRIMARY KEY, time INTEGER, v INTEGER, sender INTEGER);
             CREATE TABLE IF NOT EXISTS _sync_device(sender INTEGER PRIMARY KEY, user TEXT, device BLOB, batch INTEGER NOT NULL DEFAULT 0, skipped TEXT NOT NULL DEFAULT '', UNIQUE(user,device));
             CREATE TABLE IF NOT EXISTS _sync_refused(sender INTEGER, batch INTEGER, n INTEGER, t INTEGER, id TEXT, code TEXT, message TEXT, PRIMARY KEY(sender,batch,n)) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS _sync_mark(time INTEGER PRIMARY KEY, v INTEGER);
             CREATE TABLE IF NOT EXISTS _sync_hub(epoch INTEGER, trimmed INTEGER);
             INSERT INTO _sync_hub SELECT abs(random()>>1)+1, 0 WHERE NOT EXISTS(SELECT 1 FROM _sync_hub);",
        )?;
        let installed = schema.install_except(&tx, triggers, retired)?;
        for i in installed.shared {
            // Rows which used to belong to one user now belong to everyone. Replay them as creations
            // so current apps receive them even when their cursor was already at the newest change.
            let table = &schema.tables[i];
            tx.execute(&format!("INSERT INTO _sync_log(t,row,op,sender) SELECT {i},_id,{CREATED},_sync_sender() FROM {}", table.name), [])?;
        }
        tx.commit()?;
        let mut paused = retired.clone();
        paused.extend(schema.retired.iter().cloned());
        Ok(Hub { conn, schema, state, cache: HashMap::new(), apps: HashMap::new(), paused, max_request: 64 << 20, began: 0, page: 4 << 20 })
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
    /// How large a reply gets, before packing. What does not fit follows with the next one. Default: 4 MiB.
    pub fn set_page(&mut self, bytes: usize) {
        self.page = bytes.max(1);
    }
    /// These tables are not synced for now (`Reason::Paused`). Devices keep their edits, and download
    /// the tables again afterwards.
    pub fn pause(&mut self, tables: impl IntoIterator<Item = String>) {
        let tables = tables.into_iter().collect();
        if self.paused != tables {
            self.paused = tables;
            self.apps.clear(); // devices are asked again
        }
    }
    /// The number of the latest change.
    pub fn version(&self) -> Result<i64> {
        Ok(self.q("SELECT coalesce(max(v),0) FROM _sync_log")?.query_row([], |r| r.get(0))?)
    }
    /// Forgets all but the newest `keep` changes. Devices that are further behind download
    /// everything again and keep their unsent edits.
    pub fn trim(&self, keep: i64) -> Result<()> {
        self.trim_to(self.version()? - keep.max(0))
    }
    /// The same by time. Call it regularly: it only knows the times at which it was called.
    pub fn trim_older(&self, than: std::time::Duration) -> Result<()> {
        let now = self.state.now();
        let limit = now.saturating_sub(than.as_millis() as i64);
        let old: Option<i64> = self.conn.query_row("SELECT max(v) FROM _sync_mark WHERE time<=?1", [limit], |r| r.get(0))?;
        if let Some(v) = old {
            self.trim_to(v)?;
            self.conn.execute("DELETE FROM _sync_mark WHERE time<=?1", [limit])?;
        }
        let v = self.version()?;
        let news: bool =
            self.conn.query_row("SELECT coalesce((SELECT v FROM _sync_mark ORDER BY time DESC LIMIT 1),0)<>?1", [v], |r| r.get(0))?;
        if news {
            self.conn.execute("INSERT OR REPLACE INTO _sync_mark VALUES(?1,?2)", [now, v])?;
        }
        Ok(())
    }
    fn trim_to(&self, limit: i64) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("UPDATE _sync_hub SET trimmed=max(trimmed,?1)", [limit])?;
        // The newest entry stays, so numbers are never used twice.
        tx.execute("DELETE FROM _sync_log WHERE v<=?1 AND v<(SELECT max(v) FROM _sync_log)", [limit])?;
        Ok(tx.commit()?)
    }
    /// Call once after restoring the hub from a backup. Devices then download everything again.
    pub fn restored(&mut self) -> Result<()> {
        Hub::mark_restored(&self.conn)?;
        self.cache.clear();
        Ok(())
    }

    /// The same for a file that is not open as a hub.
    pub fn mark_restored(conn: &Connection) -> Result<()> {
        conn.execute("UPDATE _sync_hub SET epoch=abs(random()>>1)+1", [])?;
        Ok(())
    }

    /// Answers one request from a device. `user` must come from the sign-in, never from the device.
    pub fn handle(&mut self, user: &str, request: &[u8]) -> Result<Vec<u8>> {
        self.handle_with(user, request, &mut NoHook)
    }

    /// The same with a hook, which sees and can refuse the edits. It may run again for the same edits,
    /// but then nothing of the earlier time was saved.
    pub fn handle_with(&mut self, user: &str, request: &[u8], hook: &mut dyn Hook) -> Result<Vec<u8>> {
        let raw = unpack(request, self.max_request)?;
        self.conn.execute_batch("BEGIN IMMEDIATE")?;
        self.state.shown_at.store(self.state.now(), Relaxed);
        let result = catch_unwind(AssertUnwindSafe(|| self.answer(user, &raw, hook)));
        for s in [&self.state.edit_time, &self.state.sender, &self.state.cause, &self.state.shown_at] {
            s.store(0, Relaxed);
        }
        let result = result.unwrap_or_else(|panic| {
            self.cache.clear();
            let _ = self.conn.execute_batch("ROLLBACK");
            resume_unwind(panic)
        });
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
            return Err(Error::Version);
        }
        let (device, hash, has) = (r.bytes()?, r.uint()?, r.byte()?);
        let key = (user.to_string(), device.to_vec());
        if has & HAS_SCHEMA != 0 {
            if self.apps.len() >= 100_000 {
                self.apps.clear(); // devices are asked again
            }
            self.apps.insert(key.clone(), Arc::new(App::read(r.bytes()?, &self.schema, &self.paused)?));
        }
        let app = match self.apps.get(&key) {
            Some(app) if app.hash == hash => app.clone(),
            _ => return Ok(None),
        };
        let (epoch, cursor, scope_hash, batch, confirmed, now) = (r.int()?, r.int()?, r.uint()?, r.int()?, r.int()?, r.int()?);
        // An unknown label only means that no rows match it. It must never count as access.
        let labels = r.strs()?.into_iter().filter(|l| self.schema.is_label(l)).map(String::from).collect();
        let missing = (0..r.uint()?).map(|_| r.index(app.tables.len())).collect::<Result<_>>()?;
        let windows = (0..r.uint()?).map(|_| Ok((r.index(app.tables.len())?, r.int()?))).collect::<Result<_>>()?;
        let mut loads = vec![];
        for _ in 0..r.uint()? {
            let (table, after, all) = (r.index(app.tables.len())?, r.int()?, r.byte()? == 1);
            let scopes = if all { None } else { Some(r.strs()?.into_iter().map(String::from).collect()) };
            if let Ok((table, _)) = app.tables[table].hub {
                loads.push(Load { table, scopes, after });
            }
        }
        let scopes = if has & HAS_SCOPES != 0 { Some(r.strs()?.into_iter().map(String::from).collect()) } else { None };
        Ok(Some((
            Request { device, epoch, cursor, scope_hash, batch, confirmed, now, labels, scopes, missing, windows, loads, body: r },
            app,
        )))
    }

    fn answer(&mut self, user: &str, raw: &[u8], hook: &mut dyn Hook) -> Result<Answer> {
        let Some((mut req, app)) = self.read_request(user, raw)? else { return Ok(Answer::NeedSchema) };
        let (sender, done, skipped) = self.device(user, req.device)?;
        let start = self.version()?;
        self.began = start;
        let mut follow = Followup::default();
        self.q("DELETE FROM _sync_refused WHERE sender=?1 AND batch<=?2")?.execute([sender, req.confirmed])?;
        if req.batch > 0 {
            if req.batch > done {
                self.apply_batch(user, sender, &mut req, &app, hook, &mut follow)?;
                self.q("UPDATE _sync_device SET batch=?1,skipped=?2 WHERE sender=?3")?.execute(params![
                    req.batch,
                    follow.skipped.join(","),
                    sender
                ])?;
                for (n, ((t, id), code, message)) in follow.refused.iter().enumerate() {
                    self.q("INSERT INTO _sync_refused VALUES(?1,?2,?3,?4,?5,?6,?7)")?
                        .execute(params![sender, req.batch, n as i64, *t as i64, id, code, message])?;
                }
            } else {
                // What counts is what was left out when the batch was applied, not what fits now.
                follow.skipped = skipped.split(',').filter(|s| !s.is_empty()).map(String::from).collect();
                self.repeat_batch(sender, &mut req, &app, &mut follow)?;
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
        let tables = &self.schema.tables;
        let mut windows = vec![];
        for (t, tb) in tables.iter().enumerate() {
            let (Some((i, columns)), Some((column, ms))) = (app.table(t), &tb.window) else { continue };
            let c = columns.iter().position(|c| tb.columns[*c].name == *column);
            windows.push((i, c, self.state.since(*ms)));
        }
        // The window became longer: older rows have to be sent.
        let longer =
            |i: usize| req.windows.iter().any(|(w, since)| *w == i && windows.iter().find(|x| x.0 == i).is_none_or(|x| x.2 < *since));
        // Tables that are sent completely. Children always come with their parent.
        let is_longer: HashSet<usize> = windows.iter().map(|w| w.0).filter(|i| longer(*i)).collect();
        let mut full = BTreeSet::new();
        for (t, tb) in tables.iter().enumerate() {
            let Some(i) = app.by_hub[t] else { continue };
            if reset || req.missing.contains(&i) || longer(i) || self.schema.parent_of(tb).is_some_and(|p| full.contains(&p.0)) {
                full.insert(t);
            }
        }
        let loads = self.plan_loads(std::mem::take(&mut req.loads), &app, reset, &full, visible, &gained);

        let refused = std::mem::take(&mut follow.refused);
        let skipped = std::mem::take(&mut follow.skipped);
        let mut body = Writer::default();
        let (reached, loads) =
            self.write_changes(&mut body, &req, &app, sender, start, if reset { None } else { Some(top) }, visible, &lost, loads, follow)?;
        let top = reached.unwrap_or(top);
        if reached.is_some() {
            // The next page may say that a row, which looks too old now, is not.
            windows.retain_mut(|(i, _, since)| match req.windows.iter().find(|w| w.0 == *i) {
                _ if is_longer.contains(i) => true,
                Some(before) => {
                    *since = before.1;
                    true
                }
                None => false,
            });
        }
        body.byte(END);

        let mut w = Writer::default();
        w.byte(VERSION);
        w.byte(CHANGES);
        w.int(epoch);
        w.int(top);
        w.int(req.batch);
        w.byte(reset as u8);
        w.byte((reached.is_some() || !loads.is_empty()) as u8);
        w.strs(lost.iter());
        w.strs(gained.iter());
        let waiting: Vec<(usize, u8)> = app.tables.iter().enumerate().filter_map(|(i, t)| t.hub.as_ref().err().map(|e| (i, *e))).collect();
        w.uint(waiting.len() as u64);
        for (i, reason) in waiting {
            w.uint(i as u64);
            w.byte(reason);
        }
        w.strs(skipped.iter());
        w.uint(full.len() as u64);
        for t in &full {
            w.uint(app.by_hub[*t].expect("filtered") as u64);
        }
        let refused: Vec<_> = refused.iter().filter_map(|r| app.by_hub[r.0.0].map(|i| (i, r))).collect();
        w.uint(refused.len() as u64);
        for (i, ((_, id), code, message)) in refused {
            w.uint(i as u64);
            for s in [id, code, message] {
                w.str(s);
            }
        }
        w.uint(windows.len() as u64);
        for (i, column, since) in windows {
            w.uint(i as u64);
            w.uint(column.map_or(0, |c| c as u64 + 1));
            w.int(since);
        }
        w.uint(loads.len() as u64);
        for l in &loads {
            w.uint(app.by_hub[l.table].expect("filtered") as u64);
            w.int(l.after);
            w.byte(l.scopes.is_none() as u8);
            if let Some(scopes) = &l.scopes {
                w.strs(scopes.iter());
            }
        }
        w.append(body);
        Ok(Answer::Reply(w.pack()))
    }

    /// What still has to be sent completely, parents first.
    fn plan_loads(&self, open: Vec<Load>, app: &App, reset: bool, full: &BTreeSet<usize>, visible: &Scopes, gained: &Scopes) -> Vec<Load> {
        let mut loads: Vec<Load> = full.iter().map(|t| Load { table: *t, scopes: None, after: 0 }).collect();
        if reset {
            return loads;
        }
        for mut l in open {
            if full.contains(&l.table) {
                continue;
            }
            if let Some(scopes) = &mut l.scopes {
                scopes.retain(|s| visible.contains(s));
                if scopes.is_empty() {
                    continue;
                }
            }
            loads.push(l);
        }
        for t in (0..self.schema.tables.len()).filter(|t| app.by_hub[*t].is_some() && !full.contains(t)) {
            let kind = self.schema.scope_filter(&self.schema.tables[t]).0;
            let mut scopes: Vec<String> =
                gained.iter().filter(|s| s.split_once(':').map_or(s.as_str(), |x| x.0) == kind).cloned().collect();
            scopes.sort();
            match scopes.len() {
                0 => {}
                // For each, the database can use an index.
                1..=4 => loads.extend(scopes.into_iter().map(|s| Load { table: t, scopes: Some(vec![s]), after: 0 })),
                _ => loads.push(Load { table: t, scopes: Some(scopes), after: 0 }),
            }
        }
        loads.sort_by_key(|l| l.table);
        loads
    }

    fn device(&self, user: &str, device: &[u8]) -> Result<(i64, i64, String)> {
        let found = self
            .q("SELECT sender,batch,skipped FROM _sync_device WHERE user=?1 AND device=?2")?
            .query_row(params![user, device], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()?;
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
                        let changed: bool = self
                            .q("SELECT EXISTS(SELECT 1 FROM _sync_log WHERE v>?1 AND t=?2)")?
                            .query_row(params![c.version, self.schema.index(t) as i64], |r| r.get(0))?;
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
    /// Whether the device should have it.
    fn is_shown(&self, t: usize, row: i64, scopes: &Scopes) -> Result<bool> {
        let t = &self.schema.tables[t];
        let mut q = self.q(&format!("SELECT {} FROM {} r WHERE _id=?1", self.schema.shown_sql(t, "r"), t.name))?;
        Ok(q.query_row([row], |r| r.get::<_, Option<String>>(0)).optional()?.flatten().is_some_and(|s| scopes.contains(&s)))
    }
    fn values(&self, t: usize, row: i64) -> Result<Option<Values>> {
        let t = &self.schema.tables[t];
        let mut q = self.q(&format!("SELECT {} FROM {} WHERE _id=?1", t.names(&t.all()), t.name))?;
        let read = |r: &rusqlite::Row| {
            t.columns.iter().enumerate().map(|(i, c)| Ok((c.name.clone(), r.get(i)?))).collect::<rusqlite::Result<Vec<_>>>()
        };
        Ok(q.query_row([row], read).optional()?.map(Values))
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

    /// The batch was applied already, but the reply was lost: just send how things are now.
    fn repeat_batch(&self, sender: i64, req: &mut Request, app: &App, f: &mut Followup) -> Result<()> {
        let mut q = self.q("SELECT t,id,code,message FROM _sync_refused WHERE sender=?1 AND batch=?2 ORDER BY n")?;
        let refused = q.query_map([sender, req.batch], |r| Ok(((r.get::<_, i64>(0)? as usize, r.get(1)?), r.get(2)?, r.get(3)?)))?;
        f.refused = refused.collect::<rusqlite::Result<_>>()?;
        let (deleted, changes) = read_batch(&mut req.body, app, &self.schema, |t| t)?;
        let ids = deleted.into_iter().map(|(i, id)| (i, id.to_string())).chain(changes.into_iter().map(|(i, id, _)| (i, id)));
        for (i, id) in ids {
            if let Ok((t, _)) = &app.tables[i].hub
                && !f.skipped.contains(&app.tables[i].name)
            {
                f.resend_family.push((*t, id));
            }
        }
        Ok(())
    }

    fn apply_batch(&self, user: &str, sender: i64, req: &mut Request, app: &App, hook: &mut dyn Hook, f: &mut Followup) -> Result<()> {
        let hub_now = self.state.now();
        let epoch: i64 = self.q("SELECT epoch FROM _sync_hub")?.query_row([], |r| r.get(0))?;
        // Only the age counts, so a device with a wrong clock does no harm.
        let now = req.now;
        let time = |t: i64| hub_now.saturating_sub(now.saturating_sub(t).max(0)).max(1);
        let (deleted, mut changes) = read_batch(&mut req.body, app, &self.schema, time)?;
        // After a restore, version numbers from before mean nothing. Then only the time decides.
        if req.epoch != epoch {
            for c in &mut changes {
                if let Change::Edits(edits) = &mut c.2 {
                    edits.iter_mut().for_each(|e| e.base = 0);
                }
            }
        }
        self.state.sender.store(sender, Relaxed);
        let mut granted = self.granted(user)?;
        // The hub's table, or None if these edits have to stay on the device.
        let fits = |i: usize, f: &mut Followup| match &app.tables[i].hub {
            Ok((t, _)) => Some(*t),
            Err(_) => {
                if !f.skipped.contains(&app.tables[i].name) {
                    f.skipped.push(app.tables[i].name.clone());
                }
                None
            }
        };
        for (i, id) in deleted {
            let Some(t) = fits(i, f) else { continue };
            match self.find(t, id)? {
                Some(row) if !self.is_hidden(t, row, &granted)? => {
                    if let Some((code, message)) = self.delete(t, row, id, user, sender, &mut granted, hook)? {
                        f.refused.push(((t, id.into()), code, message));
                        f.resend_family.push((t, id.into()));
                    }
                }
                // Same answer for a hidden row as for one that does not exist. It may be visible
                // again after this batch (left and joined again), so send how things are then.
                _ => f.resend_family.push((t, id.into())),
            }
        }
        let mut open: Vec<(usize, String, Change)> = vec![];
        for (i, id, change) in changes {
            if let Some(t) = fits(i, f) {
                open.push((t, id, change));
            }
        }
        for pass in 1.. {
            let mut refused = vec![];
            let mut progress = false;
            for (t, id, change) in open {
                let tb = &self.schema.tables[t];
                let is_new = matches!(change, Change::New { .. });
                let has_children = self.schema.children(&tb.name).next().is_some();
                // It may be back from being too old for this device, which then missed what others did.
                let moved = matches!(&change, Change::Edits(e) if e.iter().any(|e| self.schema.moves(tb, &tb.columns[e.column].name)));
                match self.apply(t, &id, &change, user, sender, &mut granted, hook)? {
                    Applied::Refused(code, message) => {
                        refused.push((t, id, change, code, message));
                        continue;
                    }
                    Applied::AsSent(row) if !moved => {
                        f.accepted.push((t, row));
                        // Others may already have added children to a row this device thought was new.
                        if is_new && has_children {
                            f.resend_family.push((t, id));
                        }
                    }
                    Applied::Changed if !moved && !is_new => f.resend.push((t, id)),
                    Applied::AsSent(_) | Applied::Changed => f.resend_family.push((t, id)),
                }
                progress = true;
            }
            if refused.is_empty() {
                break;
            }
            if !progress || pass == PASSES {
                for (t, id, _, code, message) in refused {
                    f.refused.push(((t, id.clone()), code, message));
                    f.resend_family.push((t, id));
                }
                break;
            }
            open = refused.into_iter().map(|(t, id, change, ..)| (t, id, change)).collect();
        }
        let ended = self.as_hub(sender, || hook.end(&self.conn))?;
        for Refused { table, id, code, message } in ended.map_err(stop_all)? {
            let t =
                self.schema.tables.iter().position(|t| t.name == table).ok_or_else(|| Error::Hook(format!("there is no table {table}")))?;
            let id = id.join("\x1f");
            f.refused.push(((t, id.clone()), code, message));
            if app.by_hub[t].is_some() {
                f.resend_family.push((t, id));
            }
        }
        Ok(())
    }

    /// What the hook writes counts as the hub's own work.
    fn as_hub<T>(&self, sender: i64, f: impl FnOnce() -> T) -> Result<T> {
        self.state.sender.store(0, Relaxed);
        self.state.edit_time.store(0, Relaxed);
        self.state.cause.store(sender, Relaxed);
        let result = f();
        self.state.cause.store(0, Relaxed);
        self.state.sender.store(sender, Relaxed);
        Ok(result)
    }

    /// Why it was refused, if it was.
    #[allow(clippy::too_many_arguments)]
    fn delete(
        &self,
        t: usize,
        row: i64,
        id: &str,
        user: &str,
        sender: i64,
        granted: &mut Scopes,
        hook: &mut dyn Hook,
    ) -> Result<Option<(String, String)>> {
        if !self.may_change(t, row, user, granted, false)? {
            return Ok(Some(Default::default()));
        }
        let table = &self.schema.tables[t].name;
        let old = if hook.wants(table) { self.values(t, row)? } else { None };
        let edit = old.map(|old| hook::Edit { user, table, id: id.split('\x1f').collect(), old: Some(old), new: None });
        self.conn.execute_batch("SAVEPOINT edit")?;
        let mut stop = None;
        if let Some(e) = &edit {
            stop = self.as_hub(sender, || hook.check(&self.conn, e))?.err();
        }
        if stop.is_none() {
            self.q(&format!("DELETE FROM {table} WHERE _id=?1"))?.execute([row])?;
            if let Some(e) = &edit {
                stop = self.as_hub(sender, || hook.changed(&self.conn, e))?.err();
            }
        }
        let refused = self.finish(stop)?;
        if self.schema.grants_from(t) {
            *granted = self.granted(user)?;
        }
        Ok(refused)
    }

    /// Keeps or undoes the edit since the savepoint.
    fn finish(&self, stop: Option<Stop>) -> Result<Option<(String, String)>> {
        let refused = match stop {
            None => None,
            Some(Stop::Refuse { code, message }) => Some((code, message)),
            Some(stop) => return Err(stop_all(stop)),
        };
        self.conn.execute_batch(if refused.is_some() { "ROLLBACK TO edit; RELEASE edit" } else { "RELEASE edit" })?;
        Ok(refused)
    }

    #[allow(clippy::too_many_arguments)]
    fn apply(
        &self,
        t: usize,
        id: &str,
        change: &Change,
        user: &str,
        sender: i64,
        granted: &mut Scopes,
        hook: &mut dyn Hook,
    ) -> Result<Applied> {
        let old = self.find(t, id)?;
        let refused = || Applied::Refused(String::new(), String::new());
        match old {
            None if matches!(change, Change::Edits(_)) => return Ok(Applied::Changed), // deleted meanwhile
            Some(row) if matches!(change, Change::Edits(_)) && self.is_hidden(t, row, granted)? => return Ok(Applied::Changed),
            Some(row) if !self.may_change(t, row, user, granted, false)? => return Ok(refused()),
            _ => {}
        }
        let (table, grants) = (&self.schema.tables[t].name, self.schema.grants_from(t));
        let wanted = hook.wants(table);
        let before = if let (true, Some(row)) = (wanted, old) { self.values(t, row)? } else { None };
        self.conn.execute_batch("SAVEPOINT edit")?;
        let mut result = refused();
        match self.write(t, old, change, sender) {
            Ok((row, as_sent)) => {
                if grants {
                    *granted = self.granted(user)?;
                }
                if self.may_change(t, row, user, granted, old.is_none())? {
                    let after = if wanted { self.values(t, row)? } else { None };
                    let mut stop = None;
                    if after != before {
                        let e = hook::Edit { user, table, id: id.split('\x1f').collect(), old: before, new: after };
                        stop = self.as_hub(sender, || hook.check(&self.conn, &e).and_then(|_| hook.changed(&self.conn, &e)))?.err();
                    }
                    let is_fine = stop.is_none();
                    if let Some((code, message)) = self.finish(stop)? {
                        result = Applied::Refused(code, message);
                    }
                    if is_fine {
                        return Ok(if as_sent { Applied::AsSent(row) } else { Applied::Changed });
                    }
                    if grants {
                        *granted = self.granted(user)?;
                    }
                    return Ok(result);
                }
            }
            // The data itself is wrong. Anything else (disk full, ...) stops the whole request.
            Err(Error::Sqlite(rusqlite::Error::SqliteFailure(e, _)))
                if matches!(e.code, ErrorCode::ConstraintViolation | ErrorCode::TypeMismatch) => {}
            Err(e) => return Err(e),
        }
        self.conn.execute_batch("ROLLBACK TO edit; RELEASE edit")?;
        if grants {
            *granted = self.granted(user)?;
        }
        Ok(result)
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
                self.q(&format!("INSERT INTO {}({}) VALUES({marks})", tb.name, tb.names(columns)))?
                    .execute(params_from_iter(values.iter()))?;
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

    /// An edit wins if the device had seen the current value, or edited later, or wrote both. The same if the current value is
    /// what the hook made of an earlier batch of this device: that belongs to the time of that batch, and this edit came after it.
    fn wins(&self, k: i64, e: &ColumnEdit, sender: i64) -> Result<bool> {
        let current: Option<(i64, i64, i64)> = self
            .q("SELECT time,v,sender FROM _sync_clock WHERE k=?1")?
            .query_row([k], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()?;
        Ok(current
            .is_none_or(|(time, v, author)| v <= e.base || e.time > time || author == sender || (author == -sender && v <= self.began)))
    }

    // ---- changes for the device ----

    /// Returns how far it got in the log if the page is full, and what is still to be loaded. `top` is
    /// None if the log does not matter.
    #[allow(clippy::too_many_arguments)]
    fn write_changes(
        &self,
        w: &mut Writer,
        req: &Request,
        app: &App,
        sender: i64,
        start: i64,
        top: Option<i64>,
        visible: &Scopes,
        lost: &Scopes,
        loads: Vec<Load>,
        f: Followup,
    ) -> Result<(Option<i64>, Vec<Load>)> {
        let tables = &self.schema.tables;
        // Losing a scope may have removed the device's own new rows too, so send those again.
        let own: HashSet<RowRef> = if lost.is_empty() { f.accepted.iter().copied().collect() } else { HashSet::new() };
        let mut out = Out {
            hub: self,
            w,
            app,
            visible,
            cursor: req.cursor,
            statements: (0..tables.len()).map(|_| None).collect(),
            whole: HashSet::new(),
            partial: HashSet::new(),
            removed: HashSet::new(),
        };

        // First what this device has just sent.
        let mut resend = f.resend;
        for (t, id) in f.resend_family {
            let mut has_children = false;
            let shown = match self.find(t, &id)? {
                Some(row) => self.is_shown(t, row, visible)?,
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
                out.w.byte(CLEAR_CHILDREN);
                out.w.uint(app.by_hub[t].expect("came from the app") as u64);
                out.w.str(&id);
            }
            resend.push((t, id));
        }
        for (t, id) in resend {
            match self.find(t, &id)? {
                Some(row) => out.row(t, row, &[], Some(&id))?,
                None => out.remove(t, &id)?,
            }
        }
        for (t, row) in f.accepted.iter().copied() {
            if !self.is_shown(t, row, visible)? {
                let tb = &tables[t];
                let id: Option<String> = self
                    .q(&format!("SELECT {} FROM {} r WHERE _id=?1", tb.id_sql("r"), tb.name))?
                    .query_row([row], |r| r.get(0))
                    .optional()?;
                if let Some(id) = id {
                    out.remove(t, &id)?;
                }
            }
        }

        if top.is_some_and(|top| top > req.cursor) {
            let mut q = self.q("SELECT v,t,row,op,sender,id,scope FROM _sync_log WHERE v>?1 ORDER BY v")?;
            let mut rows = q.query([req.cursor])?;
            while let Some(r) = rows.next()? {
                let (v, t, row, op, by): (i64, i64, i64, i64, i64) = (r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?);
                let t = t as usize;
                if app.by_hub[t].is_none() {
                    continue;
                }
                let mine = by == sender && v > start;
                match op {
                    CREATED | EDITED if mine && own.contains(&(t, row)) => {}
                    CREATED => out.row(t, row, &loads, None)?,
                    EDITED => out.columns(t, row, &loads)?,
                    _ => {
                        let skip = mine && op == DELETED && tables[t].parent.is_none();
                        if !skip && visible.contains(text(r.get_ref(6)?)) {
                            let id = text(r.get_ref(5)?);
                            match self.find(t, id)? {
                                // The device has an old version of it, so it does not wait for its turn:
                                // the scope it is in now may be gone again by then.
                                Some(row) if self.is_shown(t, row, visible)? => out.row(t, row, &[], None)?,
                                _ => out.remove(t, id)?,
                            }
                        }
                    }
                }
                if out.w.len() >= self.page && Some(v) != top {
                    out.parents(&f.accepted)?;
                    return Ok((Some(v), loads));
                }
            }
        }

        if !loads.is_empty() {
            out.parents(&f.accepted)?;
        }
        let mut left = vec![];
        for mut l in loads {
            if !left.is_empty() || !self.load(&mut out, &mut l)? {
                left.push(l);
            }
        }
        Ok((None, left))
    }

    /// Sends the next rows until the page is full. Returns whether that was all.
    fn load(&self, out: &mut Out, l: &mut Load) -> Result<bool> {
        let tb = &self.schema.tables[l.table];
        let Some((number, known)) = out.app.table(l.table) else { return Ok(true) };
        let columns = tb.names(known);
        let (kind, filter) = self.schema.scope_filter(tb);
        let window = self.schema.window_sql(tb, &tb.name).map_or(String::new(), |w| format!(" AND {w}"));
        let mut keys: Vec<&str> = match &l.scopes {
            Some(s) => s.iter().map(String::as_str).collect(),
            None => out.visible.iter().map(String::as_str).filter(|s| s.split_once(':').map_or(*s, |x| x.0) == kind).collect(),
        };
        if keys.is_empty() {
            return Ok(true);
        }
        let one = if keys.len() == 1 { keys.pop() } else { None };
        // Many scopes: one pass over the table is faster than one search for each.
        let mut q = match one {
            Some(_) => self.q(&format!("SELECT _id,{columns} FROM {} WHERE {filter} AND _id>?2{window} ORDER BY _id", tb.name))?,
            None => self.q(&format!(
                "SELECT _id,{columns},{} FROM {} WHERE _id>?2 AND ?1=?1{window} ORDER BY _id",
                self.schema.scope_sql(tb, &tb.name),
                tb.name
            ))?,
        };
        let key = one.map_or("", |s| s.split_once(':').map_or("", |x| x.1));
        let wanted: HashSet<&str> = keys.into_iter().collect();
        let mut rows = q.query(params![key, l.after])?;
        while let Some(r) = rows.next()? {
            if one.is_none() && !wanted.contains(text(r.get_ref(known.len() + 1)?)) {
                continue;
            }
            if out.w.len() >= self.page {
                return Ok(false);
            }
            out.w.byte(ROW);
            out.w.uint(number as u64);
            for i in 0..known.len() {
                out.w.value(r.get_ref(i + 1)?);
            }
            l.after = r.get(0)?;
        }
        Ok(true)
    }
}

fn stop_all(stop: Stop) -> Error {
    Error::Hook(match stop {
        Stop::Fail(why) => why,
        Stop::Refuse { code, .. } => format!("an edit cannot be refused here: {code}"),
    })
}

type Batch<'a, 'b> = (Vec<(usize, &'a str)>, Vec<(usize, String, Change<'b>)>);

/// Tables are the app's, columns the hub's. Edits of tables that do not fit have no values.
fn read_batch<'a: 'b, 'b>(r: &mut Reader<'a>, app: &'b App, schema: &Schema, time: impl Fn(i64) -> i64) -> Result<Batch<'a, 'b>> {
    let (mut deleted, mut changes) = (vec![], vec![]);
    for _ in 0..r.uint()? {
        deleted.push((r.index(app.tables.len())?, r.str()?));
    }
    for _ in 0..r.uint()? {
        let kind = r.byte()?;
        let i = r.index(app.tables.len())?;
        let width = app.tables[i].width;
        let hub = app.tables[i].hub.as_ref().ok();
        if kind == ROW {
            let time = time(r.int()?);
            let values = (0..width).map(|_| r.value()).collect::<Result<Vec<_>>>()?;
            let Some((t, columns)) = hub else {
                changes.push((i, String::new(), Change::Edits(vec![])));
                continue;
            };
            let tb = &schema.tables[*t];
            let mut id = String::new();
            for c in &tb.id {
                let i = columns.iter().position(|x| tb.columns[*x].name == *c).ok_or(Error::Protocol("id columns missing"))?;
                if !id.is_empty() {
                    id.push('\x1f');
                }
                id += values[i].text()?;
            }
            changes.push((i, id, Change::New { time, columns, values }));
        } else if kind == COLUMNS {
            let id = r.str()?.to_string();
            let mut edits = vec![];
            for _ in 0..r.uint()? {
                let column = r.index(width)?;
                let (time, base, value) = (time(r.int()?), r.int()?, r.value()?);
                let Some((t, columns)) = hub else { continue };
                let column = columns[column];
                if schema.tables[*t].is_id(column) {
                    return Err(Error::Protocol("ids cannot change"));
                }
                edits.push(ColumnEdit { column, time, base, value });
            }
            changes.push((i, id, Change::Edits(edits)));
        } else {
            return Err(Error::Protocol("unknown change"));
        }
    }
    Ok((deleted, changes))
}

/// Writes rows as they are now, each at most once.
struct Out<'h, 'w> {
    hub: &'h Hub,
    w: &'w mut Writer,
    app: &'h App,
    visible: &'h Scopes,
    cursor: i64,
    statements: Vec<Option<CachedStatement<'h>>>,
    whole: HashSet<RowRef>,
    partial: HashSet<RowRef>,
    removed: HashSet<IdRef>,
}

impl Out<'_, '_> {
    fn remove(&mut self, t: usize, id: &str) -> Result<()> {
        if self.removed.insert((t, id.into())) {
            self.w.byte(REMOVE);
            self.w.uint(self.app.by_hub[t].expect("filtered before") as u64);
            self.w.str(id);
        }
        Ok(())
    }

    /// `loads` are the rows that come later anyway. With an `id`, a row the device may not have is
    /// always removed from it.
    fn row(&mut self, t: usize, row: i64, loads: &[Load], id: Option<&str>) -> Result<()> {
        if self.whole.insert((t, row)) { self.write(t, row, loads, id, true) } else { Ok(()) }
    }
    /// The device must never keep a child without its parent, so a page does not end between them.
    /// `sent` came from the device.
    fn parents(&mut self, sent: &[RowRef]) -> Result<()> {
        for (t, row) in self.whole.iter().chain(sent).copied().collect::<Vec<_>>() {
            let tb = &self.hub.schema.tables[t];
            let Some((pi, p, column)) = self.hub.schema.parent_of(tb) else { continue };
            let sql = format!("SELECT p._id FROM {} r JOIN {} p ON p.{}=r.{column} WHERE r._id=?1", tb.name, p.name, p.id[0]);
            let parent: Option<i64> = self.hub.q(&sql)?.query_row([row], |r| r.get(0)).optional()?;
            if let Some(parent) = parent {
                self.row(pi, parent, &[], None)?;
            }
        }
        Ok(())
    }
    /// Only what has changed since the last sync.
    fn columns(&mut self, t: usize, row: i64, loads: &[Load]) -> Result<()> {
        if !self.whole.contains(&(t, row)) && self.partial.insert((t, row)) { self.write(t, row, loads, None, false) } else { Ok(()) }
    }

    fn write(&mut self, t: usize, row: i64, loads: &[Load], id: Option<&str>, whole: bool) -> Result<()> {
        let (hub, tb) = (self.hub, &self.hub.schema.tables[t]);
        let (number, known) = self.app.table(t).expect("filtered before");
        let q = match &mut self.statements[t] {
            Some(q) => q,
            none => {
                let window = hub.schema.window_sql(tb, &tb.name).unwrap_or("1".into());
                none.insert(hub.q(&format!(
                    "SELECT {},{},{},{window} FROM {} WHERE _id=?1",
                    tb.names(known),
                    hub.schema.scope_sql(tb, &tb.name),
                    tb.id_sql(&tb.name),
                    tb.name
                ))?)
            }
        };
        let n = known.len();
        let mut found = q.query([row])?;
        let Some(r) = found.next()? else { return Ok(()) };
        let scope = text(r.get_ref(n)?);
        let visible = self.visible.contains(scope);
        if !visible || !r.get::<_, bool>(n + 2)? {
            // Too old now, or a row the device must not have.
            if let Some(id) = id.map(String::from).or(if visible { r.get(n + 1)? } else { None }) {
                drop(found);
                self.remove(t, &id)?;
            }
            return Ok(());
        }
        if loads.iter().any(|l| l.waits(t, row, scope)) {
            return Ok(());
        }
        if whole {
            self.w.byte(ROW);
            self.w.uint(number as u64);
            for i in 0..n {
                self.w.value(r.get_ref(i)?);
            }
            return Ok(());
        }
        let mut edited = hub.q("SELECT k&255 FROM _sync_clock WHERE k BETWEEN ?1 AND ?2 AND v>?3")?;
        let mut changed = vec![];
        for c in edited.query_map(params![key(t, row, 0), key(t, row, WHOLE_ROW), self.cursor], |r| r.get::<_, i64>(0))? {
            let c = c? as usize;
            changed.extend(known.iter().position(|k| *k == c));
        }
        if changed.is_empty() {
            return Ok(());
        }
        self.w.byte(COLUMNS);
        self.w.uint(number as u64);
        self.w.str(text(r.get_ref(n + 1)?));
        self.w.uint(changed.len() as u64);
        for c in changed {
            self.w.uint(c as u64);
            self.w.value(r.get_ref(c)?);
        }
        Ok(())
    }
}
