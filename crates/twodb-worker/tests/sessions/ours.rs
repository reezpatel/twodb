//! With `decode-acp` as a program, and a provider on this computer.
use crate::world::*;
use serde_json::{Value, json};
use std::{collections::HashMap, time::Duration};
use twodb_worker::sessions::*;
use worker_api::{WorkerError as E, *};

fn call(m: &[Value], name: &'static str, input: Value) -> Vec<Say> {
    vec![Say::Call(format!("c{}", m.len()), name, input)]
}
fn done(t: &str) -> Vec<Say> {
    vec![Say::Text(t.into())]
}
fn is_result(m: &[Value]) -> bool {
    m.last().unwrap()["role"] == "tool"
}
/// The programs of our agent that use this folder.
fn programs(w: &World) -> Vec<i32> {
    let data = w.path.join("sessions/decode-acp");
    crate::world::all_programs().into_iter().filter(|(_, c)| c.contains("--settings-fd") && c.contains(data.to_str().unwrap())).map(|p| p.0).collect()
}
fn kill(pid: i32) {
    rustix::process::kill_process(rustix::process::Pid::from_raw(pid).unwrap(), rustix::process::Signal::KILL).unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_turn_and_the_inspector() {
    let api = provider(|m| match last(m) {
        _ if is_result(m) => done("It says hi."),
        "/review it" => done("no prompt"),
        t if t.contains("Look at it well") => done("Reviewed."),
        _ => call(m, "shell", json!({ "command": "echo hi" })),
    });
    let mut w = World::new("").provider(&api.address);
    w.settings.prompts = vec![SavedPrompt { name: "review".into(), description: "My: \"prompt\"".into(), text: "Look at $1 well.".into() }];
    let s = w.open().await;
    let id = create(&s, &w, "decode").await;
    let model = s.info(&id).unwrap().options.into_iter().find(|o| o.id == "model").unwrap();
    assert_eq!((model.value.as_str(), model.choices.len()), ("m", 2));
    assert_eq!(model.choices.iter().map(|c| (c.context, c.thinks)).collect::<Vec<_>>(), [(Some(200_000), true), (None, false)]);
    // The key is only in the pipe.
    let p = programs(&w)[0];
    assert!(crate::world::all_programs().iter().any(|a| a.0 == p && !a.1.contains("sk-secret")));
    #[cfg(target_os = "linux")]
    for f in ["cmdline", "environ"] {
        assert!(!std::fs::read_to_string(format!("/proc/{p}/{f}")).unwrap().contains("sk-secret"));
    }
    say(&s, &id, "Say hi").await;
    let i = is(&s, &id, Status::Done).await;
    assert_eq!(told(&s, &id).await, ["user Say hi", "tool Runs `echo hi` Running", "tool Runs `echo hi` Done", "text It says hi.", "end Done"]);
    assert_eq!((i.title.as_str(), i.context.unwrap().size), ("Say hi", 200_000));
    let list = s.inspect(Inspect { session: id.clone(), request: None }).await.unwrap();
    assert_eq!((list.len(), &list[1].0["model"], &list[1].0["usage"]["input"]), (2, &json!("m"), &json!(10)));
    assert!(list[0].0.get("request").is_none());
    let one = s.inspect(Inspect { session: id.clone(), request: Some(list[1].0["id"].as_str().unwrap().into()) }).await.unwrap();
    assert_eq!(one[0].0["request"], api.seen.lock().unwrap()[1]);
    // The saved prompt is one of its commands.
    let c = Commands { agent: "decode".into(), folder: w.folder(), session: Some(id.clone()) };
    let c: Vec<_> = s.commands(c).await.unwrap().into_iter().filter(|c| c.name == "review" || c.name == "compact").collect();
    assert!(c.len() == 2 && c.iter().any(|c| c.description == "My: \"prompt\""), "{c:?}");
    say(&s, &id, "/review it").await;
    until(&s, &id, "reviewed", |i| i.status == Status::Done && i.last > 5).await;
    assert_eq!(told(&s, &id).await[5..], ["user /review it", "text Reviewed.", "end Done"]);
    // Other settings: a new program, which goes on with the session.
    let mut other = s.settings();
    other.decode.insert("model".into(), json!("other"));
    s.change_settings(other).await;
    say(&s, &id, "/review it").await;
    until(&s, &id, "again", |i| i.status == Status::Done && i.last > 8).await;
    assert_eq!(api.seen.lock().unwrap().last().unwrap()["model"], "other");
    assert_ne!(programs(&w), [p]);
    let i = s.set_option(SetOption { session: id.clone(), option: "model".into(), value: "m".into() }).await.unwrap();
    assert_eq!(i.options.iter().find(|o| o.id == "model").unwrap().value, "m");
    s.delete(&id).await.unwrap();
    s.close().await;
    assert!(programs(&w).is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn questions_and_sleep() {
    let api = provider(|m| match last(m) {
        "ask" => call(m, "ask_user", json!({ "questions": [{ "question": "Which?", "options": ["red", "blue"] }] })),
        "sleep" => call(m, "sleep", json!({ "seconds": 600, "reason": "for the build" })),
        t => done(&format!("got {}", t.replace('\n', " "))),
    });
    let mut w = World::new("").provider(&api.address);
    let mut s = w.open().await;
    let id = create(&s, &w, "decode").await;
    say(&s, &id, "ask").await;
    // The worker is started again twice while the question waits.
    for _ in 0..2 {
        let i = is(&s, &id, Status::Waiting).await;
        assert_eq!(i.about.as_deref(), Some("Which?"));
        s.close().await;
        s = w.open().await;
        until(&s, &id, "asked again", |i| i.status == Status::Waiting).await;
    }
    let all = log(&s, &id).await;
    let cards: Vec<_> = all.iter().filter_map(|i| if let LogItem::Question(q) = i { Some(q.clone()) } else { None }).collect();
    assert_eq!(cards.len(), 1, "{:?}", short(&all));
    // Right after the start, before the agent asked again.
    let given = vec![Answered { field: "question_0".into(), chosen: vec!["blue".into()], own: "please".into() }];
    s.answer(AnswerQuestion { session: id.clone(), question: cards[0].question.clone(), answers: given }, Some("Mac".into())).await.unwrap();
    is(&s, &id, Status::Done).await;
    let all = told(&s, &id).await;
    let text = all.iter().find(|t| t.starts_with("text")).unwrap();
    assert!(text.contains("blue") && text.contains("please"), "{all:?}");
    assert_eq!(all.iter().filter(|t| t.starts_with("end")).count(), 1);

    say(&s, &id, "sleep").await;
    let i = is(&s, &id, Status::Sleeping).await;
    let until_ = i.until.unwrap();
    assert_eq!(i.about.as_deref(), Some("for the build"));
    // It sleeps on after a new start.
    s.close().await;
    s = w.open().await;
    until(&s, &id, "sleeps on", |i| i.status == Status::Sleeping && i.until == Some(until_)).await;
    let woken = async { while s.wake(&id).await.is_err() { tokio::time::sleep(Duration::from_millis(20)).await } };
    soon("wake", woken).await;
    is(&s, &id, Status::Done).await;
    let all = told(&s, &id).await;
    assert!(all.contains(&"note The sleep was ended early.".to_owned()), "{all:?}");
    assert_eq!(all.iter().filter(|t| t.starts_with("end")).count(), 2);

    // Away: the model hears that nobody was there.
    w.settings.away = true;
    s.change_settings(w.settings.clone()).await;
    say(&s, &id, "ask").await;
    until(&s, &id, "away", |i| i.status == Status::Done && i.last > all.len() as u64).await;
    let all = told(&s, &id).await;
    assert!(all.contains(&"answered Away mode".to_owned()) && all[all.len() - 2].contains("away"), "{all:?}");
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn killed_while_it_works() {
    // The third request hangs until the file is there.
    let api = provider(|m| {
        let runs = m.iter().filter(|m| m["role"] == "tool").count();
        let folder = m[0]["content"].as_str().unwrap().split_whitespace().find(|t| t.contains("/work")).unwrap().trim_matches(['`', '.', ',']).to_owned();
        match runs {
            0 | 1 => vec![Say::Text(format!("Step {runs}.")), Say::Call(format!("c{runs}"), "shell", json!({ "command": format!("echo {runs} >> ran") }))],
            _ if !std::path::Path::new(&folder).join("../go").exists() => vec![Say::Hang("half a rep")],
            _ => done("All done."),
        }
    });
    let w = World::new("").provider(&api.address);
    let s = w.open().await;
    let id = create(&s, &w, "decode").await;
    let mut o = s.open_session(OpenSession { session: id.clone(), after: 0, most: None }).await.unwrap();
    say(&s, &id, "Work").await;
    let mut seen = vec![];
    let mut live = String::new();
    // Killed twice at the same place.
    for i in 0..2 {
        let hung = async {
            loop {
                match o.next().await.unwrap().unwrap() {
                    OpenPiece::Log { entries, .. } => seen.extend(entries),
                    OpenPiece::Live { text, .. } => {
                        live.push_str(&text);
                        if live.ends_with("half a rep") {
                            break;
                        }
                    }
                    _ => {}
                }
            }
        };
        soon("the third request", hung).await;
        live.clear();
        if i == 1 {
            w.touch("go");
        }
        programs(&w).into_iter().for_each(kill);
    }
    is(&s, &id, Status::Done).await;
    let all = told(&s, &id).await;
    let tool = |n: usize| ["Running", "Done"].map(|s| format!("tool Runs `echo {n} >> ran` {s}"));
    let mut expected = vec!["user Work".to_owned(), "text Step 0.".into()];
    expected.extend(tool(0));
    expected.push("text Step 1.".into());
    expected.extend(tool(1));
    expected.extend(["text All done.".into(), "end Done".into()]);
    assert_eq!(all, expected);
    assert_eq!(std::fs::read_to_string(w.path.join("work/ran")).unwrap(), "0\n1\n");
    // The same call has the same id before and after.
    let calls: HashMap<String, usize> = log(&s, &id).await.iter().filter_map(|i| if let LogItem::Tool(t) = i { Some(t.call.clone()) } else { None }).fold(HashMap::new(), |mut a, c| {
        *a.entry(c).or_default() += 1;
        a
    });
    assert!(calls.len() == 2 && calls.values().all(|n| *n == 2), "{calls:?}");
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_worker_leaves_in_the_middle() {
    let api = provider(|m| if is_result(m) { done("Finished.") } else { call(m, "shell", json!({ "command": "echo x >> ran; while [ ! -e ../go ]; do sleep 0.05; done; echo y" })) });
    let w = World::new("").provider(&api.address);
    let s = w.open().await;
    let id = create(&s, &w, "decode").await;
    say(&s, &id, "Work").await;
    let ran = w.path.join("work/ran");
    soon("it runs", async { while !exists(&ran) { tokio::time::sleep(Duration::from_millis(10)).await } }).await;
    say(&s, &id, "And then this").await;
    s.close().await;
    w.touch("go");
    let s = w.open().await;
    assert_eq!(s.info(&id).unwrap().status, Status::Working);
    let i = until(&s, &id, "both", |i| i.status == Status::Done).await;
    assert!(i.queue.is_empty());
    let all = told(&s, &id).await;
    assert_eq!(all.iter().filter(|t| t.starts_with("end Done")).count(), 2, "{all:?}");
    assert_eq!(all.iter().filter(|t| t.starts_with("user")).count(), 2);
    // Nothing ran twice.
    assert_eq!(std::fs::read_to_string(&ran).unwrap().lines().count(), 2);
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_reply_that_breaks_off() {
    let first = std::sync::atomic::AtomicBool::new(true);
    let api = provider(move |_| if first.swap(false, std::sync::atomic::Ordering::SeqCst) { vec![Say::Break("Half of")] } else { done("Whole.") });
    let w = World::new("").provider(&api.address);
    let s = w.open().await;
    let id = create(&s, &w, "decode").await;
    let mut o = s.open_session(OpenSession { session: id.clone(), after: 0, most: None }).await.unwrap();
    say(&s, &id, "Hi").await;
    let (mut half, mut void) = (None, false);
    let seen = async {
        loop {
            match o.next().await.unwrap().unwrap() {
                OpenPiece::Live { of, text, .. } if text == "Half of" => half = Some(of),
                OpenPiece::Void { of } => void |= half.as_ref().is_some_and(|h| of.contains(h)),
                OpenPiece::Log { entries, .. } if entries.iter().any(|e| matches!(e.item, LogItem::End { .. })) => return,
                _ => {}
            }
        }
    };
    let (_, again) = tokio::join!(soon("the end", seen), until(&s, &id, "asked again", |i| i.retrying));
    assert!(void && again.status == Status::Working);
    assert!(!until(&s, &id, "done", |i| i.status == Status::Done).await.retrying);
    let all = told(&s, &id).await;
    assert!(all[1].contains("The model is asked again") && all.len() == 4, "{all:?}");
    assert_eq!(all[2..], ["text Whole.", "end Done"]);
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn pokes_and_stop() {
    let api = provider(|m| match last(m) {
        "hang" => vec![Say::Hang("I think")],
        t => done(&format!("got {}", t.replace('\n', " "))),
    });
    let w = World::new("").provider(&api.address);
    let s = w.open().await;
    let id = create(&s, &w, "decode").await;
    let add = |s: &Sessions, prompt: &str, when, times| {
        let (s, q) = (s.clone(), AddPoke { session: id.clone(), prompt: prompt.into(), when, times });
        async move { s.add_poke(q).await }
    };
    // It may be given before the list comes.
    assert!(add(&s, "P1", PokeWhen::Now, 1).await.unwrap().len() < 2);
    until(&s, &id, "the first poke", |i| i.status == Status::Done && i.pokes == 0).await;
    let all = told(&s, &id).await;
    assert_eq!(all, ["poke [Poke 1 of 1]\nP1", "text got [Poke 1 of 1] P1", "end Done"]);
    let far = add(&s, "far", PokeWhen::Cron { cron: "0 9 * * *".into(), zone: "Asia/Kolkata".into() }, 5).await.unwrap().remove(0);
    assert_eq!(far.when, "every day at 9:00 (Asia/Kolkata)");
    say(&s, &id, "hang").await;
    until(&s, &id, "works", |i| i.status == Status::Working && i.last > 3).await;
    soon("asked", async { while api.seen.lock().unwrap().len() < 2 { tokio::time::sleep(Duration::from_millis(5)).await } }).await;
    say(&s, &id, "waits").await;
    s.cancel(&id).await.unwrap();
    is(&s, &id, Status::Stopped).await;
    until(&s, &id, "paused", |i| i.pokes == 1 && i.next_poke.is_none()).await;
    assert_eq!(s.info(&id).unwrap().queue.len(), 1);
    say(&s, &id, "more").await;
    until(&s, &id, "goes on", |i| i.status == Status::Done && i.next_poke.is_some()).await;
    let all = told(&s, &id).await;
    assert!(all[all.len() - 2].contains("waits") && all[all.len() - 2].contains("more"), "{all:?}");
    s.change_poke(ChangePoke { session: id.clone(), id: far.id, change: PokeChange::Delete }).await.unwrap();
    // The worker starts the agent when one is due.
    let n = s.info(&id).unwrap().last;
    add(&s, "P2", PokeWhen::After { ms: 2000 }, 1).await.unwrap();
    s.close().await;
    let s = w.open().await;
    assert!(programs(&w).is_empty());
    until(&s, &id, "the second poke", |i| i.status == Status::Done && i.last == n + 3 && i.pokes == 0).await;
    assert!(told(&s, &id).await[n as usize].contains("P2"));
    s.archive(Archive { session: id.clone(), archived: true }).await.unwrap();
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn sub_agents() {
    let api = provider(|m| match last(m) {
        "go" => call(m, "spawn_subagent", json!({ "task": "the task", "title": "Helper" })),
        "the task" => call(m, "shell", json!({ "command": "echo in the kid" })),
        t if is_result(m) && t.contains("in the kid") => done("kid done"),
        _ if m.iter().any(|m| m.to_string().contains("wait_subagent")) => done("parent done"),
        _ => call(m, "wait_subagent", json!({})),
    });
    let w = World::new("").provider(&api.address);
    let s = w.open().await;
    let id = create(&s, &w, "decode").await;
    say(&s, &id, "go").await;
    is(&s, &id, Status::Done).await;
    let kid = s.list(false).into_iter().find(|k| k.parent.as_ref() == Some(&id)).unwrap();
    let kid = is(&s, &kid.id, Status::Done).await;
    assert_eq!(kid.title, "Helper");
    assert_eq!(s.quota(&kid.id).await.unwrap(), s.quota(&id).await.unwrap());
    assert!(s.quota(&kid.id).await.unwrap().is_some());
    assert!(s.set_tag(SetTag { session: kid.id.clone(), tag: Some(Tag::Done) }).await.is_err());
    let log_ = told(&s, &kid.id).await;
    assert_eq!((log_[0].as_str(), log_[log_.len() - 2].as_str(), log_[log_.len() - 1].as_str()), ("task the task", "text kid done", "end Done"), "{log_:?}");
    let all = log(&s, &id).await;
    let child = all.iter().find_map(|i| if let LogItem::Child { session, call, .. } = i { Some((session.clone(), call.clone())) } else { None }).unwrap();
    let spawn = all.iter().find_map(|i| if let LogItem::Tool(t) = i { Some(t.call.clone()) } else { None }).unwrap();
    assert_eq!(child, (kid.id.clone(), Some(spawn)));
    // Nothing comes twice after a new start.
    let before = (told(&s, &id).await, log_);
    s.close().await;
    let s = w.open().await;
    let n = before.0.len() as u64;
    say(&s, &id, "and?").await;
    until(&s, &id, "one more", |i| i.status == Status::Done && i.last > n).await;
    assert_eq!((told(&s, &id).await[..before.0.len()].to_vec(), told(&s, &kid.id).await), before);
    assert_eq!(s.list(false).len(), 2);
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn without_commands() {
    let api = provider(|_| done("Hello."));
    let mut w = World::new("").provider(&api.address);
    w.settings.commands = false;
    let s = w.open().await;
    let id = create(&s, &w, "decode").await;
    say(&s, &id, "Hi").await;
    is(&s, &id, Status::Done).await;
    let q = api.seen.lock().unwrap()[0].clone();
    // The tool stays, and says that it does nothing.
    let shell = q["tools"].as_array().unwrap().iter().find(|t| t["function"]["name"] == "shell").unwrap();
    assert!(shell["function"]["description"].as_str().unwrap().starts_with("Commands are switched off here."), "{shell}");
    let q = AddPoke { session: id.clone(), prompt: "x".into(), when: PokeWhen::Command { command: "true".into(), every: 5000 }, times: 1 };
    assert!(matches!(s.add_poke(q).await, Err(E::CommandsOff)));
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn what_is_left_on_the_account() {
    let api = provider(|_| done("Hello."));
    let w = World::new("").provider(&api.address);
    let mut s = w.open().await;
    let id = create(&s, &w, "decode").await;
    let q = s.quota(&id).await.unwrap().unwrap();
    assert_eq!((q.model.as_str(), q.account.as_str(), q.limits[0].name.as_str(), q.limits[0].used, q.checked), ("m", "one", "Week", Some(42.0), Some(5)));
    s.set_option(SetOption { session: id.clone(), option: "model".into(), value: "other".into() }).await.unwrap();
    assert_eq!(s.quota(&id).await.unwrap(), None);
    s.set_option(SetOption { session: id.clone(), option: "model".into(), value: "m".into() }).await.unwrap();
    // Also when the worker has just started, and the session is not open at the agent.
    s.close().await;
    s = w.open().await;
    assert_eq!(s.quota(&id).await.unwrap().unwrap().account, "one");
    assert_eq!(s.quota("x").await.unwrap_err(), E::SessionMissing);
    s.close().await;
}
