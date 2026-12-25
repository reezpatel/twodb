//! For workers, with their own key: they get their jobs here and tell what becomes of them.
use crate::{Cx, Dispatch, Tx, error, jobs::{Env, LOOK, end, env_key}, live, missing, now, tables::*};
use base64::{Engine, prelude::BASE64_STANDARD};
use decode_api::{Machines, WorkerRow};
use dispatch_api::{Job, *};
use std::collections::HashMap;
use tokio::time::timeout;
use twodb_sdk::prelude::*;

/// Of each job, from the end.
pub const KEPT_OUTPUT: i64 = 10_000_000;
const MOST_AT_ONCE: usize = 512 * 1024;

pub fn register(r: &mut Registrar<Dispatch>) {
    r.stream(work);
    r.method(report);
    r.method(async |cx: Cx, q: TellLoad| {
        let me = me(&cx).await?;
        live::set_load(cx.scope().workspace, me.id, q.load);
        Ok::<_, Error>(())
    });
}

/// The worker that this key belongs to. A removed one gets nothing any more.
async fn me(cx: &Cx) -> Result<WorkerRow> {
    let no = || error("forbidden", "Only a worker can do this, with its own key.");
    let Principal::ApiKey { key, .. } = cx.caller() else { return Err(no()) };
    let key = key.to_string();
    let me = cx.call(Machines {}).await?.into_iter().find(|w| w.key == key).ok_or_else(no)?;
    if me.commands { Ok(me) } else { Err(error("dispatch.commands_off", "Commands are switched off on this worker.")) }
}

/// What this connection has sent.
#[derive(Default)]
struct Sent {
    inputs: i64,
    stop: bool,
}
async fn work(cx: Cx, _: Work, mut out: Out<Order>) -> Result<()> {
    let id = me(&cx).await?.id;
    let workspace = cx.scope().workspace;
    let online = live::Online::new(workspace, id);
    let mut bell = live::bell(workspace, id);
    let mut sent: HashMap<Id<Job>, Sent> = HashMap::new();
    loop {
        bell.borrow_and_update();
        // It may have been removed.
        let me = me(&cx).await?.id;
        if !online.is_newest() {
            return Err(error("dispatch.replaced", "This worker has a newer connection."));
        }
        let open = cx.db().unfiltered("jobs of this worker").tx(move |tx| give(tx, me)).await?;
        sent.retain(|id, _| open.iter().any(|(j, _)| j.id == *id));
        for (j, late) in open {
            if !sent.contains_key(&j.id) {
                let env: Env = match j.env.0.is_empty() {
                    true => Env::new(),
                    false => cx.encrypted_kv().get::<Env>(&env_key(j.id)).await?.map(|s| s.reveal().clone()).unwrap_or_default(),
                };
                out.send(Order::Job { id: j.id, command: j.command, title: j.title, folder: j.folder, env, have: j.size, late }).await?;
            }
            let s = sent.entry(j.id).or_default();
            if s.inputs < j.inputs {
                let new = InputRow::query().filter(InputRow::JOB_ID.eq(j.id)).filter(InputRow::N.gt(s.inputs)).order(InputRow::N.asc());
                for i in cx.db().unfiltered("input of a job of this worker").all(new).await? {
                    out.send(Order::Input { id: j.id, n: i.n, text: i.text, end: i.end }).await?;
                    s.inputs = i.n;
                }
            }
            if j.stopping && !s.stop {
                out.send(Order::Stop { id: j.id }).await?;
                s.stop = true;
            }
        }
        if timeout(LOOK, bell.changed()).await.is_err() {
            out.send(Order::Still).await?;
        }
    }
}
/// All that are not over. They count as given before they are sent: if the connection is lost then, only the worker knows.
fn give(tx: &Tx, me: Id<WorkerRow>) -> Result<Vec<(JobRow, bool)>> {
    let mut open = vec![];
    for j in tx.all(JobRow::query().filter(JobRow::WORKER_ID.eq(me)).filter(JobRow::OVER.eq(false)).order(JobRow::ID.asc()))? {
        let late = j.state.0 == JobState::Waiting && (j.until < now() || j.stopping);
        if late && !j.given {
            // `late` in jobs.rs takes care of it.
            continue;
        }
        if !j.given {
            tx.edit(&j.id, |j: &mut JobRow| j.given = true)?;
        }
        open.push((j, late));
    }
    Ok(open)
}

async fn report(cx: Cx, q: Report) -> Result<i64> {
    let me = me(&cx).await?.id;
    let data = BASE64_STANDARD.decode(&q.data).map_err(|_| error("dispatch.wrong", "This is not base64."))?;
    if data.len() > MOST_AT_ONCE || q.at < 0 {
        return Err(error("dispatch.wrong", "Too much at once."));
    }
    let (id, over) = (q.id, q.state.as_ref().is_some_and(JobState::is_over));
    let row = cx
        .db()
        .unfiltered("a worker tells about its job")
        .tx(move |tx| {
            let j = tx.get::<JobRow>(&id)?.filter(|j| j.worker_id == me).ok_or_else(missing)?;
            // The answer to the last one was lost.
            if j.over {
                return Ok(j);
            }
            let end_of = q.at + data.len() as i64;
            if end_of > j.size {
                let skip = (j.size - q.at).max(0);
                let new = OutputRow { id: Id::new(), job_id: id, at: q.at + skip, end: end_of, data: data[skip as usize..].to_vec() };
                tx.insert(&new)?;
                for old in tx.all(OutputRow::query().filter(OutputRow::JOB_ID.eq(id)).filter(OutputRow::END.le(end_of - KEPT_OUTPUT)))? {
                    tx.delete::<OutputRow>(&old.id)?;
                }
            }
            let state = q.state;
            let j = tx.edit(&id, |j: &mut JobRow| {
                j.size = j.size.max(end_of);
                if let Some(s @ (JobState::Running | JobState::Ended { .. })) = &state {
                    j.started.get_or_insert_with(now);
                    j.state = Json(s.clone());
                }
            })?;
            match state.filter(JobState::is_over) {
                // Whoever asked for it wants to read that, not which signal it was.
                Some(JobState::Ended { code: None }) if j.stopping => end(tx, id, JobState::Stopped),
                Some(JobState::Expired) if j.stopping => end(tx, id, JobState::Stopped),
                Some(s) => end(tx, id, s),
                None => Ok(j),
            }
        })
        .await?;
    live::ring(cx.scope().workspace, id);
    if over {
        info!(job = %id, worker = %me, user = %row.user_id, state = ?row.state.0, "a job is over");
    }
    Ok(row.size)
}
