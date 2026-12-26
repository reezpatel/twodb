//! Links to files. On the website they lead to the file storage; here only to a row in the copy, so the page never learns an
//! address and a file that is on the device opens without a network.
use crate::app::File;
use percent_encoding::{NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::{fs, io::{self, Read}, path::{Path, PathBuf}};
use twodb_client::{FileVersion, OpenFile, RowAt, ScreenEdit};
use twodb_contract::{Error, Result};

/// The page holds it in memory.
const MOST_TO_READ: u64 = 200 << 20;
/// Of a name, in bytes. File systems take 255, and a number may be added.
const LONGEST_NAME: usize = 200;

/// A file of a row, as `kernel.file.download_link` asks for it. A plugin makes one for its own methods.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Here {
    pub table: String,
    pub key: Vec<String>,
    pub file: File,
    /// What it is called when it is saved.
    pub name: String,
    /// A smaller version of an image.
    pub image: Option<FileVersion>,
}
/// A file that is to be added to a row, as `kernel.file.upload_link` asks for it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct New {
    pub table: String,
    pub key: Vec<String>,
    pub file: File,
    pub size: u64,
    pub kind: String,
}

fn asked<T: DeserializeOwned>(params: Value) -> Result<T> {
    serde_json::from_value(params).map_err(|e| Error::new("invalid_params", e.to_string()))
}
fn write(start: &str, v: &impl Serialize) -> String {
    let text = serde_json::to_string(v).expect("texts and numbers only");
    format!("{start}{}", utf8_percent_encode(&text, NON_ALPHANUMERIC))
}
fn read<T: DeserializeOwned>(start: &str, link: &str) -> Result<T> {
    let text = link.strip_prefix(start).and_then(|t| percent_decode_str(t).decode_utf8().ok());
    text.and_then(|t| serde_json::from_str(&t).ok()).ok_or_else(|| Error::new("not_found", "There is no such file."))
}
impl Here {
    pub(crate) fn asked(params: Value) -> Result<Here> {
        asked(params)
    }
    pub fn link(&self) -> String {
        write("here:", self)
    }
    pub(crate) fn read(link: &str) -> Result<Here> {
        read("here:", link)
    }
    pub(crate) fn at(&self) -> RowAt {
        RowAt { table: self.table.clone(), key: self.key.clone() }
    }
}
impl New {
    pub(crate) fn asked(params: Value) -> Result<New> {
        asked(params)
    }
    pub(crate) fn link(&self) -> String {
        write("new:", self)
    }
    pub(crate) fn read(link: &str) -> Result<New> {
        read("new:", link)
    }
    pub(crate) fn at(&self) -> RowAt {
        RowAt { table: self.table.clone(), key: self.key.clone() }
    }
    /// The same row, in which nothing changes besides the file.
    pub(crate) fn edit(&self) -> Result<ScreenEdit> {
        serde_json::from_value(serde_json::json!({ "do": "update", "table": self.table, "key": self.key, "values": {} })).map_err(Error::internal)
    }
}
/// The page has put the id of the new file there.
pub(crate) fn column_of(row: &Value, file: File) -> Option<String> {
    let id = file.to_string();
    row.as_object()?.iter().find(|(_, v)| v.as_str() == Some(&id)).map(|(k, _)| k.clone())
}

pub(crate) fn bytes(mut f: OpenFile) -> Result<Vec<u8>> {
    if f.size() > MOST_TO_READ {
        return Err(Error::new("file.too_large", "This file is too large to show. Save it instead."));
    }
    let mut all = Vec::with_capacity(f.size() as usize);
    f.read_to_end(&mut all).map_err(Error::internal)?;
    Ok(all)
}

/// Senders choose these names. It must stay in the folder, be visible, and show its real ending.
fn safe_name(name: &str) -> String {
    let odd = |c: char| c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}');
    let name: String = name.chars().filter(|c| !odd(*c)).map(|c| if "/\\:".contains(c) { '_' } else { c }).collect();
    let name = name.trim().trim_start_matches('.').trim();
    let (stem, end) = parts(name);
    let mut cut = stem.len().min(LONGEST_NAME.saturating_sub(end.len()));
    while !stem.is_char_boundary(cut) {
        cut -= 1;
    }
    let stem = &stem[..cut];
    if stem.is_empty() && end.is_empty() { "file".into() } else { format!("{stem}{end}") }
}
/// `a.tar.gz` is `a.tar` and `.gz`. A very long ending is none.
fn parts(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(i) if i > 0 && name.len() - i <= 20 => name.split_at(i),
        _ => (name, ""),
    }
}
/// Never over another file, also if somebody makes one with this name at the same moment.
pub(crate) fn save(mut from: impl Read, folder: &Path, name: &str) -> Result<PathBuf> {
    let failed = |e: io::Error| Error { detail: Some(e.to_string()), ..Error::new("file.not_saved", "The file could not be saved in your downloads.") };
    fs::create_dir_all(folder).map_err(failed)?;
    let name = safe_name(name);
    let (stem, end) = parts(&name);
    for n in 1..1000 {
        let path = folder.join(if n == 1 { name.clone() } else { format!("{stem} {n}{end}") });
        match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(failed(e)),
            Ok(mut to) => {
                return match io::copy(&mut from, &mut to) {
                    Ok(_) => Ok(path),
                    Err(e) => {
                        let _ = fs::remove_file(&path);
                        Err(failed(e))
                    }
                };
            }
        }
    }
    Err(Error::new("file.not_saved", "There are too many files with this name in your downloads."))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn links() {
        let h = Here { table: "shop__note".into(), key: vec!["a".into(), "b c".into()], file: File::new(), name: "Prüfung & \"x\".pdf".into(), image: Some(FileVersion::Small) };
        assert_eq!(Here::read(&h.link()).unwrap(), h);
        assert!(h.link().is_ascii());
        let asked = Here::asked(json!({ "table": "t", "key": ["k"], "file": h.file, "name": "n", "image": "large" })).unwrap();
        assert_eq!(asked.image, Some(FileVersion::Large));
        assert_eq!(Here::asked(json!({ "table": "t", "key": ["k"], "file": h.file, "name": "n" })).unwrap().image, None);
        for odd in ["", "here:", "https://storage.example.com/x", "file:///etc/passwd", "here:%7B%7D", &h.link().replace("here:", "new:")] {
            assert_eq!(Here::read(odd).unwrap_err().code, "not_found", "{odd}");
        }
    }
    #[test]
    fn the_column_with_the_new_file() {
        let f = File::new();
        assert_eq!(column_of(&json!({ "id": "x", "photo": f }), f).as_deref(), Some("photo"));
        assert_eq!(column_of(&json!({ "id": "x", "photo": null }), f), None);
    }
    #[test]
    fn names_of_strangers() {
        for (name, safe) in [
            ("a.pdf", "a.pdf"), ("../../.ssh/config", "_.._.ssh_config"), ("a/b\\c:d.txt", "a_b_c_d.txt"), (".hidden", "hidden"), ("", "file"), ("...", "file"), (" . ", "file"), ("tab\tnew\nline.txt", "tabnewline.txt"),
            // It would look like `photoexe.jpg`.
            ("photo\u{202e}gpj.exe", "photogpj.exe"),
        ] {
            assert_eq!(safe_name(name), safe, "{name:?}");
        }
        let long = safe_name(&format!("{}.pdf", "ü".repeat(500)));
        assert!(long.len() <= LONGEST_NAME && long.ends_with("ü.pdf"), "{long}");
        assert!(safe_name(&"x".repeat(5000)).len() <= LONGEST_NAME);
    }
    #[test]
    fn never_over_another_file() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("Downloads");
        let save = |text: &str| save(text.as_bytes(), &folder, "a.tar.gz").unwrap();
        let all = [save("1"), save("2"), save("3")];
        assert_eq!(all.each_ref().map(|p| p.file_name().unwrap().to_str().unwrap().to_string()), ["a.tar.gz", "a.tar 2.gz", "a.tar 3.gz"]);
        assert_eq!(all.map(|p| fs::read_to_string(p).unwrap()), ["1", "2", "3"]);
        struct Breaks(bool);
        impl Read for Breaks {
            fn read(&mut self, b: &mut [u8]) -> io::Result<usize> {
                if std::mem::replace(&mut self.0, true) { Err(io::Error::other("gone")) } else { b[0] = 1; Ok(1) }
            }
        }
        assert_eq!(super::save(Breaks(false), &folder, "half.txt").unwrap_err().code, "file.not_saved");
        assert!(!folder.join("half.txt").exists(), "half of a file would look like a file");
    }
}
