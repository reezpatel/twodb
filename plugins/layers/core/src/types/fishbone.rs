use super::*;

data! {
    /// What happened, and what could have caused it.
    Fishbone {
        effect: Effect,
        /// 3 to 6 groups of causes.
        groups: Vec<Bone>,
    }
    Effect {
        name: String,
        #[serde(default)] detail: String,
    }
    Bone {
        key: String,
        /// "People", "Data", "Deploy".
        name: String,
        #[serde(default)] causes: Vec<Cause>,
    }
    Cause {
        text: String,
        /// This was it.
        #[serde(default)] root: bool,
    }
}
const HIGH: f64 = 52.0;
const WIDE: f64 = 170.0;
/// How far a bone goes to the left while it goes one point away from the spine.
const SLANT: f64 = 0.5;

impl Kind for Fishbone {
    const ABOUT: &'static str = "All causes that a problem could have, in groups, with the one that was found.";
    const RULES: &'static [&'static str] = &["The effect is what was seen, with numbers.", "Causes that were checked, not everything that is possible.", "At most one or two are the root cause, and only if it is proven."];

    fn check(&self) -> Result<(), Wrong> {
        many("groups", &self.groups, 1, 12)?;
        keyed("groups", self.groups.iter().map(|g| &*g.key), &mut HashSet::from(["effect".into()]))?;
        self.groups.iter().enumerate().try_for_each(|(i, g)| many(&format!("groups[{i}].causes"), &g.causes, 0, 12))
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let most = self.groups.iter().map(|g| g.causes.len()).max().unwrap_or(0) as f64;
        let long = (most + 0.6).max(2.0) * HIGH;
        // One above and one below share a place on the spine.
        let pitch = WIDE + 76.0;
        let end = self.groups.len().div_ceil(2) as f64 * pitch + long * SLANT + 24.0;
        s.line("", Depth::Wire, p(0.0, 0.0), p(end, 0.0), stroke(Role::Ink.full(), 2.0));
        let t = stack(&[("Effect", Look::Tag, Role::Soft), (&self.effect.name, Look::Name, Role::Ink), (&self.effect.detail, Look::Detail, Role::Muted)], 200.0, 3);
        let (w, h) = t.fit(160.0, 80.0);
        s.name("effect", &self.effect.name);
        t.plate(&mut s, "effect", Rect::new(end, -h / 2.0, w, h), 6.0, PLAIN, Anchor::Middle);
        for (i, g) in self.groups.iter().enumerate() {
            let up = if i % 2 == 0 { -1.0 } else { 1.0 };
            let foot = end - 24.0 - (i / 2) as f64 * pitch;
            let found = g.causes.iter().any(|c| c.root);
            let role = if found { Role::Accent } else { Role::Ink };
            let on = |away: f64| p(foot - away * SLANT, up * away);
            s.name(&g.key, &g.name);
            s.line(&g.key, Depth::Wire, on(0.0), on(long), stroke(role.full(), if found { 1.8 } else { 1.2 }));
            let name = stack(&[(&g.name, Look::Label, role)], 180.0, 1);
            let (w, top) = (name.w + 24.0, on(long));
            name.plate(&mut s, &g.key, Rect::new(top.x - w / 2.0, if up < 0.0 { top.y - 28.0 } else { top.y }, w, 28.0), 4.0, PLAIN.or_focus(found), Anchor::Middle);
            for (j, c) in g.causes.iter().enumerate() {
                let at = on((j as f64 + 0.9) * HIGH);
                s.line(&g.key, Depth::Wire, at, p(at.x - 28.0, at.y), stroke(if c.root { Role::Accent } else { Role::Muted }.full(), if c.root { 1.8 } else { 1.0 }));
                let t = stack(&[(&c.text, Look::Body, if c.root { Role::Accent } else { Role::Ink })], WIDE, 2);
                t.draw(&mut s, &g.key, Depth::Front, at.x - 34.0, at.y - t.h / 2.0, Anchor::End);
            }
        }
        let roots: Vec<&str> = self.groups.iter().filter(|g| g.causes.iter().any(|c| c.root)).map(|g| &*g.key).collect();
        too_many_important(&mut s, &roots);
        too_much(&mut s, "groups", self.groups.len(), 6);
        s
    }
}

