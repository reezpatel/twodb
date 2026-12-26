use super::*;

data! {
    /// A service seen by the customer, and what happens behind it.
    Blueprint {
        /// In the order in which the customer goes through them.
        stages: Vec<Stage>,
    }
    Stage {
        key: String,
        name: String,
        /// What the customer gets or sees: "Welcome email".
        #[serde(default)] evidence: String,
        /// What the customer does.
        #[serde(default)] customer: String,
        /// What the customer sees of us.
        #[serde(default)] front: String,
        /// What we do, unseen.
        #[serde(default)] back: String,
        /// Other systems that are needed.
        #[serde(default)] support: String,
        /// Where it goes wrong.
        #[serde(default)] problem: Option<RowName>,
    }
    /// What a person does and feels, stage by stage.
    Journey {
        stages: Vec<Moment>,
    }
    Moment {
        key: String,
        name: String,
        /// From -1, bad, to 1, good.
        feeling: f64,
        #[serde(default)] action: String,
        /// Where: "signup form".
        #[serde(default)] place: String,
        /// What annoys, in a few words.
        #[serde(default)] pains: Vec<String>,
    }
}
choice! { RowName { Evidence, Customer, Front, Back, Support } }
const ROWS: [(RowName, &str, &str); 5] = [
    (RowName::Evidence, "Evidence", ""),
    (RowName::Customer, "Customer", "Line of interaction"),
    (RowName::Front, "Front stage", "Line of visibility"),
    (RowName::Back, "Back stage", "Line of internal interaction"),
    (RowName::Support, "Support", ""),
];
const SIDE_WIDE: f64 = 128.0;
/// The number and name of each stage, above its column.
fn heads<'a>(s: &mut Scene, names: impl Iterator<Item = (&'a str, &'a str)>, wide: f64) {
    for (i, (key, name)) in names.enumerate() {
        let x = SIDE_WIDE + (i as f64 + 0.5) * wide;
        s.name(key, name);
        put(s, key, Depth::Front, p(x, 8.0), &format!("Stage {}", i + 1), Look::Tag, Role::Soft.full(), Anchor::Middle, wide - 16.0);
        put(s, key, Depth::Front, p(x, 28.0), name, Look::Name, Role::Ink.full(), Anchor::Middle, wide - 16.0);
    }
}
impl Stage {
    fn text(&self, row: RowName) -> &str {
        match row {
            RowName::Evidence => &self.evidence,
            RowName::Customer => &self.customer,
            RowName::Front => &self.front,
            RowName::Back => &self.back,
            RowName::Support => &self.support,
        }
    }
}
impl Kind for Blueprint {
    const ABOUT: &'static str = "A service from both sides: what a customer does and sees, and what happens behind it to make that work.";
    const RULES: &'static [&'static str] = &["3 to 6 stages.", "A row can be empty in a stage. That says something too.", "Mark the one place where it goes wrong, and follow it down."];

    fn check(&self) -> Result<(), Wrong> {
        many("stages", &self.stages, 1, 16)?;
        keyed("stages", self.stages.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        const WIDE: f64 = 192.0;
        let mut s = Scene::default();
        heads(&mut s, self.stages.iter().map(|x| (&*x.key, &*x.name)), WIDE);
        let right = SIDE_WIDE + WIDE * self.stages.len() as f64;
        let mut y = 52.0;
        for (row, name, line) in ROWS {
            let texts: Vec<Stack> = self.stages.iter().map(|x| stack(&[(x.text(row), Look::Body, if x.problem == Some(row) { Role::Accent } else { Role::Ink })], WIDE - 40.0, 3)).collect();
            let high = texts.iter().map(|t| t.h + 24.0).fold(48.0, f64::max);
            put(&mut s, "", Depth::Zone, p(SIDE_WIDE - 16.0, y + high / 2.0), name, Look::Label, Role::Muted.full(), Anchor::End, SIDE_WIDE - 16.0);
            for (i, (x, t)) in self.stages.iter().zip(&texts).enumerate() {
                let at = Rect::new(SIDE_WIDE + 8.0 + i as f64 * WIDE, y, WIDE - 16.0, high);
                if t.h > 0.0 {
                    let skin = if matches!(row, RowName::Back | RowName::Support) { STORE } else { PLAIN };
                    t.plate(&mut s, &x.key, at, 6.0, skin.or_focus(x.problem == Some(row)), Anchor::Middle);
                } else {
                    s.line("", Depth::Zone, p(at.middle().x - 6.0, at.middle().y), p(at.middle().x + 6.0, at.middle().y), stroke(Role::Ink.at(0.3), 1.0));
                }
            }
            y += high;
            if line.is_empty() {
                y += 12.0;
            } else {
                y += 14.0;
                s.line("", Depth::Zone, p(SIDE_WIDE, y), p(right, y), dashed(if row == RowName::Front { Role::Ink.at(0.7) } else { Role::Ink.at(0.25) }, 1.0, "5,4"));
                put(&mut s, "", Depth::Zone, p(right + 8.0, y), line, Look::Detail, Role::Soft.full(), Anchor::Start, 240.0);
                y += 14.0;
            }
        }
        too_many_important(&mut s, &self.stages.iter().filter(|x| x.problem.is_some()).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "stages", self.stages.len(), 7);
        s
    }
}
impl Kind for Journey {
    const ABOUT: &'static str = "What a person goes through, with a curve of how it feels. To find the worst moment.";
    const RULES: &'static [&'static str] = &["Real observations, not wishes.", "3 to 7 stages.", "The lowest point is marked by itself. Say there what annoys."];

    fn check(&self) -> Result<(), Wrong> {
        many("stages", &self.stages, 1, 20)?;
        keyed("stages", self.stages.iter().map(|x| &*x.key), &mut HashSet::new())?;
        for (i, x) in self.stages.iter().enumerate() {
            many(&format!("stages[{i}].pains"), &x.pains, 0, 6)?;
            if !(-1.0..=1.0).contains(&x.feeling) {
                return Err(wrong(format!("stages[{i}].feeling"), "This must be from -1 to 1."));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        const WIDE: f64 = 208.0;
        const HIGH: f64 = 160.0;
        const TOP: f64 = 64.0;
        let mut s = Scene::default();
        heads(&mut s, self.stages.iter().map(|x| (&*x.key, &*x.name)), WIDE);
        let right = SIDE_WIDE + WIDE * self.stages.len() as f64;
        for (i, name) in ["Good", "Neutral", "Bad"].iter().enumerate() {
            let y = TOP + HIGH / 2.0 * i as f64;
            s.line("", Depth::Zone, p(SIDE_WIDE, y), p(right, y), if i == 1 { stroke(Role::Ink.at(0.2), 1.0) } else { dashed(Role::Ink.at(0.14), 1.0, "3,3") });
            put(&mut s, "", Depth::Zone, p(SIDE_WIDE - 16.0, y), name, Look::Label, Role::Soft.full(), Anchor::End, SIDE_WIDE - 16.0);
        }
        let at: Vec<P> = self.stages.iter().enumerate().map(|(i, x)| p(SIDE_WIDE + (i as f64 + 0.5) * WIDE, TOP + HIGH * (1.0 - x.feeling) / 2.0)).collect();
        poly(&mut s, "", Depth::Wire, &at, false, None, stroke(Role::Ink.full(), 1.8));
        let least = self.stages.iter().map(|x| x.feeling).fold(1.0, f64::min);
        let worst = self.stages.iter().position(|x| x.feeling == least && least < 0.0);
        for (i, (x, q)) in self.stages.iter().zip(&at).enumerate() {
            let role = if worst == Some(i) { Role::Accent } else { Role::Ink };
            s.add(&x.key, Depth::Front, Shape::Circle { at: *q, r: if worst == Some(i) { 7.0 } else { 5.0 }, fill: Some(role.full()), stroke: stroke(Role::Paper.full(), 1.5) });
        }
        let mut y = TOP + HIGH + 28.0;
        for (name, text) in [("Does", (|x: &Moment| vec![x.action.clone()]) as fn(&Moment) -> Vec<String>), ("Where", |x| vec![x.place.clone()]), ("Annoys", |x| x.pains.clone())] {
            let look = if name == "Does" { Look::Body } else { Look::Detail };
            let texts: Vec<Stack> = self.stages.iter().enumerate().map(|(i, x)| {
                let all = text(x);
                let role = if name == "Annoys" { if worst == Some(i) { Role::Accent } else { Role::Ink } } else { Role::Muted };
                stack(&all.iter().map(|t| (&**t, look, if name == "Does" { Role::Ink } else { role })).collect::<Vec<_>>(), WIDE - 32.0, 3)
            }).collect();
            let high = texts.iter().map(|t| t.h).fold(0.0, f64::max);
            if high == 0.0 {
                continue;
            }
            s.line("", Depth::Zone, p(0.0, y - 10.0), p(right, y - 10.0), stroke(Role::Ink.at(0.12), 0.8));
            put(&mut s, "", Depth::Zone, p(SIDE_WIDE - 16.0, y + 8.0), name, Look::Label, Role::Soft.full(), Anchor::End, SIDE_WIDE - 16.0);
            for (i, (x, t)) in self.stages.iter().zip(&texts).enumerate() {
                t.draw(&mut s, &x.key, Depth::Front, at[i].x, y, Anchor::Middle);
            }
            y += high + 22.0;
        }
        too_much(&mut s, "stages", self.stages.len(), 7);
        s
    }
}

