use super::*;

data! {
    /// What something can be, and what brings it from one state to the next.
    State {
        /// The first one is where it begins.
        states: Vec<One>,
        #[serde(default)] arrows: Vec<Arrow>,
    }
    One {
        key: String,
        name: String,
        #[serde(default)] detail: String,
        /// Nothing has to come after it.
        #[serde(default)] end: bool,
        #[serde(default)] important: bool,
    }
}
impl Kind for State {
    const ABOUT: &'static str = "The states of one thing and what changes them: an order, an article, a connection.";
    const RULES: &'static [&'static str] = &["A state is what it is, not what is done: \"In review\", not \"Review it\".", "Every arrow has a label: what happens.", "One thing only. A second thing has its own diagram."];

    fn check(&self) -> Result<(), Wrong> {
        many("states", &self.states, 1, 140)?;
        check_graph("states", &self.states.iter().map(|n| &*n.key).collect::<Vec<_>>(), ("groups", &[]), &[], &self.arrows)
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let keys: Vec<&str> = self.states.iter().map(|n| &*n.key).collect();
        let texts: Vec<Stack> = self.states.iter().map(|x| stack(&[(&x.name, Look::Name, Role::Ink), (&x.detail, Look::Detail, Role::Muted)], 180.0, 2)).collect();
        let mut spots: Vec<Spot> = texts.iter().map(|t| Spot::new(t.fit(120.0, 52.0), None)).collect();
        let mut edges = edges(&self.arrows, &keys);
        // The beginning and the ends are small circles.
        let mut dots = vec![(0, true)];
        dots.extend((0..self.states.len()).filter(|i| self.states[*i].end).map(|i| (i, false)));
        for (i, first) in &dots {
            let me = End::Node(spots.len());
            spots.push(Spot::new((16.0, 16.0), None));
            let (from, to) = if *first { (me, End::Node(*i)) } else { (End::Node(*i), me) };
            edges.push(Edge { from, to, label: None });
        }
        let mut laid = lay(&mut s, &spots, &[], edges, false, P::default());
        let own = laid.ways.split_off(self.arrows.len());
        draw_arrows(&mut s, &self.arrows, laid.ways);
        for (((i, first), (way, _)), at) in dots.iter().zip(own).zip(&laid.boxes[self.states.len()..]) {
            let me = &self.states[*i].key;
            wire(&mut s, "", way, stroke(Role::Muted.full(), 1.2).expect("a line"), Head::Full, (me, me));
            let dot = |r, fill: Role, line| Shape::Circle { at: at.middle(), r, fill: Some(fill.full()), stroke: line };
            if *first {
                s.add("", Depth::Front, dot(8.0, Role::Ink, None));
            } else {
                s.add("", Depth::Front, dot(8.0, Role::Paper, stroke(Role::Ink.full(), 1.0)));
                s.add("", Depth::Front, dot(4.5, Role::Ink, None));
            }
        }
        for ((x, t), at) in self.states.iter().zip(&texts).zip(laid.boxes) {
            s.name(&x.key, &x.name);
            t.plate(&mut s, &x.key, at, 14.0, PLAIN.or_focus(x.important), Anchor::Middle);
        }
        let silent: Vec<String> = self.arrows.iter().filter(|a| a.label.trim().is_empty()).map(Arrow::key).collect();
        if !silent.is_empty() {
            s.find("arrow_without_label", &silent.iter().map(|k| &**k).collect::<Vec<_>>(), "Every arrow between states needs a label: what happens.".into());
        }
        too_many_important(&mut s, &self.states.iter().filter(|n| n.important).map(|n| &*n.key).collect::<Vec<_>>());
        too_much(&mut s, "states", self.states.len(), 12);
        s
    }
}

