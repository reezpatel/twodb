use super::{chart::*, *};
use crate::scene::n;
use std::f64::consts::{PI, TAU};

data! {
    /// Several properties of a few things, as shapes in a circle.
    Radar {
        /// 3 to 10 properties, clockwise from the top.
        axes: Vec<String>,
        /// The best value. All properties have the same scale from 0.
        most: f64,
        series: Vec<Series>,
    }
    Series {
        key: String,
        name: String,
        /// One for each of the properties.
        values: Vec<f64>,
        #[serde(default)] important: bool,
    }
    /// One number for each part of something that returns: hours, months, directions.
    Polar {
        /// What the numbers are.
        #[serde(default)] unit: String,
        /// Clockwise from the top.
        parts: Vec<Part>,
    }
    Part {
        key: String,
        name: String,
        value: f64,
        #[serde(default)] important: bool,
    }
}
const R: f64 = 200.0;
fn on(r: f64, a: f64) -> P {
    p(r * a.cos(), r * a.sin())
}
/// A name outside of the circle, on the side where it is.
fn around(s: &mut Scene, key: &str, a: f64, t: &Stack, taken: &mut Vec<Rect>) {
    let anchor = if a.cos() > 0.2 { Anchor::Start } else if a.cos() < -0.2 { Anchor::End } else { Anchor::Middle };
    let place = |r: f64| {
        let q = on(r, a);
        let left = match anchor {
            Anchor::Start => q.x,
            Anchor::Middle => q.x - t.w / 2.0,
            Anchor::End => q.x - t.w,
        };
        (q, Rect::new(left, q.y - t.h / 2.0 * (1.0 - a.sin()), t.w, t.h))
    };
    // Farther out, if the one before is in the way. Then a line leads to it.
    let r = (0..).map(|i| R + 16.0 + 4.0 * f64::from(i)).find(|r| !taken.iter().any(|o| o.meets(&place(*r).1.grow(2.0)))).expect("far enough out nothing is in the way");
    let (q, at) = place(r);
    if r > R + 26.0 {
        s.line(key, Depth::Wire, on(R + 8.0, a), on(r - 6.0, a), stroke(Role::Ink.at(0.25), 0.8));
    }
    t.draw(s, key, Depth::Front, q.x, at.y, anchor);
    taken.push(at);
}
impl Kind for Radar {
    const ABOUT: &'static str = "The strong and weak sides of two to four things, by the same properties.";
    const RULES: &'static [&'static str] = &["4 to 8 properties on the same scale, where more is better.", "2 to 4 things. One is important: the one you recommend.", "The order of the properties changes the shape, so do not read much into the area."];

    fn check(&self) -> Result<(), Wrong> {
        many("axes", &self.axes, 3, 16)?;
        many("series", &self.series, 1, 10)?;
        keyed("series", self.series.iter().map(|x| &*x.key), &mut HashSet::new())?;
        if self.most <= 0.0 {
            return Err(wrong("most", "This must be more than 0."));
        }
        for (i, x) in self.series.iter().enumerate() {
            if x.values.len() != self.axes.len() {
                return Err(wrong(format!("series[{i}].values"), format!("There must be {} numbers, one for each property.", self.axes.len())));
            }
            if let Some(j) = x.values.iter().position(|v| !(0.0..=self.most).contains(v)) {
                return Err(wrong(format!("series[{i}].values[{j}]"), format!("This must be from 0 to {}.", self.most)));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let mut taken = vec![];
        let count = self.axes.len();
        let turn = |i: usize| i as f64 * TAU / count as f64 - PI / 2.0;
        for ring in 1..=5 {
            let r = R * f64::from(ring) / 5.0;
            poly(&mut s, "", Depth::Zone, &(0..count).map(|i| on(r, turn(i))).collect::<Vec<_>>(), true, None, stroke(Role::Ink.at(if ring == 5 { 0.3 } else { 0.12 }), 0.8));
        }
        for (i, name) in self.axes.iter().enumerate() {
            s.line("", Depth::Zone, P::default(), on(R, turn(i)), stroke(Role::Ink.at(0.12), 0.8));
            around(&mut s, "", turn(i), &stack(&[(name, Look::Body, Role::Ink)], 150.0, 2), &mut taken);
        }
        let mut order: Vec<usize> = (0..self.series.len()).collect();
        order.sort_by_key(|i| self.series[*i].important);
        for i in order {
            let x = &self.series[i];
            let color = series(i, x.important);
            let points: Vec<P> = x.values.iter().enumerate().map(|(j, v)| on(v / self.most * R, turn(j))).collect();
            s.name(&x.key, &x.name);
            poly(&mut s, &x.key, Depth::Wire, &points, true, Some(color.0.at(if x.important { 0.14 } else { 0.03 })), stroke(color, if x.important { 2.4 } else { 1.5 }));
            points.iter().for_each(|q| s.add(&x.key, Depth::Box, Shape::Circle { at: *q, r: if x.important { 4.0 } else { 2.5 }, fill: Some(color), stroke: None }));
        }
        for ring in [1, 3, 5] {
            // Between two axes, so that no line is on it.
            let r = R * f64::from(ring) / 5.0 * (PI / count as f64).cos();
            let q = on(r, turn(0) + PI / count as f64);
            put(&mut s, "", Depth::Front, q, &number(self.most * f64::from(ring) / 5.0), Look::Tag, Role::Soft.full(), Anchor::Middle, 60.0);
        }
        let y = s.bounds().bottom() + 36.0;
        legend(&mut s, -R, y, 2.0 * R + 100.0, &self.series.iter().enumerate().map(|(i, x)| (&*x.name, series(i, x.important))).collect::<Vec<_>>());
        only_one_important(&mut s, &self.series.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "shapes", self.series.len(), 4);
        s
    }
}
impl Kind for Polar {
    const ABOUT: &'static str = "Something that returns: load by hour, sales by month, wind by direction.";
    const RULES: &'static [&'static str] = &["Only for things in a circle. For everything else use bars.", "6 to 24 parts, in their natural order.", "One part is important, usually the peak."];

    fn check(&self) -> Result<(), Wrong> {
        many("parts", &self.parts, 3, 48)?;
        self.parts.iter().enumerate().try_for_each(|(i, x)| at_least(format!("parts[{i}].value"), x.value, 0.0))?;
        keyed("parts", self.parts.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let mut taken = vec![];
        let all = ticks(self.parts.iter().map(|x| x.value), true);
        let most = all[all.len() - 1];
        let wide = TAU / self.parts.len() as f64;
        for v in &all[1..] {
            s.add("", Depth::Zone, Shape::Circle { at: P::default(), r: v / most * R, fill: None, stroke: stroke(Role::Ink.at(0.12), 0.8) });
        }
        let full = self.parts.len() <= 24;
        for (i, x) in self.parts.iter().enumerate() {
            let (a, b) = (i as f64 * wide - PI / 2.0, (i + 1) as f64 * wide - PI / 2.0);
            let r = x.value / most * R;
            let role = if x.important { Role::Accent } else { Role::Ink };
            s.name(&x.key, &x.name);
            if r > 0.5 {
                let (q, w) = (on(r, a + 0.02), on(r, b - 0.02));
                let arc: Vec<P> = (0..=16).map(|k| on(r, a + (b - a) * f64::from(k) / 16.0)).chain([P::default()]).collect();
                s.add(&x.key, Depth::Box, Shape::Path { d: format!("M 0 0 L {} {} A {} {} 0 0 1 {} {} Z", n(q.x), n(q.y), n(r), n(r), n(w.x), n(w.y)), at: Rect::around(arc), fill: Some(role.at(if x.important { 0.8 } else { 0.28 })), stroke: stroke(Role::Paper.full(), 1.0) });
            }
            if full || i % 2 == 0 {
                around(&mut s, &x.key, (a + b) / 2.0, &stack(&[(&x.name, Look::Detail, role), (&number(x.value), Look::Detail, if x.important { Role::Accent } else { Role::Muted })], 120.0, 1), &mut taken);
            }
        }
        let y = s.bounds().bottom() + 24.0;
        put(&mut s, "", Depth::Zone, p(0.0, y), &format!("{}  outside: {}", self.unit.trim(), number(most)), Look::Label, Role::Muted.full(), Anchor::Middle, 2.0 * R + 200.0);
        only_one_important(&mut s, &self.parts.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "parts", self.parts.len(), 24);
        s
    }
}

