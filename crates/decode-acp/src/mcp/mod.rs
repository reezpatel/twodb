//! The MCP servers of a session: which ones may run, and how they are started.
pub mod config;
mod http;
mod program;

pub use agent_mcp::{Servers, about};

use agent_acp::{McpHow, McpServer};
use agent_mcp::{Client, How, NewServer};
use agent_tools::Tools;
use std::{path::PathBuf, sync::Arc};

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

/// One that does not work becomes a note.
pub async fn start(servers: Vec<McpServer>, rules: Rules, notes: &mut Vec<String>) -> Servers {
    let mut note = |name: &str, why: &str| notes.push(format!("The MCP server `{name}` is not used: {why}."));
    let mut all = vec![];
    for s in servers {
        let secrets = secrets(&s.how);
        let how = match s.how {
            McpHow::Program { .. } if !rules.programs => Err("it is a program, and commands are switched off".to_owned()),
            McpHow::Program { command, args, env } => {
                let (holder, folder) = (rules.holder.clone(), rules.folder.clone());
                Ok(How::Program(Arc::new(program::Held { name: s.name.clone(), holder, folder, command, args, env, secrets: secrets.clone() })))
            }
            McpHow::Http { url, headers } => {
                let private = rules.private || rules.near.contains(&url);
                http::client(&url, private).map(|client| How::Http { client, url, headers })
            }
        };
        match how {
            Ok(how) => all.push(NewServer { name: s.name, how, secrets }),
            Err(why) => note(&s.name, &why),
        }
    }
    let tools = rules.tools;
    let shorten = move |cx: &agent_core::ToolCx, text: String| {
        let (tools, session, call) = (tools.clone(), cx.session.clone(), cx.call.clone());
        Box::pin(async move { tools.shorten(&session, &call, text).await }) as _
    };
    let out = Servers::start(all, Client { name: "decode-acp", version: env!("CARGO_PKG_VERSION") }, Arc::new(shorten)).await;
    out.failed.iter().for_each(|(name, why)| note(name, why));
    out
}
/// What must not be in a text from a server.
fn secrets(how: &McpHow) -> Vec<String> {
    match how {
        McpHow::Program { env, .. } => env.iter().map(|(_, v)| v.clone()).collect(),
        McpHow::Http { url, headers } => agent_mcp::secrets_of(url, headers),
    }
}
