use super::*;
use crate::scene::n;

data! {
    /// Slices in time: a command, the event that it leads to, and what can be read then.
    Events {
        slices: Vec<Slice>,
    }
    Slice {
        key: String,
        /// One word: "Submit".
        name: String,
        /// What somebody wants: "Submit finding".
        #[serde(default)] command: String,
        /// What has happened, in the past: "FindingSubmitted".
        event: String,
        /// What is shown after it: "Open findings".
        #[serde(default)] view: String,
        #[serde(default)] important: bool,
    }
    /// Data that gets better from one tier to the next: raw, cleaned, ready to use.
    Medallion {
        tiers: Vec<Tier>,
        /// Ways to work with it, below: SQL, notebooks.
        #[serde(default)] paths: Vec<Way>,
    }
    Tier {
        key: String,
        name: String,
        /// The bucket or schema.
        #[serde(default)] place: String,
        /// What is done to get here from the tier before: "mask names".
        #[serde(default)] step: String,
        /// Up to 5, e.g. format, tool, who writes.
        #[serde(default)] facts: Vec<Fact>,
        /// What is in it.
        #[serde(default)] examples: Vec<String>,
        /// Only kept, not used.
        #[serde(default)] archive: bool,
        #[serde(default)] important: bool,
    }
    Fact { name: String, value: String, }
    Way {
        name: String,
        #[serde(default)] detail: String,
    }
}
impl Kind for Events {
    const ABOUT: &'static str = "How a program works, told in time: what users ask, what happened, what they see. For systems that keep events.";
    const RULES: &'static [&'static str] = &["Events are in the past: \"OrderPlaced\".", "One slice can be built and tested alone.", "3 to 6 slices. A longer story is several diagrams."];

    fn check(&self) -> Result<(), Wrong> {
        many("slices", &self.slices, 1, 24)?;
        keyed("slices", self.slices.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        const LEFT: f64 = 120.0;
        const WIDE: f64 = 232.0;
        let mut s = Scene::default();
        let right = LEFT + self.slices.len() as f64 * WIDE;
        for (i, x) in self.slices.iter().enumerate() {
            s.name(&x.key, &x.name);
            put(&mut s, &x.key, Depth::Front, p(LEFT + i as f64 * WIDE, 8.0), &format!("{}  {}", i + 1, x.name), Look::Label, if x.important { Role::Accent } else { Role::Ink }.full(), Anchor::Start, WIDE - 32.0);
        }
        let mut y = 40.0;
        let mut last: Vec<Option<P>> = vec![None; self.slices.len()];
        for (row, (name, text)) in [("Command", (|x| &x.command) as fn(&Slice) -> &String), ("Event", |x| &x.event), ("View", |x| &x.view)].into_iter().enumerate() {
            let texts: Vec<Stack> = self.slices.iter().map(|x| stack(&[(text(x), Look::Name, Role::Ink)], WIDE - 64.0, 3)).collect();
            let high = texts.iter().map(|t| t.h + 32.0).fold(64.0, f64::max);
            s.add("", Depth::Back, Shape::Rect { at: Rect::new(0.0, y - 20.0, right, high + 40.0), round: 0.0, fill: Some(Role::Ink.at(if row == 1 { 0.05 } else { 0.0 })), stroke: None });
            put(&mut s, "", Depth::Zone, p(12.0, y + high / 2.0), name, Look::Label, Role::Muted.full(), Anchor::Start, LEFT - 24.0);
            for (i, (x, t)) in self.slices.iter().zip(&texts).enumerate().filter(|(_, (_, t))| t.h > 0.0) {
                let at = Rect::new(LEFT + i as f64 * WIDE, y, WIDE - 40.0, high);
                let m = at.middle().x;
                if let Some(q) = last[i] {
                    s.line(&x.key, Depth::Wire, q, p(m, y - 8.0), stroke(Role::Muted.full(), 1.2));
                    tip(&mut s, &x.key, Depth::Wire, p(m, y), q, Role::Muted);
                }
                last[i] = Some(p(m, at.bottom()));
                let skin = [PLAIN, FOCUS, STORE][row];
                let skin = if row == 1 && !x.important { Skin { fill: Role::Link.at(0.08), line: Role::Link.full(), dash: "" } } else { skin };
                t.plate(&mut s, &x.key, at, if row == 1 { 2.0 } else { 6.0 }, skin, Anchor::Middle);
            }
            y += high + 40.0;
        }
        put(&mut s, "", Depth::Zone, p(LEFT, y + 4.0), "Time →", Look::Label, Role::Soft.full(), Anchor::Start, 100.0);
        only_one_important(&mut s, &self.slices.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "slices", self.slices.len(), 8);
        s
    }
}
impl Kind for Medallion {
    const ABOUT: &'static str = "The tiers of a data lake, from raw to ready, and what is done between them.";
    const RULES: &'static [&'static str] = &["3 to 5 tiers.", "The same facts in each tier, so they can be compared.", "One tier is important: the one people should use."];

    fn check(&self) -> Result<(), Wrong> {
        many("tiers", &self.tiers, 1, 10)?;
        many("paths", &self.paths, 0, 4)?;
        for (i, x) in self.tiers.iter().enumerate() {
            many(&format!("tiers[{i}].facts"), &x.facts, 0, 8)?;
            many(&format!("tiers[{i}].examples"), &x.examples, 0, 8)?;
        }
        keyed("tiers", self.tiers.iter().map(|x| &*x.key), &mut HashSet::new()).map(drop)
    }
    fn draw(&self) -> Scene {
        const WIDE: f64 = 208.0;
        let mut s = Scene::default();
        let facts: Vec<Stack> = self.tiers.iter().map(|x| {
            let all: Vec<(&str, Look, Role)> = x.facts.iter().flat_map(|f| [(&*f.name, Look::Tag, Role::Soft), (&*f.value, Look::Body, Role::Ink)]).collect();
            stack(&all, WIDE - 48.0, 2)
        }).collect();
        let examples: Vec<Stack> = self.tiers.iter().map(|x| stack(&x.examples.iter().map(|t| (&**t, Look::Detail, Role::Muted)).collect::<Vec<_>>(), WIDE - 48.0, 2)).collect();
        let a = facts.iter().map(|t| t.h).fold(0.0, f64::max);
        let b = examples.iter().map(|t| t.h).fold(0.0, f64::max);
        const HEAD: f64 = 60.0;
        let high = HEAD + a + if b > 0.0 { b + 28.0 } else { 0.0 } + 24.0;
        for (i, x) in self.tiers.iter().enumerate() {
            let at = Rect::new(i as f64 * WIDE, 0.0, WIDE - 16.0, high);
            let skin = if x.archive { MAYBE } else { PLAIN }.or_focus(x.important);
            s.name(&x.key, &x.name);
            plate(&mut s, &x.key, at, 6.0, skin);
            s.add(&x.key, Depth::Box, Shape::Rect { at: Rect::new(at.x, 0.0, at.w, HEAD - 12.0), round: 6.0, fill: Some(skin.line.0.at(0.06)), stroke: None });
            put(&mut s, &x.key, Depth::Front, p(at.middle().x, 16.0), &x.name, Look::Name, Role::Ink.full(), Anchor::Middle, WIDE - 40.0);
            put(&mut s, &x.key, Depth::Front, p(at.middle().x, 34.0), &x.place, Look::Detail, Role::Muted.full(), Anchor::Middle, WIDE - 40.0);
            facts[i].draw(&mut s, &x.key, Depth::Front, at.x + 16.0, HEAD, Anchor::Start);
            if b > 0.0 {
                let y = HEAD + a + 14.0;
                s.line(&x.key, Depth::Front, p(at.x + 16.0, y), p(at.right() - 16.0, y), stroke(Role::Ink.at(0.15), 0.8));
                examples[i].draw(&mut s, &x.key, Depth::Front, at.x + 16.0, y + 10.0, Anchor::Start);
            }
            if i > 0 {
                // An arc from the tier before.
                let (from, to) = (at.x - WIDE + at.w / 2.0 + 12.0, at.middle().x - 12.0);
                let m = (from + to) / 2.0;
                s.add(&x.key, Depth::Wire, Shape::Path { d: format!("M {} -4 Q {} -64 {} -10", n(from), n(m), n(to)), at: Rect::new(from, -37.0, to - from, 37.0), fill: None, stroke: if x.archive { dashed(Role::Muted.full(), 1.2, "4,3") } else { stroke(Role::Muted.full(), 1.2) } });
                tip(&mut s, &x.key, Depth::Wire, p(to + 3.0, -3.0), p(to - 5.0, -11.0), Role::Muted);
                put(&mut s, &x.key, Depth::Label, p(m, -46.0), &x.step, Look::Label, Role::Muted.full(), Anchor::Middle, WIDE - 24.0);
            }
        }
        let all = self.tiers.len() as f64 * WIDE - 16.0;
        let count = self.paths.len().max(1) as f64;
        let w = ((all + 16.0) / count - 16.0).max(200.0);
        let texts: Vec<Stack> = self.paths.iter().map(|x| stack(&[(&x.name, Look::Name, Role::Ink), (&x.detail, Look::Detail, Role::Muted)], w - 32.0, 2)).collect();
        let h = texts.iter().map(|t| t.h + 24.0).fold(0.0, f64::max);
        for (i, t) in texts.iter().enumerate() {
            t.plate(&mut s, "", Rect::new(i as f64 * (w + 16.0), high + 16.0, w, h), 6.0, STORE, Anchor::Middle);
        }
        only_one_important(&mut s, &self.tiers.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "tiers", self.tiers.len(), 6);
        s
    }
}

