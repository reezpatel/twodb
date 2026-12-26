use super::*;

data! {
    /// Zones, machines or pods in them, and what runs there.
    Deployment {
        zones: Vec<Zone>,
        nodes: Vec<Machine>,
        #[serde(default)] arrows: Vec<Arrow>,
    }
    Zone {
        key: String,
        /// E.g. "Production eu-west-1".
        name: String,
        /// Such as "logo/aws".
        #[serde(default)] icon: Option<String>,
    }
    Machine {
        key: String,
        /// The key of the zone.
        zone: String,
        name: String,
        /// What it is: "pod", "vm", "managed".
        #[serde(default)] tag: String,
        /// How many of it run.
        #[serde(default)] copies: Option<f64>,
        #[serde(default)] runs: Vec<Artifact>,
        #[serde(default)] icon: Option<String>,
        #[serde(default)] important: bool,
    }
    Artifact {
        name: String,
        #[serde(default)] version: String,
    }
}
const ROW: f64 = 24.0;
const TOP: f64 = 56.0;
impl Machine {
    fn size(&self) -> (f64, f64) {
        let rows = self.runs.iter().map(|r| Look::Detail.width(&r.name).min(200.0) + Look::Detail.width(&r.version).min(100.0) + 48.0).fold(0.0, f64::max);
        let head = Look::Tag.width(&self.tag).min(160.0) + 88.0;
        let name = Look::Name.width(&self.name).min(240.0) + 28.0 + if self.icon.is_some() { 32.0 } else { 0.0 };
        (grid(rows.max(head).max(name).max(168.0) / 2.0) * 2.0, TOP + (ROW + 4.0) * self.runs.len() as f64 + 4.0)
    }
}
impl Kind for Deployment {
    const ABOUT: &'static str = "Where software runs: regions or clusters, machines or pods in them, versions, and how they talk.";
    const RULES: &'static [&'static str] = &["Only what is deployed, with real names and versions.", "Labels of arrows are protocol and port: \"TLS:5432\".", "Copies are a number, not several boxes."];

    fn check(&self) -> Result<(), Wrong> {
        many("zones", &self.zones, 1, 30)?;
        many("nodes", &self.nodes, 1, 200)?;
        let keys: Vec<&str> = self.nodes.iter().map(|n| &*n.key).collect();
        let zones: Vec<&str> = self.zones.iter().map(|n| &*n.key).collect();
        check_graph("nodes", &keys, ("zones", &zones), &self.nodes.iter().map(|x| Some(&*x.zone)).collect::<Vec<_>>(), &self.arrows)?;
        for (i, n) in self.nodes.iter().enumerate() {
            many(&format!("nodes[{i}].runs"), &n.runs, 0, 30)?;
            check_icon(|| format!("nodes[{i}].icon"), &n.icon)?;
        }
        self.zones.iter().enumerate().try_for_each(|(i, n)| check_icon(|| format!("zones[{i}].icon"), &n.icon))
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let keys: Vec<&str> = self.nodes.iter().map(|n| &*n.key).collect();
        let areas: Vec<Around> = self.zones.iter().map(|z| Around { key: &z.key, name: &z.name, icon: icon(&z.icon), parent: None, skin: Skin { dash: "4,4", line: Role::Ink.at(0.3), ..AREA } }).collect();
        let spots: Vec<Spot> = self.nodes.iter().map(|n| Spot::new(n.size(), Some(index(self.zones.iter().map(|z| &*z.key), &n.zone)))).collect();
        let laid = lay(&mut s, &spots, &areas, edges(&self.arrows, &keys), false, P::default());
        draw_arrows(&mut s, &self.arrows, laid.ways);
        for (n, at) in self.nodes.iter().zip(laid.boxes) {
            let k = &n.key;
            let role = if n.important { Role::Accent } else { Role::Soft };
            s.name(k, &n.name);
            plate(&mut s, k, at, 6.0, PLAIN.or_focus(n.important));
            put(&mut s, k, Depth::Front, p(at.x + 12.0, at.y + 14.0), &n.tag, Look::Tag, role.full(), Anchor::Start, 160.0);
            if let Some(c) = n.copies.filter(|c| *c > 1.0) {
                put(&mut s, k, Depth::Front, p(at.right() - 12.0, at.y + 14.0), &format!("×{}", c.round().min(1e6)), Look::Detail, Role::Ink.full(), Anchor::End, 60.0);
            }
            let mut x = at.x + 12.0;
            if let Some(icon) = icon(&n.icon) {
                put_icon(&mut s, k, Depth::Front, p(x + 12.0, at.y + 36.0), 24.0, icon, Role::Ink);
                x += 32.0;
            }
            put(&mut s, k, Depth::Front, p(x, at.y + 36.0), &n.name, Look::Name, Role::Ink.full(), Anchor::Start, 240.0);
            for (i, r) in n.runs.iter().enumerate() {
                let row = Rect::new(at.x + 8.0, at.y + TOP + i as f64 * (ROW + 4.0), at.w - 16.0, ROW);
                s.add(k, Depth::Front, Shape::Rect { at: row, round: 4.0, fill: Some(Role::Ink.at(0.05)), stroke: None });
                put(&mut s, k, Depth::Front, p(row.x + 8.0, row.middle().y), &r.name, Look::Detail, Role::Ink.full(), Anchor::Start, 200.0);
                put(&mut s, k, Depth::Front, p(row.right() - 8.0, row.middle().y), &r.version, Look::Detail, Role::Muted.full(), Anchor::End, 100.0);
            }
        }
        too_many_important(&mut s, &self.nodes.iter().filter(|n| n.important).map(|n| &*n.key).collect::<Vec<_>>());
        too_much(&mut s, "machines", self.nodes.len(), 12);
        s
    }
}

