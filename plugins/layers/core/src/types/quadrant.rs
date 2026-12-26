use super::*;

pub const ABOUT: &str = "Things placed by two values, e.g. use and effort, to decide what comes first.";
pub const RULES: &[&str] = &[
    "x and y go from 0 to 1. Do not put anything on 0.5 exactly, or it belongs to no field.",
    "Names of the fields are short: \"Do first\", \"Avoid\".",
    "One thing can be important: what you would do next.",
];
const W: f64 = 760.0;
const H: f64 = 440.0;
const TEXT: f64 = 11.0;

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Quadrant {
    /// From left to right.
    x: Axis,
    /// From bottom to top.
    y: Axis,
    #[serde(default)]
    fields: Fields,
    items: Vec<Thing>,
}
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Axis {
    /// One or two words, e.g. "Low effort".
    low: String,
    high: String,
}
#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
struct Fields {
    top_left: String,
    top_right: String,
    bottom_left: String,
    bottom_right: String,
    /// Which of them matters most.
    important: Option<Corner>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
enum Corner {
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
}
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Thing {
    key: String,
    name: String,
    /// 0 to 1.
    x: f64,
    /// 0 to 1.
    y: f64,
    #[serde(default)]
    important: bool,
}

impl Kind for Quadrant {
    fn check(&self) -> Result<(), Wrong> {
        many("items", &self.items, 1, 60)?;
        keyed("items", self.items.iter().map(|i| &*i.key), &mut HashSet::new())?;
        for (at, t) in [("x.low", &self.x.low), ("x.high", &self.x.high), ("y.low", &self.y.low), ("y.high", &self.y.high)] {
            short(at, t, 40)?;
        }
        let f = &self.fields;
        for (at, t) in [("top_left", &f.top_left), ("top_right", &f.top_right), ("bottom_left", &f.bottom_left), ("bottom_right", &f.bottom_right)] {
            short(&format!("fields.{at}"), t, 40)?;
        }
        for (i, t) in self.items.iter().enumerate() {
            short(&format!("items[{i}].name"), &t.name, 100)?;
            for (axis, v) in [("x", t.x), ("y", t.y)] {
                if !(0.0..=1.0).contains(&v) {
                    return Err(wrong(format!("items[{i}].{axis}"), "This must be from 0 to 1."));
                }
            }
        }
        Ok(())
    }

    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let m = p(W / 2.0, H / 2.0);
        let f = &self.fields;
        let corners = [
            (Corner::TopLeft, &f.top_left, p(0.0, 0.0)),
            (Corner::TopRight, &f.top_right, p(m.x, 0.0)),
            (Corner::BottomLeft, &f.bottom_left, p(0.0, m.y)),
            (Corner::BottomRight, &f.bottom_right, m),
        ];
        // What the names of the things must not cover.
        let mut taken = vec![Rect::new(m.x - 2.0, 0.0, 4.0, H), Rect::new(0.0, m.y - 2.0, W, 4.0)];
        for (c, name, at) in corners {
            let special = f.important == Some(c);
            if special {
                s.add("", Depth::Back, Shape::Rect { at: Rect::new(at.x, at.y, m.x, m.y), round: 0.0, fill: Some(Role::Accent.at(0.04)), stroke: None });
            }
            let (left, up) = (at.x == 0.0, at.y == 0.0);
            let place = p(if left { 20.0 } else { W - 20.0 }, if up { 24.0 } else { H - 16.0 });
            let (font, role) = if special { (Font::MonoBold, Role::Accent) } else { (Font::Mono, Role::Muted) };
            let t = Shape::Text { at: place, text: name.trim().to_uppercase(), font, size: 9.0, spacing: 0.18, color: role.full(), anchor: if left { Anchor::Start } else { Anchor::End }, upright: false };
            if !name.trim().is_empty() {
                taken.push(t.bounds().grow(2.0));
                s.add("", Depth::Zone, t);
            }
        }
        let line = stroke(Role::Ink.at(0.45), 1.0);
        s.line("", Depth::Wire, p(0.0, m.y), p(W, m.y), line);
        s.line("", Depth::Wire, p(m.x, 0.0), p(m.x, H), line);
        // At the ends of the lines, outside of the fields.
        let ends = [(p(-12.0, m.y + 3.0), &self.x.low, Anchor::End), (p(W + 12.0, m.y + 3.0), &self.x.high, Anchor::Start), (p(m.x, -12.0), &self.y.high, Anchor::Middle), (p(m.x, H + 20.0), &self.y.low, Anchor::Middle)];
        for (at, t, a) in ends {
            write(&mut s, "", Depth::Zone, at, &t.trim().to_uppercase(), Font::Mono, LABEL, 0.14, Role::Muted.full(), a);
        }

        // The y of the data goes up, that of the drawing down.
        let place = |t: &Thing| p(8.0 + t.x * (W - 16.0), 8.0 + (1.0 - t.y) * (H - 16.0));
        let dots: Vec<Rect> = self.items.iter().map(|t| Rect { x: place(t).x, y: place(t).y, w: 0.0, h: 0.0 }.grow(if t.important { 7.0 } else { 5.0 })).collect();
        for (i, a) in self.items.iter().enumerate() {
            if let Some(j) = (0..i).find(|j| dots[*j].meets(&dots[i])) {
                let b = &self.items[j];
                s.find("same_place", &[&b.key, &a.key], format!("\"{}\" and \"{}\" are almost in the same place. Move one of them a little.", b.name, a.name));
            }
        }
        for (i, t) in self.items.iter().enumerate() {
            let at = place(t);
            s.name(&t.key, &t.name);
            let (r, dot, font, color) = if t.important { (6.0, Role::Accent, Font::Name, Role::Ink) } else { (4.0, Role::Ink, Font::Body, Role::Muted) };
            s.add(&t.key, Depth::Box, Shape::Circle { at, r, fill: Some(dot.full()), stroke: None });
            let (lines, cut) = wrap(&t.name, font, TEXT, 150.0, 2);
            let w = lines.iter().map(|l| font.width(l, TEXT, 0.0)).fold(0.0, f64::max);
            let h = 14.0 * lines.len() as f64;
            let away = r + 6.0;
            // Right, left, below, above, and the same a little higher or lower.
            let mut spots = vec![];
            for off in [0.0, -10.0, 10.0] {
                spots.extend([(p(at.x + away, at.y - h / 2.0 + off), Anchor::Start), (p(at.x - away - w, at.y - h / 2.0 + off), Anchor::End)]);
            }
            spots.extend([(p(at.x - w / 2.0, at.y + away), Anchor::Middle), (p(at.x - w / 2.0, at.y - away - h), Anchor::Middle)]);
            let cost = |q: P| {
                let area = Rect::new(q.x, q.y, w, h);
                let hits = taken.iter().chain(dots.iter().enumerate().filter(|d| d.0 != i).map(|d| d.1)).filter(|o| o.meets(&area)).count();
                hits * 10 + if Rect::new(0.0, 0.0, W, H).holds(&area) { 0 } else { 5 }
            };
            let (q, anchor) = *spots.iter().min_by_key(|(q, _)| cost(*q)).expect("there are eight");
            if cost(q) >= 10 {
                s.find("name_covers", &[&t.key], format!("There is no free place for the name \"{}\". Use a shorter name, or move it.", t.name));
            }
            taken.push(Rect::new(q.x, q.y, w, h));
            let x = match anchor {
                Anchor::Start => q.x,
                Anchor::Middle => q.x + w / 2.0,
                Anchor::End => q.x + w,
            };
            for (k, l) in lines.iter().enumerate() {
                write(&mut s, &t.key, Depth::Front, p(x, q.y + 11.0 + 14.0 * k as f64), l, font, TEXT, 0.0, color.full(), anchor);
            }
            if cut {
                s.find("text_cut", &[&t.key], format!("The name \"{}\" is too long and was cut.", t.name));
            }
            if (t.x - 0.5).abs() < 0.01 || (t.y - 0.5).abs() < 0.01 {
                s.find("on_the_line", &[&t.key], format!("\"{}\" is on a line between two fields. Decide where it belongs.", t.name));
            }
        }
        let important: Vec<&str> = self.items.iter().filter(|t| t.important).map(|t| &*t.key).collect();
        too_many_important(&mut s, &important);
        too_much(&mut s, "things", self.items.len(), 12);
        s
    }
}
