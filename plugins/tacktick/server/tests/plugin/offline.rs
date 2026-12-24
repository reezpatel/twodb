use crate::*;

#[tokio::test]
async fn two_devices_edit_the_same_ticket() {
    let t = T::start().await;
    t.board("AA").await;
    let id = t.ticket("AA", "x").await.ticket.id;
    let (mut a, mut b) = (t.phone("asha").await, t.phone("bob").await);
    a.run("UPDATE tacktick__ticket SET title = 'new', edited_at = 5");
    b.run("UPDATE tacktick__ticket SET priority = 'high'");
    for d in [&mut a, &mut b] { assert_eq!(codes(&d.sync().await), Vec::<String>::new()); }
    a.sync().await;
    let k = t.get(&id.to_string()).await.info.ticket;
    assert_eq!((&*k.title, k.priority.as_deref()), ("new", Some("high")));
    assert!((now() - k.edited_at).abs() < 60_000, "the clock of the device was wrong");
    assert_eq!((a.all::<TicketRow>(), b.all::<TicketRow>()), (vec![k.clone()], vec![k]));
    assert_eq!(t.activity("AA-1").await, ["changed priority:>high", "changed title:x>new", "created"]);
}

#[tokio::test]
async fn numbers_for_tickets_made_offline() {
    let t = T::start().await;
    let b = t.board("AA").await;
    let (mut x, mut y) = (t.phone("asha").await, t.phone("bob").await);
    for n in 0..3 {
        x.insert(&TicketRow { created_at: now() + 9 * DAY, ..ticket(&b, "asha", &format!("x{n}")) }, &[]);
        y.insert(&ticket(&b, "bob", &format!("y{n}")), &[]);
    }
    for d in [&mut x, &mut y] { assert!(d.sync().await.refused.is_empty()); }
    x.sync().await;
    let mut numbers: Vec<_> = x.all::<TicketRow>().iter().map(|t| t.number.unwrap()).collect();
    numbers.sort();
    assert_eq!(numbers, [1, 2, 3, 4, 5, 6]);
    assert!(x.all::<TicketRow>().iter().all(|t| t.created_at <= now()));
    assert_eq!((t.k.emitted::<TicketCreated>().await.len(), t.count("ticket_watcher").await), (6, 6));
    // An app that chooses a number, or says that somebody else made it.
    y.insert(&TicketRow { number: Some(1), ..ticket(&b, "bob", "z") }, &[]);
    y.insert(&ticket(&b, "asha", "z"), &[]);
    y.run("UPDATE tacktick__ticket SET number = 9 WHERE title = 'y1'");
    assert_eq!(codes(&y.sync().await), ["ticket tacktick.not_yours", "ticket tacktick.server_only", "ticket tacktick.server_only"]);
    assert_eq!((y.all::<TicketRow>().len(), y.get("SELECT count(*) FROM tacktick__ticket WHERE number = 9")), (6, "0".into()));
}

/// Both close the same repeating ticket, and it is closed again later.
#[tokio::test]
async fn one_next_ticket() {
    let t = T::start().await;
    let b = t.board("AA").await;
    t.asha().call(quick("water plants 2030-01-01 every day /aa")).await.unwrap();
    let (mut x, mut y) = (t.phone("asha").await, t.phone("bob").await);
    for (d, wait) in [(&mut x, 0), (&mut y, 20)] {
        tokio::time::sleep(Duration::from_millis(wait)).await;
        d.run(&format!("UPDATE tacktick__ticket SET status_id = '{}'", b.statuses[3].id));
        assert!(d.sync().await.refused.is_empty());
    }
    x.sync().await;
    assert_eq!((t.count("ticket").await, t.k.emitted::<TicketClosed>().await.len()), (2, 1));
    assert_eq!(x.get("SELECT due_on FROM tacktick__ticket WHERE number = 2"), "2030-01-02");
    // One opens it again and closes it, while the other has done the next one.
    x.run(&format!("UPDATE tacktick__ticket SET status_id = '{}' WHERE number = 1", b.statuses[1].id));
    x.sync().await;
    y.run(&format!("UPDATE tacktick__ticket SET status_id = '{}' WHERE number = 2", b.statuses[3].id));
    y.sync().await;
    x.run(&format!("UPDATE tacktick__ticket SET status_id = '{}' WHERE number = 1", b.statuses[3].id));
    x.sync().await;
    assert_eq!(t.count("ticket").await, 3);
    // Made and closed offline.
    y.insert(&TicketRow { status_id: b.statuses[3].id, repeats: Some("FREQ=DAILY".into()), due_on: Some("2030-05-01".into()), ..ticket(&b, "bob", "run") }, &[]);
    y.sync().await;
    assert_eq!((t.count("ticket").await, t.count("ticket WHERE due_on = '2030-05-02' AND closed_at IS NULL").await), (5, 1));
    assert!(t.get("AA-4").await.info.ticket.closed_at.is_some());
}

#[tokio::test]
async fn a_status_is_deleted_while_it_is_used() {
    let t = T::start().await;
    let b = t.board("AA").await;
    t.ticket("AA", "x").await;
    let (mut x, mut y) = (t.phone("asha").await, t.phone("bob").await);
    let doing = b.statuses[2].id;
    let delete = format!("DELETE FROM tacktick__status WHERE id = '{doing}'");
    // The ticket comes first: the status has to stay.
    y.run(&format!("UPDATE tacktick__ticket SET status_id = '{doing}'"));
    x.run(&delete);
    y.sync().await;
    assert_eq!(codes(&x.sync().await), ["status tacktick.status_in_use"]);
    assert_eq!(x.all::<StatusRow>().len(), 5);
    // The other way round: the ticket goes back, a new one gets another status.
    t.asha().call(change("AA-1", status("Todo"))).await.unwrap();
    y.sync().await;
    y.run(&format!("UPDATE tacktick__ticket SET status_id = '{doing}'"));
    y.insert(&TicketRow { status_id: doing, type_id: Some(Id::new()), assignee_id: Some(user("stranger")), ..ticket(&b, "bob", "new") }, &[]);
    x.sync().await;
    x.run(&delete);
    x.sync().await;
    assert_eq!(codes(&y.sync().await), ["ticket tacktick.no_such_value"]);
    let new = t.get("AA-2").await.info;
    assert_eq!((&*new.status, new.ticket.type_id, new.ticket.assignee_id), ("Todo", None, None));
    let there = y.get("SELECT s.name FROM tacktick__ticket t JOIN tacktick__status s ON s.id = t.status_id WHERE number = 1");
    assert_eq!((t.get("AA-1").await.info.status, there), ("Todo".into(), "Todo".into()));
}

/// The ticket arrives before its status and type, which are as new as the ticket.
#[tokio::test]
async fn a_new_ticket_with_a_new_status() {
    let t = T::start().await;
    let b = t.board("AA").await;
    let mut x = t.phone("asha").await;
    let done = StatusRow { kind: "done".into(), name: "Finished".into(), ..status_row(&b.board) };
    let kind = TicketTypeRow { board_id: b.board.id, id: Id::new(), name: "Idea".into(), icon: "bug".into(), color: "#112233".into(), place: "a9".into() };
    x.insert(&TicketRow { status_id: done.id, type_id: Some(kind.id), repeats: Some("FREQ=DAILY".into()), due_on: Some("2030-05-01".into()), ..ticket(&b, "asha", "new") }, &[]);
    x.insert(&done, &[]);
    x.insert(&kind, &[]);
    assert!(x.sync().await.refused.is_empty());
    let new = t.get("AA-1").await.info;
    assert_eq!((&*new.status, new.ticket.type_id, new.ticket.closed_at.is_some()), ("Finished", Some(kind.id), true));
    assert_eq!((t.count("ticket").await, t.k.emitted::<TicketClosed>().await.len()), (2, 1), "it is done, so the next one is there");
    // Somebody chose another one, before a status arrives that was wanted.
    let late = status_row(&b.board);
    x.insert(&TicketRow { status_id: late.id, ..ticket(&b, "asha", "late") }, &[]);
    x.sync().await;
    assert_eq!(t.get("AA-3").await.info.status, "Todo");
    t.asha().call(change("AA-3", status("In progress"))).await.unwrap();
    x.insert(&late, &[]);
    x.sync().await;
    assert_eq!(t.get("AA-3").await.info.status, "In progress");
    t.night().await;
    assert_eq!(t.count("wanted").await, 0);
}

#[tokio::test]
async fn the_same_short_name_offline() {
    let t = T::start().await;
    let work = t.k.space("work").await;
    let (mut x, mut y) = (t.phone("asha").await, t.phone("bob").await);
    let (a, b) = (board_row("asha", "HOMES"), board_row("bob", "HOMES"));
    x.insert(&a, &[work]);
    y.insert(&b, &[work]);
    for (d, b) in [(&x, &a), (&y, &b)] {
        let s = StatusRow { board_id: b.id, id: Id::new(), name: "Todo".into(), color: "#112233".into(), kind: "todo".into(), place: "a0".into() };
        d.insert(&s, &[]);
        d.insert(&TicketRow { board_id: b.id, status_id: s.id, created_by: b.created_by, ..ticket_on(b) }, &[]);
    }
    for d in [&mut x, &mut y] { assert!(d.sync().await.refused.is_empty()); }
    assert_eq!(y.get(&format!("SELECT prefix FROM tacktick__board WHERE id = '{}'", b.id)), "HOME2");
    assert_eq!((t.get("HOMES-1").await.info.board, t.get("HOME2-1").await.info.board), ("HOMES".into(), "HOME2".into()));
    y.insert(&board_row("bob", "homes"), &[work]);
    y.insert(&board_row("asha", "XX"), &[work]);
    assert_eq!(codes(&y.sync().await), ["board tacktick.invalid", "board tacktick.not_yours", "board__space ", "board__space "]);
}
fn ticket_on(b: &BoardRow) -> TicketRow {
    let setup = BoardSetup { board: b.clone(), space: Id::new(), statuses: vec![status_row(b), status_row(b)], labels: vec![], types: vec![], fields: vec![], options: vec![], open: 0 };
    ticket(&setup, "asha", "first")
}
fn status_row(b: &BoardRow) -> StatusRow {
    StatusRow { board_id: b.id, id: Id::new(), name: "x".into(), color: "#112233".into(), kind: "todo".into(), place: "a0".into() }
}

/// Everything a method refuses is also refused when an app sends it.
#[tokio::test]
async fn the_same_rules() {
    let t = T::start().await;
    let (b, other) = (t.board("AA").await, t.board("BB").await);
    t.ticket("AA", "one").await;
    t.with("AA", "below", Values { parent: Some("AA-1".into()), ..Default::default() }).await;
    t.ticket("AA", "three").await;
    t.ticket("BB", "far").await;
    t.asha().call(say("AA-1", "hers")).await.unwrap();
    let mut d = t.phone("bob").await;
    let id = |n: &str| d.get(&format!("SELECT id FROM tacktick__ticket WHERE title = '{n}'"));
    let (one, below, three, far) = (id("one"), id("below"), id("three"), id("far"));
    let (status, a_type) = (other.statuses[0].id, other.types[0].id);
    let mine = b.board.id;
    for (sql, code) in [
        (format!("UPDATE tacktick__ticket SET closed_at = 5 WHERE id = '{one}'"), "server_only"),
        (format!("UPDATE tacktick__ticket SET created_by = '{}' WHERE id = '{one}'", user("bob")), "server_only"),
        (format!("UPDATE tacktick__ticket SET board_id = '{}' WHERE id = '{one}'", other.board.id), "invalid"),
        (format!("UPDATE tacktick__ticket SET status_id = '{status}' WHERE id = '{one}'"), "invalid"),
        (format!("UPDATE tacktick__ticket SET type_id = '{a_type}' WHERE id = '{one}'"), "invalid"),
        (format!("UPDATE tacktick__ticket SET type_id = '{far}' WHERE id = '{one}'"), "no_such_value"),
        (format!("UPDATE tacktick__ticket SET assignee_id = '{far}' WHERE id = '{one}'"), "no_such_value"),
        (format!("UPDATE tacktick__ticket SET parent_id = '{below}' WHERE id = '{three}'"), "one_level"),
        (format!("UPDATE tacktick__ticket SET parent_id = '{three}' WHERE id = '{one}'"), "one_level"),
        (format!("UPDATE tacktick__ticket SET parent_id = '{three}' WHERE id = '{three}'"), "one_level"),
        (format!("UPDATE tacktick__ticket SET parent_id = '{far}' WHERE id = '{three}'"), "invalid"),
        (format!("UPDATE tacktick__ticket SET due_on = '2026-02-30' WHERE id = '{one}'"), "invalid"),
        (format!("UPDATE tacktick__ticket SET due_time = '5pm' WHERE id = '{one}'"), "invalid"),
        (format!("UPDATE tacktick__ticket SET size = 'XL' WHERE id = '{one}'"), "invalid"),
        (format!("UPDATE tacktick__ticket SET priority = 'x' WHERE id = '{one}'"), "invalid"),
        (format!("UPDATE tacktick__ticket SET repeats = 'x' WHERE id = '{one}'"), "invalid"),
        (format!("UPDATE tacktick__ticket SET place = '' WHERE id = '{one}'"), "invalid"),
        (format!("UPDATE tacktick__ticket SET title = '' WHERE id = '{one}'"), "invalid"),
        (format!("UPDATE tacktick__board SET prefix = 'QQ' WHERE id = '{mine}'"), "invalid"),
        (format!("UPDATE tacktick__board SET mode = 'todo' WHERE id = '{mine}'"), "invalid"),
        (format!("UPDATE tacktick__status SET kind = 'x' WHERE board_id = '{mine}' AND kind = 'todo'"), "invalid"),
        ("UPDATE tacktick__comment SET text = 'his'".into(), "not_yours"),
        ("DELETE FROM tacktick__comment".into(), "not_yours"),
        ("UPDATE tacktick__activity SET at = 5 WHERE id = (SELECT id FROM tacktick__activity LIMIT 1)".into(), "server_only"),
        ("DELETE FROM tacktick__activity WHERE id = (SELECT id FROM tacktick__activity LIMIT 1)".into(), "server_only"),
        (format!("INSERT INTO tacktick__ticket_link(ticket_id, other_id, kind) VALUES('{one}', '{one}', 'blocks')"), "invalid"),
        (format!("INSERT INTO tacktick__ticket_link(ticket_id, other_id, kind) VALUES('{one}', '{three}', 'likes')"), "invalid"),
        (format!("INSERT INTO tacktick__ticket_label(ticket_id, label_id) VALUES('{one}', '{three}')"), "no_such_value"),
        (format!("INSERT INTO tacktick__ticket_field(ticket_id, field_id, value) VALUES('{one}', '{three}', '{{\"Checkbox\":{{\"on\":true}}}}')"), "no_such_value"),
        (format!("INSERT INTO tacktick__ticket_url(ticket_id, id, url, title) VALUES('{one}', '{three}', 'javascript:x', '')"), "invalid"),
        (format!("INSERT INTO tacktick__ticket_watcher(ticket_id, user_id) VALUES('{one}', '{three}')"), "no_such_value"),
        (format!("INSERT INTO tacktick__comment(ticket_id, id, author_id, automatic, text, created_at) VALUES('{one}', '{three}', '{}', 0, 'x', 1)", user("asha")), "not_yours"),
        (format!("INSERT INTO tacktick__comment(ticket_id, id, author_id, automatic, text, created_at) VALUES('{one}', '{three}', '{}', 1, 'x', 1)", user("bob")), "server_only"),
        (format!("INSERT INTO tacktick__checklist_item(ticket_id, id, text, done, place) VALUES('{one}', '{three}', '', 0, 'a0')"), "invalid"),
        (format!("INSERT INTO tacktick__notice(id, owner_id, kind, text, at, seen) VALUES('{one}', '{}', 'due', 'x', {}, 0)", user("bob"), now()), "server_only"),
        (format!("INSERT INTO tacktick__preference(id, owner_id, time_zone, week_starts, notify_assigned, notify_comments) VALUES('{one}', '{}', 'UTC', 'monday', 1, 1)", user("bob")), "invalid"),
    ] {
        d.run(&sql);
        let r = d.sync().await;
        assert!(!r.refused.is_empty() && r.refused.iter().all(|r| r.code == format!("tacktick.{code}")), "{sql}: {r:?}");
        assert!(!d.has_unsent());
    }
    assert_eq!((d.all::<TicketRow>().len(), t.activity("AA-1").await), (4, vec!["commented".to_string(), "created".into()]));
    // Archived meanwhile.
    d.run(&format!("UPDATE tacktick__ticket SET title = 'late' WHERE id = '{one}'"));
    t.asha().call(SaveBoard { board: BoardRow { archived: true, ..b.board.clone() } }).await.unwrap();
    assert_eq!((codes(&d.sync().await), id_of(&d, "one")), (vec!["ticket tacktick.board_archived".into()], one));
}
fn id_of(d: &TestDevice<'_>, title: &str) -> String {
    d.get(&format!("SELECT id FROM tacktick__ticket WHERE title = '{title}'"))
}

/// A whole evening on the train: the sub-ticket may come before the one above it.
#[tokio::test]
async fn everything_made_offline() {
    let t = T::start().await;
    let b = t.board("AA").await;
    t.bob().call(Start {}).await.unwrap();
    let mut d = t.phone("asha").await;
    let label = LabelRow { board_id: b.board.id, id: Id::new(), name: "Home".into(), color: "#112233".into() };
    let above = ticket(&b, "asha", "above");
    let below = TicketRow { parent_id: Some(above.id), assignee_id: Some(user("bob")), ..ticket(&b, "asha", "below") };
    let link = TicketLinkRow { ticket_id: below.id, other_id: above.id, kind: "blocks".into() };
    d.insert(&below, &[]);
    d.insert(&above, &[]);
    d.insert(&link, &[]);
    d.insert(&TicketLabelRow { ticket_id: below.id, label_id: label.id }, &[]);
    d.insert(&label, &[]);
    let c = CommentRow { ticket_id: above.id, id: Id::new(), author_id: user("asha"), automatic: false, text: format!("@{}", user("bob")), created_at: now() - 5, edited_at: None };
    d.insert(&c, &[]);
    assert_eq!(codes(&d.sync().await), Vec::<String>::new());
    let i = t.get(&below.id.to_string()).await;
    assert_eq!((i.parent.unwrap().ticket.id, i.info.labels, i.links.len()), (above.id, vec![label.id], 1));
    assert_eq!(t.notices("bob").await.len(), 2);
    assert!(t.get(&above.id.to_string()).await.info.blocked);
    // Nobody may see the notices of somebody else, but "seen" can be set offline.
    let mut bob = t.phone("bob").await;
    bob.run("UPDATE tacktick__notice SET seen = 1");
    assert!(bob.sync().await.refused.is_empty());
    bob.run("UPDATE tacktick__notice SET text = 'x'");
    assert_eq!(codes(&bob.sync().await), ["notice tacktick.server_only"; 2]);
    assert_eq!(t.bob().call(Start {}).await.unwrap().unseen, 0);
    // The same comment is sent again after the reply was lost: nothing twice.
    assert_eq!((t.count("activity WHERE action = 'commented'").await, t.count("comment").await), (1, 1));
}

/// The one above it was deleted by somebody else before the new sub-ticket arrives.
#[tokio::test]
async fn an_orphan() {
    let t = T::start().await;
    let b = t.board("AA").await;
    let above = t.ticket("AA", "above").await.ticket.id;
    t.with("AA", "old", Values { parent: Some("AA-1".into()), ..Default::default() }).await;
    let mut d = t.phone("bob").await;
    let new = TicketRow { parent_id: Some(above), ..ticket(&b, "bob", "new") };
    d.insert(&new, &[]);
    t.asha().call(DeleteTickets { tickets: vec!["AA-1".into()] }).await.unwrap();
    assert!(t.get("AA-2").await.info.ticket.parent_id.is_none());
    assert!(d.sync().await.refused.is_empty());
    assert_eq!(t.get(&new.id.to_string()).await.parent, None);
    t.night().await;
    assert!(t.get(&new.id.to_string()).await.info.ticket.parent_id.is_none());
}

/// An app cannot put a board into two spaces, and one that tries is put right at night.
#[tokio::test]
async fn one_space_only() {
    let t = T::start().await;
    let (work, home) = (t.k.space("work").await, t.k.space("home").await);
    let mut d = t.phone("asha").await;
    let b = board_row("asha", "AA");
    d.insert(&b, &[work]);
    d.sync().await;
    d.run(&format!("INSERT INTO tacktick__board__space(item, space) VALUES('{}', '{home}')", b.id));
    assert_eq!(d.sync().await.refused.len(), 1);
    d.run(&format!("DELETE FROM tacktick__board__space; INSERT INTO tacktick__board__space(item, space) VALUES('{}', '{home}')", b.id));
    assert_eq!((d.sync().await.refused.len(), t.asha().in_space("home").call(Start {}).await.unwrap().boards[0].space), (0, home));
    d.insert(&board_row("asha", "BB"), &[work, home]);
    d.sync().await;
    t.night().await;
    assert_eq!(t.rows("SELECT space FROM tacktick__board__space").await.len(), 2);
}

/// Offline, a board is deleted while others work on it.
#[tokio::test]
async fn a_board_that_is_gone() {
    let t = T::start().await;
    let b = t.board("AA").await;
    t.ticket("AA", "x").await;
    let (mut x, mut y) = (t.phone("asha").await, t.phone("bob").await);
    x.run("DELETE FROM tacktick__board");
    y.run("UPDATE tacktick__ticket SET title = 'y'");
    y.insert(&ticket(&b, "bob", "new"), &[]);
    assert!(x.sync().await.refused.is_empty());
    assert_eq!(codes(&y.sync().await), ["ticket tacktick.not_found"; 2]);
    t.work().await;
    for d in [&mut x, &mut y] {
        d.sync().await;
        assert_eq!((d.all::<TicketRow>().len(), d.all::<ActivityRow>().len(), d.all::<StatusRow>().len()), (0, 0, 0));
    }
}

/// How offline edits of one device fit together: what it deletes comes first, and then its edits in the order of the tables.
#[tokio::test]
async fn edits_of_one_device() {
    let t = T::start().await;
    let b = t.board("AA").await;
    t.ticket("AA", "x").await;
    let mut d = t.phone("asha").await;
    let (todo, done) = (b.statuses[1].id, b.statuses[3].id);
    // The ticket gets another status and the old one is deleted: only the second try works.
    d.run(&format!("UPDATE tacktick__ticket SET status_id = '{done}'; DELETE FROM tacktick__status WHERE id = '{todo}'"));
    assert_eq!(codes(&d.sync().await), ["status tacktick.status_in_use"]);
    d.run(&format!("DELETE FROM tacktick__status WHERE id = '{todo}'"));
    assert_eq!((codes(&d.sync().await).len(), t.count("status").await), (0, 4));
    // Changed, and then the board is archived. The board arrives first, so the change is refused and the user is told.
    d.run("UPDATE tacktick__ticket SET title = 'last'; UPDATE tacktick__board SET archived = 1");
    assert_eq!(codes(&d.sync().await), ["ticket tacktick.board_archived"]);
}

/// The later text wins. The other one is in the activity only if it came first.
#[tokio::test]
async fn two_descriptions() {
    for later_syncs_first in [false, true] {
        let t = T::start().await;
        t.board("AA").await;
        t.ticket("AA", "x").await;
        let (mut a, mut b) = (t.phone("asha").await, t.phone("bob").await);
        a.run("UPDATE tacktick__ticket SET description = 'early'");
        tokio::time::sleep(Duration::from_millis(30)).await;
        b.run("UPDATE tacktick__ticket SET description = 'late'");
        if later_syncs_first { b.sync().await; a.sync().await; } else { a.sync().await; b.sync().await; }
        assert_eq!(t.get("AA-1").await.info.ticket.description, "late");
        let all = t.activity("AA-1").await.join("|");
        assert_eq!(all.contains("early"), !later_syncs_first, "{all}");
    }
}
