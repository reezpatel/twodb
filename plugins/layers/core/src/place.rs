//! Places boxes, groups inside groups, and arrows with their labels. The work is done by ELK.
use crate::scene::{P, Rect, p};
use serde_json::{Value, json};
use std::{panic::catch_unwind, sync::mpsc, thread, time::Duration};

/// More take too long. They are put in rows instead.
pub const MOST: usize = 300;
/// After this, whoever waits gets rows. The thread cannot be stopped, but holds up nobody.
const LONGEST: Duration = Duration::from_secs(10);

#[derive(Debug, Clone)]
pub struct Node {
    pub w: f64,
    pub h: f64,
    pub group: Option<usize>,
}
#[derive(Debug, Clone)]
pub struct Group {
    pub parent: Option<usize>,
    /// Of its name, so it is wide enough.
    pub label: f64,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum End {
    Node(usize),
    Group(usize),
}
#[derive(Debug, Clone)]
pub struct Edge {
    pub from: End,
    pub to: End,
    /// Width and height.
    pub label: Option<(f64, f64)>,
}
#[derive(Debug, Clone, Default)]
pub struct Plan {
    pub nodes: Vec<Node>,
    pub groups: Vec<Group>,
    pub edges: Vec<Edge>,
    pub down: bool,
}
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Placed {
    pub nodes: Vec<Rect>,
    pub groups: Vec<Rect>,
    /// The points of each arrow, and where its label is.
    pub edges: Vec<(Vec<P>, Option<Rect>)>,
    /// ELK could not do it.
    pub simple: bool,
}

/// Above the first box of a group, for its name.
pub const HEAD: f64 = 36.0;
const EDGE: f64 = 20.0;

pub fn place(plan: &Plan) -> Placed {
    if plan.nodes.is_empty() && plan.groups.is_empty() {
        return Placed::default();
    }
    if plan.nodes.len() + plan.groups.len() <= MOST
        && let Some(done) = elk(plan)
    {
        return done;
    }
    rows(plan)
}

impl Plan {
    fn parent(&self, e: End) -> Option<usize> {
        match e {
            End::Node(i) => self.nodes[i].group,
            End::Group(i) => self.groups[i].parent,
        }
    }
    /// The groups around it, from the inside to the outside.
    fn around(&self, e: End) -> Vec<usize> {
        let mut all = vec![];
        let mut now = self.parent(e);
        while let Some(g) = now {
            all.push(g);
            now = self.groups[g].parent;
        }
        all
    }
    /// The closest group that contains both ends. ELK gives the points of an arrow relative to it.
    fn common(&self, e: &Edge) -> Option<usize> {
        let other = self.around(e.to);
        self.around(e.from).into_iter().find(|g| other.contains(g))
    }
    fn json(&self) -> Value {
        let mut inside: Vec<Vec<Value>> = vec![vec![]; self.groups.len() + 1];
        let slot = |g: Option<usize>| g.map_or(0, |g| g + 1);
        for (i, n) in self.nodes.iter().enumerate() {
            inside[slot(n.group)].push(json!({ "id": format!("n{i}"), "width": n.w, "height": n.h }));
        }
        // The innermost first, so that each is complete when it goes into its parent.
        let mut order: Vec<usize> = (0..self.groups.len()).collect();
        order.sort_by_key(|g| std::cmp::Reverse(self.around(End::Group(*g)).len()));
        for g in order {
            let children = std::mem::take(&mut inside[g + 1]);
            let group = &self.groups[g];
            let empty = children.is_empty();
            let mut one = json!({ "id": format!("g{g}"), "children": children, "layoutOptions": {
                "elk.padding": format!("[top={HEAD},left={EDGE},bottom={EDGE},right={EDGE}]"),
                "elk.nodeSize.constraints": "MINIMUM_SIZE",
                "elk.nodeSize.minimum": format!("({},64)", group.label + 32.0),
            } });
            if empty {
                (one["width"], one["height"]) = (json!((group.label + 32.0).max(112.0)), json!(64.0));
            }
            inside[slot(group.parent)].push(one);
        }
        let id = |e: End| match e {
            End::Node(i) => format!("n{i}"),
            End::Group(i) => format!("g{i}"),
        };
        let edges = self.edges.iter().enumerate().map(|(i, e)| {
            let labels: Vec<Value> = e.label.iter().map(|(w, h)| json!({ "text": "x", "width": w, "height": h })).collect();
            json!({ "id": format!("e{i}"), "sources": [id(e.from)], "targets": [id(e.to)], "labels": labels })
        });
        json!({
            "id": "root",
            "layoutOptions": {
                "elk.algorithm": "layered",
                "elk.direction": if self.down { "DOWN" } else { "RIGHT" },
                "elk.edgeRouting": "ORTHOGONAL",
                "elk.hierarchyHandling": "INCLUDE_CHILDREN",
                "elk.spacing.nodeNode": "32",
                "elk.spacing.edgeNode": "20",
                "elk.spacing.edgeEdge": "16",
                "elk.spacing.edgeLabel": "6",
                "elk.layered.spacing.nodeNodeBetweenLayers": "40",
                "elk.layered.spacing.edgeNodeBetweenLayers": "20",
                "elk.layered.spacing.edgeEdgeBetweenLayers": "16",
                "elk.layered.edgeLabels.sideSelection": "ALWAYS_UP",
                // Keeps the order of the data, so that a small change moves little.
                "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
                "elk.padding": "[top=0,left=0,bottom=0,right=0]",
            },
            "children": inside.swap_remove(0),
            "edges": edges.collect::<Vec<_>>(),
        })
    }
}

/// None if it failed. It has a thread of its own with a large stack, as groups inside groups need much of it.
fn elk(plan: &Plan) -> Option<Placed> {
    let ask = plan.json().to_string();
    let (done, answer) = mpsc::channel();
    let work = move || {
        let text = catch_unwind(|| elkrs::create_elk().layout_json(&ask).ok()).ok().flatten().map(|v| v.to_string());
        let _ = done.send(text);
    };
    thread::Builder::new().name("elk".into()).stack_size(32 << 20).spawn(work).ok()?;
    let answer = answer.recv_timeout(LONGEST).ok()??;
    let answer: Value = serde_json::from_str(&answer).ok()?;

    let mut done = Placed { nodes: vec![Rect::default(); plan.nodes.len()], groups: vec![Rect::default(); plan.groups.len()], ..Placed::default() };
    read(&answer, p(0.0, 0.0), &mut done)?;
    // An arrow between two boxes of a group comes back inside of that group.
    let mut edges = vec![None; plan.edges.len()];
    collect(&answer, &mut edges)?;
    for (e, a) in plan.edges.iter().zip(edges) {
        let a = a?;
        let from = plan.common(e).map_or(p(0.0, 0.0), |g| p(done.groups[g].x, done.groups[g].y));
        let point = |v: &Value| Some(p(from.x + number(&v["x"])?, from.y + number(&v["y"])?));
        let mut points = vec![];
        for s in a["sections"].as_array()? {
            points.push(point(&s["startPoint"])?);
            for b in s["bendPoints"].as_array().into_iter().flatten() {
                points.push(point(b)?);
            }
            points.push(point(&s["endPoint"])?);
        }
        let label = match e.label {
            Some((w, h)) => {
                let at = point(a["labels"].get(0)?)?;
                Some(Rect::new(at.x, at.y, w, h))
            }
            None => None,
        };
        done.edges.push((straight(points), label));
    }
    Some(done)
}
fn number(v: &Value) -> Option<f64> {
    v.as_f64().filter(|v| v.is_finite())
}
fn collect<'a>(v: &'a Value, out: &mut [Option<&'a Value>]) -> Option<()> {
    for e in v["edges"].as_array().into_iter().flatten() {
        let i: usize = e["id"].as_str()?.strip_prefix('e')?.parse().ok()?;
        *out.get_mut(i)? = Some(e);
    }
    v["children"].as_array().into_iter().flatten().try_for_each(|c| collect(c, out))
}
fn read(v: &Value, from: P, done: &mut Placed) -> Option<()> {
    for c in v["children"].as_array().into_iter().flatten() {
        let at = Rect::new(from.x + number(&c["x"])?, from.y + number(&c["y"])?, number(&c["width"])?, number(&c["height"])?);
        let (kind, i) = c["id"].as_str()?.split_at(1);
        let i: usize = i.parse().ok()?;
        *(if kind == "n" { done.nodes.get_mut(i)? } else { done.groups.get_mut(i)? }) = at;
        read(c, p(at.x, at.y), done)?;
    }
    Some(())
}
/// Without points that are on the way anyway.
pub fn straight(points: Vec<P>) -> Vec<P> {
    let mut out: Vec<P> = vec![];
    for q in points {
        if out.last().is_some_and(|l| (l.x - q.x).abs() < 0.01 && (l.y - q.y).abs() < 0.01) {
            continue;
        }
        if let [.., a, b] = out[..]
            && ((a.x - b.x).abs() < 0.01 && (b.x - q.x).abs() < 0.01 || (a.y - b.y).abs() < 0.01 && (b.y - q.y).abs() < 0.01)
        {
            out.pop();
        }
        out.push(q);
    }
    out
}

/// Boxes in rows, group by group. Not nice, but always works.
fn rows(plan: &Plan) -> Placed {
    let mut done = Placed { nodes: vec![Rect::default(); plan.nodes.len()], groups: vec![Rect::default(); plan.groups.len()], simple: true, ..Placed::default() };
    fill(plan, None, p(0.0, 0.0), &mut done);
    let at = |e: End| match e {
        End::Node(i) => done.nodes[i],
        End::Group(i) => done.groups[i],
    };
    done.edges = plan.edges.iter().map(|e| {
        let (a, b) = (at(e.from), at(e.to));
        // From the lower edge of the upper one, or from side to side.
        let points = if a.bottom() < b.y || b.bottom() < a.y {
            let (from, to) = if a.bottom() < b.y { (a.bottom(), b.y) } else { (a.y, b.bottom()) };
            let between = (from + to) / 2.0;
            vec![p(a.middle().x, from), p(a.middle().x, between), p(b.middle().x, between), p(b.middle().x, to)]
        } else {
            let (from, to) = if a.x < b.x { (a.right(), b.x) } else { (a.x, b.right()) };
            let between = (from + to) / 2.0;
            vec![p(from, a.middle().y), p(between, a.middle().y), p(between, b.middle().y), p(to, b.middle().y)]
        };
        let m = p((points[1].x + points[2].x) / 2.0, (points[1].y + points[2].y) / 2.0);
        (straight(points), e.label.map(|(w, h)| Rect::new(m.x - w / 2.0, m.y - h - 6.0, w, h)))
    }).collect();
    done
}
/// Returns the size.
fn fill(plan: &Plan, inside: Option<usize>, from: P, done: &mut Placed) -> (f64, f64) {
    let nodes = (0..plan.nodes.len()).filter(|i| plan.nodes[*i].group == inside).map(End::Node);
    let groups = (0..plan.groups.len()).filter(|i| plan.groups[*i].parent == inside).map(End::Group);
    let all: Vec<End> = nodes.chain(groups).collect();
    let most = (all.len() as f64).sqrt().ceil() as usize;
    let (mut x, mut y, mut high, mut wide) = (from.x, from.y, 0.0_f64, 0.0_f64);
    for (i, e) in all.iter().enumerate() {
        if i > 0 && i % most == 0 {
            (x, y, high) = (from.x, y + high + 48.0, 0.0);
        }
        let (w, h) = match e {
            End::Node(i) => {
                done.nodes[*i] = Rect::new(x, y, plan.nodes[*i].w, plan.nodes[*i].h);
                (plan.nodes[*i].w, plan.nodes[*i].h)
            }
            End::Group(i) => {
                let (w, h) = fill(plan, Some(*i), p(x + EDGE, y + HEAD), done);
                let (w, h) = ((w + 2.0 * EDGE).max(plan.groups[*i].label + 32.0), h + HEAD + EDGE);
                done.groups[*i] = Rect::new(x, y, w, h);
                (w, h)
            }
        };
        x += w + 48.0;
        (high, wide) = (high.max(h), wide.max(x - 48.0 - from.x));
    }
    (wide, y + high - from.y)
}
