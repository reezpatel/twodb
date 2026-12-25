//! The list of folders, looking at files, and uploads.
use super::{Folders, Inner, Result, lock, now, path_wrong, place::{read, says}, random, text, wrong};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use worker_api::{AddFolder, BrowseFolders, Browsed, FileText, FolderInfo, ReadFile, UploadFile, WorkerError};

/// Of a file that is shown.
pub const MAX_TEXT: u64 = 1_000_000;
const MAX_UPLOAD: usize = 20_000_000;
const MAX_NAMES: usize = 5000;
const DAY: i64 = 24 * 3600 * 1000;

#[derive(Serialize, Deserialize)]
struct Known {
    path: PathBuf,
    name: String,
    used: i64,
}
/// Beside an uploaded file.
#[derive(Serialize, Deserialize)]
struct About {
    name: String,
    kind: String,
    file: String,
    at: i64,
}
pub struct Upload {
    pub path: PathBuf,
    pub name: String,
    pub kind: String,
}

impl Folders {
    /// The last used first.
    pub async fn folders(&self) -> Vec<FolderInfo> {
        let all = self.blocking(|me| Ok(me.known().iter().map(info).collect())).await;
        all.unwrap_or_default()
    }
    pub async fn add_folder(&self, ask: AddFolder) -> Result<FolderInfo> {
        self.blocking(move |me| {
            let path = me.folder(&ask.path)?;
            let name = ask.name.map(|n| n.trim().chars().take(200).collect::<String>()).filter(|n| !n.is_empty());
            me.know(path, name)
        })
        .await
    }
    /// A session was started there.
    pub async fn folder_used(&self, path: &str) {
        let path = path.to_owned();
        let _ = self.blocking(move |me| me.know(me.folder(&path)?, None)).await;
    }

    pub async fn browse(&self, ask: BrowseFolders) -> Result<Browsed> {
        self.blocking(move |me| {
            let path = match ask.path {
                Some(p) => me.folder(&p)?,
                None => me.home()?.canonicalize().map_err(|e| says("~", &e))?,
            };
            let shown = path.display().to_string();
            // Links to folders too. Names that are no text cannot be sent.
            let is_folder = |e: &fs::DirEntry| e.file_type().is_ok_and(|t| t.is_dir() || t.is_symlink() && e.path().is_dir());
            let names = fs::read_dir(&path).map_err(|e| says(&shown, &e))?.flatten().filter(is_folder);
            let mut folders: Vec<String> = names.filter_map(|e| e.file_name().into_string().ok()).collect();
            folders.sort_by_cached_key(|n| (n.starts_with('.'), n.to_lowercase()));
            folders.truncate(MAX_NAMES);
            let parent = path.parent().filter(|p| me.allowed("", p).is_ok()).map(|p| p.display().to_string());
            Ok(Browsed { path: shown, parent, folders })
        })
        .await
    }

    pub async fn read(&self, ask: ReadFile) -> Result<FileText> {
        self.blocking(move |me| {
            let file = me.open(&me.folder(&ask.folder)?, &ask.path)?;
            let size = file.metadata().map_err(|e| says(&ask.path, &e))?.len();
            let (mut data, cut) = read(file, MAX_TEXT).map_err(|e| says(&ask.path, &e))?;
            if cut {
                whole_letters(&mut data);
            }
            Ok(FileText { text: text(&data).map(Into::into), size, cut })
        })
        .await
    }

    pub async fn upload(&self, ask: UploadFile) -> Result<String> {
        self.blocking(move |me| {
            let large = || wrong(format!("The file is larger than {} MB.", MAX_UPLOAD / 1_000_000));
            if ask.data.len() > MAX_UPLOAD.div_ceil(3) * 4 {
                return Err(large());
            }
            let data = STANDARD.decode(&ask.data).map_err(|_| wrong("The file did not arrive in one piece."))?;
            if data.len() > MAX_UPLOAD {
                return Err(large());
            }
            me.clean_uploads();
            let id = random();
            let to = me.uploads(&id)?;
            let about = About { file: file_name(&ask.name), name: ask.name, kind: ask.kind, at: now() };
            let save = || {
                fs::create_dir(&to)?;
                fs::write(to.join(&about.file), data)?;
                // Last, so that nothing incomplete has it.
                save_json(&to.join("about.json"), &about)
            };
            save().map_err(|e| {
                let _ = fs::remove_dir_all(&to);
                wrong(format!("The file cannot be saved: {e}."))
            })?;
            Ok(id)
        })
        .await
    }
    /// It is part of a message now, so it is kept.
    pub async fn use_upload(&self, id: &str) -> Result<Upload> {
        let id = id.to_owned();
        self.blocking(move |me| {
            let at = me.uploads(&id)?;
            let missing = || WorkerError::Missing { what: "The uploaded file".into() };
            // First of all, so that nobody deletes it meanwhile.
            fs::write(at.join("used"), "").map_err(|_| missing())?;
            let about: About = load_json(&at.join("about.json")).ok_or_else(missing)?;
            Ok(Upload { path: at.join(about.file), name: about.name, kind: about.kind })
        })
        .await
    }
    pub async fn drop_upload(&self, id: &str) {
        let id = id.to_owned();
        let _ = self.blocking(move |me| Ok(drop(fs::remove_dir_all(me.uploads(&id)?)))).await;
    }
}

impl Inner {
    fn known(&self) -> Vec<Known> {
        let mut all: Vec<Known> = load_json(&self.s.data.join("folders.json")).unwrap_or_default();
        all.sort_by_key(|k| std::cmp::Reverse(k.used));
        all
    }
    fn know(&self, path: PathBuf, name: Option<String>) -> Result<FolderInfo> {
        if path.to_str().is_none() {
            return Err(path_wrong(&path.display().to_string(), "Its name is not text."));
        }
        let _turn = lock(&self.known);
        let mut all = self.known();
        // Two in the same moment still have an order.
        let used = now().max(all.first().map_or(0, |k| k.used + 1));
        let at = all.iter().position(|k| k.path == path).unwrap_or_else(|| {
            let last = path.file_name().map_or("/".into(), |n| n.to_string_lossy().into_owned());
            all.push(Known { path, name: last, used });
            all.len() - 1
        });
        all[at].used = used;
        if let Some(n) = name {
            all[at].name = n;
        }
        save_json(&self.s.data.join("folders.json"), &all).map_err(|e| wrong(format!("The list of folders cannot be saved: {e}.")))?;
        Ok(info(&all[at]))
    }

    fn uploads(&self, id: &str) -> Result<PathBuf> {
        if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(WorkerError::Missing { what: "The uploaded file".into() });
        }
        Ok(self.s.data.join("uploads").join(id))
    }
    pub fn clean_uploads(&self) {
        for e in fs::read_dir(self.s.data.join("uploads")).into_iter().flatten().flatten() {
            // One without a description is just being saved, or was never finished.
            let made = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).map_or(0, |t| now() - t.as_millis() as i64);
            let at = load_json(&e.path().join("about.json")).map_or(made, |a: About| a.at);
            if at < now() - DAY && !e.path().join("used").exists() {
                let _ = fs::remove_dir_all(e.path());
            }
        }
    }
}

fn info(k: &Known) -> FolderInfo {
    let git = k.path.ancestors().any(|p| p.join(".git").exists());
    FolderInfo { path: k.path.display().to_string(), name: k.name.clone(), git, missing: !k.path.is_dir() }
}
/// The agent sees this name, so it stays readable, with its ending.
fn file_name(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let plain: String = last.chars().map(|c| if c.is_control() || ":*?\"<>|".contains(c) { '_' } else { c }).collect();
    let plain = plain.trim().trim_start_matches('.');
    // Names may have 255 bytes, and the end is more important than the middle.
    let ending = plain.rsplit_once('.').map(|(_, e)| format!(".{e}")).filter(|e| e.len() < 20).unwrap_or_default();
    let mut start = plain.strip_suffix(&ending).unwrap_or(plain).to_owned();
    start.truncate(start.floor_char_boundary(150));
    match format!("{start}{ending}") {
        n if n.is_empty() || n == "about.json" || n == "used" => format!("file {n}").trim().into(),
        n => n,
    }
}
/// Takes a letter away that was cut in its middle.
fn whole_letters(data: &mut Vec<u8>) {
    if let Err(e) = std::str::from_utf8(data)
        && e.error_len().is_none()
    {
        data.truncate(e.valid_up_to());
    }
}

fn load_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    serde_json::from_slice(&fs::read(path).ok()?).inspect_err(|e| tracing::warn!("{} cannot be read: {e}", path.display())).ok()
}
fn save_json(path: &Path, data: &impl Serialize) -> io::Result<()> {
    let temp = path.with_extension(format!("{}.tmp", random()));
    let done = fs::write(&temp, serde_json::to_vec(data)?).and_then(|()| fs::rename(&temp, path));
    done.inspect_err(|_| drop(fs::remove_file(&temp)))
}

#[cfg(test)]
mod tests {
    #[test]
    fn names_of_uploads() {
        let long = format!("{}.tar", "ü".repeat(200));
        for (name, is) in [("a b.png", "a b.png"), ("../../x", "x"), ("C:\\y\\z.txt", "z.txt"), ("", "file"), ("..", "file"), (".env", "env"), ("used", "file used"), ("a\nb", "a_b")] {
            assert_eq!(super::file_name(name), is);
        }
        assert!(super::file_name(&long).len() < 200 && super::file_name(&long).ends_with("ü.tar"));
    }
}
