//! SQL that a plugin builds itself: functions, tables made while the server runs, and reading beside the transactions.
//! Each plugin function runs the closure a test gives it.
use std::{future::Future, pin::Pin, sync::Mutex, time::Instant};
use twodb_kernel::Kernel;
use twodb_sdk::{Col, ForeignSql, Kind, NamedRows, NewTable, Scope, Value, kernel::SpaceDeleting, prelude::*};
use twodb_sdk_test::{TestKernel, user};

mod my_folio_api {
    use twodb_contract::prelude::*;
    contract!("my-folio", methods = [Run], tables = [NoteRow]);
    #[method("my-folio.run", allow_system, spaces = "none")]
    pub struct Run(pub u64);
    impl Returns for Run {
        type Output = ();
        type Error = Error;
    }
    #[table(sync, visible = "workspace")]
    pub struct NoteRow {
        pub id: Id<NoteRow>,
        pub title: String,
        pub photo: Option<FileId>,
    }
}
use my_folio_api::*;

#[table(spaces, visible = "workspace")]
struct HomeRow {
    id: Id<HomeRow>,
    /// The number of the table with its rows.
    number: i64,
}
#[table(visible = "parent(HomeRow, home_id)")]
struct PageRow {
    id: Id<PageRow>,
    home_id: Id<HomeRow>,
    title: String,
    cover: Option<FileId>,
}

mod other_api {
    use twodb_contract::prelude::*;
    contract!("other", tables = [SecretRow]);
    #[table(sync, visible = "workspace")]
    pub struct SecretRow {
        pub id: Id<SecretRow>,
        pub text: String,
    }
}
twodb_sdk::plugin!(Other, inline = "id = 'other'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'none'");
impl Plugin for Other {
    fn register(_: &mut Registrar<Self>) {}
}

twodb_sdk::plugin!(Folio, inline = "id = 'my-folio'\nversion = '0.1.0'\ncapabilities = ['db', 'db.ddl', 'queue', 'bus']\nscope.spaces = 'none'");
impl Plugin for Folio {
    fn register(r: &mut Registrar<Self>) {
        functions(r);
        r.table::<HomeRow>();
        r.table::<PageRow>();
        r.search::<NoteRow>().text(NoteRow::TITLE);
        r.search::<PageRow>().text(PageRow::TITLE);
        r.method(run);
        r.on(space_deleting);
    }
}
fn functions<P: Plugin + twodb_sdk::Has<twodb_sdk::capability::Db>>(r: &mut Registrar<P>) {
    r.sql_function("my_folio_key", 1, |v| Ok(match &v[0] { Value::Text(s) => Value::Text(s.to_lowercase()), v => v.clone() }));
    r.sql_function("my_folio_join", 2, |v| match v {
        [Value::Text(a), Value::Text(b)] => Ok(Value::Text(format!("{a}+{b}"))),
        [Value::Null, _] => Err(Error::new("x", "Nothing to join.")),
        [Value::Blob(_), _] => Err(Error::internal("a secret path")),
        _ => panic!("a secret path"),
    });
}
async fn space_deleting(cx: Cx<Folio>, event: SpaceDeleting) -> Result<()> {
    cx.db().unfiltered("clean up").tx(move |tx| {
        // Those of spaces that are gone.
        for home in tx.all(HomeRow::query())? {
            let left = tx.runtime().query("SELECT space FROM my_folio__home__space WHERE item = ?1", &[text(&home.id.to_string())])?;
            if left == [[text(&event.space.to_string())]] {
                tx.runtime().drop(home.number)?;
            }
        }
        Ok(())
    }).await
}

/// The same with one more column, which needs a migration.
mod later {
    use super::*;
    twodb_sdk::plugin!(Later, inline = "id = 'my-folio'\nversion = '0.2.0'\ncapabilities = ['db', 'db.ddl', 'bus']\nscope.spaces = 'none'");
    #[table(visible = "parent(HomeRow, home_id)")]
    struct PageRow {
        id: Id<PageRow>,
        home_id: Id<HomeRow>,
        name: String,
        cover: Option<FileId>,
        more: i64,
    }
    impl Plugin for Later {
        fn register(r: &mut Registrar<Self>) {
            functions(r);
            r.table::<HomeRow>();
            r.table::<PageRow>();
            r.search::<NoteRow>().text(NoteRow::TITLE);
            r.search::<PageRow>().text(PageRow::NAME);
            r.migration("ALTER TABLE my_folio__page RENAME COLUMN title TO name");
            r.migration("UPDATE my_folio__page SET name = 'moved ' || name");
            r.method(async |cx: Cx<Self>, _: Run| {
                cx.db().tx(|tx| {
                    let words = |w: &str| tx.count(PageRow::query().search(w));
                    assert_eq!((words("moved")?, words("one")?, words("nothing")?), (1, 1, 0), "the search knows what the migration did");
                    assert_eq!(tx.runtime().tables()?, [1, 2]);
                    assert_eq!(tx.runtime().query("SELECT c_1 FROM my_folio__t_1", &[])?, [[text("kept")]]);
                    Ok(())
                }).await
            });
        }
    }
}

type Work = Box<dyn FnOnce(Cx<Folio>) -> Pin<Box<dyn Future<Output = Result<()>> + Send>> + Send>;
static WORK: Mutex<Vec<Option<Work>>> = Mutex::new(vec![]);
async fn run(cx: Cx<Folio>, r: Run) -> Result<()> {
    let work = WORK.lock().unwrap()[r.0 as usize].take().unwrap();
    work(cx).await
}
fn job<F: Future<Output = Result<()>> + Send + 'static>(f: impl FnOnce(Cx<Folio>) -> F + Send + 'static) -> Run {
    let mut all = WORK.lock().unwrap();
    all.push(Some(Box::new(move |cx| Box::pin(f(cx)))));
    Run(all.len() as u64 - 1)
}
async fn act<F: Future<Output = Result<()>> + Send + 'static>(t: &TestKernel, f: impl FnOnce(Cx<Folio>) -> F + Send + 'static) {
    t.as_user("asha").inside().call(job(f)).await.unwrap_or_else(|e| panic!("{e:?}"));
}
/// In one transaction.
async fn tx(t: &TestKernel, f: impl FnOnce(&Tx<Folio>) -> Result<()> + Send + 'static) {
    act(t, |cx| async move { cx.db().tx(f).await }).await;
}
async fn start() -> TestKernel {
    TestKernel::start(|k| k.plugin::<Folio>().plugin::<Other>()).await
}
fn text(s: &str) -> Value {
    Value::Text(s.into())
}
/// Everything about the structure.
fn schema(tx: &Tx<Folio>) -> Result<Vec<Vec<String>>> {
    tx.runtime().tables()?.into_iter().map(|t| Ok([vec![t.to_string()], tx.runtime().columns(t)?.iter().map(|c| format!("{c:?}")).collect(), tx.runtime().indexes(t)?.concat()].concat())).collect()
}
#[track_caller]
fn internal<T: std::fmt::Debug>(r: Result<T>, wanted: &str) {
    let e = r.unwrap_err();
    assert!(e.code == "internal" && e.detail.as_ref().is_some_and(|d| d.contains(wanted)), "{wanted}: {e:?}");
}

#[tokio::test]
async fn tables_that_are_made_and_changed() {
    let t = start().await;
    tx(&t, |tx| {
        let t = tx.runtime();
        assert_eq!(t.tables()?, Vec::<i64>::new());
        t.create(12, NewTable::new("id").needed("place", Kind::Text).optional("trashed_at", Kind::Integer).preset("template", 0).column(1, Kind::Text).column(2, Kind::Real))?;
        t.create(3, NewTable::keyed(&["row", "other"]))?;
        t.create(4, NewTable::keyed(&["a", "b", "c"]).column(1, Kind::Blob))?;
        assert_eq!((t.tables()?, t.name(12)?), (vec![3, 4, 12], "my_folio__t_12".to_string()));
        t.execute("INSERT INTO my_folio__t_12(id, place, c_1, c_2) VALUES(?1, ?2, ?3, ?4)", &[text("a"), text("p"), text("Ä"), Value::Real(1.5)])?;
        t.execute("INSERT INTO my_folio__t_3 VALUES('a', 'x'), ('a', 'b')", &[])?;
        // The same statement again after each change, as it is kept prepared.
        let all = || tx.runtime().query("SELECT * FROM my_folio__t_12", &[]).map(|r| r[0].len());
        assert_eq!(all()?, 6);
        t.add_column(12, 7, Kind::Integer)?;
        assert_eq!(all()?, 7);
        assert_eq!(t.execute("UPDATE my_folio__t_12 SET c_7 = 5 WHERE id = ?1", &[text("a")])?, 1);
        t.add_index(12, &[Col::Number(7), Col::Fixed("id")])?;
        t.add_index(12, &[Col::Number(7), Col::Fixed("id")])?;
        t.add_index(12, &[2.into()])?;
        t.add_index(12, &["place".into()])?;
        assert_eq!(t.indexes(12)?, [vec!["c_2".to_string()], vec!["c_7".into(), "id".into()], vec!["place".into()]]);
        t.drop_column(12, 7)?;
        assert_eq!(t.indexes(12)?, [["c_2"], ["place"]], "its index is gone too");
        t.drop_index(12, &[2.into()])?;
        t.drop_index(12, &[2.into()])?;
        assert_eq!(t.indexes(12)?, [["place"]]);
        assert_eq!(all()?, 6);
        let columns = t.columns(12)?;
        let names: Vec<_> = columns.iter().map(|c| (&*c.name, c.number, c.kind, c.id, c.optional)).collect();
        assert_eq!(names, [
            ("id", None, Kind::Text, true, false), ("place", None, Kind::Text, false, false), ("trashed_at", None, Kind::Integer, false, true),
            ("template", None, Kind::Integer, false, false), ("c_1", Some(1), Kind::Text, false, true), ("c_2", Some(2), Kind::Real, false, true),
        ]);
        assert_eq!(t.query("SELECT * FROM my_folio__t_12", &[])?, [[text("a"), text("p"), Value::Null, Value::Integer(0), text("Ä"), Value::Real(1.5)]]);
        assert_eq!(t.query("SELECT other FROM my_folio__t_3 WHERE \"row\" = 'a'", &[])?, [[text("b")], [text("x")]]);
        assert_eq!(t.columns(99)?, []);

        // Strict, with ids that are never empty or the same.
        let bad = |sql: &str| tx.runtime().execute(sql, &[]);
        internal(bad("INSERT INTO my_folio__t_12(id, place, c_2) VALUES('b', 'p', 'much')"), "REAL");
        internal(bad("INSERT INTO my_folio__t_12(place) VALUES('p')"), "NOT NULL");
        internal(bad("INSERT INTO my_folio__t_3 VALUES('a', NULL)"), "NOT NULL");
        assert_eq!(bad("INSERT INTO my_folio__t_12(id, place) VALUES('a', 'p')").unwrap_err().code, "already_exists");
        assert_eq!(bad("INSERT INTO my_folio__t_3 VALUES('a', 'b')").unwrap_err().code, "already_exists");
        internal(bad("SELECT rowid FROM my_folio__t_3"), "no such column");

        internal(t.create(12, NewTable::new("id")), "already exists");
        for wrong in [0, -1] {
            internal(t.create(wrong, NewTable::new("id")), "numbers from 1");
            internal(t.add_column(12, wrong, Kind::Text), "numbers from 1");
        }
        internal(t.create(5, NewTable::new("id, x")), "cannot be the name");
        internal(t.create(5, NewTable::new("id").needed("c_5", Kind::Text)), "cannot be the name");
        internal(t.create(5, NewTable::keyed(&[])), "one to three");
        internal(t.create(5, NewTable::keyed(&["a", "b", "c", "d"])), "one to three");
        internal(t.add_index(12, &["x) WHERE (1".into()]), "cannot be the name");
        internal(t.drop_column(12, 99), "no such column");
        assert_eq!(t.tables()?, [3, 4, 12]);
        t.drop(4)?;
        t.drop(4)?;
        assert_eq!(t.tables()?, [3, 12]);
        Ok(())
    }).await;
    // It is there afterwards, also on another connection.
    act(&t, |cx| async move {
        assert_eq!(cx.read(|r| r.query("SELECT c_1 FROM my_folio__t_12", &[])).await?, [[text("Ä")]]);
        Ok(())
    }).await;
}

#[tokio::test]
async fn an_error_undoes_the_structure() {
    let t = start().await;
    tx(&t, |tx| {
        let t = tx.runtime();
        t.create(1, NewTable::new("id").column(1, Kind::Text).column(2, Kind::Text))?;
        t.create(2, NewTable::keyed(&["a", "b"]))?;
        t.add_index(1, &[1.into(), 2.into()])?;
        t.execute("INSERT INTO my_folio__t_1 VALUES('a', 'one', 'two')", &[]).map(|_| ())
    }).await;
    let before = std::sync::Arc::new(Mutex::new(vec![]));
    let save = before.clone();
    tx(&t, move |tx| Ok(*save.lock().unwrap() = schema(tx)?)).await;
    for crash in [false, true] {
        let failed = t.as_user("asha").inside().call(job(move |cx| async move {
            cx.db().tx(move |tx| {
                let t = tx.runtime();
                t.create(3, NewTable::new("id"))?;
                t.drop(2)?;
                t.add_column(1, 9, Kind::Real)?;
                t.drop_column(1, 1)?;
                t.add_index(1, &[9.into()])?;
                t.execute("DELETE FROM my_folio__t_1", &[])?;
                assert_eq!(t.tables()?, [1, 3]);
                assert_eq!(t.query("SELECT count(*) FROM my_folio__t_1", &[])?, [[Value::Integer(0)]]);
                if crash { panic!("on purpose") }
                Err::<(), _>(Error::new("no", "No."))
            }).await
        })).await;
        assert_eq!(failed.unwrap_err().code, if crash { "internal" } else { "no" });
        let before = before.clone();
        tx(&t, move |tx| {
            assert_eq!(schema(tx)?, *before.lock().unwrap());
            assert_eq!(tx.runtime().query("SELECT * FROM my_folio__t_1", &[])?, [[text("a"), text("one"), text("two")]]);
            // A step that fails in the middle leaves nothing, also if the plugin goes on: here the column is part of the index and the id.
            internal(tx.runtime().drop_column(1, 5), "no such column");
            assert_eq!(schema(tx)?, *before.lock().unwrap());
            Ok(())
        }).await;
    }
}

/// The kernel follows what is changed with own SQL.
#[tokio::test]
async fn files_search_and_sync_follow() {
    let t = start().await;
    let mut phone = t.device::<Contract>("ben").await;
    tx(&t, |tx| {
        tx.runtime().create(1, NewTable::new("id").column(1, Kind::Text))?;
        let home = HomeRow { id: Id::new(), number: 1 };
        let spaces: Vec<SpaceId> = tx.runtime().query("SELECT 1", &[]).map(|_| vec![])?;
        assert_eq!(tx.insert_in(&home, &spaces).unwrap_err().code, "scope.space_required");
        Ok(())
    }).await;
    phone.sync().await;
    let file = FileId::new();
    tx(&t, move |tx| {
        let t = tx.runtime();
        t.execute("INSERT INTO my_folio__note(id, title, photo) VALUES('n', 'a walrus', ?1)", &[text(&file.to_string())])?;
        t.execute("INSERT INTO my_folio__page(id, home_id, title) VALUES('p', 'h', 'an otter'), ('q', 'h', 'a seal')", &[])?;
        t.execute("UPDATE my_folio__page SET title = 'a badger' WHERE id = 'q'", &[])?;
        t.execute("INSERT INTO my_folio__t_1 SELECT id, title FROM my_folio__page", &[]).map(|_| ())
    }).await;
    let look = |sql: &'static str| t.workspace().transaction(move |c| c.query_row(sql, [], |r| r.get::<_, i64>(0)).map_err(Error::internal));
    assert_eq!(look("SELECT count(*) FROM _kernel_file WHERE plugin = 'my-folio' AND deleted IS NULL").await, Ok(1));
    assert_eq!(look("SELECT count(*) FROM _kernel__search_my_folio__note('walrus')").await, Ok(1));
    assert_eq!(look("SELECT count(*) FROM _kernel__search_my_folio__page('otter OR badger')").await, Ok(2));
    assert_eq!(look("SELECT count(*) FROM _kernel__search_my_folio__page('seal')").await, Ok(0));
    phone.sync().await;
    assert_eq!(phone.get("SELECT title FROM my_folio__note"), "a walrus");
    phone.run("UPDATE my_folio__note SET title = 'from the phone'");
    phone.sync().await;
    tx(&t, |tx| {
        assert_eq!(tx.runtime().query("SELECT title FROM my_folio__note", &[])?, [[text("from the phone")]]);
        tx.runtime().execute("DELETE FROM my_folio__note", &[]).map(|_| ())
    }).await;
    phone.sync().await;
    assert_eq!(phone.get("SELECT count(*) FROM my_folio__note"), "0");
    assert_eq!(look("SELECT count(*) FROM _kernel_file WHERE plugin = 'my-folio' AND deleted IS NULL").await, Ok(0));
}

#[tokio::test]
async fn tables_of_others_cannot_be_named() {
    let t = start().await;
    tx(&t, |tx| {
        let t = tx.runtime();
        for sql in ["SELECT * FROM other__secret", "DELETE FROM other__secret", "SELECT count(*) FROM my_folio__note NATURAL JOIN other__secret", "SELECT * FROM kernel__member", "UPDATE _kernel_kv SET value = 1"] {
            internal(t.query(sql, &[]), "does not belong to my-folio");
            internal(t.execute(sql, &[]), "does not belong to my-folio");
        }
        for sql in ["DROP TABLE my_folio__note", "COMMIT", "PRAGMA foreign_keys = OFF", "CREATE TABLE my_folio__t_5(a)"] {
            internal(t.execute(sql, &[]), "only SELECT");
        }
        internal(t.execute("DELETE FROM my_folio__note; DELETE FROM my_folio__home", &[]), "Multiple");
        Ok(())
    }).await;
    tx(&t, |tx| {
        tx.runtime().create(1, NewTable::new("id"))?;
        tx.runtime().execute("INSERT INTO my_folio__t_1(id) VALUES('a')", &[]).map(drop)
    }).await;
    act(&t, |cx| async move {
        internal(cx.read(|r| r.query("SELECT * FROM other__secret", &[])).await, "does not belong");
        internal(cx.read(|r| r.query("DELETE FROM my_folio__note", &[])).await, "can only read");
        // This one only SQLite stops. The words for it depend on its version.
        internal(cx.read(|r| r.query("WITH x(a) AS (SELECT 1) DELETE FROM my_folio__t_1", &[])).await, "");
        assert_eq!(cx.read(|r| r.query("SELECT id FROM my_folio__t_1", &[])).await?.len(), 1);
        Ok(())
    }).await;
}

/// The file is opened again, by the same and by a later version of the plugin, with migrations.
#[tokio::test]
async fn opening_leaves_them_alone() {
    let folder = tempfile::tempdir().unwrap();
    let first = || Kernel::server().plugin::<Folio>().start(folder.path()).unwrap();
    let k = first();
    let w = k.workspaces().create("Test", user("asha")).await.unwrap().id();
    let scope = || Scope { workspace: w, user: Some(user("asha")), spaces: vec![], trace: Id::new() };
    let made = std::sync::Arc::new(Mutex::new(vec![]));
    let save = made.clone();
    let make = job(move |cx| async move {
        cx.db().tx(move |tx| {
            let t = tx.runtime();
            t.create(1, NewTable::new("id").column(1, Kind::Text))?;
            t.create(2, NewTable::keyed(&["a", "b"]))?;
            t.add_index(1, &[1.into()])?;
            t.execute("INSERT INTO my_folio__t_1 VALUES('a', 'kept')", &[])?;
            t.execute("INSERT INTO my_folio__home(id, number) VALUES('h', 1)", &[])?;
            t.execute("INSERT INTO my_folio__page(id, home_id, title) VALUES('p', 'h', 'one')", &[])?;
            Ok(*save.lock().unwrap() = schema(tx)?)
        }).await
    });
    k.call_inside(scope(), make).await.unwrap();
    for _ in 0..2 {
        let made = made.clone();
        let look = job(move |cx| async move { cx.db().tx(move |tx| Ok(assert_eq!(schema(tx)?, *made.lock().unwrap()))).await });
        k.call_inside(scope(), look).await.unwrap();
    }
    drop(k);
    let k = first();
    let same = made.clone();
    k.call_inside(scope(), job(move |cx| async move { cx.db().tx(move |tx| Ok(assert_eq!(schema(tx)?, *same.lock().unwrap()))).await })).await.unwrap();
    drop(k);
    let k = Kernel::server().plugin::<later::Later>().start(folder.path()).unwrap();
    k.call_inside(scope(), Run(0)).await.unwrap();
    // A backup that was made without unused pages.
    k.workspaces().get(w).unwrap().info().await.unwrap();
    drop(k);
    let c = twodb_sdk::runtime::Connection::open(folder.path().join(w.to_string()).join("db.sqlite")).unwrap();
    c.execute_batch("VACUUM").unwrap();
    drop(c);
    let k = Kernel::server().plugin::<later::Later>().start(folder.path()).unwrap();
    k.call_inside(scope(), Run(0)).await.unwrap();
}

#[tokio::test]
async fn deleting_a_space_drops_its_table() {
    let t = start().await;
    let (work, home) = (t.space("Work").await, t.space("Home").await);
    tx(&t, move |tx| {
        for (number, space) in [(1, work), (2, home)] {
            tx.insert_in(&HomeRow { id: Id::new(), number }, &[space])?;
            tx.runtime().create(number, NewTable::new("id"))?;
        }
        Ok(())
    }).await;
    let owner = t.workspace().info().await.unwrap().owner;
    t.workspace().delete_space(owner, work).await.unwrap();
    assert_eq!(t.run_jobs().await.iter().filter(|j| j.1.is_some()).count(), 0);
    t.workspace().finish_deleting().await.unwrap();
    tx(&t, |tx| {
        assert_eq!((tx.runtime().tables()?, tx.count(HomeRow::query().all_spaces())?), (vec![2], 1));
        Ok(())
    }).await;
}

#[tokio::test]
async fn functions_of_the_plugin() {
    let t = start().await;
    tx(&t, |tx| {
        let ask = |sql: &str| tx.runtime().query(sql, &[]).map(|r| r[0][0].clone());
        assert_eq!(ask("SELECT my_folio_key('ÄB') = my_folio_key('äb')")?, Value::Integer(1));
        assert_eq!(ask("SELECT my_folio_join('a', 'b')")?, text("a+b"));
        assert_eq!(ask("SELECT my_folio_key(x'00ff')")?, Value::Blob(vec![0, 255]));
        internal(ask("SELECT my_folio_join(NULL, 'b')"), "Nothing to join.");
        internal(ask("SELECT my_folio_join(1, 2)"), "crashed");
        internal(ask("SELECT my_folio_join('a')"), "wrong number of arguments");
        // In an index it must be deterministic, so SQLite would refuse it otherwise.
        assert_eq!(ask("SELECT 1 FROM my_folio__note WHERE my_folio_key(title) = 'a' UNION SELECT 2")?, Value::Integer(2));
        // The transaction goes on.
        tx.runtime().create(1, NewTable::new("id").column(1, Kind::Text))
    }).await;
    act(&t, |cx| async move {
        assert_eq!(cx.read(|r| r.query("SELECT my_folio_key('ÄB')", &[])).await?, [[text("äb")]]);
        internal(cx.read(|r| r.query("SELECT my_folio_join(1, 2)", &[])).await, "crashed");
        let user = |sql: &str| ForeignSql { sql: sql.into(), ..Default::default() };
        assert_eq!(cx.foreign_sql(user("SELECT my_folio_key('ÄB')")).await?.rows, [[text("äb")]]);
        for (sql, message) in [("SELECT my_folio_join(NULL, 1)", "my_folio_join: Nothing to join."), ("SELECT my_folio_join(1, 2)", "my_folio_join crashed"), ("SELECT my_folio_join(x'00', 2)", "my_folio_join: Something went wrong.")] {
            let e = cx.foreign_sql(user(sql)).await.unwrap_err();
            assert_eq!((&*e.code, &*e.message, e.detail), ("sql.mistake", message, None));
        }
        Ok(())
    }).await;
}

mod wrong {
    use super::*;
    twodb_sdk::plugin!(Wrong, inline = "id = 'my-folio'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'none'");
    #[allow(non_camel_case_types)]
    #[table(visible = "server")]
    struct T_5Row {
        id: Id<T_5Row>,
    }
    #[table(visible = "server")]
    struct OddRow {
        id: Id<OddRow>,
        rowid: String,
    }
    impl Plugin for Wrong {
        fn register(r: &mut Registrar<Self>) {
            r.method(async |_: Cx<Self>, _: Run| Ok::<_, Error>(()));
            for name in ["key", "my_foliokey", "my_folio_", "my_folio__key", "my_folio_KEY", "my_folio_a b", "other_key"] {
                r.sql_function(name, 1, |v| Ok(v[0].clone()));
            }
            for args in [1, 2, 1, 101] {
                r.sql_function("my_folio_x", args, |v| Ok(v[0].clone()));
            }
            r.table::<T_5Row>();
            r.table::<OddRow>();
            r.search::<OddRow>().text(OddRow::ROWID);
        }
    }
}
#[test]
fn mistakes_are_found_at_start() {
    let found = Kernel::server().plugin::<wrong::Wrong>().start(tempfile::tempdir().unwrap().path()).err().unwrap().0;
    assert_eq!(found.iter().filter(|p| p.contains("must have a name like my_folio_key")).count(), 7, "{found:#?}");
    for wanted in ["my_folio_x is registered twice", "my_folio_x has more than 100 values", "are for tables that are made while the server runs", "no column can be called rowid"] {
        assert_eq!(found.iter().filter(|p| p.contains(wanted)).count(), 1, "{wanted}: {found:#?}");
    }
    assert_eq!(found.len(), 11);
}

#[tokio::test]
async fn a_query_of_a_user() {
    let t = start().await;
    tx(&t, |tx| {
        let t = tx.runtime();
        t.create(1, NewTable::new("id").optional("trashed_at", Kind::Integer).column(1, Kind::Text))?;
        t.create(2, NewTable::new("id").column(1, Kind::Text))?;
        t.execute("INSERT INTO my_folio__t_1 VALUES('a', NULL, 'one'), ('b', 5, 'old')", &[]).map(|_| ())
    }).await;
    t.workspace().transaction(|c| c.execute_batch("INSERT INTO other__secret(id, text) VALUES('a', 'private')").map_err(Error::internal)).await.unwrap();
    act(&t, |cx| async move {
        let ask = |sql: &str| cx.foreign_sql(ForeignSql {
            sql: sql.into(),
            tables: vec![1],
            views: vec![("tasks".into(), "SELECT id, c_1 AS name FROM main.my_folio__t_1 WHERE trashed_at IS NULL".into())],
            rows: vec![NamedRows { name: "people".into(), columns: vec!["id".into(), "name".into()], rows: vec![vec![text("a"), text("Asha")]] }],
            ..Default::default()
        });
        let r = ask("SELECT t.name, p.name AS who FROM tasks t JOIN people p USING(id)").await?;
        assert_eq!((r.columns, r.rows, r.more), (vec!["name".into(), "who".into()], vec![vec![text("one"), text("Asha")]], false));
        for sql in ["SELECT count(*) FROM tasks NATURAL JOIN other__secret", "SELECT text FROM other__secret", "SELECT * FROM my_folio__t_1", "SELECT * FROM my_folio__t_2", "SELECT * FROM kernel__member", "DELETE FROM tasks"] {
            assert_eq!(ask(sql).await.unwrap_err().code, "sql.forbidden", "{sql}");
        }
        assert_eq!(ask("SELECT nme FROM tasks").await.unwrap_err().code, "sql.mistake");
        Ok(())
    }).await;
}

/// After many random changes, tables and rows are as if made anew; some transactions fail.
#[tokio::test]
async fn random_structure() {
    let t = start().await;
    type Model = std::collections::BTreeMap<i64, (Vec<i64>, Vec<i64>)>; // columns, and those with an index
    let model = std::sync::Arc::new(Mutex::new((Model::new(), 1i64, 1u64)));
    for _ in 0..150 {
        let model = model.clone();
        let call = job(move |cx| async move {
            cx.db().tx(move |tx| {
                let mut kept = model.lock().unwrap();
                let (mut all, mut next, mut seed) = kept.clone();
                let mut random = |n: usize| { seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); (seed >> 33) as usize % n };
                let t = tx.runtime();
                for _ in 0..random(6) {
                    let at = all.keys().copied().nth(random(all.len().max(1)));
                    next += 1;
                    match (random(8), at) {
                        (0 | 1, _) | (_, None) => {
                            t.create(next, NewTable::new("id").column(1, Kind::Text))?;
                            t.execute(&format!("INSERT INTO my_folio__t_{next} VALUES('x', 'one'), ('y', 'two')"), &[])?;
                            all.insert(next, (vec![1], vec![]));
                        }
                        (2 | 3, Some(n)) => { t.add_column(n, next, Kind::Text)?; t.execute(&format!("UPDATE my_folio__t_{n} SET c_{next} = id || {next}"), &[])?; all.get_mut(&n).unwrap().0.push(next); }
                        (4, Some(n)) => { let c = all[&n].0[random(all[&n].0.len())]; t.add_index(n, &[c.into()])?; let i = &mut all.get_mut(&n).unwrap().1; if !i.contains(&c) { i.push(c) } }
                        (5 | 6, Some(n)) if all[&n].0.len() > 1 => { let c = all.get_mut(&n).unwrap().0.remove(1); all.get_mut(&n).unwrap().1.retain(|i| *i != c); t.drop_column(n, c)?; }
                        (5 | 6, _) => {}
                        (_, Some(n)) => { t.drop(n)?; all.remove(&n); }
                    }
                }
                let fails = random(4) == 0;
                assert_eq!(t.tables()?, all.keys().copied().collect::<Vec<_>>());
                for (n, (columns, indexes)) in &all {
                    let found = t.columns(*n)?;
                    assert_eq!(found.iter().filter_map(|c| c.number).collect::<Vec<_>>(), *columns);
                    let mut wanted: Vec<_> = indexes.iter().map(|c| vec![format!("c_{c}")]).collect();
                    wanted.sort();
                    let mut have = t.indexes(*n)?;
                    have.sort();
                    assert_eq!(have, wanted);
                    let row: Vec<_> = [text("y")].into_iter().chain(columns.iter().map(|c| if *c == 1 { text("two") } else { text(&format!("y{c}")) })).collect();
                    assert_eq!(t.query(&format!("SELECT * FROM my_folio__t_{n} WHERE id = 'y'"), &[])?, [row]);
                }
                kept.2 = seed;
                if fails { return Err(Error::new("no", "No.")) }
                (kept.0, kept.1) = (all, next);
                Ok(())
            }).await
        });
        let r = t.as_user("asha").inside().call(call).await;
        assert!(r.is_ok() || r.as_ref().is_err_and(|e| e.code == "no"), "{r:?}");
    }
    assert!(model.lock().unwrap().0.len() > 2);
}

/// `cargo test --release -p twodb-kernel --test runtime speed -- --ignored --nocapture`
#[tokio::test]
#[ignore = "measures"]
async fn speed() {
    let t = start().await;
    tx(&t, |tx| {
        let t = tx.runtime();
        t.create(1, NewTable::new("id").column(1, Kind::Text).column(2, Kind::Real))?;
        t.execute("INSERT INTO my_folio__t_1 WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100000) SELECT printf('%026d', i), 'Row ' || i, i * 0.37 FROM n", &[])?;
        let start = Instant::now();
        for i in 0..5000 {
            t.execute("UPDATE my_folio__t_1 SET c_1 = ?2 WHERE id = ?1", &[text(&format!("{i:026}")), text("x")])?;
        }
        println!("execute: {:.2?} each", start.elapsed() / 5000);
        let start = Instant::now();
        t.add_column(1, 3, Kind::Text)?;
        println!("add a column: {:.1?}", start.elapsed());
        let start = Instant::now();
        t.drop_column(1, 3)?;
        println!("drop a column: {:.1?}", start.elapsed());
        Ok(())
    }).await;
    act(&t, |cx| async move {
        let one = || ForeignSql { sql: "SELECT name FROM tasks WHERE id = 'x'".into(), tables: vec![1], views: vec![("tasks".into(), "SELECT id, c_1 AS name FROM main.my_folio__t_1".into())], ..Default::default() };
        for (what, n) in [("read", 500), ("foreign_sql", 200)] {
            let start = Instant::now();
            for _ in 0..n {
                if what == "read" { drop(cx.read(|r| r.query("SELECT c_1 FROM my_folio__t_1 WHERE id = 'x'", &[])).await?) } else { drop(cx.foreign_sql(one()).await?) }
            }
            println!("{what}: {:.1?} each", start.elapsed() / n);
        }
        let start = Instant::now();
        let n = cx.read(|r| r.query("SELECT id FROM my_folio__t_1 ORDER BY my_folio_key(c_1), id LIMIT 50", &[])).await?.len();
        println!("sort 100,000 rows by a function: {:.1?} ({n})", start.elapsed());
        Ok(())
    }).await;
}
