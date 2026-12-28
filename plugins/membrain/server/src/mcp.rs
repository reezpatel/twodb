//! The MCP servers that Nora and her Niris can use. Connections stay for a while, as every turn asks for them.
use crate::tools::{Called, Who, log, plugins::cut};
use agent_core::{Output, Tool, ToolCx, ToolInfo};
use agent_mcp::{Client, How, NewServer, Servers};
use decode_api::ReadyServer;
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{Arc, LazyLock, Mutex, PoisonError},
    time::{Duration, Instant},
};
use twodb_sdk::prelude::*;

/// Then the tools are asked for again.
const FRESH: Duration = Duration::from_secs(15 * 60);
/// A server that does not answer must not make every message slow.
const AFTER_FAILURE: Duration = Duration::from_secs(120);

type Whose = (WorkspaceId, UserId);
struct Slot {
    /// With all secrets, so a new one counts at once.
    of: String,
    at: Instant,
    servers: Arc<Servers>,
}
static ALL: LazyLock<Mutex<HashMap<Whose, Arc<tokio::sync::Mutex<Option<Slot>>>>>> = LazyLock::new(Mutex::default);

/// One that is replaced goes on until the last turn that uses it is over. It ends by itself then.
pub async fn servers(who: &Who, all: Vec<ReadyServer>) -> Arc<Servers> {
    let of = serde_json::to_string(&all).unwrap_or_default();
    let mine = {
        let mut slots = ALL.lock().unwrap_or_else(PoisonError::into_inner);
        slots.retain(|_, s| Arc::strong_count(s) > 1 || s.try_lock().is_ok_and(|s| s.as_ref().is_some_and(|s| s.at.elapsed() < FRESH)));
        slots.entry((who.cx.scope().workspace, who.user)).or_default().clone()
    };
    // Nora and several Niris may begin at the same time.
    let mut slot = mine.lock().await;
    if let Some(s) = &*slot
        && s.of == of
        && s.at.elapsed() < if s.servers.failed.is_empty() { FRESH } else { AFTER_FAILURE }
    {
        return s.servers.clone();
    }
    let mut new = vec![];
    let mut failed = vec![];
    for s in all {
        let headers: Vec<_> = s.headers.into_iter().collect();
        let mut secrets = agent_mcp::secrets_of(&s.address, &headers);
        secrets.extend(s.secrets);
        match who.cx.http().get(&s.address).map_err(|e| e.message.to_string()) {
            Ok(r) => new.push(NewServer { name: s.name, how: How::Http { client: r.build_split().0, url: s.address, headers }, secrets }),
            Err(why) => failed.push((s.name, agent_mcp::hide(&secrets, &why))),
        }
    }
    let hidden: Vec<String> = new.iter().flat_map(|s| s.secrets.clone()).collect();
    let shorten = Arc::new(move |_: &ToolCx, t: String| {
        let t = cut(agent_mcp::hide(&hidden, &t));
        Box::pin(async move { t }) as _
    });
    let mut servers = Servers::start(new, Client { name: "twodb-membrain", version: env!("CARGO_PKG_VERSION") }, shorten).await;
    servers.failed.extend(failed);
    let servers = Arc::new(servers);
    *slot = Some(Slot { of, at: Instant::now(), servers: servers.clone() });
    servers
}

pub fn tools(who: &Who, all: &Servers) -> Vec<Arc<dyn Tool>> {
    all.tools.iter().map(|t| Arc::new(Logged { who: who.clone(), tool: t.clone() }) as _).collect()
}
/// The user can look at every call.
struct Logged {
    who: Who,
    tool: Arc<dyn Tool>,
}
#[agent_core::async_trait]
impl Tool for Logged {
    fn info(&self) -> ToolInfo {
        self.tool.info()
    }
    async fn run(&self, cx: ToolCx, input: Value) -> Output {
        let called = Called { niri: self.who.niri, method: self.tool.info().name, input: input.to_string(), began: self.who.cx.now() };
        let out = self.tool.run(cx, input).await;
        let (text, failed) = (out.text.clone(), out.failed);
        if let Err(e) = self.who.cx.db().tx(move |tx| log(tx, called, if failed { Err(&text) } else { Ok(&text) })).await {
            warn!("a call of an MCP server is not in the list of the user: {e}");
        }
        out
    }
}
