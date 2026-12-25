//! Keeps each request to a model for three days, exactly as it was sent. Requests repeat almost all of the one before, so equal parts are
//! there only once: a list of messages is its last message, and the list before that.
use agent_core::{Exchange, ModelRequest, Usage};
use rusqlite::{Connection, ErrorCode, OpenFlags, OptionalExtension, Transaction, TransactionBehavior, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError, mpsc::{Receiver, SyncSender, TrySendError, sync_channel}},
    thread::JoinHandle,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const DAYS: i64 = 3;
const DAY: i64 = 86_400_000;
/// Of the file.
const MOST: u64 = 1 << 30;
/// How often old ones are deleted, in requests and in time.
const EVERY: (u32, Duration) = (200, Duration::from_secs(1800));
/// So many may wait to be written. Each has a whole conversation.
const WAITING: usize = 32;
const VERSION: i64 = 1;
const TABLES: &str = "
    CREATE TABLE part(id INTEGER PRIMARY KEY, hash BLOB NOT NULL UNIQUE, text TEXT NOT NULL) STRICT;
    CREATE TABLE list(id INTEGER PRIMARY KEY, before INTEGER NOT NULL, part INTEGER NOT NULL, UNIQUE(before, part)) STRICT;
    CREATE TABLE exchange(id INTEGER PRIMARY KEY, session TEXT NOT NULL, started INTEGER NOT NULL, first INTEGER, ended INTEGER NOT NULL,
        attempt INTEGER NOT NULL, summary INTEGER NOT NULL, head INTEGER NOT NULL, messages INTEGER NOT NULL, reply INTEGER NOT NULL, outcome TEXT NOT NULL) STRICT;
    CREATE INDEX exchange_session ON exchange(session, id);
    CREATE INDEX exchange_started ON exchange(started);";

type Body = Arc<dyn Fn(&ModelRequest) -> Value + Send + Sync>;
enum Job {
    Exchange(String, Box<Exchange>),
    Deleted(String),
}

/// Writes in the background. If something cannot be written, that is only in the log.
pub struct Inspector(Mutex<Option<(SyncSender<Job>, JoinHandle<()>)>>);
impl Inspector {
    /// `body` gives what is sent for a request.
    pub fn start(path: PathBuf, body: Body) -> Self {
        let (to, from) = sync_channel(WAITING);
        let work = std::thread::Builder::new().name("inspector".into()).spawn(move || match patiently(&path) {
            Ok(c) => write_all(c, &from, &body, MOST),
            Err(e) => {
                tracing::warn!("Requests are not kept for `inspect`: {} cannot be used: {e}", path.display());
                from.iter().for_each(drop);
            }
        });
        Inspector(Mutex::new(work.ok().map(|w| (to, w))))
    }
    pub fn add(&self, session: &str, x: Exchange) {
        self.send(Job::Exchange(session.into(), Box::new(x)));
    }
    pub fn deleted(&self, session: &str) {
        self.send(Job::Deleted(session.into()));
    }
    fn send(&self, job: Job) {
        if let Some((to, _)) = &*self.0.lock().unwrap_or_else(PoisonError::into_inner)
            && let Err(TrySendError::Full(_)) = to.try_send(job)
        {
            tracing::warn!("A request is missing in `inspect`, as the disk is too slow.");
        }
    }
    /// Waits until everything is written, but not for long.
    pub fn close(&self, within: Duration) {
        let Some((to, work)) = self.0.lock().unwrap_or_else(PoisonError::into_inner).take() else { return };
        drop(to);
        let until = Instant::now() + within;
        while !work.is_finished() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(5));
        }
    }
}

/// SQLite does not wait by itself if several programs begin to use the file at the same time.
fn patiently(path: &Path) -> rusqlite::Result<Connection> {
    let mut tries = 0;
    loop {
        match open(path) {
            Err(e) if e.sqlite_error_code() == Some(ErrorCode::DatabaseBusy) && tries < 100 => tries += 1,
            done => return done,
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}
fn open(path: &Path) -> rusqlite::Result<Connection> {
    crate::settings::only_mine(path).map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?;
    let mut c = Connection::open(path)?;
    c.busy_timeout(Duration::from_secs(10))?;
    // It can shrink again. Only counts before the first table is made.
    c.execute_batch("PRAGMA auto_vacuum=INCREMENTAL; PRAGMA journal_mode=WAL; PRAGMA synchronous=OFF;")?;
    let t = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    match version(&t)? {
        0 => {
            t.execute_batch(TABLES)?;
            t.pragma_update(None, "user_version", VERSION)?;
        }
        VERSION => {}
        _ => return Err(rusqlite::Error::InvalidPath("it is from another version of this program".into())),
    }
    t.commit()?;
    Ok(c)
}
fn version(c: &Connection) -> rusqlite::Result<i64> {
    c.pragma_query_value(None, "user_version", |r| r.get(0))
}

fn write_all(mut c: Connection, from: &Receiver<Job>, body: &Body, most: u64) {
    let mut last: Option<(u32, Instant)> = None;
    let mut told = false;
    for job in from {
        let done = match job {
            Job::Exchange(session, x) => add(&mut c, &session, &x, body(&x.request)),
            Job::Deleted(session) => c.execute("DELETE FROM exchange WHERE session=?1", [session]).map(|_| last = None),
        };
        let count = last.map_or(0, |(n, _)| n) + 1;
        let done = done.and_then(|_| match last {
            Some((n, at)) if n < EVERY.0 && at.elapsed() < EVERY.1 => {
                last = Some((count, at));
                Ok(())
            }
            _ => {
                last = Some((0, Instant::now()));
                clean(&mut c, now(), most)
            }
        });
        if let Err(e) = done
            && !std::mem::replace(&mut told, true)
        {
            tracing::warn!("Requests cannot be kept for `inspect`: {e}");
        }
    }
}
fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}

fn part(t: &Transaction, text: &str) -> rusqlite::Result<i64> {
    let hash = Sha256::digest(text.as_bytes());
    let known = t.prepare_cached("SELECT id FROM part WHERE hash=?1")?.query_row([&hash[..]], |r| r.get(0)).optional()?;
    known.map_or_else(|| t.prepare_cached("INSERT INTO part(hash, text) VALUES(?1,?2)")?.insert(params![&hash[..], text]), Ok)
}
/// 0 is the empty list.
fn list(t: &Transaction, all: &[Value]) -> rusqlite::Result<i64> {
    all.iter().try_fold(0, |before, m| {
        let part = part(t, &m.to_string())?;
        let known = t.prepare_cached("SELECT id FROM list WHERE before=?1 AND part=?2")?.query_row([before, part], |r| r.get(0)).optional()?;
        known.map_or_else(|| t.prepare_cached("INSERT INTO list(before, part) VALUES(?1,?2)")?.insert([before, part]), Ok)
    })
}
fn add(c: &mut Connection, session: &str, x: &Exchange, mut body: Value) -> rusqlite::Result<()> {
    let messages = match body.get_mut("messages").map(Value::take) {
        Some(Value::Array(all)) => all,
        _ => vec![],
    };
    let outcome = match &x.outcome {
        None => json!("stopped"),
        Some(Ok(f)) => json!({ "finish": format!("{f:?}").to_lowercase() }),
        Some(Err(e)) => json!({ "problem": format!("{:?}", e.problem), "error": e.message }),
    };
    let t = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let (head, messages, reply) = (part(&t, &body.to_string())?, list(&t, &messages)?, part(&t, &serde_json::to_string(&x.reply).unwrap_or_default())?);
    t.execute(
        "INSERT INTO exchange(session, started, first, ended, attempt, summary, head, messages, reply, outcome) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        params![session, x.started, x.first, x.ended, x.attempt, x.summary, head, messages, reply, outcome.to_string()],
    )?;
    t.commit()
}

/// Deletes what is too old, and the oldest if there is too much.
fn clean(c: &mut Connection, now: i64, most: u64) -> rusqlite::Result<()> {
    let mut gone = c.execute("DELETE FROM exchange WHERE started < ?1", [now - DAYS * DAY])? > 0;
    loop {
        if gone {
            let t = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            t.execute_batch("
                CREATE TEMP TABLE used AS WITH RECURSIVE u(id) AS (SELECT messages FROM exchange UNION SELECT before FROM list JOIN u USING(id)) SELECT id FROM u;
                DELETE FROM list WHERE id NOT IN (SELECT id FROM used);
                DROP TABLE used;
                DELETE FROM part WHERE id NOT IN (SELECT part FROM list UNION SELECT head FROM exchange UNION SELECT reply FROM exchange);")?;
            t.commit()?;
            // One step gives back one page.
            let mut q = c.prepare("PRAGMA incremental_vacuum")?;
            let mut rows = q.query([])?;
            while rows.next()?.is_some() {}
        }
        let number = |name| c.pragma_query_value(None, name, |r| r.get::<_, i64>(0));
        if (number("page_count")? * number("page_size")?) as u64 <= most {
            return Ok(());
        }
        // The older half, but never the last one.
        gone = c.execute("DELETE FROM exchange WHERE id IN (SELECT id FROM exchange ORDER BY id LIMIT (SELECT count(*) / 2 FROM exchange))", [])? > 0;
        if !gone {
            return Ok(());
        }
    }
}

/// One request, read again.
struct Kept {
    session: String,
    started: i64,
    first: Option<i64>,
    ended: i64,
    attempt: u32,
    summary: bool,
    head: Value,
    messages: Vec<Value>,
    reply: Value,
    outcome: Value,
}
impl Kept {
    /// The body of the request, byte for byte.
    fn request(&self) -> Value {
        let mut body = self.head.clone();
        body["messages"] = Value::Array(self.messages.clone());
        body
    }
}

/// What to show as JSON.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pick {
    All,
    /// Without the request and the reply.
    Heads,
    /// One request, by its id.
    One(i64),
}
/// For `decode-acp inspect`. Without a session, it lists them.
pub fn show(path: &Path, session: Option<&str>, as_json: bool, pick: Pick, out: &mut dyn Write) -> Result<(), String> {
    if !path.exists() {
        return Err("No requests were kept yet.".into());
    }
    let wrong = |e: rusqlite::Error| format!("{} cannot be read: {e}.", path.display());
    let c = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(wrong)?;
    c.busy_timeout(Duration::from_secs(10)).map_err(wrong)?;
    if version(&c).map_err(wrong)? != VERSION {
        return Err(format!("{} is from another version of this program.", path.display()));
    }
    let done = match session {
        None => sessions(&c, as_json, out),
        Some(s) => requests(&c, s, as_json, pick, out),
    };
    match done {
        // Whoever reads has seen enough.
        Err(Fail::Write(e)) if e.kind() == io::ErrorKind::BrokenPipe => Ok(()),
        Err(Fail::Write(e)) => Err(e.to_string()),
        Err(Fail::Read(e)) => Err(wrong(e)),
        Ok(0) => Err(session.map_or("No requests were kept.".into(), |s| format!("No requests of the session `{s}` were kept."))),
        Ok(_) => Ok(()),
    }
}
enum Fail {
    Read(rusqlite::Error),
    Write(io::Error),
}
impl From<rusqlite::Error> for Fail {
    fn from(e: rusqlite::Error) -> Self {
        Fail::Read(e)
    }
}
impl From<io::Error> for Fail {
    fn from(e: io::Error) -> Self {
        Fail::Write(e)
    }
}

fn sessions(c: &Connection, as_json: bool, out: &mut dyn Write) -> Result<usize, Fail> {
    let mut q = c.prepare("SELECT session, count(*), min(started), max(ended) FROM exchange GROUP BY session ORDER BY max(id) DESC")?;
    let mut rows = q.query([])?;
    let mut n = 0;
    while let Some(r) = rows.next()? {
        let (session, count, from, to): (String, i64, i64, i64) = (r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?);
        if as_json {
            writeln!(out, "{}", json!({ "session": session, "requests": count, "started": from, "ended": to }))?;
        } else {
            writeln!(out, "{session}  {count:>4} requests  {} to {}", time(from), time(to))?;
        }
        n += 1;
    }
    Ok(n)
}
fn requests(c: &Connection, session: &str, as_json: bool, pick: Pick, out: &mut dyn Write) -> Result<usize, Fail> {
    let mut ids: Vec<i64> = c.prepare("SELECT id FROM exchange WHERE session=?1 ORDER BY id")?.query_map([session], |r| r.get(0))?.collect::<Result<_, _>>()?;
    match pick {
        Pick::All => {}
        Pick::One(id) => ids.retain(|i| *i == id),
        Pick::Heads => {
            for id in &ids {
                if let Some(h) = head(c, *id)? {
                    writeln!(out, "{h}")?;
                }
            }
            return Ok(ids.len());
        }
    }
    let mut before: Option<Kept> = None;
    for (n, id) in ids.iter().enumerate() {
        // It may have been deleted meanwhile.
        let Some(k) = kept(c, *id)? else { continue };
        if as_json {
            let request = k.request();
            writeln!(out, "{}", json!({ "id": id.to_string(), "session": k.session, "started": k.started, "first": k.first, "ended": k.ended, "attempt": k.attempt, "summary": k.summary,
                "outcome": k.outcome, "request": request, "reply": k.reply }))?;
        } else {
            text(n + 1, &k, before.as_ref(), out)?;
        }
        before = Some(k);
    }
    Ok(ids.len())
}
/// Without reading what is long.
fn head(c: &Connection, id: i64) -> rusqlite::Result<Option<Value>> {
    let parsed = |text: String| serde_json::from_str::<Value>(&text).unwrap_or(Value::String(text));
    let part = |id: i64| c.prepare_cached("SELECT text FROM part WHERE id=?1")?.query_row([id], |r| r.get(0)).map(parsed);
    let row = c.query_row("SELECT session, started, first, ended, attempt, summary, head, reply, outcome FROM exchange WHERE id=?1", [id], |r| {
        let v = json!({ "id": id.to_string(), "session": r.get::<_, String>(0)?, "started": r.get::<_, i64>(1)?, "first": r.get::<_, Option<i64>>(2)?,
            "ended": r.get::<_, i64>(3)?, "attempt": r.get::<_, u32>(4)?, "summary": r.get::<_, bool>(5)?, "outcome": parsed(r.get(8)?) });
        Ok((v, r.get(6)?, r.get(7)?))
    });
    let Some((mut v, head, reply)): Option<(Value, i64, i64)> = row.optional()? else { return Ok(None) };
    v["model"] = part(head)?["model"].take();
    v["usage"] = part(reply)?["usage"].take();
    Ok(Some(v))
}
fn kept(c: &Connection, id: i64) -> rusqlite::Result<Option<Kept>> {
    let parsed = |text: String| serde_json::from_str(&text).unwrap_or(Value::String(text));
    let part = |id: i64| c.prepare_cached("SELECT text FROM part WHERE id=?1")?.query_row([id], |r| r.get(0)).map(parsed);
    let row = c.query_row("SELECT session, started, first, ended, attempt, summary, head, messages, reply, outcome FROM exchange WHERE id=?1", [id], |r| {
        let k = Kept {
            session: r.get(0)?, started: r.get(1)?, first: r.get(2)?, ended: r.get(3)?, attempt: r.get(4)?, summary: r.get(5)?,
            head: Value::Null, messages: vec![], reply: Value::Null, outcome: parsed(r.get(9)?),
        };
        Ok((k, r.get(6)?, r.get(7)?, r.get(8)?))
    });
    let Some((mut k, head, mut at, reply)): Option<(Kept, i64, i64, i64)> = row.optional()? else { return Ok(None) };
    (k.head, k.reply) = (part(head)?, part(reply)?);
    while at != 0 {
        let (before, p): (i64, i64) = c.prepare_cached("SELECT before, part FROM list WHERE id=?1")?.query_row([at], |r| Ok((r.get(0)?, r.get(1)?)))?;
        k.messages.push(part(p)?);
        at = before;
    }
    k.messages.reverse();
    Ok(Some(k))
}

fn time(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms).map(|t| t.with_timezone(&chrono::Local).format("%Y-%m-%d %H:%M:%S").to_string()).unwrap_or_default()
}
/// Only what is new since the request before.
fn text(n: usize, k: &Kept, before: Option<&Kept>, out: &mut dyn Write) -> io::Result<()> {
    let seconds = |to: i64| format!("{:.1} s", (to - k.started) as f64 / 1000.0);
    let usage: Usage = serde_json::from_value(k.reply["usage"].clone()).unwrap_or_default();
    let tokens = |n: Option<u64>| n.map_or("?".into(), |n| n.to_string());
    let how = match (&k.outcome["finish"], &k.outcome["error"]) {
        (Value::String(f), _) => f.clone(),
        (_, Value::String(e)) => format!("failed ({}): {e}", k.outcome["problem"].as_str().unwrap_or_default()),
        _ => "stopped".into(),
    };
    writeln!(out, "=== {n}. {}, {}{}{}", time(k.started), k.head["model"].as_str().unwrap_or_default(),
        if k.attempt > 1 { format!(", try {}", k.attempt) } else { String::new() }, if k.summary { ", for a summary" } else { "" })?;
    writeln!(out, "First word after {}, end after {}. Tokens: {} in, {} of them cached, {} out. End: {how}",
        k.first.map_or("-".into(), seconds), seconds(k.ended), tokens(usage.input), tokens(usage.cached), tokens(usage.output))?;
    let same = before.map_or(0, |b| b.messages.iter().zip(&k.messages).take_while(|(a, b)| a == b).count());
    if before.is_none_or(|b| b.head != k.head) {
        let mut head = k.head.clone();
        head.as_object_mut().and_then(|h| h.remove("messages"));
        writeln!(out, "--- options and tools\n{head:#}")?;
    }
    if same > 0 {
        writeln!(out, "--- {same} messages as before")?;
    }
    for m in &k.messages[same..] {
        let mut m = m.clone();
        let role = m["role"].as_str().unwrap_or("?").to_owned();
        let content = m.get_mut("content").map(Value::take).unwrap_or_default();
        let rest = m.as_object_mut().map(|o| {
            o.remove("role");
            o.remove("content");
            !o.is_empty()
        });
        writeln!(out, "--- {role}")?;
        match content {
            Value::Null => {}
            Value::String(s) => writeln!(out, "{s}")?,
            other => writeln!(out, "{other:#}")?,
        }
        if rest == Some(true) {
            writeln!(out, "{m:#}")?;
        }
    }
    writeln!(out, "--- reply")?;
    for (title, key) in [("[thinking] ", "thinking"), ("", "text")] {
        if let Some(t) = k.reply[key].as_str().filter(|t| !t.is_empty()) {
            writeln!(out, "{title}{t}")?;
        }
    }
    for c in k.reply["calls"].as_array().into_iter().flatten() {
        writeln!(out, "[{}] {} {}", c["id"].as_str().unwrap_or_default(), c["name"].as_str().unwrap_or_default(), c["input"].as_str().unwrap_or_default())?;
    }
    writeln!(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use agent_core::{Finish, Message, ModelError, Part, Problem, Reply};

    fn body(r: &ModelRequest) -> Value {
        let messages: Vec<Value> = r.messages.iter().map(|m| match m {
            Message::User(p) => json!({ "role": "user", "content": p }),
            _ => unreachable!(),
        }).collect();
        // `messages` in the middle: its place must stay the same.
        json!({ "model": r.model, "messages": messages, "zeta": 1.5e300, "a": "ä\u{0}" })
    }
    fn exchange(words: &[&str], started: i64) -> Exchange {
        let messages = words.iter().map(|w| Message::User(vec![Part::Text { text: w.to_string() }])).collect();
        let request = ModelRequest { session: "s".into(), model: "m".into(), system: "".into(), messages, tools: [].into(), effort: None, max_output: None };
        let reply = Reply { text: "hello".into(), ..Default::default() };
        Exchange { request, attempt: 1, summary: false, started, first: Some(started + 100), ended: started + 1500, reply, outcome: Some(Ok(Finish::Stop)) }
    }
    fn count(c: &Connection, table: &str) -> i64 {
        c.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0)).unwrap()
    }
    fn shown(path: &Path, session: Option<&str>, json: bool) -> String {
        let mut out = vec![];
        show(path, session, json, Pick::All, &mut out).unwrap();
        String::from_utf8(out).unwrap()
    }

    #[test]
    fn the_same_bytes_and_each_part_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("i.db");
        let i = Inspector::start(path.clone(), Arc::new(body));
        let all = [exchange(&["a", "b"], now()), exchange(&["a", "b", "c"], now()), exchange(&["a", "x", "c"], now()), exchange(&[], now())];
        for x in &all {
            i.add("s", x.clone());
        }
        let mut failed = exchange(&["a"], now());
        failed.outcome = Some(Err(ModelError::new(Problem::Server, "down")));
        i.add("t", failed);
        i.close(Duration::from_secs(10));
        for (line, x) in shown(&path, Some("s"), true).lines().zip(&all) {
            assert_eq!(serde_json::from_str::<Value>(line).unwrap()["request"].to_string(), body(&x.request).to_string());
        }
        let c = Connection::open(&path).unwrap();
        // a, b, c, x, the head and the reply; and the lists a, ab, abc, ax, axc.
        assert_eq!((count(&c, "part"), count(&c, "list"), count(&c, "exchange")), (6, 5, 5));
        let text = shown(&path, Some("s"), false);
        assert!(text.contains("First word after 0.1 s, end after 1.5 s") && text.contains("--- 2 messages as before") && text.matches("options and tools").count() == 1, "{text}");
        assert!(shown(&path, Some("t"), false).contains("failed (Server): down"));
        assert_eq!(shown(&path, None, false).lines().count(), 2);
        assert!(show(&path, Some("nobody"), false, Pick::All, &mut vec![]).unwrap_err().contains("nobody"));
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[test]
    fn old_ones_go_and_the_file_shrinks() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = open(&dir.path().join("i.db")).unwrap();
        let big = |n: i64| format!("{n}{}", "x".repeat(100_000));
        let now = now();
        for n in 0..40 {
            let x = exchange(&["same", &big(n)], now - if n < 20 { DAYS * DAY + 1 } else { 0 });
            add(&mut c, "s", &x, body(&x.request)).unwrap();
        }
        let size = |c: &Connection| c.pragma_query_value(None, "page_count", |r| r.get::<_, i64>(0)).unwrap() * 4096;
        assert!(size(&c) > 4_000_000);
        clean(&mut c, now, MOST).unwrap();
        // `same`, head and reply stay, and what is used by the younger ones.
        assert_eq!((count(&c, "exchange"), count(&c, "part"), count(&c, "list")), (20, 23, 21));
        assert!((2_000_000..2_500_000).contains(&size(&c)), "{}", size(&c));
        clean(&mut c, now, 1_200_000).unwrap();
        assert_eq!((count(&c, "exchange"), count(&c, "part")), (10, 13));
        assert!(size(&c) <= 1_200_000);
        // The last one stays, however big it is.
        clean(&mut c, now, 1).unwrap();
        assert_eq!(count(&c, "exchange"), 1);
        let last = c.query_row("SELECT id FROM exchange", [], |r| r.get(0)).unwrap();
        assert_eq!(kept(&c, last).unwrap().unwrap().messages.len(), 2);
    }

    #[test]
    fn a_broken_file_is_no_problem() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("i.db");
        std::fs::write(&path, "no database at all, but a rather long text").unwrap();
        let i = Inspector::start(path.clone(), Arc::new(body));
        for _ in 0..WAITING * 3 {
            i.add("s", exchange(&["a"], 1));
        }
        i.close(Duration::from_secs(10));
        i.add("s", exchange(&["a"], 1));
        assert!(show(&path, None, false, Pick::All, &mut vec![]).unwrap_err().contains("cannot be read"));
        assert!(show(&dir.path().join("none"), None, false, Pick::All, &mut vec![]).unwrap_err().contains("yet"));
    }
}
