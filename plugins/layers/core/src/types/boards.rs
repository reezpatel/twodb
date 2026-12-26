use super::*;

data! {
    /// What users do from left to right, and below it what is built for that, by release.
    StoryMap {
        activities: Vec<Activity>,
        /// From top to bottom. The first one is what is built first.
        releases: Vec<Release>,
        stories: Vec<Story>,
    }
    Activity {
        key: String,
        name: String,
        /// The steps in it, in their order.
        #[serde(default)] steps: Vec<String>,
    }
    Release { key: String, name: String, }
    Story {
        key: String,
        activity: String,
        release: String,
        name: String,
        /// "RPT-101 · 3 points"
        #[serde(default)] detail: String,
        /// The one that could go wrong.
        #[serde(default)] risk: bool,
    }
    /// Work, in columns by its state.
    Kanban {
        columns: Vec<Stage>,
        cards: Vec<Job>,
    }
    Stage {
        key: String,
        name: String,
        /// At most so many cards at the same time.
        #[serde(default)] limit: Option<f64>,
        /// The work here is finished.
        #[serde(default)] done: bool,
    }
    Job {
        key: String,
        /// The key of the column.
        column: String,
        name: String,
        /// "AVA-201 · Priya"
        #[serde(default)] detail: String,
        #[serde(default)] state: JobState,
    }
}
choice! {
    JobState {
        Normal,
        /// Cannot go on.
        Blocked,
        /// Waits for somebody else.
        Waiting,
    }
}
const WIDE: f64 = 224.0;
impl Kind for StoryMap {
    const ABOUT: &'static str = "What is built first and what later, seen from what users do. So the first release is useful from beginning to end.";
    const RULES: &'static [&'static str] = &["Activities tell a story from left to right.", "The first release has something for almost every activity.", "One story can be the risk: build that early."];

    fn check(&self) -> Result<(), Wrong> {
        many("activities", &self.activities, 1, 16)?;
        many("releases", &self.releases, 1, 10)?;
        many("stories", &self.stories, 0, 200)?;
        let mut seen = HashSet::new();
        let activities = keyed("activities", self.activities.iter().map(|x| &*x.key), &mut seen)?;
        let releases = keyed("releases", self.releases.iter().map(|x| &*x.key), &mut seen)?;
        keyed("stories", self.stories.iter().map(|x| &*x.key), &mut seen)?;
        self.activities.iter().enumerate().try_for_each(|(i, a)| many(&format!("activities[{i}].steps"), &a.steps, 0, 12))?;
        for (i, x) in self.stories.iter().enumerate() {
            if !activities.contains_key(&*x.activity) {
                return Err(unknown(format!("stories[{i}].activity"), &x.activity, activities.keys().copied()));
            }
            if !releases.contains_key(&*x.release) {
                return Err(unknown(format!("stories[{i}].release"), &x.release, releases.keys().copied()));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        const LEFT: f64 = 120.0;
        let mut s = Scene::default();
        let x = |i: usize| LEFT + i as f64 * WIDE;
        let right = x(self.activities.len());
        let heads: Vec<Stack> = self.activities.iter().map(|a| stack(&[(&a.name, Look::Name, Role::Ink)], WIDE - 40.0, 2)).collect();
        let high = heads.iter().map(|t| t.h + 24.0).fold(0.0, f64::max);
        let mut y = high + 16.0;
        let steps = self.activities.iter().map(|a| a.steps.len()).max().unwrap_or(0);
        for (i, (a, t)) in self.activities.iter().zip(&heads).enumerate() {
            s.name(&a.key, &a.name);
            t.plate(&mut s, &a.key, Rect::new(x(i), 0.0, WIDE - 16.0, high), 6.0, STORE, Anchor::Middle);
            for (j, step) in a.steps.iter().enumerate() {
                let at = Rect::new(x(i) + 8.0, y + j as f64 * 40.0, WIDE - 32.0, 32.0);
                plate(&mut s, &a.key, at, 4.0, PLAIN);
                put(&mut s, &a.key, Depth::Front, p(at.x + 12.0, at.middle().y), step, Look::Body, Role::Ink.full(), Anchor::Start, at.w - 24.0);
            }
        }
        y += steps as f64 * 40.0 + 8.0;
        for (r, release) in self.releases.iter().enumerate() {
            let own: Vec<Vec<(&Story, Stack)>> = self.activities.iter().map(|a| self.stories.iter().filter(|x| x.activity == a.key && x.release == release.key).map(|x| (x, stack(&[(&x.name, Look::Body, if x.risk { Role::Accent } else { Role::Ink }), (&x.detail, Look::Detail, Role::Muted)], WIDE - 56.0, 2))).collect()).collect();
            let high = own.iter().map(|c| c.iter().map(|(_, t)| t.h + 28.0).sum::<f64>()).fold(40.0, f64::max) + 16.0;
            s.name(&release.key, &release.name);
            s.add("", Depth::Back, Shape::Rect { at: Rect::new(0.0, y, right, high), round: 0.0, fill: Some(Role::Ink.at(if r % 2 == 0 { 0.05 } else { 0.02 })), stroke: None });
            let name = stack(&[(&release.name, Look::Label, if r == 0 { Role::Accent } else { Role::Muted })], LEFT - 24.0, 3);
            name.draw(&mut s, &release.key, Depth::Zone, 12.0, y + (high - name.h) / 2.0, Anchor::Start);
            for (i, column) in own.iter().enumerate() {
                let mut y = y + 12.0;
                for (story, t) in column {
                    s.name(&story.key, &story.name);
                    t.plate(&mut s, &story.key, Rect::new(x(i) + 8.0, y, WIDE - 32.0, t.h + 20.0), 4.0, if story.risk { Skin { dash: "4,3", ..FOCUS } } else { PLAIN }, Anchor::Start);
                    y += t.h + 28.0;
                }
            }
            y += high;
            // What is above this line is built first.
            if r == 0 && self.releases.len() > 1 {
                s.line("", Depth::Wire, p(0.0, y), p(right, y), stroke(Role::Accent.full(), 1.6));
            }
        }
        only_one_important(&mut s, &self.stories.iter().filter(|x| x.risk).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "stories", self.stories.len(), 24);
        s
    }
}
impl Kind for Kanban {
    const ABOUT: &'static str = "Who works on what now, and where it is stuck.";
    const RULES: &'static [&'static str] = &["A limit for each column where work is done. Too many cards are marked by themselves.", "Only what is blocked is marked. Say why in the detail.", "Up to 6 cards in a column."];

    fn check(&self) -> Result<(), Wrong> {
        many("columns", &self.columns, 1, 10)?;
        many("cards", &self.cards, 0, 200)?;
        let mut seen = HashSet::new();
        let columns = keyed("columns", self.columns.iter().map(|x| &*x.key), &mut seen)?;
        keyed("cards", self.cards.iter().map(|x| &*x.key), &mut seen)?;
        for (i, x) in self.cards.iter().enumerate() {
            if !columns.contains_key(&*x.column) {
                return Err(unknown(format!("cards[{i}].column"), &x.column, columns.keys().copied()));
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        const COLUMN: f64 = 256.0;
        let mut s = Scene::default();
        let texts: Vec<Stack> = self.cards.iter().map(|x| {
            let state = match x.state { JobState::Normal => "", JobState::Blocked => "Blocked", JobState::Waiting => "Waiting" };
            stack(&[(state, Look::Tag, if x.state == JobState::Blocked { Role::Accent } else { Role::Soft }), (&x.name, Look::Name, Role::Ink), (&x.detail, Look::Detail, Role::Muted)], COLUMN - 56.0, 3)
        }).collect();
        let own = |c: &Stage| self.cards.iter().zip(&texts).filter(|(x, _)| x.column == c.key).collect::<Vec<_>>();
        let high = self.columns.iter().map(|c| own(c).iter().map(|(_, t)| t.h + 32.0).sum::<f64>()).fold(60.0, f64::max) + 64.0;
        for (i, c) in self.columns.iter().enumerate() {
            let at = Rect::new(i as f64 * (COLUMN + 16.0), 0.0, COLUMN, high);
            let own = own(c);
            let over = c.limit.is_some_and(|l| own.len() as f64 > l);
            s.name(&c.key, &c.name);
            s.add("", Depth::Zone, Shape::Rect { at, round: 8.0, fill: Some(Role::Ink.at(0.03)), stroke: stroke(if over { Role::Accent.at(0.6) } else { Role::Ink.at(0.12) }, 0.8) });
            put(&mut s, &c.key, Depth::Front, p(at.x + 16.0, 24.0), &c.name, Look::Name, Role::Ink.full(), Anchor::Start, COLUMN - 100.0);
            let count = c.limit.map_or(own.len().to_string(), |l| format!("{} of {l}", own.len()));
            put(&mut s, &c.key, Depth::Front, p(at.right() - 16.0, 24.0), &count, Look::Detail, if over { Role::Accent } else { Role::Muted }.full(), Anchor::End, 72.0);
            let mut y = 48.0;
            for (x, t) in own {
                s.name(&x.key, &x.name);
                let skin = match x.state {
                    JobState::Normal if c.done => STORE,
                    JobState::Normal => PLAIN,
                    JobState::Blocked => FOCUS,
                    JobState::Waiting => MAYBE,
                };
                t.plate(&mut s, &x.key, Rect::new(at.x + 12.0, y, COLUMN - 24.0, t.h + 24.0), 6.0, skin, Anchor::Start);
                y += t.h + 32.0;
            }
        }
        too_many_important(&mut s, &self.cards.iter().filter(|x| x.state == JobState::Blocked).map(|x| &*x.key).collect::<Vec<_>>());
        too_much(&mut s, "cards", self.cards.len(), 24);
        s
    }
}

