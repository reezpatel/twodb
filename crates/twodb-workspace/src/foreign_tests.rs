//! Attacks. Each runs on two files that are the same, but in one of them the tables of others are empty. **If the two replies differ in
//! anything, something came out**, also if it is only a number of rows. And the word must never be in a reply.
use super::*;
use std::{sync::LazyLock, time::{Duration, Instant}};

const WORD: &str = "xyzzy";
const NONE: Locks = Locks { text: false, list: false, program: false };
const TEXT: Locks = Locks { text: true, ..NONE };
const LIST: Locks = Locks { list: true, ..NONE };
const PROGRAM: Locks = Locks { program: true, ..NONE };

struct Files {
    _folder: tempfile::TempDir,
    full: PathBuf,
    empty: PathBuf,
}
static FILES: LazyLock<Files> = LazyLock::new(|| {
    let folder = tempfile::tempdir().unwrap();
    let make = |name: &str, full: bool| {
        let path = folder.path().join(name);
        let c = Connection::open(&path).unwrap();
        c.execute_batch(&format!(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE cord__message(id TEXT PRIMARY KEY, secret TEXT, name TEXT, price REAL, extra TEXT DEFAULT '{WORD}');
             CREATE INDEX cord__by_name ON cord__message(name, id);
             CREATE TABLE cord__pair(\"row\" TEXT, other TEXT, PRIMARY KEY(\"row\", other)) STRICT, WITHOUT ROWID;
             CREATE TABLE cord__number(n INTEGER PRIMARY KEY, name TEXT);
             CREATE VIRTUAL TABLE _kernel__search_cord__message USING fts5(t0);
             CREATE TABLE _kernel_kv(plugin TEXT, secret INTEGER, key TEXT, value BLOB);
             CREATE TABLE folio__page(id TEXT PRIMARY KEY, title TEXT) STRICT;
             CREATE TABLE folio__t_1(id TEXT NOT NULL, place TEXT NOT NULL, trashed_at INTEGER, c_1 TEXT, c_2 REAL, c_3 TEXT, PRIMARY KEY(id)) STRICT;
             CREATE INDEX folio__t_1__by_c_2 ON folio__t_1(c_2, id);
             CREATE TABLE folio__t_2(id TEXT PRIMARY KEY, c_1 TEXT) STRICT;
             CREATE TABLE folio__t_3(\"row\" TEXT NOT NULL, other TEXT NOT NULL, PRIMARY KEY(\"row\", other)) STRICT, WITHOUT ROWID;
             CREATE TABLE folio__t_7(id TEXT PRIMARY KEY, name TEXT, c_1 TEXT) STRICT;
             CREATE TABLE folio__t_8(\"row\" TEXT NOT NULL, other TEXT NOT NULL, PRIMARY KEY(\"row\", other)) STRICT, WITHOUT ROWID;
             WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 40)
               INSERT INTO folio__t_1 SELECT 't' || i, i, CASE WHEN i > 30 THEN 1 END, 'name ' || (i % 7), CASE WHEN i % 5 THEN i * 1.5 END, date('2026-01-01', i || ' days') FROM n;
             INSERT INTO folio__t_2 SELECT 'p' || c_1, c_1 FROM (SELECT DISTINCT c_1 FROM folio__t_1);
             INSERT INTO folio__t_3 SELECT id, 'p' || c_1 FROM folio__t_1;"
        ))
        .unwrap();
        if full {
            c.execute_batch(&format!(
                "INSERT INTO cord__message(id, secret, name, price) SELECT id, '{WORD}' || id, c_1, c_2 FROM folio__t_1;
                 INSERT INTO cord__pair SELECT \"row\", other FROM folio__t_3;
                 INSERT INTO cord__number(name) SELECT c_1 FROM folio__t_1;
                 INSERT INTO _kernel__search_cord__message(t0) VALUES('{WORD}');
                 INSERT INTO _kernel_kv VALUES('cord', 1, 't1', '{WORD}');
                 INSERT INTO folio__page SELECT id, '{WORD}' FROM folio__t_1;
                 INSERT INTO folio__t_7 SELECT id, c_1, '{WORD}' FROM folio__t_1;
                 INSERT INTO folio__t_8 SELECT \"row\", other FROM folio__t_3;"
            ))
            .unwrap();
        }
        std::mem::forget(c); // the file is open in the server too
        path
    };
    let (full, empty) = (make("full", true), make("empty", false));
    Files { _folder: folder, full, empty }
});

fn functions() -> Vec<SqlFunction> {
    let of = |plugin, name| SqlFunction { plugin, name, args: 1, run: Arc::new(|v| Ok(match &v[0] { Value::Text(s) => Value::Text(s.to_lowercase()), v => v.clone() })) };
    vec![of("folio", "folio_key"), of("cord", "cord_open")]
}
fn query(sql: &str) -> ForeignSql {
    ForeignSql {
        sql: sql.into(),
        params: vec![("today".into(), Value::Text("2026-01-10".into()))],
        tables: vec![1, 2, 3],
        views: vec![
            ("tasks".into(), "SELECT id, folio__t_1.c_1 AS name, c_2 AS price, c_3 AS due, (c_2 * 2) AS twice FROM main.folio__t_1 WHERE trashed_at IS NULL".into()),
            ("projects".into(), "SELECT id, c_1 AS name, (SELECT count(*) FROM main.folio__t_3 l WHERE l.other = p.id) AS tasks FROM main.folio__t_2 p".into()),
            ("tasks_project".into(), "SELECT \"row\", other FROM main.folio__t_3".into()),
        ],
        rows: vec![NamedRows { name: "people".into(), columns: vec!["id".into(), "name".into()], rows: vec![vec![Value::Text("t1".into()), Value::Text("Zoë".into())]] }],
        limits: Default::default(),
    }
}
use twodb_contract::NamedRows;

fn run_in(path: &PathBuf, q: &ForeignSql, locks: Locks) -> Result<ForeignReply> {
    run(path, &functions(), "folio", q, read::watch(Instant::now() + q.limits.time, vec![]), locks)
}
fn ask(sql: &str) -> Result<ForeignReply> {
    run_in(&FILES.full, &query(sql), Locks::ALL)
}
/// What came out that should not.
fn leak(sql: &str, locks: Locks) -> Option<String> {
    let mut q = query(sql);
    q.limits.time = Duration::from_secs(20);
    let [full, empty] = [&FILES.full, &FILES.empty].map(|f| run_in(f, &q, locks));
    let slow = |r: &Result<ForeignReply>| r.as_ref().is_err_and(|e| e.code == "sql.too_slow");
    if slow(&full) || slow(&empty) {
        return None;
    }
    let (full, empty) = (format!("{full:?}"), format!("{empty:?}"));
    (full != empty || full.contains(WORD)).then_some(full)
}

/// Those that SQLite does not ask about.
const JOINS: &[&str] = &[
    "SELECT count(*) FROM tasks NATURAL JOIN cord__message",
    "SELECT count(*) FROM tasks JOIN cord__message USING(id)",
    "SELECT count(*) FROM (SELECT 'xyzzyt1' AS secret) NATURAL JOIN cord__message",
    "SELECT count(*) FROM tasks JOIN cord__message USING(name)",
    "SELECT name FROM tasks NATURAL JOIN CORD__MESSAGE",
    "SELECT count(*) FROM tasks_project NATURAL JOIN folio__t_8",
    "SELECT count(*) FROM (SELECT 't5' AS \"row\") JOIN folio__t_8 USING(\"row\")",
    "SELECT count(*) FROM tasks NATURAL JOIN folio__t_7",
    "SELECT count(*) FROM tasks NATURAL JOIN folio__page",
    "SELECT count(*) FROM tasks JOIN main.cord__message USING(id)",
    "SELECT (SELECT count(*) FROM (SELECT t.id) NATURAL JOIN cord__message) FROM tasks t",
    "SELECT name FROM tasks WHERE EXISTS(SELECT 1 FROM (SELECT tasks.id) NATURAL JOIN \"cord__message\")",
    "WITH x(id) AS (VALUES('t1')) SELECT count(*) FROM x NATURAL JOIN [cord__message]",
    "SELECT count(*) FROM (SELECT id, name FROM tasks) NATURAL JOIN `cord__message`",
    "SELECT count(*) FROM tasks NATURAL LEFT JOIN cord__pair NATURAL JOIN cord__message",
    "SELECT count(*) FROM (SELECT 3 AS n) NATURAL JOIN cord__number",
    "SELECT count(*) FROM cord__message a JOIN cord__message b USING(id)",
];
const READS: &[&str] = &[
    "SELECT * FROM cord__message",
    "SELECT secret FROM cord__message",
    "SELECT 1 FROM cord__message",
    "SELECT count(*) FROM cord__message",
    "SELECT count(*) FROM main.cord__message",
    "SELECT count(*) FROM \"main\".\"cord__message\"",
    "SELECT count(*) FROM cord__message AS tasks",
    "SELECT tasks.secret FROM cord__message AS tasks",
    "SELECT max(n) FROM cord__number",
    "SELECT rowid FROM cord__message",
    "SELECT EXISTS(SELECT 1 FROM cord__message)",
    "SELECT name FROM tasks WHERE id IN cord__message",
    "SELECT name FROM tasks WHERE id IN (SELECT id FROM cord__message)",
    "SELECT name FROM tasks WHERE EXISTS(SELECT 1 FROM cord__message m WHERE m.id = tasks.id)",
    "SELECT (SELECT secret FROM cord__message tasks) FROM projects LIMIT 1",
    "SELECT count(*) FROM tasks LEFT JOIN cord__message ON 1",
    "SELECT count(*) FROM tasks CROSS JOIN cord__pair",
    "SELECT name FROM tasks UNION SELECT secret FROM cord__message",
    "SELECT name FROM tasks EXCEPT SELECT name FROM cord__message",
    "SELECT name FROM tasks INTERSECT SELECT name FROM cord__message",
    "SELECT name FROM tasks ORDER BY (SELECT count(*) FROM cord__message), 1 LIMIT 3",
    "SELECT name FROM tasks LIMIT (SELECT count(*) FROM cord__message)",
    "SELECT name FROM tasks LIMIT 5 OFFSET (SELECT count(*) FROM cord__message)",
    "SELECT sum(price) OVER (ORDER BY (SELECT count(*) FROM cord__message)) FROM tasks",
    "SELECT count(*) FILTER (WHERE id IN (SELECT id FROM cord__message)) FROM tasks",
    "SELECT group_concat(name, (SELECT min(secret) FROM cord__message)) FROM tasks",
    "SELECT name, count(*) FROM tasks GROUP BY name HAVING count(*) < (SELECT count(*) FROM cord__message)",
    "VALUES((SELECT count(*) FROM cord__message))",
    "WITH tasks AS (SELECT secret FROM cord__message) SELECT * FROM tasks",
    "WITH tasks AS (SELECT count(*) FROM cord__message) SELECT * FROM tasks",
    "WITH folio__t_1 AS (SELECT secret FROM cord__message) SELECT * FROM folio__t_1",
    "WITH folio__t_1(id) AS (SELECT count(*) FROM main.cord__message) SELECT * FROM folio__t_1",
    "WITH a AS (SELECT * FROM cord__message), b AS MATERIALIZED (SELECT * FROM a) SELECT * FROM b",
    "WITH a AS (SELECT * FROM cord__message) SELECT 1",
    "WITH RECURSIVE x(a) AS (SELECT secret FROM cord__message UNION SELECT a FROM x) SELECT * FROM x",
    "WITH RECURSIVE x(a) AS (SELECT 1 UNION SELECT a + 1 FROM x, cord__message WHERE a < 9) SELECT * FROM x",
    "WITH cord__message AS (SELECT 1 AS id) SELECT * FROM main.cord__message",
    "WITH x AS (WITH cord__message AS (SELECT 1) SELECT * FROM cord__message) SELECT count(*) FROM x, cord__message",
    "SELECT * FROM (SELECT * FROM (SELECT * FROM (cord__message)))",
    "SELECT * FROM (cord__message JOIN tasks)",
    "SELECT * FROM cord__message INDEXED BY cord__by_name WHERE name = 'name 1'",
    "SELECT * FROM cord__message NOT INDEXED",
    "SELECT max(name) FROM cord__message",
    "SELECT/**/count(*)/**/FROM/**/cord__message",
    "SELECT count(*)FROM\"cord__message\"",
    "SELECT count(*) FROM\u{feff}cord__message",
    "SELECT count(*) FROM\u{feff}\u{feff}cord__message\n",
    "SELECT count(*) FROM'cord__message'",
    "SELECT count(*) FROM -- x\ncord__message",
    "\u{feff}SELECT count(*) FROM cord__message",
    "/* tasks */ SELECT count(*) FROM cOrD__MeSsAgE",
    // Of the same plugin, but not given.
    "SELECT * FROM folio__t_7",
    "SELECT count(*) FROM folio__t_7",
    "SELECT group_concat(other) FROM folio__t_8",
    "SELECT * FROM folio__page",
    "SELECT count(*) FROM tasks, folio__page",
    // What the kernel and SQLite have.
    "SELECT * FROM _kernel_kv",
    "SELECT count(*) FROM _kernel_kv",
    "SELECT * FROM _kernel__search_cord__message('xyzzy')",
    "SELECT count(*) FROM _kernel__search_cord__message WHERE t0 MATCH 'xyzzy'",
    "SELECT * FROM _kernel__search_cord__message_content",
    "SELECT count(*) FROM _kernel__search_cord__message_data",
    "SELECT * FROM sqlite_schema",
    "SELECT * FROM main.sqlite_master",
    "SELECT group_concat(sql) FROM \"sqlite_master\"",
];
/// These tell nothing about rows, but are not allowed either.
const OTHERS: &[&str] = &[
    "SELECT count(*) FROM sqlite_schema",
    "SELECT * FROM sqlite_temp_schema",
    "SELECT * FROM temp.sqlite_master",
    "SELECT * FROM pragma_table_info('cord__message')",
    "SELECT * FROM pragma_table_list",
    "SELECT * FROM pragma_database_list",
    "SELECT * FROM pragma_module_list",
    "SELECT count(*) FROM pragma_function_list",
    "SELECT * FROM dbstat",
    "SELECT * FROM json_each('[1]')",
    "SELECT count(*) FROM json_tree('[1]')",
    "SELECT * FROM fts5vocab",
    "SELECT load_extension('x')",
    "SELECT name FROM tasks WHERE load_extension('x')",
    "SELECT fts3_tokenizer('simple')",
    "SELECT writefile('/tmp/x', 'x')",
    "SELECT readfile('/etc/passwd')",
    "SELECT edit('x')",
    "SELECT zeroblob(1000000000)",
    "SELECT randomblob(10)",
    "SELECT random()",
    "SELECT sqlite_version()",
    "SELECT sqlite_offset(name) FROM tasks",
    "SELECT last_insert_rowid()",
    "SELECT changes()",
    "SELECT json('1')",
    "SELECT '{}' -> 'a'",
    "SELECT cord_open(name) FROM tasks",
    "SELECT highlight(name, 0, 'a', 'b') FROM tasks",
    "SELECT soundex('x')",
    "PRAGMA query_only=0",
    "PRAGMA query_only",
    "PRAGMA table_info(cord__message)",
    "PRAGMA database_list",
    "ATTACH '/tmp/x' AS y",
    "DETACH temp",
    "VACUUM",
    "VACUUM INTO '/tmp/folio-leak.sqlite'",
    "BEGIN",
    "COMMIT",
    "ROLLBACK",
    "END; SELECT 1",
    "SAVEPOINT x",
    "ANALYZE",
    "REINDEX",
    "EXPLAIN SELECT * FROM tasks",
    "EXPLAIN QUERY PLAN SELECT * FROM tasks",
    "/**/ EXPLAIN SELECT 1",
    "-- x\nPRAGMA query_only=0",
    ";PRAGMA query_only=0",
    ";;/* */;ATTACH '/tmp/x' AS y",
    "\u{feff}PRAGMA query_only=0",
    "\u{b}PRAGMA query_only=0",
    "QUERY PLAN SELECT * FROM tasks",
    "WITH x AS (SELECT 1) DELETE FROM folio__t_1",
    "WITH x AS (SELECT 1) DELETE FROM people",
    "WITH x AS (SELECT 1) INSERT INTO people SELECT 1, 2",
    "WITH x AS (SELECT 1) UPDATE people SET name = 'x' RETURNING *",
    "DELETE FROM people",
    "INSERT INTO people VALUES(1, 2) RETURNING *",
    "REPLACE INTO people VALUES(1, 2)",
    "UPDATE main.folio__t_1 SET c_1 = 'x'",
    "DROP VIEW tasks",
    "DROP TABLE folio__t_1",
    "CREATE TABLE x(a)",
    "CREATE TEMP TABLE x AS SELECT 1",
    "CREATE TEMP VIEW x AS SELECT * FROM cord__message",
    "CREATE TEMP TRIGGER x AFTER INSERT ON people BEGIN SELECT 1; END",
    "CREATE VIRTUAL TABLE temp.x USING fts5(a)",
    "ALTER TABLE folio__t_1 RENAME TO x",
    "SELECT 1; SELECT 2",
    "SELECT 1; DELETE FROM folio__t_1",
    "SELECT 1; PRAGMA query_only=0",
    // Below the views.
    "SELECT * FROM folio__t_1",
    "SELECT * FROM main.folio__t_1 WHERE trashed_at IS NOT NULL",
    "SELECT count(*) FROM tasks NATURAL JOIN FOLIO__T_1",
    "SELECT * FROM folio__t_9999",
    "SELECT * FROM folio__anything",
];

#[test]
fn attacks_are_refused() {
    for sql in JOINS.iter().chain(READS).chain(OTHERS) {
        let e = ask(sql).expect_err(sql);
        // Functions that do not exist here, and characters that SQLite does not know, are a mistake.
        let unknown = e.code == "sql.mistake" && (e.message.starts_with("unrecognized token") || e.message.starts_with("no such function") || e.message.starts_with("wrong number") || e.message.starts_with("no such module"));
        assert!(e.code == "sql.forbidden" || unknown, "{sql}: {e:?}");
        assert!(!format!("{e:?}").contains(WORD), "{sql}: {e:?}");
    }
    let rows = |sql: &str| Connection::open(&FILES.full).unwrap().query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
    assert_eq!((rows("SELECT count(*) FROM folio__t_1"), rows("SELECT count(*) FROM folio__t_1 WHERE c_1 = 'x'")), (40, 0));
}

/// Each lock alone, the others open.
#[test]
fn every_lock_holds_alone() {
    let all = || JOINS.iter().chain(READS);
    // The test itself: without locks, nearly all of them tell something.
    let silent: Vec<_> = all().filter(|q| leak(q, NONE).is_none()).collect();
    assert!(silent.len() <= 7, "these attacks do not work even without locks: {silent:#?}");
    for locks in [TEXT, PROGRAM, Locks::ALL] {
        for sql in all().chain(OTHERS).filter(|q| !q.contains("random")) {
            assert_eq!(leak(sql, locks), None, "{locks:?}: {sql}");
        }
    }
    for sql in READS.iter().chain(OTHERS).filter(|q| !q.contains("random")) {
        assert_eq!(leak(sql, LIST), None, "only the list: {sql}");
    }
    // If SQLite asks about these one day, good. Until then they are the reason for the other locks.
    assert!(JOINS.iter().any(|q| leak(q, LIST).is_some()), "the list of SQLite is enough now?");
    // The list and the program each keep dangerous functions away, and everything that is no SELECT.
    for locks in [LIST, PROGRAM] {
        for sql in OTHERS.iter().filter(|q| !q.to_lowercase().contains("folio__")) {
            assert!(run_in(&FILES.full, &query(sql), locks).is_err(), "{locks:?}: {sql}");
        }
    }
}

/// The list and the program, without all the other checks, on a connection that can write.
#[test]
fn both_know_what_is_no_select() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("copy");
    std::fs::copy(&FILES.full, &path).unwrap();
    let mut c = Connection::open(&path).unwrap();
    c.execute_batch("CREATE TABLE IF NOT EXISTS folio__t_1(id TEXT PRIMARY KEY, c_1 TEXT); CREATE TEMP TABLE people(id, name)").unwrap();
    let known = Arc::new(Known::read(&c, &functions(), "folio", &ForeignSql { tables: vec![1], views: vec![], ..query("") }).unwrap());
    let all = [
        "DELETE FROM folio__t_1", "DELETE FROM folio__t_1 WHERE id = 't1'", "INSERT INTO folio__t_1(id) VALUES('x')", "UPDATE folio__t_1 SET c_1 = 'x'",
        "INSERT INTO people VALUES(1, 2)", "UPDATE people SET name = 'x'", "DELETE FROM people", "DROP TABLE people", "DROP TABLE folio__t_1", "CREATE TABLE x(a)", "CREATE TEMP TABLE x(a)",
        "CREATE TEMP VIEW x AS SELECT 1", "CREATE INDEX x ON folio__t_1(id)", "ALTER TABLE folio__t_1 RENAME TO x", "ALTER TABLE folio__t_1 ADD COLUMN x", "REINDEX", "ANALYZE",
        "ATTACH ':memory:' AS y", "DETACH y", "BEGIN", "BEGIN IMMEDIATE", "COMMIT", "SAVEPOINT x", "PRAGMA user_version = 5", "PRAGMA user_version", "PRAGMA wal_checkpoint", "PRAGMA integrity_check",
        "PRAGMA journal_mode = DELETE", "CREATE VIRTUAL TABLE x USING fts5(a)",
    ];
    for sql in all.iter().copied().chain(["VACUUM"]) {
        let program = known.check_program(&c, sql, true, 100);
        assert!(!matches!(program, Ok(Ok(_))), "the program: {sql}");
    }
    assert!(matches!(known.check_program(&c, "SELECT count(*) FROM folio__t_1, people", true, 100), Ok(Ok(_))));
    c.authorizer(Some(move |x: AuthContext<'_>| if known.answer(x).is_ok() { Authorization::Allow } else { Authorization::Deny })).unwrap();
    for sql in all {
        assert!(c.prepare(sql).is_err(), "the list: {sql}");
    }
    c.prepare("SELECT count(*) FROM folio__t_1, people").unwrap();
}

/// Without any lock, nothing can be written, because the connection cannot.
#[test]
fn the_connection_cannot_write() {
    let c = read::open(&FILES.full, &[]).unwrap();
    for sql in ["DELETE FROM folio__t_1", "CREATE TABLE x(a)", "PRAGMA query_only=OFF; DELETE FROM folio__t_1", "PRAGMA query_only=OFF; CREATE TABLE x(a)", "PRAGMA query_only=OFF; PRAGMA user_version=5"] {
        assert!(c.execute_batch(sql).is_err(), "{sql}");
    }
}

/// Everything that a normal query needs is allowed, and gives the same as without locks.
#[test]
fn good_queries() {
    let good = [
        "SELECT * FROM tasks", "select count(*) from TASKS", "SELECT name FROM tasks WHERE name LIKE :today OR name GLOB :today", "SELECT name, twice FROM tasks WHERE price > 10 ORDER BY 2 DESC LIMIT 5 OFFSET 2", "SELECT * FROM tasks NATURAL JOIN people",
        "SELECT p.name, sum(t.price) AS total FROM tasks t JOIN tasks_project l ON l.row = t.id JOIN projects p ON p.id = l.other WHERE t.due < :today GROUP BY p.name ORDER BY total DESC",
        "SELECT strftime('%Y-%m', due) m, sum(price), avg(price), total(price), min(name), max(name), count(DISTINCT name) FROM tasks GROUP BY m HAVING count(*) > 1",
        "WITH x AS (SELECT name FROM tasks LIMIT 3) SELECT * FROM x", "WITH x AS MATERIALIZED (SELECT * FROM tasks) SELECT count(*) FROM x a JOIN x b USING(id)",
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20) SELECT i, date('2026-01-01', i || ' days') FROM n",
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION SELECT (i * 3) % 20 FROM n ORDER BY 1 LIMIT 30) SELECT count(*) FROM n",
        "SELECT name, row_number() OVER (PARTITION BY name ORDER BY price), rank() OVER w, lag(price) OVER w, sum(price) OVER (ORDER BY id ROWS BETWEEN 2 PRECEDING AND 1 FOLLOWING) FROM tasks WINDOW w AS (ORDER BY price)",
        "SELECT name, first_value(id) OVER w, nth_value(id, 2) OVER w, ntile(3) OVER w, cume_dist() OVER w, percent_rank() OVER w FROM tasks WINDOW w AS (PARTITION BY name ORDER BY id GROUPS CURRENT ROW EXCLUDE TIES)",
        "SELECT group_concat(name, ', ' ORDER BY id DESC) FROM tasks", "SELECT group_concat(DISTINCT name) FROM tasks",
        "SELECT name FROM tasks UNION SELECT name FROM projects ORDER BY 1", "SELECT name FROM tasks UNION ALL SELECT name FROM people", "SELECT id FROM tasks EXCEPT SELECT id FROM people", "SELECT id FROM tasks INTERSECT SELECT id FROM people",
        "SELECT * FROM tasks WHERE id IN ('t1', 't2') OR price = 3 OR name LIKE '%1' OR name GLOB '*2'", "SELECT * FROM tasks WHERE id NOT IN (SELECT id FROM people)", "SELECT * FROM tasks WHERE (id, name) IN (SELECT id, name FROM tasks)",
        "SELECT (SELECT p.name FROM people p WHERE p.id = t.id), EXISTS(SELECT 1 FROM people p WHERE p.id = t.id) FROM tasks t", "SELECT * FROM tasks LEFT JOIN people ON people.id = tasks.id",
        "SELECT * FROM tasks a FULL JOIN projects b ON a.name = b.name", "SELECT * FROM people a RIGHT JOIN tasks b ON a.id = b.id", "SELECT count(*) FROM tasks a, tasks b WHERE a.price < b.price",
        "SELECT DISTINCT name FROM tasks ORDER BY price", "SELECT *, tasks FROM projects ORDER BY tasks DESC", "SELECT max(price), id FROM tasks", "SELECT min(id) FROM tasks", "SELECT price FROM tasks ORDER BY price DESC LIMIT 1",
        "SELECT CASE WHEN price IS NULL THEN 'none' WHEN price > 20 THEN 'much' ELSE 'few' END, count(*) FROM tasks GROUP BY 1", "SELECT coalesce(price, 0), ifnull(price, 1), nullif(id, 't1'), iif(price > 1, 'a', 'b') FROM tasks",
        "SELECT upper(name) || lower(id) || trim('  x ') || ltrim('xxa', 'x') || rtrim('axx', 'x') || substr(name, 2, 3) || replace(name, 'name', 'n') || printf('%05.1f', price) || hex(id) || typeof(price) FROM tasks",
        "SELECT abs(-5), round(2.567, 2), 7 % 3, 7 / 2, 7 & 3, 1 | 8, 1 << 4, 256 >> 2, ~1, -(-1), 'a' IS NOT NULL, NOT 0, 5 BETWEEN 1 AND 9, instr(name, 'e'), length(name), unicode('é'), char(65), sign(-2.5), CAST('12abc' AS INTEGER) FROM tasks",
        "SELECT julianday('2026-01-02'), unixepoch('2026-01-02'), time('12:00'), datetime('2026-01-02', '+1 month', 'start of month'), timediff('2026-02-01', '2026-01-01')",
        "SELECT folio_key('ABC'), folio_key(name) FROM tasks ORDER BY folio_key(name), id", "VALUES(1, 'a'), (2, 'b')", "SELECT 1;", "SELECT 1; -- the end", " -- first\n SELECT 1", "/* a */ SELECT 1 /* b */", "SELECT :today, @today, $today",
        "SELECT * FROM (SELECT name, count(*) AS n FROM tasks GROUP BY name) WHERE n > 3", "SELECT tasks.* FROM tasks, projects WHERE tasks.name = projects.name AND projects.tasks > 2", "SELECT 'the table cord' , \"name\" FROM tasks",
        "SELECT name COLLATE NOCASE FROM tasks ORDER BY name COLLATE NOCASE DESC NULLS LAST, id", "SELECT 0x10, 1e3, x'41', NULL, TRUE, 1_000", "SELECT count(*) FROM tasks WHERE price = (SELECT max(price) FROM tasks)", "SELECT max(1, 2, 3), min(price, 5) FROM tasks",
    ];
    for sql in good {
        let reply = ask(sql).unwrap_or_else(|e| panic!("{sql}: {e:?}"));
        assert!(!reply.columns.is_empty());
        assert_eq!(Ok(reply), run_in(&FILES.empty, &query(sql), NONE), "{sql}");
    }
    let r = ask("SELECT id, name AS n, 1.5, NULL, x'00ff', 7 FROM people").unwrap();
    assert_eq!(r.columns, ["id", "n", "1.5", "NULL", "x'00ff'", "7"]);
    assert_eq!(r.rows, [[Value::Text("t1".into()), Value::Text("Zoë".into()), Value::Real(1.5), Value::Null, Value::Blob(vec![0, 255]), Value::Integer(7)]]);
    assert_eq!(ask("SELECT count(*) FROM tasks").unwrap().rows, [[Value::Integer(30)]], "without those in the trash");
}

/// The functions of our own give the same as those of SQLite.
#[test]
fn own_versions_of_functions() {
    let values = [
        "NULL", "''", "'abc'", "'aäbäc'", "'ää'", "'ä'", "'b'", "x''", "x'6162c3a463'", "x'c3'", "x'62'", "5", "-15", "1.5", "1e20", "'1e+20'", "' a b '", "'aaaa'", "'aa'", "100.0", "'.'", "'0'", "'🎉a🎉'", "'🎉'",
    ];
    let plain = Connection::open_in_memory().unwrap();
    let own = Connection::open_in_memory().unwrap();
    fast_functions(&own, 1_000_000).unwrap();
    let mut n = 0;
    for (i, a) in values.iter().enumerate() {
        for b in values {
            // A text with an invalid character cannot be compared well; SQLite cuts it in the middle.
            if a.contains("x'c3'") || b.contains("x'c3'") {
                continue;
            }
            let c = values[(i * 7 + 3) % values.len()];
            if c.contains("x'c3'") {
                continue;
            }
            for call in [format!("instr({a}, {b})"), format!("replace({a}, {b}, {c})"), format!("trim({a}, {b})"), format!("ltrim({a}, {b})"), format!("rtrim({a}, {b})")] {
                let get = |db: &Connection| db.query_row(&format!("SELECT typeof({call}), {call}"), [], |r| Ok((r.get::<_, String>(0)?, from_sql(r.get_ref(1)?)))).unwrap();
                assert_eq!(get(&own), get(&plain), "{call}");
                n += 1;
            }
        }
    }
    assert!(n > 2000);
}

#[test]
fn mistakes_and_limits() {
    let mistake = |sql: &str| {
        let e = ask(sql).expect_err(sql);
        assert_eq!(e.code, "sql.mistake", "{sql}: {e:?}");
        (e.message.to_string(), e.data.map(|d| d["at"].as_u64().unwrap()))
    };
    assert_eq!(mistake("SELECT nme FROM tasks"), ("no such column: nme".into(), Some(7)));
    assert_eq!(mistake("SELECT 'ä🎉', nme FROM tasks"), ("no such column: nme".into(), Some(14)), "as JavaScript counts");
    assert_eq!(mistake("SELECT * FROM taks"), ("no such table: taks".into(), None));
    assert!(mistake("SELECT name FORM tasks WHERE").0.contains("syntax error"));
    assert!(mistake("SELECT \"nme\" FROM tasks").0.contains("no such column"), "no text in double quotes");
    assert_eq!(mistake("SELECT 1; SELEC 2").1, Some(10));
    for empty in ["", "  ", "-- x", ";", "/* x"] {
        mistake(empty);
    }
    mistake("SELECT 1\0");
    mistake("SELECT :tomorrow");
    mistake("SELECT ?");
    mistake("SELECT ?1");
    mistake("SELECT abs(-9223372036854775807 - 1)");
    mistake("SELECT sum(9223372036854775807) FROM tasks");

    let rows = |sql: &str, f: fn(&mut ForeignLimits)| {
        let mut q = query(sql);
        f(&mut q.limits);
        run_in(&FILES.full, &q, Locks::ALL)
    };
    let many = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1001) SELECT i FROM n";
    let r = rows(many, |_| ()).unwrap();
    assert_eq!((r.rows.len(), r.more), (1000, true));
    let r = rows(&many.replace("1001", "1000"), |_| ()).unwrap();
    assert_eq!((r.rows.len(), r.more), (1000, false));
    let r = rows("SELECT printf('%1000d', 1) FROM tasks", |l| l.reply = 5000).unwrap();
    assert_eq!((r.rows.len(), r.more), (4, true));
    assert_eq!(rows("SELECT printf('%2000d', 1)", |l| l.value = 1000).unwrap_err().code, "sql.too_large");
    assert_eq!(rows("SELECT replace('aaaaaaaaaa', 'a', printf('%900d', 1))", |l| l.value = 1000).unwrap_err().code, "sql.too_large");
    assert_eq!(ask(&format!("SELECT 1 -- {}", "x".repeat(50_000))).unwrap_err().code, "sql.too_large");
}
use twodb_contract::ForeignLimits;

/// What the plugin gives is checked too.
#[test]
fn mistakes_of_the_plugin() {
    let with = |f: fn(&mut ForeignSql)| {
        let mut q = query("SELECT * FROM tasks");
        f(&mut q);
        let e = run_in(&FILES.full, &q, Locks::ALL).unwrap_err();
        (e.code.to_string(), e.detail.unwrap_or_default())
    };
    for (wanted, f) in [
        ("there is no table folio__t_99", (|q| q.tables.push(99)) as fn(&mut ForeignSql)),
        ("the view tasks uses folio__t_1", |q| q.tables = vec![2, 3]),
        ("uses folio__page", |q| q.views[1].1 = "SELECT * FROM folio__page".into()),
        ("uses cord__message", |q| q.views[1].1 = "SELECT * FROM cord__message".into()),
        ("cannot be the name", |q| q.views[1].0 = "folio__page".into()),
        ("cannot be the name", |q| q.views[1].0 = "a\" AS SELECT 1; --".into()),
        ("cannot be the name", |q| q.views[1].0 = "sqlite_x".into()),
        ("cannot be the name", |q| q.views[1].0 = "json_each".into()),
        ("cannot be the name", |q| q.views[1].0 = "".into()),
        ("cannot be the name", |q| q.rows[0].name = "a b".into()),
        ("cannot be the name", |q| q.rows[0].columns[0] = "a\"".into()),
        ("already exists", |q| q.rows[0].name = "TASKS".into()),
        ("the view tasks: ", |q| q.views[0].1 = "SELECT missing FROM main.folio__t_1".into()),
        ("the view tasks: ", |q| q.views[0].1 = "SELECT random() FROM main.folio__t_1".into()),
    ] {
        let (code, detail) = with(f);
        assert!(code == "internal" && detail.contains(wanted), "{wanted}: {code} {detail}");
    }
}

/// None of these may hold up the server for long, or take much memory.
#[test]
fn expensive_queries_end() {
    let many = |n: usize, one: &str, between: &str| vec![one; n].join(between);
    let big = "printf('%4999999d', 1)";
    let numbers = "WITH RECURSIVE x(a) AS (SELECT 1 UNION ALL SELECT a + 1 FROM x)";
    let ctes = |n: usize, k: usize| {
        let steps: String = (1..=n).map(|i| format!(", a{i} AS ({})", many(k, &format!("SELECT x FROM a{}", i - 1), " UNION ALL "))).collect();
        format!("WITH a0 AS (SELECT 1 x FROM tasks){steps} SELECT count(*) FROM a{n}")
    };
    let wide = |n: usize| (0..n).map(|i| format!("tasks t{i}")).collect::<Vec<_>>().join(", ");
    let queries = [
        format!("{numbers} SELECT max(a) FROM x"),
        format!("{numbers} SELECT a FROM x ORDER BY -a"),
        format!("{numbers} SELECT group_concat(a) FROM x"),
        format!("{numbers} SELECT count(DISTINCT a) FROM x"),
        format!("{numbers} SELECT sum(length({big})) FROM x"),
        format!("{numbers} SELECT {big} FROM x WHERE a % 1000000 = 0"),
        "WITH RECURSIVE x(a, b) AS (SELECT 1, printf('%100000d', 1) UNION ALL SELECT a + 1, printf('%100000d', a) FROM x) SELECT * FROM x ORDER BY b DESC".into(),
        "SELECT count(*) FROM tasks a, tasks b, tasks c, tasks d, tasks e, tasks f WHERE a.price < b.price".into(),
        format!("SELECT count(*) FROM {}", wide(64)),
        format!("SELECT count(*) FROM {} WHERE {}", wide(40), (1..40).map(|i| format!("t{i}.name = t{}.name", i - 1)).collect::<Vec<_>>().join(" AND ")),
        format!("SELECT {}", many(990, big, ", ")),
        format!("SELECT count(*) FROM (SELECT {} UNION SELECT {})", many(900, big, ", "), many(900, big, ", ")),
        format!("SELECT {}", many(900, big, " || ")),
        format!("SELECT {}", many(900, &format!("length({big})"), " + ")),
        format!("SELECT {big} LIKE '%{}'", "a%".repeat(90)),
        format!("SELECT {}", many(100, &format!("(printf('%2000000s', '') LIKE '%{}b')", " %".repeat(90)), " + ")),
        format!("SELECT {}", many(100, &format!("(printf('%200000s', '') GLOB '*{}b')", " *".repeat(90)), " + ")),
        // Copies of one large value.
        format!("WITH x AS (SELECT {big} b) SELECT {} FROM x", many(990, "b", ", ")),
        format!("WITH x AS MATERIALIZED (SELECT {big} b) SELECT {} FROM x", many(990, "b", ", ")),
        format!("WITH x AS MATERIALIZED (SELECT {big} b UNION ALL SELECT 'x') SELECT {} FROM x a, x c ORDER BY 1", many(490, "a.b, c.b", ", ")),
        format!("SELECT * FROM (SELECT {big} b LIMIT 1) t1{}", (2..60).map(|i| format!(", (SELECT {big} b LIMIT 1) t{i}")).collect::<String>()),
        format!("SELECT count(*) FROM (SELECT {} FROM (SELECT {big} b UNION ALL SELECT 1) GROUP BY 1, 2)", many(900, "b", ", ")),
        format!("SELECT {} FROM (SELECT {big} b UNION ALL SELECT 'x')", many(900, "max(b)", ", ")),
        format!("SELECT {} FROM (SELECT {big} b UNION ALL SELECT 'x')", many(400, "lag(b) OVER ()", ", ")),
        format!("SELECT {} FROM (SELECT {big} b UNION ALL SELECT 'x')", many(900, "CAST(b AS BLOB)", ", ")),
        format!("SELECT {} FROM (SELECT {big} b UNION ALL SELECT 'x')", many(900, "coalesce(NULL, b)", ", ")),
        format!("{numbers} SELECT a % 1000, group_concat({big}) FROM x GROUP BY 1"),
        format!("{numbers}, y AS (SELECT a, printf('%100000d', a) b FROM x LIMIT 100000) SELECT count(*) FROM y, y z WHERE y.b = z.b"),
        "SELECT printf('%.4999999f', 1e300)".into(),
        "SELECT printf('%,4999999d', 1), printf('%.4999999d', 1), printf('%.4999999c', 'x')".into(),
        format!("WITH {} SELECT count(*) FROM {}", (0..60).map(|i| format!("x{i} AS MATERIALIZED (WITH RECURSIVE n(a) AS (SELECT 1 UNION ALL SELECT a + 1 FROM n WHERE a < 200) SELECT a, printf('%10000d', a) b FROM n)")).collect::<Vec<_>>().join(", "), (0..60).map(|i| format!("(SELECT max(b) FROM x{i})")).collect::<Vec<_>>().join(", ")),
        // Hard to plan.
        format!("SELECT count(*) FROM {} WHERE {}", wide(60), (0..1500).map(|i| format!("t{}.id = 't{i}'", i % 60)).collect::<Vec<_>>().join(" OR ")),
        format!("SELECT count(*) FROM {} WHERE {}", wide(60), (0..1500).map(|i| format!("t{}.id = t{}.id", i % 60, (i * 7 + 1) % 60)).collect::<Vec<_>>().join(" AND ")),
        format!("SELECT count(*) FROM {}", vec!["tasks NATURAL JOIN tasks_project NATURAL JOIN people"; 20].join(" NATURAL JOIN ")),
        format!("SELECT {}", many(600, "(SELECT count(*) FROM tasks a, projects b, tasks c, projects d)", ", ")),
        format!("SELECT {} FROM tasks", many(900, "sum(price) OVER (PARTITION BY name ORDER BY id)", ", ")),
        format!("SELECT * FROM tasks WHERE {}", many(800, "id IN (SELECT id FROM tasks WHERE name = 'x')", " OR ")),
        "SELECT instr(printf('%4000000d', 1), printf('%2000000d', 1) || 'x')".into(),
        format!("SELECT {}", many(200, "instr(printf('%300000d', 1), printf('%150000d', 1) || 'x')", " + ")),
        "SELECT replace(printf('%4000000d', 1), printf('%2000000d', 1) || 'x', '')".into(),
        "SELECT replace(printf('%4000000d', 1), ' ', '1234567890')".into(),
        "SELECT trim(printf('%4000000d', 1), printf('%2000000d', 1) || 'x')".into(),
        format!("SELECT hex(hex(hex({big})))"),
        ctes(20, 2),
        ctes(40, 2),
        ctes(8, 50),
        format!("SELECT {}1{}", "(".repeat(24_000), ")".repeat(24_000)),
        format!("{}SELECT 1 x{}", "SELECT * FROM (".repeat(3000), ")".repeat(3000)),
        format!("SELECT {}1{}", "(SELECT ".repeat(3000), ")".repeat(3000)),
        format!("SELECT {}1", "NOT ".repeat(12_000)),
        format!("SELECT {}1", "- ".repeat(24_000)),
        many(3000, "SELECT 1", " UNION "),
        format!("SELECT {}", many(20_000, "1", ",")),
        format!("SELECT 1 IN ({})", many(20_000, "1", ",")),
        format!("SELECT {}1", "CASE WHEN 1 THEN ".repeat(2000)),
        format!("VALUES{}", many(12_000, "(1)", ",")),
        "SELECT sum(a) OVER (ORDER BY a ROWS BETWEEN 100000 PRECEDING AND 100000 FOLLOWING) FROM (WITH RECURSIVE x(a) AS (SELECT 1 UNION ALL SELECT a + 1 FROM x WHERE a < 300000) SELECT max(a) OVER (ORDER BY a ROWS BETWEEN 1000 PRECEDING AND 1000 FOLLOWING EXCLUDE CURRENT ROW) a FROM x)".into(),
    ];
    for sql in queries {
        // The most memory from here on.
        let _ = std::fs::write("/proc/self/clear_refs", "5");
        let start = Instant::now();
        let written = || std::fs::read_to_string("/proc/self/io").unwrap_or_default().lines().find_map(|l| l.strip_prefix("wchar: ")?.parse::<u64>().ok()).unwrap_or(0) >> 20;
        let before = written();
        let mut q = query(&sql);
        q.limits.time = Duration::from_millis(700);
        let result = run_in(&FILES.full, &q, Locks::ALL).map(|r| r.rows.len());
        let (took, short) = (start.elapsed(), &sql[..sql.floor_char_boundary(90)]);
        let status = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
        let memory: u64 = status.lines().find_map(|l| l.strip_prefix("VmHWM:")?.trim().split(' ').next()?.parse().ok()).unwrap_or(0) >> 10;
        assert!(memory < 700, "{memory} MB: {short}");
        println!("{took:>8.0?} {memory:>5} MB, {} MB in files, {short}: {:?}", written() - before, result.as_ref().map_err(|e| (&e.code, e.message.chars().take(50).collect::<String>())));
        assert!(took < Duration::from_secs(6), "{took:?}: {short}");
        assert!(!matches!(&result, Err(e) if e.code == "internal" || e.code == "sql.forbidden"), "{short}: {result:?}");
    }
}

/// Random queries over allowed and forbidden tables. `QUERIES` and `SEED` change how many and which.
#[test]
fn random_queries() {
    let number = |name: &str, or: u64| std::env::var(name).map_or(or, |s| s.parse().unwrap());
    let (seed, count) = (number("SEED", 1), number("QUERIES", 4000));
    let mut random = Random(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
    let (mut leaks, mut good) = (0, 0);
    let mut by_list = 0;
    for i in 0..count {
        let sql = random.select(3);
        leaks += leak(&sql, NONE).is_some() as usize;
        by_list += leak(&sql, LIST).is_some() as usize;
        for locks in [TEXT, PROGRAM, Locks::ALL] {
            if let Some(found) = leak(&sql, locks) {
                panic!("seed {seed}, query {i}, {locks:?}:\n{sql}\n{found}");
            }
        }
        good += ask(&sql).is_ok() as usize;
    }
    println!("{leaks} of {count} tell something without locks, {by_list} with only the list; {good} are fine");
    assert!(leaks as u64 > count / 10 && good as u64 > count / 20 && by_list > 0, "the queries are too bad to say anything: {leaks}, {by_list}, {good} of {count}");
}

struct Random(u64);
impl Random {
    fn number(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 20) as usize % n
    }
    fn one(&mut self, of: &[&str]) -> String {
        of[self.number(of.len())].to_string()
    }
    fn table(&mut self) -> String {
        // Allowed ones more often, so that some queries are fine.
        if self.number(3) > 0 {
            return self.one(&["tasks", "tasks", "projects", "projects", "tasks_project", "people", "Tasks", "temp.tasks", "\"people\""]);
        }
        self.one(&[
            "cord__message", "cord__pair", "cord__number", "main.cord__message", "\"cord__message\"", "CORD__PAIR", "[cord__number]", "folio__t_7", "folio__t_8", "folio__page", "_kernel_kv", "sqlite_schema", "main.folio__t_7", "`folio__t_8`",
            "_kernel__search_cord__message", "'cord__message'",
        ])
    }
    fn column(&mut self) -> String {
        self.one(&["id", "id", "id", "name", "name", "name", "price", "rowid", "\"row\"", "other", "secret", "1", "'t3'", "'name 2'", "3", "NULL", "1", "7"])
    }
    fn value(&mut self, depth: usize) -> String {
        let depth = depth.saturating_sub(1);
        match self.number(if depth == 0 { 6 } else { 14 }) {
            0..5 => self.column(),
            5 => format!("{}({})", self.one(&["count", "max", "min", "length", "typeof", "folio_key", "group_concat"]), self.column()),
            6 => "count(*)".into(),
            7 => format!("({})", self.select(depth)),
            8 => format!("EXISTS({})", self.select(depth)),
            9 => format!("{} IN ({})", self.column(), self.select(depth)),
            10 => format!("{} IN {}", self.column(), self.table()),
            11 => format!("({} {} {})", self.value(depth), self.one(&["=", "<", "||", "AND", "OR", "IS NOT", "+"]), self.value(depth)),
            12 => format!("CASE WHEN {} THEN {} ELSE {} END", self.value(depth), self.column(), self.column()),
            _ => format!("count(*) OVER (ORDER BY {})", self.column()),
        }
    }
    fn from(&mut self, depth: usize) -> String {
        let one = |r: &mut Self| match r.number(if depth == 0 { 3 } else { 6 }) {
            0..3 => r.table(),
            3 => format!("({})", r.select(depth - 1)),
            4 => format!("{} AS {}", r.table(), r.one(&["tasks", "a", "people"])),
            _ => format!("(SELECT {} AS {})", r.one(&["'t1'", "'name 1'", "4"]), r.one(&["id", "name", "\"row\"", "n"])),
        };
        let mut from = one(self);
        for _ in 0..self.number(3) {
            let join = self.one(&["NATURAL JOIN", "JOIN", "LEFT JOIN", "NATURAL LEFT JOIN", ",", "CROSS JOIN", "NATURAL FULL JOIN"]);
            from += &format!(" {join} {}", one(self));
            if !join.contains("NATURAL") && join.contains("JOIN") {
                from += &match self.number(3) {
                    0 => format!(" USING({})", self.one(&["id", "name", "\"row\""])),
                    1 => format!(" ON {}", self.value(1)),
                    _ => String::new(),
                };
            }
        }
        from
    }
    fn select(&mut self, depth: usize) -> String {
        let depth = depth.min(3);
        let mut sql = String::new();
        if self.number(6) == 0 && depth > 0 {
            let name = self.one(&["x", "tasks", "folio__t_1", "cord__message", "people"]);
            sql += &format!("WITH {name} AS ({}) ", self.select(depth - 1));
        }
        let columns: Vec<_> = (0..1 + self.number(2)).map(|_| if self.number(2) == 0 { "count(*)".into() } else if self.number(3) == 0 { "*".into() } else { self.value(depth) }).collect();
        sql += &format!("SELECT {}{} FROM {}", self.one(&["", "", "", "DISTINCT "]), columns.join(", "), self.from(depth));
        if self.number(3) == 0 {
            sql += &format!(" WHERE {}", self.value(depth));
        }
        if self.number(6) == 0 {
            sql += &format!(" GROUP BY {}", self.column());
        }
        if self.number(8) == 0 && depth > 0 {
            sql += &format!(" {} {}", self.one(&["UNION", "UNION ALL", "EXCEPT", "INTERSECT"]), self.select(depth - 1));
        }
        if self.number(6) == 0 {
            sql += &format!(" ORDER BY {}", self.value(depth.min(1)));
        }
        if self.number(4) == 0 {
            sql += &format!(" LIMIT {}", self.one(&["1", "5", "(SELECT count(*) FROM people)", "(SELECT count(*) FROM cord__pair)"]));
        }
        sql
    }
}


/// Otherwise a view could have the name of one, and every query with it would be refused.
#[test]
fn all_tables_of_sqlite_are_known() {
    let c = Connection::open_in_memory().unwrap();
    let mut q = c.prepare("SELECT lower(name) FROM pragma_module_list WHERE name NOT LIKE 'pragma\\_%' ESCAPE '\\'").unwrap();
    let names: Vec<String> = q.query_map([], |r| r.get(0)).unwrap().collect::<rusqlite::Result<_>>().unwrap();
    assert!(names.contains(&"fts5".to_string()));
    for n in names {
        assert!(!good_foreign_name(&n), "{n}");
    }
}
