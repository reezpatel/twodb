use crate::{random::Dice, *};

#[tokio::test]
async fn what_counts() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let a = t.say("asha", g, "1").await;
    t.say("asha", g, &format!("<@{}>", user("ben"))).await;
    t.reply("asha", &a, "in the thread").await;
    t.say("ben", g, "own").await;
    let gone = t.say("asha", g, "<@all>").await;
    let info = t.info("ben", g).await;
    assert_eq!((info.unread, info.mentioned), (3, true));
    t.who("ben").call(MarkRead { chat: g, thread: None, number: gone.number.unwrap() - 1 }).await.unwrap();
    let info = t.info("ben", g).await;
    assert_eq!((info.unread, info.mentioned), (1, true));
    t.who("asha").call(DeleteMessage { id: gone.id }).await.unwrap();
    let info = t.info("ben", g).await;
    assert_eq!((info.unread, info.mentioned), (0, false));
    // An edit can add and take away a mention.
    let m = t.say("asha", g, "x").await;
    t.who("asha").call(EditMessage { id: m.id, text: format!("<@{}>", user("ben")) }).await.unwrap();
    assert!(t.info("ben", g).await.mentioned);
    t.who("asha").call(EditMessage { id: m.id, text: "x".into() }).await.unwrap();
    assert!(!t.info("ben", g).await.mentioned);
    assert!(!t.info("asha", g).await.mentioned);
    // Marked by hand, until it is read.
    t.who("ben").call(MarkRead { chat: g, thread: None, number: 9999 }).await.unwrap();
    t.who("ben").call(SaveMine { mine: MyChatRow { unread_mark: true, ..mine(g, "ben") } }).await.unwrap();
    t.who("ben").call(MarkRead { chat: g, thread: None, number: m.number.unwrap() }).await.unwrap();
    assert!(!t.info("ben", g).await.mine.unwrap().unread_mark);
    // A recording is new like a text, and reading a thread is not reading the chat.
    let voice = MessageRow { kind: "voice".into(), ..message(g, "asha", "") };
    t.who("asha").call(SendMessage { attachments: vec![attachment(&voice, "audio/webm", 5)], message: voice }).await.unwrap();
    let top = t.say("ben", g, "top").await;
    t.reply("asha", &top, "r").await;
    t.who("ben").call(MarkRead { chat: g, thread: Some(top.id), number: 9999 }).await.unwrap();
    assert_eq!((t.info("ben", g).await.unread, t.one("ben", top.id).await.thread.unwrap().unread), (1, 0));
    // Somebody who is added begins with nothing new, but sees everything.
    t.who("asha").call(AddMembers { chat: g, users: vec![user("cleo")] }).await.unwrap();
    assert_eq!((t.info("cleo", g).await.unread, t.chat("cleo", g).await.len() > 5), (0, true));
    t.say("ben", g, "y").await;
    assert_eq!(t.info("cleo", g).await.unread, 1);
}

/// Everything read from the tables and counted one by one.
async fn slowly(t: &T, who: &str, chat: Id<ChatRow>) -> (u32, bool, HashMap<Id<MessageRow>, u32>) {
    let mut d = t.phone(who).await;
    d.sync().await;
    let me = user(who);
    let (all, members) = (d.all::<MessageRow>(), d.all::<MemberRow>());
    let mine = d.all::<MyChatRow>().into_iter().find(|m| m.chat_id == chat);
    let read = mine.map_or(0, |m| m.read.max(m.cleared));
    let (mut unread, mut mentioned) = (0, false);
    for m in all.iter().filter(|m| m.chat_id == chat && m.sender_id != me && m.deleted_at.is_none()) {
        if !["text", "voice"].contains(&&*m.kind) || (m.thread_id.is_some() && !m.also_in_chat) || m.number.unwrap() <= read { continue }
        unread += 1;
        mentioned |= m.text.contains(&format!("<@{me}>")) || m.text.contains("<@all>");
    }
    assert!(members.iter().any(|m| m.chat_id == chat && m.user_id == me));
    let mut threads = HashMap::new();
    for th in d.all::<MyThreadRow>().into_iter().filter(|th| th.chat_id == chat && th.follows) {
        let new = all.iter().filter(|m| m.thread_id == Some(th.message_id) && m.sender_id != me && m.deleted_at.is_none() && m.number.unwrap() > th.read);
        threads.insert(th.message_id, new.count() as u32);
    }
    (unread, mentioned, threads)
}

#[tokio::test]
async fn the_same_as_counting_slowly() {
    for seed in 0..std::env::var("ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(4) {
        let t = T::start().await;
        let g = t.group(&["asha", "ben", "cleo"]).await;
        let people = ["asha", "ben", "cleo"];
        let mut dice = Dice(seed * 104_729 + 3);
        let (mut tops, mut all) = (vec![], vec![]);
        for step in 0..120 {
            if step % 50 == 49 { t.pass(MINUTE).await }
            let who = people[dice.roll(3)];
            let number = dice.roll(all.len() + 6) as i64;
            match dice.roll(12) {
                0..=2 => {
                    let text = match dice.roll(4) { 0 => format!("<@{}>", user(people[dice.roll(3)])), 1 => "<@all>".into(), _ => "x".into() };
                    let m = t.say(who, g, &text).await;
                    tops.push(m.clone());
                    all.push(m);
                }
                3..=5 if !tops.is_empty() => {
                    let top = tops[dice.roll(tops.len())].clone();
                    let text = if dice.roll(3) == 0 { format!("<@{}>", user(people[dice.roll(3)])) } else { "r".into() };
                    all.push(t.who(who).call(send(MessageRow { thread_id: Some(top.id), also_in_chat: dice.roll(3) == 0, ..message(g, who, &text) })).await.unwrap().message);
                }
                6 | 7 => t.who(who).call(MarkRead { chat: g, thread: None, number }).await.unwrap(),
                8 if !tops.is_empty() => t.who(who).call(MarkRead { chat: g, thread: Some(tops[dice.roll(tops.len())].id), number }).await.unwrap(),
                9 if !tops.is_empty() => t.who(who).call(FollowThread { message: tops[dice.roll(tops.len())].id, on: dice.roll(2) == 0 }).await.unwrap(),
                10 if !all.is_empty() => {
                    let m = &all[dice.roll(all.len())];
                    if m.sender_id == user(who) && dice.roll(2) == 0 { t.who(who).call(DeleteMessage { id: m.id }).await.unwrap() }
                }
                _ => {}
            }
            if step % 7 != 0 { continue }
            for who in people {
                let (unread, mentioned, threads) = slowly(&t, who, g).await;
                let start = t.who(who).call(Start {}).await.unwrap();
                assert_eq!((start.chats[0].unread, start.chats[0].mentioned), (unread, mentioned), "seed {seed}, step {step}, {who}");
                assert_eq!(start.threads as usize, threads.values().filter(|n| **n > 0).count(), "seed {seed}, step {step}, {who}");
                let page = t.who(who).call(ListThreads { unread: true, after: None, count: 200 }).await.unwrap();
                let shown: HashMap<_, _> = page.messages.iter().map(|m| (m.message.id, m.thread.as_ref().unwrap().unread)).collect();
                assert_eq!(shown, threads.into_iter().filter(|t| t.1 > 0).collect(), "seed {seed}, step {step}, {who}");
            }
        }
    }
}

#[tokio::test]
async fn ticks() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben", "cleo"]).await;
    let m = t.say("asha", g, "x").await;
    let n = m.number.unwrap();
    let ticks = async |who: &str, id| {
        let mut all: Vec<_> = t.who(who).call(GetReceipts { message: id }).await.unwrap().iter().map(|r| (name_of(r.user_id), r.delivered, r.read)).collect();
        all.sort();
        all
    };
    assert_eq!(ticks("asha", m.id).await, []);
    t.who("ben").call(MarkArrived { chats: vec![Arrived { chat: g, number: n }, Arrived { chat: Id::new(), number: 5 }] }).await.unwrap();
    t.who("cleo").call(MarkRead { chat: g, thread: None, number: 999 }).await.unwrap();
    assert_eq!(ticks("asha", m.id).await, [("ben", n, 0), ("cleo", n, n)]);
    refused(t.who("ben").call(GetReceipts { message: m.id }).await, "cord.not_yours");
    // Less than before changes nothing.
    t.who("cleo").call(MarkRead { chat: g, thread: None, number: 1 }).await.unwrap();
    t.who("cleo").call(MarkArrived { chats: vec![Arrived { chat: g, number: 1 }] }).await.unwrap();
    assert_eq!(ticks("asha", m.id).await[1], ("cleo", n, n));
    // Of a reply that is only in a thread it is not known.
    let r = t.reply("asha", &m, "r").await;
    assert_eq!(ticks("asha", r.id).await[1], ("cleo", n, 0));

    // Whoever does not show it does not see it.
    t.who("cleo").call(SavePreference { preference: PreferenceRow { receipts: false, ..wants("cleo") } }).await.unwrap();
    let own = t.say("cleo", g, "y").await;
    t.who("ben").call(MarkRead { chat: g, thread: None, number: 999 }).await.unwrap();
    t.who("cleo").call(MarkRead { chat: g, thread: None, number: 999 }).await.unwrap();
    let last = own.number.unwrap();
    assert_eq!(ticks("asha", m.id).await, [("ben", last, last), ("cleo", last, 0)]);
    assert_eq!(ticks("cleo", own.id).await, [("ben", last, 0)]);
    assert!(t.info("cleo", g).await.receipts.iter().all(|r| r.read == 0));
    assert_eq!(t.info("asha", g).await.receipts.iter().map(|r| r.read).max(), Some(last));
    assert_eq!(t.info("cleo", g).await.unread, 0, "for oneself it still counts");
    // Nor can an app that was offline say it.
    let mut d = t.phone("cleo").await;
    d.run(&format!("UPDATE cord__receipt SET read = {last} WHERE user_id = '{}'", user("cleo")));
    d.sync().await;
    d.sync().await;
    // Somebody who switches it off later takes back what was seen before.
    t.who("ben").call(SavePreference { preference: PreferenceRow { receipts: false, ..wants("ben") } }).await.unwrap();
    assert_eq!(t.rows(&format!("SELECT CAST(max(read) AS TEXT) FROM cord__receipt WHERE user_id = '{}'", user("ben"))).await, ["0"]);
    assert_eq!((ticks("asha", m.id).await[1].2, d.get(&format!("SELECT read FROM cord__receipt WHERE user_id = '{}'", user("cleo")))), (0, "0".into()));
}
