//! Random work on 4 devices of 3 users: every kind of interruption, edits while syncing, restarts,
//! trimmed history, changing spaces, wrong clocks. In two of three runs the hub and the devices also
//! have different tables and columns, in different orders, and are updated on the way. Afterwards every device must hold exactly what
//! its user may see, and no edit may be lost or counted twice.
//!
//! `RUNS=20000 SEED=7 cargo test --release -p db-sync --test random -- --nocapture`
//! For many runs, start several processes with THREADS=1 and different seeds.
//! A failing run is shortened to the steps that matter and printed.
mod common;
use common::*;
use db_sync::*;
use rusqlite::{Connection, types::Value};
use std::{
    collections::{BTreeMap, HashSet},
    sync::atomic::Ordering::Relaxed,
};

const STEPS: u64 = 120;
const USERS: [&str; 4] = ["asha", "asha", "ben", "cara"];

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
enum Fault {
    None,
    RequestLost,
    HubStops,
    ReplyLost,
    DeviceStops,
}

/// (table, columns, which rows a user sees: ?1 user, ?2 selected spaces)
const TABLES: &[(&str, &str, &str)] = &[
    ("ticket", "id,space,title,status,number", "space IN(SELECT value FROM json_each(?2)) AND ?1=?1"),
    ("ticket_tag", "ticket,tag", "ticket IN(SELECT id FROM ticket WHERE space IN(SELECT value FROM json_each(?2))) AND ?1=?1"),
    ("item", "id,name,qty,hi", "?1=?1 AND ?2=?2"),
    ("conv", "id,title", "id IN(SELECT conv FROM member WHERE user=?1) AND ?2=?2"),
    ("member", "conv,user", "conv IN(SELECT conv FROM member WHERE user=?1) AND ?2=?2"),
    ("message", "id,conv,sender,body", "conv IN(SELECT conv FROM member WHERE user=?1) AND ?2=?2"),
    ("cursor", "conv,user,seq", "conv IN(SELECT conv FROM member WHERE user=?1) AND ?2=?2"),
    ("account", "id,owner,name", "?1=?1 AND ?2=?2"),
    ("bookmark", "id,owner,url", "owner=?1 AND ?2=?2"),
    ("entry", "id,at,text", "?1=?1 AND ?2=?2"),
    ("entry_tag", "entry,tag", "?1=?1 AND ?2=?2"),
];

/// The part of `columns` that a device has. Empty if it does not have the table.
fn known(c: &Connection, t: usize) -> String {
    let has = |x: &&str| c.prepare_cached(&format!("SELECT {x} FROM {}", TABLES[t].0)).is_ok();
    TABLES[t].1.split(',').filter(has).collect::<Vec<_>>().join(",")
}

fn dump(c: &Connection, t: usize, columns: &str, seen_by: Option<(&str, &str)>) -> Vec<Vec<Value>> {
    let (name, _, visible) = TABLES[t];
    let (user, spaces) = seen_by.unwrap_or(("", "[]"));
    let visible = if seen_by.is_some() { visible } else { "?1=?1 AND ?2=?2" };
    let mut s = c.prepare_cached(&format!("SELECT {columns} FROM {name} WHERE {visible} ORDER BY {}", TABLES[t].1.split(',').take(if t == 1 || t == 4 || t == 6 || t == 10 { 2 } else { 1 }).collect::<Vec<_>>().join(","))).unwrap();
    let n = s.column_count();
    s.query_map([user, spaces], |r| (0..n).map(|i| r.get(i)).collect()).unwrap().map(|x| x.unwrap()).collect()
}

struct Wanted {
    qty: i64,
    hi: i64,
    name: String,
}

struct Run {
    stopped: u64,
    log: Vec<String>,
    problems: Vec<String>,
}

fn edit(r: &mut Rng, p: &Phone, name: usize, v: u64, wanted: &mut BTreeMap<String, Wanted>, log: &mut Vec<String>, time: i64) {
    let u = &p.user;
    let (k, tag, c, i) = (r.n(4), r.n(3), format!("c{}", r.n(3)), format!("i{}", r.n(2)));
    let who = USERS[r.n(4) as usize];
    let space = ["work", "home"][r.n(2) as usize];
    let (mut add, mut high, mut named) = (0, 0, None);
    let sql = match r.n(28) {
        0 | 1 => format!("INSERT OR IGNORE INTO ticket(id,space,title) VALUES('k{k}','{space}','{v}')"),
        2 | 3 => format!("UPDATE ticket SET title='{v}' WHERE id='k{k}'"),
        4 => format!("UPDATE ticket SET status='{v}' WHERE id='k{k}'"),
        5 => format!("DELETE FROM ticket WHERE id='k{k}'"),
        6 => format!("UPDATE ticket SET space='{space}' WHERE id='k{k}'"),
        7 | 8 => format!("INSERT OR IGNORE INTO ticket_tag(ticket,tag) SELECT id,'g{tag}' FROM ticket WHERE id='k{k}'"),
        9 => format!("DELETE FROM ticket_tag WHERE ticket='k{k}' AND tag='g{tag}'"),
        10 => {
            let d = r.n(9) as i64 - 4;
            add = d;
            format!("UPDATE item SET qty=qty+({d}) WHERE id='{i}'")
        }
        11 => {
            let h = (v % 97) as i64;
            high = h;
            format!("UPDATE item SET hi=max(hi,{h}) WHERE id='{i}'")
        }
        12 => {
            named = Some(v.to_string());
            format!("UPDATE item SET name='{v}' WHERE id='{i}'")
        }
        13 | 14 => format!("INSERT OR IGNORE INTO conv(id,title) VALUES('{c}','{v}'); INSERT OR IGNORE INTO member(conv,user) VALUES('{c}','{u}')"),
        15 => format!("INSERT OR IGNORE INTO member(conv,user) SELECT id,'{who}' FROM conv WHERE id='{c}'"),
        16 => format!("DELETE FROM member WHERE conv='{c}' AND user='{who}'"),
        17 | 18 => format!("INSERT INTO message(id,conv,sender,body) VALUES('m{v}','{c}','{u}','{v}')"),
        19 => format!("DELETE FROM message WHERE id=(SELECT min(id) FROM message WHERE conv='{c}')"),
        20 => format!("INSERT INTO cursor(conv,user,seq) SELECT id,'{u}',{v} FROM conv WHERE id='{c}' ON CONFLICT DO UPDATE SET seq=max(seq,excluded.seq)"),
        21 => format!("INSERT OR IGNORE INTO bookmark(id,owner,url) VALUES('b{k}','{who}','{v}')"),
        22 => format!("UPDATE bookmark SET url='{v}' WHERE id='b{k}'"),
        23 | 24 => format!("INSERT OR IGNORE INTO entry(id,at) VALUES('e{k}',{})", time - r.n(60_000) as i64),
        25 => format!("UPDATE entry SET at={} WHERE id='e{k}'", time - r.n(60_000) as i64),
        26 => match r.n(4) {
            0 => format!("DELETE FROM entry WHERE id='e{k}'"),
            1 => format!("UPDATE entry SET text='{v}' WHERE id='e{k}'"),
            2 => format!("DELETE FROM entry_tag WHERE entry='e{k}' AND tag='g{tag}'"),
            _ => format!("INSERT OR IGNORE INTO entry_tag(entry,tag) SELECT id,'g{tag}' FROM entry WHERE id='e{k}'"),
        },
        _ if r.n(2) == 0 => format!("INSERT OR IGNORE INTO account(id,owner,name) VALUES('a{k}','{u}','{v}')"),
        _ => format!("UPDATE account SET name='{v}',owner='{who}' WHERE id='a{k}'"),
    };
    if let Err(e) = p.d.conn().execute_batch(&sql) {
        // This version does not have the table or column.
        assert!(e.to_string().contains("no such") || e.to_string().contains("has no column"), "{sql}: {e}");
        return;
    }
    log.push(format!("d{name}: {sql}"));
    if p.d.conn().changes() == 0 {
        return; // e.g. an item that has not been downloaded yet
    }
    let w = wanted.get_mut(&i).unwrap();
    w.qty += add;
    w.hi = w.hi.max(high);
    w.name = named.unwrap_or(std::mem::take(&mut w.name));
}

/// A version of the schema: what it lacks. An update brings everything, in another order.
struct Version {
    missing: Vec<&'static str>,
    mixed: bool,
}
impl Version {
    fn random(r: &mut Rng, mixed: bool) -> Self {
        let missing = OPTIONAL.iter().filter(|_| mixed && r.n(6) == 0).copied().collect();
        Version { missing, mixed }
    }
    fn update(&mut self, r: &mut Rng, log: &mut Vec<String>) {
        if !self.missing.is_empty() && r.n(3) == 0 {
            log.push(format!("  updated, now has {:?}", self.missing));
            self.missing.clear();
        }
    }
    fn schema(&self, r: &mut Rng) -> Schema {
        if self.mixed { schema_without(&self.missing, r) } else { schema() }
    }
}

fn one(seed: u64, skewed: bool, skip: &HashSet<u64>) -> Run {
    let mut setup = Rng::new(seed);
    setup.n(2);
    let mixed = setup.n(3) > 0;
    let mut hub_version = Version::random(&mut setup, mixed);
    let mut versions: Vec<Version> = (0..4).map(|_| Version::random(&mut setup, mixed)).collect();
    let mut w = World::with(hub_version.schema(&mut setup));
    w.hub.conn().execute_batch("INSERT INTO item(id,name,qty) VALUES('i0','n',100),('i1','n',100)").unwrap();
    let off: Vec<i64> = (0..4).map(|_| if skewed { setup.n(200_000) as i64 - 100_000 } else { 0 }).collect();
    let mut phones: Vec<Phone> = (0..4)
        .map(|i| w.phone_with(USERS[i], off[i], versions[i].schema(&mut setup)))
        .collect();
    let mut spaces = vec![r#"["work"]"#; 4];
    for p in &mut phones {
        w.sync(p);
    }
    let mut wanted: BTreeMap<String, Wanted> = ["i0", "i1"].map(|i| (i.to_string(), Wanted { qty: 100, hi: 0, name: "n".into() })).into();
    let (mut page, mut paused) = (4 << 20, vec![]);
    let (mut log, mut stopped) = (vec![], 0);
    log.push(format!("hub lacks {:?}", hub_version.missing));
    for (i, v) in versions.iter().enumerate() {
        log.push(format!("d{i} lacks {:?}", v.missing));
    }
    for step in 0..STEPS {
        w.time.pass(1000);
        if skip.contains(&step) {
            continue;
        }
        let mut r = Rng::new(seed * 1000 + step + 1);
        r.n(2);
        let i = r.n(4) as usize;
        let mut value = step * 20;
        match r.n(44) {
            0..=23 => edit(&mut r, &phones[i], i, value, &mut wanted, &mut log, w.time.clock(0)()),
            40 => {
                let n = [1, 200, 1000, 1 << 20][r.n(4) as usize];
                w.hub.set_page(n);
                page = n;
                log.push(format!("hub: pages of {n}"));
            }
            41 => {
                let t = if r.n(2) == 0 { vec![] } else { vec![TABLES[r.n(TABLES.len() as u64) as usize].0.to_string()] };
                log.push(format!("hub: pause {t:?}"));
                paused = t.clone();
                w.hub.pause(t);
            }
            42 => {
                w.hub.trim_older(std::time::Duration::from_millis(r.n(30_000))).unwrap();
                log.push("hub: trim by time".into());
            }
            24 => {
                w.hub.trim(r.n(20) as i64).unwrap();
                log.push("hub: trim".into());
            }
            25 => {
                let (json, list): (_, &[&str]) = [(r#"["work"]"#, &["work"][..]), (r#"["home"]"#, &["home"]), (r#"["work","home"]"#, &["work", "home"])][r.n(3) as usize];
                spaces[i] = json;
                phones[i].d.select("space", list).unwrap();
                log.push(format!("d{i}: select {json}"));
            }
            26 => {
                phones[i].run("VACUUM");
                log.push(format!("d{i}: restart"));
                versions[i].update(&mut r, &mut log);
                w.update_phone(&mut phones[i], off[i], versions[i].schema(&mut r));
            }
            27 => {
                w.hub.conn().execute_batch("VACUUM").unwrap();
                log.push("hub: restart".into());
                hub_version.update(&mut r, &mut log);
                w.update_hub(hub_version.schema(&mut r));
                w.hub.set_page(page);
                w.hub.pause(paused.clone());
            }
            _ => {
                let fault = [Fault::None, Fault::None, Fault::RequestLost, Fault::HubStops, Fault::ReplyLost, Fault::DeviceStops][r.n(6) as usize];
                log.push(format!("d{i}: sync, {fault:?}"));
                for _ in 0..1 + r.n(8) {
                    let request = phones[i].d.request().unwrap();
                    for _ in 0..[0, 0, 0, 1, 2][r.n(5) as usize] {
                        w.time.pass(1);
                        value += 1;
                        edit(&mut r, &phones[i], i, value, &mut wanted, &mut log, w.time.clock(0)());
                    }
                    if fault == Fault::RequestLost {
                        break;
                    }
                    if fault == Fault::HubStops {
                        w.stop.store(true, Relaxed); // turns the commit into a rollback
                        // Without anything to write there is no commit to stop.
                        stopped += w.hub.handle(USERS[i], &request).is_err() as u64;
                        w.stop.store(false, Relaxed);
                        w.update_hub(hub_version.schema(&mut r));
                        w.hub.set_page(page);
                        w.hub.pause(paused.clone());
                        break;
                    }
                    let reply = w.hub.handle(USERS[i], &request).unwrap();
                    if fault == Fault::ReplyLost {
                        break;
                    }
                    if fault == Fault::DeviceStops {
                        phones[i].stop.store(true, Relaxed);
                        stopped += phones[i].d.receive(&reply).is_err() as u64;
                        phones[i].stop.store(false, Relaxed);
                        w.update_phone(&mut phones[i], off[i], versions[i].schema(&mut r));
                        break;
                    }
                    if let Outcome::Done(_) = phones[i].d.receive(&reply).unwrap() {
                        break;
                    }
                    let c = phones[i].d.conn();
                    // One with an unsent edit may be, until that is sent.
                    let alone = |child: &str, parent: &str| -> i64 {
                        let unsent = format!("SELECT 1 FROM _sync_out JOIN _sync_schema s ON s.c=0 AND s.name='{child}' WHERE k BETWEEN ((s.t<<56)|(x._id<<8)) AND ((s.t<<56)|(x._id<<8)|255)");
                        c.query_row(&format!("SELECT count(*) FROM {child} x WHERE x.{parent} NOT IN(SELECT id FROM {parent}) AND NOT EXISTS({unsent})"), [], |r| r.get(0)).unwrap_or(0)
                    };
                    let alone = alone("ticket_tag", "ticket") + alone("entry_tag", "entry");
                    if alone > 0 {
                        return Run { stopped, log, problems: vec![format!("a child without its parent\n{}", ["SELECT 'ticket',id,space FROM ticket", "SELECT 'tag',ticket,tag,_id FROM ticket_tag", "SELECT 'entry',id FROM entry", "SELECT 'etag',entry,tag FROM entry_tag", "SELECT 'out',k>>56,k>>8&65535,k&255,batch FROM _sync_out", "SELECT 'load',t,after,scopes FROM _sync_load", "SELECT 'stale',t,id FROM _sync_stale","SELECT 'scope',s FROM _sync_scope", "SELECT 'schema',t,name FROM _sync_schema WHERE c=0"].map(|q| if c.prepare(q).is_ok() { query(c, q) } else { String::new() }).join("\n"))] };
                    }
                }
            }
        }
    }
    w.hub.pause([]);
    if mixed {
        hub_version.missing.clear();
        w.update_hub(hub_version.schema(&mut setup));
    }
    for _ in 0..3 {
        for p in &mut phones {
            w.sync(p);
        }
    }
    let mut problems = vec![];
    for (i, p) in phones.iter().enumerate() {
        for t in 0..TABLES.len() {
            let columns = known(p.d.conn(), t);
            if columns.is_empty() {
                continue;
            }
            let (mut hub, mut device) = (dump(w.hub.conn(), t, &columns, Some((&p.user, spaces[i]))), dump(p.d.conn(), t, &columns, None));
            if t >= 9 {
                let c = p.d.conn();
                if c.prepare("SELECT at FROM entry").is_err() {
                    continue; // cannot know what is old
                }
                // Each device synced at a slightly different time.
                let now = w.time.clock(0)();
                let at = |id: &Value| -> i64 {
                    let id = if let Value::Text(s) = id { s } else { unreachable!() };
                    let c = [w.hub.conn(), c].into_iter().find_map(|c| c.query_row("SELECT at FROM entry WHERE id=?1", [id], |r| r.get(0)).ok());
                    c.unwrap_or(now)
                };
                hub.retain(|r| at(&r[0]) > now - WINDOW);
                device.retain(|r| at(&r[0]) > now - WINDOW || at(&r[0]) < now - WINDOW - 15_000);
            }
            if hub != device {
                problems.push(format!("d{i} {}\n  should be {hub:?}\n  is        {device:?}", TABLES[t].0));
            }
        }
        if p.d.has_unsent().unwrap() {
            problems.push(format!("d{i} still has unsent edits"));
        }
    }
    for (i, x) in &wanted {
        let want = format!("{}|{}|{}", x.qty, x.hi, if skewed { "" } else { &x.name });
        let got = w.get(&format!("SELECT qty,hi,{} FROM item WHERE id='{i}'", if skewed { "''" } else { "name" }));
        if got != want {
            problems.push(format!("{i} should be {want}, is {got}"));
        }
    }
    Run { stopped, log, problems }
}

#[test]
fn every_device_ends_up_right() {
    let env = |k: &str, d: u64| std::env::var(k).map_or(d, |v| v.parse().unwrap());
    let (runs, seed) = (env("RUNS", 300), env("SEED", 1) * 1_000_000);
    // More threads are slower: they wait for each other to get memory. Start more processes instead.
    let threads = env("THREADS", 4);
    let next = std::sync::atomic::AtomicU64::new(0);
    let stopped = std::sync::atomic::AtomicU64::new(0);
    let failed = std::sync::Mutex::new(vec![]);
    std::thread::scope(|s| {
        for _ in 0..threads {
            s.spawn(|| loop {
                let n = next.fetch_add(1, Relaxed);
                if n >= runs {
                    break;
                }
                let r = one(seed + n, n % 2 == 1, &HashSet::new());
                stopped.fetch_add(r.stopped, Relaxed);
                if !r.problems.is_empty() {
                    failed.lock().unwrap().push(n);
                }
            });
        }
    });
    let mut failed = failed.into_inner().unwrap();
    if let Ok(n) = std::env::var("ONLY") {
        failed = vec![n.parse().unwrap()]; // one run in full, shortened if it fails
        println!("{:?}", one(seed + failed[0], failed[0] % 2 == 1, &HashSet::new()).problems);
    }
    let stopped = stopped.into_inner();
    println!("{runs} runs, {} failed, {stopped} commits interrupted", failed.len());
    assert!(runs == 0 || stopped > runs, "the interruptions do not work");
    let Some(n) = failed.first() else { return };
    let mut skip = HashSet::new();
    loop {
        let before = skip.len();
        for step in 0..STEPS {
            if skip.insert(step) && one(seed + n, n % 2 == 1, &skip).problems.is_empty() {
                skip.remove(&step);
            }
        }
        if skip.len() == before {
            break;
        }
    }
    let r = one(seed + n, n % 2 == 1, &skip);
    panic!("{} of {runs} runs failed. Run {n}, shortened:\n{}\n\n{}", failed.len(), r.log.join("\n"), r.problems.join("\n"));
}
