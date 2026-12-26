use super::{chart::*, *};

data! {
    /// Points by two numbers.
    Scatter {
        /// What the numbers are, with their unit.
        x: String,
        y: String,
        points: Vec<Point>,
        /// A line that shows the direction. It is calculated.
        #[serde(default)] trend: bool,
    }
    Point {
        key: String,
        /// Only named points show their name.
        #[serde(default)] name: String,
        x: f64,
        y: f64,
        #[serde(default)] important: bool,
    }
    /// Points by two numbers, with a third one as their size.
    Bubble {
        x: String,
        y: String,
        /// What the size is.
        size: String,
        points: Vec<Sized2>,
    }
    Sized2 {
        key: String,
        #[serde(default)] name: String,
        x: f64,
        y: f64,
        size: f64,
        #[serde(default)] important: bool,
    }
    /// One dot for each value. Where many are, they pile up.
    Swarm {
        /// What the numbers are, with their unit.
        unit: String,
        values: Vec<f64>,
        /// Values with a name.
        #[serde(default)] marks: Vec<Mark>,
    }
    Mark {
        name: String,
        value: f64,
        #[serde(default)] important: bool,
    }
    /// Five numbers for each group: the smallest, the middle half, the largest.
    BoxPlot {
        unit: String,
        groups: Vec<Spread>,
    }
    Spread {
        key: String,
        name: String,
        /// The smallest that is not far away from all others.
        low: f64,
        /// A quarter is below.
        q1: f64,
        median: f64,
        /// A quarter is above.
        q3: f64,
        high: f64,
        /// Those that are far away.
        #[serde(default)] outliers: Vec<f64>,
        #[serde(default)] important: bool,
    }
}
const WIDE: f64 = 840.0;
const HIGH: f64 = 420.0;
struct Ball<'a> {
    key: &'a str,
    name: &'a str,
    x: f64,
    y: f64,
    r: f64,
    important: bool,
}
fn paint(s: &mut Scene, titles: (&str, &str), balls: &[Ball], zero: bool, trend: bool) {
    let x = Axis::new(ticks(balls.iter().map(|b| b.x), zero), WIDE, false);
    let y = Axis::new(ticks(balls.iter().map(|b| b.y), zero), HIGH, true);
    x.draw(s, HIGH, titles.0);
    y.draw(s, WIDE, titles.1);
    // The numbers of the axes.
    let mut taken = vec![Rect::new(-400.0, -20.0, 398.0, HIGH + 40.0), Rect::new(-20.0, HIGH + 2.0, WIDE + 40.0, 60.0)];
    if trend && balls.len() > 2 {
        let n = balls.len() as f64;
        let (mx, my) = (balls.iter().map(|b| x.at(b.x)).sum::<f64>() / n, balls.iter().map(|b| y.at(b.y)).sum::<f64>() / n);
        let (sxy, sxx) = balls.iter().map(|b| (x.at(b.x) - mx, y.at(b.y) - my)).fold((0.0, 0.0), |s, (a, b)| (s.0 + a * b, s.1 + a * a));
        if sxx > 1.0 {
            let slope = sxy / sxx;
            let (a, b) = balls.iter().map(|b| x.at(b.x)).fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(v), b.max(v)));
            let on = |v: f64| p(v, my + slope * (v - mx));
            let points: Vec<P> = (0..=60).map(|i| on(a + (b - a) * f64::from(i) / 60.0)).filter(|q| q.y >= 0.0 && q.y <= HIGH).collect();
            if let (Some(a), Some(b)) = (points.first(), points.last()) {
                s.line("", Depth::Wire, *a, *b, dashed(Role::Ink.at(0.4), 1.2, "5,4"));
                taken.extend(points.iter().map(|q| Rect::new(q.x, q.y, 0.0, 0.0).grow(2.0)));
            }
        }
    }
    // Large ones first, so that small ones stay visible.
    let mut order: Vec<&Ball> = balls.iter().collect();
    order.sort_by(|a, b| b.r.total_cmp(&a.r).then(a.important.cmp(&b.important)));
    for b in order {
        let at = p(x.at(b.x), y.at(b.y));
        let role = if b.important { Role::Accent } else { Role::Ink };
        s.name(b.key, b.name);
        s.add(b.key, Depth::Box, Shape::Circle { at, r: b.r, fill: Some(role.at(if b.important { 0.45 } else { 0.16 })), stroke: stroke(role.at(0.9), 1.2) });
    }
    let dots: Vec<Dot> = balls.iter().map(|b| Dot { key: b.key, name: b.name, at: p(x.at(b.x), y.at(b.y)), r: b.r, important: b.important }).collect();
    name_dots(s, &dots, Rect::new(0.0, 0.0, WIDE, HIGH), taken);
    only_one_important(s, &balls.iter().filter(|x| x.important).map(|x| x.key).collect::<Vec<_>>());
}
impl Kind for Scatter {
    const ABOUT: &'static str = "Whether two numbers have to do with each other, and which points are different from the rest.";
    const RULES: &'static [&'static str] = &["At least 8 points.", "Give names only to those you talk about.", "A trend shows a direction, not a cause."];

    fn check(&self) -> Result<(), Wrong> {
        many("points", &self.points, 1, 2000)?;
        keyed("points", self.points.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let r = if self.points.len() > 200 { 3.0 } else { 5.0 };
        paint(&mut s, (&self.x, &self.y), &self.points.iter().map(|q| Ball { key: &q.key, name: &q.name, x: q.x, y: q.y, r, important: q.important }).collect::<Vec<_>>(), false, self.trend);
        s
    }
}
impl Kind for Bubble {
    const ABOUT: &'static str = "Three numbers for each thing: two for the place and one for the size.";
    const RULES: &'static [&'static str] = &["Up to 15 bubbles.", "The size is something that is counted, e.g. requests, people, money.", "The area is true to scale, not the width."];

    fn check(&self) -> Result<(), Wrong> {
        many("points", &self.points, 1, 300)?;
        self.points.iter().enumerate().try_for_each(|(i, q)| at_least(format!("points[{i}].size"), q.size, 0.0))?;
        keyed("points", self.points.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let most = self.points.iter().map(|q| q.size).fold(0.0, f64::max).max(1e-300);
        let r = |v: f64| (v / most).sqrt() * 40.0;
        paint(&mut s, (&self.x, &self.y), &self.points.iter().map(|q| Ball { key: &q.key, name: &q.name, x: q.x, y: q.y, r: r(q.size).max(2.0), important: q.important }).collect::<Vec<_>>(), false, false);
        // Two bubbles to compare with.
        let y = s.bounds().bottom() + 52.0;
        let mut x = 0.0;
        for part in [1.0, 0.25] {
            let r = r(most * part);
            s.add("", Depth::Zone, Shape::Circle { at: p(x + r, y), r, fill: None, stroke: stroke(Role::Muted.full(), 1.0) });
            let text = format!("{} {}", number(most * part), self.size.trim());
            put(&mut s, "", Depth::Zone, p(x + 2.0 * r + 10.0, y), &text, Look::Detail, Role::Muted.full(), Anchor::Start, 300.0);
            x += 2.0 * r + 34.0 + Look::Detail.width(&text).min(300.0);
        }
        too_much(&mut s, "bubbles", self.points.len(), 20);
        s
    }
}
impl Kind for Swarm {
    const ABOUT: &'static str = "Every single value as a dot, so the reader sees where most are and which are far away.";
    const RULES: &'static [&'static str] = &["20 to 500 values. More: a ridge or a box plot.", "Only the place from left to right counts. The height is where there was room.", "Name the few that are special."];

    fn check(&self) -> Result<(), Wrong> {
        many("values", &self.values, 1, 1500)?;
        many("marks", &self.marks, 0, 20)
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let r = if self.values.len() > 500 { 2.5 } else { 4.0 };
        let x = Axis::new(ticks(self.values.iter().copied().chain(self.marks.iter().map(|m| m.value)), false), WIDE, false);
        // Each dot takes the free place that is closest to the middle.
        let mut dots: Vec<(f64, usize)> = self.values.iter().map(|v| (x.at(*v), usize::MAX)).chain(self.marks.iter().enumerate().map(|(i, m)| (x.at(m.value), i))).collect();
        dots.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        let mut done: Vec<P> = vec![];
        let mut start = 0;
        for (at, _) in &dots {
            while start < done.len() && done[start].x < at - 2.0 * r - 0.5 {
                start += 1;
            }
            let near = &done[start..];
            let free = |y: f64| near.iter().all(|q| (q.x - at).hypot(q.y - y) >= 2.0 * r + 0.4);
            // Free places begin where a dot next to it ends.
            let mut spots: Vec<f64> = near.iter().flat_map(|q| { let h = ((2.0 * r + 0.5).powi(2) - (q.x - at).powi(2)).max(0.0).sqrt(); [q.y + h, q.y - h] }).collect();
            spots.push(0.0);
            spots.sort_by(|a, b| a.abs().total_cmp(&b.abs()).then(a.total_cmp(b)));
            let y = spots.into_iter().find(|y| free(*y)).unwrap_or(0.0);
            done.push(p(*at, y));
        }
        let half = done.iter().map(|q| q.y.abs()).fold(40.0, f64::max) + 24.0;
        let middle = half + 40.0;
        x.draw(&mut s, middle + half, &self.unit);
        // The names are above, each at a height of its own where they would meet.
        let mut free = [f64::MIN; 3];
        for ((_, mark), q) in dots.iter().zip(&done) {
            let mark = self.marks.get(*mark);
            let role = if mark.is_some_and(|m| m.important) { Role::Accent } else { Role::Ink };
            let at = p(q.x, q.y + middle);
            s.add("", Depth::Box, Shape::Circle { at, r: if mark.is_some() { r + 1.0 } else { r }, fill: Some(role.at(if mark.is_some() { 1.0 } else { 0.4 })), stroke: None });
            if let Some(m) = mark {
                let text: String = format!("{} · {}", m.name.chars().take(24).collect::<String>().trim(), number(m.value));
                let w = Look::Detail.width(&text);
                let Some(row) = (0..3).find(|r| free[*r] < at.x - w / 2.0) else {
                    s.find("no_room", &[], format!("There is no room for the name \"{}\".", m.name));
                    continue;
                };
                free[row] = at.x + w / 2.0 + 10.0;
                let y = 8.0 + 16.0 * row as f64;
                s.line("", Depth::Zone, p(at.x, y + 8.0), p(at.x, at.y), stroke(role.at(0.4), 0.8));
                put(&mut s, "", Depth::Front, p(at.x, y), &text, Look::Detail, role.full(), Anchor::Middle, w + 4.0);
            }
        }
        only_one_important(&mut s, &self.marks.iter().filter(|m| m.important).map(|m| &*m.name).collect::<Vec<_>>());
        s
    }
}
impl Kind for BoxPlot {
    const ABOUT: &'static str = "Where most values of several groups are, and how far they spread. For readers who know this kind of chart.";
    const RULES: &'static [&'static str] = &["All numbers are calculated by you: low, q1, median, q3, high.", "Say how many values there are in the text.", "Up to 10 groups, one is important."];

    fn check(&self) -> Result<(), Wrong> {
        many("groups", &self.groups, 1, 60)?;
        for (i, g) in self.groups.iter().enumerate() {
            many(&format!("groups[{i}].outliers"), &g.outliers, 0, 200)?;
            if !(g.low <= g.q1 && g.q1 <= g.median && g.median <= g.q3 && g.q3 <= g.high) {
                return Err(wrong(format!("groups[{i}]"), "The numbers must grow: low, q1, median, q3, high."));
            }
        }
        keyed("groups", self.groups.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        const ROW: f64 = 56.0;
        let mut s = Scene::default();
        let x = Axis::new(ticks(self.groups.iter().flat_map(|g| [g.low, g.high].into_iter().chain(g.outliers.iter().copied())), false), WIDE, false);
        let high = ROW * self.groups.len() as f64;
        x.draw(&mut s, high, &self.unit);
        for (i, g) in self.groups.iter().enumerate() {
            let y = ROW * (i as f64 + 0.5);
            let role = if g.important { Role::Accent } else { Role::Ink };
            let line = stroke(role.full(), 1.2);
            s.name(&g.key, &g.name);
            put(&mut s, &g.key, Depth::Front, p(-20.0, y), &g.name, Look::Body, role.full(), Anchor::End, 220.0);
            s.line(&g.key, Depth::Wire, p(x.at(g.low), y), p(x.at(g.high), y), line);
            for v in [g.low, g.high] {
                s.line(&g.key, Depth::Wire, p(x.at(v), y - 7.0), p(x.at(v), y + 7.0), line);
            }
            let at = Rect::new(x.at(g.q1), y - 14.0, x.at(g.q3) - x.at(g.q1), 28.0);
            s.add(&g.key, Depth::Box, Shape::Rect { at, round: 2.0, fill: Some(Role::Paper.full()), stroke: None });
            s.add(&g.key, Depth::Box, Shape::Rect { at, round: 2.0, fill: Some(role.at(0.14)), stroke: line });
            s.line(&g.key, Depth::Front, p(x.at(g.median), y - 14.0), p(x.at(g.median), y + 14.0), stroke(role.full(), 2.6));
            for v in &g.outliers {
                s.add(&g.key, Depth::Box, Shape::Circle { at: p(x.at(*v), y), r: 3.0, fill: Some(Role::Paper.full()), stroke: line });
            }
        }
        put(&mut s, "", Depth::Zone, p(0.0, high + 64.0), "Box: the middle half · thick line: median · circles: far away", Look::Detail, Role::Soft.full(), Anchor::Start, WIDE);
        only_one_important(&mut s, &self.groups.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "groups", self.groups.len(), 10);
        s
    }
}

