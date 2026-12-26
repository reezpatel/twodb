use super::*;

const W: f64 = 760.0;
const H: f64 = 440.0;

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
    const ABOUT: &'static str = "Things placed by two values, e.g. use and effort, to decide what comes first.";
    const RULES: &'static [&'static str] = &[
        "x and y go from 0 to 1. Do not put anything on 0.5 exactly, or it belongs to no field.",
        "Names of the fields are short: \"Do first\", \"Avoid\".",
        "One thing can be important: what you would do next.",
    ];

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
            let place = p(if left { 20.0 } else { W - 20.0 }, if up { 26.0 } else { H - 16.0 });
            let (font, role) = if special { (Font::MonoBold, Role::Accent) } else { (Font::Mono, Role::Muted) };
            let t = Shape::Text { at: place, text: name.trim().to_uppercase(), font, size: SIDE, spacing: 0.18, color: role.full(), anchor: if left { Anchor::Start } else { Anchor::End }, upright: false };
            if !name.trim().is_empty() {
                taken.push(t.bounds().grow(2.0));
                s.add("", Depth::Zone, t);
            }
        }
        let line = stroke(Role::Ink.at(0.45), 1.0);
        s.line("", Depth::Wire, p(0.0, m.y), p(W, m.y), line);
        s.line("", Depth::Wire, p(m.x, 0.0), p(m.x, H), line);
        // At the ends of the lines, outside of the fields.
        let ends = [(p(-12.0, m.y + 3.6), &self.x.low, Anchor::End), (p(W + 12.0, m.y + 3.6), &self.x.high, Anchor::Start), (p(m.x, -12.0), &self.y.high, Anchor::Middle), (p(m.x, H + 22.0), &self.y.low, Anchor::Middle)];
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
        for (t, at) in self.items.iter().zip(&dots) {
            s.name(&t.key, &t.name);
            let (r, dot) = if t.important { (6.0, Role::Accent) } else { (4.0, Role::Ink) };
            s.add(&t.key, Depth::Box, Shape::Circle { at: at.middle(), r, fill: Some(dot.full()), stroke: None });
            if (t.x - 0.5).abs() < 0.01 || (t.y - 0.5).abs() < 0.01 {
                s.find("on_the_line", &[&t.key], format!("\"{}\" is on a line between two fields. Decide where it belongs.", t.name));
            }
        }
        let names: Vec<Dot> = self.items.iter().zip(&dots).map(|(t, at)| Dot { key: &t.key, name: &t.name, at: at.middle(), r: if t.important { 6.0 } else { 4.0 }, important: t.important }).collect();
        name_dots(&mut s, &names, Rect::new(0.0, 0.0, W, H), taken);
        let important: Vec<&str> = self.items.iter().filter(|t| t.important).map(|t| &*t.key).collect();
        too_many_important(&mut s, &important);
        too_much(&mut s, "things", self.items.len(), 12);
        s
    }
}
