//! A chat in a plugin, as an app sees it.
mod common;
use agent_api::*;
use common::{money_api::*, *};
use std::time::Duration;
use twodb_sdk::{Error, Result};
use twodb_sdk_test::{TestKernel, user};

struct T {
    test: TestKernel,
    work: tokio::task::JoinHandle<()>,
}
impl Drop for T {
    fn drop(&mut self) {
        self.work.abort();
    }
}
impl T {
    async fn start() -> T {
        let test = TestKernel::start(plugins).await;
        let kernel = test.kernel().clone();
        let t = T { test, work: tokio::spawn(async move { kernel.run(std::future::pending()).await }) };
        t.app("setup").await.connect().await;
        t
    }
    async fn app(&self, name: &str) -> App {
        // Makes them a member.
        self.test.as_user(name).call(ListChats {}).await.unwrap();
        App { kernel: self.test.kernel().clone(), workspace: self.test.workspace().id(), user: user(name) }
    }
}
#[track_caller]
fn refused<X: std::fmt::Debug>(r: Result<X>, code: &str) {
    let e: Error = r.unwrap_err();
    assert_eq!(e.code, code, "{e}");
}
fn numbers(all: &[LogEntry]) -> Vec<u64> {
    all.iter().map(|e| e.n).collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_chat_from_start_to_end() {
    let t = T::start().await;
    let a = t.app("one").await;
    let id = a.chat().await;
    assert_eq!(a.info(id).await.status, Status::New);
    let mut w = a.open(id, 0, None);
    assert!(w.ready().await.is_empty());
    let c = a.say(id, "buy bread\nlist\nthink hm").await;
    assert_eq!((&*c.title, c.status), ("buy bread", Status::Working));
    let c = a.rests(id).await;
    assert_eq!((c.status, c.about.clone(), c.queue.len()), (Status::Done, None, 0));
    assert_eq!(c.context, Some(ContextUse { used: 1100, size: 100_000, cost: None }));
    let expected = [
        "user buy bread\nlist\nthink hm", "text I buy it.", "Spend Pending", "Spend Running", "Spend Done Done.", "Find spent Pending", "Find spent Done [\"bread\"]", "thinking hm", "text Thought.", "end Done",
    ];
    assert_eq!(a.told(id).await, expected);
    assert_eq!(c.last, expected.len() as u64);
    // The window that was open has the same, and heard the texts early.
    let (mut heard, mut live) = (vec![], String::new());
    let began = std::time::Instant::now();
    while heard.len() < expected.len() {
        match w.next().await {
            OpenPiece::Log { entries, .. } => heard.extend(entries),
            OpenPiece::Live { text, .. } => live += &text,
            _ => {}
        }
    }
    assert!(began.elapsed() < Duration::from_secs(10), "it is only heard because it looks again every 20 seconds");
    assert_eq!(heard, a.log(id, 0).await);
    assert!(live.contains("I buy it."), "{live}");
    // A window that is opened now does not get as live what is in the log already.
    let mut late = a.open(id, 0, None);
    loop {
        match late.next().await {
            OpenPiece::Live { text, .. } => panic!("{text}"),
            OpenPiece::Ready => break,
            _ => {}
        }
    }
    // Only what is missing, and only the newest.
    assert_eq!(numbers(&a.log(id, 7).await), [8, 9, 10]);
    assert_eq!(numbers(&a.open(id, 0, Some(2)).ready().await), [9, 10]);
    a.call(ChatSeen { id, n: 500 }).await.unwrap();
    assert_eq!(a.info(id).await.seen, 10);
    a.call(ChatSeen { id, n: 3 }).await.unwrap();
    assert_eq!(a.info(id).await.seen, 10);
    // The conversation goes on.
    a.say(id, "say more").await;
    a.rests(id).await;
    assert_eq!(a.told(id).await[10..], ["user say more", "text more", "end Done"]);
    a.call(RenameChat { id, title: " Bread \n x".into() }).await.unwrap();
    a.say(id, "say other").await;
    a.rests(id).await;
    assert_eq!(a.info(id).await.title, "Bread");
    a.call(DeleteChat { id }).await.unwrap();
    assert!(a.call(ListChats {}).await.unwrap().is_empty());
    refused(a.say_as(id, "m", "say x").await, "chat.missing");
    assert_eq!(t.test.workspace().transaction(|c| Ok::<_, Error>(c.query_row("SELECT count(*) FROM money__agent_entry", [], |r| r.get::<_, i64>(0)).unwrap())).await.unwrap(), 0);
    // The window is told that it is over.
    while w.from.recv().await.is_some() {}
    w.work.await.unwrap().unwrap();
}

/// The model gets the thinking, calls and results of before, with the tools as the plugin describes them.
#[tokio::test(flavor = "multi_thread")]
async fn what_the_model_gets() {
    let t = T::start().await;
    let a = t.app("two").await;
    let id = a.chat().await;
    a.say(id, "both\nwrong\nsay only-in-two").await;
    a.rests(id).await;
    let told = a.told(id).await;
    assert!(told.iter().any(|l| l.starts_with("Nothing like this Failed")), "{told:#?}");
    assert!(told.iter().any(|l| l.starts_with("Spend Failed The input is wrong: missing field `what`")), "{told:#?}");
    let asked = ASKED.lock().unwrap().iter().rfind(|v| v.to_string().contains("only-in-two")).unwrap().clone();
    assert_eq!(asked["messages"][0]["content"], "You count money.");
    let tools: Vec<&str> = asked["tools"].as_array().unwrap().iter().map(|t| t["function"]["name"].as_str().unwrap()).collect();
    assert_eq!(tools, ["ask_user", "update_plan", "compact", "find_spent", "spend", "wait"]);
    let spend = &asked["tools"][4]["function"]["parameters"];
    assert_eq!(*spend, serde_json::json!({ "type": "object", "properties": { "what": { "type": "string", "description": "In one word." } }, "required": ["what"] }));
}

#[tokio::test(flavor = "multi_thread")]
async fn nobody_else_sees_it() {
    let t = T::start().await;
    let (a, b) = (t.app("three").await, t.app("four").await);
    let id = a.chat().await;
    a.say(id, "buy secret\nask Really?").await;
    a.until(id, "the question", |c| c.status == Status::Waiting).await;
    assert!(b.call(ListChats {}).await.unwrap().is_empty());
    let mut w = b.open(id, 0, None);
    assert!(w.from.recv().await.is_none());
    refused(w.work.await.unwrap(), "chat.missing");
    refused(b.say_as(id, "m", "list").await, "chat.missing");
    refused(b.call(AnswerChat { id, question: "c1-1-0".into(), answers: vec![] }).await, "chat.missing");
    refused(b.call(StopChat { id }).await, "chat.missing");
    refused(b.call(SendChatNow { id }).await, "chat.missing");
    refused(b.call(ChangeChatQueue { id, message: "m".into(), parts: vec![] }).await, "chat.missing");
    refused(b.call(ChatSeen { id, n: 1 }).await, "chat.missing");
    refused(b.call(RenameChat { id, title: "x".into() }).await, "chat.missing");
    b.call(DeleteChat { id }).await.unwrap();
    assert_eq!(a.info(id).await.status, Status::Waiting);
    // The same id does not lead into it either.
    refused(b.call(CreateChat { id }).await, "already_exists");
    // Their agent has their rights: it sees nothing that belongs to somebody else.
    let own = b.chat().await;
    b.say(own, "list").await;
    b.rests(own).await;
    assert!(b.told(own).await.contains(&"Find spent Done []".to_string()));
    assert!(b.spent().await.is_empty() && a.spent().await == ["secret"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn questions() {
    let t = T::start().await;
    let a = t.app("five").await;
    let id = a.chat().await;
    a.say(id, "ask Really?\nbuy cake").await;
    let c = a.until(id, "the question", |c| c.status == Status::Waiting).await;
    assert_eq!(c.about.as_deref(), Some("Really?"));
    // Nothing runs while it waits.
    t.test.wait(Duration::from_secs(24 * 3600));
    tokio::time::sleep(Duration::from_millis(300)).await;
    let running = |c: &twodb_sdk::runtime::Connection| Ok::<_, Error>(c.query_row("SELECT count(*) FROM _kernel_job WHERE state < 2 AND name = 'money.chat.run'", [], |r| r.get::<_, i64>(0)).unwrap());
    assert_eq!(t.test.workspace().transaction(running).await.unwrap(), 0);
    let LogItem::Question(card) = a.log(id, 0).await.pop().unwrap().item else { panic!() };
    assert_eq!((card.fields.len(), &*card.fields[0].options[0].value, card.fields[0].own), (1, "yes", true));
    let given = |chosen: &str| vec![Answered { field: "question_0".into(), chosen: vec!["never offered".into(), chosen.into()], own: "please".into() }];
    let answer = |chosen: &str| a.call(AnswerChat { id, question: card.question.clone(), answers: given(chosen) });
    answer("yes").await.unwrap();
    refused(answer("no").await, "chat.question_over");
    assert_eq!(a.rests(id).await.status, Status::Done);
    assert_eq!(a.told(id).await[1..], ["question Really?", "answered yesplease", "text I buy it.", "Spend Pending", "Spend Running", "Spend Done Done.", "text ok: Done.", "end Done"]);
    refused(answer("yes").await, "chat.question_over");
    // Two in one turn: the first answer is not taken for the second question.
    a.say(id, "ask One?\nask Two?\nsay after").await;
    for (about, own) in [("One?", "first"), ("Two?", "second")] {
        a.until(id, about, |c| c.status == Status::Waiting && c.about.as_deref() == Some(about)).await;
        let LogItem::Question(card) = a.log(id, 0).await.pop().unwrap().item else { panic!("{about}") };
        a.call(AnswerChat { id, question: card.question, answers: vec![Answered { field: "question_0".into(), chosen: vec![], own: own.into() }] }).await.unwrap();
    }
    a.until(id, "both are answered", |c| c.status == Status::Done).await;
    let told = a.told(id).await;
    assert!(told.ends_with(&["question One?".into(), "answered first".into(), "question Two?".into(), "answered second".into(), "text after".into(), "end Done".into()]), "{told:#?}");
    // Whoever writes something else skips it.
    a.say(id, "ask Again?").await;
    a.until(id, "the question", |c| c.status == Status::Waiting).await;
    a.say(id, "say other").await;
    a.until(id, "both are done", |c| c.status == Status::Done && c.queue.is_empty()).await;
    let told = a.told(id).await;
    assert!(told.ends_with(&["answered ".into(), "text ok: Question: Again?\nAnswer: Skipped, decide yourself and say what you chose.".into(), "end Done".into(), "user say other".into(), "text other".into(), "end Done".into()]), "{told:#?}");
    // Stopped instead of answered.
    a.say(id, "ask Third?").await;
    a.until(id, "the question", |c| c.status == Status::Waiting).await;
    a.call(StopChat { id }).await.unwrap();
    a.until(id, "the stop", |c| c.status == Status::Stopped).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn what_waits_and_stopping() {
    let t = T::start().await;
    let a = t.app("six").await;
    let id = a.chat().await;
    let mut w = a.open(id, 0, None);
    w.ready().await;
    a.say(id, "slow a").await;
    while !matches!(w.next().await, OpenPiece::Live { .. }) {}
    // A window that is opened now has all of the text so far.
    let mut late = a.open(id, 0, None);
    loop {
        if let OpenPiece::Live { text, .. } = late.next().await {
            assert!(text.starts_with("a0 "), "{text}");
            break;
        }
    }
    a.say_as(id, "m1", "say one").await.unwrap();
    a.say_as(id, "m1", "say one").await.unwrap();
    a.say_as(id, "m2", "say two").await.unwrap();
    a.say_as(id, "m3", "say three").await.unwrap();
    assert_eq!(a.info(id).await.queue.len(), 3);
    a.call(ChangeChatQueue { id, message: "m2".into(), parts: vec![] }).await.unwrap();
    a.call(ChangeChatQueue { id, message: "m3".into(), parts: vec![PromptPart::Text { text: "say changed".into() }] }).await.unwrap();
    // Stopped: they stay.
    let began = std::time::Instant::now();
    a.call(StopChat { id }).await.unwrap();
    let c = a.until(id, "the stop", |c| c.status == Status::Stopped).await;
    assert!(began.elapsed() < Duration::from_secs(3));
    assert_eq!(c.queue.len(), 2);
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(a.info(id).await.queue.len(), 2);
    a.call(SendChatNow { id }).await.unwrap();
    a.until(id, "all is sent", |c| c.queue.is_empty() && c.status == Status::Done).await;
    let told = a.told(id).await;
    assert!(told.contains(&"user say one\n\nsay changed".to_string()), "{told:#?}");
    refused(a.call(ChangeChatQueue { id, message: "m3".into(), parts: vec![] }).await, "chat.wrong");
    // A reply that is broken off is not shown any more, also if nothing else is sent.
    a.say(id, "slow d").await;
    let of = loop {
        if let OpenPiece::Live { of, text, .. } = w.next().await
            && text.starts_with('d')
        {
            break of;
        }
    };
    a.call(StopChat { id }).await.unwrap();
    a.until(id, "the stop", |c| c.status == Status::Stopped).await;
    while !matches!(w.next().await, OpenPiece::Void { of: all } if all.contains(&of)) {}
    // What is saved is not live any more for a window that is opened in the middle of a turn.
    a.say(id, "buy tea\nwait").await;
    a.until(id, "the tool", |c| c.status == Status::Working && WAITED.lock().unwrap().contains_key(&a.user) && c.last > 0).await;
    let mut late = a.open(id, 0, None);
    loop {
        match late.next().await {
            OpenPiece::Live { text, .. } => panic!("{text}"),
            OpenPiece::Ready => break,
            _ => {}
        }
    }
    a.call(StopChat { id }).await.unwrap();
    a.until(id, "the stop", |c| c.status == Status::Stopped).await;
    // At once, in the middle of a reply.
    a.say(id, "slow b").await;
    while !matches!(w.next().await, OpenPiece::Live { text, .. } if text.starts_with("b0")) {}
    a.say(id, "say now").await;
    a.call(SendChatNow { id }).await.unwrap();
    a.until(id, "it is sent", |c| c.queue.is_empty() && c.status == Status::Done).await;
    assert!(a.told(id).await.ends_with(&["end Stopped".into(), "user say now".into(), "text now".into(), "end Done".into()]));
    // A tool that hangs is stopped too, and a chat that is deleted leaves nothing behind.
    a.say(id, "wait").await;
    a.until(id, "the tool", |c| c.last > 0 && c.status == Status::Working).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    a.call(StopChat { id }).await.unwrap();
    a.until(id, "the stop", |c| c.status == Status::Stopped).await;
    a.say(id, "slow c").await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    a.call(DeleteChat { id }).await.unwrap();
    // Nothing to stop: that is no error, and the next message is not stopped by it.
    let id = a.chat().await;
    a.call(StopChat { id }).await.unwrap();
    a.say(id, "say fine").await;
    assert_eq!(a.rests(id).await.status, Status::Done);
}

#[tokio::test(flavor = "multi_thread")]
async fn what_goes_wrong() {
    let t = T::start().await;
    let a = t.app("seven").await;
    let id = a.chat().await;
    a.say(id, "fail").await;
    let c = a.rests(id).await;
    assert!(c.status == Status::Failed && c.about.as_ref().is_some_and(|w| w.contains("I do not like this.")), "{c:?}");
    // The settings of the plugin: the user reads why.
    HOW.lock().unwrap().insert(a.user, "fail");
    a.say(id, "say x").await;
    let c = a.until(id, "the reason", |c| c.about.as_ref().is_some_and(|w| w.contains("No model is chosen."))).await;
    assert_eq!(c.status, Status::Failed);
    HOW.lock().unwrap().remove(&a.user);
    a.say(id, "say better").await;
    a.until(id, "it works again", |c| c.status == Status::Done).await;
    // For ever is not possible.
    a.say(id, "forever").await;
    let c = a.rests(id).await;
    assert_eq!(c.status, Status::Failed);
    a.say(id, "count").await;
    let c = a.rests(id).await;
    assert_eq!((c.status, c.about.as_deref()), (Status::Failed, Some("The limit of 100 rounds is reached.")));
    for (message, text) in [("", "x"), ("m", " \n"), ("m", &"x".repeat(100_001))] {
        refused(a.say_as(id, message, text).await, "chat.wrong");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn commands_things_and_memory() {
    let t = T::start().await;
    let a = t.app("eight").await;
    assert_eq!(a.call(ChatCommands {}).await.unwrap()[0].name, "month");
    let id = a.chat().await;
    a.say(id, "/month May 2026").await;
    a.rests(id).await;
    // The log has what was written, the model the saved prompt.
    assert_eq!(a.told(id).await, ["user /month May 2026", "text Sum of May", "end Done"]);
    a.call(Spend { what: "bike".into() }).await.unwrap();
    assert_eq!(a.call(FindForChat { text: "bi".into() }).await.unwrap().files[0].path, "bike");
    HOW.lock().unwrap().insert(a.user, "memory");
    a.say(id, "remember Likes bikes").await;
    a.until(id, "it is done", |c| c.last > 5 && c.status == Status::Done).await;
    let other = a.chat().await;
    a.say(other, "say knows-it").await;
    a.rests(other).await;
    let asked = ASKED.lock().unwrap().iter().rfind(|v| v.to_string().contains("knows-it")).unwrap().clone();
    assert!(asked["messages"][0]["content"].as_str().unwrap().contains("- Likes bikes (`agent`)"), "{asked:#}");
}

/// Many chats at the same time, in all of which something else happens.
#[tokio::test(flavor = "multi_thread")]
async fn many_at_once() {
    let t = T::start().await;
    let a = t.app("nine").await;
    let (mut list, _work) = a.stream(WatchChats {});
    let mut all = vec![];
    for i in 0..12 {
        let id = a.chat().await;
        a.say(id, &format!("buy thing{i}\nlist\nsay done{i}")).await;
        a.say(id, &format!("say second{i}")).await;
        all.push(id);
    }
    for (i, id) in all.iter().enumerate() {
        a.until(*id, "all is done", |c| c.status == Status::Done && c.queue.is_empty()).await;
        let told = a.told(*id).await;
        assert_eq!(told.iter().filter(|l| l.starts_with("user")).count(), if told[0].contains("second") { 1 } else { 2 }, "{told:#?}");
        assert!(told.iter().any(|l| l.contains(&format!("done{i}"))), "{told:#?}");
        assert_eq!(numbers(&a.log(*id, 0).await), (1..=told.len() as u64).collect::<Vec<_>>());
    }
    let mut spent = a.spent().await;
    spent.sort();
    assert_eq!(spent.len(), 12);
    loop {
        let news = tokio::time::timeout(Duration::from_secs(5), list.recv()).await.expect("the list tells it").unwrap();
        if news.len() == 12 && news.iter().all(|c| c.status == Status::Done && c.queue.is_empty()) {
            break;
        }
    }
}

/// The kernel gives a job up while its agent is still in a step. The next job must not begin before that step is over.
#[tokio::test(flavor = "multi_thread")]
async fn never_two_agents_in_one_chat() {
    let mut t = T::start().await;
    let a = t.app("ten").await;
    t.work.abort();
    let kernel = t.test.kernel().clone();
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let k = kernel.clone();
    let first = tokio::spawn(async move { k.run(async { drop(stopped.await) }).await });
    let id = a.chat().await;
    a.say(id, "wait\nsay after").await;
    let waits = || WAITED.lock().unwrap().get(&a.user).copied().unwrap_or(0);
    while waits() == 0 {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    drop(stop);
    first.await.unwrap();
    t.work = tokio::spawn(async move { kernel.run(std::future::pending()).await });
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert_eq!(waits(), 1, "two agents work on it");
    GO.lock().unwrap()[&a.user].notify_one();
    assert_eq!(a.rests(id).await.status, Status::Done);
    assert_eq!(a.told(id).await, ["user wait\nsay after", "Wait Pending", "Wait Done waited", "text after", "end Done"]);
    assert_eq!(waits(), 1);
}
