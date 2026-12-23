#![allow(dead_code)]
use db_sync::*;
use rusqlite::{Connection, types::ValueRef};
use std::sync::{Arc, atomic::{AtomicBool, AtomicI64, Ordering::Relaxed}};

pub const MEMBER: &str = "EXISTS(SELECT 1 FROM member m WHERE m.conv=r.conv AND m.user=?1 AND m._id<>r._id)";

/// The shapes our plugins need: Tacktick, Unpack, Cord, Fincal and Keeper.
pub fn schema() -> Schema {
    let first = "NOT EXISTS(SELECT 1 FROM member m WHERE m.conv=r.conv AND m._id<>r._id)";
    Schema::new()
        .label("space")
        .table(Table::new("ticket", &["id"]).text("space").text("title").text("status").nullable("number", Type::Integer).scope("space", "space"))
        .table(Table::new("ticket_tag", &["ticket", "tag"]).parent("ticket", "ticket"))
        .table(Table::new("item", &["id"]).text("name").sum("qty").max("hi"))
        .table(Table::new("movement", &["id"]).text("item").integer("delta"))
        .table(entry(Table::new("entry", &["id"]).integer("at").text("text")))
        .table(Table::new("entry_tag", &["entry", "tag"]).parent("entry", "entry"))
        .table(Table::new("conv", &["id"]).text("title").scope("conv", "id").insert_if("1"))
        .table(Table::new("member", &["conv", "user"]).scope("conv", "conv").insert_if(&format!("(r.user=?1 AND {first}) OR {MEMBER}")))
        .table(Table::new("message", &["id"]).text("conv").text("sender").text("body").scope("conv", "conv").rule("r.sender=?1"))
        .table(Table::new("cursor", &["conv", "user"]).max("seq").scope("conv", "conv").rule("r.user=?1"))
        .table(Table::new("account", &["id"]).text("owner").text("name").rule("r.owner=?1"))
        .table(Table::new("bookmark", &["id"]).text("owner").text("url").scope("user", "owner"))
        .grant(&["member"], "SELECT 'conv',conv FROM member WHERE user=?1")
}

/// Devices keep the last 40 seconds.
pub const WINDOW: i64 = 40_000;
pub fn entry(t: Table) -> Table {
    t.window("at", std::time::Duration::from_millis(WINDOW as u64))
}

/// Parts another version, or an app with only some tables, may lack.
pub const OPTIONAL: &[&str] = &[
    "ticket", "ticket_tag", "ticket.title", "ticket.status", "ticket.number", "item.hi", "movement", "entry", "entry_tag", "entry.text", "conv", "conv.title", "message", "message.body", "cursor", "account",
    "account.name", "bookmark", "bookmark.url",
];

/// `schema()` without some parts, and in a random order.
pub fn schema_without(missing: &[&str], r: &mut Rng) -> Schema {
    let has = |x: &str| !missing.contains(&x);
    let first = "NOT EXISTS(SELECT 1 FROM member m WHERE m.conv=r.conv AND m._id<>r._id)";
    let mut columns = |t: Table, all: &[(&str, char)]| {
        let mut all: Vec<_> = all.iter().filter(|(c, _)| has(&format!("{}.{c}", t.name()))).collect();
        let mut t = t;
        while !all.is_empty() {
            let (name, kind) = all.remove(r.n(all.len() as u64) as usize);
            t = match kind {
                't' => t.text(name),
                'n' => t.nullable(name, Type::Integer),
                's' => t.sum(name),
                'm' => t.max(name),
                _ => t.integer(name),
            };
        }
        t
    };
    // Each group keeps its order: a parent comes before its children.
    let mut groups: Vec<Vec<Table>> = vec![];
    if has("ticket") {
        let mut g = vec![columns(Table::new("ticket", &["id"]), &[("space", 't'), ("title", 't'), ("status", 't'), ("number", 'n')]).scope("space", "space")];
        if has("ticket_tag") {
            g.push(Table::new("ticket_tag", &["ticket", "tag"]).parent("ticket", "ticket"));
        }
        groups.push(g);
    }
    groups.push(vec![columns(Table::new("item", &["id"]), &[("name", 't'), ("qty", 's'), ("hi", 'm')])]);
    if has("movement") {
        groups.push(vec![columns(Table::new("movement", &["id"]), &[("item", 't'), ("delta", 'i')])]);
    }
    if has("entry") {
        let mut g = vec![entry(columns(Table::new("entry", &["id"]), &[("at", 'i'), ("text", 't')]))];
        if has("entry_tag") {
            g.push(Table::new("entry_tag", &["entry", "tag"]).parent("entry", "entry"));
        }
        groups.push(g);
    }
    if has("conv") {
        groups.push(vec![columns(Table::new("conv", &["id"]), &[("title", 't')]).scope("conv", "id").insert_if("1")]);
        groups.push(vec![Table::new("member", &["conv", "user"]).scope("conv", "conv").insert_if(&format!("(r.user=?1 AND {first}) OR {MEMBER}"))]);
        if has("message") {
            groups.push(vec![columns(Table::new("message", &["id"]), &[("conv", 't'), ("sender", 't'), ("body", 't')]).scope("conv", "conv").rule("r.sender=?1")]);
        }
        if has("cursor") {
            groups.push(vec![Table::new("cursor", &["conv", "user"]).max("seq").scope("conv", "conv").rule("r.user=?1")]);
        }
    }
    if has("account") {
        groups.push(vec![columns(Table::new("account", &["id"]), &[("owner", 't'), ("name", 't')]).rule("r.owner=?1")]);
    }
    if has("bookmark") {
        groups.push(vec![columns(Table::new("bookmark", &["id"]), &[("owner", 't'), ("url", 't')]).scope("user", "owner")]);
    }
    let mut s = Schema::new().label("space");
    if has("conv") {
        s = s.grant(&["member"], "SELECT 'conv',conv FROM member WHERE user=?1");
    }
    while !groups.is_empty() {
        for t in groups.remove(r.n(groups.len() as u64) as usize) {
            s = s.table(t);
        }
    }
    s
}

pub fn memory() -> Connection {
    Connection::open_in_memory().unwrap()
}
/// A database whose commits fail while the switch is on, as if the process stopped just before.
pub fn stoppable() -> (Connection, Arc<AtomicBool>) {
    let mut c = memory();
    let stop = Arc::new(AtomicBool::new(false));
    let s = stop.clone();
    c.commit_hook(Some(move || s.load(Relaxed))).unwrap();
    (c, stop)
}
pub fn query(c: &Connection, sql: &str) -> String {
    let mut s = c.prepare(sql).unwrap();
    let n = s.column_count();
    let mut rows = s.query([]).unwrap();
    let mut out = vec![];
    while let Some(r) = rows.next().unwrap() {
        let v: Vec<_> = (0..n)
            .map(|i| match r.get_ref(i).unwrap() {
                ValueRef::Null => "null".into(),
                ValueRef::Integer(i) => i.to_string(),
                ValueRef::Text(t) => String::from_utf8_lossy(t).to_string(),
                o => format!("{o:?}"),
            })
            .collect();
        out.push(v.join("|"));
    }
    out.join(" ; ")
}

/// Test time, shared by everyone; each device may be off by some amount.
#[derive(Clone)]
pub struct Time(Arc<AtomicI64>);
impl Time {
    pub fn new() -> Self {
        Time(Arc::new(AtomicI64::new(1_000_000_000)))
    }
    pub fn pass(&self, ms: i64) {
        self.0.fetch_add(ms, Relaxed);
    }
    pub fn clock(&self, off: i64) -> Clock {
        let t = self.0.clone();
        Arc::new(move || t.load(Relaxed) + off)
    }
}

pub struct Phone {
    pub user: String,
    pub d: Device,
    pub stop: Arc<AtomicBool>,
}
impl Phone {
    pub fn run(&self, sql: &str) {
        self.d.conn().execute_batch(sql).unwrap_or_else(|e| panic!("{sql}: {e}"));
    }
    pub fn get(&self, sql: &str) -> String {
        query(self.d.conn(), sql)
    }
}

pub struct World {
    pub time: Time,
    pub hub: Hub,
    pub stop: Arc<AtomicBool>,
    pub schema: Schema,
}
impl World {
    pub fn new() -> Self {
        Self::with(schema())
    }
    pub fn with(schema: Schema) -> Self {
        let time = Time::new();
        let (c, stop) = stoppable();
        World { hub: Hub::open_with_clock(c, schema.clone(), time.clock(0)).unwrap(), stop, time, schema }
    }
    pub fn phone(&self, user: &str) -> Phone {
        self.phone_with_clock(user, 0)
    }
    pub fn phone_with_clock(&self, user: &str, off: i64) -> Phone {
        self.phone_with(user, off, self.schema.clone())
    }
    pub fn phone_with(&self, user: &str, off: i64, schema: Schema) -> Phone {
        let (c, stop) = stoppable();
        let mut d = Device::open_with_clock(c, schema, self.time.clock(off)).unwrap();
        d.select("space", &["work"]).unwrap();
        Phone { user: user.into(), d, stop }
    }
    pub fn sync(&mut self, p: &mut Phone) -> Report {
        self.time.pass(1000);
        let mut all = Report::default();
        let mut asked = 0;
        for _ in 0..100_000 {
            let request = p.d.request().unwrap();
            let reply = self.hub.handle(&p.user, &request).unwrap();
            match p.d.receive(&reply).unwrap() {
                Outcome::Repeat => {
                    asked += 1;
                    assert!(asked < 4, "asked too often");
                }
                Outcome::More(r) => all.add(r),
                Outcome::Done(r) => {
                    all.add(r);
                    return all;
                }
            }
        }
        panic!("never done");
    }
    /// The hub or a device gets another version of the schema.
    pub fn update_hub(&mut self, schema: Schema) {
        let spare = Hub::open(memory(), Schema::new()).unwrap();
        let old = std::mem::replace(&mut self.hub, spare);
        self.hub = Hub::open_with_clock(old.into_conn(), schema, self.time.clock(0)).unwrap();
    }
    pub fn update_phone(&self, p: &mut Phone, off: i64, schema: Schema) {
        let spare = Device::open(memory(), Schema::new()).unwrap();
        let old = std::mem::replace(&mut p.d, spare);
        p.d = Device::open_with_clock(old.into_conn(), schema, self.time.clock(off)).unwrap();
    }
    /// Everyone syncs twice.
    pub fn all(&mut self, phones: &mut [&mut Phone]) {
        for _ in 0..2 {
            for p in phones.iter_mut() {
                self.sync(p);
            }
        }
    }
    pub fn get(&self, sql: &str) -> String {
        query(self.hub.conn(), sql)
    }
}

pub struct Rng(pub u64);
impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(seed.wrapping_mul(0x9E3779B97F4A7C15) | 1)
    }
    pub fn n(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) % n
    }
}
