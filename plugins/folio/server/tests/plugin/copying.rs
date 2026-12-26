use crate::*;

fn copy(from: P, id: P, parent: Option<P>) -> CopyPage {
    CopyPage { from, id, parent, place: "a7".into(), rows: true }
}
/// Everything under a page: titles and text with depth, in order.
async fn tree(t: &T, top: P) -> Vec<String> {
    let all = t.asha().call(Start {}).await.unwrap().pages;
    let (mut out, mut open) = (vec![], vec![(0, top)]);
    while let Some((depth, id)) = open.pop() {
        let p = t.get(id).await;
        out.push(format!("{depth} {} {:?}", p.page.title, shown(&p)));
        let mut below: Vec<_> = all.iter().filter(|p| p.parent == Some(id)).collect();
        below.sort_by(|a, b| (&b.place, &b.title).cmp(&(&a.place, &a.title)));
        open.extend(below.into_iter().map(|p| (depth + 1, p.id)));
    }
    out
}

/// Three pages with links to each other and to one outside, equal places, and a file.
async fn sample(t: &T) -> (P, P, P, P, Id<Attached>) {
    let (a, out) = (t.page("a", None).await, t.page("out", None).await);
    let b = t.page("b", Some(a)).await;
    let c = t.page("c", Some(b)).await;
    let f = t.file(b, "x", b"abc").await;
    let link = |to: P| json!({ "text": [{ "text": "to " }, { "page": to }] });
    t.put(a, "text", link(c)).await;
    t.put(a, "page", json!({ "page": out })).await;
    t.put(c, "quote", link(a)).await;
    t.put(b, "file", json!({ "file": f, "name": "x" })).await;
    // Two people added these at the same time.
    let same: Vec<_> = (0..5).map(|n| add(&block("text", "b99", line(&n.to_string())))).collect();
    t.write(b, same).await;
    (a, b, c, out, f)
}

#[tokio::test]
async fn small_ones_are_copied_at_once() {
    let t = T::start().await;
    let (a, _, c, out, _) = sample(&t).await;
    // Something under it that is in the trash stays there.
    let gone = t.page("gone", Some(a)).await;
    t.asha().call(TrashPages { ids: vec![gone] }).await.unwrap();
    t.asha().call(ChangePage { id: c, title: None, icon: Some("🌍".into()), template: Some(true) }).await.unwrap();
    let new = Id::new();
    let info = t.bob().call(copy(c, new, Some(out))).await.unwrap();
    assert!(!info.copying && !info.template && info.icon == "🌍" && info.edited_by == user("bob"));
    assert_eq!((tree(&t, new).await, t.count("copy").await), (vec![r#"0 c ["to [a]"]"#.to_string()], 0));
    // The reply was lost.
    let before = t.everything().await;
    t.bob().call(copy(c, new, Some(out))).await.unwrap();
    assert_eq!(t.everything().await, before);
    // The copy is its own: writing there changes nothing here.
    let b = &t.get(new).await.blocks[0];
    versions(&t.write(new, vec![edit(b.id, b.version, "other")]).await);
    assert_eq!(shown(&t.get(c).await), ["to [a]"]);
    assert_eq!(t.found("other").await, ["c"]);
    t.fits().await;
}

/// Also into itself: it is what was there at the beginning.
#[tokio::test]
async fn with_everything_under_it() {
    let t = T::start().await;
    let (a, _, c, _, f) = sample(&t).await;
    let wanted = tree(&t, a).await;
    let new = Id::new();
    let info = t.asha().call(copy(a, new, Some(c))).await.unwrap();
    assert!(info.copying, "files are not copied while others wait");
    // Nobody finds or changes half of it.
    refused(t.asha().call(WriteBlocks { page: new, groups: vec![] }).await, "folio.busy");
    refused(t.asha().call(ChangePage { id: new, title: Some("x".into()), icon: None, template: None }).await, "folio.busy");
    refused(t.asha().call(MovePage { id: new, parent: None, place: "a0".into(), agreed: 0 }).await, "folio.busy");
    refused(t.asha().call(CreatePage { id: Id::new(), parent: Some(new), title: "".into(), icon: "".into(), place: "a0".into() }).await, "folio.busy");
    refused(t.asha().call(copy(a, Id::new(), None)).await, "folio.busy");
    t.fits().await;
    assert_eq!(t.work().await, ["folio.copy"]);
    assert_eq!(tree(&t, new).await, wanted);
    // All links and the file are its own now, but the link out of it.
    let ids: Vec<P> = t.rows(&format!("WITH RECURSIVE x(id) AS (SELECT '{new}' UNION SELECT p.id FROM folio__page p JOIN x ON p.parent_id = x.id) SELECT id FROM x")).await.iter().map(|i| i.parse().unwrap()).collect();
    assert_eq!(ids.len(), 3);
    let mut outside = 0;
    for id in &ids {
        for b in t.get(*id).await.blocks {
            let l = folio_core::block::links(&b.kind, &b.content);
            outside += l.pages.iter().filter(|p| !ids.contains(p)).count();
            if let Some(file) = l.file {
                assert!(file != f);
                assert_eq!(t.open(file).await, b"abc");
            }
        }
    }
    assert_eq!((outside, t.k.files().keys().len()), (1, 2));
    t.fits().await;
    // The first one goes, the copy keeps everything.
    t.asha().call(MovePage { id: new, parent: None, place: "a0".into(), agreed: 0 }).await.unwrap();
    t.asha().call(TrashPages { ids: vec![a] }).await.unwrap();
    t.asha().call(DeletePage { id: a }).await.unwrap();
    t.work().await;
    assert_eq!(tree(&t, new).await, wanted);
    t.fits().await;
}

/// A trigger that lets one more row through each time, wherever the copy writes. After each failure it goes on.
#[tokio::test]
async fn it_stops_at_each_step() {
    for (event, table) in [("INSERT", "folio__block"), ("INSERT", "folio__file"), ("INSERT", "folio__text"), ("INSERT", "folio__page_link"), ("INSERT", "folio__file_use"), ("UPDATE", "folio__page"), ("UPDATE", "_kernel_file")] {
        for after in 0..12 {
            let t = T::start().await;
            let (a, _, _, _, _) = sample(&t).await;
            let wanted = tree(&t, a).await;
            let new = Id::new();
            t.asha().call(copy(a, new, None)).await.unwrap();
            t.sql(&format!("CREATE TABLE stop(n INTEGER); INSERT INTO stop VALUES(0);
                CREATE TRIGGER stop_here BEFORE {event} ON {table} WHEN (SELECT n FROM stop) >= {after} BEGIN SELECT RAISE(ABORT, 'stopped'); END;
                CREATE TRIGGER stop_count AFTER {event} ON {table} BEGIN UPDATE stop SET n = n + 1; END")).await;
            let done = t.k.run_jobs().await;
            let stopped = done.iter().any(|d| d.1.is_some());
            if stopped {
                t.fits().await;
                assert!(t.get(new).await.page.copying, "{table} {after}");
            }
            t.sql("DROP TRIGGER stop_here; DROP TRIGGER stop_count").await;
            t.k.wait(Duration::from_secs(11));
            t.work().await;
            assert_eq!(tree(&t, new).await, wanted, "{table} {after}");
            assert_eq!((t.count("page").await, t.count("file").await, t.k.files().keys().len(), t.count("copy").await), (8, 2, 2, 0), "{table} {after}: nothing twice");
            t.fits().await;
            if !stopped { break; }
        }
    }
}

#[tokio::test]
async fn it_never_ends() {
    let t = T::start().await;
    let (a, _, _, _, f) = sample(&t).await;
    let (new, wanted) = (Id::new(), tree(&t, a).await);
    t.asha().call(copy(a, new, None)).await.unwrap();
    t.sql("CREATE TRIGGER stop BEFORE INSERT ON folio__block BEGIN SELECT RAISE(ABORT, 'x'); END").await;
    for _ in 0..8 {
        t.k.run_jobs().await;
        t.k.wait(Duration::from_secs(7 * 3600));
    }
    t.sql("DROP TRIGGER stop").await;
    t.k.run_jobs().await;
    assert!(t.get(new).await.page.copying);
    t.pass(2 * DAY).await;
    t.k.wait(Duration::from_secs(86_400));
    t.work().await;
    refused(t.asha().call(GetPage { id: new }).await, "folio.not_found");
    assert_eq!((t.count("page").await, t.count("copy").await, t.count("file").await), (5, 0, 1));
    assert_eq!((tree(&t, a).await, t.open(f).await), (wanted, b"abc".to_vec()));
    t.fits().await;
}

/// The copy, the original, or the page above the copy is deleted while it runs.
#[tokio::test]
async fn deleted_meanwhile() {
    for what in 0..4 {
        let t = T::start().await;
        let (a, _, _, out, _) = sample(&t).await;
        let new = Id::new();
        let wanted = tree(&t, a).await;
        t.asha().call(copy(a, new, Some(out))).await.unwrap();
        let id = [new, a, out, out][what];
        t.asha().call(TrashPages { ids: vec![id] }).await.unwrap();
        if what < 3 { t.asha().call(DeletePage { id }).await.unwrap(); }
        // Low priority or not, each order must be fine.
        t.work().await;
        t.night().await;
        t.fits().await;
        // No file is copied for something that is gone.
        assert_eq!(t.k.files().keys().len(), if what == 0 || what == 2 { 1 } else { 2 }, "{what}");
        match what {
            0 | 2 => refused(t.asha().call(GetPage { id: new }).await, "folio.not_found"),
            1 => assert_eq!(tree(&t, new).await, wanted),
            _ => {
                t.asha().call(RestorePages { ids: vec![out] }).await.unwrap();
                assert_eq!(tree(&t, new).await, wanted);
                t.fits().await;
            }
        }
        assert_eq!((t.count("gone").await, t.count("copy").await), (0, 0), "{what}");
    }
}

/// Many pages, and a file that is not there.
#[tokio::test]
async fn a_large_one() {
    let t = T::start().await;
    let top = t.page("top", None).await;
    let lost = Id::new();
    t.asha().call(AddFile { id: lost, page: top, cell: None, name: "x".into(), size: 3, kind: "text/plain".into() }).await.unwrap();
    t.put(top, "file", json!({ "file": lost, "name": "x" })).await;
    for n in 0..210 {
        let p = t.page(&format!("{n:03}"), Some(top)).await;
        t.say(p, "text").await;
    }
    let new = Id::new();
    assert!(t.asha().call(copy(top, new, None)).await.unwrap().copying);
    t.work().await;
    assert_eq!((t.count("page").await, t.titles().await.len()), (423, 422));
    assert_eq!(t.get(new).await.blocks[0].content["file"], json!(lost), "both use the same");
    t.fits().await;
}

/// The server is stopped while the job runs, and started again with the same folder.
#[tokio::test]
async fn the_server_starts_again() {
    use twodb_kernel::{Kernel, MasterKey, OutsideCall, SignedIn};
    let (folder, files, asha) = (tempfile::tempdir().unwrap(), twodb_sdk_test::MemoryFiles::default(), user("asha"));
    let start = || Kernel::server().master_key(MasterKey::new([7; 32])).files(files.clone()).plugin::<Folio>().start(folder.path()).unwrap_or_else(|e| panic!("{e}"));
    let k = start();
    let w = k.workspaces().create("Test", asha).await.unwrap();
    let (workspace, space) = (w.id(), w.create_space(asha, "work").await.unwrap());
    let call = async |k: &Kernel, method: &str, params: Value| k.call_from_outside(OutsideCall { signed_in: SignedIn::User(asha), workspace, spaces: vec![space], method, params }).await.unwrap();
    let (old, new) = (P::new(), P::new());
    call(&k, "folio.page.create", json!(CreatePage { id: old, parent: None, title: "a".into(), icon: "".into(), place: "a0".into() })).await;
    let blocks: Vec<_> = folio_core::order::spread(300).iter().enumerate().map(|(n, p)| add(&block("text", p, line(&n.to_string())))).collect();
    call(&k, "folio.page.write", json!(WriteBlocks { page: old, groups: vec![blocks] })).await;
    assert_eq!(call(&k, "folio.page.copy", json!(copy(old, new, None))).await["copying"], json!(true));
    // As it is while the job runs.
    w.transaction(|c| c.execute("UPDATE _kernel_job SET state = 1, tries = 1 WHERE name = 'folio.copy'", []).map_err(Error::internal)).await.unwrap();
    drop((k, w));
    let k = start();
    for (name, e) in k.run_due_jobs().await { assert_eq!(e, None, "{name}"); }
    let page: PageText = serde_json::from_value(call(&k, "folio.page.get", json!(GetPage { id: new })).await).unwrap();
    assert!(!page.page.copying);
    assert_eq!(shown(&page), (0..300).map(|n| n.to_string()).collect::<Vec<_>>());
}

/// The original is deleted for good before its text was copied. The clean-up waits for the copy.
#[tokio::test]
async fn the_original_goes_first() {
    let t = T::start().await;
    let (a, _, _, _, _) = sample(&t).await;
    let (new, wanted) = (Id::new(), tree(&t, a).await);
    t.asha().call(copy(a, new, None)).await.unwrap();
    t.sql("CREATE TRIGGER stop BEFORE INSERT ON folio__block BEGIN SELECT RAISE(ABORT, 'x'); END").await;
    t.asha().call(TrashPages { ids: vec![a] }).await.unwrap();
    t.asha().call(DeletePage { id: a }).await.unwrap();
    assert!(t.k.run_jobs().await.contains(&("folio.clean".to_string(), None)));
    t.sql("DROP TRIGGER stop").await;
    t.k.wait(Duration::from_secs(11));
    t.work().await;
    assert_eq!(tree(&t, new).await, wanted);
    t.night().await;
    assert_eq!((t.count("gone").await, t.count("page").await), (0, 5));
    t.fits().await;
}

/// Pages of a copy that is not complete, one by one or with one above it.
#[tokio::test]
async fn half_a_copy_in_the_trash() {
    let t = T::start().await;
    let (a, _, _, out, _) = sample(&t).await;
    let new = Id::new();
    t.asha().call(copy(a, new, Some(out))).await.unwrap();
    let below: P = t.rows(&format!("SELECT id FROM folio__page WHERE parent_id = '{new}'")).await[0].parse().unwrap();
    refused(t.asha().call(TrashPages { ids: vec![below] }).await, "folio.busy");
    // One page has its text, then it stops.
    t.sql("CREATE TRIGGER stop BEFORE INSERT ON folio__text WHEN (SELECT count(*) FROM folio__text t JOIN folio__page p ON p.id = t.id WHERE p.copying IS NOT NULL) > 0 BEGIN SELECT RAISE(ABORT, 'x'); END").await;
    t.pass(2 * DAY).await;
    t.k.run_jobs().await;
    let fresh = t.rows(&format!("SELECT CAST(count(*) AS TEXT) FROM folio__copy WHERE at > {}", folio_core::now() - DAY)).await;
    assert_eq!(fresh, ["1"], "it got on, so it is not given up");
    t.asha().call(TrashPages { ids: vec![out] }).await.unwrap();
    t.asha().call(RestorePages { ids: vec![out] }).await.unwrap();
    t.fits().await;
}
