//! Full text search in the copy. As on the server, an FTS5 table for each searched table keeps only which words are in which
//! row. Triggers follow every change, by the app or by a sync. It is encrypted like everything else.
use rusqlite::{Connection, OptionalExtension};
use std::marker::PhantomData;
use twodb_contract::{Column, SearchColumn, SearchInfo, SearchText, Synced};

/// The same as on the server, so that both find the same.
const SETTINGS: &str = "content='', contentless_delete=1, tokenize=\"unicode61 remove_diacritics 2 categories 'L* N* Co M*'\"";

/// Which columns of a table to look into. Name the same as in the plugin, and both find the same rows.
///
/// ```ignore
/// Settings::new(..).contract::<shop_api::Contract>().search(Search::<ItemRow>::new().text(ItemRow::TITLE))
/// ```
pub struct Search<R> {
    pub(crate) info: SearchInfo,
    row: PhantomData<fn() -> R>,
}
impl<R: Synced> Default for Search<R> {
    fn default() -> Self {
        Search { info: SearchInfo { table: R::info(), columns: vec![] }, row: PhantomData }
    }
}
impl<R: Synced> Search<R> {
    pub fn new() -> Self {
        Self::default()
    }
    /// A column of `R`, or of another table whose rows have the same ids. In a `Json` column, only the texts count.
    pub fn text<O, T>(mut self, column: Column<O, T>) -> Self
    where
        O: Synced<Contract = R::Contract, Key = R::Key>,
        T: SearchText,
    {
        self.info.columns.push(SearchColumn { table: O::info(), name: column.name(), json: T::JSON });
        self
    }
}

pub(crate) fn index_name(table: &str) -> String {
    format!("_client_search_{table}")
}

/// The table, then its triggers: names and SQL. And how to fill it.
fn plan(s: &SearchInfo) -> (Vec<(String, String)>, String) {
    let (t, others) = (&s.table, s.others());
    let (main, name) = (t.full_name(), index_name(&t.full_name()));
    let same_row = |a: &str, b: &str, of: &twodb_contract::TableInfo| t.id_columns().zip(of.id_columns()).map(|(x, y)| format!("{a}.{x} = {b}.{y}")).collect::<Vec<_>>().join(" AND ");
    let text = |c: &SearchColumn| {
        let of = others.iter().position(|o| o.name == c.table.name).map_or("m".into(), |i| format!("o{i}"));
        let column = format!("{of}.{}", c.name);
        // Rows from before the column existed are empty.
        if c.json { format!("(SELECT group_concat(atom, ' ') FROM json_tree(CASE WHEN json_valid({column}) THEN {column} END) WHERE type = 'text')") } else { column }
    };
    let texts: Vec<_> = s.columns.iter().map(text).collect();
    let columns: Vec<_> = (0..texts.len()).map(|i| format!("t{i}")).collect();
    let joins: String = others.iter().enumerate().map(|(i, o)| format!(" LEFT JOIN {} o{i} ON {}", o.full_name(), same_row("m", &format!("o{i}"), o))).collect();
    let fill = format!("INSERT INTO {name}(rowid, {}) SELECT m._id, {} FROM {main} m{joins}", columns.join(", "), texts.join(", "));

    let mut all = vec![(name.clone(), format!("CREATE VIRTUAL TABLE {name} USING fts5({}, {SETTINGS})", columns.join(", ")))];
    let mut add = |table: &str, when: &str, event: &str, work: String| {
        let trigger = format!("{name}_{table}_{when}");
        all.push((trigger.clone(), format!("CREATE TRIGGER {trigger} AFTER {event} BEGIN {work} END")));
    };
    for table in std::iter::once(t).chain(&others) {
        let full = table.full_name();
        let again = |of: &str| {
            let row = same_row("m", of, table);
            format!("DELETE FROM {name} WHERE rowid IN (SELECT m._id FROM {main} m WHERE {row}); {fill} WHERE {row};")
        };
        let mine: Vec<_> = s.columns.iter().filter(|c| c.table.name == table.name).map(|c| c.name).collect();
        if !mine.is_empty() {
            let changed: Vec<_> = mine.iter().map(|c| format!("NEW.{c} IS NOT OLD.{c}")).collect();
            add(table.name, "changed", &format!("UPDATE OF {} ON {full} WHEN {}", mine.join(", "), changed.join(" OR ")), again("NEW"));
        }
        let is_main = table.name == t.name;
        add(table.name, "new", &format!("INSERT ON {full}"), if is_main { format!("{fill} WHERE m._id = NEW._id;") } else { again("NEW") });
        add(table.name, "gone", &format!("DELETE ON {full}"), if is_main { format!("DELETE FROM {name} WHERE rowid = OLD._id;") } else { again("OLD") });
    }
    (all, fill)
}

/// Makes those that are new or were changed, and removes others.
pub(crate) fn install(c: &Connection, all: &[SearchInfo]) -> rusqlite::Result<()> {
    let tx = c.unchecked_transaction()?;
    let plans: Vec<_> = all.iter().map(plan).collect();
    let there = |name: &str| tx.query_row("SELECT sql FROM sqlite_schema WHERE name = ?1", [name], |r| r.get::<_, String>(0)).optional();
    let mut good = vec![];
    for (parts, _) in &plans {
        let same = parts.iter().map(|(name, sql)| Ok(there(name)?.as_ref() == Some(sql))).collect::<rusqlite::Result<Vec<_>>>()?;
        good.push(same.into_iter().all(|s| s));
    }
    let kept = |name: &String| plans.iter().zip(&good).any(|(p, good)| *good && p.0.iter().any(|(n, _)| n == name));
    for (kind, only) in [("trigger", "CREATE TRIGGER*"), ("table", "CREATE VIRTUAL*")] {
        let found: Vec<String> = tx.prepare("SELECT name FROM sqlite_schema WHERE type = ?1 AND name GLOB '_client_search_*' AND sql GLOB ?2")?.query_map([kind, only], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        for name in found.iter().filter(|n| !kept(n)) {
            tx.execute_batch(&format!("DROP {kind} {name}"))?;
        }
    }
    for ((parts, fill), _) in plans.iter().zip(&good).filter(|(_, good)| !**good) {
        for (_, sql) in parts {
            tx.execute_batch(sql)?;
        }
        tx.execute(fill, [])?;
    }
    tx.commit()
}
