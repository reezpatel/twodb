use super::{chart::*, *};

data! {
    /// Parts of a whole as areas.
    Treemap {
        #[serde(default)] unit: String,
        items: Vec<Piece>,
    }
    Piece {
        key: String,
        name: String,
        value: f64,
        #[serde(default)] important: bool,
    }
    /// Two kinds of parts at once: the width of a column is its share, and in it are the shares of the second kind.
    Marimekko {
        #[serde(default)] unit: String,
        /// The second kind, from the bottom to the top.
        parts: Vec<String>,
        columns: Vec<Column>,
    }
    Column {
        name: String,
        /// One for each of the parts.
        values: Vec<f64>,
        /// The name of the part in it that matters most.
        #[serde(default)] important: Option<String>,
    }
    /// A number for each pair of row and column, as a shade.
    Heatmap {
        /// What the numbers are.
        #[serde(default)] unit: String,
        columns: Vec<String>,
        rows: Vec<Row>,
    }
    Row {
        name: String,
        /// One for each column. `null` if it is not known.
        values: Vec<Option<f64>>,
        /// Which column, counted from 0, matters most in this row.
        #[serde(default)] important: Option<f64>,
    }
    /// Small squares, each of which is one of the whole.
    UnitGrid {
        /// What one square is: "1 check", "1% of users".
        unit: String,
        groups: Vec<Count>,
    }
    Count {
        name: String,
        /// How many squares, a whole number. All together at most 1000.
        count: f64,
        #[serde(default)] important: bool,
    }
}
const WIDE: f64 = 880.0;
const HIGH: f64 = 460.0;

/// Areas in rows that are as square as possible, the largest first.
fn squares(values: &[f64], at: Rect) -> Vec<Rect> {
    let total: f64 = values.iter().sum();
    let scale = at.w * at.h / total;
    let mut order: Vec<usize> = (0..values.len()).collect();
    order.sort_by(|a, b| values[*b].total_cmp(&values[*a]).then(a.cmp(b)));
    let mut out = vec![Rect::default(); values.len()];
    let mut free = at;
    let mut i = 0;
    while i < order.len() {
        let side = free.w.min(free.h).max(0.01);
        let worst = |row: &[usize]| {
            let sum: f64 = row.iter().map(|k| values[*k] * scale).sum();
            row.iter().map(|k| { let a = values[*k] * scale; (side * side * a / (sum * sum)).max(sum * sum / (side * side * a)) }).fold(0.0, f64::max)
        };
        let mut end = i + 1;
        while end < order.len() && worst(&order[i..=end]) <= worst(&order[i..end]) {
            end += 1;
        }
        let row = &order[i..end];
        let thick = (row.iter().map(|k| values[*k] * scale).sum::<f64>() / side).min(free.w.max(free.h));
        let mut along = 0.0;
        for k in row {
            let long = values[*k] * scale / thick.max(1e-9);
            out[*k] = if free.w >= free.h { Rect::new(free.x, free.y + along, thick, long) } else { Rect::new(free.x + along, free.y, long, thick) };
            along += long;
        }
        free = if free.w >= free.h { Rect::new(free.x + thick, free.y, (free.w - thick).max(0.0), free.h) } else { Rect::new(free.x, free.y + thick, free.w, (free.h - thick).max(0.0)) };
        i = end;
    }
    out
}
/// Texts in an area. False if there is no room for them.
fn inside(s: &mut Scene, key: &str, at: Rect, name: &str, detail: &str, role: Role) -> bool {
    let t = stack(&[(name, Look::Name, role), (detail, Look::Detail, if role == Role::Ink { Role::Muted } else { role })], at.w - 20.0, 2);
    let fits = !t.cut && at.w > 48.0 && t.h + 16.0 <= at.h && t.w + 16.0 <= at.w;
    if fits {
        t.draw(s, key, Depth::Front, at.x + 10.0, at.y + 8.0, Anchor::Start);
    }
    fits
}
fn percent(v: f64) -> String {
    let v = v * 100.0;
    if v > 0.0 && v < 0.1 { "below 0.1%".into() } else { format!("{}%", super::bar::write_number(v, usize::from(v < 10.0))) }
}
/// Those without room, below the chart.
fn left_out(s: &mut Scene, all: &[String], y: f64) {
    if !all.is_empty() {
        let t = stack(&[(&format!("Too small for a name: {}", all.join(", ")), Look::Detail, Role::Muted)], WIDE, 6);
        t.draw(s, "", Depth::Zone, 0.0, y, Anchor::Start);
    }
}
impl Kind for Treemap {
    const ABOUT: &'static str = "What a whole consists of, if there are many parts of very different size.";
    const RULES: &'static [&'static str] = &["5 to 20 parts of one whole, all above 0.", "Put tiny ones together as \"Other\".", "The shares are calculated for you."];

    fn check(&self) -> Result<(), Wrong> {
        many("items", &self.items, 1, 200)?;
        for (i, x) in self.items.iter().enumerate() {
            if x.value < 1e-9 {
                return Err(wrong(format!("items[{i}].value"), "This must be more than 0."));
            }
        }
        keyed("items", self.items.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let values: Vec<f64> = self.items.iter().map(|x| x.value).collect();
        let total: f64 = values.iter().sum();
        let most = values.iter().copied().fold(0.0, f64::max);
        let mut small = vec![];
        for (x, at) in self.items.iter().zip(squares(&values, Rect::new(0.0, 0.0, WIDE, HIGH))) {
            let role = if x.important { Role::Accent } else { Role::Ink };
            s.name(&x.key, &x.name);
            let fill = role.at(if x.important { 0.22 } else { 0.05 + 0.12 * x.value / most });
            s.add(&x.key, Depth::Box, Shape::Rect { at, round: 0.0, fill: Some(fill), stroke: stroke(Role::Paper.full(), 2.0) });
            let detail = format!("{} {} · {}", number(x.value), self.unit.trim(), percent(x.value / total));
            if !inside(&mut s, &x.key, at, &x.name, &detail, role) {
                small.push(format!("{} ({})", x.name.trim(), percent(x.value / total)));
            }
        }
        left_out(&mut s, &small, HIGH + 16.0);
        only_one_important(&mut s, &self.items.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "parts", self.items.len(), 24);
        s
    }
}
impl Kind for Marimekko {
    const ABOUT: &'static str = "A whole by two kinds of parts at once, e.g. sales by country and by product. Every area is a true share.";
    const RULES: &'static [&'static str] = &["Up to 6 columns and 4 parts.", "Sort the columns by size.", "One area is important."];

    fn check(&self) -> Result<(), Wrong> {
        many("parts", &self.parts, 1, 12)?;
        many("columns", &self.columns, 1, 30)?;
        for (i, c) in self.columns.iter().enumerate() {
            if c.values.len() != self.parts.len() {
                return Err(wrong(format!("columns[{i}].values"), format!("There must be {} numbers, one for each part.", self.parts.len())));
            }
            c.values.iter().enumerate().try_for_each(|(j, v)| at_least(format!("columns[{i}].values[{j}]"), *v, 0.0))?;
            if c.values.iter().sum::<f64>() < 1e-9 {
                return Err(wrong(format!("columns[{i}].values"), "At least one must be more than 0."));
            }
            if let Some(k) = c.important.as_ref().filter(|k| !self.parts.contains(k)) {
                return Err(unknown(format!("columns[{i}].important"), k, self.parts.iter().map(|x| &**x)));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let total: f64 = self.columns.iter().flat_map(|c| &c.values).sum();
        let shades = |j: usize| [Role::Ink.at(0.24), Role::Link.at(0.3), Role::Muted.at(0.14), Role::Link.at(0.14), Role::Ink.at(0.1), Role::Soft.at(0.3)][j % 6];
        let mut x = 0.0;
        let mut important = vec![];
        let mut names = vec![];
        for (i, c) in self.columns.iter().enumerate() {
            let sum: f64 = c.values.iter().sum();
            let w = sum / total * WIDE;
            let key = format!("column {i}");
            s.name(&key, &c.name);
            let mut y = HIGH;
            for (j, v) in c.values.iter().enumerate() {
                let h = v / sum * HIGH;
                y -= h;
                let special = c.important.as_ref() == Some(&self.parts[j]);
                let at = Rect::new(x, y, w, h);
                s.add(&key, Depth::Box, Shape::Rect { at, round: 0.0, fill: Some(if special { Role::Accent.at(0.4) } else { shades(j) }), stroke: stroke(Role::Paper.full(), 2.0) });
                inside(&mut s, &key, at, &percent(v / sum), &number(*v), if special { Role::Accent } else { Role::Ink });
                if special {
                    important.push(key.clone());
                }
            }
            names.push((x + w / 2.0, w, key, c.name.clone(), percent(sum / total)));
            x += w;
        }
        let mut small = vec![];
        for (x, w, key, name, share) in names {
            let t = stack(&[(&name, Look::Name, Role::Ink), (&share, Look::Detail, Role::Muted)], w - 6.0, 2);
            if !t.cut && t.w <= w - 4.0 {
                t.draw(&mut s, &key, Depth::Front, x, HIGH + 10.0, Anchor::Middle);
            } else {
                small.push(format!("{} ({share})", name.trim()));
            }
        }
        let y = s.bounds().bottom().max(HIGH + 20.0) + 28.0;
        legend(&mut s, 0.0, y, WIDE, &self.parts.iter().enumerate().map(|(j, x)| (&**x, shades(j))).collect::<Vec<_>>());
        let y = s.bounds().bottom() + 12.0;
        left_out(&mut s, &small, y);
        put(&mut s, "", Depth::Zone, p(0.0, -16.0), &format!("{} {}", number(total), self.unit.trim()), Look::Label, Role::Muted.full(), Anchor::Start, WIDE);
        only_one_important(&mut s, &important.iter().map(|k| &**k).collect::<Vec<_>>());
        too_much(&mut s, "columns", self.columns.len(), 8);
        s
    }
}
impl Kind for Heatmap {
    const ABOUT: &'static str = "Where in a table the large numbers are: errors by service and week, load by day and hour.";
    const RULES: &'static [&'static str] = &["The darker, the more.", "Rows in an order that says something, e.g. by their sum.", "One field is important: the one to explain."];

    fn check(&self) -> Result<(), Wrong> {
        many("columns", &self.columns, 1, 60)?;
        many("rows", &self.rows, 1, 60)?;
        for (i, r) in self.rows.iter().enumerate() {
            if r.values.len() != self.columns.len() {
                return Err(wrong(format!("rows[{i}].values"), format!("There must be {} numbers, one for each column.", self.columns.len())));
            }
            if r.important.is_some_and(|c| c.fract() != 0.0 || c < 0.0 || c >= self.columns.len() as f64) {
                return Err(wrong(format!("rows[{i}].important"), format!("This must be a column from 0 to {}.", self.columns.len() - 1)));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        const ROW: f64 = 40.0;
        let mut s = Scene::default();
        let known = || self.rows.iter().flat_map(|r| r.values.iter().flatten().copied());
        let (low, high) = known().fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(v), b.max(v)));
        let widest = known().map(|v| Look::Detail.width(&number(v))).fold(0.0, f64::max).min(100.0) + 12.0;
        let w = (760.0 / self.columns.len() as f64).clamp(28.0, 112.0);
        let numbers = widest <= w;
        let mut important = vec![];
        for (i, r) in self.rows.iter().enumerate() {
            let y = ROW * i as f64;
            let key = format!("row {i}");
            s.name(&key, &r.name);
            put(&mut s, &key, Depth::Front, p(-14.0, y + ROW / 2.0), &r.name, Look::Body, Role::Ink.full(), Anchor::End, 220.0);
            for (j, v) in r.values.iter().enumerate() {
                let at = Rect::new(w * j as f64 + 1.0, y + 1.0, w - 2.0, ROW - 2.0);
                let special = r.important == Some(j as f64);
                let part = v.map(|v| if high > low { (v - low) / (high - low) } else { 0.5 });
                let role = if special { Role::Accent } else { Role::Ink };
                // Never so dark that the number cannot be read.
                s.add(&key, Depth::Box, Shape::Rect { at, round: 2.0, fill: part.map(|part| role.at(if special { 0.25 } else { 0.03 + 0.3 * part })), stroke: if special { stroke(role.full(), 1.6) } else { part.is_none().then(|| dashed(Role::Ink.at(0.2), 0.8, "3,3")).flatten() } });
                if numbers || special {
                    put(&mut s, &key, Depth::Front, at.middle(), &v.map_or("–".into(), number), Look::Detail, if special { Role::Accent } else { Role::Ink }.full(), Anchor::Middle, w.max(60.0));
                }
                if special {
                    important.push(key.clone());
                }
            }
        }
        let bottom = ROW * self.rows.len() as f64;
        below(&mut s, &(0..self.columns.len()).map(|j| w * (j as f64 + 0.5)).collect::<Vec<_>>(), &self.columns, bottom + 14.0);
        if high >= low {
            let y = bottom + 44.0;
            let from = number(low);
            let x = Look::Detail.width(&from) + 10.0;
            put(&mut s, "", Depth::Zone, p(0.0, y), &from, Look::Detail, Role::Muted.full(), Anchor::Start, 200.0);
            for k in 0..6 {
                s.add("", Depth::Zone, Shape::Rect { at: Rect::new(x + 22.0 * f64::from(k), y - 6.0, 20.0, 12.0), round: 1.0, fill: Some(Role::Ink.at(0.03 + 0.06 * f64::from(k))), stroke: None });
            }
            put(&mut s, "", Depth::Zone, p(x + 142.0, y), &format!("{} {}", number(high), self.unit.trim()), Look::Detail, Role::Muted.full(), Anchor::Start, 400.0);
        }
        too_many_important(&mut s, &important.iter().map(|k| &**k).collect::<Vec<_>>());
        s
    }
}
impl Kind for UnitGrid {
    const ABOUT: &'static str = "How many of how many, with a square for each one. More honest than a pie, and easier to remember than a number.";
    const RULES: &'static [&'static str] = &["100 squares are best: then one is a percent.", "2 to 4 groups. The first is the message.", "Say in the unit what one square is."];

    fn check(&self) -> Result<(), Wrong> {
        many("groups", &self.groups, 1, 8)?;
        for (i, g) in self.groups.iter().enumerate() {
            if g.count.fract() != 0.0 || g.count < 0.0 {
                return Err(wrong(format!("groups[{i}].count"), "This must be a whole number, not below 0."));
            }
        }
        let all: f64 = self.groups.iter().map(|g| g.count).sum();
        if !(1.0..=1000.0).contains(&all) { Err(wrong("groups", format!("All together from 1 to 1000 squares, not {all}. Let one square be more."))) } else { Ok(()) }
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let total = self.groups.iter().map(|g| g.count).sum::<f64>();
        let across = if total <= 100.0 { 10 } else if total <= 400.0 { 20 } else { 40 };
        let size = 360.0 / across as f64;
        let owner = |k: usize| { let mut end = 0.0; self.groups.iter().position(|g| { end += g.count; (k as f64) < end }).unwrap_or(0) };
        let color = |i: usize| if self.groups[i].important { Role::Accent.full() } else { [Role::Ink.at(0.7), Role::Ink.at(0.12), Role::Link.at(0.6), Role::Muted.at(0.4), Role::Soft.at(0.25)][i % 5] };
        for k in 0..total as usize {
            let (x, y) = ((k % across) as f64 * size, (k / across) as f64 * size);
            let i = owner(k);
            s.add(&format!("group {i}"), Depth::Box, Shape::Rect { at: Rect::new(x + size * 0.08, y + size * 0.08, size * 0.84, size * 0.84), round: size * 0.08, fill: Some(color(i)), stroke: None });
        }
        let mut y = 4.0;
        for (i, g) in self.groups.iter().enumerate() {
            let key = format!("group {i}");
            s.name(&key, &g.name);
            s.add(&key, Depth::Box, Shape::Rect { at: Rect::new(408.0, y + 4.0, 16.0, 16.0), round: 2.0, fill: Some(color(i)), stroke: None });
            let t = stack(&[(&format!("{} · {}", number(g.count), percent(g.count / total)), Look::Large, if g.important { Role::Accent } else { Role::Ink }), (&g.name, Look::Body, Role::Muted)], 260.0, 3);
            t.draw(&mut s, &key, Depth::Front, 436.0, y, Anchor::Start);
            y += t.h + 20.0;
        }
        put(&mut s, "", Depth::Zone, p(436.0, y + 10.0), &format!("One square: {}", self.unit.trim()), Look::Detail, Role::Soft.full(), Anchor::Start, 300.0);
        let important: Vec<String> = (0..self.groups.len()).filter(|i| self.groups[*i].important).map(|i| format!("group {i}")).collect();
        only_one_important(&mut s, &important.iter().map(|k| &**k).collect::<Vec<_>>());
        s
    }
}

