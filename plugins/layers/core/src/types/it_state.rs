use super::*;

data! {
    /// Systems as they are today, in areas, with what hurts.
    ItState {
        /// From left to right, e.g. collection, processing, use.
        areas: Vec<Area>,
        systems: Vec<System>,
        #[serde(default)] arrows: Vec<Arrow>,
    }
    Area { key: String, name: String, }
    System {
        key: String,
        /// The key of the area.
        area: String,
        name: String,
        #[serde(default)] detail: String,
        /// What is bad about it, in a few words. Only for the worst.
        #[serde(default)] problem: String,
        /// Not ours.
        #[serde(default)] external: bool,
        #[serde(default)] icon: Option<String>,
    }
}
impl Kind for ItState {
    const ABOUT: &'static str = "The systems of a company as they really are, with files that are carried by hand and other problems, before something is changed.";
    const RULES: &'static [&'static str] = &["Draw what is, not what should be.", "At most three problems, the worst. Then the reader knows where to begin.", "Labels of arrows say how data moves: CSV, email, by hand."];

    fn check(&self) -> Result<(), Wrong> {
        many("areas", &self.areas, 1, 12)?;
        many("systems", &self.systems, 1, 100)?;
        let keys: Vec<&str> = self.systems.iter().map(|n| &*n.key).collect();
        let areas: Vec<&str> = self.areas.iter().map(|n| &*n.key).collect();
        check_graph("systems", &keys, ("areas", &areas), &self.systems.iter().map(|x| Some(&*x.area)).collect::<Vec<_>>(), &self.arrows)?;
        self.systems.iter().enumerate().try_for_each(|(i, n)| check_icon(|| format!("systems[{i}].icon"), &n.icon))
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let keys: Vec<&str> = self.systems.iter().map(|n| &*n.key).collect();
        let bad = |x: &System| !x.problem.trim().is_empty();
        let cards: Vec<Card> = self.systems.iter().map(|x| Card::plain(&x.key, &x.name, &x.detail, &x.icon, if x.external { OUTSIDE } else { PLAIN }, bad(x))).collect();
        let notes: Vec<Stack> = self.systems.iter().map(|x| stack(&[(&x.problem, Look::Detail, Role::Accent)], 200.0, 2)).collect();
        // The problem is below the box, and is part of its place.
        let sizes: Vec<(f64, f64)> = cards.iter().zip(&notes).map(|(c, n)| { let (w, h) = c.size(); if n.h > 0.0 { (grid((n.w + 16.0).max(w) / 2.0) * 2.0, h + grid(n.h + 12.0)) } else { (w, h) } }).collect();
        let of: Vec<usize> = self.systems.iter().map(|x| index(self.areas.iter().map(|a| &*a.key), &x.area)).collect();
        let c = in_columns(&of, &sizes, self.areas.len(), &ends(&self.arrows, &keys), &sizes_of(&self.arrows), p(0.0, HEAD + 8.0), self.areas.iter().map(|a| label_width(&a.name) * 1.05).fold(160.0, f64::max).min(420.0));
        for (a, (x, w)) in self.areas.iter().zip(&c.cols) {
            area(&mut s, &a.key, Rect::new(x - 20.0, 0.0, w + 40.0, c.high + HEAD + 32.0), &a.name, None, AREA);
        }
        draw_arrows(&mut s, &self.arrows, c.ways);
        for ((card, note), at) in cards.iter().zip(&notes).zip(&c.at) {
            if note.h > 0.0 {
                s.add(card.key, Depth::Box, Shape::Rect { at: *at, round: 6.0, fill: Some(Role::Paper.full()), stroke: None });
                s.add(card.key, Depth::Box, Shape::Rect { at: *at, round: 6.0, fill: Some(Role::Accent.at(0.04)), stroke: dashed(Role::Accent.at(0.6), 1.0, "4,3") });
                note.draw(&mut s, card.key, Depth::Front, at.middle().x, at.bottom() - note.h - 6.0, Anchor::Middle);
            }
            card.draw(&mut s, Rect::new(at.x, at.y, at.w, card.size().1));
        }
        let bad: Vec<&str> = self.systems.iter().filter(|x| bad(x)).map(|x| &*x.key).collect();
        if bad.len() > 3 {
            s.find("too_many_important", &bad, "More than three problems. Then none stands out: choose the worst.".into());
        }
        too_much(&mut s, "systems", self.systems.len(), 14);
        s
    }
}

