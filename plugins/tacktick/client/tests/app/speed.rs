//! With 20,000 tickets on the device.
use crate::common::*;
use serde_json::{Value as Json, json};
use std::time::{Duration, Instant};
use tacktick_api::*;
use twodb_contract::{Request, prelude::*};

/// More are allowed in tests, where others run at the same time. The machines of GitHub are several times slower.
fn most() -> Duration {
    Duration::from_millis(if std::env::var_os("CI").is_some() { 400 } else { 100 })
}

#[tokio::test(flavor = "multi_thread")]
async fn twenty_thousand_tickets() {
    let s = start().await;
    let home = s.space("Home").await;
    let mut boards = vec![];
    for prefix in ["AA", "BB", "CC", "DD"] { boards.push(s.board(home, prefix).await); }
    let label = LabelRow { board_id: boards[0].board.id, id: Id::new(), name: "big".into(), color: "#112233".into() };
    s.web(&s.asha, &[home], SavePart { part: Part::Label { row: label.clone() } }).await.unwrap();
    let mut sql = String::new();
    let today = chrono::Utc::now().date_naive();
    let (now, by) = (now(), s.asha.id);
    let id = |kind: &str, n: usize| Id::<()>::derived(kind, &n.to_string()).to_string();
    for n in 0..20_000usize {
        let b = &boards[n % 4];
        let status = &b.statuses[n / 4 % 5];
        let closed = if ["done", "cancelled"].contains(&&*status.kind) { (now - n as i64).to_string() } else { "NULL".into() };
        let due = if n % 3 == 0 { format!("'{}'", today + chrono::Duration::days(n as i64 % 90 - 45)) } else { "NULL".into() };
        let parent = if n % 10 == 9 { format!("'{}'", id("t", n - 4)) } else { "NULL".into() };
        let t = id("t", n);
        sql += &format!(
            "INSERT INTO tacktick__ticket(id, board_id, number, title, description, status_id, parent_id, assignee_id, priority, due_on, repeats_from, place, archived, closed_at, created_by, created_at, edited_at) \
             VALUES('{t}', '{}', {}, 'Ticket {n} about {}', 'Some words {n}', '{}', {parent}, '{by}', 'high', {due}, 'due', 'a{n:05}V', 0, {closed}, '{by}', {now} - {n}, {now} - {n});",
            b.board.id, n / 4 + 1, ["rent", "plants", "water"][n % 3], status.id,
        );
        sql += &format!("INSERT INTO tacktick__comment(ticket_id, id, author_id, automatic, text, created_at) VALUES('{t}', '{}', '{by}', 0, 'Comment {n}', {now});", id("c", n));
        if n % 4 == 0 { sql += &format!("INSERT INTO tacktick__ticket_label(ticket_id, label_id) VALUES('{t}', '{}');", label.id) }
        if n % 5 == 0 { sql += &format!("INSERT INTO tacktick__checklist_item(ticket_id, id, text, done, place) VALUES('{t}', '{}', 'x', 0, 'a0');", id("i", n)) }
        if n % 7 == 0 && n > 0 { sql += &format!("INSERT INTO tacktick__ticket_link(ticket_id, other_id, kind) VALUES('{t}', '{}', 'blocks');", id("t", n - 1)) }
    }
    s.sql(sql).await;
    let began = Instant::now();
    let d = Device::new(&s, &s.asha).await;
    println!("the first sync takes {:?}", began.elapsed());
    assert_eq!(d.rows::<TicketRow>().len(), 20_000);

    let slow = std::cell::RefCell::new(vec![]);
    let ask = async |what: &str, method: &str, params: Json| {
        let mut times = vec![];
        for _ in 0..7 {
            let began = Instant::now();
            d.call_json_in(method, params.clone(), &[home]).await.unwrap_or_else(|e| panic!("{what}: {e} {:?}", e.detail));
            times.push(began.elapsed());
        }
        times.sort();
        println!("{what}: {:?}, first or slowest {:?}", times[3], times[6]);
        if times[3] > most() { slow.borrow_mut().push(what.to_string()) }
    };
    let filter = |f: Filter| json!(ListTickets { filter: f, count: 200, ..list(Some("AA")) });
    let day = today.to_string();
    ask("start with all counts", Start::NAME, json!({})).await;
    ask("a board", ListTickets::NAME, filter(Filter::default())).await;
    ask("one column of a board", ListTickets::NAME, filter(Filter { status: vec!["Todo".into()], ..Default::default() })).await;
    ask("a label", ListTickets::NAME, filter(Filter { labels: vec!["big".into()], ..Default::default() })).await;
    ask("search", ListTickets::NAME, json!(ListTickets { filter: Filter { text: Some("rent".into()), ..Default::default() }, count: 50, ..list(None) })).await;
    ask("search for one", ListTickets::NAME, json!(ListTickets { filter: Filter { text: Some("comment 17777".into()), ..Default::default() }, count: 50, ..list(None) })).await;
    for name in ["today", "week", "open", "mine", "closed"] {
        ask(name, SmartList::NAME, json!(SmartList { list: name.into(), today: day.clone(), after: None, count: 200 })).await;
    }
    ask("a ticket", GetTicket::NAME, json!(GetTicket { ticket: "AA-77".into() })).await;
    ask("a month", TicketsBetween::NAME, json!(TicketsBetween { board: None, first: day.clone(), last: (today + chrono::Duration::days(3)).to_string() })).await;
    ask("a new ticket", CreateTicket::NAME, json!(create("AA", "new"))).await;
    ask("to another column", PlaceTicket::NAME, json!(PlaceTicket { ticket: "AA-77".into(), status: Some("Done".into()), behind: None })).await;
    assert!(slow.borrow().is_empty(), "{slow:?} take more than {:?}", most());
    let began = Instant::now();
    d.reminders(now, 50, tacktick_client::Tz::UTC).unwrap();
    println!("reminders: {:?}", began.elapsed());
    assert!(began.elapsed() < most() * 3);
}
