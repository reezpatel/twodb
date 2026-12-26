//! Search in tables that only the server has.
use twodb_kernel::Kernel;
use twodb_sdk::{Scope, prelude::*};
use twodb_sdk_test::{TestKernel, user};

mod pages_api {
    use twodb_contract::prelude::*;
    contract!("pages", methods = [Do]);
    #[method("pages.do", public, spaces = "none")]
    pub struct Do(pub What);
    impl Returns for Do {
        type Output = Vec<String>;
        type Error = Error;
    }
    #[data]
    pub enum What {
        Page { home: String, id: String, parent: Option<String> },
        Text { page: String, home: String, id: String, title: String, text: String },
        Title { id: String, title: String },
        /// The text belongs to another page then.
        Move { id: String, page: String },
        DropText { id: String },
        DropPage { id: String },
        DropHome { id: String },
        Find { home: String, words: String },
        Sql { sql: String },
        Private { user: String, id: String, text: String },
        FindPrivate { words: String },
    }
}
use pages_api::*;

#[table(visible = "workspace")]
struct HomeRow {
    id: Id<HomeRow>,
}
#[table(visible = "parent(HomeRow, home_id)")]
struct PageRow {
    id: Id<PageRow>,
    home_id: Id<HomeRow>,
    #[index]
    parent_id: Option<Id<PageRow>>,
}
/// As in Folio.
#[table(visible = "parent(PageRow, page_id)")]
struct TextRow {
    #[index]
    home_id: String,
    id: Id<TextRow>,
    page_id: Id<PageRow>,
    title: String,
    text: String,
}
#[table(visible = "owner", owner = "user_id")]
struct PrivateRow {
    id: Id<PrivateRow>,
    user_id: UserId,
    text: String,
}

twodb_sdk::plugin!(Pages, inline = "id = 'pages'\nversion = '0.1.0'\ncapabilities = ['db', 'db.ddl']\nscope.spaces = 'none'");
impl Plugin for Pages {
    fn register(r: &mut Registrar<Self>) {
        tables(r);
        r.search::<TextRow>().text(TextRow::TITLE).text(TextRow::TEXT);
        r.search::<PrivateRow>().text(PrivateRow::TEXT);
        r.method(act);
    }
}
fn tables<P: Plugin<Contract = Contract> + twodb_sdk::Has<twodb_sdk::capability::Db>>(r: &mut Registrar<P>) {
    r.table::<HomeRow>();
    r.table::<PageRow>();
    r.table::<TextRow>();
    r.table::<PrivateRow>();
}
fn id<T>(name: &str) -> Id<T> {
    Id::derived("t", name)
}
async fn act(cx: Cx<Pages>, r: Do) -> Result<Vec<String>> {
    cx.db().tx(move |tx| {
        let titles = |rows: Vec<TextRow>| rows.into_iter().map(|t| t.title).collect();
        match r.0 {
            What::Page { home, id: page, parent } => {
                if tx.get::<HomeRow>(&id(&home))?.is_none() {
                    tx.insert(&HomeRow { id: id(&home) })?;
                }
                tx.insert(&PageRow { id: id(&page), home_id: id(&home), parent_id: parent.map(|p| id(&p)) })?;
            }
            What::Text { page, home, id: t, title, text } => tx.insert(&TextRow { home_id: home, id: id(&t), page_id: id(&page), title, text })?,
            What::Title { id: t, title } => drop(tx.edit(&id(&t), |t: &mut TextRow| t.title = title)?),
            What::Move { id: t, page } => drop(tx.edit(&id(&t), |t: &mut TextRow| t.page_id = id(&page))?),
            What::DropText { id: t } => tx.delete::<TextRow>(&id(&t))?,
            What::DropPage { id: p } => tx.delete::<PageRow>(&id(&p))?,
            What::DropHome { id: h } => tx.delete::<HomeRow>(&id(&h))?,
            What::Find { home, words } => return Ok(titles(tx.all(TextRow::query().search(words).filter(TextRow::HOME_ID.eq(home)).order(TextRow::TITLE.asc()))?)),
            What::Sql { sql } => drop(tx.runtime().execute(&sql, &[])?),
            What::Private { user, id: p, text } => tx.insert(&PrivateRow { id: id(&p), user_id: twodb_sdk_test::user(&user), text })?,
            What::FindPrivate { words } => return Ok(tx.all(PrivateRow::query().search(words))?.into_iter().map(|p| p.text).collect()),
        }
        Ok(vec![])
    }).await
}

async fn start() -> TestKernel {
    TestKernel::start(|k| k.plugin::<Pages>()).await
}
async fn run(t: &TestKernel, what: What) -> Vec<String> {
    t.as_user("asha").call(Do(what.clone())).await.unwrap_or_else(|e| panic!("{what:?}: {e:?}"))
}
fn s(text: &str) -> String {
    text.into()
}
async fn page(t: &TestKernel, home: &str, name: &str) {
    run(t, What::Page { home: s(home), id: s(name), parent: None }).await;
}
async fn text(t: &TestKernel, home: &str, page: &str, name: &str, words: &str) {
    run(t, What::Text { home: s(home), page: s(page), id: s(name), title: s(name), text: s(words) }).await;
}
async fn find(t: &TestKernel, home: &str, words: &str) -> String {
    run(t, What::Find { home: s(home), words: s(words) }).await.join(",")
}
/// As an owner of the server may do. It is not possible in a transaction, so it is done on a connection of its own.
async fn vacuum(t: &TestKernel) {
    let file = t.kernel().workspaces().folder().join(t.workspace().id().to_string()).join("db.sqlite");
    twodb_sdk::runtime::Connection::open(file).unwrap().execute_batch("VACUUM").unwrap();
}
/// Rows of the index, also those that lead nowhere.
async fn words(t: &TestKernel, word: &str) -> i64 {
    let sql = format!("SELECT count(*) FROM _kernel__search_pages__text('{word}')");
    t.workspace().transaction(move |c| c.query_row(&sql, [], |r| r.get(0)).map_err(Error::internal)).await.unwrap()
}

#[tokio::test]
async fn words_follow_their_rows() {
    let t = start().await;
    for (home, name) in [("work", "w1"), ("work", "w2"), ("private", "p1")] {
        page(&t, home, name).await;
    }
    text(&t, "work", "w1", "Plan", "a walrus and an otter").await;
    text(&t, "work", "w1", "Row", "one walrus").await;
    text(&t, "work", "w2", "Other", "only a Walrüs").await;
    text(&t, "private", "p1", "Diary", "my walrus").await;
    assert_eq!(find(&t, "work", "walrus").await, "Other,Plan,Row");
    assert_eq!(find(&t, "private", "walrus").await, "Diary", "not from another space");
    assert_eq!(find(&t, "work", "plan otter").await, "Plan", "words in different columns");
    assert_eq!((find(&t, "work", "wal*").await, find(&t, "work", "\"an otter\"").await), (s("Other,Plan,Row"), s("Plan")));
    run(&t, What::Title { id: s("Plan"), title: s("Zebra") }).await;
    assert_eq!((find(&t, "work", "plan").await, find(&t, "work", "zebra walrus").await), (s(""), s("Zebra")));
    run(&t, What::Move { id: s("Row"), page: s("w2") }).await;
    run(&t, What::DropText { id: s("Other") }).await;
    assert_eq!(find(&t, "work", "walrus").await, "Row,Zebra");
    // With the page, over one and over two steps.
    run(&t, What::DropPage { id: s("w2") }).await;
    assert_eq!((find(&t, "work", "walrus").await, words(&t, "walrus").await), (s("Zebra"), 2));
    run(&t, What::DropHome { id: s("work") }).await;
    assert_eq!((find(&t, "work", "walrus").await, words(&t, "walrus").await), (s(""), 1));
    // The number of a row may be used again.
    page(&t, "work", "w1").await;
    text(&t, "work", "w1", "New", "a badger").await;
    assert_eq!((find(&t, "work", "walrus").await, find(&t, "work", "badger").await), (s(""), s("New")));
}

#[tokio::test]
async fn only_own_rows() {
    let t = start().await;
    for (who, words) in [("asha", "asha has a walrus"), ("ben", "ben has a walrus")] {
        run(&t, What::Private { user: s("asha"), id: s(who), text: s(words) }).await;
        if who == "ben" {
            let owner = user("ben");
            run(&t, What::Sql { sql: format!("UPDATE pages__private SET user_id = '{owner}' WHERE text = '{words}'") }).await;
        }
    }
    assert_eq!(run(&t, What::FindPrivate { words: s("walrus") }).await, ["asha has a walrus"]);
    assert_eq!(t.as_user("ben").call(Do(What::FindPrivate { words: s("walrus") })).await.unwrap(), ["ben has a walrus"]);
}

/// After many random changes, also with SQL of the plugin and after VACUUM, each word finds exactly the rows that have it.
#[tokio::test]
async fn random_changes() {
    const WORDS: [&str; 5] = ["ape", "bee", "cat", "dog", "eel"];
    let mut state: u64 = std::env::var("SEED").map_or(1, |s| s.parse::<u64>().unwrap()).wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut random = move |n: usize| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state >> 20) as usize % n
    };
    let t = start().await;
    let mut hits = 0;
    for step in 0..500 {
        let (p, i, w) = (random(5), random(15), format!("{} {}", WORDS[random(5)], WORDS[random(5)]));
        let (home, page, name) = (format!("h{}", p % 2), format!("p{p}"), format!("t{i}"));
        let what = match random(10) {
            0 | 1 => What::Page { home, id: page, parent: None },
            2..5 => What::Text { page, home, id: name, title: w.clone(), text: w },
            5 => What::Title { id: name, title: w },
            6 => What::DropText { id: name },
            7 if random(3) == 0 => What::DropPage { id: page },
            7 if random(5) == 0 => What::DropHome { id: home },
            8 => What::Sql { sql: format!("INSERT OR REPLACE INTO pages__text(id, home_id, page_id, title, text) SELECT id, home_id, page_id, '{w}', text FROM pages__text ORDER BY id LIMIT 2") },
            _ => What::Sql { sql: format!("UPDATE pages__text SET text = '{w}' WHERE title LIKE '{}%'", WORDS[random(5)]) },
        };
        let r = t.as_user("asha").call(Do(what.clone())).await;
        assert!(r.is_ok() || ["not_found", "already_exists", "forbidden"].contains(&&*r.as_ref().unwrap_err().code), "{what:?}: {r:?}");
        if step % 100 == 50 {
            vacuum(&t).await;
        }
        if step % 5 == 0 {
            for word in WORDS {
                let wanted = format!("SELECT count(*) FROM pages__text WHERE instr(title || ' ' || text, '{word}')");
                let wanted: i64 = t.workspace().transaction(move |c| c.query_row(&wanted, [], |r| r.get(0)).map_err(Error::internal)).await.unwrap();
                let found = find(&t, "h0", word).await.split(',').filter(|s| !s.is_empty()).count() + find(&t, "h1", word).await.split(',').filter(|s| !s.is_empty()).count();
                assert_eq!((found as i64, words(&t, word).await), (wanted, wanted), "step {step}: {word}");
                hits += found;
            }
        }
    }
    assert!(hits > 300, "{hits}");
}

/// The same without a search.
mod without {
    use super::*;
    twodb_sdk::plugin!(Without, inline = "id = 'pages'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'none'");
    impl Plugin for Without {
        fn register(r: &mut Registrar<Self>) {
            tables(r);
            r.method(async |_: Cx<Self>, _: Do| Ok::<_, Error>(vec![]));
        }
    }
}

#[tokio::test]
async fn rows_from_before_and_after_a_vacuum() {
    let folder = tempfile::tempdir().unwrap();
    let k = Kernel::server().plugin::<without::Without>().start(folder.path()).unwrap();
    let w = k.workspaces().create("Test", user("asha")).await.unwrap().id();
    let sql = async |k: &Kernel, sql: &'static str| k.workspaces().get(w).unwrap().transaction(move |c| c.execute_batch(sql).map_err(Error::internal)).await.unwrap();
    // With gaps in the numbers of the rows.
    sql(&k, "INSERT INTO pages__home VALUES('h'); INSERT INTO pages__page(id, home_id) VALUES(printf('%026d', 0), 'h');
             WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 50)
               INSERT INTO pages__text(home_id, id, page_id, title, text) SELECT 'h', printf('%026d', 50 - i), printf('%026d', 0), 'word' || i, 'all' FROM n;
             DELETE FROM pages__text WHERE title LIKE '%3'").await;
    drop(k);
    let with = || Kernel::server().plugin::<Pages>().start(folder.path()).unwrap();
    let find = async |k: &Kernel, words: &str| {
        let scope = Scope { workspace: w, user: Some(user("asha")), spaces: vec![], trace: Id::new() };
        k.call_inside(scope, Do(What::Find { home: s("h"), words: s(words) })).await.unwrap()
    };
    let k = with();
    assert_eq!((find(&k, "word17").await, find(&k, "all").await.len()), (vec![s("word17")], 45));
    // It is not made again each time.
    sql(&k, "DELETE FROM _kernel__search_pages__text WHERE rowid = 17").await;
    drop(k);
    let c = twodb_sdk::runtime::Connection::open(folder.path().join(w.to_string()).join("db.sqlite")).unwrap();
    c.execute_batch("VACUUM").unwrap();
    drop(c);
    let k = with();
    assert_eq!((find(&k, "word17").await.len(), find(&k, "all").await.len()), (0, 44));
    for i in [1, 2, 12, 24, 47, 50] {
        assert_eq!(find(&k, &format!("word{i}")).await, [format!("word{i}")], "the numbers are the same after a VACUUM");
    }
}
