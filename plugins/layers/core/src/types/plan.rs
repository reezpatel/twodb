use super::*;

data! {
    /// Rooms and things on the ground, seen from above and from the side.
    Plan2 {
        /// "m". For the size of the ground.
        #[serde(default)] unit: String,
        /// How wide and deep the ground is, in this unit.
        width: f64,
        depth: f64,
        /// Areas on the ground.
        rooms: Vec<Room>,
        /// Bodies: desks, shelves, houses, machines.
        #[serde(default)] things: Vec<Thing>,
    }
    /// x goes from the left corner to the right and down, y from the right corner to the left and down.
    Room {
        key: String,
        name: String,
        #[serde(default)] detail: String,
        x: f64,
        y: f64,
        width: f64,
        depth: f64,
        /// Low walls around it, open at the front.
        #[serde(default)] walls: bool,
        #[serde(default)] important: bool,
    }
    Thing {
        x: f64,
        y: f64,
        width: f64,
        depth: f64,
        height: f64,
        /// How high above the ground it begins.
        #[serde(default)] z: f64,
        #[serde(default)] important: bool,
    }
}
#[derive(Clone, Copy)]
struct Block {
    x: f64,
    y: f64,
    z: f64,
    w: f64,
    d: f64,
    h: f64,
}
impl Block {
    fn at(x: f64, y: f64, z: f64) -> P {
        p(x - y, (x + y) / 2.0 - z)
    }
    /// The four corners at one height: back, right, front, left.
    fn corners(&self, z: f64) -> [P; 4] {
        let (x, y) = (self.x + self.w, self.y + self.d);
        [Block::at(self.x, self.y, z), Block::at(x, self.y, z), Block::at(x, y, z), Block::at(self.x, y, z)]
    }
    /// Whether this one must be painted before the other.
    fn behind(&self, o: &Block) -> bool {
        let e = 1e-6;
        self.x + self.w <= o.x + e || self.y + self.d <= o.y + e || self.z + self.h <= o.z + e
    }
    fn draw(&self, s: &mut Scene, key: &str, important: bool) {
        let (up, low) = (self.corners(self.z + self.h), self.corners(self.z));
        let role = if important { Role::Accent } else { Role::Ink };
        let side = if important { Role::Accent } else { Role::Shade };
        let line = stroke(role.at(0.7), 0.8);
        let faces = [(vec![up[0], up[1], up[2], up[3]], if important { Role::Accent.at(0.16) } else { Role::Raised.at(1.0) }), (vec![up[3], up[2], low[2], low[3]], side.at(if important { 0.3 } else { 0.1 })), (vec![up[2], up[1], low[1], low[2]], side.at(if important { 0.45 } else { 0.22 }))];
        for (points, fill) in faces {
            poly(s, key, Depth::Box, &points, true, Some(Role::Raised.full()), None);
            poly(s, key, Depth::Box, &points, true, Some(fill), line);
        }
    }
}
/// From the back to the front. A block comes after all that are behind it.
fn sorted(blocks: &[(Block, String, bool)]) -> Vec<usize> {
    let mut left: Vec<usize> = (0..blocks.len()).collect();
    left.sort_by(|a, b| { let v = |i: usize| { let b = &blocks[i].0; b.x + b.y + b.z }; v(*a).total_cmp(&v(*b)).then(a.cmp(b)) });
    let mut out = vec![];
    while !left.is_empty() {
        // One that is in front of none of the others. Blocks inside each other have no right order, then the first is taken.
        let next = left.iter().position(|i| left.iter().all(|j| i == j || !blocks[*j].0.behind(&blocks[*i].0) || blocks[*i].0.behind(&blocks[*j].0))).unwrap_or(0);
        out.push(left.remove(next));
    }
    out
}
impl Kind for Plan2 {
    const ABOUT: &'static str = "A place with its rooms and things as a solid plan: an office, a store, a campus.";
    const RULES: &'static [&'static str] = &["Real sizes in one unit, e.g. metres.", "3 to 8 rooms with names. Things have none, they only show what a room is for.", "One room is important."];

    fn check(&self) -> Result<(), Wrong> {
        for (at, v) in [("width", self.width), ("depth", self.depth)] {
            if !(0.001..=1e6).contains(&v) {
                return Err(wrong(at, "This must be more than 0, and at most 1000000."));
            }
        }
        many("rooms", &self.rooms, 1, 60)?;
        many("things", &self.things, 0, 300)?;
        keyed("rooms", self.rooms.iter().map(|x| &*x.key), &mut HashSet::new())?;
        let e = 1e-6;
        let fits = |x: f64, y: f64, w: f64, d: f64| x >= -e && y >= -e && w > 0.0 && d > 0.0 && x + w <= self.width + e && y + d <= self.depth + e;
        for (i, r) in self.rooms.iter().enumerate() {
            if !fits(r.x, r.y, r.width, r.depth) {
                return Err(wrong(format!("rooms[{i}]"), "This is not completely on the ground."));
            }
        }
        for (i, t) in self.things.iter().enumerate() {
            if !fits(t.x, t.y, t.width, t.depth) {
                return Err(wrong(format!("things[{i}]"), "This is not completely on the ground."));
            }
            if t.height <= 0.0 || t.z < 0.0 || t.z + t.height > 2.0 * self.width.max(self.depth) {
                return Err(wrong(format!("things[{i}].height"), "This must be more than 0 and not much higher than the ground is wide."));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let scale = 720.0 / (self.width + self.depth);
        let thick = 8.0;
        let block = |x: f64, y: f64, z: f64, w: f64, d: f64, h: f64| Block { x: x * scale, y: y * scale, z: z * scale, w: w * scale, d: d * scale, h: h * scale };
        let ground = Block { z: -thick, h: thick, ..block(0.0, 0.0, 0.0, self.width, self.depth, 0.0) };
        ground.draw(&mut s, "", false);
        for r in &self.rooms {
            let role = if r.important { Role::Accent } else { Role::Ink };
            s.name(&r.key, &r.name);
            poly(&mut s, &r.key, Depth::Box, &block(r.x, r.y, 0.0, r.width, r.depth, 0.0).corners(0.0), true, Some(role.at(if r.important { 0.16 } else { 0.05 })), stroke(role.at(0.45), 0.8));
        }
        let mut blocks: Vec<(Block, String, bool)> = self.things.iter().map(|t| (block(t.x, t.y, t.z, t.width, t.depth, t.height), String::new(), t.important)).collect();
        for r in self.rooms.iter().filter(|r| r.walls) {
            // Only the two walls at the back, so one can look inside.
            let b = block(r.x, r.y, 0.0, r.width, r.depth, 0.0);
            let (thin, high) = (4.0_f64.min(b.w / 4.0).min(b.d / 4.0), 26.0);
            blocks.push((Block { d: thin, h: high, ..b }, r.key.clone(), r.important));
            blocks.push((Block { w: thin, y: b.y + thin, d: b.d - thin, h: high, ..b }, r.key.clone(), r.important));
        }
        for i in sorted(&blocks) {
            let (b, key, important) = &blocks[i];
            b.draw(&mut s, key, *important);
        }
        // Names at the side, with a line to the middle of the room, as things may stand there.
        let all = s.bounds();
        let texts: Vec<Stack> = self.rooms.iter().map(|r| stack(&[(&r.name, Look::Name, if r.important { Role::Accent } else { Role::Ink }), (&r.detail, Look::Detail, Role::Muted)], 200.0, 2)).collect();
        let middle = |r: &Room| Block::at((r.x + r.width / 2.0) * scale, (r.y + r.depth / 2.0) * scale, 0.0);
        let high = texts.iter().map(|t| t.h).fold(0.0, f64::max) + 14.0;
        // As many at the left as at the right.
        let mut order: Vec<usize> = (0..self.rooms.len()).collect();
        order.sort_by(|a, b| middle(&self.rooms[*a]).x.total_cmp(&middle(&self.rooms[*b]).x).then(a.cmp(b)));
        let half = order.len() / 2;
        for (left, own) in [(true, &order[..half]), (false, &order[half..])] {
            let ys = spread(&own.iter().map(|i| middle(&self.rooms[*i]).y).collect::<Vec<_>>(), high);
            let x = if left { all.x - 24.0 } else { all.right() + 24.0 };
            for (i, y) in own.iter().zip(ys) {
                let (r, q) = (&self.rooms[*i], middle(&self.rooms[*i]));
                let role = if r.important { Role::Accent } else { Role::Ink };
                let turn = if left { x + 12.0 } else { x - 12.0 };
                poly(&mut s, &r.key, Depth::Front, &[q, p(turn, y), p(x + if left { 4.0 } else { -4.0 }, y)], false, None, stroke(role.at(0.55), 0.8));
                s.add(&r.key, Depth::Front, Shape::Circle { at: q, r: 3.0, fill: Some(role.full()), stroke: stroke(Role::Paper.full(), 1.0) });
                texts[*i].draw(&mut s, &r.key, Depth::Front, x, y - texts[*i].h / 2.0, if left { Anchor::End } else { Anchor::Start });
            }
        }
        if !self.unit.trim().is_empty() {
            use super::chart::number;
            let y = s.bounds().bottom() + 20.0;
            put(&mut s, "", Depth::Zone, p(all.middle().x, y), &format!("{} × {} {}", number(self.width), number(self.depth), self.unit.trim()), Look::Detail, Role::Soft.full(), Anchor::Middle, 300.0);
        }
        only_one_important(&mut s, &self.rooms.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "rooms", self.rooms.len(), 10);
        s
    }
}

