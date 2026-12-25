//! What differs from the last commit, commits and pushing.
use super::{
    Folders, Inner, Result, files::MAX_TEXT, git_failed,
    program::Run,
    repo::{Differs, Look, Name, Repo},
    show, text, wrong,
};
use gix::{objs::tree::EntryKind, remote::Direction};
use std::{
    collections::{HashMap, HashSet, hash_map::DefaultHasher},
    hash::{Hash, Hasher},
    time::Duration,
};
use worker_api::{BothSides, ChangeList, ChangeState, ChangedFile, Changes, Commit, FileChange, Push, WorkerError};

const MAX_FILES: usize = 5000;
/// How much is read to count lines. Files after that are listed without.
const MAX_READ: usize = 100_000_000;
const MAX_DIFF: usize = 200_000;
/// So long may hooks take.
const LONG: Duration = Duration::from_secs(600);

struct Change {
    d: Differs,
    /// The name before, and what it was.
    from: Option<Differs>,
}
impl Change {
    fn state(&self) -> ChangeState {
        match (self.d.conflict, &self.from, self.d.before, self.d.after) {
            (true, ..) => ChangeState::Conflict,
            (_, Some(_), ..) => ChangeState::Moved,
            (.., None, _) => ChangeState::New,
            (.., None) => ChangeState::Deleted,
            _ => ChangeState::Changed,
        }
    }
    /// Both contents as git has them. `None` if there is nothing, or if it is too long, which the last value says.
    fn sides(&self, repo: &Repo, look: &mut Look) -> Result<(Option<Vec<u8>>, Option<Vec<u8>>, bool)> {
        let before = self.from.as_ref().unwrap_or(&self.d).before;
        let a = before.map(|b| repo.blob(b, MAX_TEXT)).transpose()?.flatten();
        let b = match self.d.after {
            Some((EntryKind::Commit, Some(id))) => repo.blob((EntryKind::Commit, id), 0)?,
            Some(_) => look.content(&self.d.path, MAX_TEXT).ok().flatten(),
            None => None,
        };
        let cut = before.is_some() && a.is_none() || self.d.after.is_some() && b.is_none();
        Ok((a, b, cut))
    }
    fn lines(&self, a: &Option<Vec<u8>>, b: &Option<Vec<u8>>, cut: bool) -> Option<(u32, u32)> {
        if cut { None } else { count(a.as_deref().unwrap_or_default(), b.as_deref().unwrap_or_default()) }
    }
}
/// Lines that are new, and that are gone.
pub fn count(a: &[u8], b: &[u8]) -> Option<(u32, u32)> {
    let (a, b) = (text(a)?, text(b)?);
    let diff = similar::TextDiffConfig::default().timeout(Duration::from_millis(300)).diff_lines(a, b);
    let (mut added, mut removed) = (0, 0);
    for op in diff.ops().iter().filter(|o| o.tag() != similar::DiffTag::Equal) {
        added += op.new_range().len() as u32;
        removed += op.old_range().len() as u32;
    }
    Some((added, removed))
}

impl Folders {
    pub async fn changes(&self, ask: Changes) -> Result<ChangeList> {
        self.blocking(move |me| {
            let repo = me.repo(&me.folder(&ask.folder)?)?;
            let (branch, ahead, behind) = position(&repo);
            let mut all = me.found(&repo)?;
            let cut = all.len() > MAX_FILES;
            all.truncate(MAX_FILES);
            let mut look = Look::new(&repo)?;
            let mut left = MAX_READ;
            let mut files = vec![];
            for c in &all {
                let (a, b, cut) = if left > 0 { c.sides(&repo, &mut look)? } else { (None, None, true) };
                left = left.saturating_sub(a.as_ref().map_or(0, Vec::len) + b.as_ref().map_or(0, Vec::len));
                let lines = c.lines(&a, &b, cut);
                let name = |d: &Differs| show(repo.short(&d.path));
                files.push(ChangedFile {
                    path: name(&c.d),
                    from: c.from.as_ref().map(name),
                    state: c.state(),
                    added: lines.map(|l| l.0),
                    removed: lines.map(|l| l.1),
                });
            }
            Ok(ChangeList { branch, ahead, behind, files, cut })
        })
        .await
    }

    pub async fn file_change(&self, ask: FileChange) -> Result<BothSides> {
        self.blocking(move |me| {
            let repo = me.repo(&me.folder(&ask.folder)?)?;
            let mut look = Look::new(&repo)?;
            let (before, after, cut) = match me.found(&repo)?.into_iter().find(|c| show(repo.short(&c.d.path)) == ask.path) {
                Some(c) => c.sides(&repo, &mut look)?,
                // It is as in the last commit.
                None => {
                    let same = repo.head()?.into_iter().find(|(p, _)| show(repo.short(p)) == ask.path);
                    let side = same.ok_or_else(|| WorkerError::Missing { what: ask.path.clone() })?.1;
                    let data = repo.blob(side, MAX_TEXT)?;
                    (data.clone(), data.clone(), data.is_none())
                }
            };
            let is_text = [&before, &after].into_iter().flatten().all(|d| text(d).is_some());
            let side = |d: Option<Vec<u8>>| d.filter(|_| is_text).and_then(|d| String::from_utf8(d).ok());
            Ok(BothSides { before: side(before), after: side(after), text: is_text, cut })
        })
        .await
    }

    /// All changes as text, for a prompt.
    pub async fn diff(&self, folder: &str) -> Result<String> {
        let folder = folder.to_owned();
        self.blocking(move |me| {
            let repo = me.repo(&me.folder(&folder)?)?;
            let mut look = Look::new(&repo)?;
            let mut out = String::new();
            for c in me.found(&repo)? {
                let new = show(repo.short(&c.d.path));
                let old = c.from.as_ref().map_or_else(|| new.clone(), |f| show(repo.short(&f.path)));
                let what = match c.state() {
                    ChangeState::New => "new file\n".into(),
                    ChangeState::Deleted => "deleted file\n".into(),
                    ChangeState::Moved => format!("rename from {old}\nrename to {new}\n"),
                    ChangeState::Conflict => "merge conflict\n".into(),
                    ChangeState::Changed => String::new(),
                };
                out.push_str(&format!("diff --git a/{old} b/{new}\n{what}"));
                let (a, b, cut) = c.sides(&repo, &mut look)?;
                let (a, b) = (a.unwrap_or_default(), b.unwrap_or_default());
                match (text(&a), text(&b)) {
                    _ if cut => out.push_str("The file is too long to be shown.\n"),
                    (Some(a), Some(b)) => {
                        let diff = similar::TextDiffConfig::default().timeout(Duration::from_secs(1)).diff_lines(a, b);
                        let name = |start: &str, name: &str, there: bool| if there { format!("{start}/{name}") } else { "/dev/null".into() };
                        let names = (name("a", &old, c.state() != ChangeState::New), name("b", &new, c.d.after.is_some()));
                        out.push_str(&diff.unified_diff().context_radius(3).header(&names.0, &names.1).to_string());
                    }
                    _ => out.push_str("It is not text.\n"),
                }
                if out.len() > MAX_DIFF {
                    out.truncate(out.floor_char_boundary(MAX_DIFF));
                    out.push_str("\n[There are more changes. This is only the start of them.]\n");
                    break;
                }
            }
            Ok(if out.is_empty() { "There are no changes since the last commit.".into() } else { out })
        })
        .await
    }

    /// Exactly these files, as they are on the disk. What else is staged stays staged.
    pub async fn commit(&self, ask: Commit) -> Result<String> {
        self.0.commands()?;
        if ask.files.is_empty() {
            return Err(wrong("No files were chosen."));
        }
        if ask.message.trim().is_empty() || ask.message.contains('\0') || ask.message.len() > 100_000 {
            return Err(wrong("A commit needs a message, of at most 100,000 letters."));
        }
        let folder = ask.folder.clone();
        let top = self.blocking(move |me| Ok(me.repo(&me.folder(&folder)?)?.top)).await?;
        let _turn = self.turn(&top).await;
        let chosen = self.blocking(move |me| choose(me, ask)).await?;

        let me = &self.0;
        let names = |all: &[Name]| all.iter().flat_map(|n| [&n[..], &[0]].concat()).collect::<Vec<u8>>();
        let run = |args: &[&str], input| Run { input, limit: LONG, ..Run::new(&top, args) };
        const LIST: [&str; 2] = ["--pathspec-from-file=-", "--pathspec-file-nul"];
        // Git only commits files that it knows. This only says that they will come.
        if !chosen.new.is_empty() {
            me.git_ok(run(&["--literal-pathspecs", "add", "--intent-to-add", "--force", LIST[0], LIST[1]], names(&chosen.new))).await?;
        }
        let message = format!("--message={}", chosen.message);
        let done = me.git_ok(run(&["--literal-pathspecs", "commit", "--quiet", "--only", &message, LIST[0], LIST[1]], names(&chosen.all))).await;
        if let Err(e) = done {
            if !chosen.new.is_empty() {
                let undo = me.git_ok(run(&["update-index", "--force-remove", "-z", "--stdin"], names(&chosen.new))).await;
                let _ = undo.inspect_err(|e| tracing::warn!("New files stay in the index after a commit that failed: {e}"));
            }
            return Err(e);
        }
        self.changed_over(&top);
        let id = me.git_ok(run(&["rev-parse", "--verify", "HEAD"], vec![])).await?;
        Ok(String::from_utf8_lossy(&id).trim().to_owned())
    }

    /// The branch that is checked out, to the branch with the same name. Never with force.
    pub async fn push(&self, ask: Push) -> Result<()> {
        self.0.commands()?;
        let (top, args) = self
            .blocking(move |me| {
                let repo = me.repo(&me.folder(&ask.folder)?)?;
                let (remote, from, to, follow) = target(&repo)?;
                let mut args: Vec<String> = ["push", "--porcelain", "--no-force"].map(Into::into).into();
                if follow {
                    args.push("--set-upstream".into());
                }
                // Written out in full, as settings could add a `+`, which means force.
                args.extend(["--".into(), remote, format!("{from}:{to}")]);
                Ok((repo.top, args))
            })
            .await?;
        let ran = self.0.git(Run { limit: LONG, ..Run::new(&top, args) }).await?;
        if ran.code == Some(0) {
            return Ok(());
        }
        // The reason of a refusal is in the output.
        let said = String::from_utf8_lossy(&ran.out);
        let refused: Vec<_> = said.lines().filter(|l| l.starts_with('!')).map(|l| l.replace('\t', " ")).collect();
        Err(git_failed(format!("{}\n{}", refused.join("\n"), ran.err).trim()))
    }
}

struct Chosen {
    all: Vec<Name>,
    /// Git does not know these yet.
    new: Vec<Name>,
    message: String,
}
fn choose(me: &Inner, ask: Commit) -> Result<Chosen> {
    let repo = me.repo(&me.folder(&ask.folder)?)?;
    if repo.git.git_dir().join("MERGE_HEAD").exists() {
        return Err(git_failed("A merge is not finished. Finish it in a terminal or with an agent first: git cannot commit single files in between."));
    }
    let mut open: HashMap<String, Change> = me.found(&repo)?.into_iter().map(|c| (show(repo.short(&c.d.path)), c)).collect();
    let (mut all, mut new) = (vec![], vec![]);
    for name in ask.files.into_iter().collect::<HashSet<_>>() {
        let c = open.remove(&name).ok_or_else(|| wrong(format!("{name} has no changes any more.")))?;
        if c.d.conflict {
            return Err(wrong(format!("{name} has a conflict that is not solved yet.")));
        }
        // Its old name goes with it.
        for d in c.from.into_iter().chain([c.d]) {
            if d.after.is_none() && !d.tracked && repo.top.join(<std::ffi::OsStr as std::os::unix::ffi::OsStrExt>::from_bytes(&d.path)).symlink_metadata().is_ok() {
                return Err(wrong(format!("{name} was only taken out of git, the file is still there. Commit this with git itself.")));
            }
            if d.after.is_some() && !d.tracked {
                new.push(d.path.clone());
            }
            all.push(d.path);
        }
    }
    Ok(Chosen { all, new, message: ask.message })
}

impl Inner {
    /// All changes in the folder. A file that is gone and one that is new belong together if they are similar.
    fn found(&self, repo: &Repo) -> Result<Vec<Change>> {
        let mut look = Look::new(repo)?;
        let (gone, mut rest): (Vec<_>, Vec<_>) = repo.differs(self)?.into_iter().partition(|d| d.after.is_none() && !d.conflict);
        let mut gone: Vec<Option<Differs>> = gone.into_iter().map(Some).collect();
        let mut from: HashMap<Name, Differs> = HashMap::new();
        let is_new = |d: &Differs| d.before.is_none() && !d.conflict;
        let mut same: HashMap<_, Vec<usize>> = HashMap::new();
        for (i, g) in gone.iter().enumerate().rev() {
            same.entry(g.as_ref().and_then(|g| g.before).map(|b| b.1)).or_default().push(i);
        }
        let empty = repo.git.empty_blob().id;
        for d in rest.iter().filter(|d| is_new(d)) {
            let id = d.after.and_then(|a| a.1).filter(|id| *id != empty);
            if let Some(i) = id.and_then(|id| same.get_mut(&Some(id))).and_then(Vec::pop) {
                from.insert(d.path.clone(), gone[i].take().expect("each one once"));
            }
        }
        // Then similar ones, as long as there are not too many to compare.
        let new: Vec<_> = rest.iter().filter(|d| is_new(d) && !from.contains_key(&d.path)).collect();
        let left: Vec<usize> = (0..gone.len()).filter(|i| gone[*i].is_some()).collect();
        if !left.is_empty() && left.len() * new.len() <= 20_000 && new.len() <= 1000 && left.len() <= 1000 {
            let mut olds = vec![];
            for i in left {
                let side = gone[i].as_ref().and_then(|g| g.before).filter(|b| b.0 != EntryKind::Commit);
                let data = side.map(|s| repo.blob(s, MAX_TEXT)).transpose()?.flatten();
                olds.extend(data.and_then(|d| lines_of(&d)).map(|l| (i, l)));
            }
            let mut pairs = vec![];
            for d in new {
                let Some(l) = look.content(&d.path, MAX_TEXT).ok().flatten().and_then(|d| lines_of(&d)) else { continue };
                pairs.extend(olds.iter().map(|(i, old)| (similar_part(old, &l), *i, d.path.clone())).filter(|p| p.0 >= 50));
            }
            pairs.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| (a.1, &a.2).cmp(&(b.1, &b.2))));
            for (_, i, path) in pairs {
                if !from.contains_key(&path)
                    && let Some(g) = gone[i].take()
                {
                    from.insert(path, g);
                }
            }
        }
        rest.extend(gone.into_iter().flatten());
        rest.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(rest.into_iter().map(|d| Change { from: from.remove(&d.path), d }).collect())
    }
}
struct Lines {
    size: usize,
    /// How many letters are in lines like this one.
    sizes: HashMap<u64, usize>,
}
fn lines_of(data: &[u8]) -> Option<Lines> {
    text(data)?;
    let mut sizes = HashMap::new();
    for l in data.split_inclusive(|b| *b == b'\n') {
        let mut h = DefaultHasher::new();
        l.hash(&mut h);
        *sizes.entry(h.finish()).or_default() += l.len();
    }
    Some(Lines { size: data.len(), sizes }).filter(|l| l.size > 0)
}
/// In percent of the longer one.
fn similar_part(a: &Lines, b: &Lines) -> usize {
    let (small, large) = (a.size.min(b.size), a.size.max(b.size));
    if small * 2 < large {
        return 0;
    }
    let common: usize = a.sizes.iter().filter_map(|(l, n)| b.sizes.get(l).map(|m| *n.min(m))).sum();
    common * 100 / large
}

/// The branch, and how many commits are only here and only there.
fn position(repo: &Repo) -> (Option<String>, Option<u32>, Option<u32>) {
    let git = &repo.git;
    let Ok(Some(name)) = git.head_name() else { return (None, None, None) };
    let branch = Some(show(name.shorten()));
    let count = || {
        let other = git.branch_remote_tracking_ref_name(name.as_ref(), Direction::Fetch)?.ok()?;
        let there = git.try_find_reference(other.as_ref()).ok()??.into_fully_peeled_id().ok()?;
        let n = git.ahead_behind_counts(repo.head_id().ok()??, there.detach()).ok()?;
        Some((n.ahead as u32, n.behind as u32))
    };
    match count() {
        Some((a, b)) => (branch, Some(a), Some(b)),
        None => (branch, None, None),
    }
}

/// Where to push: remote, own branch, branch there, and whether it is to be remembered.
fn target(repo: &Repo) -> Result<(String, String, String, bool)> {
    let git = &repo.git;
    let full = git.head_name().map_err(git_failed)?.ok_or_else(|| git_failed("No branch is checked out, so there is nothing to push."))?;
    let (from, short) = (full.to_string(), full.shorten().to_string());
    if repo.head_id()?.is_none() {
        return Err(git_failed("There is no commit yet."));
    }
    let settings = git.config_snapshot();
    let get = |key: String| settings.string(&key).map(|v| v.to_string()).filter(|v| !v.is_empty() && v != ".");
    let names: Vec<String> = git.remote_names().iter().map(|n| n.to_string()).collect();
    let follows = get(format!("branch.{short}.remote")).zip(get(format!("branch.{short}.merge")));
    let set = get(format!("branch.{short}.pushRemote")).or_else(|| get("remote.pushDefault".into())).or_else(|| follows.as_ref().map(|f| f.0.clone()));
    let remote = match set {
        Some(r) => r,
        None if names.iter().any(|n| n == "origin") => "origin".into(),
        None if names.len() == 1 => names[0].clone(),
        None if names.is_empty() => return Err(git_failed("This repository has no other side (remote) to push to.")),
        None => return Err(git_failed("There are several remotes. Choose one with `git push --set-upstream` first.")),
    };
    match follows.filter(|f| f.0 == remote) {
        None => Ok((remote, from.clone(), from, true)),
        Some((_, there)) if there == from => Ok((remote, from, there, false)),
        Some((_, there)) if get("push.default".into()).is_some_and(|d| d == "upstream" || d == "tracking") => Ok((remote, from, there, false)),
        // As git does. Otherwise a new branch that started at `origin/main` would go to `main`.
        Some((_, there)) => Err(git_failed(format!(
            "The branch {short} follows {there} at {remote}, which has another name. Use `git push --set-upstream {remote} {short}` once, if it should get its own."
        ))),
    }
}
