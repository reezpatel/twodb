//! Jobs, events, schedules and workers.
use std::{
    collections::HashMap,
    path::Path,
    sync::{
        Mutex, MutexGuard,
        atomic::{AtomicUsize, Ordering::SeqCst},
    },
};
use twodb_kernel::Kernel;
use twodb_sdk::{Scope, kernel::*, prelude::*};
use twodb_sdk_test::{TestKernel, user};
use twodb_workspace::Workspace;

mod one_api {
    use twodb_contract::prelude::*;
    contract!("one", methods = [Do], jobs = [Work, Fragile], events = [Happened], tables = [NoteRow]);

    /// Words that say what to do, see `act`.
    #[method("one.do", allow_system)]
    pub struct Do(pub String);
    impl Returns for Do {
        type Output = ();
        type Error = Error;
    }
    #[job("one.work")]
    pub struct Work(pub String);
    #[job("one.fragile", retry = 2, minutes = 1)]
    pub struct Fragile(pub String);
    #[event("one.happened")]
    pub struct Happened(pub String);
    #[table(sync, spaces, visible = "owner", owner = "user_id")]
    pub struct NoteRow {
        pub id: Id<NoteRow>,
        pub user_id: UserId,
    }
}
mod two_api {
    use twodb_contract::prelude::*;
    contract!("two", methods = [Start]);
    /// Starts a job of the other plugin.
    #[method("two.start")]
    pub struct Start(pub String);
    impl Returns for Start {
        type Output = ();
        type Error = Error;
    }
}
use one_api::*;
use two_api::Start;

/// What happened, per workspace, because tests run at the same time.
static LOG: Mutex<Option<HashMap<WorkspaceId, Vec<String>>>> = Mutex::new(None);
fn all_logs() -> MutexGuard<'static, Option<HashMap<WorkspaceId, Vec<String>>>> {
    LOG.lock().unwrap_or_else(|e| e.into_inner())
}
fn note(w: WorkspaceId, text: impl Into<String>) {
    all_logs().get_or_insert_default().entry(w).or_default().push(text.into());
}
fn log(w: WorkspaceId) -> Vec<String> {
    all_logs().get_or_insert_default().remove(&w).unwrap_or_default()
}

twodb_sdk::plugin!(One, inline = r#"
    id = "one"
    version = "0.1.0"
    capabilities = ["db", "bus", "queue", "scheduler", "workers"]
    scope.spaces = "multi"
"#);
impl Plugin for One {
    fn register(r: &mut Registrar<Self>) {
        r.method(run);
        r.job(work);
        r.job(fragile);
        r.on(deleting);
        r.on(deleted);
        r.every("tick", Duration::from_secs(3600), tick);
        r.cron("morning", "0 9 * * *", morning);
        r.worker("watch", watch);
    }
}
async fn run(cx: Cx<One>, Do(what): Do) -> Result<()> {
    let user = cx.scope().user;
    cx.db()
        .tx(move |tx| {
            for word in what.split_whitespace() {
                match word.split_once(':').unwrap_or((word, "")) {
                    ("job", t) => tx.enqueue(Work(t.into()))?,
                    ("fragile", t) => tx.enqueue(Fragile(t.into()))?,
                    ("keyed", t) => tx.enqueue(Fragile(t.into()).key("k"))?,
                    ("once", t) => tx.enqueue(Work(t.into()).once("o"))?,
                    ("later", t) => tx.enqueue(Work(t.into()).after(Duration::from_secs(60)))?,
                    ("low", t) => tx.enqueue(Work(t.into()).low_priority())?,
                    ("event", t) => tx.emit(Happened(t.into()))?,
                    ("private", t) => {
                        let row = NoteRow { id: Id::new(), user_id: user.unwrap() };
                        tx.insert(&row)?;
                        tx.emit_about(Happened(t.into()), &row)?;
                    }
                    ("fail", _) => return Err(Error::new("no", "no")),
                    ("large", _) => tx.enqueue(Work("x".repeat(70_000)))?,
                    _ => panic!("{word}"),
                }
            }
            Ok(())
        })
        .await
}
async fn work(cx: Cx<One>, Work(t): Work) -> Result<()> {
    let who = match cx.caller() {
        Principal::Plugin(p) => p,
        _ => "?",
    };
    let s = cx.scope();
    if t == "who" {
        note(s.workspace, format!("{who} {} {}", s.user == Some(user("asha")), s.spaces.len()));
    } else if t == "slow" {
        note(s.workspace, "slow starts");
        tokio::time::sleep(Duration::from_secs(300)).await;
        note(s.workspace, "slow ends");
    } else {
        note(s.workspace, t);
    }
    Ok(())
}
async fn fragile(cx: Cx<One>, Fragile(t): Fragile) -> Result<()> {
    note(cx.scope().workspace, &t);
    match &*t {
        "bad" => Err(Error::internal("broken")),
        "crash" => panic!("oh no"),
        "slow" => Ok(tokio::time::sleep(Duration::from_secs(3600)).await),
        _ => Ok(()),
    }
}
static DELETING_FAILS: AtomicUsize = AtomicUsize::new(0);
async fn deleting(cx: Cx<One>, e: SpaceDeleting) -> Result<()> {
    let w = cx.scope().workspace;
    let left = cx.db().unfiltered("test").count(NoteRow::query().in_spaces(&[e.space])).await?;
    note(w, format!("deleting {left}"));
    if DELETING_FAILS.load(SeqCst) > 0 && log_wants_failure(w) { Err(Error::internal("not now")) } else { Ok(()) }
}
static FAILING: Mutex<Vec<WorkspaceId>> = Mutex::new(vec![]);
fn log_wants_failure(w: WorkspaceId) -> bool {
    FAILING.lock().unwrap().contains(&w)
}
async fn deleted(cx: Cx<One>, _: SpaceDeleted) -> Result<()> {
    note(cx.scope().workspace, format!("deleted {}", cx.db().unfiltered("test").count(NoteRow::query()).await?));
    Ok(())
}
async fn tick(cx: Cx<One>) -> Result<()> {
    assert_eq!((cx.caller(), cx.user().unwrap_err().code), (&Principal::System, "user_required".into()));
    let w = cx.scope().workspace;
    note(w, "tick");
    if log_wants_failure(w) { Err(Error::internal("not now")) } else { Ok(()) }
}
async fn morning(cx: Cx<One>) -> Result<()> {
    note(cx.scope().workspace, "morning");
    Ok(())
}
async fn watch(cx: Cx<One>) -> Result<()> {
    let w = cx.scope().workspace;
    note(w, "watch");
    if log_wants_failure(w) { panic!("connection lost") }
    std::future::pending().await
}

twodb_sdk::plugin!(Two, inline = r#"
    id = "two"
    version = "0.1.0"
    requires = ["one-api@^0.1"]
    capabilities = ["bus", "queue"]
    scope.spaces = "multi"
"#);
impl Plugin for Two {
    fn register(r: &mut Registrar<Self>) {
        r.method(start_other);
        r.on(happened);
        r.on(removed);
    }
}
async fn start_other(cx: Cx<Two>, Start(t): Start) -> Result<()> {
    cx.enqueue(Work(t)).await
}
async fn happened(cx: Cx<Two>, Happened(t): Happened) -> Result<()> {
    let (asha, ben) = (cx.event_visible_to(user("asha")).await?, cx.event_visible_to(user("ben")).await?);
    note(cx.scope().workspace, format!("two heard {t} {asha} {ben}"));
    if t == "bad" { Err(Error::internal("deaf")) } else { Ok(()) }
}
async fn removed(cx: Cx<Two>, e: MemberRemoved) -> Result<()> {
    note(cx.scope().workspace, format!("removed {}", e.user == user("asha")));
    Ok(())
}

async fn start() -> (TestKernel, WorkspaceId) {
    let t = TestKernel::start(|k| k.plugin::<One>().plugin::<Two>()).await;
    let id = t.workspace().id();
    t.run_jobs().await;
    log(id);
    (t, id)
}
async fn asha(t: &TestKernel, what: &str) {
    t.as_user("asha").inside().in_space("work").call(Do(what.into())).await.unwrap()
}
const MIN: Duration = Duration::from_secs(60);

#[tokio::test]
async fn jobs_run_after_the_transaction() {
    let (t, w) = start().await;
    asha(&t, "job:who low:z job:a").await;
    t.as_user("asha").inside().in_space("work").in_space("home").call(Start("who".into())).await.unwrap();
    assert_eq!(log(w), [""; 0]);
    t.run_jobs().await;
    assert_eq!(log(w), ["one true 1", "a", "two true 2", "z"]);
    // Nothing is left of a transaction that failed.
    let failed = t.as_user("asha").inside().in_space("work").call(Do("job:a event:a fail".into())).await;
    assert_eq!(failed.unwrap_err().code, "no");
    assert_eq!(t.run_jobs().await, []);
    assert_eq!(t.emitted::<Happened>().await.len(), 0);
    assert!(t.as_user("asha").inside().in_space("work").call(Do("large".into())).await.is_err());

    asha(&t, "later:b").await;
    t.wait(MIN - Duration::from_secs(5));
    assert_eq!(t.run_jobs().await, []);
    t.wait(Duration::from_secs(5));
    t.run_jobs().await;
    assert_eq!(log(w), ["b"]);
}

#[tokio::test]
async fn a_failed_job_is_tried_again() {
    let (t, w) = start().await;
    asha(&t, "fragile:bad job:other").await;
    let done = t.run_jobs().await;
    assert_eq!(done, [("one.fragile".to_string(), Some("internal: broken".to_string())), ("one.work".into(), None)]);
    assert_eq!(t.run_jobs().await, []);
    t.wait(Duration::from_secs(11));
    assert_eq!(t.run_jobs().await.len(), 1);
    t.wait(Duration::from_secs(11));
    assert_eq!(t.run_jobs().await, [], "the pauses get longer");
    t.wait(MIN);
    assert_eq!(t.run_jobs().await.len(), 1);
    t.wait(20 * MIN);
    let done = t.run_jobs().await;
    assert!(done.iter().all(|(name, _)| name == "morning"), "given up after 2 more tries: {done:?}");
    let failed = t.workspace().failed_jobs().await.unwrap();
    assert_eq!((failed.len(), &*failed[0].name, failed[0].tries, &*failed[0].error), (1, "one.fragile", 3, "internal: broken"));
    let mut done = log(w);
    done.retain(|name| name != "morning");
    assert_eq!(done, ["bad", "other", "bad", "bad"]);

    assert!(t.workspace().retry_job(failed[0].id).await.unwrap());
    assert_eq!(t.run_jobs().await.len(), 1);
    assert!(!t.workspace().retry_job(failed[0].id).await.unwrap(), "it is waiting again");
    asha(&t, "fragile:crash").await;
    assert_eq!(t.run_jobs().await[0].1.as_deref(), Some("it crashed: oh no"));
}

#[tokio::test]
async fn jobs_with_a_key() {
    let (t, w) = start().await;
    asha(&t, "keyed:bad keyed:second fragile:free").await;
    t.run_jobs().await;
    assert_eq!(log(w), ["bad", "free"], "the second one waits for the first");
    t.wait(2 * MIN);
    t.run_jobs().await;
    t.wait(20 * MIN);
    t.run_jobs().await;
    let mut done = log(w);
    done.retain(|name| name != "morning");
    assert_eq!(done, ["bad", "bad", "second"], "until that one is given up");
    asha(&t, "once:a once:b job:c").await;
    asha(&t, "once:d").await;
    t.run_jobs().await;
    asha(&t, "once:e").await;
    t.run_jobs().await;
    assert_eq!(log(w), ["a", "c", "e"]);
}

#[tokio::test]
async fn events() {
    let (t, w) = start().await;
    asha(&t, "event:a private:b event:bad").await;
    t.as_user("ben").call(Do("x".into())).await.unwrap_err(); // makes him a member
    let heard: Vec<_> = t.emitted::<Happened>().await.into_iter().map(|h| h.0).collect();
    assert_eq!(heard, ["a", "b", "bad"]);
    t.run_jobs().await;
    assert_eq!(log(w), ["two heard a true true", "two heard b true false", "two heard bad true true"]);
    t.wait(MIN);
    t.run_jobs().await;
    assert_eq!(log(w), ["two heard bad true true"]);
    // An event about a row that is gone, and one that nobody may see.
    asha(&t, "private:c").await;
    t.workspace().transaction(|c| c.execute("DELETE FROM one__note", []).map_err(Error::internal)).await.unwrap();
    t.run_jobs().await;
    assert_eq!(log(w), ["two heard c false false"]);
}

#[tokio::test]
async fn work_of_somebody_who_left() {
    let (t, w) = start().await;
    asha(&t, "job:a event:b").await;
    t.workspace().remove_member(user("asha"), user("asha")).await.unwrap();
    let done = t.run_jobs().await;
    assert!(done.iter().any(|d| d.1.as_deref().is_some_and(|e| e.starts_with("user_inactive"))), "{done:?}");
    assert_eq!(log(w), ["two heard b false false", "removed true"]);
    assert_eq!(t.workspace().failed_jobs().await.unwrap()[0].tries, 1, "no use trying again");
}

#[tokio::test]
async fn schedules() {
    let (t, w) = start().await;
    let hour = Duration::from_secs(3600);
    t.wait(hour / 2);
    t.run_jobs().await;
    assert_eq!(log(w).into_iter().filter(|name| name != "morning").collect::<Vec<_>>(), [""; 0]);
    t.wait(Duration::from_secs(25 * 3600));
    t.run_jobs().await;
    let mut done = log(w);
    done.sort();
    assert_eq!(done, ["morning", "tick"], "missed ones are made up for by one");
    let new = t.kernel().workspaces().create("New", user("asha")).await.unwrap().id();
    t.run_jobs().await;
    assert_eq!(log(new).into_iter().filter(|name| name != "morning").collect::<Vec<_>>(), [""; 0], "the first one is not right now");
    t.wait(hour + MIN);
    t.run_jobs().await;
    assert!(log(new).contains(&"tick".to_string()));
}

#[tokio::test]
async fn a_schedule_that_fails_does_not_pile_up() {
    let (t, w) = start().await;
    FAILING.lock().unwrap().push(w);
    let hour = Duration::from_secs(3601);
    for _ in 0..3 {
        t.wait(hour);
        t.run_jobs().await;
    }
    let ticks = |c: &twodb_sdk::runtime::Connection| {
        c.query_row("SELECT count(*), max(tries) FROM _kernel_job WHERE name = 'tick'", [], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))).map_err(Error::internal)
    };
    assert_eq!(t.workspace().transaction(ticks).await, Ok((1, 1)), "one, which starts anew each hour");
    assert_eq!(log(w).iter().filter(|l| *l == "tick").count(), 3);
}

#[tokio::test]
async fn schedules_after_a_restart() {
    let folder = tempfile::tempdir().unwrap();
    let k = real(folder.path()).await;
    let w = k.workspaces().create("Home", user("asha")).await.unwrap();
    k.run_due_jobs().await;
    let read = |c: &twodb_sdk::runtime::Connection| {
        let mut q = c.prepare("SELECT name, next FROM _kernel_schedule ORDER BY name").map_err(Error::internal)?;
        let rows = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))).map_err(Error::internal)?;
        rows.collect::<std::result::Result<Vec<_>, _>>().map_err(Error::internal)
    };
    let before = w.transaction(read).await.unwrap();
    assert_eq!(before.len(), 2);
    w.transaction(|c| c.execute("INSERT INTO _kernel_schedule VALUES('one', 'gone', 'every 1', 1)", []).map_err(Error::internal)).await.unwrap();
    let id = w.id();
    drop((k, w));
    let k = real(folder.path()).await;
    k.run_due_jobs().await;
    let after = k.workspaces().get(id).unwrap().transaction(read).await.unwrap();
    assert_eq!(after, before, "the old one is forgotten, the others keep their time");
}

#[tokio::test]
async fn one_notice_wakes_all_that_are_needed() {
    let waker = twodb_workspace::jobs::Waker::default();
    // Nobody listens yet, so the two notices become one.
    waker.wake(Id::new(), 1);
    waker.wake(Id::new(), 1);
    waker.changed.notified().await;
    assert!(waker.take(5, |_| 0).is_some());
    tokio::time::timeout(Duration::from_secs(1), waker.changed.notified()).await.expect("tells the next runner");
    assert!(waker.take(5, |_| 0).is_some());
    assert!(tokio::time::timeout(Duration::from_millis(20), waker.changed.notified()).await.is_err());
}

#[tokio::test]
async fn deleting_a_space_waits_for_the_plugins() {
    let (t, w) = start().await;
    asha(&t, "private:a").await;
    t.run_jobs().await;
    log(w);
    let ws = t.workspace();
    let (owner, work) = (ws.info().await.unwrap().owner, t.space("work").await);
    FAILING.lock().unwrap().push(w);
    DELETING_FAILS.store(1, SeqCst);
    ws.delete_space(owner, work).await.unwrap();
    for _ in 0..8 {
        t.run_jobs().await;
        t.wait(Duration::from_secs(7 * 3600));
        t.kernel().clean_up().await;
    }
    let seen = log(w);
    assert_eq!(seen.iter().filter(|l| *l == "deleting 1").count(), 6, "the rows are still there: {seen:?}");
    assert!(!seen.iter().any(|l| l.starts_with("deleted")));
    t.wait(Duration::from_secs(40 * 86_400));
    t.kernel().clean_up().await;
    let failed = ws.failed_jobs().await.unwrap();
    assert_eq!(failed.len(), 1, "it must not be forgotten");
    FAILING.lock().unwrap().retain(|x| *x != w);
    ws.retry_job(failed[0].id).await.unwrap();
    t.run_jobs().await;
    let seen = log(w);
    assert!(seen.contains(&"deleting 1".into()) && seen.contains(&"deleted 0".into()), "{seen:?}");
}

#[tokio::test]
async fn a_failed_clean_up_can_be_skipped() {
    let (t, w) = start().await;
    asha(&t, "private:a").await;
    let ws = t.workspace();
    FAILING.lock().unwrap().push(w);
    DELETING_FAILS.store(1, SeqCst);
    ws.delete_space(ws.info().await.unwrap().owner, t.space("work").await).await.unwrap();
    for _ in 0..7 {
        t.run_jobs().await;
        t.wait(Duration::from_secs(7 * 3600));
    }
    let failed = ws.failed_jobs().await.unwrap();
    assert!(ws.drop_failed_job(failed[0].id).await.unwrap());
    t.run_jobs().await;
    assert!(log(w).contains(&"deleted 0".into()));
}

#[tokio::test]
async fn old_jobs_are_forgotten() {
    let (t, _) = start().await;
    asha(&t, "job:a fragile:bad").await;
    for _ in 0..4 {
        t.run_jobs().await;
        t.wait(20 * MIN);
    }
    let count = async || {
        let q = |c: &twodb_sdk::runtime::Connection| c.query_row("SELECT count(*) FROM _kernel_job WHERE name IN ('one.work', 'one.fragile')", [], |r| r.get::<_, i64>(0));
        t.workspace().transaction(move |c| q(c).map_err(Error::internal)).await.unwrap()
    };
    let day = Duration::from_secs(86_400);
    for (days, left) in [(6, 2), (2, 1), (21, 1), (2, 0)] {
        t.wait(day * days);
        t.kernel().clean_up().await;
        assert_eq!(count().await, left);
    }
}

// From here on with the real runner instead of `run_jobs`.

async fn real(folder: &Path) -> Kernel {
    Kernel::server().plugin::<One>().plugin::<Two>().start(folder).unwrap()
}
async fn call(k: &Kernel, w: &Workspace, what: &str) {
    let scope = Scope { workspace: w.id(), user: Some(user("asha")), spaces: vec![w.spaces().await.unwrap()[0].id], trace: Id::new() };
    k.call_inside(scope, Do(what.into())).await.unwrap()
}
/// Waits until the log has these lines, in any order.
async fn until(w: WorkspaceId, wanted: &[&str]) {
    for _ in 0..500 {
        {
            let mut all = all_logs();
            let mut lines = all.get_or_insert_default().get(&w).cloned().unwrap_or_default();
            if wanted.iter().all(|x| lines.iter().position(|l| l == x).map(|i| lines.remove(i)).is_some()) {
                all.as_mut().unwrap().remove(&w);
                return;
            }
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("{wanted:?} did not happen: {:?}", log(w));
}
struct Runner(tokio::sync::oneshot::Sender<()>, tokio::task::JoinHandle<()>);
impl Runner {
    fn start(k: &Kernel) -> Self {
        let (stop, stopped) = tokio::sync::oneshot::channel();
        let k = k.clone();
        Runner(stop, tokio::spawn(async move { k.run(async { stopped.await.unwrap() }).await }))
    }
    async fn stop(self) {
        self.0.send(()).unwrap();
        self.1.await.unwrap();
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn the_runner_does_everything() {
    let folder = tempfile::tempdir().unwrap();
    let k = real(folder.path()).await;
    let first = k.workspaces().create("First", user("asha")).await.unwrap();
    let runner = Runner::start(&k);
    until(first.id(), &["watch"]).await;
    let begin = std::time::Instant::now();
    call(&k, &first, "job:slow job:a event:b job:c").await;
    until(first.id(), &["slow starts", "a", "two heard b true false", "c"]).await;
    let second = k.workspaces().create("Second", user("asha")).await.unwrap();
    call(&k, &second, "job:x").await;
    until(second.id(), &["watch", "x"]).await;
    // Many at once, from many places.
    let calls: Vec<_> = (0..40)
        .map(|i| {
            let (k, w) = (k.clone(), if i % 2 == 0 { first.clone() } else { second.clone() });
            tokio::spawn(async move { call(&k, &w, "job:m").await })
        })
        .collect();
    for c in calls {
        c.await.unwrap();
    }
    for w in [&first, &second] {
        until(w.id(), &["m"; 20]).await;
    }
    assert!(begin.elapsed() < Duration::from_secs(5), "nobody waited for the slow one: {:?}", begin.elapsed());
    drop(runner);
}

#[tokio::test(start_paused = true)]
async fn a_job_that_takes_too_long() {
    let (t, _) = start().await;
    asha(&t, "fragile:slow").await;
    assert_eq!(t.run_jobs().await[0].1.as_deref(), Some("it took longer than 1 minutes"));
}

#[tokio::test(flavor = "multi_thread")]
async fn workers_start_again() {
    let folder = tempfile::tempdir().unwrap();
    let k = real(folder.path()).await;
    let w = k.workspaces().create("Home", user("asha")).await.unwrap();
    FAILING.lock().unwrap().push(w.id());
    let runner = Runner::start(&k);
    until(w.id(), &["watch", "watch"]).await; // after a crash
    FAILING.lock().unwrap().retain(|x| *x != w.id());
    tokio::time::sleep(Duration::from_millis(2500)).await;
    log(w.id());
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(log(w.id()), [""; 0], "it runs");
    twodb_sdk::runtime::Host::restart_worker(&k, w.id(), "one", "watch");
    until(w.id(), &["watch"]).await;
    k.workspaces().delete(w.id()).await.unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    twodb_sdk::runtime::Host::restart_worker(&k, w.id(), "one", "watch");
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(log(w.id()), [""; 0], "stopped with its workspace");
    runner.stop().await;
}

#[tokio::test(start_paused = true)]
async fn stopping_gives_jobs_time() {
    let folder = tempfile::tempdir().unwrap();
    let k = real(folder.path()).await;
    let w = k.workspaces().create("Home", user("asha")).await.unwrap();
    let runner = Runner::start(&k);
    call(&k, &w, "job:slow").await;
    until(w.id(), &["slow starts"]).await;
    let begin = tokio::time::Instant::now();
    runner.stop().await;
    let took = begin.elapsed().as_secs();
    assert!((20..25).contains(&took), "{took}");
    let state = |c: &twodb_sdk::runtime::Connection| {
        c.query_row("SELECT state, tries FROM _kernel_job WHERE name = 'one.work'", [], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))).map_err(Error::internal)
    };
    assert_eq!(w.transaction(state).await, Ok((0, 0)), "waits for the next start, and this try does not count");
}

/// The test starts itself as a second program and kills it.
#[test]
fn jobs_survive_a_killed_server() {
    use std::process::Command;
    if let Ok(folder) = std::env::var("KILL_ME") {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let k = real(Path::new(&folder)).await;
            let w = k.workspaces().create("Home", user("asha")).await.unwrap();
            let _runner = Runner::start(&k);
            call(&k, &w, "job:slow later:b").await;
            until(w.id(), &["slow starts"]).await;
            std::fs::write(Path::new(&folder).join("ready"), "").unwrap();
            std::future::pending::<()>().await;
        });
    }
    let folder = tempfile::tempdir().unwrap();
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["jobs_survive_a_killed_server", "--exact"])
        .env("KILL_ME", folder.path())
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();
    for i in 0.. {
        assert!(i < 1000, "the other program does not start");
        if folder.path().join("ready").exists() {
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    child.kill().unwrap();
    child.wait().unwrap();
    tokio::runtime::Runtime::new().unwrap().block_on(async {
        let k = real(folder.path()).await;
        let id = k.workspaces().list()[0];
        k.move_time(2 * MIN);
        let runner = Runner::start(&k);
        until(id, &["slow starts", "b", "watch"]).await;
        drop(runner);
    });
}

#[tokio::test]
async fn a_job_that_kills_the_server_ends() {
    let folder = tempfile::tempdir().unwrap();
    let mut id = None;
    for _ in 0..3 {
        let k = real(folder.path()).await;
        let w = match id {
            None => k.workspaces().create("Home", user("asha")).await.unwrap(),
            Some(id) => k.workspaces().get(id).unwrap(),
        };
        if id.is_none() {
            call(&k, &w, "fragile:a").await;
        }
        id = Some(w.id());
        while w.claim_job(i64::MAX / 2).await.unwrap().0.is_some_and(|j| j.name != "one.fragile") {}
        // The server is gone without having said what became of it.
    }
    let k = real(folder.path()).await;
    let failed = k.workspaces().get(id.unwrap()).unwrap().failed_jobs().await.unwrap();
    assert!(failed.iter().any(|f| f.name == "one.fragile" && f.error.contains("server stopped")), "{failed:?}");
}

#[tokio::test]
async fn a_plugin_that_is_switched_off() {
    let (t, w) = start().await;
    let k = t.kernel();
    let on = |id: &'static str, on: bool| async move { k.set_plugin_enabled(id, on).await.map_err(|e| e.code.into_owned()) };
    assert_eq!(on("nobody", false).await, Err("plugin.not_found".into()));
    assert_eq!(on("one", false).await, Err("plugin.needed".into()));
    asha(&t, "event:a job:b").await;
    on("two", false).await.unwrap();
    on("two", false).await.unwrap();
    let e = t.as_user("asha").inside().in_space("work").call(Start("x".into())).await.unwrap_err();
    assert_eq!(e.code, "plugin_disabled");
    asha(&t, "event:c").await;
    t.run_jobs().await;
    assert_eq!(log(w), ["b"], "the others go on");
    on("one", false).await.unwrap();
    assert_eq!(t.as_user("asha").inside().in_space("work").call(Do("job:z".into())).await.unwrap_err().code, "plugin_disabled");
    t.wait(Duration::from_secs(50 * 3600));
    assert_eq!(t.run_jobs().await, []);
    assert_eq!(k.plugins().iter().map(|p| (p.id, p.enabled)).collect::<Vec<_>>(), [("one", false), ("two", false)]);
    assert_eq!(on("two", true).await, Err("plugin.needs_others".into()));
    on("one", true).await.unwrap();
    t.run_jobs().await;
    let mut done = log(w);
    done.sort();
    assert_eq!(done, ["morning", "tick"], "only once");
    on("two", true).await.unwrap();
    t.run_jobs().await;
    assert_eq!(log(w), ["two heard a true false", "two heard c true false"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn switched_off_until_after_a_restart() {
    let folder = tempfile::tempdir().unwrap();
    let k = real(folder.path()).await;
    let w = k.workspaces().create("Home", user("asha")).await.unwrap().id();
    let runner = Runner::start(&k);
    until(w, &["watch"]).await;
    k.set_plugin_enabled("two", false).await.unwrap();
    k.set_plugin_enabled("one", false).await.unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    twodb_sdk::runtime::Host::restart_worker(&k, w, "one", "watch");
    runner.stop().await;
    drop(k);
    let k = real(folder.path()).await;
    let runner = Runner::start(&k);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(log(w), [""; 0], "its worker does not run");
    k.set_plugin_enabled("one", true).await.unwrap();
    until(w, &["watch"]).await;
    k.set_plugin_enabled("two", true).await.unwrap();
    runner.stop().await;
}

mod bad {
    pub mod bad_api {
        use twodb_contract::prelude::*;
        contract!("bad", jobs = [Forgotten]);
        #[job("bad.forgotten")]
        pub struct Forgotten;
    }
    use super::*;
    twodb_sdk::plugin!(Bad, inline = "id = 'bad'\nversion = '0.1.0'\ncapabilities = ['scheduler', 'bus', 'workers']\nscope.spaces = 'none'");
    impl Plugin for Bad {
        fn register(r: &mut Registrar<Self>) {
            r.every("fast", Duration::from_secs(1), nothing);
            r.cron("odd", "61 * * * *", nothing);
            r.cron("never", "0 0 31 2 *", nothing);
            r.on(renamed);
            r.on(renamed);
            r.worker("w", nothing);
            r.worker("w", nothing);
        }
    }
    async fn nothing(_: Cx<Bad>) -> Result<()> {
        Ok(())
    }
    async fn renamed(_: Cx<Bad>, _: SpaceRenamed) -> Result<()> {
        Ok(())
    }
}

#[test]
fn what_does_not_fit() {
    let e = Kernel::server().plugin::<bad::Bad>().time_zone("Mars/Base").start(tempfile::tempdir().unwrap().path()).err().unwrap().0;
    let starts = [
        "bad.forgotten is in the contract, but bad does not register it",
        "there is no time zone \"Mars/Base\"",
        "the schedule fast of bad: must be at least 10 seconds",
        "the schedule odd of bad: \"61 * * * *\"",
        "the schedule never of bad: \"0 0 31 2 *\"",
        "bad registers the event kernel.space.renamed twice",
        "bad registers the worker w twice",
    ];
    assert_eq!(e.len(), starts.len(), "{e:#?}");
    for (e, s) in e.iter().zip(starts) {
        assert!(e.starts_with(s), "{e}");
    }
}

mod greeter_api {
    twodb_contract::contract!("greeter");
}
twodb_sdk::plugin!(Greeter, inline = "id = 'greeter'\nversion = '0.1.0'\ncapabilities = ['bus']\nscope.spaces = 'none'");
impl Plugin for Greeter {
    fn register(r: &mut Registrar<Self>) {
        r.on(async |cx: Cx<Self>, e: MemberAdded| {
            assert!(cx.user().is_err(), "it has no user");
            let name = cx.members().await?.into_iter().find(|m| m.user == e.user).map(|m| m.name);
            note(cx.scope().workspace, format!("welcome {name:?}"));
            Ok::<_, Error>(())
        });
    }
}
#[tokio::test]
async fn new_members() {
    let t = TestKernel::start(|k| k.plugin::<Greeter>()).await;
    let w = t.workspace();
    t.device::<one_api::Contract>("asha").await;
    t.run_jobs().await;
    assert_eq!(log(w.id()), ["welcome Some(\"the owner\")", "welcome Some(\"asha\")"]);
    w.add_member(user("asha"), user("asha")).await.unwrap(); // is in already
    w.add_member(user("asha"), user("ben")).await.unwrap();
    w.remove_member(user("ben"), user("ben")).await.unwrap();
    t.run_jobs().await;
    assert_eq!(log(w.id()), ["welcome None"], "gone again before the event arrived");

    // The runner hears of it at once, and does not only find it when it looks again.
    let runner = Runner::start(t.kernel());
    tokio::time::sleep(Duration::from_millis(300)).await;
    w.add_member(user("asha"), user("ben")).await.unwrap();
    until(w.id(), &["welcome Some(\"\")"]).await; // nobody told the server a name
    runner.stop().await;
}
