use super::*;

data! {
    /// What a user needs, what that is built on, and how common each part is already.
    Wardley {
        parts: Vec<Part>,
        /// From what needs to what is needed.
        #[serde(default)] links: Vec<Link>,
    }
    Part {
        key: String,
        name: String,
        /// How common it is: 0 is new, 0.25 to 0.5 made for one, 0.5 to 0.75 a product, 1 available everywhere.
        x: f64,
        /// How visible it is to the user, from 0 to 1. What the user needs is at 1.
        y: f64,
        /// Where it will be on `x` before long.
        #[serde(default)] moves_to: Option<f64>,
        #[serde(default)] important: bool,
    }
    Link { from: String, to: String, }
}
impl Kind for Wardley {
    const ABOUT: &'static str = "What to build and what to buy: parts of a product by how visible they are and how common they have become.";
    const RULES: &'static [&'static str] = &["Begin with what the user needs, at the top.", "Things at the right are bought, things at the left are built.", "Show with `moves_to` what will change. That is the reason for the map."];

    fn check(&self) -> Result<(), Wrong> {
        many("parts", &self.parts, 1, 60)?;
        many("links", &self.links, 0, 200)?;
        let keys = keyed("parts", self.parts.iter().map(|x| &*x.key), &mut HashSet::new())?;
        for (i, x) in self.parts.iter().enumerate() {
            for (f, v) in [("x", x.x), ("y", x.y), ("moves_to", x.moves_to.unwrap_or(0.0))] {
                if !(0.0..=1.0).contains(&v) {
                    return Err(wrong(format!("parts[{i}].{f}"), "This must be from 0 to 1."));
                }
            }
        }
        for (i, l) in self.links.iter().enumerate() {
            for (f, k) in [("from", &l.from), ("to", &l.to)] {
                if !keys.contains_key(&**k) {
                    return Err(unknown(format!("links[{i}].{f}"), k, keys.keys().copied()));
                }
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        const W: f64 = 880.0;
        const H: f64 = 460.0;
        let mut s = Scene::default();
        let line = stroke(Role::Ink.at(0.4), 1.0);
        s.line("", Depth::Zone, p(0.0, 0.0), p(0.0, H), line);
        s.line("", Depth::Zone, p(0.0, H), p(W, H), line);
        for (i, name) in ["New", "Made for one", "Product", "Everywhere"].iter().enumerate() {
            let x = W / 4.0 * i as f64;
            if i > 0 {
                s.line("", Depth::Zone, p(x, 0.0), p(x, H), dashed(Role::Ink.at(0.16), 1.0, "4,4"));
            }
            put(&mut s, "", Depth::Zone, p(x + W / 8.0, H + 16.0), name, Look::Label, Role::Muted.full(), Anchor::Middle, W / 4.0);
        }
        put(&mut s, "", Depth::Zone, p(-10.0, 8.0), "Visible", Look::Label, Role::Soft.full(), Anchor::End, 100.0);
        put(&mut s, "", Depth::Zone, p(-10.0, H - 8.0), "Hidden", Look::Label, Role::Soft.full(), Anchor::End, 100.0);
        let place = |x: f64, y: f64| p(12.0 + x * (W - 24.0), 12.0 + (1.0 - y) * (H - 24.0));
        let mut taken = vec![];
        for l in &self.links {
            let find = |k: &str| { let x = &self.parts[index(self.parts.iter().map(|x| &*x.key), k)]; place(x.x, x.y) };
            let (a, b) = (find(&l.from), find(&l.to));
            s.line("", Depth::Wire, a, b, stroke(Role::Muted.at(0.7), 1.0));
            // Names avoid the lines, a piece at a time.
            taken.extend((1..20).map(|i| f64::from(i) / 20.0).map(|t| Rect::new(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, 0.0, 0.0).grow(2.0)));
        }
        for x in &self.parts {
            if let Some(to) = x.moves_to {
                let (a, b) = (place(x.x, x.y), place(to, x.y));
                if (b.x - a.x).abs() > 20.0 {
                    let role = if x.important { Role::Accent } else { Role::Link };
                    let end = b.x - (b.x - a.x).signum() * 8.0;
                    s.line(&x.key, Depth::Wire, a, p(end, a.y), dashed(role.full(), 1.6, "5,3"));
                    tip(&mut s, &x.key, Depth::Wire, b, a, role);
                    taken.push(Rect::around([a, b]).grow(4.0));
                }
            }
        }
        let dots: Vec<Dot> = self.parts.iter().map(|x| Dot { key: &x.key, name: &x.name, at: place(x.x, x.y), r: 6.0, important: x.important }).collect();
        for d in &dots {
            s.name(d.key, d.name);
            let role = if d.important { Role::Accent } else { Role::Ink };
            s.add(d.key, Depth::Box, Shape::Circle { at: d.at, r: d.r, fill: Some(if d.important { role.full() } else { Role::Raised.full() }), stroke: stroke(role.full(), 1.4) });
        }
        name_dots(&mut s, &dots, Rect::new(0.0, 0.0, W, H), taken);
        only_one_important(&mut s, &self.parts.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "parts", self.parts.len(), 14);
        s
    }
}

