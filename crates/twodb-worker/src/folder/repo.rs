//! Reads a repository with a library. This never starts a program, whatever the settings of the folder say: the names of filters
//! are only looked at, and there is no `fsmonitor`, `textconv` or `diff.external` here.
use super::{
    Inner, Result, git_failed,
    place::{Steps, gone, open_in, read},
    program::Run,
};
use gix::{
    ObjectId,
    bstr::{BStr, BString, ByteSlice},
    filter::plumbing as filter,
    index::entry::{Flags, Mode as IndexMode, Stage, Stat},
    objs::tree::EntryKind,
};
use rustix::fs::{AtFlags, FileType, readlinkat, statat};
use std::{
    collections::{BTreeMap, HashSet},
    ffi::OsStr,
    fs::File,
    io,
    os::unix::ffi::OsStrExt,
    path::{Path, PathBuf},
    sync::{Arc, atomic::AtomicBool},
};
use worker_api::WorkerError;

/// Larger files are not compared if their time changed, but called changed.
pub const MAX_HASH: u64 = 200_000_000;

pub type Name = Vec<u8>;
/// What a file is, and its content.
pub type Side = (EntryKind, ObjectId);

/// The repository that a folder belongs to. All names are from its top.
pub struct Repo {
    pub git: gix::Repository,
    pub top: PathBuf,
    /// The way from the top to the folder: empty, or with a `/` at the end.
    pub prefix: Name,
    /// Nothing outside of it may be looked at.
    limit: Option<PathBuf>,
    /// The program `git` may be asked.
    programs: bool,
}
/// A file that is not as in the last commit.
pub struct Differs {
    pub path: Name,
    pub before: Option<Side>,
    /// The id is not known if it would need a program, or is too large.
    pub after: Option<(EntryKind, Option<ObjectId>)>,
    pub conflict: bool,
    /// Git has it in its index.
    pub tracked: bool,
}

impl Inner {
    pub fn repo(&self, folder: &Path) -> Result<Repo> {
        let mut up = gix::discover::upwards::Options { dot_git_only: true, ..Default::default() };
        if let Some(above) = self.s.root.as_deref().and_then(Path::parent) {
            up.ceiling_dirs = vec![above.to_owned()];
        }
        // On the hub, only the settings of the repository itself.
        let limit = self.s.root.is_some();
        let options = |o: gix::open::Options, _| if limit { o.permissions(gix::open::Permissions::isolated()) } else { o };
        let git = gix::ThreadSafeRepository::discover_opts(folder, up, options).map_err(|e| {
            let any = folder.ancestors().any(|p| p.join(".git").symlink_metadata().is_ok());
            if any { git_failed(format!("The repository cannot be opened: {e}")) } else { WorkerError::NoRepository }
        })?;
        let git = git.to_thread_local();
        let top = git.workdir().and_then(|w| w.canonicalize().ok()).ok_or(WorkerError::NoRepository)?;
        let rest = folder.strip_prefix(&top).map_err(|_| WorkerError::NoRepository)?;
        if limit {
            let own = |p: &Path| p.canonicalize().is_ok_and(|p| self.allowed("", &p).is_ok());
            if !own(git.git_dir()) || !own(git.common_dir()) || !own(&top) || git.common_dir().join("objects/info/alternates").exists() {
                return Err(git_failed("This repository is connected with a place outside of the folders that can be used here."));
            }
        }
        let mut prefix = rest.as_os_str().as_bytes().to_vec();
        if !prefix.is_empty() {
            prefix.push(b'/');
        }
        Ok(Repo { git, top, prefix, limit: self.s.root.clone(), programs: self.s.commands })
    }
}

impl Repo {
    /// All files of the last commit that are in the folder.
    pub fn head(&self) -> Result<BTreeMap<Name, Side>> {
        let mut all = BTreeMap::new();
        let Some(id) = self.head_id()? else { return Ok(all) };
        let mut tree = self.git.find_commit(id).and_then(|c| c.tree_id().map(|t| t.detach())).map_err(git_failed)?;
        for part in self.prefix.split(|b| *b == b'/').filter(|p| !p.is_empty()) {
            let t = self.git.find_tree(tree).map_err(git_failed)?;
            match t.iter().flatten().find(|e| e.filename() == part).filter(|e| e.mode().is_tree()).map(|e| e.oid().to_owned()) {
                Some(id) => tree = id,
                None => return Ok(all),
            }
        }
        self.files(tree, self.prefix.clone(), &mut all)?;
        Ok(all)
    }
    pub fn head_id(&self) -> Result<Option<ObjectId>> {
        Ok(self.git.head().map_err(git_failed)?.id().map(|i| i.detach()))
    }
    /// All files of a tree. Names that would lead somewhere else are refused.
    pub fn files(&self, tree: ObjectId, start: Name, to: &mut BTreeMap<Name, Side>) -> Result<()> {
        let mut todo = vec![(start, tree)];
        while let Some((at, id)) = todo.pop() {
            let tree = self.git.find_tree(id).map_err(git_failed)?;
            for e in tree.decode().map_err(git_failed)?.entries {
                let name: &[u8] = e.filename;
                if name.is_empty() || name == b"." || name == b".." || name.eq_ignore_ascii_case(b".git") || name.contains(&b'/') {
                    return Err(git_failed(format!("There is a forbidden name in the repository: {}", super::show(name))));
                }
                let mut path = [&at[..], name].concat();
                match e.mode.kind() {
                    EntryKind::Tree => {
                        path.push(b'/');
                        todo.push((path, e.oid.to_owned()));
                    }
                    kind => drop(to.insert(path, (kind, e.oid.to_owned()))),
                }
            }
        }
        Ok(())
    }
    /// The content, or `None` if it is longer.
    pub fn blob(&self, side: Side, most: u64) -> Result<Option<Vec<u8>>> {
        if side.0 == EntryKind::Commit {
            return Ok(Some(format!("Subproject commit {}\n", side.1).into_bytes()));
        }
        if self.git.find_header(side.1).map_err(git_failed)?.size() > most {
            return Ok(None);
        }
        Ok(Some(self.git.find_blob(side.1).map_err(git_failed)?.take_data()))
    }

    /// Everything in the folder that is not as in the last commit, by name.
    pub fn differs(&self, me: &Inner) -> Result<Vec<Differs>> {
        let head = self.head()?;
        let mut look = Look::new(self)?;
        let mut found: BTreeMap<Name, Differs> = BTreeMap::new();
        let mut add = |path: Name, after: Option<(EntryKind, Option<ObjectId>)>, conflict, tracked| {
            let before = head.get(&path).copied();
            if conflict || !same(before, after) {
                found.insert(path.clone(), Differs { path, before, after, conflict, tracked });
            }
        };
        let index = look.index.clone();
        let mut known: HashSet<&[u8]> = HashSet::new();
        for (path, entry) in tracked(&index, &self.prefix) {
            // A file with a conflict is there up to three times.
            if known.insert(path) {
                let conflict = entry.stage() != Stage::Unconflicted;
                let after = look.after(path, Some(entry).filter(|_| !conflict), head.get(path).copied())?;
                add(path.to_vec(), after, conflict, true);
            }
        }
        for path in head.keys().filter(|p| !known.contains(&p[..])) {
            add(path.clone(), None, false, false);
        }
        let mut new = vec![];
        self.untracked(&index, false, |path, kind| if kind == Seen::File { new.push(path) })?;
        for path in new {
            let after = look.after(&path, None, head.get(&path).copied())?;
            // Taken out of the index, but it is as before.
            if after.is_some() && same(head.get(&path).copied(), after) {
                found.remove(&path);
            } else if after.is_some() {
                let before = head.get(&path).copied();
                found.insert(path.clone(), Differs { path, before, after, conflict: false, tracked: false });
            }
        }
        self.ask_git(me, &look, &mut found)?;
        Ok(found.into_values().collect())
    }
    /// Files with a filter, such as large files of LFS, can only be compared by git itself.
    fn ask_git(&self, me: &Inner, look: &Look, found: &mut BTreeMap<Name, Differs>) -> Result<()> {
        if !me.s.commands || look.filtered.is_empty() {
            return Ok(());
        }
        let names: Vec<_> = look.filtered.iter().filter(|p| found.contains_key(*p)).collect();
        let mut run = Run::new(&self.top, ["hash-object", "--stdin-paths"]);
        for n in &names {
            // Quoted, as a name may contain a line break.
            run.input.push(b'"');
            n.iter().for_each(|b| run.input.extend_from_slice(format!("\\{b:03o}").as_bytes()));
            run.input.extend_from_slice(b"\"\n");
        }
        let out = tokio::runtime::Handle::current().block_on(me.git(run))?;
        for (name, id) in names.iter().zip(out.out.lines()) {
            let Ok(id) = ObjectId::from_hex(id) else { continue };
            if let Some(d) = found.get_mut(*name) {
                d.after = d.after.map(|(k, _)| (k, Some(id)));
                if same(d.before, d.after) && !d.conflict {
                    found.remove(*name);
                }
            }
        }
        Ok(())
    }

    /// Files that git does not know, and with `ignored` also what it ignores, folders as one. Tells whether all could be read.
    pub fn untracked(&self, index: &gix::worktree::Index, ignored: bool, mut each: impl FnMut(Name, Seen)) -> Result<bool> {
        use gix::dir::{entry, walk::EmissionMode};
        let options = self.git.dirwalk_options().map_err(git_failed)?.emit_untracked(EmissionMode::Matching);
        let options = options.emit_ignored(ignored.then_some(EmissionMode::CollapseDirectory));
        let only = self.prefix.strip_suffix(b"/").map(|p| BString::from([b":(top,literal)", p].concat()));
        let stop = Arc::new(AtomicBool::new(false));
        let mut walk = self.git.dirwalk_iter(index.clone(), only, stop.into(), options).map_err(git_failed)?;
        for item in &mut walk {
            let e = item.map_err(git_failed)?.entry;
            let mut path: Name = e.rela_path.into();
            if !path.starts_with(&self.prefix) {
                continue;
            }
            match (e.status, e.disk_kind) {
                (entry::Status::Untracked, Some(entry::Kind::File | entry::Kind::Symlink)) => each(path, Seen::File),
                (entry::Status::Ignored(_), kind) => {
                    if matches!(kind, Some(entry::Kind::Directory | entry::Kind::Repository)) && !path.ends_with(b"/") {
                        path.push(b'/');
                    }
                    each(path, Seen::Ignored);
                }
                _ => {}
            }
        }
        Ok(walk.into_outcome().is_none_or(|o| o.dirwalk.read_dir_errors == 0))
    }

    /// Without the way to the folder.
    pub fn short<'a>(&self, path: &'a [u8]) -> &'a [u8] {
        path.strip_prefix(&self.prefix[..]).unwrap_or(path)
    }
}
#[derive(Clone, Copy, PartialEq)]
pub enum Seen {
    File,
    /// A folder ends with `/`.
    Ignored,
}
fn same(before: Option<Side>, after: Option<(EntryKind, Option<ObjectId>)>) -> bool {
    match (before, after) {
        (None, None) => true,
        (Some((a, x)), Some((b, y))) => a == b && Some(x) == y,
        _ => false,
    }
}

/// What a file on the disk is.
pub struct OnDisk {
    pub kind: EntryKind,
    pub size: u64,
    pub stat: Stat,
}

/// Looks at files of the folder.
pub struct Look<'r> {
    repo: &'r Repo,
    pub index: gix::worktree::Index,
    pub steps: Steps,
    attributes: gix::AttributeStack<'r>,
    pipeline: filter::Pipeline,
    converts: bool,
    executable: bool,
    /// Those where only git knows their content.
    filtered: Vec<Name>,
}
impl<'r> Look<'r> {
    pub fn new(repo: &'r Repo) -> Result<Self> {
        let git = &repo.git;
        let index = git.index_or_empty().map_err(git_failed)?;
        let from = gix::worktree::stack::state::attributes::Source::WorktreeThenIdMapping;
        let attributes = git.attributes_only(&index, from).map_err(git_failed)?;
        let mut options = gix::filter::Pipeline::options(git).map_err(git_failed)?;
        // This is what would start programs.
        options.drivers.clear();
        options.crlf_roundtrip_check = filter::pipeline::CrlfRoundTripCheck::Skip;
        let pipeline = filter::Pipeline::new(Default::default(), git.object_hash(), options);
        let settings = git.config_snapshot();
        let converts = settings.string("core.autocrlf").is_some_and(|v| !matches!(&v.to_ascii_lowercase()[..], b"false" | b"no" | b"off" | b"0" | b""));
        let executable = settings.boolean("core.fileMode").unwrap_or(true);
        let steps = Steps::new(&repo.top).map_err(git_failed)?;
        Ok(Look { repo, index, steps, attributes, pipeline, converts, executable, filtered: vec![] })
    }
    /// `None`: there is nothing, or something that git cannot save.
    pub fn on_disk(&mut self, path: &[u8]) -> io::Result<Option<OnDisk>> {
        let stat = match self.steps.at(path, false).and_then(|(dir, name)| Ok(statat(dir, name, AtFlags::SYMLINK_NOFOLLOW)?)) {
            Ok(s) => s,
            Err(e) if gone(&e) => return Ok(None),
            Err(e) => return Err(e),
        };
        let kind = match FileType::from_raw_mode(stat.st_mode) {
            FileType::RegularFile if stat.st_mode & 0o100 != 0 => EntryKind::BlobExecutable,
            FileType::RegularFile => EntryKind::Blob,
            FileType::Symlink => EntryKind::Link,
            FileType::Directory => EntryKind::Tree,
            _ => return Ok(None),
        };
        let time = |s: i64, n: i64| gix::index::entry::stat::Time { secs: s as u32, nsecs: n as u32 };
        let times = (time(stat.st_mtime as _, stat.st_mtime_nsec as _), time(stat.st_ctime as _, stat.st_ctime_nsec as _));
        let (dev, ino, uid, gid, size) = (stat.st_dev as u32, stat.st_ino as u32, stat.st_uid, stat.st_gid, stat.st_size as u32);
        let of_index = Stat { mtime: times.0, ctime: times.1, dev, ino, uid, gid, size };
        Ok(Some(OnDisk { kind, size: stat.st_size as u64, stat: of_index }))
    }
    /// Whether it is surely as the index says, so that it need not be read.
    pub fn unchanged(&self, entry: &gix::index::Entry, now: &OnDisk) -> bool {
        let options = gix::index::entry::stat::Options::default();
        let new = entry.flags.contains(Flags::INTENT_TO_ADD);
        !new && entry.stat.matches(&now.stat, options) && !entry.stat.is_racy(self.index.timestamp(), options)
    }

    fn after(&mut self, path: &[u8], entry: Option<&gix::index::Entry>, head: Option<Side>) -> Result<Option<(EntryKind, Option<ObjectId>)>> {
        let failed = |e: io::Error| git_failed(format!("{}: {e}", super::show(path)));
        let indexed = entry.map(|e| (kind_of(e.mode), Some(e.id)));
        let now = match self.on_disk(path).map_err(failed)? {
            Some(n) => n,
            // Not taken from the repository on purpose (sparse).
            None if entry.is_some_and(|e| e.flags.contains(Flags::SKIP_WORKTREE)) => return Ok(indexed),
            None => return Ok(None),
        };
        let link = entry.is_some_and(|e| e.mode == IndexMode::COMMIT) || entry.is_none() && head.is_some_and(|h| h.0 == EntryKind::Commit);
        if now.kind == EntryKind::Tree {
            if !link {
                return Ok(None);
            }
            // A repository in it. If it was never fetched, there is nothing to compare.
            let own = |r: &gix::Repository| self.repo.limit.as_ref().is_none_or(|l| r.git_dir().canonicalize().is_ok_and(|p| p.starts_with(l)));
            let inner = gix::open_opts(self.repo.top.join(OsStr::from_bytes(path)), self.repo.git.open_options().clone_without_trust());
            let id = inner.ok().filter(own).and_then(|r| r.head_id().ok().map(|i| i.detach()));
            return Ok(Some((EntryKind::Commit, id.or(entry.map(|e| e.id)).or(head.map(|h| h.1)))));
        }
        if entry.is_some_and(|e| e.flags.contains(Flags::ASSUME_VALID)) {
            return Ok(indexed);
        }
        let mut kind = now.kind;
        if !self.executable && kind != EntryKind::Link {
            // The disk does not know it, so it is as it was.
            kind = indexed.map(|i| i.0).or(head.map(|h| h.0)).filter(|k| *k == EntryKind::BlobExecutable).unwrap_or(EntryKind::Blob);
        }
        if let Some(e) = entry.filter(|e| self.unchanged(e, &now)) {
            return Ok(Some((kind, Some(e.id))));
        }
        if now.size > MAX_HASH {
            return Ok(Some((kind, None)));
        }
        if self.converting(path) == Converting::Program {
            // Without git nobody knows better.
            if let Some(e) = entry.filter(|e| !self.repo.programs && e.stat.matches(&now.stat, Default::default())) {
                return Ok(Some((kind, Some(e.id))));
            }
            self.filtered.push(path.to_vec());
            return Ok(Some((kind, None)));
        }
        let id = match self.content(path, u64::MAX) {
            Ok(Some(data)) => Some(gix::objs::compute_hash(self.repo.git.object_hash(), gix::objs::Kind::Blob, &data).map_err(git_failed)?),
            Ok(None) => return Ok(None),
            // It cannot be read, so it can only be said that it is there.
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied => None,
            Err(e) => return Err(failed(e)),
        };
        Ok(Some((kind, id)))
    }

    /// The bytes on the disk. `None` if there is nothing any more, or more than `most`.
    pub fn raw(&mut self, path: &[u8], most: u64) -> io::Result<Option<Vec<u8>>> {
        let open = |dir: &_, name: &_| -> io::Result<Result<File, Vec<u8>>> {
            match open_in(dir, name) {
                Err(e) if e.raw_os_error() == Some(rustix::io::Errno::LOOP.raw_os_error()) => Ok(Err(readlinkat(dir, name, vec![])?.into_bytes())),
                other => Ok(Ok(other?)),
            }
        };
        match self.steps.at(path, false).and_then(|(dir, name)| open(dir, name)) {
            Ok(Ok(file)) => read(file, most).map(|(data, more)| Some(data).filter(|_| !more)),
            Ok(Err(link)) => Ok(Some(link)),
            Err(e) if gone(&e) => Ok(None),
            Err(e) => Err(e),
        }
    }
    /// As git would save it, but without programs.
    pub fn content(&mut self, path: &[u8], most: u64) -> io::Result<Option<Vec<u8>>> {
        let Some(data) = self.raw(path, most)? else { return Ok(None) };
        let link = self.on_disk(path)?.is_some_and(|d| d.kind == EntryKind::Link);
        if link || self.converting(path) == Converting::Nothing {
            return Ok(Some(data));
        }
        let (git, index) = (&self.repo.git, &self.index);
        let entry = self.attributes.at_entry(path.as_bstr(), None).map_err(io::Error::other)?;
        let mut old = |buf: &mut Vec<u8>| -> gix::Result<Option<()>> {
            let Some(e) = index.entry_by_path(path.as_bstr()) else { return Ok(None) };
            let Some(o) = git.try_find_object(e.id)? else { return Ok(None) };
            *buf = o.detach().data;
            Ok(Some(()))
        };
        let mut matching = |_: &BStr, out: &mut gix::attrs::search::Outcome| _ = entry.matching_attributes(out);
        let done = self.pipeline.convert_to_git(&data[..], Path::new(OsStr::from_bytes(path)), &mut matching, &mut old);
        let changed = match done.map_err(io::Error::other)? {
            filter::pipeline::convert::ToGitOutcome::Buffer(b) => Some(b.to_vec()),
            _ => None,
        };
        Ok(Some(changed.unwrap_or(data)))
    }

    /// What git does with this file before it saves it.
    pub fn converting(&mut self, path: &[u8]) -> Converting {
        let mut found = self.attributes.selected_attribute_matches(["filter", "working-tree-encoding", "ident", "text", "eol", "crlf"]);
        let Ok(entry) = self.attributes.at_entry(path.as_bstr(), None) else { return Converting::Nothing };
        entry.matching_attributes(&mut found);
        let mut most = if self.converts { Converting::Lines } else { Converting::Nothing };
        for m in found.iter_selected() {
            use gix::attrs::StateRef::{Set, Unspecified, Value};
            let is = match (m.assignment.name.as_str(), m.assignment.state) {
                (_, Unspecified) => continue,
                ("filter", Value(name)) => {
                    let set = |key: &str| self.repo.git.config_snapshot().string(&format!("filter.{}.{key}", name.as_bstr())).is_some_and(|v| !v.is_empty());
                    if set("clean") || set("process") { Converting::Program } else { continue }
                }
                ("working-tree-encoding", Value(_)) | ("ident", Set) => Converting::Content,
                ("text" | "eol" | "crlf", _) => Converting::Lines,
                _ => continue,
            };
            most = most.max(is);
        }
        most
    }
}
#[derive(Clone, Copy, PartialEq, PartialOrd, Eq, Ord)]
pub enum Converting {
    Nothing,
    /// Only the ends of lines, so its size changes.
    Lines,
    Content,
    Program,
}

/// What the index has below `prefix`.
pub fn tracked<'i>(index: &'i gix::index::State, prefix: &'i [u8]) -> impl Iterator<Item = (&'i [u8], &'i gix::index::Entry)> {
    let from = index.entries().partition_point(|e| &e.path(index)[..] < prefix);
    index.entries()[from..].iter().map(move |e| (e.path(index).as_bytes(), e)).take_while(move |(p, _)| p.starts_with(prefix))
}
pub fn kind_of(mode: IndexMode) -> EntryKind {
    match mode {
        IndexMode::FILE_EXECUTABLE => EntryKind::BlobExecutable,
        IndexMode::SYMLINK => EntryKind::Link,
        IndexMode::COMMIT => EntryKind::Commit,
        IndexMode::DIR => EntryKind::Tree,
        _ => EntryKind::Blob,
    }
}
