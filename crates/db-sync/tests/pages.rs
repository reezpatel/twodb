//! A sync in parts, and rows that are too old for devices.
mod common;
use common::*;
use db_sync::*;
use std::time::Duration;

fn notes(minimum: u64, version: u64) -> Schema {
    Schema::new().label("space").table(Table::new("note", &["id"]).text("title").version(version).minimum(minimum))
}
fn window(ms: u64) -> Schema {
    Schema::new()
        .label("space")
        .table(Table::new("bill", &["id"]).integer("at").text("title").window("at", Duration::from_millis(ms)))
        .table(Table::new("line", &["bill", "n"]).text("x").parent("bill", "bill"))
}
fn one(w: &mut World, p: &mut Phone) -> Outcome {
    let request = p.d.request().unwrap();
    let reply = w.hub.handle(&p.user, &request).unwrap();
    p.d.receive(&reply).unwrap()
}

#[test]
fn a_first_sync_goes_on_where_it_stopped() {
    let mut w = World::with(notes(0, 0));
    w.hub.conn().execute_batch("WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1000) INSERT INTO note(id,title) SELECT 'n'||i,'some text' FROM n").unwrap();
    w.hub.set_page(2000);
    let mut a = w.phone("asha");
    let mut before = 0;
    for page in 0.. {
        match one(&mut w, &mut a) {
            Outcome::Repeat => panic!(),
            Outcome::Done(_) => {
                assert!(page > 5, "{page}");
                break;
            }
            Outcome::More(r) => assert!(r.changed.contains("note")),
        }
        assert!(a.d.is_partial());
        let count: i64 = a.get("SELECT count(*) FROM note").parse().unwrap();
        assert!(count > before && count < before + 200, "{before} {count}");
        before = count;
        if page == 3 {
            // Restarted, and meanwhile somebody changes a row that was sent and one that was not.
            w.update_phone(&mut a, 0, notes(0, 0));
            assert!(a.d.is_partial());
            w.hub.conn().execute_batch("UPDATE note SET title='new' WHERE id IN('n1','n1000'); DELETE FROM note WHERE id IN('n2','n999')").unwrap();
            a.run("UPDATE note SET title='mine' WHERE id='n3'; INSERT INTO note(id) VALUES('added')");
        }
    }
    assert!(!a.d.is_partial());
    let all = "SELECT id,title FROM note ORDER BY id";
    assert_eq!(a.get(all), w.get(all));
    assert_eq!(w.get("SELECT count(*),sum(title='new'),sum(title='mine') FROM note"), "999|2|1");
}

#[test]
fn old_rows_stay_until_the_new_ones_are_there() {
    let mut w = World::with(notes(0, 0));
    w.hub.conn().execute_batch("WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<100) INSERT INTO note(id,title) SELECT 'n'||i,'t' FROM n").unwrap();
    let mut a = w.phone("asha");
    w.sync(&mut a);
    w.hub.conn().execute_batch("DELETE FROM note WHERE id='n1'").unwrap();
    w.hub.trim(0).unwrap(); // so everything is sent again
    w.hub.set_page(100);
    while let Outcome::More(_) = one(&mut w, &mut a) {
        assert_eq!(a.get("SELECT count(*) FROM note"), "100");
    }
    assert_eq!(a.get("SELECT count(*),min(id) FROM note"), "99|n10");
}

#[test]
fn a_page_never_leaves_a_child_alone() {
    let mut w = World::new();
    let mut a = w.phone("asha");
    w.hub.conn().execute_batch("INSERT INTO ticket(id,space) VALUES('t','home'); INSERT INTO ticket_tag(ticket,tag) VALUES('t','x')").unwrap();
    w.sync(&mut a);
    w.hub.set_page(1);
    // The tag is before its ticket in the history.
    w.hub.conn().execute_batch("INSERT INTO ticket_tag(ticket,tag) VALUES('t','y'); INSERT INTO item(id) VALUES('i'),('j'); UPDATE ticket SET space='work'").unwrap();
    loop {
        let r = one(&mut w, &mut a);
        assert_eq!(a.get("SELECT count(*) FROM ticket_tag WHERE ticket NOT IN(SELECT id FROM ticket)"), "0");
        if let Outcome::Done(_) = r {
            break;
        }
    }
    assert_eq!(a.get("SELECT count(*) FROM ticket_tag"), "2");
}

#[test]
fn devices_keep_only_recent_rows() {
    let mut w = World::with(window(100_000));
    let now = || w.time.clock(0)();
    let (new, old) = (now() - 10_000, now() - 200_000);
    w.hub.conn().execute_batch(&format!("INSERT INTO bill(id,at) VALUES('new',{new}),('old',{old}); INSERT INTO line(bill,n) VALUES('new','1'),('old','1')")).unwrap();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    let bills = "SELECT (SELECT group_concat(id) FROM(SELECT id FROM bill ORDER BY id)),(SELECT group_concat(bill) FROM(SELECT bill FROM line ORDER BY bill))";
    w.sync(&mut a);
    w.sync(&mut b);
    assert_eq!(a.get(bills), "new|new");
    // A change to an old row reaches nobody; a new date brings all of it.
    w.hub.conn().execute_batch("UPDATE bill SET title='x' WHERE id='old'").unwrap();
    w.sync(&mut a);
    assert_eq!(a.get(bills), "new|new");
    w.hub.conn().execute_batch(&format!("UPDATE bill SET at={new} WHERE id='old'")).unwrap();
    w.sync(&mut a);
    assert_eq!(a.get(bills), "new,old|new,old");
    // Moved back by a device: gone everywhere, but not on the hub.
    a.run(&format!("UPDATE bill SET at={old} WHERE id='old'"));
    w.all(&mut [&mut a, &mut b]);
    assert_eq!((a.get(bills), b.get(bills), w.get(bills)), ("new|new".into(), "new|new".into(), "new,old|new,old".into()));

    // Time passes, without any change. An unsent edit is still sent.
    a.run("INSERT INTO line(bill,n,x) VALUES('new','2','added')");
    w.time.pass(200_000);
    let r = w.sync(&mut b);
    assert_eq!(b.get(bills), "null|null");
    assert!(r.changed.contains("bill") && r.changed.contains("line"));
    w.all(&mut [&mut a]);
    assert_eq!((a.get(bills), w.get("SELECT x FROM line WHERE n='2'")), ("null|null".into(), "added".into()));
    assert_eq!(w.sync(&mut a), Report::default());

    // Longer: old rows are downloaded. Shorter: they go.
    w.update_hub(window(10_000_000));
    w.sync(&mut b);
    assert_eq!(b.get(bills), "new,old|new,new,old");
    w.update_hub(window(100_000));
    w.sync(&mut b);
    assert_eq!(b.get(bills), "null|null");
}

#[test]
fn an_app_can_be_too_old() {
    let mut w = World::with(notes(0, 1));
    let mut a = w.phone_with("asha", 0, notes(0, 1));
    w.hub.conn().execute("INSERT INTO note(id) VALUES('n')", []).unwrap();
    w.sync(&mut a);
    w.update_hub(notes(2, 2));
    a.run("UPDATE note SET title='offline'");
    assert_eq!(w.sync(&mut a).waiting, [Waiting { table: "note".into(), reason: Reason::AppOutdated }]);
    assert_eq!((w.get("SELECT title FROM note"), a.get("SELECT title FROM note"), a.d.has_unsent().unwrap()), ("".into(), "offline".into(), true));
    w.hub.conn().execute("INSERT INTO note(id) VALUES('missed')", []).unwrap();
    w.sync(&mut a);
    w.update_phone(&mut a, 0, notes(0, 2));
    assert_eq!(w.sync(&mut a).waiting, []);
    w.sync(&mut a);
    assert_eq!((w.get("SELECT title FROM note WHERE id='n'"), a.get("SELECT count(*) FROM note")), ("offline".into(), "2".into()));
}

#[test]
fn a_table_can_pause() {
    let mut w = World::new();
    let mut a = w.phone("asha");
    w.hub.conn().execute_batch("INSERT INTO ticket(id,space) VALUES('t','work'); INSERT INTO item(id) VALUES('i')").unwrap();
    w.sync(&mut a);
    w.hub.pause(["ticket".to_string()]);
    a.run("UPDATE ticket SET title='offline'; UPDATE item SET qty=5");
    let mut waiting: Vec<_> = w.sync(&mut a).waiting.into_iter().map(|w| (w.table, w.reason)).collect();
    waiting.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(waiting, [("ticket".to_string(), Reason::Paused), ("ticket_tag".to_string(), Reason::Paused)]);
    w.hub.conn().execute("INSERT INTO ticket(id,space) VALUES('u','work')", []).unwrap();
    w.sync(&mut a);
    assert_eq!((w.get("SELECT title,(SELECT qty FROM item) FROM ticket WHERE id='t'"), a.get("SELECT count(*) FROM ticket")), ("|5".into(), "1".into()));
    w.hub.pause([]);
    w.sync(&mut a);
    w.sync(&mut a);
    assert_eq!((w.get("SELECT title FROM ticket WHERE id='t'"), a.get("SELECT count(*) FROM ticket")), ("offline".into(), "2".into()));
}

#[test]
fn history_is_kept_for_some_time() {
    let mut w = World::with(notes(0, 0));
    let (hour, days) = (3_600_000, |n: u64| Duration::from_secs(n * 24 * 3600));
    let mut a = w.phone("asha");
    let add = |w: &World, i: i64| w.hub.conn().execute("INSERT INTO note(id) VALUES(?1)", [format!("n{i}")]).unwrap();
    add(&w, 0);
    w.sync(&mut a);
    for i in 1..24 * 40 {
        w.time.pass(hour);
        if i % 24 == 0 {
            add(&w, i);
        }
        w.hub.trim_older(days(30)).unwrap();
    }
    let kept: i64 = w.get("SELECT count(*) FROM _sync_log").parse().unwrap();
    assert!((29..=31).contains(&kept), "{kept}");
    assert!(w.get("SELECT count(*) FROM _sync_mark").parse::<i64>().unwrap() < 35);
    w.sync(&mut a);
    assert_eq!(a.get("SELECT count(*) FROM note"), w.get("SELECT count(*) FROM note"));
}

#[test]
fn a_child_that_was_sent_brings_its_parent() {
    let mut w = World::with(window(100_000));
    let now = w.time.clock(0)();
    w.hub.conn().execute_batch(&format!("WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<50) INSERT INTO bill(id,at) SELECT 'b'||i,{now} FROM n")).unwrap();
    w.hub.set_page(50);
    let mut a = w.phone("asha");
    assert!(matches!(one(&mut w, &mut a), Outcome::More(_)));
    // The user knows this bill from elsewhere; the device does not have it yet.
    a.run("INSERT INTO line(bill,n) VALUES('b50','1')");
    assert!(matches!(one(&mut w, &mut a), Outcome::More(_)));
    assert_eq!(a.get("SELECT (SELECT count(*) FROM line),(SELECT count(*) FROM bill WHERE id='b50')"), "1|1");
}
