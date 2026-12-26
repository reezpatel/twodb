use super::*;

data! {
    /// Molecules and the processes that change them. An arrow always goes between a molecule and a process.
    Sbgn {
        /// Parts of a cell.
        #[serde(default)] compartments: Vec<Compartment>,
        species: Vec<Species>,
        #[serde(default)] processes: Vec<Reaction>,
        #[serde(default)] arcs: Vec<ArcOf>,
    }
    Compartment { key: String, name: String, }
    Species {
        key: String,
        name: String,
        #[serde(default)] detail: String,
        #[serde(default)] kind: SpeciesKind,
        #[serde(default)] compartment: Option<String>,
        #[serde(default)] important: bool,
    }
    Reaction {
        key: String,
        /// Up to three letters, "v1".
        #[serde(default)] name: String,
        #[serde(default)] compartment: Option<String>,
        #[serde(default)] important: bool,
    }
    ArcOf {
        from: String,
        to: String,
        #[serde(default)] kind: ArcKind,
    }
}
choice! {
    SpeciesKind {
        Macromolecule,
        /// A small molecule.
        Simple,
        /// Where something comes from or goes to, without saying what.
        Nothing,
    }
    ArcKind {
        /// A molecule goes in, or comes out.
        Flow,
        /// In both directions.
        Reversible,
        /// A molecule changes how fast the process is.
        Modulation,
        /// It makes the process slower or stops it.
        Inhibition,
    }
}
impl Sbgn {
    fn arrows(&self) -> Vec<Arrow> {
        self.arcs.iter().map(|a| Arrow::simple(&a.from, &a.to, "")).collect()
    }
    fn keys(&self) -> Vec<&str> {
        self.species.iter().map(|x| &*x.key).chain(self.processes.iter().map(|x| &*x.key)).collect()
    }
}
impl Kind for Sbgn {
    const ABOUT: &'static str = "A process in biology: molecules, reactions between them, and what makes them faster or slower. In the style of SBGN.";
    const RULES: &'static [&'static str] = &["Every arrow goes from a molecule to a process or back, never between two molecules.", "Modulation and inhibition go from a molecule to a process.", "Say where things are: cytosol, nucleus."];

    fn check(&self) -> Result<(), Wrong> {
        many("species", &self.species, 1, 150)?;
        many("processes", &self.processes, 0, 150)?;
        let of: Vec<Option<&str>> = self.species.iter().map(|x| x.compartment.as_deref()).chain(self.processes.iter().map(|x| x.compartment.as_deref())).collect();
        check_graph("species", &self.keys(), ("compartments", &self.compartments.iter().map(|c| &*c.key).collect::<Vec<_>>()), &of, &self.arrows())?;
        let process = |k: &str| self.processes.iter().any(|x| x.key == k);
        for (i, a) in self.arcs.iter().enumerate() {
            if process(&a.from) == process(&a.to) {
                return Err(wrong(format!("arcs[{i}]"), "An arrow must go between a molecule and a process, not between two of the same kind."));
            }
            if matches!(a.kind, ArcKind::Modulation | ArcKind::Inhibition) && process(&a.from) {
                return Err(wrong(format!("arcs[{i}].kind"), "This goes from a molecule to a process."));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let texts: Vec<Stack> = self.species.iter().map(|x| stack(&[(&x.name, Look::Name, Role::Ink), (&x.detail, Look::Detail, Role::Muted)], 170.0, 2)).collect();
        let area = |k: &Option<String>| k.as_ref().map(|k| index(self.compartments.iter().map(|c| &*c.key), k));
        let mut spots: Vec<Spot> = self.species.iter().zip(&texts).map(|(x, t)| Spot::new(if x.kind == SpeciesKind::Nothing { (24.0, 24.0) } else { t.fit(120.0, 52.0) }, area(&x.compartment))).collect();
        spots.extend(self.processes.iter().map(|x| Spot::new((32.0, 32.0), area(&x.compartment))));
        let areas: Vec<Around> = self.compartments.iter().map(|c| Around { key: &c.key, name: &c.name, icon: None, parent: None, skin: Skin { line: Role::Ink.at(0.35), ..AREA } }).collect();
        let arrows = self.arrows();
        let laid = lay(&mut s, &spots, &areas, edges(&arrows, &self.keys()), false, P::default());
        for ((a, arrow), (way, _)) in self.arcs.iter().zip(&arrows).zip(laid.ways) {
            let key = arrow.key();
            let (first, second, end, before) = (way[0], way[1], way[way.len() - 1], way[way.len() - 2]);
            let head = if matches!(a.kind, ArcKind::Flow | ArcKind::Reversible) { Head::Full } else { Head::None };
            wire(&mut s, &key, way, stroke(Role::Muted.full(), 1.2).expect("a line"), head, (&a.from, &a.to));
            let long = (before.x - end.x).hypot(before.y - end.y).max(0.001);
            let (x, y) = ((before.x - end.x) / long, (before.y - end.y) / long);
            match a.kind {
                ArcKind::Flow => {}
                ArcKind::Reversible => tip(&mut s, &key, Depth::Label, first, second, Role::Muted),
                ArcKind::Modulation => s.add(&key, Depth::Label, Shape::Circle { at: p(end.x + x * 5.0, end.y + y * 5.0), r: 5.0, fill: Some(Role::Paper.full()), stroke: stroke(Role::Muted.full(), 1.2) }),
                ArcKind::Inhibition => s.line(&key, Depth::Label, p(end.x + x * 4.0 - y * 7.0, end.y + y * 4.0 + x * 7.0), p(end.x + x * 4.0 + y * 7.0, end.y + y * 4.0 - x * 7.0), stroke(Role::Muted.full(), 1.8)),
            }
        }
        hops(&mut s);
        for ((x, t), at) in self.species.iter().zip(&texts).zip(&laid.boxes) {
            s.name(&x.key, &x.name);
            let skin = PLAIN.or_focus(x.important);
            match x.kind {
                SpeciesKind::Macromolecule => t.plate(&mut s, &x.key, *at, 14.0, skin, Anchor::Middle),
                SpeciesKind::Simple => t.plate(&mut s, &x.key, *at, at.h / 2.0, STORE.or_focus(x.important), Anchor::Middle),
                SpeciesKind::Nothing => {
                    plate(&mut s, &x.key, *at, 12.0, skin);
                    s.line(&x.key, Depth::Front, p(at.x, at.bottom()), p(at.right(), at.y), stroke(skin.line, 1.0));
                }
            }
        }
        for (x, at) in self.processes.iter().zip(&laid.boxes[self.species.len()..]) {
            s.name(&x.key, &x.name);
            plate(&mut s, &x.key, *at, 2.0, PLAIN.or_focus(x.important));
            put(&mut s, &x.key, Depth::Front, at.middle(), &x.name, Look::Detail, Role::Ink.full(), Anchor::Middle, 30.0);
        }
        let important: Vec<&str> = self.species.iter().filter(|x| x.important).map(|x| &*x.key).chain(self.processes.iter().filter(|x| x.important).map(|x| &*x.key)).collect();
        too_many_important(&mut s, &important);
        too_much(&mut s, "molecules", self.species.len(), 12);
        s
    }
}

