//! With an agent that is not ours.
use crate::world::*;
use serde_json::{Value, json};
use std::time::Duration;
use twodb_worker::sessions::*;
use worker_api::{WorkerError as E, *};

fn text(t: &str) -> PromptPart {
    PromptPart::Text { text: t.into() }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_turn() {
    let w = World::new("resume");
    let s = w.open().await;
    let id = create(&s, &w, "odd").await;
    let new = s.info(&id).unwrap();
    assert_eq!((new.status, new.last, new.options[0].id.as_str()), (Status::New, 0, "model"));
    say(&s, &id, "think hm\nsay one two three\ntool build it\nusage\ntitle Theirs\nsay end").await;
    let i = is(&s, &id, Status::Done).await;
    let all = log(&s, &id).await;
    let expected = ["thinking hm", "text one two three", "tool build it Pending", "tool build it Running", "tool build it Done", "text end", "end Done"];
    assert_eq!(short(&all)[1..], expected, "{:?}", short(&all));
    assert_eq!((i.title.as_str(), i.context.unwrap().cost), ("Theirs", Some(0.5)));
    let calls: Vec<_> = all.iter().filter_map(|i| if let LogItem::Tool(t) = i { Some(t) } else { None }).collect();
    assert!(calls.iter().all(|t| t.call == calls[0].call) && calls[1].content.is_empty());
    assert_eq!(calls[2].content, [ToolContent::Diff { path: "/x/a.txt".into(), before: Some("a".into()), after: "b".into() }]);
    assert_eq!((calls[2].files[0].as_str(), calls[2].kind.as_str()), ("/x/a.txt", "execute"));
    // The next turn has other ids, also if the agent does not say any.
    say(&s, &id, "say again").await;
    until(&s, &id, "twice", |i| i.last > all.len() as u64 && i.status == Status::Done).await;
    let ids: Vec<String> = log(&s, &id).await.iter().filter_map(|i| if let LogItem::Text { of, .. } = i { Some(of.clone()) } else { None }).collect();
    assert_eq!(ids.iter().collect::<std::collections::HashSet<_>>().len(), 3);
    assert!(w.near.log.lock().unwrap().contains(&"used /x/a.txt".to_owned()));
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn ways_to_end() {
    let w = World::new("resume");
    let s = w.open().await;
    let id = create(&s, &w, "odd").await;
    for (say_, status, about) in [
        ("refuse", Status::Failed, Some("The model refused to answer.")),
        ("error", Status::Failed, Some("Internal error: the model is gone")),
        ("signin", Status::Failed, Some("You are not signed in at this agent: Authentication required")),
        // By a new program, which knows of a sign-in since then.
        ("begin work\nsay x", Status::Done, None),
        ("odd\nsay still here", Status::Done, None),
        ("late", Status::Done, None),
    ] {
        let last = s.info(&id).unwrap().last;
        say(&s, &id, say_).await;
        let i = until(&s, &id, say_, |i| i.last > last + 1 && !matches!(i.status, Status::Working)).await;
        assert_eq!((i.status, i.about.as_deref()), (status, about), "{say_}");
    }
    assert_eq!(w.got("start").len(), 2);
    // What came after the end is not lost, and changes nothing.
    let done = async {
        while !told(&s, &id).await.contains(&"text after the end".to_owned()) {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    };
    soon("the late text", done).await;
    assert_eq!(s.info(&id).unwrap().status, Status::Done);
    // A tool without an end does not run for ever.
    assert!(told(&s, &id).await.contains(&"tool work Failed".to_owned()));

    // It ends in the middle: what it said is kept, and the next message starts it again.
    say(&s, &id, "say half\nbegin x\ndie").await;
    let i = is(&s, &id, Status::Failed).await;
    assert!(i.about.as_ref().unwrap().contains("I am broken"), "{i:?}");
    let all = told(&s, &id).await;
    assert_eq!(all[all.len() - 3..all.len() - 1], ["tool x Running", "tool x Failed"]);
    say(&s, &id, "say back").await;
    is(&s, &id, Status::Done).await;
    assert_eq!((w.got("start").len(), w.got("session/resume").len(), w.got("session/new").len()), (3, 2, 1));
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn stop_and_queue() {
    let w = World::new("resume");
    let s = w.open().await;
    let id = create(&s, &w, "odd").await;
    say(&s, &id, "hang").await;
    until(&s, &id, "sent", |_| w.texts().len() == 1).await;
    for t in ["say a", "say b", "say c"] {
        assert_eq!(say_as(&s, &id, t, t).await.status, Status::Working);
    }
    // Sent twice, it counts once.
    assert_eq!(say_as(&s, &id, "say a", "say a").await.queue.len(), 3);
    s.change_queue(ChangeQueue { session: id.clone(), id: "say b".into(), parts: vec![text("say B")] }).await.unwrap();
    s.change_queue(ChangeQueue { session: id.clone(), id: "say c".into(), parts: vec![] }).await.unwrap();
    assert!(matches!(s.change_queue(ChangeQueue { session: id.clone(), id: "say c".into(), parts: vec![] }).await, Err(E::Missing { .. })));
    // Stopped: what waits is not sent.
    s.cancel(&id).await.unwrap();
    let i = is(&s, &id, Status::Stopped).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!((i.queue.len(), w.texts().len()), (2, 1));
    // The next message sends everything as one.
    say(&s, &id, "hang").await;
    until(&s, &id, "sent", |_| w.texts().len() == 2).await;
    assert_eq!(w.texts()[1], "say a\n\nsay B\n\nhang");
    say(&s, &id, "say now").await;
    s.send_now(&id).await.unwrap();
    is(&s, &id, Status::Done).await;
    let all = told(&s, &id).await;
    assert_eq!(all[all.len() - 4..], ["end Stopped", "user say now", "text now", "end Done"]);
    // Also after the message was sent long ago.
    assert_eq!(say_as(&s, &id, "say a", "say a").await.status, Status::Done);
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn one_that_never_answers() {
    let w = World::new("resume");
    let s = w.open().await;
    let id = create(&s, &w, "odd").await;
    say(&s, &id, "say x\ndeaf").await;
    until(&s, &id, "sent", |_| !w.texts().is_empty()).await;
    say(&s, &id, "say after").await;
    testing::set_patience(Duration::from_secs(2));
    s.send_now(&id).await.unwrap();
    is(&s, &id, Status::Done).await;
    testing::set_patience(Duration::ZERO);
    let all = told(&s, &id).await;
    assert!(all.contains(&"end Stopped The agent did not react.".to_owned()) && all.contains(&"text after".to_owned()), "{all:?}");
    assert_eq!(w.got("start").len(), 2);
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn two_sessions_at_once() {
    let w = World::new("resume");
    let s = w.open().await;
    let (a, b) = (create(&s, &w, "odd").await, create(&s, &w, "odd").await);
    say(&s, &a, "say first\ngo a\nsay A").await;
    say(&s, &b, "say B").await;
    is(&s, &b, Status::Done).await;
    assert_eq!(s.info(&a).unwrap().status, Status::Working);
    assert_eq!(s.working_in(&w.folder()), std::slice::from_ref(&a));
    assert_eq!(s.working_in(w.path.to_str().unwrap()).len(), 1);
    assert!(s.working_in("/somewhere").is_empty());
    w.touch("a");
    is(&s, &a, Status::Done).await;
    assert_eq!(told(&s, &a).await[1..], ["text firstA", "end Done"]);
    assert_eq!(told(&s, &b).await[1..], ["text B", "end Done"]);
    // One process for both.
    assert_eq!(w.got("start").len(), 1);
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn questions() {
    let w = World::new("resume");
    let s = w.open().await;
    let id = create(&s, &w, "odd").await;
    say(&s, &id, "ask Color?").await;
    let i = is(&s, &id, Status::Waiting).await;
    assert_eq!(i.about.as_deref(), Some("Color?"));
    let card = |all: Vec<LogItem>| all.into_iter().filter_map(|i| if let LogItem::Question(q) = i { Some(q) } else { None }).next_back().unwrap();
    let q = card(log(&s, &id).await);
    assert!(q.fields.len() == 1 && q.fields[0].own && q.fields[0].options.len() == 2);
    let answer = |q: &QuestionCard, chosen: &str| AnswerQuestion {
        session: id.clone(), question: q.question.clone(), answers: vec![Answered { field: "question_0".into(), chosen: vec![chosen.into()], own: "mine".into() }],
    };
    assert!(matches!(s.answer(answer(&q, "green"), None).await, Err(E::Wrong { .. })));
    // Two at once: one counts.
    let (x, y) = tokio::join!(s.answer(answer(&q, "red"), Some("phone".into())), s.answer(answer(&q, "blue"), Some("phone".into())));
    assert!(x.is_ok() != y.is_ok() && [x, y].contains(&Err(E::QuestionOver)));
    is(&s, &id, Status::Done).await;
    let all = told(&s, &id).await;
    let color = if all[3].contains("red") { "red" } else { "blue" };
    assert_eq!(all[2..], ["answered phone", &format!(r#"text answer accept {{"question_0":"{color}","question_0_custom":"mine"}}"#), "end Done"]);
    // Stopped while it waits.
    say(&s, &id, "ask Again?").await;
    is(&s, &id, Status::Waiting).await;
    s.cancel(&id).await.unwrap();
    is(&s, &id, Status::Stopped).await;
    assert!(told(&s, &id).await.contains(&"text answer cancel null".to_owned()));

    // The worker is started again while it waits: the answer becomes a message.
    say(&s, &id, "ask Third?").await;
    is(&s, &id, Status::Waiting).await;
    s.close().await;
    let s = w.open().await;
    assert_eq!(s.info(&id).unwrap().status, Status::Waiting);
    let q = card(log(&s, &id).await);
    s.answer(answer(&q, "red"), None).await.unwrap();
    is(&s, &id, Status::Done).await;
    assert_eq!(w.texts().last().unwrap(), "You asked: Third?\n\nred, mine");

    // Away: the first one.
    let mut away = s.settings();
    say(&s, &id, "ask Fourth?").await;
    is(&s, &id, Status::Waiting).await;
    away.away = true;
    s.change_settings(away).await;
    is(&s, &id, Status::Done).await;
    say(&s, &id, "ask Fifth?").await;
    until(&s, &id, "fifth", |i| i.status == Status::Done && w.texts().len() == 6).await;
    let all = told(&s, &id).await;
    assert_eq!(all[all.len() - 4..], ["question Fifth?", "answered Away mode", r#"text answer accept {"question_0":"red"}"#, "end Done"]);
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn permissions_and_modes() {
    let w = World::new("resume modes");
    let s = w.open().await;
    let id = create(&s, &w, "odd").await;
    assert_eq!(w.got("session/set_mode")[0]["params"]["modeId"], "bypassPermissions");
    assert_eq!(s.info(&id).unwrap().options[0].value, "bypassPermissions");
    say(&s, &id, "permit delete all").await;
    is(&s, &id, Status::Done).await;
    let all = told(&s, &id).await;
    assert_eq!(all[1..], ["note The agent asked for a permission. It was given by itself: delete all", "text permission once", "end Done"]);
    let i = s.set_option(SetOption { session: id.clone(), option: "mode".into(), value: "default".into() }).await.unwrap();
    assert_eq!(i.options[0].value, "default");
    assert!(matches!(s.set_option(SetOption { session: id.clone(), option: "mode".into(), value: "x".into() }).await, Err(E::Wrong { .. })));
    // The choice stays, also at a new start.
    s.close().await;
    let s = w.open().await;
    say(&s, &id, "say x").await;
    is(&s, &id, Status::Done).await;
    assert_eq!(s.info(&id).unwrap().options[0].value, "default");
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn started_again() {
    for can in ["resume", "load", ""] {
        let w = World::new(can);
        let s = w.open().await;
        let id = create(&s, &w, "odd").await;
        say(&s, &id, "say one").await;
        is(&s, &id, Status::Done).await;
        say(&s, &id, "begin work\nhang").await;
        until(&s, &id, "works", |i| i.about.as_deref() == Some("work")).await;
        say(&s, &id, "say queued").await;
        s.close().await;
        let s = w.open().await;
        let i = s.info(&id).unwrap();
        assert_eq!((i.status, i.queue.len(), i.about.unwrap().contains("started again")), (Status::Stopped, 1, true));
        let before = told(&s, &id).await;
        assert_eq!(before[before.len() - 2..], ["tool work Failed", "end Stopped The worker was started again. This was interrupted."]);
        say(&s, &id, "say two").await;
        if can.is_empty() {
            let i = is(&s, &id, Status::Failed).await;
            assert!(i.about.unwrap().contains("cannot go on"));
        } else {
            is(&s, &id, Status::Done).await;
            // Nothing of what `load` repeats.
            assert_eq!(told(&s, &id).await[before.len()..], ["user say queued\n\nsay two", "text queuedtwo", "end Done"], "{can}");
        }
        s.close().await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn watching() {
    let w = World::new("resume");
    let s = w.open().await;
    let id = create(&s, &w, "odd").await;
    let mut list = s.watch();
    let Some(SessionNews::All { sessions }) = list.next().await else { panic!() };
    assert_eq!(sessions.len(), 1);
    // Many at different places, one of them slow, while much is written.
    let tasks: Vec<_> = (0..12u64).map(|i| {
        let (s, id) = (s.clone(), id.clone());
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(i * 15)).await;
            let mut o = s.open_session(OpenSession { session: id, after: 0, most: None }).await.unwrap();
            let (mut n, mut live, mut ready, mut over) = (0, std::collections::HashMap::<String, String>::new(), 0, false);
            loop {
                if i % 4 == 3 {
                    tokio::time::sleep(Duration::from_millis(40)).await;
                }
                match soon("a piece", o.next()).await.unwrap().unwrap() {
                    OpenPiece::Log { first, entries } => {
                        assert_eq!(first, n + 1);
                        for e in entries {
                            assert_eq!(e.n, n + 1);
                            n = e.n;
                            match e.item {
                                LogItem::Text { of, text } => {
                                    // What was shown live is the beginning of what is saved.
                                    if let Some(l) = live.remove(&of) {
                                        assert!(text.starts_with(&l), "{} and {}", l.len(), text.len());
                                    }
                                }
                                LogItem::Tool(t) => drop(live.remove(&t.call)),
                                LogItem::End { .. } => over = true,
                                _ => {}
                            }
                        }
                    }
                    OpenPiece::Live { of, text, .. } => live.entry(of).or_default().push_str(&text),
                    OpenPiece::Void { of } => of.iter().for_each(|o| drop(live.remove(o))),
                    OpenPiece::Ready => ready += 1,
                }
                // A slow one may have the end before it has caught up.
                if over && ready > 0 {
                    return ready;
                }
            }
        })
    })
    .collect();
    let script: String = (0..60).map(|i| format!("say word{i} a b c\ntool t{i}\n")).collect();
    say(&s, &id, &format!("{script}much 6000\nsay x")).await;
    for t in tasks {
        assert_eq!(t.await.unwrap(), 1);
    }
    let last = is(&s, &id, Status::Done).await.last;
    // Only the newest, or after what is known.
    for (after, most, first) in [(0, Some(3), last - 2), (last - 1, Some(3), last), (last - 1, None, last), (last + 100, None, 1)] {
        let mut o = s.open_session(OpenSession { session: id.clone(), after, most }).await.unwrap();
        let Some(Ok(OpenPiece::Log { first: f, .. })) = o.next().await else { panic!() };
        assert_eq!(f, first);
    }
    let mut o = s.open_session(OpenSession { session: id.clone(), after: last, most: None }).await.unwrap();
    assert_eq!(o.next().await.unwrap().unwrap(), OpenPiece::Ready);
    s.seen(Seen { session: id.clone(), n: 1_000_000 }).await.unwrap();
    assert_eq!(s.info(&id).unwrap().seen, last);
    s.delete(&id).await.unwrap();
    assert!(soon("the end", o.next()).await.is_none());
    let gone = async { while list.next().await.unwrap() != (SessionNews::Deleted { id: id.clone() }) {} };
    soon("that it is gone", gone).await;
    assert!(matches!(s.info(&id), Err(E::SessionMissing)));
    until_got(&w, "session/delete").await;
    s.close().await;
}
async fn until_got(w: &World, method: &str) {
    soon(method, async {
        while w.got(method).is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
}

#[tokio::test(flavor = "multi_thread")]
async fn what_it_gets() {
    let mut w = World::new("resume http");
    w.settings.prompts = vec![SavedPrompt { name: "review".into(), description: "Mine".into(), text: "say $1".into() }, SavedPrompt { name: "fix".into(), description: "F".into(), text: "say <$ARGUMENTS>".into() }];
    w.settings.hide = vec!["ODD_HIDDEN".into()];
    // SAFETY: only read by programs that are started later.
    unsafe {
        std::env::set_var("ODD_HIDDEN", "x");
        std::env::set_var("TWODB_KEY", "x");
    }
    w.near.given.lock().unwrap().servers = vec![json!({ "type": "http", "name": "memory", "url": "http://127.0.0.1:1", "headers": [] }), json!({ "wrong": 1 })];
    let s = w.open().await;
    let q = |session| Commands { agent: "odd".into(), folder: w.folder(), session };
    assert_eq!(s.commands(q(None)).await.unwrap().iter().map(|c| c.name.clone()).collect::<Vec<_>>(), ["review", "fix"]);
    let id = create(&s, &w, "odd").await;
    let names: Vec<_> = s.commands(q(Some(id.clone()))).await.unwrap().iter().map(|c| (c.name.clone(), c.prompt)).collect();
    assert_eq!(names, [("own".into(), false), ("review".into(), false), ("prompt:review".into(), true), ("fix".into(), true)]);
    // Known before the first message of the next one.
    assert_eq!(s.commands(q(None)).await.unwrap().len(), 4);
    let env = w.got("start")[0]["env"].to_string();
    assert!(!env.contains("ODD_HIDDEN") && !env.contains("TWODB_KEY") && env.contains("PATH"));
    let servers = &w.got("session/new")[0]["params"]["mcpServers"];
    assert_eq!((servers.as_array().unwrap().len(), &servers[0]["name"]), (1, &json!("memory")));
    std::fs::write(w.path.join("work/a b.txt"), "x").unwrap();
    let parts = vec![text("/fix the "), PromptPart::File { path: "a b.txt".into(), lines: None }, PromptPart::File { path: "a b.txt".into(), lines: Some((2, 3)) }];
    s.prompt(Prompt { session: id.clone(), id: "1".into(), parts }, Some("Mac".into())).await.unwrap();
    let i = is(&s, &id, Status::Done).await;
    let got = &w.got("session/prompt")[0]["params"]["prompt"];
    assert_eq!((&got[0]["text"], &got[1]["type"]), (&json!("say <the>"), &json!("resource_link")));
    assert!(got[1]["uri"].as_str().unwrap().ends_with("/work/a%20b.txt") && got[2]["text"].as_str().unwrap().contains("lines 2 to 3 of a b.txt"));
    assert_eq!(i.title, "/fix the");
    let first = log(&s, &id).await.remove(0);
    assert!(matches!(first, LogItem::User { from: Sender::Person { device: Some(d) }, .. } if d == "Mac"));
    assert!(w.near.log.lock().unwrap().contains(&format!("before {id}")));
    assert!(matches!(s.prompt(Prompt { session: id, id: "2".into(), parts: vec![text(" ")] }, None).await, Err(E::Wrong { .. })));
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn agents() {
    let mut w = World::new("locked");
    let mut more = |id: &str, command: &str, can: &str| {
        let mut a = w.settings.agents[0].clone();
        (a.id, a.command) = (id.into(), if command.is_empty() { a.command } else { command.into() });
        a.env.insert("ODD".into(), can.into());
        w.settings.agents.push(a);
    };
    more("gone", "/nowhere/agent", "");
    more("mute", "", "mute");
    more("broken", "false", "");
    // Never the real ones in a test.
    more("claude", "/nowhere/claude", "");
    more("antigravity", "/nowhere/agy", "");
    let s = w.open().await;
    let get = |id: &str| s.agents().into_iter().find(|a| a.id == id).unwrap();
    assert!(get("odd").ready && !get("gone").ready && !get("decode").ready && !get("claude").ready);
    assert!(get("claude").problem.unwrap().contains("npm install"));
    assert_eq!(w.got("start").len(), 0);
    let i = s.check_agent("odd").await.unwrap();
    assert_eq!((i.ready, i.version.as_deref()), (true, Some("9.8.7")));
    assert!(w.got("session/new").is_empty());
    let new = |agent: &str| s.create(CreateSession { agent: agent.into(), folder: w.folder(), options: vec![], space: None });
    assert!(matches!(new("odd").await, Err(E::AgentNotReady { why, .. }) if why.contains("not signed in")));
    assert!(matches!(new("nobody").await, Err(E::AgentNotReady { .. })));
    assert!(matches!(new("gone").await, Err(E::AgentNotReady { .. })));
    assert!(matches!(new("broken").await, Err(E::AgentFailed { why }) if why.contains("right after its start")));
    testing::set_patience(Duration::from_secs(2));
    assert!(s.check_agent("mute").await.unwrap().problem.unwrap().contains("did not answer"));
    testing::set_patience(Duration::ZERO);
    assert!(s.list(true).is_empty());
    let bad = CreateSession { agent: "odd".into(), folder: "/nowhere/x".into(), options: vec![], space: None };
    assert!(matches!(s.create(bad).await, Err(E::PathWrong { .. })));
    // Without commands no other agent starts.
    s.change_settings(Settings { commands: false, ..w.settings.clone() }).await;
    let n = w.got("start").len();
    assert!(matches!(new("odd").await, Err(E::AgentNotReady { why, .. }) if why.contains("switched off")));
    assert!(!s.check_agent("odd").await.unwrap().ready);
    assert_eq!(w.got("start").len(), n);
    s.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn notes_names_and_the_rest() {
    let w = World::new("resume");
    let s = w.open().await;
    let q = CreateSession { agent: "odd".into(), folder: w.folder(), options: vec![("model".into(), "b".into()), ("nothing".into(), "x".into())], space: None };
    let i = s.create(q).await.unwrap();
    let id = i.id;
    assert_eq!(i.options[0].value, "b");
    assert!(told(&s, &id).await[0].contains("`nothing` could not be set"));
    let write = |text: &str, version| s.write_notes(WriteNotes { session: id.clone(), text: text.into(), version });
    assert_eq!(write("one", 0).await.unwrap().version, 1);
    assert!(matches!(write("two", 0).await, Err(E::NotesChanged { version: 1 })));
    assert_eq!(s.read_notes(&id).await.unwrap().text, "one");
    say(&s, &id, "say hello\nkid Helper").await;
    is(&s, &id, Status::Done).await;
    assert_eq!(s.info(&id).unwrap().title, "say hello ..");
    s.rename(Rename { session: id.clone(), title: " My name ".into() }).await.unwrap();
    say(&s, &id, "title Other").await;
    until(&s, &id, "two turns", |i| i.status == Status::Done && w.texts().len() == 2).await;
    assert_eq!(s.info(&id).unwrap().title, "My name");
    let kid = s.list(false).into_iter().find(|k| k.parent.as_ref() == Some(&id)).unwrap();
    assert_eq!((kid.title.as_str(), kid.status), ("Helper", Status::Done));
    assert_eq!(told(&s, &kid.id).await, ["text from the kid", "end Done"]);
    assert!(matches!(s.prompt(Prompt { session: kid.id.clone(), id: "k".into(), parts: vec![text("x")] }, None).await, Err(E::Wrong { .. })));
    for (url, linked) in [("a", true), ("b", true), ("a", false)] {
        s.add_to_log(&id, LogItem::PullRequest { url: url.into(), linked }).await.unwrap();
    }
    assert_eq!(s.pull_requests(&id).await.unwrap(), ["b"]);
    s.set_jobs(&id, 2);
    assert_eq!(s.info(&id).unwrap().jobs, 2);
    assert!(matches!(s.inspect(Inspect { session: id.clone(), request: None }).await, Err(E::NotOffered)));
    assert!(matches!(s.wake(&id).await, Err(E::NotOffered)));
    // Archived while it works, with its sub-agent.
    say(&s, &id, "hang").await;
    until(&s, &id, "sent", |_| w.texts().len() == 3).await;
    s.archive(Archive { session: id.clone(), archived: true }).await.unwrap();
    assert_eq!((s.list(false).len(), s.list(true).len(), s.info(&id).unwrap().status), (0, 2, Status::Stopped));
    s.close().await;
    let s = w.open().await;
    say(&s, &id, "say back").await;
    assert!(!is(&s, &id, Status::Done).await.archived);
    s.delete(&id).await.unwrap();
    assert!(s.list(true).is_empty());
    let over = w.near.log.lock().unwrap().iter().filter(|l| l.starts_with("over") && l.ends_with("true")).count();
    assert_eq!(over, 2);
    s.close().await;
    assert!(w.open().await.list(true).is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn pokes() {
    let w = World::new("resume");
    let s = w.open().await;
    let id = create(&s, &w, "odd").await;
    let add = |prompt: &str, when, times| s.add_poke(AddPoke { session: id.clone(), prompt: prompt.into(), when, times });
    assert!(matches!(add("x", PokeWhen::Cron { cron: "bad".into(), zone: "UTC".into() }, 1).await, Err(E::Wrong { .. })));
    // Due while it works: the message of the user comes first.
    say(&s, &id, "go free").await;
    assert_eq!(add("say P1", PokeWhen::Now, 1).await.unwrap().len(), 1);
    until(&s, &id, "given", |i| i.pokes == 0).await;
    say(&s, &id, "say M").await;
    w.touch("free");
    until(&s, &id, "all", |i| i.status == Status::Done && w.texts().len() == 3).await;
    assert_eq!(w.texts()[1..], ["say M", "[Poke 1 of 1]\nsay P1"]);
    // A command, looked at again and again, and a job.
    assert_eq!(add("say C", PokeWhen::Command { command: "test -f x".into(), every: 5000 }, 1).await.unwrap()[0].when, "when `test -f x` succeeds, tried every 5 s");
    soon("looked", async { while !w.near.log.lock().unwrap().contains(&"command test -f x".to_owned()) { tokio::time::sleep(Duration::from_millis(5)).await } }).await;
    assert_eq!(s.info(&id).unwrap().status, Status::Done);
    *w.near.met.lock().unwrap() = Some("it is there".into());
    add("say J", PokeWhen::Job { job: "j".into() }, 1).await.unwrap();
    w.near.job.notify_one();
    until(&s, &id, "both", |i| i.status == Status::Done && w.texts().len() == 5).await;
    let mut last = w.texts()[3..].to_vec();
    last.sort();
    assert_eq!(last, ["[Poke 1 of 1]\nsay C\n\nThe end of the output:\nit is there", "[Poke 1 of 1]\nsay J\n\nThe end of the output:\njob done"]);
    // Stop pauses them, the next message lets them go on.
    say(&s, &id, "hang").await;
    until(&s, &id, "sent", |_| w.texts().len() == 6).await;
    let p = add("say later", PokeWhen::After { ms: 0 }, 1).await.unwrap();
    until(&s, &id, "given", |i| i.pokes == 0).await;
    assert_eq!(p.len(), 1);
    let far = add("say far", PokeWhen::Cron { cron: "0 9 * * *".into(), zone: "UTC".into() }, 3).await.unwrap().remove(0);
    assert_eq!((far.when.as_str(), far.times), ("every day at 9:00 (UTC)", 3));
    s.cancel(&id).await.unwrap();
    is(&s, &id, Status::Stopped).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!((w.texts().len(), s.pokes(&id).await.unwrap()[0].paused), (6, true));
    let change = |change| s.change_poke(ChangePoke { session: id.clone(), id: far.id.clone(), change });
    let all = change(PokeChange::Now).await.unwrap();
    assert_eq!((all.len(), all[0].done), (1, 1));
    until(&s, &id, "two more", |i| i.status == Status::Done && w.texts().len() == 8).await;
    assert!(change(PokeChange::Delete).await.unwrap().is_empty());
    assert!(matches!(change(PokeChange::Pause).await, Err(E::Missing { .. })));
    // One that is due after the worker was started again.
    add("say R", PokeWhen::After { ms: 1000 }, 1).await.unwrap();
    s.close().await;
    let s = w.open().await;
    until(&s, &id, "after the start", |i| i.status == Status::Done && w.texts().len() == 9).await;
    let v: Value = json!(told(&s, &id).await);
    assert!(v.to_string().contains("poke [Poke 1 of 1]"));
    s.close().await;
}

/// Skills and servers are changed while sessions are open. Their program stays the same.
#[tokio::test(flavor = "multi_thread")]
async fn other_skills_and_servers_come_with_the_next_message() {
    let w = World::new("resume http folders");
    let give = |n: &str| {
        let servers = vec![json!({ "type": "http", "name": n, "url": "http://127.0.0.1:1", "headers": [] })];
        *w.near.given.lock().unwrap() = Given { servers, more: Some(json!({ "skills": [n] })), folders: vec![format!("/skills/{n}").into()] };
    };
    give("one");
    let s = w.open().await;
    let id = create(&s, &w, "odd").await;
    let first = &w.got("session/new")[0]["params"];
    assert_eq!((&first["additionalDirectories"], &first["_meta"]["io.twodb/session"]["skills"]), (&json!(["/skills/one"]), &json!(["one"])));
    say(&s, &id, "say 1").await;
    is(&s, &id, Status::Done).await;
    assert_eq!(w.got("session/resume").len(), 0, "nothing has changed");
    // While it works, it goes on with what it has, also with what waits.
    say(&s, &id, "go on").await;
    until(&s, &id, "works", |i| i.status == Status::Working).await;
    give("two");
    assert_eq!(w.got("session/resume").len(), 0);
    w.touch("on");
    is(&s, &id, Status::Done).await;
    say(&s, &id, "say 2").await;
    is(&s, &id, Status::Done).await;
    say(&s, &id, "say 3").await;
    is(&s, &id, Status::Done).await;
    let again = w.got("session/resume");
    assert_eq!((again.len(), &again[0]["params"]["mcpServers"][0]["name"], &again[0]["params"]["additionalDirectories"]), (1, &json!("two"), &json!(["/skills/two"])));
    assert_eq!((w.got("start").len(), w.got("session/new").len(), w.texts().len()), (1, 1, 4));
    // Everything is there once.
    let said: Vec<_> = log(&s, &id).await.iter().filter_map(|e| match e {
        LogItem::Text { text, .. } => Some(text.trim().to_owned()),
        _ => None,
    }).collect();
    assert_eq!(said, ["1", "2", "3"]);

    // One that cannot open a session again gets it when it is started the next time.
    let w = World::new("load");
    let s = w.open().await;
    let id = create(&s, &w, "odd").await;
    say(&s, &id, "say 1").await;
    is(&s, &id, Status::Done).await;
    w.near.given.lock().unwrap().folders = vec!["/skills/x".into()];
    say(&s, &id, "say 2").await;
    is(&s, &id, Status::Done).await;
    assert_eq!((w.got("start").len(), w.got("session/load").len(), w.got("session/new")[0]["params"].get("additionalDirectories")), (1, 0, None));
}

#[tokio::test(flavor = "multi_thread")]
async fn tags() {
    let w = World::new("");
    let s = w.open().await;
    let id = create(&s, &w, "odd").await;
    let used = s.info(&id).unwrap();
    assert_eq!(used.tag, None);
    s.set_tag(SetTag { session: id.clone(), tag: Some(Tag::Review) }).await.unwrap();
    s.close().await;
    // It is kept, and is not a use of the session.
    let s = w.open().await;
    let i = s.info(&id).unwrap();
    assert_eq!((i.tag, i.used), (Some(Tag::Review), used.used));
    s.set_tag(SetTag { session: id.clone(), tag: None }).await.unwrap();
    assert_eq!(s.info(&id).unwrap().tag, None);
    assert_eq!(s.set_tag(SetTag { session: "x".into(), tag: None }).await.unwrap_err(), E::SessionMissing);
    s.close().await;
}
