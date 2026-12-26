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
         INSERT INTO folio__text(id, page_id, home_id, title, edited_at, hidden) SELECT id, id, home_id, title, edited_at, 0 FROM folio__page WHERE title GLOB 'Page *';
         INSERT INTO folio__words(id, text) SELECT id, 'Some longer text about thing' || (rowid % 31) || replace(printf('%040d', 0), '0', ' and more words') FROM folio__text WHERE title GLOB 'Page *'"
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
