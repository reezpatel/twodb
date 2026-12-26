use super::*;
use super::bar::{own_decimals, write_number};

data! {
    /// Levels of which each rests on the one below.
    Pyramid {
        /// From the top to the bottom.
        levels: Vec<Level>,
        /// What gets more toward the top: "rarer", "more expensive".
        #[serde(default)] axis: String,
    }
    Level {
        key: String,
        name: String,
        #[serde(default)] detail: String,
        /// At the side: "4 a year".
        #[serde(default)] note: String,
        #[serde(default)] important: bool,
    }
    /// How many are left after each step.
    Funnel {
        #[serde(default)] unit: String,
        /// From the first to the last.
        steps: Vec<Step>,
    }
    Step {
        key: String,
        name: String,
        value: f64,
        #[serde(default)] important: bool,
    }
}
impl Kind for Pyramid {
    const ABOUT: &'static str = "Few at the top, many at the bottom: levels that rest on each other, e.g. tests, needs, content.";
    const RULES: &'static [&'static str] = &["3 to 6 levels.", "The lower level must really carry the upper one. If not, use a layer stack.", "One level is important."];

    fn check(&self) -> Result<(), Wrong> {
        many("levels", &self.levels, 2, 10)?;
        keyed("levels", self.levels.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        const HIGH: f64 = 76.0;
        const TOP: f64 = 176.0;
        const STEP: f64 = 112.0;
        let mut s = Scene::default();
        // Half of the width at the top of each level.
        let half = |i: usize| (TOP + STEP * i as f64) / 2.0;
        let bottom = HIGH * self.levels.len() as f64;
        for (i, x) in self.levels.iter().enumerate() {
            let y = HIGH * i as f64;
            let (a, b) = (half(i), half(i + 1));
            let role = if x.important { Role::Accent } else { Role::Ink };
            s.name(&x.key, &x.name);
            let fill = if x.important { Role::Accent.at(0.12) } else { Role::Ink.at(0.03 + 0.03 * (self.levels.len() - i) as f64 / self.levels.len() as f64) };
            poly(&mut s, &x.key, Depth::Box, &[p(-a, y), p(a, y), p(b, y + HIGH), p(-b, y + HIGH)], true, Some(fill), stroke(role.full(), 1.0));
            let t = stack(&[(&x.name, Look::Name, role), (&x.detail, Look::Detail, Role::Muted)], 2.0 * a - 24.0, 2);
            t.draw(&mut s, &x.key, Depth::Front, 0.0, y + (HIGH - t.h) / 2.0, Anchor::Middle);
            put(&mut s, &x.key, Depth::Front, p((a + b) / 2.0 + 20.0, y + HIGH / 2.0), &x.note, Look::Detail, if x.important { Role::Accent } else { Role::Muted }.full(), Anchor::Start, 200.0);
        }
        if !self.axis.trim().is_empty() {
            let x = -half(self.levels.len()) - 32.0;
            s.line("", Depth::Zone, p(x, bottom), p(x, 8.0), stroke(Role::Soft.full(), 1.0));
            tip(&mut s, "", Depth::Zone, p(x, 0.0), p(x, 20.0), Role::Soft);
            let text = stack(&[(&self.axis, Look::Label, Role::Soft)], bottom, 1);
            if let Some((t, ..)) = text.lines.first() {
                s.add("", Depth::Zone, Shape::Text { at: p(x - 10.0, bottom / 2.0), text: t.clone(), font: Font::Mono, size: LABEL, spacing: 0.1, color: Role::Soft.full(), anchor: Anchor::Middle, upright: true });
            }
        }
        only_one_important(&mut s, &self.levels.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "levels", self.levels.len(), 6);
        s
    }
}
impl Kind for Funnel {
    const ABOUT: &'static str = "How many go on from one step to the next, and where most are lost. The widths are true.";
    const RULES: &'static [&'static str] = &["Only numbers of the same people or things, and never more than in the step before.", "The part that goes on is calculated for you.", "The step with the largest loss is important."];

    fn check(&self) -> Result<(), Wrong> {
        many("steps", &self.steps, 2, 16)?;
        short("unit", &self.unit, 60)?;
        keyed("steps", self.steps.iter().map(|x| &*x.key), &mut HashSet::new())?;
        for (i, x) in self.steps.iter().enumerate() {
            if x.value < 0.0 || (i == 0 && x.value == 0.0) || (i > 0 && x.value > self.steps[i - 1].value) {
                return Err(wrong(format!("steps[{i}].value"), "This must not be more than in the step before, and not below 0."));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        const WIDE: f64 = 480.0;
        const HIGH: f64 = 52.0;
        const ROW: f64 = 80.0;
        let mut s = Scene::default();
        let half = |v: f64| (v / self.steps[0].value * WIDE / 2.0).max(1.0);
        for (i, x) in self.steps.iter().enumerate() {
            let y = ROW * i as f64;
            let role = if x.important { Role::Accent } else { Role::Ink };
            let w = half(x.value);
            s.name(&x.key, &x.name);
            if i > 0 {
                let before = half(self.steps[i - 1].value);
                poly(&mut s, "", Depth::Zone, &[p(-before, y - ROW + HIGH), p(before, y - ROW + HIGH), p(w, y), p(-w, y)], true, Some(role.at(0.06)), None);
                let part = if self.steps[i - 1].value > 0.0 { x.value / self.steps[i - 1].value * 100.0 } else { 0.0 };
                put(&mut s, "", Depth::Front, p(WIDE / 2.0 + 24.0, y - (ROW - HIGH) / 2.0), &format!("↓ {}%", write_number(part, usize::from(part < 10.0))), Look::Detail, if x.important { Role::Accent } else { Role::Soft }.full(), Anchor::Start, 100.0);
            }
            s.add(&x.key, Depth::Box, Shape::Rect { at: Rect::new(-w, y, 2.0 * w, HIGH), round: 2.0, fill: Some(role.at(if x.important { 0.8 } else { 0.24 })), stroke: None });
            let t = stack(&[(&x.name, Look::Name, Role::Ink)], 200.0, 2);
            t.draw(&mut s, &x.key, Depth::Front, -WIDE / 2.0 - 24.0, y + (HIGH - t.h) / 2.0, Anchor::End);
            put(&mut s, &x.key, Depth::Front, p(WIDE / 2.0 + 24.0, y + HIGH / 2.0), &format!("{} {}", write_number(x.value, own_decimals(x.value).min(2)), self.unit.trim()), Look::Name, role.full(), Anchor::Start, 320.0);
        }
        only_one_important(&mut s, &self.steps.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "steps", self.steps.len(), 8);
        s
    }
}

