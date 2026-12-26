use super::*;

data! {
    /// A few stages, one after the other.
    Steps {
        steps: Vec<Stage>,
    }
    Stage {
        key: String,
        name: String,
        /// One or two short lines.
        #[serde(default)] detail: String,
        /// Such as "general/search".
        #[serde(default)] icon: Option<String>,
        #[serde(default)] important: bool,
    }
}
impl Kind for Steps {
    const ABOUT: &'static str = "A way in 3 to 7 stages, for people who see it the first time. Without decisions and without dates.";
    const RULES: &'static [&'static str] = &["The names are verbs of one word: Frame, Research, Decide.", "One stage is important: what this is about.", "An icon for each stage, or for none."];

    fn check(&self) -> Result<(), Wrong> {
        many("steps", &self.steps, 1, 12)?;
        self.steps.iter().enumerate().try_for_each(|(i, x)| check_icon(|| format!("steps[{i}].icon"), &x.icon))?;
        keyed("steps", self.steps.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        const WIDE: f64 = 192.0;
        const R: f64 = 32.0;
        let mut s = Scene::default();
        for (i, x) in self.steps.iter().enumerate() {
            let left = i as f64 * WIDE;
            let m = p(left + WIDE / 2.0 + if i == 0 { 0.0 } else { 4.0 }, 0.0);
            let role = if x.important { Role::Accent } else { Role::Ink };
            s.name(&x.key, &x.name);
            // The band is one arrow after the other.
            let shape = [p(left, -22.0), p(left + WIDE - 4.0, -22.0), p(left + WIDE + 8.0, 0.0), p(left + WIDE - 4.0, 22.0), p(left, 22.0), p(left + if i == 0 { 0.0 } else { 12.0 }, 0.0)];
            poly(&mut s, &x.key, Depth::Zone, &shape, true, Some(role.at(if x.important { 0.2 } else { 0.08 })), None);
            s.add(&x.key, Depth::Box, Shape::Circle { at: m, r: R, fill: Some(Role::Paper.full()), stroke: None });
            s.add(&x.key, Depth::Box, Shape::Circle { at: m, r: R, fill: Some(if x.important { Role::Accent.at(0.12) } else { Role::Raised.full() }), stroke: stroke(role.full(), if x.important { 1.6 } else { 1.0 }) });
            match icon(&x.icon) {
                Some(icon) => {
                    put_icon(&mut s, &x.key, Depth::Front, m, 34.0, icon, role);
                    put(&mut s, &x.key, Depth::Front, p(m.x, -R - 16.0), &(i + 1).to_string(), Look::Detail, Role::Soft.full(), Anchor::Middle, 40.0);
                }
                None => put(&mut s, &x.key, Depth::Front, m, &(i + 1).to_string(), Look::Large, role.full(), Anchor::Middle, 40.0),
            }
            stack(&[(&x.name, Look::Large, role), (&x.detail, Look::Body, Role::Muted)], WIDE - 24.0, 3).draw(&mut s, &x.key, Depth::Front, m.x, R + 20.0, Anchor::Middle);
        }
        only_one_important(&mut s, &self.steps.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "steps", self.steps.len(), 7);
        s
    }
}

