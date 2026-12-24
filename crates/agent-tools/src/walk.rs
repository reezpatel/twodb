//! Goes through folders. Links are not followed.
use crate::{go_on, place::{Places, kind, open_file, open_folder}};
use agent_core::ToolCx;
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use rustix::{fd::OwnedFd, fs::{AtFlags, Dir, FileType, Stat, statat}};
use std::{ffi::{OsStr, OsString}, io::Read, ops::ControlFlow, os::unix::ffi::OsStringExt, path::{Path, PathBuf}};

/// Each level keeps a folder open.
const MAX_DEPTH: usize = 100;

#[derive(Clone, Copy)]
pub struct Show {
    pub hidden: bool,
    pub ignored: bool,
}
pub struct Found<'a> {
    pub dir: &'a OwnedFd,
    pub name: &'a OsStr,
    /// Relative to the start.
    pub path: &'a Path,
    pub stat: Stat,
}
impl Found<'_> {
    pub fn kind(&self) -> FileType {
        kind(&self.stat)
    }
}

struct Level {
    dir: OwnedFd,
    path: PathBuf,
    /// The next one is the last.
    names: Vec<OsString>,
    rules: Option<Gitignore>,
}

/// In the order of names, a folder before what is in it. Gives how many folders could not be read.
pub fn walk(
    places: &Places, start: (OwnedFd, &Path), show: Show, depth: usize, cx: &ToolCx, each: &mut dyn FnMut(Found) -> ControlFlow<()>,
) -> Result<usize, String> {
    let (first, root) = start;
    // Of the folders above, only the rules matter.
    let mut above = vec![];
    if !show.ignored {
        let all = places.above(root);
        for p in &all[..all.len() - 1] {
            above.extend(places.open_above(p).and_then(|d| rules(&d, p)));
        }
    }
    let mut failed = 0;
    let level = |dir: OwnedFd, path: PathBuf| -> Option<Level> {
        let mut names = vec![];
        for e in Dir::read_from(&dir).ok()? {
            let name = OsString::from_vec(e.ok()?.file_name().to_bytes().to_vec());
            if name != "." && name != ".." {
                names.push(name);
            }
        }
        names.sort_unstable_by(|a, b| b.cmp(a));
        let rules = if show.ignored { None } else { rules(&dir, &root.join(&path)) };
        Some(Level { dir, path, names, rules })
    };
    let mut way = vec![level(first, PathBuf::new()).ok_or("This folder cannot be read.")?];
    while let Some(here) = way.last_mut() {
        go_on(&cx.cancel)?;
        let Some(name) = here.names.pop() else {
            way.pop();
            continue;
        };
        if !show.hidden && name.as_encoded_bytes()[0] == b'.' {
            continue;
        }
        let here = way.last().expect("it was there");
        // It can be gone by now.
        let Ok(stat) = statat(&here.dir, &name, AtFlags::SYMLINK_NOFOLLOW) else { continue };
        let (path, folder) = (here.path.join(&name), kind(&stat) == FileType::Directory);
        let full = root.join(&path);
        // The nearest rule that says something counts.
        let rule = way.iter().rev().filter_map(|l| l.rules.as_ref()).chain(above.iter().rev()).map(|r| r.matched(&full, folder)).find(|m| !m.is_none());
        if rule.is_some_and(|m| m.is_ignore()) {
            continue;
        }
        if each(Found { dir: &here.dir, name: &name, path: &path, stat }).is_break() {
            break;
        }
        // What git keeps for itself is of no use, and a lot.
        if folder && name != ".git" && way.len() < depth {
            let next = if way.len() < MAX_DEPTH { open_folder(&here.dir, &name).ok() } else { None };
            match next.and_then(|d| level(d, path)) {
                Some(l) => way.push(l),
                None => failed += 1,
            }
        }
    }
    Ok(failed)
}

/// `.ignore` counts more than `.gitignore`.
fn rules(dir: &OwnedFd, path: &Path) -> Option<Gitignore> {
    let mut b = GitignoreBuilder::new(path);
    let mut some = false;
    let mut add = |dir: &OwnedFd, name: &str| {
        // Opening a pipe or device is no good idea.
        if !statat(dir, name, AtFlags::SYMLINK_NOFOLLOW).is_ok_and(|s| kind(&s) == FileType::RegularFile) {
            return;
        }
        let mut data = vec![];
        if open_file(dir, OsStr::new(name)).and_then(|f| f.take(1_000_000).read_to_end(&mut data)).is_ok() {
            for line in String::from_utf8_lossy(&data).trim_start_matches('\u{feff}').lines() {
                // A wrong line is left out, as git does.
                some |= b.add_line(None, line).is_ok();
            }
        }
    };
    if let Ok(info) = open_folder(dir, OsStr::new(".git")).and_then(|g| open_folder(&g, OsStr::new("info"))) {
        add(&info, "exclude");
    }
    add(dir, ".gitignore");
    add(dir, ".ignore");
    if some { b.build().ok() } else { None }
}
