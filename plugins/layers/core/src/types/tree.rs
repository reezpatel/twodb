use super::*;

data! {
    /// Each part belongs to one other, only the first to none.
    Tree {
        /// A part is always after the one it belongs to.
        nodes: Vec<Leaf>,
        /// Names of the levels, from the top.
        #[serde(default)] levels: Vec<String>,
    }
    Leaf {
        key: String,
        /// The key of the part above it. Only the first has none.
        #[serde(default)] parent: Option<String>,
        name: String,
        #[serde(default)] detail: String,
        #[serde(default)] tag: String,
        #[serde(default)] important: bool,
    }
    /// Who works for whom, people or agents.
    OrgChart {
        /// Everybody is always after the one above.
        people: Vec<Person>,
        /// Names of the levels, from the top.
        #[serde(default)] levels: Vec<String>,
    }
    Person {
        key: String,
        /// The key of the one above. Only the first has none.
        #[serde(default)] parent: Option<String>,
        name: String,
        /// The work: "Shop admin".
        #[serde(default)] role: String,
        /// The team, in a few letters.
        #[serde(default)] tag: String,
        /// The place is free, or something is missing.
        #[serde(default)] open: bool,
        #[serde(default)] icon: Option<String>,
        #[serde(default)] important: bool,
    }
}
/// The place of the parent of each. The first one is the top.
fn parents(at: &str, all: &[(&str, Option<&str>)]) -> Result<Vec<usize>, Wrong> {
    keyed(at, all.iter().map(|a| a.0), &mut HashSet::new())?;
    if all[0].1.is_some() {
        return Err(wrong(format!("{at}[0].parent"), "The first one is the top and belongs to none."));
    }
    let mut up = vec![0];
    for (i, (_, parent)) in all.iter().enumerate().skip(1) {
        match parent.and_then(|k| all[..i].iter().position(|a| a.0 == k)) {
            Some(j) => up.push(j),
            None => return Err(wrong(format!("{at}[{i}].parent"), "This must be the key of a part that is earlier in the list. Only the first one has none.")),
        }
    }
    Ok(up)
}
fn paint(s: &mut Scene, cards: &[Card], up: &[usize], levels: &[String]) {
    const APART: f64 = 24.0;
    let sizes: Vec<_> = cards.iter().map(Card::size).collect();
    let mut deep = vec![0; up.len()];
    for i in 1..up.len() {
        deep[i] = deep[up[i]] + 1;
    }
    let below = |i: usize| (1..up.len()).filter(move |j| up[*j] == i);
    // If a part has only leaves and many of them, they stand below each other.
    let tall: Vec<bool> = (0..up.len()).map(|i| below(i).count() > 3 && below(i).all(|j| below(j).next().is_none())).collect();
    let mut wide = vec![0.0; up.len()];
    for i in (0..up.len()).rev() {
        let all: f64 = if tall[i] { below(i).map(|j| sizes[j].0).fold(0.0, f64::max) + APART + 32.0 } else { below(i).map(|j| wide[j]).sum() };
        wide[i] = all.max(sizes[i].0 + APART);
    }
    let count = deep.iter().max().map_or(1, |d| d + 1);
    let mut ys = vec![0.0];
    for l in 0..count {
        ys.push(ys[l] + (0..up.len()).filter(|i| deep[*i] == l).map(|i| sizes[i].1).fold(0.0, f64::max) + 56.0);
    }
    let mut left = vec![0.0; up.len()];
    let mut at = vec![Rect::default(); up.len()];
    at[0] = Rect::new((wide[0] - sizes[0].0) / 2.0, 0.0, sizes[0].0, sizes[0].1);
    for i in 0..up.len() {
        if tall[i] {
            let mut y = ys[deep[i] + 1];
            let x = left[i] + (wide[i] - below(i).map(|j| sizes[j].0).fold(0.0, f64::max)) / 2.0 + 16.0;
            for j in below(i) {
                at[j] = Rect::new(x, y, sizes[j].0, sizes[j].1);
                y += sizes[j].1 + 12.0;
            }
        } else {
            let mut x = left[i] + (wide[i] - below(i).map(|j| wide[j]).sum::<f64>()) / 2.0;
            for j in below(i) {
                left[j] = x;
                at[j] = Rect::new(x + (wide[j] - sizes[j].0) / 2.0, ys[deep[j]], sizes[j].0, sizes[j].1);
                x += wide[j];
            }
        }
    }
    let line = stroke(Role::Muted.full(), 1.2);
    for i in 0..up.len() {
        let all: Vec<Rect> = below(i).map(|j| at[j]).collect();
        let (Some(first), Some(last)) = (all.first(), all.last()) else { continue };
        let from = p(at[i].middle().x, at[i].bottom());
        let y = first.y - 28.0;
        if tall[i] {
            let rail = first.x - 16.0;
            poly(s, "", Depth::Wire, &[from, p(from.x, y), p(rail, y), p(rail, last.middle().y)], false, None, line);
            all.iter().for_each(|r| s.line("", Depth::Wire, p(rail, r.middle().y), p(r.x, r.middle().y), line));
        } else {
            s.line("", Depth::Wire, from, p(from.x, y), line);
            s.line("", Depth::Wire, p(first.middle().x.min(from.x), y), p(last.middle().x.max(from.x), y), line);
            all.iter().for_each(|r| s.line("", Depth::Wire, p(r.middle().x, y), p(r.middle().x, r.y), line));
        }
    }
    cards.iter().zip(&at).for_each(|(c, at)| c.draw(s, *at));
    let start = at.iter().map(|r| r.x).fold(f64::MAX, f64::min) - 32.0;
    for (i, name) in levels.iter().enumerate().take(count) {
        let y = (0..up.len()).find(|j| deep[*j] == i).map_or(0.0, |j| at[j].middle().y);
        put(s, "", Depth::Zone, p(start, y), name, Look::Label, Role::Soft.full(), Anchor::End, 160.0);
    }
    if levels.len() > count {
        s.find("too_many_levels", &[], format!("There are {} names for {count} levels.", levels.len()));
    }
    only_one_important(s, &cards.iter().filter(|c| c.important).map(|c| c.key).collect::<Vec<_>>());
    too_much(s, "boxes", cards.len(), 24);
}
impl Tree {
    fn parents(&self) -> Result<Vec<usize>, Wrong> {
        parents("nodes", &self.nodes.iter().map(|n| (&*n.key, n.parent.as_deref())).collect::<Vec<_>>())
    }
}
impl Kind for Tree {
    const ABOUT: &'static str = "What consists of what: a subject and its parts, folders, a product and its functions.";
    const RULES: &'static [&'static str] = &["Each part belongs to exactly one other. If not, use a dependency graph.", "At most 4 levels, and 5 parts below one.", "Parts of one level are of the same kind."];

    fn check(&self) -> Result<(), Wrong> {
        many("nodes", &self.nodes, 1, 300)?;
        self.parents().map(drop)
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let cards: Vec<Card> = self.nodes.iter().map(|n| Card { tag: &n.tag, ..Card::plain(&n.key, &n.name, &n.detail, &None, PLAIN, n.important) }).collect();
        paint(&mut s, &cards, &self.parents().expect("checked"), &self.levels);
        s
    }
}
impl OrgChart {
    fn parents(&self) -> Result<Vec<usize>, Wrong> {
        parents("people", &self.people.iter().map(|n| (&*n.key, n.parent.as_deref())).collect::<Vec<_>>())
    }
}
impl Kind for OrgChart {
    const ABOUT: &'static str = "People or agents, their work, and who they answer to.";
    const RULES: &'static [&'static str] = &["Names of people and what they do, not only titles.", "A free place is shown, with `open`.", "At most 4 levels. Large companies: one diagram for each part."];

    fn check(&self) -> Result<(), Wrong> {
        many("people", &self.people, 1, 300)?;
        self.people.iter().enumerate().try_for_each(|(i, n)| check_icon(|| format!("people[{i}].icon"), &n.icon))?;
        self.parents().map(drop)
    }
    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let cards: Vec<Card> = self.people.iter().map(|n| Card { tag: &n.tag, ..Card::plain(&n.key, &n.name, &n.role, &n.icon, if n.open { MAYBE } else { PLAIN }, n.important) }).collect();
        paint(&mut s, &cards, &self.parents().expect("checked"), &self.levels);
        s
    }
}

