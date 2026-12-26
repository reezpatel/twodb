use super::*;

data! {
    /// Who may do what: roles at the top, parts of the platform at the side.
    Security {
        roles: Vec<RoleOf>,
        rows: Vec<Row>,
    }
    RoleOf {
        key: String,
        name: String,
        /// The group: "GRP-DATA-ENG".
        #[serde(default)] code: String,
    }
    Row {
        key: String,
        name: String,
        #[serde(default)] detail: String,
        /// Those that are left out have no rights.
        #[serde(default)] rights: Vec<Right>,
    }
    Right {
        /// The key of the role.
        role: String,
        level: Level,
        /// Only if it is not all of it: "own files".
        #[serde(default)] note: String,
        #[serde(default)] important: bool,
    }
    /// Requirements, where they come from, what fulfils them, and what proves it.
    Trace {
        requirements: Vec<Requirement>,
    }
    Requirement {
        /// "REQ-01"
        key: String,
        name: String,
        #[serde(default)] sources: Vec<Item>,
        /// What fulfils it.
        #[serde(default)] designs: Vec<Item>,
        /// What proves it. If there is nothing, that is shown as a gap.
        #[serde(default)] tests: Vec<Item>,
    }
    Item {
        /// "TST-01"
        id: String,
        #[serde(default)] name: String,
    }
}
choice! { Level { None, Read, Write, Admin } }
impl Level {
    fn is(self) -> (&'static str, f64) {
        match self {
            Level::None => ("–", 0.0),
            Level::Read => ("Read", 0.06),
            Level::Write => ("Write", 0.16),
            Level::Admin => ("Admin", 0.3),
        }
    }
}
impl Kind for Security {
    const ABOUT: &'static str = "Which group may do what with which part of a platform. For reviews of rights.";
    const RULES: &'static [&'static str] = &["Real names of groups.", "The more somebody may do, the darker the field.", "One field is important: the one to talk about."];

    fn check(&self) -> Result<(), Wrong> {
        many("roles", &self.roles, 1, 16)?;
        many("rows", &self.rows, 1, 60)?;
        let mut seen = HashSet::new();
        let roles = keyed("roles", self.roles.iter().map(|x| &*x.key), &mut seen)?;
        keyed("rows", self.rows.iter().map(|x| &*x.key), &mut seen)?;
        for (i, r) in self.rows.iter().enumerate() {
            for (j, x) in r.rights.iter().enumerate() {
                if !roles.contains_key(&*x.role) {
                    return Err(unknown(format!("rows[{i}].rights[{j}].role"), &x.role, roles.keys().copied()));
                }
                if r.rights[..j].iter().any(|o| o.role == x.role) {
                    return Err(wrong(format!("rows[{i}].rights[{j}].role"), "This role is there twice."));
                }
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        const SIDE: f64 = 232.0;
        const WIDE: f64 = 148.0;
        const ROW: f64 = 44.0;
        let mut s = Scene::default();
        let heads: Vec<Stack> = self.roles.iter().map(|r| stack(&[(&r.name, Look::Name, Role::Ink), (&r.code, Look::Detail, Role::Muted)], WIDE - 16.0, 2)).collect();
        let top = heads.iter().map(|t| t.h).fold(0.0, f64::max) + 16.0;
        for (j, (r, t)) in self.roles.iter().zip(&heads).enumerate() {
            s.name(&r.key, &r.name);
            t.draw(&mut s, &r.key, Depth::Front, SIDE + (j as f64 + 0.5) * WIDE, top - 12.0 - t.h, Anchor::Middle);
        }
        let mut important = vec![];
        for (i, r) in self.rows.iter().enumerate() {
            let y = top + i as f64 * ROW;
            s.name(&r.key, &r.name);
            let t = stack(&[(&r.name, Look::Name, Role::Ink), (&r.detail, Look::Detail, Role::Muted)], SIDE - 24.0, 1);
            t.draw(&mut s, &r.key, Depth::Front, 0.0, y + (ROW - 4.0 - t.h) / 2.0, Anchor::Start);
            for (j, role) in self.roles.iter().enumerate() {
                let right = r.rights.iter().find(|x| x.role == role.key);
                let (name, shade) = right.map_or(Level::None, |x| x.level).is();
                let special = right.is_some_and(|x| x.important);
                let at = Rect::new(SIDE + j as f64 * WIDE + 2.0, y, WIDE - 4.0, ROW - 4.0);
                let (fill, line) = if special { (Role::Accent.at(0.12), Role::Accent.full()) } else { (Role::Ink.at(shade), Role::Ink.at(0.12)) };
                s.add(&r.key, Depth::Box, Shape::Rect { at, round: 4.0, fill: Some(fill), stroke: stroke(line, if special { 1.4 } else { 0.8 }) });
                let ink = if special { Role::Accent } else if shade > 0.0 { Role::Ink } else { Role::Soft };
                let t = stack(&[(name, Look::Body, ink), (right.map_or("", |x| &x.note), Look::Detail, if special { Role::Accent } else { Role::Ink })], at.w - 12.0, 1);
                t.draw(&mut s, &r.key, Depth::Front, at.middle().x, at.middle().y - t.h / 2.0, Anchor::Middle);
                if special {
                    important.push(&*r.key);
                }
            }
        }
        too_many_important(&mut s, &important);
        s
    }
}
impl Kind for Trace {
    const ABOUT: &'static str = "Whether everything that was asked for is built and tested. Gaps are marked by themselves.";
    const RULES: &'static [&'static str] = &["Use the ids of your documents and tests.", "Leave tests empty if there are none. The gap is the message.", "Up to 8 requirements in one diagram."];

    fn check(&self) -> Result<(), Wrong> {
        many("requirements", &self.requirements, 1, 60)?;
        for (i, r) in self.requirements.iter().enumerate() {
            for (name, all) in [("sources", &r.sources), ("designs", &r.designs), ("tests", &r.tests)] {
                many(&format!("requirements[{i}].{name}"), all, 0, 8)?;
            }
        }
        keyed("requirements", self.requirements.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        const WIDE: f64 = 232.0;
        const GAP: f64 = 56.0;
        let mut s = Scene::default();
        let x = |i: usize| i as f64 * (WIDE + GAP);
        for (i, name) in ["Comes from", "Requirement", "Fulfilled by", "Proved by"].iter().enumerate() {
            put(&mut s, "", Depth::Zone, p(x(i), 8.0), name, Look::Label, Role::Soft.full(), Anchor::Start, WIDE);
        }
        let mut y = 32.0;
        let line = stroke(Role::Muted.full(), 1.2);
        for r in &self.requirements {
            s.name(&r.key, &r.name);
            let me = stack(&[(&r.key, Look::Detail, Role::Soft), (&r.name, Look::Name, Role::Ink)], WIDE - 24.0, 3);
            let sides = [(&r.sources, 0, "No source"), (&r.designs, 2, "Not built"), (&r.tests, 3, "Not tested")];
            let texts = sides.map(|(all, _, none)| {
                let boxes: Vec<Stack> = all.iter().map(|x| stack(&[(&x.id, Look::Detail, Role::Soft), (&x.name, Look::Body, Role::Ink)], WIDE - 24.0, 2)).collect();
                if boxes.is_empty() { vec![stack(&[("Gap", Look::Tag, Role::Accent), (none, Look::Body, Role::Accent)], WIDE, 1)] } else { boxes }
            });
            let size = |all: &Vec<Stack>| all.iter().map(|t| t.h + 28.0).sum::<f64>() - 8.0;
            let high = texts.iter().map(size).fold(me.h + 24.0, f64::max);
            let m = y + high / 2.0;
            let h = me.h + 24.0;
            me.plate(&mut s, &r.key, Rect::new(x(1), m - h / 2.0, WIDE, h), 6.0, PLAIN, Anchor::Start);
            for ((all, column, _), texts) in sides.iter().zip(&texts) {
                let mut at = m - size(texts) / 2.0;
                for t in texts {
                    let h = t.h + 20.0;
                    let middle = at + h / 2.0;
                    let none = all.is_empty();
                    t.plate(&mut s, &r.key, Rect::new(x(*column), at, WIDE, h), 6.0, if none { Skin { dash: "4,3", ..FOCUS } } else { STORE }, Anchor::Start);
                    // Lines meet halfway to the next column.
                    let (from, to) = if *column == 0 { (x(0) + WIDE, x(1)) } else { (x(*column - 1) + WIDE, x(*column)) };
                    let half = (from + to) / 2.0;
                    let (a, b) = if *column == 0 { (middle, m) } else { (m, middle) };
                    if !none && (*column < 3 || r.designs.len() < 2) {
                        poly(&mut s, "", Depth::Wire, &[p(from, a), p(half, a), p(half, b), p(to, b)], false, None, line);
                    }
                    at += h + 8.0;
                }
            }
            // Several designs lead to one point before the tests.
            if r.designs.len() > 1 && !r.tests.is_empty() {
                let half = x(3) - GAP / 2.0;
                let ys = |t: &Vec<Stack>| { let mut at = m - size(t) / 2.0; t.iter().map(|t| { let v = at + (t.h + 20.0) / 2.0; at += t.h + 28.0; v }).collect::<Vec<_>>() };
                for v in ys(&texts[1]) {
                    poly(&mut s, "", Depth::Wire, &[p(x(2) + WIDE, v), p(half, v), p(half, m)], false, None, line);
                }
                for v in ys(&texts[2]) {
                    poly(&mut s, "", Depth::Wire, &[p(half, m), p(half, v), p(x(3), v)], false, None, line);
                }
            }
            y += high + 20.0;
        }
        too_much(&mut s, "requirements", self.requirements.len(), 10);
        s
    }
}

