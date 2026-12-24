//! `list`, `glob` and `grep`.
use crate::{Inner, go_on, place::{For, Spot, open_file, says, special}, text, walk::{Found, Show, walk}};
use agent_core::{Output, ToolCx};
use globset::{GlobBuilder, GlobMatcher};
use grep_matcher::{LineTerminator, Matcher};
use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use grep_searcher::{BinaryDetection, Searcher, SearcherBuilder, Sink, SinkContext, SinkMatch};
use rustix::fs::{FileType, readlinkat};
use serde::Deserialize;
use serde_json::Value;
use std::{
    fmt::Write as _,
    fs::File,
    io::{self, Read},
    ops::ControlFlow,
    time::{Duration, Instant},
};

/// Leaves room for the notes at the end.
const ROOM: usize = text::LIMIT - 800;
const MAX_FOUND: usize = 1000;
const PATIENCE: Duration = Duration::from_secs(60);

fn here() -> String {
    ".".into()
}
fn folder(t: &Inner, cx: &ToolCx, path: &str) -> Result<Spot, String> {
    let spot = t.places.find(path, &cx.session, For::Reading)?;
    match spot.kind() {
        Some(FileType::Directory) => Ok(spot),
        None => Err(format!("{path} does not exist.")),
        Some(_) => Err(format!("{path} is not a folder.")),
    }
}
fn unread(out: &mut String, failed: usize) {
    if failed > 0 {
        let _ = writeln!(out, "[{failed} folders could not be read.]");
    }
}

#[derive(Deserialize)]
struct ListInput {
    #[serde(default = "here")]
    path: String,
    depth: Option<usize>,
    #[serde(default)]
    all: bool,
}
pub fn list(t: &Inner, cx: &ToolCx, input: Value) -> Result<Output, String> {
    let i: ListInput = text::input(input)?;
    let spot = folder(t, cx, &i.path)?;
    let dir = spot.folder().map_err(|e| says(&i.path, e))?;
    let (mut out, mut chars, mut count, mut full) = (String::new(), 0, 0, false);
    let show = Show { hidden: i.all, ignored: i.all };
    let failed = walk(&t.places, (dir, &spot.path), show, i.depth.unwrap_or(1).max(1), cx, &mut |f| {
        let path = f.path.display();
        let line = match f.kind() {
            FileType::Directory => format!("{path}/\n"),
            FileType::RegularFile => format!("{path}  {}\n", f.stat.st_size),
            FileType::Symlink => format!("{path} -> {}\n", readlinkat(f.dir, f.name, vec![]).unwrap_or_default().to_string_lossy()),
            _ => format!("{path}  (device, pipe or socket)\n"),
        };
        chars += line.chars().count();
        full = chars > ROOM || count == MAX_FOUND;
        if full {
            return ControlFlow::Break(());
        }
        count += 1;
        out.push_str(&line);
        ControlFlow::Continue(())
    })?;
    if full {
        let _ = writeln!(out, "[There is more. Only the first {count} are shown: list a folder inside, or use less depth.]");
    } else if count == 0 {
        out.push_str(if i.all { "[The folder is empty.]\n" } else { "[Nothing here, except perhaps hidden or ignored files. Set `all` to see them.]\n" });
    }
    unread(&mut out, failed);
    Ok(Output::text(out))
}

/// A pattern without a folder is meant for all folders.
fn pattern(p: &str) -> Result<GlobMatcher, String> {
    let p = p.strip_prefix("./").unwrap_or(p);
    if p.starts_with('/') || p.starts_with('~') || p.split('/').any(|s| s == "..") {
        return Err(format!("The pattern {p} must be relative. Give the folder as `path`."));
    }
    let p = if p.contains('/') { p.to_owned() } else { format!("**/{p}") };
    let made = GlobBuilder::new(&p).literal_separator(true).build();
    Ok(made.map_err(|e| format!("The pattern is wrong: {e}."))?.compile_matcher())
}
/// Whoever writes `.github/*` wants to see it.
fn names_hidden(p: &str) -> bool {
    p.split('/').any(|s| s.len() > 1 && s.starts_with('.'))
}

#[derive(Deserialize)]
struct GlobInput {
    pattern: String,
    #[serde(default = "here")]
    path: String,
    #[serde(default)]
    all: bool,
}
pub fn glob(t: &Inner, cx: &ToolCx, input: Value) -> Result<Output, String> {
    let i: GlobInput = text::input(input)?;
    let wanted = pattern(&i.pattern)?;
    let spot = folder(t, cx, &i.path)?;
    let dir = spot.folder().map_err(|e| says(&i.path, e))?;
    let mut found = vec![];
    let show = Show { hidden: i.all || names_hidden(&i.pattern), ignored: i.all };
    let failed = walk(&t.places, (dir, &spot.path), show, usize::MAX, cx, &mut |f| {
        if f.kind() != FileType::Directory && wanted.is_match(f.path) {
            found.push(((f.stat.st_mtime, f.stat.st_mtime_nsec), f.path.to_owned()));
        }
        ControlFlow::Continue(())
    })?;
    found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let (mut out, mut chars, mut count) = (String::new(), 0, 0);
    for (_, path) in &found {
        let line = t.places.show(&spot.path.join(path));
        chars += line.chars().count() + 1;
        if chars > ROOM || count == MAX_FOUND {
            break;
        }
        count += 1;
        out.push_str(&line);
        out.push('\n');
    }
    if found.is_empty() {
        out.push_str(if i.all { "[Nothing found.]\n" } else { "[Nothing found. Hidden and ignored files were left out; set `all` for them.]\n" });
    } else if count < found.len() {
        let _ = writeln!(out, "[The newest {count} of {}. Use a narrower pattern for the others.]", found.len());
    }
    unread(&mut out, failed);
    Ok(Output::text(out))
}

#[derive(Deserialize)]
struct GrepInput {
    pattern: String,
    #[serde(default = "here")]
    path: String,
    files: Option<String>,
    #[serde(default)]
    ignore_case: bool,
    #[serde(default)]
    context: usize,
    #[serde(default)]
    show: What,
    #[serde(default)]
    all: bool,
}
#[derive(Deserialize, Default, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
enum What {
    #[default]
    Lines,
    Names,
    Count,
}

pub fn grep(t: &Inner, cx: &ToolCx, input: Value) -> Result<Output, String> {
    let i: GrepInput = text::input(input)?;
    let files = i.files.as_deref().map(pattern).transpose()?;
    let regex = RegexMatcherBuilder::new().case_insensitive(i.ignore_case).multi_line(true).crlf(true).build(&i.pattern);
    let regex = regex.map_err(|e| format!("The regular expression is wrong: {e}\nPut a \\ before ( [ {{ . * + ? | if you mean the character itself."))?;
    let context = if i.show == What::Lines { i.context.min(20) } else { 0 };
    let searcher = SearcherBuilder::new()
        .line_terminator(LineTerminator::crlf())
        .line_number(true)
        .before_context(context)
        .after_context(context)
        .binary_detection(BinaryDetection::quit(0))
        .heap_limit(Some(64 << 20))
        .build();
    let mut g = Grep { regex, searcher, what: i.show, cx, until: Instant::now() + PATIENCE, out: String::new(), chars: 0, files: 0, unread: 0, over: None };

    let spot = t.places.find(&i.path, &cx.session, For::Reading)?;
    let mut failed = 0;
    match spot.kind() {
        Some(FileType::Directory) => {
            let dir = spot.folder().map_err(|e| says(&i.path, e))?;
            let show = Show { hidden: i.all || i.files.as_deref().is_some_and(names_hidden), ignored: i.all };
            failed = walk(&t.places, (dir, &spot.path), show, usize::MAX, cx, &mut |f: Found| {
                if f.kind() == FileType::RegularFile && files.as_ref().is_none_or(|w| w.is_match(f.path)) {
                    match open_file(f.dir, f.name) {
                        Ok(file) => g.file(file, &t.places.show(&spot.path.join(f.path))),
                        Err(_) => g.unread += 1,
                    }
                }
                if g.over.is_some() || Instant::now() > g.until { ControlFlow::Break(()) } else { ControlFlow::Continue(()) }
            })?;
        }
        Some(FileType::RegularFile) => {
            g.file(spot.open(&i.path)?, &t.places.show(&spot.path));
            if g.unread > 0 {
                return Err(format!("{} could not be searched.", i.path));
            }
        }
        None => return Err(format!("{} does not exist.", i.path)),
        Some(_) => return Err(special(&i.path)),
    }
    go_on(&cx.cancel)?;
    let late = Instant::now() > g.until;
    let mut out = g.out;
    if g.files == 0 && !late {
        out.push_str(if i.all { "[Nothing found.]\n" } else { "[Nothing found. Hidden and ignored files were left out; set `all` for them.]\n" });
    }
    if let Some(why) = g.over {
        let _ = writeln!(out, "[{why} Search in a smaller folder, use `files`, or a narrower expression.]");
    } else if late {
        let _ = writeln!(out, "[Stopped after {} seconds, so there may be more. Search in a smaller folder.]", PATIENCE.as_secs());
    }
    if g.unread > 0 {
        let _ = writeln!(out, "[{} files could not be read.]", g.unread);
    }
    unread(&mut out, failed);
    Ok(Output::text(out))
}

struct Grep<'a> {
    regex: RegexMatcher,
    searcher: Searcher,
    what: What,
    cx: &'a ToolCx,
    until: Instant,
    out: String,
    chars: usize,
    files: usize,
    unread: usize,
    /// Why nothing more fits.
    over: Option<&'static str>,
}
impl Grep<'_> {
    fn file(&mut self, file: File, path: &str) {
        let mut hits = Hits { regex: &self.regex, what: self.what, path, room: ROOM - self.chars, text: String::new(), chars: 0, count: 0, full: false };
        let r = Stops { file, cx: self.cx, until: self.until };
        if self.searcher.search_reader(&self.regex, r, &mut hits).is_err() && !self.cx.cancel.is_cancelled() && Instant::now() < self.until {
            self.unread += 1;
        }
        if hits.count == 0 {
            return;
        }
        let (text, full) = match self.what {
            What::Lines => (hits.text, hits.full),
            What::Names => (format!("{path}\n"), false),
            What::Count => (format!("{path}: {}\n", hits.count), false),
        };
        let chars = text.chars().count();
        if self.chars + chars > ROOM {
            self.over = Some("There is more, but not enough room for it.");
            return;
        }
        self.files += 1;
        self.chars += chars;
        self.out.push_str(&text);
        if full {
            self.over = Some("There is more, but not enough room for it.");
        }
    }
}

struct Hits<'a> {
    regex: &'a RegexMatcher,
    what: What,
    path: &'a str,
    room: usize,
    text: String,
    chars: usize,
    count: usize,
    full: bool,
}
impl Hits<'_> {
    /// `file:12:` for matches, `file-12-` for the lines around.
    fn add(&mut self, sign: char, number: Option<u64>, line: &[u8]) -> bool {
        const LONGEST: usize = 400;
        let line = line.trim_ascii_end();
        // Of a very long line, show the part around the match.
        let at = self.regex.find(line).ok().flatten().map_or(0, |m| m.start());
        let from = if line.len() > LONGEST { at.saturating_sub(100) } else { 0 };
        let part = String::from_utf8_lossy(&line[from..line.len().min(from + 4 * LONGEST)]).into_owned();
        let nice = text::start(&part, LONGEST);
        let (before, after) = (if from > 0 { "…" } else { "" }, if nice.len() < part.len() || from + 4 * LONGEST < line.len() { "…" } else { "" });
        self.push(&format!("{}{sign}{}{sign}{before}{nice}{after}\n", self.path, number.unwrap_or(0)))
    }
    fn push(&mut self, line: &str) -> bool {
        let chars = line.chars().count();
        self.full = self.chars + chars > self.room;
        if !self.full {
            self.chars += chars;
            self.text.push_str(line);
        }
        !self.full
    }
}
impl Sink for Hits<'_> {
    type Error = io::Error;
    fn matched(&mut self, _: &Searcher, m: &SinkMatch<'_>) -> io::Result<bool> {
        self.count += 1;
        Ok(match self.what {
            What::Lines => self.add(':', m.line_number(), m.bytes()),
            What::Names => false,
            What::Count => true,
        })
    }
    fn context(&mut self, _: &Searcher, c: &SinkContext<'_>) -> io::Result<bool> {
        Ok(self.add('-', c.line_number(), c.bytes()))
    }
    fn context_break(&mut self, _: &Searcher) -> io::Result<bool> {
        Ok(self.push("--\n"))
    }
}

/// Ends the search in a huge file.
struct Stops<'a> {
    file: File,
    cx: &'a ToolCx,
    until: Instant,
}
impl Read for Stops<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.cx.cancel.is_cancelled() || Instant::now() > self.until {
            return Err(io::Error::other("stopped"));
        }
        self.file.read(buf)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn patterns() {
        let is = |p: &str, f: &str| pattern(p).unwrap().is_match(Path::new(f));
        assert!(is("*.rs", "a.rs") && is("*.rs", "a/b.rs") && is("./*.rs", "a/b.rs"));
        assert!(is("src/*.rs", "src/a.rs") && !is("src/*.rs", "src/b/a.rs") && !is("src/*.rs", "x/src/a.rs"));
        assert!(is("src/**/*.{ts,tsx}", "src/a.ts") && is("src/**/*.{ts,tsx}", "src/a/b.tsx"));
        assert!(pattern("../*").is_err() && pattern("/etc/*").is_err() && pattern("[").is_err());
        assert!(names_hidden(".github/*") && names_hidden("a/.b") && !names_hidden("./a.b"));
    }
}
