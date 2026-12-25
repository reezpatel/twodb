//! The server is killed before and after every change that the job makes, and started again. The app sends everything once more, as it did not hear
//! whether it arrived.
mod common;
use agent_api::*;
use common::{money_api::*, *};
use std::{path::{Path, PathBuf}, process::Command, time::Duration};
use twodb_kernel::{Kernel, MasterKey};
use twodb_sdk::Id;
use twodb_sdk_test::user;

const PLACE: &str = "AGENT_TEST_PLACE";
/// Instead of a place: it is not killed.
const NEVER: i64 = -1;
const CHECK: i64 = -2;

async fn server(folder: &Path) -> (App, tokio::task::JoinHandle<()>) {
    let kernel = plugins(Kernel::server().master_key(MasterKey::new([7; 32]))).start(folder).unwrap_or_else(|e| panic!("{e}"));
    kernel.workspaces().set_user_name(user("asha"), "asha");
    let workspace = match kernel.workspaces().list().first() {
        Some(w) => *w,
        None => kernel.workspaces().create("Test", user("asha")).await.unwrap().id(),
    };
    let app = App { kernel: kernel.clone(), workspace, user: user("asha") };
    // Each time another address, as the provider is part of this program.
    app.connect_again().await;
    (app, tokio::spawn(async move { kernel.run(std::future::pending()).await }))
}
fn the_chat() -> Id<Chat> {
    Id::derived("test", "chat")
}
/// Does the same whenever it is started, until everything is done.
async fn everything(a: &App) {
    let id = the_chat();
    a.call(CreateChat { id }).await.unwrap();
    a.say_as(id, "m1", "buy bread\nlist\nask Really?\nbuy cake").await.unwrap();
    loop {
        let c = a.until(id, "the question", |c| c.status != Status::Working).await;
        if c.status == Status::Done {
            break;
        }
        let LogItem::Question(card) = a.log(id, 0).await.pop().unwrap().item else { panic!() };
        // It may have been answered already.
        let _ = a.call(AnswerChat { id, question: card.question, answers: vec![Answered { field: "question_0".into(), chosen: vec!["yes".into()], own: String::new() }] }).await;
    }
    a.say_as(id, "m2", "say end").await.unwrap();
    a.until(id, "the end", |c| c.status == Status::Done && c.queue.is_empty()).await;
}
/// Goes on after the kills until everything is done, and looks whether it is right.
async fn check(a: &App) {
    tokio::time::timeout(Duration::from_secs(60), everything(a)).await.expect("it is too slow");
    let id = the_chat();
    let told = a.told(id).await;
    let count = |what: &str| told.iter().filter(|l| *l == what).count();
    for once in ["user buy bread\nlist\nask Really?\nbuy cake", "user say end", "question Really?", "answered yes", "text end"] {
        assert_eq!(count(once), 1, "{once} in {told:#?}");
    }
    assert_eq!(count("end Done"), 2, "{told:#?}");
    let spent = a.spent().await;
    for what in ["bread", "cake"] {
        // Never twice. If it is not known, the model is told.
        assert!(spent.iter().filter(|s| *s == what).count() <= 1, "{spent:?}");
    }
    let lost = told.iter().filter(|l| l.starts_with("Spend Failed Unknown")).count();
    assert_eq!(told.iter().filter(|l| l.starts_with("Spend Done")).count() + lost, 2, "{told:#?}");
    assert!(spent.len() + lost >= 2, "{spent:?} {told:#?}");
    eprintln!("lost {lost}");
    let all = a.log(id, 0).await;
    assert_eq!(all.iter().map(|e| e.n).collect::<Vec<_>>(), (1..=told.len() as u64).collect::<Vec<_>>());
    assert_eq!(a.info(id).await.last, told.len() as u64);
}
/// Only runs when it is started below.
#[test]
fn child() {
    let Ok(place) = std::env::var(PLACE) else { return };
    let folder = PathBuf::from(std::env::var("AGENT_TEST_FOLDER").unwrap());
    tokio::runtime::Runtime::new().unwrap().block_on(async {
        let (a, _work) = server(&folder).await;
        let place: i64 = place.parse().unwrap();
        if place == CHECK {
            return check(&a).await;
        }
        twodb_agent::testing::die_at(place);
        everything(&a).await;
        // Without a kill: the start, the answer and the second message. With no time at all, each step is one more.
        let jobs = JOBS.load(std::sync::atomic::Ordering::SeqCst);
        eprintln!("{jobs} jobs");
        assert!(place != NEVER || (std::env::var("PART_MS").unwrap() == "1") == (jobs > 4), "{jobs} jobs");
    });
    // So that the end can be told from a failure.
    std::process::exit(7);
}

async fn at_every_step(part: &str) {
    let (mut n, mut unknown) = (0, 0);
    let all = |folder: &Path| {
        let mut c = Command::new(std::env::current_exe().unwrap());
        c.args(["child", "--exact", "--nocapture"]).env(PLACE, NEVER.to_string()).env("AGENT_TEST_FOLDER", folder).env("PART_MS", part);
        c.output().unwrap()
    };
    let temp = tempfile::tempdir().unwrap();
    let out = tokio::task::block_in_place(|| all(temp.path()));
    let text = String::from_utf8_lossy(&out.stderr);
    println!("{}", text.lines().find(|l| l.ends_with(" jobs")).unwrap_or_default());
    assert_eq!(out.status.code(), Some(7), "{text}");
    loop {
        let temp = tempfile::tempdir().unwrap();
        let run = |place: i64| {
            let mut c = Command::new(std::env::current_exe().unwrap());
            c.args(["child", "--exact", "--nocapture"]).env(PLACE, place.to_string()).env("AGENT_TEST_FOLDER", temp.path()).env("PART_MS", part);
            let out = c.output().unwrap();
            (out.status.code(), String::from_utf8_lossy(&out.stderr).into_owned())
        };
        let first = tokio::task::block_in_place(|| run(n));
        if first.0 == Some(7) {
            break;
        }
        assert_eq!(first.0, None, "at {n}: {}", first.1);
        // Also while it recovers.
        let again = tokio::task::block_in_place(|| run(n % 5));
        assert!(again.0.is_none() || again.0 == Some(7), "at {n}: {}", again.1);
        // In a program of its own, as each one keeps its files open.
        let last = tokio::task::block_in_place(|| run(CHECK));
        assert_eq!(last.0, Some(7), "at {n}: {}", last.1);
        unknown += last.1.lines().find_map(|l| l.strip_prefix("lost ")?.parse::<usize>().ok()).unwrap();
        n += 1;
    }
    assert!(n > 25 && unknown > 0, "only {n} places");
    println!("killed at {n} places, {unknown} times a tool was lost");
}
#[tokio::test(flavor = "multi_thread")]
async fn nothing_is_lost_or_done_twice() {
    at_every_step("600000").await;
}
/// The time of a job is over after each step, so there is always another job that goes on.
#[tokio::test(flavor = "multi_thread")]
async fn in_many_jobs() {
    at_every_step("1").await;
}
