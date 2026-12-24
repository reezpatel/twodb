use crate::*;
use crate::habits::habit;

/// It is always 12:00 there, give or take an hour.
fn noon_zone() -> String {
    let hour = (now() / 3_600_000 % 24) as i32;
    // `Etc/GMT-5` is five hours ahead.
    let ahead = 12 - hour;
    if ahead == 0 { "Etc/GMT".into() } else { format!("Etc/GMT{:+}", -ahead) }
}
fn today_there() -> String {
    let hour = now() / 3_600_000 % 24;
    let days = (now() + (12 - hour) * 3_600_000) / DAY;
    twodb_day(days)
}
fn twodb_day(days: i64) -> String {
    (tacktick_core::day("1970-01-01").unwrap() + chrono::Days::new(days as u64)).to_string()
}

#[tokio::test]
async fn the_morning() {
    let t = T::start().await;
    t.board("AA").await;
    let (today, wait) = (today_there(), Duration::from_secs(301));
    let p = |who: &str, morning: Option<&str>| SavePreference { preference: PreferenceRow { time_zone: noon_zone(), morning: morning.map(Into::into), ..preference(who) } };
    for who in ["asha", "bob", "cleo", "dan"] { t.who(who).call(p(who, if who == "cleo" { None } else { Some("23:59") })).await.unwrap(); }
    let v = |who: Option<&str>, due: &str| Values { assignee: who.map(Into::into), due_on: Some(due.into()), ..Default::default() };
    t.with("AA", "mine", v(Some("asha"), &today)).await;
    t.with("AA", "for nobody", v(None, &today)).await;
    t.with("AA", "late", v(Some("asha"), "2020-01-01")).await;
    t.with("AA", "later", v(Some("asha"), "2999-01-01")).await;
    t.with("AA", "for bob", v(Some("bob"), "2020-01-01")).await;
    t.with("AA", "for cleo", v(Some("cleo"), "2020-01-01")).await;
    t.with("AA", "closed", Values { status: Some("done".into()), ..v(Some("asha"), &today) }).await;
    let due = async |who: &str| t.notices(who).await.into_iter().filter(|n| n.starts_with("due")).collect::<Vec<_>>();
    t.later(wait).await;
    assert_eq!(due("asha").await, Vec::<String>::new(), "not yet");
    t.sql("UPDATE tacktick__preference SET morning = '08:00' WHERE morning IS NOT NULL").await;
    t.later(wait).await;
    assert_eq!(due("asha").await, ["due:2 due today, 1 overdue: mine, for nobody, late"]);
    assert_eq!((due("bob").await, due("cleo").await.len(), due("dan").await.len()), (vec!["due:1 overdue: for bob".into()], 0, 0));
    // Nothing twice, also if the first one was deleted or something new is due.
    t.sql("DELETE FROM tacktick__notice WHERE kind = 'due'").await;
    t.with("AA", "for dan", v(Some("dan"), &today)).await;
    t.later(wait).await;
    assert_eq!((due("asha").await.len(), due("dan").await.len()), (0, 0));
    // The next day.
    t.sql("UPDATE tacktick__told SET day = '2020-01-01'").await;
    t.later(wait).await;
    assert_eq!((due("asha").await.len(), due("dan").await.len()), (1, 1));
    let n = t.asha().call(ListNotices { unseen_only: true, after: None, count: 0 }).await.unwrap().notices;
    assert_eq!((n[0].by_user, n[0].ticket_id), (None, None));
}

/// These two never have the same day, no matter when this runs.
#[tokio::test]
async fn the_day_is_that_of_the_user() {
    let t = T::start().await;
    t.board("AA").await;
    for (who, zone) in [("asha", "Pacific/Kiritimati"), ("bob", "Pacific/Pago_Pago")] {
        t.who(who).call(SavePreference { preference: PreferenceRow { time_zone: zone.into(), morning: Some("00:00".into()), ..preference(who) } }).await.unwrap();
    }
    t.work().await;
    t.sql("UPDATE tacktick__told SET day = '2020-01-01'").await;
    t.later(Duration::from_secs(301)).await;
    let day = async |who: &str| t.rows(&format!("SELECT day FROM tacktick__told WHERE id = '{}'", preference(who).id)).await.remove(0);
    let (east, west) = (day("asha").await, day("bob").await);
    assert!(east > west && *west > *"2020-01-01", "{east} {west}");
}

/// Whoever sets 8:00 at noon hears about it tomorrow. A time that is still to come counts today.
#[tokio::test]
async fn a_new_time_in_the_morning() {
    let t = T::start().await;
    t.board("AA").await;
    t.with("AA", "x", Values { due_on: Some("2020-01-01".into()), ..Default::default() }).await;
    let save = async |morning: &str| t.asha().call(SavePreference { preference: PreferenceRow { time_zone: noon_zone(), morning: Some(morning.into()), ..preference("asha") } }).await.unwrap();
    save("08:00").await;
    t.later(Duration::from_secs(301)).await;
    assert_eq!(t.count("notice").await, 0);
    save("23:59").await;
    t.sql("UPDATE tacktick__preference SET morning = '09:00'").await;
    t.later(Duration::from_secs(301)).await;
    assert_eq!(t.count("notice").await, 1);
    let wrong: [fn(&mut PreferenceRow); 4] = [|p| p.time_zone = "Mars".into(), |p| p.week_starts = "friday".into(), |p| p.morning = Some("8".into()), |p| p.default_board = Some(Id::new())];
    for (n, f) in wrong.into_iter().enumerate() {
        let mut p = preference("asha");
        f(&mut p);
        refused(t.asha().call(SavePreference { preference: p }).await, if n == 3 { "tacktick.not_found" } else { "tacktick.invalid" });
    }
    // Always the own ones, whatever is in it.
    t.bob().call(SavePreference { preference: preference("asha") }).await.unwrap();
    assert_eq!(t.bob().call(Start {}).await.unwrap().preference.unwrap().owner_id, user("bob"));
}

#[tokio::test]
async fn a_member_leaves() {
    let t = T::start().await;
    t.board("AA").await;
    let h = habit("bob", "Run");
    t.bob().call(SaveHabit { habit: h }).await.unwrap();
    let to_bob = || Values { assignee: Some("bob".into()), ..Default::default() };
    t.with("AA", "open", to_bob()).await;
    t.with("AA", "closed", Values { status: Some("done".into()), ..to_bob() }).await;
    t.with("AA", "repeats", Values { due_on: Some("2030-01-01".into()), repeats: Some("FREQ=DAILY".into()), ..to_bob() }).await;
    t.k.workspace().remove_member(user("the owner"), user("bob")).await.unwrap();
    // Closed before the event was handled: the next one is for nobody.
    t.asha().call(change("AA-3", status("done"))).await.unwrap();
    assert_eq!(t.get("AA-4").await.info.ticket.assignee_id, None);
    t.pass(60_000).await;
    t.work().await;
    let a = async |n: &str| t.get(n).await.info.ticket.assignee_id;
    assert_eq!((a("AA-1").await, a("AA-2").await), (None, Some(user("bob"))));
    assert_eq!(t.activity("AA-1").await[0], format!("changed automatic assignee:{}>", user("bob")));
    assert_eq!((t.count("habit WHERE archived = 1").await, t.get("AA-1").await.watchers), (1, vec![user("asha")]));
    // Something else about a ticket that is still theirs can be changed.
    t.asha().call(change("AA-2", Values { priority: Some("low".into()), ..Default::default() })).await.unwrap();
    // They came back before the event was handled.
    t.bob().call(Start {}).await.unwrap();
    t.asha().call(change("AA-1", to_bob())).await.unwrap();
    t.k.workspace().remove_member(user("the owner"), user("bob")).await.unwrap();
    t.bob().call(Start {}).await.unwrap();
    t.work().await;
    assert_eq!(a("AA-1").await, Some(user("bob")));
}

#[tokio::test]
async fn a_space_is_deleted() {
    let t = T::start().await;
    let home = t.k.space("home").await;
    let at_home = t.k.as_user("asha").in_space("home");
    at_home.call(CreateBoard { name: "Home".into(), prefix: "HO".into(), mode: "todo".into() }).await.unwrap();
    at_home.call(SaveHabit { habit: habit("asha", "Run") }).await.unwrap();
    t.board("AA").await;
    for b in ["HO", "AA"] { t.ticket(b, "x").await; }
    t.k.workspace().delete_space(user("the owner"), home).await.unwrap();
    t.work().await;
    t.k.workspace().finish_deleting().await.unwrap();
    t.work().await;
    assert_eq!((t.count("board").await, t.count("ticket").await, t.count("habit").await, t.count("counter").await), (1, 1, 0, 1));
    assert_eq!(t.get("AA-1").await.info.ticket.title, "x");
}

#[tokio::test]
async fn the_nightly_clean_up() {
    let t = T::start().await;
    let b = t.board("AA").await;
    let id = t.ticket("AA", "x").await.ticket.id;
    let row = |n: &str| TicketFileRow { ticket_id: id, id: Id::derived("f", n), name: n.into(), kind: "text/plain".into(), size: 3, file: None, added_by: user("asha"), added_at: 0 };
    for n in ["sent", "lost", "new"] { t.asha().call(Attach { file: row(n), remove: false }).await.unwrap(); }
    let sent = t.get("AA-1").await.files.into_iter().find(|f| f.name == "sent").unwrap();
    let place = twodb_kernel::FileOf { workspace: t.k.workspace().id(), user: user("asha"), table: "tacktick__ticket_file".into(), key: vec![id.to_string(), sent.id.to_string()], file: sent.file.unwrap() };
    let link = t.k.kernel().upload_link(place, 3, "text/plain").await.unwrap();
    t.k.files().upload(&link, b"abc".to_vec()).unwrap();
    t.sql(&format!("UPDATE tacktick__ticket_file SET added_at = {} WHERE name <> 'new'", now() - 8 * DAY)).await;
    // More than are deleted in one go.
    t.sql(&format!("WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 450) INSERT INTO tacktick__activity(id, ticket_id, automatic, action, changes, at) SELECT printf('%026d', i), '{id}', 0, 'changed', '[]', {} FROM n", now() - 731 * DAY)).await;
    // The job of a deleted board was given up.
    let gone = t.board("BB").await;
    t.ticket("BB", "y").await;
    t.asha().call(DeleteBoard { id: gone.board.id }).await.unwrap();
    t.sql("UPDATE _kernel_job SET state = 3 WHERE name = 'tacktick.clear'").await;
    t.night().await;
    let mut names: Vec<_> = t.get("AA-1").await.files.into_iter().map(|f| f.name).collect();
    names.sort();
    assert_eq!((names, t.count("activity").await, t.count("ticket").await, t.count("counter").await), (vec!["new".into(), "sent".into()], 1, 1, 1));
    let _ = b;
}
