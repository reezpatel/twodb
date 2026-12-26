//! Full text search. Each searched table has an FTS5 table that keeps only which words are in which row,
//! not the text again. Triggers follow every change, no matter who makes it: a plugin, a device or a cascade.
use crate::tables::Fail;
use rusqlite::{Connection, OptionalExtension};
use twodb_contract::{SearchInfo, TableInfo, Visible};

/// `contentless_delete` needs neither the old text nor a copy of it. `M*` keeps the vowels of Indian
/// scripts inside of words.
const SETTINGS: &str = "content='', contentless_delete=1, tokenize=\"unicode61 remove_diacritics 2 categories 'L* N* Co M*'\"";

/// The column that decides who sees a row.
fn who(t: &TableInfo) -> Option<&'static str> {
    match t.visible {
        Visible::Owner => t.owner,
        Visible::Members { own, .. } | Visible::Parent { own, .. } => Some(own),
        Visible::Workspace | Visible::Server => None,
    }
}
/// They have the same id, and that of the child is also what names its parent. So there is only one child.
fn is_child_of(t: &TableInfo, of: &TableInfo) -> bool {
    matches!(t.visible, Visible::Parent { parent, own } if parent().full_name() == of.full_name() && t.id_columns().any(|c| c == own))
}

/// Whoever finds a row by a word may see the text it is in. So all of it must be visible to the same people.
pub(crate) fn problems(s: &SearchInfo) -> Vec<String> {
    let name = s.table.full_name();
    let mut problems = vec![];
    if s.columns.is_empty() {
        problems.push(format!("the search of {name} has no columns"));
    }
    for (i, c) in s.columns.iter().enumerate() {
        if s.columns[..i].iter().any(|o| (o.table.name, o.name) == (c.table.name, c.name)) {
            problems.push(format!("the search of {name} has {}.{} twice", c.table.full_name(), c.name));
        }
    }
    // Otherwise `rowid` would not be the number of the row.
    if !s.table.sync && s.table.columns.iter().any(|c| c.name == "rowid") {
        problems.push(format!("{name} has a search, so no column can be called rowid"));
    }
    for o in s.others() {
        let same = match (s.table.visible, o.visible) {
            (Visible::Workspace, Visible::Workspace) | (Visible::Server, Visible::Server) | (Visible::Owner, Visible::Owner) => true,
            (Visible::Members { members: a, theirs: x, .. }, Visible::Members { members: b, theirs: y, .. }) => a().full_name() == b().full_name() && x == y,
            (Visible::Parent { parent: a, .. }, Visible::Parent { parent: b, .. }) => a().full_name() == b().full_name(),
            _ => false,
        };
        if !same && !is_child_of(&o, &s.table) {
            problems.push(format!("the search of {name} uses {}, which needs the same `visible`", o.full_name()));
        }
    }
    problems
}

struct Plan {
    name: String,
    table: String,
    /// With their names.
    triggers: Vec<(String, String)>,
    fill: String,
}

fn plan(s: &SearchInfo) -> Plan {
    let (name, t, others) = (s.index_name(), &s.table, s.others());
    let (main, row_number) = (t.full_name(), t.row_number());
    let texts: Vec<_> = s.columns.iter().map(|c| {
        let of = others.iter().position(|o| o.name == c.table.name).map_or("m".into(), |i| format!("o{i}"));
        let column = format!("{of}.{}", c.name);
        // Rows from before the column existed are empty, and a device can send anything.
        if c.json { format!("(SELECT group_concat(atom, ' ') FROM json_tree(CASE WHEN json_valid({column}) THEN {column} END) WHERE type = 'text')") } else { column }
    }).collect();
    let mut from = format!("{main} m");
    for (i, o) in others.iter().enumerate() {
        let mut on: Vec<_> = t.id_columns().zip(o.id_columns()).map(|(a, b)| format!("o{i}.{b} = m.{a}")).collect();
        // Otherwise somebody who knows an id could make the text of another person part of their own row.
        if !is_child_of(o, t) && let (Some(a), Some(b)) = (who(t), who(o)) {
            on.push(format!("o{i}.{b} = m.{a}"));
        }
        from += &format!(" LEFT JOIN {} o{i} ON {}", o.full_name(), on.join(" AND "));
    }
    let columns: Vec<_> = (0..texts.len()).map(|i| format!("t{i}")).collect();
    let fill = format!("INSERT INTO {name}(rowid, {}) SELECT m.{row_number}, {} FROM {from}", columns.join(", "), texts.join(", "));

    let mut triggers = vec![];
    let mut add = |table: &TableInfo, when: &str, event: &str, condition: &str, work: String| {
        let trigger = format!("{name}__{}_{when}", table.name);
        let sql = format!("CREATE TRIGGER {trigger} AFTER {event} ON {}{condition} BEGIN {work} END", table.full_name());
        triggers.push((trigger, sql));
    };
    for table in std::iter::once(t).chain(&others) {
        let row = |of: &str| t.id_columns().zip(table.id_columns()).map(|(a, b)| format!("m.{a} = {of}.{b}")).collect::<Vec<_>>().join(" AND ");
        let again = |of: &str| format!("DELETE FROM {name} WHERE rowid IN (SELECT m.{row_number} FROM {main} m WHERE {0}); {fill} WHERE {0};", row(of));
        let mut watched: Vec<_> = s.columns.iter().filter(|c| c.table.name == table.name).map(|c| c.name).collect();
        watched.extend(who(table).filter(|c| !watched.contains(c) && !table.id_columns().any(|i| i == *c)));
        if !watched.is_empty() {
            let changed: Vec<_> = watched.iter().map(|c| format!("NEW.{c} IS NOT OLD.{c}")).collect();
            add(table, "changed", &format!("UPDATE OF {}", watched.join(", ")), &format!(" WHEN {}", changed.join(" OR ")), again("NEW"));
        }
        if table.name == t.name {
            add(table, "new", "INSERT", "", format!("{fill} WHERE m.{row_number} = NEW.{row_number};"));
            add(table, "gone", "DELETE", "", format!("DELETE FROM {name} WHERE rowid = OLD.{row_number};"));
        } else {
            add(table, "new", "INSERT", "", again("NEW"));
            add(table, "gone", "DELETE", "", again("OLD"));
        }
    }
    let table = format!("CREATE VIRTUAL TABLE {name} USING fts5({}, {SETTINGS})", columns.join(", "));
    Plan { name, table, triggers, fill }
}

/// Those that have to be filled anew, because they are new or changed, or because rows may have changed without
/// their triggers: an older version of the server drops them. Call it before the triggers are dropped.
pub(crate) fn outdated(c: &Connection, all: &[SearchInfo]) -> Result<Vec<String>, Fail> {
    let mut q = c.prepare("SELECT sql FROM sqlite_schema WHERE name = ?1")?;
    let mut old = vec![];
    for p in all.iter().map(plan) {
        for (name, sql) in p.triggers.iter().chain([&(p.name.clone(), p.table.clone())]) {
            if q.query_row([name], |r| r.get::<_, String>(0)).optional()?.as_ref() != Some(sql) {
                old.push(p.name.clone());
                break;
            }
        }
    }
    Ok(old)
}

pub(crate) fn install(c: &Connection, all: &[SearchInfo], outdated: &[String]) -> Result<(), Fail> {
    let plans: Vec<_> = all.iter().map(plan).collect();
    let found: Vec<String> = {
        let mut q = c.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name GLOB '_kernel__search_*' AND sql GLOB 'CREATE VIRTUAL*'")?;
        q.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?
    };
    for name in found.iter().filter(|n| outdated.contains(n) || !plans.iter().any(|p| p.name == **n)) {
        c.execute_batch(&format!("DROP TABLE {name}"))?;
    }
    for p in plans {
        if outdated.contains(&p.name) {
            c.execute_batch(&p.table)?;
            let rows = c.execute(&p.fill, [])?;
            if rows > 0 {
                tracing::info!(search = p.name, rows, "made the search again");
            }
        }
        for (_, sql) in &p.triggers {
            c.execute_batch(sql)?;
        }
    }
    Ok(())
}
