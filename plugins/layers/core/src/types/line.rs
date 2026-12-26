use super::{chart::*, *};

data! {
    /// Numbers over time, one line for each series.
    Line {
        /// What the numbers are.
        #[serde(default)] unit: String,
        /// Names of the times, from left to right.
        x: Vec<String>,
        series: Vec<Series>,
        /// The axis begins at 0. For small changes of large numbers it may not.
        #[serde(default)] from_zero: Option<bool>,
    }
    Series {
        key: String,
        name: String,
        /// One for each time. `null` if it is not known.
        values: Vec<Option<f64>>,
        #[serde(default)] important: bool,
    }
    /// Two times only, and a line for each thing between them.
    Slope {
        #[serde(default)] unit: String,
        from: String,
        to: String,
        rows: Vec<Pair>,
    }
    Pair {
        key: String,
        name: String,
        from: f64,
        to: f64,
        #[serde(default)] important: bool,
    }
    /// How numbers are spread, one ridge for each series.
    Ridge {
        /// What is at the bottom, e.g. "latency, ms".
        #[serde(default)] unit: String,
        /// The start of the first bin and how wide each is.
        start: f64,
        step: f64,
        series: Vec<Shares>,
    }
    Shares {
        key: String,
        name: String,
        /// The share of each bin, all ridges on the same scale.
        values: Vec<f64>,
        #[serde(default)] important: bool,
    }
}
same_data! { Stream(Line); Bump(Line); }
const WIDE: f64 = 840.0;
const HIGH: f64 = 380.0;

impl Line {
    fn x(&self, i: usize) -> f64 {
        if self.x.len() == 1 { WIDE / 2.0 } else { i as f64 / (self.x.len() - 1) as f64 * WIDE }
    }
    fn names(&self, s: &mut Scene, y: f64) {
        below(s, &(0..self.x.len()).map(|i| self.x(i)).collect::<Vec<_>>(), &self.x, y);
    }
    fn important(&self, s: &mut Scene, most: usize) {
        only_one_important(s, &self.series.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(s, "lines", self.series.len(), most);
    }
    fn complete(&self) -> Result<(), Wrong> {
        for (i, x) in self.series.iter().enumerate() {
            for (j, v) in x.values.iter().enumerate() {
                let at = format!("series[{i}].values[{j}]");
                at_least(at.clone(), v.ok_or_else(|| wrong(at, "In this form every number must be known."))?, 0.0)?;
            }
        }
        Ok(())
    }
}
impl Kind for Line {
    const ABOUT: &'static str = "How numbers change over time.";
    const RULES: &'static [&'static str] = &["Up to 5 lines. One is important, the others are there to compare.", "The times have equal distances. Leave a gap with null if a number is not known.", "The names are at the ends of the lines, so there is no legend to look up."];

    fn check(&self) -> Result<(), Wrong> {
        many("x", &self.x, 1, 400)?;
        many("series", &self.series, 1, 30)?;
        keyed("series", self.series.iter().map(|x| &*x.key), &mut HashSet::new())?;
        for (i, x) in self.series.iter().enumerate() {
            if x.values.len() != self.x.len() {
                return Err(wrong(format!("series[{i}].values"), format!("There must be {} numbers, one for each time.", self.x.len())));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let y = Axis::new(ticks(self.series.iter().flat_map(|x| x.values.iter().flatten().copied()), self.from_zero != Some(false)), HIGH, true);
        y.draw(&mut s, WIDE, &self.unit);
        self.names(&mut s, HIGH + 18.0);
        let mut ends = vec![];
        // The important one is painted last, so it is on top.
        let mut order: Vec<usize> = (0..self.series.len()).collect();
        order.sort_by_key(|i| self.series[*i].important);
        for i in order {
            let x = &self.series[i];
            let color = series(i, x.important);
            s.name(&x.key, &x.name);
            // Gaps end a line and begin another.
            let points: Vec<Option<P>> = x.values.iter().enumerate().map(|(j, v)| v.map(|v| p(self.x(j), y.at(v)))).collect();
            for part in points.split(Option::is_none) {
                let part: Vec<P> = part.iter().flatten().copied().collect();
                if x.important && part.len() > 1 {
                    let zero = y.at(0.0).clamp(0.0, HIGH);
                    let area = [&part[..], &[p(part[part.len() - 1].x, zero), p(part[0].x, zero)]].concat();
                    poly(&mut s, &x.key, Depth::Back, &area, true, Some(Role::Accent.at(0.07)), None);
                }
                if part.len() > 1 {
                    poly(&mut s, &x.key, Depth::Wire, &part, false, None, stroke(color, if x.important { 2.4 } else { 1.6 }));
                }
                if self.x.len() <= 24 || part.len() == 1 {
                    part.iter().for_each(|q| s.add(&x.key, Depth::Box, Shape::Circle { at: *q, r: if x.important { 4.0 } else { 2.5 }, fill: Some(color), stroke: None }));
                }
            }
            if let Some(q) = points.iter().rev().flatten().next() {
                ends.push((&*x.key, q.y, x.name.clone(), color));
            }
        }
        at_ends(&mut s, WIDE, &ends, Anchor::Start);
        self.important(&mut s, 6);
        s
    }
}
impl Kind for Stream {
    const ABOUT: &'static str = "How a total and its parts change over time. The width of each band is its number, the whole width the total.";
    const RULES: &'static [&'static str] = &["3 to 7 bands with one important one.", "For the exact size of something use a line chart. The data are the same.", "At least 8 times, or it looks like steps."];

    fn check(&self) -> Result<(), Wrong> {
        self.0.check()?;
        many("x", &self.0.x, 2, 400)?;
        self.0.complete()
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let d = &self.0;
        let v = |i: usize, j: usize| d.series[i].values[j].unwrap_or(0.0);
        let total = |j: usize| (0..d.series.len()).map(|i| v(i, j)).sum::<f64>();
        let most = (0..d.x.len()).map(total).fold(0.0, f64::max).max(1e-300);
        let scale = |v: f64| v / most * HIGH;
        for j in 0..d.x.len() {
            s.line("", Depth::Back, p(d.x(j), 0.0), p(d.x(j), HIGH), stroke(Role::Ink.at(0.06), 0.8));
        }
        let mut top: Vec<f64> = (0..d.x.len()).map(|j| (HIGH - scale(total(j))) / 2.0).collect();
        let mut ends = vec![];
        for (i, x) in d.series.iter().enumerate() {
            let low: Vec<f64> = top.iter().enumerate().map(|(j, t)| t + scale(v(i, j))).collect();
            let (color, last) = (series(i, x.important), d.x.len() - 1);
            s.name(&x.key, &x.name);
            band(&mut s, &x.key, &(0..d.x.len()).map(|j| (d.x(j), top[j], low[j])).collect::<Vec<_>>(), color);
            ends.push((&*x.key, (top[last] + low[last]) / 2.0, format!("{} · {}", x.name.chars().take(24).collect::<String>().trim(), number(v(i, last))), color));
            top = low;
        }
        at_ends(&mut s, WIDE, &ends, Anchor::Start);
        d.names(&mut s, HIGH + 18.0);
        put(&mut s, "", Depth::Zone, p(WIDE / 2.0, HIGH + 42.0), &format!("{}  widest: {}", d.unit.trim(), number(most)), Look::Label, Role::Muted.full(), Anchor::Middle, WIDE);
        d.important(&mut s, 7);
        s
    }
}
/// A band between two curves, from left to right: x, top, bottom.
pub fn band(s: &mut Scene, key: &str, all: &[(f64, f64, f64)], color: Color) {
    use crate::scene::n;
    let curve = |d: &mut String, a: P, b: P| { let m = (a.x + b.x) / 2.0; d.push_str(&format!(" C {} {} {} {} {} {}", n(m), n(a.y), n(m), n(b.y), n(b.x), n(b.y))) };
    let mut d = format!("M {} {}", n(all[0].0), n(all[0].1));
    for q in all.windows(2) {
        curve(&mut d, p(q[0].0, q[0].1), p(q[1].0, q[1].1));
    }
    let last = all[all.len() - 1];
    d.push_str(&format!(" L {} {}", n(last.0), n(last.2)));
    for q in all.windows(2).rev() {
        curve(&mut d, p(q[1].0, q[1].2), p(q[0].0, q[0].2));
    }
    d.push_str(" Z");
    let at = Rect::around(all.iter().flat_map(|q| [p(q.0, q.1), p(q.0, q.2)]));
    s.add(key, Depth::Box, Shape::Path { d, at, fill: Some(color), stroke: stroke(Role::Paper.full(), 1.0) });
}
impl Kind for Bump {
    const ABOUT: &'static str = "Who is first, second, third, and how that changes. Only the order counts, not the size.";
    const RULES: &'static [&'static str] = &["The places are calculated from the numbers: the largest is first.", "Up to 8 lines and 3 to 8 times.", "One line is important: the one with a story."];

    fn check(&self) -> Result<(), Wrong> {
        self.0.check()?;
        many("x", &self.0.x, 2, 60)?;
        self.0.complete()
    }
    fn draw(&self) -> Scene {
        const ROW: f64 = 48.0;
        let mut s = Scene::default();
        let d = &self.0;
        let count = d.series.len();
        // Those with the same number keep the order of the list.
        let place = |i: usize, j: usize| { let v = |k: usize| d.series[k].values[j].unwrap_or(0.0); (0..count).filter(|k| v(*k) > v(i) || (v(*k) == v(i) && *k < i)).count() };
        let at = |i: usize, j: usize| p(d.x(j), (place(i, j) as f64 + 0.5) * ROW);
        let mut order: Vec<usize> = (0..count).collect();
        order.sort_by_key(|i| d.series[*i].important);
        for i in order {
            let x = &d.series[i];
            let color = series(i, x.important);
            s.name(&x.key, &x.name);
            for j in 1..d.x.len() {
                let (a, b) = (at(i, j - 1), at(i, j));
                let m = (a.x + b.x) / 2.0;
                use crate::scene::n;
                s.add(&x.key, Depth::Wire, Shape::Path { d: format!("M {} {} C {} {} {} {} {} {}", n(a.x), n(a.y), n(m), n(a.y), n(m), n(b.y), n(b.x), n(b.y)), at: Rect::around([a, b]), fill: None, stroke: stroke(color, if x.important { 3.4 } else { 2.0 }) });
            }
            for j in 0..d.x.len() {
                let q = at(i, j);
                s.add(&x.key, Depth::Box, Shape::Circle { at: q, r: 11.0, fill: Some(Role::Paper.full()), stroke: stroke(color, 1.6) });
                put(&mut s, &x.key, Depth::Front, q, &(place(i, j) + 1).to_string(), Look::Detail, if x.important { Role::Accent } else { Role::Ink }.full(), Anchor::Middle, 20.0);
            }
            let role = if x.important { Role::Accent } else { Role::Ink };
            put(&mut s, &x.key, Depth::Front, p(-24.0, at(i, 0).y), &x.name, Look::Body, role.full(), Anchor::End, 200.0);
            put(&mut s, &x.key, Depth::Front, p(WIDE + 24.0, at(i, d.x.len() - 1).y), &x.name, Look::Body, role.full(), Anchor::Start, 200.0);
        }
        let y = count as f64 * ROW + 16.0;
        d.names(&mut s, y);
        put(&mut s, "", Depth::Zone, p(WIDE / 2.0, y + 24.0), &d.unit, Look::Label, Role::Muted.full(), Anchor::Middle, WIDE);
        d.important(&mut s, 8);
        s
    }
}
impl Kind for Slope {
    const ABOUT: &'static str = "What changed between two times, for several things at once. Lines that cross are the story.";
    const RULES: &'static [&'static str] = &["Up to 10 lines.", "Both sides have the same scale.", "One is important: the only one that goes the other way."];

    fn check(&self) -> Result<(), Wrong> {
        many("rows", &self.rows, 1, 30)?;
        keyed("rows", self.rows.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        const ACROSS: f64 = 420.0;
        let mut s = Scene::default();
        let (low, high) = self.rows.iter().flat_map(|r| [r.from, r.to]).fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(v), b.max(v)));
        let y = |v: f64| if high > low { HIGH - (v - low) / (high - low) * HIGH } else { HIGH / 2.0 };
        let mut sides = [vec![], vec![]];
        for (i, r) in self.rows.iter().enumerate() {
            let color = series(i, r.important);
            s.name(&r.key, &r.name);
            s.line(&r.key, Depth::Wire, p(0.0, y(r.from)), p(ACROSS, y(r.to)), stroke(color, if r.important { 2.6 } else { 1.6 }));
            for (side, v) in [(0, r.from), (1, r.to)] {
                s.add(&r.key, Depth::Box, Shape::Circle { at: p(ACROSS * side as f64, y(v)), r: 4.0, fill: Some(color), stroke: None });
                let name: String = r.name.chars().take(26).collect();
                sides[side].push((&*r.key, y(v), if side == 0 { format!("{}  {}", name.trim(), number(v)) } else { format!("{}  {}", number(v), name.trim()) }, color));
            }
        }
        // The names above, higher than those that were moved up.
        let top = sides.iter().flat_map(|a| spread(&a.iter().map(|x| x.1).collect::<Vec<_>>(), 17.0)).fold(0.0, f64::min) - 36.0;
        let bottom = sides.iter().flat_map(|a| spread(&a.iter().map(|x| x.1).collect::<Vec<_>>(), 17.0)).fold(HIGH, f64::max) + 28.0;
        at_ends(&mut s, 0.0, &sides[0], Anchor::End);
        at_ends(&mut s, ACROSS, &sides[1], Anchor::Start);
        for (x, name) in [(0.0, &self.from), (ACROSS, &self.to)] {
            s.line("", Depth::Zone, p(x, -8.0), p(x, HIGH + 8.0), stroke(Role::Ink.at(0.25), 1.0));
            put(&mut s, "", Depth::Zone, p(x, top), name, Look::Name, Role::Ink.full(), Anchor::Middle, ACROSS - 20.0);
        }
        put(&mut s, "", Depth::Zone, p(ACROSS / 2.0, bottom), &self.unit, Look::Label, Role::Muted.full(), Anchor::Middle, ACROSS);
        only_one_important(&mut s, &self.rows.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "lines", self.rows.len(), 10);
        s
    }
}
impl Kind for Ridge {
    const ABOUT: &'static str = "How values are spread, for several things below each other: where most are, and whether there is a second peak.";
    const RULES: &'static [&'static str] = &["The same bins for all, at least 8.", "Use shares, not counts, if the things have different sizes.", "3 to 8 ridges, sorted by where their peak is."];

    fn check(&self) -> Result<(), Wrong> {
        many("series", &self.series, 1, 30)?;
        keyed("series", self.series.iter().map(|x| &*x.key), &mut HashSet::new())?;
        if self.step <= 0.0 {
            return Err(wrong("step", "This must be more than 0."));
        }
        let count = self.series[0].values.len();
        for (i, x) in self.series.iter().enumerate() {
            let at = format!("series[{i}].values");
            many(&at, &x.values, 2, 400)?;
            if x.values.len() != count {
                return Err(wrong(at, format!("All series need the same number of bins, {count}.")));
            }
            x.values.iter().enumerate().try_for_each(|(j, v)| at_least(format!("{at}[{j}]"), *v, 0.0))?;
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        const ROW: f64 = 64.0;
        const PEAK: f64 = 110.0;
        let mut s = Scene::default();
        let count = self.series[0].values.len();
        let most = self.series.iter().flat_map(|x| x.values.iter().copied()).fold(0.0, f64::max).max(1e-300);
        // Each ridge is over the middle of its bins, and is 0 at both ends.
        let x = |j: f64| j / count as f64 * WIDE;
        let bottom = PEAK + ROW * (self.series.len() - 1) as f64;
        for (i, r) in self.series.iter().enumerate() {
            let base = PEAK + ROW * i as f64;
            let mut line = vec![(0.0, base, base)];
            line.extend(r.values.iter().enumerate().map(|(j, v)| (x(j as f64 + 0.5), base - v / most * PEAK, base)));
            line.push((WIDE, base, base));
            s.name(&r.key, &r.name);
            // The lower ones cover the upper ones, so they are painted later.
            band(&mut s, &r.key, &line, Role::Paper.full());
            band(&mut s, &r.key, &line, if r.important { Role::Accent.at(0.45) } else { Role::Ink.at(0.18) });
            poly(&mut s, &r.key, Depth::Box, &[p(0.0, base), p(WIDE, base)], false, None, stroke(if r.important { Role::Accent } else { Role::Ink }.at(0.5), 1.0));
            put(&mut s, &r.key, Depth::Front, p(-16.0, base - 8.0), &r.name, Look::Body, if r.important { Role::Accent } else { Role::Ink }.full(), Anchor::End, 220.0);
        }
        let every = count.div_ceil(12);
        let (at, names): (Vec<f64>, Vec<String>) = (0..=count).step_by(every).map(|j| (x(j as f64), number(self.start + self.step * j as f64))).unzip();
        at.iter().for_each(|x| s.line("", Depth::Back, p(*x, PEAK - 40.0), p(*x, bottom + 6.0), stroke(Role::Ink.at(0.08), 0.8)));
        below(&mut s, &at, &names, bottom + 20.0);
        put(&mut s, "", Depth::Zone, p(WIDE / 2.0, bottom + 44.0), &self.unit, Look::Label, Role::Muted.full(), Anchor::Middle, WIDE);
        only_one_important(&mut s, &self.series.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "ridges", self.series.len(), 8);
        s
    }
}

