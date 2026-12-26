//! Rows: saving, conflicts, pages of rows, moving, trash, copies, files.
use crate::{databases::*, lists::{request, roll, rounds}, *};
use std::collections::BTreeSet;

fn many(ids: &[Id<Attached>]) -> Cell {
    Cell::Many(ids.iter().map(|i| i.to_string()).collect())
}
impl T {
    async fn cell_file(&self, db: D, column: C, row: P, bytes: &[u8]) -> Id<Attached> {
        let (id, page) = (Id::new(), self.info(db).await.page.id);
        let link = self.asha().call(AddFile { id, page, cell: Some((column, row)), name: "a.txt".into(), size: bytes.len() as u64, kind: "text/plain".into() }).await.unwrap();
        self.k.files().upload(&link, bytes).unwrap();
        self.asha().call(FinishFile { id }).await.unwrap();
        id
    }
    async fn open_row(&self, database: D, id: P) -> OpenedRow {
        self.asha().call(OpenRow { database, id, today: "2026-12-31".into() }).await.unwrap()
    }
    async fn trashed(&self, database: D) -> Vec<P> {
        self.asha().call(ListRows { trashed: true, ..request(database) }).await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail)).rows.into_iter().map(|r| r.id).collect()
    }
}

#[tokio::test]
async fn two_people_and_one_row() {
    let t = T::start().await;
    let (db, c) = t.database("x", &[ColumnKind::Text, number()]).await;
    let row = t.save(db, vec![new_row(&[(c[0], text("a")), (c[1], Cell::Number(1.0))])], vec![]).await[0].id;
    // Different cells of one row.
    t.save(db, vec![], vec![edit_cell(row, c[0], Some(text("a")), Some(text("b")))]).await;
    let last = edit_cell(row, c[1], Some(Cell::Number(1.0)), Some(Cell::Number(2.0)));
    t.save(db, vec![], vec![last.clone()]).await;
    // The reply was lost.
    let before = t.everything().await;
    t.save(db, vec![], vec![last]).await;
    assert_eq!(t.everything().await, before);
    // The same cell: nothing of the save is kept, also not the new row.
    let other = new_row(&[]);
    let r = t.try_save(db, vec![other.clone()], vec![edit_cell(row, c[0], Some(text("a")), Some(text("c")))]).await.unwrap();
    let SavedRows::Conflict { now } = r else { panic!("{r:?}") };
    assert_eq!((now.len(), json!(now[0].cells[&c[0]])), (1, json!({ "Text": "b" })));
    assert_eq!(t.everything().await, before);
    // Emptied by both is no conflict, and an empty cell is one if the user saw something.
    t.save(db, vec![], vec![edit_cell(row, c[0], Some(text("b")), None)]).await;
    t.save(db, vec![], vec![edit_cell(row, c[0], Some(text("b")), Some(text("")))]).await;
    assert!(matches!(t.try_save(db, vec![], vec![edit_cell(row, c[0], Some(text("b")), Some(text("d")))]).await, Ok(SavedRows::Conflict { .. })));
    // It was deleted meanwhile.
    t.asha().call(TrashRows { database: db, ids: vec![row] }).await.unwrap();
    let r = t.try_save(db, vec![], vec![edit_cell(row, c[1], Some(Cell::Number(2.0)), None)]).await.unwrap();
    assert!(matches!(r, SavedRows::Conflict { now } if now.is_empty()));
    structure_fits(&t).await;
}

#[tokio::test]
async fn what_is_refused() {
    let t = T::start().await;
    let kinds = [ColumnKind::Text, number(), ColumnKind::Day, ColumnKind::Choice, ColumnKind::People, ColumnKind::Files, ColumnKind::Link, ColumnKind::CreatedAt, ColumnKind::EditedBy];
    let (db, c) = t.database("x", &kinds).await;
    let title = t.title_of(db).await;
    let row = t.fill(db, title, &[text("a")]).await[0];
    let before = t.everything().await;
    let id = || Id::<Page>::new().to_string();
    for (column, cell, code) in [
        (c[0], Cell::Number(1.0), "folio.value"), (c[0], text(&"x".repeat(20_001)), "folio.limit"), (c[1], text("1"), "folio.value"), (c[2], text("2026-02-31"), "folio.value"), (c[3], text("x"), "folio.value"), (c[3], text(&id()), "folio.not_found"),
        (c[4], Cell::Many(vec![id()]), "folio.not_found"), (c[5], Cell::Many(vec![id()]), "folio.not_found"), (c[6], text("javascript:alert(1)"), "folio.value"), (c[7], Cell::Time(1), "folio.value"), (c[8], Cell::Many(vec![user("asha").to_string()]), "folio.value"),
        (c[0], Cell::Problem("x".into()), "folio.value"), (title, text(&"x".repeat(1_001)), "folio.limit"), (Id::new(), text("a"), "folio.not_found"),
    ] {
        refused(t.try_save(db, vec![new_row(&[(column, cell.clone())])], vec![]).await, code);
        let e = t.try_save(db, vec![], vec![edit_cell(row, column, None, Some(cell))]).await.unwrap_err();
        assert_eq!(e.code, code);
        if column != title && c.contains(&column) { assert_eq!(e.data, Some(json!({ "column": column, "row": row }))); }
    }
    refused(t.try_save(db, vec![], vec![edit_cell(Id::new(), c[0], None, None)]).await, "folio.not_found");
    refused(t.try_save(db, (0..501).map(|_| new_row(&[])).collect(), vec![]).await, "folio.limit");
    refused(t.try_save(db, vec![], vec![edit_cell(row, c[0], None, None), edit_cell(row, c[1], None, None)]).await, "folio.value");
    refused(t.try_save(db, vec![NewRow { place: "?".into(), ..new_row(&[]) }], vec![]).await, "folio.value");
    // An id that a page or a row of another database has.
    let p = t.page("p", None).await;
    let (other, _) = t.database("y", &[]).await;
    refused(t.try_save(other, vec![NewRow { id: row, ..new_row(&[]) }], vec![]).await, "folio.not_found");
    refused(t.try_save(db, vec![NewRow { id: p, ..new_row(&[]) }], vec![]).await, "folio.not_found");
    refused(t.asha().call(CreatePage { id: row, ..page("x", None) }).await, "folio.not_found");
    assert!(t.everything().await.len() > before.len());
    structure_fits(&t).await;
}

/// A row is a page once somebody opens it. Title, place, template and trash stay the same in both.
#[tokio::test]
async fn a_row_as_a_page() {
    let t = T::start().await;
    let (db, c) = t.database("Tasks", &[ColumnKind::Text, ColumnKind::EditedAt]).await;
    let title = t.title_of(db).await;
    let row = t.save(db, vec![new_row(&[(title, text("Paint")), (c[0], text("the fence"))])], vec![]).await[0].id;
    let pages = t.count("page").await;
    assert_eq!(t.found("fence").await, ["Paint"]);
    let o = t.open_row(db, row).await;
    assert_eq!((&*o.text.page.title, o.text.path.len(), o.text.columns.len(), json!(o.row.cells[&c[0]])), ("Paint", 1, 3, json!({ "Text": "the fence" })));
    t.open_row(db, row).await;
    assert_eq!(t.count("page").await, pages + 1);
    assert!(!t.titles().await.contains(&"Paint".into()), "rows are not in the tree");
    t.say(row, "with green").await;
    assert_eq!((t.found("green").await, t.found("fence").await), (vec!["Paint".to_string()], vec!["Paint".to_string()]));
    // Renamed as a page, and as a row.
    t.asha().call(ChangePage { id: row, title: Some("Oil".into()), icon: Some("🎨".into()), template: None }).await.unwrap();
    assert_eq!(t.cell(db, row, title).await, json!({ "Text": "Oil" }));
    let r = t.save(db, vec![], vec![edit_cell(row, title, Some(text("Oil")), Some(text("Wax")))]).await;
    assert!(r[0].text && r[0].icon == "🎨" && r[0].cells.contains_key(&c[1]));
    assert_eq!((t.get(row).await.page.title, t.found("wax").await), ("Wax".into(), vec!["Wax".to_string()]));
    // A page below it brings it into the tree.
    let below = t.page("below", Some(row)).await;
    assert!(t.titles().await.contains(&"Wax".into()) && t.get(below).await.path.len() == 2);
    structure_fits(&t).await;
    // A page created under a database is a row.
    let database = t.info(db).await.page.id;
    let new = t.asha().call(page("Sand", Some(database))).await.unwrap();
    assert_eq!((new.database, t.all(db).await.len()), (Some(db), 2));
    t.asha().call(ChangePage { id: new.id, title: None, icon: None, template: Some(true) }).await.unwrap();
    let info = t.info(db).await;
    assert_eq!((info.rows, info.templates.iter().map(|p| p.id).collect::<Vec<_>>()), (1, vec![new.id]));
    t.say(new.id, "First sand").await;
    // A row from the template has its text and values, except those that are given.
    let made = t.save(db, vec![NewRow { from: Some(new.id), ..new_row(&[(c[0], text("x"))]) }], vec![]).await;
    assert!(made[0].text && json!(made[0].cells[&title]) == json!({ "Text": "Sand" }));
    assert_eq!(shown(&t.get(made[0].id).await), ["First sand"]);
    structure_fits(&t).await;
    t.fits().await;
}

/// "All pages" is a database like the others, but its rows are the pages.
#[tokio::test]
async fn properties_of_every_page() {
    let t = T::start().await;
    let home = t.asha().call(Start {}).await.unwrap().home;
    let p = t.page("p", None).await;
    let add = AddColumn { database: home, column: NewColumn { id: Id::new(), name: "State".into(), settings: ColumnKind::Text, place: "a1".into() } };
    let c = t.asha().call(add).await.unwrap().id;
    t.save(home, vec![], vec![edit_cell(p, c, None, Some(text("new")))]).await;
    let shown = t.get(p).await;
    assert_eq!((json!(shown.row.unwrap().cells[&c]), shown.columns.len()), (json!({ "Text": "new" }), 2));
    // A new row there is a page at the top.
    let q = t.save(home, vec![new_row(&[(t.title_of(home).await, text("q"))])], vec![]).await[0].id;
    assert_eq!((t.titles().await, t.get(q).await.path.len()), (vec!["p".to_string(), "q".into()], 0));
    // Moving within the tree is not moving in the database.
    let place = t.asha().call(ListRows { ..request(home) }).await.unwrap().rows.iter().find(|r| r.id == q).unwrap().place.clone();
    t.asha().call(MovePage { id: q, parent: Some(p), place: "a9".into(), agreed: 0 }).await.unwrap();
    assert_eq!(t.asha().call(ListRows { ..request(home) }).await.unwrap().rows.iter().find(|r| r.id == q).unwrap().place, place);
    // Its rows go to the trash like pages, with all below.
    t.asha().call(TrashRows { database: home, ids: vec![p] }).await.unwrap();
    assert_eq!((t.titles().await.len(), t.all(home).await.len(), t.trashed(home).await), (0, 0, vec![p]));
    t.asha().call(RestoreRows { database: home, ids: vec![p] }).await.unwrap();
    assert_eq!(t.titles().await.len(), 2);
    structure_fits(&t).await;
    t.fits().await;
}

/// What the preview says is lost, and nothing else.
#[tokio::test]
async fn moving_between_databases() {
    let t = T::start().await;
    let home = t.asha().call(Start {}).await.unwrap().home;
    let column = async |database: D, name: &str, settings: ColumnKind| t.asha().call(AddColumn { database, column: NewColumn { id: Id::new(), name: name.into(), settings, place: "a1".into() } }).await.unwrap().id;
    let (a, b) = (t.database("a", &[]).await.0, t.database("b", &[]).await.0);
    let mut own = BTreeMap::new();
    for db in [home, a, b] {
        let state = column(db, "State", ColumnKind::Choice).await;
        own.insert(db, (state, t.choices(state, if db == b { &["done"] } else { &["done", "open"] }).await, column(db, "Note", if db == b { number() } else { ColumnKind::Text }).await));
    }
    let who = column(a, "Who", ColumnKind::People).await;
    let p = t.page("p", None).await;
    t.say(p, "text").await;
    let below = t.page("below", Some(p)).await;
    let (state, choices, note) = own[&home].clone();
    t.save(home, vec![], vec![RowEdit { id: p, place: None, cells: [(state, CellEdit { from: None, to: Some(text(&choices[1].to_string())) }), (note, CellEdit { from: None, to: Some(text("n")) })].into() }]).await;
    let (pa, pb) = (t.info(a).await.page.id, t.info(b).await.page.id);
    let lost = async |parent: Option<P>| t.asha().call(PreviewMove { id: p, parent }).await.unwrap().lost.into_iter().map(|l| (l.name, l.pages)).collect::<BTreeMap<_, _>>();
    let go = |parent, agreed| MovePage { id: p, parent, place: "a3".into(), agreed };
    // Both have them: nothing is lost. The choice is that with the same name.
    assert!(lost(Some(pa)).await.is_empty());
    t.asha().call(go(Some(pa), 0)).await.unwrap();
    t.asha().call(go(Some(pa), 0)).await.unwrap();
    assert_eq!((t.cell(a, p, own[&a].0).await, t.cell(a, p, own[&a].2).await), (json!({ "Text": own[&a].1[1] }), json!({ "Text": "n" })));
    assert_eq!((t.all(home).await.len(), shown(&t.get(p).await), t.get(below).await.page.database), (1, vec!["text".to_string()], Some(home)));
    structure_fits(&t).await;
    // Another type, another choice, and nobody to work on it.
    t.save(a, vec![], vec![edit_cell(p, who, None, Some(Cell::Many(vec![user("asha").to_string()])))]).await;
    assert_eq!(lost(Some(pb)).await, [("State".to_string(), 1), ("Note".into(), 1), ("Who".into(), 1)].into());
    refused(t.asha().call(go(Some(pb), 2)).await, "folio.more_lost");
    t.asha().call(go(Some(pb), 3)).await.unwrap();
    assert_eq!(t.all(b).await[&p], [(t.title_of(b).await, json!({ "Text": "p" }))].into());
    t.asha().call(go(None, 0)).await.unwrap();
    assert_eq!((t.all(home).await.len(), t.all(b).await.len(), t.found("text").await), (2, 0, vec!["p".to_string()]));
    // A database goes under pages, but not into databases.
    refused(t.asha().call(MovePage { id: pa, parent: Some(pb), place: "a0".into(), agreed: 0 }).await, "folio.value");
    t.asha().call(MovePage { id: pa, parent: Some(p), place: "a0".into(), agreed: 0 }).await.unwrap();
    refused(t.asha().call(go(Some(pa), 9)).await, "folio.into_itself");
    structure_fits(&t).await;
    t.fits().await;
}

/// Rows, their pages, pages below them and their database go to the trash and come back by chance.
#[tokio::test]
async fn trash_by_chance() {
    for round in 0..rounds(5) {
        let mut seed = 0x3c6e_f372_fe94_f82bu64.wrapping_mul(2 * round + 1);
        let t = T::start().await;
        let (db, c) = t.database("db", &[ColumnKind::Choices]).await;
        let choice = t.choices(c[0], &["a"]).await[0];
        let database = t.info(db).await.page.id;
        let mut rows: BTreeMap<P, bool> = t.fill(db, c[0], &vec![Cell::Many(vec![choice.to_string()]); 6]).await.into_iter().map(|r| (r, true)).collect();
        let below = t.page("below", Some(*rows.keys().next().unwrap())).await;
        for step in 0..50 {
            let ids: Vec<P> = rows.keys().copied().collect();
            let some: Vec<P> = (0..1 + roll(&mut seed, 3)).map(|_| ids[roll(&mut seed, ids.len())]).collect::<BTreeSet<_>>().into_iter().collect();
            match roll(&mut seed, 5) {
                0 | 1 => {
                    let r = TrashRows { database: db, ids: some.clone() };
                    for _ in 0..2 { t.asha().call(r.clone()).await.unwrap(); }
                    for i in some { rows.insert(i, false); }
                }
                2 => {
                    t.asha().call(RestoreRows { database: db, ids: some.clone() }).await.unwrap();
                    for i in some { rows.insert(i, true); }
                }
                3 if rows[&some[0]] => drop(t.open_row(db, some[0]).await),
                3 => refused(t.asha().call(OpenRow { database: db, id: some[0], today: "2026-12-31".into() }).await, "folio.not_found"),
                _ => {
                    // With the database everything is gone, and comes back as it was.
                    t.asha().call(TrashPages { ids: vec![database] }).await.unwrap();
                    refused(t.asha().call(request(db)).await, "folio.not_found");
                    refused(t.asha().call(RestoreRows { database: db, ids: some }).await, "folio.not_found");
                    let there = t.asha().call(ListTrash {}).await.unwrap();
                    assert_eq!((there[0].page.id, there[0].rows), (database, rows.values().filter(|r| **r).count() as u64), "round {round}, step {step}");
                    t.asha().call(RestorePages { ids: vec![database] }).await.unwrap();
                }
            }
            let wanted: BTreeSet<P> = rows.iter().filter(|r| *r.1).map(|r| *r.0).collect();
            assert_eq!(t.all(db).await.into_keys().collect::<BTreeSet<_>>(), wanted, "round {round}, step {step}");
            assert_eq!(t.trashed(db).await.into_iter().collect::<BTreeSet<_>>(), rows.keys().copied().filter(|r| !wanted.contains(r)).collect());
            assert_eq!(t.asha().call(GetPage { id: below, today: None }).await.is_ok(), rows[&ids[0]], "it goes with its row");
            structure_fits(&t).await;
        }
        for (id, _) in rows.iter().filter(|r| !r.1) {
            t.asha().call(DeletePage { id: *id }).await.unwrap();
            refused(t.asha().call(RestoreRows { database: db, ids: vec![*id] }).await, "folio.not_found");
        }
        assert!(t.trashed(db).await.is_empty());
        t.work().await;
        assert_eq!(t.rows(&format!("SELECT id FROM folio__t_{} ORDER BY id", t.rows(&format!("SELECT CAST(number AS TEXT) FROM folio__database WHERE id = '{db}'")).await[0])).await, rows.iter().filter(|r| *r.1).map(|r| r.0.to_string()).collect::<Vec<_>>());
        structure_fits(&t).await;
        t.fits().await;
        // And the whole database for good.
        t.asha().call(TrashPages { ids: vec![database] }).await.unwrap();
        t.asha().call(DeletePage { id: database }).await.unwrap();
        t.work().await;
        assert_eq!((t.count("database").await, t.count("text").await, t.count("column").await, t.count("choice").await, t.count("view").await), (1, 0, 1, 0, 1));
        structure_fits(&t).await;
    }
}

#[tokio::test]
async fn files_in_cells() {
    let t = T::start().await;
    let (db, c) = t.database("x", &[ColumnKind::Files, ColumnKind::Text]).await;
    let rows = t.fill(db, c[1], &["a", "b"].map(text)).await;
    let (f, lost) = (t.cell_file(db, c[0], rows[0], b"abc").await, t.cell_file(db, c[0], rows[0], b"lost").await);
    let add = |column, row| AddFile { id: Id::new(), page: rows[0], cell: Some((column, row)), name: "a".into(), size: 3, kind: "text/plain".into() };
    refused(t.asha().call(add(c[1], rows[0])).await, "folio.value");
    refused(t.asha().call(add(c[0], rows[1])).await, "folio.not_found");
    refused(t.asha().call(add(c[0], Id::new())).await, "folio.not_found");
    // Pasted into the other row too.
    for r in &rows { t.save(db, vec![], vec![edit_cell(*r, c[0], None, Some(many(&[f])))]).await; }
    let page = t.asha().call(request(db)).await.unwrap();
    assert_eq!(page.titles.values().collect::<Vec<_>>(), ["a.txt"], "names of files");
    t.pass(8 * DAY).await;
    t.night().await;
    refused(t.asha().call(FileLink { id: lost, image: None }).await, "folio.not_found");
    assert_eq!(t.open(f).await, b"abc");
    // It stays as long as the column can come back.
    t.asha().call(DeleteColumn { id: c[0], agreed: 2 }).await.unwrap();
    t.night().await;
    structure_fits(&t).await;
    assert_eq!(t.open(f).await, b"abc");
    t.asha().call(UndoColumn { id: c[0], agreed: 0 }).await.unwrap();
    for r in &rows { t.save(db, vec![], vec![edit_cell(*r, c[0], Some(many(&[f])), None)]).await; }
    structure_fits(&t).await;
    t.night().await;
    assert_eq!(t.count("file").await, 0);
    // A copy uses the same, and keeps it.
    let f = t.cell_file(db, c[0], rows[0], b"abc").await;
    t.save(db, vec![], vec![edit_cell(rows[0], c[0], None, Some(many(&[f])))]).await;
    let database = t.info(db).await.page.id;
    t.asha().call(CopyPage { from: database, id: Id::new(), parent: None, place: "a0".into(), rows: true, today: None }).await.unwrap();
    t.work().await;
    t.asha().call(TrashPages { ids: vec![database] }).await.unwrap();
    t.asha().call(DeletePage { id: database }).await.unwrap();
    t.work().await;
    assert_eq!(t.open(f).await, b"abc");
    structure_fits(&t).await;
}

#[tokio::test]
async fn copies() {
    for count in [3usize, 450] {
        let t = T::start().await;
        let (db, c) = t.database("Tasks", &[ColumnKind::Choice, ColumnKind::People, number()]).await;
        let (title, choices) = (t.title_of(db).await, t.choices(c[0], &["a", "b"]).await);
        let database = t.info(db).await.page.id;
        let row = |n: usize| new_row(&[(title, text(&format!("row {n}"))), (c[0], text(&choices[n % 2].to_string())), (c[1], Cell::Many(vec![user("asha").to_string()])), (c[2], Cell::Number(n as f64))]);
        let rows: Vec<_> = (0..count).map(row).collect();
        t.save(db, rows.clone(), vec![]).await;
        t.say(rows[0].id, "a word").await;
        let template = NewRow { template: true, ..row(7) };
        t.save(db, vec![template.clone()], vec![]).await;
        t.asha().call(TrashRows { database: db, ids: vec![rows[2].id] }).await.unwrap();
        let view = ViewInfo {
            id: Id::new(), name: "B".into(), kind: ViewKind::Board, sort: vec![], columns: vec![], place: "a5".into(), group: Some(Group { column: c[0], by: None, hide_empty: false }),
            filter: Some(Filter::One { column: c[0], how: "is".into(), value: Some(FilterValue::Fixed(text(&choices[0].to_string()))) }),
        };
        t.asha().call(SaveView { database: db, view: view.clone() }).await.unwrap();
        // A page with the database, and links to it and to rows with and without a page.
        let top = t.page("top", None).await;
        t.asha().call(MovePage { id: database, parent: Some(top), place: "a0".into(), agreed: 0 }).await.unwrap();
        t.put(top, "database", json!({ "database": db, "view": view.id })).await;
        t.put(top, "text", json!({ "text": [{ "page": rows[0].id }, { "page": rows[1].id }] })).await;
        for with_rows in [true, false] {
            let new = Id::new();
            let r = CopyPage { from: top, id: new, parent: None, place: "a7".into(), rows: with_rows, today: None };
            t.asha().call(r.clone()).await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail));
            t.work().await;
            t.asha().call(r).await.unwrap();
            let on = t.get(new).await;
            assert!(!on.page.copying, "{count}");
            let copy: D = on.blocks[0].content["database"].as_str().unwrap().parse().unwrap();
            assert_ne!(copy, db);
            let info = t.info(copy).await;
            assert_eq!((info.rows, info.templates.len(), info.page.parent), (if with_rows { count as u64 - 1 } else { 0 }, 1, Some(new)), "{count}");
            let mine = info.views.iter().find(|v| v.name == "B").unwrap();
            assert_eq!(json!(mine.id), on.blocks[0].content["view"]);
            let found = t.asha().call(ListRows { filter: mine.filter.clone(), count: 200, ..request(copy) }).await.unwrap().rows;
            if with_rows {
                assert!(!found.is_empty() && json!(found[0].cells).to_string().contains(&info.columns.iter().find(|c| c.choices.len() == 2).unwrap().choices[0].id.to_string()));
                assert_eq!(shown(&on)[1], "[row 0][row 1]");
                let first = t.asha().call(ListRows { typed: Some("row 0".into()), ..request(copy) }).await.unwrap().rows.remove(0);
                assert!(first.text && first.id != rows[0].id);
                assert_eq!(shown(&t.get(first.id).await), ["a word"]);
            }
            structure_fits(&t).await;
            t.fits().await;
        }
    }
}

