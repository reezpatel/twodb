//! Who sees and changes which rows. Each plugin function runs the closure a test gives it.
use std::{future::Future, pin::Pin, sync::Mutex};
use twodb_kernel::Kernel;
use twodb_sdk::prelude::*;
use twodb_sdk_test::{TestKernel, user};

mod notes_api {
    use twodb_contract::prelude::*;

    contract!("notes", methods = [Run, RunAnywhere], tables = [NoteRow, PairRow, DiaryRow, PageRow, ChatRow, ChatMemberRow, ChatLineRow]);

    #[method("notes.run", allow_system)]
    pub struct Run(pub u64);
    impl Returns for Run {
        type Output = ();
        type Error = Error;
    }
    /// The same, but it does not look at spaces.
    #[method("notes.run_anywhere", spaces = "none")]
    pub struct RunAnywhere(pub u64);
    impl Returns for RunAnywhere {
        type Output = ();
        type Error = Error;
    }

    #[table(sync, spaces, visible = "workspace", owner = "author")]
    pub struct NoteRow {
        pub id: Id<NoteRow>,
        pub author: UserId,
        #[index]
        pub title: String,
        #[merge(sum)]
        pub views: i64,
        pub color: Option<String>,
        pub tags: Json<Vec<String>>,
        pub done: bool,
    }
    #[table(sync, visible = "workspace")]
    pub struct PairRow {
        pub id: Id<PairRow>,
        pub name: String,
        pub alias: Option<String>,
        pub a: i64,
        pub b: i64,
        pub from_at: Option<i64>,
        pub until_at: Option<i64>,
    }
    /// Private, and in a space.
    #[table(sync, spaces, visible = "owner", owner = "user_id")]
    pub struct DiaryRow {
        pub id: Id<DiaryRow>,
        pub user_id: UserId,
        pub text: String,
    }
    #[table(sync, visible = "parent(DiaryRow, diary_id)")]
    pub struct PageRow {
        #[id]
        pub diary_id: Id<DiaryRow>,
        #[id]
        pub name: String,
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
    #[table(sync, visible = "members(ChatMemberRow, chat_id)")]
    pub struct ChatLineRow {
        pub id: Id<ChatLineRow>,
        pub chat_id: Id<ChatRow>,
        pub text: String,
    }
}
use notes_api::*;

/// Stays on the server.
#[table(spaces, visible = "server")]
struct ImportRow {
    id: Id<ImportRow>,
    size: f64,
    raw: Vec<u8>,
}
#[table(visible = "parent(ImportRow, import_id)")]
struct ImportPartRow {
    id: Id<ImportPartRow>,
    import_id: Id<ImportRow>,
}

twodb_sdk::plugin!(Notes, inline = "id = 'notes'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'multi'");

impl Plugin for Notes {
    fn register(r: &mut Registrar<Self>) {
        r.method(run);
        r.method(run_anywhere);
        r.table::<ImportRow>();
        r.table::<ImportPartRow>();
        r.check(|tx: &Tx<Notes>, c: &Change<NoteRow>| match (&c.old, &c.new) {
            (Some(old), _) if old.done => Err(Error::new("notes.done", "It is done.")),
            (Some(old), None) if old.author != tx.user()? => Err(Error::new("notes.not_yours", "Not yours.")),
            _ => Ok(()),
        });
    }
}

type Step = Box<dyn FnOnce(Cx<Notes>) -> Pin<Box<dyn Future<Output = ()> + Send>> + Send>;
static STEPS: Mutex<Vec<Option<Step>>> = Mutex::new(vec![]);

async fn step(cx: Cx<Notes>, n: u64) -> Result<()> {
    let step = STEPS.lock().unwrap()[n as usize].take().unwrap();
    step(cx).await;
    Ok(())
}
async fn run(cx: Cx<Notes>, r: Run) -> Result<()> {
    step(cx, r.0).await
}
async fn run_anywhere(cx: Cx<Notes>, r: RunAnywhere) -> Result<()> {
    step(cx, r.0).await
}

fn add<F: Future<Output = ()> + Send + 'static>(f: impl FnOnce(Cx<Notes>) -> F + Send + 'static) -> u64 {
    let mut steps = STEPS.lock().unwrap();
    steps.push(Some(Box::new(move |cx| Box::pin(f(cx)))));
    steps.len() as u64 - 1
}
async fn start() -> TestKernel {
    TestKernel::start(|k| k.plugin::<Notes>()).await
}
/// Runs `f` inside the plugin. Spaces are given as "work home".
async fn within<F: Future<Output = ()> + Send + 'static>(t: &TestKernel, who: &str, spaces: &str, f: impl FnOnce(Cx<Notes>) -> F + Send + 'static) {
    let caller = spaces.split_whitespace().fold(t.as_user(who).inside(), |c, s| c.in_space(s));
    if spaces.is_empty() { caller.call(RunAnywhere(add(f))).await } else { caller.call(Run(add(f))).await }.unwrap()
}
#[track_caller]
fn refused<T: std::fmt::Debug>(r: Result<T>, code: &str) {
    assert_eq!(r.unwrap_err().code, code);
}
fn note(title: &str) -> NoteRow {
    NoteRow { id: Id::new(), author: user("asha"), title: title.into(), views: 1, color: None, tags: Json(vec![]), done: false }
}
fn diary(who: &str) -> DiaryRow {
    DiaryRow { id: Id::new(), user_id: user(who), text: "secret".into() }
}
fn titles(rows: Vec<NoteRow>) -> String {
    rows.into_iter().map(|n| n.title).collect::<Vec<_>>().join(" ")
}

#[tokio::test]
async fn rows_come_back_as_they_were() {
    let t = start().await;
    within(&t, "asha", "work", |cx| async move {
        let db = cx.db();
        let n = NoteRow { views: -5, color: Some("rød".into()), tags: Json(vec!["a".into(), "'\"".into()]), done: false, ..note("x'; DROP") };
        db.insert(&n).await.unwrap();
        assert_eq!(db.get(n.id).await, Ok(Some(n.clone())));
        refused(db.insert(&n).await, "already_exists");
        let changed = db.edit(n.id, |n: &mut NoteRow| (n.color, n.done) = (None, true)).await.unwrap();
        assert_eq!(db.get(n.id).await, Ok(Some(changed.clone())));
        assert_eq!((changed.color, changed.done, changed.views), (None, true, -5));

        let db = db.unfiltered("test");
        let import = ImportRow { id: Id::new(), size: 0.1, raw: vec![0, 255] };
        let space = cx.scope().spaces[0];
        let part = ImportPartRow { id: Id::new(), import_id: import.id };
        let (i, p) = (import.clone(), part.clone());
        db.tx(move |tx| tx.insert_in(&i, &[space]).and_then(|_| tx.insert(&p))).await.unwrap();
        assert_eq!(db.get(import.id).await, Ok(Some(import.clone())));
        db.delete::<ImportRow>(import.id).await.unwrap();
        assert_eq!(db.get::<ImportPartRow>(part.id).await, Ok(None), "parts go with their parent");
    })
    .await;
}

#[tokio::test]
async fn queries() {
    let t = start().await;
    within(&t, "asha", "work", |cx| async move {
        let db = cx.db();
        for (title, views, color) in [("b", 1, None), ("a", 2, Some("red")), ("c", 2, Some("blue")), ("d", 9, None)] {
            db.insert(&NoteRow { views, color: color.map(String::from), ..note(title) }).await.unwrap();
        }
        let q = NoteRow::query;
        let get = async |q| titles(db.all(q).await.unwrap());
        assert_eq!(get(q().order(NoteRow::TITLE.asc())).await, "a b c d");
        assert_eq!(get(q()).await, "b a c d", "in the order they were made");
        assert_eq!(get(q().order(NoteRow::VIEWS.desc()).order(NoteRow::TITLE.desc())).await, "d c a b");
        assert_eq!(get(q().filter(NoteRow::VIEWS.gt(1)).filter(NoteRow::VIEWS.lt(9))).await, "a c");
        assert_eq!(get(q().filter(NoteRow::VIEWS.ge(2).and(NoteRow::VIEWS.le(2)))).await, "a c");
        // `or` must not get around the other conditions.
        assert_eq!(get(q().filter(NoteRow::TITLE.eq("b").or(NoteRow::TITLE.eq("d"))).filter(NoteRow::VIEWS.eq(9))).await, "d");
        assert_eq!(get(q().filter(NoteRow::COLOR.eq(None))).await, "b d");
        assert_eq!(get(q().filter(NoteRow::COLOR.ne(Some("red".to_string())))).await, "b c d");
        assert_eq!(get(q().filter(NoteRow::TITLE.is_in(["a".to_string(), "d".into()]))).await, "a d");
        assert_eq!(get(q().filter(NoteRow::TITLE.is_in([]))).await, "");
        // More than SQLite takes one by one.
        let many = |also: &str| (0..40_000).map(|n| format!("x{n}\"'")).chain([also.to_string()]).collect::<Vec<_>>();
        assert_eq!(get(q().filter(NoteRow::TITLE.is_in(many("d"))).filter(NoteRow::TITLE.is_in(many("d")))).await, "d");
        assert_eq!(get(q().filter(NoteRow::TITLE.is_in(many("nothing")))).await, "");
        assert_eq!(get(q().filter(NoteRow::VIEWS.is_in(1000..3000))).await, "");
        let all = cx.db().all(q()).await.unwrap();
        assert_eq!(cx.db().all(q().filter(NoteRow::VIEWS.is_in(-1000..3000))).await.unwrap(), all);
        let caller = cx.caller().clone();
        assert!(cx.db().tx(move |tx| Ok::<_, Error>(*tx.caller() == caller)).await.unwrap());
        assert_eq!(get(q().order(NoteRow::TITLE.asc()).limit(2).skip(1)).await, "b c");
        assert_eq!(get(q().order(NoteRow::TITLE.asc()).skip(3)).await, "d");
        assert_eq!(db.count(q().filter(NoteRow::VIEWS.eq(2)).limit(1)).await, Ok(2));
        assert_eq!(db.first(q().order(NoteRow::TITLE.desc())).await.unwrap().unwrap().title, "d");
    })
    .await;
}

#[tokio::test]
async fn comparing_columns_and_starts() {
    let t = start().await;
    within(&t, "asha", "work", |cx| async move {
        let db = cx.db();
        for (name, alias, a, b, from_at, until_at) in [
            ("Anna", None, 1, 2, None, None),
            ("anton", Some("x%y"), 2, 2, Some(1), None),
            ("a%b", Some("xay"), 3, 2, Some(1), Some(5)),
            ("a_b", Some(""), -1, -2, Some(5), Some(5)),
            ("Ärger", None, 0, 0, None, Some(0)),
        ] {
            db.insert(&PairRow { id: Id::new(), name: name.into(), alias: alias.map(String::from), a, b, from_at, until_at }).await.unwrap();
        }
        let q = |f| PairRow::query().filter(f);
        let get = async |f| db.all(q(f)).await.unwrap().into_iter().map(|p| p.name).collect::<Vec<_>>().join(" ");
        let (a, b, from, until, name, alias) = (PairRow::A, PairRow::B, PairRow::FROM_AT, PairRow::UNTIL_AT, PairRow::NAME, PairRow::ALIAS);
        assert_eq!(get(a.gt_column(b)).await, "a%b a_b");
        assert_eq!(get(a.ge_column(b)).await, "anton a%b a_b Ärger");
        assert_eq!(get(a.lt_column(b)).await, "Anna");
        assert_eq!(get(a.le_column(b)).await, "Anna anton Ärger");
        assert_eq!(get(from.eq_column(until)).await, "Anna a_b", "both without a value are the same");
        assert_eq!(get(from.ne_column(until)).await, "anton a%b Ärger");
        assert_eq!(get(from.lt_column(until)).await, "a%b", "no value is neither more nor less");
        assert_eq!(get(from.is_null()).await, "Anna Ärger");
        assert_eq!(get(from.is_not_null().and(until.is_null())).await, "anton");
        assert_eq!(get(alias.is_null().or(a.gt_column(b)).and(b.eq(2))).await, "Anna a%b");
        assert_eq!(get(name.starts_with("an")).await, "Anna anton");
        assert_eq!(get(name.starts_with("a%")).await, "a%b");
        assert_eq!(get(name.starts_with("a_")).await, "a_b");
        assert_eq!(get(name.starts_with("Är")).await, "Ärger");
        assert_eq!(get(name.starts_with("nna")).await, "");
        assert_eq!(get(name.starts_with("anna and more")).await, "");
        assert_eq!(get(name.starts_with(&"a".repeat(100_000))).await, "");
        assert_eq!(db.count(q(name.starts_with(""))).await, Ok(5));
        assert_eq!(get(alias.starts_with("x%")).await, "anton");
        assert_eq!(get(alias.starts_with("")).await, "anton a%b a_b", "without a value it starts with nothing");
    })
    .await;
}

#[tokio::test]
async fn members() {
    let t = start().await;
    within(&t, "asha", "", |cx| async move {
        let all: Vec<_> = cx.members().await.unwrap().into_iter().map(|m| (m.user, m.name)).collect();
        assert_eq!(all, [(user("the owner"), "the owner".to_string()), (user("asha"), "asha".into())]);
        cx.db().tx(|tx| {
            assert_eq!((tx.is_member(user("asha"))?, tx.is_member(user("ben"))?), (true, false));
            assert_eq!(tx.members()?.len(), 2);
            Ok::<_, Error>(())
        }).await.unwrap();
    }).await;
    within(&t, "ben", "", |cx| async move { assert_eq!(cx.members().await.unwrap().len(), 3) }).await;
    t.workspace().remove_member(user("ben"), user("ben")).await.unwrap();
    within(&t, "asha", "", |cx| async move {
        assert_eq!(cx.members().await.unwrap().len(), 2);
        assert!(!cx.db().tx(|tx| tx.is_member(user("ben"))).await.unwrap());
    }).await;
    // As a job or schedule does it, and with a user whose name the server does not know.
    t.workspace().add_member(user("asha"), user("data::members without a known name")).await.unwrap();
    let ask = add(|cx| async move { assert_eq!(cx.members().await.unwrap().last().unwrap().name, "") });
    t.as_system().in_space("work").call(Run(ask)).await.unwrap();
}

#[tokio::test]
async fn private_rows_stay_private() {
    let t = start().await;
    let mine = diary("asha");
    let page = PageRow { diary_id: mine.id, name: "p1".into(), text: "secret".into() };
    let (d, p) = (mine.clone(), page.clone());
    within(&t, "asha", "work", move |cx| async move {
        cx.db().insert(&d).await.unwrap();
        cx.db().insert(&p).await.unwrap();
        refused(cx.db().insert(&diary("ben")).await, "forbidden"); // in the name of someone else
        refused(cx.db().edit(d.id, |d: &mut DiaryRow| d.user_id = user("ben")).await, "forbidden"); // given away
        assert_eq!(cx.db().all(PageRow::query()).await.unwrap(), [p]);
    })
    .await;
    let (d, p) = (mine.clone(), page.clone());
    within(&t, "ben", "work", move |cx| async move {
        let db = cx.db();
        assert_eq!(db.get::<DiaryRow>(d.id).await, Ok(None));
        assert_eq!(db.all(DiaryRow::query()).await, Ok(vec![]));
        assert_eq!(db.all(DiaryRow::query().filter(DiaryRow::TEXT.eq("a").or(DiaryRow::TEXT.ne("a")))).await, Ok(vec![]));
        assert_eq!(db.count(DiaryRow::query().all_spaces()).await, Ok(0));
        assert_eq!(db.count(PageRow::query()).await, Ok(0));
        // The same answer as for something that does not exist.
        for id in [d.id, Id::new()] {
            refused(db.edit(id, |d: &mut DiaryRow| d.text.clear()).await, "not_found");
            refused(db.delete::<DiaryRow>(id).await, "not_found");
            refused(db.tx(move |tx| tx.spaces_of::<DiaryRow>(&id)).await, "not_found");
        }
        refused(db.delete::<PageRow>((d.id, "p1".into())).await, "not_found");
        refused(db.insert(&PageRow { name: "p2".into(), ..p }).await, "forbidden");
        assert_eq!(db.unfiltered("test").count(DiaryRow::query()).await, Ok(1));
    })
    .await;
    within(&t, "asha", "work", move |cx| async move {
        assert_eq!(cx.db().get(mine.id).await, Ok(Some(mine.clone())), "nothing changed");
        cx.db().delete::<DiaryRow>(mine.id).await.unwrap();
        assert_eq!(cx.db().unfiltered("test").count(PageRow::query()).await, Ok(0));
    })
    .await;
}

#[tokio::test]
async fn chats() {
    let t = start().await;
    let chat = ChatRow { id: Id::new(), title: "lunch".into() };
    let member = |who| ChatMemberRow { chat_id: chat.id, user_id: user(who) };
    let line = ChatLineRow { id: Id::new(), chat_id: chat.id, text: "hi".into() };
    let (c, m, b, l) = (chat.clone(), member("asha"), member("ben"), line.clone());
    within(&t, "asha", "", move |cx| async move {
        refused(cx.db().insert(&ChatMemberRow { chat_id: Id::new(), ..b.clone() }).await, "forbidden"); // starts it for someone else
        cx.db()
            .tx(move |tx| {
                tx.insert(&c)?;
                tx.insert(&m)?;
                tx.insert(&b)?;
                tx.insert(&l)
            })
            .await
            .unwrap();
    })
    .await;
    let (c, m, l) = (chat.clone(), member("cleo"), line.clone());
    within(&t, "cleo", "", move |cx| async move {
        let db = cx.db();
        refused(db.insert(&m).await, "forbidden"); // lets herself in
        refused(db.insert(&ChatLineRow { id: Id::new(), ..l }).await, "forbidden");
        assert_eq!(db.get::<ChatRow>(c.id).await, Ok(None));
        assert_eq!(db.count(ChatLineRow::query()).await, Ok(0));
        assert_eq!(db.count(ChatMemberRow::query()).await, Ok(0));
    })
    .await;
    let (c, m) = (chat.clone(), member("cleo"));
    within(&t, "ben", "", move |cx| async move {
        assert_eq!(cx.db().get(c.id).await, Ok(Some(c.clone())));
        assert_eq!(cx.db().count(ChatLineRow::query()).await, Ok(1));
        cx.db().insert(&m).await.unwrap(); // members let others in
        cx.db().delete::<ChatMemberRow>((c.id, user("ben"))).await.unwrap(); // and may leave
        assert_eq!(cx.db().get::<ChatRow>(c.id).await, Ok(None));
    })
    .await;
    within(&t, "cleo", "", |cx| async move { assert_eq!(cx.db().count(ChatLineRow::query()).await, Ok(1)) }).await;
}

#[tokio::test]
async fn spaces_narrow_what_is_shown() {
    let t = start().await;
    let (work, home) = (t.space("work").await, t.space("home").await);
    let id = Id::new();
    within(&t, "asha", "work", move |cx| async move {
        let db = cx.db();
        db.insert(&NoteRow { id, ..note("w") }).await.unwrap();
        db.tx(move |tx| {
            tx.insert_in(&note("h"), &[home])?;
            tx.insert_in(&note("both"), &[work, home])?;
            refused(tx.insert_in(&note("x"), &[]), "scope.space_required");
            refused(tx.insert_in(&note("x"), &[Id::new()]), "scope.space_not_found");
            Ok::<_, Error>(())
        })
        .await
        .unwrap();
        assert_eq!(titles(db.all(NoteRow::query()).await.unwrap()), "w both");
        assert_eq!(titles(db.all(NoteRow::query().all_spaces()).await.unwrap()), "w h both");
        // Pages are in the spaces of their diary.
        let d = diary("asha");
        db.tx(move |tx| {
            tx.insert_in(&d, &[home])?;
            tx.insert(&PageRow { diary_id: d.id, name: "p".into(), text: String::new() })?;
            assert_eq!(tx.count(PageRow::query())?, 0);
            assert_eq!(tx.count(PageRow::query().all_spaces())?, 1);
            Ok::<_, Error>(())
        })
        .await
        .unwrap();
    })
    .await;
    within(&t, "ben", "work home", move |cx| async move {
        let db = cx.db();
        assert_eq!(titles(db.all(NoteRow::query()).await.unwrap()), "w h both", "nothing twice");
        db.tx(move |tx| tx.set_spaces::<NoteRow>(&id, &[home])).await.unwrap();
        assert_eq!(db.tx(move |tx| tx.spaces_of::<NoteRow>(&id)).await, Ok(vec![home]));
    })
    .await;
    within(&t, "asha", "work", |cx| async move { assert_eq!(titles(cx.db().all(NoteRow::query()).await.unwrap()), "both") }).await;
    // A method that ignores spaces sees all of them.
    let caller = t.as_user("asha").inside().in_space("work");
    caller.call(RunAnywhere(add(|cx| async move { assert_eq!(cx.db().count(NoteRow::query()).await, Ok(3)) }))).await.unwrap();
}

#[tokio::test]
async fn checks_refuse_and_undo() {
    let t = start().await;
    let id = Id::new();
    within(&t, "asha", "work", move |cx| async move { cx.db().insert(&NoteRow { id, ..note("a") }).await.unwrap() }).await;
    within(&t, "ben", "work", move |cx| async move {
        let db = cx.db();
        refused(db.delete::<NoteRow>(id).await, "notes.not_yours");
        db.edit(id, |n: &mut NoteRow| n.done = true).await.unwrap();
        // The refused change is undone, also if the plugin goes on.
        db.tx(move |tx| {
            refused(tx.edit(&id, |n: &mut NoteRow| n.title = "b".into()), "notes.done");
            refused(tx.set_spaces::<NoteRow>(&id, &[tx.spaces_of::<NoteRow>(&id)?[0]]), "notes.done");
            tx.insert(&note("c"))
        })
        .await
        .unwrap();
        assert_eq!(titles(db.all(NoteRow::query()).await.unwrap()), "a c");
        db.unfiltered("test").delete::<NoteRow>(id).await.unwrap();
    })
    .await;
}

#[tokio::test]
async fn an_error_undoes_the_whole_transaction() {
    let t = start().await;
    within(&t, "asha", "work", |cx| async move {
        let db = cx.db();
        let failed = db.tx(|tx| {
            tx.insert(&note("a"))?;
            assert_eq!(tx.count(NoteRow::query())?, 1);
            Err::<(), _>(Error::new("no", "no"))
        });
        refused(failed.await, "no");
        assert_eq!(db.count(NoteRow::query()).await, Ok(0));
        let e = db.edit(Id::<NoteRow>::new(), |_: &mut NoteRow| ()).await;
        refused(e, "not_found");
    })
    .await;
}

#[tokio::test]
async fn without_a_user() {
    let t = start().await;
    let n = add(|cx| async move {
        let db = cx.db();
        db.insert(&note("a")).await.unwrap();
        // An empty list would hide the mistake.
        refused(db.all(DiaryRow::query()).await, "user_required");
        refused(db.count(ChatRow::query()).await, "user_required");
        assert_eq!(db.unfiltered("test").count(DiaryRow::query()).await, Ok(0));
    });
    t.as_system().in_space("work").call(Run(n)).await.unwrap();
}

mod bad {
    pub mod bad_api {
        use twodb_contract::prelude::*;
        contract!("bad", tables = [ThingRow, GuestRow]);
        #[table(sync, visible = "members(GuestRow, thing_id)")]
        pub struct ThingRow {
            pub id: Id<ThingRow>,
        }
        #[table(sync, visible = "workspace", owner = "user_id")]
        pub struct GuestRow {
            pub id: Id<GuestRow>,
            pub thing_id: Id<ThingRow>,
            pub user_id: UserId,
        }
    }
    use twodb_sdk::prelude::*;
    #[table(visible = "parent(LostRow, lost_id)")]
    struct FoundRow {
        id: Id<FoundRow>,
        lost_id: Id<LostRow>,
    }
    #[table(visible = "server")]
    struct LostRow {
        id: Id<LostRow>,
    }
    use bad_api::Contract;
    twodb_sdk::plugin!(Bad, inline = "id = 'bad'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'none'");
    impl Plugin for Bad {
        fn register(r: &mut Registrar<Self>) {
            r.table::<FoundRow>();
            r.check(|_: &Tx<Bad>, _: &Change<LostRow>| Ok::<_, Error>(()));
            r.minimum_app("99.0.0");
        }
    }
}

#[test]
fn tables_that_do_not_fit_together() {
    let problems = Kernel::server().plugin::<bad::Bad>().start(tempfile::tempdir().unwrap().path()).err().unwrap().0;
    assert_eq!(problems, [
        "bad__guest: `thing_id` and the `owner` column must both be #[id]",
        "bad__found: bad__lost is not registered",
        "bad__lost has a check, but is not registered",
        concat!("bad wants apps with 99.0.0, but its contract is ", env!("CARGO_PKG_VERSION")),
    ]);
}
