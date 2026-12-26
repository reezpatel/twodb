//! One thing after the other.
use crate::common::*;
use cord_api::*;
use serde_json::json;
use twodb_contract::prelude::*;

/// The list of people is made by the server when the first app is opened.
#[tokio::test(flavor = "multi_thread")]
async fn a_new_workspace_knows_its_people() {
    let s = start().await;
    // As if the server had not noticed her yet.
    s.work().await;
    s.sql("DELETE FROM cord__person".into()).await;
    let d = Device::new(&s, &s.asha).await;
    d.until("nobody is there", |d| !d.rows::<PersonRow>().is_empty()).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn messages_that_wait() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let first = s.say(&p[1], g, "first").await;
    let phone = Phone::new();
    let d = Device::on(&phone, &s, &p[0]).await;
    s.net.set(Mode::Off);
    let me = p[0].id;
    let info = d.send(write(me, g, "milk one")).await.unwrap();
    assert_eq!((info.message.number, info.message.edited_at), (None, None));
    // Sent again by the screen: there is only one.
    let two = write(me, g, "two");
    d.send(two.clone()).await.unwrap();
    d.send(two.clone()).await.unwrap();
    assert_eq!(d.texts(g).await, ["first", "milk one", "two"]);
    let page = d.list_messages(ListMessages { count: 1, ..list(g) }).await.unwrap();
    assert!(page.more_before && !page.more_after);
    // Older pages do not have them once more.
    let older = d.list_messages(ListMessages { before: first.number, ..list(g) }).await.unwrap();
    assert!(older.messages.iter().all(|m| m.message.number.is_some()));
    // Around the first one, there is nothing after the last one.
    let around = d.list_messages(ListMessages { around: Some(two.message.id), count: 10, ..list(g) }).await.unwrap();
    assert_eq!(around.messages[0].message.text, "two");
    let c = d.get_chat(GetChat { id: g }).await.unwrap();
    assert_eq!((c.last.unwrap().message.text, c.unread), ("two".into(), 1));
    let find = Search { text: "milk".into(), chat: None, sender: None, after: None, count: 0 };
    assert_eq!(d.search(find.clone()).await.unwrap().messages.len(), 1);
    // Changing one that waits is not an edit that others see.
    d.edit_message(EditMessage { id: two.message.id, text: "two!".into() }).await.unwrap();
    // A thread on it, and one deleted for good.
    d.send(reply(me, &two.message, "answer")).await.unwrap();
    let thread = d.list_messages(ListMessages { thread: Some(two.message.id), ..list(g) }).await.unwrap();
    assert_eq!(thread.messages.iter().map(|m| &*m.message.text).collect::<Vec<_>>(), ["answer", "two!"]);
    let shown = d.list_messages(list(g)).await.unwrap().messages.remove(0);
    assert_eq!(shown.thread.unwrap().replies, 1);
    let wrong = write(me, g, "wrong chat");
    d.send(wrong.clone()).await.unwrap();
    d.star(Star { message: wrong.message.id, on: true }).await.unwrap();
    d.react(React { message: wrong.message.id, emoji: "👍".into(), on: true }).await.unwrap();
    d.delete_message(DeleteMessage { id: wrong.message.id }).await.unwrap();
    assert_eq!(d.texts(g).await, ["first", "milk one", "two!"]);
    // One with an answer has to be sent first.
    refused(d.delete_message(DeleteMessage { id: two.message.id }).await, "server.unreachable");
    // The app ends and comes back.
    drop(d);
    let d = phone.reopen().await;
    s.net.set(Mode::Works);
    d.sync().await;
    assert_eq!(d.workspace().refused().unwrap(), []);
    assert_eq!(d.texts(g).await, ["first", "milk one", "two!"]);
    let there = s.web(&p[1], ListMessages { count: 200, ..list(g) }).await.unwrap().messages;
    assert_eq!(there.iter().map(|m| &*m.message.text).filter(|t| !t.is_empty()).collect::<Vec<_>>(), ["two!", "milk one", "first"]);
    assert!(there.iter().all(|m| m.message.edited_at.is_none() && m.message.deleted_at.is_none()));
    d.delete_message(DeleteMessage { id: two.message.id }).await.unwrap();
    d.sync().await;
    assert!(s.web(&p[1], list(g)).await.unwrap().messages[0].message.deleted_at.is_some());
}

/// The reply was lost, so the device thinks that it was never sent.
#[tokio::test(flavor = "multi_thread")]
async fn deleting_one_that_was_sent_after_all() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let d = Device::new(&s, &p[0]).await;
    let m = write(p[0].id, g, "oh no");
    d.send(m.clone()).await.unwrap();
    s.net.set(Mode::NoReply);
    refused(d.workspace().sync_now().await, "server.unreachable");
    // It has arrived.
    assert_eq!(s.web(&p[1], list(g)).await.unwrap().messages[0].message.text, "oh no");
    d.delete_message(DeleteMessage { id: m.message.id }).await.unwrap();
    assert_eq!(d.texts(g).await, Vec::<String>::new());
    s.net.set(Mode::Works);
    d.sync().await;
    d.until("it is not deleted", |d| d.rows::<MessageRow>().iter().any(|m| m.deleted_at.is_some())).await;
    d.sync().await;
    assert!(s.web(&p[1], list(g)).await.unwrap().messages[0].message.deleted_at.is_some());
    assert_eq!(d.refused().unwrap(), []);
    d.until("nobody has to know", |d| d.workspace().refused().unwrap().is_empty()).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_deleted_message_is_empty_at_once() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let m = s.say(&p[0], g, "https://a.example").await;
    let quoting = { let mut r = write(p[1].id, g, "see"); r.message.quote_id = Some(m.id); r };
    s.web(&p[1], quoting).await.unwrap();
    s.web(&p[1], React { message: m.id, emoji: "👍".into(), on: true }).await.unwrap();
    s.web(&p[1], Pin { message: m.id, on: true }).await.unwrap();
    let d = Device::new(&s, &p[0]).await;
    d.star(Star { message: m.id, on: true }).await.unwrap();
    s.net.set(Mode::Off);
    assert_eq!(d.get_chat(GetChat { id: g }).await.unwrap().pins.len(), 1);
    d.delete_message(DeleteMessage { id: m.id }).await.unwrap();
    let page = d.list_messages(ListMessages { around: Some(m.id), ..list(g) }).await.unwrap();
    let shown = page.messages.iter().find(|x| x.message.id == m.id).unwrap();
    assert_eq!((&*shown.message.text, shown.reactions.len(), shown.starred, shown.attachments.len()), ("", 0, false, 0));
    assert!(page.messages.iter().any(|x| x.quote.as_ref().is_some_and(|q| q.deleted)));
    assert!(d.get_chat(GetChat { id: g }).await.unwrap().pins.is_empty());
    assert!(d.starred(ListStarred { after: None, count: 0 }).await.unwrap().messages.is_empty());
    assert!(d.media(ListMedia { chat: g, kind: "links".into(), after: None, count: 0 }).await.unwrap().messages.is_empty());
    refused(d.edit_message(EditMessage { id: m.id, text: "x".into() }).await, "cord.deleted");
    refused(d.react(React { message: m.id, emoji: "👍".into(), on: true }).await, "cord.deleted");
    s.net.set(Mode::Works);
    d.sync().await;
    assert_eq!(d.workspace().refused().unwrap(), []);
}

#[tokio::test(flavor = "multi_thread")]
async fn chats_begun_without_a_network() {
    let s = start().await;
    let p = s.people(&["Ben Cho", "Cleo Diaz"]).await;
    let (a, b) = (Device::new(&s, &p[0]).await, Device::new(&s, &p[1]).await);
    s.net.set(Mode::Off);
    // Both begin the same one.
    let one = a.open_direct(OpenDirect { user: p[1].id }).await.unwrap().chat.id;
    assert_eq!(b.open_direct(OpenDirect { user: p[0].id }).await.unwrap().chat.id, one);
    a.send(write(p[0].id, one, "hello")).await.unwrap();
    b.send(write(p[1].id, one, "hi")).await.unwrap();
    let g = Id::new();
    a.create_group(CreateGroup { id: g, title: " Trip ".into(), members: vec![p[1].id, p[2].id] }).await.unwrap();
    a.send(write(p[0].id, g, "Who comes?")).await.unwrap();
    s.net.set(Mode::Works);
    for d in [&a, &b, &a, &b] { d.sync().await }
    assert_eq!(a.texts(one).await, ["hello", "hi"]);
    assert_eq!(b.texts(one).await, ["hello", "hi"]);
    let trip = b.get_chat(GetChat { id: g }).await.unwrap();
    assert_eq!((&*trip.chat.title, trip.members.len(), trip.unread), ("Trip", 3, 1));
    assert_eq!((a.workspace().refused().unwrap(), b.workspace().refused().unwrap()), (vec![], vec![]));
    // The rules of the group hold at once: any member adds, only admins do the rest.
    s.net.set(Mode::Off);
    let not_me = b.get_chat(GetChat { id: g }).await.unwrap().chat;
    refused(b.save_chat(SaveChat { chat: ChatRow { title: "Mine".into(), ..not_me.clone() } }).await, "cord.not_admin");
    refused(b.remove_member(RemoveMember { chat: g, user: p[2].id }).await, "cord.not_admin");
    refused(b.set_admin(SetAdmin { chat: g, user: p[1].id, admin: true }).await, "cord.not_admin");
    refused(b.add_members(AddMembers { chat: one, users: vec![p[2].id] }).await, "cord.direct");
    refused(b.leave(LeaveChat { chat: g }).await, "server.unreachable");
    refused(a.delete_chat(DeleteChat { chat: g }).await, "server.unreachable");
    refused(a.set_admin(SetAdmin { chat: g, user: p[0].id, admin: false }).await, "server.unreachable");
    a.remove_member(RemoveMember { chat: g, user: p[2].id }).await.unwrap();
    a.sync_later(&s).await;
    b.sync().await;
    b.add_members(AddMembers { chat: g, users: vec![p[2].id] }).await.unwrap();
    b.sync().await;
    a.sync().await;
    assert_eq!(a.get_chat(GetChat { id: g }).await.unwrap().members.len(), 3);
}
impl Device {
    async fn sync_later(&self, s: &Running) {
        s.net.set(Mode::Works);
        self.sync().await;
    }
}

/// Nothing of a chat is left on the device of somebody who is not in it any more.
#[tokio::test(flavor = "multi_thread")]
async fn removed_from_a_chat() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let other = s.group(&p[1], &[&p[0]]).await;
    let secret = s.say(&p[0], g, "secret milk").await;
    s.web(&p[0], reply(p[0].id, &secret, "hidden")).await.unwrap();
    s.say(&p[0], other, "milk").await;
    let d = Device::new(&s, &p[1]).await;
    d.star(Star { message: secret.id, on: true }).await.unwrap();
    d.follow_thread(FollowThread { message: secret.id, on: true }).await.unwrap();
    d.mark_read(MarkRead { chat: g, thread: None, number: 99 }).await.unwrap();
    d.sync().await;
    s.net.set(Mode::Off);
    let lost = write(p[1].id, g, "what I wanted to say");
    d.send(lost.clone()).await.unwrap();
    d.react(React { message: secret.id, emoji: "👍".into(), on: true }).await.unwrap();
    s.web(&p[0], RemoveMember { chat: g, user: p[1].id }).await.unwrap();
    s.say(&p[0], g, "now we can talk").await;
    s.net.set(Mode::Works);
    d.sync().await;
    d.sync().await;
    for (table, rows) in crate::offline::everything(&d) {
        for (id, r) in rows {
            assert!(!r.to_string().contains(&g.to_string()) && !id.contains(&g.to_string()), "{table}: {r}");
        }
    }
    let found = d.search(Search { text: "milk".into(), chat: None, sender: None, after: None, count: 0 }).await.unwrap().messages;
    assert_eq!(found.iter().map(|m| &*m.message.text).collect::<Vec<_>>(), ["milk"]);
    assert_eq!(d.start(Start {}).await.unwrap().chats.len(), 1);
    refused(d.list_messages(list(g)).await, "cord.not_found");
    refused(d.list_messages(ListMessages { thread: Some(secret.id), ..list(g) }).await, "cord.not_found");
    // The user learns only what matters, and can copy the text.
    let r = d.refused().unwrap();
    assert_eq!(r.len(), 1, "{r:?}");
    assert_eq!((&*r[0].what, r[0].chat, r[0].text.as_deref(), &*r[0].code), ("message", Some(g), Some("what I wanted to say"), "cord.not_found"));
    d.dismiss_refused(r[0].id).unwrap();
    assert_eq!(d.refused().unwrap(), []);
    // In the file of the database, the text is nowhere either.
    d.workspace().read(|r| r.count(MessageRow::query().search("secret"))).map(|n| assert_eq!(n, 0)).unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn refused_later() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let d = Device::new(&s, &p[1]).await;
    s.net.set(Mode::Off);
    d.send(write(p[1].id, g, "too late")).await.unwrap();
    let chat = s.web(&p[0], GetChat { id: g }).await.unwrap().chat;
    s.web(&p[0], SaveChat { chat: ChatRow { who_writes: "admins".into(), ..chat } }).await.unwrap();
    s.net.set(Mode::Works);
    d.sync().await;
    let r = d.refused().unwrap();
    assert_eq!((r.len(), &*r[0].code, r[0].text.as_deref(), r[0].name.as_deref()), (1, "cord.only_admins_write", Some("too late"), Some("Home")));
    // From now on it is refused at once.
    refused(d.send(write(p[1].id, g, "again")).await, "cord.only_admins_write");
    assert_eq!(d.texts(g).await, Vec::<String>::new());
}

/// Two ticks appear without anybody doing anything, and only once.
#[tokio::test(flavor = "multi_thread")]
async fn what_arrived_is_told() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let m = s.say(&p[0], g, "are you there?").await;
    let d = Device::new(&s, &p[1]).await;
    d.until("no receipt", |d| d.rows::<ReceiptRow>().iter().any(|r| r.user_id == p[1].id && Some(r.delivered) >= m.number)).await;
    d.sync().await;
    let r = s.web(&p[0], GetReceipts { message: m.id }).await.unwrap();
    assert_eq!((r.len(), r[0].delivered >= m.number.unwrap(), r[0].read), (1, true, 0));
    // One's own messages are no reason to tell anything, so nothing goes in circles.
    d.send(write(p[1].id, g, "yes")).await.unwrap();
    d.sync().await;
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert!(!d.workspace().state().unsent);
    // Reading: others see it, and nothing is unread.
    d.mark_read(MarkRead { chat: g, thread: None, number: 1000 }).await.unwrap();
    assert_eq!(d.get_chat(GetChat { id: g }).await.unwrap().unread, 0);
    d.sync().await;
    assert!(s.web(&p[0], GetReceipts { message: m.id }).await.unwrap()[0].read >= m.number.unwrap());
    // Whoever does not show it does not see it either.
    d.save_preference(SavePreference { preference: PreferenceRow { receipts: false, ..cord_core::people::standard(p[1].id) } }).await.unwrap();
    d.sync().await;
    assert_eq!(s.web(&p[0], GetReceipts { message: m.id }).await.unwrap()[0].read, 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn forwarding() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let (a, b) = (s.group(&p[0], &[&p[1]]).await, s.group(&p[0], &[&p[1]]).await);
    let (one, two) = (s.say(&p[1], a, "one").await, s.say(&p[1], a, "two").await);
    let d = Device::new(&s, &p[0]).await;
    s.net.set(Mode::Off);
    let r = Forward { key: "k".into(), messages: vec![two.id, one.id], to: vec![b] };
    d.forward(r.clone()).await.unwrap();
    d.forward(r).await.unwrap();
    assert_eq!(d.texts(b).await, ["one", "two"]);
    s.net.set(Mode::Works);
    d.sync().await;
    let there = s.web(&p[1], ListMessages { count: 200, ..list(b) }).await.unwrap().messages;
    assert_eq!(there.iter().filter(|m| m.message.forwarded).map(|m| &*m.message.text).collect::<Vec<_>>(), ["two", "one"]);
    assert_eq!(d.workspace().refused().unwrap(), []);
}

#[tokio::test(flavor = "multi_thread")]
async fn what_goes_to_the_server() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let d = Device::new(&s, &p[1]).await;
    s.net.set(Mode::Off);
    d.send(write(p[1].id, g, "bye")).await.unwrap();
    s.net.set(Mode::Works);
    // What was written before leaving is there.
    d.call_json("cord.chat.leave", json!({ "chat": g })).await.unwrap();
    assert!(d.rows::<ChatRow>().is_empty());
    assert_eq!(d.workspace().refused().unwrap(), []);
    let left = s.web(&p[0], ListMessages { count: 200, ..list(g) }).await.unwrap().messages;
    assert!(left.iter().any(|m| m.message.text == "bye"));
    assert_eq!(d.call_json("kernel.members", json!(null)).await.unwrap().as_array().unwrap().len(), 2);
    refused(d.call_json("cord.nothing", json!({})).await, "method_not_found");
    refused(d.call_json("cord.chat.get", json!({ "id": 5 })).await, "invalid_params");
    refused(d.call_json_with_files("cord.search", json!({}), vec![]).await, "invalid_params");
}

/// Whoever answers follows the thread again, on the device at once.
#[tokio::test(flavor = "multi_thread")]
async fn answering_follows_again() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let top = s.say(&p[1], g, "who brings milk?").await;
    let d = Device::new(&s, &p[1]).await;
    d.follow_thread(FollowThread { message: top.id, on: false }).await.unwrap();
    d.sync().await;
    s.net.set(Mode::Off);
    let follows = |d: &Device| d.rows::<MyThreadRow>().iter().map(|t| t.follows).collect::<Vec<_>>();
    assert_eq!(follows(&d), [false]);
    d.send(reply(p[1].id, &top, "I do")).await.unwrap();
    assert_eq!(follows(&d), [true]);
    s.net.set(Mode::Works);
    d.sync().await;
    assert_eq!(follows(&d), [true]);
}

/// Somebody who may not write any more can still delete, but not take down a pin. It is not shown all the same.
#[tokio::test(flavor = "multi_thread")]
async fn deleting_what_an_admin_has_pinned() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let m = s.say(&p[1], g, "mine").await;
    s.web(&p[0], Pin { message: m.id, on: true }).await.unwrap();
    let chat = s.web(&p[0], GetChat { id: g }).await.unwrap().chat;
    s.web(&p[0], SaveChat { chat: ChatRow { who_writes: "admins".into(), ..chat } }).await.unwrap();
    let d = Device::new(&s, &p[1]).await;
    s.net.set(Mode::Off);
    assert_eq!(d.get_chat(GetChat { id: g }).await.unwrap().pins.len(), 1);
    d.delete_message(DeleteMessage { id: m.id }).await.unwrap();
    assert_eq!(d.get_chat(GetChat { id: g }).await.unwrap().pins, vec![]);
    s.net.set(Mode::Works);
    d.sync().await;
    assert_eq!(d.workspace().refused().unwrap(), []);
}

/// All old ones are cleared, and what was written afterwards is found everywhere, before the server has it.
#[tokio::test(flavor = "multi_thread")]
async fn writing_into_a_cleared_chat() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let me = p[1].id;
    for n in 0..4 { s.say(&p[0], g, &format!("old milk https://example.com/{n}")).await; }
    let pinned = s.web(&p[1], write(me, g, "pinned")).await.unwrap().message;
    let d = Device::new(&s, &p[1]).await;
    let links = |after, count| d.media(ListMedia { chat: g, kind: "links".into(), after, count });
    let find = |chat| d.search(Search { text: "milk".into(), chat, sender: None, after: None, count: 0 });
    d.pin(Pin { message: pinned.id, on: true }).await.unwrap();
    d.sync().await;
    s.net.set(Mode::Off);
    assert_eq!(d.get_chat(GetChat { id: g }).await.unwrap().pins.len(), 1);
    d.delete_message(DeleteMessage { id: pinned.id }).await.unwrap();
    assert_eq!(d.get_chat(GetChat { id: g }).await.unwrap().pins, vec![]);
    let new = d.send(write(me, g, "new milk https://example.com/new")).await.unwrap().message;
    // In the middle of a chat, nothing hangs on that is far below. Nor above, where a page that ends at the last one is put before it.
    let some = d.list_messages(ListMessages { after: Some(0), count: 2, ..list(g) }).await.unwrap();
    assert!(some.more_after && some.messages.iter().all(|m| m.message.id != new.id));
    let up_to = d.list_messages(ListMessages { before: Some(1000), ..list(g) }).await.unwrap();
    assert!(!up_to.more_after && up_to.messages.iter().all(|m| m.message.id != new.id));
    // It is on the first page, and only there.
    let first = links(None, 2).await.unwrap();
    assert_eq!(first.messages[0].message.id, new.id);
    let second = links(first.next, 10).await.unwrap();
    assert!(!second.messages.is_empty() && second.messages.iter().all(|m| m.message.id != new.id));
    d.save_mine(SaveMine { mine: MyChatRow { cleared: i64::MAX, ..mine(me, g) } }).await.unwrap();
    d.follow_thread(FollowThread { message: new.id, on: true }).await.unwrap();
    d.send(reply(me, &new, "in a thread")).await.unwrap();
    for chat in [None, Some(g)] { assert_eq!(find(chat).await.unwrap().messages.iter().map(|m| m.message.id).collect::<Vec<_>>(), [new.id]); }
    assert_eq!(links(None, 0).await.unwrap().messages.len(), 1);
    assert_eq!(d.list_threads(ListThreads { unread: false, after: None, count: 0 }).await.unwrap().messages.len(), 1);
    d.star(Star { message: new.id, on: true }).await.unwrap();
    assert_eq!(d.starred(ListStarred { after: None, count: 0 }).await.unwrap().messages.len(), 1);
}

/// What was cleared is not new in its threads either, at once and as the server sees it.
#[tokio::test(flavor = "multi_thread")]
async fn clearing_a_chat_with_threads() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let top = s.say(&p[1], g, "who brings milk?").await;
    let last = s.web(&p[0], reply(p[0].id, &top, "me")).await.unwrap().message.number.unwrap();
    let d = Device::new(&s, &p[1]).await;
    assert_eq!(d.start(Start {}).await.unwrap().threads, 1);
    s.net.set(Mode::Off);
    d.save_mine(SaveMine { mine: MyChatRow { cleared: i64::MAX, read: 99, ..mine(p[1].id, g) } }).await.unwrap();
    let read = |d: &Device| d.rows::<MyThreadRow>().iter().map(|t| t.read).collect::<Vec<_>>();
    assert_eq!((read(&d), d.rows::<MyChatRow>()[0].cleared, d.rows::<MyChatRow>()[0].read), (vec![last], last, last));
    s.net.set(Mode::Works);
    d.sync().await;
    assert_eq!((read(&d), d.start(Start {}).await.unwrap().threads), (vec![last], 0));
    assert_eq!(s.web(&p[1], Start {}).await.unwrap().threads, 0);
}

/// A new group that is refused is not on the device any more, but its name says which one it was.
#[tokio::test(flavor = "multi_thread")]
async fn a_new_group_that_is_refused() {
    let s = start().await;
    let p = s.people(&["Ben Cho", "Cleo Ray"]).await;
    let taken = s.group(&p[0], &[&p[2]]).await;
    let d = Device::new(&s, &p[1]).await;
    s.net.set(Mode::Off);
    d.create_group(CreateGroup { id: taken, title: "Holiday".into(), members: vec![p[0].id] }).await.unwrap();
    s.net.set(Mode::Works);
    d.sync().await;
    d.sync().await;
    assert!(d.rows::<ChatRow>().is_empty());
    let r = d.refused().unwrap();
    assert!(r.iter().any(|r| (&*r.what, r.chat, r.name.as_deref()) == ("chat", Some(taken), Some("Holiday"))), "{r:?}");
}
