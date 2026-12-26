use super::*;


/// Boxes, groups around them, and arrows. The order of the lists is kept where possible.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Architecture {
    #[serde(default)]
    direction: Direction,
    #[serde(default)]
    groups: Vec<Zone>,
    nodes: Vec<Part>,
    #[serde(default)]
    arrows: Vec<Arrow>,
}
#[derive(Debug, Default, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
enum Direction {
    #[default]
    Right,
    Down,
}
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Zone {
    key: String,
    name: String,
    /// Such as "aws/lambda", "azure/openai", "gcp/bigquery", "logo/redis" or "general/user".
    #[serde(default)]
    icon: Option<String>,
    /// The key of the group around it.
    #[serde(default)]
    group: Option<String>,
}
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Part {
    pub key: String,
    name: String,
    /// A technical line: product, port, address.
    #[serde(default)]
    detail: String,
    /// A few letters at the top, e.g. "API" or "DB".
    #[serde(default)]
    tag: String,
    /// Such as "aws/lambda", "azure/openai", "gcp/bigquery", "logo/redis" or "general/user".
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    kind: PartKind,
    #[serde(default)]
    pub group: Option<String>,
    #[serde(default)]
    pub important: bool,
}
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PartKind {
    #[default]
    Service,
    /// Keeps data: database, file storage, queue.
    Store,
    /// Not ours: users, other companies.
    External,
    /// Optional or planned.
    Optional,
}

impl Kind for Architecture {
    const ABOUT: &'static str = "Components and their connections: systems, services, networks, where data flows.";
    const RULES: &'static [&'static str] = &[
        "Every box is one idea. Two things that always go together are one box.",
        "Draw an arrow only if there really is a call or a flow. Leave out what is obvious.",
        "Groups are for things that share a border, e.g. a network or a team.",
        "One or two boxes or arrows are important, not more.",
        "Icons are for cloud services and products that a reader knows. Then a tag is not needed.",
    ];

    fn check(&self) -> Result<(), Wrong> {
        many("nodes", &self.nodes, 1, 1000)?;
        many("groups", &self.groups, 0, 100)?;
        many("arrows", &self.arrows, 0, 2000)?;
        let mut keys = HashSet::new();
        let groups = keyed("groups", self.groups.iter().map(|g| &*g.key), &mut keys)?;
        let mut ends = keyed("nodes", self.nodes.iter().map(|n| &*n.key), &mut keys)?;
        let known = |at: String, g: &Option<String>| match g {
            Some(g) if !groups.contains_key(&**g) => Err(unknown(at, g, groups.keys().copied())),
            _ => Ok(()),
        };
        for (i, g) in self.groups.iter().enumerate() {
            known(format!("groups[{i}].group"), &g.group)?;
            short(&format!("groups[{i}].name"), &g.name, 60)?;
            check_icon(|| format!("groups[{i}].icon"), &g.icon)?;
            let mut now = g.group.as_deref();
            for _ in 0..=self.groups.len() {
                let Some(k) = now else { break };
                if k == g.key {
                    return Err(wrong(format!("groups[{i}].group"), "This group would be inside itself."));
                }
                now = self.groups[groups[k]].group.as_deref();
            }
        }
        for (i, n) in self.nodes.iter().enumerate() {
            known(format!("nodes[{i}].group"), &n.group)?;
            short(&format!("nodes[{i}].name"), &n.name, 200)?;
            short(&format!("nodes[{i}].detail"), &n.detail, 200)?;
            short(&format!("nodes[{i}].tag"), &n.tag, 12)?;
            check_icon(|| format!("nodes[{i}].icon"), &n.icon)?;
        }
        ends.extend(groups);
        check_arrows(&self.arrows, &mut keys, &ends)?;
        for (i, a) in self.arrows.iter().enumerate() {
            if self.inside(&a.from, &a.to) || self.inside(&a.to, &a.from) {
                return Err(wrong(format!("arrows[{i}]"), "An arrow cannot go between a group and something inside of it."));
            }
        }
        Ok(())
    }

    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let cards: Vec<Card> = self.nodes.iter().map(Part::card).collect();
        let group = |g: &Option<String>| g.as_ref().and_then(|g| self.groups.iter().position(|x| x.key == *g));
        let end = |k: &str| match self.nodes.iter().position(|n| n.key == k) {
            Some(i) => End::Node(i),
            None => End::Group(self.groups.iter().position(|g| g.key == k).unwrap_or_default()),
        };
        let spots: Vec<Spot> = self.nodes.iter().zip(&cards).map(|(n, c)| { let l = c.lines(); Spot::new((l.w, l.h), group(&n.group)) }).collect();
        let areas: Vec<Around> = self.groups.iter().map(|g| Around { key: &g.key, name: &g.name, icon: icon(&g.icon), parent: group(&g.group), skin: AREA }).collect();
        let edges = self.arrows.iter().map(|a| Edge { from: end(&a.from), to: end(&a.to), label: a.label_size() }).collect();
        let laid = lay(&mut s, &spots, &areas, edges, self.direction == Direction::Down, P::default());
        draw_arrows(&mut s, &self.arrows, laid.ways);
        cards.iter().zip(laid.boxes).for_each(|(c, at)| c.draw(&mut s, at));

        let important: Vec<String> = self.nodes.iter().filter(|n| n.important).map(|n| n.key.clone()).chain(self.arrows.iter().filter(|a| a.important).map(Arrow::key)).collect();
        too_many_important(&mut s, &important.iter().map(|k| &**k).collect::<Vec<_>>());
        too_much(&mut s, "boxes", self.nodes.len(), 15);
        for (i, g) in self.groups.iter().enumerate() {
            if !spots.iter().any(|n| n.group == Some(i)) && !areas.iter().any(|o| o.parent == Some(i)) {
                s.find("empty_group", &[&g.key], format!("The group \"{}\" is empty.", g.name));
            }
        }
        s
    }
}
impl Architecture {
    /// Whether the first one is a group with the second one somewhere inside.
    fn inside(&self, group: &str, k: &str) -> bool {
        let up = |k: &str| self.nodes.iter().find(|n| n.key == k).map_or_else(|| self.groups.iter().find(|g| g.key == k).and_then(|g| g.group.as_deref()), |n| n.group.as_deref());
        let mut now = up(k);
        while let Some(g) = now {
            if g == group {
                return true;
            }
            now = up(g);
        }
        false
    }
}
impl Part {
    pub(super) fn card(&self) -> Card<'_> {
        let (fill, line, dash) = match self.kind {
            PartKind::Service => (Role::Raised.full(), Role::Ink.full(), ""),
            PartKind::Store => (Role::Ink.at(0.05), Role::Muted.full(), ""),
            PartKind::External => (Role::Muted.at(0.1), Role::Soft.full(), ""),
            PartKind::Optional => (Role::Ink.at(0.02), Role::Ink.at(0.35), "4,3"),
        };
        Card { key: &self.key, name: &self.name, detail: &self.detail, tag: &self.tag, fill, line, dash, icon: icon(&self.icon), important: self.important }
    }
}
