use crate::*;

/// The night stops at each step of what it does, and the next one goes on.
#[tokio::test]
async fn the_night_is_interrupted() {
    let events = [("DELETE", "page"), ("DELETE", "block"), ("DELETE", "version"), ("DELETE", "file"), ("DELETE", "file_use"), ("DELETE", "page_link"), ("INSERT", "gone"), ("DELETE", "gone"), ("DELETE", "favorite")];
    for (event, table) in events {
        for after in 0..20 {
            let t = T::start().await;
            let stay = t.page("stay", None).await;
            let top = t.page("top", None).await;
            for n in 0..3 {
                let p = t.page(&n.to_string(), Some(top)).await;
                let f = t.file(p, "f", b"abc").await;
                for page in [p, stay] { t.put(page, "file", json!({ "file": f, "name": "f" })).await; }
                t.put(p, "page", json!({ "page": stay })).await;
                t.asha().call(SetFavorite { page: p, place: Some("a0".into()) }).await.unwrap();
            }
            t.asha().call(TrashPages { ids: vec![top] }).await.unwrap();
            t.pass(31 * DAY).await;
            t.work().await;
            t.sql(&format!("CREATE TABLE stop(n INTEGER); INSERT INTO stop VALUES(0);
                CREATE TRIGGER stop_here BEFORE {event} ON folio__{table} WHEN (SELECT n FROM stop) >= {after} BEGIN SELECT RAISE(ABORT, 'stopped'); END;
                CREATE TRIGGER stop_count AFTER {event} ON folio__{table} BEGIN UPDATE stop SET n = n + 1; END")).await;
            t.k.wait(Duration::from_secs(86_400));
            let stopped = t.k.run_jobs().await.iter().any(|d| d.1.is_some());
            t.fits().await;
            assert_eq!(shown(&t.get(stay).await).len(), 3);
            t.sql("DROP TRIGGER stop_here; DROP TRIGGER stop_count").await;
            t.night().await;
            t.fits().await;
            assert_eq!((t.count("page").await, t.count("file").await, t.count("gone").await, t.count("block").await, t.count("page_link").await, t.count("favorite").await), (2, 3, 0, 3, 0, 0), "{event} {table} {after}");
            if !stopped { break; }
        }
    }
}

#[tokio::test]
async fn a_space_is_deleted() {
    let t = T::start().await;
    let mut first = vec![];
    for who in [t.asha(), t.at_home()] {
        let a = t.page_in(&who, "a", None).await;
        let b = t.page_in(&who, "b", Some(a)).await;
        let f = Id::new();
        let link = who.call(AddFile { id: f, page: a, cell: None, name: "f".into(), size: 3, kind: "text/plain".into() }).await.unwrap();
        t.k.files().upload(&link, *b"abc").unwrap();
        let blocks = (0..450).map(|n| add(&block("text", "a0", line(&n.to_string())))).chain([add(&block("file", "a1", json!({ "file": f, "name": "f" }))), add(&block("page", "a2", json!({ "page": b })))]).collect();
        versions(&who.call(WriteBlocks { page: a, groups: vec![blocks] }).await.unwrap()[0]);
        who.call(TrashPages { ids: vec![b] }).await.unwrap();
        who.call(DeletePage { id: b }).await.unwrap();
        who.call(SetFavorite { page: a, place: Some("a0".into()) }).await.unwrap();
        who.call(CopyPage { from: a, id: Id::new(), parent: None, place: "a0".into(), rows: false }).await.unwrap();
        first.push(a);
    }
    let of_work = t.get(first[0]).await;
    let home = t.k.space("home").await;
    t.sql("CREATE TABLE folio__t_1(id TEXT PRIMARY KEY) STRICT; CREATE TABLE folio__t_2(id TEXT PRIMARY KEY) STRICT").await;
    let number = |space, n| format!("UPDATE folio__database SET number = {n} WHERE id = (SELECT d.id FROM folio__database d JOIN folio__page p ON p.id = d.page_id JOIN folio__home__space s ON s.item = p.home_id WHERE s.space = '{space}')");
    t.sql(&format!("{}; {}", number(t.k.space("work").await, 1), number(home, 2))).await;
    t.k.workspace().delete_space(user("the owner"), home).await.unwrap();
    t.k.run_jobs().await;
    assert_eq!(t.rows("SELECT name FROM sqlite_schema WHERE name GLOB 'folio__t_[0-9]*'").await, ["folio__t_1"], "without waiting for the night");
    // The jobs for the space that is gone fail, which harms nobody.
    for _ in 0..8 {
        t.k.run_jobs().await;
        t.k.wait(Duration::from_secs(7 * 3600));
    }
    t.k.workspace().finish_deleting().await.unwrap();
    for table in ["home", "database"] { assert_eq!(t.count(table).await, 1, "{table}"); }
    // The page, its copy, and "All pages" of the other space.
    assert_eq!((t.count("page").await, t.count("block").await, t.count("file").await, t.count("favorite").await, t.count("gone").await), (3, 904, 2, 1, 0));
    assert_eq!(t.rows("SELECT CAST(count(*) AS TEXT) FROM _kernel_file WHERE deleted IS NULL").await, ["2"]);
    assert_eq!(shown(&t.get(first[0]).await), shown(&of_work));
    t.fits().await;
}

/// Tables that belong to no database are dropped, others are not.
#[tokio::test]
async fn tables_without_a_database() {
    let t = T::start().await;
    t.page("a", None).await;
    t.sql("CREATE TABLE folio__t_3(id TEXT PRIMARY KEY) STRICT; CREATE TABLE folio__t_4(id TEXT PRIMARY KEY) STRICT; UPDATE folio__database SET number = 4").await;
    t.night().await;
    assert_eq!(t.rows("SELECT name FROM sqlite_schema WHERE name GLOB 'folio__t_[0-9]*'").await, ["folio__t_4"]);
}
