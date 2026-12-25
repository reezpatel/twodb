//! Runs `git` and `gh`: never with a terminal, and never longer than allowed.
use super::{Inner, Result, git_failed};
use rustix::process::{Pid, Signal, kill_process_group, setsid};
use std::{
    ffi::{OsStr, OsString},
    path::Path,
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    process::{Child, Command},
    time::timeout,
};
use worker_api::WorkerError;

/// These would lead to another repository, or start a program.
const NOT_FOR_GIT: [&str; 17] = [
    "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX",
    "GIT_EXTERNAL_DIFF", "GIT_DIFF_OPTS", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT", "GIT_LITERAL_PATHSPECS", "GIT_GLOB_PATHSPECS", "GIT_NOGLOB_PATHSPECS",
    "GIT_ICASE_PATHSPECS", "SSH_ASKPASS",
];

pub struct Run<'a> {
    pub folder: &'a Path,
    pub args: Vec<OsString>,
    pub input: Vec<u8>,
    pub limit: Duration,
    /// More output than this is not read, and the program is ended.
    pub most: usize,
}
impl<'a> Run<'a> {
    pub fn new<A: AsRef<OsStr>>(folder: &'a Path, args: impl IntoIterator<Item = A>) -> Self {
        let args = args.into_iter().map(|a| a.as_ref().to_owned()).collect();
        Run { folder, args, input: vec![], limit: Duration::from_secs(60), most: 50_000_000 }
    }
}
pub struct Ran {
    /// `None` if it was ended.
    pub code: Option<i32>,
    pub out: Vec<u8>,
    pub err: String,
    /// It said more than `most`.
    pub cut: bool,
}

impl Inner {
    pub fn commands(&self) -> Result<()> {
        if self.s.commands { Ok(()) } else { Err(WorkerError::CommandsOff) }
    }
    pub async fn git(&self, run: Run<'_>) -> Result<Ran> {
        self.commands()?;
        let mut c = Command::new(&self.git);
        // Messages in English, no questions, and no lock only to save time later.
        c.args(["-c", "core.quotePath=false", "-c", "color.ui=false"]).envs([("GIT_TERMINAL_PROMPT", "0"), ("GIT_ASKPASS", ""), ("GIT_EDITOR", "true")]);
        c.envs([("LC_ALL", "C"), ("GIT_OPTIONAL_LOCKS", "0"), ("GIT_PAGER", "cat"), ("SSH_ASKPASS_REQUIRE", "never"), ("GCM_INTERACTIVE", "never")]);
        NOT_FOR_GIT.iter().for_each(|n| _ = c.env_remove(n));
        self.run("git", c, run).await
    }
    /// The output, or what git said.
    pub async fn git_ok(&self, run: Run<'_>) -> Result<Vec<u8>> {
        let ran = self.git(run).await?;
        match ran.code {
            _ if ran.cut => Err(git_failed("Git said too much.")),
            Some(0) => Ok(ran.out),
            _ => Err(git_failed(ran.err)),
        }
    }

    /// It goes on even if nobody waits for it any more: git must not be stopped in the middle for that.
    pub async fn run(&self, name: &str, mut c: Command, run: Run<'_>) -> Result<Ran> {
        self.commands()?;
        self.s.hide_env.iter().for_each(|n| _ = c.env_remove(n));
        c.args(run.args).current_dir(run.folder).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        // A session of its own, so that nothing can ask at the terminal of the worker, and all of it can be ended.
        // Safety: between fork and exec only this one call to the system is made.
        unsafe {
            c.pre_exec(|| setsid().map(|_| ()).map_err(Into::into));
        }
        let child = c.spawn().map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => git_failed(format!("`{name}` is not installed on this machine.")),
            _ => git_failed(format!("`{name}` cannot be started: {e}.")),
        })?;
        let work = follow(name.to_owned(), child, run.input, run.limit, run.most);
        tokio::spawn(work).await.unwrap_or_else(|e| Err(git_failed(e)))
    }
}

async fn follow(name: String, mut child: Child, input: Vec<u8>, limit: Duration, most: usize) -> Result<Ran> {
    let group = child.id().and_then(|p| Pid::from_raw(p as i32));
    let mut stdin = child.stdin.take().expect("piped");
    tokio::spawn(async move { stdin.write_all(&input).await });
    let (out, err) = (Arc::<Mutex<Vec<u8>>>::default(), Arc::<Mutex<Vec<u8>>>::default());
    let full = Arc::new(tokio::sync::Notify::new());
    let mut readers = tokio::task::JoinSet::new();
    readers.spawn(keep(child.stdout.take().expect("piped"), out.clone(), most, Some(full.clone())));
    readers.spawn(keep(child.stderr.take().expect("piped"), err.clone(), 200_000, None));

    let (mut code, mut cut, mut late) = (None, false, false);
    tokio::select! {
        s = child.wait() => {
            code = s.map_err(|e| git_failed(format!("`{name}`: {e}.")))?.code();
            // A program that it left behind, as ssh does, may hold these open.
            let _ = timeout(Duration::from_secs(1), async { while readers.join_next().await.is_some() {} }).await;
            cut = super::lock(&out).len() > most;
        }
        _ = full.notified() => cut = true,
        _ = tokio::time::sleep(limit) => late = true,
    }
    if (cut || late) && let Some(group) = group {
        // Git removes its locks if it is asked to end.
        let _ = kill_process_group(group, Signal::TERM);
        let _ = timeout(Duration::from_secs(2), child.wait()).await;
        let _ = kill_process_group(group, Signal::KILL);
        let _ = child.wait().await;
    }
    let mut err = last(&String::from_utf8_lossy(&super::lock(&err)), 2000);
    if late {
        err = format!("`{name}` took longer than {} seconds and was stopped. {err}", limit.as_secs());
    } else if err.is_empty() && code != Some(0) {
        err = format!("`{name}` failed without saying why.");
    }
    let mut out = std::mem::take(&mut *super::lock(&out));
    out.truncate(most);
    Ok(Ran { code, out, err, cut })
}

async fn keep(mut from: impl AsyncRead + Unpin, to: Arc<Mutex<Vec<u8>>>, most: usize, full: Option<Arc<tokio::sync::Notify>>) {
    let mut piece = vec![0; 64 * 1024];
    while let Ok(n @ 1..) = from.read(&mut piece).await {
        let mut to = super::lock(&to);
        if to.len() <= most {
            to.extend_from_slice(&piece[..n]);
            if let (Some(full), true) = (&full, to.len() > most) {
                full.notify_one();
            }
        }
    }
}
fn last(text: &str, most: usize) -> String {
    let text = text.trim();
    let from = text.char_indices().rev().nth(most).map_or(0, |(i, _)| i);
    text[from..].to_owned()
}
