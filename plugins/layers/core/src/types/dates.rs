use super::*;

data! {
    /// Work on a calendar.
    Gantt {
        groups: Vec<Phase>,
        /// A line at this day.
        #[serde(default)] today: Option<String>,
    }
    Phase {
        name: String,
        tasks: Vec<Task>,
    }
    Task {
        key: String,
        name: String,
        /// "2026-04-01"
        start: String,
        /// The last day. The same as the start for something that happens on one day, e.g. a release.
        end: String,
        #[serde(default)] important: bool,
    }
    /// What happened when, true to scale.
    Timeline {
        events: Vec<Event>,
    }
    Event {
        key: String,
        /// "2026", "2026-04" or "2026-04-01".
        date: String,
        name: String,
        #[serde(default)] detail: String,
        #[serde(default)] important: bool,
    }
    /// Places along a line, true to scale: a route, a pipe, a cable.
    Route {
        /// "km", "m".
        unit: String,
        /// From the beginning to the end.
        places: Vec<Place>,
        /// Things between the places.
        #[serde(default)] marks: Vec<Mark>,
        /// Parts that are drawn shorter than they are.
        #[serde(default)] breaks: Vec<Gap>,
    }
    Place {
        key: String,
        name: String,
        /// How far from the beginning.
        at: f64,
        #[serde(default)] kind: PlaceKind,
        #[serde(default)] important: bool,
    }
    Mark {
        name: String,
        at: f64,
        /// Not measured.
        #[serde(default)] about: bool,
    }
    Gap { from: f64, to: f64, }
}
choice! { PlaceKind { Station, Terminal, Junction } }

/// Days since 1 March of the year 0. From the year 1000 to 9999.
fn day(text: &str) -> Option<i64> {
    let parts: Vec<&str> = text.trim().split('-').collect();
    if parts.len() > 3 || parts.iter().any(|t| t.is_empty() || !t.bytes().all(|b| b.is_ascii_digit()) || t.len() > 4) || parts[0].len() != 4 {
        return None;
    }
    let part = |i: usize| parts.get(i).map_or(Some(1), |t| t.parse::<i64>().ok());
    let (y, m, d) = (part(0)?, part(1)?, part(2)?);
    let long = [31, if y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    (y >= 1000 && (1..=12).contains(&m) && d >= 1 && d <= long[m as usize - 1]).then(|| count(y, m, d))
}
fn count(y: i64, m: i64, d: i64) -> i64 {
    let (y, m) = if m > 2 { (y, m - 3) } else { (y - 1, m + 9) };
    365 * y + y / 4 - y / 100 + y / 400 + (153 * m + 2) / 5 + d - 1
}
/// Year, month, day.
fn date(days: i64) -> (i64, i64, i64) {
    let mut y = (days * 400 + 200) / 146_097;
    while count(y, 3, 1) > days {
        y -= 1;
    }
    while count(y + 1, 3, 1) <= days {
        y += 1;
    }
    let rest = days - count(y, 3, 1);
    let m = (5 * rest + 2) / 153;
    let d = rest - (153 * m + 2) / 5 + 1;
    if m < 10 { (y, m + 3, d) } else { (y + 1, m - 9, d) }
}
const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/// Lines for a calendar from `a` to `b`, at most 14.
fn calendar(a: i64, b: i64) -> Vec<(i64, String)> {
    let mut out: Vec<(i64, String)> = vec![];
    if b - a <= 98 {
        let step = [1, 2, 7, 14].into_iter().find(|s| (b - a) / s <= 14).unwrap_or(14);
        let mut last = 0;
        for d in (a..=b).step_by(step as usize) {
            let (_, m, x) = date(d);
            out.push((d, if m == last { x.to_string() } else { format!("{x} {}", MONTHS[m as usize - 1]) }));
            last = m;
        }
        return out;
    }
    let month = |d: i64| { let (y, m, _) = date(d); y * 12 + m - 1 };
    let (first, last) = (month(a), month(b));
    let step = [1, 2, 3, 6, 12, 24, 60, 120, 240, 600, 1200, 6000].into_iter().find(|s| (last - first) / s <= 13).unwrap_or(12000);
    let mut at = (first + step - 1) / step * step;
    if count(at / 12, at % 12 + 1, 1) < a {
        at += step;
    }
    while at <= last {
        let (y, m) = (at / 12, at % 12);
        out.push((count(y, m + 1, 1), if step >= 12 { y.to_string() } else if m < step || out.is_empty() { format!("{} {y}", MONTHS[m as usize]) } else { MONTHS[m as usize].into() }));
        at += step;
    }
    out
}
fn check_date(at: String, text: &str) -> Result<i64, Wrong> {
    day(text).ok_or_else(|| wrong(at, "This must be a day like \"2026-04-01\", a month like \"2026-04\", or a year."))
}
fn written(text: &str) -> String {
    let Some((y, m, d)) = day(text).map(date) else { return text.into() };
    match text.matches('-').count() {
        0 => y.to_string(),
        1 => format!("{} {y}", MONTHS[m as usize - 1]),
        _ => format!("{d} {} {y}", MONTHS[m as usize - 1]),
    }
}
impl Kind for Gantt {
    const ABOUT: &'static str = "Work on a calendar: what is done when, what overlaps, and the days that matter.";
    const RULES: &'static [&'static str] = &["Up to 15 tasks in 2 to 4 groups.", "`end` is the last day of work, not the day after.", "One task is important: the one that must not be late."];

    fn check(&self) -> Result<(), Wrong> {
        many("groups", &self.groups, 1, 30)?;
        let mut seen = HashSet::new();
        for (i, g) in self.groups.iter().enumerate() {
            many(&format!("groups[{i}].tasks"), &g.tasks, 1, 100)?;
            keyed(&format!("groups[{i}].tasks"), g.tasks.iter().map(|t| &*t.key), &mut seen)?;
            for (j, t) in g.tasks.iter().enumerate() {
                let at = |f: &str| format!("groups[{i}].tasks[{j}].{f}");
                if check_date(at("start"), &t.start)? > check_date(at("end"), &t.end)? {
                    return Err(wrong(at("end"), "The end is before the start."));
                }
            }
        }
        self.today.as_ref().map_or(Ok(()), |t| check_date("today".into(), t).map(drop))
    }
    fn draw(&self) -> Scene {
        const WIDE: f64 = 840.0;
        const ROW: f64 = 36.0;
        const TOP: f64 = 36.0;
        let mut s = Scene::default();
        let find = |t: &str| day(t).unwrap_or_default();
        let all = || self.groups.iter().flat_map(|g| &g.tasks);
        let first = all().map(|t| find(&t.start)).min().unwrap_or(0);
        let last = all().map(|t| find(&t.end)).max().unwrap_or(0) + 1;
        let x = |d: i64| (d - first) as f64 / (last - first) as f64 * WIDE;
        let side = grid(all().map(|t| Look::Body.width(&t.name).min(240.0)).fold(80.0, f64::max) + 32.0);
        let mut y = TOP + 8.0;
        let bottom = y + self.groups.iter().map(|g| 32.0 + ROW * g.tasks.len() as f64 + 12.0).sum::<f64>();
        let mut free = -100.0;
        for (d, name) in calendar(first, last - 1) {
            s.line("", Depth::Zone, p(x(d), TOP - 6.0), p(x(d), bottom), stroke(Role::Ink.at(0.1), 0.8));
            let w = Look::Detail.width(&name);
            if x(d) - w / 2.0 > free {
                put(&mut s, "", Depth::Zone, p(x(d), 14.0), &name, Look::Detail, Role::Muted.full(), Anchor::Middle, 100.0);
                free = x(d) + w / 2.0 + 8.0;
            }
        }
        for (i, g) in self.groups.iter().enumerate() {
            let high = 32.0 + ROW * g.tasks.len() as f64 + 4.0;
            s.add("", Depth::Back, Shape::Rect { at: Rect::new(-side, y, WIDE + side, high), round: 4.0, fill: Some(Role::Ink.at(0.03)), stroke: None });
            put(&mut s, &format!("group {i}"), Depth::Zone, p(-side + 12.0, y + 16.0), &g.name, Look::Label, Role::Soft.full(), Anchor::Start, side + 200.0);
            for (j, t) in g.tasks.iter().enumerate() {
                let m = y + 32.0 + ROW * (j as f64 + 0.5) - 4.0;
                let (a, b) = (find(&t.start), find(&t.end));
                s.name(&t.key, &t.name);
                put(&mut s, &t.key, Depth::Front, p(-side + 12.0, m), &t.name, Look::Body, Role::Ink.full(), Anchor::Start, side - 24.0);
                let days = format!("{} – {}", written(&t.start), written(&t.end));
                let (text, end) = if a == b {
                    let q = p((x(a) + x(a + 1)) / 2.0, m);
                    poly(&mut s, &t.key, Depth::Box, &[p(q.x, m - 9.0), p(q.x + 9.0, m), p(q.x, m + 9.0), p(q.x - 9.0, m)], true, Some(if t.important { Role::Accent } else { Role::Ink }.full()), None);
                    (written(&t.start), q.x + 9.0)
                } else {
                    plate(&mut s, &t.key, Rect::new(x(a), m - 11.0, (x(b + 1) - x(a)).max(2.0), 22.0), 3.0, Skin { fill: Role::Ink.at(0.14), line: Role::Ink.at(0.6), dash: "" }.or_focus(t.important));
                    (days, x(b + 1))
                };
                // The days are beside the bar, where there is room.
                let w = Look::Detail.width(&text) + 8.0;
                let role = if t.important { Role::Accent } else { Role::Soft };
                put(&mut s, &t.key, Depth::Front, p(end + 8.0, m), &text, Look::Detail, role.full(), Anchor::Start, w);
            }
            y += high + 8.0;
        }
        if let Some(d) = self.today.as_ref().map(|t| find(t)).filter(|d| *d >= first && *d <= last) {
            s.line("", Depth::Front, p(x(d), TOP), p(x(d), bottom), stroke(Role::Link.full(), 1.4));
            put(&mut s, "", Depth::Front, p(x(d), bottom + 12.0), "Today", Look::Label, Role::Link.full(), Anchor::Middle, 80.0);
        }
        only_one_important(&mut s, &all().filter(|t| t.important).map(|t| &*t.key).collect::<Vec<_>>());
        too_much(&mut s, "tasks", all().count(), 20);
        s
    }
}

/// Labels above (true) or below a line, so high that no label or stem meets another. The label begins at its stem and goes to the
/// right, so one that reaches over later ones must be higher than they are.
fn levels(xs: &[f64], wide: &[f64], both: bool) -> Vec<(bool, usize)> {
    let mut order: Vec<usize> = (0..xs.len()).collect();
    order.sort_by(|a, b| xs[*b].total_cmp(&xs[*a]).then(b.cmp(a)));
    let mut out = vec![(true, 0); xs.len()];
    let mut done: Vec<usize> = vec![];
    for (k, i) in order.into_iter().enumerate() {
        let level = |up: bool| done.iter().filter(|j| out[**j].0 == up && xs[**j] <= xs[i] + wide[i]).map(|j| out[*j].1 + 1).max().unwrap_or(0);
        let (a, b) = (level(true), if both { level(false) } else { usize::MAX });
        // If both sides are free they take turns.
        out[i] = if a < b || (a == b && k % 2 == 0) { (true, a) } else { (false, b) };
        done.push(i);
    }
    out
}
struct Flag<'a> {
    key: &'a str,
    x: f64,
    text: Stack,
    important: bool,
}
fn flags(s: &mut Scene, all: &[Flag], sides: &[(bool, usize)], start: f64) {
    let high = all.iter().map(|f| f.text.h).fold(0.0, f64::max) + 14.0;
    for (f, (up, level)) in all.iter().zip(sides) {
        let away = start + high * *level as f64;
        let top = if *up { -away - f.text.h } else { away };
        let role = if f.important { Role::Accent } else { Role::Ink };
        let end = if *up { top } else { top + f.text.h };
        s.line(f.key, Depth::Wire, p(f.x, 0.0), p(f.x, end), stroke(role.at(if f.important { 0.8 } else { 0.35 }), 1.0));
        f.text.draw(s, f.key, Depth::Front, f.x + 8.0, top, Anchor::Start);
    }
}
impl Kind for Timeline {
    const ABOUT: &'static str = "What happened when. The distances are true, so quiet and busy times can be seen.";
    const RULES: &'static [&'static str] = &["Up to 10 events.", "Write only as much of a date as is known: \"2026-04\" if the day does not matter.", "One or two are important."];

    fn check(&self) -> Result<(), Wrong> {
        many("events", &self.events, 1, 80)?;
        keyed("events", self.events.iter().map(|x| &*x.key), &mut HashSet::new())?;
        self.events.iter().enumerate().try_for_each(|(i, x)| check_date(format!("events[{i}].date"), &x.date).map(drop))
    }
    fn draw(&self) -> Scene {
        const WIDE: f64 = 920.0;
        let mut s = Scene::default();
        let days: Vec<i64> = self.events.iter().map(|x| day(&x.date).unwrap_or_default()).collect();
        let (a, b) = (days.iter().min().copied().unwrap_or(0), days.iter().max().copied().unwrap_or(0));
        let x = |d: i64| if a == b { WIDE / 2.0 } else { (d - a) as f64 / (b - a) as f64 * WIDE };
        s.line("", Depth::Wire, p(-24.0, 0.0), p(WIDE + 24.0, 0.0), stroke(Role::Ink.full(), 1.6));
        let all: Vec<Flag> = self.events.iter().zip(&days).map(|(e, d)| {
            let role = if e.important { Role::Accent } else { Role::Ink };
            Flag { key: &e.key, x: x(*d), text: stack(&[(&written(&e.date), Look::Detail, if e.important { role } else { Role::Soft }), (&e.name, Look::Name, role), (&e.detail, Look::Detail, Role::Muted)], 170.0, 2), important: e.important }
        }).collect();
        let sides = levels(&all.iter().map(|f| f.x).collect::<Vec<_>>(), &all.iter().map(|f| f.text.w + 20.0).collect::<Vec<_>>(), true);
        let mut free = -100.0;
        for (d, name) in calendar(a, b) {
            s.line("", Depth::Wire, p(x(d), -5.0), p(x(d), 5.0), stroke(Role::Ink.at(0.5), 1.0));
            // On a piece of paper, as stems go through here.
            let w = Look::Tag.width(&name) + 6.0;
            let at = x(d) - w / 2.0;
            if at > free && !all.iter().any(|f| f.x > at - 4.0 && f.x < at + w + 4.0) {
                put(&mut s, "", Depth::Zone, p(x(d), 14.0), &name, Look::Tag, Role::Soft.full(), Anchor::Middle, 100.0);
                free = at + w + 4.0;
            }
        }
        flags(&mut s, &all, &sides, 32.0);
        for (e, f) in self.events.iter().zip(&all) {
            s.name(&e.key, &e.name);
            let role = if e.important { Role::Accent } else { Role::Ink };
            s.add(&e.key, Depth::Box, Shape::Circle { at: p(f.x, 0.0), r: if e.important { 7.0 } else { 5.0 }, fill: Some(role.full()), stroke: stroke(Role::Paper.full(), 1.5) });
        }
        too_many_important(&mut s, &self.events.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "events", self.events.len(), 14);
        s
    }
}
impl Kind for Route {
    const ABOUT: &'static str = "Places along a route, a pipe or a cable, with true distances.";
    const RULES: &'static [&'static str] = &["`at` is always the distance from the beginning.", "Use a break if one part is much longer than all others. It is shown.", "Things between the places are marks."];

    fn check(&self) -> Result<(), Wrong> {
        many("places", &self.places, 2, 60)?;
        many("marks", &self.marks, 0, 60)?;
        many("breaks", &self.breaks, 0, 6)?;
        keyed("places", self.places.iter().map(|x| &*x.key), &mut HashSet::new())?;
        if let Some(i) = (1..self.places.len()).find(|i| self.places[*i].at <= self.places[i - 1].at) {
            return Err(wrong(format!("places[{i}].at"), "This must be farther than the place before."));
        }
        let (a, b) = (self.places[0].at, self.places[self.places.len() - 1].at);
        for (i, m) in self.marks.iter().enumerate() {
            if !(a..=b).contains(&m.at) || self.breaks.iter().any(|g| m.at > g.from && m.at < g.to) {
                return Err(wrong(format!("marks[{i}].at"), "This must be between the first and the last place, and not in a break."));
            }
        }
        for (i, g) in self.breaks.iter().enumerate() {
            let before = if i == 0 { a } else { self.breaks[i - 1].to };
            if g.from < before || g.to <= g.from || g.to > b || self.places.iter().any(|x| x.at > g.from && x.at < g.to) {
                return Err(wrong(format!("breaks[{i}]"), "A break goes from a smaller to a larger distance between two places, after the break before it."));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        use super::bar::{own_decimals, write_number};
        const WIDE: f64 = 920.0;
        const BREAK: f64 = 32.0;
        let mut s = Scene::default();
        let (a, b) = (self.places[0].at, self.places[self.places.len() - 1].at);
        let hidden = |v: f64| self.breaks.iter().map(|g| (v.min(g.to) - g.from).max(0.0)).sum::<f64>();
        let shown = b - a - hidden(b);
        let scale = (WIDE - BREAK * self.breaks.len() as f64) / shown.max(1e-9);
        let x = |v: f64| if shown <= 0.0 { (v - a) / (b - a) * WIDE } else { (v - a - hidden(v)) * scale + BREAK * self.breaks.iter().map(|g| ((v - g.from) / (g.to - g.from)).clamp(0.0, 1.0)).sum::<f64>() };
        let number = |v: f64| write_number(v, own_decimals(v).min(3));
        let unit = self.unit.trim();
        s.line("", Depth::Wire, p(0.0, 0.0), p(x(b), 0.0), stroke(Role::Ink.full(), 5.0));
        let up: Vec<Flag> = self.places.iter().map(|q| Flag { key: &q.key, x: x(q.at), text: stack(&[(&q.name, Look::Name, if q.important { Role::Accent } else { Role::Ink }), (&format!("{} {unit}", number(q.at)), Look::Detail, Role::Muted)], 160.0, 2), important: q.important }).collect();
        let down: Vec<Flag> = self.marks.iter().map(|q| Flag { key: "", x: x(q.at), text: stack(&[(&q.name, Look::Body, Role::Ink), (&format!("{}{} {unit}", if q.about { "about " } else { "" }, number(q.at)), Look::Detail, Role::Muted)], 160.0, 2), important: false }).collect();
        let level = |all: &[Flag]| levels(&all.iter().map(|f| f.x).collect::<Vec<_>>(), &all.iter().map(|f| f.text.w + 20.0).collect::<Vec<_>>(), false);
        flags(&mut s, &up, &level(&up), 24.0);
        let below: Vec<(bool, usize)> = level(&down).into_iter().map(|l| (false, l.1)).collect();
        flags(&mut s, &down, &below, 24.0);
        for (q, f) in self.places.iter().zip(&up) {
            s.name(&q.key, &q.name);
            let role = if q.important { Role::Accent } else { Role::Ink };
            let (at, line) = (p(f.x, 0.0), stroke(role.full(), 2.0));
            match q.kind {
                PlaceKind::Station => s.add(&q.key, Depth::Box, Shape::Circle { at, r: 7.0, fill: Some(Role::Paper.full()), stroke: line }),
                PlaceKind::Terminal => s.add(&q.key, Depth::Box, Shape::Rect { at: Rect::new(at.x - 7.0, -7.0, 14.0, 14.0), round: 1.0, fill: Some(role.full()), stroke: line }),
                PlaceKind::Junction => poly(&mut s, &q.key, Depth::Box, &[p(at.x, -9.0), p(at.x + 9.0, 0.0), p(at.x, 9.0), p(at.x - 9.0, 0.0)], true, Some(Role::Paper.full()), line),
            }
        }
        for (q, f) in self.marks.iter().zip(&down) {
            s.add("", Depth::Box, Shape::Circle { at: p(f.x, 0.0), r: 4.0, fill: Some(if q.about { Role::Paper } else { Role::Ink }.full()), stroke: stroke(Role::Paper.full(), 1.0) });
            if q.about {
                s.add("", Depth::Box, Shape::Circle { at: p(f.x, 0.0), r: 3.5, fill: None, stroke: stroke(Role::Ink.full(), 1.2) });
            }
        }
        for g in &self.breaks {
            let m = (x(g.from) + x(g.to)) / 2.0;
            s.add("", Depth::Label, Shape::Rect { at: Rect::new(m - 5.0, -10.0, 10.0, 20.0), round: 0.0, fill: Some(Role::Paper.full()), stroke: None });
            for off in [-5.0, 5.0] {
                s.line("", Depth::Label, p(m + off - 4.0, 9.0), p(m + off + 4.0, -9.0), stroke(Role::Ink.full(), 1.2));
            }
        }
        if !self.breaks.is_empty() {
            let left = self.breaks.iter().map(|g| format!("{}–{} {unit}", number(g.from), number(g.to))).collect::<Vec<_>>().join(", ");
            let y = s.bounds().bottom() + 24.0;
            put(&mut s, "", Depth::Zone, p(0.0, y), &format!("Not to scale: {left}"), Look::Detail, Role::Soft.full(), Anchor::Start, WIDE);
        }
        too_many_important(&mut s, &self.places.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "places", self.places.len(), 12);
        s
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn days_and_dates_are_the_same() {
        let mut last = day("1000-01-01").unwrap() - 1;
        for i in 0..300_000 {
            let d = last + 1;
            let (y, m, x) = date(d);
            assert_eq!(day(&format!("{y:04}-{m:02}-{x:02}")), Some(d), "{i}");
            last = d;
        }
        assert_eq!(day("2026-03-01").unwrap() - day("2026-02-28").unwrap(), 1);
        assert_eq!(day("2024-03-01").unwrap() - day("2024-02-28").unwrap(), 2);
        assert_eq!(day("2026-04"), day("2026-04-01"));
        for bad in ["", "26", "2026-13", "2026-02-29", "2026-2-x", "2026-01-01-01", "-2026", "0999"] {
            assert_eq!(day(bad), None, "{bad}");
        }
        for (a, b) in [("2026-01-01", "2026-01-01"), ("2026-01-05", "2026-03-20"), ("2025-11-30", "2027-02-01"), ("1000", "9999-12-31"), ("2026-01-31", "2026-06-01")] {
            let (a, b) = (day(a).unwrap(), day(b).unwrap());
            let all = calendar(a, b);
            assert!(!all.is_empty() && all.len() <= 16 && all.iter().all(|d| d.0 >= a && d.0 <= b), "{all:?}");
        }
    }
}

