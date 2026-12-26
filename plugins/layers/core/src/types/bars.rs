use super::{chart::*, *};

data! {
    /// Several numbers for each thing or time.
    Grouped {
        /// What the numbers are.
        #[serde(default)] unit: String,
        /// What each number of a group is, 2 to 4, e.g. years.
        series: Vec<Series>,
        groups: Vec<Group2>,
    }
    Series {
        name: String,
        #[serde(default)] important: bool,
    }
    Group2 {
        name: String,
        /// One for each of the series, in the same order.
        values: Vec<f64>,
    }
    /// Two numbers for each thing, and how far they are apart.
    Dumbbell {
        #[serde(default)] unit: String,
        /// What the two numbers are, e.g. "2025" and "2026".
        from: String,
        to: String,
        rows: Vec<Row>,
    }
    Row {
        key: String,
        name: String,
        from: f64,
        to: f64,
        #[serde(default)] important: bool,
    }
    /// From one total to another, step by step.
    Waterfall {
        #[serde(default)] unit: String,
        steps: Vec<Step>,
    }
    Step {
        key: String,
        name: String,
        /// How much it changes. For a total: how much there is.
        value: f64,
        /// The first one, the last one, or one in between.
        #[serde(default)] total: bool,
        #[serde(default)] important: bool,
    }
}
same_data! { Stacked(Grouped); }
const HIGH: f64 = 380.0;
impl Grouped {
    fn paint(&self, stacked: bool) -> Scene {
        let mut s = Scene::default();
        let sum = |g: &Group2| g.values.iter().sum::<f64>();
        let y = if stacked { Axis::new(ticks(self.groups.iter().map(sum), true), HIGH, true) } else { Axis::new(ticks(self.groups.iter().flat_map(|g| g.values.clone()), true), HIGH, true) };
        let count = self.series.len() as f64;
        let bar = if stacked { 72.0 } else { (120.0 / count).clamp(22.0, 44.0) };
        let inside = if stacked { bar } else { bar * count };
        let pitch = (inside + 36.0).max(88.0);
        let wide = pitch * self.groups.len() as f64;
        y.draw(&mut s, wide, &self.unit);
        for (i, g) in self.groups.iter().enumerate() {
            let left = pitch * i as f64 + (pitch - inside) / 2.0;
            let key = format!("group {i}");
            s.name(&key, &g.name);
            let mut from = 0.0;
            for (j, v) in g.values.iter().enumerate() {
                let color = series(j, self.series[j].important);
                let (a, b) = if stacked { (from, from + v) } else { (0.0, *v) };
                from = b;
                let x = left + if stacked { 0.0 } else { bar * j as f64 };
                let (top, low) = (y.at(a).min(y.at(b)), y.at(a).max(y.at(b)));
                let at = Rect::new(x + if stacked { 0.0 } else { 1.0 }, top, bar - if stacked { 0.0 } else { 2.0 }, low - top);
                s.add(&key, Depth::Box, Shape::Rect { at, round: 0.0, fill: Some(color), stroke: if stacked { stroke(Role::Paper.full(), 1.0) } else { None } });
                let text = number(*v);
                if !stacked && Look::Detail.width(&text) <= bar - 2.0 {
                    put(&mut s, &key, Depth::Front, p(x + bar / 2.0, if *v < 0.0 { low + 9.0 } else { top - 9.0 }), &text, Look::Detail, Role::Muted.full(), Anchor::Middle, bar);
                }
            }
            if stacked {
                put(&mut s, &key, Depth::Front, p(left + bar / 2.0, y.at(sum(g)) - 10.0), &number(sum(g)), Look::Detail, Role::Ink.full(), Anchor::Middle, pitch);
            }
            let t = stack(&[(&g.name, Look::Body, Role::Ink)], pitch - 10.0, 2);
            t.draw(&mut s, &key, Depth::Front, pitch * (i as f64 + 0.5), HIGH + 12.0, Anchor::Middle);
        }
        s.line("", Depth::Front, p(0.0, y.at(0.0)), p(wide, y.at(0.0)), stroke(Role::Ink.at(0.4), 1.0));
        let names: Vec<(&str, Color)> = self.series.iter().enumerate().map(|(i, x)| (&*x.name, series(i, x.important))).collect();
        legend(&mut s, 0.0, HIGH + 72.0, wide.max(400.0), &names);
        too_much(&mut s, "groups", self.groups.len(), 8);
        too_much(&mut s, "series", self.series.len(), if stacked { 5 } else { 4 });
        s
    }
}
impl Kind for Grouped {
    const ABOUT: &'static str = "Two to four numbers for each thing beside each other, e.g. two years for each country.";
    const RULES: &'static [&'static str] = &["At most 4 series and 8 groups.", "One series is important, usually the newest.", "If the total matters more, use the stacked form. The data are the same."];

    fn check(&self) -> Result<(), Wrong> {
        many("series", &self.series, 1, 8)?;
        many("groups", &self.groups, 1, 40)?;
        for (i, g) in self.groups.iter().enumerate() {
            if g.values.len() != self.series.len() {
                return Err(wrong(format!("groups[{i}].values"), format!("There must be {} numbers, one for each of the series.", self.series.len())));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        self.paint(false)
    }
}
impl Kind for Stacked {
    const ABOUT: &'static str = "What a total consists of, and how it changes. The parts lie on each other.";
    const RULES: &'static [&'static str] = &["At most 5 parts. The one that matters is first, at the bottom, where it can be compared.", "Only parts that add up to a real total, none below 0."];

    fn check(&self) -> Result<(), Wrong> {
        self.0.check()?;
        for (i, g) in self.0.groups.iter().enumerate() {
            g.values.iter().enumerate().try_for_each(|(j, v)| at_least(format!("groups[{i}].values[{j}]"), *v, 0.0))?;
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        self.0.paint(true)
    }
}
impl Kind for Dumbbell {
    const ABOUT: &'static str = "The distance between two numbers for each thing: before and after, plan and reality.";
    const RULES: &'static [&'static str] = &["Up to 12 rows, sorted by what matters.", "Both numbers have the same unit.", "One row is important: the largest change."];

    fn check(&self) -> Result<(), Wrong> {
        many("rows", &self.rows, 1, 60)?;
        keyed("rows", self.rows.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        const WIDE: f64 = 680.0;
        const ROW: f64 = 40.0;
        let mut s = Scene::default();
        let x = Axis::new(ticks(self.rows.iter().flat_map(|r| [r.from, r.to]), false), WIDE, false);
        let high = ROW * self.rows.len() as f64;
        x.draw(&mut s, high, &self.unit);
        // The names are left of the leftmost number.
        let left = self.rows.iter().map(|r| x.at(r.from.min(r.to)) - 12.0 - Look::Detail.width(&number(r.from.min(r.to)))).fold(0.0, f64::min) - 20.0;
        for (i, r) in self.rows.iter().enumerate() {
            let y = ROW * (i as f64 + 0.5);
            let role = if r.important { Role::Accent } else { Role::Ink };
            let (a, b) = (x.at(r.from), x.at(r.to));
            s.name(&r.key, &r.name);
            put(&mut s, &r.key, Depth::Front, p(left, y), &r.name, Look::Body, role.full(), Anchor::End, 220.0);
            s.line(&r.key, Depth::Wire, p(a, y), p(b, y), stroke(role.at(0.45), 3.0));
            s.add(&r.key, Depth::Box, Shape::Circle { at: p(a, y), r: 6.0, fill: Some(Role::Paper.full()), stroke: stroke(role.full(), 1.6) });
            s.add(&r.key, Depth::Box, Shape::Circle { at: p(b, y), r: 6.0, fill: Some(role.full()), stroke: stroke(role.full(), 1.6) });
            // The numbers are outside of the two.
            for (v, at, left) in [(r.from, a, r.from <= r.to), (r.to, b, r.from > r.to)] {
                put(&mut s, &r.key, Depth::Front, p(if left { at - 12.0 } else { at + 12.0 }, y), &number(v), Look::Detail, Role::Muted.full(), if left { Anchor::End } else { Anchor::Start }, 120.0);
            }
        }
        let y = high + 68.0;
        for (i, (name, full)) in [(&self.from, false), (&self.to, true)].into_iter().enumerate() {
            let x = i as f64 * 200.0;
            s.add("", Depth::Zone, Shape::Circle { at: p(x + 6.0, y), r: 5.0, fill: Some(if full { Role::Ink } else { Role::Paper }.full()), stroke: stroke(Role::Ink.full(), 1.4) });
            put(&mut s, "", Depth::Zone, p(x + 20.0, y), name, Look::Detail, Role::Muted.full(), Anchor::Start, 170.0);
        }
        only_one_important(&mut s, &self.rows.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "rows", self.rows.len(), 14);
        s
    }
}
impl Kind for Waterfall {
    const ABOUT: &'static str = "How one total becomes another: which steps add, which take away.";
    const RULES: &'static [&'static str] = &["The first step is a total, usually also the last.", "A total in between must fit the steps before it. If not, you are told.", "One step is important: the largest, or the one to decide."];

    fn check(&self) -> Result<(), Wrong> {
        many("steps", &self.steps, 1, 40)?;
        keyed("steps", self.steps.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        const PITCH: f64 = 112.0;
        const BAR: f64 = 68.0;
        let mut s = Scene::default();
        let mut now = 0.0;
        let mut bars = vec![];
        for x in &self.steps {
            if x.total {
                if !bars.is_empty() && (now - x.value).abs() > now.abs().max(x.value.abs()) * 0.001 + 1e-9 {
                    s.find("sum_is_wrong", &[&x.key], format!("The steps before \"{}\" add up to {}, not {}.", x.name, number(now), number(x.value)));
                }
                bars.push((0.0, x.value));
                now = x.value;
            } else {
                bars.push((now, now + x.value));
                now += x.value;
            }
        }
        let y = Axis::new(ticks(bars.iter().flat_map(|b| [b.0, b.1]), true), HIGH, true);
        let wide = PITCH * bars.len() as f64;
        y.draw(&mut s, wide, &self.unit);
        for (i, (x, (a, b))) in self.steps.iter().zip(&bars).enumerate() {
            let left = PITCH * i as f64 + (PITCH - BAR) / 2.0;
            let (top, low) = (y.at(*a).min(y.at(*b)), y.at(*a).max(y.at(*b)));
            let color = if x.important { Role::Accent.at(0.85) } else if x.total { Role::Ink.at(0.75) } else if x.value < 0.0 { Role::Link.at(0.6) } else { Role::Muted.at(0.5) };
            s.name(&x.key, &x.name);
            s.add(&x.key, Depth::Box, Shape::Rect { at: Rect::new(left, top, BAR, (low - top).max(1.0)), round: 0.0, fill: Some(color), stroke: None });
            if i + 1 < bars.len() {
                s.line("", Depth::Wire, p(left + BAR, y.at(*b)), p(left + PITCH, y.at(*b)), dashed(Role::Ink.at(0.4), 1.0, "3,3"));
            }
            let text = if x.total { number(x.value) } else { format!("{}{}", if x.value > 0.0 { "+" } else { "" }, number(x.value)) };
            put(&mut s, &x.key, Depth::Front, p(left + BAR / 2.0, top - 10.0), &text, Look::Detail, if x.important { Role::Accent } else { Role::Ink }.full(), Anchor::Middle, PITCH - 8.0);
            let t = stack(&[(&x.name, Look::Body, if x.important { Role::Accent } else { Role::Ink })], PITCH - 10.0, 2);
            t.draw(&mut s, &x.key, Depth::Front, left + BAR / 2.0, HIGH + 12.0, Anchor::Middle);
        }
        s.line("", Depth::Front, p(0.0, y.at(0.0)), p(wide, y.at(0.0)), stroke(Role::Ink.at(0.4), 1.0));
        legend(&mut s, 0.0, HIGH + 72.0, wide.max(400.0), &[("Total", Role::Ink.at(0.75)), ("Adds", Role::Muted.at(0.5)), ("Takes away", Role::Link.at(0.6))]);
        only_one_important(&mut s, &self.steps.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "steps", self.steps.len(), 10);
        s
    }
}

