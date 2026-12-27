//! Commands, on a machine that really runs them.
use crate::*;
use base64::{Engine, prelude::BASE64_STANDARD};
use decode_api::{RegisterWorker, WorkerRow};
use dispatch_api::{Order, Report};
use std::process::Stdio;

async fn machine(t: &T, owner: &str, commands: bool) -> Id<WorkerRow> {
    let id = Id::new();
    let q = RegisterWorker { id, name: "divine".into(), address: None, fingerprint: None, system: "linux".into(), version: "0.1.0".into(), commands };
    t.who(owner).api_key_named("divine").call(q).await.unwrap();
    id
}
async fn orders(t: &T, owner: &str) -> Vec<Order> {
    let (to, mut from) = tokio::sync::mpsc::channel(100);
    let signed_in = SignedIn::ApiKey { key: Id::derived("test.key", &format!("{}/divine", user(owner))), user: user(owner) };
    let call = OutsideCall { signed_in, workspace: t.k.workspace().id(), spaces: vec![], method: "dispatch.worker.work", params: json!({}) };
    let mut all = vec![];
    let work = t.k.kernel().stream_from_outside(call, to);
    tokio::pin!(work);
    loop {
        tokio::select! {
            r = &mut work => panic!("{r:?}"),
            o = tokio::time::timeout(Duration::from_millis(200), from.recv()) => match o {
                Ok(Some(v)) if v == "still" || v["kind"] == "still" => {}
                Ok(Some(v)) => all.push(serde_json::from_value(v).unwrap()),
                _ => return all,
            },
        }
    }
}
/// Runs all that waits, in a home folder of the test. Gives how many it were.
async fn work(t: &T, owner: &str, home: &std::path::Path) -> usize {
    let all = orders(t, owner).await;
    let mut n = 0;
    for o in &all {
        let Order::Job { id, command, .. } = o else { continue };
        let report = async |at, data: &[u8], state| t.who(owner).api_key_named("divine").call(Report { id: *id, at, data: BASE64_STANDARD.encode(data), state }).await.unwrap();
        report(0, b"", Some(dispatch_api::JobState::Running)).await;
        let out = tokio::process::Command::new("bash").arg("-c").arg(command).env("HOME", home).stdin(Stdio::null()).output().await.unwrap();
        let at = report(0, &[out.stderr, out.stdout].concat(), None).await;
        report(at, b"", Some(dispatch_api::JobState::Ended { code: out.status.code() })).await;
        n += 1;
    }
    n
}
/// The agent waits for the machine, so both work at the same time.
async fn say(t: &T, owner: &str, home: &std::path::Path, text: &str) -> Vec<MessageInfo> {
    let said = t.say(text);
    tokio::pin!(said);
    loop {
        tokio::select! {
            r = &mut said => return r,
            _ = work(t, owner, home) => {}
        }
    }
}
fn folder(name: &str) -> std::path::PathBuf {
    let f = std::env::temp_dir().join(format!("membrain-{name}-{}", Id::<()>::new()));
    std::fs::create_dir_all(&f).unwrap();
    f
}

#[tokio::test(flavor = "multi_thread")]
async fn while_the_agent_waits() {
    let t = T::new().await;
    let home = folder("wait");
    let run = |command: &str| call("run_command", json!({ "command": command }));
    assert!(t.say(&run("pwd")).await[0].text.contains("has not chosen a machine"));
    let w = machine(&t, "asha", true).await;
    t.preference(|p| (p.machine, p.folder) = (Some(w), "~/of it's own".into())).await;
    let all = say(&t, "asha", &home, &format!("{}\n{}", run("pwd > where; echo made"), run("cat where; read x || echo no input"))).await;
    assert_eq!(all[0].text, format!("ok: {}/of it's own\nno input", home.display()));
    let all = say(&t, "asha", &home, &run("echo bad; exit 3")).await;
    assert_eq!(all[0].text, "ok: Error: bad\n\n[It ended with code 3.]");
    let steps = serde_json::to_string(&t.hear("asha", OpenSteps { message: Some(all[0].id) }).await.unwrap()).unwrap();
    assert!(steps.contains("[It ended with code 3.]") && steps.contains("\"failed\""), "{steps}");
    // A picture that a command made.
    let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    let send = |f: &str| call("send_message", json!({ "text": "Look", "image_files": [f] }));
    let all = say(&t, "asha", &home, &format!("{}\n{}\nsay (done)", run(&format!("echo {png} | base64 -d > 'a b.png'")), send("a b.png"))).await;
    assert_eq!((&*all[0].text, &*all[0].images[0].name), ("Look", "a b.png"));
    let all = say(&t, "asha", &home, &send("where")).await;
    assert!(all[0].text.contains("is no PNG"), "{}", all[0].text);
    let all = say(&t, "asha", &home, &send("nothing.png")).await;
    assert!(all[0].text.contains("There is no such file"), "{}", all[0].text);
    std::fs::remove_dir_all(home).unwrap();
}

/// The machine is Ben's, so the event that a command is over comes from him.
#[tokio::test(flavor = "multi_thread")]
async fn in_the_background() {
    let t = T::new().await;
    let home = folder("back");
    let w = machine(&t, "ben", true).await;
    t.preference(|p| p.machine = Some(w)).await;
    let m = t.asha().call(ListMachines {}).await.unwrap();
    assert_eq!((m[0].mine, &*m[0].name, m[0].commands), (false, "divine", true));
    let all = t.say(&format!("{}\nsay Started", call("run_command", json!({ "command": "echo say It is built", "background": true })))).await;
    assert_eq!(all.iter().map(|m| &*m.text).collect::<Vec<_>>(), ["Started"]);
    assert_eq!(work(&t, "ben", &home).await, 1);
    t.jobs().await;
    assert_eq!(t.messages().await.last().unwrap().text, "It is built");
    assert!(t.messages_of("ben").await.is_empty());
    let all = t.say(&format!("{}\n{}", call("list_commands", json!({})), call("read_command", json!({ "id": "$id" })))).await;
    assert_eq!(all[0].text, "ok: say It is built");
    // Only that of the agent itself.
    let all = t.say(&format!("{}\n{}\nsay ok", call("list_commands", json!({})), call("spawn_niri", json!({ "name": "N", "reply": false, "task": call("read_command", json!({ "id": "$id" })) })))).await;
    assert_eq!(all.len(), 1);
    assert!(t.niris().await[0].result.as_ref().unwrap().contains("You have not started such a command"));
    std::fs::remove_dir_all(home).unwrap();
}

#[tokio::test]
async fn switched_off() {
    let t = T::new().await;
    let w = machine(&t, "asha", false).await;
    t.preference(|p| p.machine = Some(w)).await;
    assert!(t.say(&call("run_command", json!({ "command": "ls" }))).await[0].text.contains("Commands are switched off"));
    t.preference(|p| p.commands = false).await;
    assert!(t.say(&call("run_command", json!({ "command": "ls" }))).await[0].text.contains("There is no tool `run_command`"));
    // All else goes on.
    assert_eq!(t.say("say fine").await[0].text, "fine");
}
