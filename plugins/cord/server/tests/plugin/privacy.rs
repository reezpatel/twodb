//! For somebody who was never in a chat, was removed from it, or left the workspace.
use crate::*;
use twodb_sdk::Method;

const TABLES: [&str; 11] = ["chat", "member", "message", "reaction", "attachment", "pin", "receipt", "my_chat", "my_thread", "star", "call"];

struct Secret {
    chat: Id<ChatRow>,
    message: MessageRow,
    file: AttachmentRow,
    call: Id<CallRow>,
}
/// A chat with something in every table.
async fn secret(t: &T, chat: Id<ChatRow>) -> Secret {
    let m = message(chat, "asha", "the secret plan https://example.com");
    let file = attachment(&m, "image/png", 3);
    t.who("asha").call(SendMessage { message: m.clone(), attachments: vec![file.clone()] }).await.unwrap();
    t.upload("asha", &file, b"abc").await;
    t.reply("ben", &m, "secret reply").await;
    t.who("ben").call(React { message: m.id, emoji: "👍".into(), on: true }).await.unwrap();
    t.who("ben").call(Pin { message: m.id, on: true }).await.unwrap();
    t.who("ben").call(Star { message: m.id, on: true }).await.unwrap();
    t.who("ben").call(MarkRead { chat, thread: None, number: 999 }).await.unwrap();
    let row = CallRow { id: Id::new(), chat_id: chat, by: user("asha"), video: true, state: "ended".into(), started_at: now(), answered_at: None, ended_at: Some(now()) };
    t.sql(&format!("INSERT INTO cord__call(id, chat_id, by, video, state, started_at, ended_at) VALUES('{}', '{chat}', '{}', 1, 'ended', 1, 2)", row.id, row.by)).await;
    Secret { chat, message: m, file, call: row.id }
}
async fn sees_nothing(t: &T, who: &str, s: &Secret) {
    let (c, m) = (t.who(who), &s.message);
    macro_rules! no {
        ($code:literal: $($call:expr),* $(,)?) => { $(refused(c.call($call).await, $code);)* };
    }
    let before = everything(t).await;
    no!("cord.not_found":
        GetChat { id: s.chat },
        SaveChat { chat: ChatRow { id: s.chat, ..group_row(who) } },
        AddMembers { chat: s.chat, users: vec![user(who)] },
        RemoveMember { chat: s.chat, user: user("asha") },
        SetAdmin { chat: s.chat, user: user(who), admin: true },
        LeaveChat { chat: s.chat },
        DeleteChat { chat: s.chat },
        SaveMine { mine: mine(s.chat, who) },
        ListMedia { chat: s.chat, kind: "pictures".into(), after: None, count: 0 },
        ListMedia { chat: s.chat, kind: "links".into(), after: None, count: 0 },
        list(s.chat),
        ListMessages { thread: Some(m.id), ..list(s.chat) },
        send(message(s.chat, who, "let me in")),
        send(MessageRow { thread_id: Some(m.id), ..message(s.chat, who, "x") }),
        Uploaded { attachment: s.file.id },
        EditMessage { id: m.id, text: "x".into() },
        DeleteMessage { id: m.id },
        React { message: m.id, emoji: "👍".into(), on: true },
        React { message: m.id, emoji: "👍".into(), on: false },
        Star { message: m.id, on: true },
        Pin { message: m.id, on: true },
        Forward { key: "x".into(), messages: vec![m.id], to: vec![] },
        GetReceipts { message: m.id },
        MarkRead { chat: s.chat, thread: None, number: 1 },
        MarkRead { chat: s.chat, thread: Some(m.id), number: 1 },
        Search { chat: Some(s.chat), ..find("secret") },
        FollowThread { message: m.id, on: true },
        Looking { device: "x".into(), chat: Some(s.chat), thread: None, hidden: false },
        Typing { chat: s.chat, thread: None },
        StartCall { chat: s.chat, video: false, device: "x".into() },
        AnswerCall { id: s.call, device: "x".into() },
        EndCall { id: s.call, why: "ended".into() },
    );
    refused(t.who(who).inside().call(Post { chat: s.chat, text: "x".into(), id: None }).await, "cord.not_found");
    c.call(MarkArrived { chats: vec![Arrived { chat: s.chat, number: 1 }] }).await.unwrap();
    // With one's own chat, but the message of the other.
    let own = t.group(&[who]).await;
    let with = |m: MessageRow| c.call(send(m));
    refused(with(MessageRow { quote_id: Some(m.id), ..message(own, who, "x") }).await, "cord.not_found");
    refused(with(MessageRow { thread_id: Some(m.id), ..message(own, who, "x") }).await, "cord.not_found");
    // The same id again says only that it is taken.
    refused(with(MessageRow { id: m.id, ..message(own, who, "x") }).await, "cord.invalid");
    refused(c.call(ListMessages { around: Some(m.id), ..list(own) }).await, "cord.not_found");
    refused(c.call(Looking { device: "x".into(), chat: Some(own), thread: Some(m.id), hidden: false }).await, "cord.not_found");
    let mine = c.call(send(message(own, who, "my own"))).await.unwrap().message;
    refused(c.call(Forward { key: "x".into(), messages: vec![mine.id], to: vec![s.chat] }).await, "cord.not_found");

    let start = c.call(Start {}).await.unwrap();
    assert!(start.chats.iter().all(|i| i.chat.id != s.chat) && start.threads == 0);
    let found = [
        c.call(find("secret")).await.unwrap(),
        c.call(Search { sender: Some(user("asha")), ..find("") }).await.unwrap(),
        c.call(ListStarred { after: None, count: 0 }).await.unwrap(),
        c.call(ListThreads { unread: false, after: None, count: 0 }).await.unwrap(),
    ];
    assert!(found.iter().all(|p| p.messages.is_empty()));
    assert_eq!(c.call(ListCalls { missed: false, after: None, count: 0 }).await.unwrap().calls, []);
    for image in [None, Some(twodb_sdk::ImageSize::Small)] {
        assert_eq!(t.k.kernel().download_link(t.file(who, &s.file), "x", image).await.unwrap_err().code, "not_found");
    }
    assert_eq!(t.k.kernel().upload_link(t.file(who, &s.file), 3, "image/png").await.unwrap_err().code, "not_found");

    // An app that knows all the ids, and does not keep to the rules.
    let mut d = t.phone(who).await;
    let shown = |d: &TestDevice| TABLES.map(|table| d.get(&format!("SELECT count(*) FROM cord__{table} WHERE {} = '{}'", if table == "chat" { "id" } else { "chat_id" }, s.chat)));
    let nothing = TABLES.map(|_| "0".to_string());
    assert_eq!(shown(&d), nothing);
    d.insert(&member_row(s.chat, who, who, true), &[]);
    d.insert(&message(s.chat, who, "x"), &[]);
    d.insert(&ReactionRow { message_id: m.id, user_id: user(who), emoji: "👍".into(), chat_id: s.chat, at: 1 }, &[]);
    d.insert(&attachment(m, "image/png", 1), &[]);
    d.insert(&AttachmentRow { id: Id::new(), file: s.file.file, chat_id: own, message_id: mine.id, ..s.file.clone() }, &[]);
    d.insert(&PinRow { chat_id: s.chat, message_id: m.id, by: user(who), at: 1 }, &[]);
    d.insert(&ReceiptRow { chat_id: s.chat, user_id: user(who), delivered: 1, read: 1 }, &[]);
    d.insert(&crate::mine(s.chat, who), &[]);
    d.insert(&MyThreadRow { user_id: user(who), message_id: m.id, chat_id: s.chat, follows: true, read: 0 }, &[]);
    d.insert(&StarRow { user_id: user(who), message_id: m.id, chat_id: s.chat, at: 1 }, &[]);
    // With the own chat named instead.
    d.insert(&ReactionRow { message_id: m.id, user_id: user(who), emoji: "🎉".into(), chat_id: own, at: 1 }, &[]);
    assert_eq!(d.sync().await.refused.len(), 11);
    assert_eq!(shown(&d), nothing);
    let after = everything(t).await;
    assert_eq!(before, after.into_iter().filter(|r| !r.contains(&own.to_string())).collect::<Vec<_>>(), "nothing has changed");
}
/// All rows that do not belong to the workspace itself.
async fn everything(t: &T) -> Vec<String> {
    let mut all = vec![];
    for table in TABLES.iter().chain(&["mention"]) {
        let columns = t.rows(&format!("SELECT name FROM pragma_table_info('cord__{table}') WHERE name <> '_id'")).await.join(" || '|', '') || coalesce(");
        all.extend(t.rows(&format!("SELECT '{table}: ' || coalesce({columns}, '') FROM cord__{table} ORDER BY 1")).await);
    }
    all
}

#[tokio::test]
async fn never_in_the_chat() {
    let t = T::start().await;
    for chat in [t.direct("asha", "ben").await, t.group(&["asha", "ben"]).await] {
        let s = secret(&t, chat).await;
        sees_nothing(&t, "dan", &s).await;
        t.pass(MINUTE).await;
    }
}

#[tokio::test]
async fn removed_from_it() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben", "cleo"]).await;
    let s = secret(&t, g).await;
    let mut phone = t.phone("cleo").await;
    assert_eq!(phone.get("SELECT count(*) FROM cord__message WHERE kind = 'text'"), "2");
    t.who("cleo").call(MarkRead { chat: g, thread: None, number: 999 }).await.unwrap();
    t.who("cleo").call(Star { message: s.message.id, on: true }).await.unwrap();
    t.who("cleo").call(FollowThread { message: s.message.id, on: true }).await.unwrap();
    t.say("asha", g, &format!("<@{}>", user("cleo"))).await;
    t.who("asha").call(RemoveMember { chat: g, user: user("cleo") }).await.unwrap();
    phone.sync().await;
    assert_eq!(phone.get("SELECT (SELECT count(*) FROM cord__message) + (SELECT count(*) FROM cord__chat) + (SELECT count(*) FROM cord__my_chat) + (SELECT count(*) FROM cord__star) + (SELECT count(*) FROM cord__my_thread)"), "0");
    sees_nothing(&t, "cleo", &s).await;
    // Whoever leaves by themselves too.
    t.who("ben").call(LeaveChat { chat: g }).await.unwrap();
    t.pass(MINUTE).await;
    sees_nothing(&t, "ben", &s).await;
}

#[tokio::test]
async fn left_the_workspace() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben", "cleo"]).await;
    let s = secret(&t, g).await;
    let mut phone = t.phone("cleo").await;
    t.sent().await;
    t.k.workspace().remove_member(user("the owner"), user("cleo")).await.unwrap();
    // At once, also before the plugin has heard of it.
    for _ in 0..2 {
        async fn ask<M: Method>(t: &T, m: M) -> Result<serde_json::Value> {
            let signed_in = twodb_kernel::SignedIn::User(user("cleo"));
            t.k.kernel().call_from_outside(twodb_kernel::OutsideCall { signed_in, workspace: t.k.workspace().id(), spaces: vec![], method: M::NAME, params: serde_json::to_value(m).unwrap() }).await
        }
        for r in [ask(&t, Start {}).await, ask(&t, list(g)).await, ask(&t, find("secret")).await, ask(&t, send(message(g, "cleo", "x"))).await] {
            assert!(r.is_err());
        }
        assert!(phone.try_sync().await.is_err());
        t.work().await;
    }
    assert!(t.k.kernel().download_link(t.file("cleo", &s.file), "x", None).await.is_err());
    t.say("asha", g, "secret").await;
    assert_eq!(t.sent().await, ["ben:Message:Home|asha: secret"]);
    // They come back to the workspace, but not into the group.
    t.phone("cleo").await;
    sees_nothing(&t, "cleo", &s).await;
}
