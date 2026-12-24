use crate::*;

async fn some(t: &T) {
    t.board("AA").await;
    t.board("BB").await;
    let v = |due: Option<&str>, time: Option<&str>, priority: Option<&str>, size: Option<&str>| Values { due_on: due.map(Into::into), due_time: time.map(Into::into), priority: priority.map(Into::into), size: size.map(Into::into), ..Default::default() };
    for (board, title, values) in [
        ("AA", "late", v(Some("2026-06-01"), None, Some("low"), Some("xl"))),
        ("AA", "today at 5", v(Some(TODAY), Some("17:00"), Some("urgent"), None)),
        ("BB", "today", v(Some(TODAY), None, None, Some("xs"))),
        ("BB", "today at 8", v(Some(TODAY), Some("08:00"), Some("high"), None)),
        ("AA", "tomorrow", v(Some("2026-06-11"), None, None, None)),
        ("AA", "sunday", v(Some("2026-06-14"), None, Some("medium"), Some("s"))),
        ("AA", "at the end", v(Some("2026-06-30"), None, None, None)),
        ("BB", "no day", v(None, None, Some("urgent"), None)),
        ("BB", "next month", v(Some("2026-07-01"), None, None, None)),
    ] {
        t.with(board, title, values).await;
    }
}

#[tokio::test]
async fn smart_lists() {
    let t = T::start().await;
    some(&t).await;
    let smart = async |list: &str| {
        let p = t.asha().call(SmartList { list: list.into(), today: TODAY.into(), after: None, count: 0 }).await.unwrap();
        titles(&p).into_iter().map(String::from).collect::<Vec<_>>()
    };
    assert_eq!(smart("today").await, ["late", "today", "today at 8", "today at 5"]);
    assert_eq!(smart("tomorrow").await, ["tomorrow"]);
    assert_eq!(smart("week").await, ["today", "today at 8", "today at 5", "tomorrow", "sunday"]);
    assert_eq!(smart("month").await, ["late", "today", "today at 8", "today at 5", "tomorrow", "sunday", "at the end"]);
    let open = smart("open").await;
    assert_eq!((open.len(), &*open[8]), (9, "no day"));
    t.asha().call(SavePreference { preference: PreferenceRow { week_starts: "sunday".into(), ..preference("asha") } }).await.unwrap();
    assert_eq!(smart("week").await.last().unwrap(), "tomorrow");

    t.asha().call(ChangeTickets { tickets: vec!["AA-1".into(), "BB-1".into()], ..change("", Values { assignee: Some("Bob".into()), ..Default::default() }) }).await.unwrap_err();
    t.bob().call(Start {}).await.unwrap();
    t.asha().call(ChangeTickets { tickets: vec!["AA-1".into(), "BB-1".into()], ..change("", Values { assignee: Some("Bob".into()), ..Default::default() }) }).await.unwrap();
    assert_eq!(smart("mine").await, Vec::<String>::new());
    let mine = t.bob().call(SmartList { list: "mine".into(), today: TODAY.into(), after: None, count: 0 }).await.unwrap();
    assert_eq!(titles(&mine), ["late", "today"]);
    t.asha().call(change("BB-1", status("cancelled"))).await.unwrap();
    t.pass(1000).await;
    t.asha().call(change("AA-1", status("done"))).await.unwrap();
    assert_eq!((smart("closed").await, smart("today").await), (vec!["late".into(), "today".into()], vec!["today at 8".into(), "today at 5".into()]));
    t.asha().call(ChangeTickets { archived: Some(true), ..change("AA-2", Values::default()) }).await.unwrap();
    assert_eq!(smart("today").await, ["today at 8"]);
    refused(t.asha().call(SmartList { list: "other".into(), today: TODAY.into(), after: None, count: 0 }).await, "tacktick.invalid");
    refused(t.asha().call(SmartList { list: "today".into(), today: "today".into(), after: None, count: 0 }).await, "tacktick.invalid");
}

#[tokio::test]
async fn sorted_and_in_pages() {
    let t = T::start().await;
    some(&t).await;
    // Several with the same time and place.
    t.sql("UPDATE tacktick__ticket SET created_at = 5, edited_at = 7 WHERE title LIKE 'today%'; UPDATE tacktick__ticket SET place = 'a0' WHERE title IN ('late', 'tomorrow', 'today at 5')").await;
    let mut expected = std::collections::HashMap::new();
    for sort in ["place", "due", "priority", "size", "created", "edited"] {
        let l = |after, count| ListTickets { sort: sort.into(), after, count, ..list(None) };
        let all = t.asha().call(l(None, 0)).await.unwrap();
        assert_eq!((all.tickets.len(), &all.next), (9, &None), "{sort}");
        for count in [1, 2, 4] {
            let (mut after, mut seen) = (None, vec![]);
            loop {
                let p = t.asha().call(l(after, count)).await.unwrap();
                assert!(p.tickets.len() <= count as usize);
                seen.extend(p.tickets);
                after = p.next;
                if after.is_none() { break }
            }
            assert_eq!(seen, all.tickets, "{sort} {count}");
        }
        expected.insert(sort, titles(&all).into_iter().map(String::from).collect::<Vec<_>>());
        refused(t.asha().call(l(Some("nonsense".into()), 2)).await, "tacktick.invalid");
    }
    let first = |s: &str, n: usize| expected[s][..n].join(", ");
    assert_eq!(first("due", 3), "late, today, today at 8");
    assert_eq!(first("size", 3), "today, sunday, late");
    assert_eq!(first("priority", 5), "today at 5, no day, today at 8, sunday, late");
    assert_eq!(first("created", 2), "next month, no day");
    let by_board: Vec<_> = t.asha().call(list(None)).await.unwrap().tickets.iter().map(|i| i.board.clone()).collect();
    assert!(by_board.is_sorted() && by_board[0] == "AA");
    refused(t.asha().call(ListTickets { sort: "color".into(), ..list(None) }).await, "tacktick.invalid");
}

/// A page goes on where the last one ended, also if the last ticket of it is gone or was changed.
#[tokio::test]
async fn pages_while_things_change() {
    let t = T::start().await;
    some(&t).await;
    let l = |after| ListTickets { sort: "due".into(), after, count: 3, ..list(None) };
    let p = t.asha().call(l(None)).await.unwrap();
    t.asha().call(DeleteTickets { tickets: vec!["BB-2".into()] }).await.unwrap();
    assert_eq!(titles(&t.asha().call(l(p.next.clone())).await.unwrap()), ["today at 5", "tomorrow", "sunday"]);
}

#[tokio::test]
async fn filters() {
    let t = T::start().await;
    some(&t).await;
    let b = t.asha().call(Start {}).await.unwrap().boards;
    for x in &b {
        t.asha().call(SavePart { part: Part::Label { row: LabelRow { board_id: x.board.id, id: Id::new(), name: "Home".into(), color: "#112233".into() } } }).await.unwrap();
    }
    let v = |v: Values| v;
    t.asha().call(change("AA-1", v(Values { add_labels: vec!["home".into()], ticket_type: Some("bug".into()), assignee: Some("me".into()), ..status("in progress") }))).await.unwrap();
    t.asha().call(change("BB-1", v(Values { add_labels: vec!["home".into()], description: Some("Buy a Crème brûlée".into()), ..Default::default() }))).await.unwrap();
    t.asha().call(change("AA-2", v(Values { parent: Some("AA-1".into()), ..Default::default() }))).await.unwrap();
    t.asha().call(say("AA-5", "about the harbour in Lisbon")).await.unwrap();
    let find = async |f: Filter| {
        let p = t.asha().call(ListTickets { filter: f, ..list(None) }).await.unwrap();
        titles(&p).into_iter().map(String::from).collect::<Vec<_>>()
    };
    let s = |x: &[&str]| x.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    let d = Filter::default;
    assert_eq!(find(Filter { labels: s(&["HOME"]), ..d() }).await, ["late", "today"]);
    assert_eq!(find(Filter { status: s(&["In progress"]), ..d() }).await, ["late"]);
    assert_eq!(find(Filter { kinds: s(&["doing", "done"]), ..d() }).await, ["late"]);
    assert_eq!(find(Filter { kinds: s(&["done"]), ..d() }).await, Vec::<String>::new());
    assert_eq!(find(Filter { assignee: s(&["asha"]), ..d() }).await, ["late"]);
    assert_eq!(find(Filter { assignee: s(&["none", "me"]), ..d() }).await.len(), 9);
    assert_eq!(find(Filter { types: s(&["bug"]), ..d() }).await, ["late"]);
    assert_eq!(find(Filter { parent: Some("AA-1".into()), ..d() }).await, ["today at 5"]);
    assert_eq!(find(Filter { priority: s(&["urgent", "high"]), ..d() }).await, ["today at 5", "today at 8", "no day"]);
    assert_eq!(find(Filter { sizes: s(&["none"]), ..d() }).await.len(), 6);
    assert_eq!(find(Filter { due_first: Some(TODAY.into()), due_last: Some("2026-06-11".into()), ..d() }).await, ["today at 5", "tomorrow", "today", "today at 8"]);
    assert_eq!(find(Filter { text: Some("creme".into()), ..d() }).await, ["today"]);
    assert_eq!(find(Filter { text: Some("LISBON harb*".into()), ..d() }).await, ["at the end"]);
    assert_eq!(find(Filter { text: Some("aa-3".into()), ..d() }).await, ["tomorrow"]);
    assert_eq!(find(Filter { text: Some("today".into()), labels: s(&["home"]), ..d() }).await, ["today"]);
    assert_eq!(find(Filter { archived: true, ..d() }).await, Vec::<String>::new());
    for (f, code) in [
        (Filter { labels: s(&["x"]), ..d() }, "tacktick.no_such_value"), (Filter { kinds: s(&["x"]), ..d() }, "tacktick.no_such_value"), (Filter { priority: s(&["x"]), ..d() }, "tacktick.no_such_value"),
        (Filter { assignee: s(&["x"]), ..d() }, "tacktick.no_such_value"), (Filter { parent: Some("AA-99".into()), ..d() }, "tacktick.not_found"), (Filter { due_last: Some("1.6.".into()), ..d() }, "tacktick.invalid"),
    ] {
        refused(t.asha().call(ListTickets { filter: f, ..list(None) }).await, code);
    }
    let e = refused(t.asha().call(list(Some("CC"))).await, "tacktick.not_found");
    assert!(e.message.contains("AA, BB"), "{e}");
}

#[tokio::test]
async fn calendar() {
    let t = T::start().await;
    t.board("AA").await;
    for (title, first, last) in [("around", Some("2026-05-01"), Some("2026-08-01")), ("due", None, Some("2026-06-30")), ("starts", Some("2026-06-30"), None), ("before", Some("2026-05-01"), Some("2026-05-31")), ("after", Some("2026-07-01"), Some("2026-07-02")), ("no day", None, None)] {
        t.with("AA", title, Values { starts_on: first.map(Into::into), due_on: last.map(Into::into), ..Default::default() }).await;
    }
    let between = |first: &str, last: &str| TicketsBetween { board: None, first: first.into(), last: last.into() };
    let mut found: Vec<_> = t.asha().call(between("2026-06-01", "2026-06-30")).await.unwrap().into_iter().map(|t| t.ticket.title).collect();
    found.sort();
    assert_eq!(found, ["around", "due", "starts"]);
    refused(t.asha().call(between("2026-06-01", "2026-05-01")).await, "tacktick.invalid");
    refused(t.asha().call(between("2026-06-01", "2028-05-01")).await, "tacktick.invalid");
}
