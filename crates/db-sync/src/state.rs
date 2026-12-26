//! Values the triggers read while a statement runs, and helpers used by both sides.
use crate::{Error, Result};
use rusqlite::{CachedStatement, Connection, functions::FunctionFlags, types::ValueRef};
use std::sync::{
    Arc,
    atomic::{AtomicI64, Ordering::Relaxed},
};

/// Returns milliseconds since 1970.
pub type Clock = Arc<dyn Fn() -> i64 + Send + Sync>;

pub fn system_clock() -> Clock {
    Arc::new(|| {
        let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
        t.map_or(0, |d| d.as_millis() as i64)
    })
}

pub(crate) struct State {
    /// 0 while changes from the other side are written, so they are not recorded as new ones.
    pub recording: AtomicI64,
    /// Hub: the time and sender of the edit being applied; 0 = now / the hub itself.
    pub edit_time: AtomicI64,
    pub sender: AtomicI64,
    /// Hub: whose edit the hook is following, while it runs.
    pub cause: AtomicI64,
    /// Hub: the time that decides which rows are too old for devices.
    pub shown_at: AtomicI64,
    /// Device: the batch new edits belong to, and the hub version they were based on.
    pub batch: AtomicI64,
    pub base: AtomicI64,
    last: AtomicI64,
    clock: Clock,
}

impl State {
    pub fn register(c: &Connection, clock: Clock) -> Result<Arc<State>> {
        let zero = || AtomicI64::new(0);
        let s = Arc::new(State { recording: AtomicI64::new(1), edit_time: zero(), sender: zero(), cause: zero(), shown_at: zero(), batch: zero(), base: zero(), last: zero(), clock });
        let f: [(&str, fn(&State) -> i64); 6] = [
            ("_sync_on", |s| s.recording.load(Relaxed)),
            ("_sync_now", |s| s.now()),
            ("_sync_sender", |s| s.sender.load(Relaxed)),
            // Of what a hook wrote: whoever caused it, below zero.
            ("_sync_author", |s| match s.cause.load(Relaxed) {
                0 => s.sender.load(Relaxed),
                c => -c,
            }),
            ("_sync_batch", |s| s.batch.load(Relaxed)),
            ("_sync_base", |s| s.base.load(Relaxed)),
        ];
        for (name, get) in f {
            let s = s.clone();
            c.create_scalar_function(name, 0, FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_INNOCUOUS, move |_| Ok(get(&s)))?;
        }
        let own = s.clone();
        c.create_scalar_function("_sync_since", 1, FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_INNOCUOUS, move |x| Ok(own.since(x.get(0)?)))?;
        Ok(s)
    }
    fn real_now(&self) -> i64 {
        let n = (self.clock)().max(self.last.load(Relaxed));
        self.last.store(n, Relaxed);
        n
    }
    /// The oldest time that devices keep. Moves in steps, so they do not have to look for old rows at
    /// every sync. The same during a whole request.
    pub fn since(&self, window: i64) -> i64 {
        let now = match self.shown_at.load(Relaxed) {
            0 => self.real_now(),
            t => t,
        };
        now - now.rem_euclid((window / 100).max(1)) - window
    }
    /// Never goes back, even if the clock does.
    pub fn now(&self) -> i64 {
        match self.edit_time.load(Relaxed) {
            0 => self.real_now(),
            t => t,
        }
    }
}

/// Column number that stands for "the whole row is new".
pub(crate) const WHOLE_ROW: usize = 255;
/// One integer for (table, row, column): 8 + 48 + 8 bits.
pub(crate) fn key(table: usize, row: i64, column: usize) -> i64 {
    (table as i64) << 56 | row << 8 | column as i64
}
pub(crate) fn split_key(k: i64) -> (usize, i64, usize) {
    ((k >> 56) as usize, k >> 8 & ((1 << 48) - 1), (k & 255) as usize)
}
pub(crate) fn key_sql(table: usize, row: &str, column: usize) -> String {
    format!("(({table}<<56)|({row}._id<<8)|{column})")
}

pub(crate) fn text<'a>(v: ValueRef<'a>) -> &'a str {
    match v {
        ValueRef::Text(t) => std::str::from_utf8(t).unwrap_or(""),
        _ => "",
    }
}
/// The parts of a combined id, checked against the number of id columns.
pub(crate) fn id_parts(id: &str, count: usize) -> Result<Vec<&str>> {
    let v: Vec<_> = id.split('\x1f').collect();
    if v.len() == count && v.iter().all(|p| !p.is_empty()) { Ok(v) } else { Err(Error::Protocol("invalid id")) }
}
pub(crate) fn hash(b: &[u8]) -> u64 {
    b.iter().fold(0xcbf29ce484222325, |h, b| (h ^ *b as u64).wrapping_mul(0x100000001b3))
}
/// Order-independent, so both sides can compare their scopes without sending them.
pub(crate) fn scope_hash<'a>(scopes: impl Iterator<Item = &'a String>) -> u64 {
    scopes.fold(7u64, |sum, s| sum.wrapping_add(hash(s.as_bytes())))
}
pub(crate) fn cached<'c>(c: &'c Connection, sql: &str) -> Result<CachedStatement<'c>> {
    Ok(c.prepare_cached(sql)?)
}
