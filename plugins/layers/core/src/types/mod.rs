//! One file for each type.
use crate::{
    Wrong,
    icons::{self, Icon},
    scene::{Anchor, Depth, Head, P, Rect, Scene, Shape, What, Wire, dashed, p, stroke},
    text::{Font, wrap},
    theme::{Color, Role},
};
use schemars::{JsonSchema, schema_for};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

mod architecture;
mod bar;
mod exploded;
mod quadrant;
mod sequence;
mod swimlane;

/// What a type needs. The data are a Rust type: it checks what comes in, and the guide for agents is made from it.
trait Kind: DeserializeOwned + JsonSchema {
    /// Rules that the Rust type cannot express.
    fn check(&self) -> Result<(), Wrong>;
    /// Only after `check`.
    fn draw(&self) -> Scene;
}
pub struct Type {
    pub id: &'static str,
    pub name: &'static str,
    /// When to use it.
    pub about: &'static str,
    pub rules: &'static [&'static str],
    pub example: &'static str,
    pub(crate) draw: fn(&Value) -> Result<Scene, Wrong>,
    pub schema: fn() -> Value,
}
impl Type {
    pub fn find(id: &str) -> Option<&'static Type> {
        TYPES.iter().find(|t| t.id == id)
    }
}
fn read<K: Kind>(data: &Value) -> Result<Scene, Wrong> {
    let k: K = serde_path_to_error::deserialize(data).map_err(|e| {
        let at = e.path().to_string();
        Wrong { at: if at == "." { String::new() } else { at }, why: e.into_inner().to_string() }
    })?;
    k.check()?;
    Ok(k.draw())
}
fn schema<K: Kind>() -> Value {
    schema_for!(K).to_value()
}
macro_rules! types {
    ($($id:literal, $name:literal, $file:ident :: $data:ident, $example:literal;)*) => {
        pub static TYPES: &[Type] = &[$(Type {
            id: $id, name: $name, about: $file::ABOUT, rules: $file::RULES, example: include_str!(concat!("../../examples/", $example)),
            draw: read::<$file::$data>, schema: schema::<$file::$data>,
        }),*];
    };
}
types! {
    "architecture", "Architecture", architecture::Architecture, "architecture.json";
    "swimlane", "Swimlane", swimlane::Swimlane, "swimlane.json";
    "sequence", "Sequence", sequence::Sequence, "sequence.json";
    "quadrant", "Quadrant", quadrant::Quadrant, "quadrant.json";
    "bar", "Bar chart", bar::Bar, "bar.json";
    "exploded", "Exploded view", exploded::Exploded, "exploded.json";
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
