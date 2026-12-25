//! Files, search, git and checkpoints of a folder. Knows no sessions and no apps.
mod changes;
mod checkpoint;
mod files;
mod find;
mod list;
mod place;
mod program;
mod pull;
mod repo;

pub use files::Upload;

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::OwnedMutexGuard;
use worker_api::{PullRequestInfo, WorkerError};

type Result<T, E = WorkerError> = std::result::Result<T, E>;

pub struct FolderSettings {
    /// A folder of its own, for uploads and the list of folders.
    pub data: PathBuf,
    /// `false`: no program is started, whatever a folder has in its settings. Git is then only read.
    pub commands: bool,
    /// Only what is in here can be used.
    pub root: Option<PathBuf>,
    /// Names that are removed from the environment of `git` and `gh`.
    pub hide_env: Vec<String>,
}

/// Made once for each worker. Needs a runtime of tokio.
#[derive(Clone)]
pub struct Folders(Arc<Inner>);

struct Inner {
    s: FolderSettings,
    git: PathBuf,
    gh: PathBuf,
    /// Held while the list of folders is changed.
    known: Mutex<()>,
    lists: Mutex<HashMap<PathBuf, list::Kept>>,
    /// Files that sessions used, the newest first.
    used: Mutex<HashMap<String, Vec<String>>>,
    changed: Mutex<HashMap<PathBuf, find::Changed>>,
    /// Only one at a time changes a folder.
    turns: Mutex<HashMap<PathBuf, Arc<tokio::sync::Mutex<()>>>>,
    pulls: Mutex<HashMap<String, (Instant, PullRequestInfo)>>,
}

impl Folders {
    pub fn new(settings: FolderSettings) -> std::io::Result<Folders> {
        Self::with_programs(settings, "git".into(), "gh".into())
    }
    /// With other programs, for tests.
    #[doc(hidden)]
    pub fn with_programs(mut s: FolderSettings, git: PathBuf, gh: PathBuf) -> std::io::Result<Folders> {
        std::fs::create_dir_all(s.data.join("uploads"))?;
        s.data = s.data.canonicalize()?;
        s.root = s.root.map(|r| r.canonicalize()).transpose()?;
        let (known, lists, used, changed, turns, pulls) = Default::default();
        let all = Folders(Arc::new(Inner { s, git, gh, known, lists, used, changed, turns, pulls }));
        all.0.clean_uploads();
        Ok(all)
    }

    /// Runs what waits for the disk. It goes on to its end even if nobody waits for it any more.
    async fn blocking<T: Send + 'static>(&self, work: impl FnOnce(&Inner) -> Result<T> + Send + 'static) -> Result<T> {
        let me = self.0.clone();
        tokio::task::spawn_blocking(move || work(&me)).await.unwrap_or_else(|e| Err(wrong(format!("Something is broken in the worker: {e}"))))
    }
    /// Waits until nobody else changes this folder.
    async fn turn(&self, folder: &Path) -> OwnedMutexGuard<()> {
        let mine = {
            let mut all = lock(&self.0.turns);
            all.retain(|_, m| Arc::strong_count(m) > 1);
            all.entry(folder.to_owned()).or_default().clone()
        };
        mine.lock_owned().await
    }
}

impl Inner {
    /// A folder that exists and may be used, without links.
    fn folder(&self, path: &str) -> Result<PathBuf> {
        let full = self.full(path, None)?;
        let full = full.canonicalize().map_err(|e| place::says(path, &e))?;
        self.allowed(path, &full)?;
        if !full.is_dir() {
            return Err(path_wrong(path, "It is not a folder."));
        }
        Ok(full)
    }
    /// `at`: where paths that are not full start.
    fn full(&self, path: &str, at: Option<&Path>) -> Result<PathBuf> {
        let p = Path::new(path);
        let full = match p.strip_prefix("~") {
            Ok(rest) => self.home()?.join(rest),
            Err(_) => at.map_or_else(|| p.to_owned(), |a| a.join(p)),
        };
        if !full.is_absolute() {
            return Err(path_wrong(path, "A full path is needed."));
        }
        Ok(full)
    }
    fn home(&self) -> Result<PathBuf> {
        match &self.s.root {
            Some(r) => Ok(r.clone()),
            None => std::env::home_dir().ok_or_else(|| path_wrong("~", "The home folder is not known.")),
        }
    }
    /// `full` is without links.
    fn allowed(&self, shown: &str, full: &Path) -> Result<()> {
        match &self.s.root {
            Some(r) if !full.starts_with(r) => Err(path_wrong(shown, &format!("Only folders and files in {} can be used here.", r.display()))),
            _ => Ok(()),
        }
    }
}

fn path_wrong(path: &str, why: &str) -> WorkerError {
    WorkerError::PathWrong { path: path.into(), why: why.into() }
}
fn wrong(why: impl Into<String>) -> WorkerError {
    WorkerError::Wrong { why: why.into() }
}
fn git_failed(why: impl std::fmt::Display) -> WorkerError {
    WorkerError::GitFailed { why: why.to_string() }
}
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}
fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}
/// Random letters for names.
fn random() -> String {
    let mut b = [0; 16];
    getrandom::fill(&mut b).expect("the system has random numbers");
    b.iter().map(|b| format!("{b:02x}")).collect()
}

/// The name of a file for apps. Bytes that are no text become `\xNN`; what comes back is compared with this form.
fn show(name: &[u8]) -> String {
    let mut text = String::new();
    for c in name.utf8_chunks() {
        text.push_str(c.valid());
        c.invalid().iter().for_each(|b| text.push_str(&format!("\\x{b:02X}")));
    }
    text
}
/// As git does it: a zero at the start means that it is not text.
fn text(data: &[u8]) -> Option<&str> {
    if data[..data.len().min(8000)].contains(&0) { None } else { std::str::from_utf8(data).ok() }
}
