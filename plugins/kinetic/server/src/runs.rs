//! Starting, looking at, stopping and repeating runs.
use crate::{Cx, Kinetic, Tx, engine::{self, New, Told, is_over, new_row, run_info, step_id, step_info}, error, missing, tables::*, text_of, triggers, workflows::{self, visible_run}, world};
use kinetic_api::*;
use kinetic_core::{around, shape, step};
use serde_json::{Value, json};
use twodb_sdk::{Heard, prelude::*};

pub fn register(r: &mut Registrar<Kinetic>) {
    r.method(start);
    r.method(list);
    r.method(page);
    r.method(async |cx: Cx, q: GetRun| {
        let user = cx.user()?;
        cx.db()
            .tx(move |tx| {
                let run = visible_run(tx, q.id, user)?;
                let steps = steps(tx, run.id, &run.trigger)?;
                Ok(RunDetails { info: run_info(&run)?, graph: engine::load(tx, run.id)?.graph, steps })
            })
            .await
    });
    r.method(value);
    r.method(async |cx: Cx, q: StopRun| {
        let user = cx.user()?;
        crate::db(&cx)
            .tx(move |tx| {
                let run = visible_run(tx, q.id, user)?;
                if is_over(&run) {
                    return Err(error("kinetic.over", "This run has ended already."));
                }
                engine::end(tx, &mut engine::load(tx, run.id)?, RunState::Stopped, None, Some("Somebody stopped it.".into()))?;
                run_info(&tx.get::<RunRow>(&q.id)?.ok_or_else(missing)?)
            })
            .await
    });
    r.method(again);
    r.method(test);
    r.stream(watch);
}
/// Also what started it, which has the id of the trigger.
fn steps(tx: &Tx, run: Id<Run>, _: &str) -> Result<Vec<StepInfo>> {
    tx.all(StepRow::query().filter(StepRow::RUN_ID.eq(run)).order(StepRow::STARTED_AT.asc()).order(StepRow::ID.asc()))?.iter().map(step_info).collect()
}

async fn start(cx: Cx, q: StartRun) -> Result<RunInfo> {
    let user = cx.user()?;
    crate::db(&cx)
        .tx(move |tx| {
            let w = workflows::get(tx, q.workflow)?;
            if !q.draft && w.version_id.is_some() && !w.active {
                return Err(error("kinetic.switched_off", "This workflow is switched off."));
            }
            let graph = match (q.draft, w.version_id) {
                (true, _) => w.graph.0.clone(),
                (false, Some(v)) => tx.get::<VersionRow>(&v)?.ok_or_else(missing)?.graph.0,
                (false, None) => return Err(error("kinetic.not_published", "This workflow was never published.")),
            };
            let trigger = match q.trigger {
                Some(t) if graph.triggers.iter().any(|g| g.id == t) => t,
                Some(_) => return Err(missing()),
                None => triggers::by_hand(tx, &w, Some(&graph))?,
            };
            let mut input = q.input.0;
            if input.is_null()
                && q.draft
                && let Some(p) = tx.get::<PinRow>(&(w.id, trigger.clone()))?
            {
                input = p.value.0;
            }
            if let Some(On::Call { input: Some(wants) }) = graph.triggers.iter().find(|t| t.id == trigger).map(|t| &t.on) {
                if input.is_null() {
                    input = json!({});
                }
                let wrong = shape::problems(&input, &wants.0);
                if !wrong.is_empty() {
                    return Err(error("kinetic.wrong", format!("The input does not fit. {}", wrong.join(" "))));
                }
            }
            let draft = q.draft.then(|| (w.graph.0.clone(), w.rules.0.clone(), user));
            let kind = if q.draft { "test" } else { "call" };
            let run = engine::start(tx, New { id: q.id, workflow: &w, draft, trigger, kind, by: Some(user), input, cause: None, parent: None })?;
            run_info(&run.ok_or_else(|| error("kinetic.too_many", "This workflow is running already, and more at the same time are left out."))?)
        })
        .await
}
/// What this user may see of one workflow, or of all in the selected spaces.
fn some(tx: &Tx, user: UserId, workflow: Option<Id<Workflow>>, states: &[RunState]) -> Result<twodb_contract::Query<RunRow>> {
    let mut all = RunRow::query().filter(RunRow::ONLY_FOR.eq(None).or(RunRow::ONLY_FOR.eq(user)));
    if !states.is_empty() {
        all = all.filter(RunRow::STATE.is_in(states.iter().map(text_of)));
    }
    if let Some(w) = workflow {
        workflows::get(tx, w)?;
        all = all.all_spaces().filter(RunRow::WORKFLOW_ID.eq(w));
    }
    Ok(all.order(RunRow::CREATED_AT.desc()).order(RunRow::ID.desc()))
}
async fn page(cx: Cx, q: PageOfRuns) -> Result<RunPage> {
    let user = cx.user()?;
    let count = q.count.clamp(1, 100);
    cx.db()
        .tx(move |tx| {
            let all = || some(tx, user, q.workflow, &q.states);
            let runs = tx.all(all()?.limit(count).skip(q.page.saturating_sub(1).saturating_mul(count)))?.iter().map(run_info).collect::<Result<_>>()?;
            Ok(RunPage { runs, total: tx.count(all()?)? as u32 })
        })
        .await
}
async fn list(cx: Cx, q: ListRuns) -> Result<Vec<RunInfo>> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let mut all = some(tx, user, q.workflow, &q.states)?.limit(q.count.clamp(1, 100));
            if let Some(b) = q.before {
                let b = visible_run(tx, b, user)?;
                all = all.filter(RunRow::CREATED_AT.lt(b.created_at).or(RunRow::CREATED_AT.eq(b.created_at).and(RunRow::ID.lt(b.id))));
            }
            tx.all(all)?.iter().map(run_info).collect()
        })
        .await
}
async fn value(cx: Cx, q: GetValue) -> Result<Json<Value>> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let s = tx.get::<StepRow>(&q.step)?.ok_or_else(missing)?;
            visible_run(tx, s.run_id, user)?;
            Ok(Json(match q.which {
                Which::Input => world::value(tx, s.id, "input")?.unwrap_or_default(),
                Which::Output => world::value(tx, s.id, "output")?.unwrap_or_default(),
                Which::Log => {
                    let log = world::value(tx, s.id, "log")?;
                    match log {
                        Some(l) => l,
                        None => tx.all(AgentRow::query().filter(AgentRow::STEP_ID.eq(s.id)).order(AgentRow::N.asc()))?.into_iter().map(|a| a.item.0).collect(),
                    }
                }
            }))
        })
        .await
}

fn copy_value(tx: &Tx, run: &mut RunRow, from: Id<StepRun>, to: Id<StepRun>) -> Result<()> {
    for v in tx.all(ValueRow::query().filter(ValueRow::STEP_ID.eq(from)))? {
        run.bytes += v.size as i64;
        tx.insert(&ValueRow { step_id: to, ..v })?;
    }
    Ok(())
}
async fn again(cx: Cx, q: RunAgain) -> Result<RunInfo> {
    let user = cx.user()?;
    crate::db(&cx)
        .tx(move |tx| {
            if let Some(run) = tx.get::<RunRow>(&q.new)? {
                return if run.again_id == Some(q.id) { run_info(&run) } else { Err(error("kinetic.id_taken", "There is another run with this id.")) };
            }
            let old = visible_run(tx, q.id, user)?;
            if !is_over(&old) {
                return Err(error("kinetic.wrong", "This run has not ended yet."));
            }
            workflows::get(tx, old.workflow_id)?;
            let graph = engine::load(tx, old.id)?.graph;
            let input = world::value(tx, step_id(old.id, &old.trigger, ""), "output")?.unwrap_or_default();
            let mut run = RunRow {
                id: q.new, state: "queued".into(), trace: Id::<Run>::new().to_string(), cause_id: None, depth: 0, parent_id: None, parent_run_id: None, again_id: Some(old.id), step: None, about: None,
                bytes: 0, steps: 0, created_at: tx.now(), started_at: None, ended_at: None, started_by: Some(user), ..old.clone()
            };
            engine::add(tx, &run, input)?;
            // A test of one step has nothing before it but copies.
            if q.from_failed || old.only_step.is_some() {
                copy_steps(tx, &graph, &old, &mut run)?;
            }
            tx.edit(&run.id, |r: &mut RunRow| *r = run.clone())?;
            engine::start_waiting(tx, run.workflow_id, Some(run.id))?;
            run_info(&tx.get::<RunRow>(&run.id)?.ok_or_else(missing)?)
        })
        .await
}
/// What was over, also in the rounds of loops that were not.
fn copy_steps(tx: &Tx, g: &Graph, old: &RunRow, run: &mut RunRow) -> Result<()> {
    for row in tx.all(StepRow::query().filter(StepRow::RUN_ID.eq(old.id)))? {
        let Some(s) = step(g, &row.step) else { continue };
        if old.only_step.as_ref() == Some(&row.step) {
            continue;
        }
        let new = StepRow { id: step_id(run.id, &row.step, &row.round), run_id: run.id, copied: true, ..row.clone() };
        let over = match &*row.state {
            "done" | "skipped" => true,
            "failed" => s.if_failed != IfFailed::Stop,
            _ => false,
        };
        if over {
            tx.insert(&new)?;
            copy_value(tx, run, row.id, new.id)?;
            run.steps += 1;
            continue;
        }
        // A loop that was not through.
        let mut open = 0;
        for n in 0..row.begun {
            open += world::value(tx, row.id, &format!("r/{n:06}"))?.is_none() as i64;
        }
        if row.rounds.is_some() && open > 0 {
            tx.insert(&StepRow { state: "waiting".into(), way: None, error: None, open, ended_at: None, tries: 0, copied: false, ..new.clone() })?;
            copy_value(tx, run, row.id, new.id)?;
            run.steps += 1;
        }
    }
    // Rounds of loops that begin anew must not have steps already.
    let rows = tx.all(StepRow::query().filter(StepRow::RUN_ID.eq(run.id)))?;
    for row in &rows {
        let Some(s) = step(g, &row.step) else { continue };
        let rounds = engine::inner_rounds(&row.round);
        let gone = around(g, s).iter().rev().zip(&rounds).any(|(l, (outer, _, _))| !rows.iter().any(|r| r.step == l.id && r.round == *outer));
        if gone {
            tx.delete::<StepRow>(&row.id)?;
        }
    }
    Ok(())
}

async fn test(cx: Cx, q: TestStep) -> Result<RunInfo> {
    let user = cx.user()?;
    crate::db(&cx)
        .tx(move |tx| {
            if let Some(run) = tx.get::<RunRow>(&q.id)? {
                return if run.workflow_id == q.workflow && run.only_for == Some(user) { run_info(&run) } else { Err(error("kinetic.id_taken", "There is another run with this id.")) };
            }
            let w = workflows::get(tx, q.workflow)?;
            let g = w.graph.0.clone();
            let s = step(&g, &q.step).ok_or_else(missing)?;
            let from = q.from.map(|r| visible_run(tx, r, user)).transpose()?.filter(|r| r.workflow_id == w.id);
            let mut sample = world::sample(tx, &g, w.id, from.as_ref(), s)?;
            let now = tx.now();
            let base = world::base(q.id, &w, now, now);
            sample.world(&g, s, base).map_err(|e| error("kinetic.expression", e))?;
            let first = || g.triggers.first().map(|t| t.id.clone());
            let trigger = from.map(|r| r.trigger).filter(|t| g.triggers.iter().any(|g| g.id == *t)).or_else(first).unwrap_or_else(|| "trigger".into());
            let mut run = RunRow {
                id: q.id, workflow_id: w.id, version_id: None, version: None, draft: Json(Some((g.clone(), w.rules.0.clone()))), state: "queued".into(), trigger, kind: "test".into(), run_as: user,
                started_by: Some(user), only_for: Some(user), only_step: Some(s.id.clone()), trace: Id::<Run>::new().to_string(), cause_id: None, depth: 0, parent_id: None, parent_run_id: None,
                again_id: None, step: None, about: None, bytes: 0, steps: 0, created_at: now, started_at: None, ended_at: None,
            };
            engine::add(tx, &run, sample.trigger.unwrap_or_default())?;
            let depth = |s: &Step| "0.".repeat(around(&g, s).len()).trim_end_matches('.').to_string();
            let old = |s: &Step| StepRow { state: "done".into(), copied: true, started_at: Some(now), ended_at: Some(now), ..new_row(q.id, &s.id, &depth(s)) };
            let mut put = |row: StepRow, which: &str, v: Value| -> Result<()> {
                let size = serde_json::to_vec(&v).map_err(Error::internal)?.len() as u32;
                run.bytes += size as i64;
                let id = row.id;
                tx.insert(&StepRow { output_size: if which == "output" { size } else { 0 }, ..row })?;
                tx.insert(&ValueRow { step_id: id, which: which.into(), value: Json(v), size })
            };
            for (id, v, way) in sample.steps {
                let Some(o) = step(&g, &id) else { continue };
                put(StepRow { way, ..old(o) }, "output", v)?;
            }
            for (id, v) in sample.lists {
                let Some(o) = step(&g, &id) else { continue };
                put(old(o), "list", v)?;
            }
            let row = new_row(q.id, &s.id, &depth(s));
            tx.insert(&row)?;
            tx.edit(&run.id, |r: &mut RunRow| *r = run.clone())?;
            tx.enqueue(engine::do_job(row.id))?;
            engine::begin(tx, engine::load(tx, q.id)?)?;
            run_info(&tx.get::<RunRow>(&q.id)?.ok_or_else(missing)?)
        })
        .await
}

const STILL: Duration = Duration::from_secs(20);
async fn watch(cx: Cx, q: WatchRuns, mut out: Out<News>) -> Result<()> {
    let user = cx.user()?;
    let mut news = cx.listen::<Told>()?;
    if let Some(id) = q.run {
        let (run, steps) = cx.db().tx(move |tx| visible_run(tx, id, user).and_then(|r| Ok((run_info(&r)?, steps(tx, id, "")?)))).await?;
        out.send(News::Run { run }).await?;
        for step in steps {
            out.send(News::Step { run: id, step }).await?;
        }
    }
    // From here on nothing is missed.
    out.send(News::Still).await?;
    loop {
        match tokio::time::timeout(STILL, news.next()).await {
            Err(_) => out.send(News::Still).await?,
            Ok(Heard::Missed) => out.send(News::Missed).await?,
            Ok(Heard::News(t)) => {
                let here = q.run.is_some() || t.spaces.iter().any(|s| cx.scope().spaces.contains(s));
                let wanted = match q.run {
                    Some(id) => t.run == Some(id),
                    // Steps are only for whoever looks at the run.
                    None => !matches!(t.news, News::Step { .. }),
                };
                if here && wanted && t.only_for.is_none_or(|u| u == user) {
                    out.send(t.news).await?;
                }
            }
        }
    }
}
