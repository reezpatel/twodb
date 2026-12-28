//! Skills become files, as agents know them.
use super::{Kept, counts::Skill, secrets::{private_folder, write_file}, shared::SkillFiles};
use base64::{Engine, prelude::BASE64_STANDARD};
use decode_api::{Scope, SkillRow};
use decode_core::{Check, Scoped, Who, same_name};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs, io,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};
use twodb_client::contract::{Error, Result, SpaceId};

pub struct Files {
    /// Each skill is in `<id>/<name>`, as several can have the same name.
    pub skills: PathBuf,
    /// `<space>/.claude/skills/<name>` and `<space>/.agents/skills/<name>`, for other agents.
    others: PathBuf,
    /// From before skills had their places.
    old: PathBuf,
    kept: PathBuf,
    /// Of the user. Other agents look there in every project. `None`: nothing is put there.
    home: Option<PathBuf>,
}
/// Path below the folder, content, whether it can be run.
type Wanted = BTreeMap<PathBuf, (Vec<u8>, bool)>;
/// Where Claude Code and Antigravity look for skills.
const PLACES: [&str; 2] = [".claude/skills", ".agents/skills"];

impl Files {
    pub fn new(data: &Path, home: Option<PathBuf>) -> Self {
        // Links are compared with it later.
        let data = data.canonicalize().unwrap_or_else(|_| data.into());
        Files { skills: data.join("shared/skills"), others: data.join("shared/others"), old: data.join("shared/agents"), kept: data.join("worker.json"), home }
    }
    pub fn kept(&self) -> Option<Kept> {
        serde_json::from_slice(&fs::read(&self.kept).ok()?).ok()
    }
    pub fn keep(&self, k: &Kept) -> Result<()> {
        write_file(&self.kept, &serde_json::to_vec(k).map_err(Error::internal)?, 0o600).map_err(Error::internal)
    }
    pub fn clear(&self) {
        self.link_home(&[], &mut vec![]);
        for dir in [&self.skills, &self.others, &self.old] {
            let _ = fs::remove_dir_all(dir);
        }
    }

    pub fn write(&self, skills: &[(SkillRow, SkillFiles)]) -> Result<Vec<Skill>> {
        let mut wanted = Wanted::new();
        let mut out = vec![];
        for (s, files) in skills {
            let dir = PathBuf::from(s.id.to_string()).join(&s.name);
            let mut mine = Wanted::from([(dir.join("SKILL.md"), (top(&[("name", json!(s.name)), ("description", json!(s.description))], &s.text), false))]);
            // The server has checked the paths. They are checked here too, as a mistake would write anywhere on this machine.
            for f in files.iter().filter(|f| f.check().is_ok()) {
                let data = if f.base64 { BASE64_STANDARD.decode(&f.data).unwrap_or_default() } else { f.data.clone().into_bytes() };
                mine.insert(dir.join(&f.path), (data, f.executable));
            }
            let mut h = Sha256::new();
            for (path, (data, x)) in &mine {
                h.update(format!("{}\0{}\0{x}\0", path.display(), data.len()));
                h.update(data);
            }
            let mark = h.finalize()[..8].iter().map(|b| format!("{b:02x}")).collect();
            out.push(Skill { id: s.id, name: s.name.clone(), scopes: s.scopes.0.clone(), for_others: s.for_others, folder: self.skills.join(dir), mark });
            wanted.extend(mine);
        }
        same(&self.skills, wanted).map_err(Error::internal)?;
        let _ = fs::remove_dir_all(&self.old);
        Ok(out)
    }

    /// Puts those that are also for other agents where these look: what is for all into the home folder, what is for a space into a folder
    /// that its sessions get.
    pub fn link(&self, skills: &[Skill], spaces: &[SpaceId], problems: &mut Vec<String>) -> Result<BTreeMap<SpaceId, PathBuf>> {
        let Some(_) = &self.home else { return Ok(BTreeMap::new()) };
        let all: Vec<&Skill> = skills.iter().filter(|s| s.for_others).collect();
        // The home folder would win over the folder of a space. So with a name that is there twice, both come over the folders of spaces.
        let twice = |s: &Skill| all.iter().any(|o| o.id != s.id && o.scopes().is_some() && same_name(&o.name, &s.name));
        let home: Vec<&Skill> = all.iter().copied().filter(|s| s.scopes().is_none() && !twice(s)).collect();
        self.link_home(&home, problems);
        let mut out = BTreeMap::new();
        for space in spaces {
            let who = Who { local: Some(Scope::Space { id: *space }), space: Some(*space) };
            let mine: Vec<&Skill> = who.pick(all.iter().copied().filter(|s| !home.iter().any(|h| h.id == s.id)));
            if mine.is_empty() {
                continue;
            }
            let folder = self.others.join(space.to_string());
            for place in PLACES {
                links(&folder.join(place), &mine).map_err(Error::internal)?;
            }
            out.insert(*space, folder);
        }
        for f in fs::read_dir(&self.others).into_iter().flatten().flatten() {
            if !out.values().any(|o| *o == f.path()) {
                fs::remove_dir_all(f.path()).map_err(Error::internal)?;
            }
        }
        Ok(out)
    }
    /// Only our own links are touched. What the user has there stays, and wins.
    fn link_home(&self, all: &[&Skill], problems: &mut Vec<String>) {
        let Some(home) = &self.home else { return };
        for (place, signs) in PLACES.into_iter().zip([[".claude", ".claude"], [".agents", ".gemini"]]) {
            // Nobody would look there.
            if !signs.iter().any(|s| home.join(s).is_dir()) {
                continue;
            }
            let dir = home.join(place);
            for f in fs::read_dir(&dir).into_iter().flatten().flatten() {
                let Ok(to) = fs::read_link(f.path()) else { continue };
                let wanted = all.iter().any(|s| s.folder == to && f.file_name() == *s.name);
                if to.starts_with(&self.skills) && !wanted && let Err(e) = fs::remove_file(f.path()) {
                    problems.push(format!("{} could not be removed: {e}.", f.path().display()));
                }
            }
            if all.is_empty() {
                continue;
            }
            if let Err(e) = fs::create_dir_all(&dir) {
                problems.push(format!("Skills for other agents cannot be put into {}: {e}.", dir.display()));
                continue;
            }
            for s in all {
                let at = dir.join(&s.name);
                match std::os::unix::fs::symlink(&s.folder, &at) {
                    Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                        if fs::read_link(&at).ok().as_ref() != Some(&s.folder) {
                            problems.push(format!("Other agents do not get the shared skill `{}`, as there is already another one in {}.", s.name, at.display()));
                        }
                    }
                    Err(e) => problems.push(format!("The skill `{}` cannot be put into {}: {e}.", s.name, dir.display())),
                    Ok(()) => {}
                }
            }
        }
    }
}
/// Makes the folder contain exactly these links.
fn links(dir: &Path, all: &[&Skill]) -> io::Result<()> {
    private_folder(dir)?;
    for f in fs::read_dir(dir)?.flatten() {
        if !all.iter().any(|s| f.file_name() == *s.name && fs::read_link(f.path()).is_ok_and(|to| to == s.folder)) {
            if f.file_type()?.is_dir() { fs::remove_dir_all(f.path())? } else { fs::remove_file(f.path())? }
        }
    }
    for s in all {
        match std::os::unix::fs::symlink(&s.folder, dir.join(&s.name)) {
            Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(e),
            _ => {}
        }
    }
    Ok(())
}
/// Text in JSON is YAML too.
fn top(values: &[(&str, serde_json::Value)], text: &str) -> Vec<u8> {
    let values: String = values.iter().map(|(k, v)| format!("{k}: {v}\n")).collect();
    format!("---\n{values}---\n\n{text}\n").into_bytes()
}

/// Makes the folder contain exactly this. What is right already is not touched, as an agent may be reading it.
fn same(root: &Path, wanted: Wanted) -> io::Result<()> {
    private_folder(root)?;
    tidy(root, Path::new(""), &wanted)?;
    for (path, (data, executable)) in wanted {
        let (path, mode) = (root.join(path), if executable { 0o700 } else { 0o600 });
        let now = fs::metadata(&path).ok().map(|m| m.permissions().mode() & 0o777);
        if now == Some(mode) && fs::read(&path).is_ok_and(|d| d == data) {
            continue;
        }
        private_folder(path.parent().unwrap_or(root))?;
        write_file(&path, &data, mode)?;
    }
    Ok(())
}
fn tidy(root: &Path, dir: &Path, wanted: &Wanted) -> io::Result<()> {
    for f in fs::read_dir(root.join(dir))? {
        let f = f?;
        let path = dir.join(f.file_name());
        // Links are never followed: somebody else put them there.
        if f.file_type()?.is_dir() && wanted.keys().any(|w| *w != path && w.starts_with(&path)) {
            tidy(root, &path, wanted)?;
        } else if f.file_type()?.is_dir() {
            fs::remove_dir_all(f.path())?;
        } else if !f.file_type()?.is_file() || !wanted.contains_key(&path) {
            fs::remove_file(f.path())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_becomes_what_is_wanted() {
        let d = tempfile::tempdir().unwrap();
        let (root, out) = (d.path().join("skills"), d.path().join("out"));
        fs::create_dir(&out).unwrap();
        fs::write(out.join("mine"), "x").unwrap();
        let w = |all: &[(&str, &str, bool)]| all.iter().map(|(p, t, x)| (PathBuf::from(p), (t.as_bytes().to_vec(), *x))).collect::<Wanted>();
        let all = [("a/SKILL.md", "1", false), ("a/s/run.sh", "2", true), ("b/SKILL.md", "3", false)];
        same(&root, w(&all)).unwrap();
        let mode = |p: &str| fs::metadata(root.join(p)).unwrap().permissions().mode() & 0o777;
        assert_eq!((mode("a/SKILL.md"), mode("a/s/run.sh"), mode("a/s")), (0o600, 0o700, 0o700));
        let at = fs::metadata(root.join("a/SKILL.md")).unwrap().modified().unwrap();
        // Somebody put a link and other files there. A file becomes a folder, and the other way round.
        std::os::unix::fs::symlink(&out, root.join("link")).unwrap();
        fs::remove_dir_all(root.join("b")).unwrap();
        std::os::unix::fs::symlink(&out, root.join("b")).unwrap();
        fs::write(root.join("a/more"), "x").unwrap();
        same(&root, w(&[("a/SKILL.md", "1", false), ("a/s", "file", false), ("b/SKILL.md", "4", false), ("a/more/x", "5", false)])).unwrap();
        let read = |p: &str| fs::read_to_string(root.join(p)).unwrap();
        assert_eq!((&*read("a/s"), &*read("b/SKILL.md"), &*read("a/more/x")), ("file", "4", "5"));
        assert_eq!(fs::metadata(root.join("a/SKILL.md")).unwrap().modified().unwrap(), at);
        assert!(!root.join("link").exists() && out.join("mine").exists() && fs::read_dir(&out).unwrap().count() == 1);
        same(&root, Wanted::new()).unwrap();
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
    }
}
