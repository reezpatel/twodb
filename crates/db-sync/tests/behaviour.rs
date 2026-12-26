//! What plugins rely on, one test per rule.
mod common;
use common::*;
use db_sync::*;

fn ticket(w: &mut World, a: &mut Phone, b: &mut Phone) {
    a.run("INSERT INTO ticket(id,space,title,status) VALUES('t1','work','one','todo')");
    w.all(&mut [a, b]);
}

#[test]
fn edits_to_different_columns_are_both_kept() {
    let mut w = World::new();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    ticket(&mut w, &mut a, &mut b);
    a.run("UPDATE ticket SET title='renamed'");
    b.run("UPDATE ticket SET status='done'");
    w.all(&mut [&mut a, &mut b]);
    for p in [&a, &b] {
        assert_eq!(p.get("SELECT title,status FROM ticket"), "renamed|done");
    }
}

#[test]
fn the_latest_edit_wins_in_any_sync_order() {
    for later_syncs_first in [true, false] {
        let mut w = World::new();
        let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
        ticket(&mut w, &mut a, &mut b);
        a.run("UPDATE ticket SET title='z1'; UPDATE ticket SET title='z2'; UPDATE ticket SET title='zzz-early'");
        w.time.pass(10);
        b.run("UPDATE ticket SET title='aaa-latest'");
        if later_syncs_first { w.all(&mut [&mut b, &mut a]) } else { w.all(&mut [&mut a, &mut b]) }
        for p in [&a, &b] {
            assert_eq!(p.get("SELECT title FROM ticket"), "aaa-latest");
        }
    }
}

#[test]
fn a_wrong_clock_does_not_matter() {
    let mut w = World::new();
    let mut a = w.phone("asha");
    let mut b = w.phone_with_clock("ben", 86_400_000);
    ticket(&mut w, &mut a, &mut b);
    b.run("UPDATE ticket SET title='early'");
    w.time.pass(10);
    a.run("UPDATE ticket SET title='latest'");
    w.all(&mut [&mut a, &mut b]);
    assert_eq!(w.get("SELECT title FROM ticket"), "latest");
}

#[test]
fn delete_beats_a_concurrent_edit_and_the_id_can_be_used_again() {
    let mut w = World::new();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    ticket(&mut w, &mut a, &mut b);
    a.run("DELETE FROM ticket");
    b.run("UPDATE ticket SET title='edit'");
    w.all(&mut [&mut b, &mut a]);
    assert_eq!(format!("{}{}{}", a.get("SELECT count(*) FROM ticket"), b.get("SELECT count(*) FROM ticket"), w.get("SELECT count(*) FROM ticket")), "000");
    a.run("INSERT INTO ticket(id,space,title) VALUES('t1','work','again')");
    w.all(&mut [&mut a, &mut b]);
    assert_eq!(b.get("SELECT title FROM ticket"), "again");
}

#[test]
fn tags_sums_and_highest_values_merge() {
    let mut w = World::new();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    ticket(&mut w, &mut a, &mut b);
    a.run("INSERT INTO item(id,qty,hi) VALUES('i',10,50)");
    w.all(&mut [&mut a, &mut b]);
    a.run("INSERT INTO ticket_tag VALUES('t1','urgent',NULL); UPDATE item SET qty=qty-1, hi=120");
    b.run("INSERT INTO ticket_tag VALUES('t1','client',NULL); UPDATE item SET qty=qty-2, hi=100; UPDATE item SET hi=105");
    w.all(&mut [&mut a, &mut b]);
    for p in [&a, &b] {
        assert_eq!(p.get("SELECT group_concat(tag) FROM (SELECT tag FROM ticket_tag ORDER BY tag)"), "client,urgent");
        assert_eq!(p.get("SELECT qty,hi FROM item"), "7|120");
    }
}

#[test]
fn both_start_the_same_chat_offline() {
    let mut w = World::new();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    let start = |me: &str, other: &str| format!("INSERT INTO conv(id,title) VALUES('dm','hi'); INSERT INTO member(conv,user) VALUES('dm','{me}'),('dm','{other}')");
    a.run(&start("asha", "ben"));
    b.run(&start("ben", "asha"));
    w.all(&mut [&mut a, &mut b]);
    for p in [&a, &b] {
        assert_eq!(p.get("SELECT (SELECT count(*) FROM conv),(SELECT count(*) FROM member)"), "1|2");
    }
}

#[test]
fn private_rows_never_reach_others() {
    let mut w = World::new();
    let (mut a, mut mac, mut b) = (w.phone("asha"), w.phone("asha"), w.phone("ben"));
    a.run("INSERT INTO bookmark(id,owner,url) VALUES('b1','asha','http://secret'); INSERT INTO conv(id) VALUES('c1'); INSERT INTO member(conv,user) VALUES('c1','asha');
           INSERT INTO message(id,conv,sender,body) VALUES('m1','c1','asha','top secret')");
    w.all(&mut [&mut a, &mut mac, &mut b]);
    let count = "SELECT (SELECT count(*) FROM bookmark),(SELECT count(*) FROM conv),(SELECT count(*) FROM member),(SELECT count(*) FROM message)";
    assert_eq!(mac.get(count), "1|1|1|1");
    assert_eq!(b.get(count), "0|0|0|0");
    a.run("DELETE FROM bookmark");
    w.sync(&mut a);
    assert_eq!(w.sync(&mut b), Report::default());
    w.sync(&mut mac);
    assert_eq!(mac.get("SELECT count(*) FROM bookmark"), "0");
}

#[test]
fn joining_leaving_and_rejoining_a_chat() {
    let mut w = World::new();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    a.run("INSERT INTO conv(id) VALUES('c'); INSERT INTO member(conv,user) VALUES('c','asha'); INSERT INTO message(id,conv,sender,body) VALUES('m1','c','asha','old')");
    w.all(&mut [&mut a, &mut b]);
    a.run("INSERT INTO member(conv,user) VALUES('c','ben')");
    w.all(&mut [&mut a, &mut b]);
    assert_eq!(b.get("SELECT id FROM message"), "m1");
    b.run("INSERT INTO message(id,conv,sender,body) VALUES('m2','c','ben','offline')");
    a.run("DELETE FROM member WHERE user='ben'; INSERT INTO message(id,conv,sender,body) VALUES('m3','c','asha','after')");
    w.sync(&mut a);
    let r = w.sync(&mut b);
    assert_eq!(r.refused, [Refused { table: "message".into(), id: vec!["m2".into()], code: "".into(), message: "".into() }]);
    assert_eq!(b.get("SELECT (SELECT count(*) FROM message),(SELECT count(*) FROM conv)"), "0|0");
    w.sync(&mut a);
    assert_eq!(a.get("SELECT group_concat(id) FROM (SELECT id FROM message ORDER BY id)"), "m1,m3");
    a.run("INSERT INTO member(conv,user) VALUES('c','ben')");
    w.all(&mut [&mut a, &mut b]);
    assert_eq!(b.get("SELECT group_concat(id) FROM (SELECT id FROM message ORDER BY id)"), "m1,m3");
}

#[test]
fn changes_that_are_not_allowed_are_refused_and_undone() {
    let mut w = World::new();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    a.run("INSERT INTO account(id,owner,name) VALUES('ac','asha','Savings')");
    w.all(&mut [&mut a, &mut b]);
    for sql in ["UPDATE account SET name='hacked'", "UPDATE account SET owner='ben'", "DELETE FROM account"] {
        b.run(sql);
        assert_eq!(w.sync(&mut b).refused.len(), 1, "{sql}");
        for c in [w.hub.conn(), b.d.conn()] {
            assert_eq!(query(c, "SELECT owner,name FROM account"), "asha|Savings", "{sql}");
        }
    }
    b.run("INSERT INTO account(id,owner,name) VALUES('ac2','asha','forged')");
    assert_eq!(w.sync(&mut b).refused.len(), 1);
    assert_eq!(b.get("SELECT count(*) FROM account"), "1");
    a.run("UPDATE account SET name='Savings 2'");
    w.all(&mut [&mut a, &mut b]);
    assert_eq!(b.get("SELECT name FROM account"), "Savings 2");
}

#[test]
fn a_refused_delete_brings_children_back() {
    let mut s = Schema::new();
    s = s.table(Table::new("ticket", &["id"]).integer("locked").rule("r.locked=0")).table(Table::new("tag", &["ticket", "tag"]).parent("ticket", "ticket")).label("space");
    let mut w = World::with(s);
    let mut a = w.phone("asha");
    a.run("INSERT INTO ticket(id) VALUES('t'); INSERT INTO tag(ticket,tag) VALUES('t','one'),('t','two')");
    w.sync(&mut a);
    w.hub.conn().execute("UPDATE ticket SET locked=1", []).unwrap();
    a.run("DELETE FROM ticket");
    assert_eq!(a.get("SELECT count(*) FROM tag"), "0");
    assert_eq!(w.sync(&mut a).refused.len(), 1);
    assert_eq!(a.get("SELECT (SELECT locked FROM ticket),(SELECT count(*) FROM tag)"), "1|2");
}

#[test]
fn values_set_by_the_server_reach_everyone() {
    let mut w = World::new();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    ticket(&mut w, &mut a, &mut b);
    w.hub.conn().execute("UPDATE ticket SET number=1", []).unwrap();
    w.all(&mut [&mut a, &mut b]);
    assert_eq!(a.get("SELECT number FROM ticket") + &b.get("SELECT number FROM ticket"), "11");
}

#[test]
fn changing_the_selected_spaces() {
    let mut w = World::new();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    a.d.select("space", &["work", "home"]).unwrap();
    a.run("INSERT INTO ticket(id,space) VALUES('w','work'),('h','home'); INSERT INTO ticket_tag(ticket,tag) VALUES('w','x'),('h','y')");
    w.all(&mut [&mut a, &mut b]);
    let all = "SELECT group_concat(id||(SELECT tag FROM ticket_tag WHERE ticket=id)) FROM ticket";
    assert_eq!(b.get(all), "wx");
    b.d.select("space", &["home"]).unwrap();
    w.sync(&mut b);
    assert_eq!(b.get(all), "hy");
    w.sync(&mut a);
    assert_eq!(a.get("SELECT count(*) FROM ticket"), "2");
}

#[test]
fn a_lost_reply_does_not_apply_edits_twice() {
    let mut w = World::new();
    let mut a = w.phone("asha");
    a.run("INSERT INTO item(id,qty) VALUES('i',10)");
    w.sync(&mut a);
    a.run("UPDATE item SET qty=qty-1");
    for _ in 0..3 {
        let request = a.d.request().unwrap();
        w.hub.handle("asha", &request).unwrap(); // the reply never arrives
        a.run("UPDATE item SET qty=qty-1");
    }
    w.sync(&mut a);
    w.sync(&mut a);
    assert_eq!(w.get("SELECT qty FROM item") + "/" + &a.get("SELECT qty FROM item"), "6/6");
}

#[test]
fn history_can_be_trimmed_without_losing_unsent_edits() {
    let mut w = World::new();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    ticket(&mut w, &mut a, &mut b);
    b.run("UPDATE ticket SET status='offline edit'");
    for i in 0..50 {
        w.hub.conn().execute("INSERT INTO item(id) VALUES(?1)", [format!("i{i}")]).unwrap();
    }
    w.hub.conn().execute("DELETE FROM item WHERE id='i3'", []).unwrap();
    w.hub.trim(5).unwrap();
    w.all(&mut [&mut a, &mut b]);
    for p in [&a, &b] {
        assert_eq!(p.get("SELECT status,(SELECT count(*) FROM item) FROM ticket"), "offline edit|49");
    }
}

#[test]
fn devices_recover_after_the_hub_was_restored_from_a_backup() {
    let mut w = World::new();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    ticket(&mut w, &mut a, &mut b);
    let mut backup = memory();
    rusqlite::backup::Backup::new(w.hub.conn(), &mut backup).unwrap().run_to_completion(1000, std::time::Duration::ZERO, None).unwrap();
    a.run("INSERT INTO item(id) VALUES('after-backup')");
    w.all(&mut [&mut a, &mut b]);
    b.run("UPDATE ticket SET title='unsent'");
    w.hub = Hub::open_with_clock(backup, schema(), w.time.clock(0)).unwrap();
    w.hub.restored().unwrap();
    w.all(&mut [&mut a, &mut b]);
    for p in [&a, &b] {
        assert_eq!(p.get("SELECT title,(SELECT count(*) FROM item) FROM ticket"), "unsent|0");
    }
}

#[test]
fn a_failing_trigger_or_bad_id_is_an_ordinary_error() {
    let w = World::new();
    let a = w.phone("asha");
    a.run("INSERT INTO item(id) VALUES('x')");
    for sql in ["UPDATE item SET id='y'", "INSERT INTO item(id) VALUES('')", "INSERT INTO item(id) VALUES('a'||char(31))"] {
        assert!(a.d.conn().execute(sql, []).is_err(), "{sql}");
    }
}

#[test]
fn leaving_deleting_and_rejoining_in_one_go() {
    let mut w = World::new();
    let mut a = w.phone("asha");
    a.run("INSERT INTO conv(id) VALUES('c'); INSERT INTO member(conv,user) VALUES('c','asha'); INSERT INTO message(id,conv,sender) VALUES('m','c','asha')");
    w.sync(&mut a);
    a.run("DELETE FROM member; DELETE FROM message; INSERT INTO member(conv,user) VALUES('c','asha')");
    w.sync(&mut a);
    assert_eq!(a.get("SELECT count(*) FROM message"), w.get("SELECT count(*) FROM message"));
}

#[test]
fn after_a_restore_an_older_edit_still_loses() {
    let mut w = World::new();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    ticket(&mut w, &mut a, &mut b);
    let mut backup = memory();
    rusqlite::backup::Backup::new(w.hub.conn(), &mut backup).unwrap().run_to_completion(1000, std::time::Duration::ZERO, None).unwrap();
    for i in 0..50 {
        w.hub.conn().execute("INSERT INTO item(id) VALUES(?1)", [format!("i{i}")]).unwrap();
    }
    w.all(&mut [&mut a, &mut b]); // both have now seen higher numbers than the backup contains
    b.run("UPDATE ticket SET title='older'");
    w.hub = Hub::open_with_clock(backup, schema(), w.time.clock(0)).unwrap();
    w.hub.restored().unwrap();
    w.time.pass(10);
    a.run("UPDATE ticket SET title='newer'");
    w.all(&mut [&mut a, &mut b]);
    for p in [&a, &b] {
        assert_eq!(p.get("SELECT title FROM ticket"), "newer");
    }
}

#[test]
fn an_edit_during_a_slow_sync_survives_after_the_history_is_gone() {
    let mut w = World::new();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    ticket(&mut w, &mut a, &mut b);
    a.run("UPDATE ticket SET title='first'");
    let request = a.d.request().unwrap();
    a.run("UPDATE ticket SET title='second'");
    w.time.pass(5000); // the first request is slow, so its edit seems newer than it is
    let reply = w.hub.handle("asha", &request).unwrap();
    assert!(matches!(a.d.receive(&reply).unwrap(), Outcome::Done(_)));
    w.hub.trim(0).unwrap();
    w.all(&mut [&mut a, &mut b]);
    for p in [&a, &b] {
        assert_eq!(p.get("SELECT title FROM ticket"), "second");
    }
}

/// Deleted, sent without an answer, and added again before the next sync: the answer to the first must not take the new row along.
#[test]
fn a_row_added_again_after_a_lost_reply_stays() {
    // Whether the hub got the first request.
    for arrived in [true, false] {
        let mut w = World::new();
        let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
        a.run("INSERT INTO ticket(id,space,title,status) VALUES('t1','work','one','todo'); INSERT INTO ticket_tag(ticket,tag) VALUES('t1','red'),('t1','blue')");
        w.all(&mut [&mut a, &mut b]);
        a.run("DELETE FROM ticket_tag WHERE tag='red'");
        let request = a.d.request().unwrap();
        if arrived {
            w.hub.handle("asha", &request).unwrap();
        }
        a.run("INSERT INTO ticket_tag(ticket,tag) VALUES('t1','red')");
        w.all(&mut [&mut a, &mut b]);
        for p in [&a, &b] {
            assert_eq!(p.get("SELECT tag FROM ticket_tag ORDER BY tag"), "blue ; red", "{arrived}");
        }
        // The same with a parent. The new one has only its new children.
        a.run("DELETE FROM ticket");
        let request = a.d.request().unwrap();
        if arrived {
            w.hub.handle("asha", &request).unwrap();
        }
        a.run("INSERT INTO ticket(id,space,title,status) VALUES('t1','work','two','todo'); INSERT INTO ticket_tag(ticket,tag) VALUES('t1','new'); UPDATE ticket SET status='done'");
        w.all(&mut [&mut a, &mut b]);
        for p in [&a, &b] {
            assert_eq!(p.get("SELECT title,status FROM ticket"), "two|done", "{arrived}");
            assert_eq!(p.get("SELECT tag FROM ticket_tag"), "new", "{arrived}");
        }
        assert!(!a.d.has_unsent().unwrap());
    }
}

/// What was sent without an answer is sent again as it was, also after a restart. Otherwise the hub would see half of what belongs
/// together, or a new row that names one it does not have yet.
#[test]
fn a_batch_is_repeated_as_it_was() {
    let mut w = World::new();
    let mut a = w.phone("asha");
    a.run("INSERT INTO ticket(id,space,title,status) VALUES('t1','work','one','todo'); INSERT INTO item(id,name,qty) VALUES('i1','nails',5)");
    // Never arrives.
    a.d.request().unwrap();
    a.run("UPDATE ticket SET title='two', status='done'; UPDATE item SET name='screws', qty=qty+2; INSERT INTO ticket(id,space,title,status) VALUES('t2','work','later','todo')");
    let mut a = Phone { d: Device::open_with_clock(a.d.into_conn(), w.schema.clone(), w.time.clock(0)).unwrap(), ..a };
    loop {
        let request = a.d.request().unwrap();
        let reply = w.hub.handle("asha", &request).unwrap();
        if !matches!(a.d.receive(&reply).unwrap(), Outcome::Repeat) {
            break;
        }
    }
    assert_eq!(w.get("SELECT id,title,status FROM ticket"), "t1|one|todo");
    assert_eq!(w.get("SELECT name,qty FROM item"), "nails|5");
    assert_eq!(a.get("SELECT id,title,status FROM ticket ORDER BY id"), "t1|two|done ; t2|later|todo");
    // Then the rest, with the sum counted once.
    w.sync(&mut a);
    assert_eq!(w.get("SELECT id,title,status FROM ticket ORDER BY id"), "t1|two|done ; t2|later|todo");
    assert_eq!((w.get("SELECT name,qty FROM item"), a.get("SELECT name,qty FROM item")), ("screws|7".into(), "screws|7".into()));
    assert_eq!(a.get("SELECT count(*) FROM _sync_sent"), "0");
}

/// A message that was taken back before it arrived is never sent, unless something else that is sent names it.
#[test]
fn what_was_deleted_since_is_not_sent_again() {
    let mut w = World::with(Schema::new().label("space").table(Table::new("line", &["id"]).text("bill").rule("EXISTS(SELECT 1 FROM bill b WHERE b.id=r.bill)")).table(Table::new("bill", &["id"]).text("text").text("of")));
    let mut a = w.phone("asha");
    a.run("INSERT INTO bill(id,text,of) VALUES('old','old','')");
    w.sync(&mut a);
    a.run("INSERT INTO bill(id,text,of) VALUES('b-1','secret',''),('b-2','needed','see b-3'),('b-3','too',''),('b-4','again',''); INSERT INTO line(id,bill) VALUES('l','b-2'); UPDATE bill SET text='edited' WHERE id='old'");
    a.d.request().unwrap();
    a.run("DELETE FROM bill WHERE id<>'b-4'; DELETE FROM bill WHERE id='b-4'; INSERT INTO bill(id,text,of) VALUES('b-4','new','')");
    let sent = |a: &mut Phone, w: &mut World| loop {
        let request = a.d.request().unwrap();
        let reply = w.hub.handle("asha", &request).unwrap();
        match a.d.receive(&reply).unwrap() {
            Outcome::Repeat => {}
            Outcome::Done(r) | Outcome::More(r) => break r,
        }
    };
    assert_eq!(sent(&mut a, &mut w).refused, []);
    assert_eq!(w.get("SELECT id,text FROM bill ORDER BY id"), "b-2|needed ; b-3|too ; b-4|again ; old|old");
    assert_eq!(sent(&mut a, &mut w).refused, []);
    assert_eq!(w.get("SELECT id,text FROM bill"), "b-4|new");
    assert_eq!((w.get("SELECT * FROM line"), a.get("SELECT id,text FROM bill")), (a.get("SELECT * FROM line"), "b-4|new".into()));
    // Nothing is left of a batch that was deleted completely, and it is confirmed all the same.
    a.run("INSERT INTO bill(id,text,of) VALUES('b-5','secret','')");
    a.d.request().unwrap();
    a.run("DELETE FROM bill WHERE id='b-5'");
    w.sync(&mut a);
    w.sync(&mut a);
    assert_eq!(w.get("SELECT count(*) FROM bill"), "1");
    assert!(!a.d.has_unsent().unwrap());
}
