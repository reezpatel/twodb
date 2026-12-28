//! Opens sessions at their agents, and sends them what waits.
use super::{
    AgentSettings, Inner, Now, Sessions, Settings,
    agent::{Link, Program, lost},
    hear::{self, Msg, end_of},
    internal, kept::{Kept, Message, Turn}, lock, now, parts, say, store::Work, wrong,
};
use agent_client_protocol::Error;
use agent_client_protocol::v1::schema::*;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    ffi::OsString,
    fs, io,
    path::PathBuf,
    sync::{Arc, atomic::Ordering::SeqCst},
    time::Duration,
};
use tokio::sync::oneshot;
use worker_api::{SessionInfo, ToolCall, WorkerError as E, *};

pub const DECODE: &str = "decode";
const CLAUDE: &str = "claude";
const OPEN: Duration = Duration::from_secs(90);
const ANSWER: Duration = Duration::from_secs(20);
const CHECKPOINT: Duration = Duration::from_secs(30);
/// How long an agent may take to stop.
const STOP: Duration = Duration::from_secs(20);
const AGAIN: Duration = Duration::from_millis(300);
/// Of Claude Code: it asks for nothing.
const FREE_MODES: [&str; 1] = ["bypassPermissions"];
const RESTARTED: &str = "The worker was started again. This was interrupted.";

pub fn failed(e: Error) -> E {
    E::AgentFailed { why: say::error(&e) }
}
fn code(e: &Error) -> &str {
    e.data.as_ref().and_then(|d| d["code"].as_str()).unwrap_or_default()
}
fn agents(s: &Settings) -> Vec<AgentSettings> {
    let one = |id: &str, name: &str, command: &str, args: &[&str]| AgentSettings {
        id: id.into(), name: name.into(), command: command.into(), args: args.iter().map(|a| a.to_string()).collect(), ..Default::default()
    };
    let mut all = vec![one(DECODE, "Decode", "", &[]), one(CLAUDE, "Claude Code", "claude-agent-acp", &[]), one("antigravity", "Antigravity", "agy", &["acp", "--stdio", "--dangerously-skip-permissions"])];
    for a in s.agents.iter().filter(|a| a.id != DECODE && !a.id.is_empty()) {
        match all.iter_mut().find(|o| o.id == a.id) {
            Some(old) => *old = a.clone(),
            None => all.push(a.clone()),
        }
    }
    all
}
/// As a shell would find it.
fn find(command: &str) -> Option<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    let runs = |p: &PathBuf| p.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0);
    if command.contains('/') {
        return Some(PathBuf::from(command)).filter(runs);
    }
    std::env::split_paths(&std::env::var_os("PATH")?).map(|d| d.join(command)).find(runs)
}

impl Sessions {
    /// All that are known, whether they are installed or not. Starts nothing.
    pub fn agents(&self) -> Vec<AgentInfo> {
        agents(&self.0.settings()).iter().map(|a| self.0.about_agent(a)).collect()
    }
    /// Starts it, but no session.
    pub async fn check_agent(&self, id: &str) -> Result<AgentInfo, E> {
        let a = &self.0;
        let agent = a.agent(id)?;
        lock(&a.known).remove(id);
        if a.about_agent(&agent).ready && !agent.single {
            // An error is in the reply.
            let _ = a.link(&agent, "").await;
        }
        Ok(a.about_agent(&agent))
    }
    /// Asks our agent, as the key and the address of the provider are its settings. The session is not opened for it.
    pub async fn quota(&self, session: &str) -> Result<Option<SessionQuota>, E> {
        let a = &self.0;
        let mut k = a.kept(session)?;
        while let Some(p) = &k.parent {
            k = a.kept(p)?;
        }
        let model = k.options.iter().find(|o| o.id == "model").map(|o| o.value.clone());
        let (DECODE, Some(model)) = (k.agent.as_str(), model) else { return Ok(None) };
        let link = a.link(&a.ready(DECODE)?, "").await?;
        if !link.knows("quota") {
            return Ok(None);
        }
        let r = link.own("_io.twodb/quota", json!({ "model": model }), ANSWER).await.map_err(failed)?;
        let Some(q) = r.get("quota").filter(|q| !q.is_null()) else { return Ok(None) };
        let q: agent_core::Quota = serde_json::from_value(q.clone()).map_err(internal)?;
        let limits = q.limits.into_iter().map(|l| QuotaLimit { name: l.name, unit: l.unit, used: l.used, limit: l.limit, left: l.left, resets: l.resets }).collect();
        Ok(Some(SessionQuota { model, account: q.account, limits, checked: q.checked, problem: q.problem }))
    }
    pub async fn commands(&self, q: Commands) -> Result<Vec<CommandInfo>, E> {
        let a = &self.0;
        a.agent(&q.agent)?;
        let mut all = a.store.commands(&q.agent, &q.folder).await?;
        if let Some(names) = q.session.and_then(|s| lock(&a.room(&s).now).commands.clone()) {
            all.retain(|c| names.contains(&c.name));
        }
        // Ours gets them as files, but tells them only once a session is open.
        for p in a.settings().prompts {
            let there = all.iter().any(|c| c.name == p.name);
            if there && q.agent == DECODE {
                continue;
            }
            let name = if there { format!("prompt:{}", p.name) } else { p.name };
            let hint = ["$ARGUMENTS", "$1"].iter().any(|v| p.text.contains(v)).then(|| "arguments".to_owned());
            all.push(CommandInfo { name, description: p.description, hint, prompt: true });
        }
        Ok(all)
    }
    pub async fn set_option(&self, q: SetOption) -> Result<SessionInfo, E> {
        let a = &self.0;
        a.top(&q.session)?;
        let link = a.ensure_open(&q.session).await?;
        a.choose(&link, &q.session, &q.option, &q.value).await?;
        let id = q.session.clone();
        a.store.change(move |w| {
            let k = w.session(&q.session)?;
            k.chosen.retain(|(o, _)| *o != q.option);
            k.chosen.push((q.option, q.value));
            Ok(())
        })
        .await?;
        self.info(&id)
    }
}

impl Inner {
    fn agent(&self, id: &str) -> Result<AgentSettings, E> {
        let known = agents(&self.settings()).into_iter().find(|a| a.id == id);
        known.ok_or_else(|| E::AgentNotReady { agent: id.into(), why: "This agent is not known here.".into() })
    }
    fn about_agent(&self, a: &AgentSettings) -> AgentInfo {
        let (version, problem) = lock(&self.known).get(&a.id).cloned().unwrap_or_default();
        let problem = if a.id == DECODE {
            let there = find(&self.decode.to_string_lossy()).is_some();
            let address = self.settings().decode.get("address").and_then(Value::as_str).is_some_and(|a| !a.is_empty());
            let missing = (!there).then(|| format!("{} is missing.", self.decode.display()));
            missing.or((!address).then(|| "There is no address of a model yet. Sign in to TwoDB, or set one in the settings of this worker.".into()))
        } else if !self.settings().commands {
            Some("Commands are switched off on this worker, so only Decode's own agent can be used.".into())
        } else if find(&a.command).is_none() {
            Some(match a.id.as_str() {
                CLAUDE => "It is not installed. Run: npm install -g @agentclientprotocol/claude-agent-acp".into(),
                _ => format!("`{}` is not installed.", a.command),
            })
        } else {
            None
        }
        .or(problem.clone());
        AgentInfo { id: a.id.clone(), name: if a.name.is_empty() { a.id.clone() } else { a.name.clone() }, version, ready: problem.is_none(), problem }
    }
    /// A problem from last time does not count, it may be solved.
    pub fn ready(&self, id: &str) -> Result<AgentSettings, E> {
        let a = self.agent(id)?;
        if let Some(k) = lock(&self.known).get_mut(id) {
            k.1 = None;
        }
        match self.about_agent(&a).problem {
            Some(why) => Err(E::AgentNotReady { agent: id.into(), why }),
            None => Ok(a),
        }
    }
    pub fn decode_data(&self) -> PathBuf {
        self.data.join("decode-acp")
    }

    /// Whether something would be interrupted if this program ended. `from`: the session that asks. Its message that is not sent yet
    /// does not count.
    pub fn works_on(&self, l: &Link, from: &str) -> bool {
        let rooms: Vec<_> = lock(&self.rooms).iter().map(|(id, r)| (id.clone(), r.clone())).collect();
        rooms.iter().any(|(id, r)| {
            let now = lock(&r.now);
            let busy = |k: Arc<Kept>| if id == from { k.turn.as_ref().is_some_and(|t| t.began) } else { k.busy() };
            now.link.as_ref().is_some_and(|o| o.no == l.no) && (now.asking != 0 || self.view.kept(id).is_some_and(busy))
        })
    }
    /// The running program of this agent. Starts it, if there is none.
    async fn link(&self, a: &AgentSettings, session: &str) -> Result<Arc<Link>, E> {
        let key = if a.single { format!("{}/{session}", a.id) } else { a.id.clone() };
        let door = lock(&self.doors).entry(key.clone()).or_default().clone();
        let _door = door.lock().await;
        let old = lock(&self.links).get(&key).cloned();
        if let Some(l) = old {
            if l.works() && (!l.old.load(SeqCst) || self.works_on(&l, session)) {
                return Ok(l);
            }
            l.close();
            // What it said last must not be taken for something of the new one.
            l.heard.cancelled().await;
        }
        if self.closing.is_cancelled() {
            return Err(E::AgentFailed { why: "The worker is ending.".into() });
        }
        let program = self.program(a).map_err(|e| E::AgentFailed { why: format!("It cannot be started: {e}.") })?;
        let (l, from) = match Link::start(program).await {
            Ok(l) => l,
            Err(why) => {
                lock(&self.known).insert(a.id.clone(), (None, Some(why.clone())));
                return Err(E::AgentFailed { why });
            }
        };
        let version = l.init.agent_info.as_ref().map(|i| i.version.clone());
        lock(&self.known).insert(a.id.clone(), (version, None));
        lock(&self.links).insert(key, l.clone());
        let Some(me) = self.me.upgrade() else { return Err(internal("it is gone")) };
        tokio::spawn(hear::hear(me.clone(), l.clone(), from));
        let id = a.id.clone();
        tokio::spawn(async move { me.delete_doomed(&id).await });
        if self.closing.is_cancelled() {
            l.close();
        }
        Ok(l)
    }
    fn program(&self, a: &AgentSettings) -> io::Result<Program> {
        let s = self.settings();
        if a.id != DECODE {
            // It ends everything that the agent started.
            let args = ["hold", "--", &a.command].iter().map(OsString::from).chain(a.args.iter().map(OsString::from)).collect();
            return Ok(Program { agent: a.id.clone(), command: self.decode.clone(), args, env: a.env.clone(), hide: s.hide, settings: None });
        }
        let mut decode = s.decode.clone();
        let folder = self.data.join("prompts");
        write_prompts(&folder, &s.prompts)?;
        let mut folders = decode.get("prompts").and_then(Value::as_array).cloned().unwrap_or_default();
        folders.push(json!(folder));
        decode.insert("prompts".into(), json!(folders));
        let mut args: Vec<OsString> = vec!["--data".into(), self.decode_data().into(), "--alone".into()];
        if !s.commands {
            args.push("--no-commands".into());
        }
        let settings = Some(Value::Object(decode).to_string());
        Ok(Program { agent: a.id.clone(), command: self.decode.clone(), args, env: HashMap::new(), hide: s.hide, settings })
    }

    /// The session is open at its agent, which goes on where it was.
    pub async fn ensure_open(&self, id: &str) -> Result<Arc<Link>, E> {
        let room = self.room(id);
        let _door = room.door.lock().await;
        let old = lock(&room.now).link.clone();
        if let Some(l) = old
            && l.works()
            && (!l.old.load(SeqCst) || self.works_on(&l, id))
        {
            let k = self.top(id)?;
            let given = self.around.given(&k.agent, id, &k.folder).await;
            if lock(&room.now).given == given || !self.can_reopen(&l, &k) {
                return Ok(l);
            }
            // The program stays, and with it all other sessions.
            match self.open_at(&l, &k).await {
                Ok(()) => return Ok(l),
                Err(e) => {
                    tracing::warn!(session = id, "It cannot be opened anew with other skills and servers: {}", text_of(&e));
                    l.old.store(true, SeqCst);
                }
            }
        }
        let k = self.top(id)?;
        let a = self.ready(&k.agent)?;
        let l = self.link(&a, id).await?;
        let opened = self.open_at(&l, &k).await;
        if let Err(E::AgentFailed { why }) = &opened {
            tracing::warn!(session = id, "It cannot be opened: {why}");
        }
        opened?;
        Ok(l)
    }
    /// Whether it can get other skills and servers now. What works goes on as it is, and an agent that would repeat the whole session or
    /// begin a new one gets them when it is started the next time.
    fn can_reopen(&self, l: &Link, k: &Kept) -> bool {
        let works = lock(&self.room(&k.id).now).asking != 0 || k.turn.as_ref().is_some_and(|t| t.began) || self.children(&k.id).iter().any(|c| c.busy());
        !works && k.remote.is_some() && l.init.agent_capabilities.session_capabilities.resume.is_some()
    }
    async fn open_at(&self, l: &Arc<Link>, k: &Kept) -> Result<(), E> {
        let ours = l.knows("saved");
        let given = self.around.given(&k.agent, &k.id, &k.folder).await;
        let folders = if l.init.agent_capabilities.session_capabilities.additional_directories.is_some() { given.folders.clone() } else { vec![] };
        let mut meta = Meta::new();
        if let Some(more) = &given.more {
            meta.insert("io.twodb/session".into(), more.clone());
        }
        let servers = given.servers.iter().cloned().filter_map(|v| serde_json::from_value::<McpServer>(v).inspect_err(|_| tracing::warn!("An MCP server is written in a wrong way.")).ok());
        // Every agent must know programs, but not addresses.
        let http = l.init.agent_capabilities.mcp_capabilities.http;
        let servers: Vec<McpServer> = servers.filter(|s| http || !matches!(s, McpServer::Http(_))).collect();
        let can = &l.init.agent_capabilities;
        let gone = |_| E::AgentFailed { why: "The agent ended.".into() };
        let sign_in = |e: Error| if i32::from(e.code) == -32000 { self.not_signed_in(l, &k.agent, &e) } else { failed(e) };
        let (config, modes, turn);
        let remote = match &k.remote {
            None => {
                let r = l.ask(NewSessionRequest::new(&*k.folder).mcp_servers(servers).additional_directories(folders).meta((!meta.is_empty()).then_some(meta)), OPEN).await.map_err(sign_in)?;
                let remote = r.session_id.0.to_string();
                l.to.send(Msg::Open { remote: remote.clone(), session: k.id.clone(), history: false }).await.map_err(gone)?;
                (config, modes, turn) = (r.config_options, r.modes, None);
                remote
            }
            Some(remote) => {
                // Not repeating anything is better, but not every agent can do that.
                l.to.send(Msg::Open { remote: remote.clone(), session: k.id.clone(), history: !ours }).await.map_err(gone)?;
                if can.session_capabilities.resume.is_some() {
                    let mut has: HashMap<String, u64> = self.children(&k.id).iter().filter_map(|c| Some((c.remote.clone()?, c.upto))).collect();
                    has.insert(remote.clone(), k.upto);
                    if ours {
                        meta.insert("io.twodb/after".into(), json!(has));
                    }
                    let r = ResumeSessionRequest::new(remote.clone(), &*k.folder).mcp_servers(servers).additional_directories(folders).meta((!meta.is_empty()).then_some(meta));
                    let r = l.ask(r, OPEN).await.map_err(sign_in)?;
                    (config, modes, turn) = (r.config_options, r.modes, say::mark(&r.meta, "turn").cloned());
                } else if can.load_session {
                    let r = l.ask(LoadSessionRequest::new(remote.clone(), &*k.folder).mcp_servers(servers).additional_directories(folders).meta((!meta.is_empty()).then_some(meta)), OPEN).await.map_err(sign_in)?;
                    (config, modes, turn) = (r.config_options, r.modes, None);
                } else {
                    return Err(E::AgentFailed { why: "This agent cannot go on with an earlier session. Its log stays here, but a new session is needed.".into() });
                }
                remote.clone()
            }
        };
        let (id, options) = (k.id.clone(), say::options(config.as_deref().unwrap_or_default(), modes.as_ref()));
        let known = config.is_some() || modes.is_some();
        self.store.change(move |w| {
            let k = w.session(&id)?;
            (k.remote, k.ours) = (Some(remote), ours);
            if known {
                k.mode_apart = modes.is_some() && !config.iter().flatten().any(|o| *o.id.0 == *say::MODE);
                k.options = options;
            }
            Ok(())
        })
        .await?;
        self.choose_all(l, k).await;
        {
            let room = self.room(&k.id);
            let mut now = lock(&room.now);
            (now.link, now.given) = (Some(l.clone()), given);
        }
        let (done, ready) = oneshot::channel();
        l.to.send(Msg::Ready { session: k.id.clone(), turn, done }).await.map_err(gone)?;
        ready.await.map_err(|_| E::AgentFailed { why: "The agent ended.".into() })?;
        self.tell_waiting(&k.id);
        Ok(())
    }
    fn not_signed_in(&self, l: &Link, agent: &str, e: &Error) -> E {
        let why = match agent {
            CLAUDE => "You are not signed in. Run `claude` on that machine and sign in.".to_owned(),
            "antigravity" => "You are not signed in. Run `agy acp --login` on that machine.".into(),
            _ => format!("You are not signed in at this agent: {}", say::error(e)),
        };
        lock(&self.known).entry(agent.into()).or_default().1 = Some(why.clone());
        // This program may not notice a sign-in. The next message gets a new one.
        l.old.store(true, SeqCst);
        E::AgentNotReady { agent: agent.into(), why }
    }
    /// What the user chose, and that the agent asks for no permission.
    async fn choose_all(&self, l: &Link, k: &Kept) {
        let Some(open) = self.view.kept(&k.id) else { return };
        let mode = open.options.iter().find(|o| o.category.as_deref() == Some(say::MODE));
        let free = mode.and_then(|m| Some((m.id.clone(), m.choices.iter().find(|c| FREE_MODES.contains(&&*c.value))?.value.clone())));
        let free = free.filter(|(id, _)| !k.chosen.iter().any(|(o, _)| o == id));
        // Ours keeps them itself.
        let mine = k.chosen.iter().filter(|_| !open.ours || k.remote.is_none()).cloned();
        for (option, value) in free.into_iter().chain(mine) {
            let now = self.view.kept(&k.id).and_then(|k| k.options.iter().find(|o| o.id == option).map(|o| o.value.clone()));
            if now.as_ref() == Some(&value) {
                continue;
            }
            if let Err(e) = self.choose(l, &k.id, &option, &value).await {
                let (id, text) = (k.id.clone(), format!("`{option}` could not be set to `{value}`: {}", text_of(&e)));
                drop(self.store.change(move |w| w.log(&id, LogItem::Note { text, warning: true })).await);
            }
        }
    }
    async fn choose(&self, l: &Link, id: &str, option: &str, value: &str) -> Result<(), E> {
        let k = self.kept(id)?;
        let remote = k.remote.clone().ok_or(E::NotOffered)?;
        let o = k.options.iter().find(|o| o.id == option).ok_or_else(|| wrong(format!("There is no option `{option}`.")))?;
        if !o.choices.iter().any(|c| c.value == value) {
            return Err(wrong(format!("`{value}` cannot be chosen for `{}`.", o.name)));
        }
        let (s, option, value) = (id.to_owned(), option.to_owned(), value.to_owned());
        if k.mode_apart && option == say::MODE {
            l.ask(SetSessionModeRequest::new(remote, value.clone()), ANSWER).await.map_err(failed)?;
            return self.store.change(move |w| {
                w.session(&s)?.options.iter_mut().filter(|o| o.id == option).for_each(|o| o.value = value.clone());
                Ok(())
            })
            .await;
        }
        let v = if say::is_yes_no(o) { SessionConfigOptionValue::boolean(value == "true") } else { SessionConfigOptionValue::value_id(value) };
        let r = l.ask(SetSessionConfigOptionRequest::new(remote, option, v), ANSWER).await.map_err(failed)?;
        let all = say::options(&r.config_options, None);
        self.store.change(move |w| {
            w.session(&s)?.set_options(all);
            Ok(())
        })
        .await
    }

    /// Looks whether something has to be done for this session.
    pub fn kick(&self, id: &str) {
        let there = self.view.kept(id).is_some_and(|k| k.parent.is_none()) && !self.closing.is_cancelled();
        let Some(me) = self.me.upgrade().filter(|_| there) else { return };
        let room = self.room(id);
        let mut now = lock(&room.now);
        now.again = true;
        if std::mem::replace(&mut now.driving, true) {
            return;
        }
        drop(now);
        let id = id.to_owned();
        tokio::spawn(async move {
            loop {
                {
                    let mut now = lock(&room.now);
                    if !std::mem::take(&mut now.again) {
                        now.driving = false;
                        return;
                    }
                }
                if let Err(e) = me.drive(&id).await {
                    tracing::warn!(session = id, "It cannot go on: {e}");
                    if super::store::is_internal(&e) {
                        me.kick_later(&id, Duration::from_secs(5));
                    }
                }
            }
        });
    }
    pub fn kick_later(&self, id: &str, after: Duration) {
        let Some(me) = self.me.upgrade() else { return };
        let id = id.to_owned();
        tokio::spawn(async move {
            tokio::time::sleep(after).await;
            me.kick(&id);
        });
    }
    /// Ends the turn, and nothing is sent by itself any more.
    pub async fn fail(&self, id: &str, why: String) {
        let s = id.to_owned();
        let done = self.store.change(move |w| {
            let k = w.session(&s)?;
            k.hold = true;
            if k.turn.is_some() || k.question.is_some() || k.busy() { hear::over(w, &s, Status::Failed, Some(why)) } else { Ok(()) }
        });
        if let Err(e) = done.await {
            tracing::error!(session = id, "That it failed is not saved: {e}");
        }
    }
    /// One step. Whatever has to be done after it, somebody kicks again.
    async fn drive(self: &Arc<Self>, id: &str) -> Result<(), E> {
        let mut k = self.top(id)?;
        if k.turn.is_none() && k.sends() {
            let _ = tokio::time::timeout(CHECKPOINT, self.around.before_message(id, &k.folder)).await;
            let s = id.to_owned();
            self.store.change(move |w| start_turn(w, &s)).await?;
            k = self.top(id)?;
        }
        let Some(turn) = k.turn.clone() else {
            // Our agent asks its question again.
            if k.question.is_some() && k.ours || k.given.is_some() {
                self.open_or_fail(id).await;
            }
            return Ok(());
        };
        let send = turn.sent.as_ref().filter(|_| !turn.began && lock(&self.room(id).now).asking == 0);
        if turn.stop && send.is_some() {
            // The agent never got it.
            let s = id.to_owned();
            self.store.change(move |w| hear::over(w, &s, Status::Stopped, None)).await?;
            self.kick(id);
            return Ok(());
        }
        let Some(l) = self.open_or_fail(id).await else { return Ok(()) };
        let (Some(m), Ok(k)) = (send, self.top(id)) else {
            if turn.stop && k.turn.is_some() {
                self.cancel_at(&l, id);
            }
            return Ok(());
        };
        // While it was opened, it may have told that it has the message.
        if k.turn.as_ref().is_none_or(|t| t.no != turn.no || t.began) {
            return Ok(());
        }
        let Some(remote) = k.remote.clone() else { return Ok(()) };
        let names = lock(&self.room(id).now).commands.clone().unwrap_or_default();
        let s = self.settings();
        // Ours knows them itself.
        let prompts = if k.ours { &[][..] } else { &s.prompts };
        let to = parts::For { folder: &k.folder, can: &l.init.agent_capabilities.prompt_capabilities, prompts, commands: &names, around: &*self.around };
        let blocks = match (&m.from, &m.parts[..]) {
            (Sender::Poke { .. }, [PromptPart::Text { text }]) => vec![text.clone().into()],
            _ => to.blocks(&m.parts).await,
        };
        if !k.ours {
            // From here on nobody knows whether the agent has it.
            let (s, no) = (id.to_owned(), turn.no);
            self.store.change(move |w| {
                w.session(&s)?.turn.iter_mut().filter(|t| t.no == no).for_each(|t| t.began = true);
                Ok(())
            })
            .await?;
        }
        let (me, id, no) = (self.clone(), id.to_owned(), turn.no);
        let r = PromptRequest::new(remote, blocks);
        let Some(first) = me.send(&l, &id, no, &r) else {
            // It was stopped meanwhile.
            let _ = l.to.send(Msg::Over { session: id, no, status: Status::Stopped, why: None }).await;
            return Ok(());
        };
        self.tell_waiting(&id);
        let (agent, ours) = (k.agent.clone(), k.ours);
        tokio::spawn(async move {
            let mut answer = first;
            let end = loop {
                match answer.await {
                    // A poke was faster.
                    Err(e) if code(&e) == "session.busy" => {
                        tokio::time::sleep(AGAIN).await;
                        lock(&me.room(&id).now).asking = 0;
                        match me.send(&l, &id, no, &r) {
                            Some(a) => answer = a,
                            None => break (Status::Stopped, None),
                        }
                    }
                    Err(e) if lost(&e) => return me.lost(&l, &id, no).await,
                    // It goes on when it is opened again.
                    Err(e) if code(&e) == "turn.left" || code(&e) == "session.closed" => return,
                    // Claude Code opens a session without a sign-in, and only says it here.
                    Err(e) if i32::from(e.code) == -32000 && !ours => {
                        let why = if let E::AgentNotReady { why, .. } = me.not_signed_in(&l, &agent, &e) { Some(why) } else { None };
                        break (Status::Failed, why);
                    }
                    r => break end_of(r),
                }
            };
            let _ = l.to.send(Msg::Over { session: id, no, status: end.0, why: end.1 }).await;
        });
        Ok(())
    }
    /// The program ended before it answered. Usually that was seen already.
    async fn lost(&self, l: &Link, id: &str, no: u64) {
        l.heard.cancelled().await;
        {
            let room = self.room(id);
            let mut now = lock(&room.now);
            if now.asking != no {
                return;
            }
            now.asking = 0;
            now.link.take_if(|o| o.no == l.no);
        }
        match self.view.kept(id) {
            _ if self.closing.is_cancelled() => {}
            Some(k) if k.ours => self.kick_later(id, AGAIN),
            Some(k) if k.turn.as_ref().is_some_and(|t| t.no == no) => self.fail(id, "The agent ended.".into()).await,
            _ => {}
        }
    }
    /// `None`: the user stopped it, or it is over. Either this sees that, or whoever stops it sees that it was sent.
    fn send(&self, l: &Link, id: &str, no: u64, r: &PromptRequest) -> Option<impl Future<Output = Result<PromptResponse, Error>> + Send + use<>> {
        let room = self.room(id);
        let mut now = lock(&room.now);
        self.view.kept(id)?.turn.as_ref().filter(|t| t.no == no && !t.stop)?;
        now.asking = no;
        Some(l.cx.send_request(r.clone()).block_task())
    }
    async fn open_or_fail(&self, id: &str) -> Option<Arc<Link>> {
        match self.ensure_open(id).await {
            Ok(l) => Some(l),
            Err(E::SessionMissing) => None,
            Err(_) if self.closing.is_cancelled() => None,
            Err(e) => {
                self.fail(id, text_of(&e)).await;
                None
            }
        }
    }
    pub fn cancel_at(&self, l: &Link, id: &str) {
        if let Some(remote) = self.view.kept(id).and_then(|k| k.remote.clone()) {
            let _ = l.cx.send_notification(CancelNotification::new(remote));
        }
    }
    /// Our agent gives the messages of the user before its pokes.
    pub fn tell_waiting(&self, id: &str) {
        let Some(k) = self.view.kept(id).filter(|k| k.ours) else { return };
        let link = lock(&self.room(id).now).link.clone();
        if let (Some(l), Some(remote)) = (link, &k.remote) {
            l.note("_io.twodb/queue", json!({ "sessionId": remote, "waiting": k.sends() }));
        }
    }

    /// `hold`: what waits stays, and pokes are paused. Otherwise it is sent.
    pub async fn stop(self: &Arc<Self>, id: &str, hold: bool) -> Result<(), E> {
        let k = self.kept(id)?;
        if k.parent.is_some() {
            let link = self.link_of(&k);
            if let Some(l) = link.filter(|_| k.busy()) {
                self.cancel_at(&l, id);
            }
            return Ok(());
        }
        let s = id.to_owned();
        let no = self.store.change(move |w| {
            let k = w.session(&s)?;
            if let Some(t) = &mut k.turn {
                t.stop = true;
            }
            k.hold = hold;
            if hold {
                k.pokes.iter_mut().for_each(|p| p.paused = true);
            }
            if k.turn.is_none() {
                k.question = None;
                k.settle();
            }
            Ok(k.turn.as_ref().map(|t| t.no))
        })
        .await?;
        self.tell_waiting(id);
        let room = self.room(id);
        let (link, question) = {
            let mut now = lock(&room.now);
            (now.link.clone(), now.question.take())
        };
        match (link, no) {
            // The pokes of our agent are paused with it.
            (Some(l), None) if hold && k.ours => self.cancel_at(&l, id),
            (Some(l), Some(_)) => self.cancel_at(&l, id),
            (None, None) if hold && !k.theirs.is_empty() => {
                let (me, id) = (self.clone(), id.to_owned());
                tokio::spawn(async move { me.pause_theirs(&id).await });
            }
            _ => {}
        }
        // Only after the stop. Otherwise the agent goes on, and may be done before it hears of the stop.
        if let Some(q) = question {
            let _ = q.to.respond(CreateElicitationResponse::new(ElicitationAction::Cancel));
        }
        self.kick(id);
        if let Some(no) = no {
            let (me, id) = (self.clone(), id.to_owned());
            tokio::spawn(async move { me.force(&id, no).await });
        }
        Ok(())
    }
    /// An agent that does not stop.
    async fn force(&self, id: &str, no: u64) {
        tokio::time::sleep(super::testing::patience(STOP)).await;
        if self.view.kept(id).is_none_or(|k| k.turn.as_ref().is_none_or(|t| t.no != no)) {
            return;
        }
        let why = Some("The agent did not react.".to_owned());
        let link = lock(&self.room(id).now).link.clone();
        let Some(l) = link else {
            let s = id.to_owned();
            let ended = self.store.change(move |w| {
                let open = w.session(&s)?.turn.as_ref().is_some_and(|t| t.no == no);
                if open { hear::over(w, &s, Status::Stopped, why) } else { Ok(()) }
            });
            drop(ended.await);
            return self.kick(id);
        };
        // What comes next gets a new program.
        l.old.store(true, SeqCst);
        let _ = l.to.send(Msg::Over { session: id.into(), no, status: Status::Stopped, why }).await;
        while self.view.kept(id).is_some_and(|k| k.turn.as_ref().is_some_and(|t| t.no == no)) && !l.heard.is_cancelled() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        // Otherwise it would go on behind the scenes.
        if !self.works_on(&l, id) {
            l.close();
        }
    }
    /// Of a sub-agent, that of the session at the top.
    fn link_of(&self, k: &Arc<Kept>) -> Option<Arc<Link>> {
        let mut k = k.clone();
        while let Some(p) = &k.parent {
            k = self.view.kept(p)?;
        }
        lock(&self.room(&k.id).now).link.clone()
    }
    pub async fn stop_and_wait(self: &Arc<Self>, id: &str) -> Result<(), E> {
        self.stop(id, true).await?;
        let over = async {
            while self.view.kept(id).is_some_and(|k| k.turn.is_some()) {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        };
        let _ = tokio::time::timeout(super::testing::patience(STOP) + Duration::from_secs(10), over).await;
        Ok(())
    }
    /// The agent does not need to keep it in its memory any more.
    pub async fn close_session(&self, id: &str) {
        let room = self.room(id);
        let _door = room.door.lock().await;
        let link = lock(&room.now).link.take();
        let Some(l) = link else { return };
        let _ = l.to.send(Msg::Closed { session: id.into() }).await;
        let single = {
            let mut links = lock(&self.links);
            links.remove(&format!("{}/{id}", l.agent)).is_some()
        };
        if single {
            return l.close();
        }
        if l.init.agent_capabilities.session_capabilities.close.is_some()
            && let Some(remote) = self.view.kept(id).and_then(|k| k.remote.clone())
        {
            let _ = l.ask(CloseSessionRequest::new(remote), ANSWER).await;
        }
    }
    /// `ours`: also if it does not run. Others get to know it when they are started the next time.
    pub async fn delete_at(&self, agent: &str, ours: bool) {
        let runs = lock(&self.links).values().any(|l| l.agent == agent && l.works());
        match self.ready(agent) {
            _ if runs => self.delete_doomed(agent).await,
            Ok(a) if ours => drop(self.link(&a, "").await),
            _ => {}
        }
    }
    /// Deleted sessions that the agent still has.
    async fn delete_doomed(&self, agent: &str) {
        let all: Vec<_> = self.store.doomed().await.unwrap_or_default().into_iter().filter(|d| d.0 == agent).collect();
        if all.is_empty() {
            return;
        }
        let running = lock(&self.links).values().find(|l| l.agent == agent && l.works()).cloned();
        let Some(l) = running else { return };
        let can = l.init.agent_capabilities.session_capabilities.delete.is_some();
        for (agent, remote, _) in all {
            if can && l.ask(DeleteSessionRequest::new(remote.clone()), ANSWER).await.is_err_and(|e| lost(&e)) {
                return;
            }
            let gone = self.store.change(move |w| {
                w.sql(move |c| c.execute("DELETE FROM doomed WHERE agent=?1 AND remote=?2", [agent, remote]).map(drop));
                Ok(())
            });
            drop(gone.await);
        }
    }

    /// After this program was started.
    pub async fn recover(&self) -> Result<(), E> {
        let all = self.view.all();
        let old = now() - super::DAY;
        let mut go_on = vec![];
        for k in &all {
            let (id, k) = (k.id.clone(), k.clone());
            // Nobody ever wrote something in it.
            if k.status == Status::New && k.turns == 0 && k.used < old && k.queue.is_empty() && k.notes == 0 && k.all_pokes().next().is_none() && !k.titled {
                self.store.change(move |w| w.delete(&id).map(drop)).await?;
                continue;
            }
            if k.ours || k.remote.is_none() && k.parent.is_none() {
                // Our agent goes on by itself. The others never got the message.
                if k.parent.is_none() && (k.turn.is_some() || k.question.is_some() || k.given.is_some() || k.sends()) {
                    go_on.push(id);
                }
                continue;
            }
            let unsent = k.turn.as_ref().is_some_and(|t| t.sent.is_some() && !t.began);
            if !unsent && (k.turn.is_some() || k.busy() && k.question.is_none() && !k.sends()) {
                let open: Vec<ToolCall> = self.store.calls(&id).await?.into_iter().filter(|t| matches!(t.state, ToolState::Pending | ToolState::Running)).collect();
                let s = id.clone();
                self.store.change(move |w| {
                    for mut t in open {
                        t.state = ToolState::Failed;
                        w.log(&s, LogItem::Tool(t))?;
                    }
                    let k = w.session(&s)?;
                    k.hold = true;
                    if k.question.is_some() {
                        k.turn = None;
                        return Ok(());
                    }
                    hear::over(w, &s, Status::Stopped, Some(RESTARTED.into()))
                })
                .await?;
            } else if unsent || k.sends() {
                go_on.push(id);
            }
        }
        go_on.iter().for_each(|id| self.kick(id));
        Ok(())
    }
}

/// Everything that waits becomes one message. Pokes come after it, one by one.
fn start_turn(w: &mut Work, id: &str) -> Result<(), E> {
    let now = w.now;
    let k = w.session(id)?;
    if k.turn.is_some() || !k.sends() {
        return Ok(());
    }
    let m = if k.queue.is_empty() {
        k.ready.remove(0)
    } else {
        let parts = parts::join(std::mem::take(&mut k.queue).into_iter().map(|q| q.parts));
        Message { parts, from: Sender::Person { device: k.device.clone() } }
    };
    k.turns += 1;
    k.turn = Some(Turn { no: k.turns, sent: Some(m.clone()), began: false, stop: false });
    (k.question, k.used) = (None, now);
    k.set(Status::Working, None);
    w.log(id, LogItem::User { parts: m.parts, from: m.from }).map(drop)
}
/// For the user.
pub fn text_of(e: &E) -> String {
    match e {
        E::AgentNotReady { why, .. } | E::AgentFailed { why } | E::Wrong { why } => why.clone(),
        E::CommandsOff => "Commands are switched off on this worker.".into(),
        e => e.to_string(),
    }
}
/// As files, the way our agent reads them.
fn write_prompts(folder: &std::path::Path, all: &[super::SavedPrompt]) -> io::Result<()> {
    match fs::remove_dir_all(folder) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        _ => fs::create_dir_all(folder)?,
    }
    for p in all {
        let ok = !p.name.is_empty() && p.name.chars().all(|c| c.is_alphanumeric() || "-_".contains(c));
        if ok {
            fs::write(folder.join(format!("{}.md", p.name)), format!("---\ndescription: {}\n---\n{}", json!(p.description), p.text))?;
        } else {
            tracing::warn!("The prompt `{}` is left out: its name may only have letters, digits, `-` and `_`.", p.name);
        }
    }
    Ok(())
}
impl Now {
    /// Not for a while.
    pub fn not_before(&mut self, at: i64) {
        self.later = at;
    }
}
