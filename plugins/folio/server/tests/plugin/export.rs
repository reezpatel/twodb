//! Exports, read again by programs that others have written.
use crate::{databases::*, formulas::{formula, rollup}, lists::{TODAY, roll, rounds}, relations::{many, relation}, *};
use std::{collections::BTreeSet, future::Future, io::{Cursor, Read}, pin::Pin, task::{Context, Poll}};
use twodb_kernel::FileLimits;

type Zipped = BTreeMap<String, Vec<u8>>;
fn start(page: P, below: bool) -> StartExport {
    StartExport { id: Id::new(), page, below, view: None, today: TODAY.into() }
}
/// Every file in it. Two with one name would not be noticed otherwise.
fn unzip(bytes: Vec<u8>) -> Zipped {
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let mut all = Zipped::new();
    for i in 0..z.len() {
        let mut f = z.by_index(i).unwrap();
        let mut bytes = vec![];
        f.read_to_end(&mut bytes).unwrap();
        assert!(f.enclosed_name().is_some(), "{} leads out of the folder", f.name());
        assert!(all.insert(f.name().to_string(), bytes).is_none(), "{} is there twice", f.name());
    }
    let small: BTreeSet<_> = all.keys().map(|k| k.to_lowercase()).collect();
    assert_eq!(small.len(), all.len());
    all
}
fn csv_of(bytes: &[u8]) -> Vec<Vec<String>> {
    let text = std::str::from_utf8(bytes).unwrap().strip_prefix('\u{feff}').expect("Excel needs it");
    csv::ReaderBuilder::new().has_headers(false).from_reader(text.as_bytes()).records().map(|r| r.unwrap().iter().map(String::from).collect()).collect()
}
/// The properties, and the text after them.
fn page_of(bytes: &[u8]) -> (serde_yaml::Mapping, String) {
    let text = std::str::from_utf8(bytes).unwrap();
    let Some((yaml, rest)) = text.strip_prefix("---\n").and_then(|t| t.split_once("\n---\n\n")) else { return (Default::default(), text.into()) };
    (serde_yaml::from_str(yaml).unwrap(), rest.into())
}
impl T {
    async fn state(&self, id: Id<Export>) -> ExportState {
        self.asha().call(GetExport { id }).await.unwrap()
    }
    async fn exported(&self, r: StartExport) -> (Vec<u8>, Vec<String>) {
        let id = r.id;
        self.asha().call(r).await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail));
        self.work().await;
        match self.state(id).await {
            ExportState::Ready { link, left_out } => (self.k.files().download(&link), left_out),
            s => panic!("{s:?}"),
        }
    }
    async fn zip(&self, page: P) -> Zipped {
        let (bytes, left_out) = self.exported(start(page, true)).await;
        assert_eq!(left_out, Vec::<String>::new());
        unzip(bytes)
    }
}

/// A space with something of everything.
struct Sample {
    top: P,
    db_page: P,
    row: P,
}
async fn sample(t: &T) -> Sample {
    let top = t.page("Plan: 1/2", None).await;
    let below = t.page("../Notes", Some(top)).await;
    let other = t.page("Elsewhere", None).await;
    let home = t.asha().call(Start {}).await.unwrap().home;
    let mood = t.add_column(home, "Mood", ColumnKind::Text).await;
    let tags = t.add_column(home, "Tags", ColumnKind::Choices).await;
    let choices = t.choices(tags, &["=1+1", "blue"]).await;
    t.save(home, vec![], vec![edit_cell(top, mood, None, Some(text("a: \"b\"\n---\nc")))]).await;
    t.save(home, vec![], vec![edit_cell(top, tags, None, Some(Cell::Many(choices.iter().map(|c| c.to_string()).collect())))]).await;
    let (db, c) = t.database("Tasks", &[number(), ColumnKind::Files, ColumnKind::People, ColumnKind::Checkbox, ColumnKind::Time, ColumnKind::Text]).await;
    for (id, name) in c.iter().zip(["Price", "Files", "Who", "Done", "At", "Note"]) { t.asha().call(ChangeColumn { id: *id, name: Some(name.into()), sql_name: None, place: None, settings: None }).await.unwrap(); }
    let db_page = t.info(db).await.page.id;
    t.asha().call(MovePage { id: db_page, parent: Some(top), place: "a1".into(), agreed: 0 }).await.unwrap();
    let title = t.title_of(db).await;
    let (projects, _) = t.database("Projects", &[]).await;
    let p = t.fill(projects, t.title_of(projects).await, &["+House", "Garden"].map(text)).await;
    let project = t.add_column(db, "Project", relation(projects, false)).await;
    t.add_column(db, "Total", formula(format!("{{{}}} * -2", c[0]))).await;
    let of = t.info(projects).await.columns[1].id;
    t.add_column(projects, "Sum", rollup(of, c[0], "sum")).await;
    let row = |name: &str, place: &str, cells: Vec<(C, Cell)>| NewRow { place: place.into(), ..new_row(&[vec![(title, text(name))], cells].concat()) };
    let me = Cell::Many(vec![user("asha").to_string()]);
    let rows = vec![
        row("=cmd|' /C calc'!A0", "a0", vec![(c[0], Cell::Number(-1.5)), (c[2], me), (c[3], Cell::Yes(true)), (c[4], Cell::Time(1_000)), (c[5], text("-1, \"x\"\nü;")), (project, many(&p))]),
        row("With text", "a1", vec![(c[0], Cell::Number(1e20))]), row("", "a2", vec![]),
    ];
    let ids: Vec<_> = rows.iter().map(|r| r.id).collect();
    t.save(db, rows, vec![]).await;
    // Files: on a page, and in a cell.
    let file = t.file(top, "a b.txt", b"in the page").await;
    let cell_file = Id::new();
    let link = t.asha().call(AddFile { id: cell_file, page: db_page, cell: Some((c[1], ids[0])), name: "A B.TXT".into(), size: 4, kind: "image/png".into() }).await.unwrap();
    t.k.files().upload(&link, *b"cell").unwrap();
    t.save(db, vec![], vec![edit_cell(ids[0], c[1], None, Some(Cell::Many(vec![cell_file.to_string()])))]).await;
    t.asha().call(OpenRow { database: db, id: ids[1], today: TODAY.into() }).await.unwrap();
    t.say(ids[1], "text of a row").await;
    t.put(top, "text", json!({ "text": [{ "text": "Bold *star*", "marks": ["bold"] }, { "text": " and " }, { "page": below }, { "page": other }, { "page": ids[1] }] })).await;
    t.put(top, "file", json!({ "file": file, "name": "a b.txt" })).await;
    t.put(top, "database", json!({ "database": db })).await;
    t.put(below, "image", json!({ "file": file, "name": "again" })).await;
    t.put(below, "page", json!({ "page": top })).await;
    let trashed = t.page("Trashed", Some(top)).await;
    t.asha().call(TrashPages { ids: vec![trashed] }).await.unwrap();
    Sample { top, db_page, row: ids[1] }
}

#[tokio::test]
async fn everything_below() {
    let t = T::start().await;
    let s = sample(&t).await;
    let all = t.zip(s.top).await;
    let names: Vec<_> = all.keys().map(|k| &**k).collect();
    assert_eq!(names, ["Plan_ 1_2.md", "Plan_ 1_2/Tasks.csv", "Plan_ 1_2/Tasks/A B.TXT", "Plan_ 1_2/Tasks/With text.md", "Plan_ 1_2/_Notes.md", "Plan_ 1_2/a b.txt"]);
    assert_eq!((&*all["Plan_ 1_2/a b.txt"], &*all["Plan_ 1_2/Tasks/A B.TXT"]), (&b"in the page"[..], &b"cell"[..]));
    let (yaml, md) = page_of(&all["Plan_ 1_2.md"]);
    assert_eq!(serde_yaml::to_value(&yaml).unwrap(), serde_yaml::from_str::<serde_yaml::Value>("{Mood: 'a: \"b\"\n\n  ---\n\n  c', Tags: ['=1+1', blue]}").unwrap());
    assert!(md.starts_with("# Plan: 1/2\n\n**Bold \\*star\\*** and [../Notes](<Plan_%201_2/_Notes.md>)Elsewhere[With text](<Plan_%201_2/Tasks/With%20text.md>)\n\n[a b.txt](<Plan_%201_2/a%20b.txt>)\n\n[Tasks](<Plan_%201_2/Tasks.csv>)\n\n| Name |"), "{md}");
    let table: Vec<_> = md.lines().filter(|l| l.starts_with("| ")).collect();
    assert_eq!(table.len(), 5, "the names, a line, and three rows: {md}");
    assert!(table[2].contains("| A B.TXT |"), "{md}");
    assert!(page_of(&all["Plan_ 1_2/_Notes.md"]).1.ends_with("![again](<a%20b.txt>)\n\n[Plan: 1/2](<../Plan_%201_2.md>)\n"));
    let (yaml, md) = page_of(&all["Plan_ 1_2/Tasks/With text.md"]);
    assert_eq!(md, "# With text\n\ntext of a row\n");
    assert_eq!((yaml["Price"].as_f64(), yaml["Total"].as_f64(), yaml["Done"].as_bool(), yaml.get("Name")), (Some(1e20), Some(-2e20), Some(false), None));
    let rows = csv_of(&all["Plan_ 1_2/Tasks.csv"]);
    assert_eq!(rows, [
        ["Name", "Price", "Files", "Who", "Done", "At", "Note", "Project", "Total"], ["'=cmd|' /C calc'!A0", "-1.5", "Tasks/A B.TXT", "asha", "yes", "1970-01-01 05:30:01", "'-1, \"x\"\nü;", "'+House, Garden", "3"],
        ["With text", "100000000000000000000", "", "", "no", "", "", "", "-200000000000000000000"], ["", "", "", "", "no", "", "", "", ""],
    ].map(|r| r.map(String::from).to_vec()));
    // The whole space.
    let whole = t.zip(t.info(t.asha().call(Start {}).await.unwrap().home).await.page.id).await;
    let names: Vec<_> = whole.keys().map(|k| &**k).collect();
    assert!(["All pages.csv", "Elsewhere.md", "Plan_ 1_2.md", "Projects.csv", "Plan_ 1_2/Tasks.csv"].iter().all(|n| names.contains(n)) && names.len() == 9, "{names:?}");
    assert_eq!(csv_of(&whole["Projects.csv"])[1..], [["'+House", "'=cmd|' /C calc'!A0", "-1.5"], ["Garden", "'=cmd|' /C calc'!A0", "-1.5"]].map(|r| r.map(String::from).to_vec()));
    let pages = csv_of(&whole["All pages.csv"]);
    assert_eq!((pages.len(), &*pages[0][0]), (4, "Name"));
    // Nothing of the plugin has changed, and it can go on.
    t.fits().await;
    structure_fits(&t).await;
}

#[tokio::test]
async fn one_page_and_one_database() {
    let t = T::start().await;
    let s = sample(&t).await;
    let (md, left_out) = t.exported(start(s.top, false)).await;
    let md = page_of(&md).1;
    assert!(md.contains(" and ../NotesElsewhereWith text\n\na b.txt *(file not included)*\n\nTasks\n\n| Name |"), "{md}");
    assert!(left_out.is_empty());
    let row = String::from_utf8(t.exported(start(s.row, false)).await.0).unwrap();
    assert!(row.starts_with("---\n") && row.contains("\"Price\": 100000000000000000000.0\n") && row.ends_with("# With text\n\ntext of a row\n"), "{row}");
    // As a view shows it.
    let info = t.info(Id::from_bytes(s.db_page.to_bytes())).await;
    let at = |n: &str| info.columns.iter().find(|c| c.name == n).unwrap().id;
    let shown = |c| ShownColumn { column: c, width: 100, total: None };
    let view = ViewInfo {
        id: Id::new(), name: "Cheap".into(), kind: ViewKind::Table, filter: Some(Filter::One { column: at("Price"), how: "not_empty".into(), value: None }), sort: vec![Sort { column: at("Total"), down: false }], group: None,
        columns: vec![shown(at("Total")), shown(at("Name")), shown(at("Who"))], place: "a5".into(),
    };
    t.asha().call(SaveView { database: info.id, view: view.clone() }).await.unwrap();
    let (csv, _) = t.exported(StartExport { view: Some(view.id), ..start(s.db_page, false) }).await;
    assert_eq!(csv_of(&csv), [["Name", "Total", "Who"], ["With text", "-200000000000000000000", ""], ["'=cmd|' /C calc'!A0", "3", "asha"]].map(|r| r.map(String::from).to_vec()));
    let all = csv_of(&t.exported(start(s.db_page, false)).await.0);
    assert_eq!((all.len(), &*all[1][2]), (4, "A B.TXT"));
    // An empty database still has the names of its columns.
    let (empty, _) = t.database("Empty", &[number()]).await;
    assert_eq!(csv_of(&t.exported(start(t.info(empty).await.page.id, false)).await.0).len(), 1);
    // What does not fit.
    refused(t.asha().call(StartExport { view: Some(view.id), ..start(s.top, false) }).await, "folio.not_found");
    refused(t.asha().call(StartExport { view: Some(t.info(empty).await.views[0].id), ..start(s.db_page, false) }).await, "folio.not_found");
    refused(t.asha().call(StartExport { today: "soon".into(), ..start(s.top, false) }).await, "folio.value");
    refused(t.asha().call(start(P::new(), false)).await, "folio.not_found");
}

/// Names of pages and files that would do harm, or are the same on a Mac.
#[tokio::test]
async fn odd_names() {
    let t = T::start().await;
    let top = t.page("..", None).await;
    for title in ["../x", "x", "X", "", "/etc/passwd", "con", "C:\\x", "a\u{202e}b", &"ü".repeat(250), "x (2)", "Tasks", "x.md", "."] {
        let p = t.page(title, Some(top)).await;
        t.page(title, Some(p)).await;
        t.say(p, title).await;
    }
    let (db, _) = t.database("tasks", &[]).await;
    t.asha().call(MovePage { id: t.info(db).await.page.id, parent: Some(top), place: "a0".into(), agreed: 0 }).await.unwrap();
    for name in ["Tasks.csv", "tasks.md", "..", "x.md", "\u{1F600}.png"] {
        let f = t.file(top, name, name.as_bytes()).await;
        t.put(top, "file", json!({ "file": f, "name": name })).await;
    }
    let all = t.zip(top).await;
    assert_eq!(all.len(), 1 + 26 + 1 + 5);
    // Each link in the text leads to a file.
    let md = String::from_utf8(all["Untitled.md"].clone()).unwrap();
    let links: Vec<_> = md.split("](<").skip(1).map(|l| l.split_once(">)").unwrap().0).collect();
    assert_eq!(links.len(), 5);
    for l in links {
        let mut path = l.to_string();
        for (code, c) in [("%20", " "), ("%28", "("), ("%29", ")")] { path = path.replace(code, c); }
        assert!(all.contains_key(&path), "{l}: {:?}", all.keys());
    }
}

/// Polls something so often and then drops it, as when the server is stopped.
struct Cut<F>(Pin<Box<F>>, usize);
impl<F: Future> Future for Cut<F> {
    type Output = Option<F::Output>;
    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        if self.1 == 0 { return Poll::Ready(None); }
        self.1 -= 1;
        self.0.as_mut().poll(cx).map(Some)
    }
}

/// The server is stopped at every point of an export. Afterwards it gives the same as one that was not interrupted.
#[tokio::test]
async fn cut_at_every_point() {
    let t = T::start().await;
    let s = sample(&t).await;
    let whole = t.exported(start(s.top, true)).await;
    let (mut n, mut cut) = (1, 0);
    loop {
        let r = start(s.top, true);
        let id = r.id;
        t.asha().call(r).await.unwrap();
        let done = Cut(Box::pin(t.k.run_jobs()), n).await.is_some();
        if let ExportState::Ready { link, .. } = t.state(id).await { assert!(t.k.files().download(&link) == whole.0, "ready is ready"); }
        // As when it starts again.
        t.sql("UPDATE _kernel_job SET state = 0 WHERE state = 1").await;
        t.work().await;
        let ExportState::Ready { link, left_out } = t.state(id).await else { panic!("after {n}: {:?}", t.state(id).await) };
        assert!((t.k.files().download(&link), left_out) == whole, "after {n}");
        if done { break; }
        cut += 1;
        n += if n < 60 { 1 } else { 7 };
    }
    assert!(cut > 25, "{cut}");
    // The files of tries that came to nothing do not stay.
    let kept = t.rows("SELECT id FROM _kernel_file WHERE deleted IS NULL").await.len();
    assert_eq!(kept, t.count("export").await + t.count("file").await);
    t.fits().await;
    // One that never comes through is given up, and nobody waits for ever.
    let r = start(s.top, true);
    let id = r.id;
    t.asha().call(r).await.unwrap();
    for _ in 0..4 {
        Cut(Box::pin(t.k.run_jobs()), 12).await;
        t.sql("UPDATE _kernel_job SET state = 0 WHERE state = 1").await;
    }
    t.work().await;
    assert!(matches!(t.state(id).await, ExportState::Failed { message } if message.contains("interrupted")));
    // The job is gone for good.
    let r = start(s.top, false);
    let id = r.id;
    t.asha().call(r).await.unwrap();
    t.sql(&format!("DELETE FROM _kernel_job WHERE name = 'folio.export'; UPDATE folio__export SET touched = touched - {} WHERE id = '{id}'", 16 * MINUTE)).await;
    assert!(matches!(t.state(id).await, ExportState::Failed { .. }));
}

/// Only for who asked, for a day, and while the page exists.
#[tokio::test]
async fn whose_and_how_long() {
    let t = T::start().await;
    let s = sample(&t).await;
    let r = start(s.top, false);
    let id = r.id;
    let again = || StartExport { id, ..start(s.top, false) };
    t.asha().call(r).await.unwrap();
    assert!(matches!(t.state(id).await, ExportState::Working { pages: 0 }));
    t.asha().call(again()).await.unwrap();
    refused(t.bob().call(again()).await, "folio.not_found");
    refused(t.asha().call(StartExport { below: true, ..again() }).await, "folio.not_found");
    assert_eq!(t.work().await.iter().filter(|j| *j == "folio.export").count(), 1);
    refused(t.bob().call(GetExport { id }).await, "folio.not_found");
    refused(t.at_home().call(GetExport { id }).await, "folio.not_found");
    refused(t.asha().call(GetExport { id: Id::new() }).await, "folio.not_found");
    let own = t.count("file").await;
    // In the trash: it still can be loaded, but nothing new can be made of it.
    t.asha().call(TrashPages { ids: vec![s.top] }).await.unwrap();
    assert!(matches!(t.state(id).await, ExportState::Ready { .. }));
    refused(t.asha().call(start(s.top, false)).await, "folio.not_found");
    t.asha().call(RestorePages { ids: vec![s.top] }).await.unwrap();
    // After a day.
    t.sql(&format!("UPDATE folio__export SET at = at - {}", DAY + 1)).await;
    refused(t.asha().call(GetExport { id }).await, "folio.not_found");
    t.night().await;
    assert_eq!((t.count("export").await, t.count("file").await), (0, own));
    assert_eq!(t.rows("SELECT id FROM _kernel_file WHERE deleted IS NULL").await.len(), own, "the file is gone too");
    // The page is deleted for good while it runs, and after it.
    for before in [true, false] {
        let p = t.page("short", None).await;
        let r = start(p, true);
        let id = r.id;
        t.asha().call(r).await.unwrap();
        if !before { t.work().await; }
        t.asha().call(TrashPages { ids: vec![p] }).await.unwrap();
        if before {
            t.work().await;
            assert!(matches!(t.state(id).await, ExportState::Failed { message } if message.contains("deleted")));
        }
        t.asha().call(DeletePage { id: p }).await.unwrap();
        t.work().await;
        refused(t.asha().call(GetExport { id }).await, "folio.not_found");
    }
    // Not too many at once.
    for _ in 0..3 { t.asha().call(start(s.top, false)).await.unwrap(); }
    refused(t.asha().call(start(s.top, false)).await, "folio.busy");
    t.bob().call(start(s.top, false)).await.unwrap();
    t.work().await;
    t.asha().call(start(s.top, false)).await.unwrap();
    // The space goes with everything.
    let work = t.k.space("work").await;
    t.k.workspace().delete_space(user("the owner"), work).await.unwrap();
    t.k.run_jobs().await;
    assert_eq!((t.count("export").await, t.rows("SELECT id FROM _kernel_file WHERE deleted IS NULL").await.len()), (0, 0));
}

/// Files that are too large, or not there.
#[tokio::test]
async fn left_out() {
    let limits = FileLimits { one_file: 60_000, workspace: None };
    let t = T { k: TestKernel::start(|k| k.plugin::<Folio>().file_limits(limits)).await };
    let top = t.page("top", None).await;
    let mut seed = 4;
    let mut noise = |n: usize| (0..n).map(|_| roll(&mut seed, 256) as u8).collect::<Vec<_>>();
    for (name, size) in [("a.bin", 30_000), ("b.bin", 50_000), ("c.bin", 15_000)] {
        let bytes = noise(size);
        let f = t.file(top, name, &bytes).await;
        t.put(top, "file", json!({ "file": f, "name": name })).await;
    }
    let lost = Id::new();
    t.asha().call(AddFile { id: lost, page: top, cell: None, name: "lost.txt".into(), size: 3, kind: "text/plain".into() }).await.unwrap();
    t.put(top, "file", json!({ "file": lost, "name": "lost.txt" })).await;
    let (bytes, mut out) = t.exported(start(top, true)).await;
    out.sort();
    assert_eq!(out, ["b.bin", "lost.txt"], "smaller ones after it still fit");
    let all = unzip(bytes);
    assert_eq!(all.keys().collect::<Vec<_>>(), ["top.md", "top/a.bin", "top/c.bin"]);
    let md = String::from_utf8(all["top.md"].clone()).unwrap();
    assert!(md.contains("b.bin *(file not included)*") && md.contains("[c.bin](<top/c.bin>)"), "{md}");
    // Too much text.
    let bytes = noise(70_000).iter().map(|b| (b'0' + b % 75) as char).filter(|c| c.is_ascii_alphanumeric()).collect::<String>();
    t.put(top, "code", json!({ "code": bytes, "language": "" })).await;
    let more: String = noise(90_000).iter().map(|b| (b'0' + b % 75) as char).filter(|c| c.is_ascii_alphanumeric()).collect();
    t.put(top, "code", json!({ "code": more, "language": "" })).await;
    let r = start(top, false);
    let id = r.id;
    t.asha().call(r).await.unwrap();
    t.work().await;
    assert!(matches!(t.state(id).await, ExportState::Failed { message } if message.contains("smaller part")));
}

/// Random rows and texts, compared with what the methods give.
#[tokio::test]
async fn by_chance() {
    let mut seed = 31;
    for _ in 0..rounds(12) {
        let t = T::start().await;
        let (db, c) = t.database("db", &[ColumnKind::Text, number(), ColumnKind::Day, ColumnKind::Checkbox, ColumnKind::Link]).await;
        let title = t.title_of(db).await;
        let odd = ["=", "+", "-", "@", "'", "\"", ",", ";", "\n", "\t", " ", "a", "ü", "1", "|", "😀"];
        let words = |seed: &mut u64| (0..1 + roll(seed, 6)).map(|_| odd[roll(seed, odd.len())]).collect::<String>();
        let places = folio_core::order::spread(700);
        let rows: Vec<_> = places.iter().map(|p| {
            let mut cells = vec![(title, text(&words(&mut seed)))];
            if roll(&mut seed, 2) == 0 { cells.push((c[0], text(&words(&mut seed)))); }
            if roll(&mut seed, 2) == 0 { cells.push((c[1], Cell::Number((roll(&mut seed, 20_000) as f64 - 10_000.0) / 100.0))); }
            if roll(&mut seed, 2) == 0 { cells.push((c[2], text(["2026-02-28", "0001-01-01"][roll(&mut seed, 2)]))); }
            if roll(&mut seed, 2) == 0 { cells.push((c[3], Cell::Yes(true))); }
            if roll(&mut seed, 2) == 0 { cells.push((c[4], text("https://x.y/=1,2"))); }
            NewRow { place: p.clone(), ..new_row(&cells) }
        }).collect();
        for some in rows.chunks(400) { t.save(db, some.to_vec(), vec![]).await; }
        let all = t.all(db).await;
        let got = csv_of(&t.exported(start(t.info(db).await.page.id, false)).await.0);
        assert_eq!(got.len(), 701);
        for (line, r) in got[1..].iter().zip(&rows) {
            let is = |c: &C| all[&r.id].get(c).map(|v| serde_json::from_value::<Cell>(v.clone()).unwrap());
            for (cell, column) in line.iter().zip([title].iter().chain(&c)) {
                let back = match is(column) {
                    None if *column == c[3] => "no".to_string(),
                    None => String::new(),
                    Some(Cell::Number(n)) => { assert_eq!(cell.parse::<f64>().unwrap(), n); continue; }
                    Some(Cell::Yes(_)) => "yes".into(),
                    Some(Cell::Text(t)) => t,
                    x => panic!("{x:?}"),
                };
                // Nothing that a spreadsheet would run, and without the `'` it is what was there.
                assert!(!cell.starts_with(['=', '+', '-', '@', '\t', '\r', '\n']), "{cell:?}");
                assert!(*cell == back || cell.strip_prefix('\'') == Some(&back), "{cell:?} {back:?}");
            }
        }
    }
}

/// People go on writing while an export runs, and another space has nothing in it.
#[tokio::test]
async fn while_others_write() {
    let t = T::start().await;
    let top = t.page("top", None).await;
    for i in 0..60 { let p = t.page(&format!("p{i:02}"), Some(top)).await; t.say(p, "text").await; }
    let foreign = t.page_in(&t.at_home(), "SECRET", None).await;
    let r = start(top, true);
    let id = r.id;
    t.asha().call(r).await.unwrap();
    let write = async {
        for i in 0..20 {
            let p = t.page(&format!("new {i}"), Some(top)).await;
            t.say(p, "x").await;
            t.asha().call(ChangePage { id: p, title: Some("again".into()), icon: None, template: None }).await.unwrap();
            if i % 2 == 0 { t.asha().call(TrashPages { ids: vec![p] }).await.unwrap(); }
        }
    };
    let (done, _) = tokio::join!(t.k.run_jobs(), write);
    assert!(done.iter().all(|d| d.1.is_none()), "{done:?}");
    let ExportState::Ready { link, .. } = t.state(id).await else { panic!() };
    let all = unzip(t.k.files().download(&link));
    assert!((0..60).all(|i| all.contains_key(&format!("top/p{i:02}.md"))));
    assert!(!all.iter().any(|(n, b)| n.contains("SECRET") || String::from_utf8_lossy(b).contains(&foreign.to_string())));
}
