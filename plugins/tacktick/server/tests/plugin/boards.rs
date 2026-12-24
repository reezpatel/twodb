use crate::*;

fn part(p: Part) -> SavePart {
    SavePart { part: p }
}
fn delete_part(b: &BoardSetup, kind: &str, id: &str, instead: Option<&str>) -> DeletePart {
    DeletePart { board: b.board.id, kind: kind.into(), id: id.into(), instead: instead.map(Into::into) }
}

#[tokio::test]
async fn a_board_comes_with_what_it_needs() {
    let t = T::start().await;
    let b = t.asha().call(CreateBoard { name: " Work ".into(), prefix: "wo".into(), mode: "task".into() }).await.unwrap();
    assert_eq!((&*b.board.name, &*b.board.prefix, b.space, b.open), ("Work", "WO", t.k.space("work").await, 0));
    assert_eq!(b.statuses.iter().map(|s| &*s.kind).collect::<Vec<_>>(), ["backlog", "todo", "doing", "done", "cancelled"]);
    assert_eq!(b.types.iter().map(|s| &*s.name).collect::<Vec<_>>(), ["Task", "Bug", "Feature"]);
    let todo = t.asha().call(CreateBoard { name: "Home".into(), prefix: "HOME1".into(), mode: "todo".into() }).await.unwrap();
    assert_eq!((todo.statuses.len(), todo.types.len(), todo.board.place > b.board.place), (2, 0, true));
    let make = async |name: &str, prefix: &str, mode: &str| t.asha().call(CreateBoard { name: name.into(), prefix: prefix.into(), mode: mode.into() }).await;
    refused(make("x", "wo", "task").await, "tacktick.prefix_taken");
    for (name, prefix, mode) in [("x", "a", "task"), ("x", "abcdef", "task"), ("x", "a-b", "task"), ("x", "é", "task"), ("x", "ab", "other"), (" ", "ab", "task"), ("a\nb", "ab", "task")] {
        refused(make(name, prefix, mode).await, "tacktick.invalid");
    }
    // One in another space is still in the way: names have to be unique everywhere.
    refused(t.k.as_user("asha").in_space("home").call(CreateBoard { name: "x".into(), prefix: "WO".into(), mode: "task".into() }).await, "tacktick.prefix_taken");
    refused(t.asha().in_space("home").call(CreateBoard { name: "x".into(), prefix: "XX".into(), mode: "task".into() }).await, "scope.single_space_only");
}

#[tokio::test]
async fn start_shows_the_selected_spaces() {
    let t = T::start().await;
    t.board("AA").await;
    t.k.as_user("asha").in_space("home").call(CreateBoard { name: "Home".into(), prefix: "HO".into(), mode: "todo".into() }).await.unwrap();
    for (board, title) in [("AA", "a"), ("AA", "b"), ("HO", "c")] { t.ticket(board, title).await; }
    t.asha().call(change("AA-1", status("done"))).await.unwrap();
    let boards = |o: &Overview| o.boards.iter().map(|b| format!("{}:{}", b.board.prefix, b.open)).collect::<Vec<_>>();
    let count = |o: &Overview, list: &str| o.counts.iter().find(|c| c.list == list).unwrap().count;
    let work = t.asha().call(Start {}).await.unwrap();
    assert_eq!((boards(&work), count(&work, "open"), count(&work, "closed"), work.unseen), (vec!["AA:1".to_string()], 1, 1, 0));
    let both = t.asha().in_space("home").call(Start {}).await.unwrap();
    assert_eq!((boards(&both).len(), count(&both, "open")), (2, 2));
    refused(t.k.as_user("asha").call(Start {}).await, "scope.space_required");

    // The board takes its tickets along.
    let home = t.k.space("home").await;
    t.asha().call(MoveBoard { id: work.boards[0].board.id, space: home }).await.unwrap();
    assert_eq!(boards(&t.asha().call(Start {}).await.unwrap()), Vec::<String>::new());
    assert_eq!(titles(&t.k.as_user("bob").in_space("home").call(list(None)).await.unwrap()).len(), 3);
    refused(t.asha().call(MoveBoard { id: work.boards[0].board.id, space: Id::new() }).await, "scope.space_not_found");
    refused(t.asha().call(MoveBoard { id: Id::new(), space: home }).await, "tacktick.not_found");
}

#[tokio::test]
async fn what_never_changes() {
    let t = T::start().await;
    let b = t.board("AA").await;
    let save = async |change: fn(&mut BoardRow)| {
        let mut board = b.board.clone();
        change(&mut board);
        t.bob().call(SaveBoard { board }).await
    };
    save(|b| (b.name, b.points, b.place) = ("New".into(), true, String::new())).await.unwrap();
    let now = t.asha().call(Start {}).await.unwrap().boards.remove(0).board;
    assert_eq!((&*now.name, now.points, &now.place), ("New", true, &b.board.place));
    refused(save(|b| b.prefix = "BB".into()).await, "tacktick.invalid");
    refused(save(|b| b.mode = "todo".into()).await, "tacktick.invalid");
    refused(save(|b| b.color = "red".into()).await, "tacktick.invalid");
    refused(save(|b| b.place = "zz!".into()).await, "tacktick.invalid");
    refused(save(|b| b.created_at = 5).await, "tacktick.server_only");
    refused(save(|b| b.id = Id::new()).await, "tacktick.not_found");
}

#[tokio::test]
async fn an_archived_board_stays_as_it_is() {
    let t = T::start().await;
    let b = t.board("AA").await;
    t.board("BB").await;
    t.ticket("AA", "one").await;
    t.ticket("BB", "other").await;
    let archive = async |archived| t.asha().call(SaveBoard { board: BoardRow { archived, ..b.board.clone() } }).await.unwrap();
    archive(true).await;
    let row = b.statuses[0].clone();
    refused(t.asha().call(create("AA", "x")).await, "tacktick.board_archived");
    refused(t.asha().call(quick("x /aa")).await, "tacktick.board_archived");
    refused(t.asha().call(change("AA-1", status("done"))).await, "tacktick.board_archived");
    refused(t.asha().call(say("AA-1", "x")).await, "tacktick.board_archived");
    refused(t.asha().call(place("AA-1", None)).await, "tacktick.board_archived");
    refused(t.asha().call(DeleteTickets { tickets: vec!["AA-1".into()] }).await, "tacktick.board_archived");
    refused(t.asha().call(TicketToBoard { ticket: "AA-1".into(), board: "BB".into() }).await, "tacktick.board_archived");
    refused(t.asha().call(TicketToBoard { ticket: "BB-1".into(), board: "AA".into() }).await, "tacktick.board_archived");
    refused(t.asha().call(part(Part::Status { row: StatusRow { name: "x".into(), ..row.clone() } })).await, "tacktick.board_archived");
    refused(t.asha().call(delete_part(&b, "status", "Backlog", None)).await, "tacktick.board_archived");
    // It can be read, but is not in the lists of everything.
    assert_eq!(t.get("AA-1").await.info.ticket.title, "one");
    assert_eq!(titles(&t.asha().call(list(Some("AA"))).await.unwrap()), ["one"]);
    assert_eq!(titles(&t.asha().call(list(None)).await.unwrap()), ["other"]);
    t.asha().call(WatchTicket { ticket: "AA-1".into(), on: false }).await.unwrap();
    archive(false).await;
    t.asha().call(change("AA-1", status("done"))).await.unwrap();
}

#[tokio::test]
async fn parts_are_saved_and_deleted() {
    let t = T::start().await;
    let b = t.board("AA").await;
    let id = b.board.id;
    let (label, field, option) = (Id::new(), Id::new(), Id::new());
    let color = "#112233".to_string();
    for p in [
        Part::Label { row: LabelRow { board_id: id, id: label, name: " home ".into(), color: color.clone() } },
        Part::Field { row: FieldRow { board_id: id, id: field, name: "Where".into(), kind: "choice".into(), place: String::new() } },
        Part::Option { row: FieldOptionRow { board_id: id, id: option, field_id: field, name: "Here".into(), color: color.clone(), place: String::new() } },
        Part::Type { row: TicketTypeRow { name: "Chore".into(), ..b.types[0].clone() } },
        Part::Status { row: StatusRow { board_id: id, id: Id::new(), name: "Later".into(), color: color.clone(), kind: "backlog".into(), place: String::new() } },
    ] {
        t.asha().call(part(p)).await.unwrap();
    }
    let v = Values { ticket_type: Some("chore".into()), add_labels: vec!["HOME".into()], fields: vec![NamedValue { field: "where".into(), value: FieldValue::Choice { option } }], ..status("later") };
    let info = t.with("AA", "x", v).await;
    assert_eq!((info.labels, info.fields.len(), &*info.status, &*info.kind), (vec![label], 1, "Later", "backlog"));

    let row = |f: fn(&mut FieldRow)| {
        let mut r = FieldRow { board_id: id, id: field, name: "Where".into(), kind: "choice".into(), place: "a0".into() };
        f(&mut r);
        part(Part::Field { row: r })
    };
    refused(t.asha().call(row(|f| f.kind = "text".into())).await, "tacktick.invalid");
    refused(t.asha().call(row(|f| (f.id, f.kind) = (Id::new(), "thing".into()))).await, "tacktick.invalid");
    refused(t.asha().call(row(|f| f.board_id = Id::new())).await, "tacktick.not_found");
    refused(t.asha().call(part(Part::Status { row: StatusRow { kind: "open".into(), ..b.statuses[0].clone() } })).await, "tacktick.invalid");
    let text = Id::new();
    t.asha().call(row(|f| (f.id, f.kind, f.name) = (Id::derived("t", "text"), "text".into(), "Text".into()))).await.unwrap();
    let on_text = FieldOptionRow { board_id: id, id: text, field_id: Id::derived("t", "text"), name: "x".into(), color, place: String::new() };
    refused(t.asha().call(part(Part::Option { row: on_text })).await, "tacktick.invalid");

    // What is deleted leaves the tickets.
    t.asha().call(delete_part(&b, "option", "here", None)).await.unwrap();
    assert_eq!(t.get("AA-1").await.info.fields, []);
    t.asha().call(change("AA-1", Values { fields: vec![], ..Default::default() })).await.unwrap();
    t.asha().call(delete_part(&b, "label", &label.to_string(), None)).await.unwrap();
    t.asha().call(delete_part(&b, "type", "Chore", None)).await.unwrap();
    t.asha().call(delete_part(&b, "field", "Where", None)).await.unwrap();
    let info = t.get("AA-1").await.info;
    assert_eq!((info.labels, info.ticket.type_id), (vec![], None));
    assert_eq!((t.count("ticket_label").await, t.count("field_option").await), (0, 0));

    let e = refused(t.asha().call(delete_part(&b, "status", "Nothing", None)).await, "tacktick.no_such_value");
    assert_eq!(e.data.unwrap()["possible"], serde_json::json!(["Backlog", "Todo", "In progress", "Done", "Cancelled", "Later"]));
    refused(t.asha().call(delete_part(&b, "status", "Later", None)).await, "tacktick.status_in_use");
    refused(t.asha().call(delete_part(&b, "status", "Later", Some("later"))).await, "tacktick.invalid");
    refused(t.asha().call(delete_part(&b, "label", "x", Some("y"))).await, "tacktick.invalid");
    refused(t.asha().call(delete_part(&b, "thing", "x", None)).await, "tacktick.invalid");
    t.asha().call(delete_part(&b, "status", "Later", Some("Done"))).await.unwrap();
    assert!(t.get("AA-1").await.info.ticket.closed_at.is_some());
    for s in ["Backlog", "Todo", "In progress", "Cancelled"] {
        t.asha().call(delete_part(&b, "status", s, None)).await.unwrap();
    }
    t.asha().call(DeleteTickets { tickets: vec!["AA-1".into()] }).await.unwrap();
    refused(t.asha().call(delete_part(&b, "status", "Done", None)).await, "tacktick.invalid");
}

/// Closing the repeating ones makes new ones, which must not get the status that goes.
#[tokio::test]
async fn a_status_goes_and_its_tickets_are_done() {
    let t = T::start().await;
    let b = t.board("AA").await;
    t.asha().call(quick("water 2030-01-01 every day /aa")).await.unwrap();
    t.asha().call(delete_part(&b, "status", "Todo", Some("Done"))).await.unwrap();
    assert_eq!((t.get("AA-1").await.info.status, t.get("AA-2").await.info.status, t.count("ticket").await), ("Done".into(), "Backlog".into(), 2));
}

/// If a status means something else, its tickets are closed or open again.
#[tokio::test]
async fn the_meaning_of_a_status_changes() {
    let t = T::start().await;
    let b = t.board("AA").await;
    t.ticket("AA", "x").await;
    let save = async |kind: &str| t.asha().call(part(Part::Status { row: StatusRow { kind: kind.into(), ..b.statuses[1].clone() } })).await.unwrap();
    save("done").await;
    assert!(t.get("AA-1").await.info.ticket.closed_at.is_some());
    save("doing").await;
    assert!(t.get("AA-1").await.info.ticket.closed_at.is_none());
}

#[tokio::test]
async fn a_board_is_deleted_in_steps() {
    let t = T::start().await;
    let b = t.board("AA").await;
    t.board("BB").await;
    for n in 0..450 { t.ticket("AA", &format!("t{n}")).await; }
    t.ticket("BB", "stays").await;
    t.asha().call(LinkTickets { ticket: "BB-1".into(), kind: "blocks".into(), other: "AA-1".into(), remove: false }).await.unwrap();
    t.asha().call(SavePreference { preference: PreferenceRow { default_board: Some(b.board.id), ..preference("asha") } }).await.unwrap();
    refused(t.asha().api_key().call(DeleteBoard { id: b.board.id }).await, "interactive_only");
    t.asha().call(DeleteBoard { id: b.board.id }).await.unwrap();
    // Before the job has run, nothing of it is shown any more.
    assert_eq!((t.count("ticket").await, t.count("status").await), (451, 5));
    refused(t.asha().call(GetTicket { ticket: "AA-1".into() }).await, "tacktick.not_found");
    let id = t.rows("SELECT id FROM tacktick__ticket WHERE title = 't5'").await.remove(0);
    refused(t.asha().call(GetTicket { ticket: id.clone() }).await, "tacktick.not_found");
    refused(t.asha().call(change(&id, Values::default())).await, "tacktick.not_found");
    assert_eq!(titles(&t.asha().call(list(None)).await.unwrap()), ["stays"]);
    let start = t.asha().call(Start {}).await.unwrap();
    assert_eq!((start.boards.len(), start.counts[4].count, start.preference.unwrap().default_board), (1, 1, None));
    assert!(t.get("BB-1").await.links.is_empty());
    assert!(t.work().await.contains(&"tacktick.clear".to_string()));
    assert_eq!((t.count("ticket").await, t.count("ticket_link").await, t.count("counter").await, t.count("ticket_watcher").await), (1, 0, 1, 1));
    assert_eq!(t.count("activity").await, 1, "that of the other board");
    refused(t.asha().call(DeleteBoard { id: b.board.id }).await, "tacktick.not_found");
}

/// The server stops in between, wherever that is. After the next start, everything goes.
#[tokio::test]
async fn the_job_is_interrupted() {
    let t = T::start().await;
    let b = t.board("AA").await;
    t.board("BB").await;
    t.ticket("BB", "stays").await;
    t.ticket("AA", "x").await;
    t.sql(&format!("WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 900) INSERT INTO tacktick__ticket(id, board_id, number, title, description, status_id, repeats_from, place, archived, created_by, created_at, edited_at) SELECT printf('%026d', i), '{}', i + 1, 'x', '', '{}', 'due', 'a0', 0, '{}', 1, 1 FROM n", b.board.id, b.statuses[1].id, user("asha"))).await;
    t.asha().call(DeleteBoard { id: b.board.id }).await.unwrap();
    let (mut stops, mut seen) = (0, std::collections::BTreeSet::new());
    loop {
        {
            let mut work = std::pin::pin!(t.k.run_jobs());
            let mut left = 12;
            let done = std::future::poll_fn(|cx| {
                left -= 1;
                if left == 0 { std::task::Poll::Ready(false) } else { work.as_mut().poll(cx).map(|_| true) }
            });
            if done.await { break }
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
        seen.insert(t.count("ticket").await);
        t.sql("UPDATE _kernel_job SET state = 0 WHERE state = 1").await;
        stops += 1;
        assert!(stops < 200);
    }
    t.work().await;
    assert!(seen.iter().any(|n| (2..902).contains(n)), "it was never in the middle: {seen:?}");
    assert_eq!((t.count("ticket").await, t.count("counter").await, t.get("BB-1").await.info.ticket.title), (1, 1, "stays".into()));
}

/// A job that is run again, or for a board that exists, does no harm.
#[tokio::test]
async fn the_job_runs_twice() {
    let t = T::start().await;
    let (a, b) = (t.board("AA").await, t.board("BB").await);
    for board in ["AA", "BB"] { t.ticket(board, "x").await; }
    t.asha().call(DeleteBoard { id: a.board.id }).await.unwrap();
    t.work().await;
    assert_eq!(t.rows("SELECT payload FROM _kernel_job WHERE name = 'tacktick.clear'").await.len(), 1);
    t.sql(&format!("UPDATE _kernel_job SET state = 0, payload = '{{\"board\":\"{}\"}}' WHERE name = 'tacktick.clear'", b.board.id)).await;
    t.work().await;
    t.sql("UPDATE _kernel_job SET state = 0 WHERE name = 'tacktick.clear'").await;
    t.work().await;
    assert_eq!((t.count("ticket").await, t.get("BB-1").await.info.board), (1, "BB".into()));
}
