use super::*;

data! {
    /// Four possible futures by two questions that nobody can answer yet.
    Scenarios {
        /// From left to right.
        x: Ends,
        /// From bottom to top.
        y: Ends,
        top_left: Scenario,
        top_right: Scenario,
        bottom_left: Scenario,
        bottom_right: Scenario,
    }
    Ends { low: String, high: String, }
    Scenario {
        name: String,
        /// Two or three short sentences.
        #[serde(default)] text: String,
        /// What you expect, or recommend.
        #[serde(default)] important: bool,
    }
}
impl Scenarios {
    fn all(&self) -> [(&'static str, &Scenario); 4] {
        [("top_left", &self.top_left), ("top_right", &self.top_right), ("bottom_left", &self.bottom_left), ("bottom_right", &self.bottom_right)]
    }
}
impl Kind for Scenarios {
    const ABOUT: &'static str = "Four scenarios, for a decision that depends on two things nobody knows yet.";
    const RULES: &'static [&'static str] = &["The two questions must not depend on each other.", "Each scenario has a name that one can remember.", "One is important: what you bet on."];

    fn check(&self) -> Result<(), Wrong> {
        Ok(())
    }
    fn draw(&self) -> Scene {
        const W: f64 = 340.0;
        const GAP: f64 = 48.0;
        let mut s = Scene::default();
        let texts = self.all().map(|(_, x)| stack(&[(&x.name, Look::Large, if x.important { Role::Accent } else { Role::Ink }), (&x.text, Look::Body, Role::Muted)], W - 40.0, 6));
        let h = grid(texts.iter().map(|t| t.h).fold(0.0, f64::max) + 40.0).max(132.0);
        for (i, ((key, x), t)) in self.all().into_iter().zip(&texts).enumerate() {
            let at = Rect::new((i % 2) as f64 * (W + GAP), (i / 2) as f64 * (h + GAP), W, h);
            s.name(key, &x.name);
            plate(&mut s, key, at, 8.0, PLAIN.or_focus(x.important));
            t.draw(&mut s, key, Depth::Front, at.x + 20.0, at.y + 20.0, Anchor::Start);
        }
        let m = p(W + GAP / 2.0, h + GAP / 2.0);
        let (right, bottom) = (2.0 * W + GAP, 2.0 * h + GAP);
        for (a, b) in [(p(-8.0, m.y), p(right + 8.0, m.y)), (p(m.x, -8.0), p(m.x, bottom + 8.0))] {
            s.line("", Depth::Zone, a, b, stroke(Role::Ink.at(0.5), 1.2));
        }
        let ends = [(p(-20.0, m.y), &self.x.low, Anchor::End), (p(right + 20.0, m.y), &self.x.high, Anchor::Start), (p(m.x, -20.0), &self.y.high, Anchor::Middle), (p(m.x, bottom + 20.0), &self.y.low, Anchor::Middle)];
        for (at, t, a) in ends {
            put(&mut s, "", Depth::Zone, at, t, Look::Label, Role::Ink.full(), a, 200.0);
        }
        only_one_important(&mut s, &self.all().iter().filter(|x| x.1.important).map(|x| x.0).collect::<Vec<_>>());
        s
    }
}

