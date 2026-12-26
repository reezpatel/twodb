use crate::*;
use std::time::Instant;

/// 20,000 pages and one with 5,000 blocks. The build for tests is slower than a real one. The fastest try counts: other programs run at the same
/// time, and a query that reads too much is slow every time.
#[tokio::test]
async fn twenty_thousand_pages() {
    let t = T::start().await;
    let top = t.page("top", None).await;
    let asha = user("asha");
    let home = t.rows("SELECT home_id FROM folio__page LIMIT 1").await.remove(0);
    let database = t.asha().call(Start {}).await.unwrap().home;
    t.sql(&format!(
        "WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000)
         INSERT INTO folio__page(id, home_id, parent_id, kind, database_id, title, icon, place, template, created_by, created_at, edited_by, edited_at, last_version, writers)
         SELECT printf('%026d', i), '{home}', CASE WHEN i % 4 = 0 AND i > 4 THEN '{top}' ELSE CASE WHEN i > 4 THEN printf('%026d', i / 4) ELSE '{top}' END END, 'page', '{database}', 'Page ' || i || ' about word' || (i % 97), '', printf('d%04d', i % 5000), 0, '{asha}', i, '{asha}', i, 0, '[]' FROM n;
         INSERT INTO folio__text(id, database_id, home_id, title, edited_at, hidden) SELECT id, database_id, home_id, title, edited_at, 0 FROM folio__page WHERE title GLOB 'Page *';
         INSERT INTO folio__words(id, text) SELECT id, 'Some longer text about thing' || (rowid % 31) || replace(printf('%040d', 0), '0', ' and more words') FROM folio__text WHERE title GLOB 'Page *';
         INSERT INTO folio__t_1(id, place, created_at, created_by, edited_at, edited_by, c_1) SELECT id, place, created_at, created_by, edited_at, edited_by, title FROM folio__page WHERE title GLOB 'Page *'"
    )).await;
    assert!(t.count("page").await > 20_000);
    let long = t.page("long", None).await;
    let places = folio_core::order::spread(5000);
    let blocks: Vec<_> = places.iter().map(|p| block("text", p, line(&format!("a paragraph with some words, at {p}")))).collect();
    versions(&t.write(long, blocks.iter().map(add).collect()).await);
    // The machines of GitHub are several times slower.
    let limit = Duration::from_millis(if std::env::var_os("CI").is_some() { 300 } else { 100 });
    let mut slow = vec![];
    macro_rules! time {
        ($name:literal, $call:expr) => {{
            let mut best = Duration::MAX;
            // More than 5 only if the machine is busy.
            for n in 0..25usize {
                if n >= 5 && best <= limit { break; }
                let request = $call(n);
                let began = Instant::now();
                t.asha().call(request).await.unwrap();
                best = best.min(began.elapsed());
            }
            eprintln!("{:>28} {:6.1} ms", $name, best.as_secs_f64() * 1000.0);
            if best > limit { slow.push(($name, best)) }
        }};
    }
    let some: Vec<P> = (0..25).map(|n| format!("{:026}", 1000 + n).parse().unwrap()).collect();
    let mut version = 1;
    time!("start", |_| Start {});
    time!("get, 5,000 blocks", |_| GetPage { id: long, today: None });
    time!("write one of them", |n: usize| { version += 1; WriteBlocks { page: long, groups: vec![vec![edit(blocks[7].id, if n == 0 { 1 } else { version - 1 }, &n.to_string())]] } });
    assert_eq!(shown(&t.get(long).await)[7], (version - 2).to_string(), "it was written each time");
    time!("versions", |_| ListVersions { page: long });
    time!("search in titles", |_| Search { typed: "word13".into(), count: 20 });
    time!("search in text", |_| Search { typed: "thing13".into(), count: 20 });
    time!("search what is everywhere", |_| Search { typed: "words".into(), count: 20 });
    time!("search while typing", |_| Search { typed: "wo".into(), count: 20 });
    time!("create", |_| CreatePage { id: Id::new(), parent: Some(top), title: "x".into(), icon: "".into(), place: "a0".into() });
    time!("move", |n: usize| MovePage { id: some[n], parent: None, place: "a0".into(), agreed: 0 });
    time!("trash one", |n: usize| TrashPages { ids: vec![some[n]] });
    time!("linked from", |_| Backlinks { id: top });
    let began = Instant::now();
    t.asha().call(TrashPages { ids: vec![top] }).await.unwrap();
    eprintln!("{:>28} {:6.1} ms", "trash 20,000", began.elapsed().as_secs_f64() * 1000.0);
    // Twenty times faster than with the wrong index.
    assert!(began.elapsed() < limit * 20, "{:?}", began.elapsed());
    time!("list of the trash", |_| ListTrash {});
    let began = Instant::now();
    t.asha().call(RestorePages { ids: vec![top] }).await.unwrap();
    eprintln!("{:>28} {:6.1} ms", "restore 20,000", began.elapsed().as_secs_f64() * 1000.0);
    let began = Instant::now();
    t.asha().call(CopyPage { from: top, id: Id::new(), parent: None, place: "a0".into(), rows: false, today: None }).await.unwrap();
    eprintln!("{:>28} {:6.1} ms", "begin to copy 20,000", began.elapsed().as_secs_f64() * 1000.0);
    assert!(slow.is_empty(), "{slow:?}");
}

/// A database with 100,000 rows. Lists and groups are read beside the transaction, so they hold up nobody, but somebody waits for each.
#[tokio::test]
async fn a_hundred_thousand_rows() {
    use crate::{databases::*, lists::request};
    let t = T::start().await;
    let (db, c) = t.database("Large", &[number(), ColumnKind::Text, ColumnKind::Day, ColumnKind::Choice, ColumnKind::Choices]).await;
    let (one, several) = (t.choices(c[3], &["a", "b", "c", "d"]).await, t.choices(c[4], &["x", "y", "z"]).await);
    let title = t.title_of(db).await;
    let value = async |sql: String| t.rows(&sql).await.remove(0);
    let table = value(format!("SELECT CAST(number AS TEXT) FROM folio__database WHERE id = '{db}'")).await;
    let mut n = vec![];
    for x in [title, c[0], c[1], c[2], c[3]] { n.push(value(format!("SELECT CAST(number AS TEXT) FROM folio__column WHERE id = '{x}'")).await); }
    let pairs = value(format!("SELECT CAST(pairs AS TEXT) FROM folio__column WHERE id = '{}'", c[4])).await;
    let (home, asha) = (value("SELECT home_id FROM folio__page LIMIT 1".into()).await, user("asha"));
    let any = |ids: &[Id<Choice>]| ids.iter().enumerate().map(|(i, id)| format!("WHEN {i} THEN '{id}' ")).collect::<String>();
    t.sql(&format!(
        "WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100000)
         INSERT INTO folio__t_{table}(id, place, created_at, created_by, edited_at, edited_by, c_{}, c_{}, c_{}, c_{}, c_{})
         SELECT printf('%026d', i), printf('d%05d', i), i, '{asha}', i, '{asha}', 'Row ' || i || ' about word' || (i % 97), (i * 7919 % 100003) / 8.0, 'Text ' || (i % 1000), date('2020-01-01', '+' || (i % 2500) || ' days'), CASE i % 4 {}END FROM n;
         INSERT INTO folio__t_{pairs}(row, value) SELECT id, CASE rowid % 3 {}END FROM folio__t_{table};
         INSERT INTO folio__text(id, database_id, home_id, title, edited_at, hidden) SELECT id, '{db}', '{home}', c_{}, edited_at, 0 FROM folio__t_{table};
         INSERT INTO folio__words(id, text) SELECT id, title FROM folio__text WHERE database_id = '{db}' AND id NOT IN (SELECT id FROM folio__words)",
        n[0], n[1], n[2], n[3], n[4], any(&one), any(&several), n[0],
    )).await;
    assert_eq!(t.info(db).await.rows, 100_000);

    let limit = Duration::from_millis(if std::env::var_os("CI").is_some() { 900 } else { 300 });
    let mut slow = vec![];
    macro_rules! time {
        ($name:literal, $call:expr) => {{
            let mut best = Duration::MAX;
            for n in 0..25usize {
                if n >= 5 && best <= limit { break; }
                let request = $call(n);
                let began = Instant::now();
                t.asha().call(request).await.unwrap_or_else(|e| panic!("{}: {e} {:?}", $name, e.detail));
                best = best.min(began.elapsed());
            }
            eprintln!("{:>28} {:6.1} ms", $name, best.as_secs_f64() * 1000.0);
            if best > limit { slow.push(($name, best)) }
        }};
    }
    let sort = |column, down| vec![Sort { column, down }];
    let is = |column, how: &str, value| Some(Filter::One { column, how: how.into(), value: Some(FilterValue::Fixed(value)) });
    let far = t.asha().call(ListRows { sort: sort(c[0], false), ..request(db) }).await.unwrap().next;
    let ids: Vec<P> = (0..25).map(|n| format!("{:026}", 1000 + n).parse().unwrap()).collect();
    let by = |column, by: Option<&str>| Some(Group { column, by: by.map(Into::into), hide_empty: false });
    let totals = || vec![ShownColumn { column: c[0], width: 9, total: Some("sum".into()) }];
    let groups = |group| GroupRows { database: db, filter: None, group, totals: totals(), today: "2026-12-31".into() };
    time!("open the database", |_| GetDatabase { id: db });
    time!("first rows", |_| request(db));
    time!("sorted by number", |_| ListRows { sort: sort(c[0], true), ..request(db) });
    time!("its next page", |_| ListRows { sort: sort(c[0], false), after: far.clone(), ..request(db) });
    time!("sorted by text", |_| ListRows { sort: sort(c[1], false), ..request(db) });
    time!("sorted by choice and day", |_| ListRows { sort: [sort(c[3], false), sort(c[2], true)].concat(), ..request(db) });
    time!("filter by number", |_| ListRows { filter: is(c[0], "more", Cell::Number(12000.0)), ..request(db) });
    time!("filter by text", |_| ListRows { filter: is(c[1], "contains", text("text 99")), ..request(db) });
    time!("filter by several choices", |_| ListRows { filter: is(c[4], "contains", text(&several[1].to_string())), ..request(db) });
    time!("typed", |_| ListRows { typed: Some("word13".into()), ..request(db) });
    time!("total of all", |_| groups(None));
    time!("groups by choice", |_| groups(by(c[3], None)));
    time!("groups by month", |_| groups(by(c[2], Some("month"))));
    time!("rows of a group", |_| ListRows { group: Some((by(c[3], None).unwrap(), Some(text(&one[2].to_string())))), ..request(db) });
    time!("change a cell", |n: usize| SaveRows { database: db, add: vec![], edit: vec![edit_cell(ids[n], c[1], Some(text(&format!("Text {}", (1000 + n) % 1000))), Some(text("new")))], today: "2026-12-31".into() });
    time!("add a row", |_| SaveRows { database: db, add: vec![new_row(&[(title, text("new"))])], edit: vec![], today: "2026-12-31".into() });
    time!("trash a row", |n: usize| TrashRows { database: db, ids: vec![ids[n]] });
    macro_rules! once {
        ($name:literal, $call:expr) => {{
            let began = Instant::now();
            t.asha().call($call).await.unwrap_or_else(|e| panic!("{}: {e} {:?}", $name, e.detail));
            eprintln!("{:>28} {:6.1} ms", $name, began.elapsed().as_secs_f64() * 1000.0);
            // These are rare, but nobody else can write meanwhile.
            if began.elapsed() > limit * 20 { slow.push(($name, began.elapsed())) }
        }};
    }
    once!("preview number to text", PreviewColumn { id: c[0], step: ColumnStep::Convert(ColumnKind::Text) });
    once!("number to text", ConvertColumn { id: c[0], to: ColumnKind::Text, agreed: 0 });
    once!("undo that", UndoColumn { id: c[0], agreed: 0 });
    once!("delete a column", DeleteColumn { id: c[1], agreed: 100_000 });
    assert!(slow.is_empty(), "{slow:?}");
}

/// 100,000 tasks with as many links to 5,000 projects, and calculated columns on both sides.
#[tokio::test]
async fn a_hundred_thousand_links() {
    use crate::{databases::*, formulas::{formula, rollup}, lists::{TODAY, request}, relations::{many, other, relation}};
    let t = T::start().await;
    let (projects, _) = t.database("Projects", &[]).await;
    let (tasks, c) = t.database("Tasks", &[number(), ColumnKind::Day]).await;
    let kind = relation(projects, false);
    let project = t.add_column(tasks, "Project", kind.clone()).await;
    let of = other(&kind);
    let value = async |sql: String| t.rows(&sql).await.remove(0);
    let table = async |d: D| value(format!("SELECT number || '' FROM folio__database WHERE id = '{d}'")).await;
    let place = async |c: C| value(format!("SELECT coalesce(number, pairs) || '' FROM folio__column WHERE id = '{c}'")).await;
    let (tt, pt, pairs) = (table(tasks).await, table(projects).await, place(project).await);
    let (title, ptitle) = (t.title_of(tasks).await, t.title_of(projects).await);
    let (home, asha) = (value("SELECT home_id FROM folio__page LIMIT 1".into()).await, user("asha"));
    let (row, to) = if project < of { ("row", "other") } else { ("other", "row") };
    t.sql(&format!(
        "WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100000)
         INSERT INTO folio__t_{tt}(id, place, created_at, created_by, edited_at, edited_by, c_{}, c_{}, c_{}) SELECT printf('%026d', i), printf('d%05d', i), i, '{asha}', i, '{asha}', 'Task ' || i, (i * 7919 % 100003) / 8.0, date('2020-01-01', '+' || (i % 2500) || ' days') FROM n;
         INSERT INTO folio__t_{pt}(id, place, created_at, created_by, edited_at, edited_by, c_{}) SELECT printf('%026d', 900000 + i), printf('d%05d', i), i, '{asha}', i, '{asha}', 'Project ' || i FROM (SELECT rowid AS i FROM folio__t_{tt} WHERE rowid <= 5000);
         INSERT INTO folio__t_{pairs}({row}, {to}) SELECT id, printf('%026d', 900001 + rowid % 5000) FROM folio__t_{tt};
         INSERT INTO folio__text(id, database_id, home_id, title, edited_at, hidden) SELECT id, '{tasks}', '{home}', id, 1, 0 FROM folio__t_{tt} UNION ALL SELECT id, '{projects}', '{home}', id, 1, 0 FROM folio__t_{pt};
         INSERT INTO folio__words(id, text) SELECT id, title FROM folio__text WHERE id NOT IN (SELECT id FROM folio__words)",
        place(title).await, place(c[0]).await, place(c[1]).await, place(ptitle).await,
    )).await;
    let sum = t.add_column(projects, "Sum", rollup(of, c[0], "sum")).await;
    let all = t.add_column(projects, "All", rollup(of, title, "all")).await;
    let shown = t.add_column(projects, "Shown", formula(format!("concat({{{sum}}}, \" €\")"))).await;
    let twice = t.add_column(tasks, "Twice", formula(format!("if({{{}}} < today(), {{{}}} * 2, 0)", c[1], c[0]))).await;
    let share = t.add_column(tasks, "Share", rollup(project, sum, "sum")).await;
    let limit = Duration::from_millis(if std::env::var_os("CI").is_some() { 1_500 } else { 500 });
    let mut slow = vec![];
    macro_rules! time {
        ($name:literal, $limit:expr, $call:expr) => {{
            let mut best = Duration::MAX;
            for n in 0..25usize {
                if n >= 3 && best <= $limit || n >= 5 && best > $limit * 3 { break; }
                let request = $call(n);
                let began = Instant::now();
                t.asha().call(request).await.unwrap_or_else(|e| panic!("{}: {e} {:?}", $name, e.detail));
                best = best.min(began.elapsed());
            }
            eprintln!("{:>40} {:6.1} ms", $name, best.as_secs_f64() * 1000.0);
            if best > $limit { slow.push(($name, best)) }
        }};
    }
    let sort = |column| vec![Sort { column, down: true }];
    let row = |n: usize| -> P { format!("{:026}", 1000 + n).parse().unwrap() };
    let project_row = |n: usize| -> P { format!("{:026}", 900_001 + (1000 + n) % 5000).parse().unwrap() };
    time!("100 projects with rollups", limit, |_| ListRows { count: 100, ..request(projects) });
    time!("100 tasks with a rollup of a rollup", limit, |_| ListRows { count: 100, ..request(tasks) });
    time!("projects sorted by a sum", limit, |_| ListRows { sort: sort(sum), count: 100, ..request(projects) });
    time!("projects sorted by a formula of it", limit, |_| ListRows { sort: sort(shown), count: 100, ..request(projects) });
    time!("projects sorted by all titles", limit * 2, |_| ListRows { sort: sort(all), count: 100, ..request(projects) });
    time!("tasks sorted by a formula", limit * 2, |_| ListRows { sort: sort(twice), count: 100, ..request(tasks) });
    time!("tasks sorted by their projects", limit * 4, |_| ListRows { sort: sort(project), count: 100, ..request(tasks) });
    time!("tasks of a project", limit, |n| ListRows { filter: Some(Filter::One { column: project, how: "contains".into(), value: Some(FilterValue::Fixed(many(&[project_row(n)]))) }), ..request(tasks) });
    time!("tasks without a project", limit, |_| ListRows { filter: Some(Filter::One { column: project, how: "empty".into(), value: None }), ..request(tasks) });
    time!("sum of the sums", limit, |_| GroupRows { database: projects, filter: None, group: None, totals: vec![ShownColumn { column: sum, width: 0, total: Some("sum".into()) }], today: TODAY.into() });
    let sql = |sql: &str| RunSql { sql: sql.into(), today: TODAY.into() };
    time!("own SQL: one number", limit, |_| sql("SELECT sum(c_2) FROM (SELECT column_0 AS c_2 FROM tasks)"));
    time!("own SQL: the example of the plan", limit * 2, |_| sql("SELECT p.name, sum(t.column_0) AS total FROM tasks t JOIN tasks_project l ON l.row = t.id JOIN projects p ON p.id = l.other WHERE t.column_1 < :today GROUP BY p.name ORDER BY total DESC LIMIT 20"));
    time!("own SQL: rollups of all projects", limit * 2, |_| sql("SELECT avg(sum), max(shown) FROM projects"));
    time!("own SQL: everything of 1,000 tasks", limit * 2, |_| sql("SELECT * FROM tasks LIMIT 1000"));
    let began = Instant::now();
    let export = Id::new();
    t.asha().call(StartExport { id: export, page: Id::from_bytes(tasks.to_bytes()), below: true, view: None, today: TODAY.into() }).await.unwrap();
    let page = t.page("x", None).await;
    let mut held = Duration::ZERO;
    {
        let mut work = Box::pin(t.k.run_jobs());
        // Others write meanwhile.
        while tokio::time::timeout(Duration::from_millis(50), &mut work).await.is_err() {
            let began = Instant::now();
            t.say(page, "meanwhile").await;
            held = held.max(began.elapsed());
        }
    }
    let ExportState::Ready { link, .. } = t.asha().call(GetExport { id: export }).await.unwrap() else { panic!("not ready") };
    let size = t.k.files().download(&link).len();
    eprintln!("{:>40} {:6.1} ms, {size} bytes; the longest write meanwhile took {:.1} ms", "export of 100,000 tasks", began.elapsed().as_secs_f64() * 1000.0, held.as_secs_f64() * 1000.0);
    if began.elapsed() > limit * 120 { slow.push(("export", began.elapsed())) }
    if held > limit * 4 { slow.push(("a write during the export", held)) }
    time!("change a price", limit, |n| SaveRows { database: tasks, add: vec![], edit: vec![edit_cell(row(n), c[1], Some(text(&match folio_core::day::When::Day(folio_core::day::parse("2020-01-01").unwrap()).plus((1000 + n) as f64, "day").unwrap() { folio_core::day::When::Day(d) => folio_core::day::show(d), _ => panic!() })), None)], today: TODAY.into() });
    time!("link a task", limit, |n| SaveRows { database: tasks, add: vec![], edit: vec![edit_cell(row(n), project, Some(many(&[project_row(n)])), Some(many(&[project_row(n), project_row(n + 7)])))], today: TODAY.into() });
    time!("trash a project", limit, |n| TrashRows { database: projects, ids: vec![project_row(200 + n)] });
    time!("what goes with the relation", limit * 8, |_| PreviewColumn { id: project, step: ColumnStep::Delete });
    // Each task has 20 others over its project, and each of those again. That is too much, and says so instead of holding up others.
    t.link(projects, project_row(0), of, &(0..5000).map(|n| row(50_000 + n)).collect::<Vec<_>>()).await;
    let filter = Some(Filter::One { column: share, how: "more".into(), value: Some(FilterValue::Fixed(Cell::Number(1.0))) });
    let began = Instant::now();
    let r = t.asha().call(ListRows { filter, sort: sort(share), ..request(tasks) }).await;
    eprintln!("{:>40} {:6.1} ms, {}", "tasks sorted by a rollup of a rollup", began.elapsed().as_secs_f64() * 1000.0, r.as_ref().err().map_or("done".into(), |e| e.code.clone()));
    if let Err(e) = r { assert_eq!(e.code, "folio.slow", "{:?}", e.detail); }
    assert!(began.elapsed() < Duration::from_secs(15), "{:?}", began.elapsed());
    assert!(slow.is_empty(), "{slow:?}");
}
