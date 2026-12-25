use crate::*;

fn page(p: &MessagePage) -> Vec<(&str, u32, u32)> {
    p.messages.iter().map(|m| (&*m.message.text, m.thread.as_ref().map_or(0, |t| t.replies), m.thread.as_ref().map_or(0, |t| t.unread))).collect()
}
async fn threads(t: &T, who: &str, unread: bool) -> MessagePage {
    t.who(who).call(ListThreads { unread, after: None, count: 0 }).await.unwrap()
}

#[tokio::test]
async fn one_level_and_the_tick_box() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben", "cleo"]).await;
    let top = t.say("asha", g, "Who buys milk?").await;
    let r = t.reply("ben", &top, "I can").await;
    refused(t.who("cleo").call(send(MessageRow { thread_id: Some(r.id), ..message(g, "cleo", "x") })).await, "cord.one_level");
    refused(t.who("cleo").call(FollowThread { message: r.id, on: true }).await, "cord.one_level");
    let both = t.who("cleo").call(send(MessageRow { thread_id: Some(top.id), also_in_chat: true, ..message(g, "cleo", "Two bottles") })).await.unwrap().message;
    t.reply("ben", &top, "ok").await;
    // Only what was sent to the chat too is there.
    assert_eq!(t.chat("asha", g).await[3..], ["asha: Who buys milk?", "cleo: Two bottles"]);
    let open = ListMessages { thread: Some(top.id), ..list(g) };
    let p = t.who("cleo").call(open.clone()).await.unwrap();
    assert_eq!(texts(&p), ["ok", "Two bottles", "I can", "Who buys milk?"]);
    let info = t.one("asha", top.id).await.thread.unwrap();
    assert_eq!((info.replies, info.people.iter().map(|u| name_of(*u)).collect::<Vec<_>>(), info.follows, info.unread), (3, vec!["ben", "cleo"], true, 3));
    assert_eq!(t.one("asha", both.id).await.thread, None);
    // Pages of a thread.
    let p = t.who("cleo").call(ListMessages { count: 2, ..open.clone() }).await.unwrap();
    assert_eq!((texts(&p), p.more_before, p.more_after), (vec!["ok", "Two bottles"], true, false));
    let p = t.who("cleo").call(ListMessages { count: 2, before: Some(both.number.unwrap()), ..open.clone() }).await.unwrap();
    assert_eq!((texts(&p), p.more_before, p.more_after), (vec!["I can", "Who buys milk?"], false, true));
    refused(t.who("cleo").call(ListMessages { chat: t.group(&["cleo"]).await, ..open }).await, "cord.not_found");
    // The first message goes, the thread stays.
    t.who("asha").call(DeleteMessage { id: top.id }).await.unwrap();
    t.reply("ben", &top, "still here").await;
    assert_eq!(t.one("asha", top.id).await.thread.unwrap().replies, 4);
    t.who("ben").call(DeleteMessage { id: r.id }).await.unwrap();
    assert_eq!(t.one("asha", top.id).await.thread.unwrap().replies, 3);
}

#[tokio::test]
async fn who_follows() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben", "cleo", "dan"]).await;
    let top = t.say("asha", g, "top").await;
    let follows = async |who: &str| t.one(who, top.id).await.thread.map(|i| (i.follows, i.unread));
    assert_eq!(follows("asha").await, None);
    t.reply("ben", &top, "1").await;
    // Its author, and whoever writes in it.
    assert_eq!((follows("asha").await, follows("ben").await, follows("cleo").await), (Some((true, 1)), Some((true, 0)), Some((false, 0))));
    // Whoever is mentioned, from this message on.
    t.reply("ben", &top, &format!("2 <@{}>", user("cleo"))).await;
    assert_eq!(follows("cleo").await, Some((true, 1)));
    assert!(!t.info("cleo", g).await.mentioned, "a reply is not in the chat");
    // Switched off, and on again: what was there is still new.
    t.who("asha").call(FollowThread { message: top.id, on: false }).await.unwrap();
    t.reply("ben", &top, "3").await;
    assert_eq!(follows("asha").await, Some((false, 0)));
    t.who("asha").call(FollowThread { message: top.id, on: true }).await.unwrap();
    assert_eq!(follows("asha").await, Some((true, 3)));
    // By hand: what was there before is not new.
    t.who("dan").call(FollowThread { message: top.id, on: true }).await.unwrap();
    t.reply("ben", &top, "4").await;
    assert_eq!(follows("dan").await, Some((true, 1)));
    // Everybody, but not whoever switched it off by hand before.
    t.who("dan").call(FollowThread { message: top.id, on: false }).await.unwrap();
    let last = t.reply("ben", &top, "5 <@all>").await;
    assert_eq!(follows("dan").await, Some((true, 1)));

    assert_eq!(t.who("asha").call(Start {}).await.unwrap().threads, 1);
    t.who("asha").call(MarkRead { chat: g, thread: Some(top.id), number: last.number.unwrap() - 1 }).await.unwrap();
    assert_eq!(follows("asha").await, Some((true, 1)));
    t.who("asha").call(MarkRead { chat: g, thread: Some(top.id), number: 9999 }).await.unwrap();
    assert_eq!((follows("asha").await, t.who("asha").call(Start {}).await.unwrap().threads), (Some((true, 0)), 0));
    t.reply("ben", &top, "6").await;
    assert_eq!(follows("asha").await, Some((true, 1)), "a number that did not exist yet was not read");
    // Nor can an app say it.
    let mut d = t.phone("asha").await;
    d.run("UPDATE cord__my_thread SET read = 900");
    d.sync().await;
    t.reply("ben", &top, "7").await;
    assert_eq!(follows("asha").await, Some((true, 1)));

    // Somebody who left does not follow what is answered to them.
    let old = t.say("cleo", g, "bye").await;
    t.who("cleo").call(LeaveChat { chat: g }).await.unwrap();
    t.reply("ben", &old, "bye").await;
    assert_eq!(t.count(&format!("my_thread WHERE user_id = '{}'", user("cleo"))).await, 0);
}

#[tokio::test]
async fn the_page_of_threads() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let mut tops = vec![];
    for n in 0..3 { tops.push(t.say("asha", g, &format!("t{n}")).await); }
    for n in [1, 0, 2, 0] {
        t.pass(1000).await;
        t.reply("ben", &tops[n], "r").await;
    }
    t.who("asha").call(MarkRead { chat: g, thread: Some(tops[2].id), number: 9999 }).await.unwrap();
    assert_eq!(page(&threads(&t, "asha", false).await), [("t0", 2, 2), ("t2", 1, 0), ("t1", 1, 1)]);
    assert_eq!(page(&threads(&t, "asha", true).await), [("t0", 2, 2), ("t1", 1, 1)]);
    assert_eq!(t.who("asha").call(Start {}).await.unwrap().threads, 2);
    let p = t.who("asha").call(ListThreads { unread: false, after: None, count: 2 }).await.unwrap();
    let p2 = t.who("asha").call(ListThreads { unread: false, after: p.next.clone(), count: 2 }).await.unwrap();
    assert_eq!((page(&p).len(), page(&p2), p2.next.as_ref()), (2, vec![("t1", 1, 1)], None));
    // Cleared chats have none any more.
    t.who("asha").call(SaveMine { mine: MyChatRow { cleared: 9999, ..mine(g, "asha") } }).await.unwrap();
    assert_eq!((threads(&t, "asha", false).await.messages.len(), t.who("asha").call(Start {}).await.unwrap().threads), (0, 0));
    assert_eq!(t.one("asha", tops[0].id).await.thread.unwrap().unread, 0);
    t.reply("ben", &tops[0], "r").await;
    assert_eq!(page(&threads(&t, "asha", true).await), [("t0", 3, 1)]);
}
