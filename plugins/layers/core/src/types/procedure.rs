use super::*;

data! {
    /// What people do with a form or a thing, step by step, and in whose hands it is.
    Procedure {
        /// Offices or people, from left to right.
        columns: Vec<Office>,
        /// From top to bottom.
        steps: Vec<Step>,
    }
    Office { key: String, name: String, }
    Step {
        key: String,
        /// The key of the column in which it happens.
        column: String,
        #[serde(default)] kind: StepKind,
        /// What the person does: "Checks the receipt".
        action: String,
        /// What it does to the form: "Claim verified".
        #[serde(default)] result: String,
        /// How long: "10 min".
        #[serde(default)] time: String,
        #[serde(default)] important: bool,
    }
}
choice! {
    StepKind {
        /// Something is made or changed.
        Work,
        /// It is carried to another place.
        Move,
        /// It is compared or checked.
        Check,
        /// It waits.
        Wait,
        /// It is kept.
        Store,
    }
}
const KINDS: [(StepKind, &str); 5] = [(StepKind::Work, "Work"), (StepKind::Move, "Move"), (StepKind::Check, "Check"), (StepKind::Wait, "Wait"), (StepKind::Store, "Store")];
const ROW: f64 = 60.0;

fn sign(s: &mut Scene, key: &str, m: P, kind: StepKind, important: bool) {
    let role = if important { Role::Accent } else { Role::Ink };
    let line = stroke(role.full(), 1.2);
    let fill = Some(if important { Role::Accent.at(0.15) } else { Role::Raised.full() });
    let r = 10.0;
    let mut poly = |points: &[(f64, f64)]| {
        let all: Vec<P> = points.iter().map(|(x, y)| p(m.x + x * r, m.y + y * r)).collect();
        poly(s, key, Depth::Front, &all, true, Some(Role::Paper.full()), None);
        poly_with(s, key, &all, fill, line);
    };
    match kind {
        StepKind::Work => {
            s.add(key, Depth::Front, Shape::Circle { at: m, r, fill: Some(Role::Paper.full()), stroke: None });
            s.add(key, Depth::Front, Shape::Circle { at: m, r, fill, stroke: line });
        }
        StepKind::Move => poly(&[(-1.0, -0.5), (0.1, -0.5), (0.1, -1.0), (1.1, 0.0), (0.1, 1.0), (0.1, 0.5), (-1.0, 0.5)]),
        StepKind::Check => poly(&[(-0.95, -0.95), (0.95, -0.95), (0.95, 0.95), (-0.95, 0.95)]),
        StepKind::Wait => {
            // The letter D, as in the charts of the 1920s.
            let half: Vec<(f64, f64)> = (0..=12).map(|i| { let a = f64::from(i) * std::f64::consts::PI / 12.0; (a.sin(), -a.cos()) }).collect();
            poly(&[&[(-0.8, -1.0)][..], &half, &[(-0.8, 1.0)]].concat());
        }
        StepKind::Store => poly(&[(-1.0, -0.85), (1.0, -0.85), (0.0, 1.0)]),
    }
}
fn poly_with(s: &mut Scene, key: &str, points: &[P], fill: Option<Color>, line: Option<crate::scene::Stroke>) {
    poly(s, key, Depth::Front, points, true, fill, line);
}
impl Kind for Procedure {
    const ABOUT: &'static str = "How a form or a thing goes through offices: who does what with it, and where it waits.";
    const RULES: &'static [&'static str] = &["Follow one form, from the first hand to the last.", "Waiting is a step as well. It is usually where the time goes.", "One step is important: the one to change."];

    fn check(&self) -> Result<(), Wrong> {
        many("columns", &self.columns, 1, 10)?;
        many("steps", &self.steps, 1, 80)?;
        let mut seen = HashSet::new();
        let columns = keyed("columns", self.columns.iter().map(|c| &*c.key), &mut seen)?;
        keyed("steps", self.steps.iter().map(|x| &*x.key), &mut seen)?;
        for (i, x) in self.steps.iter().enumerate() {
            if !columns.contains_key(&*x.column) {
                return Err(unknown(format!("steps[{i}].column"), &x.column, columns.keys().copied()));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        const FIRST: f64 = 320.0;
        const WIDE: f64 = 220.0;
        const HEAD: f64 = 40.0;
        let mut s = Scene::default();
        let (right, bottom) = (FIRST + WIDE * self.columns.len() as f64, HEAD + ROW * self.steps.len() as f64 + 8.0);
        put(&mut s, "", Depth::Zone, p(12.0, HEAD / 2.0), "Who does what", Look::Label, Role::Soft.full(), Anchor::Start, 280.0);
        for (i, c) in self.columns.iter().enumerate() {
            let x = FIRST + WIDE * i as f64;
            s.name(&c.key, &c.name);
            s.line("", Depth::Zone, p(x, 0.0), p(x, bottom), stroke(Role::Ink.at(0.14), 0.8));
            put(&mut s, &c.key, Depth::Zone, p(x + 12.0, HEAD / 2.0), &c.name, Look::Label, Role::Ink.full(), Anchor::Start, WIDE - 24.0);
        }
        s.add("", Depth::Back, Shape::Rect { at: Rect::new(0.0, 0.0, right, bottom), round: 6.0, fill: Some(Role::Ink.at(0.02)), stroke: stroke(Role::Ink.at(0.2), 0.8) });
        s.line("", Depth::Zone, p(0.0, HEAD), p(right, HEAD), stroke(Role::Ink.at(0.2), 0.8));
        let of: Vec<usize> = self.steps.iter().map(|x| index(self.columns.iter().map(|c| &*c.key), &x.column)).collect();
        let at = |i: usize| p(FIRST + WIDE * of[i] as f64 + 28.0, HEAD + ROW * (i as f64 + 0.5));
        for (i, x) in self.steps.iter().enumerate() {
            let m = at(i);
            s.name(&x.key, &x.action);
            if i + 1 < self.steps.len() {
                let to = at(i + 1);
                let y = m.y + ROW / 2.0;
                let line = stroke(Role::Muted.full(), 1.2);
                poly(&mut s, "", Depth::Wire, &if to.x == m.x { vec![m, to] } else { vec![m, p(m.x, y), p(to.x, y), to] }, false, None, line);
            }
            let role = if x.important { Role::Accent } else { Role::Ink };
            put(&mut s, &x.key, Depth::Front, p(12.0, m.y), &format!("{:02}", i + 1), Look::Detail, Role::Soft.full(), Anchor::Start, 24.0);
            let t = stack(&[(&x.action, Look::Body, role), (&x.time, Look::Detail, Role::Soft)], FIRST - 56.0, 2);
            t.draw(&mut s, &x.key, Depth::Front, 40.0, m.y - t.h / 2.0, Anchor::Start);
            sign(&mut s, &x.key, m, x.kind, x.important);
            // Paper behind it, as the line to another column may run below.
            let t = stack(&[(&x.result, Look::Body, if x.important { Role::Accent } else { Role::Muted })], WIDE - 60.0, 2);
            t.draw(&mut s, &x.key, Depth::Front, m.x + 20.0, m.y - t.h / 2.0, Anchor::Start);
        }
        let mut x = 0.0;
        for (kind, name) in KINDS {
            let count = self.steps.iter().filter(|x| x.kind == kind).count();
            sign(&mut s, "", p(x + 11.0, bottom + 28.0), kind, false);
            let text = format!("{name}: {count}");
            put(&mut s, "", Depth::Front, p(x + 30.0, bottom + 28.0), &text, Look::Detail, Role::Muted.full(), Anchor::Start, 100.0);
            x += 116.0;
        }
        only_one_important(&mut s, &self.steps.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "steps", self.steps.len(), 16);
        s
    }
}

