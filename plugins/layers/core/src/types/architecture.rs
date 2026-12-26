use super::*;
use crate::place::{self, Edge, End, Group, HEAD, Node, Plan};

pub const ABOUT: &str = "Components and their connections: systems, services, networks, where data flows.";
pub const RULES: &[&str] = &[
    "Every box is one idea. Two things that always go together are one box.",
    "Draw an arrow only if there really is a call or a flow. Leave out what is obvious.",
    "Groups are for things that share a border, e.g. a network or a team.",
    "One or two boxes or arrows are important, not more.",
    "Icons are for cloud services and products that a reader knows. Then a tag is not needed.",
];
const ZONE_ICON: f64 = 20.0;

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
struct Part {
    key: String,
    name: String,
    /// A technical line: product, port, address.
    #[serde(default)]
    detail: String,
    /// A few letters at the top, e.g. "API" or "DB".
    #[serde(default)]
    tag: String,
    /// Such as "aws/lambda", "azure/openai", "gcp/bigquery", "logo/redis" or "general/user".
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    kind: PartKind,
    #[serde(default)]
    group: Option<String>,
    #[serde(default)]
    important: bool,
}
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
enum PartKind {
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
        let nodes = self.nodes.iter().zip(&cards).map(|(n, c)| {
            let l = c.lines();
            Node { w: l.w, h: l.h, group: group(&n.group) }
        });
        let plan = Plan {
            nodes: nodes.collect(),
            groups: self.groups.iter().map(|g| Group { parent: group(&g.group), label: label_width(&g.name) + if g.icon.is_some() { ZONE_ICON + 8.0 } else { 0.0 } }).collect(),
            edges: self.arrows.iter().map(|a| Edge { from: end(&a.from), to: end(&a.to), label: a.label_size() }).collect(),
            down: self.direction == Direction::Down,
        };
        let placed = place::place(&plan);
        if placed.simple {
            s.find("simple_layout", &[], format!("This is too large to be placed well, so the boxes are only in rows. Up to {} boxes and groups work, or make several diagrams.", place::MOST));
        }

        // The outer groups first, so the inner ones are on top.
        let depth = |mut g: usize| {
            let mut d = 0;
            while let Some(up) = plan.groups[g].parent {
                (g, d) = (up, d + 1);
            }
            d
        };
        let mut order: Vec<usize> = (0..self.groups.len()).collect();
        order.sort_by_key(|g| depth(*g));
        for i in order {
            let (g, at) = (&self.groups[i], placed.groups[i]);
            s.name(&g.key, &g.name);
            s.add(&g.key, Depth::Zone, Shape::Rect { at, round: 8.0, fill: Some(Role::Ink.at(0.02)), stroke: stroke(Role::Ink.at(0.14), 0.8) });
            let name = g.name.trim().to_uppercase();
            let mut x = at.x + 16.0;
            if let Some(icon) = icon(&g.icon) {
                put_icon(&mut s, &g.key, Depth::Zone, p(x + ZONE_ICON / 2.0, at.y + HEAD / 2.0), ZONE_ICON, icon, Role::Soft);
                x += ZONE_ICON + 8.0;
            }
            write(&mut s, &g.key, Depth::Zone, p(x, at.y + HEAD / 2.0 + 3.0), &name, Font::Mono, LABEL, 0.14, Role::Soft.full(), Anchor::Start);
        }
        for (a, (points, label)) in self.arrows.iter().zip(placed.edges) {
            a.draw(&mut s, points, label);
        }
        hops(&mut s);
        cards.iter().zip(placed.nodes).for_each(|(c, at)| c.draw(&mut s, at));

        let important: Vec<String> = self.nodes.iter().filter(|n| n.important).map(|n| n.key.clone()).chain(self.arrows.iter().filter(|a| a.important).map(Arrow::key)).collect();
        too_many_important(&mut s, &important.iter().map(|k| &**k).collect::<Vec<_>>());
        too_much(&mut s, "boxes", self.nodes.len(), 15);
        for (i, g) in self.groups.iter().enumerate() {
            if !plan.nodes.iter().any(|n| n.group == Some(i)) && !plan.groups.iter().any(|o| o.parent == Some(i)) {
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
    fn card(&self) -> Card<'_> {
        let (fill, line, dash) = match self.kind {
            PartKind::Service => (Role::Raised.full(), Role::Ink.full(), ""),
            PartKind::Store => (Role::Ink.at(0.05), Role::Muted.full(), ""),
            PartKind::External => (Role::Muted.at(0.1), Role::Soft.full(), ""),
            PartKind::Optional => (Role::Ink.at(0.02), Role::Ink.at(0.35), "4,3"),
        };
        Card { key: &self.key, name: &self.name, detail: &self.detail, tag: &self.tag, fill, line, dash, icon: icon(&self.icon), important: self.important }
    }
}
