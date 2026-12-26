use super::*;
use std::f64::consts::{PI, TAU};

data! {
    /// Steps in a circle, and in the middle what they all add to.
    Loop {
        hub: Hub,
        /// 3 to 8, clockwise from the top. After the last comes the first.
        steps: Vec<Station>,
    }
    Hub {
        name: String,
        #[serde(default)] detail: String,
    }
    Station {
        key: String,
        name: String,
        #[serde(default)] detail: String,
        /// What it writes to the middle.
        #[serde(default)] writes: String,
        #[serde(default)] important: bool,
    }
}
impl Kind for Loop {
    const ABOUT: &'static str = "Something that repeats and gets better each time: a learning loop, a flywheel. The middle keeps what was learned.";
    const RULES: &'static [&'static str] = &["The last step must really lead to the first. If not, use a flowchart.", "One step can be important, e.g. where a person decides.", "The middle is what stays: a memory, a record."];

    fn check(&self) -> Result<(), Wrong> {
        many("steps", &self.steps, 3, 16)?;
        keyed("steps", self.steps.iter().map(|x| &*x.key), &mut HashSet::from(["hub".into()])).map(drop)
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let texts: Vec<Stack> = self.steps.iter().map(|x| stack(&[(&x.name, Look::Name, Role::Ink), (&x.detail, Look::Detail, Role::Muted)], 170.0, 2)).collect();
        let (w, h) = texts.iter().map(|t| t.fit(140.0, 60.0)).fold((0.0_f64, 0.0_f64), |a, b| (a.0.max(b.0), a.1.max(b.1)));
        let count = self.steps.len();
        let turn = |i: f64| i * TAU / count as f64 - PI / 2.0;
        let hub = stack(&[(&self.hub.name, Look::Large, Role::Ink), (&self.hub.detail, Look::Detail, Role::Muted)], 200.0, 2);
        let (hw, hh) = hub.fit(180.0, 88.0);
        let r = ((w.hypot(h) + 40.0) / 2.0 / (PI / count as f64).sin()).max((w + hw) / 2.0 + 72.0).max((h + hh) / 2.0 + 72.0).round();
        let on = |a: f64| p(r * a.cos(), r * a.sin());
        let middle = Rect::new(-hw / 2.0, -hh / 2.0, hw, hh);
        let at: Vec<Rect> = (0..count).map(|i| { let q = on(turn(i as f64)); Rect::new((q.x - w / 2.0).round(), (q.y - h / 2.0).round(), w, h) }).collect();
        for i in 0..count {
            // The part of the circle that is outside of both boxes.
            let (a, b) = (at[i].grow(6.0), at[(i + 1) % count].grow(6.0));
            let out = |q: &P| { let q = Rect::new(q.x, q.y, 0.1, 0.1); !a.meets(&q) && !b.meets(&q) };
            let way: Vec<P> = (0..=240).map(|k| on(turn(i as f64 + f64::from(k) / 240.0))).filter(out).collect();
            if way.len() > 8 {
                poly(&mut s, "", Depth::Wire, &way[..way.len() - 4], false, None, stroke(Role::Ink.full(), 1.4));
                tip(&mut s, "", Depth::Wire, way[way.len() - 1], way[way.len() - 6], Role::Ink);
            }
        }
        for ((x, t), at) in self.steps.iter().zip(&texts).zip(&at) {
            s.name(&x.key, &x.name);
            let (from, to) = (leave(*at, P::default()), leave(middle, at.middle()));
            s.line(&x.key, Depth::Wire, from, to, dashed(Role::Muted.at(0.7), 1.0, "4,3"));
            if !x.writes.trim().is_empty() {
                let m = p((from.x + to.x) / 2.0, (from.y + to.y) / 2.0);
                let (text, w) = (x.writes.chars().take(16).collect::<String>(), label_width(&x.writes.chars().take(16).collect::<String>()));
                put_label(&mut s, &x.key, Rect::new(m.x - w / 2.0, m.y - LABEL_HIGH / 2.0, w, LABEL_HIGH), &text, Role::Muted);
                if x.writes.chars().count() > 16 {
                    cut(&mut s, &x.key, &text);
                }
            }
            t.plate(&mut s, &x.key, *at, 8.0, PLAIN.or_focus(x.important), Anchor::Middle);
        }
        s.name("hub", &self.hub.name);
        hub.plate(&mut s, "hub", middle, 10.0, STORE, Anchor::Middle);
        only_one_important(&mut s, &self.steps.iter().filter(|x| x.important).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "steps", count, 8);
        s
    }
}

