use crate::*;

#[tokio::test]
async fn created_with_names() {
    let t = T::start().await;
    let b = t.board("AA").await;
    t.asha().call(SavePart { part: Part::Label { row: LabelRow { board_id: b.board.id, id: Id::new(), name: "Home".into(), color: "#112233".into() } } }).await.unwrap();
    t.ticket("aa", "first").await;
    let v = Values {
        description: Some("How".into()), status: Some("IN PROGRESS".into()), ticket_type: Some("bug".into()), parent: Some("aa-1".into()), assignee: Some("me".into()), priority: Some("High".into()),
        points: Some(1.5), minutes: Some(30), size: Some("XL".into()), starts_on: Some("2026-06-01".into()), due_on: Some(TODAY.into()), due_time: Some("17:00".into()),
        repeats: Some("BYDAY=WE,MO;FREQ=WEEKLY".into()), repeats_from: Some("done".into()), add_labels: vec!["home".into()], ..Default::default()
    };
    let i = t.asha().call(CreateTicket { items: vec!["one".into(), "two".into()], ..CreateTicket { values: v, ..create("AA", " second ") } }).await.unwrap();
    let k = &i.ticket;
    assert_eq!((i.name.as_deref(), &*i.board, &*i.status, &*i.kind, i.items, i.labels.len()), (Some("AA-2"), "AA", "In progress", "doing", 2, 1));
    assert_eq!((&*k.title, k.priority.as_deref(), k.size.as_deref(), k.repeats.as_deref(), &*k.repeats_from), ("second", Some("high"), Some("xl"), Some("FREQ=WEEKLY;BYDAY=MO,WE"), "done"));
    assert_eq!((k.assignee_id, k.created_by, k.type_id), (Some(user("asha")), user("asha"), Some(b.types[1].id)));
    let d = t.get("AA-2").await;
    assert_eq!((d.parent.unwrap().ticket.title, d.items.iter().map(|i| &*i.text).collect::<Vec<_>>(), d.watchers), ("first".into(), vec!["one", "two"], vec![user("asha")]));
    assert_eq!(t.activity("AA-2").await, ["created"], "what it came with is no change");
    assert!(t.k.emitted::<TicketChanged>().await.iter().any(|e| e.ticket == k.id && e.fields == ["label"]), "others may have looked at it already");
    assert_eq!(t.get(&k.id.to_string().to_lowercase()).await.info.name.unwrap(), "AA-2");
    let first = t.get("AA-1").await;
    assert_eq!((first.info.subtickets, first.info.subtickets_done, first.subtickets.len()), (1, 0, 1));
    assert_eq!(first.info.status, "Todo", "not the backlog");
}

/// A script tries again after its connection was lost.
#[tokio::test]
async fn the_same_id_twice() {
    let t = T::start().await;
    t.board("AA").await;
    let id = Some(Id::new());
    let one = t.asha().api_key().call(CreateTicket { id, ..create("AA", "x") }).await.unwrap();
    let two = t.asha().api_key().call(CreateTicket { id, items: vec!["more".into()], ..create("AA", "other") }).await.unwrap();
    assert_eq!((one, t.count("ticket").await), (two, 1));
    let id = Some(Id::new());
    for _ in 0..2 { t.asha().call(QuickAdd { id, ..quick("milk #shop /aa") }).await.unwrap(); }
    assert_eq!((t.count("ticket").await, t.count("label").await), (2, 1));
    assert_eq!(t.k.emitted::<TicketCreated>().await.len(), 2);
}

#[tokio::test]
async fn wrong_names_and_values() {
    let t = T::start().await;
    let b = t.board("AA").await;
    t.board("BB").await;
    t.asha().call(SavePart { part: Part::Status { row: StatusRow { id: Id::new(), name: "todo".into(), ..b.statuses[0].clone() } } }).await.unwrap();
    t.ticket("AA", "x").await;
    t.ticket("BB", "y").await;
    let e = refused(t.asha().call(change("AA-1", status("open"))).await, "tacktick.no_such_value");
    assert_eq!(e.data.as_ref().unwrap()["what"], "status");
    assert!(e.message.contains("In progress"), "{e}");
    let e = refused(t.asha().call(change("AA-1", status("todo"))).await, "tacktick.several");
    assert_eq!(e.data.unwrap()["possible"].as_array().unwrap().len(), 2);
    // Two with the same name can still be told apart by their ids.
    t.asha().call(change("AA-1", status(&b.statuses[1].id.to_string()))).await.unwrap();
    let e = refused(t.asha().call(create("ZZ", "x")).await, "tacktick.not_found");
    assert_eq!(e.data.unwrap()["possible"], serde_json::json!(["AA", "BB"]));
    for name in ["AA-99", "ZZ-1", "AA-", "AA-1x", "", "nothing", "-1"] { refused(t.asha().call(GetTicket { ticket: name.into() }).await, "tacktick.not_found"); }

    let d = Values::default;
    let some = |x: &str| Some(x.to_string());
    for (v, code) in [
        (Values { assignee: some("nobody"), ..d() }, "tacktick.no_such_value"), (Values { ticket_type: some("x"), ..d() }, "tacktick.no_such_value"), (Values { add_labels: vec!["x".into()], ..d() }, "tacktick.no_such_value"),
        (Values { clear: vec!["title".into()], ..d() }, "tacktick.no_such_value"), (Values { clear: vec!["fields.x".into()], ..d() }, "tacktick.no_such_value"), (Values { parent: some("AA-1"), ..d() }, "tacktick.one_level"),
        (Values { parent: some("BB-1"), ..d() }, "tacktick.invalid"), (Values { priority: some("huge"), ..d() }, "tacktick.invalid"), (Values { size: some("xxxl"), ..d() }, "tacktick.invalid"),
        (Values { due_on: some("2026-02-30"), ..d() }, "tacktick.invalid"), (Values { starts_on: some("1.1."), ..d() }, "tacktick.invalid"), (Values { due_time: some("17:00"), ..d() }, "tacktick.invalid"),
        (Values { due_on: some(TODAY), due_time: some("5pm"), ..d() }, "tacktick.invalid"), (Values { points: Some(-1.0), ..d() }, "tacktick.invalid"), (Values { minutes: Some(-1), ..d() }, "tacktick.invalid"),
        (Values { repeats: some("FREQ=HOURLY"), ..d() }, "tacktick.invalid"), (Values { repeats_from: some("x"), ..d() }, "tacktick.invalid"),
    ] {
        let shown = format!("{v:?}");
        match t.asha().call(change("AA-1", v)).await {
            Err(e) if e.code == code => {}
            r => panic!("{shown}: {r:?}"),
        }
    }
    refused(t.asha().call(create("AA", "  ")).await, "tacktick.invalid");
    refused(t.asha().call(create("AA", "a\nb")).await, "tacktick.invalid");
    assert_eq!((t.activity("AA-1").await, t.count("ticket").await), (vec!["created".into()], 2));
}

#[tokio::test]
async fn people_by_name() {
    let t = T::start().await;
    t.board("AA").await;
    t.k.as_user("Bob Rao").call(ListNotices { unseen_only: false, after: None, count: 0 }).await.unwrap();
    t.k.as_user("Bob Sen").call(ListNotices { unseen_only: false, after: None, count: 0 }).await.unwrap();
    let to = async |name: &str| t.asha().call(CreateTicket { values: Values { assignee: Some(name.into()), ..Default::default() }, ..create("AA", "x") }).await;
    assert_eq!(to("bob rao").await.unwrap().ticket.assignee_id, Some(user("Bob Rao")));
    assert_eq!(to("sen").await.unwrap().ticket.assignee_id, Some(user("Bob Sen")));
    assert_eq!(to(&user("Bob Sen").to_string()).await.unwrap().ticket.assignee_id, Some(user("Bob Sen")));
    let e = refused(to("bob").await, "tacktick.several");
    assert!(e.message.contains("Bob Rao") && e.message.contains(&user("Bob Sen").to_string()), "{e}");
}

#[tokio::test]
async fn one_line() {
    let t = T::start().await;
    t.board("AA").await;
    let e = refused(t.asha().call(quick("milk")).await, "tacktick.invalid");
    assert!(e.message.contains("/AA"), "{e}");
    let i = t.asha().call(quick("pay rent tomorrow 5pm !high #home #Bills @me every month /aa")).await.unwrap();
    let k = &i.ticket;
    assert_eq!((&*k.title, k.due_on.as_deref(), k.due_time.as_deref(), k.priority.as_deref(), k.repeats.as_deref(), k.assignee_id), ("pay rent", Some("2026-06-11"), Some("17:00"), Some("high"), Some("FREQ=MONTHLY"), Some(user("asha"))));
    assert_eq!(i.labels.len(), 2);
    t.asha().call(QuickAdd { board: Some("AA".into()), ..quick("more #HOME") }).await.unwrap();
    assert_eq!(t.count("label").await, 2, "found in spite of the capitals");
    let b = t.asha().call(CreateBoard { name: "Home".into(), prefix: "HO".into(), mode: "todo".into() }).await.unwrap();
    t.asha().call(SavePreference { preference: PreferenceRow { default_board: Some(b.board.id), ..preference("asha") } }).await.unwrap();
    assert_eq!(t.asha().call(quick("milk")).await.unwrap().name.unwrap(), "HO-1");
    let plain = t.asha().call(QuickAdd { plain: vec![1], ..quick("say tomorrow today") }).await.unwrap().ticket;
    assert_eq!((&*plain.title, plain.due_on.as_deref()), ("say tomorrow", Some(TODAY)));
    refused(t.asha().call(quick("tomorrow")).await, "tacktick.invalid");
    refused(t.asha().call(quick("x /zz")).await, "tacktick.not_found");
    refused(t.asha().call(QuickAdd { today: "x".into(), ..quick("x") }).await, "tacktick.invalid");
    assert_eq!(t.count("ticket").await, 4);
}

#[tokio::test]
async fn many_at_once_all_or_none() {
    let t = T::start().await;
    t.board("AA").await;
    t.board("BB").await;
    for b in ["AA", "AA", "BB"] { t.ticket(b, "x").await; }
    let all = |names: &[&str], values| ChangeTickets { tickets: names.iter().map(|n| n.to_string()).collect(), title: None, values, archived: None };
    let done = t.asha().call(all(&["BB-1", "AA-1", "AA-2", "aa-1"], status("Done"))).await.unwrap();
    assert_eq!(done.iter().map(|i| format!("{} {}", i.name.as_deref().unwrap(), i.kind)).collect::<Vec<_>>(), ["BB-1 done", "AA-1 done", "AA-2 done"]);
    refused(t.asha().call(all(&["AA-1", "AA-9"], status("Todo"))).await, "tacktick.not_found");
    assert_eq!(t.get("AA-1").await.info.kind, "done");
    refused(t.asha().call(all(&[], status("Todo"))).await, "tacktick.invalid");
    refused(t.asha().call(all(&["AA-1"; 201], status("Todo"))).await, "tacktick.invalid");
    refused(t.asha().call(ChangeTickets { title: Some("y".into()), ..all(&["AA-1", "AA-2"], Values::default()) }).await, "tacktick.invalid");
    let v = Values { clear: vec!["due_on".into(), "priority".into()], description: Some("d".into()), ..Default::default() };
    t.asha().call(change("AA-2", Values { due_on: Some(TODAY.into()), due_time: Some("08:00".into()), priority: Some("low".into()), ..Default::default() })).await.unwrap();
    let k = t.asha().call(ChangeTickets { title: Some("new".into()), archived: Some(true), ..change("AA-2", v) }).await.unwrap().remove(0).ticket;
    assert_eq!((k.due_on, k.due_time, k.priority, &*k.description, &*k.title, k.archived), (None, None, None, "d", "new", true));
    let again = t.asha().call(change("AA-2", Values::default())).await.unwrap().remove(0).ticket;
    assert!(again.archived && again.description == "d");
    t.asha().call(DeleteTickets { tickets: vec!["AA-1".into(), "BB-1".into()] }).await.unwrap();
    assert_eq!(t.count("ticket").await, 1);
}

#[tokio::test]
async fn numbers_are_never_used_again() {
    let t = T::start().await;
    t.board("AA").await;
    t.ticket("AA", "a").await;
    t.ticket("AA", "b").await;
    t.asha().call(DeleteTickets { tickets: vec!["AA-2".into()] }).await.unwrap();
    assert_eq!(t.ticket("AA", "c").await.name.unwrap(), "AA-3");
    // One that was refused leaves no gap.
    refused(t.asha().call(create("AA", " ")).await, "tacktick.invalid");
    assert_eq!(t.ticket("AA", "d").await.name.unwrap(), "AA-4");
}

#[tokio::test]
async fn what_happened() {
    let t = T::start().await;
    let b = t.board("AA").await;
    t.asha().call(SavePart { part: Part::Label { row: LabelRow { board_id: b.board.id, id: Id::new(), name: "Home".into(), color: "#112233".into() } } }).await.unwrap();
    t.ticket("AA", "x").await;
    t.pass(60_000).await;
    for s in ["In progress", "Backlog", "Done"] { t.asha().call(change("AA-1", status(s))).await.unwrap(); }
    t.asha().call(change("AA-1", Values { add_labels: vec!["home".into()], ..Default::default() })).await.unwrap();
    assert_eq!(t.activity("AA-1").await, ["changed status:Todo>Done label:>Home", "created"]);
    t.asha().call(change("AA-1", Values { remove_labels: vec!["home".into()], ..Default::default() })).await.unwrap();
    assert_eq!(t.activity("AA-1").await, ["changed status:Todo>Done", "created"], "added and taken away");
    // Another person, a script, and later.
    t.bob().call(change("AA-1", Values { priority: Some("low".into()), ..Default::default() })).await.unwrap();
    t.asha().api_key().call(change("AA-1", Values { priority: Some("high".into()), ..Default::default() })).await.unwrap();
    t.asha().call(change("AA-1", Values { priority: Some("urgent".into()), ..Default::default() })).await.unwrap();
    t.pass(301_000).await;
    t.asha().call(change("AA-1", Values { clear: vec!["priority".into()], ..Default::default() })).await.unwrap();
    let all = t.activity("AA-1").await;
    assert_eq!(all[..4], ["changed priority:urgent>", "changed priority:high>urgent", "changed automatic priority:low>high", "changed priority:>low"]);
    // Changed back: nothing happened. Moving it in the list is not worth telling.
    t.asha().call(change("AA-1", Values { priority: Some("urgent".into()), ..Default::default() })).await.unwrap();
    t.asha().call(place("AA-1", None)).await.unwrap();
    assert_eq!(t.activity("AA-1").await.len(), all.len() - 1);
    t.asha().call(SaveItem { item: ChecklistItemRow { ticket_id: t.get("AA-1").await.info.ticket.id, id: Id::new(), text: "one".into(), done: false, place: String::new() }, remove: false }).await.unwrap();
    assert_eq!(t.activity("AA-1").await[0], "changed item:>one");
    let events: Vec<_> = t.k.emitted::<TicketChanged>().await.into_iter().map(|e| e.fields.join(",")).collect();
    assert_eq!(events[..5], ["status", "status", "status", "label", "label"]);
    assert_eq!(t.k.emitted::<TicketClosed>().await.len(), 1);

    // Everything in pages, the newest first.
    for n in 0..5 { t.asha().call(say("AA-1", &format!("c{n}"))).await.unwrap(); }
    let (mut after, mut comments, mut activity, mut pages) = (None, vec![], vec![], 0);
    loop {
        let p = t.asha().call(TicketHistory { ticket: "AA-1".into(), after, count: 3 }).await.unwrap();
        assert!(p.comments.len() + p.activity.len() <= 3);
        comments.extend(p.comments);
        activity.extend(p.activity);
        pages += 1;
        after = p.next;
        if after.is_none() { break }
    }
    let d = t.get("AA-1").await;
    assert_eq!((comments, activity), (d.comments, d.activity));
    assert!(pages >= 4);
}

#[tokio::test]
async fn who_is_told() {
    let t = T::start().await;
    t.board("AA").await;
    for who in ["bob", "cleo"] { t.who(who).call(Start {}).await.unwrap(); }
    let to = |name: &str| Values { assignee: Some(name.into()), ..Default::default() };
    t.with("AA", "Paint", to("bob")).await;
    t.asha().call(change("AA-1", to("me"))).await.unwrap();
    t.asha().call(change("AA-1", to("bob"))).await.unwrap();
    assert_eq!((t.notices("bob").await, t.notices("asha").await), (vec!["assigned:Paint".into()], vec![]), "back and forth is told once");

    let c = t.asha().call(say("AA-1", &format!("ask @{}", user("cleo")))).await.unwrap();
    assert_eq!(t.notices("bob").await.len(), 2);
    assert_eq!(t.notices("cleo").await, [format!("mentioned:ask @{}", user("cleo"))]);
    t.asha().call(Comment { id: Some(c.id), ..say("AA-1", &format!("please ask @{}, @{}", user("cleo"), user("bob"))) }).await.unwrap();
    assert_eq!((t.notices("cleo").await.len(), t.notices("bob").await.len()), (1, 3));
    // Taken out and put in again.
    for text in ["ask".to_string(), format!("ask @{}, @{}", user("cleo"), user("bob"))] { t.asha().call(Comment { id: Some(c.id), ..say("AA-1", &text) }).await.unwrap(); }
    assert_eq!((t.notices("cleo").await.len(), t.notices("bob").await.len()), (1, 3));
    assert_eq!(t.get("AA-1").await.watchers.len(), 2, "a mention does not make somebody watch");

    t.bob().call(say("AA-1", "ok")).await.unwrap();
    assert_eq!(t.notices("asha").await, ["commented:ok"]);
    t.bob().call(change("AA-1", status("Done"))).await.unwrap();
    assert_eq!(t.notices("asha").await, ["closed:Paint", "commented:ok"]);
    // A deleted comment is not read any more.
    t.asha().call(DeleteComment { ticket: "AA-1".into(), id: c.id }).await.unwrap();
    assert_eq!((t.notices("cleo").await.len(), t.notices("bob").await), (0, vec!["assigned:Paint".into()]));

    t.asha().call(WatchTicket { ticket: "AA-1".into(), on: false }).await.unwrap();
    t.bob().call(say("AA-1", "again")).await.unwrap();
    assert_eq!(t.notices("asha").await.len(), 2);
    t.bob().call(SavePreference { preference: PreferenceRow { notify_assigned: false, notify_comments: false, ..preference("bob") } }).await.unwrap();
    t.with("AA", "Other", to("bob")).await;
    t.asha().call(say("AA-2", "x")).await.unwrap();
    assert_eq!(t.notices("bob").await.len(), 1);
    t.asha().call(say("AA-2", &format!("@{}", user("bob")))).await.unwrap();
    assert_eq!(t.notices("bob").await.len(), 2, "a mention is always told");
    t.bob().call(SavePreference { preference: preference("bob") }).await.unwrap();
    t.asha().call(say("AA-1", &format!("look @{}", user("bob")))).await.unwrap();
    assert_eq!(t.notices("bob").await.iter().filter(|n| n.contains("look")).collect::<Vec<_>>(), [&format!("mentioned:look @{}", user("bob"))], "he watches it too, but is told once");
    t.asha().call(DeleteComment { ticket: "AA-1".into(), id: t.get("AA-1").await.comments[0].id }).await.unwrap();
    // Of an own script, too.
    t.bob().api_key().call(say("AA-2", &format!("@{}", user("bob")))).await.unwrap();
    assert_eq!(t.notices("bob").await.len(), 2);
}

#[tokio::test]
async fn notices_are_private() {
    let t = T::start().await;
    t.board("AA").await;
    t.bob().call(Start {}).await.unwrap();
    for n in 0..5 { t.with("AA", &format!("t{n}"), Values { assignee: Some("bob".into()), ..Default::default() }).await; }
    let l = |unseen_only, after, count| ListNotices { unseen_only, after, count };
    let p = t.bob().call(l(false, None, 2)).await.unwrap();
    assert_eq!((p.notices.len(), &*p.notices[0].text, t.bob().call(Start {}).await.unwrap().unseen), (2, "t4", 5));
    assert_eq!(t.bob().call(l(false, p.next.clone(), 0)).await.unwrap().notices.len(), 3);
    assert_eq!(t.asha().call(l(false, None, 0)).await.unwrap().notices, []);
    t.asha().call(SeenNotices { ids: vec![p.notices[0].id] }).await.unwrap();
    t.asha().call(SeenNotices { ids: vec![] }).await.unwrap();
    t.bob().call(SeenNotices { ids: vec![p.notices[1].id] }).await.unwrap();
    assert_eq!(t.bob().call(l(true, None, 0)).await.unwrap().notices.len(), 4);
    t.bob().call(SeenNotices { ids: vec![] }).await.unwrap();
    assert_eq!((t.bob().call(l(true, None, 0)).await.unwrap().notices.len(), t.count("notice").await), (0, 5));
    refused(t.bob().call(l(false, Some("x".into()), 2)).await, "tacktick.invalid");
    let mut phone = t.phone("asha").await;
    assert_eq!((phone.all::<NoticeRow>().len(), phone.sync().await.refused.len()), (0, 0));
}

#[tokio::test]
async fn comments_of_others() {
    let t = T::start().await;
    t.board("AA").await;
    t.ticket("AA", "x").await;
    let c = t.asha().call(say("AA-1", " mine ")).await.unwrap();
    assert_eq!((&*c.text, c.automatic, c.edited_at), ("mine", false, None));
    refused(t.bob().call(Comment { id: Some(c.id), ..say("AA-1", "his") }).await, "tacktick.not_yours");
    refused(t.bob().call(DeleteComment { ticket: "AA-1".into(), id: c.id }).await, "tacktick.not_yours");
    refused(t.asha().call(say("AA-1", " ")).await, "tacktick.invalid");
    refused(t.asha().call(Comment { id: Some(Id::new()), ..say("AA-1", "x") }).await, "tacktick.not_found");
    let new = t.asha().call(Comment { id: Some(c.id), ..say("AA-1", "changed") }).await.unwrap();
    assert!(new.text == "changed" && new.edited_at.is_some());
    assert!(t.asha().api_key().call(say("AA-1", "script")).await.unwrap().automatic);
    assert_eq!(t.activity("AA-1").await, ["commented automatic", "commented", "created"]);
    t.asha().call(DeleteComment { ticket: "AA-1".into(), id: c.id }).await.unwrap();
    refused(t.asha().call(DeleteComment { ticket: "AA-1".into(), id: c.id }).await, "tacktick.not_found");
    assert_eq!(t.activity("AA-1").await, ["commented automatic", "created"]);
}

#[tokio::test]
async fn relations() {
    let t = T::start().await;
    t.board("AA").await;
    for n in ["a", "b", "c"] { t.ticket("AA", n).await; }
    let link = async |a: &str, kind: &str, b: &str, remove| t.asha().call(LinkTickets { ticket: a.into(), kind: kind.into(), other: b.into(), remove }).await;
    let kinds = async |a: &str| t.get(a).await.links.iter().map(|l| format!("{} {}", l.kind, l.ticket.ticket.title)).collect::<Vec<_>>();
    link("AA-1", "blocks", "AA-2", false).await.unwrap();
    link("AA-1", "blocks", "AA-2", false).await.unwrap();
    link("AA-3", "blocked_by", "AA-2", false).await.unwrap();
    assert_eq!((kinds("AA-2").await, t.get("AA-2").await.info.blocked, t.get("AA-1").await.info.blocked), (vec!["blocks c".into(), "blocked_by a".into()], true, false));
    refused(link("AA-3", "blocks", "AA-1", false).await, "tacktick.invalid");
    refused(link("AA-2", "blocks", "AA-1", false).await, "tacktick.invalid");
    refused(link("AA-1", "blocks", "AA-1", false).await, "tacktick.invalid");
    refused(link("AA-1", "likes", "AA-2", false).await, "tacktick.invalid");
    link("AA-3", "relates", "AA-1", false).await.unwrap();
    link("AA-1", "relates", "AA-3", false).await.unwrap();
    assert_eq!((t.count("ticket_link").await, kinds("AA-1").await), (3, vec!["blocks b".into(), "relates c".into()]));
    link("AA-1", "relates", "AA-3", true).await.unwrap();
    link("AA-3", "duplicates", "AA-1", false).await.unwrap();
    assert_eq!(kinds("AA-1").await, ["blocks b", "duplicated_by c"]);
    t.asha().call(change("AA-1", status("Done"))).await.unwrap();
    assert!(!t.get("AA-2").await.info.blocked);
    t.asha().call(DeleteTickets { tickets: vec!["AA-2".into()] }).await.unwrap();
    assert_eq!(t.count("ticket_link").await, 1);
}

#[tokio::test]
async fn dragging() {
    let t = T::start().await;
    t.board("AA").await;
    t.board("BB").await;
    t.ticket("BB", "other").await;
    for n in ["a", "b", "c", "d"] { t.ticket("AA", n).await; }
    let shown = async || titles(&t.asha().call(list(Some("AA"))).await.unwrap()).join("");
    assert_eq!(shown().await, "abcd");
    t.asha().call(place("AA-4", None)).await.unwrap();
    assert_eq!(shown().await, "dabc");
    t.asha().call(PlaceTicket { status: Some("done".into()), ..place("AA-4", Some("AA-2")) }).await.unwrap();
    assert_eq!((shown().await, t.get("AA-4").await.info.kind), ("abdc".into(), "done".into()));
    t.asha().call(place("AA-1", Some("AA-3"))).await.unwrap();
    t.asha().call(place("AA-1", Some("AA-1"))).await.unwrap();
    assert_eq!(shown().await, "bdca");
    refused(t.asha().call(place("AA-1", Some("BB-1"))).await, "tacktick.invalid");
    // Two devices have given the same place to all of them.
    t.sql("UPDATE tacktick__ticket SET place = 'a5' WHERE title IN ('b', 'c', 'd')").await;
    let before = shown().await;
    t.asha().call(place("AA-1", Some(&format!("AA-{}", "abcd".find(&before[..1]).unwrap() + 1)))).await.unwrap();
    let after = shown().await;
    if before.starts_with('a') { assert_eq!(after, before) } else { assert_eq!(after, format!("{}a{}", &before[..1], before[1..].replace('a', ""))) }
    // A place at the very end of what is possible.
    t.sql("UPDATE tacktick__ticket SET place = 'A000000000000000000000000001' WHERE title = 'c'").await;
    t.asha().call(place("AA-1", None)).await.unwrap();
    assert!(shown().await.starts_with("ac"));
}

/// Always the same spot: places get long, and then short again. The order stays right.
#[tokio::test]
async fn places_are_numbered_again() {
    let t = T::start().await;
    t.board("AA").await;
    for n in ["a", "b", "c", "d"] { t.ticket("AA", n).await; }
    let mut longest = 0;
    for n in 0..1500 {
        let (move_it, behind) = if n % 2 == 0 { ("AA-2", "AA-3") } else { ("AA-3", "AA-2") };
        t.asha().call(place(move_it, Some(behind))).await.unwrap();
        longest = longest.max(t.rows("SELECT CAST(max(length(place)) AS TEXT) FROM tacktick__ticket").await[0].parse::<usize>().unwrap());
    }
    assert_eq!(titles(&t.asha().call(list(None)).await.unwrap()), ["a", "b", "c", "d"]);
    assert!((100..=200).contains(&longest), "{longest}");
}

#[tokio::test]
async fn to_another_board() {
    let t = T::start().await;
    let (a, b) = (t.board("AA").await, t.board("BB").await);
    let save = async |part| t.asha().call(SavePart { part }).await.unwrap();
    let color = "#112233".to_string();
    let (fa, fb) = (Id::derived("f", "a"), Id::derived("f", "b"));
    for (board, field) in [(&a, fa), (&b, fb)] {
        let board_id = board.board.id;
        save(Part::Label { row: LabelRow { board_id, id: Id::new(), name: "Both".into(), color: color.clone() } }).await;
        save(Part::Field { row: FieldRow { board_id, id: field, name: "Where".into(), kind: "choice".into(), place: String::new() } }).await;
        save(Part::Option { row: FieldOptionRow { board_id, id: Id::derived("o", &board.board.prefix), field_id: field, name: "Here".into(), color: color.clone(), place: String::new() } }).await;
        let kind = if board_id == a.board.id { "text" } else { "number" };
        save(Part::Field { row: FieldRow { board_id, id: Id::derived("n", kind), name: "Size".into(), kind: kind.into(), place: String::new() } }).await;
    }
    save(Part::Label { row: LabelRow { board_id: a.board.id, id: Id::new(), name: "Only".into(), color: color.clone() } }).await;
    save(Part::Status { row: StatusRow { name: "Working".into(), ..a.statuses[2].clone() } }).await;
    t.ticket("BB", "there").await;
    let fields = vec![NamedValue { field: "Where".into(), value: FieldValue::Choice { option: Id::derived("o", "AA") } }, NamedValue { field: "size".into(), value: FieldValue::Text { text: "big".into() } }];
    t.with("AA", "above", Values::default()).await;
    t.with("AA", "main", Values { parent: Some("AA-1".into()), add_labels: vec!["both".into(), "only".into()], ticket_type: Some("Bug".into()), fields, ..status("working") }).await;
    t.with("AA", "top", Values::default()).await;
    t.with("AA", "below", Values { parent: Some("AA-3".into()), ..status("done") }).await;
    t.pass(60_000).await;

    let i = t.asha().call(TicketToBoard { ticket: "AA-2".into(), board: "bb".into() }).await.unwrap();
    assert_eq!((i.name.as_deref(), &*i.status, i.ticket.type_id, i.ticket.parent_id, i.labels.len()), (Some("BB-2"), "In progress", Some(b.types[1].id), None, 1));
    assert_eq!(i.fields.iter().map(|f| (f.field_id, f.value.0.clone().unwrap())).collect::<Vec<_>>(), [(fb, FieldValue::Choice { option: Id::derived("o", "BB") })]);
    assert!(t.activity("BB-2").await[0].starts_with("moved name:AA-2>BB-2 board:AA>BB"));
    assert_eq!(t.get("AA-2").await.info.name.unwrap(), "BB-2", "the old name still finds it");
    assert_eq!(t.get("AA-1").await.info.subtickets, 0);

    let i = t.bob().call(TicketToBoard { ticket: "AA-3".into(), board: "BB".into() }).await.unwrap();
    assert_eq!((i.name.unwrap(), i.subtickets, i.subtickets_done), ("BB-3".into(), 1, 1));
    assert_eq!(t.get("AA-4").await.info.name.unwrap(), "BB-4");
    // And back: a new number, and all names find it.
    t.asha().call(TicketToBoard { ticket: "AA-2".into(), board: "AA".into() }).await.unwrap();
    for name in ["AA-2", "BB-2", "AA-5"] { assert_eq!(t.get(name).await.info.name.unwrap(), "AA-5"); }
    let i = t.asha().call(TicketToBoard { ticket: "AA-5".into(), board: "AA".into() }).await.unwrap();
    assert_eq!(i.name.unwrap(), "AA-5", "it is there already");
    refused(t.asha().call(TicketToBoard { ticket: "AA-5".into(), board: "ZZ".into() }).await, "tacktick.not_found");
    t.asha().call(DeleteTickets { tickets: vec!["AA-5".into()] }).await.unwrap();
    refused(t.asha().call(GetTicket { ticket: "AA-2".into() }).await, "tacktick.not_found");
    assert_eq!(t.count("old_name").await, 2);
}

#[tokio::test]
async fn repeating() {
    let t = T::start().await;
    t.board("AA").await;
    t.bob().call(Start {}).await.unwrap();
    t.asha().call(quick("rent 2030-01-31 #home every month @bob /aa")).await.unwrap();
    t.asha().call(change("AA-1", Values { starts_on: Some("2030-01-29".into()), description: Some("d".into()), ..Default::default() })).await.unwrap();
    let id = t.get("AA-1").await.info.ticket.id;
    let item = ChecklistItemRow { ticket_id: id, id: Id::new(), text: "look".into(), done: true, place: String::new() };
    t.asha().call(SaveItem { item, remove: false }).await.unwrap();
    t.asha().call(say("AA-1", "x")).await.unwrap();
    t.asha().call(change("AA-1", status("done"))).await.unwrap();
    let next = t.get("AA-2").await;
    let k = &next.info.ticket;
    assert_eq!((k.due_on.as_deref(), k.starts_on.as_deref(), k.repeats.as_deref(), &*k.description, &*next.info.kind), (Some("2030-02-28"), Some("2030-02-26"), Some("FREQ=MONTHLY;BYMONTHDAY=31"), "d", "todo"));
    assert_eq!((next.info.labels.len(), next.items.len(), next.items[0].done, next.comments.len(), k.assignee_id, next.watchers.len()), (1, 1, false, 0, Some(user("bob")), 2));
    assert_eq!((next.activity[0].user_id, next.activity[0].automatic), (None, true));
    assert_eq!(t.notices("bob").await.iter().filter(|n| n.starts_with("assigned")).count(), 1, "nobody is told about the next one");
    // Open again, and done again: there is one next.
    for s in ["todo", "done"] { t.asha().call(change("AA-1", status(s))).await.unwrap(); }
    assert_eq!(t.count("ticket").await, 2);
    t.asha().call(change("AA-2", status("cancelled"))).await.unwrap();
    assert_eq!(t.count("ticket").await, 2, "one that is cancelled does not come back");
    for s in ["todo", "done"] { t.asha().call(change("AA-2", status(s))).await.unwrap(); }
    assert_eq!(t.get("AA-3").await.info.ticket.due_on.as_deref(), Some("2030-03-31"));
    // The last one.
    t.with("AA", "twice", Values { due_on: Some("2030-01-01".into()), repeats: Some("FREQ=DAILY;COUNT=2".into()), ..Default::default() }).await;
    for n in ["AA-4", "AA-5"] { t.asha().call(change(n, status("done"))).await.unwrap(); }
    assert_eq!(t.count("ticket").await, 5);
}

#[tokio::test]
async fn the_next_day_depends_on_where_the_user_is() {
    let t = T::start().await;
    t.board("AA").await;
    // It is never the same day in both.
    for (n, (who, zone)) in [("asha", "Pacific/Kiritimati"), ("bob", "Pacific/Pago_Pago")].into_iter().enumerate() {
        t.who(who).call(SavePreference { preference: PreferenceRow { time_zone: zone.into(), ..preference(who) } }).await.unwrap();
        t.with("AA", "x", Values { repeats: Some("FREQ=DAILY".into()), repeats_from: Some("done".into()), due_on: Some("2026-01-01".into()), ..Default::default() }).await;
        t.who(who).call(change(&format!("AA-{}", 2 * n + 1), status("done"))).await.unwrap();
    }
    let (east, west) = (t.get("AA-2").await.info.ticket.due_on, t.get("AA-4").await.info.ticket.due_on);
    assert!(east > west, "{east:?} {west:?}");
}

#[tokio::test]
async fn own_fields() {
    let t = T::start().await;
    let b = t.board("AA").await;
    for (n, kind) in ["text", "number", "day", "choice", "checkbox", "link"].iter().enumerate() {
        t.asha().call(SavePart { part: Part::Field { row: FieldRow { board_id: b.board.id, id: Id::derived("f", kind), name: format!("f{n}"), kind: kind.to_string(), place: String::new() } } }).await.unwrap();
    }
    let v = |field: &str, value| Values { fields: vec![NamedValue { field: field.into(), value }], ..Default::default() };
    t.ticket("AA", "x").await;
    for (field, value) in [
        ("f0", FieldValue::Text { text: "x".into() }), ("f1", FieldValue::Number { number: 2.5 }), ("f2", FieldValue::Day { day: TODAY.into() }), ("f4", FieldValue::Checkbox { on: true }),
        ("f5", FieldValue::Link { url: "https://example.com/a?b=c".into() }),
    ] {
        t.asha().call(change("AA-1", v(field, value))).await.unwrap();
    }
    assert_eq!(t.get("AA-1").await.info.fields.len(), 5);
    for (field, value) in [
        ("f0", FieldValue::Number { number: 1.0 }), ("f1", FieldValue::Text { text: "1".into() }), ("f2", FieldValue::Day { day: "tomorrow".into() }), ("f5", FieldValue::Link { url: "javascript:alert(1)".into() }),
        ("f5", FieldValue::Link { url: "https://".into() }),
    ] {
        refused(t.asha().call(change("AA-1", v(field, value))).await, "tacktick.invalid");
    }
    refused(t.asha().call(change("AA-1", v("f3", FieldValue::Choice { option: Id::new() }))).await, "tacktick.no_such_value");
    t.asha().call(change("AA-1", Values { clear: vec!["fields.F0".into(), "fields.f3".into()], ..Default::default() })).await.unwrap();
    assert_eq!(t.get("AA-1").await.info.fields.len(), 4);
}

#[tokio::test]
async fn items_addresses_and_files() {
    let t = T::start().await;
    t.board("AA").await;
    let id = t.ticket("AA", "x").await.ticket.id;
    let item = |n: &str, text: &str| ChecklistItemRow { ticket_id: id, id: Id::derived("i", n), text: text.into(), done: false, place: String::new() };
    for n in ["1", "2"] { t.asha().call(SaveItem { item: item(n, n), remove: false }).await.unwrap(); }
    t.asha().call(SaveItem { item: ChecklistItemRow { done: true, ..item("1", "one") }, remove: false }).await.unwrap();
    let d = t.get("AA-1").await;
    assert_eq!((d.items.iter().map(|i| &*i.text).collect::<Vec<_>>(), d.info.items_done), (vec!["one", "2"], 1), "it keeps its place");
    for _ in 0..2 { t.asha().call(SaveItem { item: item("2", "2"), remove: true }).await.unwrap(); }
    refused(t.asha().call(SaveItem { item: item("3", " "), remove: false }).await, "tacktick.invalid");
    refused(t.asha().call(SaveItem { item: ChecklistItemRow { ticket_id: Id::new(), ..item("3", "x") }, remove: false }).await, "tacktick.not_found");

    let url = |url: &str| TicketUrlRow { ticket_id: id, id: Id::derived("u", "1"), url: url.into(), title: "PR".into() };
    t.asha().call(SaveUrl { url: url("https://example.com/1"), remove: false }).await.unwrap();
    t.asha().call(SaveUrl { url: url("HTTP://example.com/2"), remove: false }).await.unwrap();
    assert_eq!(t.get("AA-1").await.urls[0].url, "HTTP://example.com/2");
    for wrong in ["javascript:x", "example.com", "https:// a", "https:///x", "é"] { refused(t.asha().call(SaveUrl { url: url(wrong), remove: false }).await, "tacktick.invalid"); }
    t.asha().call(SaveUrl { url: url(""), remove: true }).await.unwrap();

    let row = TicketFileRow { ticket_id: id, id: Id::new(), name: "a.txt".into(), kind: "text/plain".into(), size: 3, file: None, added_by: user("bob"), added_at: 0 };
    t.asha().call(Attach { file: row.clone(), remove: false }).await.unwrap();
    let f = t.get("AA-1").await.files.remove(0);
    assert_eq!((f.added_by, f.added_at > 0), (user("asha"), true));
    let place = |file| twodb_kernel::FileOf { workspace: t.k.workspace().id(), user: user("asha"), table: "tacktick__ticket_file".into(), key: vec![id.to_string(), row.id.to_string()], file };
    let link = t.k.kernel().upload_link(place(f.file.unwrap()), 3, "text/plain").await.unwrap();
    t.k.files().upload(&link, b"abc".to_vec()).unwrap();
    t.k.kernel().upload_finished(place(f.file.unwrap())).await.unwrap();
    let url = t.k.kernel().download_link(place(f.file.unwrap()), "a.txt", None).await.unwrap();
    assert_eq!(t.k.files().download(&url), b"abc");
    // Somebody renames it. The file stays.
    t.bob().call(Attach { file: TicketFileRow { name: "b.txt".into(), ..row.clone() }, remove: false }).await.unwrap();
    let new = t.get("AA-1").await.files.remove(0);
    assert_eq!((&*new.name, new.file, new.added_by), ("b.txt", f.file, user("asha")));
    t.asha().call(Attach { file: row, remove: true }).await.unwrap();
    assert_eq!(t.get("AA-1").await.info.files, 0);
}

/// Without a storage for files, everything else works.
#[tokio::test]
async fn without_files() {
    let folder = std::env::temp_dir().join(format!("tacktick-{}", Id::<()>::new()));
    let k = twodb_kernel::Kernel::server().plugin::<Tacktick>().files_are_optional("tacktick").start(&folder).unwrap();
    let w = k.workspaces().create("Test", user("asha")).await.unwrap();
    let scope = twodb_sdk::Scope { workspace: w.id(), user: Some(user("asha")), spaces: vec![w.spaces().await.unwrap()[0].id], trace: Id::new() };
    k.call_inside(scope.clone(), CreateBoard { name: "A".into(), prefix: "AA".into(), mode: "todo".into() }).await.unwrap();
    let ticket = k.call_inside(scope.clone(), create("AA", "x")).await.unwrap().ticket.id;
    let row = TicketFileRow { ticket_id: ticket, id: Id::new(), name: "a".into(), kind: "text/plain".into(), size: 3, file: Some(twodb_sdk::FileId::new()), added_by: user("asha"), added_at: 0 };
    k.call_inside(scope, Attach { file: row.clone(), remove: false }).await.unwrap();
    let place = twodb_kernel::FileOf { workspace: w.id(), user: user("asha"), table: "tacktick__ticket_file".into(), key: vec![ticket.to_string(), row.id.to_string()], file: row.file.unwrap() };
    refused(k.upload_link(place, 3, "text/plain").await, "file.no_storage");
    drop((k, w));
    std::fs::remove_dir_all(folder).unwrap();
}
