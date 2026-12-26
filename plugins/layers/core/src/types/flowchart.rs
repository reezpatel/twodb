use super::*;

data! {
    /// Steps and questions from top to bottom.
    Flowchart {
        #[serde(default)] direction: Direction,
        steps: Vec<Step>,
        #[serde(default)] arrows: Vec<Arrow>,
    }
    Step {
        key: String,
        name: String,
        #[serde(default)] detail: String,
        #[serde(default)] kind: StepKind,
        #[serde(default)] important: bool,
    }
}
choice! {
    Direction { Down, Right }
    StepKind {
        Step,
        /// A question. Each arrow from it has its answer as label.
        Decision,
        /// Where it begins or ends.
        End,
    }
}
impl Kind for Flowchart {
    const ABOUT: &'static str = "Steps with questions between them: how to decide something, or what a program does.";
    const RULES: &'static [&'static str] = &["A decision is a question with 2 or 3 arrows, each with its answer: \"Yes\", \"No\".", "Up to 12 steps.", "The usual way goes straight on, exceptions to the side."];

    fn check(&self) -> Result<(), Wrong> {
        many("steps", &self.steps, 1, 300)?;
        check_graph("steps", &self.steps.iter().map(|n| &*n.key).collect::<Vec<_>>(), ("groups", &[]), &[], &self.arrows)
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let keys: Vec<&str> = self.steps.iter().map(|n| &*n.key).collect();
        let decision = |x: &Step| x.kind == StepKind::Decision;
        let texts: Vec<Stack> = self.steps.iter().map(|x| stack(&[(&x.name, Look::Name, Role::Ink), (&x.detail, Look::Detail, Role::Muted)], if decision(x) { 140.0 } else { 200.0 }, 3)).collect();
        // The texts must fit into the diamond, not only into the box around it.
        let size = |x: &Step, t: &Stack| if decision(x) { (grid((t.w + t.h * 1.6 + 32.0) / 2.0) * 2.0, grid((t.h + t.w * 0.45 + 24.0) / 2.0) * 2.0) } else { t.fit(140.0, 48.0) };
        let spots: Vec<Spot> = self.steps.iter().zip(&texts).map(|(x, t)| Spot { diamond: decision(x), ..Spot::new(size(x, t), None) }).collect();
        let laid = lay(&mut s, &spots, &[], edges(&self.arrows, &keys), self.direction == Direction::Down, P::default());
        draw_arrows(&mut s, &self.arrows, laid.ways);
        for ((x, t), at) in self.steps.iter().zip(&texts).zip(laid.boxes) {
            s.name(&x.key, &x.name);
            match x.kind {
                StepKind::Step => t.plate(&mut s, &x.key, at, 6.0, PLAIN.or_focus(x.important), Anchor::Middle),
                StepKind::End => t.plate(&mut s, &x.key, at, at.h / 2.0, STORE.or_focus(x.important), Anchor::Middle),
                StepKind::Decision => {
                    let m = at.middle();
                    let skin = PLAIN.or_focus(x.important);
                    let edge = [p(m.x, at.y), p(at.right(), m.y), p(m.x, at.bottom()), p(at.x, m.y)];
                    poly(&mut s, &x.key, Depth::Box, &edge, true, Some(Role::Paper.full()), None);
                    poly(&mut s, &x.key, Depth::Box, &edge, true, Some(skin.fill), stroke(skin.line, 1.0));
                    t.draw(&mut s, &x.key, Depth::Front, m.x, m.y - t.h / 2.0, Anchor::Middle);
                    let out: Vec<&Arrow> = self.arrows.iter().filter(|a| a.from == x.key).collect();
                    if out.len() < 2 || out.iter().any(|a| a.label.trim().is_empty()) {
                        s.find("decision_without_answers", &[&x.key], format!("The decision \"{}\" needs at least two arrows, each with its answer as label.", x.name));
                    }
                }
            }
        }
        too_many_important(&mut s, &self.steps.iter().filter(|n| n.important).map(|n| &*n.key).collect::<Vec<_>>());
        too_much(&mut s, "steps", self.steps.len(), 14);
        s
    }
}

