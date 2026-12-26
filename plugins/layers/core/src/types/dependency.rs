use super::*;
use crate::scene::n;

data! {
    /// Packages or services, and what each needs.
    Dependency {
        nodes: Vec<Node>,
        /// From the one that needs to the one that is needed.
        #[serde(default)] arrows: Vec<Arrow>,
    }
    Node {
        key: String,
        name: String,
        #[serde(default)] detail: String,
        /// "app", "service", "package".
        #[serde(default)] tag: String,
        #[serde(default)] icon: Option<String>,
        #[serde(default)] important: bool,
    }
}
same_data! { Arc(Dependency); }

impl Dependency {
    fn keys(&self) -> Vec<&str> {
        self.nodes.iter().map(|n| &*n.key).collect()
    }
    /// Which arrows are part of a circle: from their end one comes back to their start.
    fn circle(&self) -> Vec<bool> {
        let all = ends(&self.arrows, &self.keys());
        let mut next = vec![vec![]; self.nodes.len()];
        all.iter().for_each(|(a, b)| next[*a].push(*b));
        all.iter().map(|(from, to)| {
            let mut seen = vec![false; next.len()];
            let mut now = vec![*to];
            while let Some(i) = now.pop() {
                if i == *from {
                    return true;
                }
                if !std::mem::replace(&mut seen[i], true) {
                    now.extend(&next[i]);
                }
            }
            false
        }).collect()
    }
    fn important(&self) -> Vec<&str> {
        self.nodes.iter().filter(|n| n.important).map(|n| &*n.key).collect()
    }
}
impl Kind for Dependency {
    const ABOUT: &'static str = "Which package or service needs which, what many need, and circles.";
    const RULES: &'static [&'static str] = &["Arrows go from the one that needs to the one that is needed.", "The number in a box says how many need it. It is counted for you.", "Circles are marked by themselves."];

    fn check(&self) -> Result<(), Wrong> {
        many("nodes", &self.nodes, 1, 300)?;
        self.nodes.iter().enumerate().try_for_each(|(i, n)| check_icon(|| format!("nodes[{i}].icon"), &n.icon))?;
        check_graph("nodes", &self.keys(), ("groups", &[]), &[], &self.arrows)
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let tags: Vec<String> = self.nodes.iter().map(|x| {
            let count = self.arrows.iter().filter(|a| a.to == x.key).count();
            if x.tag.trim().is_empty() { format!("{count} in") } else { format!("{} · {count} in", x.tag.trim().chars().take(20).collect::<String>()) }
        }).collect();
        let cards: Vec<Card> = self.nodes.iter().zip(&tags).map(|(x, tag)| Card { tag, ..Card::plain(&x.key, &x.name, &x.detail, &x.icon, PLAIN, x.important) }).collect();
        let laid = lay(&mut s, &cards.iter().map(|c| Spot::new(c.size(), None)).collect::<Vec<_>>(), &[], edges(&self.arrows, &self.keys()), true, P::default());
        let circle = self.circle();
        for ((a, (way, label)), in_circle) in self.arrows.iter().zip(laid.ways).zip(&circle) {
            if *in_circle {
                let key = a.key();
                s.name(&key, &key);
                wire(&mut s, &key, way, dashed(Role::Accent.full(), 1.4, "4,3").expect("a line"), Head::Full, (&a.from, &a.to));
                if let Some(at) = label {
                    put_label(&mut s, &key, at, &a.label, Role::Accent);
                }
            } else {
                a.draw(&mut s, way, label);
            }
        }
        hops(&mut s);
        cards.iter().zip(laid.boxes).for_each(|(c, at)| c.draw(&mut s, at));
        let all: Vec<String> = self.arrows.iter().zip(&circle).filter(|c| *c.1).map(|c| c.0.key()).collect();
        if !all.is_empty() {
            let few: Vec<&str> = all.iter().take(8).map(|k| &**k).collect();
            s.find("circle", &few, format!("These need each other in a circle: {}. If that is so in reality, leave it and say it in the text.", few.join(", ")));
        }
        only_one_important(&mut s, &self.important());
        too_much(&mut s, "boxes", self.nodes.len(), 15);
        s
    }
}
impl Kind for Arc {
    const ABOUT: &'static str = "Dependencies as arcs over one line. The higher the arc, the farther apart the two are in the order of the list.";
    const RULES: &'static [&'static str] = &["The order says something: from the first to the last layer, or as it is built.", "Up to 12 names. One arrow is important: the one that jumps over too much.", "Arrows that go back are dashed."];

    fn check(&self) -> Result<(), Wrong> {
        many("nodes", &self.0.nodes, 2, 60)?;
        self.0.check()
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let d = &self.0;
        let names: Vec<Stack> = d.nodes.iter().map(|x| stack(&[(&x.name, Look::Name, Role::Ink), (&x.detail, Look::Detail, Role::Muted)], 130.0, 2)).collect();
        let pitch = (names.iter().map(|t| t.w).fold(60.0, f64::max) + 28.0).round();
        let all = ends(&d.arrows, &d.keys());
        let most = all.iter().map(|(a, b)| a.abs_diff(*b)).max().unwrap_or(1) as f64 * pitch / 2.0;
        let flat = (380.0 / most).min(1.0);
        s.line("", Depth::Zone, p(-pitch / 2.0, 0.0), p((d.nodes.len() as f64 - 0.5) * pitch, 0.0), stroke(Role::Ink.at(0.2), 1.0));
        for (a, (from, to)) in d.arrows.iter().zip(&all) {
            let (l, r) = (*from.min(to) as f64 * pitch, *from.max(to) as f64 * pitch);
            let (rx, ry) = ((r - l) / 2.0, (r - l) / 2.0 * flat);
            let key = a.key();
            s.name(&key, if a.label.trim().is_empty() { &key } else { &a.label });
            let role = if a.important { Role::Accent } else { Role::Muted };
            let color = role.at(if a.important { 1.0 } else { 0.7 });
            let line = if from > to { dashed(color, if a.important { 1.8 } else { 1.2 }, "4,3") } else { stroke(color, if a.important { 1.8 } else { 1.2 }) };
            s.add(&key, Depth::Wire, Shape::Path { d: format!("M {} 0 A {} {} 0 0 1 {} 0", n(l), n(rx), n(ry), n(r)), at: Rect::new(l, -ry, r - l, ry), fill: None, stroke: line });
            let end = if from > to { l } else { r };
            tip(&mut s, &key, Depth::Label, p(end, -6.0), p(end, -20.0), role);
            put(&mut s, &key, Depth::Label, p((l + r) / 2.0, -ry - 10.0), &a.label, Look::Label, role.full(), Anchor::Middle, r - l);
        }
        for (i, (x, t)) in d.nodes.iter().zip(&names).enumerate() {
            let at = p(i as f64 * pitch, 0.0);
            s.name(&x.key, &x.name);
            let role = if x.important { Role::Accent } else { Role::Ink };
            s.add(&x.key, Depth::Box, Shape::Circle { at, r: 6.0, fill: Some(role.full()), stroke: stroke(Role::Paper.full(), 1.5) });
            t.draw(&mut s, &x.key, Depth::Front, at.x, 16.0, Anchor::Middle);
        }
        only_one_important(&mut s, &d.important());
        too_much(&mut s, "names", d.nodes.len(), 12);
        s
    }
}

