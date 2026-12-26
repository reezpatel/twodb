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
    time!("get, 5,000 blocks", |_| GetPage { id: long });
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
    t.asha().call(CopyPage { from: top, id: Id::new(), parent: None, place: "a0".into(), rows: false }).await.unwrap();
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
