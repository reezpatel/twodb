//! Runs one `SELECT` that a user wrote, over a file that also has private data of other plugins.
//!
//! Three locks keep it away from other tables. Each looks at something else, and none trusts the others:
//!
//! 1. **The text:** a table can only be used if its name is in the query. So nobody can name one below the views either.
//! 2. **The list:** SQLite asks for each table and function whether it is allowed. It does not ask about tables of which only
//!    columns are used that join (`NATURAL JOIN`, `USING`), so this one alone is not enough.
//! 3. **The program:** what SQLite made of the query may only open pages of allowed tables, and only do what is known here.
//!
//! Nothing can be changed, because the connection was opened for reading, `query_only` is on, and 2 and 3 refuse it as well.
use crate::{read, sql::{PURE, from_sql, to_sql}};
use rusqlite::{
    Connection, ErrorCode, Statement, StatementStatus,
    config::DbConfig,
    functions::Context,
    hooks::{AuthAction, AuthContext, Authorization},
    limits::Limit,
    params_from_iter, types,
};
use serde_json::json;
use std::{
    cell::OnceCell,
    collections::HashSet,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use twodb_contract::{Error, ForeignReply, ForeignSql, Result, SqlFunction, Value, SQLITE_TABLES, good_foreign_name, runtime_table, sql_words};

/// All that a query may call, besides the functions of the plugin. None reads a table or a file, or gives very much for little,
/// except in one value, which has a limit.
const FUNCTIONS: &[&str] = &[
    "abs", "avg", "char", "coalesce", "concat", "concat_ws", "count", "cume_dist", "current_date", "current_time", "current_timestamp", "date", "datetime", "dense_rank", "first_value",
    "format", "glob", "group_concat", "hex", "if", "ifnull", "iif", "instr", "julianday", "lag", "last_value", "lead", "length", "like", "lower", "ltrim", "max", "min", "nth_value", "ntile",
    "nullif", "octet_length", "percent_rank", "printf", "rank", "replace", "round", "row_number", "rtrim", "sign", "strftime", "string_agg", "substr", "substring", "sum", "time",
    "timediff", "total", "trim", "typeof", "unicode", "unixepoch", "upper",
];

/// All that a program may do. Everything else is refused, also what a later version of SQLite may add. Those that write only
/// reach tables that SQLite makes for itself while it calculates, because a table of a file must be opened with `OpenWrite` for that.
const STEPS: &[&str] = &[
    "Add", "AddImm", "Affinity", "AggFinal", "AggInverse", "AggStep", "AggStep1", "AggValue", "And", "BeginSubrtn", "BitAnd", "BitNot", "BitOr", "Blob", "Cast", "Close", "ClrSubtype",
    "CollSeq", "Column", "ColumnsUsed", "Compare", "Concat", "Copy", "Count", "CursorHint", "DecrJumpZero", "DeferredSeek", "Delete", "Divide", "ElseEq", "EndCoroutine", "Eq", "Explain",
    "Filter", "FilterAdd", "FinishSeek", "Found", "Function", "Ge", "GetSubtype", "Gosub", "Goto", "Gt", "Halt", "HaltIfNull", "IdxGE", "IdxGT", "IdxInsert", "IdxLE", "IdxLT", "IdxRowid",
    "If", "IfEmpty", "IfNoHope", "IfNot", "IfNotOpen", "IfNotZero", "IfNullRow", "IfPos", "IfSizeBetween", "Init", "InitCoroutine", "Insert", "Int64", "IntCopy", "Integer", "IsNull",
    "IsTrue", "IsType", "Jump", "Last", "Le", "Lt", "MakeRecord", "MemMax", "Move", "Multiply", "MustBeInt", "Ne", "NewRowid", "Next", "NoConflict", "Noop", "Not", "NotExists", "NotFound",
    "NotNull", "Null", "NullRow", "OffsetLimit", "Once", "OpenAutoindex", "OpenDup", "OpenEphemeral", "OpenPseudo", "OpenRead", "Or", "Permutation", "Prev", "PureFunc", "Real", "RealAffinity",
    "ReleaseReg", "Remainder", "ReopenIdx", "ResetSorter", "ResultRow", "Return", "Rewind", "RowData", "Rowid", "RowSetAdd", "RowSetRead", "RowSetTest", "SCopy", "SeekEnd", "SeekGE",
    "SeekGT", "SeekHit", "SeekLE", "SeekLT", "SeekRowid", "SeekScan", "Sequence", "SequenceTest", "SetSubtype", "ShiftLeft", "ShiftRight", "SoftNull", "Sort", "SorterCompare",
    "SorterData", "SorterInsert", "SorterNext", "SorterOpen", "SorterSort", "Stale", "String", "String8", "Subtract", "TableLock", "Trace", "Transaction", "Variable", "Yield", "ZeroOrNull",
];

/// SQLite only looks at the clock between two steps that jump. So what one row needs must be limited too: each step can make a
/// value, and all of them are kept until the row is done. In bytes.
const ROW: usize = 64 << 20;
/// The same for what is only read or copied. More, because it is rarely long, and many columns are common.
const COPIES: usize = 128 << 20;
/// Tables that SQLite makes while it calculates, e.g. to sort. Each keeps up to 4 MB in memory before it uses a file.
const HELPERS: usize = 64;
/// `LIKE` compares the pattern at each place of the text.
const LONGEST_PATTERN: usize = 200;
/// Characters compared by all `LIKE` of one row. About two seconds.
const COMPARED: usize = 2_000_000_000;
/// Between two looks at the clock.
const STEPS_AT_ONCE: i32 = 100;

/// Which of the three locks are closed. Always all; only tests open some, to see that the others hold.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Locks {
    text: bool,
    list: bool,
    program: bool,
}
impl Locks {
    pub(crate) const ALL: Locks = Locks { text: true, list: true, program: true };
}

fn forbidden(why: impl Into<String>) -> Error {
    Error::new("sql.forbidden", why.into())
}
fn too_large(why: impl Into<String>) -> Error {
    Error::new("sql.too_large", why.into())
}
/// Of the plugin, or of the server.
fn setup(e: rusqlite::Error) -> Error {
    if e.sqlite_error_code() == Some(ErrorCode::OperationInterrupted) { too_slow() } else { Error::internal(e) }
}
fn too_slow() -> Error {
    Error::new("sql.too_slow", "The query takes too long.")
}

/// What went wrong with the query of the user.
fn explain(e: rusqlite::Error, sql: &str, refused: &Mutex<Option<String>>) -> Error {
    use rusqlite::Error::*;
    let mistake = |text: &str| Error::new("sql.mistake", text.to_string());
    // Some of what the list refuses has another code. The message of SQLite would tell what there is.
    if let Some(why) = refused.lock().unwrap_or_else(|e| e.into_inner()).take() {
        return forbidden(why);
    }
    match e.sqlite_error_code() {
        Some(ErrorCode::OperationInterrupted) => return too_slow(),
        Some(ErrorCode::AuthorizationForStatementDenied) => return forbidden("The query wants something that is not allowed here."),
        Some(ErrorCode::ReadOnly) => return forbidden("Only SELECT is possible."),
        Some(ErrorCode::TooBig) => return too_large("A value in the query is too large."),
        Some(ErrorCode::OutOfMemory) => return too_large("The query is too large."),
        Some(ErrorCode::Unknown | ErrorCode::ConstraintViolation | ErrorCode::TypeMismatch | ErrorCode::ParameterOutOfRange) | None => {}
        Some(_) => return Error::internal(e),
    }
    match e {
        MultipleStatement => forbidden("Only one statement is possible."),
        Empty => mistake("There is no query."),
        SqlInputError { msg, offset, sql: part, .. } => {
            // What comes after a `;` is looked at alone.
            let start = sql.len().checked_sub(part.len()).filter(|n| sql.get(*n..) == Some(&*part));
            let before = start.and_then(|n| sql.get(..n + usize::try_from(offset).ok()?));
            Error { data: before.map(|b| json!({ "at": b.encode_utf16().count() })), ..mistake(&msg) }
        }
        SqliteFailure(_, Some(text)) => mistake(&text),
        e => Error::internal(e),
    }
}

/// The first word, after spaces and comments.
fn first_word(sql: &str) -> &str {
    let mut s = sql;
    loop {
        s = s.trim_start_matches(|c: char| c.is_ascii_whitespace() || c == ';' || c == '\u{feff}');
        let rest = match s.get(..2) {
            Some("--") => s.split_once('\n').map(|x| x.1),
            Some("/*") => s[2..].split_once("*/").map(|x| x.1),
            _ => return sql_words(s).next().filter(|w| s.starts_with(w)).unwrap_or_default(),
        };
        s = rest.unwrap_or_default();
    }
}

/// Quoted, so it can be any word. Nothing in it can end the quotes.
fn quoted(name: &str, good: bool) -> Result<String> {
    if good { Ok(format!("\"{name}\"")) } else { Err(Error::internal(format!("{name:?} cannot be the name of a table or column in a query"))) }
}
fn quoted_table(name: &str) -> Result<String> {
    quoted(name, good_foreign_name(name))
}
fn quoted_column(name: &str) -> Result<String> {
    quoted(name, !name.is_empty() && name.chars().all(|c| c.is_alphanumeric() || c == '_'))
}
fn starts_like(word: &str, start: &str) -> bool {
    word.get(..start.len()).is_some_and(|s| s.eq_ignore_ascii_case(start))
}

/// What is in the file.
struct Known {
    /// How all tables of the plugin start.
    own: String,
    /// That the query may call.
    functions: HashSet<String>,
    /// Tables, indexes and all others that the query may not use. In small letters.
    others: HashSet<String>,
    allowed: HashSet<String>,
    /// First pages of allowed tables and their indexes.
    pages: HashSet<i64>,
    /// Temporary tables and views.
    given: HashSet<String>,
}
impl Known {
    fn read(c: &Connection, functions: &[SqlFunction], plugin: &str, q: &ForeignSql) -> Result<Known> {
        let allowed: HashSet<_> = q.tables.iter().map(|n| runtime_table(plugin, *n)).collect();
        for name in q.views.iter().map(|v| &v.0).chain(q.rows.iter().map(|r| &r.name)) {
            quoted_table(name)?;
        }
        let given: HashSet<_> = q.views.iter().map(|v| &v.0).chain(q.rows.iter().map(|r| &r.name)).map(|n| n.to_ascii_lowercase()).collect();
        let own = plugin.replace('-', "_") + "__";
        let functions = FUNCTIONS.iter().copied().chain(functions.iter().filter(|f| f.plugin == plugin).map(|f| f.name)).map(String::from).collect();
        let others = SQLITE_TABLES.iter().map(|t| t.to_string()).collect();
        let mut k = Known { own, functions, others, allowed: HashSet::new(), pages: HashSet::new(), given };
        let mut s = c.prepare("SELECT type, lower(name), lower(tbl_name), rootpage FROM main.sqlite_schema UNION ALL SELECT 'module', lower(name), '', 0 FROM pragma_module_list").map_err(setup)?;
        let mut rows = s.query([]).map_err(setup)?;
        while let Some(r) = rows.next().map_err(setup)? {
            let read = || Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?));
            let (kind, name, table, page) = read().map_err(setup)?;
            // A trigger also has the name of its table, but no page.
            if allowed.contains(&table) && page > 1 {
                k.pages.insert(page);
            }
            if kind == "table" && allowed.contains(&name) {
                k.allowed.insert(name);
            } else {
                k.others.insert(name);
            }
        }
        if let Some(n) = allowed.iter().find(|n| !k.allowed.contains(*n)) {
            return Err(Error::internal(format!("there is no table {n}")));
        }
        if let Some(n) = k.given.iter().find(|n| k.others.contains(*n) || k.allowed.contains(*n)) {
            return Err(Error::internal(format!("{n} is the name of a real table")));
        }
        Ok(k)
    }

    /// The first lock. Gives the word that is not allowed. Only a view may name run-time tables.
    fn wrong_word<'a>(&self, sql: &'a str, view: bool) -> Option<&'a str> {
        sql_words(sql).find(|w| self.is_foreign(w) || !view && starts_like(w, &self.own))
    }
    fn is_foreign(&self, name: &str) -> bool {
        ["sqlite_", "pragma_", "_kernel_", "_sync_"].iter().any(|s| starts_like(name, s)) || self.others.contains(&name.to_ascii_lowercase())
    }

    /// The second lock. Only the real name of a table counts. The names of views, `WITH` and `AS` are chosen by the writer.
    fn may_read(&self, table: &str, database: Option<&str>) -> bool {
        let name = table.to_ascii_lowercase();
        match database {
            Some("main") => self.allowed.contains(&name),
            Some("temp") => self.given.contains(&name) && !self.is_foreign(&name),
            // A `WITH`, or a table of which no column is used.
            None => !self.is_foreign(&name),
            Some(_) => false,
        }
    }

    /// All that SQLite asks for while it prepares a query. Gives the reason if it may not have it.
    fn answer(&self, x: AuthContext<'_>) -> std::result::Result<(), String> {
        match x.action {
            AuthAction::Select | AuthAction::Recursive => Ok(()),
            AuthAction::Function { function_name } if self.functions.contains(&function_name.to_ascii_lowercase()) => Ok(()),
            AuthAction::Read { table_name, .. } if self.may_read(table_name, x.database_name) => Ok(()),
            AuthAction::Function { function_name } => Err(format!("The function {function_name} is not available.")),
            AuthAction::Read { table_name, .. } => Err(format!("{table_name} cannot be used here.")),
            _ => Err("Only SELECT is possible.".into()),
        }
    }

    /// The third lock. Gives the largest value that a program with so many steps may make.
    fn check_program(&self, c: &Connection, sql: &str, lock: bool, value: usize) -> rusqlite::Result<Result<usize>> {
        let mut s = c.prepare(&format!("EXPLAIN {sql}"))?;
        // Its parameters have no values yet, which makes no difference for the program.
        let mut rows = s.raw_query();
        let (mut values, mut patterns, mut copies, mut helpers) = (0, 0, 0, 0);
        while let Some(r) = rows.next()? {
            let (step, p2, p3): (String, i64, i64) = (r.get(1)?, r.get(3)?, r.get(4)?);
            // The function, e.g. `like(2)`.
            let function = ["Function", "PureFunc", "AggStep", "AggStep1", "AggInverse", "AggFinal", "AggValue"].contains(&&*step);
            let name = r.get_ref(5)?.as_str().unwrap_or_default().split('(').next().unwrap_or_default().to_ascii_lowercase();
            let good = match &*step {
                _ if function && !self.functions.contains(&name) => false,
                // A page, and the file it is in: 0 is the workspace, 1 what is temporary. Page 1 always has the names of all tables.
                "OpenRead" | "ReopenIdx" => p2 > 1 && (p3 == 1 || p3 == 0 && self.pages.contains(&p2)),
                "Transaction" => p2 == 0,
                s => STEPS.contains(&s),
            };
            if lock && !good {
                tracing::debug!(step, p2, p3, "a query was refused");
                return Ok(Err(forbidden("The query wants something that is not allowed here.")));
            }
            values += (function || step == "Concat") as usize;
            copies += match &*step {
                "Copy" => 1 + p3.max(0) as usize,
                "SCopy" | "Cast" | "Column" => 1,
                _ => 0,
            };
            helpers += ["OpenEphemeral", "OpenAutoindex", "SorterOpen"].contains(&&*step) as usize;
            patterns += (function && ["like", "glob"].contains(&&*name)) as usize;
        }
        if helpers > HELPERS {
            return Ok(Err(too_large("The query has too many parts.")));
        }
        Ok(Ok(value.min(ROW / values.max(1)).min(COPIES / copies.max(1)).min(COMPARED / LONGEST_PATTERN / patterns.max(1))))
    }
}

/// Changes what the program may not do for others, and what could take long.
fn harden(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA mmap_size=0; PRAGMA cache_size=-4000;")?;
    for (setting, on) in [
        (DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true),
        // Otherwise the program could be made again, and differently, once it is known what `:today` is.
        (DbConfig::SQLITE_DBCONFIG_ENABLE_QPSG, true),
        // Otherwise a wrong name in quotes would be a text.
        (DbConfig::SQLITE_DBCONFIG_DQS_DML, false),
        (DbConfig::SQLITE_DBCONFIG_DQS_DDL, false),
        (DbConfig::SQLITE_DBCONFIG_ENABLE_ATTACH_CREATE, false),
        (DbConfig::SQLITE_DBCONFIG_ENABLE_ATTACH_WRITE, false),
    ] {
        c.set_db_config(setting, on)?;
    }
    Ok(())
}
fn limit(c: &Connection) -> rusqlite::Result<()> {
    for (what, most) in [
        (Limit::SQLITE_LIMIT_ATTACHED, 0),
        (Limit::SQLITE_LIMIT_COLUMN, 1000),
        (Limit::SQLITE_LIMIT_COMPOUND_SELECT, 100),
        (Limit::SQLITE_LIMIT_FUNCTION_ARG, 100),
        (Limit::SQLITE_LIMIT_LIKE_PATTERN_LENGTH, LONGEST_PATTERN as i32),
        (Limit::SQLITE_LIMIT_TRIGGER_DEPTH, 0),
        (Limit::SQLITE_LIMIT_VARIABLE_NUMBER, 100),
        (Limit::SQLITE_LIMIT_VDBE_OP, 100_000),
        (Limit::SQLITE_LIMIT_WORKER_THREADS, 0),
    ] {
        c.set_limit(what, most)?;
    }
    Ok(())
}

/// Turns numbers into text exactly as SQLite does.
#[derive(Default)]
struct Texts(OnceCell<Connection>);
impl Texts {
    fn of(&self, v: types::ValueRef) -> rusqlite::Result<String> {
        Ok(match v {
            types::ValueRef::Real(n) => {
                if self.0.get().is_none() {
                    let _ = self.0.set(Connection::open_in_memory()?);
                }
                self.0.get().expect("just set").prepare_cached("SELECT CAST(?1 AS TEXT)")?.query_row([n], |r| r.get(0))?
            }
            types::ValueRef::Integer(n) => n.to_string(),
            types::ValueRef::Text(b) | types::ValueRef::Blob(b) => String::from_utf8_lossy(b).into_owned(),
            types::ValueRef::Null => String::new(),
        })
    }
}

/// Those of SQLite compare each place with the whole other text. With two texts of some megabytes, one step would take hours, and
/// nothing can stop it. These need one pass, and give the same.
fn fast_functions(c: &Connection, longest: usize) -> rusqlite::Result<()> {
    let has_null = |x: &Context| (0..2).any(|i| x.get_raw(i) == types::ValueRef::Null);
    let texts = Texts::default();
    c.create_scalar_function("instr", 2, PURE, move |x: &mut Context| {
        if has_null(x) {
            return Ok(None);
        }
        if let (types::ValueRef::Blob(a), types::ValueRef::Blob(b)) = (x.get_raw(0), x.get_raw(1)) {
            // Text with one character for each byte.
            let wide = |b: &[u8]| b.iter().map(|b| *b as char).collect::<String>();
            return Ok(Some(place(&wide(a), &wide(b))));
        }
        Ok(Some(place(&texts.of(x.get_raw(0))?, &texts.of(x.get_raw(1))?)))
    })?;
    let texts = Texts::default();
    c.create_scalar_function("replace", 3, PURE, move |x: &mut Context| {
        if has_null(x) {
            return Ok(types::Value::Null);
        }
        let (text, old, new) = (texts.of(x.get_raw(0))?, texts.of(x.get_raw(1))?, texts.of(x.get_raw(2))?);
        if old.is_empty() {
            return Ok(types::Value::Text(text));
        }
        if x.get_raw(2) == types::ValueRef::Null {
            return Ok(types::Value::Null);
        }
        let found = text.matches(&*old).count();
        if text.len() - found * old.len() + found * new.len() > longest {
            return Err(rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_TOOBIG), None));
        }
        Ok(types::Value::Text(text.replace(&*old, &new)))
    })?;
    for (name, start, end) in [("trim", true, true), ("ltrim", true, false), ("rtrim", false, true)] {
        let texts = Texts::default();
        c.create_scalar_function(name, 2, PURE, move |x: &mut Context| {
            if has_null(x) {
                return Ok(None);
            }
            let text = texts.of(x.get_raw(0))?;
            let away: HashSet<char> = texts.of(x.get_raw(1))?.chars().collect();
            let mut text = &*text;
            if start {
                text = text.trim_start_matches(|c| away.contains(&c));
            }
            if end {
                text = text.trim_end_matches(|c| away.contains(&c));
            }
            Ok(Some(text.to_string()))
        })?;
    }
    Ok(())
}
fn place(text: &str, part: &str) -> i64 {
    text.find(part).map_or(0, |at| text[..at].chars().count() as i64 + 1)
}

fn bind(s: &mut Statement, params: &[(String, Value)]) -> Result<()> {
    for i in 1..=s.parameter_count() {
        let name = s.parameter_name(i).map(String::from).unwrap_or_else(|| "?".into());
        let value = params.iter().find(|p| p.0 == name[1..]).map(|p| p.1.clone());
        let value = value.ok_or_else(|| Error::new("sql.mistake", format!("There is no value for {name}.")))?;
        s.raw_bind_parameter(i, to_sql(value)).map_err(Error::internal)?;
    }
    Ok(())
}

/// Temporary tables and views, in the open transaction.
fn prepare(c: &Connection, q: &ForeignSql) -> Result<()> {
    for t in &q.rows {
        let columns = t.columns.iter().map(|c| quoted_column(c)).collect::<Result<Vec<_>>>()?;
        let name = quoted_table(&t.name)?;
        c.execute(&format!("CREATE TEMP TABLE {name}({})", columns.join(", ")), []).map_err(setup)?;
        let mut s = c.prepare(&format!("INSERT INTO temp.{name} VALUES({})", vec!["?"; columns.len()].join(", "))).map_err(setup)?;
        for row in &t.rows {
            s.execute(params_from_iter(row.iter().cloned().map(to_sql))).map_err(setup)?;
        }
    }
    for (name, select) in &q.views {
        c.execute(&format!("CREATE TEMP VIEW {} AS {select}", quoted_table(name)?), []).map_err(setup)?;
    }
    Ok(())
}

pub(crate) fn run(path: &PathBuf, functions: &[SqlFunction], plugin: &str, q: &ForeignSql, watch: impl FnMut() -> bool + Send + 'static, locks: Locks) -> Result<ForeignReply> {
    if q.sql.len() > q.limits.sql {
        return Err(too_large(format!("The query is longer than {} bytes.", q.limits.sql)));
    }
    // Before SQLite sees it, because some `PRAGMA` act while they are prepared.
    if !["", "select", "with", "values"].iter().any(|w| w.eq_ignore_ascii_case(first_word(&q.sql))) {
        return Err(forbidden("Only SELECT is possible."));
    }
    if q.sql.contains('\0') {
        return Err(Error::new("sql.mistake", "There is a character in the query that is not possible."));
    }
    // A new connection each time. So nothing of a query can stay for the next one, and all of it is closed at the end.
    let mut c = read::open(path, functions)?;
    c.progress_handler(STEPS_AT_ONCE, Some(watch)).map_err(setup)?;
    harden(&c).map_err(setup)?;
    fast_functions(&c, q.limits.value).map_err(setup)?;
    // From here on it sees the same state. So the tables cannot change between the check of the program and running it.
    c.execute_batch("BEGIN").map_err(setup)?;
    let known = Arc::new(Known::read(&c, functions, plugin, q)?);
    if locks.text {
        if let Some((name, word)) = q.views.iter().find_map(|(n, v)| Some((n, known.wrong_word(v, true)?))) {
            return Err(Error::internal(format!("the view {name} uses {word}")));
        }
        if let Some(word) = known.wrong_word(&q.sql, false) {
            return Err(forbidden(format!("{word} cannot be used here.")));
        }
    }
    c.execute_batch("PRAGMA query_only=OFF").map_err(setup)?; // only for what is temporary; the file itself is open for reading
    prepare(&c, q)?;
    c.execute_batch("PRAGMA query_only=ON").map_err(setup)?;
    limit(&c).map_err(setup)?;

    let refused = Arc::new(Mutex::new(None));
    if locks.list {
        let (known, refused) = (known.clone(), refused.clone());
        let ask = move |x: AuthContext<'_>| {
            let Err(why) = known.answer(x) else { return Authorization::Allow };
            *refused.lock().unwrap_or_else(|e| e.into_inner()) = Some(why);
            Authorization::Deny
        };
        c.authorizer(Some(ask)).map_err(setup)?;
    }
    // A mistake in a view is one of the plugin, and the user can do nothing about it.
    let explain = |e: rusqlite::Error| {
        let e = explain(e, &q.sql, &refused);
        if ["sql.mistake", "sql.forbidden"].contains(&&*e.code) {
            for (name, _) in &q.views {
                if let Err(why) = c.prepare(&format!("SELECT * FROM temp.\"{name}\"")) {
                    return Error::internal(format!("the view {name}: {why}"));
                }
            }
        }
        e
    };
    let mut s = c.prepare(&q.sql).map_err(explain)?;
    if s.is_explain() != 0 || !s.readonly() || s.column_count() == 0 {
        return Err(forbidden("Only SELECT is possible."));
    }
    let longest = known.check_program(&c, &q.sql, locks.program, q.limits.value).map_err(explain)??;
    c.set_limit(Limit::SQLITE_LIMIT_LENGTH, longest.min(i32::MAX as usize) as i32).map_err(setup)?;

    bind(&mut s, &q.params)?;
    let mut reply = ForeignReply { columns: s.column_names().into_iter().map(String::from).collect(), rows: vec![], more: false };
    let (count, mut size) = (reply.columns.len(), 0);
    {
        let mut rows = s.raw_query();
        while let Some(r) = rows.next().map_err(explain)? {
            // Before it is copied.
            for i in 0..count {
                size += 16 + match r.get_ref(i).map_err(Error::internal)? {
                    types::ValueRef::Text(b) | types::ValueRef::Blob(b) => b.len(),
                    _ => 0,
                };
            }
            if reply.rows.len() == q.limits.rows || size > q.limits.reply {
                reply.more = true;
                break;
            }
            reply.rows.push((0..count).map(|i| r.get_ref(i).map(from_sql)).collect::<rusqlite::Result<_>>().map_err(Error::internal)?);
        }
    }
    // Another program would not have been checked.
    if s.get_status(StatementStatus::RePrepare) != 0 {
        return Err(Error::internal("the query was prepared again"));
    }
    Ok(reply)
}

#[cfg(test)]
#[path = "foreign_tests.rs"]
mod tests;
