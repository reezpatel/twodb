//! What comes next.
use kinetic_api::{Graph, Step};
use std::collections::HashMap;

/// How a step is that was begun or skipped.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Have {
    /// It is not over.
    Open,
    /// Done, or failed in a way that lets the run go on. With the way it left by.
    Left(Option<String>),
    Skipped,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Next {
    pub ready: Vec<String>,
    pub skip: Vec<String>,
    /// Nothing is open and nothing follows.
    pub complete: bool,
}

/// `inside`: which loop, or none for the workflow. `have`: the steps of this level by their id, for one round.
pub fn next(g: &Graph, inside: Option<&str>, trigger: &str, have: &HashMap<String, Have>) -> Next {
    let level: Vec<&Step> = g.steps.iter().filter(|s| s.inside.as_deref() == inside).collect();
    let mut lines: HashMap<&str, Vec<(&str, Option<&str>)>> = HashMap::new();
    for l in &g.lines {
        lines.entry(&l.to).or_default().push((&l.from, l.way.as_deref()));
    }
    let mut now: HashMap<&str, Have> = level.iter().filter_map(|s| Some((&*s.id, have.get(&s.id)?.clone()))).collect();
    let mut out = Next::default();
    // Whether a line was taken; `None` as long as that is not decided.
    let taken = |now: &HashMap<&str, Have>, from: &str, way: Option<&str>| {
        if g.triggers.iter().any(|t| t.id == from) {
            return Some(from == trigger);
        }
        match now.get(from)? {
            Have::Open => None,
            Have::Skipped => Some(false),
            Have::Left(left) => Some(left.as_deref() == way),
        }
    };
    loop {
        let mut moved = false;
        for s in &level {
            if now.contains_key(&*s.id) {
                continue;
            }
            let come = match lines.get(&*s.id) {
                None => Some(inside.is_some()),
                Some(from) => {
                    let all: Option<Vec<bool>> = from.iter().map(|(from, way)| taken(&now, from, *way)).collect();
                    all.map(|t| t.contains(&true))
                }
            };
            let Some(come) = come else { continue };
            moved = true;
            if come {
                now.insert(&s.id, Have::Open);
                out.ready.push(s.id.clone());
            } else {
                now.insert(&s.id, Have::Skipped);
                out.skip.push(s.id.clone());
            }
        }
        if !moved {
            break;
        }
    }
    out.complete = level.iter().all(|s| now.get(&*s.id).is_some_and(|h| *h != Have::Open));
    out
}

/// The steps in front of this one whose line was taken, in the order of the lines.
pub fn came_from<'a>(g: &'a Graph, to: &str, trigger: &str, have: &HashMap<String, Have>) -> Vec<&'a str> {
    let was = |from: &str, way: Option<&str>| from == trigger || matches!(have.get(from), Some(Have::Left(left)) if left.as_deref() == way);
    let mut all: Vec<&str> = vec![];
    for l in g.lines.iter().filter(|l| l.to == to && was(&l.from, l.way.as_deref())) {
        if !all.contains(&&*l.from) {
            all.push(&l.from);
        }
    }
    all
}
