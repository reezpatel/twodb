//! Formulas and rollups. What each function does is in the tests of `folio-core`.
use crate::{databases::*, lists::{TODAY, request, roll, rounds}, relations::{many, other, relation}, *};
use std::collections::BTreeSet;

pub fn formula(text: impl Into<String>) -> ColumnKind {
    ColumnKind::Formula { text: text.into() }
}
pub fn rollup(relation: C, column: C, how: &str) -> ColumnKind {
    ColumnKind::Rollup { relation, column, how: how.into() }
}
fn n(n: f64) -> Value {
    json!(Cell::Number(n))
}
/// Projects with tasks. A task has a price, a day, and whether it is done.
struct Shop {
    projects: D,
    tasks: D,
    /// The relation of the projects, and that of the tasks.
    of: C,
    project: C,
    price: C,
    day: C,
    done: C,
    p: Vec<P>,
    t: Vec<P>,
}
async fn shop(t: &T) -> Shop {
    let (projects, _) = t.database("Projects", &[]).await;
    let (tasks, c) = t.database("Tasks", &[number(), ColumnKind::Day, ColumnKind::Checkbox]).await;
    for (id, name) in c.iter().zip(["Price", "Day", "Done"]) { t.asha().call(ChangeColumn { id: *id, name: Some(name.into()), sql_name: None, place: None, settings: None }).await.unwrap(); }
    let kind = relation(projects, false);
    let project = t.add_column(tasks, "Project", kind.clone()).await;
    let p = t.fill(projects, t.title_of(projects).await, &["Garden", "House"].map(text)).await;
    let title = t.title_of(tasks).await;
    let row = |name: &str, price: f64, day: &str, done: bool, to: &[P]| {
        let mut cells = vec![(title, text(name)), (c[0], Cell::Number(price)), (c[1], text(day)), (project, many(to))];
        if done { cells.push((c[2], Cell::Yes(true))); }
        new_row(&cells)
    };
    let rows = vec![row("dig", 10.0, "2026-01-31", true, &[p[0]]), row("plant", 2.5, "2026-12-31", false, &p), row("paint", 0.1, "2027-01-01", false, &[p[1]])];
    let rows = t.save(tasks, rows, vec![]).await.into_iter().map(|r| r.id).collect();
    Shop { projects, tasks, of: other(&kind), project, price: c[0], day: c[1], done: c[2], p, t: rows }
}
impl T {
    async fn check(&self, database: D, column: Option<C>, text: &str) -> FormulaCheck {
        self.asha().call(CheckFormula { database, column, text: text.into(), today: TODAY.into() }).await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail))
    }
    /// The cells of a column, in the order of the rows.
    async fn column_of(&self, database: D, column: C, rows: &[P]) -> Vec<Value> {
        let all = self.all(database).await;
        rows.iter().map(|r| all[r].get(&column).cloned().unwrap_or(json!(null))).collect()
    }
    async fn problem(&self, database: D, row: P, column: C) -> String {
        match serde_json::from_value(self.cell(database, row, column).await) { Ok(Cell::Problem(p)) => p, x => panic!("{x:?}") }
    }
}

/// The examples of the plan.
#[tokio::test]
async fn formulas() {
    let t = T::start().await;
    let s = shop(&t).await;
    let (price, day, done) = (s.price, s.day, s.done);
    let total = t.try_add(s.tasks, "Total", formula(format!("if({{{done}}}, 0, {{{price}}} * 2 * 1.19)"))).await.unwrap();
    assert_eq!((total.gives.as_deref(), json!(total.settings)), (Some("number"), json!(formula(format!("if({{{done}}}, 0, {{{price}}} * 2 * 1.19)")))));
    assert_eq!(t.column_of(s.tasks, total.id, &s.t).await, [n(0.0), n(5.95), n(0.238)]);
    let late = t.add_column(s.tasks, "Late", formula(format!("dateadd({{{day}}}, 1, \"days\") <= today()"))).await;
    assert_eq!(t.column_of(s.tasks, late, &s.t).await, [json!(Cell::Yes(true)), json!(null), json!(null)]);
    // `today` is that of the user.
    let tomorrow = t.asha().call(ListRows { today: "2027-01-01".into(), ..request(s.tasks) }).await.unwrap().rows;
    assert!(tomorrow.iter().find(|r| r.id == s.t[1]).unwrap().cells.contains_key(&late));
    // All ways to a row show the same.
    let open = t.asha().call(OpenRow { database: s.tasks, id: s.t[0], today: TODAY.into() }).await.unwrap();
    let get = |today: Option<&str>| GetPage { id: s.t[0], today: today.map(Into::into) };
    assert_eq!((json!(open.row.cells[&late]), json!(open.text.row.unwrap().cells[&total.id])), (json!(Cell::Yes(true)), n(0.0)));
    assert!(t.asha().call(get(Some("2026-02-01"))).await.unwrap().row.unwrap().cells.contains_key(&late));
    let page = t.asha().call(get(Some("2026-01-31"))).await.unwrap();
    assert!(!page.row.unwrap().cells.contains_key(&late) && page.columns.iter().any(|c| c.id == late && c.gives.as_deref() == Some("checkbox")));
    refused(t.asha().call(get(Some("soon"))).await, "folio.value");
    let saved = t.save(s.tasks, vec![], vec![edit_cell(s.t[1], price, Some(Cell::Number(2.5)), Some(Cell::Number(5.0)))]).await;
    assert_eq!(json!(saved[0].cells[&total.id]), n(11.9));
    let conflict = t.try_save(s.tasks, vec![], vec![edit_cell(s.t[1], price, Some(Cell::Number(2.5)), Some(Cell::Number(6.0)))]).await.unwrap();
    assert!(matches!(conflict, SavedRows::Conflict { now } if json!(now[0].cells[&total.id]) == n(11.9)));
    // Nobody can write into it.
    refused(t.try_save(s.tasks, vec![], vec![edit_cell(s.t[1], total.id, None, Some(Cell::Number(1.0)))]).await, "folio.value");
    refused(t.try_save(s.tasks, vec![new_row(&[(total.id, Cell::Number(1.0))])], vec![]).await, "folio.value");
    // Names of people, of the one who is there.
    let by = t.add_column(s.tasks, "By", ColumnKind::CreatedBy).await;
    let name = t.add_column(s.tasks, "Who", formula(format!("upper({{{by}}})"))).await;
    assert_eq!(t.cell(s.tasks, s.t[0], name).await, json!(text("ASHA")));
    assert_eq!(t.check(s.tasks, None, &format!("{{{by}}}")).await.examples.len(), 3);
    // The title and other formulas.
    let title = t.title_of(s.tasks).await;
    let both = t.add_column(s.tasks, "Both", formula(format!("concat({{{title}}}, \": \", {{{}}})", total.id))).await;
    assert_eq!(t.column_of(s.tasks, both, &s.t[..2]).await, [json!(text("dig: 0")), json!(text("plant: 11.9"))]);
    structure_fits(&t).await;
}

#[tokio::test]
async fn checking() {
    let t = T::start().await;
    let s = shop(&t).await;
    let c = t.check(s.tasks, None, &format!("{{{}}} + 1", s.price)).await;
    assert_eq!((c.gives.as_deref(), c.problem, c.at, json!(c.examples)), (Some("number"), None, None, json!([n(11.0), n(3.5), n(1.1)])));
    let c = t.check(s.tasks, None, &format!("\"😀\" + {{{}}}", s.price)).await;
    assert_eq!((c.gives, c.at, c.problem.is_some_and(|p| p.contains("a number"))), (None, Some(0), true));
    assert_eq!(t.check(s.tasks, None, "concat(\"😀\", 1 2)").await.at, Some(15));
    // Columns that are gone, or of another database, or nowhere.
    let title = t.title_of(s.projects).await;
    for id in [title, C::new()] {
        assert!(t.check(s.tasks, None, &format!("{{{id}}}")).await.problem.is_some());
        refused(t.try_add(s.tasks, "x", formula(format!("{{{id}}}"))).await, "folio.not_found");
    }
    let before = t.everything().await;
    let e = t.try_add(s.tasks, "x", formula(format!("1 + {{{}}}", s.done))).await.unwrap_err();
    assert_eq!((&*e.code, e.data), ("folio.formula", Some(json!({ "at": 4 }))));
    refused(t.try_add(s.tasks, "x", formula("")).await, "folio.formula");
    refused(t.try_add(s.tasks, "x", rollup(s.project, title, "sum")).await, "folio.value");
    refused(t.try_add(s.tasks, "x", rollup(s.project, title, "x")).await, "folio.value");
    refused(t.try_add(s.tasks, "x", rollup(s.price, title, "count")).await, "folio.value");
    refused(t.try_add(s.tasks, "x", rollup(s.project, s.price, "sum")).await, "folio.not_found");
    refused(t.try_add(s.tasks, "x", rollup(s.of, s.price, "sum")).await, "folio.not_found");
    assert_eq!(t.everything().await, before, "nothing is left of what was refused");
    // Circles: with itself, over another formula, and over another database. The check and the change say the same.
    let sum = t.add_column(s.projects, "Sum", rollup(s.of, s.price, "sum")).await;
    let a = t.add_column(s.tasks, "A", rollup(s.project, sum, "sum")).await;
    let b = t.add_column(s.tasks, "B", formula(format!("{{{a}}} + 1"))).await;
    let change = |id, settings| ChangeColumn { id, name: None, sql_name: None, place: None, settings: Some(settings) };
    refused(t.asha().call(change(b, formula(format!("{{{b}}}")))).await, "folio.circle");
    refused(t.asha().call(change(sum, rollup(s.of, b, "sum"))).await, "folio.circle");
    refused(t.asha().call(ConvertColumn { id: s.price, to: formula(format!("{{{a}}} * 2")), agreed: 9 }).await, "folio.circle");
    refused(t.asha().call(PreviewColumn { id: s.price, step: ColumnStep::Convert(formula(format!("{{{a}}} * 2"))) }).await, "folio.circle");
    let c = t.check(s.tasks, Some(s.price), &format!("{{{a}}} * 2")).await;
    assert!(c.problem.unwrap().contains("need each other"));
    assert_eq!(t.check(s.tasks, Some(b), &format!("{{{a}}} * 2")).await.gives.as_deref(), Some("number"));
    assert_eq!(t.cell(s.tasks, s.t[0], b).await, n(13.5));
    // Something that is used cannot become too much for those that use it.
    let mut last = b;
    for i in 0..7 { last = t.add_column(s.tasks, &format!("S{i}"), formula(format!("{{{last}}} + 1"))).await; }
    assert_eq!(t.cell(s.tasks, s.t[0], last).await, n(20.5));
    refused(t.try_add(s.tasks, "x", formula(format!("{{{last}}} + 1"))).await, "folio.limit");
    let more = t.add_column(s.projects, "Sum of sums", formula(format!("{{{sum}}} * 1"))).await;
    refused(t.asha().call(change(a, rollup(s.project, more, "sum"))).await, "folio.limit");
    structure_fits(&t).await;
}

#[tokio::test]
async fn rollups() {
    let t = T::start().await;
    let s = shop(&t).await;
    let title = t.title_of(s.tasks).await;
    let mut ids = vec![];
    for (column, how, gives, wanted) in [
        (title, "count", "number", [n(2.0), n(2.0)]), (s.price, "sum", "number", [n(12.5), n(2.6)]), (s.price, "average", "number", [n(6.25), n(1.3)]), (s.day, "largest", "day", [json!(text("2026-12-31")), json!(text("2027-01-01"))]),
        (s.done, "percent_checked", "number", [n(50.0), n(0.0)]), (title, "all", "text", [json!(text("dig, plant")), json!(text("plant, paint"))]),
    ] {
        let c = t.try_add(s.projects, how, rollup(s.of, column, how)).await.unwrap();
        assert_eq!(c.gives.as_deref(), Some(gives));
        let mut found = t.column_of(s.projects, c.id, &s.p).await;
        // Rows with the same place are in the order of their ids.
        if how == "all" { for v in &mut found { let mut all: Vec<_> = v["Text"].as_str().unwrap().split(", ").map(String::from).collect(); all.sort_by_key(|x| ["dig", "plant", "paint"].iter().position(|y| x == y)); *v = json!(text(&all.join(", "))); } }
        assert_eq!(found, wanted, "{how}");
        ids.push(c.id);
    }
    // Rows in the trash do not count.
    t.asha().call(TrashRows { database: s.tasks, ids: vec![s.t[1]] }).await.unwrap();
    assert_eq!(t.column_of(s.projects, ids[1], &s.p).await, [n(10.0), n(0.1)]);
    t.asha().call(RestoreRows { database: s.tasks, ids: vec![s.t[1]] }).await.unwrap();
    assert_eq!(t.column_of(s.projects, ids[1], &s.p).await, [n(12.5), n(2.6)]);
    // Lists, groups and totals treat them like other columns.
    let sum = ids[1];
    let order = async |down| t.asha().call(ListRows { sort: vec![Sort { column: sum, down }], ..request(s.projects) }).await.unwrap().rows.iter().map(|r| r.id).collect::<Vec<_>>();
    assert_eq!((order(false).await, order(true).await), (vec![s.p[1], s.p[0]], s.p.clone()));
    let filter = Some(Filter::One { column: ids[3], how: "is".into(), value: Some(FilterValue::FromToday(0)) });
    assert_eq!(t.asha().call(ListRows { filter, ..request(s.projects) }).await.unwrap().rows.iter().map(|r| r.id).collect::<Vec<_>>(), [s.p[0]]);
    let group = Some(Group { column: ids[3], by: Some("year".into()), hide_empty: false });
    let groups = t.asha().call(GroupRows { database: s.projects, filter: None, group: group.clone(), totals: vec![ShownColumn { column: sum, width: 0, total: Some("sum".into()) }], today: TODAY.into() }).await.unwrap();
    assert_eq!(json!(groups.iter().map(|g| (&g.value, &g.totals[&sum])).collect::<Vec<_>>()), json!([(text("2026-01-01"), Cell::Number(12.5)), (text("2027-01-01"), Cell::Number(2.6))]));
    let one = ListRows { group: Some((group.unwrap(), Some(text("2027-01-01")))), ..request(s.projects) };
    assert_eq!(t.asha().call(one).await.unwrap().rows[0].id, s.p[1]);
    let view = ViewInfo { id: Id::new(), name: "Money".into(), kind: ViewKind::Calendar { from: ids[3], to: None }, filter: None, sort: vec![Sort { column: sum, down: true }], group: None, columns: vec![ShownColumn { column: sum, width: 9, total: Some("average".into()) }], place: "a5".into() };
    t.asha().call(SaveView { database: s.projects, view: view.clone() }).await.unwrap();
    assert_eq!(t.preview(s.price, ColumnStep::Delete).await.used_by, ["average (Projects)", "sum (Projects)"].into_iter().rev().collect::<Vec<_>>());
    assert_eq!(t.preview(sum, ColumnStep::Delete).await.used_by, ["Money"]);
    let mut used = t.preview(s.of, ColumnStep::Delete).await.used_by;
    used.sort();
    assert_eq!(used, ["all", "average", "count", "largest", "percent_checked", "sum"]);
    // The database that it counts is in the trash.
    let page = t.info(s.tasks).await.page.id;
    t.asha().call(TrashPages { ids: vec![page] }).await.unwrap();
    assert!(t.problem(s.projects, s.p[0], sum).await.contains("deleted"));
    t.asha().call(RestorePages { ids: vec![page] }).await.unwrap();
    assert_eq!(t.cell(s.projects, s.p[0], sum).await, n(12.5));
    structure_fits(&t).await;
}

/// A column that is used is converted, deleted and brought back.
#[tokio::test]
async fn what_they_use_changes() {
    let t = T::start().await;
    let s = shop(&t).await;
    let twice = t.add_column(s.tasks, "Twice", formula(format!("{{{}}} * 2", s.price))).await;
    let sum = t.add_column(s.projects, "Sum", rollup(s.of, twice, "sum")).await;
    let shown = t.add_column(s.projects, "Shown", formula(format!("concat({{{sum}}}, \" €\")"))).await;
    let column = |c| ShownColumn { column: c, width: 0, total: Some("sum".into()) };
    let view = ViewInfo { id: Id::new(), name: "V".into(), kind: ViewKind::Table, filter: Some(Filter::One { column: sum, how: "more".into(), value: Some(FilterValue::Fixed(Cell::Number(1.0))) }), sort: vec![Sort { column: sum, down: false }], group: None, columns: vec![column(sum)], place: "a9".into() };
    t.asha().call(SaveView { database: s.projects, view: view.clone() }).await.unwrap();
    let seen = async || { let i = t.info(s.projects).await; (json!(i.views.into_iter().find(|v| v.id == view.id).unwrap()), i.columns.into_iter().map(|c| c.gives).collect::<Vec<_>>()) };
    let before = (seen().await, t.all(s.projects).await, t.all(s.tasks).await);
    assert_eq!(t.preview(s.price, ColumnStep::Delete).await.used_by, ["Twice"]);
    let broken = async |part: &str| {
        for (d, row, c) in [(s.tasks, s.t[0], twice), (s.projects, s.p[0], sum), (s.projects, s.p[0], shown)] { let p = t.problem(d, row, c).await; assert!(p.contains(part), "{p}"); }
        let (view, gives) = seen().await;
        assert_eq!((view["filter"].clone(), view["sort"].clone(), gives), (json!(null), json!([]), vec![None; 4]));
        // It is refused, and not taken for an empty one.
        refused(t.asha().call(ListRows { sort: vec![Sort { column: sum, down: false }], ..request(s.projects) }).await, "folio.value");
        refused(t.asha().call(ListRows { filter: Some(Filter::One { column: sum, how: "empty".into(), value: None }), ..request(s.projects) }).await, "folio.value");
        refused(t.asha().call(GroupRows { database: s.projects, filter: None, group: Some(Group { column: sum, by: None, hide_empty: false }), totals: vec![], today: TODAY.into() }).await, "folio.value");
    };
    t.asha().call(DeleteColumn { id: s.price, agreed: 3 }).await.unwrap();
    broken("\"Price\" was deleted").await;
    // It can be saved as it is, but not with something else that is wrong.
    t.asha().call(ChangeColumn { id: twice, name: Some("Double".into()), sql_name: None, place: None, settings: Some(formula(format!("{{{}}} * 2", s.price))) }).await.unwrap();
    t.asha().call(UndoColumn { id: s.price, agreed: 0 }).await.unwrap();
    assert_eq!((seen().await, t.all(s.projects).await, t.all(s.tasks).await), before);
    t.asha().call(ConvertColumn { id: s.price, to: ColumnKind::Text, agreed: 0 }).await.unwrap();
    broken("\"Price\" is a text").await;
    t.asha().call(UndoColumn { id: s.price, agreed: 0 }).await.unwrap();
    assert_eq!((seen().await, t.all(s.projects).await, t.all(s.tasks).await), before);
    // The relation itself. Both sides go, and the rollup with them.
    t.asha().call(DeleteColumn { id: s.project, agreed: 9 }).await.unwrap();
    assert!(t.problem(s.projects, s.p[0], sum).await.contains("\"Tasks\" was deleted"));
    t.asha().call(UndoColumn { id: s.of, agreed: 0 }).await.unwrap();
    assert_eq!((seen().await, t.all(s.projects).await), (before.0.clone(), before.1.clone()));
    // A formula that comes back must not close a circle.
    t.asha().call(DeleteColumn { id: twice, agreed: 0 }).await.unwrap();
    t.asha().call(ConvertColumn { id: s.price, to: formula(format!("{{{}}} + 1", twice)), agreed: 9 }).await.unwrap_err();
    let x = t.add_column(s.tasks, "X", formula("1")).await;
    t.asha().call(UndoColumn { id: twice, agreed: 0 }).await.unwrap();
    t.asha().call(ChangeColumn { id: twice, name: None, sql_name: None, place: None, settings: Some(formula(format!("{{{x}}}"))) }).await.unwrap();
    t.asha().call(DeleteColumn { id: twice, agreed: 0 }).await.unwrap();
    t.asha().call(ConvertColumn { id: x, to: ColumnKind::Text, agreed: 3 }).await.unwrap();
    t.asha().call(UndoColumn { id: x, agreed: 0 }).await.unwrap();
    // After 30 days a deleted one is gone for good.
    t.sql(&format!("UPDATE folio__column SET deleted_at = deleted_at - {}", 31 * DAY)).await;
    t.night().await;
    assert!(t.problem(s.projects, s.p[0], sum).await.contains("does not exist any more"));
    structure_fits(&t).await;
    t.fits().await;
}

/// A formula that was deleted uses something that became a formula with it meanwhile.
#[tokio::test]
async fn a_circle_that_comes_back() {
    let t = T::start().await;
    let (db, c) = t.database("x", &[number(), number()]).await;
    let a = t.add_column(db, "A", formula(format!("{{{}}} + 1", c[0]))).await;
    t.asha().call(DeleteColumn { id: a, agreed: 0 }).await.unwrap();
    // It cannot name what is deleted in a new way.
    refused(t.asha().call(ConvertColumn { id: c[0], to: formula(format!("{{{a}}}")), agreed: 0 }).await, "folio.formula");
    t.asha().call(UndoColumn { id: a, agreed: 0 }).await.unwrap();
    // Column 0 was a formula with column 1, and is a number again. Then column 1 becomes a formula with column 0.
    t.asha().call(ConvertColumn { id: c[0], to: formula(format!("{{{}}}", c[1])), agreed: 0 }).await.unwrap();
    t.asha().call(ConvertColumn { id: c[0], to: number(), agreed: 0 }).await.unwrap();
    t.asha().call(ConvertColumn { id: c[1], to: formula(format!("{{{}}}", c[0])), agreed: 0 }).await.unwrap();
    let before = t.everything().await;
    refused(t.asha().call(UndoColumn { id: c[0], agreed: 0 }).await, "folio.circle");
    assert_eq!(t.everything().await, before);
    t.asha().call(UndoColumn { id: c[1], agreed: 0 }).await.unwrap();
    t.asha().call(UndoColumn { id: c[0], agreed: 0 }).await.unwrap();
    structure_fits(&t).await;
}

/// A database with everything in one request.
#[tokio::test]
async fn all_at_once() {
    let t = T::start().await;
    let page = page("Tasks", None);
    let (db, a, b, c, d): (D, C, C, C, C) = (Id::from_bytes(page.id.to_bytes()), Id::new(), Id::new(), Id::new(), Id::new());
    let link = relation(db, false);
    let new = |id, name: &str, settings, place: &str| NewColumn { id, name: name.into(), settings, place: place.into() };
    let columns = vec![new(a, "A", formula(format!("{{{b}}} + 1")), "a1"), new(b, "B", rollup(c, d, "sum"), "a2"), new(c, "C", link.clone(), "a3"), new(d, "D", number(), "a4")];
    let r = with_page(page, columns);
    let info = t.asha().call(r.clone()).await.unwrap();
    assert_eq!(info.columns.iter().map(|c| c.gives.as_deref()).collect::<Vec<_>>(), [None, Some("number"), Some("number"), None, None, None]);
    assert_eq!(json!(t.asha().call(r).await.unwrap()), json!(info));
    let rows = t.fill(db, d, &[Cell::Number(1.0), Cell::Number(2.0)]).await;
    t.link(db, rows[0], c, &rows).await;
    assert_eq!(t.column_of(db, a, &rows).await, [n(4.0), json!(null)]);
    structure_fits(&t).await;
}

/// What others see changes over several databases. Each is told once, and nothing goes round for ever.
#[tokio::test]
async fn news() {
    let t = T::start().await;
    let s = shop(&t).await;
    let (firms, _) = t.database("Firms", &[]).await;
    let of = relation(s.projects, false);
    let mine = t.add_column(firms, "Projects", of.clone()).await;
    let sum = t.add_column(s.projects, "Sum", rollup(s.of, s.price, "sum")).await;
    let (_far, _) = t.database("Not linked", &[]).await;
    let told = async |price: f64| {
        let mut window = crate::live::Window::open(&t, "bob", "work").await;
        let old = t.all(s.tasks).await[&s.t[0]].get(&s.price).map(|v| serde_json::from_value(v.clone()).unwrap());
        t.save(s.tasks, vec![], vec![edit_cell(s.t[0], s.price, old, Some(Cell::Number(price)))]).await;
        let mut all = BTreeSet::new();
        for n in window.all().await { match serde_json::from_value(n).unwrap() { News::Database { id } => assert!(all.insert(id), "twice"), News::Rows { database, .. } => assert_eq!(database, s.tasks), n => panic!("{n:?}") } }
        all
    };
    assert_eq!(told(1.0).await, [s.projects].into());
    // Now the firms show something of the tasks, over the projects.
    let all = t.add_column(firms, "All", rollup(mine, sum, "sum")).await;
    assert_eq!(told(2.0).await, [s.projects, firms].into());
    // And the tasks something of the firms: round it goes, but it ends.
    let back = relation(firms, false);
    let to = t.add_column(s.tasks, "Firm", back).await;
    t.add_column(s.tasks, "Theirs", rollup(to, t.title_of(firms).await, "all")).await;
    assert_eq!(told(3.0).await, [s.projects, firms].into());
    let _ = all;
}

/// Rollups, formulas over them, sorting and groups, compared with a slow and simple calculation.
#[tokio::test]
async fn like_a_simple_calculation() {
    for round in 0..rounds(4) {
        let mut seed = 0x51_7cc1_b727_220a_95u64.wrapping_mul(2 * round + 1);
        let t = T::start().await;
        let s = shop(&t).await;
        let title = t.title_of(s.tasks).await;
        let projects: Vec<P> = [s.p.clone(), t.fill(s.projects, t.title_of(s.projects).await, &(0..18).map(|i| text(&format!("P{i:02}"))).collect::<Vec<_>>()).await].concat();
        // Whole numbers of quarters, so that the order of adding does not matter.
        type Task = (P, Option<f64>, bool, Option<String>, BTreeSet<P>, String);
        let mut tasks: Vec<Task> = vec![];
        for i in 0..90 {
            let price = (roll(&mut seed, 5) > 0).then(|| roll(&mut seed, 9) as f64 / 4.0 - 1.0);
            let name = (roll(&mut seed, 6) > 0).then(|| ["a", "B", "Ä", "b", "é"][roll(&mut seed, 5)].to_string());
            let to = projects.iter().copied().filter(|_| roll(&mut seed, 9) == 0).collect();
            tasks.push((P::new(), price, roll(&mut seed, 2) == 0, name, to, format!("a{}{}", 1 + i % 7, 1 + i % 9)));
        }
        let rows = tasks.iter().map(|(id, price, done, name, to, place)| {
            let mut cells = vec![(s.project, many(&to.iter().copied().collect::<Vec<_>>()))];
            cells.extend(price.map(|p| (s.price, Cell::Number(p))));
            cells.extend(done.then_some((s.done, Cell::Yes(true))));
            cells.extend(name.as_ref().map(|n| (title, text(n))));
            NewRow { id: *id, place: place.clone(), ..new_row(&cells) }
        }).collect();
        t.asha().call(TrashRows { database: s.tasks, ids: s.t.clone() }).await.unwrap();
        t.save(s.tasks, rows, vec![]).await;
        let gone: Vec<P> = tasks.iter().map(|x| x.0).filter(|_| roll(&mut seed, 8) == 0).collect();
        t.asha().call(TrashRows { database: s.tasks, ids: gone.clone() }).await.unwrap();
        tasks.retain(|x| !gone.contains(&x.0));
        tasks.sort_by(|a, b| (&a.5, a.0).cmp(&(&b.5, b.0)));
        let twice = t.add_column(s.tasks, "Twice", formula(format!("if({{{}}}, {{{}}} * 2, {{{}}})", s.done, s.price, s.price))).await;
        let mut checks: Vec<(C, Box<dyn Fn(&[&Task]) -> Option<Cell>>)> = vec![];
        let value = |x: &Task| x.1.map(|p| if x.2 { p * 2.0 } else { p });
        let numbers = |f: fn(&[f64]) -> Option<f64>| move |of: &[&Task]| f(&of.iter().filter_map(|x| x.1.map(|p| if x.2 { p * 2.0 } else { p })).collect::<Vec<_>>()).map(|n| Cell::Number(folio_core::cell::number(n).unwrap()));
        checks.push((t.add_column(s.projects, "sum", rollup(s.of, twice, "sum")).await, Box::new(numbers(|v| (!v.is_empty()).then(|| v.iter().sum())))));
        checks.push((t.add_column(s.projects, "average", rollup(s.of, twice, "average")).await, Box::new(numbers(|v| (!v.is_empty()).then(|| v.iter().sum::<f64>() / v.len() as f64)))));
        checks.push((t.add_column(s.projects, "smallest", rollup(s.of, twice, "smallest")).await, Box::new(numbers(|v| v.iter().copied().reduce(f64::min)))));
        checks.push((t.add_column(s.projects, "largest", rollup(s.of, twice, "largest")).await, Box::new(numbers(|v| v.iter().copied().reduce(f64::max)))));
        checks.push((t.add_column(s.projects, "count", rollup(s.of, title, "count")).await, Box::new(|of| Some(Cell::Number(of.len() as f64)))));
        checks.push((t.add_column(s.projects, "empty", rollup(s.of, twice, "empty")).await, Box::new(move |of| Some(Cell::Number(of.iter().filter(|x| value(x).is_none()).count() as f64)))));
        checks.push((t.add_column(s.projects, "unique", rollup(s.of, title, "unique")).await, Box::new(|of| Some(Cell::Number(of.iter().filter_map(|x| x.3.as_ref()).map(|n| folio_core::text::key(n)).collect::<BTreeSet<_>>().len() as f64)))));
        checks.push((t.add_column(s.projects, "percent", rollup(s.of, s.done, "percent_checked")).await, Box::new(|of| (!of.is_empty()).then(|| Cell::Number(folio_core::cell::number(100.0 * of.iter().filter(|x| x.2).count() as f64 / of.len() as f64).unwrap())))));
        checks.push((t.add_column(s.projects, "all", rollup(s.of, title, "all")).await, Box::new(|of| Some(of.iter().filter_map(|x| x.3.clone()).collect::<Vec<_>>().join(", ")).filter(|t| !t.is_empty()).map(Cell::Text))));
        let sum = checks[0].0;
        checks.push((t.add_column(s.projects, "formula", formula(format!("if(empty({{{sum}}}), \"none\", concat({{{sum}}}, \"!\"))"))).await, Box::new(move |of| {
            let all: Vec<f64> = of.iter().filter_map(|x| value(x)).collect();
            Some(Cell::Text(if all.is_empty() { "none".into() } else { format!("{}!", all.iter().sum::<f64>()) }))
        })));
        let all = t.all(s.projects).await;
        let mut wanted: BTreeMap<C, Vec<(P, Option<Cell>)>> = BTreeMap::new();
        for p in &projects {
            let of: Vec<&Task> = tasks.iter().filter(|x| x.4.contains(p)).collect();
            for (c, f) in &checks {
                let w = f(&of);
                assert_eq!(all[p].get(c).cloned(), w.as_ref().map(|w| json!(w)), "round {round}, {}", t.column(s.projects, *c).await.name);
                wanted.entry(*c).or_default().push((*p, w));
            }
        }
        for (c, values) in &wanted {
            for down in [false, true] {
                let (mut found, mut after) = (vec![], None);
                loop {
                    let page = t.asha().call(ListRows { sort: vec![Sort { column: *c, down }], count: 7, after, ..request(s.projects) }).await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail));
                    found.extend(page.rows.iter().map(|r| r.id));
                    after = page.next;
                    if after.is_none() { break; }
                }
                let key = |p: &P| values.iter().find(|v| v.0 == *p).unwrap().1.clone();
                assert_eq!(found.iter().collect::<BTreeSet<_>>().len(), projects.len(), "each once");
                for w in found.windows(2) {
                    let good = match (key(&w[0]), key(&w[1])) {
                        (Some(Cell::Number(a)), Some(Cell::Number(b))) => if down { a >= b } else { a <= b },
                        (Some(Cell::Text(a)), Some(Cell::Text(b))) => { let (a, b) = (folio_core::text::key(&a), folio_core::text::key(&b)); if down { a >= b } else { a <= b } }
                        (_, None) => true,
                        x => panic!("{x:?}"),
                    };
                    assert!(good, "round {round}, {:?} {:?}", key(&w[0]), key(&w[1]));
                }
            }
            let groups = t.asha().call(GroupRows { database: s.projects, filter: None, group: Some(Group { column: *c, by: None, hide_empty: true }), totals: vec![], today: TODAY.into() }).await.unwrap();
            assert_eq!(groups.iter().map(|g| g.rows).sum::<u64>(), projects.len() as u64);
            for g in groups {
                let group = Some((Group { column: *c, by: None, hide_empty: true }, g.value.clone()));
                assert_eq!(t.asha().call(ListRows { group, ..request(s.projects) }).await.unwrap().rows.len() as u64, g.rows, "{:?}", g.value);
            }
        }
        structure_fits(&t).await;
    }
}
