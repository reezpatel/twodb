use super::*;

data! {
    /// Stages from left to right, parts in them, arrows, and what goes along all of it.
    HighLevel {
        /// 2 to 6, e.g. sources, storage, analysis.
        stages: Vec<Stage>,
        parts: Vec<Part>,
        #[serde(default)] arrows: Vec<Arrow>,
        /// What all stages use, e.g. orchestration, security. At most four.
        #[serde(default)] bands: Vec<Band>,
    }
    Stage { key: String, name: String, }
    Part {
        key: String,
        /// The key of the stage.
        stage: String,
        name: String,
        #[serde(default)] detail: String,
        /// Not ours.
        #[serde(default)] external: bool,
        /// Such as "logo/airflow".
        #[serde(default)] icon: Option<String>,
        #[serde(default)] important: bool,
    }
    Band {
        key: String,
        name: String,
        #[serde(default)] detail: String,
        #[serde(default)] icon: Option<String>,
    }
}
same_data! { Vertical(HighLevel); }

impl Kind for HighLevel {
    const ABOUT: &'static str = "A whole platform on one page for people who decide: stages from left to right with the main products.";
    const RULES: &'static [&'static str] = &["At most 4 parts in a stage. Leave details to other diagrams.", "Arrows go from one stage to the next.", "Things that all stages use are bands, not parts with many arrows."];

    fn check(&self) -> Result<(), Wrong> {
        many("stages", &self.stages, 1, 10)?;
        many("parts", &self.parts, 1, 100)?;
        many("bands", &self.bands, 0, 10)?;
        let keys: Vec<&str> = self.parts.iter().map(|n| &*n.key).collect();
        let stages: Vec<&str> = self.stages.iter().map(|n| &*n.key).chain(self.bands.iter().map(|b| &*b.key)).collect();
        check_graph("parts", &keys, ("stages", &stages), &self.parts.iter().map(|x| Some(&*x.stage)).collect::<Vec<_>>(), &self.arrows)?;
        for (i, n) in self.parts.iter().enumerate() {
            check_icon(|| format!("parts[{i}].icon"), &n.icon)?;
            if self.bands.iter().any(|b| b.key == n.stage) {
                return Err(wrong(format!("parts[{i}].stage"), "This is a band, not a stage."));
            }
        }
        self.bands.iter().enumerate().try_for_each(|(i, n)| check_icon(|| format!("bands[{i}].icon"), &n.icon))
    }
    fn draw(&self) -> Scene {
        self.paint(false)
    }
}
impl Kind for Vertical {
    const ABOUT: &'static str = "As the usual one, but what all stages use is at the right side. For a page that is wide and not high.";
    const RULES: &'static [&'static str] = HighLevel::RULES;
    fn check(&self) -> Result<(), Wrong> {
        self.0.check()
    }
    fn draw(&self) -> Scene {
        self.0.paint(true)
    }
}
impl HighLevel {
    fn paint(&self, side: bool) -> Scene {
        let mut s = Scene::default();
        let keys: Vec<&str> = self.parts.iter().map(|n| &*n.key).collect();
        let cards: Vec<Card> = self.parts.iter().map(|x| Card::plain(&x.key, &x.name, &x.detail, &x.icon, if x.external { OUTSIDE } else { PLAIN }, x.important)).collect();
        let sizes: Vec<_> = cards.iter().map(Card::size).collect();
        let of: Vec<usize> = self.parts.iter().map(|x| index(self.stages.iter().map(|a| &*a.key), &x.stage)).collect();
        let names = self.stages.iter().map(|x| Look::Label.width(&x.name)).fold(0.0, f64::max);
        let c = in_columns(&of, &sizes, self.stages.len(), &ends(&self.arrows, &keys), &sizes_of(&self.arrows), p(0.0, 68.0), names.min(200.0));
        let bands: Vec<Card> = self.bands.iter().map(|b| Card::plain(&b.key, &b.name, &b.detail, &b.icon, STORE, false)).collect();
        let (band_w, band_h) = bands.iter().map(Card::size).fold((0.0_f64, 0.0_f64), |a, b| (a.0.max(b.0), a.1.max(b.1)));
        let left = -24.0;
        let right = c.cols.last().map_or(0.0, |(x, w)| x + w) + 24.0;
        let right = if side { right } else { right.max(left + band_w) };
        // Each name is in an arrow that points to the next stage.
        for (i, stage) in self.stages.iter().enumerate() {
            let last = i + 1 == self.stages.len();
            let a = if i == 0 { left } else { (c.cols[i - 1].0 + c.cols[i - 1].1 + c.cols[i].0) / 2.0 };
            let b = if last { right } else { (c.cols[i].0 + c.cols[i].1 + c.cols[i + 1].0) / 2.0 - 4.0 };
            let notch = if i == 0 { a } else { a + 12.0 };
            let shape = [p(a, 0.0), p(b, 0.0), p(if last { b } else { b + 12.0 }, 16.0), p(b, 32.0), p(a, 32.0), p(notch, 16.0)];
            s.name(&stage.key, &stage.name);
            poly(&mut s, &stage.key, Depth::Zone, &shape, true, Some(Role::Ink.at(0.07)), stroke(Role::Ink.at(0.2), 0.8));
            put(&mut s, &stage.key, Depth::Front, p((notch + b) / 2.0, 16.0), &stage.name, Look::Label, Role::Ink.full(), Anchor::Middle, b - a - 16.0);
            if !of.contains(&i) {
                s.find("empty_stage", &[&stage.key], format!("The stage \"{}\" is empty.", stage.name));
            }
        }
        // The bands may need more height than the parts.
        let bottom = (68.0 + c.high + 24.0).max(if side { 44.0 + bands.len() as f64 * (band_h + 12.0) - 12.0 } else { 0.0 });
        s.add("", Depth::Back, Shape::Rect { at: Rect::new(left, 44.0, right - left, bottom - 44.0), round: 8.0, fill: Some(Role::Ink.at(0.02)), stroke: stroke(Role::Ink.at(0.14), 0.8) });
        draw_arrows(&mut s, &self.arrows, c.ways);
        cards.iter().zip(&c.at).for_each(|(c, at)| c.draw(&mut s, *at));
        if side {
            let h = (bottom - 44.0 + 12.0) / bands.len().max(1) as f64 - 12.0;
            for (i, card) in bands.iter().enumerate() {
                card.draw(&mut s, Rect::new(right + 12.0, 44.0 + i as f64 * (h + 12.0), band_w, h));
            }
        } else {
            let mut y = bottom + 12.0;
            for card in &bands {
                let h = card.size().1;
                card.draw(&mut s, Rect::new(left, y, right - left, h));
                y += h + 8.0;
            }
        }
        too_many_important(&mut s, &self.parts.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "parts", self.parts.len(), 14);
        s
    }
}

