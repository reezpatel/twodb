//! Kills a real process at random moments while it edits and syncs, using database files.
mod common;
use common::*;
use db_sync::*;
use rusqlite::Connection;
use std::{path::Path, process::Command, time::Duration};

fn open(dir: &Path, name: &str) -> Connection {
    let c = Connection::open(dir.join(name)).unwrap();
    c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;").unwrap();
    c
}
fn exchange(hub: &mut Hub, d: &mut Device) {
    loop {
        let request = d.request().unwrap();
        let reply = hub.handle("asha", &request).unwrap();
        if let Outcome::Done(_) = d.receive(&reply).unwrap() {
            return;
        }
    }
}

/// Not a test by itself: the process that gets killed.
#[test]
fn worker() {
    let Ok(dir) = std::env::var("DB_SYNC_KILL_DIR") else { return };
    let dir = Path::new(&dir);
    let mut hub = Hub::open(open(dir, "hub.db"), schema()).unwrap();
    let mut devices = ["a.db", "b.db"].map(|n| Device::open(open(dir, n), schema()).unwrap());
    loop {
        for d in &mut devices {
            for _ in 0..3 {
                // One transaction: a movement and the total it belongs to.
                d.conn().execute_batch("BEGIN; INSERT INTO movement(id,item,delta) VALUES(hex(randomblob(16)),'i',1); UPDATE item SET qty=qty+1 WHERE id='i'; COMMIT").unwrap();
            }
            exchange(&mut hub, d);
        }
    }
}

#[test]
fn killing_the_app_loses_and_repeats_nothing() {
    let dir = std::env::temp_dir().join(format!("db-sync-kill-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    {
        let mut hub = Hub::open(open(&dir, "hub.db"), schema()).unwrap();
        hub.conn().execute("INSERT INTO item(id) VALUES('i')", []).unwrap();
        for n in ["a.db", "b.db"] {
            exchange(&mut hub, &mut Device::open(open(&dir, n), schema()).unwrap());
        }
    }
    let mut r = Rng::new(3);
    for _ in 0..40 {
        let mut child = Command::new(std::env::current_exe().unwrap()).args(["worker", "--exact"]).env("DB_SYNC_KILL_DIR", &dir).stdout(std::process::Stdio::null()).spawn().unwrap();
        std::thread::sleep(Duration::from_millis(20 + r.n(120)));
        assert!(child.try_wait().unwrap().is_none(), "the worker stopped by itself");
        child.kill().unwrap();
        child.wait().unwrap();
    }
    let mut hub = Hub::open(open(&dir, "hub.db"), schema()).unwrap();
    let mut devices = ["a.db", "b.db"].map(|n| Device::open(open(&dir, n), schema()).unwrap());
    for _ in 0..3 {
        devices.iter_mut().for_each(|d| exchange(&mut hub, d));
    }
    let both = "SELECT (SELECT qty FROM item),(SELECT count(*) FROM movement)";
    let got = query(hub.conn(), both);
    let (qty, count) = got.split_once('|').unwrap();
    println!("{count} movements after 40 kills");
    assert!(qty == count && count != "0", "{got}");
    for d in &devices {
        assert_eq!(query(d.conn(), both), got);
    }
    drop((hub, devices));
    std::fs::remove_dir_all(dir).unwrap();
}
