use super::*;

data! {
    /// Who does what, one step after the other, with what goes in and comes out.
    Process {
        /// People or teams, from top to bottom.
        lanes: Vec<Lane>,
        /// In their order. Each has a column of its own.
        steps: Vec<Step>,
        /// Leave it out if each step just follows the one before.
        #[serde(default)] arrows: Vec<Arrow>,
    }
    Lane { key: String, name: String, }
    Step {
        key: String,
        /// The key of the lane.
        lane: String,
        /// One word above the column: "Verify".
        #[serde(default)] phase: String,
        name: String,
        /// With what: "service desk".
        #[serde(default)] tool: String,
        /// What goes in, in one or two words: "order".
        #[serde(default)] input: String,
        /// What comes out: "pick list".
        #[serde(default)] output: String,
        /// Such as "logo/trino".
        #[serde(default)] icon: Option<String>,
        #[serde(default)] important: bool,
    }
}
same_data! { DataFlow(Process); }

impl Kind for Process {
    const ABOUT: &'static str = "A repeated process with owners, inputs and outputs: an order, a request for leave, an audit.";
    const RULES: &'static [&'static str] = &["One step for each phase, up to 9.", "Input and output are things, not verbs.", "One step is important: where it usually goes wrong, or where the value is made."];

    fn check(&self) -> Result<(), Wrong> {
        many("lanes", &self.lanes, 1, 20)?;
        many("steps", &self.steps, 1, 40)?;
        self.steps.iter().enumerate().try_for_each(|(i, n)| check_icon(|| format!("steps[{i}].icon"), &n.icon))?;
        let keys: Vec<&str> = self.steps.iter().map(|x| &*x.key).collect();
        check_graph("steps", &keys, ("lanes", &self.lanes.iter().map(|x| &*x.key).collect::<Vec<_>>()), &self.steps.iter().map(|x| Some(&*x.lane)).collect::<Vec<_>>(), &self.arrows)
    }
    fn draw(&self) -> Scene {
        const PAD: f64 = 24.0;
        const GAP: f64 = 40.0;
        let mut s = Scene::default();
        let texts: Vec<Stack> = self.steps.iter().map(|x| {
            let change = [x.input.trim(), x.output.trim()].into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" → ");
            stack(&[(&x.name, Look::Name, Role::Ink), (&change, Look::Detail, Role::Muted), (&x.tool, Look::Detail, Role::Soft)], 160.0, 2)
        }).collect();
        let sizes: Vec<(f64, f64)> = texts.iter().zip(&self.steps).map(|(t, x)| { let (w, h) = t.fit(124.0, 60.0); (w, h + if x.icon.is_some() { 32.0 } else { 0.0 }) }).collect();
        let simple: Vec<Arrow> = self.steps.windows(2).map(|x| Arrow::simple(&x[0].key, &x[1].key, "")).collect();
        let arrows = if self.arrows.is_empty() { &simple } else { &self.arrows };
        let keys: Vec<&str> = self.steps.iter().map(|x| &*x.key).collect();
        let lane: Vec<usize> = self.steps.iter().map(|x| index(self.lanes.iter().map(|l| &*l.key), &x.lane)).collect();
        let owners: Vec<Stack> = self.lanes.iter().map(|l| stack(&[(&l.name, Look::Label, Role::Ink)], 130.0, 2)).collect();
        let head = grid(owners.iter().map(|t| t.w).fold(72.0, f64::max) + 32.0);
        let ends = ends(arrows, &keys);
        let names = sizes_of(arrows);
        let mut xs = vec![head + PAD];
        for (i, (w, _)) in sizes.iter().enumerate() {
            let label = ends.iter().zip(&names).filter(|((a, b), _)| *a.min(b) == i && a.abs_diff(*b) == 1).filter_map(|(_, n)| n.map(|n| n.0 + 40.0)).fold(0.0, f64::max);
            xs.push(xs[i] + w + label.max(GAP));
        }
        let high: Vec<f64> = (0..self.lanes.len()).map(|l| (0..lane.len()).filter(|i| lane[*i] == l).map(|i| sizes[i].1).fold(48.0, f64::max) + 2.0 * PAD).collect();
        let mut ys = vec![48.0];
        high.iter().enumerate().for_each(|(i, h)| ys.push(ys[i] + h));
        let right = xs[sizes.len()] - GAP + PAD;
        for (i, (l, t)) in self.lanes.iter().zip(&owners).enumerate() {
            s.name(&l.key, &l.name);
            if i % 2 == 0 {
                s.add("", Depth::Back, Shape::Rect { at: Rect::new(0.0, ys[i], right, high[i]), round: 0.0, fill: Some(Role::Ink.at(0.03)), stroke: None });
            }
            s.line("", Depth::Zone, p(0.0, ys[i]), p(right, ys[i]), stroke(Role::Ink.at(0.14), 0.8));
            t.draw(&mut s, &l.key, Depth::Zone, 16.0, ys[i] + (high[i] - t.h) / 2.0, Anchor::Start);
            if !lane.contains(&i) {
                s.find("empty_lane", &[&l.key], format!("The lane \"{}\" has no steps.", l.name));
            }
        }
        let bottom = ys[self.lanes.len()];
        s.line("", Depth::Zone, p(0.0, bottom), p(right, bottom), stroke(Role::Ink.at(0.14), 0.8));
        s.line("", Depth::Zone, p(head, ys[0]), p(head, bottom), stroke(Role::Ink.at(0.22), 1.0));
        let at: Vec<Rect> = sizes.iter().enumerate().map(|(i, (w, h))| Rect::new(xs[i], ys[lane[i]] + (high[lane[i]] - h) / 2.0, *w, *h)).collect();
        for (i, (x, at)) in self.steps.iter().zip(&at).enumerate() {
            put(&mut s, "", Depth::Zone, p(at.middle().x, 10.0), &(i + 1).to_string(), Look::Detail, Role::Soft.full(), Anchor::Middle, 40.0);
            put(&mut s, "", Depth::Zone, p(at.middle().x, 28.0), &x.phase, Look::Label, if x.important { Role::Accent } else { Role::Ink }.full(), Anchor::Middle, at.w + 24.0);
        }
        draw_arrows(&mut s, arrows, find_ways(&at, &ends, &names));
        for ((x, t), at) in self.steps.iter().zip(&texts).zip(&at) {
            s.name(&x.key, &x.name);
            plate(&mut s, &x.key, *at, 6.0, PLAIN.or_focus(x.important));
            let mut y = at.middle().y - t.h / 2.0;
            if let Some(icon) = icon(&x.icon) {
                put_icon(&mut s, &x.key, Depth::Front, p(at.middle().x, y), 28.0, icon, Role::Ink);
                y += 16.0;
            }
            t.draw(&mut s, &x.key, Depth::Front, at.middle().x, y, Anchor::Middle);
        }
        only_one_important(&mut s, &self.steps.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "steps", self.steps.len(), 9);
        s
    }
}
impl Kind for DataFlow {
    const ABOUT: &'static str = "How data moves through the hands of people: who takes it, changes it, and passes it on, with which tool.";
    const RULES: &'static [&'static str] = &["Lanes are roles: data engineer, analyst.", "Input and output are data: \"raw table\", \"dashboard\".", "Up to 7 steps, each with a phase: ingest, store, transform."];
    fn check(&self) -> Result<(), Wrong> {
        self.0.check()
    }
    fn draw(&self) -> Scene {
        self.0.draw()
    }
}

