//! Full text search over two tables, by methods and by apps that were offline.
use std::time::Instant;
use twodb_kernel::Kernel;
use twodb_sdk::{Method, Scope, prelude::*};
use twodb_sdk_test::{TestKernel, user};

mod post_api {
    use twodb_contract::prelude::*;
    contract!("post", methods = [Find, Change], tables = [LetterRow, BodyRow, ChatRow, ChatMemberRow, NoteRow, TagRow, PlainRow, OtherRow, GuestRow, SecretRow, MarkRow, HintRow]);

    #[data]
    #[derive(Default)]
    pub struct Person {
        pub name: String,
        pub address: String,
    }
    #[table(sync, visible = "owner", owner = "owner_id", index = "owner_id, at", index = "owner_id, starred, at")]
    pub struct LetterRow {
        pub id: Id<LetterRow>,
        pub owner_id: UserId,
        pub subject: String,
        pub people: Json<Vec<Person>>,
        pub note: Option<String>,
        pub at: i64,
        pub starred: bool,
    }
    #[table(sync, visible = "owner", owner = "owner_id")]
    pub struct BodyRow {
        pub id: Id<LetterRow>,
        pub owner_id: UserId,
        pub text: String,
    }
    #[table(sync, visible = "members(ChatMemberRow, chat_id)")]
    pub struct ChatRow {
        pub id: Id<ChatRow>,
        pub title: String,
    }
    #[table(sync, visible = "members(ChatMemberRow, chat_id)", owner = "user_id")]
    pub struct ChatMemberRow {
        #[id]
        pub chat_id: Id<ChatRow>,
        #[id]
        pub user_id: UserId,
    }
    #[table(sync, spaces, visible = "workspace")]
    pub struct NoteRow {
        pub id: Id<NoteRow>,
        pub title: String,
    }
    /// The only id is the one of the parent.
    #[table(sync, visible = "parent(NoteRow, note_id)")]
    pub struct TagRow {
        #[id]
        pub note_id: Id<NoteRow>,
        pub words: String,
    }
    /// Like a letter, but without a search.
    #[table(sync, visible = "owner", owner = "owner_id")]
    pub struct PlainRow {
        pub id: Id<PlainRow>,
        pub owner_id: UserId,
        pub subject: String,
        pub at: i64,
    }
    /// Everybody sees it, and it has the id of a letter.
    #[table(sync, visible = "workspace")]
    pub struct OtherRow {
        pub id: Id<LetterRow>,
        pub text: String,
    }

    /// Not the same people as in `ChatMemberRow`.
    #[table(sync, visible = "members(GuestRow, chat_id)", owner = "user_id")]
    pub struct GuestRow {
        #[id]
        pub chat_id: Id<ChatRow>,
        #[id]
        pub user_id: UserId,
    }
    #[table(sync, visible = "members(GuestRow, chat_id)")]
    pub struct SecretRow {
        pub id: Id<ChatRow>,
        pub text: String,
    }

    /// Both have the id of a letter, but parents that different people see.
    #[table(sync, visible = "parent(LetterRow, id)")]
    pub struct MarkRow {
        pub id: Id<LetterRow>,
        pub text: String,
    }
    #[table(sync, visible = "parent(OtherRow, id)")]
    pub struct HintRow {
        pub id: Id<LetterRow>,
        pub text: String,
    }

    #[method("post.find", public, spaces = "none")]
    pub struct Find {
        pub text: String,
        pub starred: bool,
        pub count: u32,
        pub skip: u32,
    }
    impl Returns for Find {
        type Output = Vec<String>;
        type Error = Error;
    }
    #[method("post.change", public, spaces = "none")]
    pub struct Change(pub What);
    impl Returns for Change {
        type Output = Vec<String>;
        type Error = Error;
    }
    #[data]
    pub enum What {
        Letter { letter: LetterRow, text: String },
        Subject { id: Id<LetterRow>, subject: String },
        Text { id: Id<LetterRow>, text: String },
        DropText { id: Id<LetterRow> },
        Drop { id: Id<LetterRow> },
        GiveAway { id: Id<LetterRow>, to: UserId },
        /// Fails at the end.
        Undone { letter: LetterRow },
        Chats { text: String },
        Notes { text: String },
        Without { text: String },
    }
}
use post_api::*;

twodb_sdk::plugin!(Post, inline = "id = 'post'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'multi'");
impl Plugin for Post {
    fn register(r: &mut Registrar<Self>) {
        r.method(find);
        r.method(change);
        r.search::<LetterRow>().text(LetterRow::SUBJECT).text(LetterRow::PEOPLE).text(LetterRow::NOTE).text(BodyRow::TEXT);
        r.search::<ChatRow>().text(ChatRow::TITLE);
        r.search::<NoteRow>().text(NoteRow::TITLE).text(TagRow::WORDS);
    }
}
fn found(text: &str) -> twodb_contract::Query<LetterRow> {
    LetterRow::query().search(text).order(LetterRow::AT.desc())
}
async fn find(cx: Cx<Post>, f: Find) -> Result<Vec<String>> {
    let mut q = found(&f.text).limit(f.count).skip(f.skip);
    if f.starred {
        q = q.filter(LetterRow::STARRED.eq(true));
    }
    Ok(cx.db().all(q).await?.into_iter().map(|l| l.subject).collect())
}
async fn change(cx: Cx<Post>, c: post_api::Change) -> Result<Vec<String>> {
    let system = cx.db().unfiltered("test");
    match c.0 {
        What::Letter { letter, text } => {
            let body = BodyRow { id: letter.id, owner_id: letter.owner_id, text };
            cx.db().tx(move |tx| tx.insert(&letter).and_then(|_| tx.insert(&body))).await?;
        }
        What::Subject { id, subject } => drop(cx.db().edit(id, |l: &mut LetterRow| l.subject = subject).await?),
        What::Text { id, text } => drop(cx.db().edit(id, |b: &mut BodyRow| b.text = text).await?),
        What::DropText { id } => cx.db().delete::<BodyRow>(id).await?,
        What::Drop { id } => cx.db().delete::<LetterRow>(id).await?,
        What::GiveAway { id, to } => drop(system.edit(id, move |l: &mut LetterRow| l.owner_id = to).await?),
        What::Undone { letter } => cx.db().tx(move |tx| {
            tx.insert(&letter)?;
            assert_eq!(tx.count(found("undone"))?, 1, "seen in its own transaction");
            Err::<(), _>(Error::new("no", "No."))
        }).await?,
        What::Chats { text } => return Ok(cx.db().all(ChatRow::query().search(text)).await?.into_iter().map(|c| c.title).collect()),
        What::Notes { text } => return Ok(cx.db().all(NoteRow::query().search(text)).await?.into_iter().map(|c| c.title).collect()),
        What::Without { text } => return Ok(cx.db().all(PlainRow::query().search(text)).await?.into_iter().map(|c| c.subject).collect()),
    }
    Ok(vec![])
}

async fn start() -> TestKernel {
    TestKernel::start(|k| k.plugin::<Post>()).await
}
fn letter(who: &str, subject: &str, at: i64) -> LetterRow {
    LetterRow { id: Id::new(), owner_id: user(who), subject: subject.into(), people: Json(vec![]), note: None, at, starred: false }
}
async fn act(t: &TestKernel, who: &str, what: What) -> Result<Vec<String>> {
    t.as_user(who).call(post_api::Change(what)).await
}
async fn add(t: &TestKernel, who: &str, l: LetterRow, text: &str) -> Id<LetterRow> {
    let id = l.id;
    act(t, who, What::Letter { letter: l, text: text.into() }).await.unwrap();
    id
}
/// The subjects, newest first.
async fn search(t: &TestKernel, who: &str, text: &str) -> String {
    t.as_user(who).call(Find { text: text.into(), starred: false, count: 50, skip: 0 }).await.unwrap_or_else(|e| panic!("{text}: {e:?}")).join(",")
}

#[tokio::test]
async fn words_prefixes_and_phrases() {
    let t = start().await;
    let people = Json(vec![Person { name: "Zoë Müller".into(), address: "zoe@example.com".into() }]);
    add(&t, "asha", LetterRow { people, note: Some("urgent".into()), ..letter("asha", "one", 1) }, "The annual report is ready. Crème brûlée").await;
    add(&t, "asha", letter("asha", "two", 2), "A report, not annual, about हिन्दी").await;
    add(&t, "asha", letter("asha", "three", 3), "nothing here; asha_b wrote 100%").await;
    for (text, wanted) in [
        ("report", "two,one"), ("REPORT ready", "one"), ("annual report", "two,one"), ("\"annual report\"", "one"), ("“annual report”", "one"),
        ("\"annual rep\"*", "one"), ("rep*", "two,one"), ("rep", ""), ("*eport", ""), ("report nothing", ""), ("r*", ""), ("re*", "two,one"),
        ("creme brulee", "one"), ("CRÈME", "one"), ("cre\u{300}me", "one"), ("muller", "one"), ("zoe@example.com", "one"), ("urgent", "one"),
        ("one ready", "one"), // each word in another column
        ("three", "three"), ("हिन्दी", "two"), ("ह", ""), ("हि*", "two"), ("asha_b", "three"), ("100%", "three"),
        ("name", ""), ("address", ""), // these are not texts
        ("report & ready", "one"), ("NOT", "two"), ("a OR b", ""),
    ] {
        assert_eq!(search(&t, "asha", text).await, wanted, "{text}");
    }
    let many_words = "a ".repeat(900);
    let one_word = "a".repeat(5000);
    for odd in ["", " ", "\"", "\"\"\"", "*", "**", "()", "t0:report", "t0 : (", "report)", "-report", "^report", "a\0b", "NEAR(a b, 2)", "{t0 t1}:x", "'; DROP TABLE x", "\"a\"*\"b\"*", "🎉", "ि", "½", "\u{301}", &many_words, &one_word] {
        search(&t, "asha", odd).await; // must not fail
    }
    assert_eq!((search(&t, "asha", "").await, search(&t, "asha", "🎉").await), Default::default());
    assert!(act(&t, "asha", What::Without { text: "x".into() }).await.is_err(), "it has no search");
}

#[tokio::test]
async fn filters_and_pages() {
    let t = start().await;
    for n in [3, 1, 4, 2, 5] {
        add(&t, "asha", LetterRow { starred: n % 2 == 1, ..letter("asha", &format!("s{n}"), n) }, "word").await;
    }
    let page = async |starred, count, skip| t.as_user("asha").call(Find { text: "word".into(), starred, count, skip }).await;
    assert_eq!(page(false, 2, 0).await.unwrap(), ["s5", "s4"]);
    assert_eq!(page(false, 2, 2).await.unwrap(), ["s3", "s2"]);
    assert_eq!(page(true, 2, 1).await.unwrap(), ["s3", "s1"]);
}

#[tokio::test]
async fn it_follows_every_change() {
    let t = start().await;
    let id = add(&t, "asha", letter("asha", "first", 1), "apple").await;
    act(&t, "asha", What::Subject { id, subject: "second".into() }).await.unwrap();
    assert_eq!((search(&t, "asha", "first").await, search(&t, "asha", "second apple").await), ("".into(), "second".into()));
    act(&t, "asha", What::Text { id, text: "pear".into() }).await.unwrap();
    assert_eq!((search(&t, "asha", "apple").await, search(&t, "asha", "second pear").await), ("".into(), "second".into()));
    act(&t, "asha", What::DropText { id }).await.unwrap();
    assert_eq!((search(&t, "asha", "pear").await, search(&t, "asha", "second").await), ("".into(), "second".into()));
    act(&t, "asha", What::Drop { id }).await.unwrap();
    assert_eq!(search(&t, "asha", "second").await, "");
    assert_eq!(act(&t, "asha", What::Undone { letter: letter("asha", "undone", 1) }).await.unwrap_err().code, "no");
    assert_eq!(search(&t, "asha", "undone").await, "");
    // The next row takes the place of the deleted one, and must not have its words.
    add(&t, "asha", letter("asha", "new", 1), "plum").await;
    assert_eq!((search(&t, "asha", "pear").await, search(&t, "asha", "plum").await), ("".into(), "new".into()));
}

#[tokio::test]
async fn nobody_finds_the_rows_of_others() {
    let t = start().await;
    let id = add(&t, "asha", letter("asha", "private", 1), "secret").await;
    add(&t, "ben", letter("ben", "mine", 1), "secret").await;
    assert_eq!((search(&t, "asha", "secret").await, search(&t, "ben", "secret").await), ("private".into(), "mine".into()));
    assert_eq!(search(&t, "ben", "private").await, "");
    act(&t, "asha", What::GiveAway { id, to: user("ben") }).await.unwrap();
    assert_eq!((search(&t, "asha", "private").await, search(&t, "ben", "private").await), ("".into(), "private".into()));
    assert_eq!(search(&t, "ben", "secret").await, "mine", "the text still belongs to asha");

    // Somebody who knows the id makes a row of their own around the text of another one, or a text for the row of another one.
    let theirs = add(&t, "asha", letter("asha", "alone", 2), "x").await;
    act(&t, "asha", What::Drop { id: theirs }).await.unwrap();
    act(&t, "asha", What::Text { id: theirs, text: "guessme".into() }).await.unwrap();
    let mut ben = t.device::<Contract>("ben").await;
    ben.sync().await;
    ben.insert(&LetterRow { id: theirs, ..letter("ben", "trap", 3) }, &[]);
    ben.sync().await;
    assert_eq!((search(&t, "ben", "trap").await, search(&t, "ben", "guessme").await), ("trap".into(), "".into()));
}

#[tokio::test]
async fn it_follows_apps_that_were_offline() {
    let t = start().await;
    let (mut phone, mut other) = (t.device::<Contract>("asha").await, t.device::<Contract>("ben").await);
    phone.sync().await;
    other.sync().await;
    let l = letter("asha", "offline", 1);
    // The text comes first, and the letter much later.
    phone.insert(&BodyRow { id: l.id, owner_id: l.owner_id, text: "train".into() }, &[]);
    phone.sync().await;
    assert_eq!(search(&t, "asha", "train").await, "");
    phone.insert(&l, &[]);
    phone.sync().await;
    assert_eq!((search(&t, "asha", "train").await, search(&t, "ben", "train").await), ("offline".into(), "".into()));
    phone.run("UPDATE post__letter SET subject = 'changed', people = 'not json'; UPDATE post__body SET text = 'plane'");
    phone.sync().await;
    assert_eq!((search(&t, "asha", "train").await, search(&t, "asha", "offline").await), Default::default());
    assert_eq!(act(&t, "asha", What::Drop { id: l.id }).await.is_ok(), true);
    assert_eq!(search(&t, "asha", "plane").await, "");

    // A refused edit leaves nothing.
    other.insert(&letter("asha", "forged", 1), &[]);
    assert_eq!(other.sync().await.refused.len(), 1);
    assert_eq!((search(&t, "asha", "forged").await, search(&t, "ben", "forged").await), Default::default());

    phone.insert(&letter("asha", "again", 2), &[]);
    phone.sync().await;
    phone.run("DELETE FROM post__letter");
    phone.sync().await;
    assert_eq!(search(&t, "asha", "again").await, "");
}

#[tokio::test]
async fn members_and_children() {
    let t = start().await;
    let mut asha = t.device::<Contract>("asha").await;
    asha.sync().await;
    let chat = ChatRow { id: Id::new(), title: "lunch plans".into() };
    asha.insert(&chat, &[]);
    asha.insert(&ChatMemberRow { chat_id: chat.id, user_id: user("asha") }, &[]);
    let (work, note) = (t.space("work").await, NoteRow { id: Id::new(), title: "garden".into() });
    asha.sync().await;
    asha.insert(&note, &[work]);
    asha.insert(&TagRow { note_id: note.id, words: "flowers".into() }, &[]);
    assert!(asha.sync().await.refused.is_empty());
    let get = async |who: &str, what| act(&t, who, what).await.unwrap().join(",");
    assert_eq!(get("asha", What::Chats { text: "lunch".into() }).await, "lunch plans");
    assert_eq!(get("ben", What::Chats { text: "lunch".into() }).await, "");
    assert_eq!(get("ben", What::Notes { text: "garden flowers".into() }).await, "garden");
    asha.run("DELETE FROM post__tag");
    asha.sync().await;
    assert_eq!(get("ben", What::Notes { text: "flowers".into() }).await, "");
    asha.insert(&TagRow { note_id: note.id, words: "trees".into() }, &[]);
    asha.sync().await;
    assert_eq!(get("ben", What::Notes { text: "trees".into() }).await, "garden");
    asha.run("DELETE FROM post__note");
    asha.sync().await;
    let left = t.workspace().transaction(|c| c.query_row("SELECT count(*) FROM _kernel__search_post__note", [], |r| r.get::<_, i64>(0)).map_err(Error::internal));
    assert_eq!(left.await, Ok(0), "deleting the note deletes the child first, which must not leave anything");
}

mod wrong {
    use super::*;
    twodb_sdk::plugin!(Wrong, inline = "id = 'post'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'none'");
    impl Plugin for Wrong {
        fn register(r: &mut Registrar<Self>) {
            r.method(async |_: Cx<Self>, _: Find| Ok::<_, Error>(vec![]));
            r.method(async |_: Cx<Self>, _: post_api::Change| Ok::<_, Error>(vec![]));
            r.search::<LetterRow>().text(LetterRow::SUBJECT).text(LetterRow::SUBJECT).text(OtherRow::TEXT);
            r.search::<OtherRow>().text(OtherRow::TEXT).text(BodyRow::TEXT);
            r.search::<ChatRow>().text(ChatRow::TITLE).text(SecretRow::TEXT);
            r.search::<HintRow>().text(HintRow::TEXT).text(MarkRow::TEXT);
            r.search::<NoteRow>().text(NoteRow::TITLE);
            r.search::<NoteRow>();
        }
    }
}
#[test]
fn mistakes_are_found_at_start() {
    let found = Kernel::server().plugin::<wrong::Wrong>().start(tempfile::tempdir().unwrap().path()).err().unwrap().0;
    assert_eq!(found, [
        "the search of post__letter has post__letter.subject twice",
        "the search of post__letter uses post__other, which needs the same `visible`",
        "the search of post__other uses post__body, which needs the same `visible`",
        "the search of post__chat uses post__secret, which needs the same `visible`",
        "the search of post__hint uses post__mark, which needs the same `visible`",
        "the search of post__note has no columns",
        "post__note has two searches; use one with all columns",
    ]);
}

/// `cargo test --release -p twodb-kernel --test search large -- --ignored --nocapture`
#[tokio::test]
#[ignore = "measures"]
async fn large_mailbox() {
    let t = start().await;
    t.as_user("asha").call(Find { text: "x".into(), starred: false, count: 1, skip: 0 }).await.unwrap();
    let fill = format!(
        "CREATE TEMP TABLE w AS WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 200000) SELECT i, printf('%026d', i) id FROM n;
         CREATE TEMP TABLE few AS SELECT i FROM w LIMIT 150;
         INSERT INTO post__letter(id, owner_id, subject, at) SELECT id, CASE WHEN i % 10 THEN '{}' ELSE '{}' END, 'subject ' || i, i FROM w;
         INSERT INTO post__body(id, owner_id, text) SELECT l.id, l.owner_id, 'everywhere ' || (SELECT group_concat('w' || (abs(random()) % (1 + abs(random()) % 50000)), ' ') FROM few WHERE l.at >= 0) FROM post__letter l;",
        user("asha"), user("ben"));
    let start = Instant::now();
    t.workspace().transaction(move |c| c.execute_batch(&fill).map_err(Error::internal)).await.unwrap();
    println!("made in {:.1?}", start.elapsed());
    for text in ["everywhere", "everywhere w3", "w40000", "w4*", "w*", "\"everywhere w3\"", "subject 1234", "nowhere"] {
        for starred in [false, true] {
            let start = Instant::now();
            let n = t.as_user("asha").call(Find { text: text.into(), starred, count: 50, skip: 0 }).await.unwrap().len();
            println!("{text}, only starred {starred}: {n} in {:.1?}", start.elapsed());
        }
    }
}

/// The same plugin without a search.
mod without {
    use super::*;
    twodb_sdk::plugin!(Without, inline = "id = 'post'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'multi'");
    impl Plugin for Without {
        fn register(r: &mut Registrar<Self>) {
            r.method(async |_: Cx<Self>, _: Find| Ok::<_, Error>(vec![]));
            r.method(async |_: Cx<Self>, _: post_api::Change| Ok::<_, Error>(vec![]));
        }
    }
}

fn call<M: Method>(kernel: &Kernel, w: WorkspaceId, m: M) -> impl Future<Output = Result<M::Output, twodb_sdk::CallError<M::Error>>> {
    kernel.call_inside(Scope { workspace: w, user: Some(user("asha")), spaces: vec![], trace: Id::new() }, m)
}
#[tokio::test]
async fn rows_from_before_are_found_too() {
    let folder = tempfile::tempdir().unwrap();
    let with = || Kernel::server().plugin::<Post>().start(folder.path()).unwrap();
    let sql = async |k: &Kernel, w, sql: String| k.workspaces().get(w).unwrap().transaction(move |c| c.execute_batch(&sql).map_err(Error::internal)).await.unwrap();
    let count = async |k: &Kernel, w, text: &str| call(k, w, Find { text: text.into(), starred: false, count: 50, skip: 0 }).await.unwrap().len();
    let insert = |id: &str| format!("INSERT INTO post__letter(id, owner_id, subject) VALUES('{}', '{}', 'old {id}');", Id::<LetterRow>::derived("t", id), user("asha"));

    let k = Kernel::server().plugin::<without::Without>().start(folder.path()).unwrap();
    let w = k.workspaces().create("Test", user("asha")).await.unwrap().id();
    sql(&k, w, insert("a") + &insert("b")).await;
    drop(k);
    let k = with();
    assert_eq!((count(&k, w, "old").await, count(&k, w, "a").await), (2, 1));

    // It is not made again each time: what is missing in it stays missing.
    sql(&k, w, "DELETE FROM _kernel__search_post__letter WHERE rowid = 1".into()).await;
    drop(k);
    let k = with();
    assert_eq!(count(&k, w, "old").await, 1);

    // An older version of the server knows nothing of the search, drops the triggers and changes rows.
    let triggers = {
        let read = |c: &twodb_sdk::runtime::Connection| {
            let mut q = c.prepare("SELECT 'DROP TRIGGER ' || name || ';' FROM sqlite_schema WHERE type = 'trigger' AND name GLOB '_kernel_*'").map_err(Error::internal)?;
            q.query_map([], |r| r.get::<_, String>(0)).and_then(|r| r.collect::<Result<String, _>>()).map_err(Error::internal)
        };
        k.workspaces().get(w).unwrap().transaction(read).await.unwrap()
    };
    assert!(triggers.contains("_kernel__search_"));
    sql(&k, w, triggers + &insert("c") + "DELETE FROM post__letter WHERE subject = 'old b'").await;
    drop(k);
    let k = with();
    assert_eq!((count(&k, w, "old").await, count(&k, w, "b").await, count(&k, w, "c").await), (2, 0, 1));

    // Other columns.
    drop(k);
    let k = Kernel::server().plugin::<without::Without>().start(folder.path()).unwrap();
    sql(&k, w, insert("d")).await;
    let place = k.workspaces().get(w).unwrap();
    let left = place.transaction(|c| {
        c.query_row("SELECT count(*) FROM sqlite_schema WHERE name GLOB '*_search_*'", [], |r| r.get::<_, i64>(0)).map_err(Error::internal)
    });
    assert_eq!(left.await, Ok(0), "without the search, nothing of it is left");
    drop((k, place));
    assert_eq!(count(&with(), w, "old").await, 3);
}

/// After many random changes by methods and two apps, each word finds exactly the rows that have it.
#[tokio::test]
async fn random_changes() {
    const WORDS: [&str; 6] = ["ape", "bee", "cat", "dog", "eel", "fox"];
    let seed: u64 = std::env::var("SEED").map_or(1, |s| s.parse().unwrap());
    let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut random = move |n: usize| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state % n as u64) as usize
    };
    let t = start().await;
    let mut devices = [t.device::<Contract>("asha").await, t.device::<Contract>("ben").await];
    let (mut checked, mut hits) = (0, 0);
    for step in 0..600 {
        let (who, id) = (random(2), Id::<LetterRow>::derived("t", &random(12).to_string()));
        let name = ["asha", "ben"][who];
        let words = format!("{} {}", WORDS[random(6)], WORDS[random(6)]);
        let quiet = |r: Result<Vec<String>>| assert!(r.is_ok() || ["not_found", "already_exists"].contains(&&*r.unwrap_err().code));
        match random(12) {
            0 | 1 => devices[who].run(&format!("INSERT OR IGNORE INTO post__letter(id, owner_id, subject) VALUES('{id}', '{}', '{words}')", user(name))),
            2 | 3 => devices[who].run(&format!("INSERT OR IGNORE INTO post__body(id, owner_id, text) VALUES('{id}', '{}', '{words}')", user(name))),
            4 => devices[who].run(&format!("UPDATE post__letter SET note = '{words}' WHERE id = '{id}'")),
            5 => devices[who].run(&format!("UPDATE post__body SET text = '{words}' WHERE id = '{id}'")),
            6 => devices[who].run(&format!("DELETE FROM {} WHERE id = '{id}'", ["post__letter", "post__body"][random(2)])),
            7 => quiet(act(&t, name, What::Subject { id, subject: words }).await),
            8 => quiet(act(&t, name, [What::Drop { id }, What::DropText { id }][random(2)].clone()).await),
            9 => quiet(act(&t, name, What::GiveAway { id, to: user(["asha", "ben"][random(2)]) }).await),
            _ => drop(devices[who].sync().await),
        }
        if step % 10 != 0 {
            continue;
        }
        for (name, word) in ["asha", "ben"].into_iter().flat_map(|n| WORDS.map(|w| (n, w))) {
            let sql = format!(
                "SELECT count(*) FROM post__letter l LEFT JOIN post__body b ON b.id = l.id AND b.owner_id = l.owner_id WHERE l.owner_id = '{}'
                 AND instr(l.subject || ' ' || coalesce(l.note, '') || ' ' || coalesce(b.text, ''), '{word}')", user(name));
            let wanted: i64 = t.workspace().transaction(move |c| c.query_row(&sql, [], |r| r.get(0)).map_err(Error::internal)).await.unwrap();
            let found = t.as_user(name).call(Find { text: word.into(), starred: false, count: 50, skip: 0 }).await.unwrap().len();
            assert_eq!(found as i64, wanted, "seed {seed}, step {step}: {word} of {name}");
            (checked, hits) = (checked + 1, hits + found);
        }
    }
    // The search must not have disturbed the sync.
    for d in &mut devices {
        d.sync().await;
    }
    let rows = t.workspace().transaction(|c| {
        let mut q = c.prepare("SELECT owner_id || id || subject || coalesce(note, '') FROM post__letter UNION ALL SELECT owner_id || id || text FROM post__body ORDER BY 1").unwrap();
        Ok::<_, Error>(q.query_map([], |r| r.get::<_, String>(0)).unwrap().collect::<Result<Vec<_>, _>>().unwrap())
    });
    let on_devices = devices.iter().flat_map(|d| {
        let letters = d.all::<LetterRow>().into_iter().map(|l| format!("{}{}{}{}", l.owner_id, l.id, l.subject, l.note.unwrap_or_default()));
        letters.chain(d.all::<BodyRow>().into_iter().map(|b| format!("{}{}{}", b.owner_id, b.id, b.text)))
    });
    let mut on_devices: Vec<_> = on_devices.collect();
    on_devices.sort();
    assert_eq!(on_devices, rows.await.unwrap(), "seed {seed}");
    assert!(hits > checked / 2, "the test finds too little to say anything: {hits} of {checked}");
}

/// `cargo test --release -p twodb-kernel --test search speed -- --ignored --nocapture`
#[tokio::test]
#[ignore = "measures"]
async fn speed() {
    const ROWS: usize = 20_000;
    let with = TestKernel::start(|k| k.plugin::<Post>()).await;
    let without = TestKernel::start(|k| k.plugin::<without::Without>()).await;
    // The index is not empty while the other table syncs.
    for t in [&with, &without] {
        let mut d = t.device::<Contract>("asha").await;
        d.sync().await;
        d.run("BEGIN");
        for n in 0..ROWS {
            let l = letter("asha", &format!("letter {n}"), n as i64);
            d.insert(&BodyRow { id: l.id, owner_id: l.owner_id, text: format!("some words {} and {n}", "again and again ".repeat(40)) }, &[]);
            d.insert(&l, &[]);
        }
        d.run("COMMIT");
        let start = Instant::now();
        d.sync().await;
        println!("letters, search {}: {:.0?}", std::ptr::eq(t, &with), start.elapsed());
    }
    let mut times = [vec![], vec![]];
    for _ in 0..7 {
        for (i, t) in [&with, &without].into_iter().enumerate() {
            let mut d = t.device_with("ben", "0.1.0", &[PlainRow::info]).await;
            d.sync().await;
            d.run("BEGIN");
            for n in 0..ROWS {
                d.insert(&PlainRow { id: Id::new(), owner_id: user("ben"), subject: format!("plain {n}"), at: n as i64 }, &[]);
            }
            d.run("COMMIT");
            let start = Instant::now();
            d.sync().await;
            d.run("UPDATE post__plain SET at = at + 1 WHERE at < 5000");
            d.sync().await;
            for _ in 0..200 {
                d.run("UPDATE post__plain SET at = at + 1 WHERE id = (SELECT min(id) FROM post__plain)");
                d.sync().await;
            }
            d.run("DELETE FROM post__plain");
            d.sync().await;
            times[i].push(start.elapsed());
        }
    }
    times.iter_mut().for_each(|t| t.sort());
    println!("a table without search: {:.0?} next to one with search, {:.0?} without any (middle of 7; fastest {:.0?} and {:.0?})", times[0][3], times[1][3], times[0][0], times[1][0]);
}
