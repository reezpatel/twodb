//! Apps that work offline, with the checks and hooks of a plugin.
use twodb_kernel::Kernel;
use twodb_sdk::ContractInfo;
use twodb_sdk::prelude::*;
use twodb_sdk_test::{Reason, TestKernel, user};

mod tasks_api {
    use twodb_contract::prelude::*;
    contract!("tasks", methods = [Add, Move], jobs = [Tell], tables = [TaskRow, StepRow, SecretRow, LogRow]);

    #[method("tasks.add", public)]
    pub struct Add {
        pub title: String,
    }
    impl Returns for Add {
        type Output = Id<TaskRow>;
        type Error = Error;
    }
    #[method("tasks.move", public)]
    pub struct Move {
        pub task: Id<TaskRow>,
    }
    impl Returns for Move {
        type Output = ();
        type Error = Error;
    }
    #[job("tasks.tell")]
    pub struct Tell(pub String);

    #[table(sync, spaces, visible = "workspace")]
    pub struct TaskRow {
        pub id: Id<TaskRow>,
        pub title: String,
        pub number: Option<i64>,
        pub locked: bool,
    }
    #[table(sync, visible = "parent(TaskRow, task_id)")]
    pub struct StepRow {
        #[id]
        pub task_id: Id<TaskRow>,
        #[id]
        pub name: String,
    }
    #[table(sync, visible = "owner", owner = "user_id")]
    pub struct SecretRow {
        pub id: Id<SecretRow>,
        pub user_id: UserId,
        pub text: String,
    }
    #[table(sync, visible = "workspace", window = "at, 90 days")]
    pub struct LogRow {
        pub id: Id<LogRow>,
        pub at: i64,
    }
}
use tasks_api::*;

twodb_sdk::plugin!(Tasks, inline = "id = 'tasks'\nversion = '0.1.0'\ncapabilities = ['db', 'queue']\nscope.spaces = 'multi'");
impl Plugin for Tasks {
    fn register(r: &mut Registrar<Self>) {
        r.method(async |cx: Cx<Self>, a: Add| {
            let row = task(&a.title);
            cx.db().insert(&row).await?;
            Ok(row.id)
        });
        r.method(async |cx: Cx<Self>, m: Move| {
            let spaces = cx.scope().spaces.clone();
            cx.db().tx(move |tx| tx.set_spaces::<TaskRow>(&m.task, &spaces)).await
        });
        r.job(async |_: Cx<Self>, _: Tell| Ok::<_, Error>(()));
        r.check(|tx: &Tx<Self>, c: &Change<TaskRow>| {
            tx.user()?;
            match (&c.old, &c.new) {
                (Some(old), _) if old.locked => Err(Error::new("tasks.locked", "This task is locked.")),
                (_, Some(new)) if new.title == "crash" => panic!("a bug"),
                (_, Some(new)) if new.title == "broken" => Err(Error::internal("a bug")),
                _ => Ok(()),
            }
        });
        r.on_change(|tx: &Tx<Self>, c: &Change<TaskRow>| {
            let Some(new) = &c.new else { return Ok(()) };
            if c.old.is_none() {
                let number = tx.count(TaskRow::query())? as i64;
                tx.edit::<TaskRow>(&new.id, |t| t.number = Some(number))?;
                tx.enqueue(Tell(new.title.clone()))?;
            } else if c.old == c.new {
                tx.enqueue(Tell(format!("{} was moved to {}", new.title, tx.spaces_of::<TaskRow>(&new.id)?.len())))?;
            }
            Ok::<_, Error>(())
        });
    }
}
fn task(title: &str) -> TaskRow {
    TaskRow { id: Id::new(), title: title.into(), number: None, locked: false }
}
async fn start() -> TestKernel {
    TestKernel::start(|k| k.plugin::<Tasks>()).await
}
async fn told(t: &TestKernel) -> Vec<String> {
    let q = |c: &twodb_sdk::runtime::Connection| {
        let mut q = c.prepare("SELECT payload FROM _kernel_job WHERE name = 'tasks.tell' ORDER BY id").unwrap();
        Ok::<_, Error>(q.query_map([], |r| r.get(0)).unwrap().collect::<Result<Vec<String>, _>>().unwrap())
    };
    t.workspace().transaction(q).await.unwrap()
}
fn codes(r: &twodb_sdk_test::Report) -> Vec<&str> {
    r.refused.iter().map(|r| r.code.as_str()).collect()
}

#[tokio::test]
async fn offline_edits_follow_the_same_rules_as_methods() {
    let t = start().await;
    let (work, home) = (t.space("Work").await, t.space("Home").await);
    let mut asha = t.device::<Contract>("asha").await;
    let mut ben = t.device::<Contract>("ben").await;
    asha.sync().await;
    assert_eq!(asha.get("SELECT group_concat(name) FROM (SELECT name FROM kernel__space ORDER BY name)"), "General,Home,Work");
    assert_eq!(asha.get("SELECT count(*) FROM kernel__member"), "3");

    let one = task("one");
    asha.insert(&one, &[work, home]);
    asha.run(&format!("INSERT INTO tasks__step(task_id, name) VALUES('{}', 'first')", one.id));
    assert_eq!(codes(&asha.sync().await), [""; 0]);
    let two = t.as_user("ben").in_space("Work").call(Add { title: "two".into() }).await.unwrap();
    for d in [&mut asha, &mut ben] {
        d.sync().await;
        assert_eq!(d.get("SELECT group_concat(title || number) FROM (SELECT * FROM tasks__task ORDER BY number)"), "one1,two2");
    }
    assert_eq!(told(&t).await, ["\"one\"", "\"two\""]);

    // Moved by an app and by a method.
    ben.run(&format!("DELETE FROM tasks__task__space WHERE item = '{}' AND space = '{home}'", one.id));
    ben.sync().await;
    t.as_user("ben").in_space("Home").call(Move { task: two }).await.unwrap();
    assert_eq!(told(&t).await[2..], ["\"one was moved to 1\"", "\"two was moved to 1\""]);

    // Refused by the plugin.
    ben.run(&format!("UPDATE tasks__task SET locked = 1 WHERE id = '{two}'"));
    ben.sync().await;
    asha.run("UPDATE tasks__task SET title = 'mine'");
    let r = asha.sync().await;
    assert_eq!((codes(&r), r.refused[0].message.as_str(), &r.refused[0].id), (vec!["tasks.locked"], "This task is locked.", &vec![two.to_string()]));
    asha.sync().await;
    assert_eq!(asha.get("SELECT group_concat(title) FROM (SELECT * FROM tasks__task ORDER BY number)"), "mine,two");
    assert!(!asha.has_unsent());
}

#[tokio::test]
async fn devices_get_only_what_their_user_may_see() {
    let t = start().await;
    let (mut asha, mut ben) = (t.device::<Contract>("asha").await, t.device::<Contract>("ben").await);
    let secret = |who: &str| SecretRow { id: Id::new(), user_id: user(who), text: format!("of {who}") };
    asha.insert(&secret("asha"), &[]);
    asha.insert(&secret("ben"), &[]);
    assert_eq!(asha.sync().await.refused.len(), 1);
    ben.sync().await;
    assert_eq!((ben.all::<SecretRow>().len(), asha.all::<SecretRow>().len()), (0, 1));
    ben.run("UPDATE kernel__workspace SET owner = 'x'; DELETE FROM kernel__member; INSERT INTO kernel__space(id, name) VALUES('x', 'x')");
    assert_eq!(ben.sync().await.refused.len(), 5);
    ben.sync().await;
    assert_eq!(ben.get("SELECT count(*) FROM kernel__member"), "3");

    t.workspace().remove_member(t.workspace().info().await.unwrap().owner, user("ben")).await.unwrap();
    assert_eq!(ben.try_sync().await.unwrap_err().code, "workspace.not_found");
    assert_eq!(t.kernel().sync(user("asha"), t.workspace().id(), b"nonsense".to_vec()).await.unwrap_err().code, "sync.invalid");
}

#[tokio::test]
async fn rows_in_a_space_that_is_gone() {
    let t = start().await;
    let (work, home) = (t.space("Work").await, t.space("Home").await);
    let mut asha = t.device::<Contract>("asha").await;
    asha.insert(&task("both"), &[work, home]);
    asha.sync().await;
    let owner = t.workspace().info().await.unwrap().owner;
    t.workspace().delete_space(owner, home).await.unwrap();
    // Made while the app did not know that yet.
    asha.insert(&task("lost"), &[home]);
    asha.insert(&task("nowhere"), &[]);
    asha.insert(&task("partly"), &[home, work]);
    let mut r = asha.sync().await.refused;
    r.retain(|r| r.table == "tasks__task");
    assert_eq!(r.iter().map(|r| r.code.as_str()).collect::<Vec<_>>(), ["scope.space_not_found"; 2]);
    let titles = "SELECT group_concat(title) FROM (SELECT * FROM tasks__task ORDER BY title)";
    assert_eq!(asha.get(titles), "both,partly");
    // The last space cannot be taken away.
    asha.run("DELETE FROM tasks__task__space");
    let r = asha.sync().await;
    assert_eq!(codes(&r), ["scope.space_required"; 2]);
    assert_eq!(asha.get(&format!("SELECT count(*) FROM tasks__task__space WHERE space = '{work}'")), "2");
    // Moved in one go: allowed.
    let general = t.space("General").await;
    asha.run(&format!("INSERT INTO tasks__task__space(item, space) SELECT id, '{general}' FROM tasks__task; DELETE FROM tasks__task__space WHERE space = '{work}'"));
    assert_eq!(codes(&asha.sync().await), [""; 0]);
}

#[tokio::test]
async fn a_bug_in_a_plugin_stops_only_its_own_tables() {
    let t = TestKernel::start(|k| k.plugin::<Tasks>().plugin::<other::Other>()).await;
    let work = t.space("Work").await;
    let tables = [<Contract as ContractInfo>::TABLES, <other::other_api::Contract as ContractInfo>::TABLES].concat();
    for title in ["crash", "broken"] {
        let mut asha = t.device_with(title, "0.1.0", &tables).await;
        asha.insert(&task(title), &[work]);
        asha.insert(&other::other_api::ThingRow { id: Id::new() }, &[]);
        let r = asha.sync().await;
        assert!(r.waiting.iter().all(|w| w.reason == Reason::Paused && w.table.starts_with("tasks__")) && r.waiting.len() == 5, "{r:?}");
        assert!(asha.has_unsent() && r.refused.is_empty());
        // Not tried again right away, even without the edit that failed.
        let mut second = t.device_with(title, "0.1.0", &tables).await;
        assert_eq!(second.sync().await.waiting.len(), 5);
        let mut ben = t.device_with(&format!("ben {title}"), "0.1.0", &tables).await;
        assert_eq!(ben.sync().await.waiting, [], "others are not affected");
        assert_eq!(ben.all::<other::other_api::ThingRow>().len(), if title == "crash" { 1 } else { 2 });
    }
    // Switched off.
    let mut asha = t.device_with("asha", "0.1.0", &tables).await;
    asha.sync().await;
    t.kernel().set_plugin_enabled("tasks", false).await.unwrap();
    asha.insert(&task("later"), &[work]);
    assert_eq!(asha.sync().await.waiting.len(), 5);
    t.kernel().set_plugin_enabled("tasks", true).await.unwrap();
    asha.sync().await;
    asha.sync().await;
    assert_eq!(asha.get("SELECT number FROM tasks__task WHERE title = 'later'"), "1");
}

#[tokio::test]
async fn only_recent_rows_reach_devices() {
    let t = start().await;
    let mut asha = t.device::<Contract>("asha").await;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64;
    let day = 24 * 3600 * 1000;
    t.workspace().transaction(move |c| {
        for days in [1, 80, 100] {
            c.execute("INSERT INTO tasks__log(id, at) VALUES(?1, ?2)", (Id::<LogRow>::new().to_string(), now - days * day)).unwrap();
        }
        Ok::<_, Error>(())
    }).await.unwrap();
    asha.sync().await;
    assert_eq!(asha.all::<LogRow>().len(), 2);
}

#[tokio::test]
async fn a_disabled_user_cannot_sync() {
    let t = start().await;
    let mut asha = t.device::<Contract>("asha").await;
    asha.sync().await;
    t.kernel().workspaces().set_disabled_users([user("asha")].into());
    assert_eq!(asha.try_sync().await.unwrap_err().code, "workspace.not_found");
    t.kernel().workspaces().set_disabled_users([].into());
    asha.sync().await;
}

/// The next version of `tasks`: a column more. Before it, the titles were different.
mod newer {
    use twodb_sdk::prelude::*;
    pub mod tasks_api {
        use twodb_contract::prelude::*;
        contract!("tasks", tables = [TaskRow]);
        #[table(sync, spaces, visible = "workspace")]
        pub struct TaskRow {
            pub id: Id<TaskRow>,
            pub title: String,
            pub number: Option<i64>,
            pub locked: bool,
            pub color: String,
        }
    }
    twodb_sdk::plugin!(Tasks, inline = "id = 'tasks'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'multi'");
    impl Plugin for Tasks {
        fn register(_: &mut Registrar<Self>) {}
    }
}
mod strict {
    use twodb_sdk::prelude::*;
    pub use super::newer::tasks_api;
    twodb_sdk::plugin!(Tasks, inline = "id = 'tasks'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'multi'");
    impl Plugin for Tasks {
        fn register(r: &mut Registrar<Self>) {
            r.minimum_app(env!("CARGO_PKG_VERSION"));
        }
    }
}
mod other {
    use twodb_sdk::prelude::*;
    pub mod other_api {
        use twodb_contract::prelude::*;
        contract!("other", tables = [ThingRow]);
        #[table(sync, visible = "workspace")]
        pub struct ThingRow {
            pub id: Id<ThingRow>,
        }
    }
    twodb_sdk::plugin!(Other, inline = "id = 'other'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'none'");
    impl Plugin for Other {
        fn register(_: &mut Registrar<Self>) {}
    }
}

#[tokio::test]
async fn old_and_new_apps_with_the_same_server() {
    use newer::tasks_api::{Contract as New, TaskRow as NewTask};
    let old: &[fn() -> twodb_sdk::TableInfo] = &[|| TaskRow::info()];
    let t = TestKernel::start(|k| k.plugin::<newer::Tasks>()).await;
    let work = t.space("Work").await;
    let mut a = t.device_with("asha", "0.0.9", old).await;
    let mut b = t.device::<New>("ben").await;
    a.insert(&task("from an old app"), &[work]);
    a.sync().await;
    b.insert(&NewTask { id: Id::new(), title: "from a new app".into(), number: None, locked: false, color: "red".into() }, &[work]);
    b.sync().await;
    b.run("UPDATE tasks__task SET color = 'blue'");
    a.sync().await;
    a.run("UPDATE tasks__task SET locked = 1");
    for _ in 0..2 {
        assert_eq!(a.sync().await.waiting, []);
        assert_eq!(b.sync().await.waiting, []);
    }
    assert!(a.all::<TaskRow>().iter().all(|t| t.locked) && a.all::<TaskRow>().len() == 2);
    assert!(b.all::<NewTask>().iter().all(|t| t.locked && t.color == "blue"));

    // The plugin gives up on old apps.
    let t = TestKernel::start(|k| k.plugin::<strict::Tasks>()).await;
    let work = t.space("Work").await;
    let mut a = t.device_with("asha", "0.0.9", old).await;
    a.insert(&task("kept"), &[work]);
    let r = a.sync().await;
    assert!(r.waiting.len() == 2 && r.waiting.iter().all(|w| w.reason == Reason::AppOutdated), "{r:?}");
    assert!(a.has_unsent());
    assert_eq!(t.device::<New>("ben").await.sync().await.waiting, []);
}

#[tokio::test]
async fn a_restored_backup_reaches_devices() {
    let folder = tempfile::tempdir().unwrap();
    let start = || Kernel::server().plugin::<Tasks>().start(folder.path());
    let k = start().unwrap();
    k.workspaces().create("Home", user("asha")).await.unwrap();
    assert!(twodb_workspace::Workspaces::mark_restored(folder.path()).unwrap_err().to_string().contains("another server"));
    k.clean_up().await;
    let w = k.workspaces().get(k.workspaces().list()[0]).unwrap();
    let marks = w.transaction(|c| Ok::<i64, Error>(c.query_row("SELECT count(*) FROM _sync_mark", [], |r| r.get(0)).unwrap())).await.unwrap();
    assert_eq!(marks, 1, "the clean-up limits the history");
    drop((w, k));
    assert_eq!(twodb_workspace::Workspaces::mark_restored(folder.path()).unwrap(), 1);
    start().unwrap().clean_up().await;
}

/// One table has only a check, the other only `on_change`.
mod parts {
    use twodb_sdk::prelude::*;
    pub mod parts_api {
        use twodb_contract::prelude::*;
        contract!("parts", methods = [Touch, Drop], tables = [CheckedRow, FollowedRow, NoticeRow]);
        /// Gives back what the edit gave back.
        #[method("parts.touch", public)]
        pub struct Touch(pub Id<FollowedRow>);
        impl Returns for Touch {
            type Output = i64;
            type Error = Error;
        }
        #[method("parts.drop", public)]
        pub struct Drop(pub Id<FollowedRow>);
        impl Returns for Drop {
            type Output = ();
            type Error = Error;
        }
        #[table(sync, visible = "workspace")]
        pub struct CheckedRow {
            pub id: Id<CheckedRow>,
            pub n: i64,
        }
        #[table(sync, visible = "workspace")]
        pub struct FollowedRow {
            pub id: Id<FollowedRow>,
            pub text: String,
            pub changes: i64,
        }
        #[table(sync, visible = "workspace")]
        pub struct NoticeRow {
            pub id: Id<NoticeRow>,
            pub text: String,
        }
    }
    use parts_api::*;
    twodb_sdk::plugin!(Parts, inline = "id = 'parts'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'none'");
    impl Plugin for Parts {
        fn register(r: &mut Registrar<Self>) {
            r.method(async |cx: Cx<Self>, t: Touch| Ok(cx.db().edit(t.0, |f: &mut FollowedRow| f.text = "touched".into()).await?.changes));
            r.method(async |cx: Cx<Self>, d: Drop| cx.db().delete::<FollowedRow>(d.0).await);
            r.check(|_: &Tx<Self>, c: &Change<CheckedRow>| if c.new.as_ref().is_some_and(|n| n.n < 0) { Err(Error::new("parts.negative", "Not below 0.")) } else { Ok(()) });
            r.on_change(|tx: &Tx<Self>, c: &Change<FollowedRow>| match (&c.old, &c.new) {
                (Some(old), None) => tx.insert(&NoticeRow { id: Id::new(), text: old.text.clone() }),
                (_, Some(new)) => tx.edit::<FollowedRow>(&new.id, |f| f.changes += 1).map(|_| ()),
                _ => Ok(()),
            });
        }
    }
}

#[tokio::test]
async fn checks_and_followers_work_alone() {
    use parts::parts_api::*;
    let t = TestKernel::start(|k| k.plugin::<parts::Parts>()).await;
    let mut asha = t.device::<Contract>("asha").await;
    asha.insert(&CheckedRow { id: Id::new(), n: -1 }, &[]);
    let row = FollowedRow { id: Id::new(), text: "new".into(), changes: 0 };
    asha.insert(&row, &[]);
    assert_eq!(codes(&asha.sync().await), ["parts.negative"]);
    let changes = "SELECT changes FROM parts__followed";
    // What it writes does not call it again.
    assert_eq!((asha.get(changes), asha.all::<CheckedRow>().len()), ("1".into(), 0));
    assert_eq!(t.as_user("asha").call(Touch(row.id)).await.unwrap(), 2, "with what `on_change` wrote");
    asha.sync().await;
    assert_eq!(asha.get(changes), "2");
    t.as_user("asha").call(Drop(row.id)).await.unwrap();
    asha.sync().await;
    assert_eq!(asha.get("SELECT text FROM parts__notice"), "touched");
}

#[tokio::test]
async fn a_key_with_limits() {
    let t = start().await;
    let work = t.space("Work").await;
    let mut asha = t.device::<Contract>("asha").await;
    let one = task("one");
    asha.insert(&one, &[work]);
    let log = LogRow { id: Id::new(), at: 2_000_000_000_000 };
    asha.insert(&log, &[]);
    asha.sync().await;

    // Another plugin only: nothing of this one arrives.
    let mut other = t.device::<Contract>("asha").await;
    other.limit(&["notes"], &["tasks__task"]);
    other.sync().await;
    assert_eq!(other.get("SELECT count(*) FROM tasks__task"), "0");
    other.insert(&task("lost"), &[work]);
    other.sync().await;

    let mut bot = t.device::<Contract>("asha").await;
    bot.limit(&["tasks"], &["tasks__log"]);
    bot.sync().await;
    assert_eq!(bot.get("SELECT title FROM tasks__task"), "one");
    // Each kind of change to a table that it only reads, also to one that no plugin code looks at.
    let step = StepRow { task_id: one.id, name: "a".into() };
    bot.insert(&step, &[]);
    bot.insert(&task("new"), &[work]);
    bot.run("UPDATE tasks__task SET title = 'changed' WHERE title = 'one'");
    let r = bot.sync().await;
    // The space of the new row is refused because there is no such row.
    assert_eq!((r.refused.len(), codes(&r).iter().filter(|c| **c == "key.limited").count()), (4, 3), "{r:?}");
    bot.run("DELETE FROM tasks__task__space");
    assert_eq!(codes(&bot.sync().await), ["key.limited"]);
    bot.run("DELETE FROM tasks__task");
    assert_eq!(codes(&bot.sync().await), ["key.limited"]);
    // What it may change.
    bot.insert(&LogRow { id: Id::new(), at: 2_000_000_000_001 }, &[]);
    assert_eq!(codes(&bot.sync().await), [""; 0]);

    asha.sync().await;
    assert_eq!(asha.get("SELECT group_concat(title) FROM tasks__task"), "one");
    assert_eq!(asha.get("SELECT count(*) FROM tasks__step"), "0");
    assert_eq!(asha.get("SELECT count(*) FROM tasks__log"), "2");
    assert_eq!(bot.get("SELECT title FROM tasks__task"), "one");
}
