//! Fixed test data: 250,000 messages, 50,000 tickets, and a list of edits and offline work.
//! The same code always makes the same data.
use rusqlite::{Connection, params};
use std::path::Path;

struct Rng(u64);
impl Rng {
    fn n(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
    /// Looks like a ULID: ordered start, random end.
    fn id(&mut self, i: u64) -> String {
        const A: &[u8] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
        let mut v = 40_000_000 + i;
        let mut head = [b'0'; 7];
        for c in head.iter_mut().rev() {
            *c = A[(v % 32) as usize];
            v /= 32;
        }
        let mut s = String::from("01K") + std::str::from_utf8(&head).unwrap();
        for _ in 0..16 {
            s.push(A[self.n(32) as usize] as char);
        }
        s
    }
    /// Invented words, so the text does not compress unrealistically well.
    fn words(&mut self, len: usize) -> String {
        let mut s = String::with_capacity(len + 12);
        while s.len() < len {
            for _ in 0..2 + self.n(7) {
                s.push((b'a' + self.n(26).min(self.n(26)) as u8) as char);
            }
            s.push(' ');
        }
        s.truncate(len);
        s
    }
}

pub fn generate(path: &Path) {
    let _ = std::fs::remove_file(path);
    let c = Connection::open(path).unwrap();
    let mut r = Rng(0x5EED_2026);
    c.execute_batch(
        "PRAGMA journal_mode=OFF; BEGIN;
         CREATE TABLE conv(id TEXT, title TEXT); CREATE TABLE member(conv TEXT, user TEXT);
         CREATE TABLE message(id TEXT, conv TEXT, sender TEXT, body TEXT);
         CREATE TABLE ticket(id TEXT, space TEXT, title TEXT, status TEXT);
         CREATE TABLE hub_edit(ticket TEXT, col TEXT, val TEXT); CREATE TABLE hub_msg(id TEXT, conv TEXT, sender TEXT, body TEXT); CREATE TABLE hub_del(ticket TEXT);
         CREATE TABLE one_msg(id TEXT, conv TEXT, sender TEXT, body TEXT);
         CREATE TABLE dev_edit(ticket TEXT, col TEXT, val TEXT); CREATE TABLE dev_msg(id TEXT, conv TEXT, sender TEXT, body TEXT); CREATE TABLE dev_del(ticket TEXT);",
    )
    .unwrap();
    let mut count = 0;
    let mut next = |r: &mut Rng| {
        count += 1;
        r.id(count)
    };
    let convs: Vec<String> = (0..1000).map(|_| next(&mut r)).collect();
    for (i, id) in convs.iter().enumerate() {
        c.execute("INSERT INTO conv VALUES(?1,?2)", params![id, r.words(20)]).unwrap();
        c.execute("INSERT INTO member VALUES(?1,?2)", params![id, if i % 2 == 0 { "asha" } else { "cara" }]).unwrap();
        c.execute("INSERT INTO member VALUES(?1,'ben')", params![id]).unwrap();
    }
    let messages = |table: &str, n: usize, sender: Option<&str>, r: &mut Rng, next: &mut dyn FnMut(&mut Rng) -> String| {
        let mut s = c.prepare(&format!("INSERT INTO {table} VALUES(?1,?2,?3,?4)")).unwrap();
        for _ in 0..n {
            let mut k = r.n(1000) as usize;
            if sender.is_some() {
                k &= !1; // one of Asha's
            }
            let who = sender.unwrap_or_else(|| ["ben", if k % 2 == 0 { "asha" } else { "cara" }][r.n(2) as usize]);
            let len = 100 + r.n(601) as usize;
            let id = next(r);
            s.execute(params![id, convs[k], who, r.words(len)]).unwrap();
        }
    };
    messages("message", 250_000, None, &mut r, &mut next);
    const STATUS: [&str; 4] = ["todo", "doing", "review", "done"];
    let (mut work, mut all) = (vec![], vec![]);
    for i in 0..50_000 {
        let id = next(&mut r);
        if i % 2 == 0 {
            work.push(id.clone());
        }
        let len = 20 + r.n(60) as usize;
        let title = r.words(len);
        c.execute("INSERT INTO ticket VALUES(?1,?2,?3,?4)", params![id, if i % 2 == 0 { "work" } else { "home" }, title, STATUS[r.n(4) as usize]]).unwrap();
        all.push(id);
    }
    let edits = |table: &str, n: usize, from: &[String], r: &mut Rng| {
        for _ in 0..n {
            let id = &from[r.n(from.len() as u64) as usize];
            let (col, val) = if r.n(3) == 0 { ("title", r.words(40)) } else { ("status", format!("{}-{}", STATUS[r.n(4) as usize], r.n(1000))) };
            c.execute(&format!("INSERT INTO {table} VALUES(?1,?2,?3)"), params![id, col, val]).unwrap();
        }
    };
    edits("hub_edit", 50_000, &all, &mut r);
    messages("hub_msg", 10_000, None, &mut r, &mut next);
    let deleted: Vec<&String> = (0..2_000).map(|i| &all[i * 25 + 3]).collect();
    for id in &deleted {
        c.execute("INSERT INTO hub_del VALUES(?1)", [id]).unwrap();
    }
    messages("one_msg", 200, Some("ben"), &mut r, &mut next);
    let gone: std::collections::HashSet<_> = deleted.into_iter().collect();
    let alive: Vec<String> = work.into_iter().filter(|w| !gone.contains(w)).collect();
    edits("dev_edit", 10_000, &alive, &mut r);
    messages("dev_msg", 5_000, Some("asha"), &mut r, &mut next);
    for i in 0..500 {
        c.execute("INSERT INTO dev_del VALUES(?1)", [&alive[i * 40 + 7]]).unwrap();
    }
    c.execute_batch("COMMIT").unwrap();
}

pub type Row = Vec<String>;

pub fn rows(set: &Connection, table: &str) -> Vec<Row> {
    let mut s = set.prepare(&format!("SELECT * FROM {table} ORDER BY rowid")).unwrap();
    let n = s.column_count();
    s.query_map([], |r| (0..n).map(|i| r.get(i)).collect()).unwrap().map(|x| x.unwrap()).collect()
}
