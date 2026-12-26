//! A page as Markdown, with its properties at the top as YAML.
//!
//! Each block is one line, except code and tables. What Markdown does not know is HTML (underlined text, new lines in a block), or becomes
//! what is closest: a toggle is a point of a list, a callout is a quote.
use crate::write::Block;
use folio_api::{Attached, Database, Page, View};
use serde_json::Value;
use twodb_contract::prelude::*;

/// What a text links to.
#[derive(Debug, Clone, Default)]
pub struct Target {
    pub name: String,
    /// None: it is not a part of the export.
    pub link: Option<String>,
}
/// The rest of the export.
pub trait Around {
    /// None if it is gone or in the trash.
    fn page(&self, id: Id<Page>) -> Option<Target>;
    fn file(&self, id: Id<Attached>) -> Option<String>;
    fn database(&self, id: Id<Database>, view: Option<Id<View>>) -> Option<Shown>;
}
/// A database in a page.
#[derive(Debug, Clone, Default)]
pub struct Shown {
    pub target: Target,
    /// The first are the names of the columns.
    pub rows: Vec<Vec<String>>,
    /// Rows that are not in it.
    pub more: usize,
}

//== YAML
/// The value of a property.
#[derive(Debug, Clone, PartialEq)]
pub enum Property {
    Text(String),
    Number(f64),
    Yes(bool),
    List(Vec<String>),
}
/// In quotes, so it never is anything but a text.
fn quoted(text: &str) -> String {
    let mut out = String::from('"');
    for c in text.chars() {
        match c {
            '"' | '\\' => out.extend(['\\', c]),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            c if c.is_control() || matches!(c, '\u{2028}' | '\u{2029}' | '\u{feff}' | '\u{fffe}' | '\u{ffff}') => out.push_str(&format!("\\u{:04X}", c as u32)),
            c => out.push(c),
        }
    }
    out + "\""
}
/// Two columns can have the same name, but no two properties.
pub fn yaml(properties: &[(String, Property)]) -> String {
    if properties.is_empty() {
        return String::new();
    }
    let (mut out, mut seen) = ("---\n".to_string(), std::collections::BTreeSet::new());
    for (name, value) in properties {
        let name = (1..).map(|i| if i == 1 { name.clone() } else { format!("{name} ({i})") }).find(|n| !seen.contains(n)).unwrap_or_default();
        out.push_str(&quoted(&name));
        seen.insert(name);
        match value {
            Property::Text(t) => out.push_str(&format!(": {}\n", quoted(t))),
            // Many cannot read whole numbers that are longer than this.
            Property::Number(n) if n.abs() >= 1e15 => out.push_str(&format!(": {n:.1}\n")),
            // Never `1e300`, which some read as a text.
            Property::Number(n) => out.push_str(&format!(": {n}\n")),
            Property::Yes(yes) => out.push_str(&format!(": {yes}\n")),
            Property::List(all) => {
                out.push_str(":\n");
                all.iter().for_each(|t| out.push_str(&format!("  - {}\n", quoted(t))));
            }
        }
    }
    out + "---\n\n"
}

//== Text
/// So that it is read as exactly this text. `start`: nothing is before it in its line.
fn escaped(text: &str, start: bool) -> String {
    let mut out = String::with_capacity(text.len() + 8);
    let mut before = if start { None } else { Some('x') };
    let digits = text.len() - text.trim_start_matches(|c: char| c.is_ascii_digit()).len();
    for (i, c) in text.char_indices() {
        let special = match c {
            '\\' | '`' | '*' | '_' | '[' | ']' | '<' | '>' | '~' | '|' | '&' | '$' => true,
            // `[^1]`, `![..]` and `^` need no more than the brackets.
            '#' => before.is_none_or(|b: char| b.is_whitespace() || b == '#'),
            '+' | '-' | '=' | ':' => before.is_none() || start && text[..i].chars().all(|x| x == c || x.is_whitespace()),
            // Before a link it would be a picture.
            '!' => i + 1 == text.len(),
            '.' | ')' => start && i > 0 && i == digits,
            _ => false,
        };
        if special {
            out.push('\\');
        }
        out.push(c);
        before = Some(c);
    }
    out
}
/// Spaces at the start or end of a line would not be kept.
fn kept(text: String) -> String {
    let coded = |t: &str| t.chars().map(|c| if c.is_whitespace() { format!("&#{};", c as u32) } else { c.into() }).collect::<String>();
    let start = text.len() - text.trim_start().len();
    if start == text.len() {
        return coded(&text);
    }
    let end = text.trim_end().len();
    format!("{}{}{}", coded(&text[..start]), &text[start..end], coded(&text[end..]))
}
fn is_punctuation(c: char) -> bool {
    !c.is_alphanumeric() && !c.is_whitespace()
}

/// Code between so many backquotes that none in it ends it.
fn code(text: &str) -> String {
    let ticks = "`".repeat(longest(text) + 1);
    let edge = |c: char| c == '`' || c == ' ';
    let space = if (text.starts_with(edge) || text.ends_with(edge)) && !text.trim_matches(' ').is_empty() { " " } else { "" };
    format!("{ticks}{space}{text}{space}{ticks}")
}
/// A space that is not left out.
const NOTHING: &str = "&#32;";
/// Backquotes in a row.
fn longest(text: &str) -> usize {
    text.split(|c| c != '`').map(str::len).max().unwrap_or(0)
}
fn target(to: &str) -> String {
    let mut out = String::new();
    for c in to.chars() {
        match c {
            '<' | '>' | '\\' => out.extend(['\\', c]),
            '&' => out.push_str("&amp;"),
            c => out.push(c),
        }
    }
    format!("<{out}>")
}

fn pieces(content: &Value, around: &dyn Around, start: bool) -> String {
    let all: Vec<_> = content.get("text").and_then(Value::as_array).into_iter().flatten().collect();
    let of = |p: &Value| p.get("text").and_then(Value::as_str).unwrap_or_default().to_string();
    let marks = |p: &Value| p.get("marks").and_then(Value::as_array).into_iter().flatten().filter_map(|m| m.as_str().map(String::from)).collect::<Vec<_>>();
    let mut out = String::new();
    for (i, p) in all.iter().enumerate() {
        if p.get("break").is_some() {
            out.push_str("<br>");
            continue;
        }
        if let Some(id) = p.get("page").and_then(Value::as_str).and_then(|p| p.parse().ok()) {
            out.push_str(&to_page(id, around));
            continue;
        }
        let (text, marks, link) = (of(p), marks(p), p.get("link").and_then(Value::as_str));
        if marks.is_empty() && link.is_none() {
            out.push_str(&escaped(&text, start && out.is_empty()));
            continue;
        }
        let has = |m: &str| marks.iter().any(|x| x == m);
        // Marks have to touch the text. The spaces of code belong to it.
        let inside = if has("code") { &*text } else { text.trim() };
        if inside.is_empty() {
            out.push_str(&text);
            continue;
        }
        let at = text.find(inside).unwrap_or(0);
        let (before, after) = (&text[..at], &text[at + inside.len()..]);
        out.push_str(before);
        // What is next to the marks decides whether they are marks.
        let left = out.chars().last();
        let right = after.chars().next().or_else(|| {
            let n = all.get(i + 1)?;
            let t = of(n);
            Some(if t.starts_with(char::is_whitespace) || t.starts_with(char::is_alphanumeric) && !n.as_object().is_some_and(|n| n.len() > 1) { t.chars().next()? } else { '.' })
        });
        let mut new = if has("code") { code(inside) } else { escaped(inside, false) };
        let mut layers = vec![];
        if has("bold") && has("italic") {
            layers.push(("***", "<strong><em>", "</em></strong>"));
        } else if has("bold") {
            layers.push(("**", "<strong>", "</strong>"));
        } else if has("italic") {
            layers.push(("*", "<em>", "</em>"));
        }
        if has("strike") {
            layers.push(("~~", "<del>", "</del>"));
        }
        let (html, last) = (has("underline") || link.is_some(), layers.len());
        for (n, (mark, from, to)) in layers.into_iter().enumerate() {
            let is_last = n + 1 == last && !html;
            let fine = |edge: Option<char>, next: Option<char>| {
                let edge_is = edge.is_some_and(is_punctuation);
                // Between two layers there is always a mark.
                let next = if is_last { next } else { Some('.') };
                !edge_is || next.is_none_or(|n| n.is_whitespace() || is_punctuation(n))
            };
            // `**a***b*` could be read in more than one way.
            let close = is_last && left.is_some_and(|c| "*~".contains(c));
            let good = !close && fine(new.chars().next(), left) && fine(new.chars().last(), right);
            new = if good { format!("{mark}{new}{mark}") } else { format!("{from}{new}{to}") };
        }
        if has("underline") {
            new = format!("<u>{new}</u>");
        }
        if let Some(l) = link {
            new = format!("[{new}]({})", target(l));
        }
        out.push_str(&new);
        out.push_str(after);
    }
    // Alone in its line it would begin HTML, and what follows would be a part of that.
    if out == "<br>" {
        out.insert_str(0, NOTHING);
    }
    kept(out)
}
fn linked(t: &Target) -> String {
    let name = if t.name.trim().is_empty() { "Untitled".into() } else { escaped(t.name.trim(), false) };
    match &t.link {
        Some(l) => format!("[{name}]({})", target(l)),
        None => name,
    }
}
fn to_page(id: Id<Page>, around: &dyn Around) -> String {
    around.page(id).map_or("*deleted page*".into(), |t| linked(&t))
}
/// A line of a table.
fn cells(row: &[String]) -> String {
    format!("| {} |", row.iter().map(|c| escaped(c.trim(), false).replace('\n', "<br>")).collect::<Vec<_>>().join(" | "))
}

//== Blocks
/// The title, and all blocks in their order.
pub fn page(title: &str, icon: &str, blocks: &[&Block], around: &dyn Around) -> String {
    let title = if title.trim().is_empty() { "Untitled" } else { title.trim() };
    let mut out = format!("# {}{}\n", if icon.is_empty() { String::new() } else { format!("{} ", escaped(icon, true)) }, escaped(title, icon.is_empty()));
    // Points of lists that are open: how deep, and where their content begins.
    let mut open: Vec<(u32, usize)> = vec![];
    // The last number in each depth.
    let mut numbers: std::collections::BTreeMap<u32, usize> = Default::default();
    let (mut depth, mut was_list) = (0, false);
    for (i, b) in blocks.iter().enumerate() {
        // One that is too deep is shown one deeper than the one before.
        depth = if i == 0 { 0 } else { b.depth.min(depth + 1) };
        open.retain(|o| o.0 < depth);
        let from = open.last().map_or(0, |o| o.1);
        let indent = " ".repeat(from);
        let of = |name: &str| b.content.get(name).and_then(Value::as_str).unwrap_or_default();
        let text = || pieces(&b.content, around, true);
        let is_list = ["bullet", "number", "todo", "toggle"].contains(&&*b.kind);
        numbers.retain(|d, _| *d < depth || *d == depth && b.kind == "number");
        let new = match &*b.kind {
            "bullet" | "number" | "todo" | "toggle" => {
                let mark = match &*b.kind {
                    "number" => {
                        let n = numbers.entry(depth).or_insert(0);
                        *n += 1;
                        format!("{n}.")
                    }
                    _ => "-".into(),
                };
                open.push((depth, from + mark.len() + 1));
                let done = match (&*b.kind, b.content.get("done").and_then(Value::as_bool)) {
                    ("todo", Some(true)) => "[x] ",
                    ("todo", _) => "[ ] ",
                    _ => "",
                };
                let mut text = text();
                if text.is_empty() && (from > 0 || !done.is_empty() || blocks.get(i + 1).is_some_and(|n| n.depth > depth)) {
                    // Nothing could be in a point that is empty, and one below another would make it a heading.
                    text = NOTHING.into();
                }
                format!("{mark} {done}{text}")
            }
            "heading" => {
                let t = text();
                let level = b.content.get("level").and_then(Value::as_u64).unwrap_or(1).clamp(1, 3) as usize;
                // The title of the page is the first level.
                if t.is_empty() { t } else { format!("{} {t}", "#".repeat(level + 1)) }
            }
            "quote" => Some(text()).filter(|t| !t.is_empty()).map(|t| format!("> {t}")).unwrap_or_default(),
            "callout" => format!("> {}", kept(format!("{} {}", escaped(of("icon"), true), text()).trim().to_string())),
            "code" => fenced(of("code"), of("language"), &indent),
            "sql" => {
                let title = escaped(of("title").trim(), true);
                let sql = fenced(of("sql"), "sql", &indent);
                if title.is_empty() { sql } else { format!("{title}\n\n{indent}{sql}") }
            }
            "divider" => "---".into(),
            "image" | "file" => {
                let name = escaped(of("name"), false);
                match of("file").parse().ok().and_then(|f| around.file(f)) {
                    Some(l) => format!("{}[{name}]({})", if b.kind == "image" { "!" } else { "" }, target(&l)),
                    None => format!("{} *(file not included)*", escaped(of("name"), true)),
                }
            }
            "page" => of("page").parse().map_or(String::new(), |p| to_page(p, around)),
            "database" => match of("database").parse().ok().and_then(|d| around.database(d, of("view").parse().ok())) {
                None => "*deleted database*".into(),
                Some(s) => database(&s, &indent),
            },
            _ => text(),
        };
        if new.is_empty() {
            was_list = false;
            continue;
        }
        if !(is_list && was_list) {
            out.push('\n');
        }
        out.push_str(&indent);
        out.push_str(new.trim_end_matches(' '));
        out.push('\n');
        was_list = is_list;
    }
    out
}
fn fenced(code: &str, language: &str, indent: &str) -> String {
    let ticks = "`".repeat(longest(code).max(2) + 1);
    let lines: String = code.split('\n').map(|l| if l.is_empty() { "\n".into() } else { format!("{indent}{l}\n") }).collect();
    format!("{ticks}{}\n{}{indent}{ticks}", language.trim(), if code.is_empty() { "" } else { &lines })
}
fn database(s: &Shown, indent: &str) -> String {
    let mut lines = vec![linked(&s.target), String::new()];
    if let Some((head, rows)) = s.rows.split_first() {
        lines.extend([cells(head), format!("|{}", " --- |".repeat(head.len()))]);
        lines.extend(rows.iter().map(|r| cells(r)));
        if s.more > 0 {
            lines.extend([String::new(), format!("*{} more rows are not shown here.*", s.more)]);
        }
    }
    lines.join(&format!("\n{indent}"))
}
