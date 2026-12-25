//! The files and folders of a folder without those that git ignores, always as they are now.
//!
//! The system tells which folders changed. They are read again when somebody asks the next time, so without questions there is no work.
use super::lock;
use ignore::{IncrementalIgnore, WalkBuilder};
use notify::{EventKindMask, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs,
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

pub const MAX_PATHS: usize = 200_000;
/// If the system cannot tell about changes.
const AGAIN: Duration = Duration::from_secs(10);
/// So many changes at once: everything is read again.
const MANY: usize = 2000;

pub struct Kept {
    pub list: Arc<List>,
    pub used: Instant,
}
/// Relative paths; those of folders end with `/`.
#[derive(Default)]
pub struct Paths {
    pub all: Vec<Arc<str>>,
    pub cut: bool,
}

pub struct List {
    root: PathBuf,
    watch: bool,
    again: Duration,
    /// Also the turn of whoever reads.
    tree: Mutex<Option<Tree>>,
    ready: Mutex<Option<Arc<Paths>>>,
}
struct Tree {
    /// What is in each folder. The key is its path with `/` at the end, empty for the first one.
    folders: HashMap<Arc<str>, Vec<Arc<str>>>,
    count: usize,
    cut: bool,
    /// Files with rules, and when they changed.
    rules: Vec<(PathBuf, Option<Stamp>)>,
    news: Arc<Mutex<News>>,
    /// `None`: it is read again from time to time.
    watcher: Option<RecommendedWatcher>,
    read: Instant,
}
type Stamp = (i64, i64, u64);
#[derive(Default)]
struct News {
    /// What was made, removed or renamed.
    paths: HashSet<PathBuf>,
    all: bool,
}

impl List {
    /// `watch`: `false` only in tests, as if the system could not do it.
    pub fn new(root: PathBuf, watch: bool) -> Self {
        List { root, watch, again: AGAIN, tree: Mutex::default(), ready: Mutex::default() }
    }
    pub fn ready(&self) -> Option<Arc<Paths>> {
        lock(&self.ready).clone()
    }
    /// Brings it up to date. This may take long the first time.
    pub fn refresh(&self) -> Arc<Paths> {
        let mut turn = lock(&self.tree);
        let changed = match &mut *turn {
            None => true,
            Some(t) => t.update(&self.root),
        };
        // The new one first, so that nothing is missed in between.
        let again = turn.as_ref().is_none_or(|t| t.old(self.again));
        if again {
            *turn = Some(Tree::new(&self.root, self.watch));
        }
        let mut ready = lock(&self.ready);
        if let (false, false, Some(r)) = (changed, again, &*ready) {
            return r.clone();
        }
        let t = turn.as_ref().expect("made above");
        let all = Arc::new(Paths { all: t.folders.values().flatten().cloned().collect(), cut: t.cut });
        *ready = Some(all.clone());
        all
    }
}

impl Tree {
    fn new(root: &Path, watch: bool) -> Self {
        let news = Arc::<Mutex<News>>::default();
        let tell = news.clone();
        let heard = move |e: notify::Result<notify::Event>| {
            let mut news = lock(&tell);
            match e {
                _ if news.all => {}
                Ok(e) if !e.need_rescan() => {
                    news.paths.extend(e.paths);
                    news.all |= news.paths.len() > MANY;
                }
                _ => news.all = true,
            }
        };
        let kinds = EventKindMask::CREATE | EventKindMask::REMOVE | EventKindMask::MODIFY_NAME;
        let settings = notify::Config::default().with_event_kinds(kinds).with_follow_symlinks(false);
        let mut watcher = if watch { RecommendedWatcher::new(heard, settings).ok() } else { None };
        // There it is one for the whole folder. On Linux each folder has its own, and ignored ones have none.
        if cfg!(target_os = "macos") && watcher.as_mut().is_some_and(|w| w.watch(root, RecursiveMode::Recursive).is_err()) {
            watcher = None;
        }
        let rules = above(root);
        let mut t = Tree { folders: HashMap::new(), count: 0, cut: false, rules, news, watcher, read: Instant::now() };
        t.walk(root, &mut matcher(root), "".into());
        t
    }
    fn old(&self, again: Duration) -> bool {
        lock(&self.news).all || self.watcher.is_none() && self.read.elapsed() > again || self.rules.iter().any(|(p, was)| stamp(p) != *was)
    }
    /// Reads what changed. Tells whether something is different.
    fn update(&mut self, root: &Path) -> bool {
        let paths = {
            let mut news = lock(&self.news);
            if news.all {
                return false;
            }
            std::mem::take(&mut news.paths)
        };
        let mut rules = matcher(root);
        let relative = |p: &Path| Some(format!("{}/", p.strip_prefix(root).ok()?.to_str()?)).map(|p| if p == "/" { String::new() } else { p });
        // Another one may be there now, with the same name.
        let mut added: HashSet<Arc<str>> = paths.iter().filter_map(|p| relative(p)).filter(|p| !p.is_empty() && self.folders.contains_key(&p[..])).map(Into::into).collect();
        let mut gone = added.clone();
        let mut changed = !added.is_empty();
        let parents: HashSet<String> = paths.iter().filter_map(|p| relative(p.parent()?)).collect();
        for key in parents {
            let Some(old) = self.folders.get(&key[..]).cloned() else { continue };
            let new = read(root, &key, &mut rules);
            let (was, is): (HashSet<_>, HashSet<_>) = (old.iter().collect(), new.iter().collect());
            if was == is {
                continue;
            }
            changed = true;
            if was.symmetric_difference(&is).any(|p| p.ends_with(".gitignore")) || self.cut {
                lock(&self.news).all = true;
                return true;
            }
            gone.extend(was.difference(&is).filter(|p| p.ends_with('/')).map(|p| (*p).clone()));
            added.extend(is.difference(&was).filter(|p| p.ends_with('/')).map(|p| (*p).clone()));
            self.count = self.count + new.len() - old.len();
            self.folders.insert(key[..].into(), new);
        }
        // First all that go: a folder that was moved is still watched under its old name, and that must end before it gets a new one.
        gone.iter().for_each(|p| self.remove(root, p));
        for a in added {
            // Its parent may be gone too, or have brought it already.
            let parent = a.trim_end_matches('/').rfind('/').map_or("", |i| &a[..=i]);
            if self.folders.get(parent).is_some_and(|all| all.contains(&a)) && !self.folders.contains_key(&a) {
                self.walk(root, &mut rules, a);
            }
        }
        changed
    }
    fn remove(&mut self, root: &Path, folder: &str) {
        let mut todo = vec![Arc::<str>::from(folder)];
        while let Some(f) = todo.pop() {
            if let Some(w) = self.watcher.as_mut().filter(|_| !cfg!(target_os = "macos")) {
                // It has already ended if the folder was deleted, but not if it was moved.
                let _ = w.unwatch(&place(root, &f));
            }
            if let Some(all) = self.folders.remove(&f) {
                self.count -= all.len();
                todo.extend(all.into_iter().filter(|p| p.ends_with('/')));
            }
        }
    }
    /// The nearest first, so that the most important ones are there if it has to end early.
    fn walk(&mut self, root: &Path, rules: &mut IncrementalIgnore, from: Arc<str>) {
        let mut todo = VecDeque::from([from]);
        while let Some(f) = todo.pop_front() {
            if self.count >= MAX_PATHS {
                self.cut = true;
                return;
            }
            let full = place(root, &f);
            // A link to a folder is shown, but not followed. So there are no circles.
            if !f.is_empty() && !full.symlink_metadata().is_ok_and(|m| m.is_dir()) {
                continue;
            }
            // First watched and then read, so that nothing is missed.
            if let Some(w) = self.watcher.as_mut().filter(|_| !cfg!(target_os = "macos"))
                && let Err(e) = w.watch(&full, RecursiveMode::NonRecursive)
                && full.is_dir()
                && !matches!(&e.kind, notify::ErrorKind::Io(e) if e.kind() == std::io::ErrorKind::PermissionDenied)
            {
                tracing::warn!("{} cannot be watched, and is read again from time to time: {e}", root.display());
                self.watcher = None;
            }
            let mut all = read(root, &f, rules);
            if all.len() > MAX_PATHS - self.count {
                all.truncate(MAX_PATHS - self.count);
                self.cut = true;
            }
            if all.iter().any(|p| p.strip_prefix(&f[..]) == Some(".gitignore")) {
                let p = full.join(".gitignore");
                self.rules.push((p.clone(), stamp(&p)));
            }
            self.count += all.len();
            todo.extend(all.iter().filter(|p| p.ends_with('/')).cloned());
            self.folders.insert(f, all);
        }
    }
}

fn place(root: &Path, folder: &str) -> PathBuf {
    if folder.is_empty() { root.to_owned() } else { root.join(folder.trim_end_matches('/')) }
}
/// What is in one folder.
fn read(root: &Path, folder: &str, rules: &mut IncrementalIgnore) -> Vec<Arc<str>> {
    let mut all = vec![];
    for e in fs::read_dir(root.join(folder)).into_iter().flatten().flatten() {
        // Names that are no text cannot be sent.
        let Some((name, kind)) = e.file_name().into_string().ok().zip(e.file_type().ok()) else { continue };
        if name == ".git" {
            continue;
        }
        let mut path = format!("{folder}{name}");
        // For the rules, a link is a file.
        if rules.matched(&path, kind.is_dir()).is_ignore() {
            continue;
        }
        if kind.is_dir() || kind.is_symlink() && e.path().is_dir() {
            path.push('/');
        } else if !kind.is_file() && !kind.is_symlink() {
            continue;
        }
        all.push(path.into());
    }
    all
}
pub fn matcher(root: &Path) -> IncrementalIgnore {
    let mut b = WalkBuilder::new(root);
    b.hidden(false).ignore(false).require_git(false).current_dir(root);
    b.build_matchers().remove(0)
}
/// Files with rules that are not in the folder itself.
fn above(root: &Path) -> Vec<(PathBuf, Option<Stamp>)> {
    let mut all: Vec<_> = root.ancestors().skip(1).map(|p| p.join(".gitignore")).collect();
    all.extend(root.ancestors().map(|p| p.join(".git/info/exclude")));
    all.into_iter().map(|p| (p.clone(), stamp(&p))).collect()
}
fn stamp(path: &Path) -> Option<Stamp> {
    fs::metadata(path).ok().map(|m| (m.ctime(), m.ctime_nsec(), m.len()))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// When the system cannot tell about changes, everything is read again after a while.
    #[test]
    fn without_watching() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().canonicalize().unwrap();
        (0..20).for_each(|i| fs::create_dir(root.join(format!("d{i}"))).unwrap());
        let watch = std::env::var("TEST_REAL_LIMIT").is_ok();
        let list = List { again: Duration::from_millis(300), ..List::new(root.clone(), watch) };
        let has = |p: &str| list.refresh().all.iter().any(|a| **a == *p);
        assert!(has("d1/") && !has("d1/new"));
        assert!(lock(&list.tree).as_ref().unwrap().watcher.is_none());
        fs::write(root.join("d1/new"), "").unwrap();
        assert!(!has("d1/new"), "not each time");
        std::thread::sleep(Duration::from_millis(350));
        assert!(has("d1/new"));
    }
    /// The same with a real limit of the system. Not everywhere is it allowed to set one.
    #[test]
    #[cfg(target_os = "linux")]
    fn at_the_limit() {
        let run = |script: &str| {
            let me = std::env::current_exe().unwrap();
            let mut c = std::process::Command::new("unshare");
            c.args(["-Ur", "sh", "-c", &format!("echo 5 > /proc/sys/user/max_inotify_watches && {script}"), "sh"]).arg(me).env("TEST_REAL_LIMIT", "1");
            c.output().ok()
        };
        if run("true").is_none_or(|o| !o.status.success()) {
            return println!("skipped: no limit can be set here");
        }
        let out = run("\"$1\" without_watching").unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
    }
    /// The nearest paths are kept, and the count stays right.
    #[test]
    fn counts() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().canonicalize().unwrap();
        let list = List::new(root.clone(), true);
        for i in 0..50 {
            fs::create_dir_all(root.join(format!("a{}/b{}", i % 5, i % 7))).unwrap();
            fs::write(root.join(format!("a{}/f{i}", i % 5)), "").unwrap();
            if i % 3 == 0 {
                let _ = fs::remove_dir_all(root.join(format!("a{}", i % 4)));
            }
            std::thread::sleep(Duration::from_millis(2));
            let n = list.refresh().all.len();
            let tree = lock(&list.tree);
            let t = tree.as_ref().unwrap();
            assert_eq!((t.count, n), (t.folders.values().map(Vec::len).sum(), t.count));
        }
    }
}
