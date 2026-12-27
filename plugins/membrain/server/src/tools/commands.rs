//! Commands on the machine that the user chose. They go through Dispatch; this server itself never runs any.
use super::{Called, Who, log};
use crate::{Cx, Membrain, Tx, chat_of, missing, tables::*, wrong};
use agent_core::{Output, Tool, ToolCx, ToolInfo as Info};
use base64::{Engine, prelude::BASE64_STANDARD};
use dispatch_api::{GetJob, Job, JobEnded, JobInfo, JobPiece, JobState, NewJob, Run, StartJob, StopJob, WatchJob, WriteJob};
use membrain_core::words::{short, tail, time};
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::BTreeMap, time::Duration};
use twodb_sdk::prelude::*;

/// In seconds, while the agent waits.
pub const LONGEST: u32 = 600;
/// Of the output, in bytes. Only the end is kept.
const SHOWN: usize = 50_000;
/// How long a machine may be offline before the command is given up, in seconds.
const WAIT: u32 = 60;
const WAIT_LONG: u32 = 24 * 3600;

pub fn register(r: &mut Registrar<Membrain>) {
    r.on(job_ended);
}

pub fn check_folder(f: &str) -> Result<()> {
    let good = f.is_empty() || f == "~" || f.starts_with("~/") || f.starts_with('/');
    if !good || f.len() > 500 || f.chars().any(char::is_control) {
        return Err(wrong("The folder must be like `~/membrain` or `/srv/membrain`."));
    }
    Ok(())
}
fn quoted(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}
/// In the folder of the agents, which is made if it is missing.
fn script(folder: &str, command: &str, waits: bool) -> String {
    let place = match folder.strip_prefix('~') {
        Some(rest) => format!("\"$HOME\"{}", quoted(rest)),
        None if folder.is_empty() => "\"$HOME\"".into(),
        None => quoted(folder),
    };
    // A command that asks something must not wait for ever.
    let input = if waits { "exec </dev/null\n" } else { "" };
    format!("mkdir -p {place} && cd {place} || exit 1\n{input}{command}")
}
async fn title(who: &Who) -> Result<String> {
    let Some(id) = who.niri else { return Ok("Membrain: Nora".into()) };
    Ok(format!("Membrain: {}", who.cx.db().get::<NiriRow>(id).await?.map(|n| n.name).unwrap_or_default()))
}
async fn new_job(who: &Who, command: &str, waits: bool) -> Result<NewJob> {
    let worker = who.machine.ok_or_else(|| wrong("The user has not chosen a machine for commands. It is in the settings, under \"Command machine\"."))?;
    Ok(NewJob { id: Id::new(), worker, command: script(&who.folder, command, waits), title: Some(title(who).await?), folder: None, env: BTreeMap::new(), wait: Some(if waits { WAIT } else { WAIT_LONG }) })
}
async fn keep(who: &Who, id: Id<Job>, command: &str, background: bool) -> Result<()> {
    let row = CommandRow { id, user_id: who.user, niri_id: who.niri, command: short(command, 2000), at: who.cx.now(), background, told: false };
    who.cx.db().insert(&row).await
}

/// The end of the output, and how it ended. If this is dropped, the command is stopped.
async fn follow(who: &Who, job: NewJob, most: usize, mut tell: impl FnMut(String)) -> Result<(Option<JobState>, Vec<u8>)> {
    let (mut bytes, mut state) = (vec![], None);
    let mut pieces = who.cx.stream(Run { job });
    while let Some(p) = pieces.next().await {
        match p? {
            JobPiece::Output { data, .. } => {
                let data = BASE64_STANDARD.decode(data).map_err(Error::internal)?;
                tell(String::from_utf8_lossy(&data).into_owned());
                bytes.extend(data);
                let more = bytes.len().saturating_sub(2 * most);
                bytes.drain(..more);
            }
            JobPiece::Job { job } => state = Some(job.state),
            JobPiece::Still => {}
        }
    }
    Ok((state, bytes))
}
/// For the model: the end of the output, and what became of it.
fn told(state: Option<&JobState>, bytes: &[u8]) -> (bool, String) {
    let all = String::from_utf8_lossy(bytes);
    let end = tail(&all, SHOWN);
    let text = if end.len() < all.len() { format!("[Only the end is shown.]\n{end}") } else { end.to_owned() };
    let with = |note: String| if text.is_empty() { note } else { format!("{text}\n{note}") };
    match state {
        Some(JobState::Ended { code: Some(0) }) => (true, if text.is_empty() { "[No output]".into() } else { text }),
        Some(JobState::Ended { code }) => (false, with(format!("[It ended with {}.]", code.map_or("a signal".into(), |c| format!("code {c}"))))),
        Some(JobState::Expired) => (false, "The machine is offline. The command was not started.".into()),
        Some(JobState::Refused { why }) => (false, format!("The machine could not start it: {why}")),
        Some(JobState::Stopped) => (false, with("[It was stopped.]".into())),
        Some(JobState::Waiting) => (true, "[It waits for the machine.]".into()),
        Some(JobState::Running) => (true, with("[It still runs.]".into())),
        Some(JobState::Lost) | None => (false, with("[Nobody knows how it ended.]".into())),
    }
}

/// The content of a file on the machine, e.g. of a picture that a command made.
pub async fn read_file(who: &Who, path: &str, most: usize) -> Result<Vec<u8>> {
    let f = quoted(path);
    let command = format!("[ -f {f} ] || {{ echo 'There is no such file.' >&2; exit 1; }}\n[ \"$(wc -c < {f})\" -le {most} ] || {{ echo 'The file is too large.' >&2; exit 1; }}\nbase64 < {f} | tr -d '\\n'");
    let job = new_job(who, &command, true).await?;
    let (state, bytes) = tokio::time::timeout(Duration::from_secs(120), follow(who, job, most * 2, |_| {})).await.map_err(|_| wrong("The file took too long."))??;
    match told(state.as_ref(), &bytes) {
        (true, _) => BASE64_STANDARD.decode(bytes.trim_ascii()).map_err(|_| wrong("The file cannot be read.")),
        (false, why) => Err(wrong(short(&why, 500))),
    }
}

pub struct RunCommand(pub Who);
#[agent_core::async_trait]
impl Tool for RunCommand {
    fn info(&self) -> Info {
        Info {
            name: "run_command".into(),
            description: "Runs a command with bash on the machine of the user and gives its output. Also for reading, writing and downloading files there. Each command starts in the same folder; nothing else is kept between them. With `background` it goes on by itself: you get its id at once, and a message when it is over.".into(),
            input: json!({ "type": "object", "required": ["command"], "properties": {
                "command": { "type": "string" },
                "seconds": { "type": "integer", "description": format!("How long it may take, at most {LONGEST}. {} if not given. Not for `background`", self.0.seconds) },
                "background": { "type": "boolean", "description": "For what takes longer, such as a server or a large build" }
            } }),
        }
    }
    async fn run(&self, t: ToolCx, v: Value) -> Output {
        let Some(command) = v["command"].as_str().filter(|c| !c.trim().is_empty()) else { return Output::failed("`command` is missing.") };
        let background = v["background"].as_bool().unwrap_or(false);
        let seconds = v["seconds"].as_u64().unwrap_or(self.0.seconds.into()).clamp(1, LONGEST.into());
        let began = self.0.cx.now();
        let (good, text) = match self.start(&t, command, background, seconds).await {
            Ok(r) => r,
            Err(e) => (false, format!("{} ({})", e.message, e.code)),
        };
        let called = Called { niri: self.0.niri, method: "command".into(), input: command.into(), began };
        let seen = text.clone();
        let saved = self.0.cx.db().tx(move |tx| log(tx, called, if good { Ok(&seen) } else { Err(tail(&seen, 1000)) })).await;
        if let Err(e) = saved {
            twodb_sdk::tracing::warn!("a command is not written down: {e}");
        }
        if good { Output::text(text) } else { Output::failed(text) }
    }
}
impl RunCommand {
    async fn start(&self, t: &ToolCx, command: &str, background: bool, seconds: u64) -> Result<(bool, String)> {
        let who = &self.0;
        let job = new_job(who, command, !background).await?;
        let id = job.id;
        // First, so that it is known whatever happens next.
        keep(who, id, command, background).await?;
        if background {
            if let Err(e) = who.cx.call(StartJob { job }).await {
                who.cx.db().delete::<CommandRow>(id).await?;
                return Err(e.into());
            }
            return Ok((true, format!("It runs as `{id}`. You get a message when it is over; do not wait for it with other calls.")));
        }
        // It may also have to wait a minute for the machine.
        let work = tokio::time::timeout(Duration::from_secs(seconds + u64::from(WAIT)), follow(who, job, SHOWN, |s| (t.progress)(s)));
        tokio::select! {
            r = work => match r {
                Ok(r) => r.map(|(state, bytes)| told(state.as_ref(), &bytes)),
                Err(_) => Ok((false, format!("It took longer than {seconds} seconds and was stopped. Use `background` for long work."))),
            },
            _ = t.cancel.cancelled() => Ok((false, "Stopped by the user.".into())),
        }
    }
}

#[derive(Deserialize, JsonSchema)]
pub struct Nothing {}
#[derive(Deserialize, JsonSchema)]
pub struct Which {
    /// The id from `run_command` or `list_commands`.
    id: String,
}
#[derive(Deserialize, JsonSchema)]
pub struct Write {
    /// Of a command with `background`.
    id: String,
    text: String,
    /// No more input comes after this.
    #[serde(default)]
    end: bool,
}
/// Only its own.
async fn own(who: &Who, id: &str) -> Result<CommandRow> {
    let id: Id<Job> = id.trim().parse().map_err(|_| wrong("This is no id of a command."))?;
    who.cx.db().get::<CommandRow>(id).await?.filter(|c| c.niri_id == who.niri).ok_or_else(|| wrong("You have not started such a command."))
}
async fn state(cx: &Cx, id: Id<Job>) -> Result<Option<JobInfo>> {
    match cx.call(GetJob { id }).await.map_err(Error::from) {
        Ok(j) => Ok(Some(j)),
        // Dispatch keeps them for some days.
        Err(e) if e.code == "not_found" => Ok(None),
        Err(e) => Err(e),
    }
}
/// The end of what it has written up to now.
async fn output(cx: &Cx, j: &JobInfo) -> Result<Vec<u8>> {
    let mut bytes = vec![];
    if j.size == 0 {
        return Ok(bytes);
    }
    let mut pieces = cx.stream(WatchJob { id: j.id, after: (j.size - 2 * SHOWN as i64).max(0) });
    while let Some(p) = pieces.next().await {
        if let JobPiece::Output { at, data } = p? {
            let data = BASE64_STANDARD.decode(data).map_err(Error::internal)?;
            let end = at + data.len() as i64;
            bytes.extend(data);
            if end >= j.size {
                break;
            }
        }
    }
    Ok(bytes)
}
pub async fn list(who: Who, _: Nothing) -> Result<String> {
    let mut q = CommandRow::query().order(CommandRow::AT.desc()).limit(20);
    q = match who.niri {
        Some(n) => q.filter(CommandRow::NIRI_ID.eq(Some(n))),
        None => q.filter(CommandRow::NIRI_ID.is_null()),
    };
    let mut out = String::new();
    for c in who.cx.db().all(q).await? {
        let s = state(&who.cx, c.id).await?.map_or("forgotten".into(), |j| json!(j.state)["state"].as_str().unwrap_or_default().to_owned());
        out += &format!("- `{}`, {s}, {}: {}\n", c.id, time(c.at, "UTC", "%Y-%m-%d %H:%M UTC"), short(&c.command.replace('\n', " "), 200));
    }
    Ok(if out.is_empty() { "There are none.".into() } else { out })
}
pub async fn read(who: Who, q: Which) -> Result<String> {
    let c = own(&who, &q.id).await?;
    let Some(j) = state(&who.cx, c.id).await? else { return Ok("It is too long ago; nothing is kept of it any more.".into()) };
    Ok(told(Some(&j.state), &output(&who.cx, &j).await?).1)
}
pub async fn write(who: Who, q: Write) -> Result<()> {
    let c = own(&who, &q.id).await?;
    Ok(who.cx.call(WriteJob { id: c.id, text: q.text, end: q.end }).await?)
}
pub async fn stop(who: Who, q: Which) -> Result<()> {
    let c = own(&who, &q.id).await?;
    who.cx.call(StopJob { id: c.id }).await?;
    Ok(())
}

/// The worker caused this event, and its owner can be somebody else. So it goes on as the user whose command it was.
async fn job_ended(cx: Cx, e: JobEnded) -> Result<()> {
    if e.plugin.as_deref() != Some("membrain") {
        return Ok(());
    }
    let found = cx.as_server().db().unfiltered("whose command it was").get::<CommandRow>(e.id).await?;
    let Some(c) = found.filter(|c| c.background && !c.told) else { return Ok(()) };
    let theirs = match cx.as_user(c.user_id, &[], cx.scope().trace, "a command of an agent is over").await {
        Err(e) if e.code == "user_inactive" => return Ok(()),
        r => r?,
    };
    let Some(j) = state(&theirs, c.id).await? else { return Err(missing()) };
    let (_, text) = told(Some(&j.state), &output(&theirs, &j).await?);
    let text = format!("[The command `{}` that ran in the background is over: {}]\n\n{}", c.id, short(&c.command.replace('\n', " "), 200), tail(&text, 10_000));
    let chat = chat_of(c.user_id, c.niri_id);
    theirs
        .db()
        .tx(move |tx: &Tx| {
            if tx.get::<CommandRow>(&c.id)?.is_some_and(|c| !c.told) {
                tx.edit(&c.id, |c: &mut CommandRow| c.told = true)?;
                twodb_agent::note_in(tx, chat, &format!("command/{}", c.id), text)?;
            }
            Ok::<_, Error>(())
        })
        .await?;
    twodb_agent::told(&theirs, chat);
    Ok(())
}
