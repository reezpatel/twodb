//! Formulas and rollups, calculated by a plain SQLite.
use folio_api::{Column as Name, ColumnKind as K, Database};
use folio_core::{cell::{self, Is}, day::Today, formula::{self, Type}, functions::FUNCTIONS, make::{Base, Bases, Known, Maker, Stop, What}, query::{self, At, Column, Links, Sql}};
use rusqlite::{Connection, functions::FunctionFlags, params_from_iter, types::{Value as V, ValueRef}};
use std::{collections::BTreeMap, rc::Rc};
use twodb_contract::{Id, Result, Value};

type C = Id<Name>;
fn id<T>(name: &str) -> Id<T> {
    Id::derived("test", name)
}
fn number() -> K {
    K::Number { decimals: 2, unit: "€".into() }
}

fn db() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    for (name, count, f) in FUNCTIONS {
        c.create_scalar_function(name, count as i32, FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC, move |x| {
            let values: Vec<_> = (0..x.len()).map(|i| match x.get_raw(i) {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(n) => Value::Integer(n),
                ValueRef::Real(n) => Value::Real(n),
                ValueRef::Text(t) => Value::Text(String::from_utf8(t.to_vec()).unwrap()),
                ValueRef::Blob(b) => Value::Blob(b.to_vec()),
            }).collect();
            f(&values).map(raw).map_err(|e| rusqlite::Error::UserFunctionError(format!("{name}: {e} {:?}", e.detail).into()))
        }).unwrap();
    }
    c
}
fn raw(v: Value) -> V {
    match v {
        Value::Null => V::Null,
        Value::Integer(n) => V::Integer(n),
        Value::Real(n) => V::Real(n),
        Value::Text(t) => V::Text(t),
        Value::Blob(b) => V::Blob(b),
    }
}
fn ask(c: &Connection, s: query::Statement) -> Vec<Vec<Value>> {
    let mut q = c.prepare(&s.sql).unwrap_or_else(|e| panic!("{e}: {}", s.sql));
    let n = q.column_count();
    let rows = q.query_map(params_from_iter(s.values.into_iter().map(raw)), |r| (0..n).map(|i| r.get::<_, V>(i)).collect::<rusqlite::Result<Vec<_>>>()).unwrap();
    rows.map(|r| r.unwrap_or_else(|e| panic!("{e}: {}", s.sql)).into_iter().map(|v| match v {
        V::Null => Value::Null,
        V::Integer(n) => Value::Integer(n),
        V::Real(n) => Value::Real(n),
        V::Text(t) => Value::Text(t),
        V::Blob(b) => Value::Blob(b),
    }).collect()).collect()
}

/// "Tasks" is `folio__t_1` and has projects, "Projects" is `folio__t_2`, and the pairs are in `folio__t_3`.
struct Space {
    bases: BTreeMap<Id<Database>, Rc<Base>>,
}
impl Bases for Space {
    fn base(&self, id: Id<Database>) -> Result<Option<Rc<Base>>> {
        Ok(self.bases.get(&id).cloned())
    }
}
fn known(name: &str, kind: K, at: At) -> Known {
    Known { id: id(name), name: name.into(), kind, at }
}
/// Names of columns between `[` and `]` become their ids.
fn ids(text: &str) -> String {
    let mut out = String::new();
    for (i, part) in text.split(['[', ']']).enumerate() {
        out += &if i % 2 == 0 { part.to_string() } else { format!("{{{}}}", id::<Name>(part)) };
    }
    out
}
fn formula(name: &str, text: &str) -> Known {
    known(name, K::Formula { text: ids(text) }, At::Calc)
}
fn rollup(name: &str, relation: &str, column: &str, how: &str) -> Known {
    known(name, K::Rollup { relation: id(relation), column: id(column), how: how.into() }, At::Calc)
}
fn relation(to: &str, other: &str) -> K {
    K::Relation { database: id(to), other: id(other), one: false }
}
fn space(tasks: Vec<Known>, projects: Vec<Known>) -> Space {
    let first = Links::is_first(id("Projects of"), id("Tasks of"));
    let mut a = vec![
        known("Name", K::Title, At::Number(1)), known("Price", number(), At::Number(2)), known("Done", K::Checkbox, At::Number(3)), known("Day", K::Day, At::Number(4)), known("Time", K::Time, At::Number(5)),
        known("Status", K::Choice, At::Number(6)), known("Empty", K::Text, At::Number(7)), known("Projects of", relation("Projects", "Tasks of"), At::Links(Links { pairs: 3, first, table: 2, title: 1, there: true })),
        known("By", K::CreatedBy, At::Fixed("created_by")), known("Tags", K::Choices, At::Pairs(4)),
    ];
    let mut b = vec![known("Project", K::Title, At::Number(1)), known("Tasks of", relation("Tasks", "Projects of"), At::Links(Links { pairs: 3, first: !first, table: 1, title: 1, there: true }))];
    a.extend(tasks);
    b.extend(projects);
    let base = |number, columns| Rc::new(Base { number, columns, deleted: vec![(id("Old"), "Old".into())] });
    Space { bases: [(id("Tasks"), base(1, a)), (id("Projects"), base(2, b))].into() }
}
fn filled() -> Connection {
    let c = db();
    let more = "place TEXT, trashed_at INTEGER, template INTEGER DEFAULT 0, copying INTEGER DEFAULT 0, created_by TEXT DEFAULT 'u2'";
    let (row, other) = if Links::is_first(id("Projects of"), id("Tasks of")) { ("row", "other") } else { ("other", "row") };
    c.execute_batch(&format!(
        "CREATE TABLE folio__t_1(id TEXT PRIMARY KEY, {more}, c_1 TEXT, c_2 REAL, c_3 INTEGER, c_4 TEXT, c_5 INTEGER, c_6 TEXT, c_7 TEXT);
         CREATE TABLE folio__t_2(id TEXT PRIMARY KEY, {more}, c_1 TEXT);
         CREATE TABLE folio__t_3(row TEXT, other TEXT, PRIMARY KEY(row, other)) WITHOUT ROWID;
         CREATE TABLE folio__t_4(row TEXT, value TEXT, PRIMARY KEY(row, value)) WITHOUT ROWID;
         CREATE TABLE folio__choice(id TEXT, name TEXT, place TEXT);
         INSERT INTO folio__choice VALUES('c1', 'Done', 'a'), ('c2', 'Open', 'b'), ('c3', 'Done', 'c');
         INSERT INTO folio__t_1(id, place, trashed_at, template, c_1, c_2, c_3, c_4, c_5, c_6) VALUES
           ('1', 'b', NULL, 0, 'Müsli', 2.5, 1, '2026-01-31', 1798740000000, 'c1'), ('2', 'a', NULL, 0, 'apple', 0.1, NULL, '2026-12-31', NULL, 'c2'),
           ('3', 'c', 5, 0, 'gone', 100, 1, '2020-01-01', NULL, 'c1'), ('4', 'd', NULL, 1, 'template', 100, 1, NULL, NULL, NULL), ('5', 'e', NULL, 0, NULL, NULL, NULL, NULL, NULL, 'c3');
         INSERT INTO folio__t_4 VALUES('1', 'c3'), ('1', 'c2'), ('2', 'c1'), ('2', 'c2');
         INSERT INTO folio__t_2(id, place, c_1) VALUES('p', 'a', 'P'), ('q', 'b', 'Q'), ('z', 'c', 'Z');
         INSERT INTO folio__t_3({row}, {other}) VALUES('1', 'p'), ('2', 'p'), ('3', 'p'), ('4', 'p'), ('5', 'p'), ('1', 'q');"
    )).unwrap();
    c
}
fn today() -> Today {
    Today::new("2026-12-31 Asia/Kolkata").unwrap()
}
/// The column of a row, and its type.
fn result(s: &Space, base: &str, row: &str, column: &str) -> (Option<Type>, Option<Is>) {
    let base = &s.bases[&id(base)];
    let calc = Maker::new(s).all(base).unwrap().remove(&id(column)).unwrap();
    let gives = calc.gives;
    let columns = [Column { id: id(column), kind: gives.map_or(K::Formula { text: "".into() }, Type::like), at: At::Calc, order: String::new(), calc: Some(calc) }];
    let mut sql = Sql::new(&columns, today(), id("u1"));
    sql.people = query::people(&[("u1".into(), "Asha".into()), ("u2".into(), "Bob".into())]);
    let statement = sql.finish(&format!("SELECT 0{} FROM folio__t_{} r WHERE id = '{row}'", query::cells_sql(&columns), base.number)).unwrap();
    let values = ask(&filled(), statement).remove(0);
    (gives, query::cells(&columns, values.into_iter().skip(1)).unwrap().pop().map(|c| c.1))
}
fn t(text: &str) -> Option<Is> {
    Some(Is::Text(text.into()))
}
fn n(n: f64) -> Option<Is> {
    Some(Is::Number(n))
}

#[test]
fn results() {
    let yes = || Some(Is::Yes);
    // 2027-01-01 00:00 in Kolkata is 1798741800000.
    for (text, one, empty) in [
        // Numbers
        ("1 + 2 * 3 - 4 / 2", n(5.0), n(5.0)), ("(1 + 2) * 3", n(9.0), n(9.0)), ("0.1 + 0.2", n(0.3), n(0.3)), ("-[Price] * 2", n(-5.0), None), ("--1", n(1.0), n(1.0)), ("8 / 2 / 2", n(2.0), n(2.0)),
        ("1 / 0", None, None), ("[Price] / 0", None, None), ("[Price] + 1", n(3.5), None), ("0 * -1", n(0.0), n(0.0)), ("mod(-7, 3)", n(2.0), n(2.0)), ("mod(7, 0)", None, None), ("7 / 2", n(3.5), n(3.5)),
        ("round(1.005, 2)", n(1.01), n(1.01)), ("round(-2.5)", n(-3.0), n(-3.0)), ("round(1234, -2)", n(1200.0), n(1200.0)), ("round([Price])", n(3.0), None), ("floor(-1.5)", n(-2.0), n(-2.0)), ("ceil(1.2)", n(2.0), n(2.0)), ("abs(-3)", n(3.0), n(3.0)),
        ("floor(0.1 * 3 * 10)", n(3.0), n(3.0)), ("min(3, [Price], 9)", n(2.5), n(3.0)), ("max(1, [Price])", n(2.5), n(1.0)), ("max([Price], [Price])", n(2.5), None),
        // Comparing
        ("[Price] > 2", yes(), None), ("[Price] < 2", None, None), ("[Price] != 2", yes(), yes()), ("[Price] = [Price]", yes(), yes()), ("[Name] = \"MUSLI\"", yes(), None), ("[Name] < \"n\"", yes(), None), ("not([Done])", None, yes()),
        ("not [Done] or [Price] > 1 and true", yes(), yes()), ("empty([Price])", None, yes()), ("empty([Done])", None, yes()), ("[Name] = \"\"", None, yes()), ("2 <= 2 and 2 >= 2 and 1 <> 2 and 1 == 1", yes(), yes()),
        ("if([Status] = \"Done\", 0, [Price] * 1.19)", n(0.0), n(0.0)), ("if([Done], \"yes\", \"\")", t("yes"), None), ("if([Done], 1)", n(1.0), None), ("if([Price] > 1, [Day], \"2026-01-01\")", t("2026-01-31"), t("2026-01-01")),
        ("[Done] = true", yes(), None), ("[Done] != [Done]", None, None),
        // Texts
        ("concat([Name], \" \", 1.50, \" \", [Done], [Day])", t("Müsli 1.5 yes2026-01-31"), t(" 1.5 no")), ("concat([Empty])", None, None), ("concat(\"a\")", t("a"), t("a")), ("upper([Name])", t("MÜSLI"), None), ("lower(\"ÄB\")", t("äb"), t("äb")),
        ("length([Name])", n(5.0), n(0.0)), ("contains([Name], \"us\")", yes(), None), ("contains([Name], [Empty])", None, None), ("replace([Name], \"s\", \"ß\")", t("Müßli"), None), ("replace(\"aaa\", \"\", \"b\")", t("aaa"), t("aaa")),
        ("replace(\"aaa\", \"a\", [Empty])", None, None), ("left([Name], 2)", t("Mü"), None), ("right([Name], 2)", t("li"), None), ("right([Name], 99)", t("Müsli"), None), ("left([Name], -1)", None, None), ("trim(\"  a \")", t("a"), t("a")), ("trim(\"  \")", None, None),
        ("\"it''s\"", t("it''s"), t("it''s")), ("'say \\'hi\\''", t("say 'hi'"), t("say 'hi'")), ("\"; DROP TABLE folio__t_1 --\"", t("; DROP TABLE folio__t_1 --"), t("; DROP TABLE folio__t_1 --")),
        ("[Status]", t("Done"), t("Done")), ("[Tags]", t("Open, Done"), None), ("[Projects of]", t("P, Q"), t("P")), ("[By]", t("Bob"), t("Bob")), ("\"\u{1}0;?1\"", t("\u{1}0;?1"), t("\u{1}0;?1")),
        // Days
        ("today()", t("2026-12-31"), t("2026-12-31")), ("dateadd([Day], 1, \"month\")", t("2026-02-28"), None), ("dateadd(\"2024-01-31\", 1, \"months\")", t("2024-02-29"), t("2024-02-29")), ("dateadd(today(), 1, \"day\")", t("2027-01-01"), t("2027-01-01")),
        ("dateadd(\"2024-02-29\", 1, \"Years\")", t("2025-02-28"), t("2025-02-28")), ("dateadd([Day], [Price], \"weeks\")", t("2026-02-14"), None), ("dateadd([Day], 99999999, \"days\")", None, None),
        ("datebetween([Day], today(), \"days\")", n(-334.0), None), ("datebetween(today(), [Day], \"months\")", n(11.0), None), ("datebetween(\"2026-12-31\", \"2027-01-01\", \"year\")", n(0.0), n(0.0)), ("dateadd([Day], -[Price], \"days\") < today()", yes(), None),
        ("year([Day])", n(2026.0), None), ("month([Time])", n(12.0), None), ("day([Time])", n(31.0), None), ("weekday(today())", n(4.0), n(4.0)), ("formatdate([Day], \"D MMMM YYYY\")", t("31 January 2026"), None), ("formatdate([Time], \"HH:mm\")", t("23:30"), None),
        ("concat([Time])", t("2026-12-31 23:30"), None), ("[Time] = today()", yes(), None), ("[Time] < \"2027-01-01\"", yes(), None), ("now() < dateadd(now(), 1, \"minute\")", yes(), yes()), ("dateadd([Time], 30, \"minutes\")", Some(Is::Time(1798741800000)), None),
        ("day(dateadd([Time], 1, \"hour\"))", n(1.0), None), ("min([Day], \"2026-01-01\")", t("2026-01-01"), t("2026-01-01")), ("datebetween([Time], dateadd([Time], 3, \"hours\"), \"minutes\")", n(-180.0), None),
    ] {
        let s = space(vec![formula("F", text)], vec![]);
        for (row, wanted) in [("1", one), ("5", empty)] {
            let (gives, found) = result(&s, "Tasks", row, "F");
            assert_eq!(found, wanted, "{text}, row {row}");
            let fits = match &found { None => true, Some(Is::Text(_)) => gives.unwrap() != Type::Number, Some(Is::Number(_)) => gives == Some(Type::Number), Some(Is::Yes) => gives == Some(Type::Checkbox), Some(Is::Time(_)) => gives == Some(Type::Time), x => panic!("{x:?}") };
            assert!(fits, "{text} gives {gives:?}");
        }
    }
    let large = result(&space(vec![formula("F", "10000000000 * 10000000000 * 10000000000 * 10000000000 * 10000000000")], vec![]), "Tasks", "1", "F").1;
    assert_eq!(large, n(1e50));
    let s = space(vec![formula("A", &["100000000000000"; 30].join(" * ")), formula("B", "[A] - [A]")], vec![]);
    assert_eq!(result(&s, "Tasks", "1", "A").1, Some(Is::Problem("This number is too large.".into())));
    // Never a crash, and never something that looks like a result by chance.
    result(&s, "Tasks", "1", "B");
}

#[test]
fn rollups() {
    // Of "P" there are three tasks: the others are in the trash or templates.
    for (column, how, p, q, none) in [
        ("Name", "count", n(3.0), n(1.0), n(0.0)), ("Name", "filled", n(2.0), n(1.0), n(0.0)), ("Name", "empty", n(1.0), n(0.0), n(0.0)), ("Name", "unique", n(2.0), n(1.0), n(0.0)), ("Price", "sum", n(2.6), n(2.5), None),
        ("Price", "average", n(1.3), n(2.5), None), ("Price", "smallest", n(0.1), n(2.5), None), ("Price", "largest", n(2.5), n(2.5), None), ("Day", "smallest", t("2026-01-31"), t("2026-01-31"), None), ("Day", "largest", t("2026-12-31"), t("2026-01-31"), None),
        ("Time", "largest", Some(Is::Time(1798740000000)), Some(Is::Time(1798740000000)), None), ("Done", "percent_checked", n(33.3333333333333), n(100.0), None), ("Done", "filled", n(1.0), n(1.0), n(0.0)),
        ("Name", "all", t("apple, Müsli"), t("Müsli"), None), ("Status", "all", t("Open, Done, Done"), t("Done"), None), ("Status", "unique", n(3.0), n(1.0), n(0.0)), ("Tags", "unique", n(3.0), n(2.0), n(0.0)), ("Tags", "filled", n(2.0), n(1.0), n(0.0)),
        ("Projects of", "unique", n(2.0), n(2.0), n(0.0)), ("Projects of", "all", t("P, P, Q, P"), t("P, Q"), None), ("Price", "all", t("0.1, 2.5"), t("2.5"), None), ("Twice", "sum", n(5.2), n(5.0), None), ("Twice", "unique", n(2.0), n(1.0), n(0.0)),
        ("By", "unique", n(1.0), n(1.0), n(0.0)), ("By", "all", t("Bob, Bob, Bob"), t("Bob"), None),
    ] {
        let s = space(vec![formula("Twice", "[Price] * 2")], vec![rollup("R", "Tasks of", column, how), formula("Again", "concat([R])")]);
        for (row, wanted) in [("p", p), ("q", q), ("z", none)] { assert_eq!(result(&s, "Projects", row, "R").1, wanted, "{how} of {column}, {row}"); }
        result(&s, "Projects", "p", "Again");
    }
    // Over the other side and back: what all tasks of my projects cost together.
    let s = space(vec![rollup("Back", "Projects of", "Sum", "sum"), formula("Share", "round([Price] / [Back] * 100)")], vec![rollup("Sum", "Tasks of", "Price", "sum")]);
    assert_eq!((result(&s, "Tasks", "1", "Back").1, result(&s, "Tasks", "2", "Back").1), (n(5.1), n(2.6)));
    assert_eq!(result(&s, "Tasks", "2", "Share").1, n(4.0));
}

fn why(s: &Space, base: &str, column: &str) -> (What, String, usize) {
    let base = &s.bases[&id(base)];
    let c = base.columns.iter().find(|c| c.id == id(column)).unwrap();
    match Maker::new(s).check(base, c) {
        Err(Stop::Why(w)) => (w.what, w.text, w.at),
        x => panic!("{x:?}"),
    }
}

#[test]
fn mistakes() {
    // `|` is where the mistake is.
    for (text, part) in [
        ("|", "Write a formula"), ("1 +|", "missing at the end"), ("1 |2", "missing before this"), ("|(1 + 2", "no )"), ("1 + 2|)", "closes nothing"), ("|foo(1)", "no function \"foo\""), ("|today", "bracket"), ("|round()", "1 or 2 values, not 0"), ("|mod(1)", "takes 2 values, not 1"),
        ("|today(1)", "no value"), ("1 + |\"a\"", "a text, but here has to be a number"), ("1 + |[Name]", "\"Name\" is a text"), ("|[Price] = \"a\"", ""), ("if(|[Price], 1, 2)", "a condition"), ("if([Done], 1, |\"a\")", "a text"), ("|\"abc", "no \" at its end"), ("|{abc}", "Choose a column"),
        ("|{abc", "not closed"), ("1 < 2 |< 3", "two values at a time"), ("|1.2.3", "Write a number"), ("|12abc", "apart"), ("[Done] |< [Done]", "only be equal"), ("dateadd([Day], 1, |\"parsecs\")", "days"), ("dateadd([Day], 1, |\"hours\")", "no hours"), ("dateadd(|\"soon\", 1, \"days\")", "a day is written like"),
        ("upper(|[Price])", "concat"), ("|“a”", "straight quotes"), ("1 |§ 2", "no meaning"), ("|, 1", "missing before"), ("|[Old] + 1", "\"Old\" was deleted"), ("|[Nothing]", "does not exist any more"), ("round(1 |2)", "a comma"), ("min(|[Name], 1)", "a number"),
    ] {
        let at = text.find('|').unwrap();
        let clean = text.replacen('|', "", 1);
        let s = space(vec![formula("F", &clean)], vec![]);
        let (what, said, found) = why(&s, "Tasks", "F");
        assert_eq!(what, What::Mistake, "{text}");
        assert!(said.to_lowercase().contains(&part.to_lowercase()), "{text}: {said}");
        if !part.is_empty() { assert_eq!(found, ids(&text[..at].to_string()).len(), "{text}: {said}"); }
        assert!(said.ends_with('.'), "{said}");
    }
    assert_eq!(formula::place("\"é😀\" + x", "\"é😀\" + ".len()), 8);
}

#[test]
fn circles_and_limits() {
    let circle = |s: &Space, base: &str, c: &str| { let (what, text, _) = why(s, base, c); assert_eq!(what, What::Circle, "{text}"); text };
    assert!(circle(&space(vec![formula("A", "[A] + 1")], vec![]), "Tasks", "A").contains("A, then A"));
    let s = space(vec![formula("A", "[B]"), formula("B", "if(true, 1, [C])"), formula("C", "[A]")], vec![]);
    for c in ["A", "B", "C"] { circle(&s, "Tasks", c); }
    // Over another database, and as the relation of a rollup never is one.
    let s = space(vec![rollup("Back", "Projects of", "Sum", "sum")], vec![rollup("Sum", "Tasks of", "Back", "sum")]);
    assert_eq!(circle(&s, "Tasks", "Back"), "These need each other: Back, then Sum, then Back.");
    // Ten in a row are fine, from whichever end they are made.
    for (steps, good) in [(10, true), (11, false)] {
        let all: Vec<_> = (0..steps).map(|i| formula(&format!("S{i}"), &if i == 0 { "1".to_string() } else { format!("[S{}] + 1", i - 1) })).collect();
        for turned in [false, true] {
            let mut all = all.clone();
            if turned { all.reverse(); }
            let s = space(all, vec![]);
            let last = &Maker::new(&s).all(&s.bases[&id("Tasks")]).unwrap()[&id(&format!("S{}", steps - 1))];
            assert_eq!(last.sql.is_ok(), good, "{steps} {turned} {last:?}");
        }
    }
    // Doubled with each step.
    let doubled: Vec<_> = (0..9).map(|i| formula(&format!("D{i}"), &if i == 0 { format!("concat({})", vec!["[Name]"; 40].join(", ")) } else { format!("concat({})", vec![format!("[D{}]", i - 1); 5].join(", ")) })).collect();
    assert_eq!(why(&space(doubled, vec![]), "Tasks", "D8").0, What::Limit);
    // The longest sum that is accepted works, and a longer one says why not.
    let sum = |n: usize| space(vec![formula("F", &vec!["[Price]"; n].join("+"))], vec![]);
    assert_eq!(formula_length(&sum(300)), 300 * 28 + 299);
    let numbers = |n: usize| space(vec![formula("F", &vec!["1"; n].join("+"))], vec![]);
    assert_eq!(result(&numbers(890), "Tasks", "1", "F").1, n(890.0));
    assert_eq!(why(&numbers(950), "Tasks", "F").0, What::Limit);
    let ands = |n: usize| space(vec![formula("F", &vec!["true"; n].join(" and "))], vec![]);
    assert_eq!(result(&ands(890), "Tasks", "1", "F").1, Some(Is::Yes));
    assert_eq!(why(&ands(950), "Tasks", "F").0, What::Limit);
    let deep = |n: usize| space(vec![formula("F", &format!("{}1{}", "abs(".repeat(n), ")".repeat(n)))], vec![]);
    assert_eq!(result(&deep(60), "Tasks", "1", "F").1, n(1.0));
    assert_eq!(why(&deep(61), "Tasks", "F").0, What::Mistake);
    // Deep formulas in each other are too many steps for SQLite, though each is fine.
    let tower: Vec<_> = (0..10).map(|i| formula(&format!("T{i}"), &format!("{}{}{}", "abs(".repeat(59), if i == 0 { "1".to_string() } else { format!("[T{}]", i - 1) }, ")".repeat(59)))).collect();
    let s = space(tower, vec![]);
    let all = Maker::new(&s).all(&s.bases[&id("Tasks")]).unwrap();
    let mut worked = 0;
    for i in 0..10 { if all[&id(&format!("T{i}"))].sql.is_ok() { assert_eq!(result(&s, "Tasks", "1", &format!("T{i}")).1, n(1.0)); worked += 1; } }
    assert!((4..10).contains(&worked), "{worked}");
    assert_eq!(why(&space(vec![formula("F", &"x".repeat(10_001))], vec![]), "Tasks", "F").0, What::Mistake);
}
fn formula_length(s: &Space) -> usize {
    let base = &s.bases[&id("Tasks")];
    let K::Formula { text } = &base.columns.last().unwrap().kind else { panic!() };
    text.len()
}

/// What cannot be calculated any more says why, and so does everything that uses it.
#[test]
fn problems() {
    let s = space(vec![formula("A", "[Old] + 1"), formula("B", "empty([A])"), rollup("R", "Projects of", "Old", "sum"), rollup("N", "Name", "Name", "count")], vec![rollup("Up", "Tasks of", "A", "sum"), rollup("Wrong", "Tasks of", "Name", "sum")]);
    let problem = |base: &str, c: &str| match result(&s, base, if base == "Tasks" { "1" } else { "p" }, c).1 { Some(Is::Problem(p)) => p, x => panic!("{c}: {x:?}") };
    for (base, c, part) in [("Tasks", "A", "\"Old\" was deleted"), ("Tasks", "B", "\"Old\" was deleted"), ("Tasks", "R", "\"Old\" was deleted"), ("Tasks", "N", "is no relation"), ("Projects", "Up", "\"Old\" was deleted"), ("Projects", "Wrong", "\"Name\" is a text")] {
        assert!(problem(base, c).contains(part), "{c}: {}", problem(base, c));
    }
}

/// Texts by chance: from pieces that nearly fit, so many of them can be read.
#[test]
fn by_chance() {
    let pieces = ["1", "0", "2.5", "\"a\"", "\"\"", "\"2026-12-31\"", "\"days\"", "\"months\"", "[Name]", "[Price]", "[Done]", "[Day]", "[Time]", "[Status]", "[Old]", "[Tags]", "[Projects of]", "[By]", "+", "-", "*", "/", "=", "!=", "<", ">=", "(", ")", ",", "and", "or", "not", "true", "é", "{", "\"", "\\", "\u{1}0;", "😀", " ", "if(", "concat(",
        "round(", "dateadd(", "datebetween(", "min(", "empty(", "today()", "now()", "replace(", "left(", "formatdate(", "mod(", "contains("];
    let mut seed = 0x9e37_79b9_7f4a_7c15u64;
    let mut roll = |n: usize| { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; (seed % n as u64) as usize };
    let rounds: usize = std::env::var("ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(40_000);
    let c = filled();
    let mut worked = 0;
    for _ in 0..rounds {
        let text: String = (0..1 + roll(9)).map(|_| pieces[roll(pieces.len())].to_string() + if roll(2) == 0 { " " } else { "" }).collect();
        run(&c, &text, &mut worked);
    }
    // Trees that always can be read, with types by chance.
    fn tree(roll: &mut dyn FnMut(usize) -> usize, deep: usize) -> String {
        let leaves = ["1", "0", "-3", "2.5", "\"a b\"", "\"\"", "\"2024-02-29\"", "[Name]", "[Price]", "[Done]", "[Day]", "[Time]", "[Status]", "[Tags]", "[Empty]", "today()", "now()", "true", "1000000000000"];
        if deep == 0 || roll(5) == 0 { return leaves[roll(leaves.len())].into(); }
        let mut x = || tree(roll, deep - 1);
        let (a, b, c) = (x(), x(), x());
        match roll(20) {
            0 | 1 => format!("({a} + {b})"), 2 => format!("({a} * {b} / {c})"), 3 => format!("({a} = {b})"), 4 => format!("({a} < {b})"), 5 => format!("({a} and {b})"), 6 => format!("not({a})"), 7 | 8 => format!("if({a}, {b}, {c})"), 9 | 10 => format!("concat({a}, {b}, {c})"),
            11 => format!("min({a}, {b})"), 12 => format!("dateadd({a}, {b}, \"months\")"), 13 => format!("datebetween({a}, {b}, \"days\")"), 14 => format!("left({a}, {b})"), 15 => format!("replace({a}, {b}, {c})"), 16 => format!("round({a}, {b})"), 17 => format!("empty({a})"), 18 => format!("formatdate({a}, {b})"), _ => format!("length({a})"),
        }
    }
    for _ in 0..rounds {
        let deep = 1 + roll(3);
        let text = tree(&mut roll, deep);
        run(&c, &text, &mut worked);
    }
    assert!(worked > rounds / 10, "{worked}");
}
fn run(c: &Connection, text: &str, worked: &mut usize) {
    let s = space(vec![formula("F", text)], vec![rollup("R", "Tasks of", "F", "all")]);
    let base = &s.bases[&id("Tasks")];
    let gives = match Maker::new(&s).check(base, base.columns.last().unwrap()) {
        Ok(g) => g,
        Err(Stop::Why(w)) => { formula::place(&ids(text), w.at); return; }
        Err(Stop::Error(e)) => panic!("{text}: {e} {:?}", e.detail),
    };
    *worked += 1;
    for (base, column) in [(base, "F"), (&s.bases[&id("Projects")], "R")] {
        let calc = Maker::new(&s).all(base).unwrap().remove(&id(column)).unwrap();
        let kind = calc.gives.unwrap().like();
        let columns = [Column { id: id(column), kind: kind.clone(), at: At::Calc, order: String::new(), calc: Some(calc) }];
        let sql = Sql::new(&columns, today(), id("u1"));
        for row in ask(c, sql.finish(&format!("SELECT 0{} FROM folio__t_{} r", query::cells_sql(&columns), base.number)).unwrap()) {
            let v = row.into_iter().nth(1).unwrap();
            assert_ne!(v, Value::Text("".into()), "{text}");
            let fits = matches!((&v, &kind), (Value::Null, _) | (Value::Text(_), K::Text | K::Day) | (Value::Real(_), K::Number { .. }) | (Value::Integer(0 | 1), K::Checkbox) | (Value::Integer(_), K::Time));
            assert!(fits && (column == "R" || kind == gives.like()), "{text} gives {v:?}, not {kind:?}");
            if let (Value::Text(t), K::Day) = (&v, &kind) { assert!(folio_core::day::parse(t).is_some(), "{text} gives {t}"); }
            if let Value::Real(n) = v { assert!(cell::number(n) == Some(n), "{text} gives {n}"); }
        }
    }
}

/// Ids in a formula are exchanged, and nothing else.
#[test]
fn other_columns() {
    let text = ids("concat(\"{x}\", [Name], '[Price]') + [Price]").replace("'[Price]'", "'{Price}'");
    let new = formula::with_columns(&text, &|c| if c == id("Name") { id("New") } else { c });
    assert_eq!(new, text.replacen(&id::<Name>("Name").to_string(), &id::<Name>("New").to_string(), 1));
    assert_eq!(formula::columns(&text), [id::<Name>("Name"), id("Price")].to_vec() as Vec<C>);
}
