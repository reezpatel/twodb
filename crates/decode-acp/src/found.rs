//! Skills, sub-agents and prompts in files, also in those made for Claude Code.
use crate::{files::{Reach, levels}, settings::Settings};
use agent_acp::Command;
use agent_core::{Effort, Skill, SubAgent};
use serde_json::{Map, Value};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

/// In bytes, for one file.
const FILE: usize = 200_000;
/// In characters. Results of tools are cut at 20,000.
const SKILL: usize = 18_000;
const DESCRIPTION: usize = 1500;
/// Of each kind. Every session pays for their descriptions.
const MOST: usize = 200;

/// The folders of each kind, the nearest first.
#[derive(Default)]
pub struct Places {
    skills: Vec<Dir>,
    agents: Vec<Dir>,
    prompts: Vec<Dir>,
    /// Single folders with a skill, after all others.
    more: Vec<PathBuf>,
    /// What is really in here is not used if it is found elsewhere.
    hidden: Option<PathBuf>,
}
struct Dir {
    path: PathBuf,
    reach: Reach,
    /// Of prompts and skills together, as both become commands.
    rank: usize,
}
impl Places {
    /// Those of the project, then those of the user, if they may be read, then those of the settings.
    pub fn new(folder: &Path, home: Option<PathBuf>, reach: &Reach, s: &Settings) -> Self {
        let mut p = Places::default();
        for (n, level) in levels(folder, reach).into_iter().chain(home).enumerate() {
            let dir = |sub: &str, last| Dir { path: level.join(sub), reach: reach.clone(), rank: n * 2 + last as usize };
            p.skills.extend([".agents/skills", ".claude/skills"].map(|d| dir(d, false)));
            p.agents.extend([".agents/agents", ".claude/agents"].map(|d| dir(d, false)));
            p.prompts.push(dir(".claude/commands", true));
        }
        // Whoever wrote the settings may name any folder.
        let free = |all: &[PathBuf], last: bool| -> Vec<Dir> {
            all.iter().map(|path| Dir { path: path.clone(), reach: Reach::default(), rank: usize::MAX - !last as usize }).collect()
        };
        p.skills.extend(free(&s.skills, false));
        p.agents.extend(free(&s.agents, false));
        p.prompts.extend(free(&s.prompts, true));
        p
    }
    /// Skills that the client has for this session. The home folder may have links to all of its skills, also to some that are for others.
    pub fn with(mut self, skills: Vec<PathBuf>, hidden: Option<PathBuf>) -> Self {
        (self.more, self.hidden) = (skills, hidden.and_then(|h| h.canonicalize().ok()));
        self
    }
}

#[derive(Default)]
pub struct Found {
    pub skills: Vec<Skill>,
    pub agents: Vec<Kind>,
    pub commands: Vec<Command>,
}
/// A sub-agent. Which tools and models there are is only known later.
#[derive(Default)]
pub struct Kind {
    /// For the notes.
    pub from: String,
    pub name: String,
    pub description: String,
    pub text: String,
    pub model: Option<String>,
    pub effort: Option<Effort>,
    pub tools: Option<Vec<String>>,
    pub not: Vec<String>,
}

/// `commands`: whether commands can run at all.
pub fn find(places: &Places, commands: bool, notes: &mut Vec<String>) -> Found {
    let mut r = Reading { notes };
    let mut out = Found::default();
    let mut prompts: Vec<(usize, Command)> = vec![];
    let (mut skills, mut agents, mut seen) = (HashSet::new(), HashSet::new(), HashSet::new());
    let mut found = vec![];
    for (n, dir) in unique(&places.skills).enumerate() {
        let hidden = |p: &Path| places.hidden.as_ref().is_some_and(|h| p.canonicalize().is_ok_and(|p| p.starts_with(h)));
        let here = r.entries(&dir.path, &dir.reach).into_iter().filter(|(_, p)| p.is_dir() && !hidden(p));
        found.extend(here.map(|(name, path)| (n, dir.rank, &dir.reach, name, path)));
    }
    let free = Reach::default();
    for path in &places.more {
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        found.push((usize::MAX, usize::MAX - 1, &free, name, path.clone()));
    }
    let mut here = (0, HashSet::new());
    for (n, rank, reach, name, path) in found {
        if here.0 != n {
            here = (n, HashSet::new());
        }
        let Some(s) = r.skill(&name, &path, reach) else { continue };
        if !r.first(&mut skills, &mut here.1, &s.name, &s.file.path) {
            continue;
        }
        if s.file.flag("user-invocable", true) {
            let hint = s.file.text("argument-hint").or_else(|| Some("what to do".into()));
            let prompt = s.file.prompt(&s.text, commands);
            prompts.push((rank, Command { name: s.name.clone(), description: s.file.description(), hint, prompt }));
        }
        if !s.file.flag("disable-model-invocation", false) {
            out.skills.push(s.ready());
        }
    }
    for dir in unique(&places.agents) {
        let mut here = HashSet::new();
        for (name, path) in r.entries(&dir.path, &dir.reach).into_iter().filter(|(n, _)| n.ends_with(".md")) {
            // Without anything at the top, it is another text, e.g. a `README.md`.
            let Some(file) = r.file(&path, &dir.reach).filter(|f| !f.top.is_empty()) else { continue };
            let name = file.name().unwrap_or_else(|| name.trim_end_matches(".md").into());
            if r.first(&mut agents, &mut here, &name, &path) {
                out.agents.push(file.into_kind(name, r.notes));
            }
        }
    }
    for dir in unique(&places.prompts) {
        for (name, path) in r.below(&dir.path, &dir.reach, "", 0) {
            let Some(file) = r.file(&path, &dir.reach) else { continue };
            if seen.insert(name.clone()) {
                let prompt = file.prompt(&file.body, commands);
                let hint = file.text("argument-hint").or_else(|| (prompt.contains("$ARGUMENTS") || prompt.contains("$1")).then(|| "arguments".into()));
                prompts.push((dir.rank, Command { name, description: file.description(), hint, prompt }));
            }
        }
    }
    prompts.sort_by_key(|(rank, _)| *rank);
    let mut names = HashSet::new();
    out.commands = prompts.into_iter().map(|(_, c)| c).filter(|c| names.insert(c.name.clone())).collect();
    r.not_too_many(&mut out.skills, "skills");
    r.not_too_many(&mut out.agents, "sub-agents");
    r.not_too_many(&mut out.commands, "commands");
    out
}
/// Those in these folders, for a sub-agent.
pub fn skills(all: &[PathBuf], notes: &mut Vec<String>) -> Vec<Skill> {
    let mut r = Reading { notes };
    let one = |path: &PathBuf| r.skill(&path.file_name().unwrap_or_default().to_string_lossy(), path, &Reach::default()).map(OneSkill::ready);
    all.iter().filter_map(one).collect()
}
struct OneSkill {
    name: String,
    text: String,
    file: Text,
}
impl OneSkill {
    fn ready(self) -> Skill {
        Skill { name: self.name, description: self.file.description(), text: cut(self.text, &self.file.path) }
    }
}
/// The home folder can also be the folder of the session.
fn unique(all: &[Dir]) -> impl Iterator<Item = &Dir> {
    let mut seen = HashSet::new();
    all.iter().filter(move |d| seen.insert(d.path.canonicalize().unwrap_or_else(|_| d.path.clone())))
}
fn cut(text: String, path: &Path) -> String {
    match text.char_indices().nth(SKILL) {
        None => text,
        Some((end, _)) => format!("{}\n\n[This is only the start. The rest is in {}. Use `read` for it.]", &text[..end], path.display()),
    }
}

struct Reading<'a> {
    notes: &'a mut Vec<String>,
}
impl Reading<'_> {
    fn skill(&mut self, name: &str, folder: &Path, reach: &Reach) -> Option<OneSkill> {
        let file = self.file(&folder.join("SKILL.md"), reach)?;
        Some(OneSkill { name: file.name().unwrap_or_else(|| name.into()), text: file.with_neighbours(folder, reach), file })
    }
    /// Name and path of what is in a folder, sorted. Empty if it is not there.
    fn entries(&mut self, dir: &Path, reach: &Reach) -> Vec<(String, PathBuf)> {
        if !dir.exists() {
            return vec![];
        }
        if !reach.covers(dir) {
            self.notes.push(format!("{} was not read: it is outside of the folder.", dir.display()));
            return vec![];
        }
        let mut all: Vec<_> = match fs::read_dir(dir) {
            Ok(all) => all.flatten().map(|e| (e.file_name().to_string_lossy().into_owned(), e.path())).filter(|(n, _)| !n.starts_with('.')).collect(),
            Err(e) => {
                self.notes.push(format!("{} was not read: {e}.", dir.display()));
                vec![]
            }
        };
        all.sort();
        all
    }
    /// Prompts, with the names of their folders: `git:commit`.
    fn below(&mut self, dir: &Path, reach: &Reach, before: &str, depth: usize) -> Vec<(String, PathBuf)> {
        let mut out = vec![];
        for (name, path) in self.entries(dir, reach) {
            if path.is_dir() && depth < 4 {
                out.extend(self.below(&path, reach, &format!("{before}{name}:"), depth + 1));
            } else if let Some(name) = name.strip_suffix(".md") {
                out.push((format!("{before}{}", one_word(name)), path));
            }
        }
        out
    }
    fn file(&mut self, path: &Path, reach: &Reach) -> Option<Text> {
        let read = match reach.read(path, FILE) {
            Ok(None) => return None,
            Ok(Some((_, false))) => Err("it is too long".into()),
            Ok(Some((text, true))) => split(&text),
            Err(e) => Err(e.to_string()),
        };
        match read {
            Ok((top, body)) => Some(Text { path: path.into(), top, body }),
            Err(why) => {
                self.notes.push(format!("{} was not read: {why}.", path.display()));
                None
            }
        }
    }
    /// Two with the same name in different folders are wanted: the nearer one counts. In one folder they are a mistake.
    fn first(&mut self, all: &mut HashSet<String>, here: &mut HashSet<String>, name: &str, path: &Path) -> bool {
        if !here.insert(name.into()) {
            self.notes.push(format!("{} is not used: there is another one with the name `{name}`.", path.display()));
        }
        all.insert(name.into())
    }
    fn not_too_many<T>(&mut self, all: &mut Vec<T>, what: &str) {
        if all.len() > MOST {
            self.notes.push(format!("There are {} {what}. Only {MOST} are used.", all.len()));
            all.truncate(MOST);
        }
    }
}

struct Text {
    path: PathBuf,
    /// What stands between `---` at the start.
    top: Map<String, Value>,
    body: String,
}
impl Text {
    fn text(&self, key: &str) -> Option<String> {
        let text = match self.top.get(key)? {
            Value::String(s) => s.trim().to_owned(),
            Value::Number(n) => n.to_string(),
            // `[file] [format]` is a list for YAML.
            Value::Array(all) => format!("[{}]", all.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("] [")),
            _ => return None,
        };
        (!text.is_empty()).then_some(text)
    }
    fn flag(&self, key: &str, usual: bool) -> bool {
        match self.top.get(key) {
            Some(Value::Bool(b)) => *b,
            Some(Value::String(s)) => s.eq_ignore_ascii_case("true"),
            _ => usual,
        }
    }
    /// A list, or a text with commas, but not those between brackets as in `Bash(a, b), Read`.
    fn list(&self, key: &str) -> Option<Vec<String>> {
        let all: Vec<String> = match self.top.get(key)? {
            Value::Array(all) => all.iter().filter_map(Value::as_str).map(Into::into).collect(),
            Value::String(s) => {
                let mut deep = 0;
                let split = s.split(|c| {
                    deep += (c == '(') as i32 - (c == ')') as i32;
                    c == ',' && deep <= 0
                });
                split.map(Into::into).collect()
            }
            _ => return None,
        };
        Some(all.iter().map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()).collect())
    }
    fn name(&self) -> Option<String> {
        self.text("name").map(|n| one_word(&n))
    }
    fn description(&self) -> String {
        let first = || self.body.lines().map(|l| l.trim_start_matches('#').trim()).find(|l| !l.is_empty()).unwrap_or("(no description)").to_owned();
        let mut out = self.text("description").unwrap_or_else(first);
        if let Some(when) = self.text("when_to_use") {
            out = format!("{out} {when}");
        }
        // In one line, as it is part of a list.
        let out = out.split_whitespace().collect::<Vec<_>>().join(" ");
        if out.chars().count() > DESCRIPTION { out.chars().take(DESCRIPTION).chain(['…']).collect() } else { out }
    }
    /// As a command of ours, where `$1` is the first argument.
    fn prompt(&self, text: &str, commands: bool) -> String {
        let mut out = (0..9).fold(text.to_owned(), |t, n| t.replace(&format!("$ARGUMENTS[{n}]"), &format!("${}", n + 1)));
        // Newer files for Claude Code count from 0, older ones from 1. Only `$0` tells which one it is.
        if text.contains("$0") {
            out = (0..9).rev().fold(text.to_owned(), |t, n| t.replace(&format!("${n}"), &format!("${}", n + 1)).replace(&format!("$ARGUMENTS[{n}]"), &format!("${}", n + 1)));
        }
        let mut names: Vec<_> = self.words("arguments").into_iter().take(9).enumerate().collect();
        names.sort_by_key(|(_, name)| std::cmp::Reverse(name.len()));
        for (n, name) in names {
            out = out.replace(&format!("${name}"), &format!("${}", n + 1));
        }
        // Claude Code runs them itself.
        if commands && (out.contains("!`") || out.contains("```!")) {
            out.push_str("\n\n[Where this text says !`command`, the output of that command belongs there. Run it yourself first.]");
        }
        out
    }
    /// A list, or a text with spaces.
    fn words(&self, key: &str) -> Vec<String> {
        self.list(key).unwrap_or_default().iter().flat_map(|s| s.split_whitespace()).map(Into::into).collect()
    }
    /// The text of a skill, and where its other files are.
    fn with_neighbours(&self, dir: &Path, reach: &Reach) -> String {
        let text = self.body.replace("${CLAUDE_SKILL_DIR}", &dir.display().to_string());
        let mut others: Vec<String> = fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.file_name() != "SKILL.md")
            .map(|e| format!("{}{}", e.file_name().to_string_lossy(), if e.path().is_dir() { "/" } else { "" })).collect();
        if others.is_empty() || !reach.covers(dir) {
            return text;
        }
        others.sort();
        let more = if others.len() > 30 { ", .." } else { "" };
        others.truncate(30);
        format!("[The files of this skill are in {}: {}{more}. Paths in the text start there.]\n\n{text}", dir.display(), others.join(", "))
    }
    fn into_kind(self, name: String, notes: &mut Vec<String>) -> Kind {
        let effort = self.text("effort").and_then(|e| match e.to_lowercase().as_str() {
            "off" | "none" => Some(Effort::Off),
            "low" => Some(Effort::Low),
            "medium" => Some(Effort::Medium),
            "high" => Some(Effort::High),
            "max" | "xhigh" => Some(Effort::Max),
            _ => {
                notes.push(format!("{}: the effort `{e}` is not known.", self.path.display()));
                None
            }
        });
        let mut text = self.body.trim().to_owned();
        if let Some(skills) = self.list("skills").filter(|s| !s.is_empty()) {
            text.push_str(&format!("\n\nBefore you begin, read these skills with `read_skill`: {}.", skills.join(", ")));
        }
        let model = self.text("model").filter(|m| m != "inherit");
        let (description, tools) = (self.description(), self.list("tools"));
        Kind { name, description, text, model, effort, tools, not: self.list("disallowedTools").unwrap_or_default(), from: self.path.display().to_string() }
    }
}
fn one_word(name: &str) -> String {
    name.split_whitespace().collect::<Vec<_>>().join("-")
}

/// The part between `---` at the start, and the rest.
fn split(text: &str) -> Result<(Map<String, Value>, String), String> {
    let mut lines = text.split_inclusive('\n');
    if lines.next().is_none_or(|l| l.trim_end() != "---") {
        return Ok((Map::new(), text.into()));
    }
    let start = text.find('\n').map_or(text.len(), |i| i + 1);
    let mut end = start;
    for line in lines {
        if line.trim_end() == "---" {
            let body = text[end + line.len()..].trim_start_matches(['\r', '\n']);
            return Ok((yaml(&text[start..end])?, body.into()));
        }
        end += line.len();
    }
    Err("the part at the top has no end. It ends with a line `---`".into())
}
fn yaml(text: &str) -> Result<Map<String, Value>, String> {
    if text.trim().is_empty() {
        return Ok(Map::new());
    }
    // `y` and `on` are words here.
    let read = |text: &str| serde_saphyr::from_str_with_options(text, serde_saphyr::options! { strict_booleans: true });
    let error = match read(text) {
        Ok(map) => return Ok(map),
        Err(e) => e,
    };
    // Many write `description: Use it so: ..`, which is no YAML. Then each line that begins with a word and `: ` is taken as it is.
    let quoted: String = text.lines().map(|l| match l.split_once(": ") {
        Some((key, v)) if !key.is_empty() && key.chars().all(|c| c.is_alphanumeric() || "-_".contains(c)) && !v.trim().starts_with(['"', '\'', '[', '{', '|', '>']) => {
            format!("{key}: {}\n", Value::from(v.trim()))
        }
        _ => format!("{l}\n"),
    }).collect();
    read(&quoted).map_err(|_| {
        let place = error.location().map(|l| format!(" in line {}", l.line() + 1)).unwrap_or_default();
        format!("the part at the top is no YAML{place}")
    })
}

/// What a sub-agent can get.
#[derive(Clone, Copy)]
pub struct Offer<'a> {
    pub tools: &'a [String],
    /// Other names for models, from the settings.
    pub names: &'a HashMap<String, String>,
    /// Empty if they are not known.
    pub models: &'a [String],
}
impl Kind {
    pub fn wants_model(&self) -> bool {
        self.model.is_some()
    }
    /// `more` is added to its instructions.
    pub fn ready(self, o: &Offer, more: &str, notes: &mut Vec<String>) -> SubAgent {
        let mut tell = |text: String| notes.push(format!("{}: {text}", self.from));
        let mut pick = |names: &[String]| {
            let mut out = vec![];
            for name in names {
                let (plain, only) = name.split_once('(').map_or((name.as_str(), false), |(n, _)| (n.trim(), true));
                match tools(plain, o.tools) {
                    Some(found) => out.extend(found),
                    None => tell(format!("the tool `{plain}` does not exist here.")),
                }
                if only {
                    tell(format!("`{name}` cannot be limited here. It counts as the whole tool."));
                }
            }
            out
        };
        let mut allowed = self.tools.as_deref().map(&mut pick);
        if !self.not.is_empty() {
            let not = pick(&self.not);
            allowed = Some(allowed.unwrap_or_else(|| o.tools.to_vec()).into_iter().filter(|t| !not.contains(t)).collect());
        }
        let model = self.model.as_ref().and_then(|m| {
            let found = model(m, o);
            if found.is_none() {
                tell(format!("the model `{m}` is not known, so it uses the one of the session. `model_names` in the settings can say what is meant."));
            }
            found
        });
        let instructions = format!("{}\n\n{more}", self.text).trim().to_owned();
        SubAgent { name: self.name, description: self.description, instructions, model, effort: self.effort, tools: allowed, ..SubAgent::default() }
    }
}
/// The id of a model, if it is sure what is meant. Another model than the one that was asked for is never taken in silence.
fn model(name: &str, o: &Offer) -> Option<String> {
    if let Some(id) = o.names.get(name) {
        return Some(id.clone());
    }
    if o.models.iter().any(|m| m == name) {
        return Some(name.into());
    }
    // TwoRouter has the name of the connection before it.
    let mut same = o.models.iter().filter(|m| m.rsplit_once('/').is_some_and(|(_, m)| m == name));
    if let (Some(id), None) = (same.next(), same.next()) {
        return Some(id.clone());
    }
    let short = ["sonnet", "opus", "haiku", "fable", "best", "default", "opusplan"].contains(&name) || name.contains('[');
    (o.models.is_empty() && !short).then(|| name.into())
}
/// Our names for a tool, also of Claude Code. `None`: there is no such tool. Those of the loop itself, e.g. for steps and sub-agents, are
/// always there, and so are not in the list.
pub fn tools(name: &str, all: &[String]) -> Option<Vec<String>> {
    let ours: &[&str] = match name {
        "*" => return Some(all.to_vec()),
        "Read" => &["read"],
        "Write" => &["write"],
        "Edit" | "MultiEdit" => &["edit"],
        "Bash" => &["shell"],
        "Grep" => &["grep"],
        "Glob" => &["glob", "list"],
        "LS" => &["list"],
        "WebFetch" => &["fetch"],
        "Agent" | "Task" | "TaskCreate" | "TaskGet" | "TaskList" | "TaskOutput" | "TaskStop" | "TaskUpdate" | "TodoRead" | "TodoWrite" | "Skill"
        | "SendMessage" | "AskUserQuestion" | "BashOutput" | "KillBash" | "KillShell" | "ExitPlanMode" => return Some(vec![]),
        _ => &[],
    };
    if !ours.is_empty() {
        return Some(ours.iter().map(|t| t.to_string()).filter(|t| all.contains(t)).collect());
    }
    // All tools of a server: `mcp__github`, `mcp__github__*`, `mcp__*`.
    let server = name.strip_suffix('*').unwrap_or(name).trim_end_matches('_');
    let found: Vec<String> = all.iter().filter(|t| *t == name || server.starts_with("mcp") && t.starts_with(&format!("{server}__"))).cloned().collect();
    (!found.is_empty()).then_some(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: PathBuf, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }
    fn names(all: &[&str]) -> Vec<String> {
        all.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn the_part_at_the_top() {
        let top = |t: &str| split(t).map(|(m, b)| (serde_json::to_string(&std::collections::BTreeMap::from_iter(m)).unwrap(), b));
        assert_eq!(top("---\r\na: 1\r\nb: [x, y]\r\n---\r\n\r\nText").unwrap(), (r#"{"a":1,"b":["x","y"]}"#.into(), "Text".into()));
        // As many people write it, though it is wrong.
        let odd = "---\nname: x\ndescription: Use it so: when \"needed\" #1\ntools:\n  - Read\n---\nT";
        assert_eq!(top(odd).unwrap().0, r##"{"description":"Use it so: when \"needed\" #1","name":"x","tools":["Read"]}"##);
        assert_eq!(top("---\ntext: >\n  a\n  b\n---").unwrap().0, r#"{"text":"a b\n"}"#);
        assert_eq!(top("--- x\na").unwrap(), ("{}".into(), "--- x\na".into()));
        assert!(top("---\na: 1\n").unwrap_err().contains("no end"));
        assert!(top("---\na: 1\nb: [\n---\n").unwrap_err().contains("no YAML"));
        assert!(top("---\n- a\n---\n").is_err());
    }

    #[test]
    fn the_nearest_wins() {
        let dir = tempfile::tempdir().unwrap();
        let (home, top) = (dir.path().join("home"), dir.path().join("top"));
        let folder = top.join("sub");
        fs::create_dir_all(top.join(".git")).unwrap();
        fs::create_dir_all(&folder).unwrap();
        write(home.join(".claude/skills/one/SKILL.md"), "---\nname: one\ndescription: home\n---\nhome");
        write(home.join(".claude/skills/two/SKILL.md"), "# Second\nhome");
        write(top.join(".agents/skills/x/SKILL.md"), "---\nname: one\ndescription: top\nwhen_to_use: always\n---\nIn ${CLAUDE_SKILL_DIR}");
        write(top.join(".agents/skills/x/run.sh"), "");
        write(top.join(".claude/skills/a/SKILL.md"), "---\ndisable-model-invocation: true\nargument-hint: [file]\n---\nDo $ARGUMENTS[0]");
        write(top.join(".claude/skills/b/SKILL.md"), "---\nuser-invocable: false\n---\nb");
        write(top.join(".claude/skills/c/SKILL.md"), "---\nname: b\n---\nc");
        write(top.join(".claude/skills/bad/SKILL.md"), "---\nname: x\n");
        write(folder.join(".claude/commands/two.md"), "nearer than the skill");
        write(folder.join(".claude/commands/git/save it.md"), "See !`git status` $1");
        write(home.join(".claude/commands/one.md"), "farther than the skill");
        write(home.join(".claude/agents/README.md"), "no agent");
        write(home.join(".claude/agents/rev.md"), "---\nname: reviewer\ndescription: r\ntools: Read, Bash(git diff, git log), Nope\nmodel: sonnet\nskills: one\n---\nBody");
        let mut notes = vec![];
        let reach = Reach::default();
        write(dir.path().join("own/one/SKILL.md"), "farthest");
        write(dir.path().join("own/five/SKILL.md"), "---\narguments: file fi\n---\n$file $fi $0 $1");
        let s = Settings { skills: vec![dir.path().join("own")], ..Default::default() };
        let f = find(&Places::new(&folder, Some(home), &reach, &s), true, &mut notes);
        let skills: Vec<_> = f.skills.iter().map(|s| (s.name.as_str(), s.description.as_str())).collect();
        assert_eq!(skills, [("one", "top always"), ("b", "b"), ("two", "Second"), ("five", "$file $fi $0 $1")]);
        let x = top.join(".agents/skills/x");
        assert_eq!(f.skills[0].text, format!("[The files of this skill are in {0}: run.sh. Paths in the text start there.]\n\nIn {0}", x.display()));
        let commands: Vec<_> = f.commands.iter().map(|c| (c.name.as_str(), c.hint.as_deref(), c.prompt.split('\n').next().unwrap())).collect();
        assert_eq!(commands[..3], [("git:save-it", Some("arguments"), "See !`git status` $1"), ("two", None, "nearer than the skill"), ("one", Some("what to do"), commands[2].2)]);
        assert_eq!((commands[3], commands[4].2, commands.len()), (("a", Some("[file]"), "Do $1"), "$1 $2 $1 $2", 5));
        assert!(f.commands[0].prompt.contains("Run it yourself"));
        assert_eq!(notes.len(), 2, "{notes:?}");
        assert!(notes[0].contains("bad") && notes[1].contains("another one"));

        notes.clear();
        let tools = names(&["read", "list", "shell"]);
        let o = Offer { tools: &tools, names: &HashMap::new(), models: &[] };
        let a = f.agents.into_iter().next().unwrap().ready(&o, "More", &mut notes);
        assert_eq!((a.name.as_str(), a.tools, a.model), ("reviewer", Some(names(&["read", "shell"])), None));
        assert_eq!(a.instructions, "Body\n\nBefore you begin, read these skills with `read_skill`: one.\n\nMore");
        assert_eq!(notes.len(), 3, "{notes:?}");
    }

    #[test]
    fn which_tools_and_models() {
        let all = names(&["read", "shell", "mcp__git__log", "mcp__git__diff", "mcp__github__log"]);
        let t = |n: &str| tools(n, &all).map(|t| t.join(" "));
        assert_eq!(t("mcp__git").as_deref(), Some("mcp__git__log mcp__git__diff"));
        assert_eq!(t("mcp__git__*"), t("mcp__git"));
        assert_eq!(t("mcp__git__log").as_deref(), Some("mcp__git__log"));
        assert_eq!(t("mcp__*").unwrap().split(' ').count(), 3);
        assert_eq!((t("Task").as_deref(), t("read").as_deref(), t("sh"), t("")), (Some(""), Some("read"), None, None));

        let (named, models) = (HashMap::from([("sonnet".to_string(), "x/s".to_string())]), names(&["a/m", "b/m", "a/n", "plain"]));
        let known = Offer { tools: &[], names: &named, models: &models };
        let not = Offer { tools: &[], names: &named, models: &[] };
        let m = |n, o| model(n, o);
        assert_eq!((m("sonnet", &known).as_deref(), m("n", &known).as_deref(), m("plain", &known).as_deref()), (Some("x/s"), Some("a/n"), Some("plain")));
        assert_eq!((m("m", &known), m("opus", &known), m("opus", &not), m("gpt", &not).as_deref()), (None, None, None, Some("gpt")));
    }

    #[test]
    fn only_in_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().canonicalize().unwrap().join("in");
        write(dir.path().join("out/s/SKILL.md"), "secret");
        fs::create_dir_all(folder.join(".agents")).unwrap();
        std::os::unix::fs::symlink("../../out", folder.join(".agents/skills")).unwrap();
        write(folder.join(".claude/skills/x/a"), "");
        std::os::unix::fs::symlink("../../../../out/s/SKILL.md", folder.join(".claude/skills/x/SKILL.md")).unwrap();
        let (reach, mut notes) = (Reach { only: Some(folder.clone()) }, vec![]);
        let f = find(&Places::new(&folder, None, &reach, &Settings::default()), false, &mut notes);
        assert!(f.skills.is_empty() && f.commands.is_empty());
        assert_eq!(notes.len(), 2, "{notes:?}");
    }
}
