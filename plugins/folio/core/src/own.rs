//! Own SQL of users: what they see of a database, and what they may not write.
//!
//! The query itself is run by the framework, which has the locks. Everything here is SQL of our own, for the views behind the names that a
//! user writes. A view takes no parameters, so its values are in a table that exists only for this query: [`VALUES`].
use crate::{functions::FUNCTIONS, limit, make::{Base, Known, Maker, PEOPLE}, query::{At, table}};
use folio_api::ColumnKind as K;
use std::collections::{BTreeMap, BTreeSet};
use twodb_contract::{Value, prelude::*, sql_words};

/// `(value)`, found by the number of the row. No database can have such a name, as they begin with a letter.
pub const VALUES: &str = "_values";
/// `(id, name)`, those of a column next to each other and in their order.
pub const CHOICES: &str = "_choices";
/// A row that everybody sees, not one in the trash or a template.
///
/// The `+` keeps SQLite from using the index of `trashed_at`, in which nearly all rows are the same.
pub const SHOWN: &str = "+r.trashed_at IS NULL AND r.template = 0 AND r.copying = 0";
/// Of the SQL of one view.
const BYTES: usize = 900_000;
/// Letters in the name of a view.
const NAME: usize = 100;

pub fn forbidden(text: impl Into<String>) -> Error {
    Error::new("folio.sql_forbidden", text.into())
}

/// The words of a query, so only what it uses is made.
#[derive(Debug, Clone)]
pub struct Asked {
    words: BTreeSet<String>,
    /// It may want columns that it does not name.
    all: bool,
}
impl Asked {
    /// Refuses what never is a name of a user. So the answer to `cord__message` is the same as to a table that nobody has.
    pub fn of(sql: &str) -> Result<Asked> {
        let words: BTreeSet<_> = sql_words(sql).map(str::to_ascii_lowercase).collect();
        if let Some(w) = words.iter().find(|w| w.contains("__") || w.starts_with('_')) {
            return Err(forbidden(format!("\"{}\" cannot be used here. Names in own SQL neither begin with _ nor have two of them in a row.", w.chars().take(60).collect::<String>())));
        }
        Ok(Asked { all: sql.contains('*') || words.contains("natural"), words })
    }
    pub fn names(&self, name: &str) -> bool {
        self.words.contains(name)
    }
    /// Our own functions, unless a database or column has this name. They take long with large texts.
    pub fn no_functions(&self, taken: &BTreeSet<String>) -> Result<()> {
        match FUNCTIONS.iter().map(|f| f.0).chain(["folio_copy_id"]).find(|f| self.names(f) && !taken.contains(*f)) {
            Some(f) => Err(forbidden(format!("The function {f} is not available."))),
            None => Ok(()),
        }
    }
    /// Whether it could want a view that begins like this.
    pub fn any_like(&self, start: &str) -> bool {
        self.words.range(start.to_string()..).next().is_some_and(|w| w.starts_with(start))
    }
}

/// The name of the view with the pairs of a column. A database that has this name goes first.
pub fn pairs_name(database: &str, column: &str, taken: &BTreeSet<String>) -> String {
    let mut first = format!("{}_{column}", database.trim_end_matches('_'));
    first.truncate(NAME - 6);
    let first = first.trim_end_matches('_').to_string();
    if !taken.contains(&first) {
        return first;
    }
    (2..).map(|i| format!("{first}_{i}")).find(|n| !taken.contains(n)).unwrap_or_default()
}

/// The rows of [`VALUES`].
#[derive(Debug, Default)]
pub struct Given {
    values: Vec<Value>,
    /// Marks that stand for the same in each view.
    known: BTreeMap<String, usize>,
}
impl Given {
    fn value(&mut self, v: Value) -> String {
        let n = self.values.iter().position(|x| *x == v).unwrap_or_else(|| {
            self.values.push(v);
            self.values.len() - 1
        });
        one(n)
    }
    /// Puts something of our own in the place of each mark. `of` gives the values of those with a letter.
    fn fill(&mut self, sql: &str, pool: &[Value], of: &dyn Fn(&str) -> Option<Value>) -> Result<String> {
        let wrong = |mark: &str| Error::internal(format!("there is no value for the mark {mark}"));
        let mut parts = sql.split('\u{1}');
        let mut out = parts.next().unwrap_or_default().to_string();
        for part in parts {
            let (mark, rest) = part.split_once(';').ok_or_else(|| wrong(part))?;
            out.push_str(&match mark.parse::<usize>() {
                Ok(n) => match pool.get(n).ok_or_else(|| wrong(mark))? {
                    // Most values are small whole numbers, and these are quicker.
                    Value::Real(n) if n.fract() == 0.0 && n.abs() < 1e15 => format!("({n:.1})"),
                    v => self.value(v.clone()),
                },
                Err(_) => match self.known.get(mark) {
                    Some(n) => one(*n),
                    None => {
                        self.values.push(of(mark).ok_or_else(|| wrong(mark))?);
                        self.known.insert(mark.to_string(), self.values.len() - 1);
                        one(self.values.len() - 1)
                    }
                },
            });
            out.push_str(rest);
        }
        Ok(out)
    }
    pub fn rows(self) -> Vec<Vec<Value>> {
        self.values.into_iter().map(|v| vec![v]).collect()
    }
}
/// The rows are counted from 1.
fn one(n: usize) -> String {
    format!("(SELECT value FROM {VALUES} WHERE rowid = {})", n + 1)
}
/// A cell of a calculated column that has no result, in a query with `*`. It cannot be anything else, as no cell has bytes.
fn problem(why: &str) -> Value {
    Value::Blob(format!("folio:{why}").into_bytes())
}
pub fn why(bytes: &[u8]) -> Option<String> {
    bytes.strip_prefix(b"folio:").map(|b| String::from_utf8_lossy(b).into_owned())
}

/// A view of a database.
#[derive(Debug, Clone)]
pub struct View {
    pub name: String,
    pub sql: String,
    /// Columns that the query names, but which have no values, with the reason.
    pub missing: Vec<(String, String)>,
    pub columns: Vec<String>,
}
/// The view with one line for each row. `names` are those of its columns, in the same order as in `base`.
///
/// `fill` is asked for the values of `t`, `n`, `z`, `p` and `d`, see [`make`](crate::make).
pub fn rows(asked: &Asked, name: &str, base: &Base, names: &[String], maker: &Maker, given: &mut Given, fill: &dyn Fn(&str) -> Option<Value>) -> Result<View> {
    let mut v = View { name: name.into(), sql: "SELECT r.id AS id".into(), missing: vec![], columns: vec!["id".into()] };
    for (c, name) in base.columns.iter().zip(names) {
        if matches!(c.kind, K::Files) {
            if asked.names(name) {
                v.missing.push((name.clone(), "It has files, and those are not there in own SQL.".into()));
            }
            continue;
        }
        v.columns.push(name.clone());
        let named = asked.names(name);
        if !named && !asked.all {
            continue;
        }
        let sql = match maker.shown(base, c)? {
            Ok(sql) => given.fill(&sql, &maker.pool(), fill)?,
            // Never like an empty cell. A condition with it would only be wrong, so then it is missing.
            Err(why) if named => {
                v.missing.push((name.clone(), why));
                continue;
            }
            Err(why) => given.value(problem(&why)),
        };
        v.sql.push_str(&format!(", {sql} AS \"{name}\""));
        if v.sql.len() > BYTES {
            return Err(limit("These are too many large formulas at once. Name the columns that you need, instead of *."));
        }
    }
    v.sql.push_str(&format!(" FROM {} r WHERE {SHOWN}", table(base.number)));
    Ok(v)
}

/// Whether a column has a view of its own with its pairs.
pub fn has_pairs(c: &Known) -> bool {
    matches!(c.at, At::Links(_)) || matches!(c.at, At::Pairs(_)) && !matches!(c.kind, K::Files)
}
/// `(row, other)` for a relation, else `(row, value)`.
pub fn pairs(name: &str, base: &Base, c: &Known, maker: &Maker, given: &mut Given, fill: &dyn Fn(&str) -> Option<Value>) -> Result<View> {
    let t = table(base.number);
    let (sql, second) = match c.at {
        At::Links(l) if !l.there => (format!("SELECT r.id AS row, r.id AS other FROM {t} r WHERE 0"), "other"),
        At::Links(l) => (
            format!(
                "SELECT p.{0} AS row, p.{1} AS other FROM {2} p JOIN {t} r ON r.id = p.{0} JOIN {3} q ON q.id = p.{1} WHERE {SHOWN} AND +q.trashed_at IS NULL AND q.template = 0 AND q.copying = 0",
                l.mine(), l.theirs(), table(l.pairs), table(l.table)
            ),
            "other",
        ),
        At::Pairs(p) => {
            let value = if matches!(c.kind, K::People) { format!("folio_people(p.value, {PEOPLE})") } else { maker.choice(c.id, "p.value") };
            (format!("SELECT p.row AS row, {value} AS value FROM {} p JOIN {t} r ON r.id = p.row WHERE {SHOWN}", table(p)), "value")
        }
        _ => return Err(Error::internal("this column has no pairs")),
    };
    Ok(View { name: name.into(), sql: given.fill(&sql, &maker.pool(), fill)?, missing: vec![], columns: vec!["row".into(), second.into()] })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words() {
        for bad in ["SELECT * FROM cord__message", "SELECT 1 FROM x NATURAL JOIN _kernel_member", "SELECT _values.value", "SELECT 'a__b'", "SELECT \"FOLIO__T_1\""] {
            assert_eq!(Asked::of(bad).unwrap_err().code, "folio.sql_forbidden", "{bad}");
        }
        let a = Asked::of("SELECT Name, sum(price) FROM Tasks t JOIN tasks_tags USING(row)").unwrap();
        assert!(a.names("tasks") && a.names("name") && a.any_like("tasks_") && !a.any_like("projects") && !a.all);
        assert!(Asked::of("SELECT * FROM tasks").unwrap().all && Asked::of("SELECT 1 FROM a NATURAL JOIN b").unwrap().all);
        assert!(Asked::of("SELECT folio_key(name) FROM t").unwrap().no_functions(&BTreeSet::new()).is_err());
        assert!(Asked::of("SELECT name FROM folio_key").unwrap().no_functions(&["folio_key".to_string()].into()).is_ok());
    }

    #[test]
    fn names_of_pairs() {
        let taken = ["tasks", "tasks_tags", "tasks_tags_2"].map(String::from).into();
        assert_eq!(pairs_name("tasks", "tags", &taken), "tasks_tags_3");
        assert_eq!(pairs_name("tasks", "who", &taken), "tasks_who");
        assert_eq!(pairs_name("tasks_", "who", &taken), "tasks_who");
        let long = pairs_name(&"a".repeat(60), &"b".repeat(60), &taken);
        assert!(twodb_contract::good_foreign_name(&long));
    }
}
