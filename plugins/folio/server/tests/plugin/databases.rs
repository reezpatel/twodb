//! Databases and views, and what the other tests need for them.
use crate::{lists::request, *};

pub type D = Id<Database>;
pub type C = Id<Column>;

pub fn number() -> ColumnKind {
    ColumnKind::Number { decimals: 2, unit: "€".into() }
}
pub fn text(t: &str) -> Cell {
    Cell::Text(t.into())
}
pub fn new_row(cells: &[(C, Cell)]) -> NewRow {
    NewRow { id: Id::new(), place: "a5".into(), cells: cells.iter().cloned().collect(), from: None, template: false }
}
pub fn edit_cell(id: P, column: C, from: Option<Cell>, to: Option<Cell>) -> RowEdit {
    RowEdit { id, place: None, cells: [(column, CellEdit { from, to })].into() }
}
pub fn page(title: &str, parent: Option<P>) -> CreatePage {
    CreatePage { id: Id::new(), parent, title: title.into(), icon: "".into(), place: "a0".into() }
}
/// A database has the same id as its page.
pub fn with_page(page: CreatePage, columns: Vec<NewColumn>) -> CreateDatabase {
    CreateDatabase { id: Id::from_bytes(page.id.to_bytes()), page, columns }
}
impl T {
    pub async fn database_in(&self, who: &Caller<'_>, title: &str, kinds: &[ColumnKind]) -> (D, Vec<C>) {
        let places = folio_core::order::spread(kinds.len());
        let columns: Vec<_> = kinds.iter().zip(places).enumerate().map(|(i, (k, place))| NewColumn { id: Id::new(), name: format!("Column {i}"), settings: k.clone(), place }).collect();
        let ids = columns.iter().map(|c| c.id).collect();
        let r = with_page(page(title, None), columns);
        let id = r.id;
        who.call(r).await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail));
        (id, ids)
    }
    pub async fn database(&self, title: &str, kinds: &[ColumnKind]) -> (D, Vec<C>) {
        self.database_in(&self.asha(), title, kinds).await
    }
    pub async fn info(&self, id: D) -> DatabaseInfo {
        self.asha().call(GetDatabase { id }).await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail))
    }
    pub async fn title_of(&self, id: D) -> C {
        self.info(id).await.columns[0].id
    }
    pub async fn choices(&self, column: C, names: &[&str]) -> Vec<Id<Choice>> {
        let places = folio_core::order::spread(names.len());
        let choices: Vec<_> = names.iter().zip(places).map(|(n, place)| ChoiceInfo { id: Id::new(), name: n.to_string(), color: "".into(), place }).collect();
        let ids = choices.iter().map(|c| c.id).collect();
        self.asha().call(SaveChoices { column, choices }).await.unwrap();
        ids
    }
    pub async fn try_save(&self, database: D, add: Vec<NewRow>, edit: Vec<RowEdit>) -> Result<SavedRows> {
        self.asha().call(SaveRows { database, add, edit, today: "2026-12-31".into() }).await
    }
    pub async fn save(&self, database: D, add: Vec<NewRow>, edit: Vec<RowEdit>) -> Vec<RowInfo> {
        match self.try_save(database, add, edit).await.unwrap_or_else(|e| panic!("{e} {:?} {:?}", e.data, e.detail)) {
            SavedRows::Saved { rows } => rows,
            c => panic!("{c:?}"),
        }
    }
    /// Rows with one cell each.
    pub async fn fill(&self, database: D, column: C, cells: &[Cell]) -> Vec<P> {
        self.save(database, cells.iter().map(|c| new_row(&[(column, c.clone())])).collect(), vec![]).await.into_iter().map(|r| r.id).collect()
    }
    pub async fn all(&self, database: D) -> BTreeMap<P, BTreeMap<C, Value>> {
        let (mut all, mut after) = (BTreeMap::new(), None);
        loop {
            let page = self.asha().call(ListRows { after, ..request(database) }).await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail));
            all.extend(page.rows.into_iter().map(|r| (r.id, r.cells.into_iter().map(|(c, v)| (c, json!(v))).collect())));
            after = page.next;
            if after.is_none() { return all; }
        }
    }
    pub async fn cell(&self, database: D, row: P, column: C) -> Value {
        self.all(database).await[&row].get(&column).cloned().unwrap_or(json!(null))
    }
    pub async fn preview(&self, id: C, step: ColumnStep) -> ColumnPreview {
        self.asha().call(PreviewColumn { id, step }).await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail))
    }
    pub async fn none(&self, what: &str, sql: &str) {
        assert_eq!(self.rows(sql).await, Vec::<String>::new(), "{what}");
    }
}

/// Tables, their columns, and what describes them fit together, and what is in several places is the same in all.
pub async fn structure_fits(t: &T) {
    let described = t.rows(
        "SELECT 'folio__t_' || number FROM folio__database WHERE number IS NOT NULL UNION SELECT 'folio__t_' || pairs FROM folio__column WHERE pairs IS NOT NULL
         UNION SELECT 'folio__t_' || pairs FROM folio__old_column WHERE pairs IS NOT NULL UNION SELECT 'folio__t_' || pairs FROM folio__spare WHERE pairs IS NOT NULL ORDER BY 1",
    ).await;
    assert_eq!(t.rows("SELECT name FROM sqlite_schema WHERE type = 'table' AND name GLOB 'folio__t_[0-9]*' ORDER BY name").await, described, "tables");
    for d in t.rows("SELECT id || ' ' || number || ' ' || page_id FROM folio__database WHERE number IS NOT NULL").await {
        let [id, n, page] = d.split(' ').collect::<Vec<_>>()[..] else { panic!("{d}") };
        let kind = |of: &str| format!("CASE WHEN {of} IN ('\"Checkbox\"', '\"Time\"') THEN 'INTEGER' WHEN {of} GLOB '*\"Number\"*' THEN 'REAL' ELSE 'TEXT' END");
        let there = t.rows(&format!("SELECT name || ' ' || type FROM pragma_table_info('folio__t_{n}') WHERE name GLOB 'c_[0-9]*' ORDER BY 1")).await;
        let wanted = t.rows(&format!(
            "SELECT 'c_' || number || ' ' || {} FROM folio__column WHERE database_id = '{id}' AND number IS NOT NULL
             UNION SELECT 'c_' || o.number || ' ' || {} FROM folio__old_column o JOIN folio__column c ON c.id = o.column_id WHERE c.database_id = '{id}' AND o.number IS NOT NULL
             UNION SELECT i.name || ' ' || i.type FROM folio__spare s JOIN pragma_table_info('folio__t_{n}') i ON i.name = 'c_' || s.number WHERE s.database_id = '{id}' ORDER BY 1", kind("settings"), kind("o.settings")
        )).await;
        assert_eq!(there, wanted, "columns of {n}");
        let title = t.rows(&format!("SELECT CAST(number AS TEXT) FROM folio__column WHERE database_id = '{id}' AND settings = '\"Title\"'")).await.remove(0);
        for (what, sql) in [
            ("a page is different from its row", format!("SELECT p.id FROM folio__page p JOIN folio__t_{n} r ON r.id = p.id WHERE p.title <> coalesce(r.c_{title}, '') OR p.template <> r.template OR p.trashed_with IS NOT r.trashed_with")),
            ("a page without its row", format!("SELECT id FROM folio__page p WHERE database_id = '{id}' AND copy_from IS NULL AND NOT EXISTS(SELECT 1 FROM folio__t_{n} r WHERE r.id = p.id)")),
            ("a row that nobody finds", format!("SELECT r.id FROM folio__t_{n} r WHERE NOT EXISTS(SELECT 1 FROM folio__text x JOIN folio__words w ON w.id = x.id WHERE x.id = r.id AND x.database_id = '{id}' AND x.title = coalesce(r.c_{title}, ''))")),
            ("the search finds a deleted row", format!("SELECT r.id FROM folio__t_{n} r JOIN folio__text x ON x.id = r.id WHERE r.trashed_at IS NOT NULL AND NOT x.hidden")),
            ("half of a mark", format!("SELECT id FROM folio__t_{n} WHERE (trashed_at IS NULL) <> (trashed_with IS NULL)")),
            ("a text without its row", format!("SELECT id FROM folio__text x WHERE database_id = '{id}' AND id <> '{page}' AND NOT EXISTS(SELECT 1 FROM folio__t_{n} r WHERE r.id = x.id)")),
        ] {
            t.none(&format!("{what}, in {n}"), &sql).await;
        }
        for p in t.rows(&format!("SELECT pairs || ' ' || settings FROM folio__column WHERE database_id = '{id}' AND pairs IS NOT NULL")).await {
            let (p, kind) = p.split_once(' ').unwrap();
            if kind.contains("Relation") { continue; }
            t.none("pairs without a row", &format!("SELECT row FROM folio__t_{p} p WHERE NOT EXISTS(SELECT 1 FROM folio__t_{n} r WHERE r.id = p.row)")).await;
            if kind.contains("Files") {
                let used = t.rows(&format!("SELECT user || file_id FROM folio__file_use WHERE user GLOB '{p}/*' AND page_id = '{page}' ORDER BY 1")).await;
                assert_eq!(used, t.rows(&format!("SELECT '{p}/' || row || value FROM folio__t_{p} ORDER BY 1")).await, "uses of files");
            }
        }
    }
    relations_fit(t).await;
    t.none("a text without a database", "SELECT x.id FROM folio__text x WHERE NOT EXISTS(SELECT 1 FROM folio__database d WHERE d.id = x.database_id)").await;
    t.none("a choice of nothing", "SELECT c.id FROM folio__choice c WHERE NOT EXISTS(SELECT 1 FROM folio__column k WHERE k.id = c.column_id AND k.list = c.list) AND NOT EXISTS(SELECT 1 FROM folio__old_column o WHERE o.column_id = c.column_id AND o.list = c.list)").await;
}

/// Each relation has two sides that name each other, share their pairs, and come and go together. The pairs have rows on both sides, and only
/// one where it can be only one.
async fn relations_fit(t: &T) {
    let all = t.rows("SELECT json_array(c.id, c.database_id, c.pairs, c.settings, c.deleted_at IS NOT NULL, d.number) FROM folio__column c JOIN folio__database d ON d.id = c.database_id WHERE instr(c.settings, 'Relation')").await;
    let all: Vec<Value> = all.iter().map(|r| serde_json::from_str(r).unwrap()).collect();
    let mut old: Vec<Value> = vec![];
    for o in t.rows("SELECT json_array(c.id, o.settings, o.pairs) FROM folio__old_column o JOIN folio__column c ON c.id = o.column_id WHERE instr(o.settings, 'Relation')").await { old.push(serde_json::from_str(&o).unwrap()); }
    let settings = |v: &Value| serde_json::from_str::<Value>(v.as_str().unwrap()).unwrap()["Relation"].clone();
    for c in &all {
        let (s, table) = (settings(&c[3]), &c[2]);
        let Some(o) = all.iter().find(|o| o[0] == s["other"]) else {
            assert!(c[4] == json!(1), "deleted, as the other side was converted: {c}");
            assert!(old.iter().any(|o| o[0] == s["other"] && o[2] == *table), "a side without the other: {c}");
            continue;
        };
        let back = settings(&o[3]);
        // It may be a relation to another one since.
        if back["other"] != c[0] { assert!(old.iter().any(|x| x[0] == o[0] && x[2] == *table)); continue; }
        assert_eq!((&back["other"], &back["database"], &s["database"], &o[2], &o[4]), (&c[0], &c[1], &o[1], &c[2], &c[4]), "{c} and {o}");
        let (mine, theirs) = if c[0].as_str() < o[0].as_str() { ("row", "other") } else { ("other", "row") };
        t.none("a pair without a row", &format!("SELECT {mine} FROM folio__t_{table} WHERE {mine} NOT IN (SELECT id FROM folio__t_{})", c[5])).await;
        if s["one"] == json!(true) {
            let own = |x: &str, n: &Value| format!("(SELECT id FROM folio__t_{n} WHERE template = 0) /* {x} */");
            t.none("several where there can be one", &format!("SELECT {mine} FROM folio__t_{table} WHERE {theirs} IN {} GROUP BY {mine} HAVING count(*) > 1", own("rows", &o[5]))).await;
        }
    }
    for i in t.rows("SELECT name FROM sqlite_schema WHERE type = 'table' AND name GLOB 'folio__t_[0-9]*' AND instr(sql, 'other')").await {
        assert_eq!(t.rows(&format!("SELECT count(*) || '' FROM pragma_index_list('{i}') WHERE origin = 'c'")).await, ["1"], "the index of {i}");
    }
}

#[tokio::test]
async fn a_database() {
    let t = T::start().await;
    let column = NewColumn { id: Id::new(), name: " Price ".into(), settings: number(), place: "a1".into() };
    let r = with_page(page("Müsli 2027!", None), vec![column.clone()]);
    let d = t.asha().call(r.clone()).await.unwrap();
    assert_eq!((&*d.page.kind, &*d.page.title, d.page.database, &*d.sql_name, d.rows), ("database", "Müsli 2027!", None, "musli_2027", 0));
    assert_eq!(d.columns.iter().map(|c| (&*c.name, &*c.sql_name)).collect::<Vec<_>>(), [("Name", "name"), ("Price", "price")]);
    assert!(matches!(d.columns[0].settings, ColumnKind::Title) && d.views.len() == 1 && matches!(d.views[0].kind, ViewKind::Table));
    // The reply was lost.
    let before = t.everything().await;
    assert_eq!(json!(t.asha().call(r.clone()).await.unwrap()), json!(d));
    assert_eq!(t.everything().await, before);
    // Names in SQL are unique in the space, and never something that SQL knows itself.
    for (title, name) in [("musli 2027", "musli_2027_2"), ("", "database"), ("2027", "database_2027"), ("json_each", "json_each_2"), ("数据", "database_2")] {
        assert_eq!(t.asha().call(with_page(page(title, None), vec![])).await.unwrap().sql_name, name, "{title}");
    }
    let add = |name: &str, settings: ColumnKind| AddColumn { database: d.id, column: NewColumn { id: Id::new(), name: name.into(), settings, place: "a2".into() } };
    assert_eq!(t.asha().call(add("Price", ColumnKind::Text)).await.unwrap().sql_name, "price_2");
    assert_eq!(t.asha().call(add("Id", ColumnKind::Text)).await.unwrap().sql_name, "id_2");
    for (name, kind) in [("x", ColumnKind::Title), ("  ", ColumnKind::Text), ("x", ColumnKind::Number { decimals: 7, unit: "".into() })] { refused(t.asha().call(add(name, kind)).await, "folio.value"); }
    let change = |name: Option<&str>, sql: Option<&str>, settings| ChangeColumn { id: column.id, name: name.map(Into::into), sql_name: sql.map(Into::into), place: None, settings };
    let c = t.asha().call(change(Some("Cost"), None, Some(ColumnKind::Number { decimals: 0, unit: " kg ".into() }))).await.unwrap();
    assert_eq!((&*c.name, &*c.sql_name, json!(c.settings)), ("Cost", "price", json!({ "Number": { "decimals": 0, "unit": "kg" } })), "the name in SQL stays");
    assert_eq!(t.asha().call(change(None, Some("cost"), None)).await.unwrap().sql_name, "cost");
    for bad in ["name", "", "Cost", "a b", "1a", "a__b", "row", "x\"", "sqlite_x"] { refused(t.asha().call(change(None, Some(bad), None)).await, "folio.value"); }
    refused(t.asha().call(change(None, None, Some(ColumnKind::Text))).await, "folio.value");
    // The title can have another name, but nothing else.
    let title = d.columns[0].id;
    t.asha().call(ChangeColumn { id: title, name: Some("Thing".into()), sql_name: None, place: None, settings: None }).await.unwrap();
    refused(t.asha().call(DeleteColumn { id: title, agreed: 9 }).await, "folio.fixed");
    refused(t.asha().call(ConvertColumn { id: title, to: ColumnKind::Text, agreed: 9 }).await, "folio.fixed");
    refused(t.asha().call(PreviewColumn { id: title, step: ColumnStep::Delete }).await, "folio.fixed");
    refused(t.asha().call(with_page(page("x", Some(d.page.id)), vec![])).await, "folio.value");
    refused(t.asha().call(CreateDatabase { id: Id::new(), page: page("two ids", None), columns: vec![] }).await, "folio.value");
    structure_fits(&t).await;
    t.fits().await;
}

#[tokio::test]
async fn views() {
    let t = T::start().await;
    let (db, c) = t.database("Tasks", &[ColumnKind::Text, number(), ColumnKind::Day, ColumnKind::Choice, ColumnKind::Files]).await;
    let choice = t.choices(c[3], &["a", "b"]).await;
    let view = |kind: ViewKind| ViewInfo { id: Id::new(), name: "Mine".into(), kind, filter: None, sort: vec![], group: None, columns: vec![], place: "a5".into() };
    let save = |view: &ViewInfo| SaveView { database: db, view: view.clone() };
    let group = |column| Some(Group { column, by: None, hide_empty: false });
    let show = |column, total: Option<&str>| ShownColumn { column, width: 90, total: total.map(Into::into) };
    let board = ViewInfo {
        group: group(c[3]),
        filter: Some(Filter::Any(vec![
            Filter::One { column: c[1], how: "more".into(), value: Some(FilterValue::Fixed(Cell::Number(3.0))) },
            Filter::One { column: c[3], how: "any_of".into(), value: Some(FilterValue::Fixed(Cell::Many(choice.iter().map(|c| c.to_string()).collect()))) },
        ])),
        sort: vec![Sort { column: c[1], down: true }],
        columns: vec![show(c[1], Some("sum")), show(c[0], None)],
        ..view(ViewKind::Board)
    };
    let good = [board.clone(), view(ViewKind::List), view(ViewKind::Gallery { picture: Some(c[4]) }), view(ViewKind::Calendar { from: c[2], to: None })];
    for v in &good { for _ in 0..2 { t.asha().call(save(v)).await.unwrap(); } }
    let by_id = |all: &[ViewInfo]| all.iter().map(|v| (v.id, json!(v))).collect::<BTreeMap<_, _>>();
    assert_eq!(by_id(&t.info(db).await.views[1..]), by_id(&good));
    for (bad, code) in [
        (view(ViewKind::Board), "folio.value"), (view(ViewKind::Gallery { picture: Some(c[0]) }), "folio.value"), (view(ViewKind::Calendar { from: c[0], to: None }), "folio.value"),
        (view(ViewKind::Calendar { from: c[2], to: Some(c[1]) }), "folio.value"), (ViewInfo { sort: vec![Sort { column: Id::new(), down: false }], ..view(ViewKind::Table) }, "folio.not_found"),
        (ViewInfo { group: group(Id::new()), ..view(ViewKind::Board) }, "folio.not_found"), (ViewInfo { group: group(c[4]), ..view(ViewKind::Board) }, "folio.value"), (ViewInfo { name: " ".into(), ..view(ViewKind::Table) }, "folio.value"),
        (ViewInfo { columns: vec![show(c[0], Some("sum"))], ..view(ViewKind::Table) }, "folio.value"), (ViewInfo { columns: vec![show(c[0], None); 2], ..view(ViewKind::Table) }, "folio.value"),
    ] {
        refused(t.asha().call(save(&bad)).await, code);
    }
    // What uses a deleted or converted column is not shown, and there again when that is undone.
    assert_eq!(t.preview(c[1], ColumnStep::Delete).await.used_by, ["Mine"]);
    assert!(t.preview(c[0], ColumnStep::Delete).await.used_by.is_empty(), "only shown");
    let shown = async || json!(t.info(db).await.views.into_iter().find(|v| v.id == board.id).unwrap());
    let count = |v: &Value| v.as_array().unwrap().len();
    t.asha().call(DeleteColumn { id: c[1], agreed: 0 }).await.unwrap();
    let v = shown().await;
    assert_eq!((count(&v["sort"]), count(&v["filter"]["Any"]), count(&v["columns"])), (0, 1, 1));
    t.asha().call(UndoColumn { id: c[1], agreed: 0 }).await.unwrap();
    t.asha().call(ConvertColumn { id: c[1], to: ColumnKind::Text, agreed: 0 }).await.unwrap();
    let v = shown().await;
    assert_eq!((count(&v["sort"]), count(&v["filter"]["Any"]), v["columns"][0]["total"].clone()), (1, 1, json!(null)));
    t.asha().call(UndoColumn { id: c[1], agreed: 0 }).await.unwrap();
    assert_eq!(shown().await, json!(board));
    // One choice of a filter is gone: the other still counts.
    t.asha().call(SaveChoices { column: c[3], choices: vec![ChoiceInfo { id: choice[1], name: "b".into(), color: "".into(), place: "a0".into() }] }).await.unwrap();
    assert_eq!(shown().await["filter"]["Any"][1]["One"]["value"], json!({ "Fixed": { "Many": [choice[1]] } }));
    // The last view stays.
    let all = t.info(db).await.views;
    for v in &all[1..] { t.asha().call(DeleteView { id: v.id }).await.unwrap(); }
    refused(t.asha().call(DeleteView { id: all[0].id }).await, "folio.value");
    refused(t.asha().call(DeleteView { id: all[1].id }).await, "folio.not_found");
}


#[tokio::test]
async fn names_in_sql() {
    let t = T::start().await;
    let (db, _) = t.database("", &[]).await;
    let other = t.database("Shops", &[]).await.0;
    let id = t.info(db).await.page.id;
    let title = async |title: &str| {
        t.asha().call(ChangePage { id, title: Some(title.into()), icon: None, template: None }).await.unwrap();
        t.info(db).await.sql_name
    };
    let name = |id, name: &str| ChangeDatabase { id, sql_name: name.into() };
    assert_eq!(t.info(db).await.sql_name, "database");
    // While it is typed.
    for (typed, sql) in [("Bo", "bo"), ("Books", "books"), ("", "database"), ("Shops", "shops_2"), ("Books 2", "books_2")] { assert_eq!(title(typed).await, sql); }
    // A query uses it, so it stays.
    let page = t.page("Queries", None).await;
    versions(&t.write(page, vec![add(&block("sql", "a0", json!({ "sql": "SELECT count(*) FROM Books_2", "title": "" })))]).await);
    assert_eq!(title("Novels").await, "books_2");
    for bad in ["shops", "all_pages", "", "Books", "a__b", "sqlite_x", "select"] { refused(t.asha().call(name(db, bad)).await, "folio.value"); }
    refused(t.asha().call(name(t.asha().call(Start {}).await.unwrap().home, "pages")).await, "folio.fixed");
    for _ in 0..2 { t.asha().call(name(db, "novels")).await.unwrap(); }
    assert_eq!(t.info(db).await.sql_name, "novels");
    t.asha().call(RunSql { sql: "SELECT count(*) FROM novels".into(), today: "2026-12-31".into() }).await.unwrap();
    // Common names that are words of SQL can be used as they are offered.
    for word in ["Order", "Group", "From", "To", "Index", "Values", "Table", "Left", "Key", "Date", "Window", "Row"] {
        let (db, _) = t.database(word, &[]).await;
        let c = t.asha().call(AddColumn { database: db, column: NewColumn { id: Id::new(), name: word.into(), settings: ColumnKind::Text, place: "a1".into() } }).await.unwrap().sql_name;
        let d = t.info(db).await.sql_name;
        t.asha().call(RunSql { sql: format!("SELECT {c}, t.{c} FROM {d} t WHERE {c} = 'x' GROUP BY {c} ORDER BY {c}"), today: "2026-12-31".into() }).await.unwrap_or_else(|e| panic!("{word}, {d}.{c}: {e} {:?}", e.detail));
    }
    // Set by somebody, so it stays too.
    t.asha().call(name(other, "stores")).await.unwrap();
    t.asha().call(ChangePage { id: t.info(other).await.page.id, title: Some("Markets".into()), icon: None, template: None }).await.unwrap();
    assert_eq!(t.info(other).await.sql_name, "stores");
    // And after a day.
    let (old, _) = t.database("", &[]).await;
    t.sql(&format!("UPDATE folio__page SET created_at = created_at - 90000000 WHERE id = '{old}'")).await;
    t.asha().call(ChangePage { id: t.info(old).await.page.id, title: Some("Late".into()), icon: None, template: None }).await.unwrap();
    assert_eq!(t.info(old).await.sql_name, "database");
}
