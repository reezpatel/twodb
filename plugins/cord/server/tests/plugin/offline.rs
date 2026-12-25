use crate::*;

const OK: [&str; 0] = [];

fn direct(d: &TestDevice, me: &str, other: &str) -> Id<ChatRow> {
    let row = direct_row(me, other, me);
    d.insert(&row, &[]);
    d.insert(&member_row(row.id, me, me, false), &[]);
    d.insert(&member_row(row.id, other, me, false), &[]);
    row.id
}
fn group(d: &TestDevice, me: &str, others: &[&str]) -> Id<ChatRow> {
    let row = group_row(me);
    d.insert(&row, &[]);
    d.insert(&member_row(row.id, me, me, true), &[]);
    for o in others { d.insert(&member_row(row.id, o, me, false), &[]); }
    row.id
}
fn shown(d: &TestDevice, chat: Id<ChatRow>) -> Vec<String> {
    let mut all: Vec<_> = d.all::<MessageRow>().into_iter().filter(|m| m.chat_id == chat).collect();
    all.sort_by_key(|m| m.number);
    all.iter().map(show).collect()
}
fn count(d: &TestDevice, from: &str) -> String {
    d.get(&format!("SELECT count(*) FROM cord__{from}"))
}

/// The table "What was tried already" of the plan.
#[tokio::test]
async fn two_begin_the_same_chat() {
    let t = T::start().await;
    let (mut a, mut b, mut c) = (t.phone("asha").await, t.phone("ben").await, t.phone("cleo").await);
    let id = direct(&a, "asha", "ben");
    a.insert(&message(id, "asha", "hello"), &[]);
    assert_eq!(direct(&b, "ben", "asha"), id);
    b.insert(&message(id, "ben", "hi"), &[]);
    // Somebody else puts themselves into it, before it exists and after.
    c.insert(&member_row(id, "cleo", "cleo", true), &[]);
    assert_eq!(codes(&c.sync().await), ["member cord.not_found"]);
    assert_eq!(codes(&a.sync().await), OK);
    assert_eq!(codes(&b.sync().await), OK);
    a.sync().await;
    assert_eq!((shown(&a, id), shown(&b, id)), (vec!["asha: hello".to_string(), "ben: hi".into()], vec!["asha: hello".to_string(), "ben: hi".into()]));
    assert_eq!((count(&a, "chat"), count(&b, "member")), ("1".into(), "2".into()));
    c.insert(&direct_row("asha", "ben", "cleo"), &[]);
    c.insert(&member_row(id, "cleo", "cleo", true), &[]);
    c.insert(&message(id, "cleo", "let me in"), &[]);
    assert_eq!(c.sync().await.refused.len(), 3);
    assert_eq!((count(&c, "chat"), count(&c, "message")), ("0".into(), "0".into()));
    // Whoever is in it cannot take a third person along.
    a.insert(&member_row(id, "cleo", "asha", false), &[]);
    a.run(&format!("DELETE FROM cord__member WHERE user_id = '{}'", user("ben")));
    assert_eq!(codes(&a.sync().await), ["member cord.direct", "member cord.direct"]);
    assert_eq!(count(&a, "member"), "2");
}

/// An app that sends only half of it.
#[tokio::test]
async fn a_direct_chat_has_both() {
    let t = T::start().await;
    let mut a = t.phone("asha").await;
    let row = direct_row("asha", "ben", "asha");
    a.insert(&row, &[]);
    a.insert(&member_row(row.id, "asha", "asha", false), &[]);
    a.insert(&message(row.id, "asha", "hello"), &[]);
    assert_eq!(codes(&a.sync().await), OK);
    assert_eq!(t.chat("ben", row.id).await, ["asha: hello"]);
    // Wrong ones.
    for wrong in [
        ChatRow { id: Id::new(), ..row.clone() },
        ChatRow { id: direct_chat(user("ben"), user("cleo")), ..direct_row("ben", "cleo", "asha") },
        ChatRow { one: row.two, two: row.one, id: Id::new(), ..row.clone() },
        ChatRow { title: "x".into(), ..direct_row("asha", "cleo", "asha") },
        ChatRow { two: None, ..direct_row("asha", "cleo", "asha") },
        ChatRow { created_by: user("cleo"), ..direct_row("asha", "cleo", "asha") },
    ] {
        a.insert(&wrong, &[]);
        assert_eq!(codes(&a.sync().await), ["chat cord.invalid"]);
    }
}

#[tokio::test]
async fn a_group_with_an_agent() {
    let t = T::start().await;
    let agent: UserId = Id::new();
    t.sql(&format!("INSERT INTO cord__person(id, kind, name, about, active, made_by) VALUES('{agent}', 'agent', 'Kai', '', 1, '{}')", user("asha"))).await;
    let (mut a, mut b) = (t.phone("asha").await, t.phone("ben").await);
    let g = group(&a, "asha", &["ben"]);
    a.insert(&MemberRow { user_id: agent, ..member_row(g, "ben", "asha", false) }, &[]);
    let m = message(g, "asha", "Who buys milk?");
    a.insert(&m, &[]);
    assert_eq!(codes(&a.sync().await), OK);
    b.sync().await;
    assert_eq!(b.get(&format!("SELECT count(*) FROM cord__member WHERE chat_id = '{g}'")), "3");
    assert_eq!((t.info("ben", g).await.unread, shown(&b, g).contains(&"asha: Who buys milk?".to_string())), (1, true), "the first message is new for the others");
    // A direct chat with one works too.
    let d = t.who("asha").call(OpenDirect { user: agent }).await.unwrap();
    assert_eq!(d.members.len(), 2);
    t.say("asha", d.chat.id, "hi").await;
    // Everybody else leaves: it does not stay alone.
    t.who("asha").call(LeaveChat { chat: g }).await.unwrap();
    t.who("ben").call(LeaveChat { chat: g }).await.unwrap();
    assert_eq!(t.count(&format!("chat WHERE id = '{g}'")).await, 0);
    // The nightly look at the members leaves agents alone.
    t.night().await;
    assert_eq!(t.rows(&format!("SELECT CAST(active AS TEXT) FROM cord__person WHERE id = '{agent}'")).await, ["1"]);
}

#[tokio::test]
async fn the_same_rules_as_for_methods() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let d = t.direct("asha", "ben").await;
    let m = t.say("asha", g, "x").await;
    let r = t.reply("ben", &m, "r").await;
    let mut b = t.phone("ben").await;
    let mut no = async |d: &dyn Fn(&TestDevice), wanted: &[&str]| {
        d(&b);
        let report = b.sync().await;
        assert_eq!(codes(&report), wanted);
        assert!(!b.has_unsent());
    };
    let msg = |text: &str| message(g, "ben", text);
    let sql = |s: String| move |d: &TestDevice| d.run(&s);
    no(&|d| d.insert(&MessageRow { thread_id: Some(r.id), ..msg("deeper") }, &[]), &["message cord.one_level"]).await;
    no(&|x| x.insert(&MessageRow { thread_id: Some(m.id), ..message(d, "ben", "other chat") }, &[]), &["message cord.not_found"]).await;
    no(&|x| x.insert(&MessageRow { quote_id: Some(m.id), ..message(d, "ben", "other chat") }, &[]), &["message cord.not_found"]).await;
    no(&|d| d.insert(&message(g, "asha", "fake"), &[]), &["message cord.not_yours"]).await;
    no(&|d| d.insert(&MessageRow { number: Some(1), ..msg("first!") }, &[]), &["message cord.server_only"]).await;
    no(&|d| d.insert(&MessageRow { via: Some("x".into()), ..msg("x") }, &[]), &["message cord.server_only"]).await;
    // Members add others, but no admins.
    no(&|d| d.insert(&member_row(g, "cleo", "ben", true), &[]), &["member cord.not_admin"]).await;
    no(&|d| d.insert(&member_row(g, "cleo", "asha", false), &[]), &["member cord.not_yours"]).await;
    no(&|d| d.insert(&PersonRow { id: user("nobody"), kind: "person".into(), name: "x".into(), about: String::new(), picture: None, active: true, made_by: None }, &[]), &["person cord.server_only"]).await;
    let (asha, ben) = (user("asha"), user("ben"));
    for (statement, wanted) in [
        (format!("UPDATE cord__message SET text = 'x!' WHERE id = '{}'", m.id), "message cord.not_yours"),
        (format!("UPDATE cord__message SET deleted_at = 1, text = '' WHERE id = '{}'", m.id), "message cord.not_yours"),
        (format!("DELETE FROM cord__message WHERE id = '{}'", r.id), "message cord.never"),
        (format!("UPDATE cord__message SET number = 99 WHERE id = '{}'", r.id), "message cord.never"),
        (format!("UPDATE cord__message SET chat_id = '{d}' WHERE id = '{}'", r.id), "message cord.never"),
        (format!("UPDATE cord__message SET thread_id = NULL WHERE id = '{}'", r.id), "message cord.never"),
        (format!("UPDATE cord__message SET sent_at = 1 WHERE id = '{}'", r.id), "message cord.never"),
        (format!("UPDATE cord__message SET kind = 'text', text = 'x' WHERE kind = 'notice' AND number = 1 AND chat_id = '{g}'"), "message cord.never"),
        (format!("UPDATE cord__message SET text = 'x' WHERE kind = 'notice' AND number = 1 AND chat_id = '{g}'"), "message cord.server_only"),
        (format!("UPDATE cord__chat SET title = 'Mine' WHERE id = '{g}'"), "chat cord.not_admin"),
        (format!("UPDATE cord__chat SET title = 'Mine' WHERE id = '{d}'"), "chat cord.direct"),
        (format!("DELETE FROM cord__chat WHERE id = '{g}'"), "chat cord.server_only"),
        (format!("UPDATE cord__member SET admin = 1 WHERE chat_id = '{g}' AND user_id = '{ben}'"), "member cord.not_admin"),
        (format!("DELETE FROM cord__member WHERE chat_id = '{g}' AND user_id = '{asha}'"), "member cord.not_admin"),
        (format!("UPDATE cord__member SET joined_at = 1 WHERE chat_id = '{g}' AND user_id = '{ben}'"), "member cord.never"),
        (format!("UPDATE cord__person SET name = 'Boss' WHERE id = '{ben}'"), "person cord.server_only"),
        (format!("UPDATE cord__person SET about = 'x' WHERE id = '{asha}'"), "person cord.not_yours"),
        (format!("DELETE FROM cord__person WHERE id = '{ben}'"), "person cord.server_only"),
    ] {
        no(&sql(statement), &[wanted]).await;
    }
    let react = |user_id, chat_id| ReactionRow { message_id: m.id, user_id, emoji: "👍".into(), chat_id, at: 1 };
    no(&|d| d.insert(&react(asha, g), &[]), &["reaction cord.not_yours"]).await;
    no(&|x| x.insert(&react(ben, d), &[]), &["reaction cord.not_found"]).await;
    no(&|d| d.insert(&ReceiptRow { chat_id: g, user_id: asha, delivered: 5, read: 5 }, &[]), &["receipt cord.not_yours"]).await;
    no(&|d| d.insert(&PinRow { chat_id: g, message_id: m.id, by: asha, at: 1 }, &[]), &["pin cord.not_yours"]).await;
    no(&|x| x.insert(&PinRow { chat_id: d, message_id: m.id, by: ben, at: 1 }, &[]), &["pin cord.not_found"]).await;
    no(&|d| d.insert(&attachment(&m, "image/png", 1), &[]), &["attachment cord.not_yours"]).await;
    no(&|x| x.insert(&AttachmentRow { chat_id: d, ..attachment(&r, "image/png", 1) }, &[]), &["attachment cord.not_found"]).await;
    no(&|d| d.insert(&AttachmentRow { arrived: true, ..attachment(&r, "image/png", 1) }, &[]), &["attachment cord.server_only"]).await;
    no(&|x| x.insert(&CallRow { id: Id::new(), chat_id: d, by: ben, video: true, state: "ringing".into(), started_at: 1, answered_at: None, ended_at: None }, &[]), &["call cord.server_only"]).await;
    // What is only for oneself, in the name of somebody else. The framework refuses it before the check.
    for row in [&|d: &TestDevice| d.insert(&mine(g, "asha"), &[]) as (), &|d: &TestDevice| d.insert(&wants("asha"), &[])] as [&dyn Fn(&TestDevice); 2] {
        row(&b);
        assert_eq!(b.sync().await.refused.len(), 1);
    }
    // All is as it was.
    let mut fresh = t.phone("ben").await;
    fresh.sync().await;
    assert_eq!((fresh.all::<MessageRow>(), fresh.all::<MemberRow>(), fresh.all::<PersonRow>()), (b.all(), b.all(), b.all()));
    // And what is allowed.
    b.run(&format!("UPDATE cord__message SET text = 'better', edited_at = 5 WHERE id = '{}'; UPDATE cord__person SET about = 'x' WHERE id = '{ben}'", r.id));
    b.insert(&react(ben, g), &[]);
    b.run("UPDATE cord__my_chat SET pinned = 1");
    b.insert(&wants("ben"), &[]);
    b.insert(&PinRow { chat_id: g, message_id: m.id, by: ben, at: now() + DAY }, &[]);
    assert_eq!(codes(&b.sync().await), OK);
    let better = t.one("asha", r.id).await.message;
    assert!(better.text == "better" && (now() - better.edited_at.unwrap()).abs() < MINUTE, "the clock of the server counts");
    let mut a = t.phone("asha").await;
    a.run(&format!("UPDATE cord__message SET deleted_at = 1 WHERE id = '{}'", r.id));
    assert_eq!(codes(&a.sync().await), OK);
    a.sync().await;
    assert_eq!(a.get(&format!("SELECT text || (deleted_at > 1000) FROM cord__message WHERE id = '{}'", r.id)), "1", "the text goes, also if the app left it there");
    assert_eq!(t.count(&format!("pin WHERE at > {}", now())).await, 0);
}

#[tokio::test]
async fn added_later_and_removed_while_writing() {
    let t = T::start().await;
    let (mut a, mut b, mut c) = (t.phone("asha").await, t.phone("ben").await, t.phone("cleo").await);
    let g = group(&a, "asha", &["ben"]);
    let m = message(g, "asha", "early");
    a.insert(&m, &[]);
    a.sync().await;
    b.sync().await;
    b.insert(&ReactionRow { message_id: m.id, user_id: user("ben"), emoji: "👍".into(), chat_id: g, at: now() }, &[]);
    b.sync().await;
    t.pass(1000).await;
    a.insert(&member_row(g, "cleo", "asha", false), &[]);
    a.sync().await;
    c.sync().await;
    assert_eq!((shown(&c, g).contains(&"asha: early".to_string()), count(&c, "reaction")), (true, "1".into()));
    assert_eq!(t.info("cleo", g).await.unread, 0);
    c.insert(&message(g, "cleo", "too late"), &[]);
    a.run(&format!("DELETE FROM cord__member WHERE user_id = '{}'", user("cleo")));
    assert_eq!(codes(&a.sync().await), OK);
    assert_eq!(c.sync().await.refused.len(), 1);
    assert_eq!(c.get("SELECT (SELECT count(*) FROM cord__message) + (SELECT count(*) FROM cord__reaction) + (SELECT count(*) FROM cord__chat)"), "0");
    assert_eq!(t.chat("ben", g).await.last().unwrap(), "asha removed cleo");
    // The only admin leaves offline.
    a.run(&format!("DELETE FROM cord__member WHERE user_id = '{}'", user("asha")));
    assert_eq!(codes(&a.sync().await), OK);
    b.sync().await;
    assert_eq!((count(&a, "chat"), b.get("SELECT admin FROM cord__member")), ("0".into(), "1".into()));
}

#[tokio::test]
async fn reading_on_two_devices() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    for n in 0..8 { t.say("asha", g, &n.to_string()).await; }
    let (mut x, mut y) = (t.phone("ben").await, t.phone("ben").await);
    for (d, read) in [(&x, 7), (&y, 4)] {
        d.insert(&ReceiptRow { chat_id: g, user_id: user("ben"), delivered: read, read }, &[]);
        d.run(&format!("UPDATE cord__my_chat SET read = {read}"));
    }
    x.sync().await;
    assert_eq!(codes(&y.sync().await), OK);
    assert_eq!((y.get("SELECT read FROM cord__receipt"), y.get("SELECT read FROM cord__my_chat")), ("7".into(), "7".into()));
    // Further than the chat goes.
    y.run("UPDATE cord__receipt SET read = 900, delivered = 900; UPDATE cord__my_chat SET read = 900, cleared = 900");
    assert_eq!(codes(&y.sync().await), OK);
    y.sync().await;
    assert_eq!(y.get("SELECT r.read || ',' || r.delivered || ',' || m.read || ',' || m.cleared FROM cord__receipt r, cord__my_chat m"), "10,10,10,10");
    assert_eq!(t.info("ben", g).await.unread, 0);
}

/// Attachments made offline arrive with their message, and the file later.
#[tokio::test]
async fn files_from_an_app() {
    let t = T::start().await;
    let mut a = t.phone("asha").await;
    let g = group(&a, "asha", &["ben"]);
    let m = message(g, "asha", "");
    let f = attachment(&m, "image/png", 3);
    a.insert(&m, &[]);
    a.insert(&f, &[]);
    assert_eq!(codes(&a.sync().await), OK);
    t.upload("asha", &f, b"abc").await;
    a.sync().await;
    assert_eq!(a.get("SELECT arrived FROM cord__attachment"), "1");
    a.run("DELETE FROM cord__attachment");
    assert_eq!(codes(&a.sync().await), OK);
    assert_eq!(t.chat("ben", g).await.last().unwrap(), "asha deleted");
}

/// The clock of a device is wrong, and it says things that only the server knows.
#[tokio::test]
async fn times_from_an_app() {
    let t = T::start().await;
    let mut d = t.phone("asha").await;
    let g = group(&d, "asha", &["ben"]);
    let far = now() + DAY;
    let m = MessageRow { sent_at: far, ..message(g, "asha", "from tomorrow") };
    d.insert(&m, &[]);
    d.insert(&ReactionRow { message_id: m.id, user_id: user("asha"), emoji: "👍".into(), chat_id: g, at: far }, &[]);
    d.insert(&StarRow { user_id: user("asha"), message_id: m.id, chat_id: g, at: far }, &[]);
    d.insert(&PinRow { chat_id: g, message_id: m.id, by: user("asha"), at: far }, &[]);
    assert_eq!(codes(&d.sync().await), OK);
    for (table, column) in [("message", "sent_at"), ("reaction", "at"), ("star", "at"), ("pin", "at")] {
        let at: i64 = t.rows(&format!("SELECT CAST(max({column}) AS TEXT) FROM cord__{table}")).await[0].parse().unwrap();
        assert!(at <= now(), "{table}");
    }
    let old = MessageRow { sent_at: now() - DAY, ..message(g, "asha", "from yesterday") };
    d.insert(&old, &[]);
    d.sync().await;
    assert_eq!(t.one("ben", old.id).await.message.sent_at, old.sent_at);
    // It was edited, but not without another text. A deleted one has the time of the server.
    d.run(&format!("UPDATE cord__message SET edited_at = 5 WHERE id = '{}'", m.id));
    assert_eq!(codes(&d.sync().await), OK);
    assert_eq!(t.one("ben", m.id).await.message.edited_at, None);
    d.run(&format!("UPDATE cord__message SET text = 'x', edited_at = 5 WHERE id = '{}'", m.id));
    d.sync().await;
    assert!(t.one("ben", m.id).await.message.edited_at.unwrap() > now() - MINUTE);
    d.run(&format!("UPDATE cord__message SET text = '', deleted_at = 5 WHERE id = '{}'", m.id));
    d.sync().await;
    let m = t.one("ben", m.id).await.message;
    assert!(m.deleted_at.unwrap() > now() - MINUTE && m.edited_at.is_none());
}

/// Somebody makes a group and writes, before the others are added.
#[tokio::test]
async fn written_before_the_others_were_there() {
    let t = T::start().await;
    let mut d = t.phone("asha").await;
    let row = group_row("asha");
    d.insert(&row, &[]);
    d.insert(&member_row(row.id, "asha", "asha", true), &[]);
    d.insert(&message(row.id, "asha", "1"), &[]);
    d.insert(&message(row.id, "asha", "2"), &[]);
    // In a request of its own, as if the app was closed in between.
    d.sync().await;
    d.run(&format!("INSERT INTO cord__member(chat_id, user_id, admin, added_by, joined_at) VALUES('{}', '{}', 0, '{}', {})", row.id, user("ben"), user("asha"), row.created_at));
    assert_eq!(codes(&d.sync().await), OK);
    assert_eq!(t.info("ben", row.id).await.unread, 2);
    // Everybody else begins with what comes.
    t.pass(1000).await;
    t.who("asha").call(AddMembers { chat: row.id, users: vec![user("cleo")] }).await.unwrap();
    assert_eq!(t.info("cleo", row.id).await.unread, 0);
    t.say("asha", row.id, "3").await;
    assert_eq!((t.info("ben", row.id).await.unread, t.info("cleo", row.id).await.unread), (3, 1));
}

#[tokio::test]
async fn every_member_adds_others_but_nobody_themselves() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let mut b = t.phone("ben").await;
    b.insert(&member_row(g, "cleo", "ben", false), &[]);
    assert_eq!(codes(&b.sync().await), [""; 0]);
    assert_eq!(t.chat("asha", g).await[2..], ["ben added cleo"]);

    // Whoever was removed knows the id of the group, and cannot come back or bring somebody.
    t.who("asha").call(RemoveMember { chat: g, user: user("cleo") }).await.unwrap();
    let mut c = t.phone("cleo").await;
    for (who, admin) in [("cleo", false), ("cleo", true), ("dan", false)] {
        c.insert(&member_row(g, who, "cleo", admin), &[]);
        let report = c.sync().await;
        assert_eq!(codes(&report).len(), 1, "{who} {admin}");
        assert_eq!(t.info("asha", g).await.members.len(), 2);
    }
}
