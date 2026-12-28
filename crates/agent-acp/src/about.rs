//! What belongs to a session besides its conversation. Kept in `Session::about`.
use crate::{McpHow, McpServer, Opening};
use agent_core::{Effort, Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::path::PathBuf;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct About {
    pub title: Option<String>,
    pub folder: Option<PathBuf>,
    pub model: Option<String>,
    pub effort: Option<Effort>,
    pub mcp: Vec<Known>,
    /// From a newer version.
    #[serde(flatten)]
    pub more: Map<String, Value>,
}
/// An MCP server of the client, without anything that can be a secret: neither arguments nor the whole address.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Known {
    pub name: String,
    /// The program or the host.
    pub at: String,
}
impl About {
    pub fn read(m: &Map<String, Value>) -> Self {
        serde_json::from_value(Value::Object(m.clone())).unwrap_or_else(|_| About { more: m.clone(), ..About::default() })
    }
    pub fn write(&self) -> Result<Map<String, Value>> {
        match serde_json::to_value(self) {
            Ok(Value::Object(m)) => Ok(m),
            _ => Err(Error::new("session.about", "The path of the folder cannot be saved.")),
        }
    }
}

pub fn known(s: &McpServer) -> Known {
    let at = match &s.how {
        McpHow::Program { command, .. } => command.display().to_string(),
        McpHow::Http { url, .. } => {
            let rest = url.split_once("://").map_or(url.as_str(), |(_, r)| r);
            let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
            host.rsplit('@').next().unwrap_or_default().to_owned()
        }
    };
    Known { name: s.name.clone(), at }
}

/// Values that the client gave for its MCP servers. They must not come back in a text.
#[derive(Clone, Default)]
pub struct Secrets(Vec<String>);
impl Secrets {
    pub fn of(o: &Opening) -> Self {
        let values = o.mcp.iter().flat_map(|s| match &s.how {
            McpHow::Program { env, .. } => env,
            McpHow::Http { headers, .. } => headers,
        });
        // `Bearer abc`: also without the first word.
        let parts = values.flat_map(|(_, v)| [Some(v.as_str()), v.split_once(' ').map(|(_, r)| r)]).flatten();
        let mut all: Vec<String> = parts.map(|v| v.trim().to_owned()).filter(|v| v.len() >= 6).collect();
        all.sort_by_key(|v| std::cmp::Reverse(v.len()));
        Secrets(all)
    }
    pub fn hide(&self, text: &str) -> String {
        self.0.iter().fold(text.to_owned(), |t, s| t.replace(s, "***"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_secret_is_kept() {
        let http = |url: &str| known(&McpServer { name: "x".into(), how: McpHow::Http { url: url.into(), headers: vec![] } }).at;
        assert_eq!(http("https://me:key@mcp.example:8080/key/mcp?key=1"), "mcp.example:8080");
        assert_eq!(http("mcp.example#key"), "mcp.example");
        let env = vec![("TOKEN".into(), "secret-1".into()), ("SHORT".into(), "1".into())];
        let program = McpServer { name: "p".into(), how: McpHow::Program { command: "/bin/p".into(), args: vec!["--key=secret-2".into()], env } };
        assert_eq!(known(&program), Known { name: "p".into(), at: "/bin/p".into() });
        let web = McpServer { name: "w".into(), how: McpHow::Http { url: "u".into(), headers: vec![("A".into(), "Bearer secret-3".into())] } };
        let s = Secrets::of(&Opening { session: "s".into(), folder: None, mcp: vec![program, web], ..Opening::default() });
        assert_eq!(s.hide("1 secret-1, Bearer secret-3, secret-3"), "1 ***, ***, ***");
    }
    #[test]
    fn unknown_fields_stay() {
        let Value::Object(m) = serde_json::json!({ "model": "m", "new": [1] }) else { panic!() };
        let a = About::read(&m);
        assert_eq!((a.model.as_deref(), a.write().unwrap()["new"].clone()), (Some("m"), serde_json::json!([1])));
        // Something that cannot be read is not lost either.
        let Value::Object(m) = serde_json::json!({ "model": 5, "folder": "/x" }) else { panic!() };
        assert_eq!(About::read(&m).more, m);
    }
}
