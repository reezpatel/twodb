use super::*;
use crate::scene::n;
use std::fmt::Write;


#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Exploded {
    /// From the bottom to the top.
    parts: Vec<Body>,
}
/// A body with rounded corners. 200 is a good width for a large one. The sizes are only compared with each other.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Body {
    key: String,
    name: String,
    #[serde(default)]
    detail: String,
    #[serde(default = "large")]
    width: f64,
    #[serde(default = "large")]
    depth: f64,
    #[serde(default = "flat")]
    height: f64,
    /// Of the corners. Half of the width makes a cylinder.
    #[serde(default = "twelve")]
    round: f64,
    /// Moves it from the middle to the right.
    #[serde(default)]
    x: f64,
    /// Moves it from the middle to the front.
    #[serde(default)]
    y: f64,
    /// Is beside the part before it, not above.
    #[serde(default)]
    beside: bool,
    /// Flat things on its top: a screen, chips, buttons.
    #[serde(default)]
    top: Vec<Inset>,
    #[serde(default)]
    important: bool,
}
/// From the middle of the part.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Inset {
    #[serde(default)]
    x: f64,
    #[serde(default)]
    y: f64,
    width: f64,
    depth: f64,
    #[serde(default)]
    round: f64,
}
fn large() -> f64 {
    200.0
}
fn flat() -> f64 {
    16.0
}
fn twelve() -> f64 {
    12.0
}

/// The four corner circles of a footprint. x goes right and down, y left and down.
#[derive(Clone, Copy)]
struct Foot {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    r: f64,
}
impl Foot {
    fn new(x: f64, y: f64, w: f64, d: f64, r: f64) -> Foot {
        Foot { x0: x - w / 2.0, y0: y - d / 2.0, x1: x + w / 2.0, y1: y + d / 2.0, r: r.clamp(0.0, w.min(d) / 2.0) }
    }
    /// Left, top, right and front as they look on the paper: the middles of the corner circles at this height.
    fn corners(&self, z: f64) -> [P; 4] {
        let iso = |x: f64, y: f64| p(x - y, (x + y) / 2.0 - z);
        let r = self.r;
        [iso(self.x0 + r, self.y1 - r), iso(self.x0 + r, self.y0 + r), iso(self.x1 - r, self.y0 + r), iso(self.x1 - r, self.y1 - r)]
    }
    /// A circle on the ground looks like this ellipse.
    fn oval(&self) -> (f64, f64) {
        (self.r * 2_f64.sqrt(), self.r / 2_f64.sqrt())
    }
    fn far_left(&self, z: f64) -> P {
        let c = self.corners(z)[0];
        p(c.x - self.oval().0, c.y)
    }
    fn far_right(&self, z: f64) -> P {
        let c = self.corners(z)[2];
        p(c.x + self.oval().0, c.y)
    }
    fn front(&self, z: f64) -> P {
        let c = self.corners(z)[3];
        p(c.x, c.y + self.oval().1)
    }
    /// Where the straight edges begin and end, on both sides of each corner.
    fn joins(&self, z: f64) -> [(P, P); 4] {
        let [l, t, r, f] = self.corners(z);
        let (a, b) = (self.r / 2_f64.sqrt(), self.r / 2_f64.sqrt() / 2.0);
        [(p(l.x - a, l.y + b), p(l.x - a, l.y - b)), (p(t.x - a, t.y - b), p(t.x + a, t.y - b)), (p(r.x + a, r.y - b), p(r.x + a, r.y + b)), (p(f.x + a, f.y + b), p(f.x - a, f.y + b))]
    }
}
struct Pen(String);
impl Pen {
    fn at(q: P) -> Pen {
        Pen(format!("M {} {}", n(q.x), n(q.y)))
    }
    fn line(mut self, q: P) -> Pen {
        let _ = write!(self.0, " L {} {}", n(q.x), n(q.y));
        self
    }
    fn arc(mut self, f: &Foot, forward: bool, q: P) -> Pen {
        let (rx, ry) = f.oval();
        if f.r > 0.0 {
            let _ = write!(self.0, " A {} {} 0 0 {} {} {}", n(rx), n(ry), u8::from(forward), n(q.x), n(q.y));
        }
        self
    }
    fn close(mut self) -> String {
        self.0.push_str(" Z");
        self.0
    }
}
/// The outline of a footprint at one height.
fn outline(f: &Foot, z: f64) -> String {
    let [l, t, r, o] = f.joins(z);
    Pen::at(l.0).arc(f, true, l.1).line(t.0).arc(f, true, t.1).line(r.0).arc(f, true, r.1).line(o.0).arc(f, true, o.1).close()
}

impl Kind for Exploded {
    const ABOUT: &'static str = "One object or system as solid parts, pulled apart from bottom to top: what is inside, how it is put together.";
    const RULES: &'static [&'static str] = &[
        "2 to 5 parts, from the bottom to the top.",
        "Only for things with parts one can imagine as bodies. For mere levels use a layer stack.",
        "Parts beside each other share a level.",
        "One part can be important.",
    ];

    fn check(&self) -> Result<(), Wrong> {
        many("parts", &self.parts, 1, 20)?;
        keyed("parts", self.parts.iter().map(|x| &*x.key), &mut HashSet::new())?;
        for (i, b) in self.parts.iter().enumerate() {
            let at = |f: &str| format!("parts[{i}].{f}");
            short(&at("name"), &b.name, 60)?;
            short(&at("detail"), &b.detail, 100)?;
            for (f, v, least, most) in [("width", b.width, 8.0, 400.0), ("depth", b.depth, 8.0, 400.0), ("height", b.height, 2.0, 200.0), ("round", b.round, 0.0, 200.0), ("x", b.x, -200.0, 200.0), ("y", b.y, -200.0, 200.0)] {
                if !(least..=most).contains(&v) {
                    return Err(wrong(at(f), format!("This must be from {least} to {most}.")));
                }
            }
            many(&at("top"), &b.top, 0, 100)?;
            for (j, t) in b.top.iter().enumerate() {
                let fits = t.width >= 2.0 && t.depth >= 2.0 && t.round >= 0.0 && t.x.abs() + t.width / 2.0 <= b.width / 2.0 && t.y.abs() + t.depth / 2.0 <= b.depth / 2.0;
                if !fits {
                    return Err(wrong(at(&format!("top[{j}]")), "This is not inside the top of its part."));
                }
            }
        }
        if self.parts[0].beside {
            return Err(wrong("parts[0].beside", "The first part has nothing to be beside of."));
        }
        Ok(())
    }

    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let feet: Vec<Foot> = self.parts.iter().map(|b| Foot::new(b.x, b.y, b.width, b.depth, b.round)).collect();
        let mut level = vec![0_usize; self.parts.len()];
        for i in 1..level.len() {
            level[i] = level[i - 1] + usize::from(!self.parts[i].beside);
        }
        // The same gap everywhere, so large that the part below can be seen.
        let largest = self.parts.iter().map(|b| (b.width + b.depth) / 2.0).fold(0.0, f64::max);
        let thickest = self.parts.iter().map(|b| b.height).fold(0.0, f64::max);
        let beside = (0..level.len()).map(|i| level.iter().filter(|l| **l == level[i]).count()).max().unwrap_or(1);
        // Labels of parts on one level are below each other and need room.
        let gap = grid((largest * 0.5).max(3.0 * thickest).max(46.0 * beside as f64));
        let mut z = vec![0.0];
        for l in 0..level[level.len() - 1] {
            let high = (0..level.len()).filter(|i| level[*i] == l).map(|i| self.parts[i].height).fold(0.0, f64::max);
            z.push(z[l] + high + gap);
        }

        // Lines that show how it fits together, from the lowest part to the highest one.
        if level[level.len() - 1] > 0 {
            let (low, top) = (&feet[0], z[level[level.len() - 1]]);
            for (a, b) in [(low.far_left(self.parts[0].height), low.far_left(top)), (low.far_right(self.parts[0].height), low.far_right(top))] {
                s.line("", Depth::Back, a, b, dashed(Role::Ink.at(0.3), 0.8, "4,3"));
            }
        }
        // From the bottom up, and on one level from the back to the front.
        let mut order: Vec<usize> = (0..self.parts.len()).collect();
        order.sort_by(|a, b| level[*a].cmp(&level[*b]).then((self.parts[*a].x + self.parts[*a].y).total_cmp(&(self.parts[*b].x + self.parts[*b].y))));
        for i in &order {
            solid(&mut s, &self.parts[*i], &feet[*i], z[level[*i]]);
        }

        // One column of names at the right. From the top down, so none can meet another.
        let edge = |i: usize| feet[i].far_right(z[level[i]] + self.parts[i].height / 2.0);
        let column = (0..self.parts.len()).map(|i| edge(i).x).fold(f64::MIN, f64::max) + 64.0;
        let mut down: Vec<usize> = (0..self.parts.len()).collect();
        down.sort_by(|a, b| edge(*a).y.total_cmp(&edge(*b).y));
        let mut last = f64::MIN;
        for i in down {
            let b = &self.parts[i];
            let dot = edge(i);
            let y = dot.y.max(last + 46.0);
            last = y;
            let role = if b.important { Role::Accent } else { Role::Ink };
            s.name(&b.key, &b.name);
            s.add(&b.key, Depth::Front, Shape::Circle { at: dot, r: 2.0, fill: Some(role.full()), stroke: None });
            let line = stroke(role.at(if b.important { 0.6 } else { 0.4 }), 0.8);
            if y == dot.y {
                s.line(&b.key, Depth::Front, p(dot.x + 6.0, y), p(column - 12.0, y), line);
            } else {
                let x = column - 28.0;
                s.line(&b.key, Depth::Front, p(dot.x + 6.0, dot.y), p(x, dot.y), line);
                s.line(&b.key, Depth::Front, p(x, dot.y), p(x, y), line);
                s.line(&b.key, Depth::Front, p(x, y), p(column - 12.0, y), line);
            }
            let y = if b.detail.trim().is_empty() { y + 6.0 } else { y - 1.0 };
            write(&mut s, &b.key, Depth::Front, p(column, y), b.name.trim(), Font::Name, LARGE, 0.0, Role::Ink.full(), Anchor::Start);
            write(&mut s, &b.key, Depth::Front, p(column, y + 17.0), b.detail.trim(), Font::Mono, 12.0, 0.08, if b.important { Role::Accent } else { Role::Muted }.full(), Anchor::Start);
        }

        for i in 0..self.parts.len() {
            for j in 0..i {
                let (a, b) = (&feet[i], &feet[j]);
                if level[i] == level[j] && a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1 {
                    let (a, b) = (&self.parts[i], &self.parts[j]);
                    s.find("parts_meet", &[&b.key, &a.key], format!("\"{}\" and \"{}\" are inside each other. Move one with x or y.", b.name, a.name));
                }
            }
        }
        let important: Vec<&str> = self.parts.iter().filter(|b| b.important).map(|b| &*b.key).collect();
        if important.len() > 1 {
            s.find("too_many_important", &important, "Only one part can be the most important.".into());
        }
        too_much(&mut s, "parts", self.parts.len(), 6);
        s
    }
}

fn solid(s: &mut Scene, b: &Body, f: &Foot, z: f64) {
    let up = z + b.height;
    let [l, t, r, _] = f.joins(up);
    let [l0, _, r0, o0] = f.joins(z);
    let [_, _, _, o] = f.joins(up);
    let (left, right, front) = (f.far_left(up), f.far_right(up), f.front(up));
    let (left0, right0, front0) = (f.far_left(z), f.far_right(z), f.front(z));
    let all = Rect::around([left, right, front, front0, left0, right0, p(f.corners(up)[1].x, f.corners(up)[1].y - f.oval().1)]);
    let body = Pen::at(left).arc(f, true, l.1).line(t.0).arc(f, true, t.1).line(r.0).arc(f, true, right).line(right0).arc(f, true, r0.1).line(o0.0).arc(f, true, o0.1).line(l0.0).arc(f, true, left0).close();
    let left_side = Pen::at(left).arc(f, false, l.0).line(o.1).arc(f, false, front).line(front0).arc(f, true, o0.1).line(l0.0).arc(f, true, left0).close();
    let right_side = Pen::at(front).arc(f, false, o.0).line(r.1).arc(f, false, right).line(right0).arc(f, true, r0.1).line(o0.0).arc(f, true, front0).close();
    let rim = Pen::at(left).arc(f, false, l.0).line(o.1).arc(f, false, o.0).line(r.1).arc(f, false, right).0;

    let k = &b.key;
    let mut add = |what, d: String, fill: Option<Color>, line| s.add_as(k, Depth::Box, what, Shape::Path { d, at: all, fill, stroke: line });
    let role = if b.important { Role::Accent } else { Role::Ink };
    let shade = if b.important { [0.1, 0.2, 0.32] } else { [0.0, 0.07, 0.15] };
    // The dark sides are darker in every theme, or the body would look turned inside out.
    let side = if b.important { Role::Accent } else { Role::Shade };
    add(What::Other, body.clone(), Some(Role::Raised.full()), None);
    if shade[0] > 0.0 {
        add(What::Other, outline(f, up), Some(role.at(shade[0])), None);
    }
    add(What::Other, left_side, Some(side.at(shade[1])), None);
    add(What::Other, right_side, Some(side.at(shade[2])), None);
    for i in &b.top {
        let inset = Foot::new(b.x + i.x, b.y + i.y, i.width, i.depth, i.round);
        add(What::Other, outline(&inset, up), Some(role.at(0.06)), stroke(role.at(0.55), 0.8));
    }
    add(What::Other, rim, None, stroke(role.at(if b.important { 0.7 } else { 0.55 }), 0.8));
    add(What::Other, body, None, stroke(role.full(), 1.2));
}
