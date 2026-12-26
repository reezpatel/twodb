//! What works without a network, what does not, and what the user is told.
use crate::common::*;
use serde_json::{Value as Json, json};
use tacktick_api::*;
use twodb_contract::{Request, prelude::*};

fn json<M: Request>(m: M) -> (&'static str, Json) {
    (M::NAME, serde_json::to_value(m).unwrap())
}

#[tokio::test(flavor = "multi_thread")]
async fn a_day_without_a_network() {
    let s = start().await;
    let ben = s.member("Ben Cho").await;
    let home = s.space("Home").await;
    s.board(home, "AA").await;
    let d = Device::new(&s, &s.asha).await;
    s.net.set(Mode::Off);
    d.workspace().select_spaces(&[home]).unwrap();

    let new = d.create_ticket(create("AA", "Pay rent")).await.unwrap();
    assert_eq!((new.name, &*new.status, new.ticket.number), (None, "Todo", None), "the server gives numbers");
    let id = new.ticket.id.to_string();
    let quick = d.quick_add(QuickAdd { today: "2030-01-01".into(), ..quick("Water plants every day !high @ben /aa") }).await.unwrap();
    assert_eq!((quick.ticket.assignee_id, quick.ticket.priority.as_deref(), quick.ticket.due_on.as_deref()), (Some(ben.id), Some("high"), Some("2030-01-01")), "{quick:?}");
    d.comment(Comment { ticket: id.clone(), id: None, text: "By bank transfer".into(), new_id: None }).await.unwrap();
    d.change_tickets(change(&id, status("Done"))).await.unwrap();
    let done = d.change_tickets(change(&quick.ticket.id.to_string(), status("Done"))).await.unwrap();
    assert_eq!(done.len(), 1);
    // Closed at once, though the time comes from the server.
    let closed = d.smart_list(SmartList { list: "closed".into(), today: "2030-01-01".into(), after: None, count: 0 }).await.unwrap().tickets;
    assert_eq!(closed.iter().map(|t| &*t.ticket.title).collect::<Vec<_>>(), ["Water plants", "Pay rent"]);
    assert!(closed.iter().all(|t| t.ticket.closed_at == Some(t.ticket.edited_at)), "{closed:?}");
    let found = |text: &str| ListTickets { filter: Filter { text: Some(text.into()), ..Default::default() }, ..list(None) };
    for (text, title) in [("rent", "Pay rent"), ("bank", "Pay rent"), ("plan*", "Water plants")] {
        let page = d.list_tickets(found(text)).await.unwrap();
        assert_eq!(page.tickets.iter().map(|t| &*t.ticket.title).collect::<Vec<_>>(), [title], "{text}");
    }
    // The one that was edited last is at the top, but its place in the list is no change of it.
    let edited = async || d.list_tickets(ListTickets { sort: "edited".into(), ..list(None) }).await.unwrap().tickets[0].ticket.clone();
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    d.change_tickets(change(&id, Values { priority: Some("low".into()), ..Default::default() })).await.unwrap();
    let last = edited().await;
    assert_eq!(last.id, new.ticket.id);
    d.place_ticket(PlaceTicket { ticket: id.clone(), status: None, behind: Some(quick.ticket.id.to_string()) }).await.unwrap();
    assert_eq!(edited().await.edited_at, last.edited_at);
    let board = d.create_board(CreateBoard { name: "Garden".into(), prefix: "gg".into(), mode: "todo".into() }).await.unwrap();
    assert_eq!((&*board.board.prefix, board.space, board.statuses.len()), ("GG", home, 2));
    d.create_ticket(create("GG", "Dig")).await.unwrap();
    let run = habit(s.asha.id, "Run");
    d.save_habit(SaveHabit { habit: run.clone() }).await.unwrap();
    for day in ["2026-06-09", "2026-06-10"] { d.check_habit(CheckHabit { id: run.id, day: day.into(), undo: false }).await.unwrap(); }
    assert_eq!(d.list_habits(ListHabits { today: "2026-06-10".into(), days: 7 }).await.unwrap()[0].streak, 2);
    d.save_preference(SavePreference { preference: PreferenceRow { morning: Some("08:00".into()), ..preference(s.asha.id) } }).await.unwrap();
    let start = d.start(Start {}).await.unwrap();
    assert_eq!((start.boards.len(), start.preference.unwrap().morning.as_deref()), (2, Some("08:00")));
    let members = d.call_json("kernel.members", Json::Null).await.unwrap();
    assert_eq!(members.as_array().unwrap().iter().map(|m| m["name"].as_str().unwrap()).collect::<Vec<_>>(), ["Asha Rao", "Ben Cho"]);
    assert!(d.workspace().state().unsent);

    // What the server adds.
    s.net.set(Mode::Works);
    assert_eq!(d.workspace().call_json("kernel.members", json!({})).await.unwrap(), members);
    for _ in 0..2 {
        d.sync().await;
        s.work().await;
    }
    d.sync().await;
    assert_eq!(d.refused().unwrap(), []);
    let get = |ticket: &str| d.get_ticket(GetTicket { ticket: ticket.into() });
    let rent = get(&id).await.unwrap();
    assert!(rent.info.ticket.closed_at.is_some());
    assert!(rent.info.name.is_some() && rent.activity.len() == 2 && rent.watchers == [s.asha.id], "{rent:?}");
    let next = d.rows::<TicketRow>().into_iter().filter(|t| t.title == "Water plants" && t.closed_at.is_none()).collect::<Vec<_>>();
    assert_eq!(next.len(), 1);
    assert_eq!(next[0].due_on.as_deref(), Some("2030-01-02"));
    let theirs = s.web(&ben, &[home], ListNotices { unseen_only: true, after: None, count: 0 }).await.unwrap();
    assert!(theirs.notices.iter().any(|n| n.kind == "assigned"), "{theirs:?}");
}

/// For everything here, both say the same: the code, the message and the values that would be possible.
#[tokio::test(flavor = "multi_thread")]
async fn what_the_server_would_refuse_is_refused_at_once() {
    let s = start().await;
    let ben = s.member("Ben Cho").await;
    let home = s.space("Home").await;
    let a = s.board(home, "AA").await;
    let b = s.board(home, "BB").await;
    let old = s.board(home, "OLD").await;
    let spaces = [home];
    let web = |t: CreateTicket| s.web(&s.asha, &spaces, t);
    let one = web(create("AA", "one")).await.unwrap().ticket.id;
    let two = web(create("AA", "two")).await.unwrap().ticket.id;
    web(CreateTicket { values: Values { parent: Some("AA-1".into()), ..Default::default() }, ..create("AA", "below") }).await.unwrap();
    web(create("BB", "other")).await.unwrap();
    let on_old = web(create("OLD", "x")).await.unwrap().ticket.id;
    s.web(&s.asha, &[home], LinkTickets { ticket: "AA-1".into(), kind: "blocks".into(), other: "AA-2".into(), remove: false }).await.unwrap();
    s.web(&ben, &[home], Comment { ticket: "AA-1".into(), id: None, text: "by Ben".into(), new_id: None }).await.unwrap();
    let theirs = habit(ben.id, "Ben runs");
    s.web(&ben, &[home], SaveHabit { habit: theirs.clone() }).await.unwrap();
    s.web(&s.asha, &[home], SaveBoard { board: BoardRow { archived: true, ..old.board.clone() } }).await.unwrap();
    let d = Device::new(&s, &s.asha).await;
    let bens = d.rows::<CommentRow>()[0].id;
    s.net.set(Mode::Off);

    let set = |v: Values| json(change("AA-2", v));
    let v = Values::default;
    let part = |part: Part| json(SavePart { part });
    let status_row = a.statuses[0].clone();
    let used = a.statuses[1].id.to_string();
    let link = |ticket: &str, kind: &str, other: &str| json(LinkTickets { ticket: ticket.into(), kind: kind.into(), other: other.into(), remove: false });
    let url = |url: &str| json(SaveUrl { url: TicketUrlRow { ticket_id: one, id: Id::new(), url: url.into(), title: String::new() }, remove: false });
    let cases = [
        json(create("QQ", "x")),
        json(create("AA", "  ")),
        json(create("OLD", "x")),
        json(create("AA", &"x".repeat(501))),
        json(quick("")),
        set(status("nothing")),
        set(Values { priority: Some("highest".into()), ..v() }),
        set(Values { due_on: Some("2026-02-30".into()), ..v() }),
        set(Values { due_time: Some("25:00".into()), ..v() }),
        set(Values { repeats: Some("always".into()), ..v() }),
        set(Values { parent: Some("AA-3".into()), ..v() }),
        set(Values { parent: Some("BB-1".into()), ..v() }),
        json(change("AA-1", Values { parent: Some("AA-2".into()), ..v() })),
        set(Values { assignee: Some("nobody".into()), ..v() }),
        set(Values { add_labels: vec!["x".into(), "y\nz".into()], ..v() }),
        set(Values { clear: vec!["title".into()], ..v() }),
        set(Values { points: Some(-1.0), ..v() }),
        json(change("AA-99", status("Done"))),
        json(change(&on_old.to_string(), status("Done"))),
        json(DeleteTickets { tickets: vec!["OLD-1".into()] }),
        link("AA-2", "blocks", "AA-1"),
        link("AA-1", "blocks", "AA-1"),
        link("AA-1", "likes", "AA-2"),
        json(Comment { ticket: "AA-1".into(), id: None, text: " ".into(), new_id: None }),
        json(Comment { ticket: "AA-1".into(), id: Some(bens), text: "changed".into(), new_id: None }),
        json(DeleteComment { ticket: "AA-1".into(), id: bens }),
        url("javascript:alert(1)"),
        json(CreateBoard { name: "A".into(), prefix: "aa".into(), mode: "task".into() }),
        json(CreateBoard { name: "A".into(), prefix: "a b".into(), mode: "task".into() }),
        json(CreateBoard { name: "A".into(), prefix: "CC".into(), mode: "list".into() }),
        json(SaveBoard { board: BoardRow { prefix: "XX".into(), ..a.board.clone() } }),
        json(SaveBoard { board: BoardRow { color: "red".into(), ..b.board.clone() } }),
        part(Part::Status { row: StatusRow { kind: "later".into(), ..status_row.clone() } }),
        part(Part::Status { row: StatusRow { name: String::new(), ..status_row } }),
        json(DeletePart { board: a.board.id, kind: "status".into(), id: used, instead: None }),
        json(SaveHabit { habit: HabitRow { target: 0, ..habit(s.asha.id, "x") } }),
        json(SaveHabit { habit: HabitRow { schedule: Json_(Schedule::Weekdays { days: vec![9] }), ..habit(s.asha.id, "x") } }),
        json(SaveHabit { habit: theirs.clone() }),
        json(CheckHabit { id: theirs.id, day: "2026-06-10".into(), undo: false }),
        json(SavePreference { preference: PreferenceRow { time_zone: "Mars/Base".into(), ..preference(s.asha.id) } }),
        json(SavePreference { preference: PreferenceRow { morning: Some("8".into()), ..preference(s.asha.id) } }),
        ("tacktick.ticket.create", json!({ "board": 7 })),
    ];
    for (method, params) in cases {
        let here = d.call_json_in(method, params.clone(), &[home]).await;
        let there = s.web_json(&s.asha, &[home], method, params.clone()).await;
        let (Err(here), Err(there)) = (&here, &there) else { panic!("{method} {params}\nserver {there:?}\ndevice {here:?}") };
        let show = |e: &Error| (e.code.to_string(), e.message.to_string(), e.data.clone());
        assert_eq!(show(here), show(there), "{method} {params}");
    }
    assert!(!d.workspace().state().unsent, "nothing of it is left");
    let e = d.call_json_in("tacktick.ticket.create", json!(create("AA", "x")), &[home, Id::new()]).await;
    assert!(e.is_ok(), "the board says where it goes");
    refused(d.call_json_in("tacktick.board.create", json!(CreateBoard { name: "A".into(), prefix: "CC".into(), mode: "task".into() }), &[home, Id::new()]).await, "scope.single_space_only");
    refused(d.call_json_in("tacktick.board.create", json!(CreateBoard { name: "A".into(), prefix: "CC".into(), mode: "task".into() }), &[]).await, "scope.space_required");
    let _ = two;
}

#[tokio::test(flavor = "multi_thread")]
async fn only_with_a_network() {
    let s = start().await;
    let home = s.space("Home").await;
    let a = s.board(home, "AA").await;
    s.board(home, "BB").await;
    for title in ["one", "two"] { s.web(&s.asha, &[home], create("AA", title)).await.unwrap(); }
    let d = Device::new(&s, &s.asha).await;
    let [todo, doing] = [1, 2].map(|n: usize| a.statuses[n].id);
    let file = TicketFileRow { ticket_id: d.rows::<TicketRow>()[0].id, id: Id::new(), name: "a.png".into(), kind: "image/png".into(), size: 3, file: None, added_by: s.asha.id, added_at: 0 };
    let instead = DeletePart { board: a.board.id, kind: "status".into(), id: todo.to_string(), instead: Some(doing.to_string()) };
    let plain = |id: Id<StatusRow>| DeletePart { board: a.board.id, kind: "status".into(), id: id.to_string(), instead: None };
    let offline = "server.unreachable";
    s.net.set(Mode::Off);
    refused(d.ticket_to_board(TicketToBoard { ticket: "AA-1".into(), board: "BB".into() }).await, offline);
    refused(d.delete_part(instead.clone()).await, offline);
    refused(d.attach(Attach { file: file.clone(), remove: false }).await, offline);
    refused(d.call_json("engage.start", json!({})).await, offline);
    // Something that was not sent yet is on the board.
    d.change_tickets(change("AA-1", status("In progress"))).await.unwrap();
    d.change_tickets(change("AA-2", status("In progress"))).await.unwrap();
    let archived = SaveBoard { board: BoardRow { archived: true, ..a.board.clone() } };
    refused(d.save_board(archived.clone()).await, offline);
    refused(d.delete_board(DeleteBoard { id: a.board.id }).await, offline);
    refused(d.delete_part(plain(todo)).await, offline);
    assert_eq!(d.start(Start {}).await.unwrap().boards.iter().filter(|b| b.board.id == a.board.id && !b.board.archived && b.statuses.len() == 5).count(), 1);
    // The other board has nothing of that kind.
    let b = d.rows::<BoardRow>().into_iter().find(|b| b.prefix == "BB").unwrap();
    d.save_board(SaveBoard { board: BoardRow { archived: true, ..b } }).await.unwrap();

    s.net.set(Mode::Works);
    d.delete_part(plain(todo)).await.unwrap();
    d.delete_part(DeletePart { id: doing.to_string(), instead: Some(a.statuses[3].id.to_string()), ..instead }).await.unwrap();
    assert!(d.rows::<TicketRow>().iter().all(|t| t.status_id == a.statuses[3].id), "what the server did is here at once");
    d.attach(Attach { file: file.clone(), remove: false }).await.unwrap();
    assert_eq!(d.rows::<TicketFileRow>().len(), 1);
    // A name and removing work here.
    s.net.set(Mode::Off);
    d.attach(Attach { file: TicketFileRow { name: "b.png".into(), ..d.rows::<TicketFileRow>()[0].clone() }, remove: false }).await.unwrap();
    assert_eq!(d.rows::<TicketFileRow>()[0].name, "b.png");
    d.attach(Attach { file, remove: true }).await.unwrap();
    assert!(d.rows::<TicketFileRow>().is_empty());
    s.net.set(Mode::Works);
    d.save_board(archived).await.unwrap();
    d.sync().await;
    assert_eq!((d.refused().unwrap(), d.start(Start {}).await.unwrap().boards.iter().filter(|b| b.board.archived).count()), (vec![], 2));
}

/// The number changes when a ticket goes to another board. The old one is known for as long as its activity is here.
#[tokio::test(flavor = "multi_thread")]
async fn older_names_and_older_activity() {
    let s = start().await;
    let home = s.space("Home").await;
    s.board(home, "AA").await;
    s.board(home, "BB").await;
    let t = s.web(&s.asha, &[home], create("AA", "one")).await.unwrap().ticket;
    let d = Device::new(&s, &s.asha).await;
    d.create_ticket(CreateTicket { ..create("AA", "not sent yet") }).await.unwrap();
    let moved = d.ticket_to_board(TicketToBoard { ticket: "AA-1".into(), board: "BB".into() }).await.unwrap();
    assert_eq!((moved.name.as_deref(), d.workspace().state().unsent), (Some("BB-1"), false), "the server had to know everything first");
    let get = |ticket: &str| d.get_ticket(GetTicket { ticket: ticket.into() });
    s.net.set(Mode::Off);
    for name in ["BB-1", "aa-1"] { assert_eq!(get(name).await.unwrap().info.ticket.id, t.id); }
    refused(get("AA-7").await, "tacktick.not_found");
    s.net.set(Mode::Works);
    // Half a year later.
    s.sql(format!("UPDATE tacktick__activity SET at = at - {0}; UPDATE tacktick__ticket SET created_at = created_at - {0}", 180 * DAY)).await;
    s.web(&s.asha, &[home], change("BB-1", status("Done"))).await.unwrap();
    let new = Device::new(&s, &s.asha).await;
    let get = |ticket: &str| new.get_ticket(GetTicket { ticket: ticket.into() });
    assert_eq!(get("AA-1").await.unwrap().info.ticket.id, t.id, "asked the server");
    let history = |d: &Device| { let t = d.t.clone(); async move { t.ticket_history(TicketHistory { ticket: "BB-1".into(), after: None, count: 0 }).await.unwrap() } };
    assert_eq!(history(&new).await.activity.len(), 3);
    s.net.set(Mode::Off);
    refused(get("AA-1").await, "tacktick.not_found");
    assert_eq!(history(&new).await.activity.iter().map(|a| &*a.action).collect::<Vec<_>>(), ["changed"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn refused_later_with_a_message() {
    let s = start().await;
    let home = s.space("Home").await;
    let a = s.board(home, "AA").await;
    s.web(&s.asha, &[home], create("AA", "Pay rent")).await.unwrap();
    let phone = Phone::new();
    let d = Device::on(&phone, &s, &s.asha).await;
    s.net.set(Mode::Off);
    d.change_tickets(change("AA-1", Values { description: Some("The new account".into()), ..Default::default() })).await.unwrap();
    d.create_ticket(CreateTicket { items: vec!["shovel".into()], values: Values { description: Some("Behind the house".into()), ..Default::default() }, ..create("AA", "Dig") }).await.unwrap();
    d.comment(Comment { ticket: "AA-1".into(), id: None, text: "By bank".into(), new_id: None }).await.unwrap();
    // Meanwhile somebody archives the board.
    s.web(&s.asha, &[home], SaveBoard { board: BoardRow { archived: true, ..a.board.clone() } }).await.unwrap();
    s.net.set(Mode::Works);
    d.sync().await;
    drop(d);
    let d = phone.reopen().await;
    let all = d.refused().unwrap();
    assert_eq!(d.workspace().state().refused as usize, all.len());
    let one = |what: &str, name: &str| all.iter().find(|r| r.what == what && r.name.as_deref() == Some(name)).unwrap_or_else(|| panic!("no {what} {name} in {all:#?}"));
    let text = |r: &tacktick_client::Refused, column: &str| r.row.as_ref().unwrap()[column].as_str().unwrap_or_else(|| panic!("no {column} in {r:#?}")).to_string();
    let rent = one("ticket", "AA-1 Pay rent");
    assert_eq!((&*rent.code, &*rent.message, rent.ticket.is_some()), ("tacktick.board_archived", "The board is archived, so nothing on it can be changed.", true));
    assert_eq!(text(rent, "description"), "The new account");
    let dig = one("ticket", "Dig");
    assert_eq!((dig.ticket, text(dig, "description")), (None, "Behind the house".into()), "it is gone, but can be copied");
    assert_eq!(text(one("comment", "AA-1 Pay rent"), "text"), "By bank");
    assert_eq!(text(one("checklist_item", "Dig"), "text"), "shovel");
    assert_eq!(d.get_ticket(GetTicket { ticket: "AA-1".into() }).await.unwrap().info.ticket.description, "", "undone");
    d.dismiss_refused(all[0].id).unwrap();
    assert_eq!(d.refused().unwrap(), all[1..]);
    d.dismiss_refused(all.last().unwrap().id).unwrap();
    assert_eq!(d.refused().unwrap(), []);
}

/// The server gets what was deleted first, so these wait until it has the edits before them.
#[tokio::test(flavor = "multi_thread")]
async fn deleting_after_an_edit_waits() {
    let s = start().await;
    let home = s.space("Home").await;
    let a = s.board(home, "AA").await;
    let field = FieldRow { board_id: a.board.id, id: Id::new(), name: "Place".into(), kind: "choice".into(), place: String::new() };
    s.web(&s.asha, &[home], SavePart { part: Part::Field { row: field.clone() } }).await.unwrap();
    let options = ["here", "there"].map(|name| FieldOptionRow { board_id: a.board.id, id: Id::new(), field_id: field.id, name: name.into(), color: "#112233".into(), place: String::new() });
    for row in options.clone() { s.web(&s.asha, &[home], SavePart { part: Part::Option { row } }).await.unwrap(); }
    let at = |n: usize| Values { fields: vec![NamedValue { field: "Place".into(), value: FieldValue::Choice { option: options[n].id } }], ..Default::default() };
    s.web(&s.asha, &[home], CreateTicket { values: at(0), ..create("AA", "one") }).await.unwrap();
    let archived = s.board(home, "OLD").await;
    s.web(&s.asha, &[home], create("OLD", "two")).await.unwrap();
    s.web(&s.asha, &[home], SaveBoard { board: BoardRow { archived: true, ..archived.board.clone() } }).await.unwrap();
    let d = Device::new(&s, &s.asha).await;
    let part = |kind: &str, id: String| DeletePart { board: a.board.id, kind: kind.into(), id, instead: None };
    let offline = "server.unreachable";

    // All statuses but a new one, which the server would not know yet.
    s.net.set(Mode::Off);
    let only = StatusRow { board_id: a.board.id, id: Id::new(), name: "Only".into(), color: "#112233".into(), kind: "todo".into(), place: String::new() };
    d.save_part(SavePart { part: Part::Status { row: only } }).await.unwrap();
    refused(d.delete_part(part("status", a.statuses[0].id.to_string())).await, offline);
    s.net.set(Mode::Works);
    d.delete_part(part("status", a.statuses[0].id.to_string())).await.unwrap();
    d.sync().await;

    // The option that a ticket had before.
    s.net.set(Mode::Off);
    d.change_tickets(change("AA-1", at(1))).await.unwrap();
    refused(d.delete_part(part("option", options[0].id.to_string())).await, offline);
    s.net.set(Mode::Works);
    d.delete_part(part("option", options[0].id.to_string())).await.unwrap();
    d.sync().await;
    assert_eq!(d.rows::<TicketFieldRow>()[0].value.0, Some(FieldValue::Choice { option: options[1].id }));

    // A ticket on a board that is still archived on the server.
    s.net.set(Mode::Off);
    d.save_board(SaveBoard { board: archived.board }).await.unwrap();
    refused(d.delete_tickets(DeleteTickets { tickets: vec!["OLD-1".into()] }).await, offline);
    s.net.set(Mode::Works);
    d.delete_tickets(DeleteTickets { tickets: vec!["OLD-1".into()] }).await.unwrap();
    d.sync().await;
    assert_eq!((d.refused().unwrap(), d.rows::<TicketRow>().len()), (vec![], 1));
}

/// The other way round: the server would take it off the ticket after the edit that puts something else in its place.
#[tokio::test(flavor = "multi_thread")]
async fn replacing_what_was_deleted_waits() {
    let s = start().await;
    let home = s.space("Home").await;
    let a = s.board(home, "AA").await;
    let b = s.board(home, "BB").await;
    let kind = |n: usize| Values { ticket_type: Some(a.types[n].name.clone()), ..Default::default() };
    let below = |parent: &str| Values { parent: Some(parent.into()), ..Default::default() };
    for title in ["one", "two"] { s.web(&s.asha, &[home], create("AA", title)).await.unwrap(); }
    s.web(&s.asha, &[home], CreateTicket { values: Values { ticket_type: kind(0).ticket_type, ..below("AA-1") }, ..create("AA", "below") }).await.unwrap();
    let default = |b: &BoardSetup| SavePreference { preference: PreferenceRow { default_board: Some(b.board.id), ..preference(s.asha.id) } };
    s.web(&s.asha, &[home], default(&b)).await.unwrap();
    let d = Device::new(&s, &s.asha).await;
    s.net.set(Mode::Off);
    d.delete_part(DeletePart { board: a.board.id, kind: "type".into(), id: a.types[0].id.to_string(), instead: None }).await.unwrap();
    d.delete_tickets(DeleteTickets { tickets: vec!["AA-1".into()] }).await.unwrap();
    d.delete_board(DeleteBoard { id: b.board.id }).await.unwrap();
    // They are off the ticket and the settings at once.
    let there = d.get_ticket(GetTicket { ticket: "AA-3".into() }).await.unwrap();
    assert_eq!((there.info.ticket.type_id, there.info.ticket.parent_id, there.parent, d.start(Start {}).await.unwrap().preference.unwrap().default_board), (None, None, None, None));
    let offline = "server.unreachable";
    refused(d.change_tickets(change("AA-3", kind(1))).await, offline);
    refused(d.change_tickets(change("AA-3", below("AA-2"))).await, offline);
    refused(d.save_preference(default(&a)).await, offline);
    d.change_tickets(change("AA-3", status("Done"))).await.unwrap();
    s.net.set(Mode::Works);
    d.change_tickets(change("AA-3", Values { ticket_type: kind(1).ticket_type, ..below("AA-2") })).await.unwrap();
    d.save_preference(default(&a)).await.unwrap();
    d.sync().await;
    let t = d.rows::<TicketRow>().into_iter().find(|t| t.number == Some(3)).unwrap();
    let two = d.rows::<TicketRow>().into_iter().find(|t| t.number == Some(2)).unwrap().id;
    assert_eq!((t.type_id, t.parent_id, d.rows::<PreferenceRow>()[0].default_board, d.refused().unwrap()), (Some(a.types[1].id), Some(two), Some(a.board.id), vec![]));
}

#[tokio::test(flavor = "multi_thread")]
async fn the_same_new_label_on_two_devices() {
    let s = start().await;
    let home = s.space("Home").await;
    s.board(home, "AA").await;
    let (a, b) = (Device::new(&s, &s.asha).await, Device::new(&s, &s.asha).await);
    s.net.set(Mode::Off);
    for (d, text) in [(&a, "one /aa #Garden"), (&b, "two /aa #garden")] { d.quick_add(quick(text)).await.unwrap(); }
    s.net.set(Mode::Works);
    for d in [&a, &b, &a] { d.sync().await }
    assert_eq!((a.rows::<LabelRow>().len(), a.rows::<TicketLabelRow>().len(), a.rows::<LabelRow>()), (1, 2, b.rows()));
    assert_eq!((a.refused().unwrap(), b.refused().unwrap()), (vec![], vec![]));
}
