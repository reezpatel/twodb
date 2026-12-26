//! Names of files in an export. Titles can be anything, so nothing of them is trusted: no way out of a folder, nothing that Windows or a
//! Mac cannot save, and never two that are the same there.
use std::collections::BTreeSet;
use unicode_normalization::UnicodeNormalization;

const LETTERS: usize = 80;
/// Most systems take 255 for each name. The rest is for numbers and the ending.
const BYTES: usize = 200;
/// A path that is longer than this cannot be unpacked everywhere.
const PATH: usize = 1_000;
/// Where pages go that are too deep.
pub const DEEP: &str = "More";

/// Without anything that is not possible in the name of a file.
pub fn safe(title: &str) -> String {
    let hidden = |c: char| c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}' | '\u{fff0}'..='\u{ffff}');
    let all: String = title.nfc().filter(|c| !hidden(*c)).map(|c| if "/\\:*?\"<>|".contains(c) { '_' } else { c }).collect();
    let mut out = String::new();
    for c in all.trim().chars().take(LETTERS) {
        if out.len() + c.len_utf8() <= BYTES {
            out.push(c);
        }
    }
    // Windows leaves out dots and spaces at the end. A dot at the start hides a file, and `..` is another folder.
    let out = out.trim_end_matches(['.', ' ']).trim_start_matches(['.', ' ']);
    let first = out.split('.').next().unwrap_or_default().trim().to_ascii_uppercase();
    let device = ["CON", "PRN", "AUX", "NUL"].contains(&&*first) || first.len() == 4 && (first.starts_with("COM") || first.starts_with("LPT")) && first.ends_with(|c: char| c.is_ascii_digit());
    if out.is_empty() { "Untitled".into() } else if device { format!("_{out}") } else { out.into() }
}
/// A file keeps its ending, however long its name is.
fn split(name: &str) -> (&str, &str) {
    match name.rsplit_once('.') {
        Some((stem, ending)) if !stem.trim_matches(['.', ' ']).is_empty() && !ending.is_empty() && ending.len() <= 12 && ending.chars().all(|c| c.is_ascii_alphanumeric()) => (stem, ending),
        _ => (name, ""),
    }
}

/// All paths of an export.
#[derive(Debug, Default)]
pub struct Paths {
    /// As a system sees them that makes no difference between large and small letters.
    taken: BTreeSet<String>,
}
impl Paths {
    fn free(&self, path: &str) -> bool {
        !self.taken.contains(&path.to_lowercase())
    }
    fn folder<'a>(&self, folder: &'a str) -> &'a str {
        if folder.len() > PATH { DEEP } else { folder }
    }
    fn join(folder: &str, name: &str) -> String {
        if folder.is_empty() { name.into() } else { format!("{folder}/{name}") }
    }
    /// For a page: its path without an ending, which is also the folder for what is below it.
    pub fn page(&mut self, folder: &str, title: &str) -> String {
        let (folder, name) = (self.folder(folder).to_string(), safe(title));
        let path = (1..).map(|i| Self::join(&folder, &if i == 1 { name.clone() } else { format!("{name} ({i})") }));
        let mut path = path.filter(|p| ["", ".md", ".csv"].iter().all(|e| self.free(&format!("{p}{e}"))));
        let path = path.next().unwrap_or_default();
        self.taken.extend(["", ".md", ".csv"].map(|e| format!("{path}{e}").to_lowercase()));
        path
    }
    /// For a file. Its name has no folder in it, and `safe` makes sure of that.
    pub fn file(&mut self, folder: &str, name: &str) -> String {
        let (stem, ending) = split(name);
        let (folder, stem) = (self.folder(folder).to_string(), safe(stem));
        let ending = if ending.is_empty() { String::new() } else { format!(".{ending}") };
        let path = (1..).map(|i| Self::join(&folder, &if i == 1 { format!("{stem}{ending}") } else { format!("{stem} ({i}){ending}") })).find(|p| self.free(p)).unwrap_or_default();
        self.taken.insert(path.to_lowercase());
        path
    }
}

/// How one file of the export links to another.
pub fn link(from: &str, to: &str) -> String {
    let from: Vec<_> = from.split('/').collect();
    let to: Vec<_> = to.split('/').collect();
    let same = from[..from.len() - 1].iter().zip(&to[..to.len() - 1]).take_while(|(a, b)| a == b).count();
    let up = from.len() - 1 - same;
    let mut out = "../".repeat(up);
    for (i, part) in to[same..].iter().enumerate() {
        if i > 0 {
            out.push('/');
        }
        for c in part.chars() {
            if c.is_ascii() && !c.is_ascii_alphanumeric() && !"-_.~".contains(c) {
                out.push_str(&format!("%{:02X}", c as u32));
            } else if c.is_whitespace() {
                c.encode_utf8(&mut [0; 4]).bytes().for_each(|b| out.push_str(&format!("%{b:02X}")));
            } else {
                out.push(c);
            }
        }
    }
    out
}
