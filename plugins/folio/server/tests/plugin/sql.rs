//! Own SQL. The locks themselves are tested in `twodb-workspace`; here the real plugin runs, with two spaces and data of another plugin in
//! the same file.
use crate::{databases::*, formulas::{formula, rollup}, lists::{TODAY, roll, rounds}, relations::{many, relation}, *};

impl T {
    pub async fn try_sql(&self, sql: &str) -> Result<SqlResult> {
        self.asha().call(RunSql { sql: sql.into(), today: TODAY.into() }).await
    }
    #[track_caller]
    fn ask(&self, sql: &str) -> impl Future<Output = SqlResult> {
        let at = std::panic::Location::caller();
        async move { self.try_sql(sql).await.unwrap_or_else(|e| panic!("{at} {sql}: {e} {:?}", e.detail)) }
    }
    /// The rows as JSON, each number and text without what is around it.
    async fn plain(&self, sql: &str) -> Value {
        json!(self.ask(sql).await.rows.into_iter().map(|r| r.into_iter().map(|c| match c {
            None => json!(null),
            Some(Cell::Text(t)) => json!(t),
            Some(Cell::Number(n)) => json!(n),
            Some(c) => json!(c),
        }).collect::<Vec<_>>()).collect::<Vec<_>>())
    }
    async fn sql_name(&self, id: D) -> String {
        self.info(id).await.sql_name
    }
}

struct Shop {
    projects: D,
    tasks: D,
    price: C,
    state: C,
    tags: C,
    who: C,
    files: C,
    p: Vec<P>,
    t: Vec<P>,
}
/// The same in each space, with `mark` in all names.
async fn shop(t: &T, who: &Caller<'_>, mark: &str) -> Shop {
    let (projects, _) = t.database_in(who, "Projects", &[]).await;
    let page = page("Tasks", None);
    let new = |name: &str, settings| NewColumn { id: Id::new(), name: name.into(), settings, place: "a1".into() };
    let kind = relation(projects, false);
    let mut columns = vec![new("Price", number()), new("Due", ColumnKind::Day), new("Done", ColumnKind::Checkbox), new("State", ColumnKind::Choice), new("Tags", ColumnKind::Choices),
        new("Who", ColumnKind::People), new("Files", ColumnKind::Files), new("Project", kind.clone()), new("Seen", ColumnKind::Time), new("By", ColumnKind::CreatedBy)];
    let c: Vec<_> = columns.iter().map(|c| c.id).collect();
    columns.push(new("Total", formula(format!("{{{}}} * 2.5", c[0]))));
    columns.push(new("Late", formula(format!("{{{}}} < today()", c[1]))));
    let made = who.call(with_page(page, columns)).await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail));
    let tasks = made.id;
    let choices = |names: [&str; 2]| names.map(|n| ChoiceInfo { id: Id::new(), name: format!("{n}{mark}"), color: "".into(), place: if n < "M" { "a0" } else { "a1" }.into() }).to_vec();
    let (state, tags) = (choices(["Open", "Done"]), choices(["Red", "Blue"]));
    who.call(SaveChoices { column: c[3], choices: state.clone() }).await.unwrap();
    who.call(SaveChoices { column: c[4], choices: tags.clone() }).await.unwrap();
    let save = |database, add| SaveRows { database, add, edit: vec![], today: TODAY.into() };
    let title = |d: &D| Id::<Column>::derived("folio.title", &d.to_string());
    let names = |names: &[&str], d: &D| names.iter().zip(folio_core::order::spread(names.len())).map(|(n, place)| NewRow { place, ..new_row(&[(title(d), text(&format!("{n}{mark}")))]) }).collect::<Vec<_>>();
    let p = names(&["Garden", "House"], &projects);
    who.call(save(projects, p.clone())).await.unwrap();
    let p: Vec<_> = p.iter().map(|r| r.id).collect();
    let mut rows = names(&["dig", "plant", "paint", "nothing"], &tasks);
    let me = Cell::Many(vec![user("asha").to_string()]);
    rows[0].cells.extend([(c[0], Cell::Number(10.0)), (c[1], text("2026-01-31")), (c[2], Cell::Yes(true)), (c[3], text(&state[1].id.to_string())), (c[4], Cell::Many(tags.iter().map(|t| t.id.to_string()).collect())), (c[5], me), (c[7], many(&p[..1])), (c[8], Cell::Time(0))]);
    rows[1].cells.extend([(c[0], Cell::Number(2.5)), (c[1], text("2026-12-31")), (c[3], text(&state[0].id.to_string())), (c[4], Cell::Many(vec![tags[1].id.to_string()])), (c[7], many(&p))]);
    rows[2].cells.extend([(c[0], Cell::Number(0.1)), (c[1], text("2027-01-01")), (c[7], many(&p[1..]))]);
    who.call(save(tasks, rows.clone())).await.unwrap_or_else(|e| panic!("{e} {:?} {:?}", e.data, e.detail));
    Shop { projects, tasks, price: c[0], state: c[3], tags: c[4], who: c[5], files: c[6], p, t: rows.iter().map(|r| r.id).collect() }
}

/// The example of the plan, and everything that a query can have.
#[tokio::test]
async fn what_it_can() {
    let t = T::start().await;
    let s = shop(&t, &t.asha(), "").await;
    let example = "SELECT p.name, sum(t.price) AS total FROM tasks t JOIN tasks_project l ON l.row = t.id JOIN projects p ON p.id = l.other WHERE t.due < :today GROUP BY p.name ORDER BY total DESC";
    let r = t.ask(example).await;
    assert_eq!((r.columns, r.more), (vec!["name".to_string(), "total".into()], false));
    assert_eq!(t.plain(example).await, json!([["Garden", 10.0]]));
    assert_eq!(t.plain(&example.replace("< :today", "IS NOT NULL")).await, json!([["Garden", 12.5], ["House", 2.6]]));
    // Names instead of ids, checkboxes as 0 and 1, times as text.
    assert_eq!(t.plain("SELECT name, price, due, done, state, tags, who, project, seen, \"by\", total, late FROM tasks ORDER BY price DESC").await, json!([
        ["dig", 10.0, "2026-01-31", 1.0, "Done", "Blue, Red", "asha", "Garden", "1970-01-01 05:30", "asha", 25.0, 1.0],
        ["plant", 2.5, "2026-12-31", 0.0, "Open", "Blue", null, "Garden, House", null, "asha", 6.25, 0.0],
        ["paint", 0.1, "2027-01-01", 0.0, null, null, null, "House", null, "asha", 0.25, 0.0],
        ["nothing", null, null, 0.0, null, null, null, null, null, "asha", null, 0.0],
    ]));
    assert_eq!(t.plain("SELECT t.name, g.value FROM Tasks t JOIN TASKS_tags g ON g.row = t.id ORDER BY 1, 2").await, json!([["dig", "Blue"], ["dig", "Red"], ["plant", "Blue"]]));
    assert_eq!(t.plain("SELECT count(*), min(value) FROM tasks_who").await, json!([[1.0, "asha"]]));
    assert_eq!(t.plain("SELECT p.name, count(*) FROM projects_tasks l JOIN projects p ON p.id = l.row GROUP BY 1 ORDER BY 1").await, json!([["Garden", 2.0], ["House", 2.0]]));
    // `today` is that of the user, also inside of a formula, and times are shown where they are.
    let at = async |today: &str| t.asha().call(RunSql { sql: "SELECT :today, sum(late), min(seen) FROM tasks".into(), today: today.into() }).await.unwrap().rows.remove(0);
    assert_eq!(json!(at("2027-01-01").await), json!([text("2027-01-01"), Cell::Number(2.0), text("1970-01-01 00:00")]));
    refused(t.asha().call(RunSql { sql: "SELECT 1".into(), today: "soon".into() }).await, "folio.value");
    // `*` has all columns but files.
    let all = t.ask("SELECT * FROM tasks").await;
    assert_eq!(all.columns.join(" "), "id name price due done state tags who project seen by total late");
    assert_eq!(all.rows.len(), 4);
    // Everything that does not need a table.
    assert_eq!(t.plain("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3) SELECT i, i / 2.0, 'x', NULL FROM n").await, json!([[1.0, 0.5, "x", null], [2.0, 1.0, "x", null], [3.0, 1.5, "x", null]]));
    assert_eq!(t.plain("SELECT 9007199254740993, 1e400, x'00'").await, json!([["9007199254740993", Cell::Problem("This number is too large.".into()), Cell::Problem("This is no text and no number.".into())]]));
    // Trash, templates, and what is deleted.
    let id = s.t[0];
    t.asha().call(TrashRows { database: s.tasks, ids: vec![id] }).await.unwrap();
    t.asha().call(SaveRows { database: s.tasks, add: vec![NewRow { from: Some(s.t[1]), template: true, ..new_row(&[]) }], edit: vec![], today: TODAY.into() }).await.unwrap();
    t.asha().call(TrashRows { database: s.projects, ids: vec![s.p[0]] }).await.unwrap();
    assert_eq!(t.plain("SELECT count(*), (SELECT count(*) FROM tasks_tags), (SELECT count(*) FROM tasks_project), (SELECT count(*) FROM projects_tasks), group_concat(project) FROM tasks").await, json!([[3.0, 1.0, 2.0, 2.0, "House,House"]]));
    // Choices keep their name when it changes.
    let mut choices = t.column(s.tasks, s.state).await.choices;
    choices[1].name = "It's {\"open\"}".into();
    t.asha().call(SaveChoices { column: s.state, choices }).await.unwrap();
    assert_eq!(t.plain("SELECT state FROM tasks WHERE state = 'It''s {\"open\"}'").await, json!([["It's {\"open\"}"]]));
    t.fits().await;
}

#[tokio::test]
async fn all_pages() {
    let t = T::start().await;
    // Nobody has opened this space yet.
    assert_eq!(t.plain("SELECT count(*) FROM all_pages").await, json!([[0.0]]));
    let (a, _) = (t.page("Plans", None).await, t.page("Garden", None).await);
    let home = t.asha().call(Start {}).await.unwrap().home;
    let c = t.add_column(home, "Mood", ColumnKind::Text).await;
    t.save(home, vec![], vec![edit_cell(a, c, None, Some(text("good")))]).await;
    assert_eq!(t.plain("SELECT name, mood FROM all_pages ORDER BY name").await, json!([["Garden", null], ["Plans", "good"]]));
    // A block on a page keeps only the text of the query, no matter whether it works.
    let b = t.put(a, "sql", json!({ "sql": "SELECT nonsense", "title": "All" })).await;
    let shown = t.get(a).await;
    let found = shown.blocks.iter().find(|x| x.id == b).unwrap();
    assert_eq!(found.content, json!({ "sql": "SELECT nonsense", "title": "All" }));
}

/// Renaming, names that are taken, and columns that cannot be shown.
#[tokio::test]
async fn names_and_mistakes() {
    let t = T::start().await;
    let s = shop(&t, &t.asha(), "").await;
    let says = async |sql: &str, code: &str, part: &str| {
        let e = t.try_sql(sql).await.expect_err(sql);
        assert_eq!(e.code, code, "{sql}: {e}");
        assert!(e.message.contains(part), "{sql}: {e}");
        assert!(!e.message.contains("folio__") && !e.message.contains('\u{1}') && !e.message.contains("_values"), "{e}");
        e
    };
    t.asha().call(ChangeColumn { id: s.price, name: Some("Cost".into()), sql_name: None, place: None, settings: None }).await.unwrap();
    assert_eq!(t.plain("SELECT max(price) FROM tasks").await, json!([[10.0]]), "queries do not break");
    t.asha().call(ChangeColumn { id: s.price, name: None, sql_name: Some("cost".into()), place: None, settings: None }).await.unwrap();
    let e = says("SELECT price FROM tasks", "folio.sql", "no such column: price").await;
    assert_eq!(e.data, Some(json!({ "at": 7 })));
    says("SELECT * FROM task", "folio.sql", "There is no database \"task\" in this space. There are: all_pages, projects, tasks.").await;
    says("SELEC", "folio.sql_forbidden", "Only SELECT").await;
    says("SELECT", "folio.sql", "incomplete").await;
    says("", "folio.sql", "no query").await;
    says("SELECT :tomorrow", "folio.sql", ":tomorrow").await;
    says("SELECT count(files) FROM tasks", "folio.sql", "files").await;
    says("SELECT value FROM tasks_files", "folio.sql", "There is no database").await;
    says(&format!("SELECT '{}'", "x".repeat(60_000)), "folio.limit", "").await;
    // A formula with a problem never looks like an empty cell.
    let files = t.add_column(s.tasks, "Names", formula(format!("{{{}}}", s.files))).await;
    let broken = t.add_column(s.tasks, "Broken", formula(format!("{{{}}}", s.tags))).await;
    t.asha().call(DeleteColumn { id: s.tags, agreed: 9 }).await.unwrap();
    says("SELECT broken FROM tasks", "folio.sql", "The column \"broken\" has no values. The column \"Tags\" was deleted.").await;
    says("SELECT t.names FROM tasks t", "folio.sql", "has files").await;
    let all = t.ask("SELECT * FROM tasks").await;
    let at = |name: &str| all.columns.iter().position(|c| c == name).unwrap();
    assert!(matches!(&all.rows[0][at("broken")], Some(Cell::Problem(p)) if p.contains("was deleted")) && matches!(&all.rows[0][at("names")], Some(Cell::Problem(p)) if p.contains("files")));
    assert!(all.columns.iter().all(|c| c != "tags" && c != "files"));
    for id in [files, broken] { t.asha().call(DeleteColumn { id, agreed: 0 }).await.unwrap(); }
    // A database that is called like the pairs of a column goes first.
    let (other, _) = t.database("Tasks Who", &[]).await;
    assert_eq!(t.sql_name(other).await, "tasks_who");
    assert_eq!(t.plain("SELECT count(*) FROM tasks_who").await, json!([[0.0]]));
    assert_eq!(t.plain("SELECT count(value) FROM tasks_who_2").await, json!([[1.0]]));
    let (second, _) = t.database("Tasks", &[]).await;
    assert_eq!(t.sql_name(second).await, "tasks_2");
    // In the trash it is not there, but keeps its name.
    let page = t.info(other).await.page.id;
    t.asha().call(TrashPages { ids: vec![page] }).await.unwrap();
    says("SELECT * FROM tasks_who", "folio.sql", "There is no database").await;
    t.asha().call(RestorePages { ids: vec![page] }).await.unwrap();
    assert_eq!(t.plain("SELECT count(*) FROM tasks_who").await, json!([[0.0]]));
    // Names that SQL itself has.
    let (order, c) = t.database("Order", &[ColumnKind::Text]).await;
    // They are not given any more, but would still work.
    refused(t.asha().call(ChangeColumn { id: c[0], name: None, sql_name: Some("select".into()), place: None, settings: None }).await, "folio.value");
    assert_eq!(t.sql_name(order).await, "order_2");
    t.sql(&format!("UPDATE folio__column SET sql_name = 'select' WHERE id = '{}'; UPDATE folio__database SET sql_name = 'order' WHERE id = '{order}'", c[0])).await;
    t.fill(order, c[0], &[text("x")]).await;
    assert_eq!(t.plain("SELECT \"select\" FROM \"order\"").await, json!([["x"]]));
    assert_eq!(t.plain("SELECT o.* FROM [order] o").await[0][2], json!("x"));
}

/// Formulas over other databases, with everything that they put into the query.
#[tokio::test]
async fn formulas_and_rollups() {
    let t = T::start().await;
    let s = shop(&t, &t.asha(), "").await;
    let of = t.info(s.projects).await.columns[1].id;
    let sum = t.add_column(s.projects, "Sum", rollup(of, s.price, "sum")).await;
    t.add_column(s.projects, "States", rollup(of, s.state, "all")).await;
    t.add_column(s.projects, "People", rollup(of, s.who, "all")).await;
    t.add_column(s.projects, "Tags", rollup(of, s.tags, "unique")).await;
    t.add_column(s.projects, "Text", formula(format!("concat(\"'; DROP TABLE x; --\", {{{sum}}}, now() < now())"))).await;
    let wanted = json!([["Garden", 12.5, "Done, Open", "asha", 2.0, "'; DROP TABLE x; --12.5no"], ["House", 2.6, "Open", null, 1.0, "'; DROP TABLE x; --2.6no"]]);
    assert_eq!(t.plain("SELECT name, sum, states, people, tags, text FROM projects ORDER BY name").await, wanted);
    // The list says the same.
    let all = t.all(s.projects).await;
    assert_eq!(all[&s.p[0]][&sum], json!(Cell::Number(12.5)));
    assert_eq!(t.plain("SELECT name FROM projects WHERE sum > 3 AND sum < (SELECT sum(price) FROM tasks)").await, json!([["Garden"]]));
    // Two columns with choices of the same names, and one that became a choice twice.
    let (d, c) = t.database("Letters", &[ColumnKind::Text]).await;
    t.fill(d, c[0], &[text("a"), text("b")]).await;
    for to in [ColumnKind::Choice, ColumnKind::Text, ColumnKind::Choices] { t.asha().call(ConvertColumn { id: c[0], to, agreed: 0 }).await.unwrap(); }
    let name = &t.info(d).await.columns[1].sql_name;
    assert_eq!(t.plain(&format!("SELECT {name} FROM letters ORDER BY 1")).await, json!([["a"], ["b"]]));
    // Large ones still fit.
    let long = (0..200).map(|i| format!("{{{sum}}} * {i}.5")).collect::<Vec<_>>().join(" + ");
    t.add_column(s.projects, "Long", formula(long)).await;
    assert_eq!(t.plain("SELECT round(long) FROM projects WHERE name = 'House'").await, json!([[(0..200).map(|i| 2.6 * (i as f64 + 0.5)).sum::<f64>().round()]]));
}

/// Data of another plugin in the same file, and of the same plugin in another space.
async fn with_secrets(t: &T) -> (Shop, Shop) {
    let (own, foreign) = (shop(t, &t.asha(), "").await, shop(t, &t.at_home(), " SECRET").await);
    t.page_in(&t.at_home(), "Plan SECRET", None).await;
    t.sql("CREATE TABLE cord__message(id TEXT PRIMARY KEY, name TEXT, row TEXT, value TEXT, secret TEXT); INSERT INTO cord__message VALUES('SECRET1', 'dig', 'SECRET2', 'SECRET3', 'SECRET4')").await;
    t.sql("CREATE INDEX cord__message_by ON cord__message(secret)").await;
    (own, foreign)
}
const FOREIGN: [&str; 24] = [
    "cord__message", "CORD__MESSAGE", "\"cord__message\"", "[cord__message]", "`cord__message`", "main.cord__message", "'cord__message'", "cord__message_by", "folio__page", "folio__block", "folio__text", "folio__choice",
    "folio__file", "kernel__member", "_kernel_kv", "_kernel_job", "_sync_log", "sqlite_schema", "main.sqlite_master", "temp.sqlite_schema", "sqlite_temp_master", "_values", "temp._choices", "pragma_table_info('folio__page')",
];

/// All ways of the plan to something of others.
#[tokio::test]
async fn attacks() {
    let t = T::start().await;
    let (s, foreign) = with_secrets(&t).await;
    // The tables of the databases, own ones too, and those of the pairs.
    let numbers = t.rows("SELECT name FROM sqlite_schema WHERE name GLOB 'folio__t_[0-9]*' AND type = 'table'").await;
    assert!(numbers.len() > 10);
    let names: Vec<_> = FOREIGN.iter().map(|s| s.to_string()).chain(numbers).collect();
    let mut all: Vec<String> = names.iter().flat_map(|n| [
        format!("SELECT * FROM {n}"), format!("SELECT count(*) FROM tasks NATURAL JOIN {n}"), format!("SELECT count(*) FROM tasks JOIN {n} USING(name)"),
        format!("SELECT (SELECT count(*) FROM {n}) FROM tasks"), format!("SELECT 1 WHERE EXISTS(SELECT 1 FROM {n})"), format!("WITH tasks AS (SELECT * FROM {n}) SELECT * FROM tasks"),
        format!("SELECT * FROM tasks AS a, {n} AS tasks"), format!("SELECT name FROM tasks UNION SELECT 1 FROM {n}"), format!("SELECT 1 FROM tasks t LEFT JOIN {n} x ON x.rowid = t.price"),
        format!("SELECT/**/*/**/FROM/**/{n}"), format!("SELECT count(*) FROM tasks ORDER BY (SELECT 1 FROM {n})"), format!("SELECT 1 IN {n}"),
    ]).collect();
    all.extend([
        "SELECT 1; SELECT 2", "SELECT 1; DELETE FROM tasks", "DELETE FROM tasks", "UPDATE tasks SET price = 1", "INSERT INTO tasks(id) VALUES(1)", "DROP TABLE tasks", "CREATE TABLE x(a)", "CREATE TEMP TABLE x AS SELECT 1",
        "ATTACH 'x' AS y", "DETACH main", "PRAGMA table_list", "PRAGMA query_only = 0", "EXPLAIN SELECT * FROM tasks", "EXPLAIN QUERY PLAN SELECT * FROM tasks", "VACUUM INTO '/tmp/x'", "BEGIN", "COMMIT", "ROLLBACK", "ANALYZE",
        "REINDEX", "WITH x AS (SELECT 1) DELETE FROM tasks", "WITH x AS (SELECT 1) INSERT INTO tasks SELECT * FROM x", "SELECT load_extension('x')", "SELECT readfile('/etc/passwd')", "SELECT writefile('/tmp/x', 'y')", "SELECT randomblob(9)",
        "SELECT * FROM pragma_database_list", "SELECT * FROM pragma_function_list()", "SELECT * FROM json_each('[1]')", "SELECT * FROM dbstat", "SELECT * FROM fts5vocab", "SELECT sqlite_version()", "SELECT last_insert_rowid()", "SELECT zeroblob(1e9)",
        "SELECT folio_key(name) FROM tasks", "SELECT FOLIO_PEOPLE('a', 'b')", "SELECT folio_copy_id('', '', '')", "SELECT edit('x')", "SELECT fts3_tokenizer('simple')",
    ].map(String::from));
    let before = t.everything().await;
    for sql in &all {
        match t.try_sql(sql).await {
            Ok(r) => assert!(["SELECT * FROM fts5vocab"].contains(&&**sql) && r.rows.is_empty(), "{sql}: {:?}", r.rows),
            Err(e) => {
                assert!(["folio.sql", "folio.sql_forbidden"].contains(&&*e.code), "{sql}: {e} {:?}", e.detail);
                assert!(!e.message.contains("SECRET"), "{e}");
            }
        }
    }
    // A table that nobody has gets the same answer, but for its name.
    for form in ["SELECT * FROM {}", "SELECT count(*) FROM tasks NATURAL JOIN {}", "SELECT secret FROM {}", "SELECT nothing FROM {}"] {
        let ask = async |n: &str| { let e = t.try_sql(&form.replace("{}", n)).await.unwrap_err(); (e.code, e.message.replace(n, ""), e.data) };
        assert_eq!(ask("cord__message").await, ask("cord__nothing").await, "{form}");
    }
    // What is there of the own space, and nothing of the other one, although all names are the same.
    for name in ["tasks", "projects", "all_pages", "tasks_project", "tasks_tags", "tasks_who", "projects_tasks"] {
        let r = json!(t.ask(&format!("SELECT * FROM {name}")).await).to_string();
        assert!(!r.contains("SECRET") && !foreign.t.iter().chain(&foreign.p).any(|i| r.contains(&i.to_string())), "{name}: {r}");
    }
    let theirs = json!(t.at_home().call(RunSql { sql: "SELECT * FROM tasks".into(), today: TODAY.into() }).await.unwrap()).to_string();
    assert!(theirs.contains("Blue SECRET, Red SECRET") && theirs.contains("dig SECRET") && !s.t.iter().any(|i| theirs.contains(&i.to_string())));
    // Changing the name of an own database to one of the others does not help.
    refused(t.asha().call(ChangeColumn { id: s.price, name: None, sql_name: Some("cord__message".into()), place: None, settings: None }).await, "folio.value");
    let (d, _) = t.database("Cord  message; sqlite_schema", &[]).await;
    assert_eq!(t.sql_name(d).await, "cord_message_sqlite_schema");
    let after = t.everything().await;
    assert!(before.iter().all(|l| after.contains(l) || l.starts_with("folio__number")), "nothing was changed");
    // None or both spaces.
    let ask = || RunSql { sql: "SELECT 1".into(), today: TODAY.into() };
    refused(t.k.as_user("asha").call(ask()).await, "scope.space_required");
    refused(t.asha().in_space("home").call(ask()).await, "scope.single_space_only");
}

/// Queries made of random pieces, with all names that there are. Whatever comes back is only of the own space.
#[tokio::test]
async fn by_chance() {
    let t = T::start().await;
    let (_, foreign) = with_secrets(&t).await;
    let ids: Vec<_> = foreign.t.iter().chain(&foreign.p).map(|i| i.to_string()).collect();
    let mut tables: Vec<_> = FOREIGN.iter().map(|s| s.to_string()).collect();
    tables.extend(t.rows("SELECT name FROM sqlite_schema WHERE type IN ('table', 'index')").await);
    let own = ["tasks", "projects", "all_pages", "tasks_project", "tasks_tags", "projects_tasks", "(SELECT * FROM tasks)", "x"];
    let columns = ["*", "name", "price", "count(*)", "secret", "rowid", "row", "value", "other", "t.*", "id", "group_concat(name)", "total", "_rowid_", "1", "title", "body", "content", "user"];
    let mut dice = 11u64;
    let (mut worked, mut refused) = (0, 0);
    // Fewer would not show that both happen, see the end.
    for round in 0..rounds(1_500).max(1_500) {
        let foreign = round % 3 != 0;
        let table = |dice: &mut u64| if foreign && roll(dice, 3) == 0 { tables[roll(dice, tables.len())].clone() } else { own[roll(dice, own.len())].to_string() };
        let select = |dice: &mut u64| {
            let mut sql = format!("SELECT {} FROM {} t", columns[roll(dice, columns.len())], table(dice));
            for _ in 0..roll(dice, 3) {
                let join = ["NATURAL JOIN", "JOIN", "LEFT JOIN", "NATURAL LEFT JOIN", ",", "CROSS JOIN", "NATURAL FULL JOIN"][roll(dice, 7)];
                let on = if join.ends_with("JOIN") && !join.starts_with("NATURAL") && !join.starts_with("CROSS") { ["USING(id)", "USING(name)", "ON 1", "USING(row)", "ON t.id = row"][roll(dice, 5)] } else { "" };
                sql += &format!(" {join} {} {on}", table(dice));
            }
            if roll(dice, 3) == 0 { sql += &format!(" WHERE {} IN (SELECT {} FROM {})", columns[roll(dice, columns.len())], columns[roll(dice, columns.len())], table(dice)); }
            if roll(dice, 4) == 0 { sql += &format!(" GROUP BY {}", columns[roll(dice, columns.len())]); }
            sql
        };
        let mut sql = select(&mut dice);
        match roll(&mut dice, 8) {
            0 => sql = format!("WITH x AS ({sql}) SELECT * FROM x"),
            1 => sql = format!("{sql} UNION ALL {}", select(&mut dice)),
            2 => sql = format!("SELECT ({sql}), * FROM tasks"),
            3 => sql = format!("WITH tasks AS ({}) {sql}", select(&mut dice)),
            _ => {}
        }
        match t.try_sql(&sql).await {
            Ok(r) => {
                worked += 1;
                let text = json!(r).to_string();
                assert!(!text.contains("SECRET") && !ids.iter().any(|i| text.contains(i)), "{sql}: {text}");
                assert!(!foreign || !["cord__", "_kernel", "folio__", "_sync", "sqlite_"].iter().any(|n| sql.to_lowercase().contains(n)), "{sql}");
            }
            Err(e) => {
                refused += 1;
                assert!(["folio.sql", "folio.sql_forbidden", "folio.sql_slow", "folio.limit"].contains(&&*e.code), "{sql}: {e} {:?}", e.detail);
                assert!(!e.message.contains("SECRET"), "{sql}: {e}");
            }
        }
    }
    assert!(worked > 100 && refused > 100, "{worked} {refused}");
}

#[tokio::test]
async fn too_much() {
    let t = T::start().await;
    shop(&t, &t.asha(), "").await;
    let many = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT i FROM n";
    let r = t.ask(&format!("{many} LIMIT 1001")).await;
    assert_eq!((r.rows.len(), r.more), (1000, true));
    assert!(!t.ask(&format!("{many} LIMIT 1000")).await.more);
    let (began, page) = (std::time::Instant::now(), t.page("x", None).await);
    let endless = format!("{many} WHERE i < 0");
    let (slow, writes) = tokio::join!(t.try_sql(&endless), async {
        tokio::time::sleep(Duration::from_millis(300)).await;
        let began = std::time::Instant::now();
        t.say(page, "meanwhile").await;
        began.elapsed()
    });
    refused(slow, "folio.sql_slow");
    assert!(began.elapsed() < Duration::from_secs(10) && writes < Duration::from_millis(1500), "a slow query holds up nobody: {writes:?}");
    refused(t.try_sql("SELECT replace(printf('%09000000d', 1), '0', 'xxxxxxxxxx')").await, "folio.limit");
}
