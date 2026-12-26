//! What the expressions of a step can use.
use crate::{Tx, engine::{Flow, inner_rounds, step_id}, iso, tables::*};
use kinetic_api::*;
use kinetic_core::{around, step, words::Around};
use serde_json::{Map, Value, json};
use twodb_sdk::prelude::*;

#[derive(Debug, Clone, Default)]
pub struct World(pub Map<String, Value>);

impl World {
    pub fn ready(self) -> Around {
        Around::new(self.0)
    }
    pub fn with(mut self, name: &str, v: Value) -> Self {
        self.0.insert(name.into(), v);
        self
    }
    /// Of a step in a loop. The outermost comes first.
    pub fn in_loop(&mut self, name: &str, list: &Value, round: usize) {
        let entry = list.get(round).cloned().unwrap_or(Value::Null);
        let loops = self.0.entry("loops").or_insert_with(|| json!({}));
        loops[name] = json!({ "entry": entry, "round": round });
        self.0.insert("entry".into(), entry);
        self.0.insert("round".into(), round.into());
    }
}

/// Without `trigger`, `steps` and what belongs to a loop.
pub fn base(run: Id<Run>, workflow: &WorkflowRow, started: i64, now: i64) -> World {
    let run = json!({ "id": run, "started": iso(started), "workflow": { "id": workflow.id, "name": workflow.name } });
    World([("run".to_string(), run), ("now".to_string(), iso(now).into())].into_iter().collect())
}

/// Whether a text with expressions may need the step of this name. Loading one too many does no harm.
fn needs(text: &str, name: &str) -> bool {
    text.contains(name) || text.contains("steps[") || text.contains("steps |") || text.contains("steps}")
}

/// `texts`: all expressions, so that only what they need is loaded. With `inside`, also the steps inside of `s` in the round
/// `round`; otherwise what is known before `s`.
pub fn of(tx: &Tx, f: &Flow, s: &Step, round: &str, inside: bool, texts: &str) -> Result<World> {
    let w = tx.get::<WorkflowRow>(&f.run.workflow_id)?.ok_or_else(crate::missing)?;
    let mut world = base(f.run.id, &w, f.run.created_at, tx.now());
    let trigger = match value(tx, step_id(f.run.id, &f.run.trigger, ""), "output")? {
        Some(v) if texts.contains("trigger") => v,
        _ => Value::Null,
    };
    world.0.insert("trigger".into(), trigger);
    // From the outside to the inside.
    let mut loops = around(&f.graph, s);
    loops.reverse();
    if inside {
        loops.push(s);
    }
    let rounds = inner_rounds(round);
    let mut levels: Vec<(Option<&str>, String)> = vec![(None, String::new())];
    for (l, (outer, n, own)) in loops.iter().zip(&rounds) {
        if ["entry", "round", "loops"].iter().any(|w| texts.contains(w)) {
            let list = value(tx, step_id(f.run.id, &l.id, outer), "list")?.unwrap_or_default();
            world.in_loop(&l.name, &list, *n);
        }
        levels.push((Some(&l.id), own.clone()));
    }
    let mut steps = Map::new();
    for (level, round) in levels {
        for other in f.graph.steps.iter().filter(|o| o.inside.as_deref() == level && o.id != s.id && needs(texts, &o.name)) {
            let id = step_id(f.run.id, &other.id, &round);
            if let Some(v) = value(tx, id, "output")? {
                steps.insert(other.name.clone(), v);
            }
        }
    }
    world.0.insert("steps".into(), Value::Object(steps));
    Ok(world)
}
pub fn value(tx: &Tx, step: Id<StepRun>, which: &str) -> Result<Option<Value>> {
    Ok(tx.get::<ValueRow>(&(step, which.to_string()))?.map(|v| v.value.0))
}

/// For trying things while editing: what is pinned, and otherwise what an earlier run gave. Loops are in their first round.
pub struct Sample {
    pub trigger: Option<Value>,
    /// By the id of the step, with the way it left by.
    pub steps: Vec<(String, Value, Option<String>)>,
    /// The lists of the loops around the step, the outermost first.
    pub lists: Vec<(String, Value)>,
}
pub fn sample(tx: &Tx, g: &Graph, workflow: Id<Workflow>, from: Option<&RunRow>, s: &Step) -> Result<Sample> {
    let pins = tx.all(PinRow::query().all_spaces().filter(PinRow::WORKFLOW_ID.eq(workflow)))?;
    let pin = |id: &str| pins.iter().find(|p| p.step == id).map(|p| p.value.0.clone());
    let mut trigger = g.triggers.iter().find_map(|t| pin(&t.id));
    if let (None, Some(run)) = (&trigger, from) {
        trigger = value(tx, step_id(run.id, &run.trigger, ""), "output")?;
    }
    let mut out = Sample { trigger, steps: vec![], lists: vec![] };
    let mut loops = around(g, s);
    loops.reverse();
    let mut round = String::new();
    let mut level = None;
    for next in loops.iter().map(Some).chain([None]) {
        for o in g.steps.iter().filter(|o| o.inside.as_deref() == level && o.id != s.id && !loops.iter().any(|l| l.id == o.id)) {
            if let Some(v) = pin(&o.id) {
                out.steps.push((o.id.clone(), v, None));
            } else if let Some(run) = from {
                let id = step_id(run.id, &o.id, &round);
                if let (Some(row), Some(v)) = (tx.get::<StepRow>(&id)?, value(tx, id, "output")?) {
                    out.steps.push((o.id.clone(), v, row.way));
                }
            }
        }
        if let Some(l) = next {
            if let Some(run) = from
                && let Some(v) = value(tx, step_id(run.id, &l.id, &round), "list")?
            {
                out.lists.push((l.id.clone(), v));
            }
            round = if round.is_empty() { "0".into() } else { round + ".0" };
            level = Some(&l.id);
        }
    }
    Ok(out)
}
impl Sample {
    /// Fills in the lists of loops that no run has given.
    pub fn world(&mut self, g: &Graph, s: &Step, mut world: World) -> std::result::Result<World, String> {
        let steps: Map<_, _> = self.steps.iter().filter_map(|(id, v, _)| Some((step(g, id)?.name.clone(), v.clone()))).collect();
        world.0.insert("trigger".into(), self.trigger.clone().unwrap_or_default());
        world.0.insert("steps".into(), Value::Object(steps));
        let mut loops = around(g, s);
        loops.reverse();
        for l in loops {
            let list = match self.lists.iter().find(|(id, _)| *id == l.id) {
                Some((_, v)) => v.clone(),
                None => {
                    let Does::ForEach { list, .. } = &l.does else { return Err("The loop of this step does not exist.".into()) };
                    let v = kinetic_core::words::fill(list, &world.clone().ready()).map_err(|e| format!("{}: {e}", l.name))?;
                    self.lists.push((l.id.clone(), v.clone()));
                    v
                }
            };
            world.in_loop(&l.name, &list, 0);
        }
        Ok(world)
    }
}
