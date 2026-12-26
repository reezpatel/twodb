use super::*;

const STEP: f64 = 48.0;
const TOP: f64 = 28.0;

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Sequence {
    /// From left to right.
    actors: Vec<Actor>,
    /// From top to bottom.
    steps: Vec<Step>,
}
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Actor {
    key: String,
    name: String,
    #[serde(default)]
    detail: String,
    /// Such as "aws/lambda", "azure/openai", "gcp/bigquery", "logo/redis" or "general/user".
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    important: bool,
}
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
enum Step {
    Message(Message),
    Frame(Frame),
}
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Message {
    key: String,
    from: String,
    /// The same as `from` for something an actor does by itself.
    to: String,
    text: String,
    #[serde(default)]
    kind: MessageKind,
    #[serde(default)]
    important: bool,
}
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
enum MessageKind {
    #[default]
    Call,
    Return,
    Async,
}
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Frame {
    key: String,
    kind: FrameKind,
    /// `alt` has at least 2, the others 1.
    parts: Vec<Part>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
enum FrameKind {
    Alt,
    Opt,
    Loop,
}
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Part {
    /// The condition, e.g. "token valid" or "up to 3 times".
    when: String,
    steps: Vec<Step>,
}

impl Kind for Sequence {
    const ABOUT: &'static str = "Who says what to whom over time: requests and answers between people, programs or servers.";
    const RULES: &'static [&'static str] = &[
        "Up to 5 actors and 12 messages are easy to read.",
        "A \"call\" expects an answer (\"return\"). \"async\" does not.",
        "Use a frame for \"either or\" (alt), \"maybe\" (opt) and \"again\" (loop), not separate arrows.",
        "At most one message is important: the one that shows it worked.",
    ];

    fn check(&self) -> Result<(), Wrong> {
        many("actors", &self.actors, 1, 20)?;
        many("steps", &self.steps, 1, 200)?;
        let mut keys = HashSet::new();
        let actors = keyed("actors", self.actors.iter().map(|a| &*a.key), &mut keys)?;
        for (i, a) in self.actors.iter().enumerate() {
            short(&format!("actors[{i}].name"), &a.name, 100)?;
            short(&format!("actors[{i}].detail"), &a.detail, 100)?;
            check_icon(|| format!("actors[{i}].icon"), &a.icon)?;
        }
        let mut count = 0;
        check_steps("steps", &self.steps, &actors, &mut keys, 0, &mut count)
    }

    fn draw(&self) -> Scene {
        let mut s = Scene::default();
        let actor = |k: &str| self.actors.iter().position(|a| a.key == k).unwrap_or_default();
        let cards: Vec<Card> = self.actors.iter().map(|a| Card { key: &a.key, name: &a.name, detail: &a.detail, tag: "", fill: Role::Raised.full(), line: Role::Ink.full(), dash: "", icon: icon(&a.icon), important: a.important }).collect();
        let sizes: Vec<(f64, f64)> = cards.iter().map(|c| c.lines()).map(|l| (l.w, l.h)).collect();
        let mut all = vec![];
        flat(&self.steps, &mut all);

        // The distance from one actor to the next must fit their boxes and every text between them.
        let mut xs = vec![0.0; self.actors.len()];
        for i in 1..xs.len() {
            let mut x = xs[i - 1] + (sizes[i - 1].0 + sizes[i].0) / 2.0 + 40.0;
            for m in &all {
                let (a, b) = (actor(&m.from).min(actor(&m.to)), actor(&m.from).max(actor(&m.to)));
                let w = label_width(&m.text);
                if a != b && b == i {
                    x = x.max(xs[a] + w + 32.0);
                } else if a == b && a == i - 1 {
                    x = x.max(xs[a] + w + 56.0);
                }
            }
            xs[i] = grid(x).max(xs[i - 1] + 160.0);
        }
        let head = sizes.iter().map(|z| z.1).fold(0.0, f64::max);

        let mut d = Draw { xs: &xs, actor: &actor, y: head + 16.0, busy: vec![], open: vec![] };
        d.steps(&mut s, &self.steps, 0);
        let end = d.y + 24.0;
        let open = std::mem::take(&mut d.open);
        let mut busy: Vec<_> = d.busy.into_iter().chain(open.into_iter().map(|(a, from, _)| (a, from, end - 16.0))).collect();
        // After a frame with two ways, both answer the same call. One bar is enough for them.
        busy.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));
        busy.dedup_by(|b, a| {
            let same = a.0 == b.0 && b.1 <= a.2;
            if same {
                a.2 = a.2.max(b.2);
            }
            same
        });
        for (a, from, to) in busy {
            let at = Rect::new(xs[a] - 4.0, from, 8.0, to - from);
            s.add("", Depth::Zone, Shape::Rect { at, round: 0.0, fill: Some(Role::Paper.full()), stroke: None });
            s.add("", Depth::Zone, Shape::Rect { at, round: 0.0, fill: Some(Role::Ink.at(0.06)), stroke: stroke(Role::Muted.full(), 0.8) });
        }
        for (i, c) in cards.iter().enumerate() {
            let (w, h) = sizes[i];
            let at = Rect::new(xs[i] - w / 2.0, head - h, w, h);
            s.line("", Depth::Back, p(xs[i], head), p(xs[i], end), dashed(Role::Ink.at(0.22), 1.0, "3,3"));
            c.draw(&mut s, at);
        }

        let important: Vec<&str> = all.iter().filter(|m| m.important).map(|m| &*m.key).collect();
        too_many_important(&mut s, &important);
        too_much(&mut s, "actors", self.actors.len(), 5);
        too_much(&mut s, "messages", all.len(), 12);
        for a in &self.actors {
            if !all.iter().any(|m| m.from == a.key || m.to == a.key) {
                s.find("silent_actor", &[&a.key], format!("\"{}\" neither sends nor gets a message.", a.name));
            }
        }
        s
    }
}
fn check_steps(at: &str, steps: &[Step], actors: &HashMap<&str, usize>, keys: &mut HashSet<String>, deep: usize, count: &mut usize) -> Result<(), Wrong> {
    let mut new = |at: String, k: &str| {
        if k.trim().is_empty() || !keys.insert(k.into()) { Err(wrong(at, format!("The key \"{k}\" is empty or used twice."))) } else { short(&at, k, 80) }
    };
    for (i, step) in steps.iter().enumerate() {
        match step {
            Step::Message(m) => {
                let at = format!("{at}[{i}].message");
                new(format!("{at}.key"), &m.key)?;
                for (field, k) in [("from", &m.from), ("to", &m.to)] {
                    if !actors.contains_key(&**k) {
                        return Err(unknown(format!("{at}.{field}"), k, actors.keys().copied()));
                    }
                }
                short(&format!("{at}.text"), &m.text, 80)?;
                *count += 1;
                if *count > 300 {
                    return Err(wrong(at, "At most 300 messages are possible."));
                }
            }
            Step::Frame(f) => {
                let at = format!("{at}[{i}].frame");
                if deep >= 3 {
                    return Err(wrong(at, "Frames can be at most 3 deep. Make two diagrams."));
                }
                new(format!("{at}.key"), &f.key)?;
                let (least, most) = if f.kind == FrameKind::Alt { (2, 5) } else { (1, 1) };
                many(&format!("{at}.parts"), &f.parts, least, most)?;
            }
        }
    }
    for (i, step) in steps.iter().enumerate() {
        if let Step::Frame(f) = step {
            for (j, part) in f.parts.iter().enumerate() {
                let at = format!("{at}[{i}].frame.parts[{j}]");
                short(&format!("{at}.when"), &part.when, 80)?;
                many(&format!("{at}.steps"), &part.steps, 1, 200)?;
                check_steps(&format!("{at}.steps"), &part.steps, actors, keys, deep + 1, count)?;
            }
        }
    }
    Ok(())
}
fn flat<'a>(steps: &'a [Step], out: &mut Vec<&'a Message>) {
    for s in steps {
        match s {
            Step::Message(m) => out.push(m),
            Step::Frame(f) => f.parts.iter().for_each(|p| flat(&p.steps, out)),
        }
    }
}

struct Draw<'a> {
    xs: &'a [f64],
    actor: &'a dyn Fn(&str) -> usize,
    y: f64,
    /// Actor, from, to: while they work on something.
    busy: Vec<(usize, f64, f64)>,
    /// Actor, since when, and who waits for the answer.
    open: Vec<(usize, f64, usize)>,
}
impl Draw<'_> {
    fn steps(&mut self, s: &mut Scene, steps: &[Step], deep: usize) {
        for step in steps {
            match step {
                Step::Message(m) => self.message(s, m),
                Step::Frame(f) => self.frame(s, f, deep),
            }
        }
    }
    fn message(&mut self, s: &mut Scene, m: &Message) {
        let (from, to) = ((self.actor)(&m.from), (self.actor)(&m.to));
        self.y += STEP;
        let y = self.y;
        let role = match m.kind {
            _ if m.important => Role::Accent,
            MessageKind::Call if from != to => Role::Link,
            _ => Role::Muted,
        };
        let line = if m.kind == MessageKind::Call || m.important { stroke(role.full(), if m.important { 1.4 } else { 1.2 }) } else { dashed(role.full(), 1.2, "5,4") };
        let head = if m.kind == MessageKind::Async { Head::Open } else { Head::Full };
        s.name(&m.key, &m.text);
        let ends = (&*m.from, &*m.to);
        let line = line.expect("a line");
        let w = label_width(&m.text);
        if from == to {
            let x = self.xs[from] + 4.0;
            wire(s, &m.key, vec![p(x, y - 12.0), p(x + 28.0, y - 12.0), p(x + 28.0, y + 8.0), p(x, y + 8.0)], line, head, ends);
            if !m.text.trim().is_empty() {
                put_label(s, &m.key, Rect::new(x + 36.0, y - 9.0, w, LABEL_HIGH), &m.text, role);
            }
            self.y += 8.0;
            return;
        }
        let way = if to > from { 4.0 } else { -4.0 };
        let (a, b) = (self.xs[from] + way, self.xs[to] - way);
        wire(s, &m.key, vec![p(a, y), p(b, y)], line, head, ends);
        if !m.text.trim().is_empty() {
            // In the gap beside the sender, so it does not lie on the line of somebody in between, if there is room.
            let next = self.xs[if to > from { from + 1 } else { from - 1 }];
            let gap = (next - self.xs[from]).abs();
            let x = if w + 16.0 <= gap { (self.xs[from] + next) / 2.0 } else { (a + b) / 2.0 };
            put_label(s, &m.key, Rect::new(x - w / 2.0, y - 6.0 - LABEL_HIGH, w, LABEL_HIGH), &m.text, role);
        }
        match m.kind {
            MessageKind::Call => self.open.push((to, y, from)),
            MessageKind::Return => {
                if let Some(i) = self.open.iter().rposition(|o| o.0 == from && o.2 == to) {
                    let (a, since, _) = self.open.remove(i);
                    self.busy.push((a, since, y));
                }
            }
            MessageKind::Async => {}
        }
    }
    fn frame(&mut self, s: &mut Scene, f: &Frame, deep: usize) {
        self.y += TOP;
        let top = self.y;
        let mut inside = vec![];
        f.parts.iter().for_each(|p| flat(&p.steps, &mut inside));
        let ends: Vec<usize> = inside.iter().flat_map(|m| [(self.actor)(&m.from), (self.actor)(&m.to)]).collect();
        let away = 72.0 - 16.0 * deep as f64;
        let left = self.xs[*ends.iter().min().expect("a frame is never empty")] - away;
        // A text beside an actor who talks to himself needs room as well.
        let own = inside.iter().filter(|m| m.from == m.to).map(|m| self.xs[(self.actor)(&m.from)] + 40.0 + label_width(&m.text) + 12.0);
        let whens = f.parts.iter().map(|p| left + 40.0 + Font::Mono.width(&p.when, LABEL, 0.04));
        let right = own.chain(whens).fold(self.xs[*ends.iter().max().expect("never empty")] + away, f64::max);
        let was: Vec<_> = self.open.clone();
        let mut between = vec![];
        for (i, part) in f.parts.iter().enumerate() {
            if i > 0 {
                self.y += 24.0;
                between.push(self.y);
                // The other way begins again where the first one did.
                let now = std::mem::replace(&mut self.open, was.clone());
                self.busy.extend(now.into_iter().filter(|o| !was.contains(o)).map(|(a, since, _)| (a, since, self.y - 12.0)));
            }
            let when = format!("[{}]", part.when.trim());
            let y = self.y + if i == 0 { 32.0 } else { 16.0 };
            write(s, &f.key, Depth::Label, p(left + 12.0, y), &when, Font::Mono, LABEL, 0.04, Role::Muted.full(), Anchor::Start);
            self.y = y - 12.0;
            self.steps(s, &part.steps, deep + 1);
        }
        self.y += 24.0;
        let at = Rect::new(left, top, right - left, self.y - top);
        let name = match f.kind {
            FrameKind::Alt => "ALT",
            FrameKind::Opt => "OPT",
            FrameKind::Loop => "LOOP",
        };
        s.name(&f.key, name);
        s.add(&f.key, Depth::Back, Shape::Rect { at, round: 4.0, fill: Some(Role::Ink.at(0.02)), stroke: stroke(Role::Ink.at(0.22), 1.0) });
        let tab = Rect::new(left, top, 44.0, 18.0);
        s.add(&f.key, Depth::Label, Shape::Rect { at: tab, round: 2.0, fill: Some(Role::Paper.full()), stroke: stroke(Role::Ink.at(0.22), 1.0) });
        write(s, &f.key, Depth::Label, p(tab.middle().x, top + 12.6), name, Font::Mono, LABEL, 0.12, Role::Muted.full(), Anchor::Middle);
        for y in between {
            s.line(&f.key, Depth::Back, p(left + 8.0, y), p(right - 8.0, y), dashed(Role::Ink.at(0.2), 1.0, "4,3"));
        }
    }
}
