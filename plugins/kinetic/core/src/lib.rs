#![doc = include_str!("../README.md")]
pub mod check;
pub mod flow;
pub mod shape;
pub mod times;
pub mod words;

use kinetic_api::{Does, Graph, IfFailed, Step};

/// Most steps in a graph.
pub const MOST_STEPS: usize = 200;
pub const MOST_ROUNDS: usize = 1000;
/// Bytes of one value as JSON.
pub const MOST_VALUE: usize = 1 << 20;

pub fn step<'a>(g: &'a Graph, id: &str) -> Option<&'a Step> {
    g.steps.iter().find(|s| s.id == id)
}
/// The loops around a step, the innermost first. Ends at a circle.
pub fn around<'a>(g: &'a Graph, s: &'a Step) -> Vec<&'a Step> {
    let mut all: Vec<&Step> = vec![];
    let mut at = s.inside.as_deref();
    while let Some(l) = at.and_then(|id| step(g, id)) {
        if all.iter().any(|o| o.id == l.id) {
            break;
        }
        all.push(l);
        at = l.inside.as_deref();
    }
    all
}

/// The ways out that a step can have. `None` is the usual one.
pub fn ways(s: &Step) -> Vec<Option<String>> {
    let some = |all: &[&str]| all.iter().map(|w| Some(w.to_string())).collect::<Vec<_>>();
    let mut all = match &s.does {
        Does::If { .. } => some(&["true", "false"]),
        Does::Switch { cases } => cases.iter().map(|c| Some(c.name.clone())).chain([Some("otherwise".into())]).collect(),
        Does::Approval { .. } => [vec![None], some(&["rejected", "late"])].concat(),
        Does::Wait { until: kinetic_api::Until::Event { .. } } => [vec![None], some(&["late"])].concat(),
        Does::Fail { .. } if s.if_failed != IfFailed::GoOn => vec![],
        _ => vec![None],
    };
    if s.if_failed == IfFailed::OtherWay {
        all.push(Some("failed".into()));
    }
    all
}
