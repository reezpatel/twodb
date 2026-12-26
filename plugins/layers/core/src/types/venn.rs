use super::*;

data! {
    /// Two or three circles and what they share.
    Venn {
        /// 2 or 3.
        sets: Vec<Set>,
        #[serde(default)] shared: Vec<Shared>,
    }
    Set {
        key: String,
        name: String,
        #[serde(default)] detail: String,
    }
    Shared {
        /// The keys of 2 or 3 sets.
        of: Vec<String>,
        name: String,
        #[serde(default)] detail: String,
        #[serde(default)] important: bool,
    }
}
impl Kind for Venn {
    const ABOUT: &'static str = "What two or three things have in common, and what not.";
    const RULES: &'static [&'static str] = &["The middle is the message. Give it a name and make it important.", "Sizes mean nothing here. For numbers use bars.", "Short names, as there is little room where circles meet."];

    fn check(&self) -> Result<(), Wrong> {
        many("sets", &self.sets, 2, 3)?;
        let keys = keyed("sets", self.sets.iter().map(|x| &*x.key), &mut HashSet::new())?;
        let mut seen = HashSet::new();
        for (i, x) in self.shared.iter().enumerate() {
            many(&format!("shared[{i}].of"), &x.of, 2, 3)?;
            if let Some(k) = x.of.iter().find(|k| !keys.contains_key(&***k)) {
                return Err(unknown(format!("shared[{i}].of"), k, keys.keys().copied()));
            }
            let mut of = x.of.clone();
            of.sort();
            let all = of.len();
            of.dedup();
            if of.len() < all || !seen.insert(of) {
                return Err(wrong(format!("shared[{i}].of"), "The same sets are there twice."));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        const R: f64 = 170.0;
        let mut s = Scene::default();
        let three = self.sets.len() == 3;
        let middles = if three { vec![p(0.0, -106.0), p(-106.0, 78.0), p(106.0, 78.0)] } else { vec![p(-110.0, 0.0), p(110.0, 0.0)] };
        // Where the names of the sets are, away from the others.
        let names = if three { vec![(p(0.0, -192.0), 200.0), (p(-168.0, 130.0), 140.0), (p(168.0, 130.0), 140.0)] } else { vec![(p(-170.0, 0.0), 180.0), (p(170.0, 0.0), 180.0)] };
        for (i, (x, m)) in self.sets.iter().zip(&middles).enumerate() {
            s.name(&x.key, &x.name);
            let role = [Role::Ink, Role::Link, Role::Muted][i];
            s.add(&x.key, Depth::Zone, Shape::Circle { at: *m, r: R, fill: Some(role.at(0.08)), stroke: stroke(role.full(), 1.2) });
            let (q, w) = names[i];
            let t = stack(&[(&x.name, Look::Large, Role::Ink), (&x.detail, Look::Detail, Role::Muted)], w, 3);
            t.draw(&mut s, &x.key, Depth::Front, q.x, q.y - t.h / 2.0, Anchor::Middle);
        }
        for x in &self.shared {
            let of: Vec<usize> = x.of.iter().map(|k| index(self.sets.iter().map(|x| &*x.key), k)).collect();
            let (at, w) = match (three, of.len()) {
                (false, _) => (p(0.0, 0.0), 104.0),
                (true, 3) => (p(0.0, 18.0), 132.0),
                _ => match 3 - of.iter().sum::<usize>() {
                    0 => (p(0.0, 134.0), 92.0),
                    1 => (p(110.0, -30.0), 84.0),
                    _ => (p(-110.0, -30.0), 84.0),
                },
            };
            let t = stack(&[(&x.name, Look::Name, if x.important { Role::Accent } else { Role::Ink }), (&x.detail, Look::Detail, if x.important { Role::Accent } else { Role::Muted })], w, 2);
            t.draw(&mut s, "", Depth::Front, at.x, at.y - t.h / 2.0, Anchor::Middle);
        }
        only_one_important(&mut s, &self.shared.iter().filter(|x| x.important).map(|x| &*x.name).collect::<Vec<_>>());
        s
    }
}

