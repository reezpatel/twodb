use super::*;

data! {
    /// The same system before and after a change. Everything is written once, with what happens to it.
    Delta {
        /// What it is called on both sides. "Before" and "After" if left out.
        #[serde(default)] before: String,
        #[serde(default)] after: String,
        nodes: Vec<Part>,
        #[serde(default)] arrows: Vec<Line>,
    }
    Part {
        key: String,
        name: String,
        /// Now, or before if it is removed.
        #[serde(default)] detail: String,
        /// The detail before, if it has changed.
        #[serde(default)] was: String,
        #[serde(default)] change: Change,
        /// Such as "aws/lambda".
        #[serde(default)] icon: Option<String>,
    }
    Line {
        /// Needed only if there are several arrows between the same two parts.
        #[serde(default)] key: Option<String>,
        from: String,
        to: String,
        #[serde(default)] label: String,
        #[serde(default)] change: Change,
    }
}
choice! { Change { Same, Added, Removed, Changed } }
impl Change {
    fn sign(self) -> &'static str {
        match self {
            Change::Same => "",
            Change::Added => "+ added",
            Change::Removed => "− removed",
            Change::Changed => "~ changed",
        }
    }
    fn role(self) -> Role {
        match self {
            Change::Same => Role::Ink,
            Change::Added => Role::Accent,
            Change::Removed => Role::Soft,
            Change::Changed => Role::Link,
        }
    }
}
impl Delta {
    fn arrows(&self) -> Vec<Arrow> {
        self.arrows.iter().map(|a| Arrow { key: a.key.clone(), kind: if a.change == Change::Removed { ArrowKind::Weak } else { ArrowKind::Normal }, important: a.change == Change::Added, ..Arrow::simple(&a.from, &a.to, &a.label) }).collect()
    }
}
impl Part {
    fn texts(&self, now: bool) -> &str {
        if now || self.was.trim().is_empty() { &self.detail } else { &self.was }
    }
    fn card(&self, now: bool, skin: Skin) -> Card<'_> {
        Card { tag: self.change.sign(), ..Card::plain(&self.key, &self.name, self.texts(now), &self.icon, skin, false) }
    }
}
impl Kind for Delta {
    const ABOUT: &'static str = "What a change does to a system: the same drawing before and after, and a list of all changes.";
    const RULES: &'static [&'static str] = &["Write also what stays, so a reader knows the place.", "Up to 8 parts. A large change is several diagrams.", "A replaced part is one that is removed and one that is added."];

    fn check(&self) -> Result<(), Wrong> {
        many("nodes", &self.nodes, 1, 100)?;
        let keys: Vec<&str> = self.nodes.iter().map(|n| &*n.key).collect();
        check_graph("nodes", &keys, ("groups", &[]), &[], &self.arrows())?;
        self.nodes.iter().enumerate().try_for_each(|(i, n)| check_icon(|| format!("nodes[{i}].icon"), &n.icon))
    }
    fn draw(&self) -> Scene {
        const LIST: f64 = 300.0;
        let mut s = Scene::default();
        let keys: Vec<&str> = self.nodes.iter().map(|n| &*n.key).collect();
        let arrows = self.arrows();
        // One box fits the texts of both sides, so nothing moves from one side to the other.
        let size = |n: &Part| {
            let (a, b) = (n.card(false, PLAIN).size(), n.card(true, PLAIN).size());
            (a.0.max(b.0), a.1.max(b.1))
        };
        let spots: Vec<Spot> = self.nodes.iter().map(|n| Spot::new(size(n), None)).collect();
        let laid = lay(&mut s, &spots, &[], edges(&arrows, &keys), true, p(0.0, 64.0));
        let corners = laid.ways.iter().flat_map(|w| w.0.iter().copied().chain(w.1.iter().flat_map(|r| [p(r.x, r.y), p(r.right(), r.bottom())])));
        let all = laid.boxes.iter().fold(Rect::around(corners.chain([p(laid.boxes[0].x, laid.boxes[0].y)])), |a, b| a.join(b));
        let name = |t: &str, other: &str| if t.trim().is_empty() { other.to_string() } else { t.to_string() };
        let titles = [name(&self.before, "Before"), name(&self.after, "After")];
        let side = all.w.max(Look::Large.width(&titles[0])).max(Look::Large.width(&titles[1])).min(all.w.max(320.0));
        for (now, left, title) in [(false, 0.0, &titles[0]), (true, side + LIST + 128.0, &titles[1])] {
            let x = left + (side - all.w) / 2.0 - all.x;
            put(&mut s, "", Depth::Front, p(left, 16.0), title, Look::Large, Role::Ink.full(), Anchor::Start, side);
            let hidden = if now { Change::Removed } else { Change::Added };
            for ((a, line), (way, label)) in arrows.iter().zip(&self.arrows).zip(&laid.ways) {
                let gone = |k: &str| self.nodes.iter().any(|n| n.key == k && n.change == hidden);
                if line.change != hidden && !gone(&a.from) && !gone(&a.to) {
                    a.draw(&mut s, way.iter().map(|q| p(q.x + x, q.y)).collect(), label.map(|l| l.moved(x, 0.0)));
                }
            }
            for (n, at) in self.nodes.iter().zip(&laid.boxes).filter(|(n, _)| n.change != hidden) {
                let skin = match n.change {
                    Change::Same => PLAIN,
                    Change::Added => FOCUS,
                    Change::Removed => MAYBE,
                    Change::Changed => Skin { fill: Role::Link.at(0.07), line: Role::Link.full(), dash: "" },
                };
                n.card(now, skin).draw(&mut s, at.moved(x, 0.0));
            }
        }
        // The list between them.
        let x = side + 64.0;
        put(&mut s, "", Depth::Front, p(x, 16.0), "Changes", Look::Large, Role::Ink.full(), Anchor::Start, LIST);
        let named = |k: &str| self.nodes.iter().find(|n| n.key == k).map_or(k, |n| &n.name).to_string();
        let mut rows: Vec<(Change, String, String)> = self.nodes.iter().filter(|n| n.change != Change::Same).map(|n| (n.change, n.name.clone(), if n.was.trim().is_empty() { n.detail.clone() } else { format!("{} → {}", n.was, n.detail) })).collect();
        rows.extend(self.arrows.iter().filter(|a| a.change != Change::Same).map(|a| (a.change, format!("{} → {}", named(&a.from), named(&a.to)), a.label.clone())));
        let mut y = 64.0;
        for (c, name, detail) in &rows {
            s.line("", Depth::Zone, p(x, y - 8.0), p(x + LIST, y - 8.0), stroke(Role::Ink.at(0.14), 0.8));
            let t = stack(&[(c.sign(), Look::Tag, c.role()), (name, Look::Name, Role::Ink), (detail, Look::Detail, Role::Muted)], LIST, 2);
            t.draw(&mut s, "", Depth::Front, x, y, Anchor::Start);
            y += t.h + 16.0;
        }
        if rows.is_empty() {
            s.find("no_change", &[], "Nothing changes here. Say what is added, removed or changed.".into());
        }
        too_much(&mut s, "parts", self.nodes.len(), 10);
        s
    }
}

