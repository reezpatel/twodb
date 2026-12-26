use super::{chart::*, *};

data! {
    /// Amounts that split and come together again. The width of each band is its amount.
    Sankey {
        #[serde(default)] unit: String,
        nodes: Vec<Node>,
        flows: Vec<Flow>,
    }
    Node {
        key: String,
        name: String,
        #[serde(default)] important: bool,
    }
    Flow {
        from: String,
        to: String,
        value: f64,
        #[serde(default)] important: bool,
    }
}
impl Sankey {
    /// The column of each. None if the flows go in a circle.
    fn columns(&self) -> Option<Vec<usize>> {
        let find = |k: &str| index(self.nodes.iter().map(|x| &*x.key), k);
        let all: Vec<(usize, usize)> = self.flows.iter().map(|f| (find(&f.from), find(&f.to))).collect();
        let mut out = vec![0; self.nodes.len()];
        for _ in 0..self.nodes.len() {
            let mut same = true;
            for (a, b) in &all {
                if out[*b] <= out[*a] {
                    out[*b] = out[*a] + 1;
                    same = false;
                }
            }
            if same {
                return Some(out);
            }
        }
        None
    }
}
impl Kind for Sankey {
    const ABOUT: &'static str = "Where an amount goes: money, energy, users. It splits, comes together, and nothing gets lost.";
    const RULES: &'static [&'static str] = &["What comes into a part also goes out. If not, you are told.", "2 to 4 columns, up to 12 parts.", "One flow is important: the loss, or the way to talk about."];

    fn check(&self) -> Result<(), Wrong> {
        many("nodes", &self.nodes, 2, 100)?;
        many("flows", &self.flows, 1, 300)?;
        let keys = keyed("nodes", self.nodes.iter().map(|x| &*x.key), &mut HashSet::new())?;
        for (i, x) in self.flows.iter().enumerate() {
            for (f, k) in [("from", &x.from), ("to", &x.to)] {
                if !keys.contains_key(&**k) {
                    return Err(unknown(format!("flows[{i}].{f}"), k, keys.keys().copied()));
                }
            }
            if x.value < 1e-9 {
                return Err(wrong(format!("flows[{i}].value"), "This must be more than 0."));
            }
        }
        if self.columns().is_none() { Err(wrong("flows", "The flows go in a circle. Each must lead farther to the right.")) } else { Ok(()) }
    }
    fn draw(&self) -> Scene {
        const HIGH: f64 = 420.0;
        const GAP: f64 = 28.0;
        const BAR: f64 = 14.0;
        let mut s = Scene::default();
        let of = self.columns().expect("checked");
        let count = of.iter().max().map_or(1, |m| m + 1);
        let find = |k: &str| index(self.nodes.iter().map(|x| &*x.key), k);
        let ends: Vec<(usize, usize)> = self.flows.iter().map(|f| (find(&f.from), find(&f.to))).collect();
        let sum = |i: usize, out: bool| self.flows.iter().zip(&ends).filter(|(_, e)| if out { e.0 == i } else { e.1 == i }).map(|(f, _)| f.value).sum::<f64>();
        let size: Vec<f64> = (0..self.nodes.len()).map(|i| sum(i, true).max(sum(i, false))).collect();
        let own = |c: usize| (0..of.len()).filter(|i| of[*i] == c).collect::<Vec<_>>();
        // All columns have the same scale, so that the fullest one just fits.
        let most = (0..count).map(|c| own(c).iter().map(|i| size[*i]).sum::<f64>()).fold(0.0, f64::max).max(1e-9);
        let scale = HIGH / most;
        let names: Vec<Stack> = self.nodes.iter().zip(&size).map(|(x, v)| stack(&[(&x.name, Look::Name, if x.important { Role::Accent } else { Role::Ink }), (&format!("{} {}", number(*v), self.unit.trim()), Look::Detail, Role::Muted)], 150.0, 2)).collect();
        let pitch = 300.0;
        // The place of each: at the average of where its flows come from, then moved apart.
        let mut y = vec![0.0; of.len()];
        let mut tall = 0.0_f64;
        for c in 0..count {
            let mut order = own(c);
            let want = |i: usize, y: &[f64]| {
                let all: Vec<(f64, f64)> = self.flows.iter().zip(&ends).filter(|(_, e)| e.1 == i).map(|(f, e)| (f.value, y[e.0] + size[e.0] * scale / 2.0)).collect();
                let total: f64 = all.iter().map(|a| a.0).sum();
                if total > 0.0 { all.iter().map(|a| a.0 * a.1).sum::<f64>() / total } else { 0.0 }
            };
            let wants: Vec<f64> = (0..of.len()).map(|i| want(i, &y)).collect();
            order.sort_by(|a, b| wants[*a].total_cmp(&wants[*b]).then(a.cmp(b)));
            // Room for the name of each, even if its bar is thin.
            let need = |i: usize| (size[i] * scale).max(names[i].h) + GAP;
            let all: f64 = order.iter().map(|i| need(*i)).sum::<f64>() - GAP;
            let mut at = (HIGH - all) / 2.0;
            for i in order {
                y[i] = at + (need(i) - GAP - size[i] * scale) / 2.0;
                at += need(i);
            }
            tall = tall.max(all);
        }
        let x = |i: usize| of[i] as f64 * pitch;
        // At each bar the flows are in the order of where they go, so they cross little.
        let mut starts = vec![0.0; ends.len()];
        let mut stops = vec![0.0; ends.len()];
        for i in 0..of.len() {
            for out in [true, false] {
                let mut mine: Vec<usize> = (0..ends.len()).filter(|k| if out { ends[*k].0 == i } else { ends[*k].1 == i }).collect();
                let other = |k: usize| y[if out { ends[k].1 } else { ends[k].0 }];
                mine.sort_by(|a, b| other(*a).total_cmp(&other(*b)).then(a.cmp(b)));
                let mut at = y[i];
                for k in mine {
                    if out { starts[k] = at } else { stops[k] = at }
                    at += self.flows[k].value * scale;
                }
            }
        }
        for (k, (f, (a, b))) in self.flows.iter().zip(&ends).enumerate() {
            let h = f.value * scale;
            let color = if f.important { Role::Accent.at(0.4) } else { Role::Ink.at(0.13) };
            use crate::scene::n;
            let (x0, x1) = (x(*a) + BAR, x(*b));
            let m = (x0 + x1) / 2.0;
            let (p0, p1) = (starts[k], stops[k]);
            let d = format!("M {} {} C {} {} {} {} {} {} L {} {} C {} {} {} {} {} {} Z", n(x0), n(p0), n(m), n(p0), n(m), n(p1), n(x1), n(p1), n(x1), n(p1 + h), n(m), n(p1 + h), n(m), n(p0 + h), n(x0), n(p0 + h));
            s.add(&format!("{}->{}", f.from, f.to), Depth::Wire, Shape::Path { d, at: Rect::around([p(x0, p0), p(x1, p1), p(x0, p0 + h), p(x1, p1 + h)]), fill: Some(color), stroke: None });
        }
        for (i, (node, t)) in self.nodes.iter().zip(&names).enumerate() {
            let role = if node.important { Role::Accent } else { Role::Ink };
            let h = (size[i] * scale).max(1.0);
            s.name(&node.key, &node.name);
            s.add(&node.key, Depth::Box, Shape::Rect { at: Rect::new(x(i), y[i], BAR, h), round: 1.0, fill: Some(role.at(0.85)), stroke: None });
            let at = p(x(i) + BAR + 10.0, y[i] + h / 2.0 - t.h / 2.0);
            t.draw(&mut s, &node.key, Depth::Front, at.x, at.y, Anchor::Start);
            let (a, b) = (sum(i, false), sum(i, true));
            if a > 0.0 && b > 0.0 && (a - b).abs() > a.max(b) * 0.005 {
                s.find("does_not_add_up", &[&node.key], format!("{} comes into \"{}\", but {} goes out.", number(a), node.name, number(b)));
            }
            if a == 0.0 && b == 0.0 {
                s.find("no_flow", &[&node.key], format!("Nothing goes to \"{}\" or from it.", node.name));
            }
        }
        only_one_important(&mut s, &self.nodes.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "parts", self.nodes.len(), 16);
        s
    }
}

