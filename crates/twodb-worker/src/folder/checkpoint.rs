//! The state of a folder, saved as a hidden commit. HEAD, index, branches and history stay as they are.
//!
//! The files are saved byte for byte as they are on the disk, without the changes that git makes to ends of lines or with filters.
//! So going back gives exactly the same files.
use super::{
    Folders, Inner, Result, changes::count, git_failed, now, random,
    place::{Steps, gone},
    repo::{Converting, Look, MAX_HASH, Name, OnDisk, Repo, Seen, Side, tracked},
    show, wrong,
};
use gix::{
    ObjectId,
    actor::Signature,
    bstr::ByteSlice,
    index::entry::{Stage, Stat},
    objs::tree::EntryKind,
    refs::{Target, transaction},
};
use rustix::{
    fd::OwnedFd,
    fs::{AtFlags, Mode, OFlags, fchmod, openat, renameat, symlinkat, unlinkat},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    ffi::OsStr,
    fs::File,
    io::{self, Write},
    os::unix::ffi::OsStrExt,
};
use worker_api::{
    AddCheckpoint, ChangeState, ChangedFile, CheckpointInfo, CheckpointPreview, ListCheckpoints, PreviewCheckpoint, RestoreCheckpoint, WorkerError,
};

const REFS: &str = "refs/decode/checkpoints/";
const KEPT: i64 = 30 * 24 * 3600 * 1000;
/// Larger files are left out, unless they are as in git.
const MAX_FILE: u64 = 10_000_000;
/// What is not in git already. With more, there is no checkpoint.
const MAX_NEW: usize = 20_000;
const MAX_SIZE: u64 = 500_000_000;
const SHOWN: usize = 100;

/// Written below the message of the commit.
#[derive(Serialize, Deserialize)]
struct About {
    folder: String,
    session: Option<String>,
    #[serde(default)]
    left_out: Vec<String>,
    /// Not all folders could be read, so it is not known what was there.
    #[serde(default)]
    incomplete: bool,
}
struct Checkpoint {
    id: String,
    at: i64,
    message: String,
    tree: ObjectId,
    about: About,
}
impl Checkpoint {
    fn info(&self) -> CheckpointInfo {
        let left_out = self.about.left_out.iter().take(SHOWN).cloned().collect();
        CheckpointInfo { id: self.id.clone(), at: self.at, about: self.message.clone(), session: self.about.session.clone(), left_out }
    }
}
/// The files of a folder as they are now.
struct State {
    files: BTreeMap<Name, (Side, Stat)>,
    left_out: Vec<Name>,
    incomplete: bool,
}

impl Folders {
    pub async fn checkpoints(&self, ask: ListCheckpoints) -> Result<Vec<CheckpointInfo>> {
        self.blocking(move |me| {
            let folder = me.folder(&ask.folder)?;
            let repo = me.repo(&folder)?;
            let mut ids = ids(&repo)?;
            ids.sort_by(|a, b| b.cmp(a));
            let own = |c: &Checkpoint| c.about.folder == show(folder.as_os_str().as_bytes());
            Ok(ids.iter().filter_map(|id| load(&repo, id).ok()).filter(own).map(|c| c.info()).collect())
        })
        .await
    }

    pub async fn add_checkpoint(&self, ask: AddCheckpoint, session: Option<String>) -> Result<CheckpointInfo> {
        let folder = ask.folder.clone();
        let top = self.blocking(move |me| Ok(me.repo(&me.folder(&folder)?)?.top)).await?;
        let _turn = self.turn(&top).await;
        self.blocking(move |me| Ok(me.save(&ask.folder, &ask.about, session)?.0.info())).await
    }

    /// `sessions` is empty: only the caller knows who worked there since the time that comes with it.
    pub async fn preview_checkpoint(&self, ask: PreviewCheckpoint) -> Result<(CheckpointPreview, i64)> {
        self.blocking(move |me| {
            let repo = me.repo(&me.folder(&ask.folder)?)?;
            let saved = me.own(&repo, &ask.folder, &ask.id)?;
            let state = state(&repo, false)?;
            let mut look = Look::new(&repo)?;
            let mut files = vec![];
            for (path, side) in plan(&repo, &saved, &state)?.0 {
                let is = state.files.get(&path);
                let what = match (is, side) {
                    (None, _) => ChangeState::New,
                    (_, None) => ChangeState::Deleted,
                    _ => ChangeState::Changed,
                };
                let old = if is.is_some() { look.raw(&path, MAX_FILE).ok().flatten() } else { Some(vec![]) };
                let new = side.map_or(Ok(Some(vec![])), |s| repo.blob(s, MAX_FILE))?;
                let lines = old.zip(new).and_then(|(a, b)| count(&a, &b));
                files.push(ChangedFile { path: show(repo.short(&path)), from: None, state: what, added: lines.map(|l| l.0), removed: lines.map(|l| l.1) });
            }
            Ok((CheckpointPreview { files, sessions: vec![] }, saved.at))
        })
        .await
    }

    /// `working`: the sessions that work in this folder now. It is asked at the start, and again just before files are changed.
    pub async fn restore_checkpoint(&self, ask: RestoreCheckpoint, working: impl Fn() -> Vec<String> + Send + Sync) -> Result<CheckpointInfo> {
        let free = || match working() {
            busy if busy.is_empty() => Ok(()),
            sessions => Err(WorkerError::FolderBusy { sessions }),
        };
        free()?;
        let folder = ask.folder.clone();
        let top = self.blocking(move |me| Ok(me.repo(&me.folder(&folder)?)?.top)).await?;
        let _turn = self.turn(&top).await;
        let (before, state, todo) = self
            .blocking(move |me| {
                let repo = me.repo(&me.folder(&ask.folder)?)?;
                let saved = me.own(&repo, &ask.folder, &ask.id)?;
                let (before, state) = me.save(&ask.folder, &format!("Before going back to: {}", saved.message), None)?;
                let todo = plan(&repo, &saved, &state)?;
                Ok((before, state, (ask.folder, todo)))
            })
            .await?;
        free()?;
        let info = before.info();
        self.blocking(move |me| {
            let (folder, (files, mut left)) = todo;
            let repo = me.repo(&me.folder(&folder)?)?;
            left.extend(put_back(&repo, &state, files)?);
            if left.is_empty() {
                return Ok(());
            }
            let names: Vec<_> = left.iter().take(20).map(|(p, why)| format!("{} ({why})", show(repo.short(p)))).collect();
            let more = if left.len() > names.len() { format!(" and {} more", left.len() - names.len()) } else { String::new() };
            Err(wrong(format!("Went back, but these files were left as they are: {}{more}. The state before was saved.", names.join(", "))))
        })
        .await?;
        self.changed_over(&top);
        Ok(info)
    }
}

impl Inner {
    fn save(&self, folder: &str, message: &str, session: Option<String>) -> Result<(Checkpoint, State)> {
        let folder = self.folder(folder)?;
        let repo = self.repo(&folder)?;
        let _ = clean(&repo).inspect_err(|e| tracing::warn!("Old checkpoints cannot be removed: {e}"));
        let state = state(&repo, true)?;
        let mut tree = repo.git.edit_tree(repo.git.empty_tree().id).map_err(git_failed)?;
        for (path, ((kind, id), _)) in &state.files {
            tree.upsert(path.as_bstr(), *kind, *id).map_err(git_failed)?;
        }
        // Rules above the folder, to know later what was ignored.
        let mut look = Look::new(&repo)?;
        for (i, _) in repo.prefix.iter().enumerate().filter(|(_, b)| **b == b'/') {
            let up = repo.prefix[..i].rfind_byte(b'/').map_or(0, |i| i + 1);
            let path = [&repo.prefix[..up], b".gitignore"].concat();
            if let Ok(Some(rules)) = look.raw(&path, MAX_FILE) {
                let id = repo.git.write_blob(rules).map_err(git_failed)?;
                tree.upsert(path.as_bstr(), EntryKind::Blob, id).map_err(git_failed)?;
            }
        }
        let tree = tree.write().map_err(git_failed)?.detach();
        let left_out = state.left_out.iter().map(|p| show(repo.short(p))).collect();
        let about = About { folder: show(folder.as_os_str().as_bytes()), session, left_out, incomplete: state.incomplete };
        // One line, so that what follows can be found again.
        let message: String = message.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(500).collect();
        let at = now();
        let id = format!("{at:013}-{}", &random()[..12]);
        let who = Signature { name: "Decode".into(), email: "decode@localhost".into(), time: gix::date::Time::new(at / 1000, 0) };
        let commit = gix::objs::Commit {
            message: format!("{message}\n\n{}\n", serde_json::to_string(&about).map_err(git_failed)?).into(),
            tree,
            author: who.clone(),
            committer: who.clone(),
            encoding: None,
            parents: Default::default(),
            extra_headers: vec![],
        };
        let commit = repo.git.write_object(commit).map_err(git_failed)?.detach();
        let new = transaction::Change::Update { log: Default::default(), expected: transaction::PreviousValue::MustNotExist, new: Target::Object(commit) };
        edit(&repo, &id, new, &who)?;
        Ok((Checkpoint { id, at, message, tree, about }, state))
    }
    /// One of this folder. Of another folder of the same repository it would not fit.
    fn own(&self, repo: &Repo, folder: &str, id: &str) -> Result<Checkpoint> {
        let folder = self.folder(folder)?;
        let c = load(repo, id)?;
        if c.about.folder == show(folder.as_os_str().as_bytes()) { Ok(c) } else { Err(missing()) }
    }
}

fn missing() -> WorkerError {
    WorkerError::Missing { what: "The checkpoint".into() }
}
fn edit(repo: &Repo, id: &str, change: transaction::Change, who: &Signature) -> Result<()> {
    let name = format!("{REFS}{id}").try_into().map_err(git_failed)?;
    let mut time = Default::default();
    repo.git.edit_references_as([transaction::RefEdit { change, name, deref: false }], Some(who.to_ref(&mut time))).map(drop).map_err(git_failed)
}
fn time_of(id: &str) -> Option<i64> {
    let (at, rest) = id.split_once('-')?;
    let ok = at.len() == 13 && at.bytes().all(|b| b.is_ascii_digit()) && !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_hexdigit());
    ok.then(|| at.parse().ok()).flatten()
}
fn ids(repo: &Repo) -> Result<Vec<String>> {
    let all = repo.git.references().map_err(git_failed)?;
    let all = all.prefixed(REFS).map_err(git_failed)?;
    let id = |r: gix::Reference| r.name().as_bstr().strip_prefix(REFS.as_bytes()).and_then(|n| n.to_str().ok()).map(str::to_owned);
    Ok(all.flatten().filter_map(id).filter(|id| time_of(id).is_some()).collect())
}
fn load(repo: &Repo, id: &str) -> Result<Checkpoint> {
    let at = time_of(id).ok_or_else(missing)?;
    let found = repo.git.try_find_reference(&format!("{REFS}{id}")).map_err(git_failed)?.ok_or_else(missing)?;
    let commit = repo.git.find_commit(found.try_id().ok_or_else(missing)?).map_err(git_failed)?;
    let commit = commit.decode().map_err(git_failed)?;
    let (message, about) = commit.message.to_str().ok().and_then(|m| m.split_once("\n\n")).ok_or_else(missing)?;
    let about = serde_json::from_str(about).map_err(git_failed)?;
    Ok(Checkpoint { id: id.into(), at, message: message.into(), tree: commit.tree(), about })
}
fn clean(repo: &Repo) -> Result<()> {
    let who = Signature { name: "Decode".into(), email: "decode@localhost".into(), time: gix::date::Time::new(now() / 1000, 0) };
    for id in ids(repo)?.iter().filter(|id| time_of(id).is_some_and(|at| at < now() - KEPT)) {
        edit(repo, id, transaction::Change::Delete { expected: transaction::PreviousValue::Any, log: transaction::RefLog::AndReference }, &who)?;
    }
    Ok(())
}

/// Reads all files that git knows or would take. `save`: their content goes into the repository.
fn state(repo: &Repo, save: bool) -> Result<State> {
    let mut look = Look::new(repo)?;
    let index = look.index.clone();
    let mut state = State { files: BTreeMap::new(), left_out: vec![], incomplete: false };
    let mut paths: Vec<(Name, Option<&gix::index::Entry>)> = vec![];
    for (path, e) in tracked(&index, &repo.prefix) {
        if paths.last().is_none_or(|(p, _)| p != path) {
            paths.push((path.into(), Some(e).filter(|e| e.stage() == Stage::Unconflicted)));
        }
    }
    let known: HashSet<Name> = paths.iter().map(|p| p.0.clone()).collect();
    state.incomplete = !repo.untracked(&index, false, |p, kind| if kind == Seen::File && !known.contains(&p) { paths.push((p, None)) })?;
    let (mut new, mut size) = (0, 0);
    for (path, entry) in paths {
        let Ok(now) = look.on_disk(&path) else {
            state.left_out.push(path);
            continue;
        };
        // Repositories in it are not a part of this one.
        let Some(OnDisk { kind, size: len, stat }) = now.filter(|n| n.kind != EntryKind::Tree) else { continue };
        let same = entry.filter(|e| look.unchanged(e, &OnDisk { kind, size: len, stat }));
        // Other ends of lines have another length, so with the same one it is the same content.
        let mut as_in_git = |e: &gix::index::Entry| match look.converting(&path) {
            Converting::Nothing => true,
            Converting::Lines => repo.git.find_header(e.id).is_ok_and(|h| h.size() == len),
            _ => false,
        };
        if let Some(e) = same.filter(|e| as_in_git(e)) {
            state.files.insert(path, ((kind, e.id), stat));
            continue;
        }
        // The time does not tell, but a large file may still be as it is in git.
        if let Some(e) = entry.filter(|e| len > MAX_FILE && len <= MAX_HASH && e.stat.size as u64 == len)
            && let Ok(Some(data)) = look.raw(&path, MAX_HASH)
            && gix::objs::compute_hash(repo.git.object_hash(), gix::objs::Kind::Blob, &data).is_ok_and(|id| id == e.id)
        {
            state.files.insert(path, ((kind, e.id), stat));
            continue;
        }
        let data = if len > MAX_FILE { Ok(None) } else { look.raw(&path, MAX_FILE) };
        let Ok(Some(data)) = data else {
            state.left_out.push(path);
            continue;
        };
        (new, size) = (new + 1, size + data.len() as u64);
        if new > MAX_NEW || size > MAX_SIZE {
            return Err(wrong(format!(
                "There are more than {MAX_NEW} files or {} MB that are not in git, which is too much for a checkpoint. Add folders with generated files to .gitignore.",
                MAX_SIZE / 1_000_000
            )));
        }
        let id = match save {
            true => repo.git.write_blob(&data).map(|i| i.detach()),
            false => gix::objs::compute_hash(repo.git.object_hash(), gix::objs::Kind::Blob, &data),
        };
        state.files.insert(path, ((kind, id.map_err(git_failed)?), stat));
    }
    Ok(state)
}

type Todo = Vec<(Name, Option<Side>)>;
type Left = Vec<(Name, String)>;

/// What has to change to go back: a file as it was, or `None` if it has to go. And what is left alone although it differs.
fn plan(repo: &Repo, saved: &Checkpoint, state: &State) -> Result<(Todo, Left)> {
    let mut then = BTreeMap::new();
    repo.files(saved.tree, vec![], &mut then)?;
    let mut look = Look::new(repo)?;
    let (mut todo, mut left): (Todo, Left) = Default::default();
    for (path, side) in &then {
        if !path.starts_with(&repo.prefix) || side.0 == EntryKind::Commit || state.files.get(path).is_some_and(|f| f.0 == *side) {
            continue;
        }
        // What is there, but was not saved just now, would be lost.
        let there = look.on_disk(path).map_or(true, |d| d.is_some_and(|d| d.kind != EntryKind::Tree));
        if there && !state.files.contains_key(path) {
            let data = look.raw(path, MAX_FILE).ok().flatten();
            if data.is_some_and(|d| gix::objs::compute_hash(repo.git.object_hash(), gix::objs::Kind::Blob, &d).is_ok_and(|id| id == side.1)) {
                continue;
            }
            left.push((path.clone(), "it is ignored by git, or too large to be saved".into()));
        } else {
            todo.push((path.clone(), Some(*side)));
        }
    }
    // Files that were ignored then may have been there already.
    let index = repo.git.index_from_tree(&saved.tree).map_err(git_failed)?;
    let from = gix::worktree::stack::state::ignore::Source::IdMapping;
    let mut rules = repo.git.excludes(&index, None, from).map_err(git_failed)?;
    let kept: HashSet<&String> = saved.about.left_out.iter().collect();
    for path in state.files.keys().filter(|p| !then.contains_key(*p)) {
        let ignored = rules.at_entry(path.as_bstr(), Some(gix::index::entry::Mode::FILE)).map_err(git_failed)?.is_excluded();
        if !ignored && !saved.about.incomplete && !kept.contains(&show(repo.short(path))) {
            todo.push((path.clone(), None));
        }
    }
    todo.sort();
    Ok((todo, left))
}

/// Changes the files, first those that go. Gives back what it left alone.
fn put_back(repo: &Repo, state: &State, todo: Todo) -> Result<Left> {
    let mut look = Look::new(repo)?;
    let mut left: Left = vec![];
    // Somebody could have changed it since it was saved.
    let mut as_saved = |path: &Name| match (look.on_disk(path), state.files.get(path)) {
        (Ok(None), None) => true,
        (Ok(Some(d)), None) => d.kind == EntryKind::Tree,
        (Ok(Some(d)), Some((_, stat))) => d.stat == *stat,
        _ => false,
    };
    let mut steps = Steps::new(&repo.top).map_err(git_failed)?;
    let changed = || "it was changed just now".to_owned();
    let mut emptied: HashSet<Name> = HashSet::new();
    for (path, _) in todo.iter().filter(|t| t.1.is_none()) {
        if !as_saved(path) {
            left.push((path.clone(), changed()));
            continue;
        }
        match steps.at(path, false).and_then(|(dir, name)| Ok(unlinkat(dir, name, AtFlags::empty())?)) {
            Err(e) if !gone(&e) => left.push((path.clone(), e.to_string())),
            _ => {
                let mut at = &path[..];
                while let Some(i) = at.rfind_byte(b'/').filter(|i| *i >= repo.prefix.len()) {
                    at = &at[..i];
                    emptied.insert(at.into());
                }
            }
        }
    }
    // Folders in which nothing is left, the deepest first. The system refuses if there is something.
    let mut emptied: Vec<_> = emptied.into_iter().collect();
    emptied.sort_by_key(|p| std::cmp::Reverse(p.len()));
    for path in emptied {
        steps.forget();
        let _ = steps.at(&path, false).and_then(|(dir, name)| Ok(unlinkat(dir, name, AtFlags::REMOVEDIR)?));
    }
    steps.forget();
    for (path, side) in todo.into_iter().filter_map(|(p, s)| Some((p, s?))) {
        if !as_saved(&path) {
            left.push((path, changed()));
            continue;
        }
        let data = repo.blob(side, u64::MAX)?.unwrap_or_default();
        let old = state.files.contains_key(&path);
        if let Err(e) = steps.at(&path, true).and_then(|(dir, name)| write(dir, name, side.0, &data, old)) {
            left.push((path, e.to_string()));
        }
    }
    Ok(left)
}
/// At once, so that nobody sees half a file.
fn write(dir: &OwnedFd, name: &OsStr, kind: EntryKind, data: &[u8], old: bool) -> io::Result<()> {
    let temp = format!(".decode-{}.tmp", &random()[..12]);
    let make = || -> io::Result<()> {
        if kind == EntryKind::Link {
            symlinkat(OsStr::from_bytes(data), dir, &temp)?;
        } else {
            let run = if kind == EntryKind::BlobExecutable { 0o111 } else { 0 };
            let flags = OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::CLOEXEC;
            let mut f: File = openat(dir, &temp, flags, Mode::from_raw_mode(0o666 | run))?.into();
            f.write_all(data)?;
            // Who may read it stays as it is.
            if let (true, Ok(was)) = (old, rustix::fs::statat(dir, name, AtFlags::SYMLINK_NOFOLLOW))
                && rustix::fs::FileType::from_raw_mode(was.st_mode).is_file()
            {
                let was = was.st_mode as u32 & 0o777;
                fchmod(&f, Mode::from_raw_mode((if run > 0 { was | (was & 0o444) >> 2 } else { was & !0o111 }) as _))?;
            }
        }
        Ok(renameat(dir, &temp, dir, name)?)
    };
    make().inspect_err(|_| _ = unlinkat(dir, &temp, AtFlags::empty()))
}
