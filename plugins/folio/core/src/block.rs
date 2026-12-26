//! What is in a block. Everything here comes from outside, so nothing is believed.
use crate::{invalid, limit};
use folio_api::*;
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};
use twodb_contract::prelude::*;

pub const DEEPEST: u32 = 8;
const TEXT: usize = 100_000;
/// With all marks and links.
const CONTENT: usize = 300_000;
const LINK: usize = 4_000;
const SQL: usize = 50_000;
pub const KINDS: [&str; 15] = ["text", "heading", "bullet", "number", "todo", "toggle", "quote", "callout", "code", "divider", "image", "file", "page", "database", "sql"];
/// In the order in which they are saved.
const MARKS: [&str; 5] = ["bold", "italic", "underline", "strike", "code"];

fn wrong(text: impl Into<String>) -> Error {
    Error::new("folio.block", text.into())
}

/// The fields of an object that still have to be looked at. What is left over is refused.
struct Fields<'a>(&'a str, Map<String, Value>);
impl<'a> Fields<'a> {
    fn of(what: &'a str, v: Value) -> Result<Self> {
        match v {
            Value::Object(o) => Ok(Fields(what, o)),
            _ => Err(wrong(format!("The content of \"{what}\" must be an object."))),
        }
    }
    fn missing(&self, name: &str) -> Error {
        wrong(format!("\"{}\" needs a \"{name}\" of the right type.", self.0))
    }
    fn text(&mut self, name: &str) -> Result<String> {
        match self.1.remove(name) {
            Some(Value::String(s)) => Ok(s),
            _ => Err(self.missing(name)),
        }
    }
    fn number(&mut self, name: &str, from: u64, to: u64) -> Result<u64> {
        self.1.remove(name).and_then(|v| v.as_u64()).filter(|n| (from..=to).contains(n)).ok_or_else(|| self.missing(name))
    }
    fn id<T>(&mut self, name: &str) -> Result<Id<T>> {
        self.text(name)?.parse().map_err(|_| self.missing(name))
    }
    fn end(self) -> Result<()> {
        match self.1.keys().next() {
            // The name can be anything, so only its start is repeated.
            Some(k) => Err(wrong(format!("\"{}\" has no field \"{}\".", self.0, k.chars().take(40).collect::<String>()))),
            None => Ok(()),
        }
    }
}

/// Text without control characters. New lines and tabs stay.
pub(crate) fn clean(text: &str) -> String {
    text.replace("\r\n", "\n").chars().map(|c| if matches!(c, '\r' | '\u{2028}' | '\u{2029}') { '\n' } else { c }).filter(|c| !c.is_control() || matches!(c, '\n' | '\t')).collect()
}

/// Only addresses that a browser opens without running anything.
pub(crate) fn link(text: &str) -> Result<String> {
    let t = text.trim();
    let scheme = t.split(':').next().unwrap_or_default().to_ascii_lowercase();
    let rest = t.get(scheme.len() + 1..).unwrap_or_default();
    let fine = match &*scheme {
        "http" | "https" => rest.strip_prefix("//").is_some_and(|r| !r.is_empty() && !r.starts_with('/')),
        "mailto" | "tel" => !rest.is_empty(),
        _ => false,
    };
    // Browsers leave out new lines and tabs, so `java\nscript:` would be another address than the one that was looked at.
    if !fine || t.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(wrong("A link starts with http://, https://, mailto: or tel:, and has no spaces."));
    }
    if t.len() > LINK { Err(limit(format!("A link has at most {LINK} letters."))) } else { Ok(t.to_string()) }
}

/// The pieces, joined where they look the same.
fn pieces(v: Option<Value>, kind: &str) -> Result<Value> {
    let Some(Value::Array(all)) = v else { return Err(wrong(format!("\"{kind}\" needs a list \"text\"."))) };
    let mut out: Vec<Value> = vec![];
    for piece in all {
        let mut f = Fields::of("a piece of text", piece)?;
        if let Some(b) = f.1.remove("break") {
            if b != Value::Bool(true) {
                return Err(wrong("\"break\" is always true."));
            }
            f.end()?;
            out.push(json!({ "break": true }));
            continue;
        }
        if f.1.contains_key("page") {
            let page: Id<Page> = f.id("page")?;
            f.end()?;
            out.push(json!({ "page": page }));
            continue;
        }
        let text = clean(&f.text("text")?);
        let given = match f.1.remove("marks") {
            None => vec![],
            Some(Value::Array(m)) => m,
            Some(_) => return Err(wrong("\"marks\" is a list.")),
        };
        let marks: Vec<_> = MARKS.into_iter().filter(|m| given.iter().any(|g| g == m)).collect();
        if marks.len() != given.len() {
            return Err(wrong("Marks are bold, italic, underline, strike and code, each at most once."));
        }
        let to = match f.1.remove("link") {
            None => None,
            Some(Value::String(l)) => Some(link(&l)?),
            Some(_) => return Err(wrong("\"link\" is a text.")),
        };
        f.end()?;
        for (i, part) in text.split('\n').enumerate() {
            if i > 0 {
                out.push(json!({ "break": true }));
            }
            if part.is_empty() {
                continue;
            }
            let mut new = Map::from_iter([("text".to_string(), Value::from(part))]);
            if !marks.is_empty() {
                new.insert("marks".into(), json!(marks));
            }
            if let Some(l) = &to {
                new.insert("link".into(), json!(l));
            }
            match out.last_mut() {
                Some(Value::Object(last)) if last.contains_key("text") && last.get("marks") == new.get("marks") && last.get("link") == new.get("link") => {
                    if let Some(Value::String(s)) = last.get_mut("text") {
                        s.push_str(part);
                    }
                }
                _ => out.push(Value::Object(new)),
            }
        }
    }
    Ok(Value::Array(out))
}

/// Checks the content of a block and brings it into its only form, so the same text always is the same JSON. Whether pages, files and
/// databases in it exist is for the caller to find out, see [`links`].
pub fn normal(kind: &str, depth: u32, content: Value) -> Result<Value> {
    if depth > DEEPEST {
        return Err(wrong(format!("A block is moved in at most {DEEPEST} times.")));
    }
    // Before anything is copied. It is only an estimate, as the exact size is checked below.
    if size(&content, 0) > 2 * CONTENT {
        return Err(too_long());
    }
    if !KINDS.contains(&kind) {
        return Err(wrong("There is no such kind of block."));
    }
    let mut f = Fields::of(kind, content)?;
    let new = match kind {
        "text" | "bullet" | "number" | "toggle" | "quote" => json!({ "text": pieces(f.1.remove("text"), kind)? }),
        "heading" => json!({ "text": pieces(f.1.remove("text"), kind)?, "level": f.number("level", 1, 3)? }),
        "todo" => {
            let done = f.1.remove("done").and_then(|d| d.as_bool()).ok_or_else(|| f.missing("done"))?;
            json!({ "text": pieces(f.1.remove("text"), kind)?, "done": done })
        }
        "callout" => json!({ "text": pieces(f.1.remove("text"), kind)?, "icon": crate::icon(&f.text("icon")?)? }),
        "code" => {
            let language = f.text("language")?;
            if language.len() > 40 || !language.chars().all(|c| c.is_ascii_alphanumeric() || "+-#._ ".contains(c)) {
                return Err(wrong("This is no name of a language."));
            }
            json!({ "code": clean(&f.text("code")?), "language": language })
        }
        "divider" => json!({}),
        "image" | "file" => {
            let mut new = json!({ "file": f.id::<Attached>("file")?, "name": crate::file_name(&f.text("name")?)? });
            if kind == "image" && f.1.contains_key("width") {
                new["width"] = f.number("width", 10, 100)?.into();
            }
            new
        }
        "page" => json!({ "page": f.id::<Page>("page")? }),
        "database" => {
            let mut new = json!({ "database": f.id::<Database>("database")? });
            if f.1.contains_key("view") {
                new["view"] = json!(f.id::<View>("view")?);
            }
            new
        }
        "sql" => {
            let sql = clean(&f.text("sql")?);
            if sql.len() > SQL {
                return Err(limit("A query has at most 50 KB."));
            }
            json!({ "sql": sql, "title": crate::title(&f.text("title")?)? })
        }
        _ => return Err(wrong("There is no such kind of block.")),
    };
    f.end()?;
    if text(kind, &new, &|_| None).len() > TEXT || new.to_string().len() > CONTENT { Err(too_long()) } else { Ok(new) }
}
fn too_long() -> Error {
    limit("A block has at most 100 KB of text. Split it.")
}
/// Roughly, and never deeper than needed: nothing that is allowed has more than 4 levels.
pub(crate) fn size(v: &Value, depth: usize) -> usize {
    match v {
        _ if depth > 6 => 2 * CONTENT + 1,
        Value::String(s) => s.len(),
        Value::Array(a) => a.iter().map(|v| 1 + size(v, depth + 1)).sum(),
        Value::Object(o) => o.iter().map(|(k, v)| k.len() + size(v, depth + 1)).sum(),
        _ => 1,
    }
}

/// What a block refers to.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Links {
    pub pages: BTreeSet<Id<Page>>,
    pub file: Option<Id<Attached>>,
    pub database: Option<(Id<Database>, Option<Id<View>>)>,
}
fn id_in<T>(v: &Value, name: &str) -> Option<Id<T>> {
    v.get(name)?.as_str()?.parse().ok()
}
fn list(content: &Value) -> impl Iterator<Item = &Value> {
    content.get("text").and_then(Value::as_array).into_iter().flatten()
}
/// Of content that went through [`normal`].
pub fn links(kind: &str, content: &Value) -> Links {
    let mut all = Links { pages: list(content).filter_map(|p| id_in(p, "page")).collect(), ..Links::default() };
    match kind {
        "page" => all.pages.extend(id_in::<Page>(content, "page")),
        "image" | "file" => all.file = id_in(content, "file"),
        "database" => all.database = id_in(content, "database").map(|d| (d, id_in(content, "view"))),
        _ => {}
    }
    all
}
/// What was copied, and the copy of it.
#[derive(Debug, Clone, Default)]
pub struct Copies {
    pub pages: BTreeMap<Id<Page>, Id<Page>>,
    pub files: BTreeMap<Id<Attached>, Id<Attached>>,
    pub databases: BTreeMap<(Id<Database>, Option<Id<View>>), (Id<Database>, Option<Id<View>>)>,
}
/// The content of a copy: links to what was copied too go to the copies.
pub fn relink(kind: &str, content: &mut Value, Copies { pages, files, databases }: &Copies) {
    let page = |v: &mut Value| {
        if let Some(new) = id_in(v, "page").and_then(|p| pages.get(&p)) {
            v["page"] = json!(new);
        }
    };
    if let Some(Value::Array(all)) = content.get_mut("text") {
        all.iter_mut().for_each(page);
    }
    match kind {
        "page" => page(content),
        "image" | "file" => {
            if let Some(new) = id_in(content, "file").and_then(|f| files.get(&f)) {
                content["file"] = json!(new);
            }
        }
        "database" => {
            if let Some((database, view)) = id_in(content, "database").and_then(|d| databases.get(&(d, id_in(content, "view")))) {
                *content = json!({ "database": database });
                if let Some(v) = view {
                    content["view"] = json!(v);
                }
            }
        }
        _ => {}
    }
}

/// Puts today and the name of whoever does it in the place of `{{today}}` and `{{me}}`.
#[derive(Debug, Clone)]
pub struct FillIn {
    pub today: String,
    pub me: String,
}
impl FillIn {
    /// The day as it is written in cells. A name can be anything, so it becomes one line. Without a name there is something that can be found.
    pub fn new(today: chrono::NaiveDate, name: &str) -> FillIn {
        let name = crate::line(name).trim().to_string();
        FillIn { today: crate::day::show(today), me: if name.is_empty() { "somebody".into() } else { name } }
    }
    /// One pass, so what was put in is not looked at again.
    pub fn text(&self, text: &str) -> String {
        let (mut out, mut rest) = (String::new(), text);
        while let Some((before, after)) = rest.split_once("{{") {
            out.push_str(before);
            let word = after.split_once("}}").and_then(|(w, r)| match w.trim() {
                "today" => Some((&self.today, r)),
                "me" => Some((&self.me, r)),
                _ => None,
            });
            match word {
                Some((new, r)) => {
                    out.push_str(new);
                    rest = r;
                }
                // Of `{{{today}}`, the last two count.
                None => {
                    out.push('{');
                    rest = &rest[before.len() + 1..];
                }
            }
        }
        out + rest
    }
    /// If it became too long, it stays as it is.
    pub fn title(&self, title: &str) -> String {
        crate::title(&self.text(title)).unwrap_or(title.into())
    }
    /// The content of a block. Only the text of pieces changes, never marks, links, code or SQL. So a name can break nothing.
    pub fn content(&self, kind: &str, depth: u32, content: &Value) -> Value {
        let mut new = content.clone();
        for piece in new.get_mut("text").and_then(Value::as_array_mut).into_iter().flatten() {
            if let Some(Value::String(t)) = piece.get_mut("text") {
                *t = self.text(t);
            }
        }
        normal(kind, depth, new).unwrap_or(content.clone())
    }
}

/// What can be read in a block. `title` says what stands for a link to a page.
pub fn text(kind: &str, content: &Value, title: &dyn Fn(Id<Page>) -> Option<String>) -> String {
    let of = |name: &str| content.get(name).and_then(Value::as_str).unwrap_or_default().to_string();
    match kind {
        "code" => of("code"),
        "image" | "file" => of("name"),
        "sql" => of("title"),
        "page" => id_in(content, "page").and_then(title).unwrap_or_default(),
        _ => {
            let mut all = String::new();
            for p in list(content) {
                if let Some(t) = p.get("text").and_then(Value::as_str) {
                    all.push_str(t);
                } else if let Some(page) = id_in(p, "page") {
                    // Something between the words before and after it.
                    all.push_str(&title(page).unwrap_or(" ".into()));
                } else {
                    all.push('\n');
                }
            }
            all
        }
    }
}

/// Refuses a block that has no right place or content. Gives back the content in its only form.
pub fn check(b: &BlockInfo) -> Result<Value> {
    crate::place(&b.place).map_err(|_| invalid("The block has no right place in the page."))?;
    normal(&b.kind, b.depth, b.content.clone())
}
