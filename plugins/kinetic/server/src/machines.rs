//! Code and commands. They are jobs of Dispatch, and nothing here waits for them: `dispatch.job_ended` says when one is over.
use crate::{Cx, DAY, Kinetic, MINUTE, SECOND, credentials, engine::{self, Fail, Flow, Outcome, Waits}, short, steps::Work, tables::*, web};
use base64::{Engine, prelude::BASE64_STANDARD};
use dispatch_api::{GetJob, Job, JobEnded, JobInfo, JobPiece, JobState, NewJob, StartJob, StopJob, WatchJob, WriteJob};
use kinetic_api::*;
use kinetic_core::{step, words::{self, Around}};
use serde_json::{Value, json};
use std::{collections::BTreeMap, time::Duration};
use twodb_sdk::{Job as _, prelude::*};

const START: &str = include_str!("start.mjs");
/// Of one piece of input. Dispatch takes 200,000 bytes.
const PIECE: usize = 180_000;
/// So much of the end of the output is read. A result can have 1 MB.
const READ: i64 = 3 << 20;
const MOST_OUTPUT: usize = 1_000_000;
const MOST_LOG: usize = 100_000;

pub fn register(r: &mut Registrar<Kinetic>) {
    r.on(job_ended);
    r.job(async |cx: Cx, q: StopWork| match cx.as_user(q.user, &[], Id::new(), "stops a job of a workflow").await {
        Ok(theirs) => stop(&theirs, q.job).await,
        // Dispatch stops the jobs of somebody who leaves.
        Err(e) if e.code == "user_inactive" => Ok(()),
        Err(e) => Err(e),
    });
}

/// The same after a stop of the server, another one for each try.
pub fn job_id(row: &StepRow) -> String {
    Id::<Job>::derived("kinetic.job", &format!("{}/{}", row.id, row.tries)).to_string()
}
fn mark(job: Id<Job>) -> String {
    format!("@@{}@@", Id::<Job>::derived("kinetic.mark", &job.to_string()))
}
/// In seconds.
fn limit(s: &Step) -> i64 {
    s.time_limit.map_or(if matches!(s.does, Does::Code { .. }) { 600 } else { 3600 }, i64::from)
}
fn secrets_of(s: &Step) -> Option<&BTreeMap<String, Id<Credential>>> {
    match &s.does {
        Does::Code { secrets, .. } | Does::Command { secrets, .. } => Some(secrets),
        _ => None,
    }
}

pub async fn start(cx: &Cx, w: &Work, around: &Around, input: &mut Option<Value>, secrets: &mut Vec<String>) -> Result<Outcome, Fail> {
    let wrong = |t: String| Fail::for_good(t);
    let id: Id<Job> = w.row.job.as_deref().and_then(|j| j.parse().ok()).ok_or_else(|| Fail::new("The step has no job."))?;
    let mut env = BTreeMap::new();
    let (command, folder, machine, give) = match &w.step.does {
        Does::Code { code, input: fields, machine, .. } => {
            let v = words::fill_all(&fields.0, around).map_err(wrong)?;
            *input = Some(v.clone());
            env.insert("KINETIC_MARK".into(), mark(id));
            let command = format!("command -v node >/dev/null 2>&1 || {{ echo 'There is no Node on this machine.'; exit 127; }}\nexec node --input-type=module -e '{START}'");
            (command, String::new(), machine, Some(json!({ "code": code, "input": v })))
        }
        Does::Command { command, folder, env: values, machine, .. } => {
            for (k, v) in values {
                env.insert(k.clone(), words::text(v, around).map_err(wrong)?);
            }
            let folder = words::text(folder, around).map_err(wrong)?;
            *input = Some(json!({ "command": command, "folder": folder, "env": env }));
            (command.clone(), folder, machine, None)
        }
        _ => return Err(wrong("This step needs no machine.".into())),
    };
    for (name, c) in secrets_of(&w.step).into_iter().flatten() {
        let (_, secret) = credentials::secret(cx, *c).await?.ok_or_else(|| wrong(format!("The credential for {name} does not exist any more.")))?;
        secrets.push(secret.clone());
        env.insert(name.clone(), secret);
    }
    let rules = &w.flow.rules;
    let worker = machine.or(rules.machine).ok_or_else(|| wrong("Choose a machine for this step.".into()))?;
    let job = NewJob { id, worker, command, title: Some(format!("Kinetic: {}", w.step.name)), folder: Some(folder).filter(|f| !f.trim().is_empty()), env, wait: Some(rules.machine_wait) };
    cx.call(StartJob { job }).await.map_err(|e| refused(e.into()))?;
    if let Some(v) = give {
        let all = BASE64_STANDARD.encode(serde_json::to_vec(&v).map_err(|e| wrong(e.to_string()))?);
        // Of base64 a part can only be read alone if its length can be divided by four.
        let parts: Vec<&str> = all.as_bytes().chunks(PIECE).filter_map(|p| std::str::from_utf8(p).ok()).collect();
        for (n, p) in parts.iter().enumerate() {
            match cx.call(WriteJob { id, text: format!("{n} {} {p}\n", parts.len()), end: n + 1 == parts.len() }).await.map_err(Error::from) {
                // It has everything already, or did not need it.
                Err(e) if e.code == "dispatch.over" => break,
                r => r?,
            }
        }
    } else {
        // A command that asks something must not wait for ever.
        match cx.call(WriteJob { id, text: String::new(), end: true }).await.map_err(Error::from) {
            Err(e) if e.code == "dispatch.over" => {}
            r => r?,
        }
    }
    Ok(Outcome::Waits(Box::new(Waits { about: "a machine".into(), until: Some(cx.now() + limit(&w.step) * SECOND), job: Some(id.to_string()), ..Waits::default() })))
}
fn refused(e: Error) -> Fail {
    // Its texts say what to do, and trying again changes nothing, unless there is no place.
    let again = !e.code.starts_with("dispatch.") || e.code == "dispatch.too_many";
    Fail { again, ..Fail::from(e) }
}

pub async fn stop(theirs: &Cx, id: Id<Job>) -> Result<()> {
    match theirs.call(StopJob { id }).await.map_err(Error::from) {
        // It was never started, or is gone since long.
        Err(e) if e.code == "not_found" => Ok(()),
        r => r.map(drop),
    }
}

async fn job_ended(cx: Cx, e: JobEnded) -> Result<()> {
    if e.plugin.as_deref() != Some("kinetic") {
        return Ok(());
    }
    let job = e.id.to_string();
    let row = crate::db(&cx).first(StepRow::query().filter(StepRow::JOB.eq(Some(job)))).await?;
    match row {
        Some(r) => look(&cx, r.id, None).await,
        None => Ok(()),
    }
}

/// If the step waits for a job that is over, it goes on. `late`: the time has come to which it wanted to wait.
pub async fn look(cx: &Cx, id: Id<StepRun>, late: Option<i64>) -> Result<()> {
    let found = crate::db(cx)
        .tx(move |tx| {
            let Some(row) = tx.get::<StepRow>(&id)?.filter(|r| r.state == "waiting" && r.job.is_some()) else { return Ok(None) };
            if late.is_some_and(|at| row.until != Some(at) || at > tx.now()) {
                return Ok(None);
            }
            let flow = engine::load(tx, row.run_id)?;
            let spaces = tx.spaces_of::<WorkflowRow>(&flow.run.workflow_id)?;
            Ok::<_, Error>(Some((flow, row, spaces)))
        })
        .await?;
    let Some((flow, row, spaces)) = found else { return Ok(()) };
    let Some(s) = step(&flow.graph, &row.step).cloned() else { return Ok(()) };
    let job: Id<Job> = row.job.as_deref().unwrap_or_default().parse().map_err(Error::internal)?;
    let theirs = match cx.as_user(flow.run.run_as, &spaces, flow.run.trace.parse().map_err(Error::internal)?, "a job of a workflow").await {
        Ok(cx) => cx,
        // The run ends anyway.
        Err(e) if e.code == "user_inactive" => return Ok(()),
        Err(e) => return Err(e),
    };
    let info = match theirs.call(GetJob { id: job }).await.map_err(Error::from) {
        Ok(i) => Some(i),
        Err(e) if e.code == "not_found" => None,
        Err(e) => return Err(e),
    };
    if let Some(i) = info.as_ref().filter(|i| !i.state.is_over()) {
        return if late.is_some() { still(cx, &theirs, &flow, &s, id, i).await } else { Ok(()) };
    }
    let Some(i) = info.filter(|i| i.state != JobState::Lost) else { return again(cx, id, job).await };
    let (log, mut outcome) = came_to(&theirs, &s, job, &i).await?;
    // They are not in the result of a run, even if the code wrote them.
    let mut secrets = vec![];
    for c in secrets_of(&s).into_iter().flatten().map(|(_, c)| *c) {
        secrets.extend(credentials::secret(&theirs, c).await?.map(|c| c.1));
    }
    let log = web::hidden(&log, &secrets);
    match &mut outcome {
        Outcome::Done { output, .. } => web::hide(output, &secrets),
        Outcome::Failed(f) => f.text = web::hidden(&f.text, &secrets),
        Outcome::Waits(_) | Outcome::GoesOn => {}
    }
    crate::db(cx).tx(move |tx| finish(tx, id, job, log, outcome)).await
}
fn waits_for(tx: &crate::Tx, id: Id<StepRun>, job: Id<Job>) -> Result<bool> {
    Ok(tx.get::<StepRow>(&id)?.is_some_and(|r| r.state == "waiting" && r.job == Some(job.to_string())))
}
fn finish(tx: &crate::Tx, id: Id<StepRun>, job: Id<Job>, log: String, outcome: Outcome) -> Result<()> {
    // Otherwise the result of the last try would be taken for that of the next.
    if !waits_for(tx, id, job)? {
        return Ok(());
    }
    if !log.is_empty() {
        engine::put_log(tx, id, Value::String(log))?;
    }
    engine::finish(tx, id, None, outcome).map(drop)
}

/// It is not over in time. The time that it waited for the machine does not count.
async fn still(cx: &Cx, theirs: &Cx, f: &Flow, s: &Step, id: Id<StepRun>, i: &JobInfo) -> Result<()> {
    let (job, now) = (i.id, cx.now());
    let next = match i.started {
        Some(at) => at + limit(s) * SECOND,
        // It may start at any moment, so look often enough.
        None => now + (limit(s) * SECOND).clamp(MINUTE, DAY),
    };
    // A machine that has it may have been away for longer than the run waits.
    let too_long = i.started.is_none() && now > i.created + (i64::from(f.rules.machine_wait) + limit(s)) * SECOND;
    if next <= now || too_long {
        stop(theirs, job).await?;
        let text = if too_long { "The machine was offline for too long.".into() } else { format!("It took longer than {} seconds.", limit(s)) };
        return crate::db(cx).tx(move |tx| finish(tx, id, job, String::new(), Outcome::Failed(Fail::new(text)))).await;
    }
    crate::db(cx)
        .tx(move |tx| {
            if waits_for(tx, id, job)? {
                tx.edit(&id, |r: &mut StepRow| r.until = Some(next))?;
                tx.enqueue(Wake { step: id, at: next }.after(Duration::from_millis((next - now) as u64)))?;
            }
            Ok(())
        })
        .await
}
/// The machine was started again, so nobody knows how it ended. It is done once more.
async fn again(cx: &Cx, id: Id<StepRun>, lost: Id<Job>) -> Result<()> {
    crate::db(cx)
        .tx(move |tx| {
            if waits_for(tx, id, lost)? {
                let next = Id::<Job>::derived("kinetic.job", &lost.to_string()).to_string();
                tx.edit(&id, |r: &mut StepRow| (r.state, r.about, r.until, r.job) = ("ready".into(), None, None, Some(next)))?;
                tx.enqueue(engine::do_job(id))?;
            }
            Ok(())
        })
        .await
}

/// The log, and the result.
async fn came_to(theirs: &Cx, s: &Step, id: Id<Job>, i: &JobInfo) -> Result<(String, Outcome)> {
    let failed = |t: String| Outcome::Failed(Fail::new(t));
    let code = match &i.state {
        JobState::Ended { code } => *code,
        JobState::Expired => return Ok((String::new(), failed("The machine was offline for too long.".into()))),
        JobState::Refused { why } => return Ok((String::new(), failed(format!("The machine could not start it: {why}")))),
        JobState::Stopped => return Ok((String::new(), Outcome::Failed(Fail::for_good("Somebody stopped it on the machine.")))),
        _ => return Ok((String::new(), failed("Nobody knows how it ended.".into()))),
    };
    let mut bytes = vec![];
    let mut pieces = theirs.stream(WatchJob { id, after: (i.size - READ).max(0) });
    while let Some(p) = pieces.next().await {
        if let JobPiece::Output { data, .. } = p? {
            bytes.extend(BASE64_STANDARD.decode(data).map_err(Error::internal)?);
        }
    }
    let text = String::from_utf8_lossy(&bytes);
    let ended = || code.map_or("A signal ended it".to_string(), |c| format!("It ended with code {c}"));
    if let Does::Command { .. } = s.does {
        let output = end_of(&text, MOST_OUTPUT);
        return Ok(match code {
            Some(0) => (String::new(), Outcome::Done { way: None, output: json!({ "code": 0, "output": output }) }),
            _ => (output.into(), failed(format!("{}. {}", ended(), last_lines(output)).trim().into())),
        });
    }
    let mark = mark(id);
    let mut parts = text.rsplitn(3, &*mark);
    let (_, answer, log) = (parts.next(), parts.next(), parts.next());
    let (Some(answer), Some(log)) = (answer, log) else {
        let log = end_of(&text, MOST_LOG);
        let why = match (code, answer) {
            (_, Some(_)) => "The result is too large. It can have 1 MB.".into(),
            (Some(0), _) => "The code ended the program before it gave a result, e.g. with process.exit().".into(),
            _ => format!("{}. {}", ended(), last_lines(log)),
        };
        return Ok((log.into(), failed(why.trim().into())));
    };
    let mut answer: Value = serde_json::from_str(answer).map_err(Error::internal)?;
    let outcome = match answer["error"].as_str() {
        Some(e) => failed(short(e, 2000)),
        None => Outcome::Done { way: None, output: answer["result"].take() },
    };
    Ok((end_of(log.strip_suffix('\n').unwrap_or(log), MOST_LOG).into(), outcome))
}
/// So much that it fits, also as JSON, where some characters become longer.
fn end_of(text: &str, most: usize) -> &str {
    let mut from = 0;
    loop {
        let mut at = from;
        while !text.is_char_boundary(at) {
            at += 1;
        }
        let rest = &text[at..];
        let size = serde_json::to_string(rest).map_or(0, |j| j.len());
        if size <= most || rest.is_empty() {
            return rest;
        }
        from = at + (size - most).min(rest.len()).div_ceil(6).max(1);
    }
}
fn last_lines(text: &str) -> String {
    let lines: Vec<&str> = text.trim_end().lines().rev().take(10).collect();
    let all = lines.into_iter().rev().collect::<Vec<_>>().join("\n");
    let n = all.chars().count();
    all.chars().skip(n.saturating_sub(1000)).collect()
}
