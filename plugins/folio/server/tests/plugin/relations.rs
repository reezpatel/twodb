//! Relations: two columns that always show the same links.
use crate::{databases::*, lists::{request, roll, rounds}, *};
use std::collections::{BTreeSet, HashSet};

pub fn many(ids: &[P]) -> Cell {
    let all: BTreeSet<_> = ids.iter().map(|i| i.to_string()).collect();
    Cell::Many(all.into_iter().collect())
}
pub fn relation(database: D, one: bool) -> ColumnKind {
    ColumnKind::Relation { database, other: Id::new(), one }
}
pub fn other(k: &ColumnKind) -> C {
    match k { ColumnKind::Relation { other, .. } => *other, k => panic!("{k:?}") }
}
impl T {
    pub async fn try_add(&self, database: D, name: &str, settings: ColumnKind) -> Result<ColumnInfo> {
        self.asha().call(AddColumn { database, column: NewColumn { id: Id::new(), name: name.into(), settings, place: "a9".into() } }).await
    }
    pub async fn add_column(&self, database: D, name: &str, settings: ColumnKind) -> C {
        self.try_add(database, name, settings).await.unwrap_or_else(|e| panic!("{name}: {e} {:?} {:?}", e.data, e.detail)).id
    }
    pub async fn column(&self, database: D, id: C) -> ColumnInfo {
        self.info(database).await.columns.into_iter().find(|c| c.id == id).unwrap_or_else(|| panic!("no such column"))
    }
    /// Links a row, no matter with what it was linked before.
    pub async fn try_link(&self, database: D, row: P, column: C, to: &[P]) -> Result<SavedRows> {
        let from = self.all(database).await[&row].get(&column).map(|v| serde_json::from_value(v.clone()).unwrap());
        self.try_save(database, vec![], vec![edit_cell(row, column, from, (!to.is_empty()).then(|| many(to)))]).await
    }
    pub async fn link(&self, database: D, row: P, column: C, to: &[P]) {
        let saved = self.try_link(database, row, column, to).await.unwrap_or_else(|e| panic!("{e} {:?} {:?}", e.data, e.detail));
        assert!(matches!(saved, SavedRows::Saved { .. }), "{saved:?}");
    }
    async fn is_linked(&self, database: D, row: P, column: C, to: &[P]) {
        assert_eq!(self.cell(database, row, column).await, if to.is_empty() { json!(null) } else { json!(many(to)) });
    }
}
/// Tasks and projects, with a relation between them, and three rows in each.
struct Two {
    tasks: D,
    projects: D,
    /// The column of the tasks, and that of the projects.
    a: C,
    b: C,
    t: Vec<P>,
    p: Vec<P>,
}
async fn two(t: &T, one: bool) -> Two {
    let ((tasks, _), (projects, _)) = (t.database("Tasks", &[]).await, t.database("Projects", &[]).await);
    let kind = relation(projects, one);
    let a = t.add_column(tasks, "Project", kind.clone()).await;
    let rows = async |d: D, names: [&str; 3]| t.fill(d, t.title_of(d).await, &names.map(text)).await;
    Two { tasks, projects, a, b: other(&kind), t: rows(tasks, ["t0", "t1", "t2"]).await, p: rows(projects, ["p0", "p1", "p2"]).await }
}

#[tokio::test]
async fn both_sides() {
    let t = T::start().await;
    let s = two(&t, false).await;
    let there = t.column(s.projects, s.b).await;
    assert_eq!((&*there.name, &*there.sql_name, json!(there.settings)), ("Tasks", "tasks", json!(ColumnKind::Relation { database: s.tasks, other: s.a, one: false })));
    t.link(s.tasks, s.t[0], s.a, &[s.p[0], s.p[1]]).await;
    t.link(s.projects, s.p[1], s.b, &[s.t[0], s.t[2]]).await;
    t.is_linked(s.tasks, s.t[0], s.a, &[s.p[0], s.p[1]]).await;
    t.is_linked(s.tasks, s.t[2], s.a, &[s.p[1]]).await;
    t.is_linked(s.projects, s.p[0], s.b, &[s.t[0]]).await;
    // From the other side, and what somebody saw is compared with what is there by now.
    t.link(s.projects, s.p[1], s.b, &[s.t[2]]).await;
    let old = edit_cell(s.t[0], s.a, Some(many(&[s.p[0], s.p[1]])), Some(many(&[s.p[2]])));
    match t.try_save(s.tasks, vec![], vec![old]).await.unwrap() { SavedRows::Conflict { now } => assert_eq!(json!(now[0].cells[&s.a]), json!(many(&[s.p[0]]))), x => panic!("{x:?}") }
    // Sent again.
    let edit = edit_cell(s.t[0], s.a, Some(many(&[s.p[0]])), None);
    for _ in 0..2 { t.save(s.tasks, vec![], vec![edit.clone()]).await; }
    t.is_linked(s.projects, s.p[0], s.b, &[]).await;
    // New rows, titles, and what is no row there.
    let row = t.save(s.tasks, vec![new_row(&[(s.a, many(&[s.p[0], s.p[1]]))])], vec![]).await.remove(0);
    let list = t.asha().call(request(s.tasks)).await.unwrap();
    assert_eq!(list.titles, [(s.p[0], "p0".to_string()), (s.p[1], "p1".into())].into());
    let page = t.asha().call(OpenRow { database: s.tasks, id: row.id, today: "2026-12-31".into() }).await.unwrap();
    assert_eq!((page.text.titles.get(&s.p[0]).map(|t| &**t), json!(page.row.cells[&s.a])), (Some("p0"), json!(many(&[s.p[0], s.p[1]]))));
    for wrong in [s.t[0], P::new()] { refused(t.try_link(s.tasks, s.t[0], s.a, &[wrong]).await, "folio.not_found"); }
    refused(t.try_save(s.tasks, vec![], vec![edit_cell(s.t[0], s.a, None, Some(text(&s.p[0].to_string())))]).await, "folio.value");
    structure_fits(&t).await;
    // Only `one` can be changed, and it is the same request for creating it again.
    let settings = |database, other, one| ChangeColumn { id: s.a, name: None, sql_name: None, place: None, settings: Some(ColumnKind::Relation { database, other, one }) };
    refused(t.asha().call(settings(s.tasks, s.b, false)).await, "folio.value");
    refused(t.asha().call(settings(s.projects, s.a, false)).await, "folio.value");
    let taken = AddColumn { database: s.tasks, column: NewColumn { id: Id::new(), name: "x".into(), settings: ColumnKind::Relation { database: s.projects, other: s.b, one: false }, place: "a0".into() } };
    refused(t.asha().call(taken).await, "folio.not_found");
    let id = Id::new();
    let new = AddColumn { database: s.tasks, column: NewColumn { id, name: "Again".into(), settings: relation(s.projects, true), place: "a0".into() } };
    let first = t.asha().call(new.clone()).await.unwrap();
    let before = t.everything().await;
    assert_eq!(json!(t.asha().call(new).await.unwrap()), json!(first));
    assert_eq!(t.everything().await, before);
    // Renaming one side leaves the other as it is.
    t.asha().call(ChangeColumn { id: s.a, name: Some("New".into()), sql_name: None, place: None, settings: None }).await.unwrap();
    assert_eq!(t.column(s.projects, s.b).await.name, "Tasks");
    t.fits().await;
}

#[tokio::test]
async fn only_one() {
    let t = T::start().await;
    let s = two(&t, true).await;
    refused(t.try_link(s.tasks, s.t[0], s.a, &[s.p[0], s.p[1]]).await, "folio.value");
    t.link(s.projects, s.p[0], s.b, &[s.t[0], s.t[1]]).await;
    // From the other side it would be the second one.
    refused(t.try_link(s.projects, s.p[1], s.b, &[s.t[0]]).await, "folio.value");
    refused(t.try_save(s.projects, vec![new_row(&[(s.b, many(&[s.t[1]]))])], vec![]).await, "folio.value");
    t.is_linked(s.tasks, s.t[0], s.a, &[s.p[0]]).await;
    // Two rows swap in one save.
    t.link(s.projects, s.p[1], s.b, &[s.t[2]]).await;
    let swap = vec![edit_cell(s.p[0], s.b, Some(many(&[s.t[0], s.t[1]])), Some(many(&[s.t[2]]))), edit_cell(s.p[1], s.b, Some(many(&[s.t[2]])), Some(many(&[s.t[0]])))];
    t.save(s.projects, vec![], swap).await;
    for (row, to) in [(0, vec![s.p[1]]), (1, vec![]), (2, vec![s.p[0]])] { t.is_linked(s.tasks, s.t[row], s.a, &to).await; }
    // One in the trash is not in the way, and then does not come back.
    t.asha().call(TrashRows { database: s.projects, ids: vec![s.p[1]] }).await.unwrap();
    t.link(s.projects, s.p[2], s.b, &[s.t[0]]).await;
    t.asha().call(TrashRows { database: s.projects, ids: vec![s.p[0]] }).await.unwrap();
    t.link(s.tasks, s.t[2], s.a, &[s.p[2]]).await;
    t.asha().call(RestoreRows { database: s.projects, ids: vec![s.p[0], s.p[1]] }).await.unwrap();
    t.is_linked(s.projects, s.p[2], s.b, &[s.t[0], s.t[2]]).await;
    for p in [s.p[0], s.p[1]] { t.is_linked(s.projects, p, s.b, &[]).await; }
    structure_fits(&t).await;
    // Many first, then only one.
    let one = |one| ChangeColumn { id: s.b, name: None, sql_name: None, place: None, settings: Some(ColumnKind::Relation { database: s.tasks, other: s.a, one }) };
    refused(t.asha().call(one(true)).await, "folio.value");
    t.link(s.projects, s.p[2], s.b, &[s.t[0]]).await;
    t.asha().call(one(true)).await.unwrap();
    refused(t.try_link(s.tasks, s.t[1], s.a, &[s.p[2]]).await, "folio.value");
    t.asha().call(one(false)).await.unwrap();
    t.link(s.tasks, s.t[1], s.a, &[s.p[2]]).await;
    structure_fits(&t).await;
}

/// Linked rows in the trash are not shown and not counted, but come back.
#[tokio::test]
async fn trash() {
    let t = T::start().await;
    let s = two(&t, false).await;
    t.link(s.tasks, s.t[0], s.a, &[s.p[0], s.p[1]]).await;
    // One of them is a page.
    t.asha().call(OpenRow { database: s.projects, id: s.p[1], today: "2026-12-31".into() }).await.unwrap();
    t.asha().call(TrashRows { database: s.projects, ids: vec![s.p[0], s.p[1]] }).await.unwrap();
    t.is_linked(s.tasks, s.t[0], s.a, &[]).await;
    refused(t.try_link(s.tasks, s.t[1], s.a, &[s.p[0]]).await, "folio.not_found");
    // What is changed meanwhile does not touch them.
    t.link(s.tasks, s.t[0], s.a, &[s.p[2]]).await;
    t.asha().call(RestoreRows { database: s.projects, ids: vec![s.p[0], s.p[1]] }).await.unwrap();
    t.is_linked(s.tasks, s.t[0], s.a, &s.p).await;
    // The whole database goes and comes back.
    let page = t.info(s.projects).await.page.id;
    t.asha().call(TrashPages { ids: vec![page] }).await.unwrap();
    t.is_linked(s.tasks, s.t[0], s.a, &[]).await;
    refused(t.try_link(s.tasks, s.t[1], s.a, &[s.p[0]]).await, "folio.not_found");
    t.asha().call(RestorePages { ids: vec![page] }).await.unwrap();
    t.is_linked(s.tasks, s.t[0], s.a, &s.p).await;
    structure_fits(&t).await;
    // For good.
    t.asha().call(TrashRows { database: s.projects, ids: vec![s.p[0], s.p[1]] }).await.unwrap();
    for id in [s.p[0], s.p[1]] { t.asha().call(DeletePage { id }).await.unwrap(); }
    t.work().await;
    t.is_linked(s.tasks, s.t[0], s.a, &[s.p[2]]).await;
    structure_fits(&t).await;
    // A database that goes for good takes the column on the other side with it, also with what can be undone.
    t.asha().call(ConvertColumn { id: s.a, to: ColumnKind::Text, agreed: 9 }).await.unwrap();
    assert_eq!(t.cell(s.tasks, s.t[0], s.a).await, json!(text("p2")));
    t.asha().call(TrashPages { ids: vec![page] }).await.unwrap();
    t.asha().call(DeletePage { id: page }).await.unwrap();
    t.work().await;
    t.night().await;
    refused(t.asha().call(UndoColumn { id: s.a, agreed: 9 }).await, "folio.value");
    assert_eq!(t.cell(s.tasks, s.t[0], s.a).await, json!(text("p2")));
    structure_fits(&t).await;
    assert_eq!(t.count("spare").await, 0);
    t.fits().await;
}

/// Both sides go, and both come back.
#[tokio::test]
async fn deleting_and_converting() {
    for from in 0..2 {
        let t = T::start().await;
        let s = two(&t, false).await;
        t.link(s.tasks, s.t[0], s.a, &[s.p[0], s.p[1]]).await;
        let ((d, c, name), (od, o)) = if from == 0 { ((s.tasks, s.a, "Projects"), (s.projects, s.b)) } else { ((s.projects, s.b, "Tasks"), (s.tasks, s.a)) };
        let before = (t.all(s.tasks).await, t.all(s.projects).await);
        let p = t.preview(c, ColumnStep::Delete).await;
        assert_eq!((p.filled, p.lost), if from == 0 { (1, 1) } else { (2, 2) });
        assert_eq!(p.other_side.map(|o| o.database).as_deref(), Some(name));
        assert_eq!(p.examples, if from == 0 { vec!["p0, p1"] } else { vec!["t0"] });
        refused(t.asha().call(DeleteColumn { id: c, agreed: 0 }).await, "folio.more_lost");
        t.asha().call(DeleteColumn { id: c, agreed: 2 }).await.unwrap();
        for (d, c) in [(d, c), (od, o)] { let i = t.info(d).await; assert!(!i.columns.iter().any(|x| x.id == c) && i.deleted.iter().any(|x| x.id == c)); }
        structure_fits(&t).await;
        // From the other side.
        t.asha().call(UndoColumn { id: o, agreed: 0 }).await.unwrap();
        assert_eq!((t.all(s.tasks).await, t.all(s.projects).await), before);
        // Into a text, which has the titles.
        let p = t.preview(c, ColumnStep::Convert(ColumnKind::Text)).await;
        assert_eq!((p.lost, p.other_side.map(|o| o.database).as_deref()), (0, Some(name)));
        t.asha().call(ConvertColumn { id: c, to: ColumnKind::Text, agreed: 0 }).await.unwrap();
        assert_eq!(t.cell(d, if from == 0 { s.t[0] } else { s.p[0] }, c).await, json!(text(if from == 0 { "p0, p1" } else { "t0" })));
        assert!(t.info(od).await.deleted.iter().any(|x| x.id == o));
        refused(t.asha().call(UndoColumn { id: o, agreed: 0 }).await, "folio.value");
        structure_fits(&t).await;
        t.asha().call(UndoColumn { id: c, agreed: 0 }).await.unwrap();
        assert_eq!((t.all(s.tasks).await, t.all(s.projects).await), before);
        // Each other type loses all of it, but the undo brings it back.
        for to in [number(), ColumnKind::Checkbox, ColumnKind::Day, ColumnKind::People, ColumnKind::Files] {
            let lost = t.preview(c, ColumnStep::Convert(to.clone())).await.lost;
            assert_eq!(lost, if from == 0 { 1 } else { 2 }, "{to:?}");
            t.asha().call(ConvertColumn { id: c, to, agreed: lost }).await.unwrap();
            t.asha().call(UndoColumn { id: c, agreed: 0 }).await.unwrap();
        }
        assert_eq!((t.all(s.tasks).await, t.all(s.projects).await), before);
        // After 30 days nothing is left of either.
        t.asha().call(ConvertColumn { id: c, to: ColumnKind::Text, agreed: 0 }).await.unwrap();
        for (table, column) in [("column", "deleted_at"), ("old_column", "until")] { t.sql(&format!("UPDATE folio__{table} SET {column} = {column} - {}", 31 * DAY)).await; }
        t.night().await;
        structure_fits(&t).await;
        assert_eq!((t.count("old_column").await, t.count("spare").await, t.info(od).await.deleted.len()), (0, 0, 0));
        assert_eq!(t.info(od).await.columns.len(), 1);
        t.fits().await;
    }
}

/// A text becomes links to rows with these titles.
#[tokio::test]
async fn from_a_text() {
    let t = T::start().await;
    let (db, c) = t.database("Tasks", &[ColumnKind::Text]).await;
    let (projects, _) = t.database("Projects", &[]).await;
    let p = t.fill(projects, t.title_of(projects).await, &["Garden", "House, large", "garden", "Äpfel"].map(text)).await;
    let rows = t.fill(db, c[0], &["garden", "House, large", " garden , apfel", "garden, nothing", "nothing", ","].map(text)).await;
    let kind = relation(projects, false);
    let made = t.preview(c[0], ColumnStep::Convert(kind.clone())).await;
    assert_eq!((made.filled, made.lost, made.examples), (6, 2, vec!["garden, nothing".to_string(), "nothing".into()]));
    let before = t.all(db).await;
    refused(t.asha().call(ConvertColumn { id: c[0], to: kind.clone(), agreed: 1 }).await, "folio.more_lost");
    t.asha().call(ConvertColumn { id: c[0], to: kind.clone(), agreed: 2 }).await.unwrap();
    for (row, to) in rows.iter().zip([vec![p[0]], vec![p[1]], vec![p[0], p[3]], vec![p[0]], vec![], vec![]]) { t.is_linked(db, *row, c[0], &to).await; }
    t.is_linked(projects, p[3], other(&kind), &[rows[2]]).await;
    structure_fits(&t).await;
    // The undo loses what was linked since, and the other side goes for good.
    t.link(projects, p[2], other(&kind), &[rows[4]]).await;
    assert_eq!(t.preview(c[0], ColumnStep::Undo).await.lost, 1);
    t.asha().call(UndoColumn { id: c[0], agreed: 1 }).await.unwrap();
    assert_eq!(t.all(db).await, before);
    let info = t.info(projects).await;
    assert_eq!((info.columns.len(), info.deleted.len()), (1, 0));
    t.night().await;
    structure_fits(&t).await;
    // Only one: the first.
    t.asha().call(ConvertColumn { id: c[0], to: relation(projects, true), agreed: 3 }).await.unwrap();
    t.is_linked(db, rows[2], c[0], &[p[0]]).await;
    structure_fits(&t).await;
}

/// A database that is linked with itself: tasks and what they wait for.
#[tokio::test]
async fn with_itself() {
    let t = T::start().await;
    let (db, _) = t.database("Tasks", &[]).await;
    let kind = relation(db, false);
    let (a, b) = (t.add_column(db, "Waits for", kind.clone()).await, other(&kind));
    let rows = t.fill(db, t.title_of(db).await, &["0", "1", "2"].map(text)).await;
    assert_eq!(t.column(db, b).await.name, "Linked in Waits for");
    t.link(db, rows[0], a, &[rows[1], rows[0]]).await;
    t.link(db, rows[1], b, &[rows[0], rows[2]]).await;
    for (row, column, to) in [(0, a, vec![rows[0], rows[1]]), (2, a, vec![rows[1]]), (0, b, vec![rows[0]]), (1, b, vec![rows[0], rows[2]])] { t.is_linked(db, rows[row], column, &to).await; }
    structure_fits(&t).await;
    t.asha().call(ConvertColumn { id: b, to: ColumnKind::Text, agreed: 0 }).await.unwrap();
    assert_eq!((t.cell(db, rows[1], b).await, t.info(db).await.columns.len()), (json!(text("0, 2")), 2));
    t.asha().call(UndoColumn { id: b, agreed: 0 }).await.unwrap();
    t.is_linked(db, rows[0], a, &[rows[0], rows[1]]).await;
    refused(t.try_add(db, "x", ColumnKind::Relation { database: db, other: a, one: false }).await, "folio.not_found");
    // "All pages" too: every page can have others.
    let home = t.asha().call(Start {}).await.unwrap().home;
    let c = t.add_column(home, "Next", relation(home, true)).await;
    let (p, q) = (t.page("p", None).await, t.page("q", None).await);
    t.link(home, p, c, &[q]).await;
    assert_eq!(t.get(p).await.titles, [(q, "q".to_string())].into());
    t.asha().call(TrashPages { ids: vec![q] }).await.unwrap();
    assert!(t.get(p).await.titles.is_empty());
    t.asha().call(RestorePages { ids: vec![q] }).await.unwrap();
    assert_eq!(t.get(p).await.titles.len(), 1);
    structure_fits(&t).await;
    t.fits().await;
}

#[tokio::test]
async fn filters_and_sorting() {
    let t = T::start().await;
    let s = two(&t, false).await;
    let more = t.fill(s.tasks, t.title_of(s.tasks).await, &["t3", "t4"].map(text)).await;
    let rows = [s.t.clone(), more].concat();
    // t0: p1; t1: p0 and p2; t2: p2; t3: only one in the trash; t4: none
    let gone = t.fill(s.projects, t.title_of(s.projects).await, &[text("gone")]).await[0];
    for (row, to) in [(0, vec![s.p[1], gone]), (1, vec![s.p[0], s.p[2]]), (2, vec![s.p[2]]), (3, vec![gone])] { t.link(s.tasks, rows[row], s.a, &to).await; }
    t.asha().call(TrashRows { database: s.projects, ids: vec![gone] }).await.unwrap();
    let found = async |filter: Option<Filter>, sort: Vec<Sort>| {
        let all = t.asha().call(ListRows { filter, sort, ..request(s.tasks) }).await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail)).rows;
        all.iter().map(|r| rows.iter().position(|x| x == &r.id).unwrap()).collect::<Vec<_>>()
    };
    let one = |how: &str, ids: &[P]| Some(Filter::One { column: s.a, how: how.into(), value: (!ids.is_empty()).then(|| FilterValue::Fixed(many(ids))) });
    for (how, ids, wanted) in [
        ("contains", vec![s.p[2]], vec![1, 2]), ("any_of", vec![s.p[1], s.p[2]], vec![0, 1, 2]), ("all_of", vec![s.p[0], s.p[2]], vec![1]), ("is", vec![s.p[2]], vec![2]), ("is", vec![s.p[1]], vec![0]), ("is_not", vec![s.p[2]], vec![0, 1, 3, 4]),
        ("none_of", vec![s.p[0], s.p[1]], vec![2, 3, 4]), ("contains_not", vec![s.p[2]], vec![0, 3, 4]), ("empty", vec![], vec![3, 4]), ("not_empty", vec![], vec![0, 1, 2]), ("contains", vec![gone], vec![]),
    ] {
        let mut all = found(one(how, &ids), vec![]).await;
        all.sort();
        assert_eq!(all, wanted, "{how} {ids:?}");
    }
    // By title: "p0, p2", "p1", "p2", and the empty ones last.
    assert_eq!(found(None, vec![Sort { column: s.a, down: false }]).await[..3], [1, 0, 2]);
    assert_eq!(found(None, vec![Sort { column: s.a, down: true }]).await[..3], [2, 0, 1]);
    refused(t.asha().call(ListRows { filter: one("contains", &[s.t[0]]), ..request(s.tasks) }).await, "folio.not_found");
    let group = Group { column: s.a, by: None, hide_empty: false };
    let totals = ["filled", "unique"].map(|how| GroupRows { database: s.tasks, filter: None, group: None, totals: vec![ShownColumn { column: s.a, width: 0, total: Some(how.into()) }], today: "2026-12-31".into() });
    for g in totals { assert_eq!(json!(t.asha().call(g).await.unwrap()[0].totals[&s.a]), json!(Cell::Number(3.0))); }
    refused(t.asha().call(GroupRows { database: s.tasks, filter: None, group: Some(group), totals: vec![], today: "2026-12-31".into() }).await, "folio.value");
    // A view with a row that goes for good shows the rest.
    let view = ViewInfo { id: Id::new(), name: "Mine".into(), kind: ViewKind::Table, filter: Some(Filter::All(vec![one("any_of", &[s.p[1], gone]).unwrap()])), sort: vec![], group: None, columns: vec![], place: "a5".into() };
    t.asha().call(SaveView { database: s.tasks, view: view.clone() }).await.unwrap();
    assert_eq!(t.preview(s.a, ColumnStep::Delete).await.used_by, ["Mine"]);
    assert_eq!(t.preview(s.b, ColumnStep::Delete).await.used_by, ["Mine (Tasks)"]);
    t.asha().call(DeletePage { id: gone }).await.unwrap();
    t.work().await;
    let shown = t.info(s.tasks).await.views.into_iter().find(|v| v.id == view.id).unwrap();
    assert_eq!(json!(shown.filter), json!(Filter::All(vec![one("any_of", &[s.p[1]]).unwrap()])));
}

/// Two databases below one page are copied: the copies are linked with each other. One alone stays linked with the old one.
#[tokio::test]
async fn copies() {
    let t = T::start().await;
    let top = t.page("top", None).await;
    let make = async |title: &str, columns| { let r = with_page(page(title, Some(top)), columns); let id = r.id; t.asha().call(r).await.unwrap(); id };
    let (tasks, projects, outside) = (make("Tasks", vec![]).await, make("Projects", vec![]).await, t.database("Outside", &[]).await.0);
    let (k, l) = (relation(projects, false), relation(outside, false));
    let (a, x) = (t.add_column(tasks, "Project", k.clone()).await, t.add_column(tasks, "Out", l.clone()).await);
    let me = t.add_column(tasks, "Next", relation(tasks, true)).await;
    // Rows with the same place are in the order of their ids, and copies have others.
    let fill = async |d: D, names: &[&str]| {
        let title = t.title_of(d).await;
        let rows = names.iter().enumerate().map(|(i, n)| NewRow { place: format!("a{}", i + 1), ..new_row(&[(title, text(n))]) }).collect();
        t.save(d, rows, vec![]).await.into_iter().map(|r| r.id).collect::<Vec<_>>()
    };
    let (rows, p, o) = (fill(tasks, &["t0", "t1"]).await, fill(projects, &["p0", "p1"]).await, fill(outside, &["o"]).await);
    t.link(tasks, rows[0], a, &[p[0], p[1]]).await;
    t.link(tasks, rows[1], x, &[o[0]]).await;
    t.link(tasks, rows[0], me, &[rows[1]]).await;
    t.add_column(projects, "Count", ColumnKind::Rollup { relation: other(&k), column: t.title_of(tasks).await, how: "all".into() }).await;
    t.add_column(tasks, "Names", ColumnKind::Formula { text: format!("concat({{{a}}}, \"/\", {{{me}}})") }).await;
    let filter = Some(Filter::One { column: a, how: "contains".into(), value: Some(FilterValue::Fixed(many(&[p[1]]))) });
    t.asha().call(SaveView { database: tasks, view: ViewInfo { id: Id::new(), name: "Mine".into(), kind: ViewKind::Table, filter, sort: vec![], group: None, columns: vec![], place: "a9".into() } }).await.unwrap();
    // The cells of all rows, with names of columns, and titles instead of ids.
    let shown = async |d: D| {
        let (list, info) = (t.asha().call(request(d)).await.unwrap(), t.info(d).await);
        let mut all: Vec<_> = list.rows.iter().map(|r| r.cells.iter().map(|(c, v)| {
            let v = match v { Cell::Many(ids) => { let mut n: Vec<_> = ids.iter().map(|i| list.titles[&i.parse().unwrap()].clone()).collect(); n.sort(); json!(n) } v => json!(v) };
            (info.columns.iter().find(|x| x.id == *c).unwrap().name.clone(), v)
        }).collect::<BTreeMap<_, _>>()).collect();
        all.sort_by_key(|r| json!(r).to_string());
        all
    };
    let before = (shown(tasks).await, shown(projects).await);
    assert_eq!(json!(before.0[1])["Names"], json!(text("p0, p1/t1")), "{before:?}");
    for (from, rows_too) in [(top, true), (Id::from_bytes(tasks.to_bytes()), true), (Id::from_bytes(tasks.to_bytes()), false)] {
        let known: HashSet<String> = t.rows("SELECT id FROM folio__database").await.into_iter().collect();
        let page = t.asha().call(CopyPage { from, id: Id::new(), parent: None, place: "a0".into(), rows: rows_too, today: None }).await.unwrap();
        assert!(!page.copying);
        structure_fits(&t).await;
        t.fits().await;
        let mut new = BTreeMap::new();
        for d in t.rows("SELECT id FROM folio__database").await.into_iter().filter(|d| !known.contains(d)) { let i = t.info(d.parse().unwrap()).await; new.insert(i.page.title.clone(), i); }
        let copy = &new["Tasks"];
        let leads = |i: &DatabaseInfo, name: &str| match &i.columns.iter().find(|c| c.name == name).unwrap().settings { ColumnKind::Relation { database, .. } => *database, k => panic!("{k:?}") };
        assert_eq!((leads(copy, "Out"), leads(copy, "Next")), (outside, copy.id));
        if !rows_too { assert!(shown(copy.id).await.is_empty()); continue; }
        assert_eq!(shown(copy.id).await, before.0);
        if from == top {
            assert_eq!((leads(copy, "Project"), new.len()), (new["Projects"].id, 2));
            assert_eq!(shown(new["Projects"].id).await, before.1);
            let id = copy.views.iter().find(|v| v.name == "Mine").unwrap().filter.clone();
            assert_eq!(t.asha().call(ListRows { filter: id, ..request(copy.id) }).await.unwrap().rows.len(), 1);
        } else {
            assert_eq!((leads(copy, "Project"), new.len()), (projects, 1));
        }
        assert_eq!((shown(tasks).await, t.info(outside).await.columns.len()), (before.0.clone(), if from == top { 3 } else { 4 }));
    }
}

/// Pages with links go into another database, and a copied page is linked with the copies.
#[tokio::test]
async fn pages() {
    let t = T::start().await;
    let s = two(&t, false).await;
    t.link(s.tasks, s.t[0], s.a, &[s.p[0]]).await;
    // The same name, and to the same database.
    let (db, _) = t.database("More", &[]).await;
    let c = t.add_column(db, "Project", relation(s.projects, false)).await;
    let (elsewhere, _) = t.database("Elsewhere", &[]).await;
    t.add_column(elsewhere, "Project", relation(db, false)).await;
    let to = |d: D| Some(Id::from_bytes(d.to_bytes()));
    t.asha().call(OpenRow { database: s.tasks, id: s.t[0], today: "2026-12-31".into() }).await.unwrap();
    assert_eq!(t.asha().call(PreviewMove { id: s.t[0], parent: to(elsewhere) }).await.unwrap().lost.len(), 1);
    assert_eq!(t.asha().call(PreviewMove { id: s.t[0], parent: to(db) }).await.unwrap().lost.len(), 0);
    t.asha().call(MovePage { id: s.t[0], parent: to(db), place: "a0".into(), agreed: 0 }).await.unwrap();
    t.is_linked(db, s.t[0], c, &[s.p[0]]).await;
    t.is_linked(s.projects, s.p[0], s.b, &[]).await;
    structure_fits(&t).await;
    let home = t.asha().call(Start {}).await.unwrap().home;
    let next = t.add_column(home, "Next", relation(home, false)).await;
    let (a, out) = (t.page("a", None).await, t.page("out", None).await);
    let b = t.page("b", Some(a)).await;
    t.link(home, a, next, &[b, out]).await;
    let copy = t.asha().call(CopyPage { from: a, id: Id::new(), parent: None, place: "a0".into(), rows: true, today: None }).await.unwrap().id;
    let below: P = t.rows(&format!("SELECT id FROM folio__page WHERE parent_id = '{copy}'")).await[0].parse().unwrap();
    t.is_linked(home, copy, next, &[below, out]).await;
    t.is_linked(home, a, next, &[b, out]).await;
    structure_fits(&t).await;
    t.fits().await;
}

#[tokio::test]
async fn templates() {
    let t = T::start().await;
    let s = two(&t, true).await;
    let template = |cells: &[(C, Cell)]| NewRow { template: true, ..new_row(cells) };
    let new = t.save(s.projects, vec![template(&[(s.b, many(&[s.t[0]]))])], vec![]).await.remove(0);
    // It does not count on the other side, so it can have what a row has.
    t.is_linked(s.tasks, s.t[0], s.a, &[]).await;
    t.link(s.projects, s.p[0], s.b, &[s.t[0]]).await;
    assert_eq!(json!(t.info(s.projects).await.templates.len()), json!(1));
    structure_fits(&t).await;
    // When it becomes a row itself, it does not take the link away.
    let to_row = async |id: P| {
        t.asha().call(OpenRow { database: s.projects, id, today: "2026-12-31".into() }).await.unwrap();
        t.asha().call(ChangePage { id, title: None, icon: None, template: Some(false) }).await.unwrap();
    };
    let second = t.save(s.projects, vec![template(&[(s.b, many(&[s.t[0], s.t[1]]))])], vec![]).await.remove(0);
    to_row(second.id).await;
    t.is_linked(s.projects, second.id, s.b, &[s.t[1]]).await;
    t.is_linked(s.projects, s.p[0], s.b, &[s.t[0]]).await;
    t.is_linked(s.tasks, s.t[0], s.a, &[s.p[0]]).await;
    structure_fits(&t).await;
    // A row from it has only what is free.
    let row = t.save(s.projects, vec![NewRow { from: Some(new.id), ..new_row(&[]) }], vec![]).await.remove(0);
    assert!(!row.cells.contains_key(&s.b));
    let new = t.save(s.tasks, vec![template(&[(s.a, many(&[s.p[1]]))])], vec![]).await.remove(0);
    for _ in 0..2 { let row = t.save(s.tasks, vec![NewRow { from: Some(new.id), ..new_row(&[]) }], vec![]).await.remove(0); assert_eq!(json!(row.cells[&s.a]), json!(many(&[s.p[1]]))); }
    structure_fits(&t).await;
}

/// The template is copied, but the row it is linked with is not.
#[tokio::test]
async fn a_copy_without_rows() {
    let t = T::start().await;
    let top = t.page("top", None).await;
    let make = async |title: &str| { let r = with_page(page(title, Some(top)), vec![]); let id = r.id; t.asha().call(r).await.unwrap(); id };
    let (tasks, projects) = (make("Tasks").await, make("Projects").await);
    let a = t.add_column(tasks, "Project", relation(projects, false)).await;
    let p = t.save(projects, vec![new_row(&[(t.title_of(projects).await, text("p"))])], vec![]).await.remove(0).id;
    let link = [(t.title_of(tasks).await, text("template")), (a, many(&[p]))];
    t.save(tasks, vec![NewRow { template: true, ..new_row(&link) }], vec![]).await;
    let known: HashSet<String> = t.rows("SELECT id FROM folio__database").await.into_iter().collect();
    t.asha().call(CopyPage { from: top, id: Id::new(), parent: None, place: "a0".into(), rows: false, today: None }).await.unwrap();
    let mut templates = 0;
    for d in t.rows("SELECT id FROM folio__database").await.into_iter().filter(|d| !known.contains(d)) {
        let new = t.info(d.parse().unwrap()).await;
        assert_eq!(new.rows, 0);
        templates += new.templates.len();
    }
    assert_eq!(templates, 1);
    // No pair is left that leads to nothing.
    structure_fits(&t).await;
    t.fits().await;
}

/// Nothing is left of a deleted space.
#[tokio::test]
async fn a_deleted_space() {
    let t = T::start().await;
    let s = two(&t, false).await;
    t.link(s.tasks, s.t[0], s.a, &[s.p[0]]).await;
    t.asha().call(ConvertColumn { id: s.a, to: ColumnKind::Text, agreed: 0 }).await.unwrap();
    t.add_column(s.tasks, "More", relation(s.projects, false)).await;
    let (other, _) = t.database_in(&t.at_home(), "Stays", &[]).await;
    t.k.workspace().delete_space(user("the owner"), t.k.space("work").await).await.unwrap();
    t.work().await;
    t.night().await;
    structure_fits(&t).await;
    assert_eq!(t.rows("SELECT id FROM folio__database WHERE sql_name <> 'all_pages'").await, [other.to_string()]);
    assert_eq!((t.count("column").await, t.count("spare").await, t.count("old_column").await), (2, 0, 0));
}

/// Two databases, relations in and between them, and everything that can be done with these. A simple model has the pairs.
#[tokio::test]
async fn by_chance() {
    #[derive(Clone, Default)]
    struct Pairs {
        a: usize,
        b: usize,
        one: (bool, bool),
        columns: Vec<C>,
        pairs: BTreeSet<(P, P)>,
        deleted: bool,
        /// Which side is a text now, and what is in it.
        converted: Option<usize>,
    }
    for round in 0..rounds(5) {
        let mut seed = 0x6c62_272e_07bb_0142u64.wrapping_mul(2 * round + 1);
        let t = T::start().await;
        let dbs = [t.database("A", &[]).await.0, t.database("B", &[]).await.0];
        let mut rows: Vec<Vec<P>> = vec![];
        for d in dbs { rows.push(t.fill(d, t.title_of(d).await, &["0", "1", "2", "3", "4"].map(text)).await); }
        let (mut model, mut hidden): (Vec<Pairs>, BTreeSet<P>) = Default::default();
        for step in 0..90 {
            let what = roll(&mut seed, 12);
            if model.is_empty() || what == 0 && model.len() < 5 {
                let (a, b, one) = (roll(&mut seed, 2), roll(&mut seed, 2), roll(&mut seed, 3) == 0);
                let kind = relation(dbs[b], one);
                let id = t.add_column(dbs[a], &format!("R{step}"), kind.clone()).await;
                model.push(Pairs { a, b, one: (one, false), columns: vec![id, other(&kind)], ..Pairs::default() });
                continue;
            }
            let n = roll(&mut seed, model.len());
            let m = &mut model[n];
            let side = roll(&mut seed, 2);
            let (c, d) = (m.columns[side], [m.a, m.b][side]);
            let gone = m.deleted || m.converted.is_some();
            match what {
                1 => {
                    let r = t.asha().call(DeleteColumn { id: c, agreed: 99 }).await;
                    // The text can also be deleted, but that is another test.
                    if m.converted.is_none() { r.unwrap(); m.deleted = true; } else if m.converted == Some(side) { r.unwrap(); t.asha().call(UndoColumn { id: c, agreed: 99 }).await.unwrap(); } else { r.unwrap(); }
                }
                2 | 3 => {
                    let r = t.asha().call(UndoColumn { id: c, agreed: 99 }).await;
                    match (m.deleted, m.converted) {
                        (true, _) => { r.unwrap(); m.deleted = false; }
                        (_, Some(s)) if s == side => { r.unwrap(); m.converted = None; }
                        _ => refused(r, "folio.value"),
                    }
                }
                4 if !gone => { t.asha().call(ConvertColumn { id: c, to: ColumnKind::Text, agreed: 99 }).await.unwrap(); m.converted = Some(side); }
                5 => {
                    let (d, row) = (roll(&mut seed, 2), roll(&mut seed, 5));
                    let id = rows[d][row];
                    if hidden.remove(&id) { t.asha().call(RestoreRows { database: dbs[d], ids: vec![id] }).await.unwrap(); } else if hidden.len() < 4 { t.asha().call(TrashRows { database: dbs[d], ids: vec![id] }).await.unwrap(); hidden.insert(id); }
                }
                _ if !gone => {
                    let row = rows[d][roll(&mut seed, 5)];
                    let to: Vec<P> = rows[[m.b, m.a][side]].iter().copied().filter(|r| !hidden.contains(r) && roll(&mut seed, 3) == 0).collect();
                    if hidden.contains(&row) { continue; }
                    let (mine, theirs) = if side == 0 { m.one } else { (m.one.1, m.one.0) };
                    let turned = |p: &(P, P)| if side == 0 { *p } else { (p.1, p.0) };
                    let other_row = |p: &(P, P)| !hidden.contains(&p.0) && !hidden.contains(&p.1);
                    let taken = theirs && m.pairs.iter().filter(|p| other_row(p)).map(turned).any(|(a, b)| a != row && to.contains(&b));
                    let r = t.try_link(dbs[d], row, c, &to).await;
                    if mine && to.len() > 1 || taken { refused(r, "folio.value"); continue; }
                    assert!(matches!(r.unwrap(), SavedRows::Saved { .. }));
                    m.pairs = m.pairs.iter().map(turned).filter(|(a, b)| {
                        let own = *a == row;
                        !(own && !hidden.contains(b)) && !(own && mine && !to.is_empty()) && !(theirs && !own && to.contains(b))
                    }).chain(to.iter().map(|b| (row, *b))).map(|p| turned(&p)).collect();
                }
                _ => {}
            }
            if roll(&mut seed, 15) == 0 { t.night().await; }
            for (i, d) in dbs.iter().enumerate() {
                let all = t.all(*d).await;
                for m in &model {
                    for side in 0..2 {
                        if [m.a, m.b][side] != i { continue; }
                        let c = m.columns[side];
                        let there = t.info(*d).await.columns.iter().any(|x| x.id == c);
                        assert_eq!(there, !m.deleted && m.converted.is_none_or(|s| s == side), "round {round}, step {step}");
                        if m.converted.is_some() || !there { continue; }
                        for row in rows[i].iter().filter(|r| !hidden.contains(r)) {
                            let wanted: Vec<P> = m.pairs.iter().map(|p| if side == 0 { *p } else { (p.1, p.0) }).filter(|p| p.0 == *row && !hidden.contains(&p.1)).map(|p| p.1).collect();
                            assert_eq!(all[row].get(&c).cloned(), (!wanted.is_empty()).then(|| json!(many(&wanted))), "round {round}, step {step}, side {side}");
                        }
                    }
                }
            }
            if step % 10 == 9 { structure_fits(&t).await; }
        }
        for (table, column) in [("column", "deleted_at"), ("old_column", "until")] { t.sql(&format!("UPDATE folio__{table} SET {column} = {column} - {}", 31 * DAY)).await; }
        t.night().await;
        structure_fits(&t).await;
        assert_eq!((t.count("old_column").await, t.count("spare").await), (0, 0));
        let left: usize = model.iter().map(|m| if m.deleted { 0 } else if m.converted.is_some() { 1 } else { 2 }).sum();
        assert_eq!(t.rows("SELECT id FROM folio__column WHERE settings <> '\"Title\"'").await.len(), left);
        t.fits().await;
    }
}
