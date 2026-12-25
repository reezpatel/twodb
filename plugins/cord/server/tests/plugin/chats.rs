use crate::*;

#[tokio::test]
async fn a_direct_chat() {
    let t = T::start().await;
    let c = t.who("asha").call(OpenDirect { user: user("ben") }).await.unwrap();
    assert_eq!((c.chat.id, &*c.chat.kind, c.members.len(), c.last, c.unread), (direct_chat(user("ben"), user("asha")), "direct", 2, None, 0));
    assert!(c.members.iter().all(|m| !m.admin));
    assert_eq!(t.direct("ben", "asha").await, c.chat.id);
    assert_eq!(t.count("chat").await, 1);
    // With oneself it is a group of one.
    refused(t.who("asha").call(OpenDirect { user: user("asha") }).await, "cord.invalid");
    refused(t.who("asha").call(OpenDirect { user: user("nobody") }).await, "cord.not_found");
    assert_eq!((t.count("chat").await, t.count("member").await), (1, 2));
    // It always has the same two.
    let c = c.chat;
    refused(t.who("asha").call(AddMembers { chat: c.id, users: vec![user("cleo")] }).await, "cord.direct");
    refused(t.who("asha").call(RemoveMember { chat: c.id, user: user("ben") }).await, "cord.direct");
    refused(t.who("asha").call(LeaveChat { chat: c.id }).await, "cord.direct");
    refused(t.who("asha").call(DeleteChat { chat: c.id }).await, "cord.direct");
    refused(t.who("asha").call(SetAdmin { chat: c.id, user: user("asha"), admin: true }).await, "cord.direct");
    refused(t.who("asha").call(SaveChat { chat: ChatRow { title: "x".into(), ..c } }).await, "cord.direct");
}

#[tokio::test]
async fn a_group_and_its_admins() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let c = t.info("asha", g).await;
    assert_eq!(c.members.iter().map(|m| (name_of(m.user_id), m.admin)).collect::<Vec<_>>(), [("asha", true), ("ben", false)]);
    // Again: nothing new.
    t.who("asha").call(CreateGroup { id: g, title: "Other".into(), members: vec![user("cleo")] }).await.unwrap();
    assert_eq!(t.info("asha", g).await.members.len(), 2);

    let ben = t.who("ben");
    let chat = |title: &str| ChatRow { title: title.into(), ..c.chat.clone() };
    refused(ben.call(RemoveMember { chat: g, user: user("asha") }).await, "cord.not_admin");
    refused(ben.call(SetAdmin { chat: g, user: user("ben"), admin: true }).await, "cord.not_admin");
    refused(ben.call(SaveChat { chat: chat("Mine") }).await, "cord.not_admin");
    refused(ben.call(DeleteChat { chat: g }).await, "cord.not_admin");

    let asha = t.who("asha");
    // Every member adds others.
    ben.call(AddMembers { chat: g, users: vec![user("cleo"), user("ben")] }).await.unwrap();
    refused(ben.call(RemoveMember { chat: g, user: user("cleo") }).await, "cord.not_admin");
    asha.call(SaveChat { chat: chat("  Family ") }).await.unwrap();
    asha.call(SaveChat { chat: ChatRow { picture: Some(FileId::new()), about: "About us".into(), ..chat("Family") } }).await.unwrap();
    asha.call(SetAdmin { chat: g, user: user("ben"), admin: true }).await.unwrap();
    ben.call(RemoveMember { chat: g, user: user("cleo") }).await.unwrap();
    ben.call(RemoveMember { chat: g, user: user("cleo") }).await.unwrap();
    asha.call(LeaveChat { chat: g }).await.unwrap();
    assert_eq!(
        t.chat("ben", g).await,
        ["asha created", "asha added ben", "ben added cleo", "asha titled Family", "asha pictured", "asha made ben admin", "ben removed cleo", "asha left"]
    );
    let numbers: Vec<_> = ben.call(list(g)).await.unwrap().messages.iter().rev().map(|m| m.message.number.unwrap()).collect();
    assert_eq!(numbers, [1, 2, 3, 4, 5, 6, 7, 8]);

    for wrong in [chat(""), chat("a\nb"), chat(&"x".repeat(101)), ChatRow { who_writes: "nobody".into(), ..chat("x") }] {
        refused(ben.call(SaveChat { chat: wrong }).await, "cord.invalid");
    }
    refused(ben.call(SaveChat { chat: ChatRow { created_by: user("ben"), ..chat("x") } }).await, "cord.never");
    refused(ben.call(SaveChat { chat: ChatRow { kind: "direct".into(), ..chat("x") } }).await, "cord.direct");
}

#[tokio::test]
async fn a_group_always_has_an_admin() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben", "cleo"]).await;
    refused(t.who("asha").call(SetAdmin { chat: g, user: user("asha"), admin: false }).await, "cord.invalid");
    t.sql(&format!("UPDATE cord__member SET joined_at = 1 WHERE user_id = '{}'", user("cleo"))).await;
    t.who("asha").call(LeaveChat { chat: g }).await.unwrap();
    let admins = |c: ChatInfo| c.members.iter().filter(|m| m.admin).map(|m| name_of(m.user_id)).collect::<Vec<_>>();
    assert_eq!(admins(t.info("ben", g).await), ["cleo"]);
    assert_eq!(t.chat("ben", g).await[3..], ["asha left", "asha made cleo admin"]);
    // With another admin, nobody becomes one.
    t.who("cleo").call(SetAdmin { chat: g, user: user("ben"), admin: true }).await.unwrap();
    t.who("ben").call(AddMembers { chat: g, users: vec![user("asha")] }).await.unwrap();
    t.who("cleo").call(LeaveChat { chat: g }).await.unwrap();
    assert_eq!(admins(t.info("ben", g).await), ["ben"]);
    t.who("ben").call(SetAdmin { chat: g, user: user("asha"), admin: true }).await.unwrap();
    t.who("ben").call(SetAdmin { chat: g, user: user("ben"), admin: false }).await.unwrap();
    assert_eq!(admins(t.info("ben", g).await), ["asha"]);
    // The last one leaves: nothing stays.
    t.who("asha").call(LeaveChat { chat: g }).await.unwrap();
    t.who("ben").call(LeaveChat { chat: g }).await.unwrap();
    assert_eq!(t.count("chat").await, 0);
    t.work().await;
    assert_eq!((t.count("message").await, t.count("member").await), (0, 0));
}

#[tokio::test]
async fn only_admins_write() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let m = t.say("ben", g, "before").await;
    let chat = t.info("asha", g).await.chat;
    t.who("asha").call(SaveChat { chat: ChatRow { who_writes: "admins".into(), ..chat } }).await.unwrap();
    refused(t.who("ben").call(send(message(g, "ben", "x"))).await, "cord.only_admins_write");
    refused(t.who("ben").call(send(MessageRow { thread_id: Some(m.id), ..message(g, "ben", "x") })).await, "cord.only_admins_write");
    refused(t.who("ben").call(Pin { message: m.id, on: true }).await, "cord.only_admins_write");
    t.who("ben").call(React { message: m.id, emoji: "👍".into(), on: true }).await.unwrap();
    t.say("asha", g, "x").await;
    t.who("asha").call(Pin { message: m.id, on: true }).await.unwrap();
    refused(t.who("ben").call(Pin { message: m.id, on: false }).await, "cord.only_admins_write");
}

#[tokio::test]
async fn at_most_a_hundred() {
    let t = T::start().await;
    let g = t.group(&["asha"]).await;
    let people: Vec<_> = (0..100).map(|n| format!("p{n}")).collect();
    for p in &people {
        t.who(p).call(ListStarred { after: None, count: 0 }).await.unwrap();
    }
    let ids = |r: std::ops::Range<usize>| people[r].iter().map(|p| user(p)).collect::<Vec<_>>();
    t.who("asha").call(AddMembers { chat: g, users: ids(0..99) }).await.unwrap();
    refused(t.who("asha").call(AddMembers { chat: g, users: ids(99..100) }).await, "cord.too_many");
    assert_eq!(t.info("asha", g).await.members.len(), 100);
    // In a large group, only admins mention everybody.
    t.say("p1", g, "<@all> hi").await;
    assert!(!t.info("p2", g).await.mentioned);
    t.say("asha", g, "<@all> hi").await;
    assert!(t.info("p2", g).await.mentioned);
}

#[tokio::test]
async fn a_deleted_group() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let other = t.group(&["asha", "ben"]).await;
    let m = t.say("ben", g, "secret").await;
    t.reply("asha", &m, "in a thread").await;
    for (who, r) in [("asha", "👍"), ("ben", "🎉")] {
        t.who(who).call(React { message: m.id, emoji: r.into(), on: true }).await.unwrap();
        t.who(who).call(Star { message: m.id, on: true }).await.unwrap();
        t.who(who).call(MarkRead { chat: g, thread: None, number: 9 }).await.unwrap();
    }
    t.who("ben").call(Pin { message: m.id, on: true }).await.unwrap();
    for i in 0..300 {
        t.sql(&format!("INSERT INTO cord__message(id, chat_id, number, sender_id, kind, text, sent_at) VALUES(printf('%026d', {i}), '{g}', {}, '{}', 'text', 'x', 1)", 100 + i, user("ben"))).await;
    }
    t.say("ben", other, "stays").await;
    refused(t.who("asha").api_key().call(DeleteChat { chat: g }).await, "interactive_only");
    let mut phone = t.phone("ben").await;
    assert_eq!(phone.all::<ChatRow>().len(), 2);
    t.who("asha").call(DeleteChat { chat: g }).await.unwrap();
    for who in ["asha", "ben"] {
        refused(t.who(who).call(GetChat { id: g }).await, "cord.not_found");
        refused(t.who(who).call(list(g)).await, "cord.not_found");
        assert!(t.who(who).call(find("secret")).await.unwrap().messages.is_empty());
        assert!(t.who(who).call(ListStarred { after: None, count: 0 }).await.unwrap().messages.is_empty());
    }
    phone.sync().await;
    assert_eq!((phone.all::<ChatRow>().len(), phone.all::<MessageRow>().iter().filter(|m| m.chat_id == g).count()), (1, 0));
    // Nobody can make it again and see what was there, at once or later.
    for _ in 0..2 {
        refused(t.who("ben").call(CreateGroup { id: g, title: "x".into(), members: vec![] }).await, "cord.not_found");
        phone.insert(&ChatRow { id: g, ..group_row("ben") }, &[]);
        phone.insert(&member_row(g, "ben", "ben", true), &[]);
        assert_eq!(codes(&phone.sync().await), ["chat cord.not_found", "member cord.not_found"]);
        t.work().await;
    }
    for table in ["message", "reaction", "attachment", "pin", "receipt", "my_chat", "my_thread", "star", "member", "mention"] {
        assert_eq!(t.count(&format!("{table} WHERE chat_id = '{g}'")).await, 0, "{table}");
    }
    assert_eq!(t.chat("asha", other).await.last().unwrap(), "ben: stays");
}

#[tokio::test]
async fn the_id_of_a_chat_of_two_others() {
    let t = T::start().await;
    let id = direct_chat(user("asha"), user("ben"));
    let mut phone = t.phone("cleo").await;
    for _ in 0..2 {
        // The same answer before it exists and after.
        refused(t.who("cleo").call(CreateGroup { id, title: "x".into(), members: vec![] }).await, "cord.invalid");
        phone.insert(&ChatRow { id, ..group_row("cleo") }, &[]);
        phone.insert(&member_row(id, "cleo", "cleo", true), &[]);
        phone.insert(&message(id, "cleo", "let me in"), &[]);
        let r = codes(&phone.sync().await);
        assert_eq!((r.len(), t.count(&format!("member WHERE user_id = '{}'", user("cleo"))).await, phone.all::<ChatRow>().len()), (3, 0, 0), "{r:?}");
        t.direct("asha", "ben").await;
    }
    // Two groups with the same id.
    let g = t.group(&["asha"]).await;
    refused(t.who("cleo").call(CreateGroup { id: g, title: "x".into(), members: vec![] }).await, "cord.invalid");
}

#[tokio::test]
async fn settings_of_a_chat() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    for n in 0..5 { t.say("asha", g, &format!("m{n}")).await; }
    let ben = t.who("ben");
    ben.call(SaveMine { mine: MyChatRow { pinned: true, archived: true, muted_until: Some(i64::MAX), mentions: false, read: 4, ..mine(g, "ben") } }).await.unwrap();
    let info = t.info("ben", g).await;
    assert_eq!((info.mine.clone().unwrap().pinned, info.unread), (true, 3));
    assert_eq!(t.info("asha", g).await.mine, None);
    // Positions only go up, and not further than the chat.
    ben.call(SaveMine { mine: MyChatRow { read: 1, ..mine(g, "ben") } }).await.unwrap();
    assert_eq!(t.info("ben", g).await.unread, 3);
    ben.call(SaveMine { mine: MyChatRow { cleared: 5, unread_mark: true, ..mine(g, "ben") } }).await.unwrap();
    assert_eq!(t.chat("ben", g).await, ["asha: m3", "asha: m4"]);
    let info = t.info("ben", g).await;
    assert_eq!((info.unread, info.mine.unwrap().unread_mark), (2, true));
    ben.call(SaveMine { mine: MyChatRow { cleared: 99, ..mine(g, "ben") } }).await.unwrap();
    let info = t.info("ben", g).await;
    assert_eq!((info.last, info.unread, info.mine.unwrap().cleared), (None, 0, 7));
    assert_eq!(t.who("ben").call(find("m3")).await.unwrap().messages.len(), 0);
    assert_eq!(t.who("asha").call(find("m3")).await.unwrap().messages.len(), 1);
    t.say("asha", g, "new").await;
    assert_eq!((t.chat("ben", g).await, t.info("ben", g).await.unread), (vec!["asha: new".into()], 1));
    refused(ben.call(SaveMine { mine: mine(g, "asha") }).await, "cord.not_yours");
    refused(t.who("cleo").call(SaveMine { mine: mine(g, "cleo") }).await, "cord.not_found");
}

#[tokio::test]
async fn people_and_preferences() {
    let t = T::start().await;
    let all = t.who("asha").call(Start {}).await.unwrap();
    assert_eq!(all.people.iter().filter(|p| ["asha", "ben", "cleo", "dan"].contains(&&*p.name)).count(), 4);
    assert!(all.calls && all.preference.is_none() && all.chats.is_empty());
    t.who("asha").call(SavePerson { about: " At home ".into(), picture: Some(FileId::new()) }).await.unwrap();
    let asha = t.who("ben").call(Start {}).await.unwrap().people.into_iter().find(|p| p.id == user("asha")).unwrap();
    assert!(asha.about == "At home" && asha.picture.is_some() && asha.active);
    refused(t.who("asha").call(SavePerson { about: "a\nb".into(), picture: None }).await, "cord.invalid");
    let p = PreferenceRow { preview: "name".into(), quiet_from: Some("22:00".into()), quiet_to: Some("07:00".into()), time_zone: "Asia/Kolkata".into(), ..wants("asha") };
    t.who("asha").call(SavePreference { preference: p.clone() }).await.unwrap();
    assert_eq!(t.who("asha").call(Start {}).await.unwrap().preference, Some(p.clone()));
    assert_eq!(t.who("ben").call(Start {}).await.unwrap().preference, None);
    refused(t.who("ben").call(SavePreference { preference: p.clone() }).await, "cord.not_yours");
    for wrong in [
        PreferenceRow { preview: "x".into(), ..p.clone() },
        PreferenceRow { quiet_to: None, ..p.clone() },
        PreferenceRow { quiet_to: Some("7:00".into()), ..p.clone() },
        PreferenceRow { quiet_to: Some("25:00".into()), ..p.clone() },
        PreferenceRow { time_zone: "Mars".into(), ..p.clone() },
    ] {
        refused(t.who("asha").call(SavePreference { preference: wrong }).await, "cord.invalid");
    }
    refused(t.who("ben").call(SavePreference { preference: PreferenceRow { id: p.id, ..wants("ben") } }).await, "cord.invalid");
}

#[tokio::test]
async fn the_newest_chat_first() {
    let t = T::start().await;
    let (a, b, c) = (t.group(&["asha", "ben"]).await, t.group(&["asha", "ben"]).await, t.group(&["asha", "ben"]).await);
    for (n, g) in [b, a, c].into_iter().enumerate() {
        let m = t.say("asha", g, "x").await;
        t.sql(&format!("UPDATE cord__message SET sent_at = sent_at + {} WHERE id = '{}'", (n + 1) * 1000, m.id)).await;
    }
    let order: Vec<_> = t.who("ben").call(Start {}).await.unwrap().chats.iter().map(|c| c.chat.id).collect();
    assert_eq!(order, [c, a, b]);
}
