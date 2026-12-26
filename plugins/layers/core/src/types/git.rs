use super::*;

data! {
    /// Branches and commits. Time goes to the right.
    Git {
        /// From top to bottom, the main branch first.
        branches: Vec<Branch>,
        /// In the order in which they were made.
        commits: Vec<Commit>,
    }
    Branch { key: String, name: String, }
    Commit {
        key: String,
        branch: String,
        /// One to three words, below it.
        #[serde(default)] name: String,
        /// The commit before it, if that is on another branch: where this branch begins.
        #[serde(default)] from: Option<String>,
        /// The commit of another branch that is merged here.
        #[serde(default)] merges: Option<String>,
        /// A version: "v1.2.0".
        #[serde(default)] tag: String,
        #[serde(default)] important: bool,
    }
}
impl Git {
    /// The commit before it: on its own branch, or where the branch begins.
    fn before(&self, i: usize) -> Option<usize> {
        let c = &self.commits[i];
        match &c.from {
            Some(k) => self.commits[..i].iter().position(|x| x.key == *k),
            None => self.commits[..i].iter().rposition(|x| x.branch == c.branch),
        }
    }
}
impl Kind for Git {
    const ABOUT: &'static str = "What happened on which branch: features, releases, hotfixes, merges.";
    const RULES: &'static [&'static str] = &["Only commits that matter, up to 16. The rest is noise.", "The first commit of a branch has `from`, so it is seen where it begins.", "A merge has `merges`: the last commit of the other branch."];

    fn check(&self) -> Result<(), Wrong> {
        many("branches", &self.branches, 1, 12)?;
        many("commits", &self.commits, 1, 100)?;
        let mut seen = HashSet::new();
        let branches = keyed("branches", self.branches.iter().map(|b| &*b.key), &mut seen)?;
        keyed("commits", self.commits.iter().map(|c| &*c.key), &mut seen)?;
        for (i, c) in self.commits.iter().enumerate() {
            if !branches.contains_key(&*c.branch) {
                return Err(unknown(format!("commits[{i}].branch"), &c.branch, branches.keys().copied()));
            }
            for (f, k) in [("from", &c.from), ("merges", &c.merges)] {
                if let Some(k) = k.as_ref().filter(|k| !self.commits[..i].iter().any(|x| x.key == **k)) {
                    return Err(wrong(format!("commits[{i}].{f}"), format!("There is no commit \"{}\" before this one.", k.chars().take(80).collect::<String>())));
                }
            }
        }
        Ok(())
    }
    fn draw(&self) -> Scene {
        const LANE: f64 = 104.0;
        let mut s = Scene::default();
        let names: Vec<Stack> = self.commits.iter().map(|c| stack(&[(&c.name, Look::Detail, if c.important { Role::Accent } else { Role::Muted })], 110.0, 2)).collect();
        let tag = |c: &Commit| Look::Detail.width(&c.tag).min(110.0) + 16.0;
        let pitch = (names.iter().map(|t| t.w).chain(self.commits.iter().map(tag)).fold(64.0, f64::max) + 20.0).round();
        let lane: Vec<usize> = self.commits.iter().map(|c| index(self.branches.iter().map(|b| &*b.key), &c.branch)).collect();
        let at: Vec<P> = lane.iter().enumerate().map(|(i, l)| p(i as f64 * pitch, *l as f64 * LANE)).collect();
        let role = |l: usize| [Role::Ink, Role::Link, Role::Muted][l.min(2)];
        let (left, right) = (-pitch * 0.4, (self.commits.len() as f64 - 0.6) * pitch);
        for (l, b) in self.branches.iter().enumerate() {
            let y = l as f64 * LANE;
            s.name(&b.key, &b.name);
            s.line("", Depth::Back, p(left, y), p(right, y), dashed(Role::Ink.at(0.14), 1.0, "3,3"));
            put(&mut s, &b.key, Depth::Zone, p(left - 12.0, y), &b.name, Look::Detail, role(l).full(), Anchor::End, 220.0);
            if !lane.contains(&l) {
                s.find("empty_branch", &[&b.key], format!("The branch \"{}\" has no commits.", b.name));
            }
        }
        for (i, c) in self.commits.iter().enumerate() {
            let me = at[i];
            if let Some(j) = self.before(i) {
                // A new branch goes down first and then along its own lane.
                poly(&mut s, &c.key, Depth::Wire, &[at[j], p(at[j].x, me.y), me], false, None, stroke(role(lane[i]).full(), 1.8));
            }
            if let Some(j) = c.merges.as_ref().and_then(|k| self.commits.iter().position(|x| x.key == *k)) {
                poly(&mut s, &c.key, Depth::Wire, &[at[j], p(me.x, at[j].y), me], false, None, stroke(role(lane[j]).full(), 1.8));
            }
        }
        for (i, c) in self.commits.iter().enumerate() {
            let me = at[i];
            let role = if c.important { Role::Accent } else { role(lane[i]) };
            s.name(&c.key, if c.name.trim().is_empty() { &c.key } else { &c.name });
            // A merge has a ring.
            if c.merges.is_some() {
                s.add(&c.key, Depth::Box, Shape::Circle { at: me, r: 11.0, fill: Some(Role::Paper.full()), stroke: stroke(role.full(), 1.4) });
            }
            s.add(&c.key, Depth::Box, Shape::Circle { at: me, r: 7.0, fill: Some(role.full()), stroke: stroke(Role::Paper.full(), 1.5) });
            let t = &names[i];
            if t.h > 0.0 {
                s.add(&c.key, Depth::Label, Shape::Rect { at: Rect::new(me.x - t.w / 2.0 - 4.0, me.y + 15.0, t.w + 8.0, t.h + 2.0), round: 2.0, fill: Some(Role::Paper.full()), stroke: None });
                t.draw(&mut s, &c.key, Depth::Front, me.x, me.y + 16.0, Anchor::Middle);
            }
            if !c.tag.trim().is_empty() {
                let w = tag(c);
                plate(&mut s, &c.key, Rect::new(me.x - w / 2.0, me.y - 40.0, w, 20.0), 4.0, FOCUS);
                put(&mut s, &c.key, Depth::Front, p(me.x, me.y - 30.0), &c.tag, Look::Detail, Role::Accent.full(), Anchor::Middle, 110.0);
            }
        }
        put(&mut s, "", Depth::Zone, p(left, -60.0), "Time →", Look::Label, Role::Soft.full(), Anchor::Start, 100.0);
        too_many_important(&mut s, &self.commits.iter().filter(|c| c.important).map(|c| &*c.key).collect::<Vec<_>>());
        too_much(&mut s, "commits", self.commits.len(), 16);
        s
    }
}

