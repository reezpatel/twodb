//! The server checks and follows what devices send.
mod common;
use common::*;
use db_sync::*;
use rusqlite::{Connection, types::Value};

fn schema() -> Schema {
    Schema::new()
        .label("space")
        .table(Table::new("ticket", &["id"]).text("title").nullable("number", Type::Integer))
        .table(Table::new("tag", &["ticket", "tag"]).parent("ticket", "ticket"))
        .table(Table::new("other", &["id"]).text("x"))
}

#[derive(Default)]
struct Rules {
    seen: Vec<String>,
    /// Tickets to remove at the end.
    end: Vec<&'static str>,
}
impl Hook for Rules {
    fn wants(&self, table: &str) -> bool {
        table != "other"
    }
    fn check(&mut self, db: &Connection, e: &Edit) -> Result<(), Stop> {
        let title = |v: &Option<Values>| match v.as_ref().and_then(|v| v.get("title").cloned()) {
            Some(Value::Text(t)) => t,
            _ => String::new(),
        };
        self.seen.push(format!("{} {} {}: {}>{}", e.user, e.table, e.id.join("/"), title(&e.old), title(&e.new)));
        if title(&e.new) == "broken" {
            return Err(Stop::Fail("a bug".into()));
        }
        if title(&e.new) == "panic" {
            panic!("a bug");
        }
        // A deleted row is still there.
        let there: i64 = db.query_row("SELECT count(*) FROM ticket WHERE id=?1", [e.id[0]], |r| r.get(0)).unwrap();
        assert_eq!(there, 1);
        if title(&e.new) == "bad" || title(&e.old) == "keep" && e.new.is_none() {
            return Err(Stop::Refuse { code: "not_this".into(), message: "Not this title.".into() });
        }
        Ok(())
    }
    fn changed(&mut self, db: &Connection, e: &Edit) -> Result<(), Stop> {
        if e.table == "ticket" && e.old.is_none() {
            db.execute("UPDATE ticket SET number=(SELECT coalesce(max(number),0)+1 FROM ticket) WHERE id=?1", [e.id[0]]).unwrap();
        }
        Ok(())
    }
    fn end(&mut self, db: &Connection) -> Result<Vec<Refused>, Stop> {
        let gone = std::mem::take(&mut self.end);
        gone.iter().for_each(|id| _ = db.execute("DELETE FROM ticket WHERE id=?1", [id]).unwrap());
        Ok(gone.iter().map(|id| Refused { table: "ticket".into(), id: vec![id.to_string()], code: "gone".into(), message: "".into() }).collect())
    }
}

fn sync(w: &mut World, p: &mut Phone, h: &mut Rules) -> Report {
    loop {
        let request = p.d.request().unwrap();
        let reply = w.hub.handle_with(&p.user, &request, h).unwrap();
        if let Outcome::Done(r) = p.d.receive(&reply).unwrap() {
            return r;
        }
    }
}

#[test]
fn a_new_ticket_gets_a_number() {
    let mut w = World::with(schema());
    let (mut a, mut b, mut h) = (w.phone("asha"), w.phone("ben"), Rules::default());
    a.run("INSERT INTO ticket(id,title) VALUES('t','one'),('u','two'); INSERT INTO other(id) VALUES('o')");
    sync(&mut w, &mut a, &mut h);
    sync(&mut w, &mut b, &mut h);
    for p in [&a, &b] {
        assert_eq!(p.get("SELECT id,number FROM ticket ORDER BY id"), "t|1 ; u|2");
    }
    a.run("UPDATE ticket SET title='two' WHERE id='u'; UPDATE ticket SET title='1' WHERE id='t'; DELETE FROM ticket WHERE id='u'");
    b.run("UPDATE ticket SET title='late' WHERE id='u'");
    sync(&mut w, &mut a, &mut h);
    sync(&mut w, &mut b, &mut h); // nothing is left to change, so nothing is checked
    assert_eq!(h.seen, ["asha ticket t: >one", "asha ticket u: >two", "asha ticket u: two>", "asha ticket t: one>1"]);
}

#[test]
fn a_refused_edit_is_undone_and_explained() {
    let mut w = World::with(schema());
    let (mut a, mut h) = (w.phone("asha"), Rules::default());
    a.run("INSERT INTO ticket(id,title) VALUES('t','keep'); INSERT INTO tag(ticket,tag) VALUES('t','x')");
    sync(&mut w, &mut a, &mut h);
    a.run("UPDATE ticket SET title='bad'; INSERT INTO ticket(id,title) VALUES('new','bad'),('fine','fine')");
    // The reply is lost, twice.
    for _ in 0..2 {
        let request = a.d.request().unwrap();
        w.hub.handle_with("asha", &request, &mut h).unwrap();
    }
    let seen = h.seen.len();
    let refused = |id: &str, code: &str| Refused { table: "ticket".into(), id: vec![id.into()], code: code.into(), message: if code == "gone" { "" } else { "Not this title." }.into() };
    let r = sync(&mut w, &mut a, &mut h);
    assert_eq!(r.refused, [refused("t", "not_this"), refused("new", "not_this")]);
    assert_eq!(h.seen.len(), seen, "it is applied once");
    assert_eq!(a.get("SELECT id,title FROM ticket ORDER BY id"), "fine|fine ; t|keep");
    assert_eq!(sync(&mut w, &mut a, &mut h).refused, []);
    assert_eq!(w.get("SELECT count(*) FROM _sync_refused"), "0");
    a.run("DELETE FROM ticket WHERE id='t'");
    assert_eq!(sync(&mut w, &mut a, &mut h).refused, [refused("t", "not_this")]);
    assert_eq!(a.get("SELECT title,(SELECT tag FROM tag) FROM ticket WHERE id='t'"), "keep|x");
    // At the end of everything.
    a.run("INSERT INTO ticket(id) VALUES('last')");
    h.end = vec!["last"];
    assert_eq!(sync(&mut w, &mut a, &mut h).refused, [refused("last", "gone")]);
    assert_eq!(a.get("SELECT count(*) FROM ticket"), "2");
}

#[test]
fn a_broken_hook_saves_nothing_and_loses_nothing() {
    let mut w = World::with(schema());
    let (mut a, mut h) = (w.phone("asha"), Rules::default());
    a.run("INSERT INTO ticket(id,title) VALUES('a','fine'),('t','broken')");
    let request = a.d.request().unwrap();
    assert!(matches!(w.hub.handle_with("asha", &request, &mut h), Err(Error::Hook(e)) if e == "a bug"));
    assert_eq!(w.get("SELECT count(*) FROM ticket"), "0");
    let b = w.phone("ben");
    b.run("INSERT INTO ticket(id,title) VALUES('p','panic')");
    let mut b = b;
    let request = b.d.request().unwrap();
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| w.hub.handle_with("ben", &request, &mut h))).unwrap_err();
    assert_eq!(w.get("SELECT count(*) FROM ticket"), "0");
    w.hub.conn().execute_batch("BEGIN; COMMIT").unwrap(); // no transaction was left open
    // The same is sent again, whatever is edited. So the server pauses the tables, and then they come with the next batch, as they
    // are by then.
    a.run("UPDATE ticket SET title='repaired' WHERE id='t'");
    let request = a.d.request().unwrap();
    assert!(matches!(w.hub.handle_with("asha", &request, &mut h), Err(Error::Hook(_))));
    w.hub.pause(["ticket".to_string(), "tag".to_string()]);
    sync(&mut w, &mut a, &mut h);
    assert_eq!(w.get("SELECT count(*) FROM ticket"), "0");
    assert!(a.d.has_unsent().unwrap());
    w.hub.pause([]);
    sync(&mut w, &mut a, &mut h);
    assert_eq!(w.get("SELECT title FROM ticket ORDER BY id"), "fine ; repaired");
}

/// A device sends edits by table. What one edit allows may only come later in the request.
#[test]
fn the_order_of_edits_does_not_matter() {
    let schema = Schema::new()
        .label("space")
        .table(Table::new("line", &["id"]).text("bill").rule("EXISTS(SELECT 1 FROM bill b WHERE b.id=r.bill)"))
        .table(Table::new("bill", &["id"]).text("owner").rule("r.owner=?1"));
    let mut w = World::with(schema);
    let mut a = w.phone("asha");
    a.run("INSERT INTO bill(id,owner) VALUES('b','asha'); INSERT INTO line(id,bill) VALUES('l','b'),('wrong','x')");
    let r = w.sync(&mut a);
    assert_eq!(r.refused.iter().map(|r| r.id[0].as_str()).collect::<Vec<_>>(), ["wrong"]);
    assert_eq!(w.get("SELECT id FROM line") + &a.get("SELECT id FROM line"), "ll");
}

/// What the hook made of the first batch must not beat what the device edited after it, only because the reply was late. Within
/// one batch, the hook has the last word, and against others its time counts.
#[test]
fn later_edits_beat_what_followed_from_earlier_ones() {
    let mut w = World::with(schema());
    let (mut a, mut b, mut h) = (w.phone("asha"), w.phone("ben"), Rules::default());
    for (id, arrived) in [("t", true), ("u", false)] {
        a.run(&format!("INSERT INTO ticket(id,title,number) VALUES('{id}','one',50)"));
        let request = a.d.request().unwrap();
        w.time.pass(10);
        a.run(&format!("UPDATE ticket SET number=70 WHERE id='{id}'"));
        w.time.pass(10);
        if arrived {
            w.hub.handle_with("asha", &request, &mut h).unwrap();
        }
        w.time.pass(10);
        for _ in 0..2 {
            sync(&mut w, &mut a, &mut h);
            sync(&mut w, &mut b, &mut h);
        }
        for p in [&a, &b] {
            assert_eq!(p.get(&format!("SELECT number FROM ticket WHERE id='{id}'")), "70", "{arrived}");
        }
        assert_eq!(w.get(&format!("SELECT number FROM ticket WHERE id='{id}'")), "70");
    }
    a.run("INSERT INTO ticket(id,title,number) VALUES('v','one',5)");
    sync(&mut w, &mut a, &mut h);
    assert_eq!(w.get("SELECT number>5 FROM ticket WHERE id='v'"), "1");
}
