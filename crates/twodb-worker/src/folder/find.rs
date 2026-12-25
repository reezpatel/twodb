//! Search for `@`.
use super::{
    Folders, Inner, Result,
    list::{Kept, List, Paths, matcher},
    lock, show,
};
use nucleo_matcher::{
    Config, Matcher, Utf32Str,
    pattern::{AtomKind, CaseMatching, Normalization, Pattern},
};
use std::{
    cmp::Reverse,
    collections::{HashMap, HashSet},
    fs,
    path::{Component, Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::time::timeout;
use worker_api::{Find, Found, FoundFile};

const SHOWN: usize = 20;
/// While somebody types, an old list is better than a late one.
const SOON: Duration = Duration::from_millis(30);
const MAX_LISTS: usize = 20;
const MAX_USED: usize = 100;

/// What git calls changed, as paths of the folder.
pub struct Changed {
    paths: Arc<HashSet<String>>,
    at: Option<Instant>,
    /// Somebody is looking.
    busy: bool,
}

impl Folders {
    /// Makes the list of files, so that it is there when the user types.
    pub fn warm(&self, folder: &str) {
        let (me, folder) = (self.clone(), folder.to_owned());
        tokio::spawn(async move {
            me.blocking(move |me| {
                let list = me.list(&me.folder(&folder)?);
                list.refresh();
                Ok(())
            })
            .await
        });
    }
    /// The session read or changed this file.
    pub fn used(&self, session: &str, path: &str) {
        let mut all = lock(&self.0.used);
        let mine = all.entry(session.into()).or_default();
        mine.retain(|p| p != path);
        mine.insert(0, path.into());
        mine.truncate(MAX_USED);
    }
    pub fn forget_session(&self, session: &str) {
        lock(&self.0.used).remove(session);
    }

    pub async fn find(&self, ask: Find) -> Found {
        let none = Found { files: vec![], cut: false };
        let at = ask.folder.clone();
        let Ok((folder, list)) = self.blocking(move |me| me.folder(&at).map(|f| (f.clone(), me.list(&f)))).await else { return none };
        let reader = list.clone();
        let new = self.blocking(move |_| Ok(reader.refresh()));
        let paths = match list.ready() {
            None => new.await.ok(),
            Some(old) => Some(timeout(SOON, new).await.ok().and_then(Result::ok).unwrap_or(old)),
        };
        let Some(paths) = paths else { return none };
        let changed = self.changed_in(&folder, if ask.text.is_empty() { Duration::from_secs(2) } else { SOON }).await;
        self.blocking(move |me| Ok(me.search(&folder, &ask, &paths, &changed))).await.unwrap_or(none)
    }

    /// Looks again at most every few seconds, as this takes long in large repositories.
    async fn changed_in(&self, folder: &Path, wait: Duration) -> Arc<HashSet<String>> {
        {
            let mut all = lock(&self.0.changed);
            let now = Instant::now();
            let younger = |c: &Changed, seconds| c.at.is_some_and(|at| now - at < Duration::from_secs(seconds));
            all.retain(|_, c| younger(c, 3600));
            let c = all.entry(folder.into()).or_insert_with(|| Changed { paths: Arc::default(), at: None, busy: false });
            if younger(c, if c.busy { 120 } else { 3 }) {
                return c.paths.clone();
            }
            (c.busy, c.at) = (true, Some(now));
        }
        let at = folder.to_owned();
        let look = self.blocking(move |me| {
            let started = Instant::now();
            let find = || -> Result<HashSet<String>> {
                let repo = me.repo(&at)?;
                Ok(repo.differs(me)?.iter().filter(|d| d.after.is_some()).map(|d| show(repo.short(&d.path))).collect())
            };
            let paths = Arc::new(find().unwrap_or_default());
            // Where it takes long, it is done more rarely.
            let at_time = Some(Instant::now() + started.elapsed() * 5);
            lock(&me.changed).insert(at, Changed { paths: paths.clone(), at: at_time, busy: false });
            Ok(paths)
        });
        match timeout(wait, look).await {
            Ok(Ok(paths)) => paths,
            _ => lock(&self.0.changed).get(folder).map(|c| c.paths.clone()).unwrap_or_default(),
        }
    }
    /// After a commit.
    pub(super) fn changed_over(&self, top: &Path) {
        lock(&self.0.changed).retain(|p, c| c.busy || !p.starts_with(top));
    }
}

impl Inner {
    fn list(&self, folder: &Path) -> Arc<List> {
        let mut all = lock(&self.lists);
        if all.len() >= MAX_LISTS && !all.contains_key(folder) {
            let oldest = all.iter().min_by_key(|(_, k)| k.used).map(|(p, _)| p.clone());
            oldest.and_then(|p| all.remove(&p));
        }
        let now = Instant::now();
        all.retain(|p, k| p == folder || now - k.used < Duration::from_secs(3600));
        let kept = all.entry(folder.into()).or_insert_with(|| Kept { list: Arc::new(List::new(folder.into(), true)), used: now });
        kept.used = now;
        kept.list.clone()
    }

    fn search(&self, folder: &Path, ask: &Find, paths: &Paths, changed: &HashSet<String>) -> Found {
        let used: Vec<String> = ask.session.as_ref().and_then(|s| lock(&self.used).get(s).cloned()).unwrap_or_default();
        // As they are named here, whether they were given in full or not.
        let inside = |p: &String| Path::new(p).strip_prefix(folder).or(Path::new(p).strip_prefix(&ask.folder)).map_or(p.clone(), |r| r.display().to_string());
        let used: Vec<String> = used.iter().map(inside).filter(|p| !p.starts_with(['/', '~'])).collect();
        let mut files = if ask.text.is_empty() {
            let mut changed: Vec<_> = changed.iter().filter(|p| !used.contains(p)).cloned().collect();
            changed.sort();
            // Ignored files may have been used, but are not offered.
            let known: HashSet<&str> = paths.all.iter().map(|p| &p[..]).collect();
            used.into_iter().chain(changed).filter(|p| known.contains(&p[..])).take(SHOWN).map(|path| found(path, vec![])).collect()
        } else {
            let used: HashMap<&str, usize> = used.iter().enumerate().map(|(i, p)| (&p[..], i)).collect();
            best(&ask.text, paths, &used, changed)
        };
        let typed = self.typed(folder, &ask.text, paths);
        let typed: Vec<_> = typed.into_iter().map(|t| files.iter().find(|f| f.path == t.path).cloned().unwrap_or(t)).collect();
        files.retain(|f| !typed.iter().any(|t| t.path == f.path));
        files.splice(0..0, typed);
        files.truncate(SHOWN);
        Found { files, cut: paths.cut }
    }

    /// A path that was typed in full. Only so are ignored files found, and those outside of the folder.
    fn typed(&self, folder: &Path, text: &str, paths: &Paths) -> Vec<FoundFile> {
        let up = Path::new(text).components().any(|c| c == Component::ParentDir);
        let is_full = text.starts_with('/') || text.starts_with("~/");
        let full = |t: &str| -> Option<PathBuf> { self.full(t, Some(folder)).ok().filter(|p| p.symlink_metadata().is_ok()) };
        let here = full(text).or_else(|| full(without_lines(text)?));
        if text.is_empty() || up && !is_full {
            return vec![];
        }
        let mut found_files = vec![];
        if let Some(p) = here {
            found_files.extend(self.typed_one(folder, &p, paths));
        }
        if is_full && !up {
            // Further ones that start like this.
            let Ok(whole) = self.full(text, None) else { return found_files };
            let (dir, start) = match text.ends_with('/') {
                true => (Some(whole), String::new()),
                false => (whole.parent().map(Path::to_owned), whole.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()),
            };
            let all = dir.and_then(|d| fs::read_dir(d).ok()).into_iter().flatten().flatten().map(|e| e.path());
            let fits = |p: &PathBuf| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(&start) && (!start.is_empty() || !n.starts_with('.')));
            let mut all: Vec<PathBuf> = all.filter(fits).take(5000).collect();
            all.sort();
            for p in all {
                if found_files.len() >= SHOWN {
                    break;
                }
                if let Some(f) = self.typed_one(folder, &p, paths).filter(|f| !found_files.iter().any(|o| o.path == f.path)) {
                    found_files.push(f);
                }
            }
        }
        found_files
    }
    fn typed_one(&self, folder: &Path, full: &Path, paths: &Paths) -> Option<FoundFile> {
        // Where it leads counts on the hub.
        let real = full.canonicalize().ok()?;
        self.allowed("", &real).ok()?;
        // The way as it was typed, without `..` and `.`, or else as it really is.
        let plain: PathBuf = full.components().collect();
        let own = plain.strip_prefix(folder).or_else(|_| real.strip_prefix(folder)).ok().filter(|_| !plain.components().any(|c| c == Component::ParentDir));
        let own = own.or_else(|| real.strip_prefix(folder).ok()).map(Path::to_owned);
        let shown = own.as_deref().unwrap_or(&real);
        let mut path = shown.to_str()?.to_owned();
        if path.is_empty() {
            return None;
        }
        let is_folder = real.is_dir();
        if is_folder && !path.ends_with('/') {
            path.push('/');
        }
        let listed = || paths.all.iter().any(|p| p[..] == path);
        let ignored = own.is_some() && !listed() && (path.starts_with(".git/") || matcher_says(folder, &path));
        Some(FoundFile { outside: own.is_none(), ignored, matched: vec![], path })
    }
}
fn matcher_says(folder: &Path, path: &str) -> bool {
    let plain = Path::new(path.trim_end_matches('/'));
    // For the rules, a link is a file.
    let is_folder = path.ends_with('/') && !folder.join(plain).is_symlink();
    let mut rules = matcher(folder);
    // Everything in an ignored folder is ignored.
    plain.ancestors().filter(|p| !p.as_os_str().is_empty()).any(|p| rules.matched(p, p != plain || is_folder).is_ignore())
}
/// `src/main.rs:10-40` without the lines.
fn without_lines(text: &str) -> Option<&str> {
    let (file, lines) = text.rsplit_once(':')?;
    lines.bytes().all(|b| b.is_ascii_digit() || b == b'-').then_some(file)
}
fn found(path: String, matched: Vec<u32>) -> FoundFile {
    FoundFile { path, matched, outside: false, ignored: false }
}

/// Letters fit in the name of the file before those that only fit in the whole path.
/// Then it counts how well they fit, with some points more for files that were used or changed.
type Rank = (bool, u32, Reverse<usize>);

fn best(text: &str, paths: &Paths, used: &HashMap<&str, usize>, changed: &HashSet<String>) -> Vec<FoundFile> {
    let text = without_lines(text).unwrap_or(text);
    let pattern = Pattern::new(text.trim_start_matches("./"), CaseMatching::Smart, Normalization::Smart, AtomKind::Fuzzy);
    if pattern.atoms.is_empty() {
        return vec![];
    }
    let names = !text.contains('/');
    let score = |m: &mut Matcher, buf: &mut Vec<char>, path: &str| -> Option<(bool, u32)> {
        let name = names.then(|| pattern.score(Utf32Str::new(&path[name_at(path)..], buf), m)).flatten();
        name.map(|n| (true, n)).or_else(|| pattern.score(Utf32Str::new(path, buf), m).map(|n| (false, n)))
    };
    let part = |some: &[Arc<str>]| -> Vec<(Rank, Arc<str>)> {
        let (mut m, mut buf) = (Matcher::new(Config::DEFAULT.match_paths()), vec![]);
        let mut top: Vec<(Rank, Arc<str>)> = vec![];
        for p in some {
            let Some((in_name, mut n)) = score(&mut m, &mut buf, p) else { continue };
            // Looked up only for those that fit.
            n += used.get(&p[..]).map_or(0, |i| 30 - (*i as u32).min(10)) + if changed.contains(&p[..]) { 10 } else { 0 };
            top.push(((in_name, n, Reverse(p.len())), p.clone()));
            if top.len() >= 2000 {
                shorten(&mut top);
            }
        }
        shorten(&mut top);
        top
    };
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(1, 8);
    let mut top = if paths.all.len() < 5000 {
        part(&paths.all)
    } else {
        let size = paths.all.len().div_ceil(threads);
        std::thread::scope(|s| {
            let all: Vec<_> = paths.all.chunks(size).map(|c| s.spawn(|| part(c))).collect();
            all.into_iter().flat_map(|t| t.join().unwrap_or_default()).collect()
        })
    };
    shorten(&mut top);
    let (mut m, mut buf) = (Matcher::new(Config::DEFAULT.match_paths()), vec![]);
    let show = |((in_name, ..), path): (Rank, Arc<str>)| {
        let at = if in_name { name_at(&path) } else { 0 };
        let mut matched = vec![];
        pattern.indices(Utf32Str::new(&path[at..], &mut buf), &mut m, &mut matched);
        let before = path[..at].chars().count() as u32;
        matched.iter_mut().for_each(|i| *i += before);
        matched.sort_unstable();
        matched.dedup();
        found(path.to_string(), matched)
    };
    top.into_iter().map(show).collect()
}
fn shorten(top: &mut Vec<(Rank, Arc<str>)>) {
    top.sort_unstable_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    top.truncate(SHOWN);
}
/// Where the last part starts, also of a folder.
fn name_at(path: &str) -> usize {
    path.strip_suffix('/').unwrap_or(path).rfind('/').map_or(0, |i| i + 1)
}
