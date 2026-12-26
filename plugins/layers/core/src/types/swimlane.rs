use super::*;
use crate::route::{Block, labels, route};

pub const ABOUT: &str = "Who does what: a process that goes from one person, team or system to another.";
pub const RULES: &[&str] = &[
    "Every step belongs to exactly one lane, to whoever does it.",
    "Put the lanes in the order in which they first take part.",
    "The handover that costs most time can be important.",
];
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
