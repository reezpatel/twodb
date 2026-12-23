//! Speed and size on a fixed test set, next to plain SQLite without sync.
//! `cargo run --release -p db-sync --example bench -- [repeats] [folder]`
//! SQLite-Sync 1.2.4 ran the same steps on 23 Dec; its results are in `sqlite-sync.tsv`.
mod data;
use data::{Row, rows};
use db_sync::*;
use rusqlite::{Connection, params_from_iter};
use std::{path::Path, time::Instant};

fn schema() -> Schema {
    let member = "EXISTS(SELECT 1 FROM member m WHERE m.conv=r.conv AND m.user=?1)";
    Schema::new()
        .label("space")
        .table(Table::new("conv", &["id"]).text("title").scope("conv", "id"))
        .table(Table::new("member", &["conv", "user"]).scope("conv", "conv").insert_if(member))
        .table(Table::new("ticket", &["id"]).text("space").text("title").text("status").nullable("number", Type::Integer).scope("space", "space"))
        .table(Table::new("message", &["id"]).text("conv").text("sender").text("body").scope("conv", "conv").rule("r.sender=?1"))
        .grant(&["member"], "SELECT 'conv',conv FROM member WHERE user=?1")
}

const PLAIN: &str = "CREATE TABLE conv(id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL DEFAULT '') STRICT;
    CREATE TABLE member(conv TEXT NOT NULL, user TEXT NOT NULL, PRIMARY KEY(conv,user)) STRICT;
    CREATE TABLE ticket(id TEXT PRIMARY KEY NOT NULL, space TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '', number INTEGER) STRICT;
    CREATE TABLE message(id TEXT PRIMARY KEY NOT NULL, conv TEXT NOT NULL DEFAULT '', sender TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '') STRICT;";

fn open(path: &Path) -> Connection {
    for end in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{end}", path.display()));
    }
    let c = Connection::open(path).unwrap();
    c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA cache_size=-65536;").unwrap();
    c
}
fn size(c: &Connection, path: &Path) -> f64 {
    c.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(())).unwrap();
    std::fs::metadata(path).unwrap().len() as f64 / 1e6
}
fn ms(t: Instant) -> f64 {
    t.elapsed().as_secs_f64() * 1e3
}

/// Runs `sql` for every row; `together` = in one transaction.
fn run(c: &Connection, sql: &str, rows: &[Row], together: bool) -> f64 {
    let t = Instant::now();
    if together {
        c.execute_batch("BEGIN").unwrap();
    }
    let mut s = c.prepare(sql).unwrap();
    for r in rows {
        s.execute(params_from_iter(r)).unwrap();
    }
    if together {
        c.execute_batch("COMMIT").unwrap();
    }
    ms(t)
}
fn edit(c: &Connection, rows: &[Row], together: bool) -> f64 {
    let t = Instant::now();
    if together {
        c.execute_batch("BEGIN").unwrap();
    }
    let mut title = c.prepare("UPDATE ticket SET title=?1 WHERE id=?2").unwrap();
    let mut status = c.prepare("UPDATE ticket SET status=?1 WHERE id=?2").unwrap();
    for r in rows {
        let s = if r[1] == "title" { &mut title } else { &mut status };
        s.execute([&r[2], &r[0]]).unwrap();
    }
    if together {
        c.execute_batch("COMMIT").unwrap();
    }
    ms(t)
}

const MESSAGE: &str = "INSERT INTO message(id,conv,sender,body) VALUES(?1,?2,?3,?4)";
const DELETE: &str = "DELETE FROM ticket WHERE id=?1";

fn load(c: &Connection, set: &Connection) -> f64 {
    let mut t = run(c, "INSERT INTO conv(id,title) VALUES(?1,?2)", &rows(set, "conv"), true);
    t += run(c, "INSERT INTO member(conv,user) VALUES(?1,?2)", &rows(set, "member"), true);
    t += run(c, MESSAGE, &rows(set, "message"), true);
    t + run(c, "INSERT INTO ticket(id,space,title,status) VALUES(?1,?2,?3,?4)", &rows(set, "ticket"), true)
}

/// All rows a user should have, in a fixed order.
fn content(c: &Connection, user: &str) -> Vec<String> {
    let chats = "IN(SELECT conv FROM member WHERE user=?1)";
    let sql = [
        "SELECT id||'|'||space||'|'||title||'|'||status||'|'||coalesce(number,'') FROM ticket WHERE space='work' AND ?1=?1 ORDER BY id".to_string(),
        format!("SELECT id||'|'||title FROM conv WHERE id {chats} ORDER BY id"),
        format!("SELECT conv||'|'||user FROM member WHERE conv {chats} ORDER BY conv,user"),
        format!("SELECT id||'|'||conv||'|'||sender||'|'||body FROM message WHERE conv {chats} ORDER BY id"),
    ];
    let mut v = vec![];
    for q in sql {
        v.extend(c.prepare(&q).unwrap().query_map([user], |r| r.get(0)).unwrap().map(|x| x.unwrap()));
    }
    v
}

fn exchange(hub: &mut Hub, d: &mut Device) -> (usize, usize) {
    let (mut up, mut down) = (0, 0);
    loop {
        let request = d.request().unwrap();
        let reply = hub.handle("asha", &request).unwrap();
        up += request.len();
        down += reply.len();
        if let Outcome::Done(r) = d.receive(&reply).unwrap() {
            assert!(r.refused.is_empty());
            return (up, down);
        }
    }
}

type Results = Vec<(&'static str, f64)>;

fn sync(dir: &Path, set: &Connection) -> Results {
    let mut out: Results = vec![];
    let (hub_path, phone_path) = (dir.join("hub.db"), dir.join("phone.db"));
    let mut hub = Hub::open(open(&hub_path), schema()).unwrap();
    let t = load(hub.conn(), set);
    out.push(("hub: load 303k rows (ms)", t));
    out.push(("hub file after load (MB)", size(hub.conn(), &hub_path)));
    let phone = |p: &Path| {
        let mut d = Device::open(open(p), schema()).unwrap();
        d.select("space", &["work"]).unwrap();
        d
    };
    let mut a = phone(&phone_path);
    let t = Instant::now();
    let n = exchange(&mut hub, &mut a);
    out.push(("first sync (ms)", ms(t)));
    out.push(("first sync download (MB)", n.1 as f64 / 1e6));
    out.push(("phone file (MB)", size(a.conn(), &phone_path)));
    out.push(("hub: 50k ticket edits, one transaction (ms)", edit(hub.conn(), &rows(set, "hub_edit"), true)));
    out.push(("hub: 10k messages, one transaction each (ms)", run(hub.conn(), MESSAGE, &rows(set, "hub_msg"), false)));
    out.push(("hub: 2k ticket deletes (ms)", run(hub.conn(), DELETE, &rows(set, "hub_del"), true)));
    out.push(("hub file after changes (MB)", size(hub.conn(), &hub_path)));
    let t = Instant::now();
    let n = exchange(&mut hub, &mut a);
    out.push(("catch up (ms)", ms(t)));
    out.push(("catch up download (MB)", n.1 as f64 / 1e6));
    let t = Instant::now();
    for _ in 0..1000 {
        exchange(&mut hub, &mut a);
    }
    out.push(("sync with nothing new (us)", ms(t)));
    let (one, mut total) = (rows(set, "one_msg"), 0.0);
    for r in &one {
        run(hub.conn(), MESSAGE, std::slice::from_ref(r), false);
        let t = Instant::now();
        exchange(&mut hub, &mut a);
        total += ms(t);
    }
    out.push(("one new message arrives (us)", total / one.len() as f64 * 1e3));
    let t = edit(a.conn(), &rows(set, "dev_edit"), false) + run(a.conn(), MESSAGE, &rows(set, "dev_msg"), false) + run(a.conn(), DELETE, &rows(set, "dev_del"), false);
    out.push(("phone: 15.5k offline writes, one transaction each (ms)", t));
    let t = Instant::now();
    let n = exchange(&mut hub, &mut a);
    out.push(("upload offline work (ms)", ms(t)));
    out.push(("upload size (MB)", n.0 as f64 / 1e6));
    out.push(("hub file at end (MB)", size(hub.conn(), &hub_path)));
    out.push(("phone file at end (MB)", size(a.conn(), &phone_path)));
    let mut b = phone(&dir.join("phone2.db"));
    exchange(&mut hub, &mut b);
    let want = content(hub.conn(), "asha");
    assert_eq!(want.len(), 160_213);
    assert!(want == content(a.conn(), "asha") && want == content(b.conn(), "asha"), "a phone has the wrong data");
    out
}

fn plain(dir: &Path, set: &Connection) -> Results {
    let path = dir.join("plain.db");
    let c = open(&path);
    c.execute_batch(PLAIN).unwrap();
    let t = load(&c, set);
    vec![
        ("hub: load 303k rows (ms)", t),
        ("hub file after load (MB)", size(&c, &path)),
        ("hub: 50k ticket edits, one transaction (ms)", edit(&c, &rows(set, "hub_edit"), true)),
        ("hub: 10k messages, one transaction each (ms)", run(&c, MESSAGE, &rows(set, "hub_msg"), false)),
        ("hub: 2k ticket deletes (ms)", run(&c, DELETE, &rows(set, "hub_del"), true)),
        ("hub file after changes (MB)", size(&c, &path)),
    ]
}

fn median(n: usize, f: impl Fn() -> Results) -> Results {
    let all: Vec<_> = (0..n).map(|_| f()).collect();
    (0..all[0].len())
        .map(|i| {
            let mut v: Vec<f64> = all.iter().map(|r| r[i].1).collect();
            v.sort_by(f64::total_cmp);
            (all[0][i].0, v[n / 2])
        })
        .collect()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let n = args.get(1).map_or(3, |a| a.parse().expect("number of repeats"));
    let dir = args.get(2).map_or(std::env::temp_dir().join("db-sync-bench"), Into::into);
    std::fs::create_dir_all(&dir).unwrap();
    let set_path = dir.join("set.db");
    if !set_path.exists() {
        println!("making the test set in {}", dir.display());
        let new = dir.join("set.new");
        data::generate(&new);
        std::fs::rename(new, &set_path).unwrap();
    }
    let set = Connection::open(&set_path).unwrap();
    let (ours, plain) = (median(n, || sync(&dir, &set)), median(n, || plain(&dir, &set)));
    let other: Vec<f64> = include_str!("sqlite-sync.tsv").lines().map(|l| l.split('\t').nth(1).unwrap().parse().unwrap()).collect();
    println!("{:<56}{:>10}{:>13}{:>12}{:>9}", "median of ".to_string() + &n.to_string(), "db-sync", "SQLite-Sync", "ratio", "plain");
    for ((name, v), o) in ours.iter().zip(&other) {
        let p = plain.iter().find(|p| p.0 == *name).map_or(String::new(), |p| format!("{:.1}", p.1));
        println!("{name:<56}{v:>10.1}{o:>13.1}{:>11.1}x{p:>9}", o / v);
    }
}
