//! One file for each type.
use crate::{
    Wrong,
    icons::{self, Icon},
    place::{self, Edge, End, Group, HEAD, Plan},
    scene::{Anchor, Depth, Head, P, Rect, Scene, Shape, What, Wire, dashed, p, stroke},
    text::{Font, wrap},
    theme::{Color, Role},
};
use schemars::{JsonSchema, schema_for};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// Data that an agent writes. An unknown field is an error, so a wrong name is noticed.
macro_rules! data {
    ($($(#[$m:meta])* $n:ident { $($(#[$f:meta])* $k:ident: $t:ty,)* })*) => {$(
        $(#[$m])*
        #[derive(Debug, Deserialize, JsonSchema)]
        #[serde(deny_unknown_fields)]
        pub struct $n { $($(#[$f])* $k: $t),* }
    )*};
}
/// One word of a few. The first is what counts if there is none.
macro_rules! choice {
    ($($(#[$m:meta])* $n:ident { $(#[$d:meta])* $first:ident $(, $(#[$f:meta])* $k:ident)* $(,)? })*) => {$(
        $(#[$m])*
        #[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
        #[serde(rename_all = "snake_case")]
        pub enum $n { #[default] $(#[$d])* $first $(, $(#[$f])* $k)* }
    )*};
}
/// The same data, drawn in another way.
macro_rules! same_data {
    ($($n:ident($of:ident);)*) => {$(
        #[derive(Debug, Deserialize, JsonSchema)]
        #[serde(transparent)]
        pub struct $n($of);
    )*};
}

mod architecture;
mod areas;
mod bars;
mod blueprint;
mod boards;
mod chart;
mod dates;
mod events;
mod line;
mod matrix;
mod nested;
mod packet;
mod plan;
mod procedure;
mod pyramid;
mod round;
mod sankey;
mod scatter;
mod scenarios;
mod steps;
mod venn;
mod wardley;
mod containment;
mod cycle;
mod delta;
mod dependency;
mod deployment;
mod fishbone;
mod flowchart;
mod git;
mod high_level;
mod integration;
mod it_state;
mod process;
mod sbgn;
mod schedule;
mod state;
mod tables;
mod tree;
mod uml;
mod bar;
mod exploded;
mod quadrant;
mod sequence;
mod swimlane;

/// What a type needs. The data are a Rust type: it checks what comes in, and the guide for agents is made from it.
trait Kind: DeserializeOwned + JsonSchema {
    /// When to use it.
    const ABOUT: &'static str;
    const RULES: &'static [&'static str];
    /// Rules that the Rust type cannot express.
    fn check(&self) -> Result<(), Wrong>;
    /// Only after `check`.
    fn draw(&self) -> Scene;
}
pub struct Type {
    pub id: &'static str,
    /// Another way to draw it, with rules and data of its own: `"form": "stacked"` in the data. Empty for the usual one.
    pub form: &'static str,
    pub name: &'static str,
    pub about: &'static str,
    pub rules: &'static [&'static str],
    pub example: &'static str,
    pub(crate) draw: fn(&Value) -> Result<Scene, Wrong>,
    schema: fn() -> Value,
}
impl Type {
    /// By its id, and the form in the data.
    pub fn choose(id: &str, data: &Value) -> Result<&'static Type, Wrong> {
        let id = id.replace('_', "-");
        let form = data.get("form").and_then(Value::as_str).unwrap_or_default().replace('_', "-");
        if let Some(t) = TYPES.iter().find(|t| t.id == id && t.form == form) {
            return Ok(t);
        }
        let forms: Vec<&str> = TYPES.iter().filter(|t| t.id == id && !t.form.is_empty()).map(|t| t.form).collect();
        if !TYPES.iter().any(|t| t.id == id) {
            Err(wrong("type", format!("There is no type \"{id}\".")))
        } else if forms.is_empty() {
            Err(wrong("form", format!("The type \"{id}\" has no forms. Leave \"form\" out.")))
        } else {
            Err(wrong("form", format!("There is no form \"{form}\" of \"{id}\". The forms are: {}. Leave it out for the usual one.", forms.join(", "))))
        }
    }
    /// Different for each type and form, e.g. `bar-stacked`.
    pub fn key(&self) -> String {
        if self.form.is_empty() { self.id.into() } else { format!("{}-{}", self.id, self.form) }
    }
    pub fn schema(&self) -> Value {
        let mut all = (self.schema)();
        if !self.form.is_empty() {
            all["properties"]["form"] = serde_json::json!({ "const": self.form });
            if let Some(r) = all["required"].as_array_mut() {
                r.insert(0, "form".into());
            }
        }
        all
    }
}
fn read<K: Kind>(data: &Value) -> Result<Scene, Wrong> {
    limits(data, &mut String::new())?;
    let mut data = data.clone();
    if let Some(all) = data.as_object_mut() {
        all.remove("form");
    }
    let k: K = serde_path_to_error::deserialize(&data).map_err(|e| {
        let at = e.path().to_string();
        Wrong { at: if at == "." { String::new() } else { at }, why: e.into_inner().to_string() }
    })?;
    k.check()?;
    Ok(k.draw())
}
/// What no type can draw, wherever it is.
fn limits(v: &Value, at: &mut String) -> Result<(), Wrong> {
    let long = at.len();
    match v {
        Value::String(t) if t.chars().count() > 400 => return Err(wrong(&**at, "This text is too long, at most 400 letters.")),
        Value::Number(n) if n.as_f64().is_none_or(|n| n.abs() > 1e15) => return Err(wrong(&**at, "This number is too large. Use a larger unit, e.g. millions.")),
        Value::Array(all) => {
            for (i, v) in all.iter().enumerate() {
                at.push_str(&format!("[{i}]"));
                limits(v, at)?;
                at.truncate(long);
            }
        }
        Value::Object(all) => {
            for (k, v) in all {
                if !at.is_empty() {
                    at.push('.');
                }
                at.push_str(k);
                limits(v, at)?;
                at.truncate(long);
            }
        }
        _ => {}
    }
    Ok(())
}
fn schema<K: Kind>() -> Value {
    schema_for!(K).to_value()
}
macro_rules! types {
    ($($id:literal $(/ $form:literal)?, $name:literal, $file:ident :: $data:ident;)*) => {
        pub static TYPES: &[Type] = &[$(Type {
            id: $id, form: concat!($($form)?), name: $name, about: $file::$data::ABOUT, rules: $file::$data::RULES,
            example: include_str!(concat!("../../examples/", $id, $("-", $form,)? ".json")),
            draw: read::<$file::$data>, schema: schema::<$file::$data>,
        }),*];
    };
}
types! {
    "architecture", "Architecture", architecture::Architecture;
    "architecture" / "containment", "Architecture: areas inside each other", containment::Containment;
    "architecture-delta", "Architecture: before and after", delta::Delta;
    "it-state", "IT landscape today", it_state::ItState;
    "high-level", "High-level platform", high_level::HighLevel;
    "high-level" / "vertical", "High-level platform, bands at the side", high_level::Vertical;
    "deployment", "Deployment", deployment::Deployment;
    "data-flow", "Data flow", process::DataFlow;
    "dp-integration", "Data platform and its surroundings", integration::Integration;
    "flowchart", "Flowchart", flowchart::Flowchart;
    "state", "State machine", state::State;
    "er", "Entities and relations", tables::Er;
    "db-schema", "Database schema", tables::Schema;
    "uml-class", "UML classes", uml::Uml;
    "dependency", "Dependency graph", dependency::Dependency;
    "dependency" / "arc", "Dependency graph: arcs", dependency::Arc;
    "tree", "Tree", tree::Tree;
    "org-chart", "Org chart", tree::OrgChart;
    "fishbone", "Fishbone", fishbone::Fishbone;
    "loop", "Loop", cycle::Loop;
    "git-graph", "Git graph", git::Git;
    "sbgn", "Biological process (SBGN)", sbgn::Sbgn;
    "schedule-network", "Schedule network", schedule::Schedule;
    "process", "Process", process::Process;
    "swimlane", "Swimlane", swimlane::Swimlane;
    "swimlane" / "columns", "Swimlane: lanes as columns", swimlane::Columns2;
    "procedure-chart", "Procedure chart", procedure::Procedure;
    "service-blueprint", "Service blueprint", blueprint::Blueprint;
    "journey", "User journey", blueprint::Journey;
    "story-map", "Story map", boards::StoryMap;
    "kanban", "Kanban", boards::Kanban;
    "event-modeling", "Event modeling", events::Events;
    "medallion", "Data tiers (medallion)", events::Medallion;
    "dp-security-matrix", "Rights by role", matrix::Security;
    "requirement-traceability", "Requirements and tests", matrix::Trace;
    "gantt", "Gantt chart", dates::Gantt;
    "timeline", "Timeline", dates::Timeline;
    "timeline" / "route", "Timeline: places on a route", dates::Route;
    "steps", "Steps", steps::Steps;
    "sequence", "Sequence", sequence::Sequence;
    "quadrant", "Quadrant", quadrant::Quadrant;
    "quadrant" / "scenarios", "Quadrant: four scenarios", scenarios::Scenarios;
    "wardley", "Wardley map", wardley::Wardley;
    "venn", "Venn diagram", venn::Venn;
    "pyramid", "Pyramid", pyramid::Pyramid;
    "pyramid" / "funnel", "Pyramid: funnel", pyramid::Funnel;
    "nested", "Nested areas", nested::Nested;
    "layers", "Layer stack", nested::Layers;
    "packet-structure", "Packet structure", packet::Packet;
    "bar", "Bar chart", bar::Bar;
    "bar" / "grouped", "Bar chart: grouped", bars::Grouped;
    "bar" / "stacked", "Bar chart: stacked", bars::Stacked;
    "bar" / "dumbbell", "Bar chart: dumbbell", bars::Dumbbell;
    "line", "Line chart", line::Line;
    "line" / "slope", "Line chart: slopes", line::Slope;
    "line" / "ridge", "Line chart: ridges", line::Ridge;
    "line" / "stream", "Line chart: stream", line::Stream;
    "line" / "bump", "Line chart: ranks", line::Bump;
    "scatter", "Scatter plot", scatter::Scatter;
    "scatter" / "bubble", "Scatter plot: bubbles", scatter::Bubble;
    "scatter" / "beeswarm", "Scatter plot: beeswarm", scatter::Swarm;
    "scatter" / "box-plot", "Scatter plot: box plot", scatter::BoxPlot;
    "radar", "Radar chart", round::Radar;
    "polar", "Polar chart", round::Polar;
    "waterfall", "Waterfall chart", bars::Waterfall;
    "treemap", "Treemap", areas::Treemap;
    "treemap" / "marimekko", "Treemap: Marimekko", areas::Marimekko;
    "heatmap", "Heatmap", areas::Heatmap;
    "sankey", "Sankey diagram", sankey::Sankey;
    "unit-grid", "Unit grid", areas::UnitGrid;
    "exploded", "Exploded view", exploded::Exploded;
    "axonometric-plan", "Plan of a place", plan::Plan2;
}

// What several types share.

/// An arrow from one part to another.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Arrow {
    /// Needed only if there are several arrows between the same two parts.
    #[serde(default)]
    key: Option<String>,
    from: String,
    to: String,
    /// One to three words, e.g. "HTTPS" or "places order".
    #[serde(default)]
    label: String,
    #[serde(default)]
    kind: ArrowKind,
    /// At most one or two in a diagram.
    #[serde(default)]
    important: bool,
}
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
enum ArrowKind {
    #[default]
    Normal,
    /// A call to another system, e.g. by HTTP.
    Call,
    /// Dashed: optional, an answer, or something that happens later.
    Weak,
}
impl Arrow {
    fn key(&self) -> String {
        self.key.clone().unwrap_or_else(|| format!("{}->{}", self.from, self.to))
    }
    fn role(&self) -> Role {
        match self.kind {
            _ if self.important => Role::Accent,
            ArrowKind::Call => Role::Link,
            _ => Role::Muted,
        }
    }
    fn label_size(&self) -> Option<(f64, f64)> {
        (!self.label.trim().is_empty()).then(|| (label_width(&self.label), LABEL_HIGH))
    }
    fn draw(&self, s: &mut Scene, points: Vec<P>, label: Option<Rect>) {
        let (key, role) = (self.key(), self.role());
        let width = if self.important { 1.4 } else { 1.2 };
        let line = if self.kind == ArrowKind::Weak { dashed(role.full(), 1.0, "4,3") } else { stroke(role.full(), width) }.expect("a line");
        s.name(&key, if self.label.trim().is_empty() { &key } else { &self.label });
        wire(s, &key, points, line, Head::Full, (&self.from, &self.to));
        if let Some(at) = label {
            put_label(s, &key, at, &self.label, role);
        }
    }
}
fn draw_arrows(s: &mut Scene, arrows: &[Arrow], ways: Vec<(Vec<P>, Option<Rect>)>) {
    for (a, (points, label)) in arrows.iter().zip(ways) {
        a.draw(s, points, label);
    }
    hops(s);
}
fn check_arrows(arrows: &[Arrow], keys: &mut HashSet<String>, ends: &HashMap<&str, usize>) -> Result<(), Wrong> {
    for (i, a) in arrows.iter().enumerate() {
        for (field, end) in [("from", &a.from), ("to", &a.to)] {
            if !ends.contains_key(&**end) {
                return Err(unknown(format!("arrows[{i}].{field}"), end, ends.keys().copied()));
            }
        }
        if a.from == a.to {
            return Err(wrong(format!("arrows[{i}].to"), "An arrow cannot go back to where it starts."));
        }
        short(&format!("arrows[{i}].label"), &a.label, 60)?;
        if !keys.insert(a.key()) {
            return Err(wrong(format!("arrows[{i}]"), format!("There are two arrows with the key \"{}\". Give one of them another \"key\".", a.key())));
        }
    }
    Ok(())
}

fn wrong(at: impl Into<String>, why: impl Into<String>) -> Wrong {
    Wrong { at: at.into(), why: why.into() }
}
fn unknown<'a>(at: String, what: &str, all: impl Iterator<Item = &'a str>) -> Wrong {
    let mut all: Vec<_> = all.collect();
    all.sort_unstable();
    let more = if all.len() > 20 { ", .." } else { "" };
    all.truncate(20);
    wrong(at, format!("There is nothing with the key \"{}\". The keys are: {}{more}.", what.chars().take(80).collect::<String>(), all.join(", ")))
}
fn many<T>(at: &str, all: &[T], least: usize, most: usize) -> Result<(), Wrong> {
    match all.len() {
        n if n < least => Err(wrong(at, format!("At least {least} are needed."))),
        n if n > most => Err(wrong(at, format!("At most {most} are possible, not {n}."))),
        _ => Ok(()),
    }
}
fn short(at: &str, text: &str, most: usize) -> Result<(), Wrong> {
    if text.chars().count() > most { Err(wrong(at, format!("This text is too long, at most {most} letters."))) } else { Ok(()) }
}
/// Checks a key and gives its place in the list.
fn keyed<'a>(at: &str, all: impl Iterator<Item = &'a str>, seen: &mut HashSet<String>) -> Result<HashMap<&'a str, usize>, Wrong> {
    let mut out = HashMap::new();
    for (i, k) in all.enumerate() {
        let here = || format!("{at}[{i}].key");
        if k.trim().is_empty() {
            return Err(wrong(here(), "The key is empty."));
        }
        short(&here(), k, 80)?;
        if !seen.insert(k.into()) {
            return Err(wrong(here(), format!("There are two parts with the key \"{k}\".")));
        }
        out.insert(k, i);
    }
    Ok(out)
}
/// An icon before a name. The guide says where to find them.
fn check_icon(at: impl FnOnce() -> String, id: &Option<String>) -> Result<(), Wrong> {
    let Some(id) = id.as_ref().filter(|id| icons::find(id).is_none()) else { return Ok(()) };
    let id: String = id.chars().take(80).collect();
    let sets: Vec<&str> = icons::SETS.iter().map(|s| s.0).collect();
    let near = icons::near(&id);
    let near = if near.is_empty() { String::new() } else { format!(" Do you mean {}?", near.join(", ")) };
    Err(wrong(at(), format!("There is no icon \"{id}\".{near} Write set/name, the sets are {}.", sets.join(", "))))
}
fn icon(id: &Option<String>) -> Option<&'static Icon> {
    icons::find(id.as_ref()?)
}
/// `size` is that of an icon with a color. Those of lines look as large if they are smaller.
fn put_icon(s: &mut Scene, part: &str, depth: Depth, middle: P, size: f64, icon: &'static Icon, role: Role) {
    let half = if icon.lines() { size * 0.42 } else { size / 2.0 };
    s.add(part, depth, Shape::Icon { at: Rect::new(middle.x, middle.y, 0.0, 0.0).grow(half), icon, color: role.full() });
}
fn too_many_important(s: &mut Scene, keys: &[&str]) {
    if keys.len() > 2 {
        s.find("too_many_important", keys, format!("{} things are important. Then nothing stands out: choose one or two.", keys.len()));
    }
}
/// The diagram-design rule for how much a reader takes in at once.
fn too_much(s: &mut Scene, what: &str, count: usize, most: usize) {
    if count > most {
        s.find("too_much", &[], format!("{count} {what} are a lot, up to {most} are easy to read. If this is for reading and not for looking things up, make two diagrams."));
    }
}

// The sizes of all texts. Those of diagram-design are 2 points smaller, which was too small to read.
const TAG: f64 = 9.0;
const LABEL: f64 = 10.0;
const DETAIL: f64 = 11.0;
/// Names of lanes and fields, and values.
const SIDE: f64 = 11.0;
const TEXT: f64 = 13.0;
const NAME: f64 = 14.0;
const LARGE: f64 = 18.0;
/// From one line to the next.
const NAME_LINE: f64 = 17.0;
const DETAIL_LINE: f64 = 14.0;

/// The height of the paper behind a label.
const LABEL_HIGH: f64 = 14.0;
const LABEL_SPACE: f64 = 0.08;
fn label_width(text: &str) -> f64 {
    Font::Mono.width(&text.trim().to_uppercase(), LABEL, LABEL_SPACE).ceil() + 8.0
}
/// In capitals on a piece of paper.
fn put_label(s: &mut Scene, part: &str, at: Rect, text: &str, role: Role) {
    s.add_as(part, Depth::Label, What::Label, Shape::Rect { at, round: 2.0, fill: Some(Role::Paper.full()), stroke: None });
    let place = p(at.middle().x, at.y + 10.6);
    write(s, part, Depth::Label, place, &text.trim().to_uppercase(), Font::Mono, LABEL, LABEL_SPACE, role.full(), Anchor::Middle);
}
#[allow(clippy::too_many_arguments)]
fn write(s: &mut Scene, part: &str, depth: Depth, at: P, text: &str, font: Font, size: f64, spacing: f64, color: Color, anchor: Anchor) {
    if !text.trim().is_empty() {
        s.add(part, depth, Shape::Text { at, text: text.into(), font, size, spacing, color, anchor, upright: false });
    }
}
fn wire(s: &mut Scene, part: &str, points: Vec<P>, line: crate::scene::Stroke, head: Head, ends: (&str, &str)) {
    let w = Wire { points, stroke: line, head, hops: vec![], from: ends.0.into(), to: ends.1.into() };
    s.add(part, Depth::Wire, Shape::Wire(w));
}
/// Where two arrows cross, the less important one jumps over the other.
fn hops(s: &mut Scene) {
    let weight = |w: &Wire| (w.stroke.color.0 == Role::Accent, w.stroke.dash.is_empty(), w.stroke.color.0 == Role::Link);
    let wires: Vec<(usize, Wire)> =
        s.items.iter().enumerate().filter_map(|(i, x)| if let Shape::Wire(w) = &x.shape { Some((i, w.clone())) } else { None }).collect();
    for (k, (i, a)) in wires.iter().enumerate() {
        for (j, b) in &wires[k + 1..] {
            for x in a.points.windows(2) {
                for y in b.points.windows(2) {
                    let Some(at) = cross((x[0], x[1]), (y[0], y[1])) else { continue };
                    let over = if weight(a) < weight(b) { *i } else { *j };
                    if let Shape::Wire(w) = &mut s.items[over].shape {
                        w.hops.push(at);
                    }
                }
            }
        }
    }
}
fn cross(a: (P, P), b: (P, P)) -> Option<P> {
    let flat = |s: (P, P)| (s.0.y - s.1.y).abs() < 0.01;
    let (h, v) = match (flat(a), flat(b)) {
        (true, false) => (a, b),
        (false, true) => (b, a),
        _ => return None,
    };
    let between = |x: f64, a: f64, b: f64| x > a.min(b) + 1.0 && x < a.max(b) - 1.0;
    (between(v.0.x, h.0.x, h.1.x) && between(h.0.y, v.0.y, v.1.y)).then(|| p(v.0.x, h.0.y))
}

/// A box with a small tag, a name, and a technical line.
struct Card<'a> {
    key: &'a str,
    name: &'a str,
    detail: &'a str,
    tag: &'a str,
    fill: Color,
    line: Color,
    /// Dashes of the border.
    dash: &'static str,
    /// Left of the texts.
    icon: Option<&'static Icon>,
    important: bool,
}
const WIDEST: f64 = 200.0;
const ICON: f64 = 32.0;
/// Between an icon and the texts.
const ICON_GAP: f64 = 10.0;
struct Lines {
    name: Vec<String>,
    detail: Vec<String>,
    cut: bool,
    /// Of all lines together.
    wide: f64,
    high: f64,
    w: f64,
    h: f64,
}
/// The next number on the grid of 4 points.
fn grid(v: f64) -> f64 {
    (v / 4.0).ceil() * 4.0
}
impl Card<'_> {
    fn lines(&self) -> Lines {
        let (name, a) = wrap(self.name, Font::Name, NAME, WIDEST, 3);
        let (detail, b) = if self.detail.trim().is_empty() { (vec![], false) } else { wrap(self.detail, Font::Mono, DETAIL, WIDEST, 2) };
        let wide = |all: &[String], f: Font, size: f64| all.iter().map(|l| f.width(l, size, 0.0)).fold(0.0, f64::max);
        let wide = wide(&name, Font::Name, NAME).max(wide(&detail, Font::Mono, DETAIL));
        let w = wide.max(tag_width(self.tag) - 8.0) + if self.icon.is_some() { ICON + ICON_GAP } else { 0.0 };
        let high = NAME_LINE * name.len() as f64 + if detail.is_empty() { 0.0 } else { 2.0 + DETAIL_LINE * detail.len() as f64 };
        let h = high.max(if self.icon.is_some() { ICON + 4.0 } else { 0.0 }) + if self.tag.trim().is_empty() { 20.0 } else { 38.0 };
        // Twice the half, so that the middle is on the grid as well.
        Lines { name, detail, cut: a || b, wide, high, w: grid((w + 24.0).max(120.0) / 2.0) * 2.0, h: grid(h.max(48.0) / 2.0) * 2.0 }
    }
    fn draw(&self, s: &mut Scene, at: Rect) {
        let l = self.lines();
        let k = self.key;
        s.name(k, self.name);
        s.add_as(k, Depth::Box, What::Box, Shape::Rect { at, round: 6.0, fill: Some(Role::Paper.full()), stroke: None });
        let (fill, line) = if self.important { (Role::Accent.at(0.08), Role::Accent.full()) } else { (self.fill, self.line) };
        s.add(k, Depth::Box, Shape::Rect { at, round: 6.0, fill: Some(fill), stroke: dashed(line, 1.0, self.dash) });
        let m = at.middle().x;
        let tagged = !self.tag.trim().is_empty();
        if tagged {
            let role = if self.important { Role::Accent } else { Role::Soft };
            let tag = Rect::new(at.x + 8.0, at.y + 8.0, tag_width(self.tag), 14.0);
            s.add(k, Depth::Front, Shape::Rect { at: tag, round: 2.0, fill: None, stroke: stroke(role.at(0.4), 0.8) });
            write(s, k, Depth::Front, p(tag.middle().x, tag.y + 10.2), &self.tag.trim().to_uppercase(), Font::Mono, TAG, 0.08, role.full(), Anchor::Middle);
        }
        let top = if tagged { at.y + 23.0 } else { at.y };
        let middle = (top + at.bottom() - if tagged { 4.0 } else { 0.0 }) / 2.0;
        let (m, anchor) = if let Some(icon) = self.icon {
            // Icon and texts are in the middle together, and all texts begin at the same place.
            let left = m - (l.wide + ICON + ICON_GAP) / 2.0;
            let role = if self.important { Role::Accent } else { Role::Ink };
            put_icon(s, k, Depth::Front, p(left + ICON / 2.0, middle), ICON, icon, role);
            (left + ICON + ICON_GAP, Anchor::Start)
        } else {
            (m, Anchor::Middle)
        };
        let mut y = middle - l.high / 2.0 + 13.0;
        for t in &l.name {
            write(s, k, Depth::Front, p(m, y), t, Font::Name, NAME, 0.0, Role::Ink.full(), anchor);
            y += NAME_LINE;
        }
        y -= 0.5;
        for t in &l.detail {
            write(s, k, Depth::Front, p(m, y), t, Font::Mono, DETAIL, 0.0, Role::Muted.full(), anchor);
            y += DETAIL_LINE;
        }
        if l.cut {
            s.find("text_cut", &[k], format!("The text of \"{}\" is too long for its box and was cut. Use fewer words.", self.name));
        }
    }
}
fn tag_width(tag: &str) -> f64 {
    if tag.trim().is_empty() { 0.0 } else { Font::Mono.width(&tag.trim().to_uppercase(), TAG, 0.08).ceil() + 12.0 }
}

/// How a box looks.
#[derive(Debug, Clone, Copy)]
struct Skin {
    fill: Color,
    line: Color,
    dash: &'static str,
}
const PLAIN: Skin = Skin { fill: Role::Raised.full(), line: Role::Ink.full(), dash: "" };
/// Keeps something.
const STORE: Skin = Skin { fill: Role::Ink.at(0.05), line: Role::Muted.full(), dash: "" };
/// Not ours.
const OUTSIDE: Skin = Skin { fill: Role::Muted.at(0.1), line: Role::Soft.full(), dash: "" };
/// Optional, planned, or open.
const MAYBE: Skin = Skin { fill: Role::Ink.at(0.02), line: Role::Ink.at(0.35), dash: "4,3" };
const FOCUS: Skin = Skin { fill: Role::Accent.at(0.08), line: Role::Accent.full(), dash: "" };
/// Around other things.
const AREA: Skin = Skin { fill: Role::Ink.at(0.02), line: Role::Ink.at(0.14), dash: "" };
impl Skin {
    fn or_focus(self, important: bool) -> Skin {
        if important { FOCUS } else { self }
    }
}
/// A box that covers what is behind it.
fn plate(s: &mut Scene, key: &str, at: Rect, round: f64, skin: Skin) {
    s.add_as(key, Depth::Box, What::Box, Shape::Rect { at, round, fill: Some(Role::Paper.full()), stroke: None });
    s.add(key, Depth::Box, Shape::Rect { at, round, fill: Some(skin.fill), stroke: dashed(skin.line, 1.0, skin.dash) });
}
fn poly(s: &mut Scene, key: &str, depth: Depth, points: &[P], close: bool, fill: Option<Color>, line: Option<crate::scene::Stroke>) {
    use crate::scene::n;
    if points.is_empty() {
        return;
    }
    let mut d = String::new();
    for (i, q) in points.iter().enumerate() {
        d.push_str(&format!("{}{} {}", if i == 0 { "M " } else { " L " }, n(q.x), n(q.y)));
    }
    if close {
        d.push_str(" Z");
    }
    s.add(key, depth, Shape::Path { d, at: Rect::around(points.iter().copied()), fill, stroke: line });
}
/// The head of an arrow that is not a [`Wire`], with its tip here.
fn tip(s: &mut Scene, key: &str, depth: Depth, at: P, from: P, role: Role) {
    let long = (at.x - from.x).hypot(at.y - from.y).max(0.001);
    let (x, y) = ((at.x - from.x) / long, (at.y - from.y) / long);
    let back = p(at.x - 8.0 * x, at.y - 8.0 * y);
    poly(s, key, depth, &[at, p(back.x - 3.0 * y, back.y + 3.0 * x), p(back.x + 3.0 * y, back.y - 3.0 * x)], true, Some(role.full()), None);
}

/// The kinds of text in a drawing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Look {
    /// Capitals, smallest.
    Tag,
    /// Capitals.
    Label,
    /// Technical.
    Detail,
    Body,
    Name,
    Large,
}
impl Look {
    /// Font, size, spacing, and from line to line.
    fn is(self) -> (Font, f64, f64, f64) {
        match self {
            Look::Tag => (Font::Mono, TAG, 0.08, 13.0),
            Look::Label => (Font::Mono, LABEL, 0.1, 14.0),
            Look::Detail => (Font::Mono, DETAIL, 0.0, DETAIL_LINE),
            Look::Body => (Font::Body, TEXT, 0.0, 17.0),
            Look::Name => (Font::Name, NAME, 0.0, NAME_LINE),
            Look::Large => (Font::Name, LARGE, 0.0, 23.0),
        }
    }
    fn capitals(self) -> bool {
        matches!(self, Look::Tag | Look::Label)
    }
    fn width(self, text: &str) -> f64 {
        let (font, size, space, _) = self.is();
        if self.capitals() { font.width(&text.trim().to_uppercase(), size, space) } else { font.width(text.trim(), size, space) }
    }
}
/// One text of a drawing on one line, with its middle at this height. Too long ones are cut.
fn put(s: &mut Scene, key: &str, depth: Depth, at: P, text: &str, look: Look, color: Color, anchor: Anchor, most: f64) {
    let one = stack(&[(text, look, color.0)], most, 1);
    let Some((text, ..)) = one.lines.first() else { return };
    let (font, size, space, _) = look.is();
    write(s, key, depth, p(at.x, at.y + size * 0.36), text, font, size, space, color, anchor);
    if one.cut {
        cut(s, key, text);
    }
}
fn cut(s: &mut Scene, key: &str, text: &str) {
    s.find("text_cut", &[key], format!("There is not enough room for \"{text}\", so it was cut. Use fewer words."));
}
/// Texts below each other.
#[derive(Debug, Default)]
struct Stack {
    lines: Vec<(String, Look, Role)>,
    w: f64,
    h: f64,
    cut: bool,
}
/// Each text gets at most so many lines. Empty ones are left out.
fn stack(texts: &[(&str, Look, Role)], width: f64, lines: usize) -> Stack {
    let mut out = Stack::default();
    for (text, look, role) in texts.iter().filter(|t| !t.0.trim().is_empty()) {
        let (font, size, space, line) = look.is();
        let text = if look.capitals() { text.to_uppercase() } else { text.to_string() };
        // Letters of this font are 0.6 wide, so with a space between them fewer fit.
        let (all, cut) = wrap(&text, font, size, width * 0.6 / (0.6 + space), lines);
        out.cut |= cut;
        for t in all {
            out.w = out.w.max(font.width(&t, size, space));
            out.h += line;
            out.lines.push((t, *look, *role));
        }
    }
    out
}
impl Stack {
    /// `x` is where the anchor is, `y` the top.
    fn draw(&self, s: &mut Scene, key: &str, depth: Depth, x: f64, y: f64, anchor: Anchor) {
        let mut y = y;
        for (text, look, role) in &self.lines {
            let (font, size, space, line) = look.is();
            write(s, key, depth, p(x, y + line * 0.765), text, font, size, space, role.full(), anchor);
            y += line;
        }
        if self.cut {
            let name = self.lines.first().map(|l| l.0.clone()).unwrap_or_default();
            cut(s, key, &name);
        }
    }
    /// The size of a box around it, on the grid, with a middle that is on the grid as well.
    fn fit(&self, least: f64, high: f64) -> (f64, f64) {
        (grid((self.w + 24.0).max(least) / 2.0) * 2.0, grid((self.h + 20.0).max(high) / 2.0) * 2.0)
    }
    /// In a box: in its middle, or at the left.
    fn plate(&self, s: &mut Scene, key: &str, at: Rect, round: f64, skin: Skin, anchor: Anchor) {
        plate(s, key, at, round, skin);
        let x = if anchor == Anchor::Start { at.x + 12.0 } else { at.middle().x };
        self.draw(s, key, Depth::Front, x, at.middle().y - self.h / 2.0, anchor);
    }
}

/// A box to be placed.
struct Spot {
    w: f64,
    h: f64,
    group: Option<usize>,
    /// Arrows go to the slanted sides.
    diamond: bool,
}
impl Spot {
    fn new((w, h): (f64, f64), group: Option<usize>) -> Spot {
        Spot { w, h, group, diamond: false }
    }
}
struct Around<'a> {
    key: &'a str,
    name: &'a str,
    icon: Option<&'static Icon>,
    parent: Option<usize>,
    skin: Skin,
}
struct Laid {
    boxes: Vec<Rect>,
    areas: Vec<Rect>,
    ways: Vec<(Vec<P>, Option<Rect>)>,
}
const AREA_ICON: f64 = 20.0;
/// Places boxes and arrows, and draws the areas around them.
fn lay(s: &mut Scene, boxes: &[Spot], areas: &[Around], edges: Vec<Edge>, down: bool, origin: P) -> Laid {
    let plan = Plan {
        nodes: boxes.iter().map(|b| place::Node { w: b.w, h: b.h, group: b.group }).collect(),
        groups: areas.iter().map(|g| Group { parent: g.parent, label: label_width(g.name) + if g.icon.is_some() { AREA_ICON + 8.0 } else { 0.0 } }).collect(),
        edges,
        down,
    };
    let mut placed = place::place(&plan);
    if placed.simple {
        s.find("simple_layout", &[], format!("This is too large to be placed well, so the boxes are only in rows. Up to {} boxes and groups work, or make several diagrams.", place::MOST));
    }
    for r in placed.nodes.iter_mut().chain(&mut placed.groups).chain(placed.edges.iter_mut().filter_map(|e| e.1.as_mut())) {
        *r = r.moved(origin.x, origin.y);
    }
    for (e, edge) in placed.edges.iter_mut().zip(&plan.edges) {
        e.0.iter_mut().for_each(|q| *q = p(q.x + origin.x, q.y + origin.y));
        let last = e.0.len() - 1;
        for (end, i, j) in [(edge.from, 0, 1), (edge.to, last, last.saturating_sub(1))] {
            let End::Node(b) = end else { continue };
            if !boxes[b].diamond || last == 0 {
                continue;
            }
            // From the side of the box to the slanted side of the diamond.
            let (m, q) = (placed.nodes[b].middle(), e.0[i]);
            let (w, h) = (boxes[b].w / 2.0, boxes[b].h / 2.0);
            e.0[i] = if (q.y - e.0[j].y).abs() < 0.01 { p(m.x + (q.x - m.x).signum() * w * (1.0 - (q.y - m.y).abs() / h), q.y) } else { p(q.x, m.y + (q.y - m.y).signum() * h * (1.0 - (q.x - m.x).abs() / w)) };
        }
    }

    // The outer groups first, so the inner ones are on top.
    let depth = |mut g: usize| {
        let mut d = 0;
        while let Some(up) = plan.groups[g].parent {
            (g, d) = (up, d + 1);
        }
        d
    };
    let mut order: Vec<usize> = (0..areas.len()).collect();
    order.sort_by_key(|g| depth(*g));
    for i in order {
        let g = &areas[i];
        area(s, g.key, placed.groups[i], g.name, g.icon, g.skin);
    }
    Laid { boxes: placed.nodes, areas: placed.groups, ways: placed.edges }
}
/// An area with its name at the top left.
fn area(s: &mut Scene, key: &str, at: Rect, name: &str, icon: Option<&'static Icon>, skin: Skin) {
    s.name(key, name);
    s.add(key, Depth::Zone, Shape::Rect { at, round: 8.0, fill: Some(skin.fill), stroke: dashed(skin.line, 0.8, skin.dash) });
    let mut x = at.x + 16.0;
    if let Some(icon) = icon {
        put_icon(s, key, Depth::Zone, p(x + AREA_ICON / 2.0, at.y + HEAD / 2.0), AREA_ICON, icon, Role::Soft);
        x += AREA_ICON + 8.0;
    }
    let name = name.trim().to_uppercase();
    let room = at.right() - 12.0 - x;
    // The areas are made for their names, so this is only for a name that is much too long.
    let (lines, short) = if Font::Mono.width(&name, LABEL, 0.14) <= room { (vec![name], false) } else { wrap(&name, Font::Mono, LABEL, room * 0.8, 1) };
    write(s, key, Depth::Zone, p(x, at.y + HEAD / 2.0 + 3.0), &lines[0], Font::Mono, LABEL, 0.14, Role::Soft.full(), Anchor::Start);
    if short {
        cut(s, key, &lines[0]);
    }
}
/// The arrows between boxes with these keys, for [`lay`].
fn edges(arrows: &[Arrow], keys: &[&str]) -> Vec<Edge> {
    let end = |k: &str| End::Node(keys.iter().position(|x| *x == k).unwrap_or_default());
    arrows.iter().map(|a| Edge { from: end(&a.from), to: end(&a.to), label: a.label_size() }).collect()
}
/// Checks boxes with an area each, and the arrows between them.
fn check_graph(at: &str, keys: &[&str], areas: (&str, &[&str]), of: &[Option<&str>], arrows: &[Arrow]) -> Result<(), Wrong> {
    let mut seen = HashSet::new();
    let groups = keyed(areas.0, areas.1.iter().copied(), &mut seen)?;
    let ends = keyed(at, keys.iter().copied(), &mut seen)?;
    for (i, g) in of.iter().enumerate() {
        if let Some(g) = g.filter(|g| !groups.contains_key(g)) {
            return Err(unknown(format!("{at}[{i}]"), g, groups.keys().copied()));
        }
    }
    check_arrows(arrows, &mut seen, &ends)
}
/// Which of them has this key. Only after the check.
fn index<'a>(mut all: impl Iterator<Item = &'a str>, key: &str) -> usize {
    all.position(|k| k == key).unwrap_or_default()
}

/// Moves places apart until each has its size, but no farther than needed. In the order of what they want.
fn spread(want: &[f64], size: f64) -> Vec<f64> {
    let mut order: Vec<usize> = (0..want.len()).collect();
    order.sort_by(|a, b| want[*a].total_cmp(&want[*b]));
    // Those that touch become one block, which stays where its parts want to be on average.
    let mut blocks: Vec<(f64, usize)> = vec![];
    for (k, i) in order.iter().enumerate() {
        blocks.push((want[*i] - k as f64 * size, 1));
        while blocks.len() > 1 && blocks[blocks.len() - 1].0 < blocks[blocks.len() - 2].0 {
            let (b, a) = (blocks.pop().unwrap_or_default(), blocks.pop().unwrap_or_default());
            blocks.push(((a.0 * a.1 as f64 + b.0 * b.1 as f64) / (a.1 + b.1) as f64, a.1 + b.1));
        }
    }
    let mut out = vec![0.0; want.len()];
    let places = blocks.iter().flat_map(|(v, n)| std::iter::repeat_n(*v, *n));
    for ((k, i), v) in order.iter().enumerate().zip(places) {
        out[*i] = v + k as f64 * size;
    }
    out
}
/// What the colors of areas mean, in rows.
fn legend(s: &mut Scene, x: f64, y: f64, wide: f64, all: &[(&str, Color)]) {
    let (mut at, mut y) = (x, y);
    for (name, color) in all {
        let w = Look::Detail.width(name).min(300.0) + 44.0;
        if at > x && at + w > x + wide {
            (at, y) = (x, y + 20.0);
        }
        s.add("", Depth::Zone, Shape::Rect { at: Rect::new(at, y - 5.0, 14.0, 10.0), round: 2.0, fill: Some(*color), stroke: stroke(Role::Ink.at(0.25), 0.8) });
        put(s, "", Depth::Zone, p(at + 22.0, y), name, Look::Detail, Role::Muted.full(), Anchor::Start, 300.0);
        at += w;
    }
}
fn only_one_important(s: &mut Scene, keys: &[&str]) {
    if keys.len() > 1 {
        s.find("too_many_important", keys, "Only one can be the most important.".into());
    }
}

impl<'a> Card<'a> {
    fn plain(key: &'a str, name: &'a str, detail: &'a str, id: &Option<String>, skin: Skin, important: bool) -> Card<'a> {
        Card { key, name, detail, tag: "", fill: skin.fill, line: skin.line, dash: skin.dash, icon: icon(id), important }
    }
    fn size(&self) -> (f64, f64) {
        let l = self.lines();
        (l.w, l.h)
    }
}
/// Where the line from the middle of a box to a point leaves the box.
fn leave(at: Rect, to: P) -> P {
    let m = at.middle();
    let (dx, dy) = (to.x - m.x, to.y - m.y);
    let part = (at.w / 2.0 / dx.abs().max(0.001)).min(at.h / 2.0 / dy.abs().max(0.001)).min(1.0);
    p(m.x + dx * part, m.y + dy * part)
}
/// Boxes in columns, with arrows that find their way between them.
struct Columns {
    at: Vec<Rect>,
    /// Left side and width of each column.
    cols: Vec<(f64, f64)>,
    high: f64,
    ways: Vec<(Vec<P>, Option<Rect>)>,
}
fn in_columns(of: &[usize], sizes: &[(f64, f64)], count: usize, arrows: &[(usize, usize)], names: &[Option<(f64, f64)>], origin: P, least: f64) -> Columns {
    const ROW: f64 = 28.0;
    let own = |c: usize| (0..of.len()).filter(move |i| of[*i] == c);
    let wide: Vec<f64> = (0..count).map(|c| own(c).map(|i| sizes[i].0).fold(least, f64::max)).collect();
    let high = |c: usize| (own(c).map(|i| sizes[i].1 + ROW).sum::<f64>() - ROW).max(0.0);
    let all = (0..count).map(high).fold(0.0, f64::max);
    let mut cols = vec![];
    let mut x = origin.x;
    for c in 0..count {
        cols.push((x, wide[c]));
        // Room for the arrows that go through, and for the labels from here to the next column.
        let between = |a: usize, b: usize| of[a].min(of[b]) <= c && of[a].max(of[b]) > c;
        let through = arrows.iter().filter(|(a, b)| between(*a, *b)).count() as f64;
        let label = arrows.iter().zip(names).filter(|((a, b), _)| of[*a].abs_diff(of[*b]) == 1 && between(*a, *b)).filter_map(|(_, n)| n.map(|n| n.0 + 40.0)).fold(0.0, f64::max);
        x += wide[c] + grid((40.0 + 12.0 * through).clamp(56.0, 160.0).max(label));
    }
    let mut at = vec![Rect::default(); of.len()];
    for c in 0..count {
        let mut y = origin.y + (all - high(c)) / 2.0;
        for i in own(c) {
            at[i] = Rect::new(cols[c].0 + (cols[c].1 - sizes[i].0) / 2.0, y, sizes[i].0, sizes[i].1);
            y += sizes[i].1 + ROW;
        }
    }
    let ways = find_ways(&at, arrows, names);
    Columns { at, cols, high: all, ways }
}
/// Ways and labels of arrows between boxes that have their place.
fn find_ways(at: &[Rect], arrows: &[(usize, usize)], names: &[Option<(f64, f64)>]) -> Vec<(Vec<P>, Option<Rect>)> {
    let blocks: Vec<crate::route::Block> = at.iter().map(|r| crate::route::Block::rect(*r)).collect();
    let ways = crate::route::route(&blocks, arrows);
    let names = crate::route::labels(at, &ways, names);
    ways.into_iter().zip(names).collect()
}
fn ends(arrows: &[Arrow], keys: &[&str]) -> Vec<(usize, usize)> {
    arrows.iter().map(|a| (index(keys.iter().copied(), &a.from), index(keys.iter().copied(), &a.to))).collect()
}
fn sizes_of(arrows: &[Arrow]) -> Vec<Option<(f64, f64)>> {
    arrows.iter().map(Arrow::label_size).collect()
}
impl Arrow {
    fn simple(from: &str, to: &str, label: &str) -> Arrow {
        Arrow { key: None, from: from.into(), to: to.into(), label: label.into(), kind: ArrowKind::Normal, important: false }
    }
}


/// A point with a name beside it.
struct Dot<'a> {
    key: &'a str,
    name: &'a str,
    at: P,
    r: f64,
    important: bool,
}
/// Writes the name of each beside it, where it covers nothing. `taken` is what they must not cover.
fn name_dots(s: &mut Scene, dots: &[Dot], area: Rect, mut taken: Vec<Rect>) {
    let own: Vec<Rect> = dots.iter().map(|d| Rect::new(d.at.x, d.at.y, 0.0, 0.0).grow(d.r + 1.0)).collect();
    // The important ones choose first.
    let mut order: Vec<usize> = (0..dots.len()).filter(|i| !dots[*i].name.trim().is_empty()).collect();
    order.sort_by_key(|i| !dots[*i].important);
    for i in order {
        let Dot { key, name, at, r, important } = dots[i];
        let (font, color) = if important { (Font::Name, Role::Ink) } else { (Font::Body, Role::Muted) };
        let (lines, short) = wrap(name, font, TEXT, 170.0, 2);
        let w = lines.iter().map(|l| font.width(l, TEXT, 0.0)).fold(0.0, f64::max);
        let h = 16.0 * lines.len() as f64;
        let away = r + 6.0;
        // Right, left, below, above, and the same a little higher or lower.
        let mut spots = vec![];
        for off in [0.0, -12.0, 12.0] {
            spots.extend([(p(at.x + away, at.y - h / 2.0 + off), Anchor::Start), (p(at.x - away - w, at.y - h / 2.0 + off), Anchor::End)]);
        }
        spots.extend([(p(at.x - w / 2.0, at.y + away), Anchor::Middle), (p(at.x - w / 2.0, at.y - away - h), Anchor::Middle)]);
        let cost = |q: P| {
            let place = Rect::new(q.x, q.y, w, h);
            let hits = taken.iter().chain(own.iter().enumerate().filter(|d| d.0 != i).map(|d| d.1)).filter(|o| o.meets(&place)).count();
            hits * 10 + if area.holds(&place) { 0 } else { 5 }
        };
        let (q, anchor) = *spots.iter().min_by_key(|(q, _)| cost(*q)).expect("there are eight");
        if cost(q) >= 10 {
            s.find("name_covers", &[key], format!("There is no free place for the name \"{name}\". Use a shorter name, or leave it out."));
        }
        taken.push(Rect::new(q.x, q.y, w, h));
        let x = match anchor {
            Anchor::Start => q.x,
            Anchor::Middle => q.x + w / 2.0,
            Anchor::End => q.x + w,
        };
        for (k, l) in lines.iter().enumerate() {
            write(s, key, Depth::Front, p(x, q.y + 12.5 + 16.0 * k as f64), l, font, TEXT, 0.0, color.full(), anchor);
        }
        if short {
            cut(s, key, name);
        }
    }
}

