use super::*;

data! {
    /// Areas of which each is inside the one before.
    Nested {
        /// From the outside to the inside.
        levels: Vec<Level>,
    }
    Level {
        key: String,
        name: String,
        #[serde(default)] detail: String,
        #[serde(default)] icon: Option<String>,
        #[serde(default)] important: bool,
    }
    /// Layers of which each uses the one below.
    Layers {
        /// From the top to the bottom.
        layers: Vec<Level>,
        /// What the top is close to, e.g. "user", and the bottom, e.g. "hardware".
        #[serde(default)] top: String,
        #[serde(default)] bottom: String,
    }
}
impl Kind for Nested {
    const ABOUT: &'static str = "What is inside what: settings that are inherited, scopes, shells. Without arrows.";
    const RULES: &'static [&'static str] = &["3 to 6 levels.", "Everything inside also has what is outside. If not, use an architecture diagram.", "The innermost is usually the important one."];

    fn check(&self) -> Result<(), Wrong> {
        many("levels", &self.levels, 1, 12)?;
        self.levels.iter().enumerate().try_for_each(|(i, x)| check_icon(|| format!("levels[{i}].icon"), &x.icon))?;
        keyed("levels", self.levels.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        const IN: f64 = 28.0;
        const HEAD: f64 = 40.0;
        let mut s = Scene::default();
        let count = self.levels.len();
        // Name and detail are on one line, except in the innermost.
        let line = |x: &Level| if x.icon.is_some() { 32.0 } else { 0.0 } + Look::Name.width(&x.name).min(280.0) + Look::Detail.width(&x.detail).min(280.0) + 56.0;
        let core = stack(&[(&self.levels[count - 1].name, Look::Large, if self.levels[count - 1].important { Role::Accent } else { Role::Ink }), (&self.levels[count - 1].detail, Look::Detail, Role::Muted)], 320.0, 3);
        let wide = self.levels.iter().enumerate().map(|(i, x)| line(x) - 2.0 * IN * (count - 1 - i) as f64).fold(core.w + 64.0, f64::max).max(280.0);
        let icon_high = if self.levels[count - 1].icon.is_some() { 48.0 } else { 0.0 };
        let high = core.h + 56.0 + icon_high;
        for (i, x) in self.levels.iter().enumerate() {
            let deep = (count - 1 - i) as f64;
            let at = Rect::new(IN * i as f64, HEAD * i as f64, wide + 2.0 * IN * deep, high + (HEAD + IN) * deep);
            let role = if x.important { Role::Accent } else { Role::Ink };
            s.name(&x.key, &x.name);
            s.add(&x.key, Depth::Box, Shape::Rect { at, round: 10.0, fill: Some(role.at(if x.important { 0.1 } else { 0.035 })), stroke: stroke(role.at(if x.important || i + 1 == count { 1.0 } else { 0.35 }), 1.0) });
            if i + 1 == count {
                if let Some(icon) = icon(&x.icon) {
                    put_icon(&mut s, &x.key, Depth::Front, p(at.middle().x, at.y + 44.0), 36.0, icon, role);
                }
                core.draw(&mut s, &x.key, Depth::Front, at.middle().x, at.y + 28.0 + icon_high, Anchor::Middle);
                continue;
            }
            let mut left = at.x + 16.0;
            if let Some(icon) = icon(&x.icon) {
                put_icon(&mut s, &x.key, Depth::Front, p(left + 10.0, at.y + HEAD / 2.0), 22.0, icon, role);
                left += 32.0;
            }
            put(&mut s, &x.key, Depth::Front, p(left, at.y + HEAD / 2.0), &x.name, Look::Name, role.full(), Anchor::Start, 280.0);
            put(&mut s, &x.key, Depth::Front, p(at.right() - 16.0, at.y + HEAD / 2.0), &x.detail, Look::Detail, Role::Muted.full(), Anchor::End, 280.0);
        }
        only_one_important(&mut s, &self.levels.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "levels", count, 6);
        s
    }
}
impl Kind for Layers {
    const ABOUT: &'static str = "Layers on top of each other: a protocol stack, a program from the screen down to the hardware.";
    const RULES: &'static [&'static str] = &["3 to 7 layers. Each uses only the one below.", "Name on the left, what it consists of on the right.", "One layer is important: what the text is about."];

    fn check(&self) -> Result<(), Wrong> {
        many("layers", &self.layers, 1, 20)?;
        self.layers.iter().enumerate().try_for_each(|(i, x)| check_icon(|| format!("layers[{i}].icon"), &x.icon))?;
        keyed("layers", self.layers.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        const HIGH: f64 = 64.0;
        const WIDE: f64 = 760.0;
        let mut s = Scene::default();
        let count = self.layers.len();
        for (i, x) in self.layers.iter().enumerate() {
            let at = Rect::new(0.0, HIGH * i as f64, WIDE, HIGH - 6.0);
            let m = at.middle().y;
            let role = if x.important { Role::Accent } else { Role::Ink };
            s.name(&x.key, &x.name);
            plate(&mut s, &x.key, at, 6.0, PLAIN.or_focus(x.important));
            put(&mut s, &x.key, Depth::Front, p(20.0, m), &format!("L{}", count - i), Look::Detail, if x.important { role } else { Role::Soft }.full(), Anchor::Start, 40.0);
            let mut left = 60.0;
            if let Some(icon) = icon(&x.icon) {
                put_icon(&mut s, &x.key, Depth::Front, p(left + 12.0, m), 28.0, icon, role);
                left += 40.0;
            }
            put(&mut s, &x.key, Depth::Front, p(left, m), &x.name, Look::Name, Role::Ink.full(), Anchor::Start, 270.0);
            let t = stack(&[(&x.detail, Look::Detail, Role::Muted)], 340.0, 2);
            t.draw(&mut s, &x.key, Depth::Front, WIDE - 20.0, m - t.h / 2.0, Anchor::End);
        }
        if !self.top.trim().is_empty() || !self.bottom.trim().is_empty() {
            let end = HIGH * count as f64 - 6.0;
            s.line("", Depth::Zone, p(-28.0, 24.0), p(-28.0, end - 16.0), stroke(Role::Soft.full(), 1.0));
            tip(&mut s, "", Depth::Zone, p(-28.0, 16.0), p(-28.0, 40.0), Role::Soft);
            put(&mut s, "", Depth::Zone, p(-16.0, 4.0), &self.top, Look::Label, Role::Soft.full(), Anchor::End, 160.0);
            put(&mut s, "", Depth::Zone, p(-16.0, end - 4.0), &self.bottom, Look::Label, Role::Soft.full(), Anchor::End, 160.0);
        }
        only_one_important(&mut s, &self.layers.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "layers", count, 8);
        s
    }
}

