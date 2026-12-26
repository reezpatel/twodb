use super::*;
use crate::route::{Block, labels, route};

const LANE: f64 = 32.0;
const GAP: f64 = 64.0;

/// Lanes from top to bottom, steps in them, and arrows. The columns follow from the arrows.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Swimlane {
    lanes: Vec<Lane>,
    /// In the order in which they happen.
    steps: Vec<Step>,
    #[serde(default)]
    arrows: Vec<Arrow>,
}
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Lane {
    key: String,
    name: String,
}
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Step {
    key: String,
    /// The key of the lane.
    lane: String,
    name: String,
    #[serde(default)]
    detail: String,
    /// Such as "aws/lambda", "azure/openai", "gcp/bigquery", "logo/redis" or "general/user".
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    important: bool,
}

impl Kind for Swimlane {
    const ABOUT: &'static str = "Who does what: a process that goes from one person, team or system to another.";
    const RULES: &'static [&'static str] = &[
        "Every step belongs to exactly one lane, to whoever does it.",
        "Put the lanes in the order in which they first take part.",
        "The handover that costs most time can be important.",
    ];

    fn check(&self) -> Result<(), Wrong> {
        many("lanes", &self.lanes, 1, 20)?;
        many("steps", &self.steps, 1, 200)?;
        many("arrows", &self.arrows, 0, 400)?;
        let mut keys = HashSet::new();
        let lanes = keyed("lanes", self.lanes.iter().map(|l| &*l.key), &mut keys)?;
        let steps = keyed("steps", self.steps.iter().map(|l| &*l.key), &mut keys)?;
        for (i, l) in self.lanes.iter().enumerate() {
            short(&format!("lanes[{i}].name"), &l.name, 60)?;
        }
        for (i, x) in self.steps.iter().enumerate() {
            if !lanes.contains_key(&*x.lane) {
                return Err(unknown(format!("steps[{i}].lane"), &x.lane, lanes.keys().copied()));
            }
            short(&format!("steps[{i}].name"), &x.name, 200)?;
            short(&format!("steps[{i}].detail"), &x.detail, 200)?;
            check_icon(|| format!("steps[{i}].icon"), &x.icon)?;
        }
        check_arrows(&self.arrows, &mut keys, &steps)
    }

    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let step = |k: &str| self.steps.iter().position(|x| x.key == k).unwrap_or_default();
        let lane: Vec<usize> = self.steps.iter().map(|x| self.lanes.iter().position(|l| l.key == x.lane).unwrap_or_default()).collect();
        let arrows: Vec<(usize, usize)> = self.arrows.iter().map(|a| (step(&a.from), step(&a.to))).collect();
        let columns = columns(&lane, &arrows);

        let cards: Vec<Card> = self.steps.iter().map(|x| Card { key: &x.key, name: &x.name, detail: &x.detail, tag: "", fill: Role::Raised.full(), line: Role::Ink.full(), dash: "", icon: icon(&x.icon), important: x.important }).collect();
        let sizes: Vec<(f64, f64)> = cards.iter().map(|c| c.lines()).map(|l| (l.w, l.h)).collect();
        let count = columns.iter().max().map_or(0, |m| m + 1);
        let mut wide = vec![0.0_f64; count];
        let mut high = vec![48.0_f64; self.lanes.len()];
        for (i, (w, h)) in sizes.iter().enumerate() {
            wide[columns[i]] = wide[columns[i]].max(*w);
            high[lane[i]] = high[lane[i]].max(*h);
        }
        // Between two columns there must be room for the labels of the arrows from one to the other.
        let mut gaps = vec![GAP; count];
        for (a, (from, to)) in self.arrows.iter().zip(&arrows) {
            let (l, r) = (columns[*from].min(columns[*to]), columns[*from].max(columns[*to]));
            if let Some((w, _)) = a.label_size()
                && r == l + 1
            {
                gaps[l] = gaps[l].max(grid(w + 40.0));
            }
        }
        let head = self.lanes.iter().map(|l| Font::Mono.width(&l.name.trim().to_uppercase(), SIDE, 0.18)).fold(80.0, f64::max);
        let head = grid(head + 32.0);
        let mut xs = vec![head + 24.0];
        for c in 0..count {
            xs.push(xs[c] + wide[c] + gaps[c]);
        }
        let mut ys = vec![0.0];
        for (l, h) in high.iter().enumerate() {
            ys.push(ys[l] + h + 2.0 * LANE);
        }
        let right = xs[count] - gaps[count - 1] + 24.0;
        let bottom = ys[self.lanes.len()];

        for (i, l) in self.lanes.iter().enumerate() {
            let y = ys[i];
            s.name(&l.key, &l.name);
            s.line("", Depth::Zone, p(0.0, y), p(right, y), stroke(Role::Ink.at(if i == 0 { 0.22 } else { 0.1 }), 1.0));
            let name = l.name.trim().to_uppercase();
            write(&mut s, &l.key, Depth::Zone, p(16.0, y + high[i] / 2.0 + LANE + 4.0), &name, Font::Mono, SIDE, 0.18, Role::Muted.full(), Anchor::Start);
            // Again farther to the right, for those who have moved the view.
            let mut x = head + 24.0 + 600.0;
            while x + 200.0 < right {
                write(&mut s, "", Depth::Back, p(x, y + 23.0), &name, Font::Mono, LARGE, 0.18, Role::Muted.at(0.25), Anchor::Start);
                x += 600.0;
            }
        }
        s.line("", Depth::Zone, p(0.0, bottom), p(right, bottom), stroke(Role::Ink.at(0.22), 1.0));
        s.line("", Depth::Zone, p(head, 0.0), p(head, bottom), stroke(Role::Ink.at(0.22), 1.0));

        let at: Vec<Rect> = sizes.iter().enumerate().map(|(i, (w, h))| {
            let c = columns[i];
            Rect::new(xs[c] + (wide[c] - w) / 2.0, ys[lane[i]] + LANE + (high[lane[i]] - h) / 2.0, *w, *h)
        }).collect();
        let blocks: Vec<Block> = at.iter().map(|r| Block::rect(*r)).collect();
        let ways = route(&blocks, &arrows);
        let names = labels(&at, &ways, &self.arrows.iter().map(Arrow::label_size).collect::<Vec<_>>());
        for ((a, way), name) in self.arrows.iter().zip(ways).zip(names) {
            a.draw(&mut s, way, name);
        }
        hops(&mut s);
        cards.iter().zip(at).for_each(|(c, at)| c.draw(&mut s, at));

        let important: Vec<String> = self.steps.iter().filter(|x| x.important).map(|x| x.key.clone()).chain(self.arrows.iter().filter(|a| a.important).map(Arrow::key)).collect();
        too_many_important(&mut s, &important.iter().map(|k| &**k).collect::<Vec<_>>());
        too_much(&mut s, "lanes", self.lanes.len(), 6);
        too_much(&mut s, "steps", self.steps.len(), 20);
        for (i, l) in self.lanes.iter().enumerate() {
            if !lane.contains(&i) {
                s.find("empty_lane", &[&l.key], format!("The lane \"{}\" has no steps.", l.name));
            }
        }
        s
    }
}

same_data! { Columns2(Swimlane); }
impl Kind for Columns2 {
    const ABOUT: &'static str = "Who does what, read from top to bottom: a long process with few people or teams. The lanes are columns.";
    const RULES: &'static [&'static str] = &[
        "The data are the same as in the usual form.",
        "Up to 5 lanes. With many steps this form is easier to read, as pages are scrolled down.",
        "The handover that costs most time can be important.",
    ];

    fn check(&self) -> Result<(), Wrong> {
        self.0.check()
    }

    fn draw(&self) -> Scene {
        let me = &self.0;
        let mut s = Scene::default();
        let step = |k: &str| index(me.steps.iter().map(|x| &*x.key), k);
        let lane: Vec<usize> = me.steps.iter().map(|x| index(me.lanes.iter().map(|l| &*l.key), &x.lane)).collect();
        let arrows: Vec<(usize, usize)> = me.arrows.iter().map(|a| (step(&a.from), step(&a.to))).collect();
        let rows = columns(&lane, &arrows);
        let cards: Vec<Card> = me.steps.iter().map(|x| Card { key: &x.key, name: &x.name, detail: &x.detail, tag: "", fill: Role::Raised.full(), line: Role::Ink.full(), dash: "", icon: icon(&x.icon), important: x.important }).collect();
        let sizes: Vec<(f64, f64)> = cards.iter().map(|c| c.lines()).map(|l| (l.w, l.h)).collect();
        let count = rows.iter().max().map_or(0, |m| m + 1);
        let mut high = vec![0.0_f64; count];
        let title = |l: &Lane| Font::Mono.width(&l.name.trim().to_uppercase(), SIDE, 0.18);
        let mut wide: Vec<f64> = me.lanes.iter().map(|l| grid(title(l)).max(120.0)).collect();
        for (i, (w, h)) in sizes.iter().enumerate() {
            high[rows[i]] = high[rows[i]].max(*h);
            wide[lane[i]] = wide[lane[i]].max(*w);
        }
        // Left and right of the steps. A label of an arrow from one lane to the next must fit between them.
        let mut side = LANE;
        for (a, (from, to)) in me.arrows.iter().zip(&arrows) {
            if let Some((w, _)) = a.label_size()
                && lane[*from].abs_diff(lane[*to]) == 1
            {
                side = side.max(grid((w + 40.0) / 2.0));
            }
        }
        const TOP: f64 = 48.0;
        const DOWN: f64 = 56.0;
        let mut xs = vec![0.0];
        wide.iter().enumerate().for_each(|(l, w)| xs.push(xs[l] + w + 2.0 * side));
        let mut ys = vec![TOP + 28.0];
        high.iter().enumerate().for_each(|(r, h)| ys.push(ys[r] + h + DOWN));
        let (right, bottom) = (xs[me.lanes.len()], ys[count] - DOWN + 28.0);
        for (i, l) in me.lanes.iter().enumerate() {
            s.name(&l.key, &l.name);
            let name = l.name.trim().to_uppercase();
            let x = xs[i] + wide[i] / 2.0 + side;
            write(&mut s, &l.key, Depth::Zone, p(x, 30.0), &name, Font::Mono, SIDE, 0.18, Role::Muted.full(), Anchor::Middle);
        }
        for (i, x) in xs.iter().enumerate() {
            let edge = i == 0 || i == me.lanes.len();
            s.line("", Depth::Zone, p(*x, 0.0), p(*x, bottom), stroke(Role::Ink.at(if edge { 0.22 } else { 0.1 }), 1.0));
        }
        for y in [0.0, TOP, bottom] {
            s.line("", Depth::Zone, p(0.0, y), p(right, y), stroke(Role::Ink.at(0.22), 1.0));
        }
        let at: Vec<Rect> = sizes.iter().enumerate().map(|(i, (w, h))| {
            let (l, r) = (lane[i], rows[i]);
            Rect::new(xs[l] + side + (wide[l] - w) / 2.0, ys[r] + (high[r] - h) / 2.0, *w, *h)
        }).collect();
        // The names again farther down, for those who have moved the view.
        let mut next = 640.0;
        for (r, y) in ys.iter().enumerate().take(count).skip(1) {
            if *y - DOWN < next {
                continue;
            }
            next = y + 640.0;
            for (i, l) in me.lanes.iter().enumerate().filter(|(i, _)| !(0..at.len()).any(|k| lane[k] == *i && rows[k] == r)) {
                let name = l.name.trim().to_uppercase();
                write(&mut s, "", Depth::Back, p(xs[i] + 12.0, y + 14.0), &name, Font::Mono, SIDE, 0.18, Role::Muted.at(0.45), Anchor::Start);
            }
        }
        let blocks: Vec<Block> = at.iter().map(|r| Block::rect(*r)).collect();
        let ways = route(&blocks, &arrows);
        let names = labels(&at, &ways, &me.arrows.iter().map(Arrow::label_size).collect::<Vec<_>>());
        for ((a, way), name) in me.arrows.iter().zip(ways).zip(names) {
            a.draw(&mut s, way, name);
        }
        hops(&mut s);
        cards.iter().zip(at).for_each(|(c, at)| c.draw(&mut s, at));
        let important: Vec<String> = me.steps.iter().filter(|x| x.important).map(|x| x.key.clone()).chain(me.arrows.iter().filter(|a| a.important).map(Arrow::key)).collect();
        too_many_important(&mut s, &important.iter().map(|k| &**k).collect::<Vec<_>>());
        too_much(&mut s, "lanes", me.lanes.len(), 5);
        too_much(&mut s, "steps", me.steps.len(), 30);
        for (i, l) in me.lanes.iter().enumerate() {
            if !lane.contains(&i) {
                s.find("empty_lane", &[&l.key], format!("The lane \"{}\" has no steps.", l.name));
            }
        }
        s
    }
}

/// Every step to the right of those before it, and never two in one place. An arrow back to an earlier step in the list does not
/// count, so a circle is no problem.
fn columns(lane: &[usize], arrows: &[(usize, usize)]) -> Vec<usize> {
    let mut out: Vec<usize> = vec![];
    for (i, l) in lane.iter().enumerate() {
        let after = arrows.iter().filter(|a| a.1 == i && a.0 < i).map(|a| if lane[a.0] == *l { out[a.0] + 1 } else { out[a.0] }).max().unwrap_or(0);
        // The next place in this lane that is right of all others in it.
        let free = (0..i).filter(|j| lane[*j] == *l).map(|j| out[j] + 1).max().unwrap_or(0);
        // From one lane to the next directly below is good to see, but not through a lane in between.
        let through = arrows.iter().filter(|a| a.1 == i && a.0 < i && lane[a.0].abs_diff(*l) > 1).map(|a| out[a.0] + 1).max().unwrap_or(0);
        out.push(after.max(free).max(through));
    }
    out
}
