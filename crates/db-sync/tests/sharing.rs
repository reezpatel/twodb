//! An explicitly declared owner-to-workspace upgrade preserves data and offline edits.
use db_sync::{Device, Hub, Outcome, Reason, Report, Schema, Table};
use rusqlite::Connection;

fn old() -> Schema {
    Schema::new()
        .table(Table::new("example__suggestion", &["id"]).text("owner_id").text("text").scope("user", "owner_id"))
        .table(Table::new("example__note", &["id"]).text("text"))
}
fn shared() -> Schema {
    shared_with(false)
}
fn shared_with(extra_column: bool) -> Schema {
    let mut suggestion = Table::new("example__suggestion", &["id"]).text("owner_id").text("text");
    if extra_column {
        suggestion = suggestion.text("later");
    }
    Schema::new()
        .table(suggestion)
        .table(Table::new("example__note", &["id"]).text("text"))
        .share("example__suggestion", "id user:owner_id")
}
fn sync(hub: &mut Hub, user: &str, device: &mut Device) -> Report {
    for _ in 0..100 {
        let request = device.request().unwrap();
        let reply = hub.handle(user, &request).unwrap();
        match device.receive(&reply).unwrap() {
            Outcome::Repeat | Outcome::More(_) => {}
            Outcome::Done(report) => return report,
        }
    }
    panic!("sync did not finish");
}
fn texts(c: &Connection) -> String {
    c.query_row("SELECT group_concat(id || ':' || text, ',') FROM (SELECT id, text FROM example__suggestion ORDER BY id)", [], |r| r.get(0))
        .unwrap()
}

#[test]
fn sharing_replays_hub_rows_and_reloads_devices_without_losing_pending_edits() {
    let mut hub = Hub::open(Connection::open_in_memory().unwrap(), old()).unwrap();
    let mut asha = Device::open(Connection::open_in_memory().unwrap(), old()).unwrap();
    let mut bob = Device::open(Connection::open_in_memory().unwrap(), old()).unwrap();
    sync(&mut hub, "asha", &mut asha);
    asha.conn().execute("INSERT INTO example__suggestion(id, owner_id, text) VALUES('mine', 'asha', 'before upgrade')", []).unwrap();
    asha.conn().execute("INSERT INTO example__note(id, text) VALUES('keep slot', 'healthy')", []).unwrap();
    sync(&mut hub, "asha", &mut asha);
    sync(&mut hub, "bob", &mut bob);
    assert_eq!(bob.conn().query_row("SELECT count(*) FROM example__suggestion", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    asha.conn().execute("UPDATE example__suggestion SET text='offline edit' WHERE id='mine'", []).unwrap();
    assert!(asha.has_unsent().unwrap());
    let note_slot =
        hub.conn().query_row("SELECT t FROM _sync_schema WHERE c=0 AND name='example__note'", [], |r| r.get::<_, i64>(0)).unwrap();

    hub = Hub::open(hub.into_conn(), shared()).unwrap();
    assert_eq!(
        hub.conn()
            .query_row("SELECT kind FROM _sync_schema WHERE c=0 AND name='example__suggestion'", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "id all"
    );
    assert_eq!(
        hub.conn().query_row("SELECT t FROM _sync_schema WHERE c=0 AND name='example__note'", [], |r| r.get::<_, i64>(0)).unwrap(),
        note_slot
    );
    let old_app = sync(&mut hub, "asha", &mut asha);
    assert!(old_app.waiting.iter().any(|w| w.table == "example__suggestion" && w.reason == Reason::Different));
    assert!(asha.has_unsent().unwrap(), "an old app keeps edits while its table waits");
    asha = Device::open(asha.into_conn(), shared()).unwrap();
    assert!(asha.has_unsent().unwrap(), "the local schema upgrade retains pending edits");
    sync(&mut hub, "asha", &mut asha);
    assert!(!asha.has_unsent().unwrap());
    assert_eq!(texts(hub.conn()), "mine:offline edit");

    bob = Device::open(bob.into_conn(), shared()).unwrap();
    bob.conn().execute("INSERT INTO example__suggestion(id, owner_id, text) VALUES('bobs', 'bob', 'shared too')", []).unwrap();
    sync(&mut hub, "bob", &mut bob);
    assert_eq!(texts(bob.conn()), "bobs:shared too,mine:offline edit");
    sync(&mut hub, "asha", &mut asha);
    assert_eq!(texts(asha.conn()), "bobs:shared too,mine:offline edit");
    let logs = hub.version().unwrap();
    hub = Hub::open(hub.into_conn(), shared()).unwrap();
    assert_eq!(hub.version().unwrap(), logs, "restarting does not replay an already migrated table");
    hub = Hub::open(hub.into_conn(), shared_with(true)).unwrap();
    assert_eq!(hub.version().unwrap(), logs, "adding a column later is not another scope migration");
    sync(&mut hub, "bob", &mut bob);
    assert_eq!(texts(bob.conn()), "bobs:shared too,mine:offline edit");
}

#[test]
fn a_different_or_narrowing_scope_change_is_not_silently_accepted() {
    let hub = Hub::open(Connection::open_in_memory().unwrap(), old()).unwrap();
    let unexpected = Schema::new()
        .table(Table::new("example__suggestion", &["id"]).text("owner_id").text("text").scope("user", "text"))
        .table(Table::new("example__note", &["id"]).text("text"));
    let error = Hub::open(hub.into_conn(), unexpected).err().expect("an undeclared change must fail");
    assert!(error.to_string().contains("cannot change from"));

    let narrowing = Schema::new()
        .table(Table::new("example__suggestion", &["id"]).text("owner_id").text("text").scope("user", "owner_id"))
        .table(Table::new("example__note", &["id"]).text("text"))
        .share("example__suggestion", "id all");
    let error = Hub::open(Connection::open_in_memory().unwrap(), narrowing).err().expect("invalid declaration");
    assert!(error.to_string().contains("can only be shared"));
}
