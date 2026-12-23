//! A device is not trusted: whatever it sends, the hub must not crash, leak or accept too much.
mod common;
use common::*;
use db_sync::*;

fn secret_world() -> (World, Phone, Phone) {
    let mut w = World::new();
    let (mut a, mut b) = (w.phone("asha"), w.phone("ben"));
    a.run("INSERT INTO conv(id) VALUES('hidden-chat'); INSERT INTO member(conv,user) VALUES('hidden-chat','asha'); INSERT INTO message(id,conv,sender,body) VALUES('hidden-m','hidden-chat','asha','top secret');
           INSERT INTO bookmark(id,owner,url) VALUES('hidden-b','asha','url'); INSERT INTO item(id,qty) VALUES('i',5)");
    w.all(&mut [&mut a, &mut b]);
    (w, a, b)
}

/// Writes rows into Ben's copy as if his app had been tampered with.
fn forge(b: &Phone, sql: &str) {
    b.run(sql);
}

#[test]
fn strangers_cannot_join_read_or_change_a_chat() {
    let (mut w, _a, mut b) = secret_world();
    for sql in [
        "INSERT INTO member(conv,user) VALUES('hidden-chat','ben')",
        "INSERT INTO message(id,conv,sender,body) VALUES('x','hidden-chat','ben','hi')",
        "INSERT INTO message(id,conv,sender,body) VALUES('hidden-m','hidden-chat','ben','mine now')",
        "INSERT INTO bookmark(id,owner,url) VALUES('y','asha','planted')",
    ] {
        forge(&b, sql);
        assert_eq!(w.sync(&mut b).refused.len(), 1, "{sql}");
    }
    assert_eq!(w.get("SELECT count(*) FROM member") + &w.get("SELECT sender,body FROM message") + &w.get("SELECT count(*) FROM bookmark"), "1asha|top secret1");
    assert_eq!(b.get("SELECT (SELECT count(*) FROM member),(SELECT count(*) FROM message),(SELECT count(*) FROM bookmark)"), "0|0|0");
}

#[test]
fn hidden_rows_look_like_missing_rows() {
    let (mut w, _a, mut b) = secret_world();
    let mut answers = vec![];
    for id in ["hidden-b", "missing-b"] {
        // A row Ben never received, edited and deleted as if he had.
        for change in ["UPDATE bookmark SET url='x'", "DELETE FROM bookmark"] {
            forge(&b, &format!("INSERT INTO bookmark(id,owner,url) VALUES('{id}','ben','u'); DELETE FROM _sync_out; {change}"));
            answers.push((change, w.sync(&mut b).refused, b.get("SELECT count(*) FROM bookmark")));
        }
    }
    assert_eq!(answers[0..2], answers[2..4]);
    assert_eq!(w.get("SELECT id,owner,url FROM bookmark"), "hidden-b|asha|url");
}

#[test]
fn damaged_messages_never_crash_or_leak() {
    let (mut w, mut a, mut b) = secret_world();
    let mut r = Rng::new(42);
    let (mut rejected, mut accepted) = (0, 0);
    for round in 0..6000 {
        if round % 20 == 0 {
            w.sync(&mut b);
            b.run(&format!("INSERT OR IGNORE INTO ticket(id,space) VALUES('t{round}','work'); INSERT OR IGNORE INTO ticket_tag(ticket,tag) VALUES('t{round}','x'); UPDATE item SET qty=qty+1; INSERT OR IGNORE INTO bookmark(id,owner) VALUES('b{round}','ben')"));
        }
        let request = b.d.request().unwrap();
        let mut raw = lz4_flex::decompress_size_prepended(&request).unwrap();
        for _ in 0..1 + r.n(3) {
            let i = r.n(raw.len() as u64) as usize;
            match r.n(4) {
                0 => raw.truncate(i.max(1)),
                1 => raw.insert(i, r.n(256) as u8),
                _ => raw[i] = r.n(256) as u8,
            }
        }
        match w.hub.handle("ben", &lz4_flex::compress_prepend_size(&raw)) {
            Ok(reply) => {
                accepted += 1;
                let reply = lz4_flex::decompress_size_prepended(&reply).unwrap();
                assert!(!reply.windows(10).any(|x| x == b"top secret"), "leaked");
            }
            Err(_) => rejected += 1,
        }
        // damaged replies: the device must stay usable
        if let Ok(mut reply) = w.hub.handle("ben", &request) {
            let i = r.n(reply.len() as u64) as usize;
            reply[i] ^= 1 << r.n(8);
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| _ = b.d.receive(&reply))).expect("no panic");
        }
    }
    assert!(rejected > 100 && accepted > 100, "{rejected} rejected, {accepted} accepted");
    for bad in [&b""[..], b"x", &[255; 40], &[0, 0, 0, 255, 1, 2, 3]] {
        assert!(w.hub.handle("ben", bad).is_err());
    }
    assert_eq!(w.get("SELECT body FROM message") + &w.get("SELECT count(*) FROM member WHERE user='ben'"), "top secret0");
    w.sync(&mut a);
}

#[test]
fn unusable_values_are_refused_without_blocking_the_rest() {
    let mut w = World::new();
    let mut a = w.phone("asha");
    a.run(&format!("INSERT INTO item(id,qty) VALUES('big',{})", i64::MAX - 5));
    w.sync(&mut a);
    w.hub.conn().execute("UPDATE item SET qty=qty+3", []).unwrap();
    a.run("UPDATE item SET qty=qty+5; INSERT INTO item(id,qty) VALUES('fine',1)");
    let r = w.sync(&mut a);
    assert_eq!(r.refused.len(), 1);
    assert_eq!(w.get("SELECT count(*) FROM item WHERE id='fine'"), "1");
    assert_eq!(a.get("SELECT id,qty FROM item ORDER BY id"), w.get("SELECT id,qty FROM item ORDER BY id"));
}

#[test]
fn schema_mistakes_are_found_at_start() {
    let bad = [
        Schema::new().table(Table::new("a b", &["id"])),
        Schema::new().table(Table::new("a", &[])),
        Schema::new().table(Table::new("_sync_log", &["id"])),
        Schema::new().table(Table::new("a", &["id"]).text("_id")),
        Schema::new().table(Table::new("a", &["id"]).text("id")),
        Schema::new().table(Table::new("a", &["id"]).scope("k", "nope")),
        Schema::new().table(Table::new("child", &["p", "x"]).parent("p", "p")),
        Schema::new().grant(&["nope"], "SELECT 1,2"),
    ];
    for s in bad {
        assert!(matches!(Hub::open(memory(), s), Err(Error::Schema(_))));
    }
}
