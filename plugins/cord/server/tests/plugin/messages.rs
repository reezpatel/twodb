use crate::*;

#[tokio::test]
async fn write_edit_and_delete() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben", "cleo"]).await;
    let m = message(g, "asha", "Who buys milk?");
    let sent = t.who("asha").call(send(m.clone())).await.unwrap();
    assert_eq!((sent.message.number, sent.message.via.clone(), sent.thread), (Some(4), None, None));
    // The answer was lost, so the app sends it again.
    assert_eq!(t.who("asha").call(send(MessageRow { text: "other".into(), ..m.clone() })).await.unwrap().message, sent.message);
    let quote = t.who("ben").call(send(MessageRow { quote_id: Some(m.id), ..message(g, "ben", "I do") })).await.unwrap();
    assert_eq!(quote.quote.as_ref().map(|q| (q.id, name_of(q.sender), &*q.text, q.deleted)), Some((m.id, "asha", "Who buys milk?", false)));

    t.who("asha").call(EditMessage { id: m.id, text: "Who buys bread?".into() }).await.unwrap();
    let edited = t.one("ben", m.id).await.message;
    assert!(edited.text == "Who buys bread?" && edited.edited_at.is_some_and(|e| (now() - e).abs() < MINUTE));
    refused(t.who("ben").call(EditMessage { id: m.id, text: "x".into() }).await, "cord.not_yours");
    refused(t.who("asha").call(EditMessage { id: m.id, text: "  ".into() }).await, "cord.invalid");
    refused(t.who("cleo").call(DeleteMessage { id: m.id }).await, "cord.not_yours");

    t.who("ben").call(React { message: m.id, emoji: "👍".into(), on: true }).await.unwrap();
    t.who("ben").call(Star { message: m.id, on: true }).await.unwrap();
    t.who("ben").call(Pin { message: m.id, on: true }).await.unwrap();
    assert_eq!(t.info("cleo", g).await.pins.iter().map(|p| &*p.text).collect::<Vec<_>>(), ["Who buys bread?"]);
    t.who("asha").call(DeleteMessage { id: m.id }).await.unwrap();
    t.who("asha").call(DeleteMessage { id: m.id }).await.unwrap();
    let gone = t.one("ben", m.id).await;
    assert!(gone.message.text.is_empty() && gone.message.deleted_at.is_some() && gone.message.edited_at.is_none() && gone.reactions.is_empty() && !gone.starred);
    assert!(t.info("cleo", g).await.pins.is_empty());
    let q = t.one("cleo", quote.message.id).await.quote.unwrap();
    assert_eq!((&*q.text, q.deleted), ("", true));
    for r in [
        t.who("asha").call(EditMessage { id: m.id, text: "x".into() }).await,
        t.who("ben").call(React { message: m.id, emoji: "👍".into(), on: true }).await,
        t.who("ben").call(Star { message: m.id, on: true }).await,
        t.who("ben").call(Pin { message: m.id, on: true }).await,
    ] {
        refused(r, "cord.deleted");
    }
    // An admin deletes what others wrote, but cannot change it. In a direct chat nobody can.
    refused(t.who("asha").call(EditMessage { id: quote.message.id, text: "x".into() }).await, "cord.not_yours");
    t.who("asha").call(DeleteMessage { id: quote.message.id }).await.unwrap();
    let d = t.direct("asha", "ben").await;
    let m = t.say("ben", d, "mine").await;
    refused(t.who("asha").call(DeleteMessage { id: m.id }).await, "cord.not_yours");
}

#[tokio::test]
async fn what_cannot_be_sent() {
    let t = T::start().await;
    let (g, other) = (t.group(&["asha", "ben"]).await, t.group(&["asha"]).await);
    let elsewhere = t.say("asha", other, "x").await;
    let ok = || message(g, "asha", "x");
    let try_it = async |m: MessageRow, code: &str| drop(refused(t.who("asha").call(send(m)).await, code));
    try_it(MessageRow { sender_id: user("ben"), ..ok() }, "cord.not_yours").await;
    for m in [
        MessageRow { number: Some(1), ..ok() },
        MessageRow { kind: "notice".into(), notice: Json(Some(Notice::Left)), ..ok() },
        MessageRow { kind: "notice".into(), ..ok() },
        MessageRow { notice: Json(Some(Notice::Left)), ..ok() },
        MessageRow { kind: "call".into(), ..ok() },
        MessageRow { call_id: Some(Id::new()), ..ok() },
        MessageRow { via: Some("tacktick".into()), ..ok() },
        MessageRow { edited_at: Some(1), ..ok() },
        MessageRow { deleted_at: Some(1), ..ok() },
    ] {
        try_it(m, "cord.server_only").await;
    }
    for m in [MessageRow { text: " \n".into(), ..ok() }, MessageRow { kind: "x".into(), ..ok() }, MessageRow { text: "x".repeat(40_001), ..ok() }, MessageRow { also_in_chat: true, ..ok() }, MessageRow { kind: "voice".into(), ..ok() }] {
        try_it(m, "cord.invalid").await;
    }
    for m in [
        MessageRow { quote_id: Some(elsewhere.id), ..ok() },
        MessageRow { quote_id: Some(Id::new()), ..ok() },
        MessageRow { thread_id: Some(elsewhere.id), ..ok() },
        MessageRow { thread_id: Some(Id::new()), ..ok() },
        MessageRow { chat_id: Id::new(), ..ok() },
    ] {
        try_it(m, "cord.not_found").await;
    }
    let m = ok();
    try_it(MessageRow { quote_id: Some(m.id), ..m.clone() }, "cord.not_found").await;
    try_it(MessageRow { thread_id: Some(m.id), ..m }, "cord.not_found").await;
    // Notices have no thread, reactions and so on.
    let notice = t.who("asha").call(list(g)).await.unwrap().messages[0].message.id;
    try_it(MessageRow { quote_id: Some(notice), ..ok() }, "cord.not_found").await;
    try_it(MessageRow { thread_id: Some(notice), ..ok() }, "cord.invalid").await;
    refused(t.who("asha").call(React { message: notice, emoji: "👍".into(), on: true }).await, "cord.invalid");
    refused(t.who("asha").call(DeleteMessage { id: notice }).await, "cord.server_only");
    assert_eq!(t.count("message WHERE kind = 'text'").await, 1);
    // The clock of a device does not count.
    let m = t.who("asha").call(send(MessageRow { sent_at: 5, ..ok() })).await.unwrap().message;
    assert!((now() - m.sent_at).abs() < MINUTE);
}

#[tokio::test]
async fn reactions_and_stars() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let m = t.say("asha", g, "x").await;
    let react = |emoji: &str, on| React { message: m.id, emoji: emoji.into(), on };
    for (who, e) in [("ben", "👍"), ("ben", "🎉"), ("ben", "👍"), ("asha", "👍")] {
        t.who(who).call(react(e, true)).await.unwrap();
    }
    t.who("ben").call(react("🎉", false)).await.unwrap();
    t.who("ben").call(react("🎉", false)).await.unwrap();
    assert_eq!(t.one("asha", m.id).await.reactions.iter().map(|r| (name_of(r.user_id), &*r.emoji)).collect::<Vec<_>>(), [("ben", "👍"), ("asha", "👍")]);
    refused(t.who("ben").call(react("ok", true)).await, "cord.invalid");
    for n in 0..19 { t.who("ben").call(react(&char::from_u32(0x1F600 + n).unwrap().to_string(), true)).await.unwrap(); }
    refused(t.who("ben").call(react("🐶", true)).await, "cord.too_many");

    let mut all = vec![m];
    for n in 0..4 { all.push(t.say("asha", g, &format!("m{n}")).await); }
    for m in &all { t.who("ben").call(Star { message: m.id, on: true }).await.unwrap(); }
    t.who("ben").call(Star { message: all[2].id, on: false }).await.unwrap();
    assert!(t.one("ben", all[1].id).await.starred && !t.one("asha", all[1].id).await.starred);
    let page = |after| ListStarred { after, count: 2 };
    let p = t.who("ben").call(page(None)).await.unwrap();
    assert_eq!((texts(&p), p.more_before), (vec!["m3", "m2"], true));
    let p = t.who("ben").call(page(p.next)).await.unwrap();
    assert_eq!((texts(&p), p.next.as_ref()), (vec!["m0", "x"], None));
    assert!(t.who("asha").call(page(None)).await.unwrap().messages.is_empty());
    refused(t.who("ben").call(page(Some("x".into()))).await, "cord.invalid");
}

#[tokio::test]
async fn pages_of_messages() {
    let t = T::start().await;
    let g = t.group(&["asha"]).await; // number 1
    let mut ids = vec![];
    for n in 2..=20 { ids.push(t.say("asha", g, &n.to_string()).await); }
    t.reply("asha", &ids[0], "hidden").await; // 21
    let show = async |r: ListMessages| {
        let p = t.who("asha").call(r).await.unwrap();
        (p.messages.iter().map(|m| m.message.number.unwrap()).collect::<Vec<_>>(), p.more_before, p.more_after)
    };
    let l = || ListMessages { count: 5, ..list(g) };
    assert_eq!(show(l()).await, (vec![20, 19, 18, 17, 16], true, false));
    assert_eq!(show(ListMessages { before: Some(16), ..l() }).await, (vec![15, 14, 13, 12, 11], true, true));
    assert_eq!(show(ListMessages { before: Some(4), ..l() }).await, (vec![3, 2, 1], false, true));
    assert_eq!(show(ListMessages { after: Some(3), ..l() }).await, (vec![8, 7, 6, 5, 4], true, true));
    assert_eq!(show(ListMessages { after: Some(16), ..l() }).await, (vec![20, 19, 18, 17], true, false));
    assert_eq!(show(ListMessages { after: Some(20), ..l() }).await, (vec![], true, false));
    assert_eq!(show(ListMessages { after: Some(3), before: Some(6), ..l() }).await, (vec![5, 4], true, true));
    assert_eq!(show(ListMessages { around: Some(ids[8].id), ..l() }).await, (vec![12, 11, 10, 9, 8], true, true));
    assert_eq!(show(ListMessages { around: Some(ids[18].id), ..l() }).await, (vec![20, 19, 18], true, false));
    assert_eq!(show(ListMessages { around: Some(ids[0].id), ..l() }).await, (vec![4, 3, 2, 1], false, true));
    assert_eq!(show(ListMessages { count: 0, ..l() }).await.0.len(), 20);
}

#[tokio::test]
async fn searching() {
    let t = T::start().await;
    let (g, d) = (t.group(&["asha", "ben"]).await, t.direct("asha", "cleo").await);
    let old = t.say("asha", g, "Crème brûlée recipe").await;
    t.pass(1000).await;
    t.say("cleo", d, "the best creme").await;
    t.pass(1000).await;
    let gone = t.say("asha", g, "creme fraiche").await;
    let all = async |who: &str, s: Search| texts(&t.who(who).call(s).await.unwrap()).into_iter().map(String::from).collect::<Vec<_>>();
    assert_eq!(all("asha", find("creme")).await, ["creme fraiche", "the best creme", "Crème brûlée recipe"]);
    assert_eq!(all("ben", find("creme")).await, ["creme fraiche", "Crème brûlée recipe"]);
    assert_eq!(all("asha", Search { chat: Some(d), ..find("creme") }).await, ["the best creme"]);
    assert_eq!(all("asha", Search { sender: Some(user("cleo")), ..find("") }).await, ["the best creme"]);
    assert_eq!(all("ben", Search { sender: Some(user("cleo")), ..find("") }).await, Vec::<String>::new());
    refused(t.who("asha").call(find(" ")).await, "cord.invalid");
    refused(t.who("ben").call(Search { chat: Some(d), ..find("creme") }).await, "cord.not_found");
    let p = t.who("asha").call(Search { count: 2, ..find("creme") }).await.unwrap();
    assert_eq!(p.messages.len(), 2);
    assert_eq!(all("asha", Search { after: p.next, ..find("creme") }).await, ["Crème brûlée recipe"]);
    t.who("asha").call(DeleteMessage { id: gone.id }).await.unwrap();
    t.who("asha").call(EditMessage { id: old.id, text: "pudding".into() }).await.unwrap();
    assert_eq!((all("ben", find("creme")).await.len(), all("ben", find("pud*")).await), (0, vec!["pudding".to_string()]));
}

#[tokio::test]
async fn files_and_media() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let m = message(g, "asha", "");
    let (a, b) = (attachment(&m, "image/png", 3), AttachmentRow { place: "a1".into(), ..attachment(&m, "application/pdf", 3) });
    let sent = t.who("asha").call(SendMessage { message: m.clone(), attachments: vec![b.clone(), a.clone()] }).await.unwrap();
    assert_eq!(sent.attachments, [a.clone(), b.clone()]);
    refused(t.who("asha").call(Uploaded { attachment: a.id }).await, "file.not_uploaded");
    t.upload("asha", &a, b"abc").await;
    refused(t.who("ben").call(Uploaded { attachment: b.id }).await, "cord.not_yours");
    assert_eq!(t.one("ben", m.id).await.attachments.iter().map(|a| a.arrived).collect::<Vec<_>>(), [true, false]);
    let url = t.k.kernel().download_link(t.file("ben", &a), "a.png", None).await.unwrap();
    assert_eq!(t.k.files().download(&url), b"abc");
    // Only the sender can send the file.
    assert_eq!(t.k.kernel().upload_link(t.file("ben", &b), 3, "application/pdf").await.unwrap_err().code, "cord.not_yours");

    let voice = MessageRow { kind: "voice".into(), ..message(g, "ben", "") };
    t.who("ben").call(SendMessage { attachments: vec![attachment(&voice, "audio/webm", 5)], message: voice }).await.unwrap();
    let film = message(g, "ben", "look");
    t.who("ben").call(SendMessage { attachments: vec![attachment(&film, "video/mp4", 5)], message: film.clone() }).await.unwrap();
    t.say("ben", g, "see https://example.com").await;
    t.say("ben", g, "http is a word").await;
    let media = async |kind: &str, after: Option<String>, count: u32| {
        let p = t.who("asha").call(ListMedia { chat: g, kind: kind.into(), after, count }).await.unwrap();
        (p.messages.iter().map(|m| m.message.id).collect::<Vec<_>>(), p.next)
    };
    let (first, next) = media("pictures", None, 1).await;
    assert_eq!(first, [film.id]);
    assert_eq!(media("pictures", next, 1).await, (vec![m.id], None));
    assert_eq!(media("files", None, 0).await.0, [m.id]);
    assert_eq!(media("links", None, 0).await.0.len(), 1);
    refused(t.who("asha").call(ListMedia { chat: g, kind: "x".into(), after: None, count: 0 }).await, "cord.invalid");
    // Many in one message: it is there once, also over pages.
    let many = message(g, "asha", "many");
    t.who("asha").call(SendMessage { attachments: (0..30).map(|_| attachment(&many, "image/png", 1)).collect(), message: many.clone() }).await.unwrap();
    assert_eq!(media("pictures", None, 0).await.0, [many.id, film.id, m.id]);
    t.who("asha").call(DeleteMessage { id: m.id }).await.unwrap();
    assert_eq!((media("files", None, 0).await.0.len(), t.count(&format!("attachment WHERE message_id = '{}'", m.id)).await), (0, 0));
}

#[tokio::test]
async fn wrong_files() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let theirs = t.say("ben", g, "x").await;
    let m = message(g, "asha", "");
    let try_it = async |files: Vec<AttachmentRow>, code: &str| {
        refused(t.who("asha").call(SendMessage { message: m.clone(), attachments: files }).await, code);
        assert_eq!(t.count("attachment").await, 0);
    };
    let ok = || attachment(&m, "image/png", 5);
    for a in [
        AttachmentRow { file: None, ..ok() },
        AttachmentRow { name: "".into(), ..ok() },
        AttachmentRow { name: "a\nb".into(), ..ok() },
        AttachmentRow { kind: "png".into(), ..ok() },
        AttachmentRow { width: Some(-1), ..ok() },
        AttachmentRow { preview: "x".repeat(201), ..ok() },
        AttachmentRow { message_id: theirs.id, ..ok() },
    ] {
        try_it(vec![a], "cord.invalid").await;
    }
    try_it(vec![AttachmentRow { chat_id: Id::new(), ..ok() }], "cord.not_found").await;
    try_it(vec![AttachmentRow { arrived: true, ..ok() }], "cord.server_only").await;
    try_it(vec![AttachmentRow { size: (100 << 20) + 1, ..ok() }], "cord.too_many").await;
    try_it(vec![AttachmentRow { size: 0, ..ok() }], "cord.too_many").await;
    try_it((0..31).map(|_| ok()).collect(), "cord.too_many").await;
}

#[tokio::test]
async fn forwarding() {
    let t = T::start().await;
    let (g, d, secret) = (t.group(&["asha", "ben"]).await, t.direct("ben", "cleo").await, t.group(&["asha"]).await);
    let m = message(g, "asha", "Look <@all>");
    let a = attachment(&m, "image/png", 3);
    t.who("asha").call(SendMessage { message: m.clone(), attachments: vec![a.clone()] }).await.unwrap();
    let later = t.say("asha", g, "second").await;
    let f = |key: &str, messages: Vec<Id<MessageRow>>, to: Vec<Id<ChatRow>>| Forward { key: key.into(), messages, to };
    refused(t.who("ben").call(f("1", vec![m.id], vec![d])).await, "cord.invalid");
    t.upload("asha", &a, b"abc").await;
    // In the order in which they were written.
    t.who("ben").call(f("1", vec![later.id, m.id], vec![d, g])).await.unwrap();
    t.who("ben").call(f("1", vec![later.id, m.id], vec![d, g])).await.unwrap();
    assert_eq!(t.chat("cleo", d).await, ["ben: Look <@all>", "ben: second"]);
    let there = t.who("cleo").call(list(d)).await.unwrap().messages.pop().unwrap();
    assert!(there.message.forwarded && !there.attachments[0].arrived && there.attachments[0].file != a.file);
    t.work().await;
    // It is a copy.
    t.who("asha").call(DeleteMessage { id: m.id }).await.unwrap();
    let there = t.one("cleo", there.message.id).await.attachments.remove(0);
    let url = t.k.kernel().download_link(t.file("cleo", &there), "a.png", None).await.unwrap();
    assert!(there.arrived && t.k.files().download(&url) == b"abc");
    // Everybody can use the same key.
    t.who("asha").call(f("1", vec![later.id], vec![secret])).await.unwrap();
    assert_eq!(t.chat("asha", secret).await, ["asha created", "asha: second"]);

    refused(t.who("cleo").call(f("2", vec![later.id], vec![d])).await, "cord.not_found");
    refused(t.who("ben").call(f("2", vec![later.id], vec![d, secret])).await, "cord.not_found");
    refused(t.who("ben").call(f("2", vec![m.id], vec![d])).await, "cord.deleted");
    let notice = t.who("ben").call(list(g)).await.unwrap().messages.pop().unwrap().message.id;
    refused(t.who("ben").call(f("2", vec![notice], vec![d])).await, "cord.server_only");
    assert_eq!(t.chat("cleo", d).await.len(), 2, "all of it or nothing");
    t.who("ben").call(f("2", vec![later.id], vec![d])).await.unwrap();
    assert_eq!(t.chat("cleo", d).await.len(), 3);
}
/// The first one is deleted before its file was copied.
#[tokio::test]
async fn forwarding_what_is_gone() {
    let t = T::start().await;
    let (g, d) = (t.group(&["asha"]).await, t.direct("asha", "cleo").await);
    let m = message(g, "asha", "");
    let a = attachment(&m, "image/png", 3);
    t.who("asha").call(SendMessage { message: m.clone(), attachments: vec![a.clone()] }).await.unwrap();
    t.upload("asha", &a, b"abc").await;
    t.who("asha").call(Forward { key: "1".into(), messages: vec![m.id], to: vec![d] }).await.unwrap();
    t.who("asha").call(DeleteMessage { id: m.id }).await.unwrap();
    t.work().await;
    assert_eq!(t.chat("cleo", d).await, ["asha deleted"]);
    assert_eq!(t.count("attachment").await, 0);
}

#[tokio::test]
async fn from_another_plugin() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let id = t.who("asha").inside().call(Post { chat: g, text: "Ticket TT-42 is done".into(), id: None }).await.unwrap();
    assert_eq!(t.one("ben", id).await.message.text, "Ticket TT-42 is done");
    refused(t.who("cleo").inside().call(Post { chat: g, text: "x".into(), id: None }).await, "cord.not_found");
    refused(t.who("asha").call(Post { chat: g, text: "x".into(), id: None }).await, "method_not_found");
    assert_eq!(t.k.emitted::<MessageSent>().await.iter().map(|e| (e.message, e.chat, e.sender)).collect::<Vec<_>>(), [(id, g, user("asha"))]);
    // It is shown which plugin wrote it.
    t.who("asha").call(board_api::Done { chat: g }).await.unwrap();
    refused(t.who("cleo").call(board_api::Done { chat: g }).await, "cord.not_found");
    let last = t.info("ben", g).await.last.unwrap().message;
    assert_eq!((last.via.as_deref(), &*last.text, last.sender_id), (Some("board"), "Ticket TT-42 is done", user("asha")));
    assert_eq!(t.say("asha", g, "by hand").await.via, None);
}

#[tokio::test]
async fn too_fast() {
    let t = T::start().await;
    let (g, d) = (t.group(&["asha", "ben"]).await, t.direct("asha", "ben").await);
    for n in 0..60 { t.say("asha", if n % 2 == 0 { g } else { d }, "x").await; }
    refused(t.who("asha").call(send(message(g, "asha", "x"))).await, "cord.too_many");
    refused(t.who("asha").call(send(MessageRow { sent_at: now() - 5 * MINUTE, ..message(g, "asha", "x") })).await, "cord.too_many");
    t.say("ben", g, "x").await;
    // Offline, the time of the device counts. Tomorrow is now, and the newest first does not help.
    let mut phone = t.phone("asha").await;
    let at = |ms: i64| MessageRow { sent_at: ms, ..message(g, "asha", "x") };
    phone.insert(&at(now() + DAY), &[]);
    assert_eq!(codes(&phone.sync().await), ["message cord.too_many"]);
    let day = now() - DAY;
    for n in 0..61 { phone.insert(&at(day - n * 100), &[]); }
    assert_eq!(codes(&phone.sync().await), ["message cord.too_many"]);
    for n in 0..61 { phone.insert(&at(day - 10 * MINUTE + n * 1001), &[]); }
    assert_eq!(codes(&phone.sync().await).len(), 0);
    t.pass(MINUTE).await;
    let m = t.say("asha", g, "x").await;
    t.sql(&format!(
        "WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300) INSERT INTO cord__reaction(message_id, user_id, emoji, chat_id, at) SELECT id, '{}', '👍', chat_id, {} FROM cord__message WHERE id <> '{}' LIMIT 180",
        user("asha"), now(), m.id
    ))
    .await;
    let react = |e: &str| React { message: m.id, emoji: e.into(), on: true };
    t.who("asha").call(react("🎉")).await.unwrap();
    let n = t.count("reaction").await;
    t.sql(&format!("WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {}) INSERT INTO cord__reaction(message_id, user_id, emoji, chat_id, at) SELECT printf('%026d', i), '{}', '👍', '{g}', {} FROM n", 300 - n, user("asha"), now())).await;
    refused(t.who("asha").call(react("🐶")).await, "cord.too_many");
    t.who("ben").call(react("🐶")).await.unwrap();
}

#[tokio::test]
async fn whose_answers_and_files() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben", "cleo", "dan"]).await;
    let top = t.say("asha", g, "top").await;
    for who in ["asha", "ben", "cleo", "dan", "dan"] {
        t.reply(who, &top, "r").await;
    }
    let info = t.one("asha", top.id).await.thread.unwrap();
    assert_eq!((info.replies, info.people.iter().map(|u| name_of(*u)).collect::<Vec<_>>()), (5, vec!["dan", "cleo", "ben"]), "at most three");

    // A file is taken away by whoever sent it, or by an admin.
    let m = message(g, "ben", "");
    let files: Vec<_> = (0..3).map(|n| AttachmentRow { place: format!("a{n}"), ..attachment(&m, "image/png", 1) }).collect();
    t.who("ben").call(SendMessage { message: m.clone(), attachments: files.clone() }).await.unwrap();
    for (who, file, wanted) in [("cleo", 0, vec!["attachment cord.not_yours"]), ("ben", 1, vec![]), ("asha", 2, vec![])] {
        let mut d = t.phone(who).await;
        d.run(&format!("DELETE FROM cord__attachment WHERE id = '{}'", files[file].id));
        assert_eq!(codes(&d.sync().await), wanted, "{who}");
    }
    let left = t.one("cleo", m.id).await;
    assert!(left.attachments == [files[0].clone()] && left.message.deleted_at.is_none());
    // Without the last one, nothing is left of the message.
    let mut d = t.phone("ben").await;
    d.run(&format!("DELETE FROM cord__attachment WHERE id = '{}'", files[0].id));
    d.sync().await;
    assert!(t.one("cleo", m.id).await.message.deleted_at.is_some());
}

#[tokio::test]
async fn pins() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let mut ids = vec![];
    for n in 0..=50 {
        ids.push(t.say("asha", g, &n.to_string()).await.id);
        if n % 25 == 24 { t.pass(MINUTE + 1000).await }
    }
    for (n, id) in ids[..50].iter().enumerate() {
        t.who("ben").call(Pin { message: *id, on: true }).await.unwrap();
        t.sql(&format!("UPDATE cord__pin SET at = {} WHERE message_id = '{id}'", n + 1)).await;
    }
    refused(t.who("ben").call(Pin { message: ids[50], on: true }).await, "cord.too_many");
    let shown = async || t.info("asha", g).await.pins.iter().map(|p| p.text.clone()).collect::<Vec<_>>();
    assert_eq!((&shown().await[..2], shown().await.len()), (&["49".to_string(), "48".into()][..], 50));
    t.who("asha").call(Pin { message: ids[49], on: false }).await.unwrap();
    t.who("ben").call(Pin { message: ids[50], on: true }).await.unwrap();
    assert_eq!(shown().await[..2], ["50", "48"]);
}

/// Old messages, several at the same time, what was cleared, and another chat.
#[tokio::test]
async fn searching_far_back() {
    let t = T::start().await;
    let (g, d) = (t.group(&["asha", "ben"]).await, t.direct("asha", "ben").await);
    for n in 0..5 { t.say("asha", g, &format!("pear {n}")).await; }
    t.sql("UPDATE cord__message SET sent_at = 1000 WHERE kind = 'text'").await;
    let new = t.say("ben", g, "pear 5").await;
    let gone = t.say("ben", g, "pear 6").await;
    t.who("ben").call(DeleteMessage { id: gone.id }).await.unwrap();
    // Page by page, each is there once.
    let (mut found, mut after) = (vec![], None);
    loop {
        let p = t.who("asha").call(Search { after, count: 2, ..find("pear") }).await.unwrap();
        found.extend(p.messages.iter().map(|m| m.message.text.clone()));
        after = p.next;
        if after.is_none() { break }
    }
    assert_eq!(found[0], "pear 5");
    found.sort();
    assert_eq!(found, (0..6).map(|n| format!("pear {n}")).collect::<Vec<_>>());
    let by_ben = t.who("asha").call(Search { sender: Some(user("ben")), ..find("") }).await.unwrap();
    assert_eq!(texts(&by_ben), ["pear 5"], "neither notices nor what was deleted");

    // Another chat that the user is in as well.
    refused(t.who("asha").call(ListMessages { around: Some(new.id), ..list(d) }).await, "cord.not_found");
    refused(t.who("asha").call(ListMessages { thread: Some(new.id), ..list(d) }).await, "cord.not_found");
    refused(t.who("asha").call(MarkRead { chat: d, thread: Some(new.id), number: 1 }).await, "cord.not_found");

    let file = message(g, "asha", "https://example.com");
    t.who("asha").call(SendMessage { attachments: vec![attachment(&file, "image/png", 1)], message: file }).await.unwrap();
    t.who("ben").call(SaveMine { mine: MyChatRow { cleared: 9999, ..mine(g, "ben") } }).await.unwrap();
    t.who("ben").call(SaveMine { mine: mine(g, "ben") }).await.unwrap();
    assert!(t.chat("ben", g).await.is_empty(), "it does not come back");
    assert!(t.who("ben").call(Search { chat: Some(g), ..find("pear") }).await.unwrap().messages.is_empty());
    for (kind, asha) in [("pictures", 1), ("links", 1)] {
        let of = async |who: &str| t.who(who).call(ListMedia { chat: g, kind: kind.into(), after: None, count: 0 }).await.unwrap().messages.len();
        assert_eq!((of("asha").await, of("ben").await), (asha, 0), "{kind}");
    }
}
