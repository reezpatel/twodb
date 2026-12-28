//! Notices, and what has to be cleaned up.
use crate::{Cx, DAY, HOUR, Kinetic, MINUTE, engine, missing, steps, tables::*, triggers, workflows};
use kinetic_api::*;
use serde::Serialize;
use twodb_sdk::{kernel::{MemberRemoved, SpaceDeleting}, prelude::*};

const AT_ONCE: u32 = 50;

pub fn register(r: &mut Registrar<Kinetic>) {
    r.job(ended);
    r.job(tell);
    r.job(clear);
    r.job(async |cx: Cx, _: TellDecode| tell_decode(&cx).await);
    r.on(space_deleting);
    r.on(member_removed);
    r.every("look", Duration::from_secs(3600), look);
    r.cron("tidy", "23 3 * * *", tidy);
}

/// What the service worker of the website gets.
#[derive(Serialize)]
struct Note<'a> {
    title: &'a str,
    body: &'a str,
    page: &'a str,
    workspace: WorkspaceId,
}
async fn tell(cx: Cx, q: Tell) -> Result<()> {
    let note = Note { title: &q.title, body: &q.body, page: &q.page, workspace: cx.scope().workspace };
    for user in q.to {
        cx.push(user, Push::new(&note).urgent().replaces(q.page.clone())).await?;
    }
    Ok(())
}

async fn ended(cx: Cx, q: Ended) -> Result<()> {
    let found = crate::db(&cx)
        .tx(move |tx| {
            let Some(run) = tx.get::<RunRow>(&q.run)? else { return Ok(None) };
            engine::start_waiting(tx, run.workflow_id, None)?;
            let w = tx.get::<WorkflowRow>(&run.workflow_id)?.ok_or_else(missing)?;
            let now = tx.now();
            if run.state != "failed" || run.only_for.is_some() || w.deleted || w.told_at.is_some_and(|t| now - t < HOUR) {
                return Ok(None);
            }
            let to = engine::load(tx, run.id)?.rules.if_failed;
            if to.push.is_empty() && to.chat.is_none() {
                return Ok(None);
            }
            tx.edit(&w.id, |w: &mut WorkflowRow| w.told_at = Some(now))?;
            let body = run.about.clone().unwrap_or_else(|| "A run failed.".into());
            if !to.push.is_empty() {
                tx.enqueue(Tell { to: to.push, title: format!("{} failed", w.name), body: crate::short(&body, 300), page: format!("/runs/{}", run.id) })?;
            }
            Ok::<_, Error>(to.chat.map(|c| (run, w.name, body, c)))
        })
        .await?;
    let Some((run, name, body, chat)) = found.filter(|_| cx.has_plugin("cord")) else { return Ok(()) };
    let theirs = match cx.as_user(run.run_as, &[], run.trace.parse().map_err(Error::internal)?, "tells a chat that a workflow failed").await {
        Ok(cx) => cx,
        Err(_) => return Ok(()),
    };
    let text = format!("*{name}* failed: {}", crate::short(&body, 1000));
    let message = cord_api::Post { chat: Id::from_bytes(chat.to_bytes()), text, id: Some(Id::derived("kinetic.failed", &run.id.to_string())) };
    if let Err(e) = theirs.call(message).await.map_err(Error::from) {
        warn!(code = %e.code, "a chat was not told that a workflow failed");
    }
    Ok(())
}

/// Ends the runs of a workflow, then deletes it with everything below it.
async fn clear(cx: Cx, q: Clear) -> Result<()> {
    let db = crate::db(&cx);
    loop {
        let more = db
            .tx(move |tx| {
                if tx.get::<WorkflowRow>(&q.workflow)?.is_none_or(|w| !w.deleted) {
                    return Ok::<_, Error>(false);
                }
                let runs = tx.all(engine::runs_of(q.workflow).limit(AT_ONCE))?;
                for r in &runs {
                    // Also wakes a workflow that waits for it.
                    engine::end(tx, &mut engine::load(tx, r.id)?, RunState::Stopped, None, Some("The workflow was deleted.".into()))?;
                    tx.delete::<RunRow>(&r.id)?;
                }
                if runs.is_empty() {
                    tx.delete::<WorkflowRow>(&q.workflow)?;
                }
                Ok(!runs.is_empty())
            })
            .await?;
        if !more {
            return Ok(());
        }
    }
}

async fn space_deleting(cx: Cx, e: SpaceDeleting) -> Result<()> {
    crate::db(&cx)
        .tx(move |tx| {
            for w in tx.all(WorkflowRow::query().in_spaces(&[e.space]))? {
                tx.edit(&w.id, |w: &mut WorkflowRow| w.active = false)?;
                for r in tx.all(engine::runs_of(w.id).filter(RunRow::ENDED_AT.eq(None)))? {
                    engine::end(tx, &mut engine::load(tx, r.id)?, RunState::Stopped, None, Some("The space was deleted.".into()))?;
                }
                triggers::forget_addresses(tx, w.id)?;
            }
            Ok(())
        })
        .await
}
async fn member_removed(cx: Cx, e: MemberRemoved) -> Result<()> {
    let (owner, name) = (cx.workspace_owner().await?, cx.user_name(e.user).await);
    crate::db(&cx)
        .tx(move |tx| {
            let mut names = vec![];
            for w in tx.all(WorkflowRow::query().all_spaces().filter(WorkflowRow::RUN_AS.eq(e.user)).filter(WorkflowRow::DELETED.eq(false)))? {
                if w.active {
                    names.push(w.name.clone());
                    workflows::switch_off(tx, w.id, Some(format!("It ran with the access of {name}, who has left. Publish it to let it run with yours.")))?;
                }
            }
            for r in tx.all(RunRow::query().all_spaces().filter(RunRow::RUN_AS.eq(e.user)).filter(RunRow::ENDED_AT.eq(None)))? {
                engine::end(tx, &mut engine::load(tx, r.id)?, RunState::Failed, None, Some("It ran with the access of somebody who has left the workspace.".into()))?;
            }
            if !names.is_empty() {
                let body = format!("Switched off, as they ran with the access of somebody who has left: {}", crate::short(&names.join(", "), 200));
                tx.enqueue(Tell { to: vec![owner], title: "Workflows were switched off".into(), body, page: "/".into() })?;
            }
            Ok(())
        })
        .await
}

/// Finds what was lost, e.g. after the clock was changed or a job was given up.
async fn look(cx: Cx) -> Result<()> {
    crate::db(&cx)
        .tx(|tx| {
            let now = tx.now();
            triggers::look_after(tx)?;
            for s in tx.all(StepRow::query().filter(StepRow::STATE.is_in(["ready", "running"].map(String::from))))? {
                if s.until.or(s.started_at).unwrap_or(0) < now - HOUR {
                    tx.enqueue(engine::do_job(s.id))?;
                }
            }
            for s in tx.all(StepRow::query().filter(StepRow::STATE.eq("waiting".to_string())).filter(StepRow::UNTIL.lt(now - 5 * MINUTE)))? {
                if let Some(at) = s.until.filter(|_| s.job.is_some()) {
                    tx.enqueue(Wake { step: s.id, at })?;
                } else if let Some(at) = s.until {
                    steps::time_is_over(tx, s.id, at)?;
                }
            }
            for r in tx.all(RunRow::query().all_spaces().filter(RunRow::ENDED_AT.eq(None)))? {
                steps::run_too_late(tx, r.id)?;
            }
            // Also for workflows from before Decode knew them.
            tx.enqueue(TellDecode {}).map(drop)
        })
        .await
}
/// All of them, so nothing is missing if this was once not done.
async fn tell_decode(cx: &Cx) -> Result<()> {
    let all = crate::db(cx).all(WorkflowRow::query().all_spaces().filter(WorkflowRow::DELETED.eq(false))).await?;
    let agents = all.into_iter().map(|w| decode_api::NewAgent { name: crate::agent::name(w.id), title: w.name.split_whitespace().collect::<Vec<_>>().join(" ") }).collect();
    Ok(cx.call(decode_api::SetAgents { agents }).await?)
}
async fn tidy(cx: Cx) -> Result<()> {
    let db = crate::db(&cx);
    let all = db.all(WorkflowRow::query().all_spaces()).await?;
    for w in all {
        if w.deleted {
            cx.as_server().enqueue(Clear { workflow: w.id }).await?;
            continue;
        }
        loop {
            let n = db
                .tx(move |tx| {
                    let published = match w.version_id {
                        Some(v) => tx.get::<VersionRow>(&v)?.map(|v| v.rules.0.keep),
                        None => None,
                    };
                    let before = tx.now() - published.unwrap_or(30) as i64 * DAY;
                    let old = tx.all(engine::runs_of(w.id).filter(RunRow::ENDED_AT.is_not_null()).filter(RunRow::CREATED_AT.lt(before)).limit(AT_ONCE))?;
                    for r in &old {
                        tx.delete::<RunRow>(&r.id)?;
                    }
                    Ok::<_, Error>(old.len() as u32)
                })
                .await?;
            if n < AT_ONCE {
                break;
            }
        }
    }
    Ok(())
}
