//! Two spaces know nothing of each other.
use crate::{databases::*, *};
use folio_api::Contract;
use twodb_kernel::{OutsideCall, SignedIn};
use twodb_sdk::ContractInfo;

/// What is in one space. Both have the same, with other ids.
struct Side {
    a: P,
    b: P,
    trashed: P,
    text: BlockInfo,
    file: Id<Attached>,
    version: Id<PageVersion>,
    home: D,
    db: D,
    /// The page of the database.
    db_page: P,
    title: C,
    choice_column: C,
    files_column: C,
    text_column: C,
    /// Was a text before.
    converted: C,
    deleted: C,
    choice: Id<Choice>,
    cell_file: Id<Attached>,
    view: Id<View>,
    row: P,
    /// One that is a page too.
    opened: P,
    trashed_row: P,
    /// Another database with one row, its number, the relation of `db` to it, and the other side.
    projects: D,
    project: P,
    cost: C,
    relation: C,
    back: C,
    formula: C,
    rollup: C,
    /// One that is ready.
    export: Id<Export>,
}
async fn side(t: &T, who: &Caller<'_>) -> Side {
    let home = who.call(Start {}).await.unwrap().home;
    let (a, b, trashed) = (t.page_in(who, "Plans", None).await, t.page_in(who, "Garden", None).await, t.page_in(who, "Old", None).await);
    who.call(TrashPages { ids: vec![trashed] }).await.unwrap();
    let file = Id::new();
    let link = who.call(AddFile { id: file, page: a, cell: None, name: "f".into(), size: 3, kind: "text/plain".into() }).await.unwrap();
    t.k.files().upload(&link, *b"abc").unwrap();
    let text = block("text", "a0", line("secret words"));
    who.call(WriteBlocks { page: a, groups: vec![vec![add(&text)]] }).await.unwrap();
    let text = who.call(GetPage { id: a, today: None }).await.unwrap().blocks.remove(0);
    let version = who.call(ListVersions { page: a }).await.unwrap()[0].id;
    let (db, c) = t.database_in(who, "Tasks", &[ColumnKind::Choice, ColumnKind::Files, ColumnKind::Text, ColumnKind::Text, ColumnKind::Text]).await;
    let choice = Id::new();
    who.call(SaveChoices { column: c[0], choices: vec![ChoiceInfo { id: choice, name: "Open".into(), color: "".into(), place: "a0".into() }] }).await.unwrap();
    who.call(ConvertColumn { id: c[3], to: ColumnKind::Link, agreed: 0 }).await.unwrap();
    who.call(DeleteColumn { id: c[4], agreed: 0 }).await.unwrap();
    let info = who.call(GetDatabase { id: db }).await.unwrap();
    let title = info.columns[0].id;
    let rows = ["secret row", "secret opened", "secret trashed"].map(|n| new_row(&[(title, text_cell(n)), (c[0], text_cell(&choice.to_string()))]));
    let [row, opened, trashed_row] = rows.each_ref().map(|r| r.id);
    who.call(SaveRows { database: db, add: rows.to_vec(), edit: vec![], today: "2026-12-31".into() }).await.unwrap();
    who.call(OpenRow { database: db, id: opened, today: "2026-12-31".into() }).await.unwrap();
    who.call(TrashRows { database: db, ids: vec![trashed_row] }).await.unwrap();
    // The last view of a database cannot be deleted.
    who.call(SaveView { database: db, view: ViewInfo { id: Id::new(), name: "Second".into(), place: "a9".into(), ..info.views[0].clone() } }).await.unwrap();
    let cell_file = Id::new();
    let link = who.call(AddFile { id: cell_file, page: info.page.id, cell: Some((c[1], row)), name: "secret file".into(), size: 3, kind: "text/plain".into() }).await.unwrap();
    t.k.files().upload(&link, *b"abc").unwrap();
    who.call(SaveRows { database: db, add: vec![], edit: vec![edit_cell(row, c[1], None, Some(Cell::Many(vec![cell_file.to_string()])))], today: "2026-12-31".into() }).await.unwrap();
    let (projects, n) = t.database_in(who, "Projects", &[ColumnKind::Number { decimals: 0, unit: "".into() }]).await;
    let project = new_row(&[(n[0], Cell::Number(7.0))]);
    who.call(SaveRows { database: projects, add: vec![project.clone()], edit: vec![], today: "2026-12-31".into() }).await.unwrap();
    let (relation, back, formula, rollup) = (Id::new(), Id::new(), Id::new(), Id::new());
    let new = |id, name: &str, settings| AddColumn { database: db, column: NewColumn { id, name: name.into(), settings, place: "a9".into() } };
    who.call(new(relation, "Project", ColumnKind::Relation { database: projects, other: back, one: false })).await.unwrap();
    who.call(new(rollup, "Cost", ColumnKind::Rollup { relation, column: n[0], how: "sum".into() })).await.unwrap();
    who.call(new(formula, "Formula", ColumnKind::Formula { text: format!("concat({{{title}}}, {{{rollup}}})") })).await.unwrap();
    let link = edit_cell(opened, relation, None, Some(Cell::Many(vec![project.id.to_string()])));
    who.call(SaveRows { database: db, add: vec![], edit: vec![link], today: "2026-12-31".into() }).await.unwrap();
    let export = Id::new();
    who.call(StartExport { id: export, page: a, below: false, view: None, today: "2026-12-31".into() }).await.unwrap();
    t.work().await;
    Side {
        export, projects, project: project.id, cost: n[0], relation, back, formula, rollup, a, b, trashed, text, file, version, home, db, db_page: info.page.id, title, choice_column: c[0], files_column: c[1], text_column: c[2], converted: c[3], deleted: c[4], choice, cell_file, view: info.views[0].id, row, opened,
        trashed_row,
    }
}
fn text_cell(t: &str) -> Cell {
    Cell::Text(t.into())
}
impl Side {
    /// All ids, in the same order on both sides.
    fn ids(&self) -> Vec<String> {
        vec![self.a.to_string(), self.b.to_string(), self.trashed.to_string(), self.text.id.to_string(), self.file.to_string(), self.version.to_string(), self.home.to_string(),
            self.db.to_string(), self.db_page.to_string(), self.title.to_string(), self.choice_column.to_string(), self.files_column.to_string(), self.text_column.to_string(), self.converted.to_string(), self.deleted.to_string(),
            self.choice.to_string(), self.cell_file.to_string(), self.view.to_string(), self.row.to_string(), self.opened.to_string(), self.trashed_row.to_string(),
            self.projects.to_string(), self.project.to_string(), self.cost.to_string(), self.relation.to_string(), self.back.to_string(), self.formula.to_string(), self.rollup.to_string(), self.export.to_string()]
    }
    /// Requests that work in this space and have every id that is possible. New ids are those of `new`, for the caller to exchange too.
    fn requests(&self, method: &str) -> Vec<Value> {
        let (a, b, new) = (self.a, self.b, Id::<Page>::new());
        let write = |c: BlockChange| json!(WriteBlocks { page: a, groups: vec![vec![c]] });
        let content = |kind: &str, content: Value| write(add(&block(kind, "a5", content)));
        let (db, row, opened, today) = (self.db, self.row, self.opened, "2026-12-31".to_string());
        let choice = || Cell::Text(self.choice.to_string());
        let project = || Cell::Many(vec![self.project.to_string()]);
        let relation = |other| ColumnKind::Relation { database: self.projects, other, one: false };
        let formula = || ColumnKind::Formula { text: format!("concat({{{}}}, {{{}}}, \"x\")", self.text_column, self.rollup) };
        let rollup = |how: &str| ColumnKind::Rollup { relation: self.relation, column: self.cost, how: how.into() };
        let kinds = || [relation(Id::new()), formula(), rollup("average")];
        let filter = || Some(Filter::Any(vec![
            Filter::One { column: self.relation, how: "any_of".into(), value: Some(FilterValue::Fixed(project())) },
            Filter::One { column: self.rollup, how: "more".into(), value: Some(FilterValue::Fixed(Cell::Number(1.0))) },
            Filter::One { column: self.choice_column, how: "any_of".into(), value: Some(FilterValue::Fixed(Cell::Many(vec![self.choice.to_string()]))) },
            Filter::All(vec![Filter::One { column: self.text_column, how: "empty".into(), value: None }]),
        ]));
        let group = || Group { column: self.choice_column, by: None, hide_empty: false };
        let sort = || vec![Sort { column: self.title, down: true }, Sort { column: self.relation, down: true }, Sort { column: self.formula, down: true }, Sort { column: self.choice_column, down: false }];
        let shown = || vec![ShownColumn { column: self.text_column, width: 5, total: Some("filled".into()) }];
        let list = || ListRows { database: db, filter: filter(), sort: sort(), group: Some((group(), Some(choice()))), typed: None, trashed: false, today: today.clone(), after: None, count: 5 };
        let view = |kind| json!(SaveView { database: db, view: ViewInfo { id: Id::new(), name: "x".into(), kind, filter: filter(), sort: sort(), group: Some(group()), columns: shown(), place: "a0".into() } });
        let new_column = |settings| NewColumn { id: Id::new(), name: "x".into(), settings, place: "a0".into() };
        let column = || new_column(ColumnKind::Text);
        let change = |id, settings| json!(ChangeColumn { id, name: None, sql_name: None, place: None, settings: Some(settings) });
        let save = |add, edit| json!(SaveRows { database: db, add, edit, today: today.clone() });
        match method {
            "folio.database.create" => vec![json!(with_page(page("x", Some(a)), vec![column()])), json!(with_page(page("x", Some(a)), vec![new_column(relation(Id::new()))]))],
            "folio.database.convert" => vec![json!(ConvertDatabase { id: a, first_row: new, columns: vec![column()] }), json!(ConvertDatabase { id: a, first_row: new, columns: vec![new_column(relation(Id::new()))] })],
            "folio.database.change" => vec![json!(ChangeDatabase { id: db, sql_name: "other_name".into() })],
            "folio.database.get" => vec![json!(GetDatabase { id: db }), json!(GetDatabase { id: self.home })],
            "folio.column.add" => [column()].into_iter().chain(kinds().map(new_column)).map(|column| json!(AddColumn { database: db, column })).collect(),
            "folio.column.change" => vec![json!(ChangeColumn { id: self.text_column, name: Some("x".into()), sql_name: None, place: None, settings: None }), change(self.relation, ColumnKind::Relation { database: self.projects, other: self.back, one: true }), change(self.formula, formula()), change(self.rollup, rollup("average"))],
            "folio.column.preview" => kinds().map(|k| json!(PreviewColumn { id: self.choice_column, step: ColumnStep::Convert(k) })).into_iter().chain([
                json!(PreviewColumn { id: self.relation, step: ColumnStep::Delete }),
                json!(PreviewColumn { id: self.text_column, step: ColumnStep::Delete }), json!(PreviewColumn { id: self.text_column, step: ColumnStep::Convert(ColumnKind::Day) }), json!(PreviewColumn { id: self.converted, step: ColumnStep::Undo }),
                json!(PreviewColumn { id: self.deleted, step: ColumnStep::Undo }),
            ]).collect(),
            "folio.column.convert" => [ColumnKind::Text].into_iter().chain(kinds()).map(|to| json!(ConvertColumn { id: self.choice_column, to, agreed: 9 })).collect(),
            "folio.column.delete" => vec![json!(DeleteColumn { id: self.text_column, agreed: 0 }), json!(DeleteColumn { id: self.back, agreed: 9 })],
            "folio.column.undo" => vec![json!(UndoColumn { id: self.converted, agreed: 0 }), json!(UndoColumn { id: self.deleted, agreed: 0 })],
            "folio.column.choices" => vec![json!(SaveChoices { column: self.choice_column, choices: vec![ChoiceInfo { id: Id::new(), name: "x".into(), color: "".into(), place: "a0".into() }] })],
            "folio.view.save" => vec![view(ViewKind::Board), view(ViewKind::Gallery { picture: Some(self.files_column) })],
            "folio.view.delete" => vec![json!(DeleteView { id: self.view })],
            "folio.row.list" => vec![json!(list()), json!(ListRows { database: self.home, filter: None, sort: vec![], group: None, ..list() })],
            "folio.row.groups" => vec![json!(GroupRows { database: db, filter: filter(), group: Some(group()), totals: shown(), today: today.clone() })],
            "folio.row.save" => vec![
                save(vec![NewRow { from: Some(opened), ..new_row(&[(self.choice_column, choice())]) }], vec![]), save(vec![NewRow { from: Some(a), ..new_row(&[]) }], vec![]),
                save(vec![], vec![edit_cell(opened, self.choice_column, Some(choice()), None), edit_cell(row, self.text_column, None, Some(text_cell("x")))]),
                save(vec![], vec![edit_cell(opened, self.files_column, None, Some(Cell::Many(vec![self.cell_file.to_string()])))]),
                save(vec![new_row(&[(self.relation, project())])], vec![]), save(vec![], vec![edit_cell(opened, self.relation, Some(project()), None), edit_cell(row, self.relation, None, Some(project()))]),
                save(vec![new_row(&[(self.files_column, Cell::Many(vec![self.file.to_string()]))])], vec![]),
            ],
            "folio.formula.check" => vec![json!(CheckFormula { database: db, column: Some(self.formula), text: format!("concat({{{}}}, {{{}}})", self.text_column, self.rollup), today: today.clone() })],
            "folio.row.trash" => vec![json!(TrashRows { database: db, ids: vec![row, opened] })],
            "folio.row.restore" => vec![json!(RestoreRows { database: db, ids: vec![self.trashed_row] })],
            "folio.row.open" => vec![json!(OpenRow { database: db, id: row, today: today.clone() }), json!(OpenRow { database: db, id: opened, today: today.clone() })],
            "folio.page.create" => vec![json!(CreatePage { id: new, parent: Some(a), title: "x".into(), icon: "".into(), place: "a0".into() }), json!(page("x", Some(self.db_page))), json!(page("x", Some(row)))],
            "folio.page.change" => vec![json!(ChangePage { id: row, title: Some("x".into()), icon: None, template: None }), json!(ChangePage { id: self.db_page, title: Some("x".into()), icon: None, template: None }), json!(ChangePage { id: a, title: Some("x".into()), icon: None, template: None })],
            "folio.page.preview_move" => vec![json!(PreviewMove { id: row, parent: Some(b) }), json!(PreviewMove { id: a, parent: Some(self.db_page) }), json!(PreviewMove { id: a, parent: Some(b) })],
            "folio.page.move" => vec![json!(MovePage { id: opened, parent: Some(b), place: "a0".into(), agreed: 9 }), json!(MovePage { id: a, parent: Some(self.db_page), place: "a0".into(), agreed: 9 }), json!(MovePage { id: self.db_page, parent: Some(b), place: "a0".into(), agreed: 0 }), json!(MovePage { id: a, parent: Some(b), place: "a0".into(), agreed: 0 })],
            "folio.page.copy" => vec![json!(CopyPage { from: row, id: new, parent: Some(self.db_page), place: "a0".into(), rows: true, today: None }), json!(CopyPage { from: self.db_page, id: new, parent: Some(b), place: "a0".into(), rows: true, today: None }), json!(CopyPage { from: a, id: new, parent: Some(b), place: "a0".into(), rows: true, today: None })],
            "folio.page.get" => vec![json!(GetPage { id: row, today: None }), json!(GetPage { id: self.db_page, today: None }), json!(GetPage { id: a, today: None })],
            "folio.page.write" => vec![
                write(add(&block("text", "a5", line("x")))),
                write(edit(self.text.id, self.text.version, "x")),
                write(BlockChange::Move { id: self.text.id, place: "a5".into() }),
                write(BlockChange::Delete { id: self.text.id, version: self.text.version }),
                content("text", json!({ "text": [{ "page": b }] })),
                content("page", json!({ "page": b })),
                content("file", json!({ "file": self.file, "name": "f" })),
                content("image", json!({ "file": self.file, "name": "f" })),
                content("database", json!({ "database": self.home })), content("database", json!({ "database": db, "view": self.view })), content("page", json!({ "page": row })),
                write(BlockChange::Edit { id: self.text.id, version: self.text.version, kind: "quote".into(), depth: 0, content: json!({ "text": [{ "page": b }] }) }),
            ],
            "folio.page.trash" => vec![json!(TrashPages { ids: vec![a, b] }), json!(TrashPages { ids: vec![row, self.db_page] })],
            "folio.page.restore" => vec![json!(RestorePages { ids: vec![self.trashed_row] }), json!(RestorePages { ids: vec![self.trashed] })],
            "folio.page.delete" => vec![json!(DeletePage { id: self.trashed_row }), json!(DeletePage { id: self.trashed })],
            "folio.favorite.set" => vec![json!(SetFavorite { page: row, place: Some("a0".into()) }), json!(SetFavorite { page: a, place: Some("a0".into()) }), json!(SetFavorite { page: a, place: None })],
            "folio.page.backlinks" => vec![json!(Backlinks { id: row }), json!(Backlinks { id: a })],
            "folio.version.list" => vec![json!(ListVersions { page: a })],
            "folio.version.get" => vec![json!(GetVersion { id: self.version })],
            "folio.version.restore" => vec![json!(RestoreVersion { id: self.version })],
            "folio.file.add" => vec![json!(AddFile { id: Id::new(), page: self.db_page, cell: Some((self.files_column, row)), name: "g".into(), size: 3, kind: "text/plain".into() }), json!(AddFile { id: Id::new(), page: a, cell: None, name: "g".into(), size: 3, kind: "text/plain".into() })],
            "folio.file.finish" => vec![json!(FinishFile { id: self.file })],
            "folio.file.link" => vec![json!(FileLink { id: self.file, image: None }), json!(FileLink { id: self.cell_file, image: None })],
            "folio.export.start" => {
                let start = |page, below, view| json!(StartExport { id: Id::new(), page, below, view, today: today.clone() });
                vec![start(a, true, None), start(row, false, None), start(self.db_page, false, Some(self.view)), start(self.db_page, true, None)]
            }
            "folio.export.get" => vec![json!(GetExport { id: self.export })],
            // These have no ids. What they give is looked at in the other tests here.
            "folio.start" | "folio.trash.list" | "folio.search" | "folio.sql.run" | "folio.live" => vec![],
            m => panic!("{m} is not tested with ids of another space. Add a request with each id it can have."),
        }
    }
}

/// Goes through all ids of a request, also those that are names in an object, and gives each with where it is. The one with the number
/// `at` is exchanged. Users are the same in all spaces.
fn ids_in(v: &mut Value, path: &str, at: Option<usize>, new: &str, out: &mut Vec<(String, String)>) {
    let found = |id: &mut String, path: String, out: &mut Vec<(String, String)>| {
        if id.parse::<P>().is_ok() && ![user("asha"), user("nobody")].iter().any(|u| u.to_string() == *id) {
            out.push((path, id.clone()));
            if at == Some(out.len() - 1) { *id = new.into(); }
        }
    };
    match v {
        // The columns in a formula.
        Value::String(s) if s.contains('{') => {
            let mut parts: Vec<String> = s.split_inclusive(['{', '}']).map(String::from).collect();
            for p in &mut parts {
                if let Some(id) = p.strip_suffix('}') { let mut id = id.to_string(); found(&mut id, format!("{path} (formula)"), out); *p = id + "}"; }
            }
            *s = parts.concat();
        }
        Value::String(s) => found(s, path.into(), out),
        Value::Array(a) => a.iter_mut().enumerate().for_each(|(i, v)| ids_in(v, &format!("{path}/{i}"), at, new, out)),
        Value::Object(o) => {
            for (mut k, mut v) in std::mem::take(o) {
                let name = format!("{path}/{k} (name)");
                found(&mut k, name, out);
                ids_in(&mut v, &format!("{path}/{k}"), at, new, out);
                o.insert(k, v);
            }
        }
        _ => {}
    }
}

async fn call(t: &T, method: &str, params: Value) -> Result<Value> {
    let spaces = vec![t.k.space("work").await];
    t.k.kernel().call_from_outside(OutsideCall { signed_in: SignedIn::User(user("asha")), workspace: t.k.workspace().id(), spaces, method, params }).await
}

#[tokio::test]
async fn each_id_of_each_method() {
    let t = T::start().await;
    let (own, other) = (side(&t, &t.asha()).await, side(&t, &t.at_home()).await);
    let swap: BTreeMap<String, String> = own.ids().into_iter().zip(other.ids()).collect();
    let (before, mut tried) = (t.everything().await, 0);
    for m in Contract::METHODS {
        for request in own.requests(m.name) {
            let mut all = vec![];
            ids_in(&mut request.clone(), "", None, "", &mut all);
            assert!(!all.is_empty());
            for (n, (at, id)) in all.into_iter().enumerate() {
                let with = |id: String| { let mut r = request.clone(); ids_in(&mut r, "", Some(n), &id, &mut vec![]); r };
                let what = format!("{} {at}", m.name);
                tried += 1;
                // An id for something new is exchanged for those of the same kind that exist over there. Different kinds are in different tables, so
                // they may be equal.
                let foreign = match (swap.get(&id), m.name) {
                    (Some(o), _) => vec![o.clone()],
                    (None, "folio.file.add") => vec![other.file.to_string(), other.cell_file.to_string()],
                    (None, "folio.page.write") => vec![other.text.id.to_string()],
                    (None, "folio.column.add" | "folio.column.preview" | "folio.column.convert") => vec![other.relation.to_string(), other.back.to_string(), other.text_column.to_string(), other.deleted.to_string()],
                    (None, "folio.column.choices") => vec![other.choice.to_string()],
                    (None, "folio.export.start") => vec![other.export.to_string()],
                    (None, "folio.view.save") => vec![other.view.to_string()],
                    (None, "folio.database.create") if at == "/id" => vec![other.db.to_string(), other.home.to_string()],
                    (None, "folio.database.create") if at.starts_with("/columns") => vec![other.relation.to_string(), other.back.to_string(), other.text_column.to_string()],
                    (None, _) => [other.a, other.b, other.trashed, other.db_page, other.row, other.opened, other.trashed_row].map(|p| p.to_string()).to_vec(),
                };
                for f in foreign {
                    let reply = call(&t, m.name, with(f)).await;
                    // Exactly like an id that exists nowhere. For new ids there is no such thing.
                    if swap.contains_key(&id) {
                        assert_eq!(json!(reply), json!(call(&t, m.name, with(P::new().to_string())).await), "{what}");
                    }
                    match reply {
                        Err(e) => assert_eq!(e.code, "folio.not_found", "{what}"),
                        // Says that there is no such column, as for any other id.
                        Ok(v) if at.ends_with("(formula)") && v["problem"].as_str().is_some_and(|p| p.contains("does not exist")) && v["gives"].is_null() => {}
                        Ok(v) if v[0]["Refused"]["code"] == "folio.not_found" => {}
                        // A block that is not on this page counts as deleted. So it is, no matter where else it is.
                        Ok(_) if m.name == "folio.page.write" && id == own.text.id.to_string() => {}
                        // What the user saw is only compared. It gives the own rows, as with an id that nobody has.
                        Ok(v) if at.contains("/from/") && v.get("Conflict").is_some() => {}
                        Ok(v) if !swap.contains_key(&id) => panic!("{what} accepts an id that is taken: {v}"),
                        Ok(v) => panic!("{what}: {v}"),
                    }
                    assert_eq!(t.everything().await, before, "{what} changed something");
                }
            }
        }
    }
    assert!(tried > 150, "{tried}");
    // So that the requests above are not refused for another reason: each of them works with its own ids.
    for m in Contract::METHODS {
        for n in 0..own.requests(m.name).len() {
            let t = T::start().await;
            let own = side(&t, &t.asha()).await;
            let v = call(&t, m.name, own.requests(m.name).remove(n)).await.unwrap_or_else(|e| panic!("{}: {e}", m.name));
            assert!(m.name != "folio.page.write" || v[0].get("Saved").is_some(), "{v}");
        }
    }
}

#[tokio::test]
async fn lists_and_search() {
    let t = T::start().await;
    let (own, other) = (side(&t, &t.asha()).await, side(&t, &t.at_home()).await);
    for (who, own, other) in [(t.asha(), &own, &other), (t.at_home(), &other, &own)] {
        let set = |page| SetFavorite { page, place: Some("a0".into()) };
        who.call(set(own.a)).await.unwrap();
        let all = [json!(who.call(Start {}).await.unwrap()), json!(who.call(ListTrash {}).await.unwrap()), json!(who.call(Search { typed: "secret".into(), count: 50 }).await.unwrap()),
            json!(who.call(Search { typed: "pl".into(), count: 50 }).await.unwrap()), json!(who.call(GetDatabase { id: own.home }).await.unwrap()), json!(who.call(GetDatabase { id: own.db }).await.unwrap()),
            json!(who.call(lists::request(own.home)).await.unwrap()), json!(who.call(lists::request(own.db)).await.unwrap()), json!(who.call(ListRows { typed: Some("secret".into()), ..lists::request(own.db) }).await.unwrap()),
            json!(who.call(GetPage { id: own.opened, today: None }).await.unwrap()), json!(who.call(GetDatabase { id: own.projects }).await.unwrap()), json!(who.call(lists::request(own.projects)).await.unwrap()),
            json!(who.call(PreviewColumn { id: own.back, step: ColumnStep::Delete }).await.unwrap()).as_object().map(|o| json!([o, own.back])).unwrap()];
        for (n, v) in all.iter().enumerate() {
            let text = v.to_string();
            assert!(own.ids().iter().any(|i| text.contains(i)), "{n} has something");
            for i in other.ids() { assert!(!text.contains(&i), "{n}: {text}"); }
        }
    }
    // None or both.
    refused(t.k.as_user("asha").call(Start {}).await, "scope.space_required");
    refused(t.asha().in_space("home").call(Start {}).await, "scope.single_space_only");
    refused(t.asha().in_space("home").stream(Live {}).await.1, "scope.single_space_only");
}

/// Links that got in by mistake, e.g. with an older version, show nothing of the other space.
#[tokio::test]
async fn a_link_that_should_not_be_there() {
    let t = T::start().await;
    let (own, other) = (side(&t, &t.asha()).await, side(&t, &t.at_home()).await);
    let b = t.put(own.b, "page", json!({ "page": own.a })).await;
    t.sql(&format!("UPDATE folio__block SET content = replace(content, '{0}', '{1}') WHERE id = '{b}'; UPDATE folio__page_link SET to_page = '{1}' WHERE block = '{b}'", own.a, other.a)).await;
    assert!(t.get(own.b).await.titles.is_empty());
    assert!(t.at_home().call(Backlinks { id: other.a }).await.unwrap().is_empty());
}

/// Relations, rollups and formulas that lead to another space by mistake show nothing of it.
#[tokio::test]
async fn columns_that_should_not_be_there() {
    let t = T::start().await;
    let (own, other) = (side(&t, &t.asha()).await, side(&t, &t.at_home()).await);
    t.sql(&format!(
        "UPDATE folio__column SET settings = replace(replace(settings, '{}', '{}'), '{}', '{}') WHERE id = '{}'; UPDATE folio__column SET settings = replace(settings, '{}', '{}') WHERE id = '{}';
         UPDATE folio__column SET settings = replace(settings, '{}', '{}') WHERE id = '{}'",
        own.projects, other.projects, own.back, other.back, own.relation, own.cost, other.cost, own.rollup, own.title, other.title, own.formula,
    )).await;
    let list = json!(t.asha().call(lists::request(own.db)).await.unwrap()).to_string();
    let page = t.asha().call(GetPage { id: own.opened, today: None }).await.unwrap();
    for shown in [list, json!([page.row, page.titles]).to_string()] {
        assert!(shown.contains("was deleted") && shown.contains("does not exist any more"), "{shown}");
        for i in other.ids() { assert!(!shown.contains(&i), "{shown}"); }
        assert!(!shown.contains("7.0"), "{shown}");
    }
}
