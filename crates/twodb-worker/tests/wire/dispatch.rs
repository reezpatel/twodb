//! Jobs that come from the hub, with a real server and the real program of the worker.
use crate::{
    hub::{Hub, until},
    world::World,
};
use base64::{Engine, prelude::BASE64_STANDARD};
use decode_api::WorkerRow;
use dispatch_api::{Job, *};
use serde_json::json;
use std::{collections::BTreeMap, fs, time::Duration};
use tokio::time::sleep;
use twodb_client::contract::Id;

struct Both {
    hub: Hub,
    w: World,
    id: Id<WorkerRow>,
}
impl Both {
    async fn start(options: &[&str]) -> Both {
        let hub = Hub::start().await;
        let mut w = World::new(options);
        w.start().await;
        let mut a = w.app().await;
        hub.sign_in(&mut a).await;
        let id = until(&mut a, "worker.hub.state", json!({}), |v| v["home"]["worker"].is_string()).await["home"]["worker"].as_str().unwrap().parse().unwrap();
        let b = Both { hub, w, id };
        b.online(true).await;
        b
    }
    async fn online(&self, yes: bool) -> Machine {
        for _ in 0..400 {
            let all = self.hub.call(ListMachines {}).await;
            if let Some(m) = all.into_iter().find(|m| m.id == self.id && m.online == yes) {
                return m;
            }
            sleep(Duration::from_millis(100)).await;
        }
        panic!("it is never online = {yes}: {}", self.w.log());
    }
    fn job(&self, command: &str) -> NewJob {
        NewJob { id: Id::new(), worker: self.id, command: command.into(), title: None, folder: Some(self.w.project()), env: BTreeMap::new(), wait: None }
    }
    async fn go(&self, command: &str) -> Id<Job> {
        self.hub.call(StartJob { job: self.job(command) }).await.id
    }
    async fn until(&self, id: Id<Job>, good: impl Fn(&JobInfo) -> bool) -> JobInfo {
        for _ in 0..600 {
            let j = self.hub.call(GetJob { id }).await;
            if good(&j) {
                return j;
            }
            sleep(Duration::from_millis(50)).await;
        }
        panic!("{:?}\n{}", self.hub.call(GetJob { id }).await, self.w.log());
    }
    async fn over(&self, id: Id<Job>) -> (JobState, String) {
        let j = self.until(id, |j| j.state.is_over()).await;
        (j.state, self.output(id).await)
    }
    async fn output(&self, id: Id<Job>) -> String {
        let (to, mut from) = tokio::sync::mpsc::channel(100);
        let call = twodb_kernel::OutsideCall {
            signed_in: twodb_kernel::SignedIn::User(self.hub.root.account.user()), workspace: self.hub.root.open, spaces: vec![], method: "dispatch.job.watch", params: json!({ "id": id, "after": 0 }),
        };
        let kernel = self.hub.server.kernel();
        let mut all = vec![];
        let read = async {
            while let Some(p) = from.recv().await {
                if let JobPiece::Output { at, data } = serde_json::from_value(p).unwrap() {
                    assert_eq!(at as usize, all.len(), "something is missing or double");
                    all.extend(BASE64_STANDARD.decode(data).unwrap());
                }
            }
        };
        let (done, _) = tokio::join!(kernel.stream_from_outside(call, to), read);
        done.unwrap();
        String::from_utf8(all).unwrap()
    }
    fn kill_holder(&self) {
        let all = std::process::Command::new("ps").args(["-axwwo", "pid=,command="]).output().unwrap();
        let folder = self.w.path("data/holder");
        let holder = String::from_utf8_lossy(&all.stdout).lines().find(|l| l.contains(folder.to_str().unwrap())).and_then(|l| l.split_whitespace().next()?.parse::<u32>().ok());
        assert!(std::process::Command::new("kill").args(["-9", &holder.unwrap().to_string()]).status().unwrap().success());
    }
    fn file(&self, name: &str) -> String {
        fs::read_to_string(self.w.path("project").join(name)).unwrap_or_default()
    }
}
const DONE: JobState = JobState::Ended { code: Some(0) };

#[tokio::test(flavor = "multi_thread")]
async fn jobs_of_the_hub() {
    let b = Both::start(&[]).await;
    let m = b.online(true).await;
    assert!(m.commands);
    // With its environment, but without ours and without the value anywhere else.
    let mut j = b.job("echo $PWD; echo ${KEPT:-none} ${TWODB_SECRET:-none}; test \"$TOKEN\" = very-secret && echo fine; echo err >&2; exit 3");
    j.env = [("TOKEN".to_string(), "very-secret".to_string())].into();
    j.command = format!("while [ ! -e go ]; do sleep 0.05; done; {}", j.command);
    let id = b.hub.call(StartJob { job: j }).await.id;
    assert_eq!(b.hub.secrets("dispatch").len(), 1);
    fs::write(b.w.path("project/go"), "").unwrap();
    let (state, all) = b.over(id).await;
    assert!(b.hub.secrets("dispatch").is_empty(), "the variables are kept");
    // The files of a login shell may write something at its end.
    assert!(state == JobState::Ended { code: Some(3) } && all.starts_with(&format!("{}\nkept none\nfine\nerr\n", b.w.project())), "{state:?} {all}");
    for place in [b.w.path("data"), b.w.path("log")] {
        let found = std::process::Command::new("grep").args(["-r", "very-secret"]).arg(&place).output().unwrap();
        assert!(!found.status.success(), "{}", String::from_utf8_lossy(&found.stdout));
    }
    // A lot, in its order.
    let (state, all) = b.over(b.go("seq 1 60000").await).await;
    assert_eq!((state, all.lines().count(), all.lines().last()), (DONE, 60_000, Some("60000")));
    // Input, also while it is not read at once.
    let id = b.go("sleep 0.5; read a; read b; echo \"$b $a\"; cat").await;
    for (text, end) in [("one\n", false), ("two\nthree", true)] {
        b.hub.call(WriteJob { id, text: text.into(), end }).await;
    }
    assert_eq!(b.over(id).await, (DONE, "two one\nthree".into()));
    // Stopped, with what it has started.
    let id = b.go("sleep 300 & echo $! > pid; echo here; wait").await;
    b.until(id, |j| j.size > 0).await;
    b.hub.call(StopJob { id }).await;
    assert_eq!(b.over(id).await, (JobState::Stopped, "here\n".into()));
    assert!(!std::process::Command::new("kill").args(["-0", b.file("pid").trim()]).stderr(std::process::Stdio::null()).status().unwrap().success());
    let id = b.hub.call(StartJob { job: NewJob { folder: Some("/not/there".into()), ..b.job("true") } }).await.id;
    let (state, _) = b.over(id).await;
    assert!(matches!(&state, JobState::Refused { why } if why.contains("/not/there")), "{state:?}");
    // The home folder.
    let id = b.hub.call(StartJob { job: NewJob { folder: None, ..b.job("pwd") } }).await.id;
    assert_eq!(b.over(id).await.1.trim(), b.w.path("home").to_str().unwrap());
    for _ in 0..100 {
        if let Some(l) = b.online(true).await.load {
            assert!(l.cpus > 0 && l.memory > l.memory_used && l.memory_used > 0 && l.disk > l.disk_used, "{l:?}");
            return;
        }
        sleep(Duration::from_millis(100)).await;
    }
    panic!("no load came");
}

/// The worker is killed again and again. Each job runs once, and nothing of its output is missing or double.
#[tokio::test(flavor = "multi_thread")]
async fn a_worker_that_is_killed() {
    let mut b = Both::start(&[]).await;
    let mut ids = vec![];
    for round in 0..6 {
        for n in 0..3 {
            let name = format!("{round}-{n}");
            ids.push((b.go(&format!("echo x >> {name}; for i in $(seq 1 40); do echo {name} $i; sleep 0.05; done")).await, name));
        }
        // At another moment each time: before it has them, while it starts them, while they run.
        sleep(Duration::from_millis(round * 70)).await;
        b.w.stop("-KILL").await;
        b.w.start().await;
    }
    let mut lost = 0;
    for (id, name) in ids {
        let (state, all) = b.over(id).await;
        let started = b.file(&name).lines().count();
        if state == JobState::Lost {
            // Killed between the note and the start.
            assert_eq!((started, &*all), (0, ""), "{name}");
            lost += 1;
            continue;
        }
        assert_eq!((state, started), (DONE, 1), "{name}: {all}");
        assert_eq!(all, (1..=40).map(|i| format!("{name} {i}\n")).collect::<String>());
    }
    assert!(lost <= 6, "{lost} were lost");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_machine_that_was_away() {
    let mut b = Both::start(&[]).await;
    b.w.stop("-TERM").await;
    b.online(false).await;
    let id = b.go("echo came > file; echo later").await;
    let stopped = b.go("echo never > never").await;
    b.hub.call(StopJob { id: stopped }).await;
    let short = b.hub.call(StartJob { job: NewJob { wait: Some(0), ..b.job("echo short > never") } }).await.id;
    b.w.start().await;
    assert_eq!(b.over(id).await, (DONE, "later\n".into()));
    assert_eq!((b.file("file"), b.file("never")), ("came\n".into(), String::new()));
    assert_eq!(b.hub.call(GetJob { id: stopped }).await.state, JobState::Stopped);
    assert_eq!(b.hub.call(GetJob { id: short }).await.state, JobState::Waiting);
    // It ends while the worker is away: the rest comes with the next one. Then the holder is killed: nobody knows how it ended.
    let ends = b.go("echo a; sleep 1; echo b").await;
    let dies = b.go("echo c; sleep 300").await;
    b.until(dies, |j| j.size > 0).await;
    b.until(ends, |j| j.size > 0).await;
    b.w.stop("-KILL").await;
    sleep(Duration::from_millis(1500)).await;
    b.w.start().await;
    assert_eq!(b.over(ends).await, (DONE, "a\nb\n".into()));
    b.kill_holder();
    assert_eq!(b.over(dies).await, (JobState::Lost, "c\n".into()));
    // The whole machine starts again: what ran is not run a second time.
    let once = b.go("echo x >> once; sleep 300").await;
    for _ in 0..100 {
        if !b.file("once").is_empty() {
            break;
        }
        sleep(Duration::from_millis(50)).await;
    }
    b.w.stop("-KILL").await;
    b.kill_holder();
    // Not even if the holder has forgotten all of it.
    fs::remove_dir_all(b.w.path("data/holder")).unwrap();
    b.w.start().await;
    assert_eq!(b.over(once).await.0, JobState::Lost);
    assert_eq!(b.file("once"), "x\n");
    // Input that a program has is not given to it again by the next worker.
    let asks = b.go("while read a; do echo \"[$a]\"; done").await;
    b.hub.call(WriteJob { id: asks, text: "one\n".into(), end: false }).await;
    b.until(asks, |j| j.size >= 6).await;
    b.w.stop("-KILL").await;
    b.w.start().await;
    b.hub.call(WriteJob { id: asks, text: "two\n".into(), end: true }).await;
    assert_eq!(b.over(asks).await, (DONE, "[one]\n[two]\n".into()));
    // Given to a worker that hangs and then dies: it knows nothing of it, and when the next one comes it is too late.
    b.online(true).await;
    b.w.signal("-STOP");
    let id = b.hub.call(StartJob { job: NewJob { wait: Some(3), ..b.job("echo late > never") } }).await.id;
    sleep(Duration::from_secs(4)).await;
    b.w.stop("-KILL").await;
    b.w.start().await;
    assert_eq!(b.over(id).await, (JobState::Expired, String::new()));
    assert_eq!(b.file("never"), "");
}

#[tokio::test(flavor = "multi_thread")]
async fn only_in_the_folder_of_the_settings() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("settings.json");
    fs::write(&file, json!({ "root": dir.path() }).to_string()).unwrap();
    let b = Both::start(&["--config", file.to_str().unwrap()]).await;
    let (state, _) = b.over(b.go("pwd").await).await;
    assert!(matches!(&state, JobState::Refused { .. }), "{state:?}");
    let id = b.hub.call(StartJob { job: NewJob { folder: Some(dir.path().to_str().unwrap().into()), ..b.job("echo fine") } }).await.id;
    assert_eq!(b.over(id).await, (DONE, "fine\n".into()));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_worker_without_commands_gets_none() {
    let hub = Hub::start().await;
    let w = World::started(&["--no-commands"]).await;
    let mut a = w.app().await;
    hub.sign_in(&mut a).await;
    sleep(Duration::from_secs(3)).await;
    let m = hub.call(ListMachines {}).await.remove(0);
    assert!(!m.commands && !m.online);
    let job = NewJob { id: Id::new(), worker: m.id, command: "true".into(), title: None, folder: None, env: BTreeMap::new(), wait: None };
    assert_eq!(hub.call_as(hub.root.account.user(), StartJob { job }).await.unwrap_err().code, "dispatch.commands_off");
}

/// The pages of the hub, wide and on a phone. They must have been built: `pnpm --filter @twodb/hub build`.
#[tokio::test(flavor = "multi_thread")]
async fn in_the_browser() {
    if std::env::var_os("CHROMIUM").is_none() {
        return eprintln!("skipped: CHROMIUM is not set");
    }
    let b = Both::start(&[]).await;
    let token = b.hub.server.identity().start_browser(&b.hub.root.account).await.unwrap();
    for width in ["1280", "390"] {
        let profile = tempfile::tempdir().unwrap();
        let mut test = tokio::process::Command::new("node");
        test.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/wire/jobs.mjs"));
        test.env("URL_START", &b.hub.url).env("TOKEN", &token).env("PROJECT", b.w.project()).env("WORKSPACE", b.hub.root.open.to_string()).env("WIDTH", width).env("FOLDER", profile.path());
        if !test.status().await.unwrap().success() {
            // Whose fault it is: that of the page, the server or the worker.
            for _ in 0..2 {
                let all = std::process::Command::new("ps").args(["-eLo", "pid,ppid,tid,stat,wchan:32,etimes,args"]).output().unwrap();
                let dir = b.w.path("data").to_str().unwrap().to_string();
                eprintln!("{}\n--", String::from_utf8_lossy(&all.stdout).lines().filter(|l| l.contains(&dir) || l.contains("exit 4")).collect::<Vec<_>>().join("\n"));
                sleep(Duration::from_secs(25)).await;
            }
            eprintln!("holder: {}", fs::read_to_string(b.w.path("data/holder/log")).unwrap_or_default());
            panic!("{width}: {:#?}\n{:?}\n{}", b.hub.call(ListJobs { worker: None, before: None }).await, b.hub.call(ListMachines {}).await, b.w.log());
        }
    }
}
