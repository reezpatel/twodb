//! `.mcp.json` and the same thing in the settings.
use agent_acp::{McpHow, McpServer};
use serde_json::{Map, Value};

/// Values of variables, for `${NAME}`.
pub type Vars<'a> = &'a dyn Fn(&str) -> Option<String>;

/// `from`: for the notes. Without `vars`, a server that needs a variable is left out.
pub fn servers(all: &Map<String, Value>, from: &str, vars: Option<Vars>, notes: &mut Vec<String>) -> Vec<McpServer> {
    let mut out = vec![];
    for (name, v) in all {
        if v["disabled"] == true {
            continue;
        }
        match how(v, vars) {
            Ok(how) => out.push(McpServer { name: name.clone(), how }),
            Err(why) => notes.push(format!("The MCP server `{name}` in {from} is not used: {why}.")),
        }
    }
    out
}
/// The part of the file with the servers.
pub fn parse(text: &str) -> Result<Map<String, Value>, String> {
    let mut v: Value = serde_json::from_str(text).map_err(|e| format!("it is no JSON (line {}, column {})", e.line(), e.column()))?;
    match v.get_mut("mcpServers").map(Value::take) {
        Some(Value::Object(all)) => Ok(all),
        _ => Err("it has no `mcpServers`".into()),
    }
}

fn how(v: &Value, vars: Option<Vars>) -> Result<McpHow, String> {
    let text = |v: &Value, what: &str| match v {
        Value::String(s) => fill(s, vars),
        Value::Number(n) => Ok(n.to_string()),
        Value::Bool(b) => Ok(b.to_string()),
        _ => Err(format!("`{what}` is wrong")),
    };
    let pairs = |what: &str| match &v[what] {
        Value::Null => Ok(vec![]),
        Value::Object(all) => all.iter().map(|(k, v)| Ok((k.clone(), text(v, what)?))).collect(),
        _ => Err(format!("`{what}` is wrong")),
    };
    let kind = v["type"].as_str().unwrap_or(if v["url"].is_string() { "http" } else { "stdio" });
    match kind {
        "stdio" if v["command"].is_string() => {
            let args = match &v["args"] {
                Value::Null => vec![],
                Value::Array(all) => all.iter().map(|a| text(a, "args")).collect::<Result<_, _>>()?,
                _ => return Err("`args` is wrong".into()),
            };
            let command = text(&v["command"], "command")?;
            Ok(McpHow::Program { command: crate::settings::home(command.as_ref()), args, env: pairs("env")? })
        }
        "stdio" => Err("it needs a `command` or a `url`".into()),
        "http" | "streamable-http" | "streamableHttp" if v["url"].is_string() => Ok(McpHow::Http { url: text(&v["url"], "url")?, headers: pairs("headers")? }),
        "http" | "streamable-http" | "streamableHttp" => Err("it has no `url`".into()),
        other => Err(format!("the type `{other}` is not supported, only `stdio` and `http`")),
    }
}

/// `${NAME}` and `${NAME:-otherwise}`. Everything else stays, also a single `$`.
fn fill(text: &str, vars: Option<Vars>) -> Result<String, String> {
    let (mut out, mut rest) = (String::new(), text);
    while let Some((before, after)) = rest.split_once("${") {
        out.push_str(before);
        let inside = after.split_once('}').map(|(i, _)| i).unwrap_or_default();
        let (name, otherwise) = inside.split_once(":-").map_or((inside, None), |(n, o)| (n, Some(o)));
        if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            out.push_str("${");
            rest = after;
            continue;
        }
        let Some(vars) = vars else { return Err(format!("variables such as `{name}` cannot be used here")) };
        match vars(name).or(otherwise.map(Into::into)) {
            Some(v) => out.push_str(&v),
            None => return Err(format!("the variable `{name}` is not set")),
        }
        rest = &after[inside.len() + 1..];
    }
    Ok(out + rest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_kinds() {
        let text = r#"{"mcpServers": {
            "a": {"command": "${BIN:-npx}", "args": ["-y", "${A}x${B:-}", "$HOME ${", 5], "env": {"K": "${A}", "N": 1}},
            "b": {"type": "http", "url": "https://${HOST:-h}/mcp", "headers": {"X": "Bearer ${A}"}},
            "c": {"url": "https://c"},
            "d": {"type": "sse", "url": "https://d"},
            "e": {"command": "x", "args": ["${GONE}"]},
            "f": {"args": []}, "g": 5, "h": {"command": "x", "disabled": true}, "i": {"command": "x", "args": "y"}
        }}"#;
        let vars = |n: &str| match n {
            "A" => Some("secret".to_string()),
            "B" => Some(String::new()),
            _ => None,
        };
        let mut notes = vec![];
        let all = servers(&parse(text).unwrap(), "x", Some(&vars), &mut notes);
        assert_eq!(all.len(), 3);
        let s = |s: &str| s.to_string();
        let a = McpHow::Program { command: "npx".into(), args: vec![s("-y"), s("secretx"), s("$HOME ${"), s("5")], env: vec![(s("K"), s("secret")), (s("N"), s("1"))] };
        assert!(all[0].how == a);
        assert!(all[1].how == McpHow::Http { url: s("https://h/mcp"), headers: vec![(s("X"), s("Bearer secret"))] });
        assert!(all[2].how == McpHow::Http { url: s("https://c"), headers: vec![] });
        assert_eq!(notes.len(), 5, "{notes:?}");
        assert!(notes[0].contains("`sse`") && notes[1].contains("`GONE`") && !notes.concat().contains("secret"));
        // Without variables, only those that need none.
        notes.clear();
        assert_eq!(servers(&parse(text).unwrap(), "x", None, &mut notes).len(), 1);
        assert!(!notes.concat().contains("secret"));
        assert!(parse("{").unwrap_err().contains("line 1") && parse("{}").is_err() && parse("[]").is_err());
    }
}
