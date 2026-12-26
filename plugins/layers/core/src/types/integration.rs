use super::*;

data! {
    /// What comes in at the left, the platform in the middle, who uses it at the right, and what serves all of it below.
    Integration {
        /// The name of the frame in the middle.
        platform: String,
        parts: Vec<Part>,
        #[serde(default)] arrows: Vec<Arrow>,
        /// Below everything, e.g. sign-in, logs.
        #[serde(default)] shared: Vec<Shared>,
    }
    Part {
        key: String,
        #[serde(default)] side: Side,
        name: String,
        #[serde(default)] detail: String,
        /// A few letters, e.g. "SQL".
        #[serde(default)] tag: String,
        #[serde(default)] icon: Option<String>,
        #[serde(default)] important: bool,
    }
    Shared {
        key: String,
        name: String,
        #[serde(default)] detail: String,
        #[serde(default)] icon: Option<String>,
    }
}
choice! { Side { Platform, Source, Consumer } }
impl Kind for Integration {
    const ABOUT: &'static str = "How a data platform is connected: which systems bring data, by which protocol, and who takes it.";
    const RULES: &'static [&'static str] = &["The label of an arrow is the protocol: REST, CSV, JDBC.", "One part of the platform is important: the one everybody goes through.", "Sign-in and logs are shared, without arrows to each part."];

    fn check(&self) -> Result<(), Wrong> {
        many("parts", &self.parts, 1, 200)?;
        many("shared", &self.shared, 0, 8)?;
        let keys: Vec<&str> = self.parts.iter().map(|n| &*n.key).collect();
        let mut shared: Vec<&str> = self.shared.iter().map(|n| &*n.key).collect();
        shared.push("platform");
        check_graph("parts", &keys, ("shared", &shared), &[], &self.arrows)?;
        self.parts.iter().enumerate().try_for_each(|(i, x)| check_icon(|| format!("parts[{i}].icon"), &x.icon))?;
        self.shared.iter().enumerate().try_for_each(|(i, x)| check_icon(|| format!("shared[{i}].icon"), &x.icon))
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let keys: Vec<&str> = self.parts.iter().map(|n| &*n.key).collect();
        let cards: Vec<Card> = self.parts.iter().map(|x| Card { tag: &x.tag, ..Card::plain(&x.key, &x.name, &x.detail, &x.icon, if x.side == Side::Platform { PLAIN } else { OUTSIDE }, x.important) }).collect();
        let areas = [Around { key: "platform", name: &self.platform, icon: None, parent: None, skin: AREA }];
        let spots: Vec<Spot> = self.parts.iter().zip(&cards).map(|(x, c)| Spot::new(c.size(), (x.side == Side::Platform).then_some(0))).collect();
        let areas = if spots.iter().any(|x| x.group.is_some()) { &areas[..] } else { &[] };
        let laid = lay(&mut s, &spots, areas, edges(&self.arrows, &keys), false, P::default());
        let all = laid.boxes.iter().chain(&laid.areas).fold(laid.boxes[0], |a, b| a.join(b));
        draw_arrows(&mut s, &self.arrows, laid.ways);
        cards.iter().zip(&laid.boxes).for_each(|(c, at)| c.draw(&mut s, *at));
        let mut y = s.bounds().bottom() + 40.0;
        for (i, b) in self.shared.iter().enumerate() {
            let card = Card::plain(&b.key, &b.name, &b.detail, &b.icon, STORE, false);
            let (w, h) = card.size();
            if i == 0 {
                // One line for all of them: they serve the platform.
                let (m, to) = laid.areas.first().map_or((all.middle().x, all.bottom()), |a| (a.middle().x, a.bottom()));
                s.line("", Depth::Back, p(m, y), p(m, to + 8.0), dashed(Role::Muted.full(), 1.0, "4,3"));
                tip(&mut s, "", Depth::Back, p(m, to), p(m, y), Role::Muted);
            }
            card.draw(&mut s, Rect::new(all.x, y, all.w.max(w), h));
            y += h + 8.0;
        }
        too_many_important(&mut s, &self.parts.iter().filter(|n| n.important).map(|n| &*n.key).collect::<Vec<_>>());
        too_much(&mut s, "parts", self.parts.len(), 14);
        s
    }
}

