//! The whole plugin: members, plugins that work for them, and workers with their limited keys.
use base64::{Engine, prelude::BASE64_STANDARD};
use decode::Decode;
use decode_api::{RegisterWorker, RemoveWorker, WorkerRow, worker_limits};
use dispatch::Dispatch;
use dispatch_api::{Job, *};
use std::{collections::BTreeMap, sync::Arc, time::Duration};
use tokio::{sync::mpsc, task::JoinHandle, time::timeout};
use twodb_kernel::{OutsideCall, SignedIn};
use twodb_sdk::{Error, Id, Result, StreamMethod};
use twodb_sdk_test::{Caller, TestKernel, user};

#[track_caller]
fn refused<X>(r: Result<X>, code: &str) {
    match r {
        Err(e) if e.code == code => {}
        Err(e) => panic!("{} instead of {code}: {e} {:?}", e.code, e.detail),
        Ok(_) => panic!("it worked instead of {code}"),
    }
}
/// A stream that is open while other things happen.
struct Open<T> {
    from: mpsc::Receiver<serde_json::Value>,
    work: JoinHandle<Result<()>>,
    item: std::marker::PhantomData<T>,
}
impl<T: serde::de::DeserializeOwned> Open<T> {
    async fn next(&mut self) -> T {
        loop {
            let Some(v) = timeout(Duration::from_secs(10), self.from.recv()).await.expect("nothing comes") else { panic!("it is over: {:?}", (&mut self.work).await) };
            if v != "still" && v.get("kind").is_none_or(|k| k != "still") {
                return serde_json::from_value(v).unwrap();
            }
        }
    }
    async fn is_quiet(&mut self) -> bool {
        timeout(Duration::from_millis(300), self.from.recv()).await.is_err()
    }
    async fn end(mut self) -> Result<()> {
        self.from.close();
        self.work.await.unwrap()
    }
}
struct T(Arc<TestKernel>);
impl T {
    async fn start() -> T {
        T(Arc::new(TestKernel::start(|k| k.plugin::<Decode>().plugin::<Dispatch>()).await))
    }
    fn who(&self, name: &str) -> Caller<'_> {
        self.0.as_user(name)
    }
    /// A machine, whose key is called as it is.
    async fn machine(&self, name: &str, of: &str, commands: bool) -> Id<WorkerRow> {
        let id = Id::new();
        let q = RegisterWorker { id, name: name.into(), address: None, fingerprint: None, system: "linux".into(), version: "0.1.0".into(), commands };
        self.who(of).api_key_named(name).call(q).await.unwrap();
        id
    }
    async fn open<M: StreamMethod>(&self, signed_in: SignedIn, q: M) -> Open<M::Item> {
        let (to, from) = mpsc::channel(1);
        let me = self.0.clone();
        let params = serde_json::to_value(q).unwrap();
        let work = tokio::spawn(async move {
            let call = OutsideCall { signed_in, workspace: me.workspace().id(), spaces: vec![], method: <M as twodb_sdk::Request>::NAME, params };
            me.kernel().stream_from_outside(call, to).await
        });
        Open { from, work, item: std::marker::PhantomData }
    }
    fn key(&self, name: &str, of: &str) -> SignedIn {
        SignedIn::ApiKey { key: Id::derived("test.key", &format!("{}/{name}", user(of))), user: user(of) }
    }
    async fn work(&self, name: &str, of: &str) -> Open<Order> {
        self.open(self.key(name, of), Work {}).await
    }
    async fn report(&self, name: &str, of: &str, id: Id<Job>, at: i64, data: &str, state: Option<JobState>) -> Result<i64> {
        self.who(of).api_key_named(name).call(Report { id, at, data: BASE64_STANDARD.encode(data), state }).await
    }
    async fn get(&self, id: Id<Job>) -> JobInfo {
        self.who("asha").call(GetJob { id }).await.unwrap()
    }
    async fn output(&self, id: Id<Job>, after: i64) -> (String, JobInfo) {
        let (all, end) = self.who("asha").stream(WatchJob { id, after }).await;
        end.unwrap();
        let mut text = vec![];
        let mut job = None;
        for p in all {
            match p {
                JobPiece::Output { data, .. } => text.extend(BASE64_STANDARD.decode(data).unwrap()),
                JobPiece::Job { job: j } => job = Some(j),
                JobPiece::Still => {}
            }
        }
        (String::from_utf8(text).unwrap(), job.unwrap())
    }
}
fn job(worker: Id<WorkerRow>, command: &str) -> NewJob {
    NewJob { id: Id::new(), worker, command: command.into(), title: None, folder: None, env: BTreeMap::new(), wait: None }
}
fn id_of(o: &Order) -> Id<Job> {
    match o {
        Order::Job { id, .. } | Order::Input { id, .. } | Order::Stop { id } => *id,
        Order::Still => panic!(),
    }
}
/// All that can be seen of the jobs, as text.
async fn shown(t: &T) -> String {
    format!("{:?}", t.who("asha").call(ListJobs { worker: None, before: None }).await.unwrap())
}

/// E.g. a page that is closed. As soon as the job is saved, the worker has to hear of it.
#[tokio::test(flavor = "multi_thread")]
async fn whoever_starts_it_goes_away() {
    let t = T::start().await;
    let w = t.machine("divine", "asha", true).await;
    let mut work = t.work("divine", "asha").await;
    while !t.who("bob").call(ListMachines {}).await.unwrap()[0].online {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    let mut saved = 0;
    for i in 0..150 {
        let j = job(w, "true");
        // Polled until some moment, then dropped.
        let _ = tokio::time::timeout(Duration::from_micros(i * 20), t.who("bob").call(StartJob { job: j.clone() })).await;
        tokio::time::sleep(Duration::from_millis(20)).await;
        if t.who("bob").call(GetJob { id: j.id }).await.is_ok() {
            saved += 1;
            let order = tokio::time::timeout(Duration::from_secs(5), work.next()).await.unwrap_or_else(|_| panic!("nobody told the worker, at {i}"));
            assert!(matches!(order, Order::Job { id, .. } if id == j.id), "{order:?}");
            t.report("divine", "asha", j.id, 0, "", Some(JobState::Ended { code: Some(0) })).await.unwrap();
        }
    }
    assert!(saved > 10, "{saved}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_job_from_start_to_end() {
    let t = T::start().await;
    let w = t.machine("divine", "asha", true).await;
    // Another member, on a machine that is not theirs.
    let mut j = job(w, "make\nmore");
    j.env.insert("TOKEN".into(), "very-secret".into());
    let info = t.who("bob").call(StartJob { job: j.clone() }).await.unwrap();
    assert_eq!((&info.state, &*info.title, info.user, info.env.clone()), (&JobState::Waiting, "make", user("bob"), vec!["TOKEN".to_string()]));
    // Sent twice, it is the same.
    assert_eq!(t.who("bob").call(StartJob { job: j.clone() }).await.unwrap().created, info.created);
    refused(t.who("asha").call(StartJob { job: j.clone() }).await, "dispatch.id_taken");
    assert!(!shown(&t).await.contains("very-secret"));

    assert!(!t.who("bob").call(ListMachines {}).await.unwrap()[0].online);
    // A worker sends it right after it asks for work, so it may be here first.
    let load = Load { cpus: 8, busy: 1.5, memory: 10, memory_used: 5, disk: 20, disk_used: 7 };
    t.who("asha").api_key_named("divine").call(TellLoad { load }).await.unwrap();
    assert!(t.who("bob").call(ListMachines {}).await.unwrap()[0].load.is_none());
    let mut work = t.work("divine", "asha").await;
    let Order::Job { id, command, env, have, late, .. } = work.next().await else { panic!() };
    assert_eq!((id, &*command, &*env["TOKEN"], have, late), (j.id, "make\nmore", "very-secret", 0, false));
    let m = t.who("bob").call(ListMachines {}).await.unwrap().remove(0);
    assert_eq!((m.online, m.load.unwrap().cpus, &*m.name), (true, 8, "divine"));

    let mut watching = t.open(SignedIn::User(user("bob")), WatchJob { id, after: 0 }).await;
    let JobPiece::Job { job: seen } = watching.next().await else { panic!() };
    assert_eq!(seen.state, JobState::Waiting);
    assert_eq!(t.report("divine", "asha", id, 0, "", Some(JobState::Running)).await.unwrap(), 0);
    assert!(matches!(watching.next().await, JobPiece::Job { job } if job.state == JobState::Running && job.started.is_some()));
    assert_eq!(t.report("divine", "asha", id, 0, "one two", None).await.unwrap(), 7);
    assert!(matches!(watching.next().await, JobPiece::Output { at: 0, data } if data == BASE64_STANDARD.encode("one two")));
    // The answer was lost, so it comes again, with more.
    assert_eq!(t.report("divine", "asha", id, 0, "one two", None).await.unwrap(), 7);
    assert_eq!(t.report("divine", "asha", id, 4, "two three", None).await.unwrap(), 13);
    assert!(matches!(watching.next().await, JobPiece::Output { at: 7, data } if data == BASE64_STANDARD.encode(" three")));

    // Input, in its order, and only once for a connection.
    t.who("bob").call(WriteJob { id, text: "yes\n".into(), end: false }).await.unwrap();
    assert!(matches!(work.next().await, Order::Input { n: 1, text, end: false, .. } if text == "yes\n"));
    t.who("asha").call(WriteJob { id, text: String::new(), end: true }).await.unwrap();
    assert!(matches!(work.next().await, Order::Input { n: 2, end: true, .. }));
    refused(t.who("bob").call(WriteJob { id, text: "more".into(), end: false }).await, "dispatch.over");
    assert!(work.is_quiet().await);

    assert_eq!(t.report("divine", "asha", id, 13, "", Some(JobState::Ended { code: Some(2) })).await.unwrap(), 13);
    assert!(matches!(watching.next().await, JobPiece::Job { job } if job.state == JobState::Ended { code: Some(2) } && job.ended.is_some() && job.size == 13));
    watching.work.await.unwrap().unwrap();
    // It is over, whatever comes afterwards.
    t.report("divine", "asha", id, 13, "late", Some(JobState::Lost)).await.unwrap();
    let (text, end) = t.output(id, 0).await;
    assert_eq!((&*text, end.state, end.size), ("one two three", JobState::Ended { code: Some(2) }, 13));
    assert_eq!(t.output(id, 9).await.0, "hree");
    assert_eq!(t.output(id, 500).await.0, "");
    assert!(work.is_quiet().await);
    work.end().await.unwrap_err();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_lost_connection() {
    let t = T::start().await;
    let w = t.machine("divine", "asha", true).await;
    let a = t.who("asha").call(StartJob { job: job(w, "a") }).await.unwrap().id;
    let mut one = t.work("divine", "asha").await;
    assert_eq!(id_of(&one.next().await), a);
    t.report("divine", "asha", a, 0, "abc", Some(JobState::Running)).await.unwrap();
    t.who("asha").call(WriteJob { id: a, text: "x".into(), end: false }).await.unwrap();
    assert_eq!(id_of(&one.next().await), a);
    drop(one.from);
    let _ = one.work.await;
    // Meanwhile more comes. It is not known here whether `a` still runs, so it is only marked.
    let b = t.who("asha").call(StartJob { job: job(w, "b") }).await.unwrap().id;
    assert!(!t.who("asha").call(ListMachines {}).await.unwrap()[0].online);
    let s = t.who("asha").call(StopJob { id: a }).await.unwrap();
    assert!(s.stopping && s.state == JobState::Running);
    let mut two = t.work("divine", "asha").await;
    assert!(matches!(two.next().await, Order::Job { id, have: 3, late: false, .. } if id == a));
    assert!(matches!(two.next().await, Order::Input { id, n: 1, .. } if id == a));
    assert!(matches!(two.next().await, Order::Stop { id } if id == a));
    assert!(matches!(two.next().await, Order::Job { id, have: 0, .. } if id == b));
    // A second connection takes its place, as the first may be broken without knowing it.
    let mut three = t.work("divine", "asha").await;
    assert_eq!(id_of(&three.next().await), a);
    refused(timeout(Duration::from_secs(10), two.work).await.expect("it stays").unwrap(), "dispatch.replaced");
    assert!(t.who("asha").call(ListMachines {}).await.unwrap()[0].online);
    // It ended by the signal, but was asked to.
    t.report("divine", "asha", a, 3, "", Some(JobState::Ended { code: None })).await.unwrap();
    assert_eq!(t.get(a).await.state, JobState::Stopped);
}

#[tokio::test(flavor = "multi_thread")]
async fn nobody_comes() {
    let t = T::start().await;
    // A schedule counts from the time it was first seen.
    t.0.run_jobs().await;
    let w = t.machine("divine", "asha", true).await;
    let start = |c: &'static str, wait| {
        let t = &t;
        async move { t.who("asha").call(StartJob { job: NewJob { wait: Some(wait), ..job(w, c) } }).await.unwrap().id }
    };
    // Never given to a worker, so it is known that it does not run.
    let stopped = start("stopped", 60).await;
    assert_eq!(t.who("asha").call(StopJob { id: stopped }).await.unwrap().state, JobState::Stopped);
    let short = start("short", 0).await;
    let long = start("long", 3600).await;
    tokio::time::sleep(Duration::from_millis(20)).await;
    let mut work = t.work("divine", "asha").await;
    assert_eq!(id_of(&work.next().await), long, "too late for the short one");
    t.0.wait(Duration::from_secs(120));
    assert!(t.0.run_jobs().await.iter().all(|r| r.1.is_none()));
    assert_eq!(t.get(short).await.state, JobState::Expired);
    assert_eq!(t.get(long).await.state, JobState::Waiting);
    // Removed: its jobs are over, and its key gets nothing.
    let waits = start("waits", 3600).await;
    let _ = work.next().await;
    work.work.abort();
    let _ = work.work.await;
    let again = start("again", 3600).await;
    t.who("asha").call(RemoveWorker { id: w }).await.unwrap();
    refused(t.work("divine", "asha").await.work.await.unwrap(), "forbidden");
    t.0.wait(Duration::from_secs(120));
    t.0.run_jobs().await;
    assert_eq!((t.get(waits).await.state, t.get(again).await.state), (JobState::Lost, JobState::Expired));
}

#[tokio::test(flavor = "multi_thread")]
async fn who_may() {
    let t = T::start().await;
    let (asha, bob, off) = (t.machine("divine", "asha", true).await, t.machine("ace", "bob", true).await, t.machine("hub", "asha", false).await);
    refused(t.who("asha").call(StartJob { job: job(off, "x") }).await, "dispatch.commands_off");
    refused(t.work("hub", "asha").await.work.await.unwrap(), "dispatch.commands_off");
    refused(t.who("asha").call(StartJob { job: job(Id::new(), "x") }).await, "dispatch.no_worker");
    // On her own machine, started by bob: both see it. Carl does not.
    let id = t.who("bob").call(StartJob { job: job(asha, "secret plan") }).await.unwrap().id;
    t.who("asha").call(GetJob { id }).await.unwrap();
    for q in ["get", "watch", "stop", "input"] {
        let c = t.who("carl");
        let r = match q {
            "get" => c.call(GetJob { id }).await.map(drop),
            "watch" => c.stream(WatchJob { id, after: 0 }).await.1,
            "stop" => c.call(StopJob { id }).await.map(drop),
            _ => c.call(WriteJob { id, text: "x".into(), end: false }).await,
        };
        refused(r, "not_found");
    }
    assert!(t.who("carl").call(ListJobs { worker: Some(asha), before: None }).await.unwrap().is_empty());
    assert_eq!(t.who("asha").call(ListJobs { worker: None, before: None }).await.unwrap().len(), 1);
    assert!(t.who("asha").call(ListJobs { worker: Some(bob), before: None }).await.unwrap().is_empty());
    assert!(t.who("asha").call(ListJobs { worker: None, before: Some(id) }).await.unwrap().is_empty());
    // People are no workers, and a worker tells only about its own jobs.
    refused(t.open(SignedIn::User(user("asha")), Work {}).await.work.await.unwrap(), "forbidden");
    refused(t.work("nothing", "asha").await.work.await.unwrap(), "forbidden");
    refused(t.report("ace", "bob", id, 0, "lie", Some(JobState::Ended { code: Some(0) })).await, "not_found");
    let mut others = t.work("ace", "bob").await;
    assert!(others.is_quiet().await);
    // What an agent on a machine could do with the key that lies there.
    let l = worker_limits();
    let calls: Vec<_> = l["calls"].as_array().unwrap().iter().map(|c| c.as_str().unwrap()).collect();
    assert!(!calls.contains(&"dispatch"));
    let ours: Vec<_> = calls.into_iter().filter(|c| c.starts_with("dispatch.")).collect();
    assert_eq!(ours, WORKER_CALLS);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_command_whose_caller_goes_away_is_stopped() {
    let t = T::start().await;
    let w = t.machine("divine", "asha", true).await;
    t.who("bob").call(ListMachines {}).await.unwrap();
    let mut work = t.work("divine", "asha").await;
    let j = job(w, "sleep 100");
    let id = j.id;
    let mut run = t.open(SignedIn::User(user("bob")), Run { job: j.clone() }).await;
    assert!(matches!(run.next().await, JobPiece::Job { .. }));
    assert_eq!(id_of(&work.next().await), id);
    // Somebody else with the same id gets nothing, and stops nothing.
    refused(t.who("asha").stream(Run { job: j }).await.1, "dispatch.id_taken");
    assert!(work.is_quiet().await);
    run.work.abort();
    assert!(matches!(work.next().await, Order::Stop { id: i } if i == id));
    // One that ends by itself is not.
    let j = job(w, "true");
    let id = j.id;
    let mut run = t.open(SignedIn::User(user("bob")), Run { job: j }).await;
    run.next().await;
    work.next().await;
    t.report("divine", "asha", id, 0, "done", Some(JobState::Ended { code: Some(0) })).await.unwrap();
    assert!(matches!(run.next().await, JobPiece::Output { .. }));
    run.next().await;
    run.work.await.unwrap().unwrap();
    assert!(!t.get(id).await.stopping);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_lot_of_output_and_old_jobs() {
    let t = T::start().await;
    let w = t.machine("divine", "asha", true).await;
    let id = t.who("asha").call(StartJob { job: job(w, "yes") }).await.unwrap().id;
    let mut work = t.work("divine", "asha").await;
    work.next().await;
    let part = "0123456789".repeat(40_000);
    let mut at = 0;
    for _ in 0..30 {
        at = t.report("divine", "asha", id, at, &part, None).await.unwrap();
    }
    refused(t.report("divine", "asha", id, at, &"x".repeat(600_000), None).await, "dispatch.wrong");
    // Some was not kept on the machine either.
    at = t.report("divine", "asha", id, at + 5, "END", Some(JobState::Ended { code: Some(0) })).await.unwrap();
    assert_eq!(at, 12_000_008);
    let (all, end) = t.who("asha").stream(WatchJob { id, after: 0 }).await;
    end.unwrap();
    let first = all.iter().find_map(|p| if let JobPiece::Output { at, .. } = p { Some(*at) } else { None }).unwrap();
    assert!((1_600_000..=2_000_008).contains(&first), "{first}");
    let text = t.output(id, 0).await.0;
    assert!(text.ends_with("789END") && text.len() >= 10_000_000);
    for wrong in [job(w, " "), job(w, "a\0b"), NewJob { env: [("A B".into(), "x".into())].into(), ..job(w, "x") }, NewJob { env: [("A".into(), "x".repeat(70_000))].into(), ..job(w, "x") }] {
        refused(t.who("asha").call(StartJob { job: wrong }).await, "dispatch.wrong");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn errors_name_no_secret() {
    let t = T::start().await;
    let w = t.machine("divine", "asha", true).await;
    let e: Error = t.who("asha").call(StartJob { job: NewJob { env: [("A-B".into(), "very-secret".into())].into(), ..job(w, "x") } }).await.unwrap_err();
    assert!(!format!("{e:?}").contains("very-secret"));
}
