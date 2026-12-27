//! Code and commands, on a machine that really runs them.
use crate::*;
use base64::{Engine, prelude::BASE64_STANDARD};
use decode_api::{RegisterWorker, WorkerRow};
use dispatch_api::{Job, JobState, Order, Report, Work};
use std::{collections::BTreeMap, process::Stdio};
use tokio::io::AsyncWriteExt;
use twodb_kernel::{OutsideCall, SignedIn};

pub async fn machine(t: &T, name: &str) -> Id<WorkerRow> {
    let id = Id::new();
    let q = RegisterWorker { id, name: name.into(), address: None, fingerprint: None, system: "linux".into(), version: "0.1.0".into(), commands: true };
    t.asha().api_key_named(name).call(q).await.unwrap();
    id
}
/// What the worker is told at this moment.
pub async fn orders(t: &T, name: &str) -> Vec<Order> {
    let (to, mut from) = tokio::sync::mpsc::channel(100);
    let signed_in = SignedIn::ApiKey { key: Id::derived("test.key", &format!("{}/{name}", user("asha"))), user: user("asha") };
    let call = OutsideCall { signed_in, workspace: t.k.workspace().id(), spaces: vec![], method: "dispatch.worker.work", params: json!({}) };
    let _: Work = serde_json::from_value(json!({})).unwrap();
    let mut all = vec![];
    let work = t.k.kernel().stream_from_outside(call, to);
    tokio::pin!(work);
    loop {
        tokio::select! {
            r = &mut work => panic!("{r:?}"),
            o = tokio::time::timeout(Duration::from_millis(300), from.recv()) => match o {
                Ok(Some(v)) if v == "still" || v["kind"] == "still" => {}
                Ok(Some(v)) => all.push(serde_json::from_value(v).unwrap()),
                _ => return all,
            },
        }
    }
}
async fn report(t: &T, name: &str, id: Id<Job>, at: i64, data: &[u8], state: Option<JobState>) -> i64 {
    t.asha().api_key_named(name).call(Report { id, at, data: BASE64_STANDARD.encode(data), state }).await.unwrap()
}
/// Runs all that waits, as a worker does. Gives how many it were.
pub async fn work(t: &T, name: &str) -> usize {
    let all = orders(t, name).await;
    let mut n = 0;
    for o in &all {
        let Order::Job { id, command, env, .. } = o else { continue };
        let input: String = all.iter().filter_map(|i| if let Order::Input { id: of, text, .. } = i { (of == id).then_some(&**text) } else { None }).collect();
        let mut child = tokio::process::Command::new("bash").arg("-c").arg(command).envs(env).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        let mut to = child.stdin.take().unwrap();
        tokio::spawn(async move { to.write_all(input.as_bytes()).await });
        let out = child.wait_with_output().await.unwrap();
        let text = [out.stderr, out.stdout].concat();
        let mut at = 0;
        for part in text.chunks(400_000) {
            at = report(t, name, *id, at, part, None).await;
        }
        report(t, name, *id, at, b"", Some(JobState::Ended { code: out.status.code() })).await;
        n += 1;
    }
    n
}
fn code(name: &str, code: &str, input: Value) -> Step {
    does(name, Does::Code { code: code.into(), input: Json(input), secrets: BTreeMap::new(), machine: None })
}
fn command(name: &str, command: &str, env: &[(&str, &str)]) -> Step {
    does(name, Does::Command { command: command.into(), folder: String::new(), env: env.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(), secrets: BTreeMap::new(), machine: None })
}
async fn publish(t: &T, w: Id<WorkerRow>, steps: Vec<Step>) -> Id<Workflow> {
    let id = t.create_with(chain(steps), Rules { machine: Some(w), at_once: 20, ..Rules::default() }).await;
    t.publish("asha", id).await;
    id
}
/// Starts it and lets the machine work until nothing is left to do.
async fn run_it<'a>(t: &'a T, id: Id<Workflow>, input: Value) -> Seen<'a> {
    let run = t.start(id, input).await;
    t.jobs().await;
    while work(t, "divine").await > 0 {
        t.jobs().await;
    }
    t.run(run).await
}

#[tokio::test]
async fn code_and_commands() {
    let t = T::new().await;
    let w = machine(&t, "divine").await;
    let id = publish(&t, w, vec![
        code("count", "console.log('looks'); const os = await import('node:os'); return { open: input.all.filter((a) => !a.closed).length, name: input.name, os: typeof os.cpus };", json!({ "all": "{{ trigger.all }}", "name": "{{ trigger.name }}" })),
        command("say", "echo \"$NAME: $N\"; cat", &[("NAME", "{{ steps.count.name }}"), ("N", "{{ steps.count.open }}")]),
    ])
    .await;
    // Nothing of a value becomes a part of the command.
    let name = "'; echo bad; $(echo worse) `x` \u{e9}\n";
    let r = run_it(&t, id, json!({ "all": [{ "closed": true }, {}, {}], "name": name })).await;
    assert_eq!(r.state(), RunState::Done, "{:?}", r.d);
    assert_eq!(r.output("count").await, json!({ "open": 2, "name": name, "os": "function" }));
    assert_eq!(r.value(r.step("count"), Which::Log).await, json!("looks\n"));
    assert_eq!(r.output("say").await, json!({ "code": 0, "output": format!("{name}: 2\n") }));

    // More than one piece of input.
    let long = "\u{e9}x".repeat(300_000);
    let id = publish(&t, w, vec![code("long", "return input.length", json!("{{ trigger }}"))]).await;
    let r = run_it(&t, id, json!(long)).await;
    assert_eq!(r.output("long").await, json!(600_000));
}

#[tokio::test]
async fn failures() {
    let t = T::new().await;
    let w = machine(&t, "divine").await;
    let failed = async |s: Step| {
        let id = publish(&t, w, vec![s]).await;
        let r = run_it(&t, id, Value::Null).await;
        assert_eq!(r.state(), RunState::Failed, "{:?}", r.d);
        r.d.info.about.unwrap()
    };
    assert_eq!(failed(code("a", "const x = 1;\nthrow new Error('no good')", Value::Null)).await, "Error: no good (line 2)");
    assert!(failed(code("a", "return 1 +", Value::Null)).await.starts_with("SyntaxError"));
    assert!(failed(code("a", "process.exit(0)", Value::Null)).await.contains("before it gave a result"));
    assert!(failed(code("a", "return 'x'.repeat(1100000)", Value::Null)).await.contains("1 MB"));
    assert!(failed(code("a", "return 'x'.repeat(5000000)", Value::Null)).await.contains("1 MB"));
    let text = failed(command("a", "echo first; echo wrong >&2; exit 3", &[])).await;
    assert!(text.starts_with("It ended with code 3.") && text.contains("wrong"), "{text}");
    // Open timers and output without end.
    let id = publish(&t, w, vec![code("a", "setInterval(() => {}, 1000); console.log('y'.repeat(4000000)); return 5", Value::Null)]).await;
    let r = run_it(&t, id, Value::Null).await;
    assert_eq!(r.output("a").await, json!(5));
    assert!(r.value(r.step("a"), Which::Log).await.as_str().unwrap().len() <= 100_000);
    let id = publish(&t, w, vec![command("a", "head -c 3000000 /dev/zero | tr '\\0' '\\n'", &[])]).await;
    let r = run_it(&t, id, Value::Null).await;
    assert_eq!(r.state(), RunState::Done, "{:?}", r.d.info);

    // Without a machine it cannot be published.
    let id = t.create(chain(vec![code("a", "return 1", Value::Null)])).await;
    let d = t.asha().call(GetWorkflow { id }).await.unwrap();
    refused(t.asha().call(Publish { id, revision: d.revision, note: String::new() }).await, "kinetic.has_problems");
}

#[tokio::test]
async fn secrets_are_not_shown() {
    let t = T::new().await;
    let w = machine(&t, "divine").await;
    let c = Id::new();
    t.asha().call(SaveCredential { id: c, name: "Key".into(), how: How::Plain, hosts: vec![], secret: Some("very-secret".into()) }).await.unwrap();
    let mut a = code("a", "console.log(process.env.KEY); return [process.env.KEY, process.env.KEY.length, process.env.KINETIC_MARK ?? null]", Value::Null);
    let mut b = command("b", "echo $KEY; exit 1", &[]);
    b.if_failed = IfFailed::GoOn;
    for s in [&mut a, &mut b] {
        let (Does::Code { secrets, .. } | Does::Command { secrets, .. }) = &mut s.does else { panic!() };
        secrets.insert("KEY".into(), c);
    }
    let id = publish(&t, w, vec![a, b]).await;
    let r = run_it(&t, id, Value::Null).await;
    assert_eq!((r.state(), r.output("a").await), (RunState::Done, json!(["***", 11, null])));
    for s in ["a", "b"] {
        for which in [Which::Input, Which::Output, Which::Log] {
            assert!(!r.value(r.step(s), which).await.to_string().contains("very-secret"), "{s} {which:?}");
        }
    }
    assert!(!format!("{:?}", r.d).contains("very-secret"));
}

#[tokio::test]
async fn a_machine_that_is_away() {
    let t = T::new().await;
    let w = machine(&t, "divine").await;
    let id = publish(&t, w, vec![command("a", "echo x >> $TMPDIR_COUNT; echo hi", &[("TMPDIR_COUNT", "/dev/null")])]).await;
    // It comes back.
    let run = t.start(id, Value::Null).await;
    t.jobs().await;
    let r = t.run(run).await;
    assert_eq!((r.state(), r.step("a").about.clone()), (RunState::Waiting, Some("a machine".into())));
    t.pass(1800).await;
    assert_eq!(t.run(run).await.state(), RunState::Waiting);
    assert_eq!(work(&t, "divine").await, 1);
    t.jobs().await;
    assert_eq!(t.run(run).await.state(), RunState::Done);

    // It was started again in the middle of the job: the job is done once more.
    let run = t.start(id, Value::Null).await;
    t.jobs().await;
    let [Order::Job { id: first, .. }, ..] = &orders(&t, "divine").await[..] else { panic!() };
    report(&t, "divine", *first, 0, b"half", Some(JobState::Lost)).await;
    t.jobs().await;
    assert_eq!(t.run(run).await.state(), RunState::Waiting);
    let [Order::Job { id: second, .. }, ..] = &orders(&t, "divine").await[..] else { panic!() };
    assert_ne!(first, second);
    assert_eq!(work(&t, "divine").await, 1);
    t.jobs().await;
    assert_eq!(t.run(run).await.state(), RunState::Done);
}

#[tokio::test]
async fn what_is_stopped_or_takes_too_long() {
    let t = T::new().await;
    let w = machine(&t, "divine").await;
    let id = publish(&t, w, vec![Step { time_limit: Some(100), ..command("a", "sleep 1000", &[]) }]).await;
    let begin = async || {
        let run = t.start(id, Value::Null).await;
        t.jobs().await;
        let all = orders(&t, "divine").await;
        let job = all.iter().find_map(|o| if let Order::Job { id, .. } = o { Some(*id) } else { None }).unwrap();
        report(&t, "divine", job, 0, b"", Some(JobState::Running)).await;
        (run, job)
    };
    let stopping = async |job: Id<Job>| orders(&t, "divine").await.iter().any(|o| matches!(o, Order::Stop { id } if *id == job));

    let (run, job) = begin().await;
    assert!(!stopping(job).await);
    t.asha().call(StopRun { id: run }).await.unwrap();
    t.jobs().await;
    assert!(stopping(job).await);
    report(&t, "divine", job, 0, b"", Some(JobState::Ended { code: None })).await;
    t.jobs().await;
    assert_eq!(t.run(run).await.state(), RunState::Stopped);

    let (run, job) = begin().await;
    t.pass(90).await;
    assert_eq!(t.run(run).await.state(), RunState::Waiting);
    t.pass(30).await;
    let r = t.run(run).await;
    assert_eq!((r.state(), r.d.info.about.clone()), (RunState::Failed, Some("It took longer than 100 seconds.".into())));
    assert!(stopping(job).await);
}

/// Whoever may start a run sees its result, but not the job of somebody else on the machine.
#[tokio::test]
async fn jobs_belong_to_whoever_published() {
    let t = T::new().await;
    let w = machine(&t, "divine").await;
    let id = publish(&t, w, vec![command("a", "echo hi", &[])]).await;
    let run = Id::new();
    t.who("ben").call(StartRun { id: run, workflow: id, input: Json(Value::Null), draft: false, trigger: None }).await.unwrap();
    t.jobs().await;
    let job: Id<Job> = t.run(run).await.step("a").job.as_ref().unwrap().parse().unwrap();
    assert_eq!(t.asha().call(dispatch_api::GetJob { id: job }).await.unwrap().user, user("asha"));
    refused(t.who("ben").call(dispatch_api::GetJob { id: job }).await, "not_found");
}
