//! Puts together what a session needs: the files of its folder, the settings, the tools and the MCP servers.
use crate::{
    files::Reach,
    found::{self, Offer, Places},
    given::{self, Given},
    inspector::Inspector,
    instructions::{self, About},
    mcp::{self, Rules, Servers, config},
    model::Provider,
    running::Running,
    settings::Settings,
};
use agent_acp::{Host, McpServer, ModelChoice, Opened, Opening};
use agent_core::{Checked, Conditions, Error, Exchange, Quota, Result, Store};
use agent_tools::{ToolSettings, Tools};
use async_trait::async_trait;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::{Duration, SystemTime},
};
use tokio_util::sync::CancellationToken;

/// Long outputs that nobody used for so long are deleted.
const OUTPUTS: Duration = Duration::from_secs(30 * 86_400);

pub struct Machine {
    pub settings: Settings,
    pub provider: Arc<Provider>,
    pub store: Arc<dyn Store>,
    pub inspector: Option<Inspector>,
    pub outputs: PathBuf,
    /// This program, see `hold`.
    pub holder: PathBuf,
    /// `false`: no program is ever started, and only files in the folder of the session are reached.
    pub commands: bool,
    pub sessions: Arc<Sessions>,
    pub running: Running,
}
/// Those that are open.
#[derive(Default)]
pub struct Sessions(Mutex<HashMap<String, Sitting>>);
struct Sitting {
    tools: Tools,
    servers: Vec<Arc<Servers>>,
}
impl Sitting {
    async fn close(self) {
        futures_util::future::join_all(self.servers.iter().map(|s| s.close())).await;
    }
}
impl Sessions {
    fn all(&self) -> MutexGuard<'_, HashMap<String, Sitting>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Machine {
    /// Tools, instructions and all that comes from files.
    async fn put_together(&self, o: &Opening) -> Result<(Opened, Sitting)> {
        let folder = o.folder.clone().ok_or_else(|| Error::new("folder.missing", "A session needs a folder."))?;
        let folder = folder.canonicalize().ok().filter(|f| f.is_dir());
        let folder = folder.ok_or_else(|| Error::new("folder.missing", format!("There is no folder {}.", o.folder.as_deref().unwrap_or(Path::new("")).display())))?;
        let mut notes = self.settings.notes.clone();
        let tools = self.tools(&folder)?;
        let reach = Reach { only: (!self.commands).then(|| folder.clone()) };
        let rules = Rules { holder: self.holder.clone(), folder: folder.clone(), programs: self.commands, private: self.commands, near: self.settings.near_servers.clone(), tools: tools.clone() };
        let given = Given::read(&o.more.0, &mut notes);
        let all = self.servers(o, &given, &folder, &reach, &mut notes);
        let servers = mcp::start(all.clone(), rules.clone(), &mut notes).await;
        let always: HashSet<String> = o.mcp.iter().map(|s| s.name.clone()).collect();
        let common = given::Common { all: &all, running: &servers, always: &always };
        let plans = given::plans(&given.agents, &variable, &mut notes);
        let extra = given::start(&plans, &common, &rules, &mut notes).await;

        let own_home = std::env::home_dir().filter(|_| self.commands);
        let places = Places::new(&folder, own_home, &reach, &self.settings).with(given.skills, given.hidden);
        let found = found::find(&places, self.commands, &mut notes);
        let zone = self.settings.zone();
        let about = About { folder: &folder, day: self.day(&o.session, &zone).await?, zone: &zone, commands: self.commands };
        let around = instructions::surroundings(&about);
        let project = instructions::of_folder(&folder, &reach, &mut notes);
        let global = self.settings.instructions.trim();
        let global = if global.is_empty() { String::new() } else { format!("# Instructions of the user\n\n{global}") };
        let servers_say = mcp::about(&servers.about);
        let join = |parts: &[&str]| parts.iter().filter(|p| !p.is_empty()).copied().collect::<Vec<_>>().join("\n\n");

        let mut s = agent_core::Settings::new(self.usual_model().await?, join(&[instructions::ours(), &around, &global, &project, &servers_say]));
        s.effort = self.settings.effort;
        s.zone = zone;
        s.tools = tools.all().into_iter().chain(servers.tools.iter().cloned()).map(|t| self.running.tool(t)).collect();
        s.skills = found.skills;
        let names: Vec<String> = s.tools.iter().map(|t| t.info().name).collect();
        let models = if found.agents.iter().any(|a| a.wants_model()) || given.agents.iter().any(|a| a.model.is_some()) { self.provider.ids().await } else { vec![] };
        let offer = Offer { tools: &names, names: &self.settings.model_names, models: &models };
        // A sub-agent has its own text, but works in the same place.
        let more = |servers_say: &str| join(&[&around, &global, &project, servers_say]);
        s.agents = found.agents.into_iter().map(|a| a.ready(&offer, &more(&servers_say), &mut notes)).collect();
        let around = given::Around { offer, text: &more, running: &self.running };
        for (a, plan) in given.agents.into_iter().zip(plans) {
            if !s.agents.iter().any(|o| o.name == a.name) {
                s.agents.push(given::ready(a, plan, &common, &extra, &around, &mut notes));
            }
        }
        let extra: Vec<_> = extra.servers().collect();
        let servers = std::iter::once(Arc::new(servers)).chain(extra).collect();
        Ok((Opened { settings: s, commands: found.commands, notes }, Sitting { tools, servers }))
    }
    fn tools(&self, folder: &Path) -> Result<Tools> {
        let mut t = ToolSettings::new(folder, &self.outputs);
        t.commands = self.commands;
        t.inside_only = !self.commands;
        t.private_addresses = self.commands;
        Tools::new(t)
    }
    /// The nearest wins: client, folder, settings, and then what the client gave as shared.
    fn servers(&self, o: &Opening, given: &Given, folder: &Path, reach: &Reach, notes: &mut Vec<String>) -> Vec<McpServer> {
        let mut all = o.mcp.clone();
        let mut add = |more: Vec<McpServer>| {
            for s in more {
                if !all.iter().any(|a| a.name == s.name) {
                    all.push(s);
                }
            }
        };
        // An agent without commands could write this file itself, and so send our environment to any address.
        let of_folder: Option<config::Vars> = if self.commands { Some(&variable) } else { None };
        for level in crate::files::levels(folder, reach) {
            let path = level.join(".mcp.json");
            let read = reach.read(&path, 1 << 20).map_err(|e| e.to_string()).and_then(|t| match t {
                None => Ok(None),
                Some((_, false)) => Err("it is too long".into()),
                Some((text, true)) => config::parse(&text).map(Some),
            });
            match read {
                Ok(None) => {}
                Ok(Some(found)) => add(config::servers(&found, &path.display().to_string(), of_folder, notes)),
                Err(why) => notes.push(format!("{} was not read: {why}.", path.display())),
            }
        }
        add(config::servers(&self.settings.mcp_servers, "the settings", Some(&variable), notes));
        add(config::servers(&given.mcp_servers, "the shared settings", Some(&variable), notes));
        all
    }
    /// When the session began, so that the instructions stay the same.
    async fn day(&self, session: &str, zone: &str) -> Result<String> {
        let created = self.store.session(session).await?.map(|s| s.created);
        let at = created.and_then(chrono::DateTime::from_timestamp_millis).unwrap_or_else(chrono::Utc::now);
        let zone: chrono_tz::Tz = zone.parse().unwrap_or(chrono_tz::UTC);
        Ok(at.with_timezone(&zone).format("%A, %-d %B %Y").to_string())
    }
    async fn usual_model(&self) -> Result<String> {
        if !self.settings.model.is_empty() {
            return Ok(self.settings.model.clone());
        }
        let first = self.provider.ids().await.into_iter().next();
        first.ok_or_else(|| Error::new("model.missing", "No model is set, and the provider does not tell which ones it has. Set `model` in the settings."))
    }
    /// Ends everything that was started for the sessions. Leave the turns before, or they would go on with the next tool.
    pub async fn end(&self) {
        let all: Vec<_> = self.sessions.all().drain().map(|(_, s)| s).collect();
        let jobs: Vec<_> = all.into_iter().map(|s| tokio::spawn(s.close())).collect();
        self.running.end().await;
        for j in jobs {
            let _ = j.await;
        }
        if let Some(i) = &self.inspector {
            i.close(Duration::from_secs(1));
        }
    }
}

fn variable(name: &str) -> Option<String> {
    std::env::var(name).ok()
}

#[async_trait]
impl Host for Machine {
    async fn open(&self, o: &Opening) -> Result<Opened> {
        let (opened, sitting) = self.put_together(o).await?;
        for n in &opened.notes {
            tracing::warn!(session = o.session, "{n}");
        }
        let old = self.sessions.all().insert(o.session.clone(), sitting);
        if let Some(old) = old {
            // Opened anew, so its servers were started anew too.
            tokio::spawn(old.close());
        }
        Ok(opened)
    }
    async fn close(&self, session: &str) {
        let sitting = self.sessions.all().remove(session);
        if let Some(s) = sitting {
            s.tools.forget(session);
            s.close().await;
        }
    }
    async fn deleted(&self, session: &str) {
        if let Some(i) = &self.inspector {
            i.deleted(session);
        }
        let outputs = Tools::outputs_of(&self.outputs, session);
        match tokio::fs::remove_dir_all(&outputs).await {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => tracing::warn!("{} could not be deleted: {e}", outputs.display()),
            _ => {}
        }
    }
    async fn models(&self) -> Vec<ModelChoice> {
        let mut all: Vec<ModelChoice> = self.provider.choices().await.into_iter().map(|(id, name)| ModelChoice { id, name }).collect();
        let usual = &self.settings.model;
        if !usual.is_empty() {
            let place = all.iter().position(|m| m.id == *usual);
            let first = place.map(|p| all.remove(p)).unwrap_or_else(|| ModelChoice { id: usual.clone(), name: usual.clone() });
            all.insert(0, first);
        }
        all
    }
    async fn quota(&self, model: &str) -> Result<Option<Quota>> {
        self.provider.quota(model).await.map_err(|e| Error::new("model.quota", e.message))
    }
    fn conditions(&self) -> Option<Arc<dyn Conditions>> {
        self.commands.then(|| Arc::new(InFolder { sessions: self.sessions.clone(), store: self.store.clone(), running: self.running.clone() }) as Arc<dyn Conditions>)
    }
    fn exchange(&self, session: &str, x: Exchange) {
        if let Some(i) = &self.inspector {
            i.add(session, x);
        }
    }
}

/// Runs the command of a poke in the folder of its session.
struct InFolder {
    sessions: Arc<Sessions>,
    store: Arc<dyn Store>,
    running: Running,
}
impl InFolder {
    async fn tools(&self, session: &str) -> Option<Tools> {
        let mut id = session.to_owned();
        loop {
            if let Some(s) = self.sessions.all().get(&id) {
                return Some(s.tools.clone());
            }
            // A sub-agent works in the folder of its caller.
            id = self.store.session(&id).await.ok()??.parent?;
        }
    }
}
#[async_trait]
impl Conditions for InFolder {
    async fn command(&self, session: &str, command: &str, cancel: CancellationToken) -> Option<Checked> {
        let conditions = self.tools(session).await?.conditions()?;
        let (session, command) = (session.to_owned(), command.to_owned());
        self.running.run(&cancel, |own| async move { conditions.command(&session, &command, own).await }).await
    }
    async fn job(&self, _: &str, _: &str, _: CancellationToken) -> Option<Checked> {
        None
    }
}

/// Deletes long outputs that are too old. Blocks.
pub fn tidy(outputs: &Path) {
    let old = |m: std::fs::Metadata| m.modified().ok().and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|age| age > OUTPUTS);
    for dir in std::fs::read_dir(outputs).into_iter().flatten().flatten() {
        for f in std::fs::read_dir(dir.path()).into_iter().flatten().flatten() {
            if f.metadata().is_ok_and(old) {
                let _ = std::fs::remove_file(f.path());
            }
        }
        // Only if nothing is left in it.
        let _ = std::fs::remove_dir(dir.path());
    }
}
