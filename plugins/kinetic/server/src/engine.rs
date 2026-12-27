//! A run: how it starts, what comes next, how it ends. Everything here happens inside of a transaction, and the workspace has only one at
//! a time, so there is never a half-done change, and never two at once.
use crate::{DAY, HOUR, MINUTE, SECOND, Tx, error, missing, read_text, short, tables::*, text_of, world};
use kinetic_api::*;
use kinetic_core::{MOST_ROUNDS, MOST_VALUE, flow::{self, Have}, step, words};
use serde_json::{Value, json};
use std::{collections::HashMap, time::Duration};
use twodb_sdk::prelude::*;

const MOST_BYTES: i64 = 50 << 20;
const MOST_ROWS: i64 = 10_000;
/// Runs that caused each other.
pub const DEEPEST: i64 = 5;
const MOST_WAITING: u64 = 1000;
/// So many failures one after the other switch a workflow off.
const MOST_FAILURES: i64 = 20;
const PAUSES: [i64; 4] = [10 * SECOND, MINUTE, 10 * MINUTE, HOUR];

pub struct Flow {
    pub run: RunRow,
    pub graph: Graph,
    pub rules: Rules,
}
/// Why a step did not work.
#[derive(Debug, Clone)]
pub struct Fail {
    pub text: String,
    /// Whether it can help to try it again.
    pub again: bool,
    /// Not before so many milliseconds.
    pub pause: Option<i64>,
}
impl Fail {
    pub fn new(text: impl Into<String>) -> Self {
        Fail { text: text.into(), again: true, pause: None }
    }
    /// The same thing would go wrong again.
    pub fn for_good(text: impl Into<String>) -> Self {
        Fail { again: false, ..Fail::new(text) }
    }
}
impl From<Error> for Fail {
    fn from(e: Error) -> Self {
        let for_good = ["forbidden", "not_found", "invalid_params", "user_inactive"];
        let model = ["invalid_request", "context_length_exceeded", "unsupported_parameter", "model_not_found", "provider_sign_in_required"];
        let again = !for_good.contains(&&*e.code) && !e.code.strip_prefix("tworouter.").is_some_and(|c| model.contains(&c));
        Fail { text: e.message.into_owned(), again, pause: None }
    }
}

/// What a step came to.
pub enum Outcome {
    Done { way: Option<String>, output: Value },
    Failed(Fail),
    /// An agent that goes on in another job.
    GoesOn,
    /// Something else ends it: an answer, an event, a time.
    Waits(Box<Waits>),
}
#[derive(Default)]
pub struct Waits {
    pub about: String,
    pub until: Option<i64>,
    pub event: Option<String>,
    pub job: Option<String>,
    pub child: Option<Id<Run>>,
    pub approval: Option<ApprovalRow>,
    /// Of a loop.
    pub list: Option<Value>,
}

/// What of a run is told to whoever has the page open.
#[derive(Clone)]
pub struct Told {
    pub only_for: Option<UserId>,
    pub spaces: Vec<SpaceId>,
    pub run: Option<Id<Run>>,
    pub news: News,
}
pub fn tell(tx: &Tx, only_for: Option<UserId>, workflow: Id<Workflow>, run: Option<Id<Run>>, news: News) -> Result<()> {
    let to: Vec<UserId> = match only_for {
        Some(u) => vec![u],
        None => tx.members()?.into_iter().map(|m| m.user).collect(),
    };
    tx.tell(to, Told { only_for, spaces: tx.spaces_of::<WorkflowRow>(&workflow)?, run, news });
    Ok(())
}

pub fn step_id(run: Id<Run>, step: &str, round: &str) -> Id<StepRun> {
    Id::derived("kinetic.step", &format!("{run}/{step}/{round}"))
}
/// `3.0` as the loops around it: the round outside of the loop, its number, and the round inside.
pub fn inner_rounds(round: &str) -> Vec<(String, usize, String)> {
    let mut all: Vec<(String, usize, String)> = vec![];
    for n in round.split('.').filter(|n| !n.is_empty()) {
        let outer = all.last().map_or(String::new(), |l| l.2.clone());
        let own = if outer.is_empty() { n.to_string() } else { format!("{outer}.{n}") };
        all.push((outer, n.parse().unwrap_or(0), own));
    }
    all
}
fn round_in(outer: &str, n: i64) -> String {
    if outer.is_empty() { n.to_string() } else { format!("{outer}.{n}") }
}

pub fn is_over(run: &RunRow) -> bool {
    run.ended_at.is_some()
}
pub fn load(tx: &Tx, id: Id<Run>) -> Result<Flow> {
    let run = tx.get::<RunRow>(&id)?.ok_or_else(missing)?;
    let (graph, rules) = match (&run.draft.0, run.version_id) {
        (Some((g, r)), _) => (g.clone(), r.clone()),
        (None, Some(v)) => tx.get::<VersionRow>(&v)?.map(|v| (v.graph.0, v.rules.0)).ok_or_else(missing)?,
        _ => return Err(missing()),
    };
    Ok(Flow { run, graph, rules })
}

pub struct New<'a> {
    pub id: Id<Run>,
    pub workflow: &'a WorkflowRow,
    /// Instead of the published version, with the access of this user.
    pub draft: Option<(Graph, Rules, UserId)>,
    pub trigger: String,
    pub kind: &'static str,
    pub by: Option<UserId>,
    pub input: Value,
    pub cause: Option<&'a RunRow>,
    /// The step that waits for it.
    pub parent: Option<&'a StepRow>,
}
/// Nothing if there are too many already and the rules say to leave it out.
pub fn start(tx: &Tx, n: New) -> Result<Option<RunRow>> {
    if let Some(run) = tx.get::<RunRow>(&n.id)? {
        return if run.workflow_id == n.workflow.id { Ok(Some(run)) } else { Err(error("kinetic.id_taken", "There is another run with this id.")) };
    }
    let w = n.workflow;
    if w.deleted {
        return Err(missing());
    }
    let (run_as, version, draft, rules) = match n.draft {
        Some((g, r, user)) => (user, None, Json(Some((g, r.clone()))), r),
        None => {
            let not = || error("kinetic.not_published", "This workflow was never published.");
            let v = tx.get::<VersionRow>(&w.version_id.ok_or_else(not)?)?.ok_or_else(not)?;
            (w.run_as.ok_or_else(not)?, Some((v.id, v.number)), Json(None), v.rules.0)
        }
    };
    let is_draft = version.is_none();
    if !is_draft && let Some(waiting) = no_place(tx, w.id, &rules)? {
        if rules.too_many == TooMany::LeaveOut {
            return Ok(None);
        }
        if waiting >= MOST_WAITING {
            return Err(error("kinetic.too_many", format!("{MOST_WAITING} runs of this workflow are waiting already.")));
        }
    }
    let run = RunRow {
        id: n.id, workflow_id: w.id, version_id: version.map(|v| v.0), version: version.map(|v| v.1), draft, state: "queued".into(), trigger: n.trigger, kind: n.kind.into(), run_as,
        started_by: n.by, only_for: is_draft.then_some(run_as), only_step: None, trace: Id::<Run>::new().to_string(), cause_id: n.cause.map(|c| c.id),
        depth: n.cause.map_or(0, |c| c.depth + 1), parent_id: n.parent.map(|p| p.id), parent_run_id: n.parent.map(|p| p.run_id), again_id: None, step: None, about: None, bytes: 0,
        steps: 0, created_at: tx.now(), started_at: None, ended_at: None,
    };
    add(tx, &run, n.input)?;
    start_waiting(tx, w.id, Some(run.id))?;
    tx.get(&n.id)
}
/// Saves a new run with what started it.
pub fn add(tx: &Tx, run: &RunRow, input: Value) -> Result<()> {
    let size = size(&input);
    if size > MOST_VALUE {
        return Err(error("kinetic.too_large", "What starts a run can have 1 MB."));
    }
    tx.insert(run)?;
    let row = StepRow { state: "done".into(), started_at: Some(run.created_at), ended_at: Some(run.created_at), output_size: size as u32, ..new_row(run.id, &run.trigger, "") };
    tx.insert(&row)?;
    tx.insert(&ValueRow { step_id: row.id, which: "output".into(), value: Json(input), size: size as u32 })
}
/// How many wait already, if this one has to wait too.
fn no_place(tx: &Tx, w: Id<Workflow>, rules: &Rules) -> Result<Option<u64>> {
    let of = |states: &[&str]| tx.count(runs_of(w).filter(RunRow::ONLY_FOR.eq(None)).filter(RunRow::STATE.is_in(states.iter().map(|s| s.to_string()))));
    let waiting = of(&["queued"])?;
    Ok(if waiting > 0 || of(&["running", "waiting"])? >= rules.at_once.clamp(1, 20) as u64 { Some(waiting) } else { None })
}
pub fn runs_of(w: Id<Workflow>) -> twodb_sdk::Query<RunRow> {
    RunRow::query().all_spaces().filter(RunRow::WORKFLOW_ID.eq(w))
}
/// Lets the next ones begin, if there is room. Drafts always.
pub fn start_waiting(tx: &Tx, w: Id<Workflow>, new: Option<Id<Run>>) -> Result<()> {
    if let Some(id) = new
        && let Some(run) = tx.get::<RunRow>(&id)?
        && run.only_for.is_some()
    {
        return begin(tx, load(tx, id)?);
    }
    loop {
        let next = runs_of(w).filter(RunRow::STATE.eq("queued".to_string())).filter(RunRow::ONLY_FOR.eq(None)).order(RunRow::CREATED_AT.asc()).limit(1);
        let Some(next) = tx.first(next)? else { return Ok(()) };
        let f = load(tx, next.id)?;
        let open = tx.count(runs_of(w).filter(RunRow::ONLY_FOR.eq(None)).filter(RunRow::STATE.is_in(["running".to_string(), "waiting".to_string()])))?;
        if open >= f.rules.at_once.clamp(1, 20) as u64 {
            return news_of(tx, &next);
        }
        begin(tx, f)?;
    }
}
pub fn begin(tx: &Tx, mut f: Flow) -> Result<()> {
    f.run.state = "running".into();
    f.run.started_at = Some(tx.now());
    save(tx, &f)?;
    let limit = f.rules.time_limit.clamp(1, 90 * 24 * 3600);
    tx.enqueue(TooLate { run: f.run.id }.after(Duration::from_secs(limit)))?;
    // One that repeats another begins with its loops half done.
    let mut levels = vec![(None, String::new())];
    for l in tx.all(StepRow::query().filter(StepRow::RUN_ID.eq(f.run.id)).filter(StepRow::STATE.eq("waiting".to_string())).filter(StepRow::ROUNDS.is_not_null()))? {
        for n in 0..l.begun {
            if world::value(tx, l.id, &format!("r/{n:06}"))?.is_none() {
                levels.push((Some(l.step.clone()), round_in(&l.round, n)));
            }
        }
    }
    advance(tx, &mut f, levels)
}
fn save(tx: &Tx, f: &Flow) -> Result<()> {
    tx.edit(&f.run.id, |r: &mut RunRow| *r = f.run.clone()).map(drop)
}

pub fn new_row(run: Id<Run>, step: &str, round: &str) -> StepRow {
    StepRow {
        id: step_id(run, step, round), run_id: run, step: step.into(), round: round.into(), state: "ready".into(), way: None, tries: 0, starts: 0, error: None, about: None, event: None, job: None,
        child_id: None, until: None, rounds: None, begun: 0, open: 0, copied: false, input_size: 0, output_size: 0, started_at: None, ended_at: None,
    }
}
fn size(v: &Value) -> usize {
    serde_json::to_vec(v).map_or(0, |v| v.len())
}
/// Too large is a failure of the step.
pub fn put(tx: &Tx, f: &mut Flow, id: Id<StepRun>, which: &str, value: Value) -> Result<std::result::Result<u32, Fail>> {
    let size = size(&value);
    if size > MOST_VALUE {
        return Ok(Err(Fail::for_good(format!("This has {:.1} MB, but a value can have 1 MB.", size as f64 / (1 << 20) as f64))));
    }
    if f.run.bytes + size as i64 > MOST_BYTES {
        return Ok(Err(Fail::for_good("All values of a run together can have 50 MB.")));
    }
    let key = (id, which.to_string());
    let row = ValueRow { step_id: id, which: which.into(), value: Json(value), size: size as u32 };
    f.run.bytes += size as i64;
    match tx.get::<ValueRow>(&key)? {
        Some(old) => {
            f.run.bytes -= old.size as i64;
            tx.edit(&key, |v: &mut ValueRow| *v = row)?;
        }
        None => tx.insert(&row)?,
    }
    Ok(Ok(size as u32))
}

/// What a step says about its work. One for which there is no place is no reason to fail.
pub fn put_log(tx: &Tx, id: Id<StepRun>, log: Value) -> Result<()> {
    let mut f = load(tx, tx.get::<StepRow>(&id)?.ok_or_else(missing)?.run_id)?;
    if put(tx, &mut f, id, "log", log)?.is_ok() {
        save(tx, &f)?;
    }
    Ok(())
}

fn have(row: &StepRow) -> Have {
    match &*row.state {
        "done" | "failed" => Have::Left(row.way.clone()),
        "skipped" => Have::Skipped,
        _ => Have::Open,
    }
}
type Level = (Option<String>, String);

pub fn do_job(id: Id<StepRun>) -> twodb_sdk::Planned<DoStep> {
    DoStep { step: id }.once(format!("step/{id}"))
}
/// Goes on in these levels: the workflow itself, or one round of a loop.
pub fn advance(tx: &Tx, f: &mut Flow, mut levels: Vec<Level>) -> Result<()> {
    while let Some((inside, round)) = levels.pop() {
        if is_over(&f.run) {
            return Ok(());
        }
        let rows: Vec<StepRow> = tx.all(StepRow::query().filter(StepRow::RUN_ID.eq(f.run.id)).filter(StepRow::ROUND.eq(round.clone())))?;
        let in_level = |id: &str| step(&f.graph, id).is_some_and(|s| s.inside == inside);
        let all: HashMap<String, Have> = rows.iter().filter(|r| in_level(&r.step)).map(|r| (r.step.clone(), have(r))).collect();
        // The test of one step. Nothing comes before or after it.
        if let Some(only) = f.run.only_step.clone() {
            if all.get(&only).is_some_and(|h| *h != Have::Open) {
                end(tx, f, RunState::Done, None, None)?;
            }
            continue;
        }
        let next = flow::next(&f.graph, inside.as_deref(), &f.run.trigger, &all);
        f.run.steps += (next.ready.len() + next.skip.len()) as i64;
        if f.run.steps > MOST_ROWS {
            return end(tx, f, RunState::Failed, None, Some(format!("A run can have {MOST_ROWS} steps, with all rounds of its loops.")));
        }
        for s in &next.skip {
            tx.insert(&StepRow { state: "skipped".into(), ended_at: Some(tx.now()), ..new_row(f.run.id, s, &round) })?;
        }
        let mut pinned = false;
        for s in &next.ready {
            let row = new_row(f.run.id, s, &round);
            let pin = match f.run.only_for {
                Some(_) => tx.get::<PinRow>(&(f.run.workflow_id, s.clone()))?,
                None => None,
            };
            tx.insert(&row)?;
            if let Some(pin) = pin
                && let Ok(size) = put(tx, f, row.id, "output", pin.value.0)?
            {
                // The usual way out. One of a condition cannot be pinned.
                settle(tx, f, row.id, |r| (r.state, r.copied, r.output_size) = ("done".into(), true, size))?;
                pinned = true;
                continue;
            }
            tx.enqueue(do_job(row.id))?;
            news_step(tx, f, &row)?;
        }
        if pinned {
            levels.push((inside, round));
        } else if next.complete {
            match &inside {
                None => return end(tx, f, RunState::Done, None, None),
                Some(l) => levels.extend(round_done(tx, f, l, &round)?),
            }
        }
    }
    refresh(tx, f)
}
/// Whether the run waits for something, and for what.
fn refresh(tx: &Tx, f: &mut Flow) -> Result<()> {
    if is_over(&f.run) {
        return Ok(());
    }
    let of = |states: &[&str]| StepRow::query().filter(StepRow::RUN_ID.eq(f.run.id)).filter(StepRow::STATE.is_in(states.iter().map(|s| s.to_string())));
    let (state, step, about) = match tx.first(of(&["ready", "running"]))? {
        Some(_) => ("running", None, None),
        None => match tx.first(of(&["waiting"]).filter(StepRow::ROUNDS.eq(None)))? {
            Some(w) => ("waiting", Some(w.step), w.about),
            None => ("running", None, None),
        },
    };
    let changed = f.run.state != state || f.run.step != step || f.run.about != about;
    (f.run.state, f.run.step, f.run.about) = (state.into(), step, about);
    save(tx, f)?;
    if changed { news_of(tx, &f.run) } else { Ok(()) }
}
pub fn news_of(tx: &Tx, run: &RunRow) -> Result<()> {
    tell(tx, run.only_for, run.workflow_id, Some(run.id), News::Run { run: run_info(run)? })
}
pub fn news_step(tx: &Tx, f: &Flow, row: &StepRow) -> Result<()> {
    tell(tx, f.run.only_for, f.run.workflow_id, Some(f.run.id), News::Step { run: f.run.id, step: step_info(row)? })
}

/// One round of the loop `l` is over. Gives the levels to look at next.
fn round_done(tx: &Tx, f: &mut Flow, l: &str, round: &str) -> Result<Vec<Level>> {
    let Some((outer, n, _)) = inner_rounds(round).pop() else { return Ok(vec![]) };
    let Some(row) = tx.get::<StepRow>(&step_id(f.run.id, l, &outer))?.filter(|r| r.state == "waiting") else { return Ok(vec![]) };
    let Some(s) = step(&f.graph, l).cloned() else { return Ok(vec![]) };
    let Does::ForEach { result, .. } = &s.does else { return Ok(vec![]) };
    let result = match result.as_ref().filter(|r| !r.trim().is_empty()) {
        Some(text) => words::fill(text, &world::of(tx, f, &s, round, true, text)?.ready()),
        None => Ok(result_of(tx, f, Some(l), round)?),
    };
    let saved = match result {
        Ok(v) => put(tx, f, row.id, &format!("r/{n:06}"), v)?.map(drop),
        Err(e) => Err(Fail::for_good(e)),
    };
    if let Err(e) = saved {
        return fail(tx, f, row, e);
    }
    let total = row.rounds.unwrap_or(0);
    let more = row.begun < total;
    let row = tx.edit(&row.id, |r: &mut StepRow| {
        if more { r.begun += 1 } else { r.open -= 1 }
    })?;
    if more {
        return Ok(vec![(Some(l.into()), round_in(&outer, row.begun - 1))]);
    }
    if row.open > 0 { Ok(vec![]) } else { loop_done(tx, f, row) }
}
fn loop_done(tx: &Tx, f: &mut Flow, row: StepRow) -> Result<Vec<Level>> {
    let mut all = vec![];
    for n in 0..row.rounds.unwrap_or(0) {
        all.push(world::value(tx, row.id, &format!("r/{n:06}"))?.unwrap_or_default());
    }
    done(tx, f, row, None, Value::Array(all))
}
/// What a workflow or a round of a loop gives: the result of its last step. If there are several, an object with a field for each.
pub fn result_of(tx: &Tx, f: &Flow, inside: Option<&str>, round: &str) -> Result<Value> {
    let last = f.graph.steps.iter().filter(|s| s.inside.as_deref() == inside && !f.graph.lines.iter().any(|l| l.from == s.id));
    let mut found = vec![];
    for s in last {
        if let Some(v) = world::value(tx, step_id(f.run.id, &s.id, round), "output")? {
            found.push((s.name.clone(), v));
        }
    }
    Ok(match found.len() {
        0 => Value::Null,
        1 => found.remove(0).1,
        _ => Value::Object(found.into_iter().collect()),
    })
}
fn level_of(f: &Flow, row: &StepRow) -> Level {
    (step(&f.graph, &row.step).and_then(|s| s.inside.clone()), row.round.clone())
}

fn done(tx: &Tx, f: &mut Flow, row: StepRow, way: Option<String>, output: Value) -> Result<Vec<Level>> {
    let size = match put(tx, f, row.id, "output", output)? {
        Ok(size) => size,
        Err(e) => return fail(tx, f, row, e),
    };
    settle(tx, f, row.id, |r| (r.state, r.way, r.error, r.output_size) = ("done".into(), way, None, size))
}
fn settle(tx: &Tx, f: &Flow, id: Id<StepRun>, change: impl FnOnce(&mut StepRow)) -> Result<Vec<Level>> {
    let now = tx.now();
    let row = tx.edit(&id, |r: &mut StepRow| {
        (r.about, r.event, r.until, r.ended_at) = (None, None, None, Some(now));
        change(r)
    })?;
    news_step(tx, f, &row)?;
    Ok(vec![level_of(f, &row)])
}
fn fail(tx: &Tx, f: &mut Flow, row: StepRow, e: Fail) -> Result<Vec<Level>> {
    let Some(s) = step(&f.graph, &row.step).cloned() else { return Err(missing()) };
    let text = short(&e.text, 2000);
    if e.again && row.tries < s.tries as i64 && row.rounds.is_none() {
        let pause = PAUSES[(row.tries as usize).min(PAUSES.len() - 1)].max(e.pause.unwrap_or(0)).min(DAY);
        let until = tx.now() + pause;
        let row = tx.edit(&row.id, |r: &mut StepRow| {
            (r.state, r.about, r.event, r.job, r.child_id) = ("ready".into(), None, None, None, None);
            (r.tries, r.starts, r.error, r.until) = (r.tries + 1, 0, Some(text), Some(until));
        })?;
        // An agent begins anew.
        for a in tx.all(AgentRow::query().filter(AgentRow::STEP_ID.eq(row.id)))? {
            tx.delete::<AgentRow>(&(a.step_id, a.n))?;
        }
        tx.enqueue(do_job(row.id).after(Duration::from_millis(pause as u64)))?;
        news_step(tx, f, &row)?;
        return Ok(vec![]);
    }
    // Rounds that still work.
    if row.rounds.is_some() {
        let prefix = round_in(&row.round, 0);
        let prefix = prefix.trim_end_matches('0');
        for r in open_steps(tx, f.run.id)?.into_iter().filter(|r| r.round.starts_with(prefix) && inside_of(f, &r.step, &row.step)) {
            stop_step(tx, f, r)?;
        }
    }
    let (way, stops) = match s.if_failed {
        IfFailed::Stop => (None, true),
        IfFailed::GoOn => (None, false),
        IfFailed::OtherWay => (Some("failed".to_string()), false),
    };
    let size = if stops { 0 } else { put(tx, f, row.id, "output", json!({ "error": text }))?.unwrap_or(0) };
    let about = text.clone();
    let next = settle(tx, f, row.id, |r| (r.state, r.way, r.error, r.output_size, r.tries) = ("failed".into(), way, Some(text), size, r.tries + 1))?;
    if stops {
        end(tx, f, RunState::Failed, Some(row.step), Some(about))?;
        return Ok(vec![]);
    }
    Ok(next)
}
fn inside_of(f: &Flow, id: &str, of: &str) -> bool {
    step(&f.graph, id).is_some_and(|s| kinetic_core::around(&f.graph, s).iter().any(|l| l.id == of))
}
fn open_steps(tx: &Tx, run: Id<Run>) -> Result<Vec<StepRow>> {
    tx.all(StepRow::query().filter(StepRow::RUN_ID.eq(run)).filter(StepRow::STATE.is_in(["ready", "running", "waiting"].map(String::from))))
}
/// Also what it waits for.
fn stop_step(tx: &Tx, f: &Flow, row: StepRow) -> Result<()> {
    let now = tx.now();
    let row = tx.edit(&row.id, |r: &mut StepRow| (r.state, r.event, r.until, r.ended_at) = ("stopped".into(), None, None, Some(now)))?;
    if let Some(child) = row.child_id
        && let Some(run) = tx.get::<RunRow>(&child)?.filter(|r| !is_over(r) && r.parent_id == Some(row.id))
    {
        // It must not wake this one up.
        tx.edit(&run.id, |r: &mut RunRow| r.parent_id = None)?;
        end(tx, &mut load(tx, child)?, RunState::Stopped, None, Some("The run that started it was stopped.".into()))?;
    }
    if let Some(job) = &row.job {
        tx.enqueue(StopWork { job: job.parse().map_err(Error::internal)?, user: f.run.run_as })?;
    }
    news_step(tx, f, &row)
}

/// Ends a run. `step` and `about` say what failed.
pub fn end(tx: &Tx, f: &mut Flow, state: RunState, at: Option<String>, about: Option<String>) -> Result<()> {
    if is_over(&f.run) {
        return Ok(());
    }
    let now = tx.now();
    (f.run.state, f.run.step, f.run.about, f.run.ended_at) = (text_of(state), at, about, Some(now));
    save(tx, f)?;
    for row in open_steps(tx, f.run.id)? {
        stop_step(tx, f, row)?;
    }
    for a in tx.all(ApprovalRow::query().all_spaces().filter(ApprovalRow::RUN_ID.eq(f.run.id)).filter(ApprovalRow::ANSWERED_AT.eq(None)))? {
        tx.edit(&a.id, |a: &mut ApprovalRow| a.answered_at = Some(now))?;
        tell(tx, a.only_for, a.workflow_id, None, News::Approvals)?;
    }
    news_of(tx, &f.run)?;
    if f.run.only_for.is_none() {
        let failed = state == RunState::Failed;
        let w = tx.edit(&f.run.workflow_id, |w: &mut WorkflowRow| match state {
            RunState::Done => w.failures = 0,
            RunState::Failed => w.failures += 1,
            _ => {}
        })?;
        if failed && w.failures >= MOST_FAILURES && w.active {
            crate::workflows::switch_off(tx, w.id, Some(format!("{MOST_FAILURES} runs in a row failed.")))?;
        }
        tx.emit(RunEnded { run: f.run.id, workflow: f.run.workflow_id, state })?;
    }
    tx.enqueue(Ended { run: f.run.id })?;
    if let Some(parent) = f.run.parent_id
        && let Some(row) = tx.get::<StepRow>(&parent)?
    {
        let outcome = match state {
            RunState::Done => Outcome::Done { way: None, output: result_of(tx, f, None, "")? },
            _ => {
                let why = f.run.about.clone().unwrap_or_else(|| "it was stopped".into());
                Outcome::Failed(Fail::new(format!("The other workflow did not work: {why}")))
            }
        };
        finish(tx, row.id, None, outcome)?;
    }
    Ok(())
}

/// Saves what a step came to, and goes on. Nothing happens if it is over already, e.g. because the run was stopped meanwhile.
pub fn finish(tx: &Tx, id: Id<StepRun>, input: Option<Value>, outcome: Outcome) -> Result<bool> {
    let Some(mut row) = tx.get::<StepRow>(&id)?.filter(|r| ["ready", "running", "waiting"].contains(&&*r.state)) else { return Ok(false) };
    let mut f = load(tx, row.run_id)?;
    if is_over(&f.run) {
        return Ok(false);
    }
    if let Some(input) = input {
        // Too large to be shown is no reason to fail.
        if let Ok(size) = put(tx, &mut f, id, "input", input)? {
            row = tx.edit(&id, |r: &mut StepRow| r.input_size = size)?;
        }
    }
    let levels = match outcome {
        Outcome::Done { way, output } => done(tx, &mut f, row, way, output)?,
        Outcome::Failed(e) => fail(tx, &mut f, row, e)?,
        Outcome::Waits(w) => waits(tx, &mut f, row, *w)?,
        Outcome::GoesOn => {
            tx.edit(&id, |r: &mut StepRow| (r.state, r.starts) = ("ready".into(), 0))?;
            tx.enqueue(do_job(id))?;
            vec![]
        }
    };
    advance(tx, &mut f, levels)?;
    Ok(true)
}
fn waits(tx: &Tx, f: &mut Flow, row: StepRow, w: Waits) -> Result<Vec<Level>> {
    if let Some(a) = &w.approval
        && tx.get::<ApprovalRow>(&a.id)?.is_none()
    {
        tx.insert(a)?;
        let to = match step(&f.graph, &row.step).map(|s| &s.does) {
            Some(Does::Approval { tell, .. }) if a.only_for.is_none() => tell.clone(),
            _ => vec![],
        };
        if !to.is_empty() {
            let title = tx.get::<WorkflowRow>(&a.workflow_id)?.map_or(String::new(), |w| w.name);
            tx.enqueue(Tell { to, title, body: short(&a.text, 300), page: format!("/approvals/{}", a.id) })?;
        }
        tell(tx, a.only_for, a.workflow_id, None, News::Approvals)?;
    }
    let row = tx.edit(&row.id, |r: &mut StepRow| {
        (r.state, r.about, r.until, r.event, r.job) = ("waiting".into(), Some(w.about).filter(|a| !a.is_empty()), w.until, w.event, w.job);
        r.child_id = w.child;
    })?;
    if let Some(at) = w.until {
        tx.enqueue(Wake { step: row.id, at }.after(Duration::from_millis((at - tx.now()).max(0) as u64)))?;
    }
    let Some(list) = w.list else {
        news_step(tx, f, &row)?;
        return Ok(vec![]);
    };
    let total = list.as_array().map_or(0, Vec::len);
    if total > MOST_ROUNDS {
        return fail(tx, f, row, Fail::for_good(format!("This list has {total} entries, but a loop can have {MOST_ROUNDS} rounds.")));
    }
    if let Err(e) = put(tx, f, row.id, "list", list)? {
        return fail(tx, f, row, e);
    }
    let at_once = match step(&f.graph, &row.step).map(|s| &s.does) {
        Some(Does::ForEach { at_once, .. }) => (*at_once).clamp(1, 10) as i64,
        _ => 1,
    };
    // Trying the loop alone shows what it would go through.
    if f.run.only_step.is_some() {
        let list = world::value(tx, row.id, "list")?.unwrap_or_default();
        return done(tx, f, row, None, list);
    }
    let begin = at_once.min(total as i64);
    let row = tx.edit(&row.id, |r: &mut StepRow| (r.rounds, r.begun, r.open) = (Some(total as i64), begin, begin))?;
    news_step(tx, f, &row)?;
    if total == 0 {
        return loop_done(tx, f, row);
    }
    Ok((0..begin).rev().map(|n| (Some(row.step.clone()), round_in(&row.round, n))).collect())
}

pub fn run_info(r: &RunRow) -> Result<RunInfo> {
    Ok(RunInfo {
        id: r.id, workflow: r.workflow_id, version: r.version, state: read_text(&r.state)?, by: r.kind.clone(), runs_as: r.run_as, started_by: r.started_by,
        parent: r.parent_run_id, again: r.again_id, step: r.step.clone(), about: r.about.clone(), created: r.created_at, started: r.started_at, ended: r.ended_at,
    })
}
pub fn step_info(r: &StepRow) -> Result<StepInfo> {
    Ok(StepInfo {
        id: r.id, step: r.step.clone(), round: r.round.clone(), state: read_text(&r.state)?, way: r.way.clone(), tries: r.tries as u32, error: r.error.clone(), about: r.about.clone(),
        started: r.started_at, ended: r.ended_at, until: r.until, input_size: r.input_size, output_size: r.output_size, rounds: r.rounds.map(|n| n as u32), job: r.job.clone(), child: r.child_id,
        copied: r.copied,
    })
}
