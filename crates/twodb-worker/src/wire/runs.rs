//! Terminals and jobs. The holder has them; here is only what a worker makes of it.
use agent_core::Checked;
use base64::{Engine, prelude::BASE64_STANDARD};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use twodb_contract::Id;
use twodb_holder::{Holder, Piece, Problem, Run, Size, Start, State, Watching};
use worker_api::{OpenTerminal, RunInfo, RunPiece, RunState, StartJob, WorkerError};

/// Of the end of the output, for an agent.
const MOST_TOLD: usize = 4000;
/// How often a lost holder is replaced for one watcher.
const TRIES: u32 = 3;

#[derive(Clone)]
pub(super) struct Runs(Arc<Inner>);
struct Inner {
    holder: Holder,
    folder: PathBuf,
    commands: bool,
    /// Names of the environment that programs do not get.
    hide: Vec<String>,
    /// Is told how many jobs of a session run, each time this changes.
    count: Mutex<Box<dyn Fn(&str, u32) + Send>>,
    /// One after the other, so an older number never comes last.
    telling: tokio::sync::Mutex<()>,
}

/// What a run gives out. If the holder ends in between, the next one tells the rest.
pub(super) struct Pieces {
    holder: Holder,
    id: String,
    after: u64,
    watching: Option<Watching>,
    tries: u32,
}
impl Pieces {
    pub async fn next(&mut self) -> Result<Option<Piece>, WorkerError> {
        loop {
            match self.read().await {
                Err(Problem::Failed(_)) if self.tries < TRIES => (self.tries, self.watching) = (self.tries + 1, None),
                p => return p.map_err(problem),
            }
        }
    }
    async fn read(&mut self) -> Result<Option<Piece>, Problem> {
        let w = match &mut self.watching {
            Some(w) => w,
            none => none.insert(self.holder.watch(&self.id, self.after).await?),
        };
        let p = w.next().await?;
        if let Some(Piece::Output { at, data }) = &p {
            self.after = at + data.len() as u64;
        }
        Ok(p)
    }
}

fn problem(p: Problem) -> WorkerError {
    match p {
        Problem::Missing => WorkerError::Missing { what: "This terminal or job".into() },
        Problem::Wrong(why) => WorkerError::Wrong { why },
        Problem::Failed(why) => {
            tracing::warn!("{why}");
            WorkerError::Wrong { why }
        }
    }
}
fn state(s: State) -> RunState {
    match s {
        State::Running => RunState::Running,
        State::Ended { at, code } => RunState::Ended { at, code },
        State::Lost { .. } => RunState::Lost,
    }
}
fn info(r: Run) -> RunInfo {
    RunInfo { id: r.id, terminal: r.terminal, session: r.session, folder: r.folder, title: r.title, command: r.command, started: r.started, state: state(r.state) }
}
/// Names of our own environment that nothing we start may see.
pub(super) fn hidden(more: &[String]) -> Vec<String> {
    let ours = std::env::vars_os().filter_map(|(k, _)| k.into_string().ok()).filter(|k| k.starts_with("TWODB_"));
    ours.chain(more.iter().cloned()).collect()
}

impl Runs {
    pub fn new(folder: PathBuf, program: PathBuf, commands: bool, hide: Vec<String>) -> Self {
        let holder = Holder::new(folder.clone(), program);
        Runs(Arc::new(Inner { holder, folder, commands, hide, count: Mutex::new(Box::new(|_, _| {})), telling: Default::default() }))
    }
    /// Counts the jobs that went on without us.
    pub async fn follow_all(&self, count: impl Fn(&str, u32) + Send + 'static) {
        *self.0.count.lock().unwrap() = Box::new(count);
        for r in self.all().await.unwrap_or_default().into_iter().filter(|r| r.state == State::Running) {
            self.follow(&r);
        }
    }
    /// Otherwise a holder would be started only to hear that there is nothing.
    fn there(&self) -> Result<(), WorkerError> {
        let there = self.0.commands && self.0.folder.join("runs").exists();
        if there { Ok(()) } else { Err(problem(Problem::Missing)) }
    }
    async fn all(&self) -> Result<Vec<Run>, WorkerError> {
        if self.there().is_err() {
            return Ok(vec![]);
        }
        self.0.holder.list().await.map_err(problem)
    }
    pub async fn get(&self, id: &str) -> Result<Run, WorkerError> {
        self.all().await?.into_iter().find(|r| r.id == id).ok_or_else(|| problem(Problem::Missing))
    }
    pub async fn list(&self, session: Option<&str>) -> Result<Vec<RunInfo>, WorkerError> {
        Ok(self.all().await?.into_iter().filter(|r| session.is_none() || r.session.as_deref() == session).map(info).collect())
    }

    pub async fn job(&self, s: StartJob) -> Result<RunInfo, WorkerError> {
        self.job_as(Id::<()>::new().to_string(), s, &[]).await
    }
    /// `more` is added to its environment.
    pub async fn job_as(&self, id: String, s: StartJob, more: &[(&str, &str)]) -> Result<RunInfo, WorkerError> {
        if s.command.trim().is_empty() {
            return Err(WorkerError::Wrong { why: "The command is empty.".into() });
        }
        let program = match find("bash") {
            true => ["bash", "-lc", "--", &s.command].map(String::from).into(),
            false => ["sh", "-c", "--", &s.command].map(String::from).into(),
        };
        // Nobody can turn pages. `git` would ask for a password at a terminal that is not there.
        let env = [("PAGER", "cat"), ("GIT_PAGER", "cat"), ("GIT_TERMINAL_PROMPT", "0"), ("TERM", "dumb")];
        let env: Vec<_> = env.into_iter().filter(|e| !more.iter().any(|m| m.0 == e.0)).chain(more.iter().copied()).collect();
        let title = s.title.filter(|t| !t.trim().is_empty()).unwrap_or_else(|| s.command.lines().next().unwrap_or_default().chars().take(100).collect());
        self.start(Start { id, terminal: None, folder: s.folder, program, env: self.env(&env), session: s.session, title, command: s.command }).await
    }
    pub async fn terminal(&self, t: OpenTerminal) -> Result<RunInfo, WorkerError> {
        let shell = std::env::var("SHELL").ok().filter(|s| Path::new(s).is_file()).unwrap_or_else(|| if find("bash") { "bash" } else { "sh" }.into());
        let name = shell.rsplit('/').next().unwrap_or_default().to_owned();
        let env = [("TERM", "xterm-256color"), ("COLORTERM", "truecolor")];
        let size = Size { columns: t.columns, rows: t.rows };
        let program = vec![shell.clone(), "-l".into()];
        self.start(Start { id: Id::<()>::new().to_string(), terminal: Some(size), folder: t.folder, program, env: self.env(&env), session: t.session, title: name, command: shell }).await
    }
    pub fn env(&self, more: &[(&str, &str)]) -> Vec<(String, String)> {
        let hidden = hidden(&self.0.hide);
        let ours = std::env::vars_os().filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)));
        let ours = ours.filter(|(k, _)| !hidden.contains(k) && !more.iter().any(|m| m.0 == k));
        ours.chain(more.iter().map(|(k, v)| (k.to_string(), v.to_string()))).collect()
    }
    async fn start(&self, s: Start) -> Result<RunInfo, WorkerError> {
        if !self.0.commands {
            return Err(WorkerError::CommandsOff);
        }
        let run = self.0.holder.start(s).await.map_err(problem)?;
        self.follow(&run);
        Ok(info(run))
    }

    /// Tells the new number now, and when it has ended.
    fn follow(&self, run: &Run) {
        let Some(session) = run.session.clone().filter(|_| !run.terminal) else { return };
        let (me, id) = (self.clone(), run.id.clone());
        tokio::spawn(async move {
            me.tell(&session).await;
            me.ended(&id).await;
            me.tell(&session).await;
        });
    }
    async fn tell(&self, session: &str) {
        let _one = self.0.telling.lock().await;
        let Ok(all) = self.all().await else { return };
        let n = all.iter().filter(|r| !r.terminal && r.state == State::Running && r.session.as_deref() == Some(session)).count();
        (self.0.count.lock().unwrap())(session, n as u32);
    }
    /// `None`: it is not there any more.
    async fn ended(&self, id: &str) -> Option<State> {
        // No output comes, as there is none behind this.
        let mut pieces = self.pieces(id, u64::MAX);
        while let Some(p) = pieces.next().await.ok()? {
            if let Piece::Over { state } = p {
                return Some(state);
            }
        }
        None
    }
    pub fn pieces(&self, id: &str, after: u64) -> Pieces {
        Pieces { holder: self.0.holder.clone(), id: id.into(), after, watching: None, tries: 0 }
    }

    pub async fn watch(&self, id: &str, after: u64, to: mpsc::Sender<RunPiece>) -> Result<(), WorkerError> {
        self.there()?;
        let mut pieces = self.pieces(id, after);
        while let Some(p) = pieces.next().await? {
            let p = match p {
                Piece::Output { at, data } => RunPiece::Output { at, data: BASE64_STANDARD.encode(data) },
                Piece::Size(s) => RunPiece::Size { columns: s.columns, rows: s.rows },
                Piece::Over { state: s } => RunPiece::Over { state: state(s) },
            };
            if to.send(p).await.is_err() {
                break;
            }
        }
        Ok(())
    }
    pub async fn write(&self, id: &str, text: &str, end: bool) -> Result<(), WorkerError> {
        self.there()?;
        self.0.holder.write(id, text.as_bytes(), end).await.map_err(problem)
    }
    pub async fn resize(&self, id: &str, columns: u16, rows: u16) -> Result<(), WorkerError> {
        self.there()?;
        self.0.holder.resize(id, Size { columns, rows }).await.map_err(problem)
    }
    pub async fn stop(&self, id: &str) -> Result<(), WorkerError> {
        self.there()?;
        self.0.holder.stop(id).await.map_err(problem)
    }
    pub async fn remove(&self, id: &str) -> Result<(), WorkerError> {
        self.there()?;
        self.0.holder.remove(id).await.map_err(problem)
    }
    /// All of a session, at the same time.
    pub async fn end_session(&self, session: &str, remove: bool) {
        let all = self.all().await.unwrap_or_default().into_iter().filter(|r| r.session.as_deref() == Some(session));
        let ends = all.map(|r| async move {
            if remove { self.remove(&r.id).await } else { self.stop(&r.id).await }
        });
        for e in futures_util::future::join_all(ends).await.into_iter().filter_map(Result::err) {
            tracing::warn!("A job could not be ended: {e:?}");
        }
    }

    /// Returns when the job has ended. `None`: this session has no such job, or it is cancelled.
    pub async fn wait(&self, session: &str, id: &str, cancel: CancellationToken) -> Option<Checked> {
        let run = self.get(id).await.ok().filter(|r| r.session.as_deref() == Some(session))?;
        let work = async {
            let how = match self.ended(id).await? {
                State::Ended { code: Some(code), .. } => format!("exit code {code}"),
                State::Ended { code: None, .. } => "ended by a signal".into(),
                _ => "lost, as the machine or its holder was stopped".into(),
            };
            let mut end = vec![];
            let mut pieces = self.pieces(id, 0);
            while let Some(p) = pieces.next().await.ok()? {
                if let Piece::Output { data, .. } = p {
                    end.extend(data);
                    end.drain(..end.len().saturating_sub(MOST_TOLD * 4));
                }
            }
            Some(Checked { output: format!("{}\n[Job \"{}\" is over: {how}.]", tail(&end), run.title).trim_start().into() })
        };
        tokio::select! {
            done = work => done,
            _ = cancel.cancelled() => None,
        }
    }
}

pub(super) fn find(program: &str) -> bool {
    std::env::var_os("PATH").is_some_and(|p| std::env::split_paths(&p).any(|d| d.join(program).is_file()))
}
/// The last part as text, without colours.
fn tail(end: &[u8]) -> String {
    let all = String::from_utf8_lossy(end);
    let mut parts = all.split("\u{1b}[");
    let mut text = parts.next().unwrap_or_default().to_owned();
    for p in parts {
        text.push_str(p.trim_start_matches(|c| (' '..='?').contains(&c)).get(1..).unwrap_or_default());
    }
    let text = text.trim_end();
    let skip = text.chars().count().saturating_sub(MOST_TOLD);
    text.chars().skip(skip).collect()
}

#[cfg(test)]
#[test]
fn the_end_is_short_and_without_colours() {
    assert_eq!(tail(b"a \x1b[1;31mred\x1b[0m word\n\n"), "a red word");
    let long = tail("\u{e9}".repeat(5000).as_bytes());
    assert_eq!(long, "\u{e9}".repeat(MOST_TOLD));
    // Cut in the middle of a letter, or of a colour.
    assert!(tail(&"\u{e9}x".as_bytes()[1..]).ends_with('x'));
    assert_eq!(tail(b"x\x1b["), "x");
}
