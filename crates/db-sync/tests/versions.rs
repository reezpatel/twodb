//! Hub and apps have different tables and columns. They are matched by name.
mod common;
use common::*;
use db_sync::*;

fn note() -> Table {
    Table::new("note", &["id"]).text("title")
}
fn waiting(r: &Report) -> Vec<(&str, Reason)> {
    let mut v: Vec<_> = r.waiting.iter().map(|w| (w.table.as_str(), w.reason)).collect();
    v.sort_by_key(|x| x.0);
    v
}

#[test]
fn an_app_may_have_only_its_own_tables_in_any_order() {
    let bill = || Table::new("bill", &["id"]).text("payee").integer("cents");
    let mail = || Table::new("mail", &["id"]).text("subject").integer("size");
    let mut w = World::with(Schema::new().label("space").table(mail()).table(bill()).table(note()));
    let mut finance = w.phone_with("asha", 0, Schema::new().label("space").table(Table::new("bill", &["id"]).integer("cents").text("payee")));
    let mut post = w.phone_with("asha", 0, Schema::new().label("space").table(note()).table(mail()));
    finance.run("INSERT INTO bill(id,payee,cents) VALUES('b1','power',900)");
    post.run("INSERT INTO mail(id,subject,size) VALUES('m1','hello',12)");
    w.all(&mut [&mut finance, &mut post]);
    finance.run("UPDATE bill SET cents=950");
    w.hub.conn().execute_batch("UPDATE mail SET size=13; INSERT INTO bill(id,payee,cents) VALUES('b2','water',5)").unwrap();
    w.all(&mut [&mut finance, &mut post]);
    assert_eq!(w.get("SELECT * FROM bill ORDER BY id"), "b1|power|950|1 ; b2|water|5|2");
    assert_eq!(finance.get("SELECT id,payee,cents FROM bill ORDER BY id"), "b1|power|950 ; b2|water|5");
    assert_eq!(post.get("SELECT id,subject,size FROM mail"), "m1|hello|13");
}

#[test]
fn an_old_app_works_with_a_new_hub_and_catches_up_after_its_update() {
    let v1 = || Schema::new().label("space").table(note());
    let v2 = || Schema::new().label("space").table(Table::new("extra", &["id"])).table(Table::new("note", &["id"]).nullable("due", Type::Text).text("title"));
    let mut w = World::with(v1());
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    a.run("INSERT INTO note(id,title) VALUES('n','one')");
    w.all(&mut [&mut a, &mut b]);
    w.update_hub(v2());
    w.hub.conn().execute_batch("UPDATE note SET due='mon'; INSERT INTO extra(id) VALUES('e')").unwrap();
    a.run("UPDATE note SET title='two'");
    b.run("INSERT INTO note(id,title) VALUES('m','offline')");
    assert_eq!(w.sync(&mut a).waiting, []);
    w.update_phone(&mut b, 0, v2()); // updated before it could send its new note
    w.all(&mut [&mut b, &mut a]);
    for c in [w.hub.conn(), b.d.conn()] {
        assert_eq!(query(c, "SELECT title,due,(SELECT id FROM extra) FROM note ORDER BY id"), "offline|null|e ; two|mon|e");
    }
    assert_eq!(a.get("SELECT title FROM note ORDER BY id"), "offline ; two");
}

#[test]
fn only_tables_the_hub_does_not_know_wait() {
    let v1 = || Schema::new().label("space").table(note()).table(Table::new("stock", &["id"]).sum("qty"));
    let v2 = || Schema::new().label("space").table(note()).table(Table::new("extra", &["id"]).text("x")).table(Table::new("stock", &["id"]).sum("qty").text("shelf"));
    let mut w = World::with(v1());
    let (mut old, mut new) = (w.phone("ben"), w.phone("asha"));
    w.hub.conn().execute_batch("INSERT INTO stock(id,qty) VALUES('s',10),('t',1)").unwrap();
    w.all(&mut [&mut old, &mut new]);
    w.update_phone(&mut new, 0, v2());
    new.run("UPDATE stock SET qty=qty-1 WHERE id='s'; INSERT INTO extra(id,x) VALUES('e','kept'); INSERT INTO note(id,title) VALUES('n','sent')");
    for _ in 0..3 {
        // New edits must not be mixed up with those already waiting.
        new.run("UPDATE stock SET qty=qty-1,shelf='a' WHERE id='s'; DELETE FROM stock WHERE id='t'; UPDATE note SET title=title||'!'");
        old.run("UPDATE stock SET qty=qty+5 WHERE id='s'");
        assert_eq!(waiting(&w.sync(&mut new)), [("extra", Reason::HubOutdated), ("stock", Reason::HubOutdated)]);
        w.sync(&mut old);
    }
    assert_eq!(w.get("SELECT title FROM note"), "sent!!!");
    assert_eq!(w.get("SELECT id,qty FROM stock ORDER BY id"), "s|25 ; t|1");
    assert_eq!(new.get("SELECT id,qty,shelf FROM stock"), "s|6|a");
    assert!(new.d.has_unsent().unwrap());

    w.update_phone(&mut new, 0, v2()); // a restart in between changes nothing
    w.sync(&mut new);
    w.update_hub(v2());
    new.run("UPDATE note SET title='last'"); // sent while the device still thinks `stock` waits
    w.all(&mut [&mut new, &mut old]);
    assert_eq!(waiting(&w.sync(&mut new)), []);
    for c in [w.hub.conn(), new.d.conn()] {
        assert_eq!(query(c, "SELECT id,qty,shelf,(SELECT x FROM extra) FROM stock"), "s|21|a|kept");
    }
    assert_eq!(old.get("SELECT id,qty FROM stock"), "s|21");
    assert!(!new.d.has_unsent().unwrap());
}

#[test]
fn edits_sent_before_the_hub_was_updated_are_not_lost_with_the_reply() {
    let v2 = || Schema::new().label("space").table(note()).table(Table::new("extra", &["id"]).sum("n"));
    let mut w = World::with(Schema::new().label("space").table(note()));
    let mut a = w.phone_with("asha", 0, v2());
    a.run("INSERT INTO extra(id,n) VALUES('e',1); INSERT INTO note(id,title) VALUES('n','x')");
    let request = a.d.request().unwrap();
    w.hub.handle("asha", &request).unwrap(); // applied without `extra`; the reply is lost
    w.update_hub(v2());
    a.run("UPDATE extra SET n=n+1");
    w.sync(&mut a);
    w.sync(&mut a);
    for c in [w.hub.conn(), a.d.conn()] {
        assert_eq!(query(c, "SELECT n,(SELECT title FROM note) FROM extra"), "2|x");
    }
}

#[test]
fn a_different_type_or_setting_stops_only_that_table() {
    let hub = || Schema::new().label("space").table(note()).table(Table::new("t", &["id"]).integer("n").text("owner"));
    for t in [
        Table::new("t", &["id"]).sum("n").text("owner"),
        Table::new("t", &["id"]).text("n").text("owner"),
        Table::new("t", &["id"]).integer("n").text("owner").scope("user", "owner"),
        Table::new("t", &["id", "owner"]).integer("n"),
    ] {
        let mut w = World::with(hub());
        w.hub.conn().execute_batch("INSERT INTO t(id,n,owner) VALUES('x',5,'asha')").unwrap();
        let mut a = w.phone_with("asha", 0, Schema::new().label("space").table(t).table(note()));
        a.run("INSERT INTO t(id,owner) VALUES('y','asha'); INSERT INTO note(id,title) VALUES('n','fine')");
        w.sync(&mut a);
        assert_eq!(waiting(&w.sync(&mut a)), [("t", Reason::Different)]);
        assert_eq!(w.get("SELECT (SELECT count(*) FROM t),(SELECT title FROM note)"), "1|fine");
        assert_eq!(a.get("SELECT id FROM t"), "y");
    }
}

#[test]
fn nothing_is_refused_only_because_the_table_that_gives_access_waits() {
    // The app's `member` has a column this hub does not know
    let mut w = World::new();
    let new = |member: Table| {
        Schema::new().label("space").table(Table::new("conv", &["id"]).text("title").scope("conv", "id")).table(member.scope("conv", "conv")).table(
            Table::new("message", &["id"]).text("conv").text("sender").text("body").scope("conv", "conv"),
        )
    };
    let mut a = w.phone_with("asha", 0, new(Table::new("member", &["conv", "user"]).text("role")));
    a.run("INSERT INTO conv(id) VALUES('c'); INSERT INTO member(conv,user) VALUES('c','asha'); INSERT INTO message(id,conv,sender,body) VALUES('m','c','asha','hi')");
    let report = w.sync(&mut a);
    assert_eq!(report.refused, []);
    assert_eq!(report.waiting.len(), 3);
    assert_eq!(a.get("SELECT body FROM message"), "hi");
}

#[test]
fn a_database_cannot_be_opened_with_a_schema_that_does_not_fit() {
    let full = || Schema::new().table(note()).table(Table::new("extra", &["id"]));
    let bad = [
        Schema::new().table(note()),
        Schema::new().table(Table::new("note", &["id"])).table(Table::new("extra", &["id"])),
        Schema::new().table(Table::new("note", &["id"]).max("title")).table(Table::new("extra", &["id"])),
        Schema::new().table(note().scope("user", "title")).table(Table::new("extra", &["id"])),
    ];
    for s in bad {
        let hub = Hub::open(memory(), full()).unwrap();
        assert!(matches!(Hub::open(hub.into_conn(), s.clone()), Err(Error::Schema(_))));
        let device = Device::open(memory(), full()).unwrap();
        assert!(matches!(Device::open(device.into_conn(), s), Err(Error::Schema(_))));
    }
    let hub = Hub::open(memory(), full()).unwrap();
    assert!(Hub::open(hub.into_conn(), Schema::new().table(Table::new("extra", &["id"])).table(note())).is_ok());
}

#[test]
fn the_full_description_is_sent_only_when_the_hub_needs_it() {
    let mut w = World::new();
    let mut a = w.phone("asha");
    let first = a.d.request().unwrap().len();
    w.sync(&mut a);
    let later = a.d.request().unwrap().len();
    assert!(later < 100 && first > later * 3, "{first} {later}");
    w.update_hub(schema()); // a restarted hub asks once
    let request = a.d.request().unwrap();
    let reply = w.hub.handle("asha", &request).unwrap();
    assert!(matches!(a.d.receive(&reply).unwrap(), Outcome::Repeat));
    w.sync(&mut a);
    assert_eq!(a.d.request().unwrap().len(), later);
}

#[test]
fn a_table_that_waited_for_another_one_gets_what_it_missed() {
    let version = |ticket: Table| Schema::new().label("space").table(ticket.scope("space", "space")).table(Table::new("tag", &["ticket", "tag"]).parent("ticket", "ticket"));
    let v1 = || version(Table::new("ticket", &["id"]).text("space"));
    let v2 = || version(Table::new("ticket", &["id"]).text("space").text("color"));
    for restart in [false, true] {
        let mut w = World::with(v1());
        let mut a = w.phone("asha");
        w.hub.conn().execute_batch("INSERT INTO ticket(id,space) VALUES('t','work'); INSERT INTO tag VALUES('t','old',1),('t','gone',2)").unwrap();
        w.sync(&mut a);
        w.update_phone(&mut a, 0, v2()); // `tag` is the same in both versions
        assert_eq!(w.sync(&mut a).waiting.len(), 2);
        w.hub.conn().execute_batch("INSERT INTO tag(ticket,tag) VALUES('t','new'); DELETE FROM tag WHERE tag='gone'").unwrap();
        w.sync(&mut a);
        assert_eq!(a.get("SELECT tag FROM tag ORDER BY tag"), "gone ; old");
        if restart {
            w.update_phone(&mut a, 0, v2());
        }
        w.update_hub(v2());
        w.sync(&mut a);
        w.sync(&mut a);
        assert_eq!(a.get("SELECT tag FROM tag ORDER BY tag"), "new ; old", "restart: {restart}");
    }
}
