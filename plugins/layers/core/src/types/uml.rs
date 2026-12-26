use super::*;

data! {
    /// Classes with fields and methods, and how they depend on each other.
    Uml {
        classes: Vec<Class>,
        #[serde(default)] relations: Vec<Relation>,
    }
    Class {
        key: String,
        name: String,
        /// "interface", "abstract", "enum".
        #[serde(default)] kind: String,
        /// "- id: String"
        #[serde(default)] fields: Vec<String>,
        /// "+ pay(amount: Money): Receipt"
        #[serde(default)] methods: Vec<String>,
        #[serde(default)] important: bool,
    }
    Relation {
        #[serde(default)] key: Option<String>,
        from: String,
        to: String,
        #[serde(default)] kind: RelationKind,
        #[serde(default)] label: String,
    }
}
choice! {
    RelationKind {
        /// The one knows the other.
        Association,
        /// `from` is a kind of `to`.
        Inherits,
        /// `from` does what the interface `to` says.
        Implements,
        /// `from` owns `to`, which cannot be without it.
        Composition,
        /// `from` has `to`, which can be without it.
        Aggregation,
        /// `from` uses `to` for a moment.
        Uses,
    }
}
const ROW: f64 = 20.0;
const MOST: f64 = 340.0;
impl Class {
    fn size(&self) -> (f64, f64) {
        let rows = self.fields.iter().chain(&self.methods).map(|r| Look::Detail.width(r)).fold(0.0, f64::max);
        let w = rows.max(Look::Name.width(&self.name)).max(Look::Detail.width(&self.kind) + 14.0).min(MOST);
        let parts = [&self.fields, &self.methods].iter().filter(|p| !p.is_empty()).map(|p| p.len() as f64 * ROW + 12.0).sum::<f64>();
        (grid((w + 28.0).max(140.0) / 2.0) * 2.0, grid((self.head() + parts) / 2.0) * 2.0)
    }
    fn head(&self) -> f64 {
        if self.kind.trim().is_empty() { 36.0 } else { 48.0 }
    }
}
impl RelationKind {
    /// What others are built on is above them.
    fn up(self) -> bool {
        matches!(self, RelationKind::Inherits | RelationKind::Implements)
    }
}
impl Uml {
    fn arrows(&self) -> Vec<Arrow> {
        self.relations.iter().map(|r| Arrow { key: r.key.clone(), ..Arrow::simple(&r.from, &r.to, &r.label) }).collect()
    }
}
impl Kind for Uml {
    const ABOUT: &'static str = "Classes and interfaces of a program: what they have, what they do, and which knows which.";
    const RULES: &'static [&'static str] = &["Only the classes and members that explain the design.", "+ is public, - is private.", "An interface is important if everything goes through it."];

    fn check(&self) -> Result<(), Wrong> {
        many("classes", &self.classes, 1, 150)?;
        for (i, c) in self.classes.iter().enumerate() {
            many(&format!("classes[{i}].fields"), &c.fields, 0, 60)?;
            many(&format!("classes[{i}].methods"), &c.methods, 0, 60)?;
        }
        check_graph("classes", &self.classes.iter().map(|n| &*n.key).collect::<Vec<_>>(), ("groups", &[]), &[], &self.arrows())
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let keys: Vec<&str> = self.classes.iter().map(|n| &*n.key).collect();
        let arrows = self.arrows();
        let mut plan = edges(&arrows, &keys);
        for (e, _) in plan.iter_mut().zip(&self.relations).filter(|(_, r)| r.kind.up()) {
            std::mem::swap(&mut e.from, &mut e.to);
        }
        let laid = lay(&mut s, &self.classes.iter().map(|c| Spot::new(c.size(), None)).collect::<Vec<_>>(), &[], plan, true, P::default());
        for ((a, r), (mut way, label)) in arrows.iter().zip(&self.relations).zip(laid.ways) {
            if r.kind.up() {
                way.reverse();
            }
            let key = a.key();
            s.name(&key, if a.label.trim().is_empty() { &key } else { &a.label });
            let line = if matches!(r.kind, RelationKind::Implements | RelationKind::Uses) { dashed(Role::Muted.full(), 1.0, "4,3") } else { stroke(Role::Muted.full(), 1.2) }.expect("a line");
            let head = if matches!(r.kind, RelationKind::Uses | RelationKind::Association) { Head::Open } else { Head::None };
            let (first, second, end, before) = (way[0], way[1], way[way.len() - 1], way[way.len() - 2]);
            wire(&mut s, &key, way, line, head, (&a.from, &a.to));
            // Along the line and across it.
            let toward = |a: P, b: P, long: f64, wide: f64| {
                let d = (b.x - a.x).hypot(b.y - a.y).max(0.001);
                let (x, y) = ((b.x - a.x) / d, (b.y - a.y) / d);
                p(a.x + x * long - y * wide, a.y + y * long + x * wide)
            };
            let mut sign = |points: &[P], fill: Role| poly(&mut s, &key, Depth::Label, points, true, Some(fill.full()), stroke(Role::Ink.full(), 1.0));
            match r.kind {
                RelationKind::Inherits | RelationKind::Implements => sign(&[end, toward(end, before, 12.0, 6.0), toward(end, before, 12.0, -6.0)], Role::Paper),
                RelationKind::Composition | RelationKind::Aggregation => sign(&[first, toward(first, second, 8.0, 5.0), toward(first, second, 16.0, 0.0), toward(first, second, 8.0, -5.0)], if r.kind == RelationKind::Composition { Role::Ink } else { Role::Paper }),
                _ => {}
            }
            if let Some(at) = label {
                put_label(&mut s, &key, at, &a.label, Role::Muted);
            }
        }
        hops(&mut s);
        for (c, at) in self.classes.iter().zip(laid.boxes) {
            let k = &c.key;
            s.name(k, &c.name);
            plate(&mut s, k, at, 4.0, PLAIN.or_focus(c.important));
            let role = if c.important { Role::Accent } else { Role::Ink };
            let kind = if c.kind.trim().is_empty() { String::new() } else { format!("«{}»", c.kind.trim()) };
            stack(&[(&kind, Look::Detail, Role::Soft), (&c.name, Look::Name, Role::Ink)], MOST, 1).draw(&mut s, k, Depth::Front, at.middle().x, at.y + 9.0, Anchor::Middle);
            let mut y = at.y + c.head();
            for rows in [&c.fields, &c.methods].into_iter().filter(|r| !r.is_empty()) {
                s.line(k, Depth::Front, p(at.x, y), p(at.right(), y), stroke(role.at(0.35), 0.8));
                for (i, r) in rows.iter().enumerate() {
                    put(&mut s, k, Depth::Front, p(at.x + 14.0, y + 6.0 + ROW * (i as f64 + 0.5)), r, Look::Detail, Role::Muted.full(), Anchor::Start, MOST);
                }
                y += rows.len() as f64 * ROW + 12.0;
            }
        }
        only_one_important(&mut s, &self.classes.iter().filter(|n| n.important).map(|n| &*n.key).collect::<Vec<_>>());
        too_much(&mut s, "classes", self.classes.len(), 10);
        s
    }
}

