//! Skills and sub-agents become files, as agents know them.
use super::{Kept, secrets::{private_folder, write_file}, shared::SkillFiles};
use base64::{Engine, prelude::BASE64_STANDARD};
use decode_api::{SkillRow, SubagentRow};
use decode_core::Check;
use serde_json::json;
use std::{
    collections::BTreeMap,
    fs, io,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};
use twodb_client::contract::{Error, Result};

pub struct Files {
    /// Each is a folder with a `SKILL.md`.
    pub skills: PathBuf,
    /// Each is a file `name.md`.
    pub agents: PathBuf,
    kept: PathBuf,
}
/// Path below the folder, content, whether it can be run.
type Wanted = BTreeMap<PathBuf, (Vec<u8>, bool)>;

impl Files {
    pub fn new(data: &Path) -> Self {
        Files { skills: data.join("shared/skills"), agents: data.join("shared/agents"), kept: data.join("worker.json") }
    }
    pub fn kept(&self) -> Option<Kept> {
        serde_json::from_slice(&fs::read(&self.kept).ok()?).ok()
    }
    pub fn keep(&self, k: &Kept) -> Result<()> {
        write_file(&self.kept, &serde_json::to_vec(k).map_err(Error::internal)?, 0o600).map_err(Error::internal)
    }
    pub fn clear(&self) {
        for dir in [&self.skills, &self.agents] {
            let _ = fs::remove_dir_all(dir);
        }
    }

    pub fn write(&self, skills: &[(SkillRow, SkillFiles)], agents: &[SubagentRow]) -> Result<()> {
        let mut wanted = Wanted::new();
        for (s, files) in skills {
            let dir = PathBuf::from(&s.name);
            wanted.insert(dir.join("SKILL.md"), (top(&[("name", json!(s.name)), ("description", json!(s.description))], &s.text), false));
            // The server has checked the paths. They are checked here too, as a mistake would write anywhere on this machine.
            for f in files.iter().filter(|f| f.check().is_ok()) {
                let data = if f.base64 { BASE64_STANDARD.decode(&f.data).unwrap_or_default() } else { f.data.clone().into_bytes() };
                wanted.insert(dir.join(&f.path), (data, f.executable));
            }
        }
        same(&self.skills, wanted).map_err(Error::internal)?;
        let agents = agents.iter().map(|a| {
            let mut all = vec![("name", json!(a.name)), ("description", json!(a.description))];
            all.extend(a.model.as_ref().map(|m| ("model", json!(m))));
            all.extend(a.tools.0.as_ref().map(|t| ("tools", json!(t))));
            (PathBuf::from(format!("{}.md", a.name)), (top(&all, &a.instructions), false))
        });
        same(&self.agents, agents.collect()).map_err(Error::internal)
    }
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
