//! A drawing: simple shapes in roles instead of colors, each with the part it belongs to.
use crate::{
    Finding,
    icons::Icon,
    text::Font,
    theme::{Color, ROLES, Role, Theme},
};
use std::fmt::Write;

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct P {
    pub x: f64,
    pub y: f64,
}
pub const fn p(x: f64, y: f64) -> P {
    P { x, y }
}
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}
impl Rect {
    pub const fn new(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }
    pub fn around(points: impl IntoIterator<Item = P>) -> Rect {
        let far = f64::INFINITY;
        let (a, b) = points.into_iter().fold((p(far, far), p(-far, -far)), |(a, b), q| (p(a.x.min(q.x), a.y.min(q.y)), p(b.x.max(q.x), b.y.max(q.y))));
        Rect::new(a.x, a.y, b.x - a.x, b.y - a.y)
    }
    pub fn right(&self) -> f64 {
        self.x + self.w
    }
    pub fn bottom(&self) -> f64 {
        self.y + self.h
    }
    pub fn middle(&self) -> P {
        p(self.x + self.w / 2.0, self.y + self.h / 2.0)
    }
    pub fn grow(&self, by: f64) -> Rect {
        Rect::new(self.x - by, self.y - by, self.w + 2.0 * by, self.h + 2.0 * by)
    }
    pub fn moved(&self, x: f64, y: f64) -> Rect {
        Rect::new(self.x + x, self.y + y, self.w, self.h)
    }
    pub fn join(&self, o: &Rect) -> Rect {
        Rect::around([p(self.x, self.y), p(self.right(), self.bottom()), p(o.x, o.y), p(o.right(), o.bottom())])
    }
    pub fn meets(&self, o: &Rect) -> bool {
        self.x < o.right() && o.x < self.right() && self.y < o.bottom() && o.y < self.bottom()
    }
    pub fn holds(&self, o: &Rect) -> bool {
        self.x <= o.x && self.y <= o.y && self.right() >= o.right() && self.bottom() >= o.bottom()
    }
}

/// What is painted first, from the back to the front. So a line never covers a text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Depth {
    Back,
    Zone,
    Wire,
    Label,
    Box,
    Front,
}
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stroke {
    pub color: Color,
    pub width: f64,
    pub dash: &'static str,
}
pub fn stroke(color: Color, width: f64) -> Option<Stroke> {
    Some(Stroke { color, width, dash: "" })
}
pub fn dashed(color: Color, width: f64, dash: &'static str) -> Option<Stroke> {
    Some(Stroke { color, width, dash })
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Head {
    None,
    Full,
    Open,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Anchor {
    Start,
    Middle,
    End,
}
/// An arrow. Corners are rounded, and it jumps over another one at each hop.
#[derive(Debug, Clone, PartialEq)]
pub struct Wire {
    pub points: Vec<P>,
    pub stroke: Stroke,
    pub head: Head,
    pub hops: Vec<P>,
    /// The parts at its ends.
    pub from: String,
    pub to: String,
}
#[derive(Debug, Clone, PartialEq)]
pub enum Shape {
    Rect { at: Rect, round: f64, fill: Option<Color>, stroke: Option<Stroke> },
    /// `d` as in SVG, with numbers of our own only.
    Path { d: String, at: Rect, fill: Option<Color>, stroke: Option<Stroke> },
    Circle { at: P, r: f64, fill: Option<Color>, stroke: Option<Stroke> },
    Text { at: P, text: String, font: Font, size: f64, spacing: f64, color: Color, anchor: Anchor, upright: bool },
    Wire(Wire),
    /// The color is for icons without colors of their own.
    Icon { at: Rect, icon: &'static Icon, color: Color },
}
/// What a shape is for the [findings](crate::findings).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum What {
    Other,
    /// A box that nothing may cover.
    Box,
    /// The paper behind a label.
    Label,
}
#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    /// The key of the part. Empty for what belongs to none.
    pub part: String,
    pub depth: Depth,
    pub what: What,
    pub shape: Shape,
}

#[derive(Debug, Clone, Default)]
pub struct Scene {
    pub items: Vec<Item>,
    pub findings: Vec<Finding>,
    /// Calls it by its name in a finding.
    pub names: Vec<(String, String)>,
}
impl Scene {
    pub fn add(&mut self, part: &str, depth: Depth, shape: Shape) {
        self.items.push(Item { part: part.into(), depth, what: What::Other, shape });
    }
    pub fn add_as(&mut self, part: &str, depth: Depth, what: What, shape: Shape) {
        self.items.push(Item { part: part.into(), depth, what, shape });
    }
    pub fn line(&mut self, part: &str, depth: Depth, a: P, b: P, s: Option<Stroke>) {
        let d = format!("M {} {} L {} {}", n(a.x), n(a.y), n(b.x), n(b.y));
        self.add(part, depth, Shape::Path { d, at: Rect::around([a, b]), fill: None, stroke: s });
    }
    pub fn name(&mut self, key: &str, name: &str) {
        self.names.push((key.into(), name.into()));
    }
    pub fn called<'a>(&'a self, key: &'a str) -> &'a str {
        self.names.iter().find(|n| n.0 == key).map_or(key, |n| if n.1.is_empty() { key } else { &n.1 })
    }
    /// Tells the agent that something does not look good.
    pub fn find(&mut self, code: &'static str, parts: &[&str], text: String) {
        self.findings.push(Finding { code, parts: parts.iter().map(|p| p.to_string()).collect(), text });
    }
    pub fn bounds(&self) -> Rect {
        let all: Vec<_> = self.items.iter().map(|i| i.shape.bounds()).collect();
        all.iter().skip(1).fold(all.first().copied().unwrap_or_default(), |a, b| a.join(b))
    }
}
impl Shape {
    pub fn bounds(&self) -> Rect {
        match self {
            Shape::Rect { at, .. } | Shape::Path { at, .. } | Shape::Icon { at, .. } => *at,
            Shape::Circle { at, r, .. } => Rect::new(at.x, at.y, 0.0, 0.0).grow(*r),
            Shape::Wire(w) => Rect::around(w.points.iter().copied()),
            Shape::Text { at, text, font, size, spacing, anchor, upright, .. } => {
                let w = font.width(text, *size, *spacing);
                let before = match anchor {
                    Anchor::Start => 0.0,
                    Anchor::Middle => w / 2.0,
                    Anchor::End => w,
                };
                if *upright {
                    Rect::new(at.x - size * 0.75, at.y - (w - before), *size, w)
                } else {
                    Rect::new(at.x - before, at.y - size * 0.75, w, *size)
                }
            }
        }
    }
}

/// A number for SVG, with at most two decimals.
pub fn n(v: f64) -> String {
    let v = (v * 100.0).round() / 100.0;
    if v == 0.0 { "0".into() } else { v.to_string() }
}
/// Everything a user or agent wrote goes through this.
pub fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            '\t' | '\n' | '\r' => out.push(' '),
            // XML does not allow them, not even written in another way.
            c if c.is_control() || matches!(c, '\u{fffe}' | '\u{ffff}') => {}
            c => out.push(c),
        }
    }
    out
}

const ROUND: f64 = 8.0;
const HOP: f64 = 6.0;

fn toward(a: P, b: P, by: f64) -> P {
    let long = (b.x - a.x).hypot(b.y - a.y);
    if long == 0.0 { a } else { p(a.x + (b.x - a.x) * by / long, a.y + (b.y - a.y) * by / long) }
}
impl Wire {
    fn path(&self) -> String {
        let q = &self.points;
        let mut d = format!("M {} {}", n(q[0].x), n(q[0].y));
        let mut now = q[0];
        for i in 1..q.len() {
            let long = |a: P, b: P| (b.x - a.x).hypot(b.y - a.y);
            let round = q.get(i + 1).map_or(0.0, |next| ROUND.min(long(q[i - 1], q[i]) / 2.0).min(long(q[i], *next) / 2.0));
            let end = toward(q[i], q[i - 1], round);
            let mut hops: Vec<P> = self.hops.iter().copied().filter(|h| on(*h, now, end)).collect();
            hops.sort_by(|a, b| long(now, *a).total_cmp(&long(now, *b)));
            for h in hops {
                let (a, b) = (toward(h, now, HOP), toward(h, end, HOP));
                // Upwards, or to the right.
                let turn = if a.y == b.y { b.x > a.x } else { b.y > a.y };
                let _ = write!(d, " L {} {} A {HOP} {HOP} 0 0 {} {} {}", n(a.x), n(a.y), u8::from(turn), n(b.x), n(b.y));
            }
            let _ = write!(d, " L {} {}", n(end.x), n(end.y));
            now = end;
            if round > 0.0 {
                let after = toward(q[i], q[i + 1], round);
                let _ = write!(d, " Q {} {} {} {}", n(q[i].x), n(q[i].y), n(after.x), n(after.y));
                now = after;
            }
        }
        d
    }
}
/// Whether a hop fits at this point of a straight line.
fn on(h: P, a: P, b: P) -> bool {
    let inside = |v: f64, a: f64, b: f64| v - HOP >= a.min(b) && v + HOP <= a.max(b);
    if (a.y - b.y).abs() < 0.01 { (h.y - a.y).abs() < 0.01 && inside(h.x, a.x, b.x) } else { (h.x - a.x).abs() < 0.01 && inside(h.y, a.y, b.y) }
}

/// How the colors are written.
#[derive(Clone, Copy)]
pub enum Paint<'a> {
    /// As `var(--layers-ink)`, so the page gives the theme.
    Roles,
    Theme(&'a Theme),
}
impl Paint<'_> {
    fn write(&self, out: &mut String, name: &str, c: Option<Color>) {
        let Some(Color(role, opacity)) = c else { return out.push_str(&format!(" {name}=\"none\"")) };
        let _ = match self {
            Paint::Roles => write!(out, " {name}=\"var(--layers-{})\"", role.name()),
            Paint::Theme(t) => write!(out, " {name}=\"{}\"", t.color(role)),
        };
        if opacity < 1.0 {
            let _ = write!(out, " {name}-opacity=\"{}\"", n(opacity));
        }
    }
    fn stroke(&self, out: &mut String, s: &Option<Stroke>) {
        if let Some(s) = s {
            self.write(out, "stroke", Some(s.color));
            let _ = write!(out, " stroke-width=\"{}\"", n(s.width));
            if !s.dash.is_empty() {
                let _ = write!(out, " stroke-dasharray=\"{}\"", s.dash);
            }
        }
    }
}

/// `prefix` keeps the ids of several drawings on one page apart. `view` is what can be seen.
pub fn svg(scene: &Scene, view: Rect, title: &str, about: &str, prefix: &str, paint: Paint) -> String {
    let prefix: String = prefix.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    let mut o = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"{} {} {} {}\" width=\"{2}\" height=\"{3}\" role=\"img\" \
         aria-labelledby=\"{prefix}-title {prefix}-about\"><title id=\"{prefix}-title\">{}</title><desc id=\"{prefix}-about\">{}</desc><defs>",
        n(view.x),
        n(view.y),
        n(view.w),
        n(view.h),
        escape(title),
        escape(about)
    );
    let mut heads: Vec<(Role, Head)> = vec![];
    for i in &scene.items {
        if let Shape::Wire(w) = &i.shape
            && w.head != Head::None
            && !heads.contains(&(w.stroke.color.0, w.head))
        {
            heads.push((w.stroke.color.0, w.head));
        }
    }
    let id = |role: Role, head: Head| format!("{prefix}-{}-{}", if head == Head::Open { "open" } else { "arrow" }, role.name());
    for (role, head) in &heads {
        let _ = write!(o, "<marker id=\"{}\" markerWidth=\"8\" markerHeight=\"6\" refX=\"7\" refY=\"3\" orient=\"auto\" markerUnits=\"userSpaceOnUse\">", id(*role, *head));
        if *head == Head::Open {
            o.push_str("<path d=\"M 0 0 L 8 3 L 0 6\"");
            paint.write(&mut o, "fill", None);
            paint.stroke(&mut o, &stroke(role.full(), 1.2));
        } else {
            o.push_str("<path d=\"M 0 0 L 8 3 L 0 6 Z\"");
            paint.write(&mut o, "fill", Some(role.full()));
        }
        o.push_str("/></marker>");
    }
    // Each icon once, however often it is used.
    let mut icons: Vec<&Icon> = vec![];
    for i in &scene.items {
        if let Shape::Icon { icon, .. } = &i.shape
            && !icons.contains(icon)
        {
            let own = format!("{prefix}-icon{}", icons.len());
            let _ = write!(o, "<symbol id=\"{own}\" viewBox=\"{}\">{}</symbol>", icon.view, icon.body.replace('~', &format!("{own}-")));
            icons.push(icon);
        }
    }
    o.push_str("</defs>");
    let _ = write!(o, "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"", n(view.x), n(view.y), n(view.w), n(view.h));
    paint.write(&mut o, "fill", Some(Role::Paper.full()));
    o.push_str("/>");

    let mut items: Vec<&Item> = scene.items.iter().collect();
    items.sort_by_key(|i| i.depth);
    let mut open = "";
    for i in items {
        if i.part != open {
            if !open.is_empty() {
                o.push_str("</g>");
            }
            if !i.part.is_empty() {
                let _ = write!(o, "<g data-part=\"{}\">", escape(&i.part));
            }
            open = &i.part;
        }
        match &i.shape {
            Shape::Rect { at, round, fill, stroke } => {
                let _ = write!(o, "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"", n(at.x), n(at.y), n(at.w), n(at.h));
                if *round > 0.0 {
                    let _ = write!(o, " rx=\"{}\"", n(*round));
                }
                paint.write(&mut o, "fill", *fill);
                paint.stroke(&mut o, stroke);
            }
            Shape::Path { d, fill, stroke, .. } => {
                let _ = write!(o, "<path d=\"{d}\"");
                paint.write(&mut o, "fill", *fill);
                paint.stroke(&mut o, stroke);
                o.push_str(" stroke-linejoin=\"round\"");
            }
            Shape::Circle { at, r, fill, stroke } => {
                let _ = write!(o, "<circle cx=\"{}\" cy=\"{}\" r=\"{}\"", n(at.x), n(at.y), n(*r));
                paint.write(&mut o, "fill", *fill);
                paint.stroke(&mut o, stroke);
            }
            Shape::Wire(w) => {
                let _ = write!(o, "<path d=\"{}\"", w.path());
                paint.write(&mut o, "fill", None);
                paint.stroke(&mut o, &Some(w.stroke));
                if w.head != Head::None {
                    let _ = write!(o, " marker-end=\"url(#{})\"", id(w.stroke.color.0, w.head));
                }
            }
            Shape::Icon { at, icon, color } => {
                let which = icons.iter().position(|i| i == icon).unwrap_or_default();
                let _ = write!(o, "<use href=\"#{prefix}-icon{which}\" x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"", n(at.x), n(at.y), n(at.w), n(at.h));
                if icon.body.contains("currentColor") {
                    paint.write(&mut o, "color", Some(*color));
                }
            }
            Shape::Text { at, text, font, size, spacing, color, anchor, upright } => {
                let _ = write!(o, "<text x=\"{}\" y=\"{}\" font-family=\"{}\" font-size=\"{}\"", n(at.x), n(at.y), font.family(), n(*size));
                paint.write(&mut o, "fill", Some(*color));
                if font.bold() {
                    o.push_str(" font-weight=\"600\"");
                }
                if font.italic() {
                    o.push_str(" font-style=\"italic\"");
                }
                if *spacing > 0.0 {
                    let _ = write!(o, " letter-spacing=\"{}\"", n(spacing * size));
                }
                match anchor {
                    Anchor::Start => {}
                    Anchor::Middle => o.push_str(" text-anchor=\"middle\""),
                    Anchor::End => o.push_str(" text-anchor=\"end\""),
                }
                if *upright {
                    let _ = write!(o, " transform=\"rotate(-90 {} {})\"", n(at.x), n(at.y));
                }
                let _ = write!(o, ">{}</text>", escape(text));
                continue;
            }
        }
        o.push_str("/>");
    }
    if !open.is_empty() {
        o.push_str("</g>");
    }
    o.push_str("</svg>");
    o
}

/// The rules for a page that shows drawings with [`Paint::Roles`].
pub fn theme_css(theme: &Theme) -> String {
    ROLES.iter().map(|(role, name)| format!("--layers-{name}:{};", theme.color(*role))).collect()
}
