//! Tools of MCP servers. The servers belong to a session: they start with it and end with it.
pub mod config;
mod http;
mod output;
mod server;

use agent_acp::{McpHow, McpServer};
use agent_core::{Output, Tool, ToolCx, ToolInfo};
use agent_tools::Tools;
use async_trait::async_trait;
use serde_json::{Value, json};
use server::Server;
use sha2::{Digest, Sha256};
use std::{collections::HashSet, path::PathBuf, sync::Arc, time::Duration};

/// All servers together have this long to start.
const START: Duration = Duration::from_secs(15);
/// Every request pays for the descriptions.
const DESCRIPTION: usize = 4000;
const NAME: usize = 64;
/// What a server says about its use, in characters.
const ABOUT: usize = 30_000;

#[derive(Clone)]
pub struct Rules {
    /// `decode-acp`, for `hold`.
    pub holder: PathBuf,
    pub folder: PathBuf,
    /// Servers that are programs may start.
    pub programs: bool,
    /// Servers may be in the private network.
    pub private: bool,
    /// Addresses of servers that may be there anyway.
    pub near: Vec<String>,
    /// For long results.
    pub tools: Tools,
}

impl Rules {
    fn may_be_private(&self, url: &str) -> bool {
        self.private || self.near.iter().any(|n| n == url)
    }
}

/// The servers of a session.
#[derive(Default)]
pub struct Servers {
    all: Vec<Arc<Server>>,
    pub tools: Vec<Arc<dyn Tool>>,
    /// What the servers say about their use, for the model.
    pub about: Vec<(String, String)>,
}
impl Servers {
    /// Starts all at the same time. One that does not work becomes a note.
    pub async fn start(servers: Vec<McpServer>, rules: &Rules, notes: &mut Vec<String>) -> Self {
        let mut jobs = vec![];
        for s in servers {
            let refused = match &s.how {
                McpHow::Program { .. } if !rules.programs => Some("it is a program, and commands are switched off".to_owned()),
                McpHow::Http { url, .. } => http::client(url, rules.may_be_private(url)).err(),
                _ => None,
            };
            if let Some(why) = refused {
                notes.push(format!("The MCP server `{}` is not used: {why}.", s.name));
                continue;
            }
            let server = Arc::new(Server::new(s, rules.clone()));
            jobs.push((server.clone(), tokio::spawn(async move { server.first(START).await })));
        }
        let mut out = Servers::default();
        let mut names = HashSet::new();
        for (server, job) in jobs {
            match job.await.unwrap_or_else(|_| Err("it failed".into())) {
                Ok((tools, about)) => {
                    if !about.is_empty() {
                        out.about.push((server.name.clone(), about));
                    }
                    for t in tools {
                        let name = unique(&server.name, &t.name, &mut names);
                        out.tools.push(Arc::new(One { info: info(name, &t), tool: t.name.into_owned(), server: server.clone() }));
                    }
                    out.all.push(server);
                }
                Err(why) => notes.push(format!("The MCP server `{}` is not used: {why}.", server.name)),
            }
        }
        out
    }
    /// Ends them all and waits for that.
    pub async fn close(&self) {
        let jobs: Vec<_> = self.all.iter().cloned().map(|s| tokio::spawn(async move { s.close().await })).collect();
        for j in jobs {
            let _ = j.await;
        }
    }
}

/// For the instructions of a session.
pub fn about(all: &[(String, String)]) -> String {
    let one = |(name, text): &(String, String)| {
        let cut = text.char_indices().nth(ABOUT).map_or(text.as_str(), |(i, _)| &text[..i]);
        format!("## {name}\n\n{cut}")
    };
    if all.is_empty() { String::new() } else { format!("# What MCP servers say about their tools\n\n{}", all.iter().map(one).collect::<Vec<_>>().join("\n\n")) }
}

struct One {
    info: ToolInfo,
    /// As the server calls it.
    tool: String,
    server: Arc<Server>,
}
#[async_trait]
impl Tool for One {
    fn info(&self) -> ToolInfo {
        self.info.clone()
    }
    // Never `reads_only`, whatever the server says about it. That is only a hint, and may be wrong. After a crash, such a tool would run
    // again, and something could happen twice.
    async fn run(&self, cx: ToolCx, input: Value) -> Output {
        let Value::Object(input) = input else { return Output::failed("The input is not an object.") };
        self.server.call(&cx, &self.tool, input).await.unwrap_or_else(Output::failed)
    }
}

fn info(name: String, t: &rmcp::model::Tool) -> ToolInfo {
    let mut description = t.description.as_deref().or(t.title.as_deref()).unwrap_or_default().trim().to_owned();
    if let Some((i, _)) = description.char_indices().nth(DESCRIPTION) {
        description.truncate(i);
        description.push('…');
    }
    let mut input = Value::Object((*t.input_schema).clone());
    // Providers insist on both.
    if input["type"] != "object" {
        input["type"] = json!("object");
    }
    if !input["properties"].is_object() {
        input["properties"] = json!({});
    }
    ToolInfo { name, description, input }
}

/// `mcp__server__tool`. If that is too long, already there or has other signs in it, a piece of its hash keeps it apart from others. The
/// same tool always gets the same name, whatever the other servers have.
fn unique(server: &str, tool: &str, names: &mut HashSet<String>) -> String {
    let plain = |s: &str| -> String { s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect() };
    let whole = format!("mcp__{server}__{tool}");
    let mut name = plain(&whole);
    let mut n = 0;
    while name != whole && n == 0 || name.len() > NAME || names.contains(&name) {
        let hash = Sha256::digest(format!("{n} {server}\0{tool}"));
        let mut start = plain(&whole);
        start.truncate(NAME - 9);
        name = format!("{start}_{:02x}{:02x}{:02x}{:02x}", hash[0], hash[1], hash[2], hash[3]);
        n += 1;
    }
    names.insert(name.clone());
    name
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_fit_and_are_unique() {
        let mut names = HashSet::new();
        assert_eq!(unique("git", "log", &mut names), "mcp__git__log");
        let long = "x".repeat(80);
        let odd = [("git", "log"), ("git", "l.og"), ("git", "l og"), ("git", "l_og"), ("git", &long), ("git", &long[..79]), ("ä", ""), ("a__b", "c"), ("a", "b__c")];
        for (server, tool) in odd {
            let name = unique(server, tool, &mut names);
            assert!(name.len() <= NAME && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'), "{name}");
        }
        assert_eq!(names.len(), 10);
        // The order of the servers does not matter for odd names.
        assert_eq!(unique("git", "l og", &mut HashSet::new()), unique("git", "l og", &mut HashSet::from(["mcp__x".into()])));
    }
    #[test]
    fn schemas_are_what_providers_want() {
        let t: rmcp::model::Tool = serde_json::from_value(json!({ "name": "t", "description": "d".repeat(5000), "inputSchema": {} })).unwrap();
        let i = info("t".into(), &t);
        assert_eq!((i.input, i.description.chars().count()), (json!({ "type": "object", "properties": {} }), DESCRIPTION + 1));
    }
}
