use super::*;

data! {
    /// Work and what must be finished before it. All times are calculated.
    Schedule {
        /// "days", "h".
        unit: String,
        /// A task is always after those it waits for.
        tasks: Vec<Task>,
    }
    Task {
        key: String,
        name: String,
        /// How long it takes.
        duration: f64,
        /// The keys of the tasks that must be finished first.
        #[serde(default)] after: Vec<String>,
    }
}
impl Schedule {
    fn keys(&self) -> Vec<&str> {
        self.tasks.iter().map(|t| &*t.key).collect()
    }
    /// Earliest and latest start of each, and the end of everything.
    fn times(&self) -> (Vec<f64>, Vec<f64>, f64) {
        let keys = self.keys();
        let find = |k: &str| index(keys.iter().copied(), k);
        let mut early = vec![0.0_f64; self.tasks.len()];
        for (i, t) in self.tasks.iter().enumerate() {
            early[i] = t.after.iter().map(|k| find(k)).map(|j| early[j] + self.tasks[j].duration).fold(0.0, f64::max);
        }
        let end = early.iter().zip(&self.tasks).map(|(e, t)| e + t.duration).fold(0.0, f64::max);
        let mut late: Vec<f64> = self.tasks.iter().map(|t| end - t.duration).collect();
        for i in (0..self.tasks.len()).rev() {
            for k in &self.tasks[i].after {
                let j = find(k);
                late[j] = late[j].min(late[i] - self.tasks[j].duration);
            }
        }
        (early, late, end)
    }
}
fn number(v: f64) -> String {
    let v = (v * 100.0).round() / 100.0;
    if v == 0.0 { "0".into() } else { v.to_string() }
}
impl Kind for Schedule {
    const ABOUT: &'static str = "Which work decides when a project is finished, and where there is time to spare.";
    const RULES: &'static [&'static str] = &["Only durations and what waits for what. Early and late times are calculated.", "Tasks without spare time are marked by themselves: the critical path.", "For dates in a calendar use a Gantt chart."];

    fn check(&self) -> Result<(), Wrong> {
        many("tasks", &self.tasks, 1, 150)?;
        keyed("tasks", self.tasks.iter().map(|t| &*t.key), &mut HashSet::new())?;
        for (i, t) in self.tasks.iter().enumerate() {
            if !(0.0..=1e6).contains(&t.duration) {
                return Err(wrong(format!("tasks[{i}].duration"), "This must be from 0 to 1000000."));
            }
            for (j, k) in t.after.iter().enumerate() {
                if !self.tasks[..i].iter().any(|x| x.key == *k) || t.after[..j].contains(k) {
                    return Err(wrong(format!("tasks[{i}].after[{j}]"), "This must be the key of another task that is earlier in the list, and only once."));
                }
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let (early, late, end) = self.times();
        let unit = self.unit.trim();
        let critical: Vec<bool> = early.iter().zip(&late).map(|(a, b)| b - a < 1e-6).collect();
        let keys = self.keys();
        let arrows: Vec<Arrow> = self.tasks.iter().flat_map(|t| t.after.iter().map(|k| Arrow::simple(k, &t.key, ""))).collect();
        let w = grid((self.tasks.iter().map(|t| Look::Name.width(&t.name)).fold(168.0, f64::max).min(240.0) + 24.0) / 2.0) * 2.0;
        let laid = lay(&mut s, &self.tasks.iter().map(|_| Spot::new((w, 112.0), None)).collect::<Vec<_>>(), &[], edges(&arrows, &keys), false, p(0.0, 56.0));
        put(&mut s, "", Depth::Front, p(0.0, 12.0), &format!("Finished after {} {unit}", number(end)), Look::Large, Role::Ink.full(), Anchor::Start, 500.0);
        for ((a, (way, _)), (i, j)) in arrows.iter().zip(laid.ways).zip(ends(&arrows, &keys)) {
            // Only if the second one really waits for this one.
            let on = critical[i] && critical[j] && (early[i] + self.tasks[i].duration - early[j]).abs() < 1e-6;
            let line = if on { stroke(Role::Accent.full(), 1.8) } else { stroke(Role::Muted.full(), 1.2) };
            wire(&mut s, &a.key(), way, line.expect("a line"), Head::Full, (&a.from, &a.to));
        }
        hops(&mut s);
        for (i, (t, at)) in self.tasks.iter().zip(laid.boxes).enumerate() {
            let k = &t.key;
            let (left, right) = (at.x + 12.0, at.right() - 12.0);
            s.name(k, &t.name);
            plate(&mut s, k, at, 6.0, PLAIN.or_focus(critical[i]));
            put(&mut s, k, Depth::Front, p(left, at.y + 18.0), &t.name, Look::Name, Role::Ink.full(), Anchor::Start, w - 24.0);
            put(&mut s, k, Depth::Front, p(left, at.y + 37.0), &format!("{} {unit}", number(t.duration)), Look::Detail, Role::Muted.full(), Anchor::Start, w - 24.0);
            s.line(k, Depth::Front, p(at.x, at.y + 50.0), p(at.right(), at.y + 50.0), stroke(Role::Ink.at(0.18), 0.8));
            for (y, name, a) in [(64.0, "Early", early[i]), (81.0, "Late", late[i])] {
                put(&mut s, k, Depth::Front, p(left, at.y + y), name, Look::Detail, Role::Soft.full(), Anchor::Start, 60.0);
                put(&mut s, k, Depth::Front, p(right, at.y + y), &format!("{} – {}", number(a), number(a + t.duration)), Look::Detail, Role::Ink.full(), Anchor::End, w - 70.0);
            }
            let (text, role) = if critical[i] { ("No time to spare".to_string(), Role::Accent) } else { (format!("{} {unit} to spare", number(late[i] - early[i])), Role::Muted) };
            put(&mut s, k, Depth::Front, p(left, at.y + 99.0), &text, Look::Detail, role.full(), Anchor::Start, w - 24.0);
        }
        too_much(&mut s, "tasks", self.tasks.len(), 10);
        s
    }
}

