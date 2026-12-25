use crate::*;
use std::time::Instant;

/// 20,000 tickets on four boards. The build for tests is slower than a real one. The fastest of 5 tries counts: other tests run at the
/// same time, and a query that reads too much is slow every time.
#[tokio::test]
async fn twenty_thousand_tickets() {
    let t = T::start().await;
    let mut boards = vec![];
    for p in ["AA", "BB", "CC", "DD"] { boards.push(t.board(p).await); }
    let today = twodb_today();
    for b in &boards {
        let (id, asha, s) = (b.board.id, user("asha"), &b.statuses);
        // A fifth is open, and some of those are due today.
        t.sql(&format!(
            "WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000)
             INSERT INTO tacktick__ticket(id, board_id, number, title, description, status_id, assignee_id, priority, due_on, repeats_from, place, archived, closed_at, created_by, created_at, edited_at)
             SELECT printf('%026d', i + {0}), '{id}', i, 'Ticket ' || i || ' about word' || (i % 97), 'Some longer text about thing' || (i % 31), CASE WHEN i % 5 = 0 THEN '{1}' ELSE '{2}' END,
               CASE WHEN i % 3 = 0 THEN '{asha}' END, CASE WHEN i % 4 = 0 THEN 'high' END, CASE WHEN i % 25 = 0 THEN '{today}' WHEN i % 7 = 0 THEN '2030-01-01' END, 'due', printf('d%04d', i), 0,
               CASE WHEN i % 5 = 0 THEN NULL ELSE i END, '{asha}', i, i FROM n;
             INSERT INTO tacktick__comment(ticket_id, id, author_id, automatic, text, created_at) SELECT id, id, '{asha}', 0, 'a comment about ' || number, 1 FROM tacktick__ticket WHERE board_id = '{id}';
             INSERT INTO tacktick__activity(id, ticket_id, automatic, action, changes, at) SELECT id, id, 0, 'created', '[]', 1 FROM tacktick__ticket WHERE board_id = '{id}';
             UPDATE tacktick__counter SET last = 5000 WHERE id = '{id}'",
            (b.board.prefix.as_bytes()[0] as usize) * 10_000, s[1].id, s[3].id
        ))
        .await;
    }
    assert_eq!(t.count("ticket").await, 20_000);
    t.asha().call(Start {}).await.unwrap();
    // The machines of GitHub are several times slower.
    let limit = Duration::from_millis(if std::env::var_os("CI").is_some() { 300 } else { 100 });
    let mut slow = vec![];
    macro_rules! time {
        ($name:literal, $call:expr) => {{
            let mut best = Duration::MAX;
            for n in 0..5usize {
                let request = $call(n);
                let began = Instant::now();
                t.asha().call(request).await.unwrap();
                best = best.min(began.elapsed());
            }
            eprintln!("{:>20} {:6.1} ms", $name, best.as_secs_f64() * 1000.0);
            if best > limit { slow.push(($name, best)) }
        }};
    }
    let smart = |list: &str| SmartList { list: list.into(), today: today.clone(), after: None, count: 100 };
    let open = || Filter { kinds: vec!["backlog".into(), "todo".into(), "doing".into()], ..Default::default() };
    time!("start", |_| Start {});
    time!("board", |_| ListTickets { filter: open(), count: 500, ..list(Some("AA")) });
    time!("board, everything", |_| ListTickets { count: 500, ..list(Some("AA")) });
    time!("all boards", |_| ListTickets { filter: open(), sort: "priority".into(), count: 100, ..list(None) });
    time!("today", |_| smart("today"));
    time!("open", |_| smart("open"));
    time!("mine", |_| smart("mine"));
    time!("closed", |_| smart("closed"));
    time!("search", |_| ListTickets { filter: Filter { text: Some("word13".into()), ..Default::default() }, count: 100, ..list(None) });
    time!("search everywhere", |_| ListTickets { filter: Filter { text: Some("about".into()), ..Default::default() }, count: 100, ..list(None) });
    time!("calendar", |_| TicketsBetween { board: None, first: today.clone(), last: today.clone() });
    time!("one ticket", |_| GetTicket { ticket: "CC-777".into() });
    time!("change", |n| change("CC-777", status(["in progress", "done"][n % 2])));
    time!("create", |_| create("CC", "x"));
    time!("move to the start", |n| place(["CC-777", "CC-778"][n % 2], None));
    assert!(slow.is_empty(), "{slow:?}");
}
fn twodb_today() -> String {
    (tacktick_core::day("1970-01-01").unwrap() + chrono::Days::new((now() / DAY) as u64)).to_string()
}
