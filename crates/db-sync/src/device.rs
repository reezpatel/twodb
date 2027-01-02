//! A device. `_sync_out` and `_sync_deleted` hold what still has to be sent; nothing else is tracked.
use crate::{
    Error, Merge, Refused, Result, Schema,
    app::describe,
    state::{Clock, State, WHOLE_ROW, cached, hash, id_parts, key, key_sql, scope_hash, split_key, system_clock, text},
    wire::*,
};
use rusqlite::{
    CachedStatement, Connection, OptionalExtension, params, params_from_iter,
    types::{Value, ValueRef},
};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    sync::{Arc, atomic::Ordering::Relaxed},
};

pub struct Device {
    conn: Connection,
    schema: Schema,
    state: Arc<State>,
    id: Vec<u8>,
    epoch: i64,
    cursor: i64,
    /// The batch that was sent but not confirmed yet; 0 = none.
    sent: i64,
    scope_hash: u64,
    send_scopes: bool,
    send_schema: bool,
    description: Vec<u8>,
    description_hash: u64,
    /// Tables whose rows have to be downloaded completely.
    missing: BTreeSet<usize>,
    /// Tables the hub cannot sync, as of its last reply. Their edits are not sent. Only a shortcut:
    /// after a restart they are sent once, and the hub leaves them out.
    waiting: BTreeMap<usize, Reason>,
    /// The hub has sent only a part so far.
    more: bool,
}

/// Why a table is not synced at the moment.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    /// The hub does not have this table or one of its columns yet. Update the hub.
    HubOutdated,
    /// Hub and app disagree about a type, a merge setting, the id or the scope. Update the older one.
    Different,
    /// The app is older than the hub accepts for this table. Update the app.
    AppOutdated,
    /// Switched off on the hub for now.
    Paused,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Waiting {
    pub table: String,
    pub reason: Reason,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Report {
    /// Edits the hub did not allow. They are already undone here. If a reply gets lost, this list
    /// comes again with the next one.
    pub refused: Vec<Refused>,
    /// Tables that may look different now.
    pub changed: BTreeSet<String>,
    /// Tables that are not synced. Their rows stay as they are and their edits are kept until hub
    /// and app fit together again.
    pub waiting: Vec<Waiting>,
}
impl Report {
    /// Adds what a later page brought.
    pub fn add(&mut self, later: Report) {
        self.refused.extend(later.refused);
        self.changed.extend(later.changed);
        self.waiting = later.waiting;
    }
}

#[derive(Debug, PartialEq, Eq)]
#[must_use]
pub enum Outcome {
    /// Everything is up to date.
    Done(Report),
    /// This part is saved. Call `request` again for the next one, now or after a restart.
    More(Report),
    /// The hub needs more information, e.g. because the user's access changed. Call `request` again
    /// and send that.
    Repeat,
}

struct Unsent {
    column: usize,
    time: i64,
    base: i64,
    /// Sum columns: the part being sent.
    amount: Option<i64>,
}

fn triggers(s: &Schema, i: usize) -> String {
    let t = &s.tables[i];
    let n = &t.name;
    let update = "ON CONFLICT DO UPDATE SET batch=excluded.batch,time=excluded.time,base=excluded.base";
    let mut q = t.guard_sql();
    q += &format!(
        "CREATE TRIGGER _sync_{n}_i AFTER INSERT ON {n} WHEN _sync_on() BEGIN
           INSERT INTO _sync_out(k,batch,time,base) VALUES({},_sync_batch(),_sync_now(),_sync_base()) {update}; END;",
        key_sql(i, "NEW", WHOLE_ROW)
    );
    // Children removed with their parent are not sent: the hub removes them itself.
    let unless_parent = s.parent_of(t).map_or(String::new(), |(pi, p, column)| {
        format!(" WHERE EXISTS(SELECT 1 FROM {} WHERE {}=OLD.{column}) OR NOT EXISTS(SELECT 1 FROM _sync_deleted WHERE t={pi} AND id=OLD.{column})", p.name, p.id[0])
    });
    let children: String = s.children(n).map(|(_, c, column)| format!("DELETE FROM {} WHERE {column}=OLD.{};", c.name, t.id[0])).collect();
    q += &format!(
        "CREATE TRIGGER _sync_{n}_d AFTER DELETE ON {n} WHEN _sync_on() BEGIN
           DELETE FROM _sync_out WHERE k BETWEEN {} AND {};
           DELETE FROM _sync_stale WHERE t={i} AND id={};
           INSERT OR REPLACE INTO _sync_deleted SELECT {i},{},_sync_batch(){unless_parent};
           {children} END;",
        key_sql(i, "OLD", 0),
        key_sql(i, "OLD", WHOLE_ROW),
        t.id_sql("OLD"),
        t.id_sql("OLD")
    );
    for (j, c) in t.columns.iter().enumerate() {
        if t.is_id(j) {
            continue;
        }
        let (c, sum) = (&c.name, c.merge == Merge::Sum);
        let amount = if sum { format!("NEW.{c}-OLD.{c}") } else { "NULL".into() };
        let add = if sum { ",amount=coalesce(amount,0)+excluded.amount" } else { "" };
        q += &format!(
            "CREATE TRIGGER _sync_{n}_u{j} AFTER UPDATE OF {c} ON {n} WHEN _sync_on() AND NEW.{c} IS NOT OLD.{c} BEGIN
               INSERT INTO _sync_out(k,batch,time,base,amount) VALUES({},_sync_batch(),_sync_now(),_sync_base(),{amount}) {update}{add}; END;",
            key_sql(i, "NEW", j)
        );
    }
    q
}

/// What an entry of `_sync_sent` is.
const START: i64 = 0;
const GONE: i64 = 1;
const EDITED: i64 = 2;
const NEW: i64 = 3;

/// Between scopes in one text. Ids cannot contain it.
const SEPARATOR: &str = "\u{1f}";

fn list<'a>(tables: impl Iterator<Item = &'a usize>) -> String {
    tables.map(|t| t.to_string()).collect::<Vec<_>>().join(",")
}

/// "this row has no unsent edits"
fn clean_sql(t: usize) -> String {
    format!("NOT EXISTS(SELECT 1 FROM _sync_out WHERE k BETWEEN (({t}<<56)|(_id<<8)) AND (({t}<<56)|(_id<<8)|255))")
}

/// "neither this row nor its children have unsent edits"
fn free_sql(s: &Schema, t: usize) -> String {
    let tb = &s.tables[t];
    let mut sql = clean_sql(t);
    for (ci, child, column) in s.children(&tb.name) {
        sql += &format!(
            " AND NOT EXISTS(SELECT 1 FROM {} x JOIN _sync_out o ON o.k BETWEEN (({ci}<<56)|(x._id<<8)) AND (({ci}<<56)|(x._id<<8)|255) WHERE x.{column}={}.{})",
            child.name, tb.name, tb.id[0]
        );
    }
    sql
}

impl Device {
    /// Opens or creates the local copy. After an app update that adds tables or columns, the next
    /// sync downloads those tables again. Unsent edits are kept.
    pub fn open(conn: Connection, schema: Schema) -> Result<Device> {
        Device::open_with_clock(conn, schema, system_clock())
    }

    pub fn open_with_clock(conn: Connection, mut schema: Schema, clock: Clock) -> Result<Device> {
        schema.validate()?;
        let state = State::register(&conn, clock)?;
        conn.set_prepared_statement_cache_capacity(512);
        conn.execute_batch("PRAGMA recursive_triggers=ON")?;
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS _sync_out(k INTEGER PRIMARY KEY, batch INTEGER, time INTEGER, base INTEGER, amount INTEGER, sending INTEGER);
             CREATE TABLE IF NOT EXISTS _sync_deleted(t INTEGER, id TEXT, batch INTEGER, PRIMARY KEY(t,id)) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS _sync_scope(s TEXT PRIMARY KEY) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS _sync_label(s TEXT PRIMARY KEY) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS _sync_missing(t INTEGER PRIMARY KEY);
             CREATE TABLE IF NOT EXISTS _sync_window(t INTEGER PRIMARY KEY, since INTEGER);
             CREATE TABLE IF NOT EXISTS _sync_load(n INTEGER PRIMARY KEY, t INTEGER, after INTEGER, scopes TEXT);
             CREATE TABLE IF NOT EXISTS _sync_stale(t INTEGER, id TEXT, PRIMARY KEY(t,id)) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS _sync_sent(n INTEGER PRIMARY KEY, batch INTEGER, schema INTEGER, kind INTEGER, t INTEGER, id TEXT, body BLOB);
             CREATE TABLE IF NOT EXISTS _sync_device(id BLOB, epoch INTEGER, cursor INTEGER, batch INTEGER, sent INTEGER);
             INSERT INTO _sync_device SELECT randomblob(16),0,0,1,0 WHERE NOT EXISTS(SELECT 1 FROM _sync_device);",
        )?;
        let installed = schema.install(&tx, triggers)?;
        for t in installed.grown.into_iter().chain(installed.shared) {
            tx.execute("INSERT OR IGNORE INTO _sync_missing VALUES(?1)", [t as i64])?;
        }
        tx.commit()?;
        let description = describe(&schema);
        let mut d = Device {
            conn,
            schema,
            state,
            id: vec![],
            epoch: 0,
            cursor: 0,
            sent: 0,
            scope_hash: 0,
            send_scopes: false,
            send_schema: false,
            description_hash: hash(&description),
            description,
            missing: BTreeSet::new(),
            waiting: BTreeMap::new(),
            more: false,
        };
        d.load()?;
        d.send_schema = d.cursor == 0; // the hub cannot know it yet
        Ok(d)
    }

    /// For the app's own reads and writes. Edits made here are sent with the next sync.
    pub fn conn(&self) -> &Connection {
        &self.conn
    }
    pub fn into_conn(self) -> Connection {
        self.conn
    }
    /// Which values of a label (e.g. which spaces) to keep on this device. Rows of other values
    /// are removed from the device at the next sync, not deleted.
    pub fn select(&mut self, label: &str, values: &[&str]) -> Result<()> {
        if !self.schema.labels.iter().any(|l| l == label) {
            return Err(Error::Schema(format!("unknown label {label}")));
        }
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("DELETE FROM _sync_label WHERE s GLOB ?1||':*'", [label])?;
        for v in values {
            tx.execute("INSERT OR IGNORE INTO _sync_label VALUES(?1||':'||?2)", [label, v])?;
        }
        Ok(tx.commit()?)
    }
    /// Whether the last sync brought only a part. See [`Outcome::More`].
    pub fn is_partial(&self) -> bool {
        self.more
    }
    pub fn has_unsent(&self) -> Result<bool> {
        let sql = "SELECT EXISTS(SELECT 1 FROM _sync_out) OR EXISTS(SELECT 1 FROM _sync_deleted)";
        Ok(self.q(sql)?.query_row([], |r| r.get(0))?)
    }

    fn q(&self, sql: &str) -> Result<CachedStatement<'_>> {
        cached(&self.conn, sql)
    }
    fn strings(&self, sql: &str) -> Result<Vec<String>> {
        let v = self.q(sql)?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(v)
    }
    fn load(&mut self) -> Result<()> {
        let (id, epoch, cursor, batch, sent) = self.conn.query_row("SELECT id,epoch,cursor,batch,sent FROM _sync_device", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })?;
        (self.id, self.epoch, self.cursor, self.sent) = (id, epoch, cursor, sent);
        self.state.base.store(cursor, Relaxed);
        self.state.batch.store(batch, Relaxed);
        self.state.recording.store(1, Relaxed);
        self.scope_hash = scope_hash(self.strings("SELECT s FROM _sync_scope")?.iter());
        let missing =
            self.q("SELECT t FROM _sync_missing")?.query_map([], |r| Ok(r.get::<_, i64>(0)? as usize))?.collect::<rusqlite::Result<_>>()?;
        self.missing = missing;
        let more = self.q("SELECT EXISTS(SELECT 1 FROM _sync_load)")?.query_row([], |r| r.get(0))?;
        self.more = more;
        Ok(())
    }

    // ---- sending ----

    /// The bytes to send to the hub. An unconfirmed batch is sent again unchanged; edits made
    /// since then wait for the next one.
    pub fn request(&mut self) -> Result<Vec<u8>> {
        let waiting = list(self.waiting.keys());
        let ready = format!(
            "SELECT EXISTS(SELECT 1 FROM _sync_out WHERE k>>56 NOT IN({waiting})) OR EXISTS(SELECT 1 FROM _sync_deleted WHERE t NOT IN({waiting}))"
        );
        if self.sent == 0 && self.q(&ready)?.query_row([], |r| r.get(0))? {
            let batch = self.state.batch.load(Relaxed);
            let tx = self.conn.unchecked_transaction()?;
            tx.execute("UPDATE _sync_device SET sent=?1,batch=?2", [batch, batch + 1])?;
            if !self.waiting.is_empty() {
                // Not part of this batch, so its confirmation must not touch them.
                tx.execute(&format!("UPDATE _sync_out SET batch=?1 WHERE k>>56 IN({waiting})"), [batch + 1])?;
                tx.execute(&format!("UPDATE _sync_deleted SET batch=?1 WHERE t IN({waiting})"), [batch + 1])?;
            }
            tx.execute(&format!("UPDATE _sync_out SET sending=amount,amount=0 WHERE amount IS NOT NULL AND k>>56 NOT IN({waiting})"), [])?;
            self.save_batch(batch)?;
            tx.commit()?;
            self.sent = batch;
            self.state.batch.store(batch + 1, Relaxed);
        }
        let now = self.state.now();
        let mut w = Writer::default();
        w.byte(VERSION);
        w.bytes(&self.id);
        w.uint(self.description_hash);
        w.byte(if self.send_schema { HAS_SCHEMA } else { 0 } + if self.send_scopes { HAS_SCOPES } else { 0 });
        if self.send_schema {
            w.bytes(&self.description);
        }
        w.int(self.epoch);
        w.int(self.cursor);
        w.uint(self.scope_hash);
        w.int(self.sent);
        // Batches are counted, and only one is on its way at a time.
        w.int(if self.sent > 0 { self.sent } else { self.state.batch.load(Relaxed) } - 1);
        w.int(now);
        w.strs(self.strings("SELECT s FROM _sync_label")?.iter());
        w.uint(self.missing.len() as u64);
        for t in &self.missing {
            w.uint(*t as u64);
        }
        let windows: Vec<(i64, i64)> =
            self.q("SELECT t,since FROM _sync_window")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        w.uint(windows.len() as u64);
        for (t, since) in windows {
            w.uint(t as u64);
            w.int(since);
        }
        let loads: Vec<(i64, i64, Option<String>)> = self
            .q("SELECT t,after,scopes FROM _sync_load ORDER BY n")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<rusqlite::Result<_>>()?;
        w.uint(loads.len() as u64);
        for (t, after, scopes) in loads {
            w.uint(t as u64);
            w.int(after);
            w.byte(scopes.is_none() as u8);
            if let Some(s) = scopes {
                w.strs(s.split(SEPARATOR).map(String::from).collect::<Vec<_>>().iter());
            }
        }
        if self.send_scopes {
            w.strs(self.strings("SELECT s FROM _sync_scope")?.iter());
        }
        if self.sent > 0 {
            let kept = "SELECT EXISTS(SELECT 1 FROM _sync_sent WHERE batch=?1 AND schema=?2)";
            if !self.q(kept)?.query_row([self.sent, self.description_hash as i64], |r| r.get(0))? {
                // The app was updated since, and its tables have other numbers now.
                self.save_batch(self.sent)?;
            }
            self.write_saved(&mut w)?;
        }
        Ok(w.pack())
    }

    /// Keeps a batch as it is until it is confirmed. Made again later, it would lack the columns that were edited since, and new
    /// rows could name others that only come with the next batch.
    fn save_batch(&self, batch: i64) -> Result<()> {
        self.q("DELETE FROM _sync_sent")?.execute([])?;
        let schema = self.description_hash as i64;
        let mut q = self.q("INSERT INTO _sync_sent(batch,schema,kind,t,id,body) VALUES(?1,?2,?3,?4,?5,?6)")?;
        // Also for a batch with nothing in it.
        q.execute(params![batch, schema, START, 0, "", b""])?;
        self.write_batch(batch, |kind, t, id, body| Ok(q.execute(params![batch, schema, kind, t as i64, id, body]).map(drop)?))
    }
    /// What the user has deleted since then is left out, so that a message that was taken back is never sent. But a new row that
    /// others here name has to come, or the hub would refuse those.
    fn write_saved(&self, w: &mut Writer) -> Result<()> {
        let (mut deleted, mut rows, mut gone) = (vec![], BTreeMap::new(), HashMap::new());
        let mut q = self.q("SELECT n,kind,t,id,body FROM _sync_sent ORDER BY n")?;
        let mut found = q.query([])?;
        while let Some(r) = found.next()? {
            let (n, kind, t, id, body) =
                (r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)? as usize, r.get::<_, String>(3)?, r.get::<_, Vec<u8>>(4)?);
            match kind {
                START => {}
                GONE => deleted.push(body),
                _ if self.find(t, &id)?.is_some() => _ = rows.insert(n, body),
                // The hub has the row, and hears next that it was deleted.
                EDITED => {}
                _ => gone.entry(id.into_bytes()).or_insert_with(Vec::new).push((n, body)),
            }
        }
        drop(found);
        let mut look: Vec<i64> = rows.keys().copied().collect();
        while !look.is_empty() && !gone.is_empty() {
            // Ids have few different lengths. An id may also be somewhere inside a text.
            let lengths: BTreeSet<usize> = gone.keys().map(Vec::len).filter(|l| *l > 0).collect();
            let mut named = BTreeSet::new();
            for body in look.iter().map(|n| &rows[n]) {
                for l in &lengths {
                    named.extend(body.windows(*l).filter(|x| gone.contains_key(*x)).map(<[u8]>::to_vec));
                }
            }
            look.clear();
            for (n, body) in named.iter().filter_map(|id| gone.remove(id)).flatten() {
                look.push(n);
                rows.insert(n, body);
            }
        }
        for all in [deleted, rows.into_values().collect()] {
            w.uint(all.len() as u64);
            all.iter().for_each(|b| w.raw(b));
        }
        Ok(())
    }
    fn write_batch(&self, sent: i64, mut keep: impl FnMut(i64, usize, &str, &[u8]) -> Result<()>) -> Result<()> {
        let deleted: Vec<(i64, String)> = self
            .q("SELECT t,id FROM _sync_deleted WHERE batch<=?1")?
            .query_map([sent], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        for (t, id) in deleted {
            let mut w = Writer::default();
            w.uint(t as u64);
            w.str(&id);
            keep(GONE, t as usize, &id, &w.0)?;
        }
        // A sum column edited again since then still has its first part to send.
        let mut rows: Vec<((usize, i64), Vec<Unsent>)> = vec![];
        let mut q = self.q("SELECT k,time,base,sending FROM _sync_out WHERE batch<=?1 OR coalesce(sending,0)<>0 ORDER BY k")?;
        let mut found = q.query([sent])?;
        while let Some(r) = found.next()? {
            let (t, row, column) = split_key(r.get(0)?);
            let u = Unsent { column, time: r.get(1)?, base: r.get(2)?, amount: r.get(3)? };
            match rows.last_mut() {
                Some((k, v)) if *k == (t, row) => v.push(u),
                _ => rows.push(((t, row), vec![u])),
            }
        }
        for ((t, row), edits) in rows {
            let mut w = Writer::default();
            let tb = &self.schema.tables[t];
            let count = tb.columns.len();
            let mut q = self.q(&format!("SELECT {},{} FROM {} r WHERE _id=?1", tb.names(&tb.all()), tb.id_sql("r"), tb.name))?;
            let mut found = q.query([row])?;
            let r = found.next()?.ok_or(Error::Sqlite(rusqlite::Error::QueryReturnedNoRows))?;
            let last = edits.last().expect("never empty");
            let is_new = last.column == WHOLE_ROW;
            if is_new {
                // Additions made after this batch was closed are sent later, so take them off.
                let mut later = HashMap::new();
                let mut q = self.q("SELECT k&255,amount FROM _sync_out WHERE k BETWEEN ?1 AND ?2 AND amount<>0")?;
                for x in
                    q.query_map([key(t, row, 0), key(t, row, WHOLE_ROW - 1)], |r| Ok((r.get::<_, i64>(0)? as usize, r.get::<_, i64>(1)?)))?
                {
                    let (column, amount) = x?;
                    later.insert(column, amount);
                }
                w.byte(ROW);
                w.uint(t as u64);
                w.int(last.time);
                for i in 0..count {
                    match (later.get(&i), r.get_ref(i)?) {
                        (Some(d), ValueRef::Integer(v)) => w.value(ValueRef::Integer(v - d)),
                        (_, v) => w.value(v),
                    }
                }
            } else {
                w.byte(COLUMNS);
                w.uint(t as u64);
                w.str(text(r.get_ref(count)?));
                w.uint(edits.len() as u64);
                for e in edits {
                    w.uint(e.column as u64);
                    w.int(e.time);
                    w.int(e.base);
                    match tb.columns[e.column].merge {
                        Merge::Sum => w.value(ValueRef::Integer(e.amount.unwrap_or(0))),
                        _ => w.value(r.get_ref(e.column)?),
                    }
                }
            }
            keep(if is_new { NEW } else { EDITED }, t, text(r.get_ref(count)?), &w.0)?;
        }
        Ok(())
    }

    // ---- receiving ----

    /// Applies the hub's reply completely or not at all.
    pub fn receive(&mut self, reply: &[u8]) -> Result<Outcome> {
        let raw = unpack(reply, usize::MAX)?;
        let mut r = Reader(&raw);
        if r.byte()? != VERSION {
            return Err(Error::Version);
        }
        let asked = match r.byte()? {
            NEED_SCOPES => Some(&mut self.send_scopes),
            NEED_SCHEMA => {
                self.waiting.clear(); // the hub was restarted, maybe with a newer schema
                Some(&mut self.send_schema)
            }
            CHANGES => None,
            _ => return Err(Error::Protocol("unknown reply")),
        };
        if let Some(flag) = asked {
            if std::mem::replace(flag, true) {
                return Err(Error::Protocol("hub asked twice"));
            }
            return Ok(Outcome::Repeat);
        }
        let (epoch, top, confirmed, reset, more) = (r.int()?, r.int()?, r.int()?, r.byte()? == 1, r.byte()? == 1);
        let (lost, gained) = (r.strs()?, r.strs()?);
        self.send_scopes = false;
        if confirmed != self.sent {
            return Err(Error::Protocol("reply to another request"));
        }
        let count = self.schema.tables.len();
        let mut report = Report::default();
        let mut waiting = BTreeMap::new();
        for _ in 0..r.uint()? {
            let t = r.index(count)?;
            let reason = match r.byte()? {
                HUB_OUTDATED => Reason::HubOutdated,
                APP_OUTDATED => Reason::AppOutdated,
                PAUSED => Reason::Paused,
                _ => Reason::Different,
            };
            waiting.insert(t, reason);
            report.waiting.push(Waiting { table: self.schema.tables[t].name.clone(), reason });
        }
        let skipped = r.strs()?;
        let full = (0..r.uint()?).map(|_| r.index(count)).collect::<Result<BTreeSet<_>>>()?;
        // A waiting table misses changes from now on.
        let behind: Vec<usize> = waiting.keys().filter(|t| !self.missing.contains(t)).copied().collect();
        for _ in 0..r.uint()? {
            let t = &self.schema.tables[r.index(self.schema.tables.len())?];
            let id = id_parts(r.str()?, t.id.len())?.into_iter().map(String::from).collect();
            report.refused.push(Refused { table: t.name.clone(), id, code: r.str()?.into(), message: r.str()?.into() });
        }
        let mut windows = vec![];
        for _ in 0..r.uint()? {
            let t = r.index(count)?;
            // 0 if the app does not have the column. Then it keeps old rows, which does no harm.
            let column = r.index(self.schema.tables[t].columns.len() + 1)?.checked_sub(1);
            windows.push((t, column, r.int()?));
        }
        let mut loads = vec![];
        for _ in 0..r.uint()? {
            let (t, after, all) = (r.index(count)?, r.int()?, r.byte()? == 1);
            loads.push((t, after, if all { None } else { Some(r.strs()?.join(SEPARATOR)) }));
        }
        let known: BTreeMap<usize, i64> = self
            .q("SELECT t,since FROM _sync_window")?
            .query_map([], |r| Ok((r.get::<_, i64>(0)? as usize, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let same_windows = known.len() == windows.len() && windows.iter().all(|(t, _, since)| known.get(t) == Some(since));
        let done = |report| if more { Outcome::More(report) } else { Outcome::Done(report) };
        let nothing = r.0 == [END]
            && same_windows
            && loads.is_empty()
            && !self.more
            && confirmed == 0
            && !reset
            && lost.is_empty()
            && gained.is_empty()
            && full.is_empty()
            && behind.is_empty();
        if nothing && top == self.cursor && epoch == self.epoch {
            self.send_schema = false;
            self.waiting = waiting;
            return Ok(done(report));
        }
        self.conn.execute_batch("BEGIN IMMEDIATE")?;
        self.state.recording.store(0, Relaxed);
        let mut result = self.apply(&mut r, confirmed, reset, &lost, &gained, &skipped, &full, &behind, &mut report);
        if result.is_ok() {
            result = self.follow_windows(&windows, &known, &mut report);
        }
        if result.is_ok() {
            result = self.save_loads(&loads, &waiting, &mut report);
        }
        if result.is_ok() {
            result =
                self.q("UPDATE _sync_device SET epoch=?1,cursor=?2,sent=0").and_then(|mut q| Ok(q.execute([epoch, top]).map(|_| ())?));
        }
        if result.is_ok() {
            result = self.conn.execute_batch("COMMIT").map_err(Error::from);
        }
        self.state.recording.store(1, Relaxed);
        if let Err(e) = result {
            if !self.conn.is_autocommit() {
                self.conn.execute_batch("ROLLBACK")?;
            }
            return Err(e);
        }
        (self.epoch, self.cursor, self.sent) = (epoch, top, 0);
        self.more = more;
        self.send_schema = false;
        self.waiting = waiting;
        self.missing.retain(|t| !full.contains(t));
        self.missing.extend(behind);
        self.state.base.store(top, Relaxed);
        if reset || !lost.is_empty() || !gained.is_empty() {
            self.scope_hash = scope_hash(self.strings("SELECT s FROM _sync_scope")?.iter());
        }
        Ok(done(report))
    }

    /// Removes rows that are too old by now.
    fn follow_windows(&self, windows: &[(usize, Option<usize>, i64)], known: &BTreeMap<usize, i64>, report: &mut Report) -> Result<()> {
        for (t, column, since) in windows {
            let Some(column) = column.filter(|_| known.get(t) != Some(since)) else { continue };
            let tb = &self.schema.tables[*t];
            // One with unsent edits stays until they are sent.
            let old = format!("{}<?1 AND {}", tb.columns[column].name, free_sql(&self.schema, *t));
            for (_, child, column) in self.schema.children(&tb.name) {
                self.q(&format!("DELETE FROM {0} WHERE {column} IN(SELECT {1} FROM {2} WHERE {old})", child.name, tb.id[0], tb.name))?
                    .execute([since])?;
                if self.conn.changes() > 0 {
                    report.changed.insert(child.name.clone());
                }
            }
            if self.q(&format!("DELETE FROM {} WHERE {old}", tb.name))?.execute([since])? > 0 {
                report.changed.insert(tb.name.clone());
            }
        }
        self.q("DELETE FROM _sync_window")?.execute([])?;
        for (t, _, since) in windows {
            self.q("INSERT INTO _sync_window VALUES(?1,?2)")?.execute([*t as i64, *since])?;
        }
        Ok(())
    }

    /// Keeps what is still to come. A table that is complete now loses the rows that did not come again.
    fn save_loads(&self, loads: &[(usize, i64, Option<String>)], waiting: &BTreeMap<usize, Reason>, report: &mut Report) -> Result<()> {
        self.q("DELETE FROM _sync_load")?.execute([])?;
        for (t, after, scopes) in loads {
            self.q("INSERT INTO _sync_load(t,after,scopes) VALUES(?1,?2,?3)")?.execute(params![*t as i64, after, scopes])?;
        }
        let stale: Vec<i64> =
            self.q("SELECT DISTINCT t FROM _sync_stale")?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        for i in stale {
            let (t, tb) = (i as usize, &self.schema.tables[i as usize]);
            if waiting.contains_key(&t) || loads.iter().any(|l| l.0 == t && l.2.is_none()) {
                continue;
            }
            let gone =
                format!("EXISTS(SELECT 1 FROM _sync_stale WHERE t={i} AND id={}) AND {}", tb.id_sql(&tb.name), free_sql(&self.schema, t));
            for (_, child, column) in self.schema.children(&tb.name) {
                self.conn.execute(
                    &format!("DELETE FROM {} WHERE {column} IN(SELECT {} FROM {} WHERE {gone})", child.name, tb.id[0], tb.name),
                    [],
                )?;
            }
            // One kept for its children is looked at again. About one with unsent edits of its own, the
            // hub says what to do when they are sent.
            self.conn.execute(&format!("DELETE FROM {} WHERE {gone}", tb.name), [])?;
            self.conn.execute(
                &format!(
                    "DELETE FROM _sync_stale WHERE t={i} AND id NOT IN(SELECT {} FROM {} WHERE {})",
                    tb.id_sql(&tb.name),
                    tb.name,
                    clean_sql(t)
                ),
                [],
            )?;
            report.changed.insert(tb.name.clone());
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn apply(
        &self,
        r: &mut Reader,
        confirmed: i64,
        reset: bool,
        lost: &[&str],
        gained: &[&str],
        skipped: &[&str],
        full: &BTreeSet<usize>,
        behind: &[usize],
        report: &mut Report,
    ) -> Result<()> {
        if confirmed > 0 {
            // Edits the hub left out go into the next batch.
            let skipped: Vec<usize> =
                (0..self.schema.tables.len()).filter(|t| skipped.contains(&self.schema.tables[*t].name.as_str())).collect();
            if !skipped.is_empty() {
                let (tables, next) = (list(skipped.iter()), self.state.batch.load(Relaxed));
                let amount = "CASE WHEN sending IS NULL THEN amount ELSE coalesce(amount,0)+sending END";
                self.conn
                    .execute(&format!("UPDATE _sync_out SET batch=?1,amount={amount},sending=NULL WHERE k>>56 IN({tables})"), [next])?;
                self.conn.execute(&format!("UPDATE _sync_deleted SET batch=?1 WHERE t IN({tables})"), [next])?;
            }
            self.q("UPDATE _sync_out SET sending=NULL WHERE sending IS NOT NULL")?.execute([])?;
            self.q("DELETE FROM _sync_out WHERE batch<=?1")?.execute([confirmed])?;
            self.q("DELETE FROM _sync_deleted WHERE batch<=?1")?.execute([confirmed])?;
            self.q("DELETE FROM _sync_sent")?.execute([])?;
        }
        // Edits made while this sync was running must survive it.
        let busy = self.has_unsent()?;
        let tables = &self.schema.tables;
        if reset {
            self.q("DELETE FROM _sync_scope")?.execute([])?;
        }
        // Children first, while their parent still tells which scope they had.
        for (i, t) in tables.iter().enumerate().rev() {
            let (kind, filter) = self.schema.scope_filter(t);
            for value in lost.iter().filter_map(|s| s.split_once(':')).filter(|(k, _)| *k == kind).map(|(_, v)| v) {
                let sql =
                    format!("DELETE FROM {} WHERE {filter}{}", t.name, if busy { format!(" AND {}", clean_sql(i)) } else { String::new() });
                self.q(&sql)?.execute([value])?;
                report.changed.insert(t.name.clone());
            }
        }
        for s in lost {
            self.q("DELETE FROM _sync_scope WHERE s=?1")?.execute([s])?;
        }
        for s in gained {
            self.q("INSERT OR IGNORE INTO _sync_scope VALUES(?1)")?.execute([s])?;
        }

        // These tables follow completely.
        for i in full {
            let t = &tables[*i];
            // The old rows stay until the new ones are here, so the screen never goes empty.
            self.q("DELETE FROM _sync_stale WHERE t=?1")?.execute([*i as i64])?;
            self.conn.execute(&format!("INSERT INTO _sync_stale SELECT {i},{} FROM {}", t.id_sql(&t.name), t.name), [])?;
            self.q("DELETE FROM _sync_missing WHERE t=?1")?.execute([*i as i64])?;
            report.changed.insert(t.name.clone());
        }
        for i in behind {
            self.q("INSERT OR IGNORE INTO _sync_missing VALUES(?1)")?.execute([*i as i64])?;
        }

        let mut upserts = vec![];
        for t in tables {
            let set: Vec<_> =
                t.columns.iter().enumerate().filter(|(i, _)| !t.is_id(*i)).map(|(_, c)| format!("{0}=excluded.{0}", c.name)).collect();
            let action = if set.is_empty() { "NOTHING".into() } else { format!("UPDATE SET {}", set.join(",")) };
            let n = t.columns.len();
            upserts.push(self.q(&format!(
                "INSERT INTO {}({}) VALUES({}) ON CONFLICT({}) DO {action}",
                t.name,
                t.names(&t.all()),
                vec!["?"; n].join(","),
                t.id.join(",")
            ))?);
        }
        let stale: bool = self.q("SELECT EXISTS(SELECT 1 FROM _sync_stale)")?.query_row([], |r| r.get(0))?;
        let mut touched = vec![false; tables.len()];
        loop {
            let step = r.byte()?;
            if step == END {
                break;
            }
            let t = r.index(tables.len())?;
            let tb = &tables[t];
            touched[t] = true;
            match step {
                ROW if !busy && !stale => {
                    let q = &mut upserts[t];
                    for i in 1..=tb.columns.len() {
                        q.raw_bind_parameter(i, r.value()?)?;
                    }
                    q.raw_execute()?;
                }
                ROW => {
                    let v = (0..tb.columns.len()).map(|_| r.value()).collect::<Result<Vec<_>>>()?;
                    if stale {
                        let id = tb
                            .id
                            .iter()
                            .map(|c| v[tb.columns.iter().position(|x| x.name == *c).expect("checked by validate")].text())
                            .collect::<Result<Vec<_>>>()?
                            .join("\x1f");
                        self.q("DELETE FROM _sync_stale WHERE t=?1 AND id=?2")?.execute(params![t as i64, id])?;
                    }
                    self.merge_row(t, &v, &mut upserts[t])?;
                }
                COLUMNS => {
                    let row = self.find(t, r.str()?)?;
                    for _ in 0..r.uint()? {
                        let (column, v) = (r.index(tb.columns.len())?, r.value()?);
                        if let Some(row) = row {
                            if busy {
                                self.set(t, row, column, v)?;
                            } else {
                                self.q(&format!("UPDATE {} SET {}=?1 WHERE _id=?2", tb.name, tb.columns[column].name))?
                                    .execute(params![v, row])?;
                            }
                        }
                    }
                }
                REMOVE => {
                    if let Some(row) = self.find(t, r.str()?)? {
                        // It was deleted, sent, and added again before the reply came. The hub gets the new one next.
                        let again: bool = self
                            .q("SELECT EXISTS(SELECT 1 FROM _sync_out WHERE k=?1)")?
                            .query_row([key(t, row, WHOLE_ROW)], |r| r.get(0))?;
                        if !again {
                            self.drop_row(t, row)?;
                        }
                    }
                }
                CLEAR_CHILDREN => {
                    let id = r.str()?;
                    for (ci, child, column) in self.schema.children(&tb.name) {
                        touched[ci] = true;
                        self.q(&format!("DELETE FROM {} WHERE {column}=?1 AND {}", child.name, clean_sql(ci)))?.execute([id])?;
                    }
                }
                _ => return Err(Error::Protocol("unknown step")),
            }
        }
        report.changed.extend(touched.iter().zip(tables).filter(|(t, _)| **t).map(|(_, t)| t.name.clone()));
        Ok(())
    }

    fn find(&self, t: usize, id: &str) -> Result<Option<i64>> {
        let t = &self.schema.tables[t];
        let mut q = self.q(&format!("SELECT _id FROM {} WHERE {}", t.name, t.id_where()))?;
        Ok(q.query_row(params_from_iter(id_parts(id, t.id.len())?), |r| r.get(0)).optional()?)
    }

    /// Removes a row, its children, and unsent edits to them.
    fn drop_row(&self, t: usize, row: i64) -> Result<()> {
        let tb = &self.schema.tables[t];
        for (ci, child, column) in self.schema.children(&tb.name) {
            let sql = format!("SELECT _id FROM {} WHERE {column}=(SELECT {} FROM {} WHERE _id=?1)", child.name, tb.id[0], tb.name);
            let rows: Vec<i64> = self.q(&sql)?.query_map([row], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
            for r in rows {
                self.drop_row(ci, r)?;
            }
        }
        self.q("DELETE FROM _sync_out WHERE k BETWEEN ?1 AND ?2")?.execute([key(t, row, 0), key(t, row, WHOLE_ROW)])?;
        self.q(&format!("DELETE FROM {} WHERE _id=?1", tb.name))?.execute([row])?;
        Ok(())
    }

    /// A row from the hub while there are unsent edits: those stay.
    fn merge_row(&self, t: usize, v: &[V], upsert: &mut CachedStatement) -> Result<()> {
        let tb = &self.schema.tables[t];
        let value = |name: &str| v[tb.columns.iter().position(|c| c.name == name).expect("checked by validate")].text();
        let is_deleted = |t: usize, id: &str| -> Result<bool> {
            Ok(self.q("SELECT EXISTS(SELECT 1 FROM _sync_deleted WHERE t=?1 AND id=?2)")?.query_row(params![t as i64, id], |r| r.get(0))?)
        };
        let id = tb.id.iter().map(|c| value(c)).collect::<Result<Vec<_>>>()?.join("\x1f");
        if is_deleted(t, &id)? {
            return Ok(());
        }
        if let Some((pi, _, column)) = self.schema.parent_of(tb) {
            if is_deleted(pi, value(column)?)? {
                return Ok(());
            }
        }
        match self.find(t, &id)? {
            None => _ = upsert.execute(params_from_iter(v.iter()))?,
            Some(row) => {
                for (c, v) in v.iter().enumerate().filter(|(c, _)| !tb.is_id(*c)) {
                    self.set(t, row, c, *v)?;
                }
            }
        }
        Ok(())
    }

    /// One value from the hub, unless that column has an unsent edit.
    fn set(&self, t: usize, row: i64, column: usize, v: V) -> Result<()> {
        let tb = &self.schema.tables[t];
        let c = &tb.columns[column];
        let unsent: Option<i64> = self
            .q("SELECT coalesce(amount,0) FROM _sync_out WHERE k=?1 OR k=?2 ORDER BY k LIMIT 1")?
            .query_row([key(t, row, column), key(t, row, WHOLE_ROW)], |r| r.get(0))
            .optional()?;
        let v = match (unsent, c.merge) {
            (None, _) => v.owned(),
            (Some(amount), Merge::Sum) => Value::Integer(v.int()?.saturating_add(amount)),
            _ => return Ok(()),
        };
        self.q(&format!("UPDATE {} SET {}=?1 WHERE _id=?2", tb.name, c.name))?.execute(params![v, row])?;
        Ok(())
    }
}
