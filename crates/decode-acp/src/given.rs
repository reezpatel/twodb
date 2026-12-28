//! What a client that knows this program gives with a session: skills, MCP servers and sub-agents that count only for it. It is in
//! `_meta["io.twodb/session"]` of ACP. All of it comes after what is found in files and in the settings.
use crate::{
    found::{self, Kind, Offer},
    mcp::{self, Rules, Servers, config},
    running::Running,
};
use agent_acp::McpServer;
use agent_core::{SubAgent, Tool};
use futures_util::future::join_all;
use serde::Deserialize;
use serde_json::{Map, Value};
use std::{collections::HashSet, path::PathBuf, sync::Arc};

#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Given {
    /// Folders, each with a `SKILL.md`.
    pub skills: Vec<PathBuf>,
    /// Skills that are really in this folder are not used if they are found elsewhere, e.g. over a link in the home folder. They may be for
    /// others.
    pub hidden: Option<PathBuf>,
    /// As in `.mcp.json`.
    pub mcp_servers: Map<String, Value>,
    pub agents: Vec<GivenAgent>,
    /// For the user.
    pub notes: Vec<String>,
}
#[derive(Default, Deserialize)]
#[serde(default)]
pub struct GivenAgent {
    pub name: String,
    pub description: String,
    pub instructions: String,
    pub model: Option<String>,
    pub tools: Option<Vec<String>>,
    /// In place of all that the session has. Without them, it has the same as the session.
    pub skills: Option<Vec<PathBuf>>,
    pub mcp_servers: Option<Map<String, Value>>,
    /// Always, on top.
    pub own_skills: Vec<PathBuf>,
    pub own_mcp_servers: Map<String, Value>,
}

impl Given {
    pub fn read(v: &Value, notes: &mut Vec<String>) -> Given {
        if v.is_null() {
            return Given::default();
        }
        match Given::deserialize(v) {
            Ok(mut g) => {
                notes.append(&mut g.notes);
                g
            }
            // Not the error itself: there may be keys in it.
            Err(_) => {
                notes.push("What the client gave for this session cannot be read, so shared skills, servers and sub-agents are missing.".into());
                Given::default()
            }
        }
    }
}

/// The servers of a session, for its sub-agents.
pub struct Common<'a> {
    pub all: &'a [McpServer],
    pub running: &'a Servers,
    /// Those from the client itself, e.g. the memory. A sub-agent has them in any case.
    pub always: &'a HashSet<String>,
}
/// Servers that only sub-agents have.
#[derive(Default)]
pub struct Extra(Vec<(McpServer, Arc<Servers>)>);
/// The servers of one sub-agent.
struct Wanted {
    /// Nothing is left of those of the session but `always`.
    instead: bool,
    servers: Vec<McpServer>,
}

impl GivenAgent {
    fn wanted(&self, vars: config::Vars, notes: &mut Vec<String>) -> Wanted {
        let from = format!("the sub-agent `{}`", self.name);
        let mut servers = config::servers(&self.own_mcp_servers, &from, Some(vars), notes);
        let chosen = self.mcp_servers.as_ref().map(|all| config::servers(all, &from, Some(vars), notes));
        let instead = chosen.is_some();
        for s in chosen.into_iter().flatten() {
            if !servers.iter().any(|o| o.name == s.name) {
                servers.push(s);
            }
        }
        Wanted { instead, servers }
    }
}

/// What is needed besides the names and texts of the sub-agents.
pub struct Around<'a> {
    pub offer: Offer<'a>,
    /// All of its instructions after its own ones, with what its servers say.
    pub text: &'a dyn Fn(&str) -> String,
    pub running: &'a Running,
}

pub fn plans(agents: &[GivenAgent], vars: config::Vars, notes: &mut Vec<String>) -> Vec<Plan> {
    agents.iter().map(|a| Plan(a.wanted(vars, notes))).collect()
}
/// Starts the servers that the session does not have.
pub async fn start(plans: &[Plan], common: &Common<'_>, rules: &Rules, notes: &mut Vec<String>) -> Extra {
    let mut new: Vec<McpServer> = vec![];
    for s in plans.iter().flat_map(|p| &p.0.servers) {
        if !common.all.contains(s) && !new.contains(s) {
            new.push(s.clone());
        }
    }
    let started = join_all(new.iter().map(|s| async {
        let mut notes = vec![];
        let servers = mcp::start(vec![s.clone()], rules.clone(), &mut notes).await;
        (servers, notes)
    }))
    .await;
    let mut extra = Extra::default();
    for (s, (servers, more)) in new.into_iter().zip(started) {
        notes.extend(more);
        extra.0.push((s, Arc::new(servers)));
    }
    extra
}
pub struct Plan(Wanted);

impl Extra {
    pub fn servers(&self) -> impl Iterator<Item = Arc<Servers>> + '_ {
        self.0.iter().map(|(_, s)| s.clone())
    }
    /// The tools of a server and what it says.
    fn of(&self, s: &McpServer, common: &Common) -> (Vec<Arc<dyn Tool>>, Vec<(String, String)>) {
        let servers = self.0.iter().find(|(o, _)| o == s).map_or(common.running, |(_, r)| r);
        let tools = servers.tools.iter().zip(&servers.owners).filter(|(_, o)| **o == s.name).map(|(t, _)| t.clone()).collect();
        (tools, servers.about.iter().filter(|(n, _)| *n == s.name).cloned().collect())
    }
}
fn name(t: &Arc<dyn Tool>) -> String {
    t.info().name
}

pub fn ready(a: GivenAgent, Plan(plan): Plan, common: &Common, extra: &Extra, around: &Around, notes: &mut Vec<String>) -> SubAgent {
    let mut own: Vec<Arc<dyn Tool>> = vec![];
    let keeps = |server: &String| (!plan.instead || common.always.contains(server)) && !plan.servers.iter().any(|s| s.name == *server);
    let mut says: Vec<_> = common.running.about.iter().filter(|(n, _)| keeps(n)).cloned().collect();
    let mut names = around.offer.tools.to_vec();
    for s in &plan.servers {
        let (tools, said) = extra.of(s, common);
        says.extend(said);
        names.extend(tools.iter().map(name));
        // A list of tools that says nothing of a server does not take it away: it was given for a reason.
        let only: Vec<String> = a.tools.iter().flatten().filter_map(|t| found::tools(t, &tools.iter().map(name).collect::<Vec<_>>())).flatten().collect();
        own.extend(tools.into_iter().filter(|t| only.is_empty() || only.contains(&name(t))));
    }
    let mut seen = HashSet::new();
    own.retain(|t| seen.insert(name(t)));
    // Whoever starts it can be another sub-agent, with servers of its own.
    let all = |s: &Servers| s.tools.iter().map(name).zip(s.owners.iter().cloned()).collect::<Vec<_>>();
    let theirs = extra.0.iter().flat_map(|(_, s)| all(s));
    let without = all(common.running).into_iter().chain(theirs).filter(|(_, server)| !keeps(server)).map(|(t, _)| t).collect();

    let kind = Kind { from: format!("The sub-agent `{}`", a.name), name: a.name, description: a.description, text: a.instructions, model: a.model, tools: a.tools, ..Kind::default() };
    let offer = Offer { tools: &names, ..around.offer };
    let made = kind.ready(&offer, &(around.text)(&mcp::about(&says)), notes);
    SubAgent {
        without,
        skills: a.skills.map(|s| found::skills(&s, notes)),
        own_skills: found::skills(&a.own_skills, notes),
        own_tools: own.into_iter().map(|t| around.running.tool(t)).collect(),
        ..made
    }
}
