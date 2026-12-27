//! Does the steps, each in a job of its own.
use crate::{Cx, HOUR, Kinetic, MINUTE, SECOND, agent, ask, engine::{self, Fail, Flow, Outcome, Waits}, error, list, machines, missing, tables::*, web, world::{self, World}};
use kinetic_api::*;
use kinetic_core::{flow::{self, Have}, step, times, words::{self, Around}};
use serde_json::{Value, json};
use std::{collections::HashMap, time::Duration};
use tokio::sync::{Semaphore, SemaphorePermit};
use twodb_sdk::prelude::*;

/// Of those that wait for others, so they never take all jobs of the server.
const SLOW: usize = 4;
static PLACES: Semaphore = Semaphore::const_new(SLOW);
/// So often the server may stop in the same step.
const MOST_STARTS: i64 = 5;

pub fn register(r: &mut Registrar<Kinetic>) {
    r.job(async |cx: Cx, q: DoStep| do_step(cx, q.step, false).await);
    r.job(async |cx: Cx, q: DoAgentStep| do_step(cx, q.step, true).await);
    r.job(wake);
    r.job(too_late);
}

/// Everything that a step needs.
pub struct Work {
    pub flow: Flow,
    pub step: Step,
    pub row: StepRow,
    pub world: World,
    pub spaces: Vec<SpaceId>,
    /// Merge: what came, by the name of the step.
    came: Vec<(String, Value)>,
}
impl Work {
    pub fn seed(&self) -> String {
        self.row.id.to_string()
    }
}
fn is_slow(d: &Does) -> bool {
    matches!(d, Does::Action { .. } | Does::Http { .. } | Does::Ask { .. })
}

type Begun = Option<(Box<Work>, Option<SemaphorePermit<'static>>)>;
async fn do_step(cx: Cx, id: Id<StepRun>, for_agents: bool) -> Result<()> {
    let begun: Begun = crate::db(&cx).tx(move |tx| begin(tx, id, for_agents)).await?;
    // The server may have stopped after it was saved that this step waits for a machine.
    let Some((work, _place)) = begun else { return machines::look(&cx, id, None).await };
    // From here on with the access of whoever published it.
    let run = &work.flow.run;
    let theirs = match cx.as_user(run.run_as, &work.spaces, run.trace.parse().map_err(Error::internal)?, "a step of a workflow").await {
        Ok(cx) => cx,
        Err(e) if e.code == "user_inactive" => {
            let run = run.id;
            return crate::db(&cx).tx(move |tx| engine::end(tx, &mut engine::load(tx, run)?, RunState::Failed, None, Some("Whoever published this workflow is not a member any more.".into()))).await;
        }
        Err(e) => return Err(e),
    };
    let (mut input, mut outcome, secrets) = act(&theirs, &work).await;
    if !secrets.is_empty() {
        if let Some(i) = &mut input {
            web::hide(i, &secrets);
        }
        match &mut outcome {
            Outcome::Done { output, .. } => web::hide(output, &secrets),
            Outcome::Failed(f) => f.text = web::hidden(&f.text, &secrets),
            Outcome::Waits(_) | Outcome::GoesOn => {}
        }
    }
    let job = if let Outcome::Waits(w) = &outcome { w.job.clone() } else { None };
    let mine = (work.row.tries, work.row.starts);
    let saved = crate::db(&cx)
        .tx(move |tx| {
            // It was started once more while this one still worked. Then only the newer one counts.
            if tx.get::<StepRow>(&id)?.is_some_and(|r| (r.tries, r.starts) != mine) {
                return Ok(None);
            }
            engine::finish(tx, id, input, outcome).map(Some)
        })
        .await?;
    let Some(saved) = saved else { return Ok(()) };
    match job {
        // It can be over before it was saved that somebody waits for it.
        Some(_) if saved => machines::look(&cx, id, None).await,
        // The run was stopped while the job was started.
        Some(job) => machines::stop(&theirs, job.parse().map_err(Error::internal)?).await,
        None => Ok(()),
    }
}

fn begin(tx: &crate::Tx, id: Id<StepRun>, for_agents: bool) -> Result<Begun> {
    let Some(row) = tx.get::<StepRow>(&id)?.filter(|r| ["ready", "running"].contains(&&*r.state)) else { return Ok(None) };
    if row.until.is_some_and(|u| u > tx.now()) {
        // It failed, and this is not the job for the next try.
        return Ok(None);
    }
    let flow = engine::load(tx, row.run_id)?;
    if engine::is_over(&flow.run) {
        return Ok(None);
    }
    let step = step(&flow.graph, &row.step).cloned().ok_or_else(missing)?;
    if matches!(step.does, Does::Agent { .. }) && !for_agents {
        tx.enqueue(DoAgentStep { step: id }.once(format!("step/{id}")))?;
        return Ok(None);
    }
    let place = if is_slow(&step.does) {
        match PLACES.try_acquire().ok() {
            Some(p) => Some(p),
            None => {
                tx.enqueue(engine::do_job(id).after(Duration::from_secs(1)))?;
                return Ok(None);
            }
        }
    } else {
        None
    };
    if row.starts >= MOST_STARTS {
        engine::finish(tx, id, None, Outcome::Failed(Fail::for_good("The server or the machine stopped while it did this step, again and again.")))?;
        return Ok(None);
    }
    let now = tx.now();
    let row = tx.edit(&id, |r: &mut StepRow| {
        (r.state, r.starts, r.until) = ("running".into(), r.starts + 1, None);
        r.started_at.get_or_insert(now);
        if matches!(step.does, Does::Code { .. } | Does::Command { .. }) && r.job.is_none() {
            // Known before it starts, so that a second try after a stop of the server finds it.
            r.job = Some(machines::job_id(r));
        }
    })?;
    let texts = serde_json::to_string(&step.does).map_err(Error::internal)?;
    let world = world::of(tx, &flow, &step, &row.round, false, &texts)?;
    let mut came = vec![];
    if let Does::Merge { .. } = step.does {
        let rows: Vec<StepRow> = tx.all(StepRow::query().filter(StepRow::RUN_ID.eq(row.run_id)).filter(StepRow::ROUND.eq(row.round.clone())))?;
        let have: HashMap<String, Have> = rows
            .iter()
            .filter(|r| ["done", "failed"].contains(&&*r.state))
            .map(|r| (r.step.clone(), Have::Left(r.way.clone())))
            .collect();
        for from in flow::came_from(&flow.graph, &step.id, &flow.run.trigger, &have) {
            let name = kinetic_core::step(&flow.graph, from).map_or("trigger", |s| &s.name).to_string();
            came.push((name, world::value(tx, engine::step_id(row.run_id, from, &row.round), "output")?.unwrap_or_default()));
        }
    }
    let spaces = tx.spaces_of::<WorkflowRow>(&flow.run.workflow_id)?;
    engine::news_step(tx, &flow, &row)?;
    Ok(Some((Box::new(Work { flow, step, row, world, spaces, came }), place)))
}

/// What went in, what came out, and what must not be shown.
type Acted = (Option<Value>, Outcome, Vec<String>);
async fn act(cx: &Cx, w: &Work) -> Acted {
    let around = w.world.clone().ready();
    let mut secrets = vec![];
    let mut input = None;
    let limit = Duration::from_secs(w.step.time_limit.unwrap_or(match w.step.does {
        Does::Http { .. } => 60,
        Does::Ask { .. } => 600,
        _ => 300,
    }) as u64);
    let work = kind(cx, w, &around, &mut input, &mut secrets);
    let outcome = if is_slow(&w.step.does) {
        // The job itself has 30 minutes.
        let limit = limit.min(Duration::from_secs(25 * 60));
        tokio::time::timeout(limit, work).await.unwrap_or_else(|_| Err(Fail::new(format!("It took longer than {} seconds.", limit.as_secs()))))
    } else {
        work.await
    };
    (input, outcome.unwrap_or_else(Outcome::Failed), secrets)
}
fn done(output: Value) -> std::result::Result<Outcome, Fail> {
    Ok(Outcome::Done { way: None, output })
}
fn wrong(e: String) -> Fail {
    Fail::for_good(e)
}

async fn kind(cx: &Cx, w: &Work, around: &Around, input: &mut Option<Value>, secrets: &mut Vec<String>) -> std::result::Result<Outcome, Fail> {
    let now = cx.now();
    // The longest that it may wait, from its first start.
    let limit = |usual: i64| w.row.started_at.unwrap_or(now) + w.step.time_limit.map_or(usual, |s| s as i64 * SECOND);
    match &w.step.does {
        Does::Set { values } => done(words::fill_all(&values.0, around).map_err(wrong)?),
        Does::If { test } => {
            let yes = words::is_true(test, around).map_err(wrong)?;
            Ok(Outcome::Done { way: Some(yes.to_string()), output: yes.into() })
        }
        Does::Switch { cases } => {
            let mut way = "otherwise".to_string();
            for c in cases {
                if words::is_true(&c.test, around).map_err(|e| wrong(format!("{}: {e}", c.name)))? {
                    way = c.name.clone();
                    break;
                }
            }
            Ok(Outcome::Done { output: way.clone().into(), way: Some(way) })
        }
        Does::ForEach { list, .. } => {
            let v = words::fill(list, around).map_err(wrong)?;
            if !v.is_array() {
                return Err(wrong("This is no list.".into()));
            }
            Ok(Outcome::Waits(Box::new(Waits { list: Some(v), ..Waits::default() })))
        }
        Does::Merge { how } => {
            let mut came = w.came.clone().into_iter();
            done(match how {
                Merge::Together => Value::Object(came.collect()),
                Merge::First => came.next().map_or(Value::Null, |c| c.1),
                Merge::List => Value::Array(came.flat_map(|c| if let Value::Array(all) = c.1 { all } else { vec![c.1] }).collect()),
            })
        }
        Does::Action { action, input: fields } => {
            let action = list::action_of(action).filter(|a| cx.has_plugin(a.plugin)).ok_or_else(|| wrong("This action does not exist on this server.".into()))?;
            let v = words::fill_all(&fields.0, around).map_err(wrong)?;
            *input = Some(v.clone());
            done((action.run)(cx.clone(), v, w.seed()).await?)
        }
        Does::Http { method, url, headers, query, body, credential, any_status } => {
            let ask = web::Ask { method, url, headers, query, body: body.as_ref().map(|b| &b.0), credential: *credential, any_status: *any_status };
            web::ask(cx, ask, around, &w.seed(), input, secrets).await.map(|output| Outcome::Done { way: None, output })
        }
        Does::Wait { until } => {
            let (about, until, event) = match until {
                Until::Seconds { seconds } => {
                    let v = words::fill(seconds, around).map_err(wrong)?;
                    let n = v.as_f64().or_else(|| v.as_str()?.trim().parse().ok()).filter(|n| (0.0..=90.0 * 24.0 * 3600.0).contains(n));
                    let n = n.ok_or_else(|| wrong(format!("{v} is no number of seconds up to 90 days.")))?;
                    ("a time", w.row.started_at.unwrap_or(now) + (n * 1000.0) as i64, None)
                }
                Until::Time { at } => ("a time", times::read_time(&words::fill(at, around).map_err(wrong)?).map_err(wrong)?, None),
                Until::Event { event, seconds, .. } => (list::event_of(event).map_or("an event", |e| e.title), w.row.started_at.unwrap_or(now) + *seconds as i64 * SECOND, Some(event.clone())),
            };
            Ok(Outcome::Waits(Box::new(Waits { about: about.into(), until: Some(until), event, ..Waits::default() })))
        }
        Does::Approval { text, seconds, .. } => {
            let text = words::text(text, around).map_err(wrong)?;
            let until = seconds.map(|s| w.row.started_at.unwrap_or(now) + s as i64 * SECOND).or(w.step.time_limit.map(|_| limit(0)));
            let run = &w.flow.run;
            let approval = ApprovalRow {
                id: Id::derived("kinetic.approval", &format!("{}/{}", w.row.id, w.row.tries)), workflow_id: run.workflow_id, run_id: run.id, step_id: w.row.id, only_for: run.only_for,
                name: w.step.name.clone(), text: crate::short(&text, 5000), until, asked_at: now, yes: None, note: String::new(), answered_by: None, answered_at: None,
            };
            Ok(Outcome::Waits(Box::new(Waits { about: "an approval".into(), until, approval: Some(approval), ..Waits::default() })))
        }
        Does::Workflow { workflow, input: fields, wait } => {
            let v = words::fill_all(&fields.0, around).map_err(wrong)?;
            *input = Some(v.clone());
            let (row, workflow, wait, until) = (w.row.clone(), *workflow, *wait, w.step.time_limit.map(|_| limit(HOUR)));
            let id = Id::derived("kinetic.child", &format!("{}/{}", row.id, row.tries));
            let started: Option<RunRow> = crate::db(cx).tx(move |tx| call(tx, id, workflow, &row, v, wait)).await?;
            let Some(run) = started else { return Err(Fail::new("The other workflow has too many runs at the moment.")) };
            if wait { Ok(Outcome::Waits(Box::new(Waits { about: "another workflow".into(), child: Some(run.id), until, ..Waits::default() }))) } else { done(json!({ "run": run.id })) }
        }
        Does::Fail { text } => Err(wrong(words::text(text, around).map_err(wrong)?)),
        Does::Code { .. } | Does::Command { .. } => machines::start(cx, w, around, input, secrets).await,
        Does::Ask { model, prompt, answer } => ask::ask(cx, w, model, &words::text(prompt, around).map_err(wrong)?, answer.as_ref().map(|a| &a.0), input).await,
        Does::Agent { .. } => agent::work(cx, w, around, input).await,
    }
}
fn call(tx: &crate::Tx, id: Id<Run>, workflow: Id<Workflow>, row: &StepRow, input: Value, wait: bool) -> Result<Option<RunRow>> {
    let parent = tx.get::<RunRow>(&row.run_id)?.ok_or_else(missing)?;
    let w = tx.get::<WorkflowRow>(&workflow)?.filter(|w| !w.deleted).ok_or_else(|| error("not_found", "The other workflow does not exist any more."))?;
    if !w.active {
        return Err(error("forbidden", format!("\"{}\" is switched off.", w.name)));
    }
    if parent.depth + 1 >= engine::DEEPEST {
        return Err(error("forbidden", "Workflows call each other too deep, perhaps in a circle."));
    }
    let trigger = crate::triggers::by_hand(tx, &w, None)?;
    let new = engine::New { id, workflow: &w, draft: None, trigger, kind: "workflow", by: None, input, cause: Some(&parent), parent: wait.then_some(row) };
    let run = engine::start(tx, new)?;
    if !wait && let Some(run) = &run {
        // Not to wait for it, only to show where it comes from.
        tx.edit(&run.id, |r: &mut RunRow| r.parent_run_id = Some(row.run_id))?;
    }
    Ok(run)
}

/// The time has come that a step waits for.
async fn wake(cx: Cx, q: Wake) -> Result<()> {
    crate::db(&cx).tx(move |tx| time_is_over(tx, q.step, q.at)).await?;
    machines::look(&cx, q.step, Some(q.at)).await
}
pub fn time_is_over(tx: &crate::Tx, id: Id<StepRun>, at: i64) -> Result<()> {
    let Some(row) = tx.get::<StepRow>(&id)?.filter(|r| r.state == "waiting" && r.job.is_none() && r.until == Some(at) && at <= tx.now()) else { return Ok(()) };
    let flow = engine::load(tx, row.run_id)?;
    let Some(s) = step(&flow.graph, &row.step) else { return Ok(()) };
    let late = |output| Outcome::Done { way: Some("late".into()), output };
    let outcome = match &s.does {
        Does::Wait { until: Until::Event { .. } } => late(Value::Null),
        Does::Wait { .. } => Outcome::Done { way: None, output: json!({ "at": crate::iso(at) }) },
        Does::Approval { .. } => {
            let open = ApprovalRow::query().all_spaces().filter(ApprovalRow::RUN_ID.eq(row.run_id)).filter(ApprovalRow::ANSWERED_AT.eq(None));
            for a in tx.all(open)?.into_iter().filter(|a| a.step_id == row.id) {
                tx.edit(&a.id, |a: &mut ApprovalRow| a.answered_at = Some(at))?;
                engine::tell(tx, a.only_for, a.workflow_id, None, News::Approvals)?;
            }
            late(json!({ "yes": null, "note": "" }))
        }
        _ => Outcome::Failed(Fail::new("It took too long.")),
    };
    if let Some(child) = row.child_id
        && let Some(run) = tx.get::<RunRow>(&child)?.filter(|r| !engine::is_over(r) && r.parent_id == Some(row.id))
    {
        tx.edit(&run.id, |r: &mut RunRow| r.parent_id = None)?;
        engine::end(tx, &mut engine::load(tx, child)?, RunState::Stopped, None, Some("The run that started it did not wait any longer.".into()))?;
    }
    engine::finish(tx, id, None, outcome).map(drop)
}
async fn too_late(cx: Cx, q: TooLate) -> Result<()> {
    crate::db(&cx).tx(move |tx| run_too_late(tx, q.run)).await
}
pub fn run_too_late(tx: &crate::Tx, id: Id<Run>) -> Result<()> {
    if tx.get::<RunRow>(&id)?.is_none_or(|r| engine::is_over(&r)) {
        return Ok(());
    }
    let mut f = engine::load(tx, id)?;
    if f.run.started_at.is_none_or(|s| s + f.rules.time_limit as i64 * SECOND > tx.now() + MINUTE) {
        return Ok(());
    }
    engine::end(tx, &mut f, RunState::Failed, None, Some("The run took longer than its rules allow.".into()))
}
