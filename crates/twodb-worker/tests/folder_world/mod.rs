//! Folders and repositories below a temporary folder. Nothing of the user is read or changed.
#![allow(dead_code)]
use std::{
    collections::BTreeMap,
    ffi::OsStr,
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::LazyLock,
};
use tempfile::TempDir;
use twodb_worker::folder::{FolderSettings, Folders};
use worker_api::*;

static HOME: LazyLock<PathBuf> = LazyLock::new(|| {
    let home = tempfile::tempdir().unwrap().keep().canonicalize().unwrap();
    fs::write(home.join(".gitconfig"), "[user]\nname = Test\nemail = test@example.com\n[init]\ndefaultBranch = main\n[protocol \"file\"]\nallow = always\n").unwrap();
    // Safety: every test starts here, and the other threads wait for it.
    unsafe {
        std::env::set_var("HOME", &home);
        std::env::set_var("XDG_CONFIG_HOME", home.join(".config"));
        std::env::set_var("GIT_CONFIG_NOSYSTEM", "1");
        std::env::set_var("GIT_CONFIG_GLOBAL", home.join(".gitconfig"));
        std::env::set_var("GIT_CEILING_DIRECTORIES", std::env::temp_dir());
        for n in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"] {
            std::env::remove_var(n);
        }
    }
    home
});

pub struct World {
    pub temp: TempDir,
    pub folders: Folders,
    /// The repository, or just a folder.
    pub at: PathBuf,
}
pub fn settings(temp: &Path) -> FolderSettings {
    FolderSettings { data: temp.join("data"), commands: true, root: None, hide_env: vec![] }
}
impl World {
    pub fn empty() -> World {
        LazyLock::force(&HOME);
        let temp = tempfile::tempdir().unwrap();
        let at = temp.path().canonicalize().unwrap().join("repo");
        fs::create_dir(&at).unwrap();
        World { folders: Folders::new(settings(temp.path())).unwrap(), temp, at }
    }
    pub fn new() -> World {
        let w = Self::empty();
        w.git(["init", "-q"]);
        w
    }
    /// With these files in the first commit.
    pub fn with(files: &[(&str, &str)]) -> World {
        let w = Self::new();
        files.iter().for_each(|(p, t)| w.write(p, t));
        w.commit("first");
        w
    }
    /// The hub: no commands, and only what is in the temporary folder.
    pub fn no_commands(&self) -> Folders {
        let root = Some(self.temp.path().to_owned());
        let bad = self.program("must-not-run", &format!("touch {}", self.ran().display()));
        Folders::with_programs(FolderSettings { commands: false, root, ..settings(self.temp.path()) }, bad.clone(), bad).unwrap()
    }
    /// A program with a mark on the disk when it ran.
    pub fn ran(&self) -> PathBuf {
        self.temp.path().join("something-ran")
    }
    pub fn program(&self, name: &str, script: &str) -> PathBuf {
        let p = self.temp.path().join(name);
        // Another program writes it. If this one did, a test that starts a program at the same time could still hold it open,
        // and then the system refuses to run it.
        let ok = Command::new("sh").args(["-c", "printf '#!/bin/sh\\n%s\\n' \"$1\" > \"$2\"", "sh", script]).arg(&p).status().unwrap();
        assert!(ok.success());
        fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
        p
    }
    pub fn folder(&self) -> String {
        self.at.to_str().unwrap().into()
    }
    pub fn path(&self, p: impl AsRef<Path>) -> PathBuf {
        self.at.join(p)
    }
    pub fn write(&self, path: impl AsRef<Path>, text: impl AsRef<[u8]>) {
        let p = self.path(path);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }
    pub fn read(&self, path: impl AsRef<Path>) -> String {
        fs::read_to_string(self.path(path)).unwrap()
    }
    pub fn commit(&self, message: &str) {
        self.git(["add", "-A"]);
        self.git(["commit", "-q", "--allow-empty", "-m", message]);
    }
    pub fn git<A: AsRef<OsStr>>(&self, args: impl IntoIterator<Item = A>) -> String {
        String::from_utf8(git_in(&self.at, args)).unwrap()
    }

    pub async fn changes(&self) -> ChangeList {
        self.folders.changes(Changes { folder: self.folder() }).await.unwrap()
    }
    pub async fn try_commit(&self, files: &[&str]) -> Result<String, WorkerError> {
        let files = files.iter().map(|f| f.to_string()).collect();
        self.folders.commit(Commit { folder: self.folder(), files, message: "from the app".into() }).await
    }
    pub async fn save(&self, about: &str) -> CheckpointInfo {
        self.folders.add_checkpoint(AddCheckpoint { folder: self.folder(), about: about.into() }, Some("s1".into())).await.unwrap()
    }
    pub async fn back(&self, id: &str) -> Result<CheckpointInfo, WorkerError> {
        self.folders.restore_checkpoint(RestoreCheckpoint { folder: self.folder(), id: id.into() }, Vec::new).await
    }
    /// All files with rights and content, without `.git`.
    pub fn all(&self) -> BTreeMap<PathBuf, (u32, Vec<u8>)> {
        let mut found = BTreeMap::new();
        let mut todo = vec![self.at.clone()];
        while let Some(dir) = todo.pop() {
            for e in fs::read_dir(dir).unwrap().flatten() {
                let (path, kind) = (e.path(), e.file_type().unwrap());
                let name = path.strip_prefix(&self.at).unwrap().to_owned();
                if e.file_name() == ".git" {
                } else if kind.is_symlink() {
                    found.insert(name, (0, fs::read_link(&path).unwrap().into_os_string().into_encoded_bytes()));
                } else if kind.is_dir() {
                    todo.push(path);
                } else {
                    found.insert(name, (e.metadata().unwrap().permissions().mode() & 0o777, fs::read(&path).unwrap()));
                }
            }
        }
        found
    }
    /// What must never be touched by a checkpoint.
    pub fn of_git(&self) -> (Vec<u8>, String, String) {
        let refs = self.git(["for-each-ref"]).lines().filter(|l| !l.contains("refs/decode/")).collect::<Vec<_>>().join("\n");
        (fs::read(self.path(".git/index")).unwrap_or_default(), refs, fs::read_to_string(self.path(".git/HEAD")).unwrap())
    }
}
pub fn git_in<A: AsRef<OsStr>>(at: &Path, args: impl IntoIterator<Item = A>) -> Vec<u8> {
    let out = try_git(at, args);
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    out.stdout
}
pub fn try_git<A: AsRef<OsStr>>(at: &Path, args: impl IntoIterator<Item = A>) -> std::process::Output {
    LazyLock::force(&HOME);
    assert!(at.starts_with(std::env::temp_dir().canonicalize().unwrap()), "only below the temporary folder");
    Command::new("git").args(args).current_dir(at).stdin(Stdio::null()).output().unwrap()
}
pub fn home() -> &'static Path {
    &HOME
}
/// `+ name`, `~ name`, `- name`, `> old > new`, `! name`, with lines.
pub fn short(all: &[ChangedFile]) -> Vec<String> {
    let one = |f: &ChangedFile| {
        let sign = match f.state {
            ChangeState::New => "+",
            ChangeState::Changed => "~",
            ChangeState::Deleted => "-",
            ChangeState::Moved => ">",
            ChangeState::Conflict => "!",
        };
        let from = f.from.as_ref().map(|f| format!("{f} > ")).unwrap_or_default();
        let lines = f.added.zip(f.removed).map_or("?".into(), |(a, r)| format!("{a}/{r}"));
        format!("{sign} {from}{} {lines}", f.path)
    };
    all.iter().map(one).collect()
}
/// Small random numbers that are the same each time.
pub struct Dice(pub u64);
impl Dice {
    pub fn roll(&mut self, sides: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % sides as u64) as usize
    }
}
