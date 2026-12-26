use super::{architecture::Part, *};

data! {
    /// Areas inside each other, boxes in them, and arrows.
    Containment {
        /// From the outside to the inside.
        areas: Vec<Zone>,
        nodes: Vec<Part>,
        #[serde(default)] arrows: Vec<Arrow>,
    }
    Zone {
        key: String,
        name: String,
        #[serde(default)] kind: ZoneKind,
        /// The key of the area around it. That one must be earlier in the list.
        #[serde(default)] group: Option<String>,
        /// Such as "azure/virtual-networks".
        #[serde(default)] icon: Option<String>,
    }
}
choice! {
    ZoneKind {
        /// Only for order or rights: account, subscription, project. Dashed.
        Admin,
        /// Traffic stops here: network, subnet.
        Network,
    }
}
impl Containment {
    fn parents(&self) -> Vec<Option<usize>> {
        self.areas.iter().enumerate().map(|(i, a)| a.group.as_ref().and_then(|g| self.areas[..i].iter().position(|x| x.key == *g))).collect()
    }
    fn keys(&self) -> Vec<&str> {
        self.nodes.iter().map(|n| &*n.key).collect()
    }
}
impl Kind for Containment {
    const ABOUT: &'static str = "What is inside what in a cloud or network: accounts, networks, subnets, and which way traffic may take between them.";
    const RULES: &'static [&'static str] = &["Dashed areas are for order and rights, solid ones stop traffic. Never mix them up.", "At most four levels inside each other.", "A service that the cloud manages belongs into an account, not into your network."];

    fn check(&self) -> Result<(), Wrong> {
        many("areas", &self.areas, 1, 60)?;
        many("nodes", &self.nodes, 1, 300)?;
        let areas: Vec<&str> = self.areas.iter().map(|a| &*a.key).collect();
        let of: Vec<Option<&str>> = self.nodes.iter().map(|n| n.group.as_deref()).collect();
        check_graph("nodes", &self.keys(), ("areas", &areas), &of, &self.arrows)?;
        for (i, (a, up)) in self.areas.iter().zip(self.parents()).enumerate() {
            check_icon(|| format!("areas[{i}].icon"), &a.icon)?;
            if a.group.is_some() && up.is_none() {
                return Err(wrong(format!("areas[{i}].group"), "This must be the key of an area that is earlier in the list."));
            }
        }
        self.nodes.iter().enumerate().try_for_each(|(i, n)| check_icon(|| format!("nodes[{i}].icon"), &n.icon))
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let cards: Vec<Card> = self.nodes.iter().map(Part::card).collect();
        let skin = |k: ZoneKind| if k == ZoneKind::Admin { Skin { fill: Role::Ink.at(0.0), line: Role::Ink.at(0.35), dash: "4,4" } } else { Skin { fill: Role::Link.at(0.05), line: Role::Link.at(0.5), dash: "" } };
        let areas: Vec<Around> = self.areas.iter().zip(self.parents()).map(|(a, parent)| Around { key: &a.key, name: &a.name, icon: icon(&a.icon), parent, skin: skin(a.kind) }).collect();
        let spots: Vec<Spot> = self.nodes.iter().zip(&cards).map(|(n, c)| Spot::new(c.size(), n.group.as_ref().map(|g| index(self.areas.iter().map(|a| &*a.key), g)))).collect();
        let laid = lay(&mut s, &spots, &areas, edges(&self.arrows, &self.keys()), false, P::default());
        draw_arrows(&mut s, &self.arrows, laid.ways);
        cards.iter().zip(&laid.boxes).for_each(|(c, at)| c.draw(&mut s, *at));
        too_many_important(&mut s, &self.nodes.iter().filter(|n| n.important).map(|n| &*n.key).collect::<Vec<_>>());
        too_much(&mut s, "boxes", self.nodes.len(), 15);
        let all = s.bounds();
        legend(&mut s, all.x, all.bottom() + 28.0, 500.0, &[("Dashed: order and rights", Role::Ink.at(0.0)), ("Solid: stops traffic", Role::Link.at(0.2))]);
        s
    }
}

