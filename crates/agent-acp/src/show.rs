//! How calls of tools look on a screen. Only the names of the tools are known here, not the tools.
use agent_client_protocol::v1::schema::{
    Content, ContentBlock, Diff, ImageContent, TextContent, ToolCallContent, ToolCallLocation, ToolKind,
};
use agent_core::{Image, Output};
use serde_json::Value;
use std::path::{Path, PathBuf};

const LONGEST: usize = 100;

/// One line, in words of a person.
pub fn title(name: &str, input: &Value) -> String {
    let text = |key: &str| input[key].as_str().map(line).filter(|t| !t.is_empty());
    let with = |verb: &str, key: &str, other: &str| match text(key) {
        Some(t) => format!("{verb} {t}"),
        None => format!("{verb} {other}"),
    };
    let code = |verb: &str, key: &str, other: &str| match text(key) {
        Some(t) => format!("{verb} `{}`", t.replace('`', "'")),
        None => format!("{verb} {other}"),
    };
    match name {
        "read" => with("Reads", "path", "a file"),
        "list" => with("Lists", "path", "the folder"),
        "glob" => code("Looks for files", "pattern", "by name"),
        "grep" => {
            let place = text("path").map(|p| format!(" in {p}")).unwrap_or_default();
            format!("{}{place}", code("Searches for", "pattern", "text"))
        }
        "edit" => with("Changes", "path", "a file"),
        "write" => with("Writes", "path", "a file"),
        "shell" => code("Runs", "command", "a command"),
        "fetch" => with("Reads", "url", "a web page"),
        "ask_user" => match &input["questions"] {
            Value::Array(q) if q.len() > 1 => format!("Asks {} questions", q.len()),
            q => match q[0]["question"].as_str() {
                Some(q) => format!("Asks: {}", line(q)),
                None => "Asks a question".into(),
            },
        },
        "read_skill" => with("Reads the skill", "name", "it needs"),
        "compact" => "Shortens the conversation".into(),
        "sleep" => {
            let long = input["seconds"].as_i64().map(|s| format!(" for {s} seconds")).unwrap_or_default();
            format!("Sleeps{long}{}", text("reason").map(|r| format!(": {r}")).unwrap_or_default())
        }
        "poke" => with("Plans for later:", "prompt", "a prompt"),
        "list_pokes" => "Looks at its plans for later".into(),
        "cancel_poke" => "Cancels a plan for later".into(),
        "list_subagents" => "Looks at its sub-agents".into(),
        "spawn_subagent" => with("Sub-agent:", "title", "a task"),
        "wait_subagent" => "Waits for sub-agents".into(),
        "check_subagent" => "Looks at a sub-agent".into(),
        "stop_subagent" => "Stops a sub-agent".into(),
        _ => match name.strip_prefix("mcp__").and_then(|n| n.split_once("__")) {
            Some((server, tool)) => format!("{server}: {}", tool.replace('_', " ")),
            None => name.replace('_', " "),
        },
    }
}
/// The first line, not too long.
pub fn line(text: &str) -> String {
    let mut lines = text.trim().lines();
    let first = lines.next().unwrap_or_default().trim_end();
    let short: String = first.chars().take(LONGEST).collect();
    if short.len() < first.len() || lines.next().is_some() { format!("{short} ..") } else { short }
}

pub fn kind(name: &str) -> ToolKind {
    match name {
        "read" | "list" | "read_skill" => ToolKind::Read,
        "glob" | "grep" => ToolKind::Search,
        "edit" | "write" => ToolKind::Edit,
        "shell" => ToolKind::Execute,
        "fetch" => ToolKind::Fetch,
        _ => ToolKind::Other,
    }
}
/// The files that it is about.
pub fn places(folder: Option<&Path>, name: &str, input: &Value) -> Vec<ToolCallLocation> {
    if !matches!(name, "read" | "edit" | "write" | "list" | "grep" | "glob") {
        return vec![];
    }
    let Some(path) = input["path"].as_str().and_then(|p| absolute(folder, p)) else { return vec![] };
    let line = input["offset"].as_u64().filter(|_| name == "read").and_then(|n| u32::try_from(n.max(1)).ok());
    vec![ToolCallLocation::new(path).line(line)]
}
/// ACP wants full paths. Where the home folder is, is not known here.
fn absolute(folder: Option<&Path>, path: &str) -> Option<PathBuf> {
    if path.is_empty() || path.starts_with('~') { None } else { Some(folder?.join(path)) }
}

pub fn text(text: impl Into<String>) -> ContentBlock {
    ContentBlock::Text(TextContent::new(text))
}
pub fn image(i: &Image) -> ContentBlock {
    ContentBlock::Image(ImageContent::new(i.data.clone(), i.kind.clone()))
}
pub fn content(block: ContentBlock) -> ToolCallContent {
    ToolCallContent::Content(Content::new(block))
}
/// Text of a tool. Clients show it as Markdown, so what is none goes into a block of its own.
pub fn output_text(name: &str, t: &str) -> Vec<ToolCallContent> {
    if t.trim().is_empty() {
        return vec![];
    }
    let plain = matches!(name, "read" | "list" | "glob" | "grep" | "shell");
    let t = if plain { fenced(t) } else { t.into() };
    vec![content(text(t))]
}
fn fenced(t: &str) -> String {
    let longest = t.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    let fence = "`".repeat(longest.max(2) + 1);
    format!("{fence}\n{}\n{fence}", t.trim_end_matches('\n'))
}
pub fn output(folder: Option<&Path>, name: &str, o: &Output) -> Vec<ToolCallContent> {
    let diffs = o.show.as_ref().filter(|s| s["type"] == "diff").map(|s| diffs(folder, s)).unwrap_or_default();
    let mut all = if diffs.is_empty() || o.failed { output_text(name, &o.text) } else { vec![] };
    all.extend(diffs);
    all.extend(o.images.iter().map(|i| content(image(i))));
    all
}
/// ACP wants the old and the new text, so each place that was changed becomes one of its own.
fn diffs(folder: Option<&Path>, show: &Value) -> Vec<ToolCallContent> {
    let (Some(path), Some(all)) = (show["path"].as_str().and_then(|p| absolute(folder, p)), show["diff"].as_str()) else { return vec![] };
    let whole = if show["cut"] == true { &all[..all.rfind('\n').map_or(0, |i| i + 1)] } else { all };
    let mut found: Vec<(String, String, bool)> = vec![];
    for l in whole.split_inclusive('\n') {
        // Before the first `@@` there are only the names.
        let Some(place) = (if l.starts_with("@@ ") { None } else { Some(found.last_mut()) }) else {
            found.push((String::new(), String::new(), l.starts_with("@@ -0,0 ")));
            continue;
        };
        let Some((old, new, _)) = place else { continue };
        match l.split_at_checked(1) {
            Some(("-", rest)) => old.push_str(rest),
            Some(("+", rest)) => new.push_str(rest),
            Some((" ", rest)) => {
                old.push_str(rest);
                new.push_str(rest);
            }
            // `\ No newline at end of file`
            _ => {}
        }
    }
    let one = |(old, new, made): (String, String, bool)| {
        ToolCallContent::Diff(Diff::new(path.clone(), new).old_text(if made { None } else { Some(old) }))
    };
    found.into_iter().map(one).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn titles() {
        assert_eq!(title("read", &json!({ "path": "src/main.rs" })), "Reads src/main.rs");
        assert_eq!(title("shell", &json!({ "command": "cargo test\necho `x`" })), "Runs `cargo test ..`");
        assert_eq!(title("grep", &json!({ "pattern": "a`b", "path": "src" })), "Searches for `a'b` in src");
        assert_eq!(title("mcp__git_hub__open_issue", &Value::Null), "git_hub: open issue");
        assert_eq!(title("ask_user", &json!({ "questions": [{ "question": "Why?" }] })), "Asks: Why?");
        // Whatever the model writes.
        for v in [Value::Null, json!([]), json!({ "path": 5, "questions": "x", "seconds": "y" })] {
            for name in ["read", "list", "glob", "grep", "edit", "write", "shell", "fetch", "ask_user", "sleep", "poke", "spawn_subagent", ""] {
                title(name, &v);
                places(Some(Path::new("/x")), name, &v);
            }
        }
        assert_eq!(line(&"ä".repeat(300)).chars().count(), LONGEST + 3);
    }
    #[test]
    fn diffs_become_old_and_new() {
        let diff = "--- a.txt\n+++ a.txt\n@@ -1,2 +1,2 @@\n same\n-old\n+new\n@@ -9 +9 @@\n--- x\n+++ y\n\\ No newline at end of file\n";
        let o = Output { show: Some(json!({ "type": "diff", "path": "a.txt", "diff": diff, "cut": false })), ..Output::text("Changed.") };
        let all = output(Some(Path::new("/p")), "edit", &o);
        let expected = |old: &str, new: &str| ToolCallContent::Diff(Diff::new("/p/a.txt", new).old_text(old.to_owned()));
        assert_eq!(all, [expected("same\nold\n", "same\nnew\n"), expected("-- x\n", "++ y\n")]);
        // Cut in the middle of a line, and a new file.
        let o = Output { show: Some(json!({ "type": "diff", "path": "/b", "diff": "--- b\n+++ b\n@@ -0,0 +1,2 @@\n+one\n+tw", "cut": true })), ..o };
        assert_eq!(output(None, "write", &o), output_text("write", "Changed."));
        assert_eq!(output(Some(Path::new("/p")), "write", &o), [ToolCallContent::Diff(Diff::new("/b", "one\n"))]);
    }
    #[test]
    fn plain_text_stays_plain() {
        let ToolCallContent::Content(c) = &output_text("shell", "a\n````\nb\n")[0] else { panic!() };
        assert_eq!(c.content, text("`````\na\n````\nb\n`````"));
    }
}
