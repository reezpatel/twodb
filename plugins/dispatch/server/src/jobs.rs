//! For members: starting jobs, following and stopping them.
use crate::{Cx, Dispatch, Tx, error, live, missing, now, tables::*};
use base64::{Engine, prelude::BASE64_STANDARD};
use decode_api::{Machines, WorkerRow};
use dispatch_api::{Job, *};
use std::{collections::BTreeMap, time::Duration};
use tokio::time::timeout;
use twodb_sdk::{kernel::MemberRemoved, prelude::*};

const MOST_TEXT: usize = 100_000;
/// The encrypted store takes 64 KB.
const MOST_ENV: usize = 60_000;
const MOST_INPUT: usize = 200_000;
/// Of one worker.
const MOST_OPEN: usize = 500;
const LONGEST_WAIT: u32 = 7 * 24 * 3600;
const KEPT: i64 = 7 * 24 * 3600 * 1000;
/// Of all jobs that are over.
const KEPT_BYTES: i64 = 1 << 30;
/// Somebody who follows a job looks again after this time, whatever happens. Also keeps the connection open.
pub const LOOK: Duration = Duration::from_secs(20);

pub fn register(r: &mut Registrar<Dispatch>) {
    r.method(machines);
    r.method(async |cx: Cx, q: StartJob| to_the_end(async move { start(&cx, q.job).await }).await);
    r.stream(run);
    r.method(list);
    r.method(async |cx: Cx, q: GetJob| look(&cx, q.id).await.map(JobRow::info));
    r.stream(async |cx: Cx, q: WatchJob, mut out: Out<JobPiece>| follow(&cx, q.id, q.after, &mut out).await);
    r.method(async |cx: Cx, q: WriteJob| to_the_end(write(cx, q)).await);
    r.method(async |cx: Cx, q: StopJob| to_the_end(async move { stop(&cx, q.id).await }).await);
    r.on(member_removed);
    r.every("late", Duration::from_secs(60), late);
    r.cron("tidy", "41 3 * * *", tidy);
}

/// If the caller goes away after the change is saved, the worker still has to be told, or it finds out only when it looks again.
async fn to_the_end<T: Send + 'static>(work: impl Future<Output = Result<T>> + Send + 'static) -> Result<T> {
    tokio::spawn(work).await.map_err(Error::internal)?
}

pub fn env_key(id: Id<Job>) -> String {
    format!("env/{id}")
}
/// What nobody needs once it is over.
pub fn end(tx: &Tx, id: Id<Job>, state: JobState) -> Result<JobRow> {
    for i in tx.all(InputRow::query().filter(InputRow::JOB_ID.eq(id)))? {
        tx.delete::<InputRow>(&i.id)?;
    }
    tx.encrypted_kv().delete(&env_key(id))?;
    let j = tx.edit(&id, |j: &mut JobRow| {
        j.state = Json(state);
        j.over = true;
        j.ended = Some(now());
    })?;
    tx.emit(JobEnded { id, plugin: j.plugin.clone() })?;
    Ok(j)
}

async fn machines(cx: Cx, _: ListMachines) -> Result<Vec<Machine>> {
    let workspace = cx.scope().workspace;
    let all = cx.call(Machines {}).await?;
    Ok(all
        .into_iter()
        .map(|w| {
            let load = live::online(workspace, w.id);
            Machine { id: w.id, name: w.name, user: w.user_id, system: w.system, version: w.version, commands: w.commands, online: load.is_some(), load: load.flatten(), seen_at: w.seen_at }
        })
        .collect())
}

fn check(j: &NewJob) -> Result<()> {
    let wrong = |why: &'static str| Err(error("dispatch.wrong", why));
    let good = |n: &str| n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') && n.starts_with(|c: char| !c.is_ascii_digit());
    if j.command.trim().is_empty() {
        return wrong("The command is empty.");
    }
    if j.command.len() > MOST_TEXT || j.folder.as_ref().is_some_and(|f| f.len() > 4096) {
        return wrong("The command or the folder is too long.");
    }
    if [Some(&j.command), j.folder.as_ref()].into_iter().flatten().chain(j.env.values()).any(|t| t.contains('\0')) {
        return wrong("There is a zero in it, which no program can get.");
    }
    if j.env.keys().any(|n| !good(n)) {
        return wrong("Names of variables are made of letters, digits and _.");
    }
    if j.env.iter().map(|(k, v)| k.len() + v.len() + 8).sum::<usize>() > MOST_ENV {
        return wrong("The variables are too large.");
    }
    Ok(())
}
async fn start(cx: &Cx, j: NewJob) -> Result<JobInfo> {
    check(&j)?;
    let user = cx.user()?;
    let plugin = match cx.caller() {
        Principal::Plugin(p) => Some(p.to_string()),
        Principal::Agent { plugin, .. } => Some(plugin.to_string()),
        _ => None,
    };
    let worker: WorkerRow = cx.call(Machines {}).await?.into_iter().find(|w| w.id == j.worker).ok_or_else(|| error("dispatch.no_worker", "There is no such worker."))?;
    if !worker.commands {
        return Err(error("dispatch.commands_off", "Commands are switched off on this worker."));
    }
    let title = j.title.filter(|t| !t.trim().is_empty()).unwrap_or_else(|| j.command.trim().lines().next().unwrap_or_default().into());
    let at = now();
    let row = JobRow {
        id: j.id, worker_id: worker.id, owner_id: worker.user_id, user_id: user, plugin, command: j.command, title: title.chars().take(200).collect(), folder: j.folder.unwrap_or_default(),
        env: Json(j.env.keys().cloned().collect()), state: Json(JobState::Waiting), over: false, given: false, stopping: false, created: at,
        until: at + i64::from(j.wait.unwrap_or(24 * 3600).min(LONGEST_WAIT)) * 1000, started: None, ended: None, size: 0, inputs: 0, input_closed: false,
    };
    let (env, new) = (j.env, row.clone());
    let row = cx
        .db()
        .unfiltered("a new job")
        .tx(move |tx| {
            if let Some(old) = tx.get::<JobRow>(&new.id)? {
                let same = old.user_id == new.user_id && old.worker_id == new.worker_id && old.command == new.command;
                return if same { Ok(old) } else { Err(error("dispatch.id_taken", "There is another job with this id.")) };
            }
            if tx.all(JobRow::query().filter(JobRow::WORKER_ID.eq(new.worker_id)).filter(JobRow::OVER.eq(false)))?.len() >= MOST_OPEN {
                return Err(error("dispatch.too_many", "Too many jobs wait for this worker."));
            }
            if !env.is_empty() {
                tx.encrypted_kv().set(&env_key(new.id), &env)?;
            }
            tx.insert(&new)?;
            Ok(new)
        })
        .await?;
    info!(job = %row.id, worker = %row.worker_id, %user, plugin = row.plugin, "a job is given to a worker");
    live::ring(cx.scope().workspace, row.worker_id);
    Ok(row.info())
}

/// Stops the job if the caller of `dispatch.run` goes away.
struct Leash(Option<(Cx, Id<Job>)>);
impl Drop for Leash {
    fn drop(&mut self) {
        if let (Some((cx, id)), Ok(rt)) = (self.0.take(), tokio::runtime::Handle::try_current()) {
            rt.spawn(async move {
                if let Err(e) = stop(&cx, id).await {
                    warn!(job = %id, code = %e.code, "a command whose caller went away was not stopped");
                }
            });
        }
    }
}
async fn run(cx: Cx, q: Run, mut out: Out<JobPiece>) -> Result<()> {
    let mut leash = Leash(Some((cx.clone(), q.job.id)));
    let id = match start(&cx, q.job).await {
        Ok(j) => j.id,
        Err(e) => {
            // Nothing was started, or it is the job of somebody else.
            leash.0 = None;
            return Err(e);
        }
    };
    follow(&cx, id, 0, &mut out).await?;
    leash.0 = None;
    Ok(())
}

async fn look(cx: &Cx, id: Id<Job>) -> Result<JobRow> {
    let user = cx.user()?;
    cx.db().unfiltered("who may see it is checked").get::<JobRow>(id).await?.filter(|j| j.may_see(user)).ok_or_else(missing)
}
async fn list(cx: Cx, q: ListJobs) -> Result<Vec<JobInfo>> {
    let user = cx.user()?;
    let mut all = JobRow::query().filter(JobRow::USER_ID.eq(user).or(JobRow::OWNER_ID.eq(user))).order(JobRow::ID.desc()).limit(100);
    if let Some(w) = q.worker {
        all = all.filter(JobRow::WORKER_ID.eq(w));
    }
    if let Some(b) = q.before {
        all = all.filter(JobRow::ID.lt(b));
    }
    Ok(cx.db().unfiltered("only their own").all(all).await?.into_iter().map(JobRow::info).collect())
}

/// Until it is over.
async fn follow(cx: &Cx, id: Id<Job>, after: i64, out: &mut Out<JobPiece>) -> Result<()> {
    let mut bell = live::bell(cx.scope().workspace, id);
    let (mut at, mut told) = (after.max(0), None);
    loop {
        // What rings from here on is seen in the next round.
        bell.borrow_and_update();
        // First the job: if it is over, all of its output is there.
        let job = look(cx, id).await?;
        let over = job.over;
        let info = job.info();
        // The size alone is no news, as the output comes.
        let mark = (info.state.clone(), info.stopping, info.started);
        if !over && told.as_ref() != Some(&mark) {
            out.send(JobPiece::Job { job: info.clone() }).await?;
            told = Some(mark);
        }
        loop {
            let next = OutputRow::query().filter(OutputRow::JOB_ID.eq(id)).order(OutputRow::AT.asc());
            // The one that `at` lies in, too.
            let next = next.filter(OutputRow::END.gt(at)).limit(1);
            let Some(o) = cx.db().unfiltered("output of a job they may see").first(next).await? else { break };
            let skip = (at - o.at).max(0) as usize;
            let from = o.at + skip as i64;
            at = o.end;
            out.send(JobPiece::Output { at: from, data: BASE64_STANDARD.encode(&o.data[skip..]) }).await?;
        }
        if over {
            return out.send(JobPiece::Job { job: info }).await;
        }
        if timeout(LOOK, bell.changed()).await.is_err() {
            out.send(JobPiece::Still).await?;
        }
    }
}

async fn write(cx: Cx, q: WriteJob) -> Result<()> {
    look(&cx, q.id).await?;
    if q.text.len() > MOST_INPUT {
        return Err(error("dispatch.wrong", "This input is too long."));
    }
    let worker = cx
        .db()
        .unfiltered("input for a job they may see")
        .tx(move |tx| {
            let j = tx.get::<JobRow>(&q.id)?.ok_or_else(missing)?;
            if j.over || j.input_closed {
                return Err(error("dispatch.over", "It takes no more input."));
            }
            let j = tx.edit(&q.id, |j: &mut JobRow| {
                j.inputs += 1;
                j.input_closed = q.end;
            })?;
            tx.insert(&InputRow { id: Id::new(), job_id: q.id, n: j.inputs, text: q.text, end: q.end })?;
            Ok(j.worker_id)
        })
        .await?;
    live::ring(cx.scope().workspace, worker);
    Ok(())
}
async fn stop(cx: &Cx, id: Id<Job>) -> Result<JobInfo> {
    let user = cx.user()?;
    // In the transaction, as it may be waiting behind the one that saves the job.
    let j = cx
        .db()
        .unfiltered("who may see it is checked")
        .tx(move |tx| {
            tx.get::<JobRow>(&id)?.filter(|j| j.may_see(user)).ok_or_else(missing)?;
            ask_to_stop(tx, id)
        })
        .await?;
    told(cx, &j);
    Ok(j.info())
}
fn ask_to_stop(tx: &Tx, id: Id<Job>) -> Result<JobRow> {
    let j = tx.get::<JobRow>(&id)?.ok_or_else(missing)?;
    match (j.over, j.given) {
        (true, _) => Ok(j),
        (_, false) => end(tx, id, JobState::Stopped),
        _ => tx.edit(&id, |j: &mut JobRow| j.stopping = true),
    }
}
/// To everybody who waits for news of it.
fn told(cx: &Cx, j: &JobRow) {
    live::ring(cx.scope().workspace, j.id);
    live::ring(cx.scope().workspace, j.worker_id);
}

async fn member_removed(cx: Cx, e: MemberRemoved) -> Result<()> {
    let all = cx
        .db()
        .unfiltered("somebody left")
        .tx(move |tx| {
            if tx.is_member(e.user)? {
                return Ok(vec![]);
            }
            let open = tx.all(JobRow::query().filter(JobRow::USER_ID.eq(e.user)).filter(JobRow::OVER.eq(false)))?;
            open.into_iter().map(|j| ask_to_stop(tx, j.id)).collect::<Result<Vec<_>>>()
        })
        .await?;
    all.iter().for_each(|j| told(&cx, j));
    Ok(())
}
/// Jobs whose worker did not come in time, or does not exist any more.
async fn late(cx: Cx) -> Result<()> {
    if cx.db().unfiltered("open jobs").first(JobRow::query().filter(JobRow::OVER.eq(false))).await?.is_none() {
        return Ok(());
    }
    let workers: BTreeMap<_, _> = cx.call(Machines {}).await?.into_iter().map(|w| (w.id, w.seen_at)).collect();
    let done = cx
        .db()
        .unfiltered("jobs that will not run any more")
        .tx(move |tx| {
            let mut done = vec![];
            for j in tx.all(JobRow::query().filter(JobRow::OVER.eq(false)))? {
                // Removed, or away for so long that nobody waits for it any more.
                if workers.get(&j.worker_id).is_none_or(|seen| j.given && j.until < now() && *seen < now() - KEPT) {
                    done.push(end(tx, j.id, if j.given { JobState::Lost } else { JobState::Expired })?);
                } else if !j.given && j.until < now() {
                    done.push(end(tx, j.id, JobState::Expired)?);
                }
            }
            Ok::<_, Error>(done)
        })
        .await?;
    done.iter().for_each(|j| told(&cx, j));
    Ok(())
}
async fn tidy(cx: Cx) -> Result<()> {
    let old = JobRow::query().filter(JobRow::OVER.eq(true)).order(JobRow::ID.desc());
    let (mut left, mut gone) = (KEPT_BYTES, vec![]);
    for j in cx.db().unfiltered("old jobs").all(old).await? {
        left -= j.size.min(crate::workers::KEPT_OUTPUT);
        if j.ended.unwrap_or(j.created) < now() - KEPT || left < 0 {
            gone.push(j.id);
        }
    }
    for id in gone {
        // One after the other, so that others can work in between.
        cx.db()
            .unfiltered("an old job")
            .tx(move |tx| {
                for o in tx.all(OutputRow::query().filter(OutputRow::JOB_ID.eq(id)))? {
                    tx.delete::<OutputRow>(&o.id)?;
                }
                tx.delete::<JobRow>(&id)
            })
            .await?;
    }
    Ok(())
}
pub type Env = BTreeMap<String, String>;
