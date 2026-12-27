//! Workers of Nora.
use crate::{model::asked, *};

fn spawn(name: &str, task: &str, reply: bool, more: Value) -> String {
    let mut v = json!({ "name": name, "task": task, "reply": reply });
    v.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    call("spawn_niri", v)
}

#[tokio::test]
async fn with_a_result() {
    let t = T::new().await;
    // The result of the Niri is what Nora reads next.
    let all = t.say(&format!("{}\nsay It works on it", spawn("Compare plans", "say say Plan B is best", true, json!({})))).await;
    assert_eq!(all.iter().map(|m| &*m.text).collect::<Vec<_>>(), ["It works on it", "Plan B is best"]);
    let n = &t.niris().await[0];
    assert_eq!((&*n.name, &*n.task, n.status, n.result.as_deref(), n.unread, n.reply), ("Compare plans", "say say Plan B is best", Status::Done, Some("say Plan B is best"), true, true));
    assert_eq!((all[0].after.as_ref(), all[1].after.as_ref().map(|a| (&*a.name, &*a.id))), (None, Some(("Compare plans", &*n.id.to_string()))));
    // It is told that it is a Niri, and has no Niris of its own.
    let q = asked("say say Plan B is best").into_iter().find(|q| q["messages"][0]["content"].as_str().unwrap().starts_with("You are a Niri")).unwrap();
    let tools: Vec<_> = q["tools"].as_array().unwrap().iter().map(|t| t["function"]["name"].as_str().unwrap()).collect();
    assert!(tools.contains(&"call_tool") && !tools.contains(&"spawn_niri") && !tools.contains(&"send_message"), "{tools:?}");

    // The user goes on with it, and Nora hears of the new result.
    t.asha().call(Clarify { niri: n.id, message: "m1".into(), parts: vec![PromptPart::Text { text: "say say Plan C after all".into() }] }).await.unwrap();
    t.jobs().await;
    assert_eq!(t.messages().await.last().unwrap().text, "Plan C after all");
    let n = &t.niris().await[0];
    t.asha().call(NiriSeen { niri: n.id, n: n.last }).await.unwrap();
    assert!(!t.niris().await[0].unread);
    let log = serde_json::to_string(&t.hear("asha", OpenNiri { niri: n.id, after: 0, most: None }).await.unwrap()).unwrap();
    assert!(log.contains("Plan B is best") && log.contains("Plan C after all"), "{log}");

    // Nora too, and she looks at it.
    let all = t.say(&format!("{}\n{}\nsay Told it", call("list_niris", json!({})), call("send_to_niri", json!({ "id": "$id", "text": "say say Plan D" })))).await;
    assert_eq!(all.iter().map(|m| &*m.text).collect::<Vec<_>>(), ["Told it", "Plan D"]);
    let all = t.say(&format!("{}\n{}", call("list_niris", json!({})), call("read_niri", json!({ "id": "$id", "steps": true })))).await;
    assert!(all[0].text.contains("Compare plans") && all[0].text.contains("Plan D"), "{}", all[0].text);
}

#[tokio::test]
async fn fire_and_forget() {
    let t = T::new().await;
    let all = t.say(&format!("{}\nsay Started", spawn("Quiet", "say done alone", false, json!({})))).await;
    assert_eq!(all.iter().map(|m| &*m.text).collect::<Vec<_>>(), ["Started"]);
    assert_eq!((t.niris().await[0].status, t.niris().await[0].unread), (Status::Done, true));
    // The user is told of a failure, and Nora is not.
    let all = t.say(&format!("{}\nsay Started", spawn("Broken", "fail", false, json!({})))).await;
    assert_eq!(all.len(), 1);
    t.k.wait(Duration::from_secs(3));
    t.jobs().await;
    assert!(format!("{:?}", t.k.kernel().pushed()).contains("Broken has failed"));
    // With a result, she is.
    let all = t.say(&format!("{}\nsay Started", spawn("Broken too", "fail", true, json!({})))).await;
    assert!(all.len() == 2 && all[1].after.is_some(), "{all:?}");
}

#[tokio::test]
async fn questions_and_stop() {
    let t = T::new().await;
    t.say(&format!("{}\nsay Started", spawn("Asker", "ask Red or blue?\nsay say Blue it is", true, json!({})))).await;
    let n = t.niris().await[0].clone();
    assert_eq!((n.status, n.about.as_deref()), (Status::Waiting, Some("Red or blue?")));
    // Nora can see what it asks, and stops it. She knows that herself, so no result comes.
    let before = t.messages().await.len();
    let all = t.say(&format!("{}\n{}\n{}\nsay Stopped it", call("list_niris", json!({})), call("read_niri", json!({ "id": "$id" })), call("stop_niri", json!({ "id": "$id" })))).await;
    assert_eq!(all.iter().map(|m| &*m.text).collect::<Vec<_>>(), ["Stopped it"]);
    assert_eq!((t.niris().await[0].status, t.messages().await.len()), (Status::Stopped, before + 2));

    // Stopped by the user, she hears of it.
    t.asha().call(Clarify { niri: n.id, message: "m".into(), parts: vec![PromptPart::Text { text: "ask Sure?".into() }] }).await.unwrap();
    t.jobs().await;
    let log = t.hear("asha", OpenNiri { niri: n.id, after: 0, most: None }).await.unwrap();
    let text = serde_json::to_string(&log).unwrap();
    assert!(text.contains("Sure?"), "{text}");
    t.asha().call(StopNiri { niri: n.id }).await.unwrap();
    t.jobs().await;
    let last = t.messages().await.last().unwrap().clone();
    assert!(last.nora && last.after.is_some());
}

#[tokio::test]
async fn templates_and_limits() {
    let t = T::new().await;
    let one = TemplateInfo {
        id: Id::new(), revision: 0, name: "Researcher".into(), description: "Finds things out".into(), instructions: "Name your sources.".into(), model: "fake/small".into(), effort: Some(Effort::High),
        tools: vec!["tacktick.ticket.*".into()], commands: false, rounds: Some(3), minutes: None, enabled: true,
    };
    t.asha().call(SaveTemplate { template: one }).await.unwrap();
    t.say(&format!("{}\nsay ok", spawn("R", &format!("{}\n{}\nsay done", use_tool("tacktick.start", json!({})), call("run_command", json!({ "command": "ls" }))), true, json!({ "template": "researcher" })))).await;
    let n = t.niris().await[0].clone();
    assert_eq!((n.template.as_deref(), &*n.model), (Some("Researcher"), "fake/small"));
    let d = t.asha().call(GetNiri { niri: n.id }).await.unwrap();
    assert_eq!((&*d.instructions, d.spaces, d.tools, d.machine, d.input), ("Name your sources.", vec!["Work".to_string()], vec!["tacktick.ticket.*".to_string()], None, 3000));
    let log = serde_json::to_string(&t.hear("asha", OpenNiri { niri: n.id, after: 0, most: None }).await.unwrap()).unwrap();
    assert!(log.contains("There is no method `tacktick.start`") && log.contains("There is no tool `run_command`"), "{log}");
    // It cannot get more than the template allows.
    let all = t.say(&spawn("X", "say x", true, json!({ "template": "Researcher", "tools": ["cord.*"] }))).await;
    assert!(all[0].text.contains("does not allow"), "{}", all[0].text);
    let all = t.say(&spawn("X", "say x", true, json!({ "template": "Nobody" }))).await;
    assert!(all[0].text.contains("only: Researcher"), "{}", all[0].text);
    // Three rounds, and then it is over.
    let list = use_tool("tacktick.ticket.none", json!({}));
    let task: String = (0..6).map(|i| format!("{}\n", list.replace("none", &format!("n{i}")))).collect();
    t.say(&format!("{}\nsay ok", spawn("Long", &task, false, json!({ "template": "Researcher" })))).await;
    let n = t.niris().await.into_iter().find(|n| n.name == "Long").unwrap();
    assert_eq!(n.status, Status::Failed, "{n:?}");
}

#[tokio::test]
async fn archive_and_access() {
    let t = T::new().await;
    t.say(&format!("{}\nsay ok", spawn("Old", "say x", false, json!({})))).await;
    t.say(&format!("{}\nsay ok", spawn("Waits", "ask what?", false, json!({})))).await;
    let old = t.niris().await.into_iter().find(|n| n.name == "Old").unwrap();
    for e in [
        code(t.who("ben").call(GetNiri { niri: old.id }).await),
        code(t.who("ben").call(StopNiri { niri: old.id }).await),
        code(t.who("ben").call(Clarify { niri: old.id, message: "x".into(), parts: vec![PromptPart::Text { text: "say x".into() }] }).await),
        code(t.hear("ben", OpenNiri { niri: old.id, after: 0, most: None }).await),
        // The conversation of Nora is no Niri.
        code(t.asha().call(StopNiri { niri: Id::derived("membrain.nora", &user("asha").to_string()) }).await),
    ] {
        assert_eq!(e, "membrain.not_found");
    }
    let names = |all: Vec<NiriInfo>| all.into_iter().map(|n| n.name).collect::<Vec<_>>();
    assert_eq!(names(t.niris().await), ["Waits", "Old"]);
    t.k.wait(Duration::from_secs(15 * 24 * 3600));
    assert_eq!(names(t.niris().await), ["Waits"]);
    let archived = async || t.asha().call(ListNiris { show: NiriShow::Archived, search: String::new(), most: 10 }).await.unwrap().niris;
    assert_eq!(names(archived().await), ["Old"]);
}

/// All of them work at the same time, and other work goes on.
#[tokio::test(flavor = "multi_thread")]
async fn many_at_once() {
    let t = T::new().await;
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let kernel = t.k.kernel().clone();
    let running = tokio::spawn(async move { kernel.run(async { drop(stopped.await) }).await });
    let script: String = (0..40).map(|i| spawn(&format!("N{i}"), "slow", false, json!({})) + "\n").collect();
    t.say_as("asha", &format!("{script}say all")).await;
    let start = std::time::Instant::now();
    while t.niris().await.iter().filter(|n| n.status == Status::Done).count() < 40 {
        assert!(start.elapsed() < Duration::from_secs(25), "{:?}", t.niris().await.iter().map(|n| n.status).collect::<Vec<_>>());
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    stop.send(()).unwrap();
    running.await.unwrap();
}

const FOLDER: &str = "MEMBRAIN_TEST_FOLDER";
const MANY: usize = 40;
/// Only runs when it is started below: the server that is killed in the middle, or the one after it.
#[test]
fn child() {
    let Ok(folder) = std::env::var(FOLDER) else { return };
    let folder = std::path::PathBuf::from(folder);
    let again = folder.join("data").exists();
    tokio::runtime::Runtime::new().unwrap().block_on(async {
        std::sync::LazyLock::force(&crate::model::FAKE);
        let t = T { k: TestKernel::start_in(&folder.join("data"), plugins).await };
        // The provider is a part of this program, so it has another address each time.
        for c in t.asha().call(tworouter_api::ListConnections {}).await.unwrap() {
            t.asha().call(tworouter_api::DeleteConnection { id: c.id }).await.unwrap();
        }
        t.set_up().await;
        let kernel = t.k.kernel().clone();
        tokio::spawn(async move { kernel.run(std::future::pending()).await });
        let began = std::time::Instant::now();
        if !again {
            let spawns: Vec<_> = (0..MANY).map(|i| spawn(&format!("Of many {i}"), &format!("wait 600\nwait 600\nsay result {i}."), false, json!({}))).collect();
            t.say_as("asha", &(spawns.join("\n") + "\nsay all began")).await;
            // Some have worked for a while then, some have just begun, and some are not there yet.
            while t.niris().await.len() < 30 {
                assert!(began.elapsed() < Duration::from_secs(60));
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            std::process::abort();
        }
        loop {
            let all = t.niris().await;
            if all.len() == MANY && all.iter().all(|n| n.status == Status::Done) && t.messages().await.iter().any(|m| m.text == "all began") {
                break;
            }
            assert!(began.elapsed() < Duration::from_secs(120), "{:?}", all.iter().map(|n| (&n.name, n.status, &n.about)).collect::<Vec<_>>());
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        for n in t.niris().await {
            let i = n.name.rsplit(' ').next().unwrap();
            assert_eq!(n.result.as_deref(), Some(&*format!("result {i}.")));
        }
        assert_eq!(t.messages().await.len(), 2, "what the user said, and one answer");
    });
}
/// A server that is killed in the middle of the work of many loses nothing and says nothing twice.
#[test]
fn killed_in_the_middle() {
    let folder = tempfile::tempdir().unwrap();
    let run = || std::process::Command::new(std::env::current_exe().unwrap()).args(["niris::child", "--exact", "--nocapture"]).env(FOLDER, folder.path()).output().unwrap();
    let first = run();
    assert_eq!(first.status.code(), None, "{}", String::from_utf8_lossy(&first.stderr));
    let second = run();
    assert!(second.status.success(), "{}", String::from_utf8_lossy(&second.stderr));
}
